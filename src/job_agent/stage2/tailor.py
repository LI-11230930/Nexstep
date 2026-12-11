"""Stage 2.3 + 2.4 + 2.6: Resume tailoring, factcheck retry loop, diff.md, QA, and greeting."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from ..config import UserConfig
from ..db import Database
from ..llm.base import LLMProvider, load_prompt_asset
from ..master import MasterExperience, MasterProfile, QABank
from .factcheck import verify_tailored_resume
from .pdf_render import load_safe_display_contact, render_single_page_resume_pdf
from .resume_skill import (
    build_profile_with_ranked_skills,
    build_skill_enhanced_asset,
    compute_ats_coverage,
    extract_jd_ats_keywords,
)


def _safe_folder_name(job_id: int, company: str, title: str) -> str:
    slug = re.sub(r'[\\/:*?"<>|\s]+', "_", f"{job_id}_{company}_{title}").strip("_")
    return slug[:70]


def _score_bullet_relevance(text: str, tags: list[str], jd_tokens: set[str]) -> int:
    lower_txt = text.lower()
    score = sum(2 for t in tags if t.lower() in jd_tokens or any(k in t.lower() for k in jd_tokens))
    score += sum(1 for k in jd_tokens if len(k) >= 2 and k in lower_txt)
    return score


def ensure_balanced_experience_selection(
    selected: list[dict[str, str]],
    profile: MasterProfile,
    *,
    jd_text: str = "",
    title: str = "",
    max_total: int = 8,
) -> list[dict[str, str]]:
    """Guarantee every MasterExperience (internship / project / training) is represented without overflowing 1 page."""
    if not profile.experiences:
        return selected

    jd_tokens = {
        tok.lower()
        for tok in re.findall(r"[A-Za-z0-9+#._-]{2,}|[\u4e00-\u9fff]{2,4}", f"{title} {jd_text[:1500]}")
    }
    bullet_to_exp: dict[str, MasterExperience] = {}
    for exp in profile.experiences:
        for b in exp.bullets:
            bullet_to_exp[b.id] = exp

    per_exp: dict[str, list[dict[str, str]]] = {exp.id: [] for exp in profile.experiences}
    seen_ids: set[str] = set()
    for item in selected:
        bid = str(item.get("id") or "").strip()
        txt = str(item.get("rewritten") or "").strip()
        if not bid or not txt or bid in seen_ids or bid not in bullet_to_exp:
            continue
        seen_ids.add(bid)
        per_exp[bullet_to_exp[bid].id].append({"id": bid, "rewritten": txt})

    # Per-category quota caps so 1 A4 page stays crisp: internship<=3, project<=3, training<=2
    n_exps = len(profile.experiences)
    for exp in profile.experiences:
        min_need = min(2, len(exp.bullets))
        cur = per_exp[exp.id]
        if len(cur) < min_need:
            remaining = [b for b in exp.bullets if b.id not in seen_ids]
            remaining.sort(key=lambda b: _score_bullet_relevance(b.text, b.tags, jd_tokens), reverse=True)
            for b in remaining[: min_need - len(cur)]:
                cur.append({"id": b.id, "rewritten": b.text})
                seen_ids.add(b.id)

    # Trim oversized experiences when total exceeds max_total (keep at least 2 per experience)
    if n_exps >= 3:
        cap_by_cat = {"internship": 3, "project": 3, "training": 2}
        for exp in profile.experiences:
            cap = cap_by_cat.get(exp.category, 3)
            if len(per_exp[exp.id]) > cap:
                per_exp[exp.id] = per_exp[exp.id][:cap]

    merged: list[dict[str, str]] = []
    for exp in profile.experiences:
        merged.extend(per_exp[exp.id])

    while len(merged) > max_total:
        # Pop from the experience with the most bullets (>2)
        removable = [exp.id for exp in profile.experiences if len(per_exp[exp.id]) > 2]
        if not removable:
            break
        removable.sort(key=lambda eid: len(per_exp[eid]), reverse=True)
        drop_id = per_exp[removable[0]].pop()["id"]
        merged = [m for m in merged if m["id"] != drop_id]

    return merged


def _build_fallback_raw_tailor(profile: MasterProfile, focus_tags: list[str], job_type: str) -> dict[str, Any]:
    """Safe deterministic fallback if LLM fails fact-check twice: pick balanced Master bullets verbatim."""
    tag_set = {t.lower() for t in focus_tags}
    raw_selected: list[dict[str, str]] = []
    for exp in profile.experiences:
        scored = [
            (
                sum(1 for t in b.tags if t.lower() in tag_set or any(k in t.lower() for k in tag_set)),
                b.id,
                b.text,
            )
            for b in exp.bullets
        ]
        scored.sort(key=lambda x: x[0], reverse=True)
        for _, bid, txt in scored[:3]:
            raw_selected.append({"id": bid, "rewritten": txt})
    chosen = ensure_balanced_experience_selection(
        raw_selected,
        profile,
        jd_text=" ".join(focus_tags),
        max_total=8,
    )
    skill_names = "、".join(s.name for s in profile.skills[:4] if s.name) or "常用办公与专业分析工具"
    summary = (
        f"{profile.education.graduation_year}届{profile.education.major}{profile.education.degree}，"
        f"熟悉{skill_names}。"
    )
    if job_type == "实习":
        summary += "求职财务/审计/ERP相关实习岗位。"
    else:
        summary += "求职财务培训生、财务管培及审计相关校招岗位。"
    return {"selected": chosen, "summary": summary}


def build_diff_markdown(
    *,
    job: dict[str, Any],
    match_row: dict[str, Any],
    profile: MasterProfile,
    tailored: dict[str, Any],
    factcheck_status: str,
    retry_count: int,
    violations_log: list[str],
    pdf_meta: dict[str, Any],
) -> str:
    orig_map = {b.id: b.text for exp in profile.experiences for b in exp.bullets}
    selected_ids = {str(x.get("id")) for x in tailored.get("selected") or []}
    lines = [
        f"# 投递包差异与事实核验报告 — {job.get('company')} · {job.get('title')}",
        "",
        f"- **岗位 ID**: `{job.get('id')}` | **批次**: `{job.get('job_type')}` | **匹配分**: `{match_row.get('score')}`",
        f"- **事实核验状态**: `{factcheck_status}`（重试次数: `{retry_count}`）",
        f"- **PDF 校验**: `{pdf_meta.get('page_count')} 页` / 可选中字符 `{pdf_meta.get('extracted_text_chars')}`",
        "",
        "## 个人定位摘要",
        f"> {tailored.get('summary', '')}",
        "",
        "## 选中要点对比（Master 原文 vs 定制输出）",
        "",
    ]
    for item in tailored.get("selected") or []:
        bid = str(item.get("id") or "")
        orig = orig_map.get(bid, "（未找到原文）")
        rewritten = str(item.get("rewritten") or "")
        changed = "已微调对齐" if orig != rewritten else "原句保留"
        lines.append(f"### `{bid}`（{changed}）")
        lines.append(f"- **Master 原文**: {orig}")
        lines.append(f"- **定制输出**: {rewritten}")
        lines.append("")

    omitted = [bid for bid in profile.all_bullet_ids() if bid not in selected_ids]
    if omitted:
        lines.append("## 未入选要点")
        for bid in omitted:
            lines.append(f"- `{bid}`: {orig_map[bid]}")
        lines.append("")

    if violations_log:
        lines.append("## 自动重写修正轨迹")
        lines.extend(violations_log)
        lines.append("")
    return "\n".join(lines)


def build_qa_and_greeting(
    *,
    job: dict[str, Any],
    profile: MasterProfile,
    qa_bank: QABank,
    cfg: UserConfig,
) -> tuple[dict[str, str], str]:
    """Assemble QA answers strictly from QABank + user config without fabricating English/skills."""
    qa_out: dict[str, str] = {}
    job_type = str(job.get("job_type") or "校招")
    for item in qa_bank.items:
        if item.category == "availability" and job_type != "实习":
            continue
        qa_out[item.question] = item.draft_answer

    eng = cfg.profile.english_status
    eng_parts: list[str] = []
    if eng.cet6_passed:
        eng_parts.append("已通过大学英语六级（CET-6）")
    elif eng.cet4_passed:
        eng_parts.append("已通过大学英语四级（CET-4）")
    elif eng.cet4_best_score:
        eng_parts.append(f"暂未通过大学英语四级（CET-4 最高分 {eng.cet4_best_score} 分）")
    if eng.gaokao_english:
        eng_parts.append(eng.gaokao_english)
    eng_desc = "，".join(eng_parts) if eng_parts else "按个人真实档案与英语证书情况如实填写"
    qa_out["英语水平与四六级情况"] = f"{eng_desc}；可熟练阅读中文财报与专业系统文档。"

    company = str(job.get("company") or "")
    title = str(job.get("title") or "")
    skill_names = "、".join(s.name for s in profile.skills[:4] if s.name) or "专业核心工具与数据分析"
    grad_yr = profile.education.graduation_year
    if job_type == "实习":
        avail_txt = f"{cfg.profile.intern_availability}，" if cfg.profile.intern_availability else ""
        greeting = (
            f"您好！我是{grad_yr}届{profile.education.major}{profile.education.degree}生，熟悉{skill_names}，"
            f"{avail_txt}非常希望能应聘{company}「{title}」实习岗位，随信附上定制简历。"
        )
    else:
        greeting = (
            f"您好！我是{grad_yr}届{profile.education.major}{profile.education.degree}生，具备扎实专业实践与系统实训经历，"
            f"熟悉{skill_names}，非常关注{company}「{title}」校招机会，附上针对性简历请查收。"
        )
    return qa_out, greeting


def build_package_for_match(
    *,
    db: Database,
    cfg: UserConfig,
    llm: LLMProvider,
    prompts_root: Path,
    output_root: Path,
    job: dict[str, Any],
    match_row: dict[str, Any],
    master_version_id: int,
    profile: MasterProfile,
    qa_bank: QABank,
    max_retries: int = 2,
    render_pdf: bool = True,
    is_manual: bool = False,
) -> dict[str, Any]:
    """Run tailor -> factcheck retry loop -> 1-page PDF -> diff.md -> DB package record."""
    base_asset = load_prompt_asset(prompts_root, "resume_tailor")
    asset = build_skill_enhanced_asset(base_asset)
    model_used = cfg.llm.default_model or asset.recommended_model
    strategy = json.loads(match_row.get("strategy_json") or "{}")
    job_type = str(job.get("job_type") or "校招")
    jd_text = str(job.get("jd_text") or "")
    title = str(job.get("title") or "")

    ranked_profile = build_profile_with_ranked_skills(profile, jd_text, title)
    ats_keywords = extract_jd_ats_keywords(jd_text, title)
    baseline_corpus = [
        *(b.text for exp in ranked_profile.experiences for b in exp.bullets),
        *(s.name for s in ranked_profile.skills),
        *ranked_profile.certifications,
    ]
    ats_before = compute_ats_coverage(ats_keywords, baseline_corpus)

    base_payload: dict[str, Any] = {
        "job": {
            "company": job.get("company"),
            "title": title,
            "job_type": job_type,
            "jd_text": jd_text[:3000],
        },
        "ats_analysis": {
            **ats_keywords,
            "baseline_coverage_pct": ats_before["coverage_pct"],
            "missing_in_master": ats_before["missing_keywords"],
        },
        "strategy": strategy,
        "master_profile": ranked_profile.model_dump(),
        "intern_availability": cfg.profile.intern_availability if job_type == "实习" else "",
    }

    tailored: dict[str, Any] = {}
    violations_log: list[str] = []
    factcheck_status = "blocked"
    retry_count = 0

    extra_facts = (
        str(cfg.profile.english_status.cet4_best_score or ""),
        cfg.profile.english_status.gaokao_english,
        cfg.profile.intern_availability if job_type == "实习" else "",
    )
    for attempt in range(max_retries + 1):
        payload = dict(base_payload)
        if attempt > 0 and violations_log:
            payload["retry_feedback"] = violations_log[-1]
        tailored = llm.generate_json(asset=asset, payload=payload, model_override=model_used)
        if isinstance(tailored, dict) and isinstance(tailored.get("selected"), list):
            tailored["selected"] = ensure_balanced_experience_selection(
                tailored["selected"],
                ranked_profile,
                jd_text=jd_text,
                title=title,
                max_total=8,
            )
        report = verify_tailored_resume(tailored, profile, job_type=job_type, extra_fact_texts=extra_facts)
        if report.passed:
            factcheck_status = "pass"
            break
        retry_count = attempt + 1
        violations_log.append(f"第 {attempt + 1} 次校验未通过：\n{report.as_feedback()}")
    else:
        tailored = _build_fallback_raw_tailor(
            profile, strategy.get("focus_tags") or [], job_type=job_type
        )
        fallback_report = verify_tailored_resume(tailored, profile, job_type=job_type, extra_fact_texts=extra_facts)
        factcheck_status = "fallback_raw" if fallback_report.passed else "blocked"

    pkg_dir = output_root / "packages" / _safe_folder_name(
        int(job["id"]), str(job["company"]), str(job["title"])
    )
    pkg_dir.mkdir(parents=True, exist_ok=True)
    pdf_path = pkg_dir / "resume.pdf"
    diff_path = pkg_dir / "diff.md"

    vault_dir = Path(cfg.profile.vault_dir)
    if not vault_dir.is_absolute():
        vault_dir = output_root.parent / cfg.profile.vault_dir
    fallback_dir = Path(cfg.profile.resume_path) if cfg.profile.resume_path else None
    contact = load_safe_display_contact(vault_dir, fallback_resume_dir=fallback_dir)

    if render_pdf:
        pdf_meta = render_single_page_resume_pdf(
            profile=ranked_profile,
            tailored=tailored,
            job=job,
            output_pdf_path=pdf_path,
            contact=contact,
            intern_availability=cfg.profile.intern_availability,
        )
    else:
        pdf_meta = {"page_count": 1, "extracted_text_chars": 0, "deferred": True}
    after_corpus = [
        str(tailored.get("summary") or ""),
        *(str(x.get("rewritten") or "") for x in tailored.get("selected") or []),
        *(s.name for s in ranked_profile.skills),
        *ranked_profile.certifications,
    ]
    ats_after = compute_ats_coverage(ats_keywords, after_corpus)
    ats_report = {
        "must_have": ats_keywords["must_have"],
        "nice_to_have": ats_keywords["nice_to_have"],
        "before_pct": ats_before["coverage_pct"],
        "after_pct": ats_after["coverage_pct"],
        "hit_keywords": ats_after["hit_keywords"],
        "missing_keywords": ats_after["missing_keywords"],
        "gap_guidance": ats_after["gap_guidance"],
    }
    (pkg_dir / "tailored.json").write_text(
        json.dumps(
            {
                "summary": tailored.get("summary", ""),
                "selected": tailored.get("selected", []),
                "template_id": "executive_classic",
                "source": "ai_tailor",
                "ats_report": ats_report,
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    diff_md = build_diff_markdown(
        job=job,
        match_row=match_row,
        profile=ranked_profile,
        tailored=tailored,
        factcheck_status=factcheck_status,
        retry_count=retry_count,
        violations_log=violations_log,
        pdf_meta=pdf_meta,
    )
    diff_md += (
        "\n## 内置简历强化技能 ATS 覆盖报告（全模型通用引擎）\n"
        f"- **ATS 覆盖率**: `{ats_before['coverage_pct']}%` → `{ats_after['coverage_pct']}%`（命中 {len(ats_after['hit_keywords'])}/{ats_after['total_keywords']}）\n"
        f"- **已命中关键词**: `{'、'.join(ats_after['hit_keywords']) or '无'}`\n"
        f"- **诚实差距提示**: {ats_after['gap_guidance']}\n"
    )
    diff_path.write_text(diff_md, encoding="utf-8")

    qa_out, greeting = build_qa_and_greeting(
        job=job, profile=profile, qa_bank=qa_bank, cfg=cfg
    )
    (pkg_dir / "qa.json").write_text(
        json.dumps({"qa": qa_out, "greeting": greeting}, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )

    package_id = db.insert_package(
        job_id=int(job["id"]),
        match_id=int(match_row["id"]),
        master_version_id=master_version_id,
        resume_pdf_path=str(pdf_path),
        diff_md_path=str(diff_path),
        qa=qa_out,
        greeting=greeting,
        retry_count=retry_count,
        factcheck_status=factcheck_status,
        factcheck_log="\n\n".join(violations_log),
        is_manual=is_manual,
    )
    return {
        "package_id": package_id,
        "job_id": int(job["id"]),
        "company": job["company"],
        "title": job["title"],
        "score": match_row["score"],
        "factcheck_status": factcheck_status,
        "retry_count": retry_count,
        "pdf_path": str(pdf_path),
        "page_count": pdf_meta["page_count"],
    }
