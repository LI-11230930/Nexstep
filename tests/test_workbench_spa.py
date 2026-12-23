"""Contract tests for the React SPA workbench routes on /, /review, /app, and /legacy."""

from __future__ import annotations

import re
from pathlib import Path

from fastapi.testclient import TestClient

from job_agent.db import Database
from job_agent.demo_seed import seed_demo_workspace
from job_agent.stage3.review_server import create_review_app


def test_workbench_spa_routes_assets_and_zero_telemetry(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    db_path = tmp_path / "data" / "job_agent.db"
    out_root = tmp_path / "output"
    db = Database(db_path)
    seed_demo_workspace(db, output_root=out_root)

    app = create_review_app(db_path=db_path, output_root=out_root)
    client = TestClient(app)

    dist_index = Path(__file__).resolve().parents[1] / "frontend" / "dist" / "index.html"
    assert dist_index.is_file(), "frontend/dist/index.html must be built before running route tests"

    for route in ("/", "/review", "/app"):
        resp = client.get(route)
        assert resp.status_code == 200
        assert '<div id="root"></div>' in resp.text
        assert "/app/assets/" in resp.text

    # Verify all referenced JS/CSS assets resolve cleanly with 200
    asset_urls = re.findall(r'(/app/assets/[^"\'>\s]+)', client.get("/review").text)
    assert len(asset_urls) >= 2
    for asset_url in asset_urls:
        ar = client.get(asset_url)
        assert ar.status_code == 200, f"Missing asset: {asset_url}"
        low = ar.text.lower()
        for blocked in (
            "fonts.googleapis.com",
            "cdn.jsdelivr.net",
            "unpkg.com",
            "googletagmanager.com",
            "google-analytics.com",
        ):
            assert blocked not in low

    # Legacy route remains intact as fallback
    legacy = client.get("/legacy")
    assert legacy.status_code == 200
    assert "page-review" in legacy.text


def test_local_security_origin_and_session_token_guard(
    tmp_path: Path, monkeypatch
) -> None:
    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    monkeypatch.setenv("JOB_AUTO_API_TOKEN", "test-session-secret-123")
    db_path = tmp_path / "data" / "job_agent.db"
    out_root = tmp_path / "output"
    db = Database(db_path)
    db.init_schema()

    app = create_review_app(db_path=db_path, output_root=out_root)
    client = TestClient(app)

    # Served HTML injects session token meta for same-origin SPA
    html_res = client.get("/review")
    assert html_res.status_code == 200
    assert 'name="job-auto-token" content="test-session-secret-123"' in html_res.text

    # Cross-origin mutating request is blocked with 403
    evil_res = client.post(
        "/api/notifications/read",
        json={"ids": []},
        headers={"Origin": "https://evil.example", "X-JobAuto-Token": "test-session-secret-123"},
    )
    assert evil_res.status_code == 403

    # Missing token is blocked with 403
    no_tok = client.post("/api/notifications/read", json={"ids": []})
    assert no_tok.status_code == 403

    # Valid localhost Origin + matching X-JobAuto-Token succeeds
    ok_res = client.post(
        "/api/notifications/read",
        json={"ids": []},
        headers={"Origin": "http://127.0.0.1:8788", "X-JobAuto-Token": "test-session-secret-123"},
    )
    assert ok_res.status_code == 200


def test_relay_write_auth_and_no_innerhtml_xss() -> None:
    from job_agent.cloud_relay import derive_relay_auth_token

    tok = derive_relay_auth_token("my-passphrase-123", "phone-01")
    assert len(tok) == 64
    assert tok == derive_relay_auth_token("my-passphrase-123", "phone-01")
    assert tok != derive_relay_auth_token("my-passphrase-123", "phone-02")

    repo_root = Path(__file__).resolve().parents[1]
    worker_js = (repo_root / "deploy" / "cloudflare-worker" / "worker.js").read_text(encoding="utf-8")
    mobile_py = (repo_root / "src" / "job_agent" / "relay_mobile_ui.py").read_text(encoding="utf-8")
    assert ".innerHTML" not in worker_js
    assert ".innerHTML" not in mobile_py
    assert "verifyAuth" in worker_js
    assert "/ack-consumed" in worker_js


