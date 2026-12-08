"""Stage 4.2 Enterprise HR Email Direct Delivery Adapter (with strict self-test & duplicate guards)."""

from __future__ import annotations

import json
import os
import re
import smtplib
from datetime import UTC, datetime
from email.message import EmailMessage
from pathlib import Path
from typing import Any

from dotenv import load_dotenv

from ..config import UserConfig, get_project_root
from ..db import Database, utc_now_iso
from .delivery import _safe_company_pdf_stem

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _extract_email_from_text(raw: str) -> str:
    txt = str(raw or "").strip()
    if not txt:
        return ""
    if txt.lower().startswith("mailto:"):
        txt = txt[7:].split("?", 1)[0].strip()
    if _EMAIL_RE.match(txt):
        return txt
    m = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", txt)
    return m.group(0) if m else ""


def _resolve_smtp_settings(cfg: UserConfig, root: Path) -> dict[str, Any]:
    load_dotenv(root / ".env", override=False)
    notif = cfg.notifications
    host = (os.getenv(notif.smtp_host_env, "") or notif.smtp_host or "").strip()
    user = os.getenv(notif.smtp_user_env, "").strip()
    password = os.getenv(notif.smtp_pass_env, "").strip()
    port_raw = (
        os.getenv(notif.smtp_port_env, "").strip()
        or (str(notif.smtp_port) if notif.smtp_port else "")
        or "465"
    )
    port = int(port_raw) if port_raw.isdigit() else 465
    security = (notif.smtp_security or "auto").strip().lower()
    if security == "auto":
        security = "ssl" if port == 465 else "starttls"
    self_email = (notif.email_to or os.getenv("EMAIL_TO", "") or user).strip()
    missing = [
        name
        for name, val in (
            (notif.smtp_host_env, host),
            (notif.smtp_user_env, user),
            (notif.smtp_pass_env, password),
        )
        if not val
    ]
    return {
        "host": host,
        "port": port,
        "security": security,
        "user": user,
        "password": password,
        "self_email": self_email,
        "missing_env": missing,
        "ready": not missing,
    }


def _test_marker_path(root: Path) -> Path:
    return root / "local" / "email_apply_self_test.json"


def _has_passed_self_test(root: Path) -> bool:
    p = _test_marker_path(root)
    return p.is_file()


def _mark_self_test_passed(root: Path, self_email: str) -> None:
    p = _test_marker_path(root)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(
        json.dumps(
            {
                "verified_at": datetime.now(UTC).isoformat(),
                "domain": self_email.split("@")[-1] if "@" in self_email else "",
            },
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )


def _resolve_package_pdf_path(detail: dict[str, Any], root: Path) -> Path | None:
    raw = str(detail.get("resume_pdf_path") or "").strip()
    if not raw:
        return None
    p = Path(raw)
    if not p.is_absolute():
        p = root / p
    return p if p.is_file() else None


def preview_email_application(
    db: Database,
    cfg: UserConfig,
    package_id: int,
    *,
    project_root: Path | None = None,
) -> dict[str, Any]:
    """Build editable HR email preview with attachment verification and safety gate status."""
    root = project_root or get_project_root()
    detail = db.get_package_detail(package_id)
    if detail is None:
        raise LookupError(f"Package not found: {package_id}")

    smtp = _resolve_smtp_settings(cfg, root)
    company = str(detail.get("company") or "").strip()
    title = str(detail.get("title") or "").strip()
    apply_target = str(detail.get("apply_target") or "").strip()
    jd_text = str(detail.get("jd_text") or "")
    suggested_email = _extract_email_from_text(apply_target) or _extract_email_from_text(jd_text)

    master_rec = db.get_latest_master_version()
    candidate_name = ""
    school = ""
    grad_year = str(cfg.profile.graduation_year or "")
    if master_rec:
        try:
            prof = json.loads(master_rec.get("profile_json") or "{}")
            basic = prof.get("basic") or {}
            candidate_name = str(basic.get("name") or "").strip()
            edus = prof.get("education") or []
            if edus and isinstance(edus, list):
                school = str((edus[0] or {}).get("school") or "").strip()
                if (edus[0] or {}).get("graduation_year"):
                    grad_year = str((edus[0] or {}).get("graduation_year"))
        except (json.JSONDecodeError, TypeError, KeyError):
            pass

    subj_parts = [f"应聘【{title}】"]
    if candidate_name:
        subj_parts.append(candidate_name)
    if school:
        subj_parts.append(school)
    if grad_year:
        subj_parts.append(f"{grad_year}届")
    subject = "-".join(subj_parts)

    greeting = str(detail.get("greeting") or "").strip()
    if greeting:
        body = f"您好，\n\n{greeting}\n\n附件为我的个人定制简历（单页 PDF），期待有机会进一步交流，祝工作顺利！"
    else:
        body = (
            f"您好，\n\n看到贵司（{company}）正在招聘「{title}」岗位，我的专业背景与项目实践高度契合。"
            f"\n\n附件已附上针对本岗位定制的单页简历 PDF，恳请查阅，期待面试机会，祝工作顺利！"
        )

    pdf_path = _resolve_package_pdf_path(detail, root)
    stem = _safe_company_pdf_stem(company, fallback=f"resume_{package_id}")
    attachment_name = f"{stem}-{candidate_name}.pdf" if candidate_name else f"{stem}.pdf"

    already_sent = False
    with db.connect() as conn:
        app_row = conn.execute(
            "SELECT id, status, notes FROM applications WHERE package_id = ? ORDER BY id DESC LIMIT 1",
            (package_id,),
        ).fetchone()
        if app_row and (
            str(app_row["status"] or "") == "已投递"
            and "[email_direct]" in str(app_row["notes"] or "")
        ):
            already_sent = True

    return {
        "status": "ok",
        "package_id": package_id,
        "company": company,
        "title": title,
        "to_email": suggested_email,
        "subject": subject,
        "body": body,
        "attachment_exists": pdf_path is not None,
        "attachment_name": attachment_name,
        "smtp_ready": smtp["ready"],
        "missing_smtp_env": smtp["missing_env"],
        "self_email": smtp["self_email"],
        "self_test_passed": _has_passed_self_test(root),
        "already_sent_via_email": already_sent,
    }


def send_email_application(
    db: Database,
    cfg: UserConfig,
    *,
    package_id: int,
    to_email: str,
    subject: str,
    body: str,
    test_mode: bool = True,
    project_root: Path | None = None,
) -> dict[str, Any]:
    """Send HR email application (or locked self-test email) with attached single-page PDF."""
    root = project_root or get_project_root()
    detail = db.get_package_detail(package_id)
    if detail is None:
        raise LookupError(f"Package not found: {package_id}")

    smtp = _resolve_smtp_settings(cfg, root)
    if not smtp["ready"]:
        raise ValueError(
            "尚未配置完整 SMTP 发件信息（缺少："
            + ", ".join(smtp["missing_env"])
            + "），请先在「设置 → 通知提醒」完成邮箱配置。"
        )

    pdf_path = _resolve_package_pdf_path(detail, root)
    if pdf_path is None:
        raise ValueError("未找到该岗位的定制单页 PDF 附件，请先在审阅台保存并生成 PDF。")

    clean_subject = (subject or "").strip()
    clean_body = (body or "").strip()
    if not clean_subject or not clean_body:
        raise ValueError("邮件主题和正文不能为空。")

    if test_mode:
        target_recipient = smtp["self_email"]
        if not target_recipient or not _EMAIL_RE.match(target_recipient):
            raise ValueError("未配置有效的自测接收邮箱，请先在「设置 → 通知提醒」填写个人邮箱。")
        final_subject = f"[Nexstep自测] {clean_subject}"
    else:
        target_recipient = (to_email or "").strip()
        if not _EMAIL_RE.match(target_recipient):
            raise ValueError("收件 HR 邮箱格式不正确，请核对后再发送。")
        with db.connect() as conn:
            app_row = conn.execute(
                "SELECT id, status, notes FROM applications WHERE package_id = ? ORDER BY id DESC LIMIT 1",
                (package_id,),
            ).fetchone()
            if app_row and "[email_direct]" in str(app_row["notes"] or ""):
                raise ValueError("该岗位已通过邮箱直投发送过，系统已拦截重复投递。")
        final_subject = clean_subject

    company = str(detail.get("company") or "").strip()
    stem = _safe_company_pdf_stem(company, fallback=f"resume_{package_id}")
    attachment_name = f"{stem}.pdf"

    msg = EmailMessage()
    msg["Subject"] = final_subject
    msg["From"] = smtp["user"]
    msg["To"] = target_recipient
    msg.set_content(clean_body, subtype="plain", charset="utf-8")
    msg.add_attachment(
        pdf_path.read_bytes(),
        maintype="application",
        subtype="pdf",
        filename=attachment_name,
    )

    if smtp["security"] == "ssl":
        with smtplib.SMTP_SSL(smtp["host"], smtp["port"], timeout=20) as client:
            client.login(smtp["user"], smtp["password"])
            client.send_message(msg)
    elif smtp["security"] == "starttls":
        with smtplib.SMTP(smtp["host"], smtp["port"], timeout=20) as client:
            client.starttls()
            client.login(smtp["user"], smtp["password"])
            client.send_message(msg)
    else:
        with smtplib.SMTP(smtp["host"], smtp["port"], timeout=20) as client:
            client.login(smtp["user"], smtp["password"])
            client.send_message(msg)

    if test_mode:
        _mark_self_test_passed(root, target_recipient)
        return {
            "status": "test_sent",
            "test_mode": True,
            "recipient": target_recipient,
            "attachment_name": attachment_name,
            "self_test_passed": True,
        }

    # Formal send succeeded: update or insert application row as '已投递'
    now = utc_now_iso()
    domain = target_recipient.split("@")[-1] if "@" in target_recipient else ""
    note_entry = f"[email_direct] {now[:16]} -> *@{domain} ({attachment_name})"
    with db.connect() as conn:
        app_row = conn.execute(
            "SELECT id, notes FROM applications WHERE package_id = ? ORDER BY id DESC LIMIT 1",
            (package_id,),
        ).fetchone()
        if app_row is not None:
            prev_notes = str(app_row["notes"] or "").strip()
            merged_notes = f"{prev_notes}\n{note_entry}".strip() if prev_notes else note_entry
            conn.execute(
                """
                UPDATE applications
                SET status = '已投递', channel = 'email', submitted_at = ?, notes = ?, updated_at = ?
                WHERE id = ?
                """,
                (now, merged_notes, now, int(app_row["id"])),
            )
            application_id = int(app_row["id"])
        else:
            cur = conn.execute(
                """
                INSERT INTO applications (
                    job_id, package_id, channel, mode, status, submitted_at, notes, updated_at
                ) VALUES (?, ?, 'email', 'manual', '已投递', ?, ?, ?)
                """,
                (int(detail["job_id"]), package_id, now, note_entry, now),
            )
            application_id = int(cur.lastrowid)

    return {
        "status": "sent",
        "test_mode": False,
        "recipient_domain": domain,
        "attachment_name": attachment_name,
        "application_id": application_id,
        "application_status": "已投递",
    }
