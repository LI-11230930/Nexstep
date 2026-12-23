"""System status, settings, notifications, company check, and E2EE cloud relay routes."""

from __future__ import annotations

import re
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import HTMLResponse

from ...config import load_user_config
from ...http_security import inject_api_token_meta
from ...launcher import bootstrap_workspace, collect_system_status
from ...notifications import dispatch_notification
from ...settings_store import (
    configure_daily_email_schedule,
    delete_uploaded_master_doc,
    import_resume_artifact,
    import_resume_batch,
    read_safe_app_settings,
    save_app_settings,
)
from .context import (
    CompanyVerifyRequest,
    MarkNotificationsReadRequest,
    ResumeBatchImportRequest,
    ResumeImportRequest,
    ScheduleUpdateRequest,
    WorkbenchContext,
)


def build_system_relay_router(ctx: WorkbenchContext) -> APIRouter:
    router = APIRouter()
    root = ctx.root
    resolved_db = ctx.resolved_db
    resolved_output = ctx.resolved_output
    db = ctx.db

    @router.get("/relay-mobile", response_class=HTMLResponse)
    def relay_mobile_page() -> HTMLResponse:
        from ...relay_mobile_ui import render_relay_mobile_html

        cur_cfg = load_user_config()
        rc = cur_cfg.cloud_relay
        default_ep = rc.endpoint_url if (rc.enabled and rc.provider != "none") else ""
        return HTMLResponse(
            inject_api_token_meta(
                render_relay_mobile_html(
                    default_endpoint=default_ep,
                    default_pairing_id=rc.pairing_id or "",
                )
            ),
            headers={"Cache-Control": "no-store"},
        )

    @router.get("/api/system/status")
    def api_system_status() -> dict[str, Any]:
        return collect_system_status(root=root, db_path=resolved_db)

    @router.post("/api/system/bootstrap")
    def api_system_bootstrap() -> dict[str, Any]:
        return bootstrap_workspace(root=root, db_path=resolved_db, copy_examples=True)

    @router.post("/api/system/seed-demo")
    def api_system_seed_demo() -> dict[str, Any]:
        from ...demo_seed import seed_demo_workspace

        return seed_demo_workspace(db, output_root=resolved_output)

    @router.get("/api/system/settings")
    def api_get_system_settings() -> dict[str, Any]:
        return read_safe_app_settings(root=root, db_path=resolved_db)

    @router.post("/api/system/settings")
    def api_save_system_settings(payload: dict[str, Any]) -> dict[str, Any]:
        try:
            return save_app_settings(payload, root=root)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.get("/api/relay/status")
    def api_relay_status() -> dict[str, Any]:
        from ...cloud_relay import build_relay_client, get_relay_sync_state

        cur_cfg = load_user_config()
        client = build_relay_client(cur_cfg.cloud_relay, project_root=root)
        return {
            "status": "ok",
            "enabled": cur_cfg.cloud_relay.enabled,
            "provider": cur_cfg.cloud_relay.provider,
            "fallback_to_email": cur_cfg.cloud_relay.auto_fallback_to_email,
            "auto_sync_enabled": cur_cfg.cloud_relay.auto_sync_enabled,
            "auto_pull_interval_minutes": cur_cfg.cloud_relay.auto_pull_interval_minutes,
            "sync_state": get_relay_sync_state(),
            **client.health(),
        }

    @router.post("/api/relay/sync-preview")
    def api_relay_sync_preview() -> dict[str, Any]:
        from ...cloud_relay import run_relay_sync_preview

        cur_cfg = load_user_config()
        pkgs = db.list_packages_for_review(
            decision_filter="all",
            job_type_filter="all",
            min_score=0,
            limit=10,
        )
        summary = [
            {
                "id": p.get("package_id") or p.get("id"),
                "company": p.get("company"),
                "title": p.get("title"),
                "score": p.get("score"),
                "job_type": p.get("job_type"),
            }
            for p in pkgs
        ]
        return run_relay_sync_preview(cur_cfg, jobs_summary=summary, project_root=root)

    @router.post("/api/relay/push")
    def api_relay_push(limit: int = 20, decision_filter: str = "pending") -> dict[str, Any]:
        from ...cloud_relay import push_packages_to_relay

        cur_cfg = load_user_config()
        return push_packages_to_relay(
            db,
            cur_cfg,
            limit=limit,
            decision_filter=decision_filter,
            project_root=root,
        )

    @router.post("/api/relay/pull")
    def api_relay_pull() -> dict[str, Any]:
        from ...cloud_relay import pull_and_apply_relay_actions

        cur_cfg = load_user_config()
        return pull_and_apply_relay_actions(db, cur_cfg, project_root=root)

    def _safe_stub_pid(raw: str) -> str:
        cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(raw or "").strip())
        return cleaned[:96] or "demo-pair-local"

    @router.get("/api/relay/stub/health")
    def api_relay_stub_health() -> dict[str, Any]:
        from ...cloud_relay import LocalLoopbackRelayStub

        return LocalLoopbackRelayStub(root / "local" / "relay_stub").health()

    @router.get("/api/relay/stub/pull-batch")
    def api_relay_stub_pull_batch(pairing_id: str = "demo-pair-local") -> dict[str, Any]:
        from ...cloud_relay import LocalLoopbackRelayStub

        return LocalLoopbackRelayStub(root / "local" / "relay_stub").pull_batch(
            _safe_stub_pid(pairing_id)
        )

    @router.post("/api/relay/stub/push-batch")
    def api_relay_stub_push_batch(payload: dict[str, Any]) -> dict[str, Any]:
        from ...cloud_relay import LocalLoopbackRelayStub

        env = dict(payload.get("envelope") or payload)
        env["pairing_id"] = _safe_stub_pid(str(env.get("pairing_id") or ""))
        return LocalLoopbackRelayStub(root / "local" / "relay_stub").push_batch(env)

    @router.post("/api/relay/stub/ack-actions")
    def api_relay_stub_ack_actions(payload: dict[str, Any]) -> dict[str, Any]:
        from ...cloud_relay import LocalLoopbackRelayStub

        env = dict(payload.get("envelope") or payload)
        env["pairing_id"] = _safe_stub_pid(str(env.get("pairing_id") or ""))
        return LocalLoopbackRelayStub(root / "local" / "relay_stub").ack_actions(env)

    @router.get("/api/relay/stub/pull-actions")
    def api_relay_stub_pull_actions(pairing_id: str = "demo-pair-local") -> dict[str, Any]:
        from ...cloud_relay import LocalLoopbackRelayStub

        return LocalLoopbackRelayStub(root / "local" / "relay_stub").pull_actions(
            _safe_stub_pid(pairing_id)
        )

    @router.post("/api/system/import-resume")
    def api_import_resume(req: ResumeImportRequest) -> dict[str, Any]:
        try:
            return import_resume_artifact(
                filename=req.filename,
                content_text=req.content_text,
                content_base64=req.content_base64,
                auto_sync_profile=req.auto_sync_profile,
                db_path=resolved_db,
                root=root,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/system/import-resume-batch")
    def api_import_resume_batch(req: ResumeBatchImportRequest) -> dict[str, Any]:
        try:
            return import_resume_batch(
                files=[f.model_dump() for f in req.files],
                auto_sync_profile=req.auto_sync_profile,
                db_path=resolved_db,
                root=root,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.delete("/api/system/master-docs/{filename}")
    def api_delete_master_doc(filename: str) -> dict[str, Any]:
        try:
            return delete_uploaded_master_doc(
                filename=filename,
                db_path=resolved_db,
                root=root,
            )
        except FileNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/system/test-llm")
    def api_test_llm() -> dict[str, Any]:
        from ...llm.openai_compat import test_llm_connection

        return test_llm_connection(load_user_config(), project_root=root)

    @router.post("/api/system/test-company-check")
    def api_test_company_check() -> dict[str, Any]:
        from ...company_check import test_company_check_connection

        return test_company_check_connection(load_user_config(), root=root)

    @router.post("/api/company-check/verify")
    def api_verify_single_company(req: CompanyVerifyRequest) -> dict[str, Any]:
        from ...company_check import verify_company_with_cache

        cur_cfg = load_user_config()
        job_ctx: dict[str, Any] | None = None
        with db.connect() as conn:
            jrow = conn.execute(
                """
                SELECT source, company, title, jd_text, url, apply_channel, apply_target, industry
                FROM jobs
                WHERE company = ?
                ORDER BY id DESC
                LIMIT 1
                """,
                (req.company,),
            ).fetchone()
            if jrow is not None:
                job_ctx = dict(jrow)
        result = verify_company_with_cache(
            db,
            cur_cfg,
            req.company,
            root=root,
            force_refresh=req.force,
            job_context=job_ctx,
        )
        return {"status": "ok", "company_check": result}

    @router.post("/api/company-check/batch-free")
    def api_batch_free_company_check(payload: dict[str, Any] | None = None) -> dict[str, Any]:
        from ...company_check import batch_run_free_company_checks

        body = payload or {}
        limit = max(1, min(200, int(body.get("limit") or 50)))
        probe_web = bool(body.get("probe_website", True))
        return batch_run_free_company_checks(db, limit=limit, only_missing=True, probe_website=probe_web)

    @router.post("/api/data/archive-expired")
    def api_archive_expired_jobs() -> dict[str, Any]:
        return {"status": "ok", **db.archive_expired_jobs()}

    @router.post("/api/system/test-email")
    def api_test_email() -> dict[str, Any]:
        from ..digest import send_email_digest

        cur_cfg = load_user_config()
        try:
            return send_email_digest(
                cur_cfg,
                subject="[Job-auto] 邮箱连通测试邮件",
                body_text="你好，这是一封来自 Job-auto 设置向导的测试邮件。说明你的 SMTP 发件配置已生效！",
                html_body="<div style='font-family:sans-serif;padding:16px;border:1px solid #e2e8f0;border-radius:10px;'><h3>Job-auto 邮箱配置测试成功</h3><p>当你看到这封邮件时，每日求职简报的 SMTP 通知通道已完全可用。</p></div>",
            )
        except OSError as exc:
            return {"status": "error", "error": str(exc)}

    @router.get("/api/system/schedule")
    def api_get_schedule() -> dict[str, Any]:
        from ...settings_store import query_daily_email_schedule

        return query_daily_email_schedule()

    @router.post("/api/system/schedule")
    def api_set_schedule(req: ScheduleUpdateRequest) -> dict[str, Any]:
        try:
            return configure_daily_email_schedule(
                enabled=req.enabled,
                send_time=req.send_time,
                root=root,
            )
        except (ValueError, RuntimeError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/system/launch-browser")
    def api_system_launch_browser() -> dict[str, Any]:
        from ...launcher import launch_cdp_browser

        return launch_cdp_browser(root=root)

    @router.get("/api/notifications")
    def api_list_notifications(unread_only: bool = False, limit: int = 30) -> dict[str, Any]:
        cur_cfg = load_user_config()
        min_score = int(cur_cfg.scoring.min_score_for_package or 80)
        try:
            pending_high_score = len(
                db.list_packages_for_review(
                    decision_filter="pending",
                    job_type_filter="all",
                    min_score=min_score,
                    limit=200,
                )
            )
        except Exception:  # noqa: BLE001 — non-fatal metric
            pending_high_score = 0
        return {
            "status": "ok",
            "unread_count": db.count_unread_notifications(),
            "pending_high_score_count": pending_high_score,
            "items": db.list_notifications(unread_only=unread_only, limit=limit),
        }

    @router.post("/api/notifications/read")
    def api_mark_notifications_read(req: MarkNotificationsReadRequest) -> dict[str, Any]:
        updated = db.mark_notifications_read(req.ids)
        return {
            "status": "ok",
            "marked": updated,
            "unread_count": db.count_unread_notifications(),
        }

    @router.post("/api/notifications/test")
    def api_test_app_notification() -> dict[str, Any]:
        cur_cfg = load_user_config()
        res = dispatch_notification(
            db,
            cur_cfg,
            title="Job-auto 测试提醒：发现高分推荐岗位",
            body="这是一条独立 App 测试消息。优先通过桌面系统弹窗与应用内消息中心通知你，仅在不可用时才降级邮件。",
            category="system",
            level="info",
            action_tab="detail",
            force_email=False,
            project_root=root,
        )
        return {"status": "ok", **res}


    return router
