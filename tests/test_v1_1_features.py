"""Unit tests for Nexstep V1.1 features: HR email direct apply, undo decision, and JD-split ingest."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Self

import pytest
from fastapi.testclient import TestClient

from job_agent.config import UserConfig
from job_agent.db import Database
from job_agent.stage3.review_server import create_review_app
from job_agent.stage4.email_apply import preview_email_application, send_email_application


def _seed_package(tmp_path: Path) -> tuple[Database, UserConfig, int, Path]:
    db_path = tmp_path / "data" / "job_agent.db"
    db = Database(db_path)
    db.init_schema()
    db.upsert_jobs(
        [
            {
                "source": "manual_paste",
                "source_job_id": "m1",
                "company": "示例科技股份有限公司",
                "title": "财务管培生",
                "cities": ["上海"],
                "job_type": "校招",
                "jd_text": "请投递简历至 hr-campus@example-corp.com",
                "url": "",
                "apply_channel": "email",
                "apply_target": "hr-campus@example-corp.com",
                "deadline": "2026-06-30",
                "industry": "科技",
                "status": "active",
                "dedup_hash": "hash-email-1",
                "priority_rank": 2,
            }
        ]
    )
    with db.connect() as conn:
        job_id = int(conn.execute("SELECT id FROM jobs LIMIT 1").fetchone()[0])
    mv_id = db.upsert_master_version(
        version_tag="v1.0",
        profile_json=json.dumps({"basic": {"name": "测试候选人", "phone": "13800000000", "email": "me@example.com"}, "education": [{"school": "示例大学", "major": "会计学", "graduation_year": 2027, "degree": "本科"}]}, ensure_ascii=False),
        qa_bank_json=json.dumps({"items": [{"question": "自我评价", "answer": "扎实细致，擅长数据分析。"}]}, ensure_ascii=False),
    )
    match_id = db.insert_match(
        job_id=job_id,
        master_version_id=mv_id,
        rule_pass=True,
        score=90,
        reasons=["专业高度匹配"],
        gaps=[],
        strategy={},
        model="mock",
        prompt_version="v1",
    )
    pdf_path = tmp_path / "output" / "example.pdf"
    pdf_path.parent.mkdir(parents=True, exist_ok=True)
    pdf_path.write_bytes(b"%PDF-1.4\n%mock-pdf\n")
    pkg_id = db.insert_package(
        job_id=job_id,
        match_id=match_id,
        master_version_id=mv_id,
        resume_pdf_path=str(pdf_path),
        diff_md_path="",
        qa={},
        greeting="您好，我对贵司财务管培生非常感兴趣。",
        retry_count=0,
        factcheck_status="pass",
        factcheck_log="ok",
    )
    cfg = UserConfig()
    cfg.notifications.smtp_host = "smtp.example.com"
    cfg.notifications.smtp_port = 465
    cfg.notifications.smtp_security = "ssl"
    cfg.notifications.email_to = "self-check@example.com"
    return db, cfg, pkg_id, db_path


def test_email_apply_self_test_gate_formal_send_and_dup_guard(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db, cfg, pkg_id, _ = _seed_package(tmp_path)
    monkeypatch.setenv("SMTP_USER", "sender@example.com")
    monkeypatch.setenv("SMTP_PASS", "secret-app-pass")

    sent_messages: list[Any] = []

    class FakeSMTP:
        def __init__(self, host: str, port: int, timeout: int = 20) -> None:
            self.host = host
            self.port = port

        def __enter__(self) -> Self:
            return self

        def __exit__(self, *args: object) -> None:
            return None

        def login(self, user: str, password: str) -> None:
            assert user == "sender@example.com"
            assert password == "secret-app-pass"

        def send_message(self, msg: Any) -> None:
            sent_messages.append(msg)

    monkeypatch.setattr("smtplib.SMTP_SSL", FakeSMTP)

    prev = preview_email_application(db, cfg, pkg_id, project_root=tmp_path)
    assert prev["to_email"] == "hr-campus@example-corp.com"
    assert prev["attachment_exists"] is True
    assert prev["smtp_ready"] is True
    assert prev["self_test_passed"] is False

    # 1. Self-test locks recipient to user's own email_to even if external to_email passed
    res_test = send_email_application(
        db,
        cfg,
        package_id=pkg_id,
        to_email="hr-campus@example-corp.com",
        subject=prev["subject"],
        body=prev["body"],
        test_mode=True,
        project_root=tmp_path,
    )
    assert res_test["status"] == "test_sent"
    assert res_test["recipient"] == "self-check@example.com"
    assert len(sent_messages) == 1
    assert sent_messages[0]["To"] == "self-check@example.com"
    assert "[Nexstep自测]" in sent_messages[0]["Subject"]

    # 2. Formal send goes to HR email, attaches PDF, and updates application status to 已投递
    res_real = send_email_application(
        db,
        cfg,
        package_id=pkg_id,
        to_email="hr-campus@example-corp.com",
        subject=prev["subject"],
        body=prev["body"],
        test_mode=False,
        project_root=tmp_path,
    )
    assert res_real["status"] == "sent"
    assert res_real["application_status"] == "已投递"
    assert len(sent_messages) == 2
    assert sent_messages[1]["To"] == "hr-campus@example-corp.com"
    attachments = list(sent_messages[1].iter_attachments())
    assert len(attachments) == 1
    assert attachments[0].get_content_type() == "application/pdf"

    # 3. Duplicate formal send is blocked
    with pytest.raises(ValueError, match="重复投递"):
        send_email_application(
            db,
            cfg,
            package_id=pkg_id,
            to_email="hr-campus@example-corp.com",
            subject=prev["subject"],
            body=prev["body"],
            test_mode=False,
            project_root=tmp_path,
        )


def test_undo_decision_and_parse_import_endpoints(tmp_path: Path) -> None:
    db, _cfg, pkg_id, db_path = _seed_package(tmp_path)
    app = create_review_app(db_path=db_path, output_root=tmp_path / "output")
    client = TestClient(app)

    # Approve creates a draft '待提交' application
    r_dec = client.post(f"/api/packages/{pkg_id}/decision", json={"decision": "approve", "reason": ""})
    assert r_dec.status_code == 200
    assert len(db.list_applications()) == 1

    # Undo removes the decision and draft '待提交' application
    r_undo = client.post(f"/api/packages/{pkg_id}/undo-decision")
    assert r_undo.status_code == 200
    assert r_undo.json()["undone_decision"] == "approve"
    assert r_undo.json()["removed_draft_application"] is True
    assert len(db.list_applications()) == 0

    # Quick fields endpoint returns sanitized copyable fields
    r_qf = client.get("/api/autofill/quick-fields")
    assert r_qf.status_code == 200
    keys = {f["key"] for f in r_qf.json()["fields"]}
    assert {"name", "school", "major", "self_intro"}.issubset(keys)

    # Import parsed jobs endpoint deduplicates and inserts email channel jobs
    r_imp = client.post(
        "/api/jobs/import-parsed",
        json={
            "jobs": [
                {
                    "company": "测试新能源集团",
                    "title": "财务分析专员",
                    "cities": ["杭州", "上海"],
                    "job_type": "校招",
                    "email": "campus@newenergy.example.com",
                    "deadline": "2026-07-01",
                    "jd_text": "负责预算分析",
                }
            ]
        },
    )
    assert r_imp.status_code == 200
    assert r_imp.json()["inserted"] == 1
