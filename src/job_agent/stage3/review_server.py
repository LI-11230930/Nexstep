"""Stage 3 local FastAPI workbench app factory and SPA shell routes."""

from __future__ import annotations

import asyncio
import contextlib
import os
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse, HTMLResponse

from ..config import get_code_root, get_project_root, load_user_config
from ..db import Database
from ..http_security import inject_api_token_meta, install_local_security
from ..inbox_server import IngestPageRequest, get_inbox_health, ingest_extension_page
from ..progress import collect_live_db_metrics, default_progress_spec, render_progress_html
from . import workbench_ui as _workbench_ui_mod
from .routers import (
    WorkbenchContext,
    build_data_dashboard_router,
    build_packages_queue_router,
    build_stage5_ops_router,
    build_system_relay_router,
)
from .routers.context import (
    ApplicationStatusRequest,
    CompanyVerifyRequest,
    DecisionRequest,
    MarkNotificationsReadRequest,
    ResumeImportRequest,
    ScheduleUpdateRequest,
)

__all__ = [
    "ApplicationStatusRequest",
    "CompanyVerifyRequest",
    "DecisionRequest",
    "MarkNotificationsReadRequest",
    "ResumeImportRequest",
    "ScheduleUpdateRequest",
    "create_review_app",
]


def create_review_app(
    *,
    db_path: Path | None = None,
    output_root: Path | None = None,
) -> FastAPI:
    """Create the Stage 3 local human-review FastAPI application."""
    root = get_project_root()
    resolved_db = db_path or (root / "data" / "job_agent.db")
    resolved_output = output_root or (root / "output")
    cfg = load_user_config()
    db = Database(resolved_db)
    db.init_schema()

    ctx = WorkbenchContext(
        root=root,
        resolved_db=resolved_db,
        resolved_output=resolved_output,
        cfg=cfg,
        db=db,
        logo_cache_dir=resolved_db.parent / "logo_cache",
    )

    @contextlib.asynccontextmanager
    async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
        task: asyncio.Task[None] | None = None
        if not os.getenv("PYTEST_CURRENT_TEST"):
            from ..cloud_relay import run_background_relay_pull_once

            async def _auto_pull_loop() -> None:
                await asyncio.sleep(12)
                while True:
                    await asyncio.to_thread(run_background_relay_pull_once, db, project_root=root)
                    cur = load_user_config().cloud_relay
                    interval_sec = max(5, min(120, int(cur.auto_pull_interval_minutes or 15))) * 60
                    await asyncio.sleep(interval_sec)

            task = asyncio.create_task(_auto_pull_loop())
        try:
            yield
        finally:
            if task is not None:
                task.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await task

    app = FastAPI(title="Nexstep Workbench API", version="1.4.0", lifespan=_lifespan)
    install_local_security(app)

    @app.get("/health")
    def health() -> dict[str, Any]:
        return {"status": "ok", "db": str(resolved_db)}

    @app.get("/api/health")
    @app.get("/api/inbox/health")
    def inbox_health() -> dict[str, Any]:
        return get_inbox_health(resolved_db)

    @app.post("/api/ingest-page")
    @app.post("/api/inbox/ingest-page")
    def inbox_ingest_page(req: IngestPageRequest) -> dict[str, Any]:
        refresh = resolved_db.resolve() == (root / "data" / "job_agent.db").resolve()
        return ingest_extension_page(
            req,
            db_path=resolved_db,
            inbox_dir=resolved_db.parent / "inbox",
            refresh_progress=refresh,
        )

    @app.get("/progress", response_class=HTMLResponse)
    def progress_page() -> HTMLResponse:
        cur_cfg = load_user_config()
        spec = default_progress_spec()
        spec["live"] = collect_live_db_metrics(
            resolved_db,
            primary_cities=cur_cfg.preferences.primary_cities,
            secondary_cities=cur_cfg.preferences.secondary_cities,
        )
        return HTMLResponse(
            render_progress_html(spec),
            headers={"Cache-Control": "no-store"},
        )

    def _resolve_frontend_dist_dir() -> Path:
        for base in (get_code_root(), root, Path(__file__).resolve().parents[3]):
            cand = base / "frontend" / "dist"
            if (cand / "index.html").is_file():
                return cand
        return get_code_root() / "frontend" / "dist"

    @app.get("/legacy", response_class=HTMLResponse)
    def legacy_review_page() -> HTMLResponse:
        return HTMLResponse(
            inject_api_token_meta(_workbench_ui_mod.REVIEW_HTML),
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/", response_class=HTMLResponse)
    @app.get("/review", response_class=HTMLResponse)
    def review_page() -> HTMLResponse:
        dist_dir = _resolve_frontend_dist_dir()
        index_file = dist_dir / "index.html"
        if index_file.is_file():
            return HTMLResponse(
                inject_api_token_meta(index_file.read_text(encoding="utf-8")),
                headers={"Cache-Control": "no-store"},
            )
        return HTMLResponse(
            inject_api_token_meta(_workbench_ui_mod.REVIEW_HTML),
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/app", response_class=HTMLResponse)
    @app.get("/app/", response_class=HTMLResponse)
    def spa_entry_page() -> HTMLResponse:
        dist_dir = _resolve_frontend_dist_dir()
        index_file = dist_dir / "index.html"
        if not index_file.is_file():
            raise HTTPException(
                status_code=404,
                detail="Frontend bundle not built yet. Run `npm run build` inside frontend/.",
            )
        return HTMLResponse(
            inject_api_token_meta(index_file.read_text(encoding="utf-8")),
            headers={"Cache-Control": "no-store"},
        )

    @app.get("/app/assets/{asset_path:path}")
    def spa_asset(asset_path: str) -> FileResponse:
        assets_dir = (_resolve_frontend_dist_dir() / "assets").resolve()
        target = (assets_dir / asset_path).resolve()
        if not target.is_relative_to(assets_dir) or not target.is_file():
            raise HTTPException(status_code=404, detail="Asset not found")
        return FileResponse(path=str(target))

    app.include_router(build_system_relay_router(ctx))
    app.include_router(build_data_dashboard_router(ctx))
    app.include_router(build_packages_queue_router(ctx))
    app.include_router(build_stage5_ops_router(ctx))

    return app
