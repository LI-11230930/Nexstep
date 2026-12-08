"""Tests for Nexstep V1.2 features: cloud relay auto-sync state, config persistence, and pending badge count."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from job_agent.cloud_relay import get_relay_sync_state, push_packages_to_relay
from job_agent.config import UserConfig
from job_agent.db import Database
from job_agent.settings_store import read_safe_app_settings, save_app_settings
from job_agent.stage3.review_server import create_review_app


def test_relay_auto_sync_settings_and_status_endpoint(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "job_agent.db"
    db = Database(db_path)
    db.init_schema()

    save_app_settings(
        {
            "cloud_relay": {
                "enabled": True,
                "provider": "none",
                "pairing_id": "v12-demo",
                "auto_sync_enabled": False,
                "auto_pull_interval_minutes": 30,
            }
        },
        root=tmp_path,
    )
    safe = read_safe_app_settings(root=tmp_path, db_path=db_path)
    assert safe["cloud_relay"]["auto_sync_enabled"] is False
    assert safe["cloud_relay"]["auto_pull_interval_minutes"] == 30

    # Push via local stub updates in-process sync_state
    cfg = UserConfig()
    cfg.cloud_relay.enabled = True
    cfg.cloud_relay.provider = "none"
    cfg.cloud_relay.pairing_id = "v12-demo"
    res = push_packages_to_relay(db, cfg, project_root=tmp_path)
    assert res["status"] == "ok"
    state = get_relay_sync_state()
    assert state["last_push_at"] != ""

    app = create_review_app(db_path=db_path, output_root=tmp_path / "output")
    client = TestClient(app)
    r_status = client.get("/api/relay/status")
    assert r_status.status_code == 200
    body = r_status.json()
    assert "auto_sync_enabled" in body
    assert "auto_pull_interval_minutes" in body
    assert isinstance(body.get("sync_state"), dict)


def test_notifications_includes_pending_high_score_count(tmp_path: Path) -> None:
    db_path = tmp_path / "data" / "job_agent.db"
    db = Database(db_path)
    db.init_schema()
    mv_id = db.upsert_master_version(version_tag="v1", profile_json='{"name": "测试者"}', qa_bank_json="{}")

    db.upsert_jobs(
        [
            {
                "dedup_hash": "v12-high-1-hash",
                "source": "manual",
                "source_job_id": "v12-high-1",
                "company": "测试科技",
                "title": "财务管培生",
                "job_type": "校招",
                "cities": ["成都"],
                "jd_text": "财务管培生",
                "url": "https://example.com/j1",
            }
        ]
    )
    with db.connect() as conn:
        job_id = int(conn.execute("SELECT id FROM jobs LIMIT 1").fetchone()["id"])
    match_id = db.insert_match(
        job_id=job_id,
        master_version_id=mv_id,
        rule_pass=True,
        score=92,
        reasons=["高分匹配"],
        gaps=[],
        strategy={},
        model="mock",
        prompt_version="v1",
    )
    db.insert_package(
        job_id=job_id,
        match_id=match_id,
        master_version_id=mv_id,
        resume_pdf_path="",
        diff_md_path="",
        qa={},
        greeting="您好",
        retry_count=0,
        factcheck_status="pass",
        factcheck_log="ok",
    )

    app = create_review_app(db_path=db_path, output_root=tmp_path / "output")
    client = TestClient(app)
    resp = client.get("/api/notifications")
    assert resp.status_code == 200
    data = resp.json()
    assert data["pending_high_score_count"] >= 1
