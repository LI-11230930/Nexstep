"""Stage 3.2 & 5: single-command daily pipeline orchestration with runs audit logging."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any

import httpx

from ..config import UserConfig, get_project_root, load_user_config
from ..db import Database
from ..llm.base import LLMProvider
from ..llm.openai_compat import build_llm_provider
from ..master import MasterProfile, QABank
from ..notifications import dispatch_notification
from ..progress import update_progress_artifacts
from ..sources.campus_site_readonly import CampusSiteReadonlyAdapter
from ..sources.edge_takeover import (
    collect_from_open_edge_cdp,
    collect_portal_sweep_cdp,
    collect_zhipin_sweep_cdp,
)
from ..sources.ncss import NcssPublicAdapter
from ..sources.nowcoder import NowcoderPublicAdapter
from ..sources.shixiseng import ShixisengPublicAdapter
from ..sources.zhaopin_public import ZhaopinPublicAdapter
from ..stage2.prefilter import select_prefilter_candidates
from ..stage2.tailor import build_package_for_match
from ..stage3.digest import build_daily_digest, render_daily_email_html, send_qq_email_digest
from ..stage4.delivery import cleanup_restricted_university_jobs, prepare_delivery_bundles
from .analytics import build_weekly_report, collect_reminders


def _run_public_sync_step(db: Database, cfg: UserConfig) -> dict[str, Any]:
    """Run polite public/readonly ingestion adapters cleanly, isolating per-source failures."""
    step: dict[str, Any] = {"sources": {}, "errors": []}
    exclude_social = True

    campus_path_str = (cfg.data_sources.campus_site_jobs_path or "").strip()
    campus_path = Path(campus_path_str) if campus_path_str else None
    if campus_path and campus_path.is_file():
        try:
            campus_jobs = list(
                CampusSiteReadonlyAdapter(campus_path, exclude_social=exclude_social).fetch_jobs()
            )
            step["sources"]["campus_site"] = db.upsert_jobs(campus_jobs)
        except (OSError, ValueError) as exc:  # pragma: no cover - defensive runtime guard
            step["errors"].append(f"campus_site: {exc}")

    if cfg.data_sources.enable_extra_public_sources:
        from ..sources.ciiczhaopin import CiicZhaopinPublicAdapter
        from ..sources.deepoffer import DeepOfferPublicAdapter
        from ..sources.wecruit import (
            DEFAULT_WECRUIT_PORTALS,
            WeCruitPublicAdapter,
            extract_wecruit_portals_from_pairs,
        )

        deepoffer_adapter = DeepOfferPublicAdapter(max_pages=2, exclude_social=exclude_social)
        try:
            deepoffer_rows = list(deepoffer_adapter.fetch_jobs())
            step["sources"][deepoffer_adapter.source_name] = {
                "fetched": len(deepoffer_rows),
                **db.upsert_jobs(deepoffer_rows),
            }
        except (httpx.HTTPError, OSError, ValueError) as exc:  # pragma: no cover - defensive runtime guard
            step["errors"].append(f"{deepoffer_adapter.source_name}: {exc}")
            step["sources"][deepoffer_adapter.source_name] = {
                "fetched": 0,
                "inserted": 0,
                "updated": 0,
                "skipped": 0,
            }

        db_wecruit_pairs = db.list_portal_urls("%wecruit.hotjob.cn/SU%", limit=120)
        discovered_portals = extract_wecruit_portals_from_pairs(
            [*deepoffer_adapter.discovered_wecruit_portals, *db_wecruit_pairs]
        )
        merged_portals = [*discovered_portals, *DEFAULT_WECRUIT_PORTALS]

        adapters = (
            NcssPublicAdapter(max_pages=1),
            NowcoderPublicAdapter(max_pages=1, exclude_social=exclude_social),
            ZhaopinPublicAdapter(max_pages=1, exclude_social=exclude_social),
            ShixisengPublicAdapter(max_pages=1, enrich_detail_limit=25),
            WeCruitPublicAdapter(
                portals=merged_portals,
                max_portals=20,
                max_pages_per_portal=2,
                page_size=20,
                exclude_social=exclude_social,
            ),
            CiicZhaopinPublicAdapter(max_pages=2, exclude_social=exclude_social),
        )

        def _fetch_adapter(adapter: Any) -> tuple[str, list[dict[str, Any]], Exception | None]:
            try:
                return adapter.source_name, list(adapter.fetch_jobs()), None
            except (httpx.HTTPError, OSError, ValueError) as exc:  # pragma: no cover - defensive network guard
                return adapter.source_name, [], exc

        with ThreadPoolExecutor(max_workers=min(4, len(adapters))) as pool:
            fetched_results = list(pool.map(_fetch_adapter, adapters))

        for source_name, rows, exc in fetched_results:
            if exc is not None:
                step["errors"].append(f"{source_name}: {exc}")
                continue
            step["sources"][source_name] = {
                "fetched": len(rows),
                **db.upsert_jobs(rows),
            }

    step["expired_archived"] = db.archive_expired_jobs()["archived"]
    return step


def run_all_detected_sources_sync(
    db: Database,
    cfg: UserConfig,
    *,
    root: Path | None = None,
    cdp_url: str = "http://127.0.0.1:9222",
) -> dict[str, Any]:
    """One-click all-sources sync: runs migrated campus native adapters + all public adapters + any auto-detected local/browser feeds."""
    from ..sources.campus_native import (
        AutoLocalCsvAdapter,
        GiveMeOCPublicAdapter,
        NeteaseCareersPublicAdapter,
        TencentCareersPublicAdapter,
    )

    base_root = root or Path.cwd()
    step = _run_public_sync_step(db, cfg)
    detected: list[str] = list(step.get("sources", {}).keys())

    # 1. Run migrated standalone campus-site native adapters (independent of external campus site)
    cookie_candidates = [
        base_root / "local" / "givemeoc_cookies.json",
        base_root / "data" / "givemeoc_cookies.json",
    ]
    campus_cfg_path = (cfg.data_sources.campus_site_jobs_path or "").strip()
    if campus_cfg_path:
        cookie_candidates.append(Path(campus_cfg_path).parent / "givemeoc_cookies.json")
    cookie_file = next((p for p in cookie_candidates if p.is_file()), None)

    native_adapters = (
        TencentCareersPublicAdapter(max_pages=3, page_size=30, exclude_social=True),
        NeteaseCareersPublicAdapter(max_pages=3, page_size=30, exclude_social=True),
        GiveMeOCPublicAdapter(max_pages=4, exclude_social=True, cookie_path=cookie_file),
    )

    def _run_native(adapter: Any) -> tuple[str, list[dict[str, Any]], Exception | None]:
        try:
            return adapter.source_name, list(adapter.fetch_jobs()), None
        except (httpx.HTTPError, OSError, ValueError) as exc:
            return adapter.source_name, [], exc

    with ThreadPoolExecutor(max_workers=len(native_adapters)) as pool:
        native_results = list(pool.map(_run_native, native_adapters))

    for source_name, rows, exc in native_results:
        detected.append(source_name)
        if exc is not None:
            step["errors"].append(f"{source_name}: {exc}")
            continue
        step["sources"][source_name] = {
            "fetched": len(rows),
            **db.upsert_jobs(rows),
        }

    # 2. Auto-detect any local CSV files (extra_csv_paths + local/imports/*.csv + campus site sibling 数据/*.csv)
    csv_candidates: list[Path] = []
    for raw_csv in cfg.data_sources.extra_csv_paths:
        p = Path(raw_csv)
        if not p.is_absolute():
            p = (base_root / p).resolve()
        if p.is_file():
            csv_candidates.append(p)
    for folder in (base_root / "local" / "imports", base_root / "data" / "imports"):
        if folder.is_dir():
            csv_candidates.extend(sorted(folder.glob("*.csv")))
    if campus_cfg_path:
        sibling_csv_dir = Path(campus_cfg_path).parent.parent / "数据"
        if sibling_csv_dir.is_dir():
            csv_candidates.extend(sorted(sibling_csv_dir.glob("*.csv")))

    unique_csvs = list(dict.fromkeys(csv_candidates))
    if unique_csvs:
        detected.append(f"local_csv({len(unique_csvs)})")
        try:
            csv_rows = list(AutoLocalCsvAdapter(unique_csvs, exclude_social=True).fetch_jobs())
            step["sources"]["local_csv"] = {
                "files": [p.name for p in unique_csvs],
                "fetched": len(csv_rows),
                **db.upsert_jobs(csv_rows),
            }
        except (OSError, ValueError) as exc:
            step["errors"].append(f"local_csv: {exc}")

    # 3. Auto-detect Edge CDP 9222 logged-in tabs + Boss直聘 sweep
    edge_res = _run_edge_takeover_step(
        db,
        cdp_url=cdp_url,
        snapshot_dir=base_root / "data" / "inbox",
        edge_sweep=False,
        cfg=cfg,
        root=base_root,
        auto_launch_cdp=True,
    )
    if edge_res.get("active") or edge_res.get("cdp_available"):
        detected.append("edge_cdp_tabs")
        step["sources"]["edge_cdp_tabs"] = edge_res

    total_inserted = sum(
        int(v.get("inserted", 0)) for v in step["sources"].values() if isinstance(v, dict)
    )
    total_updated = sum(
        int(v.get("updated", 0)) for v in step["sources"].values() if isinstance(v, dict)
    )
    return {
        "status": "ok",
        "detected_sources": list(dict.fromkeys(detected)),
        "sources_count": len(step["sources"]),
        "total_inserted": total_inserted,
        "total_updated": total_updated,
        "expired_archived": step.get("expired_archived", 0),
        "sources": step["sources"],
        "errors": step["errors"],
    }


def _probe_edge_cdp(cdp_url: str) -> bool:
    version_url = f"{cdp_url.rstrip('/')}/json/version"
    try:
        with httpx.Client(trust_env=False, timeout=1.5) as client:
            resp = client.get(version_url)
            return resp.status_code == 200
    except (httpx.HTTPError, OSError):
        return False


def _run_edge_takeover_step(
    db: Database,
    *,
    cdp_url: str = "http://127.0.0.1:9222",
    snapshot_dir: Path | None = None,
    edge_sweep: bool = False,
    max_scrolls: int = 12,
    max_pages: int = 2,
    cfg: UserConfig | None = None,
    root: Path | None = None,
    auto_launch_cdp: bool = True,
) -> dict[str, Any]:
    """Capture jobs from Edge 9222 CDP tabs + Boss直聘 polite sweep (auto-launching persistent Edge if needed)."""
    import os
    import time

    resolved_root = (root or get_project_root()).resolve()
    cdp_ready = _probe_edge_cdp(cdp_url)
    auto_launched = False
    if (
        not cdp_ready
        and auto_launch_cdp
        and not os.getenv("PYTEST_CURRENT_TEST")
        and (resolved_root / "local" / "edge_profile").is_dir()
    ):
        from ..launcher import launch_cdp_browser

        launch_res = launch_cdp_browser(
            url="https://www.zhipin.com/web/geek/jobs?experience=108",
            root=resolved_root,
        )
        if launch_res.get("ok"):
            auto_launched = True
            for _ in range(16):
                time.sleep(0.5)
                if _probe_edge_cdp(cdp_url):
                    cdp_ready = True
                    break

    if not cdp_ready:
        return {
            "active": False,
            "cdp_available": False,
            "skipped": True,
            "cdp_url": cdp_url,
            "reason": "edge_cdp_not_detected",
        }

    try:
        from playwright.sync_api import Error as PlaywrightError
    except ImportError:  # pragma: no cover
        PlaywrightError = RuntimeError

    step: dict[str, Any] = {
        "active": True,
        "cdp_available": True,
        "auto_launched": auto_launched,
        "skipped": False,
        "cdp_url": cdp_url,
        "tabs_extracted": 0,
        "tabs_inserted": 0,
        "tabs_updated": 0,
        "zhipin_extracted": 0,
        "zhipin_inserted": 0,
        "zhipin_updated": 0,
        "zhipin_gated": False,
        "sweep_extracted": 0,
        "sweep_inserted": 0,
        "sweep_updated": 0,
        "inserted": 0,
        "updated": 0,
        "errors": [],
    }
    try:
        tab_res = collect_from_open_edge_cdp(
            cdp_url=cdp_url,
            site_filter="auto",
            save_snapshot_dir=snapshot_dir,
            max_scrolls=max_scrolls,
            max_pages=max_pages,
            exclude_social=False,
        )
        tab_jobs = tab_res.get("jobs") or []
        counts = db.upsert_jobs(tab_jobs)
        step["tabs"] = tab_res.get("tabs") or []
        step["tabs_extracted"] = len(tab_jobs)
        step["tabs_inserted"] = counts["inserted"]
        step["tabs_updated"] = counts["updated"]
    except (PlaywrightError, httpx.HTTPError, OSError, RuntimeError, ValueError) as exc:
        step["errors"].append(f"takeover_tabs: {exc}")

    # Always perform a polite Boss直聘 campus/intern sweep over the active CDP session
    resolved_cfg = cfg or load_user_config()
    zp_ins = 0
    zp_upd = 0

    def _on_zp_batch(batch_jobs: list[dict[str, Any]]) -> None:
        nonlocal zp_ins, zp_upd
        c = db.upsert_jobs(batch_jobs)
        zp_ins += c["inserted"]
        zp_upd += c["updated"]

    try:
        zp_res = collect_zhipin_sweep_cdp(
            cdp_url=cdp_url,
            keywords=list(resolved_cfg.profile.target_roles or []) or [resolved_cfg.profile.major or "管培生"],
            cities=list(resolved_cfg.preferences.primary_cities or []) or ["全国"],
            save_snapshot_dir=snapshot_dir,
            max_queries=3,
            max_scrolls=min(max_scrolls, 5),
            on_batch=_on_zp_batch,
        )
        step["zhipin_queries"] = zp_res.get("queries") or []
        step["zhipin_extracted"] = len(zp_res.get("jobs") or [])
        step["zhipin_inserted"] = zp_ins
        step["zhipin_updated"] = zp_upd
        step["zhipin_gated"] = bool(zp_res.get("gated"))
    except (PlaywrightError, httpx.HTTPError, OSError, RuntimeError, ValueError) as exc:
        step["errors"].append(f"zhipin_sweep: {exc}")

    if edge_sweep:
        ins = 0
        upd = 0

        def _on_batch(batch_jobs: list[dict[str, Any]]) -> None:
            nonlocal ins, upd
            c = db.upsert_jobs(batch_jobs)
            ins += c["inserted"]
            upd += c["updated"]

        try:
            sw_res = collect_portal_sweep_cdp(
                cdp_url=cdp_url,
                site_filter="all",
                save_snapshot_dir=snapshot_dir,
                max_scrolls=min(max_scrolls, 8),
                exclude_social=True,
                on_batch=_on_batch,
            )
            step["sweep_queries"] = len(sw_res.get("queries") or [])
            step["sweep_extracted"] = len(sw_res.get("jobs") or [])
            step["sweep_inserted"] = ins
            step["sweep_updated"] = upd
        except (PlaywrightError, httpx.HTTPError, OSError, RuntimeError, ValueError) as exc:
            step["errors"].append(f"takeover_sweep: {exc}")

    step["inserted"] = step["tabs_inserted"] + step["zhipin_inserted"] + step["sweep_inserted"]
    step["updated"] = step["tabs_updated"] + step["zhipin_updated"] + step["sweep_updated"]
    return step


def run_daily_cycle(
    db: Database,
    *,
    cfg: UserConfig | None = None,
    output_root: Path | None = None,
    prompts_root: Path | None = None,
    sync_sources: bool = True,
    sync_edge: bool = True,
    cdp_url: str = "http://127.0.0.1:9222",
    edge_sweep: bool = False,
    run_prefilter: bool = True,
    run_llm: bool = True,
    match_limit: int = 15,
    package_limit: int = 6,
    job_type: str = "all",
    allow_nationwide: bool = False,
    stale_days: int = 7,
    deadline_days: int = 7,
    send_email: bool = False,
    send_reminder: bool = False,
    sync_relay: bool = True,
    llm_provider: LLMProvider | None = None,
    refresh_progress: bool = True,
) -> dict[str, Any]:
    """Execute one auditable daily cycle: public+Edge sync -> cleanup -> prefilter/Stage 2 -> Stage 5."""
    resolved_cfg = cfg or load_user_config()
    root = get_project_root()
    resolved_output = output_root or (root / "output")
    resolved_prompts = prompts_root or (root / "prompts")

    db.init_schema()
    run_id = db.start_run("daily_cycle")
    steps: dict[str, Any] = {}

    try:
        if sync_sources:
            steps["sync"] = _run_public_sync_step(db, resolved_cfg)
        else:
            steps["sync"] = {"skipped": True}

        if sync_edge:
            steps["edge_takeover"] = _run_edge_takeover_step(
                db,
                cdp_url=cdp_url,
                snapshot_dir=root / "data" / "inbox",
                edge_sweep=edge_sweep,
                cfg=resolved_cfg,
                root=root,
                auto_launch_cdp=True,
            )
        else:
            steps["edge_takeover"] = {"skipped": True}

        steps["cleanup_restricted"] = cleanup_restricted_university_jobs(db)

        master_row = db.get_latest_master_version()
        active_master_id = int(master_row["id"]) if master_row is not None else None

        if run_prefilter:
            candidates_with_meta, pf_stats = select_prefilter_candidates(
                db,
                resolved_cfg,
                limit=match_limit,
                allow_nationwide=allow_nationwide,
                mark_filtered_out=False,
                job_type_filter=job_type,
                exclude_matched_master_id=active_master_id,
            )
            steps["prefilter"] = pf_stats
        else:
            candidates_with_meta = []
            steps["prefilter"] = {"skipped": True}

        stage2_summary: dict[str, Any] = {"skipped": not run_llm, "packages_built": 0}
        if run_llm:
            if master_row is None:
                stage2_summary = {"skipped": True, "reason": "missing_master_version", "packages_built": 0}
            else:
                profile = MasterProfile.model_validate_json(master_row["profile_json"])
                qa_bank = QABank.model_validate_json(master_row["qa_bank_json"])
                master_id = int(master_row["id"])
                provider = llm_provider or build_llm_provider(resolved_cfg, project_root=root)

                from concurrent.futures import ThreadPoolExecutor, as_completed

                from ..filters import compile_custom_filter

                candidate_jobs = [j for j, _ in candidates_with_meta]
                cc_stats = {"skipped": True, "mode": "fast_batch"}

                # Deterministic local prefilter scoring only (LLM is reserved strictly for resume tailoring)
                cf = resolved_cfg.preferences.custom_filter
                cf_compiled = compile_custom_filter(resolved_cfg) if cf.enabled else None
                meta_by_id = {int(j["id"]): meta for j, meta in candidates_with_meta}
                effective_min_score = (
                    int(cf.min_display_score)
                    if cf.enabled
                    else int(resolved_cfg.scoring.min_score_for_package)
                )
                scored_count = 0
                high_count = 0
                for j in candidate_jobs:
                    jid = int(j["id"])
                    pf_meta = meta_by_id.get(jid)
                    if cf_compiled is not None:
                        ev = cf_compiled.evaluate(j)
                        score_val = max(0, min(100, int(ev["effective_score"])))
                        reasons = [
                            f"{h['name']}"
                            + (
                                f"+{h['score_delta']}"
                                if h["score_delta"] > 0
                                else (str(h["score_delta"]) if h["score_delta"] < 0 else "")
                            )
                            for h in ev["hits"]
                        ] or ["命中自定义初筛规则"]
                    else:
                        raw_pf = int(getattr(pf_meta, "priority_score", 70) or 70)
                        score_val = max(50, min(98, raw_pf))
                        reasons = list(getattr(pf_meta, "reasons", None) or ["通过本地初筛规则"])
                    db.insert_match(
                        job_id=jid,
                        master_version_id=master_id,
                        rule_pass=True,
                        score=score_val,
                        reasons=reasons,
                        gaps=[],
                        strategy={"source": "local_prefilter"},
                        model="local_prefilter",
                        prompt_version="prefilter-v1",
                    )
                    scored_count += 1
                    if score_val >= effective_min_score:
                        high_count += 1
                match_stats = {
                    "scored": scored_count,
                    "high_score_count": high_count,
                    "mode": "local_prefilter_only",
                }
                raw_pending_pairs = db.get_matches_needing_packages(
                    master_version_id=master_id,
                    min_score=effective_min_score if cf_compiled is None else 0,
                    limit=max(package_limit * 10, 200),
                )
                # Global uniqueness guard: skip jobs already in review, queue, or trash (by job_id or company+title)
                deduped_raw_pairs: list[tuple[dict[str, Any], dict[str, Any]]] = []
                seen_batch_keys: set[tuple[str, str]] = set()
                for job_dict, match_row in raw_pending_pairs:
                    c_norm = str(job_dict.get("company") or "").strip().lower()
                    t_norm = str(job_dict.get("title") or "").strip().lower()
                    bkey = (c_norm, t_norm) if (c_norm and t_norm) else (f"job:{job_dict.get('id')}", "")
                    if bkey in seen_batch_keys:
                        continue
                    if db.find_existing_package_location(
                        job_id=int(job_dict["id"]),
                        company=str(job_dict.get("company") or ""),
                        title=str(job_dict.get("title") or ""),
                    ) is not None:
                        continue
                    seen_batch_keys.add(bkey)
                    deduped_raw_pairs.append((job_dict, match_row))
                raw_pending_pairs = deduped_raw_pairs
                if cf_compiled is not None:
                    filtered_pairs: list[tuple[int, dict[str, Any], dict[str, Any]]] = []
                    for job_dict, match_row in raw_pending_pairs:
                        ev = cf_compiled.evaluate(job_dict)
                        if not ev["passed"]:
                            continue
                        eff = int(ev["effective_score"])
                        if eff < effective_min_score:
                            continue
                        updated_match = dict(match_row)
                        updated_match["score"] = eff
                        filtered_pairs.append((eff, job_dict, updated_match))
                    filtered_pairs.sort(key=lambda x: (x[0], int(x[2].get("id") or 0)), reverse=True)
                    pending_pairs = [(j, m) for _, j, m in filtered_pairs[:package_limit]]
                else:
                    pending_pairs = raw_pending_pairs[:package_limit]
                built_count = 0
                tailor_errors: list[str] = []

                def _build_one(pair: tuple[dict[str, Any], dict[str, Any]]) -> dict[str, Any]:
                    job_dict, match_row = pair
                    return build_package_for_match(
                        db=db,
                        cfg=resolved_cfg,
                        llm=provider,
                        prompts_root=resolved_prompts,
                        output_root=resolved_output,
                        job=job_dict,
                        match_row=match_row,
                        master_version_id=master_id,
                        profile=profile,
                        qa_bank=qa_bank,
                        max_retries=0,
                        render_pdf=False,
                    )

                if pending_pairs:
                    max_workers = min(15, len(pending_pairs))
                    with ThreadPoolExecutor(max_workers=max_workers) as pool:
                        futs = [pool.submit(_build_one, pair) for pair in pending_pairs]
                        for fut in as_completed(futs):
                            try:
                                fut.result()
                                built_count += 1
                            except Exception as exc:  # noqa: BLE001 — isolate single job failure
                                tailor_errors.append(str(exc)[:160])

                stage2_summary = {
                    "skipped": False,
                    "company_check": cc_stats,
                    "match": match_stats,
                    "packages_built": built_count,
                    "errors": tailor_errors,
                }
        steps["stage2"] = stage2_summary

        if sync_relay and resolved_cfg.cloud_relay.enabled and resolved_cfg.cloud_relay.auto_sync_enabled:
            from ..cloud_relay import pull_and_apply_relay_actions

            steps["relay_pull"] = pull_and_apply_relay_actions(db, resolved_cfg, project_root=root)
        else:
            steps["relay_pull"] = {"status": "skipped"}

        digest = build_daily_digest(
            db,
            output_dir=resolved_output / "digest",
            min_score=resolved_cfg.scoring.min_score_for_package,
            top_n=resolved_cfg.scoring.daily_top_n,
            cfg=resolved_cfg,
        )
        steps["digest"] = {
            "digest_path": digest["digest_path"],
            "packages_count": digest["packages_count"],
        }

        if sync_relay and resolved_cfg.cloud_relay.enabled and resolved_cfg.cloud_relay.auto_sync_enabled:
            from ..cloud_relay import push_packages_to_relay

            steps["relay_push"] = push_packages_to_relay(
                db,
                resolved_cfg,
                limit=resolved_cfg.scoring.daily_top_n or 20,
                project_root=root,
            )
        else:
            steps["relay_push"] = {"status": "skipped"}

        delivery = prepare_delivery_bundles(db, output_root=resolved_output, enrich_ncss=False)
        steps["delivery"] = {
            "prepared_count": delivery["prepared_count"],
            "checklist_path": delivery["checklist_path"],
        }

        reminders = collect_reminders(db, deadline_days=deadline_days, stale_days=stale_days)
        steps["reminders"] = {
            "total_alerts": reminders["total_alerts"],
            "summary_text": reminders["summary_text"],
        }

        report = build_weekly_report(
            db,
            output_dir=resolved_output / "reports",
            days=7,
            stale_days=stale_days,
            write_files=True,
        )
        steps["weekly_report"] = {
            "report_md_path": report["report_md_path"],
            "report_json_path": report["report_json_path"],
        }

        email_html = render_daily_email_html(digest=digest, reminders=reminders, report=report)
        email_html_path = resolved_output / "digest" / f"daily_email_{digest['date']}.html"
        email_html_path.write_text(email_html, encoding="utf-8")
        steps["digest"]["email_html_path"] = str(email_html_path)

        top_names = [f"{p['company']}·{p['title']}({p['score']}分)" for p in digest.get("packages", [])[:3]]
        notify_summary = (
            f"精选待选 {digest['packages_count']} 份（{reminders['summary_text']}）"
            + (f" · 优先看：{' / '.join(top_names)}" if top_names else "")
        )
        should_notify = (
            send_email
            or send_reminder
            or stage2_summary.get("packages_built", 0) > 0
            or reminders["total_alerts"] > 0
        )
        if should_notify:
            email_body = (
                f"{report['markdown']}\n---\n"
                f"## 每日简报文件\n`{digest['digest_path']}`\n"
            )
            notify_res = dispatch_notification(
                db,
                resolved_cfg,
                title=f"今日求职推荐与提醒（待选 {digest['packages_count']} 份）",
                body=notify_summary,
                category="daily_digest",
                level="urgent" if reminders["total_alerts"] > 0 else "info",
                action_tab="detail" if digest["packages_count"] > 0 else "insights",
                payload={"date": digest["date"], "packages_count": digest["packages_count"]},
                email_subject=f"[Job-auto] 每日求职汇总与提醒（{digest['date']}）",
                body_text=email_body if (send_email or send_reminder) else notify_summary,
                html_body=email_html if (send_email or send_reminder) else None,
                force_email=bool(send_email),
                email_sender=send_qq_email_digest,
                project_root=root,
            )
            steps["notification"] = notify_res
            steps["email"] = notify_res.get("email", {})
        elif send_email:
            steps["email"] = {"status": "skipped"}

        db.finish_run(run_id, status="completed", stats=steps)
        if refresh_progress and db.db_path.resolve() == (root / "data" / "job_agent.db").resolve():
            update_progress_artifacts(db_path=db.db_path)

        return {
            "status": "ok",
            "run_id": run_id,
            "steps": steps,
            "reminders": reminders,
            "report_md_path": report["report_md_path"],
            "digest_path": digest["digest_path"],
        }
    except Exception as exc:
        db.finish_run(run_id, status="failed", stats=steps, error_log=str(exc))
        raise


def tailor_single_job(
    db: Database,
    cfg: UserConfig,
    *,
    job_id: int,
    output_root: Path,
    prompts_root: Path,
    root: Path | None = None,
    llm_provider: LLMProvider | None = None,
) -> dict[str, Any]:
    """Build a tailored single-page resume package for a specific user-chosen job using local prefilter score + LLM tailor."""
    import json

    from ..filters import compile_custom_filter

    resolved_root = (root or get_project_root()).resolve()
    db.init_schema()

    with db.connect() as conn:
        job_row = conn.execute("SELECT * FROM jobs WHERE id = ? LIMIT 1", (int(job_id),)).fetchone()

    if job_row is None:
        raise LookupError(f"未找到岗位 #{job_id}")

    job_dict = dict(job_row)
    try:
        job_dict["cities"] = json.loads(job_dict.get("cities_json") or "[]")
    except json.JSONDecodeError:
        job_dict["cities"] = []

    existing = db.find_existing_package_location(
        job_id=int(job_id),
        company=str(job_dict.get("company") or ""),
        title=str(job_dict.get("title") or ""),
    )
    if existing is not None:
        return {
            "status": "ok",
            "already_exists": True,
            "existing_location": existing["location"],
            "existing_location_label": existing["location_label"],
            "package_id": int(existing["package_id"]),
            "company": str(job_dict.get("company") or ""),
            "title": str(job_dict.get("title") or ""),
        }

    master_row = db.get_latest_master_version()
    if master_row is None:
        raise ValueError("尚未导入个人简历母版，请先在「设置 → 个人简历母版」上传简历。")

    profile = MasterProfile.model_validate_json(master_row["profile_json"])
    qa_bank = QABank.model_validate_json(master_row["qa_bank_json"])
    master_id = int(master_row["id"])

    cf = cfg.preferences.custom_filter
    if cf.enabled:
        ev = compile_custom_filter(cfg).evaluate(job_dict)
        score_val = max(0, min(100, int(ev["effective_score"])))
        reasons = [
            f"{h['name']}"
            + (f"+{h['score_delta']}" if h["score_delta"] > 0 else (str(h["score_delta"]) if h["score_delta"] < 0 else ""))
            for h in ev["hits"]
        ] or ["手工选定定制简历"]
    else:
        score_val = 80
        reasons = ["手工选定定制简历"]

    match_id = db.insert_match(
        job_id=int(job_id),
        master_version_id=master_id,
        rule_pass=True,
        score=score_val,
        reasons=reasons,
        gaps=[],
        strategy={"source": "local_prefilter"},
        model="local_prefilter",
        prompt_version="prefilter-v1",
    )
    with db.connect() as conn:
        match_row = dict(conn.execute("SELECT * FROM matches WHERE id = ?", (match_id,)).fetchone())

    provider = llm_provider or build_llm_provider(cfg, project_root=resolved_root)
    pkg_res = build_package_for_match(
        db=db,
        cfg=cfg,
        llm=provider,
        prompts_root=prompts_root,
        output_root=output_root,
        job=job_dict,
        match_row=match_row,
        master_version_id=master_id,
        profile=profile,
        qa_bank=qa_bank,
        is_manual=True,
    )
    return {
        "status": "ok",
        "already_exists": False,
        "package_id": int(pkg_res["package_id"]),
        "score": score_val,
        "company": str(job_dict.get("company") or ""),
        "title": str(job_dict.get("title") or ""),
    }
