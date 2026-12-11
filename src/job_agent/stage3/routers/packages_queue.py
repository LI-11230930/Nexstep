"""Review packages, PDF preview, application queue, autofill export, and digest routes."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from ...config import load_user_config
from ...db import normalize_job_type_filter
from .context import ApplicationStatusRequest, DecisionRequest, EmailSendRequest, WorkbenchContext


def build_packages_queue_router(ctx: WorkbenchContext) -> APIRouter:
    router = APIRouter()
    resolved_output = ctx.resolved_output
    cfg = ctx.cfg
    db = ctx.db
    logo_cache_dir = ctx.logo_cache_dir

    @router.get("/api/packages")
    def api_list_packages(
        decision: str = "all",
        job_type: str = "all",
        min_score: int = 0,
        city: str = "",
        q: str = "",
        ignore_global_filter: bool = False,
    ) -> dict[str, Any]:
        from ...filters import compile_custom_filter, describe_custom_filter

        cur_cfg = load_user_config()
        cf = cur_cfg.preferences.custom_filter
        cf_active = (not ignore_global_filter) and bool(cf.enabled)
        cf_compiled = compile_custom_filter(cur_cfg) if cf_active else None
        has_active_rules = bool(cf_compiled and cf_compiled.active_rules)

        def _is_manual_exempt(item: dict[str, Any]) -> bool:
            if bool(item.get("is_manual")):
                return True
            return str(item.get("source") or "").strip().lower() in {"manual", "manual_paste"}

        def _apply_cf(rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
            if not cf_active or cf_compiled is None:
                return rows
            out: list[dict[str, Any]] = []
            for item in rows:
                ev = cf_compiled.evaluate(item)
                if not ev["passed"] and not _is_manual_exempt(item):
                    continue
                enriched = dict(item)
                enriched["ai_score"] = int(item.get("score") or 0)
                enriched["custom_rule_score"] = int(ev["custom_score"])
                enriched["custom_rule_hits"] = [
                    f"{h['name']}"
                    + (f"+{h['score_delta']}" if h["score_delta"] > 0 else (str(h["score_delta"]) if h["score_delta"] < 0 else ""))
                    for h in ev["hits"]
                ]
                if has_active_rules:
                    enriched["score"] = int(ev["effective_score"])
                out.append(enriched)
            if has_active_rules:
                out.sort(key=lambda r: (int(r.get("score") or 0), int(r.get("package_id") or 0)), reverse=True)
            return out

        all_for_decision = _apply_cf(
            db.list_packages_for_review(
                decision_filter=decision,
                job_type_filter="all",
                min_score=min_score,
                limit=500,
            )
        )
        campus_count = sum(1 for p in all_for_decision if p.get("job_type") != "实习")
        intern_count = sum(1 for p in all_for_decision if p.get("job_type") == "实习")

        def _norm_city_token(raw: str) -> str:
            tok = re.split(r"[·\-/（(]", str(raw or "").strip())[0].strip()
            if tok.endswith("市") and len(tok) > 2:
                tok = tok[:-1]
            return tok

        city_counter: dict[str, int] = {}
        for p in all_for_decision:
            seen_pkg_cities: set[str] = set()
            for raw_c in p.get("cities") or []:
                norm_c = _norm_city_token(str(raw_c))
                if norm_c and norm_c not in seen_pkg_cities:
                    seen_pkg_cities.add(norm_c)
                    city_counter[norm_c] = city_counter.get(norm_c, 0) + 1
        available_cities = [
            {"city": c, "count": n}
            for c, n in sorted(city_counter.items(), key=lambda kv: (-kv[1], kv[0]))
        ]

        norm_job_type = normalize_job_type_filter(job_type)
        filtered = (
            all_for_decision
            if norm_job_type == "all"
            else [p for p in all_for_decision if p.get("job_type") == norm_job_type]
        )
        clean_city = _norm_city_token(city)
        if clean_city:
            filtered = [
                p
                for p in filtered
                if any(
                    clean_city in str(raw_c) or _norm_city_token(str(raw_c)) == clean_city
                    for raw_c in (p.get("cities") or [])
                )
            ]
        q_low = (q or "").strip().lower()
        if q_low:
            filtered = [
                p
                for p in filtered
                if q_low in str(p.get("company") or "").lower()
                or q_low in str(p.get("title") or "").lower()
                or any(q_low in str(c).lower() for c in (p.get("cities") or []))
                or q_low in str(p.get("decision_reason") or "").lower()
            ]
        pkgs = [dict(p) for p in filtered[:200]]
        from ...company_check import normalize_company_key
        from ...company_logo import list_cached_logo_stems

        cc_map = db.list_company_verifications_map()
        cached_stems = list_cached_logo_stems(logo_cache_dir)
        for item in pkgs:
            comp_name = str(item.get("company") or "")
            cc_rec = cc_map.get(normalize_company_key(comp_name))
            if cc_rec:
                item["company_check"] = {
                    "risk_level": cc_rec.get("risk_level", "unknown"),
                    "risk_summary": cc_rec.get("risk_summary", ""),
                    "reg_status": cc_rec.get("reg_status", ""),
                    "tags": cc_rec.get("tags") or [],
                    "checked_at": cc_rec.get("checked_at", ""),
                    "provider": cc_rec.get("provider", ""),
                }
            item["company_logo_url"] = ctx.resolve_item_logo_url(
                comp_name,
                job_logo=str(item.get("company_logo_url") or ""),
                cc_rec=cc_rec,
                portal_url=str(item.get("apply_target") or item.get("url") or ""),
                cached_stems=cached_stems,
            )
        apps = db.list_applications(limit=200)
        return {
            "packages": pkgs,
            "applications_count": len(apps),
            "campus_count": campus_count,
            "intern_count": intern_count,
            "available_cities": available_cities,
            "global_filter_active": cf_active,
            "global_filter_summary": describe_custom_filter(cur_cfg) if cf_active else "",
        }


    @router.get("/api/packages/{package_id}")
    def api_package_detail(package_id: int) -> dict[str, Any]:
        from ...company_check import normalize_company_key
        from ...company_logo import list_cached_logo_stems
        from ...filters import compile_custom_filter

        detail = db.get_package_detail(package_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Package not found")
        cur_cfg = load_user_config()
        if cur_cfg.preferences.custom_filter.enabled:
            compiled = compile_custom_filter(cur_cfg)
            if compiled.active_rules:
                ev = compiled.evaluate(detail)
                detail["score"] = int(ev["effective_score"])
                detail["custom_rule_score"] = int(ev["custom_score"])
                detail["custom_rule_hits"] = [
                    f"{h['name']}"
                    + (
                        f"+{h['score_delta']}"
                        if h["score_delta"] > 0
                        else (str(h["score_delta"]) if h["score_delta"] < 0 else "")
                    )
                    for h in ev["hits"]
                ]
        comp_name = str(detail.get("company") or "")
        cc_rec = db.get_company_verification(normalize_company_key(comp_name))
        detail["company_logo_url"] = ctx.resolve_item_logo_url(
            comp_name,
            job_logo=str(detail.get("company_logo_url") or ""),
            cc_rec=cc_rec,
            portal_url=str(detail.get("apply_target") or detail.get("url") or ""),
            cached_stems=list_cached_logo_stems(logo_cache_dir),
        )
        return detail

    @router.get("/api/packages/{package_id}/pdf")
    def api_package_pdf(package_id: int, download: bool = False) -> FileResponse:
        from ...stage2.pdf_render import load_safe_display_contact, render_single_page_resume_pdf

        detail = db.get_package_detail(package_id)
        if detail is None:
            raise HTTPException(status_code=404, detail="Package not found")
        pdf_raw = str(detail.get("resume_pdf_path") or "").strip()
        pdf_path = Path(pdf_raw) if pdf_raw else (resolved_output / "packages" / f"pkg_{package_id}" / "resume.pdf")
        if not pdf_path.is_absolute():
            pdf_path = (ctx.root / pdf_path).resolve()
        if not pdf_path.is_file():
            # On-demand render for packages built in fast batch mode
            cur_cfg = load_user_config()
            profile, tailored = _load_profile_and_tailored(package_id, detail, pdf_path, cur_cfg)
            vault_raw = str(cur_cfg.profile.vault_dir or "./vault").strip()
            vault_dir = Path(vault_raw)
            if not vault_dir.is_absolute():
                vault_dir = (ctx.root / vault_dir).resolve()
            resume_dir_raw = str(cur_cfg.profile.resume_path or "").strip()
            fallback_resume_dir = Path(resume_dir_raw) if resume_dir_raw else None
            contact = load_safe_display_contact(vault_dir, fallback_resume_dir=fallback_resume_dir)
            pdf_path.parent.mkdir(parents=True, exist_ok=True)
            render_single_page_resume_pdf(
                profile=profile,
                tailored=tailored,
                job={
                    "company": detail.get("company", ""),
                    "title": detail.get("title", ""),
                    "cities": detail.get("cities", []),
                    "job_type": detail.get("job_type", ""),
                },
                output_pdf_path=pdf_path,
                contact=contact,
                template_id=str(tailored.get("template_id") or "executive_classic"),
            )
        if not pdf_path.is_file() or pdf_path.suffix.lower() != ".pdf":
            raise HTTPException(status_code=404, detail="PDF file not found")
        if download:
            company_name = str(detail.get("company") or "").strip()
            safe_company = re.sub(r'[\\/:*?"<>|]+', "_", company_name).strip("_ ")
            safe_name = f"{safe_company}.pdf" if safe_company else "resume.pdf"
            return FileResponse(
                path=str(pdf_path),
                media_type="application/pdf",
                filename=safe_name,
                content_disposition_type="attachment",
            )
        return FileResponse(
            path=str(pdf_path),
            media_type="application/pdf",
            filename=pdf_path.name,
            content_disposition_type="inline",
        )

    @router.post("/api/packages/{package_id}/decision")
    def api_record_decision(package_id: int, req: DecisionRequest) -> dict[str, Any]:
        from ..digest import resolve_delivery_mode

        try:
            detail = db.get_package_detail(package_id)
            if detail is None:
                raise HTTPException(status_code=404, detail="Package not found")
            channel = str(detail.get("apply_channel") or "unknown")
            mode = resolve_delivery_mode(cfg, channel)
            result = db.record_decision(
                package_id=package_id,
                decision=req.decision,
                reason=req.reason,
                default_mode=mode,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"status": "ok", **result}

    @router.post("/api/packages/{package_id}/undo-decision")
    def api_undo_decision(package_id: int) -> dict[str, Any]:
        return db.undo_decision(package_id)

    @router.post("/api/packages/{package_id}/trash")
    def api_trash_package(package_id: int) -> dict[str, Any]:
        try:
            res = db.trash_package(package_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"status": "ok", **res}

    @router.get("/api/trash/packages")
    def api_list_trash_packages(limit: int = 200) -> dict[str, Any]:
        items = db.list_trashed_packages(limit=max(1, min(int(limit), 500)))
        return {"status": "ok", "count": len(items), "items": items}

    @router.post("/api/trash/packages/{package_id}/restore")
    def api_restore_trash_package(package_id: int) -> dict[str, Any]:
        try:
            res = db.restore_package(package_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"status": "ok", **res}

    @router.delete("/api/trash/packages/{package_id}")
    def api_delete_trash_package(package_id: int) -> dict[str, Any]:
        try:
            res = db.permanently_delete_package(package_id)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"status": "ok", **res}

    @router.post("/api/trash/empty")
    def api_empty_trash() -> dict[str, Any]:
        res = db.empty_trashed_packages()
        return {"status": "ok", **res}

    @router.get("/api/packages/{package_id}/email-preview")
    def api_email_preview(package_id: int) -> dict[str, Any]:
        from ...stage4.email_apply import preview_email_application

        cur_cfg = load_user_config()
        try:
            return preview_email_application(db, cur_cfg, package_id, project_root=ctx.root)
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @router.post("/api/packages/{package_id}/email-send")
    def api_email_send(package_id: int, req: EmailSendRequest) -> dict[str, Any]:
        from ...stage4.email_apply import send_email_application

        cur_cfg = load_user_config()
        try:
            return send_email_application(
                db,
                cur_cfg,
                package_id=package_id,
                to_email=req.to_email,
                subject=req.subject,
                body=req.body,
                test_mode=req.test_mode,
                project_root=ctx.root,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except OSError as exc:
            raise HTTPException(status_code=502, detail=f"SMTP 发送失败：{exc}") from exc

    @router.get("/api/autofill/quick-fields")
    def api_autofill_quick_fields() -> dict[str, Any]:
        """Return compact quick-copy fields from Master + local Vault for one-click clipboard copy."""
        from ...stage4.delivery import _load_runtime_secrets

        cur_cfg = load_user_config()
        master_rec = db.get_latest_master_version()
        secrets_map = _load_runtime_secrets(ctx.root / "vault")
        fields: list[dict[str, str]] = []
        prof: dict[str, Any] = {}
        qa_bank: dict[str, Any] = {}
        if master_rec:
            try:
                prof = json.loads(master_rec.get("profile_json") or "{}")
                qa_bank = json.loads(master_rec.get("qa_bank_json") or "{}")
            except json.JSONDecodeError:
                pass
        basic = prof.get("basic") or {}
        edus = prof.get("education") or []
        edu0 = edus[0] if (isinstance(edus, list) and edus) else {}

        def _add(key: str, label: str, val: Any) -> None:
            txt = str(val or "").strip()
            if txt:
                fields.append({"key": key, "label": label, "value": txt})

        _add("name", "姓名", basic.get("name") or secrets_map.get("name"))
        _add("phone", "手机", basic.get("phone") or secrets_map.get("phone"))
        _add("email", "邮箱", basic.get("email") or secrets_map.get("email") or cur_cfg.notifications.email_to)
        _add("school", "院校", edu0.get("school"))
        _add("major", "专业", edu0.get("major") or cur_cfg.profile.major)
        _add("graduation", "毕业届别", f"{edu0.get('graduation_year') or cur_cfg.profile.graduation_year}届")
        _add("degree", "学历", edu0.get("degree"))
        qa_items = qa_bank.get("items") or []
        if isinstance(qa_items, list):
            for qi in qa_items:
                q_txt = str((qi or {}).get("question") or "")
                a_txt = str((qi or {}).get("answer") or "").strip()
                if a_txt and ("自我" in q_txt or "优势" in q_txt or "评价" in q_txt):
                    _add("self_intro", "自我评价", a_txt)
                    break
        return {"status": "ok", "fields": fields}

    @router.get("/api/applications")
    def api_list_applications(
        status: str | None = None,
        job_type: str | None = None,
    ) -> dict[str, Any]:
        from ...company_check import normalize_company_key
        from ...company_logo import list_cached_logo_stems
        from ...filters import compile_custom_filter

        apps = db.list_applications(status=status, job_type=job_type, limit=200)
        cur_cfg = load_user_config()
        cf_compiled = (
            compile_custom_filter(cur_cfg)
            if cur_cfg.preferences.custom_filter.enabled
            else None
        )
        has_active_rules = bool(cf_compiled and cf_compiled.active_rules)
        cc_map = db.list_company_verifications_map()
        cached_stems = list_cached_logo_stems(logo_cache_dir)
        for item in apps:
            if has_active_rules and cf_compiled is not None:
                ev = cf_compiled.evaluate(item)
                item["score"] = int(ev["effective_score"])
            comp_name = str(item.get("company") or "")
            cc_rec = cc_map.get(normalize_company_key(comp_name))
            item["company_logo_url"] = ctx.resolve_item_logo_url(
                comp_name,
                job_logo=str(item.get("company_logo_url") or ""),
                cc_rec=cc_rec,
                portal_url=str(item.get("apply_target") or item.get("url") or ""),
                cached_stems=cached_stems,
            )
        return {"applications": apps}

    @router.get("/api/applications/summary")
    def api_applications_summary(stale_days: int = 7) -> dict[str, Any]:
        from ...stage4 import summarize_delivery_tracker

        return summarize_delivery_tracker(db, stale_days=stale_days)

    @router.post("/api/export-autofill")
    def api_export_autofill() -> dict[str, Any]:
        from ...stage4 import export_autofill_profile

        res = export_autofill_profile(cfg=load_user_config(), db=db)
        return {"status": "ok", **res}

    @router.get("/api/autofill/bundle")
    def api_autofill_bundle(limit: int = 12) -> dict[str, Any]:
        from ...stage4 import export_autofill_profile

        cur_cfg = load_user_config()
        export_res = export_autofill_profile(cfg=cur_cfg, db=db)
        backup_path = Path(str(export_res.get("backup_path") or ""))
        profiles: list[dict[str, Any]] = []
        if backup_path.is_file():
            raw = json.loads(backup_path.read_text(encoding="utf-8"))
            profiles = list(((raw.get("data") or {}).get("resumeProfiles")) or [])

        bounded = max(1, min(int(limit), 30))
        pkgs = db.list_packages_for_review(
            decision_filter="approved", job_type_filter="all", min_score=0, limit=bounded
        )
        if not pkgs:
            pkgs = db.list_packages_for_review(
                decision_filter="pending", job_type_filter="all", min_score=0, limit=bounded
            )
        pkg_summaries = [
            {
                "package_id": int(p["package_id"]),
                "company": p.get("company") or "",
                "title": p.get("title") or "",
                "job_type": p.get("job_type") or "",
                "score": int(p.get("score") or 0),
                "url": p.get("url") or "",
                "greeting": p.get("greeting") or "",
                "qa": p.get("qa") or {},
            }
            for p in pkgs
        ]
        return {
            "status": "ok",
            "profiles": profiles,
            "packages": pkg_summaries,
            "basic_fields_filled": export_res.get("basic_fields_filled", 0),
        }

    @router.post("/api/prepare-delivery")
    def api_prepare_delivery(enrich: bool = True) -> dict[str, Any]:
        from ...stage4 import prepare_delivery_bundles

        res = prepare_delivery_bundles(db, output_root=resolved_output, enrich_ncss=enrich)
        return {
            "status": "ok",
            "ready_root": res["ready_root"],
            "checklist_path": res["checklist_path"],
            "prepared_count": res["prepared_count"],
            "enriched_count": res["enriched_count"],
            "staged_pdfs": res["staged_pdfs"],
        }

    @router.post("/api/applications/{application_id}/open-edge")
    def api_open_application_in_edge(application_id: int) -> dict[str, Any]:
        from ...stage4 import open_application_in_edge

        rows = [a for a in db.list_applications(limit=500) if int(a["id"]) == application_id]
        if not rows:
            raise HTTPException(status_code=404, detail="Application not found")
        target = str(rows[0].get("apply_target") or rows[0].get("url") or "").strip()
        return open_application_in_edge(target)

    @router.post("/api/applications/{application_id}/status")
    def api_update_application(application_id: int, req: ApplicationStatusRequest) -> dict[str, Any]:
        try:
            res = db.update_application_status(
                application_id=application_id,
                status=req.status,
                notes=req.notes,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"status": "ok", **res}

    @router.post("/api/export-queue")
    def api_export_queue() -> dict[str, Any]:
        from ..digest import export_approved_queue

        res = export_approved_queue(db, output_dir=resolved_output / "digest")
        return {"status": "ok", **res}

    @router.post("/api/digest")
    def api_digest() -> dict[str, Any]:
        from ..digest import build_daily_digest

        cur_cfg = load_user_config()
        res = build_daily_digest(
            db,
            output_dir=resolved_output / "digest",
            min_score=cur_cfg.scoring.min_score_for_package,
            top_n=cur_cfg.scoring.daily_top_n,
            cfg=cur_cfg,
        )
        res.pop("digest_markdown", None)
        return {"status": "ok", **res}


    @router.get("/api/resume/templates")
    def api_resume_templates() -> dict[str, Any]:
        from ...stage2.pdf_render import get_resume_templates

        return {
            "status": "ok",
            "default_template": "executive_classic",
            "templates": get_resume_templates(),
        }

    def _parse_tailored_from_diff_md(diff_path: Path) -> dict[str, Any] | None:
        import re

        if not diff_path.is_file():
            return None
        try:
            text = diff_path.read_text(encoding="utf-8")
        except OSError:
            return None

        summary = ""
        sum_match = re.search(r"##\s*个人定位摘要\s*\n+>\s*(.+)", text)
        if sum_match:
            summary = sum_match.group(1).strip()

        # Stop before ## 未入选要点 so omitted bullets are never pulled back in
        selected_section = text.split("## 未入选要点")[0]
        selected: list[dict[str, str]] = []
        pattern = re.compile(
            r"###\s*`([^`]+)`[^\n]*\n(?:.*?-\s*\*\*定制输出\*\*:\s*([^\n]+))",
            re.DOTALL,
        )
        for m in pattern.finditer(selected_section):
            bid = m.group(1).strip()
            rewritten = m.group(2).strip()
            if bid and rewritten:
                selected.append({"id": bid, "rewritten": rewritten})

        if not selected:
            return None
        return {
            "summary": summary,
            "selected": selected,
            "template_id": "executive_classic",
            "source": "ai_diff",
        }

    def _load_profile_and_tailored(
        package_id: int,
        pkg: dict[str, Any],
        pdf_path: Path,
        cur_cfg: Any,
    ) -> tuple[Any, dict[str, Any]]:
        from ...master import (
            MasterBullet,
            MasterEducation,
            MasterExperience,
            MasterProfile,
            SkillItem,
        )

        mv = db.get_latest_master_version(prefer_real=True)
        if mv and mv.get("profile_json"):
            profile = MasterProfile.model_validate_json(str(mv["profile_json"]))
            all_bullets = [b for exp in profile.experiences for b in exp.bullets]
            default_tailored: dict[str, Any] = {
                "summary": f"针对 {pkg.get('company', '')} · {pkg.get('title', '')} 定制简历",
                "selected": [{"id": b.id, "rewritten": b.text} for b in all_bullets[:10]],
                "template_id": "executive_classic",
            }
        else:
            reasons_text = []
            for r in pkg.get("reasons") or []:
                if isinstance(r, dict):
                    ev = str(r.get("evidence") or "").strip()
                    if ev:
                        reasons_text.append(ev)
                elif isinstance(r, str) and r.strip():
                    reasons_text.append(r.strip())
            if not reasons_text:
                reasons_text = ["具备扎实的专业背景与岗位目标契合度，已完成本地 Fact-Check 校验。"]

            bullets = [MasterBullet(id=f"demo_{i+1}", text=txt, tags=[]) for i, txt in enumerate(reasons_text[:6])]
            profile = MasterProfile(
                version_tag="demo-fallback",
                education=MasterEducation(
                    school="示例高校",
                    college="信息与管理学院",
                    major=cur_cfg.profile.major or "计算机与数据科学",
                    degree=cur_cfg.profile.degree or "本科",
                    graduation_year=cur_cfg.profile.graduation_year or 2027,
                    period="2023.09 - 2027.06",
                    core_courses=["数据结构", "数据库原理", "统计学", "财务与业务分析"],
                ),
                certifications=["英语六级 CET-6"],
                experiences=[
                    MasterExperience(
                        id="exp_demo_1",
                        category="internship",
                        organization="核心项目与实习经历",
                        role=str(pkg.get("title") or "目标岗位匹配经历"),
                        period="2025.06 - 2026.08",
                        bullets=bullets,
                    )
                ],
                skills=[SkillItem(name="Python / SQL / Excel", level="熟练", category="核心工具")],
            )
            default_tailored = {
                "summary": f"针对 {pkg.get('company', '')} · {pkg.get('title', '')} 定制的一页 A4 简历。",
                "selected": [{"id": b.id, "rewritten": b.text} for b in bullets],
                "template_id": "executive_classic",
            }

        diff_tailored = _parse_tailored_from_diff_md(pdf_path.parent / "diff.md")
        tailored_file = pdf_path.parent / "tailored.json"
        if tailored_file.is_file():
            try:
                saved = json.loads(tailored_file.read_text(encoding="utf-8"))
                # Respect tailored.json if explicitly saved by user/AI; otherwise prefer authentic diff.md over raw fallback
                if (
                    isinstance(saved, dict)
                    and isinstance(saved.get("selected"), list)
                    and (saved.get("source") in {"user_saved", "ai_tailor"} or diff_tailored is None)
                ):
                    return profile, {
                        "summary": str(saved.get("summary") or (diff_tailored["summary"] if diff_tailored else default_tailored["summary"])),
                        "selected": [
                            {"id": str(x.get("id") or ""), "rewritten": str(x.get("rewritten") or "")}
                            for x in saved["selected"]
                            if isinstance(x, dict) and str(x.get("id") or "").strip()
                        ],
                        "template_id": str(saved.get("template_id") or "executive_classic"),
                        "source": str(saved.get("source") or "ai_tailor"),
                    }
            except (OSError, ValueError):
                pass
        if diff_tailored is not None:
            # Preserve template_id if tailored.json recorded a template switch
            if tailored_file.is_file():
                try:
                    saved_tpl = json.loads(tailored_file.read_text(encoding="utf-8")).get("template_id")
                    if saved_tpl:
                        diff_tailored["template_id"] = str(saved_tpl)
                except (OSError, ValueError):
                    pass
            return profile, diff_tailored
        return profile, default_tailored

    @router.get("/api/packages/{package_id}/resume-draft")
    def api_get_resume_draft(package_id: int) -> dict[str, Any]:
        from ...stage2.resume_skill import compute_ats_coverage, extract_jd_ats_keywords

        pkg = db.get_package_detail(package_id)
        if not pkg:
            raise HTTPException(status_code=404, detail="Package not found")

        pdf_raw = str(pkg.get("resume_pdf_path") or "").strip()
        pdf_path = Path(pdf_raw) if pdf_raw else (resolved_output / "packages" / f"pkg_{package_id}" / "resume.pdf")
        if not pdf_path.is_absolute():
            pdf_path = (ctx.root / pdf_path).resolve()

        cur_cfg = load_user_config()
        profile, tailored = _load_profile_and_tailored(package_id, pkg, pdf_path, cur_cfg)

        meta_map: dict[str, dict[str, str]] = {}
        for exp in profile.experiences:
            for b in exp.bullets:
                meta_map[b.id] = {
                    "org": exp.organization,
                    "role": exp.role,
                    "period": exp.period,
                    "original": b.text,
                }

        enriched = []
        for item in tailored.get("selected") or []:
            bid = str(item.get("id") or "")
            info = meta_map.get(bid, {})
            enriched.append(
                {
                    "id": bid,
                    "org": info.get("org", "经历要点"),
                    "role": info.get("role", ""),
                    "period": info.get("period", ""),
                    "original": info.get("original", ""),
                    "rewritten": str(item.get("rewritten") or info.get("original", "")),
                }
            )
        ats_kws = extract_jd_ats_keywords(str(pkg.get("jd_text") or ""), str(pkg.get("title") or ""))
        ats_cov = compute_ats_coverage(
            ats_kws,
            [
                str(tailored.get("summary") or ""),
                *(x["rewritten"] for x in enriched),
                *(s.name for s in profile.skills),
                *profile.certifications,
            ],
        )
        return {
            "status": "ok",
            "package_id": package_id,
            "template_id": str(tailored.get("template_id") or "executive_classic"),
            "summary": str(tailored.get("summary") or ""),
            "selected": enriched,
            "ats_report": {
                "must_have": ats_kws["must_have"],
                "nice_to_have": ats_kws["nice_to_have"],
                "coverage_pct": ats_cov["coverage_pct"],
                "hit_keywords": ats_cov["hit_keywords"],
                "missing_keywords": ats_cov["missing_keywords"],
                "gap_guidance": ats_cov["gap_guidance"],
            },
        }

    @router.post("/api/packages/{package_id}/resume-draft")
    def api_save_resume_draft(package_id: int, req: dict[str, Any]) -> dict[str, Any]:
        from ...stage2.pdf_render import (
            get_resume_templates,
            load_safe_display_contact,
            render_single_page_resume_pdf,
        )

        pkg = db.get_package_detail(package_id)
        if not pkg:
            raise HTTPException(status_code=404, detail="Package not found")

        pdf_raw = str(pkg.get("resume_pdf_path") or "").strip()
        pdf_path = Path(pdf_raw) if pdf_raw else (resolved_output / "packages" / f"pkg_{package_id}" / "resume.pdf")
        if not pdf_path.is_absolute():
            pdf_path = (ctx.root / pdf_path).resolve()

        cur_cfg = load_user_config()
        profile, prev_tailored = _load_profile_and_tailored(package_id, pkg, pdf_path, cur_cfg)

        valid_ids = {t["id"] for t in get_resume_templates()}
        template_id = str(req.get("template_id") or prev_tailored.get("template_id") or "executive_classic").strip()
        if template_id not in valid_ids:
            template_id = "executive_classic"

        raw_selected = req.get("selected")
        if not isinstance(raw_selected, list) or not raw_selected:
            raise HTTPException(status_code=400, detail="selected bullets must be a non-empty list")

        cleaned_selected = [
            {"id": str(item.get("id") or "").strip(), "rewritten": str(item.get("rewritten") or "").strip()}
            for item in raw_selected
            if isinstance(item, dict) and str(item.get("id") or "").strip() and str(item.get("rewritten") or "").strip()
        ]
        if not cleaned_selected:
            raise HTTPException(status_code=400, detail="At least one non-empty bullet is required")

        summary = str(req.get("summary") if req.get("summary") is not None else prev_tailored.get("summary", "")).strip()
        tailored_payload = {
            "summary": summary,
            "selected": cleaned_selected,
            "template_id": template_id,
        }
        pdf_path.parent.mkdir(parents=True, exist_ok=True)
        (pdf_path.parent / "tailored.json").write_text(
            json.dumps(tailored_payload, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        vault_raw = str(cur_cfg.profile.vault_dir or "./vault").strip()
        vault_dir = Path(vault_raw)
        if not vault_dir.is_absolute():
            vault_dir = (ctx.root / vault_dir).resolve()
        resume_dir_raw = str(cur_cfg.profile.resume_path or "").strip()
        fallback_resume_dir = Path(resume_dir_raw) if resume_dir_raw else None
        contact = load_safe_display_contact(vault_dir, fallback_resume_dir=fallback_resume_dir)
        meta = render_single_page_resume_pdf(
            profile=profile,
            tailored=tailored_payload,
            job={
                "company": pkg.get("company", ""),
                "title": pkg.get("title", ""),
                "cities": pkg.get("cities", []),
                "job_type": pkg.get("job_type", ""),
            },
            output_pdf_path=pdf_path,
            contact=contact,
            template_id=template_id,
        )
        return {"status": "ok", "package_id": package_id, "template_id": template_id, "pdf_meta": meta}

    @router.post("/api/packages/{package_id}/rerender")
    def api_rerender_package(package_id: int, req: dict[str, Any]) -> dict[str, Any]:
        from ...stage2.pdf_render import (
            get_resume_templates,
            load_safe_display_contact,
            render_single_page_resume_pdf,
        )

        pkg = db.get_package_detail(package_id)
        if not pkg:
            raise HTTPException(status_code=404, detail="Package not found")

        valid_ids = {t["id"] for t in get_resume_templates()}
        template_id = str(req.get("template_id") or "executive_classic").strip()
        if template_id not in valid_ids:
            raise HTTPException(status_code=400, detail=f"Unsupported template_id: {template_id}")

        pdf_raw = str(pkg.get("resume_pdf_path") or "").strip()
        pdf_path = Path(pdf_raw) if pdf_raw else (resolved_output / "packages" / f"pkg_{package_id}" / "resume.pdf")
        if not pdf_path.is_absolute():
            pdf_path = (ctx.root / pdf_path).resolve()

        cur_cfg = load_user_config()
        profile, tailored = _load_profile_and_tailored(package_id, pkg, pdf_path, cur_cfg)
        tailored["template_id"] = template_id
        pdf_path.parent.mkdir(parents=True, exist_ok=True)
        (pdf_path.parent / "tailored.json").write_text(
            json.dumps(tailored, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        # Keep resume_doc.json in sync so WYSIWYG hot-editor always opens with the newly chosen template!
        doc_file = pdf_path.parent / "resume_doc.json"
        if doc_file.is_file():
            try:
                existing_doc = json.loads(doc_file.read_text(encoding="utf-8"))
                if isinstance(existing_doc, dict):
                    tpl_meta = next((t for t in get_resume_templates() if t["id"] == template_id), None)
                    style = dict(existing_doc.get("style") or {})
                    style["templateId"] = template_id
                    if tpl_meta and tpl_meta.get("accent_hex"):
                        style["accentColor"] = tpl_meta["accent_hex"]
                    existing_doc["style"] = style
                    doc_file.write_text(json.dumps(existing_doc, ensure_ascii=False, indent=2), encoding="utf-8")
            except (OSError, ValueError):
                pass

        vault_raw = str(cur_cfg.profile.vault_dir or "./vault").strip()
        vault_dir = Path(vault_raw)
        if not vault_dir.is_absolute():
            vault_dir = (ctx.root / vault_dir).resolve()
        resume_dir_raw = str(cur_cfg.profile.resume_path or "").strip()
        fallback_resume_dir = Path(resume_dir_raw) if resume_dir_raw else None
        contact = load_safe_display_contact(vault_dir, fallback_resume_dir=fallback_resume_dir)
        meta = render_single_page_resume_pdf(
            profile=profile,
            tailored=tailored,
            job={
                "company": pkg.get("company", ""),
                "title": pkg.get("title", ""),
                "cities": pkg.get("cities", []),
                "job_type": pkg.get("job_type", ""),
            },
            output_pdf_path=pdf_path,
            contact=contact,
            template_id=template_id,
        )
        return {"status": "ok", "package_id": package_id, "template_id": template_id, "pdf_meta": meta}

    @router.get("/api/packages/{package_id}/resume-doc")
    def api_get_resume_doc(package_id: int, template_id: str | None = None) -> dict[str, Any]:
        from ...stage2.pdf_render import (
            get_resume_templates,
            group_skills_for_resume,
            load_safe_display_contact,
            normalize_template_id,
        )
        from ...stage2.resume_skill import (
            build_profile_with_ranked_skills,
            compute_ats_coverage,
            extract_jd_ats_keywords,
        )
        from ...stage2.tailor import ensure_balanced_experience_selection

        pkg = db.get_package_detail(package_id)
        if not pkg:
            raise HTTPException(status_code=404, detail="Package not found")

        pdf_raw = str(pkg.get("resume_pdf_path") or "").strip()
        pdf_path = Path(pdf_raw) if pdf_raw else (resolved_output / "packages" / f"pkg_{package_id}" / "resume.pdf")
        if not pdf_path.is_absolute():
            pdf_path = (ctx.root / pdf_path).resolve()

        cur_cfg = load_user_config()
        profile, tailored = _load_profile_and_tailored(package_id, pkg, pdf_path, cur_cfg)
        jd_text = str(pkg.get("jd_text") or "")
        job_title = str(pkg.get("title") or "")
        ranked_profile = build_profile_with_ranked_skills(profile, jd_text, job_title)

        vault_raw = str(cur_cfg.profile.vault_dir or "./vault").strip()
        vault_dir = Path(vault_raw)
        if not vault_dir.is_absolute():
            vault_dir = (ctx.root / vault_dir).resolve()
        resume_dir_raw = str(cur_cfg.profile.resume_path or "").strip()
        fallback_resume_dir = Path(resume_dir_raw) if resume_dir_raw else None
        contact = load_safe_display_contact(vault_dir, fallback_resume_dir=fallback_resume_dir)
        photo_data_url = str(contact.get("avatar_data_uri") or "").strip()

        doc_file = pdf_path.parent / "resume_doc.json"
        doc: dict[str, Any] | None = None
        if doc_file.is_file():
            try:
                loaded = json.loads(doc_file.read_text(encoding="utf-8"))
                if isinstance(loaded, dict) and isinstance(loaded.get("basic"), dict) and loaded.get("savedByUser") is True:
                    doc = loaded
            except (OSError, ValueError):
                doc = None

        if doc is not None:
            # Auto-backfill portrait photo & demoUrl if missing in previously saved resume_doc.json
            if not str(doc["basic"].get("photoDataUrl") or "").strip() and photo_data_url:
                doc["basic"]["photoDataUrl"] = photo_data_url
            resolved_demo_url = str(contact.get("demo_url") or ranked_profile.demo_url or "").strip()
            if not str(doc["basic"].get("demoUrl") or "").strip() and resolved_demo_url:
                doc["basic"]["demoUrl"] = resolved_demo_url
            if template_id:
                norm_tid = normalize_template_id(template_id)
                style = dict(doc.get("style") or {})
                if style.get("templateId") != norm_tid:
                    tpl_meta = next((t for t in get_resume_templates() if t["id"] == norm_tid), None)
                    style["templateId"] = norm_tid
                    if tpl_meta and tpl_meta.get("accent_hex"):
                        style["accentColor"] = tpl_meta["accent_hex"]
                    doc["style"] = style

        if doc is None:
            raw_selected = [x for x in (tailored.get("selected") or []) if isinstance(x, dict)]
            profile_bullet_ids = {b.id for exp in ranked_profile.experiences for b in exp.bullets}
            has_id_overlap = bool(
                raw_selected and ({str(x.get("id") or "") for x in raw_selected} & profile_bullet_ids)
            )
            if has_id_overlap:
                balanced_selected = ensure_balanced_experience_selection(
                    raw_selected,
                    ranked_profile,
                    jd_text=jd_text,
                    title=job_title,
                    max_total=8,
                )
            else:
                # Master resume was updated with new bullet IDs -> build balanced selection from active MasterProfile
                balanced_selected = ensure_balanced_experience_selection(
                    [],
                    ranked_profile,
                    jd_text=jd_text,
                    title=job_title,
                    max_total=8,
                )
            selected_map = {str(x.get("id") or ""): str(x.get("rewritten") or "") for x in balanced_selected}
            selected_order = {str(x.get("id") or ""): i for i, x in enumerate(balanced_selected)}
            internships = []
            projects = []
            for exp in ranked_profile.experiences:
                matched_bullets = [
                    {
                        "id": b.id,
                        "original": b.text,
                        "text": selected_map[b.id],
                        "_ord": selected_order.get(b.id, 999),
                    }
                    for b in exp.bullets
                    if b.id in selected_map
                ]
                matched_bullets.sort(key=lambda item: item["_ord"])
                bullets = [
                    {"id": item["id"], "original": item["original"], "text": item["text"]}
                    for item in matched_bullets
                ]
                if not bullets:
                    continue
                entry = {
                    "id": exp.id,
                    "org": exp.organization,
                    "role": exp.role,
                    "period": exp.period,
                    "bullets": bullets,
                }
                if exp.category == "internship":
                    internships.append(entry)
                else:
                    projects.append(entry)

            from ...stage2.pdf_render import _build_tag_pills

            tag_pills = [lbl for lbl, _ in _build_tag_pills(ranked_profile, contact)]
            edu = ranked_profile.education
            cities = pkg.get("cities") or []
            city_str = " / ".join(cities[:2]) if isinstance(cities, list) and cities else (contact.get("city_intent") or "中国")
            resolved_demo_url = str(contact.get("demo_url") or ranked_profile.demo_url or "").strip()
            grouped_skills = group_skills_for_resume(ranked_profile.skills, max_groups=4, max_items_per_group=5)
            doc = {
                "basic": {
                    "name": contact.get("name") or "求职者",
                    "targetRole": job_title or "求职意向岗位",
                    "companyTarget": str(pkg.get("company") or ""),
                    "location": contact.get("city_intent") or city_str,
                    "phone": contact.get("phone") or "",
                    "email": contact.get("email") or "",
                    "demoUrl": resolved_demo_url,
                    "politicalStatus": contact.get("political_status") or "",
                    "status": f"{edu.graduation_year}届{edu.degree}学历（{edu.period}）" if edu.graduation_year else "",
                    "photoDataUrl": photo_data_url,
                    "tagPills": tag_pills,
                },
                "education": [
                    {
                        "id": "edu_1",
                        "school": edu.school,
                        "college": edu.college,
                        "major": edu.major,
                        "degree": edu.degree,
                        "period": edu.period,
                        "courses": "、".join(edu.core_courses[:10]) if edu.core_courses else "",
                    }
                ],
                "internships": internships,
                "projects": projects,
                "skills": grouped_skills,
                "certifications": list(ranked_profile.certifications),
                "summary": str(tailored.get("summary") or ""),
                "customSections": [],
                "style": {
                    "templateId": normalize_template_id(template_id or str(tailored.get("template_id") or "obsidian_column")),
                    "accentColor": next(
                        (
                            t["accent_hex"]
                            for t in get_resume_templates()
                            if t["id"] == normalize_template_id(template_id or str(tailored.get("template_id") or "obsidian_column"))
                        ),
                        "#1B2430",
                    ),
                    "fontFamily": "sans",
                    "fontSize": 10.5,
                    "lineHeight": 1.4,
                    "sectionGap": 10,
                    "pagePadding": 22,
                },
                "modules": [
                    {"id": "education", "label": "教育背景", "visible": True},
                    {"id": "internships", "label": "实习经历", "visible": bool(internships)},
                    {"id": "projects", "label": "项目与实训", "visible": bool(projects)},
                    {"id": "skills", "label": "专业技能", "visible": True},
                    {"id": "certifications", "label": "资格证书", "visible": bool(ranked_profile.certifications)},
                    {"id": "summary", "label": "自我定位", "visible": False},
                ],
            }

        ats_kws = extract_jd_ats_keywords(jd_text, job_title)
        all_texts = [
            str(doc.get("summary") or ""),
            *(
                str(b.get("text") or "")
                for sec in ("internships", "projects")
                for exp in (doc.get(sec) or [])
                for b in (exp.get("bullets") or [])
            ),
            *(str(s.get("name") or "") for s in (doc.get("skills") or [])),
            *(str(c) for c in (doc.get("certifications") or [])),
        ]
        ats_cov = compute_ats_coverage(ats_kws, all_texts)
        return {
            "status": "ok",
            "package_id": package_id,
            "doc": doc,
            "ats_report": {
                "must_have": ats_kws["must_have"],
                "nice_to_have": ats_kws["nice_to_have"],
                "coverage_pct": ats_cov["coverage_pct"],
                "hit_keywords": ats_cov["hit_keywords"],
                "missing_keywords": ats_cov["missing_keywords"],
                "gap_guidance": ats_cov["gap_guidance"],
            },
        }

    @router.post("/api/packages/{package_id}/resume-doc")
    def api_save_resume_doc(package_id: int, req: dict[str, Any]) -> dict[str, Any]:
        from ...stage2.pdf_render import normalize_template_id, render_html_to_pdf_file

        pkg = db.get_package_detail(package_id)
        if not pkg:
            raise HTTPException(status_code=404, detail="Package not found")

        doc = req.get("doc")
        rendered_html = str(req.get("rendered_html") or "").strip()
        if not isinstance(doc, dict) or not rendered_html:
            raise HTTPException(status_code=400, detail="doc and rendered_html are required")

        pdf_raw = str(pkg.get("resume_pdf_path") or "").strip()
        pdf_path = Path(pdf_raw) if pdf_raw else (resolved_output / "packages" / f"pkg_{package_id}" / "resume.pdf")
        if not pdf_path.is_absolute():
            pdf_path = (ctx.root / pdf_path).resolve()

        pdf_path.parent.mkdir(parents=True, exist_ok=True)
        doc_to_save = {**doc, "savedByUser": True}
        (pdf_path.parent / "resume_doc.json").write_text(
            json.dumps(doc_to_save, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )

        style = doc.get("style") or {}
        template_id = normalize_template_id(str(style.get("templateId") or "obsidian_column"))
        # Keep tailored.json in sync for compatibility with batch/template tools
        flat_bullets = [
            {"id": str(b.get("id") or f"b_{i}"), "rewritten": str(b.get("text") or "")}
            for sec in ("internships", "projects")
            for exp in (doc.get(sec) or [])
            for i, b in enumerate(exp.get("bullets") or [])
            if str(b.get("text") or "").strip()
        ]
        (pdf_path.parent / "tailored.json").write_text(
            json.dumps(
                {
                    "summary": str(doc.get("summary") or ""),
                    "selected": flat_bullets,
                    "template_id": template_id,
                    "source": "user_saved",
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )

        meta = render_html_to_pdf_file(rendered_html, pdf_path, template_id=template_id)
        return {"status": "ok", "package_id": package_id, "template_id": template_id, "pdf_meta": meta}

    @router.post("/api/packages/{package_id}/polish-bullet")
    def api_polish_resume_bullet(package_id: int, req: dict[str, Any]) -> dict[str, Any]:
        from ...llm import build_llm_provider
        from ...stage2.resume_skill import polish_single_bullet_with_skill

        pkg = db.get_package_detail(package_id)
        if not pkg:
            raise HTTPException(status_code=404, detail="Package not found")

        original_text = str(req.get("original") or req.get("rewritten") or "").strip()
        current_text = str(req.get("rewritten") or original_text).strip()
        if not current_text:
            raise HTTPException(status_code=400, detail="rewritten bullet text is required")

        cur_cfg = load_user_config()
        try:
            llm = build_llm_provider(cur_cfg)
            res = polish_single_bullet_with_skill(
                llm,
                original_text=original_text,
                current_text=current_text,
                job={
                    "company": pkg.get("company", ""),
                    "title": pkg.get("title", ""),
                    "job_type": pkg.get("job_type", ""),
                    "jd_text": pkg.get("jd_text", ""),
                },
                model_override=cur_cfg.llm.default_model or None,
            )
            return {"status": "ok", "package_id": package_id, **res}
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"AI 润色调用失败（请检查模型 Key 与网络）: {exc}") from exc

    @router.get("/api/outreach/candidates")
    def api_outreach_candidates(daily_cap: int = 25) -> dict[str, Any]:
        from ...stage4.hr_outreach import list_outreach_candidates

        bounded_cap = max(1, min(60, int(daily_cap)))
        cur_cfg = load_user_config()
        return list_outreach_candidates(
            db,
            major=cur_cfg.profile.major,
            grad_year=cur_cfg.profile.graduation_year,
            daily_cap=bounded_cap,
        )

    @router.post("/api/outreach/execute")
    def api_outreach_execute(req: dict[str, Any]) -> dict[str, Any]:
        from ...stage4.hr_outreach import execute_outreach_batch

        items = req.get("items") or []
        if not isinstance(items, list):
            raise HTTPException(status_code=400, detail="items must be a list")
        cdp_port = int(req.get("cdp_port") or 9222)
        daily_cap = max(1, min(50, int(req.get("daily_cap") or 25)))
        send_resume = bool(req.get("send_resume_when_allowed", True))
        return execute_outreach_batch(
            db,
            items=items,
            cdp_url=f"http://127.0.0.1:{cdp_port}",
            send_resume_when_allowed=send_resume,
            daily_cap=daily_cap,
        )

    @router.post("/api/jobs/{job_id}/tailor")
    def api_tailor_single_job(job_id: int) -> dict[str, Any]:
        from ...config import get_code_root
        from ...stage5.daily_cycle import tailor_single_job

        cur_cfg = load_user_config()
        prompts_dir = get_code_root() / "prompts"
        if not prompts_dir.is_dir():
            prompts_dir = ctx.root / "prompts"
        try:
            return tailor_single_job(
                db,
                cur_cfg,
                job_id=job_id,
                output_root=resolved_output,
                prompts_root=prompts_dir,
                root=ctx.root,
            )
        except LookupError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"定制简历生成失败：{exc}") from exc

    return router
