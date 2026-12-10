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


def test_batch_resume_import_delete_and_academic_photo(tmp_path: Path) -> None:
    from job_agent.settings_store import delete_uploaded_master_doc, import_resume_batch
    from job_agent.stage2.pdf_render import _template_css_override

    # 1. Academic minimal template must keep personal ID photo visible
    css = _template_css_override("editorial_academic")
    assert ".photo-box { display: none" not in css
    assert ".photo-box { display: block" in css

    # 2. Batch import multiple resume files and delete one cleanly
    db_path = tmp_path / "data" / "job_agent.db"
    res = import_resume_batch(
        files=[
            {"filename": "resume_main.txt", "content_text": "西南科技大学 会计学 2027届\n负责 Nexstep 智能求职桌面应用研发与架构设计"},
            {"filename": "project_portfolio.md", "content_text": "Nexstep V1.3 端到端加密云中继与单页定制简历引擎开发"},
        ],
        auto_sync_profile=False,
        db_path=db_path,
        root=tmp_path,
    )
    assert res["status"] == "ok"
    assert res["imported_count"] == 2
    assert len(res["uploaded_docs"]) == 2

    del_res = delete_uploaded_master_doc(
        filename="project_portfolio.md",
        db_path=db_path,
        root=tmp_path,
    )
    assert del_res["status"] == "ok"
    assert del_res["rebuilt"] is True
    assert len(del_res["uploaded_docs"]) == 1
    assert del_res["uploaded_docs"][0]["filename"] == "resume_main.txt"


def test_review_city_filter_and_source_accounts_endpoints(tmp_path: Path) -> None:
    from job_agent.stage4.source_accounts import _extract_zhipin_chat_xhr

    db_path = tmp_path / "data" / "job_agent.db"
    db = Database(db_path)
    db.init_schema()
    mv_id = db.upsert_master_version(version_tag="v1", profile_json='{"name": "测试者"}', qa_bank_json="{}")

    db.upsert_jobs(
        [
            {
                "dedup_hash": "city-filter-cd",
                "source": "zhipin",
                "source_job_id": "zp-cd-1",
                "company": "成都科技",
                "title": "财务管培生",
                "job_type": "校招",
                "cities": ["成都·高新区"],
                "jd_text": "成都财务",
                "url": "https://www.zhipin.com/job_detail/1.html",
            },
            {
                "dedup_hash": "city-filter-ty",
                "source": "zhaopin",
                "source_job_id": "zl-ty-1",
                "company": "太原集团",
                "title": "会计专员",
                "job_type": "校招",
                "cities": ["太原市"],
                "jd_text": "太原会计",
                "url": "https://www.zhaopin.com/job/2",
            },
        ]
    )
    with db.connect() as conn:
        j_rows = conn.execute("SELECT id FROM jobs ORDER BY id ASC").fetchall()
    for r in j_rows:
        jid = int(r["id"])
        mid = db.insert_match(
            job_id=jid,
            master_version_id=mv_id,
            rule_pass=True,
            score=88,
            reasons=["匹配"],
            gaps=[],
            strategy={},
            model="mock",
            prompt_version="v1",
        )
        db.insert_package(
            job_id=jid,
            match_id=mid,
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

    r_all = client.get("/api/packages?ignore_global_filter=true")
    assert r_all.status_code == 200
    all_body = r_all.json()
    city_names = [c["city"] for c in all_body["available_cities"]]
    assert "成都" in city_names
    assert "太原" in city_names

    r_cd = client.get("/api/packages?city=成都&ignore_global_filter=true")
    assert r_cd.status_code == 200
    cd_pkgs = r_cd.json()["packages"]
    assert len(cd_pkgs) == 1
    assert cd_pkgs[0]["company"] == "成都科技"

    r_acc = client.get("/api/accounts/sources")
    assert r_acc.status_code == 200
    plats = {p["id"]: p for p in r_acc.json()["platforms"]}
    assert plats["zhipin"]["job_count"] == 1
    assert plats["zhaopin"]["job_count"] == 1

    xhr_parsed = _extract_zhipin_chat_xhr(
        {
            "zpData": {
                "result": [
                    {
                        "name": "李HR",
                        "brandName": "示例公司",
                        "jobName": "财务管培生",
                        "lastText": "您好，看了您的简历很合适，邀请您投递！",
                        "unreadMsgCount": 1,
                    }
                ]
            }
        }
    )
    assert len(xhr_parsed) == 1
    assert xhr_parsed[0]["is_invitation"] is True
    assert xhr_parsed[0]["unread"] == 1
