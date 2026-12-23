"""Safe GUI settings store, .env updater, resume importer, and schedule controller."""

from __future__ import annotations

import base64
import html as html_lib
import io
import json
import os
import re
import subprocess
import sys
import threading
import time
import xml.etree.ElementTree as ET
import zipfile
from datetime import datetime
from pathlib import Path
from typing import Any

import yaml
from dotenv import dotenv_values, load_dotenv
from pypdf import PdfReader

from .config import UserConfig, get_project_root, load_user_config
from .db import Database
from .master import (
    MasterBullet,
    MasterEducation,
    MasterExperience,
    MasterProfile,
    QABank,
    SkillItem,
)
from .presets import (
    EMAIL_PROVIDER_PRESETS,
    LLM_PROVIDER_PRESETS,
    PUSH_PROVIDER_PRESETS,
    resolve_email_preset,
    resolve_llm_preset,
    resolve_push_preset,
)

SCHEDULE_TASK_NAME = "JobAutoDailyEmail1600"
_TIME_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")
_SCHEDULE_CACHE_TTL_SEC = 60.0
_SCHEDULE_CACHE_LOCK = threading.Lock()
_SCHEDULE_CACHE: tuple[float, dict[str, Any]] | None = None


def _mask_secret(raw: str) -> str:
    text = (raw or "").strip()
    if not text:
        return ""
    if len(text) < 16:
        return "****"
    return f"{text[:2]}...{text[-2:]}"


def _clean_env_val(raw: str) -> str:
    return str(raw or "").replace("\r", "").replace("\n", "").strip()


def upsert_env_vars(env_path: Path, updates: dict[str, str]) -> list[str]:
    """Safely update/append keys in .env while preserving unrelated lines and syncing os.environ."""
    env_path.parent.mkdir(parents=True, exist_ok=True)
    clean_updates = {
        k.strip(): _clean_env_val(v)
        for k, v in updates.items()
        if k.strip() and _clean_env_val(v) != ""
    }
    if not clean_updates:
        return []

    existing_lines = (
        env_path.read_text(encoding="utf-8").splitlines() if env_path.is_file() else []
    )
    remaining = dict(clean_updates)
    new_lines: list[str] = []

    for line in existing_lines:
        stripped = line.strip()
        replaced = False
        for key in list(remaining):
            if stripped.startswith(f"{key}="):
                new_lines.append(f"{key}={remaining.pop(key)}")
                replaced = True
                break
        if not replaced:
            new_lines.append(line)

    for key, val in remaining.items():
        new_lines.append(f"{key}={val}")

    env_path.write_text("\n".join(new_lines).rstrip() + "\n", encoding="utf-8")
    for key, val in clean_updates.items():
        os.environ[key] = val
    return list(clean_updates.keys())


def _split_csv_tokens(raw: Any) -> list[str]:
    if isinstance(raw, list):
        return [str(x).strip() for x in raw if str(x).strip()]
    text = str(raw or "").strip()
    if not text:
        return []
    return [tok.strip() for tok in re.split(r"[,，、;\n]+", text) if tok.strip()]


def _read_env_map(root: Path) -> dict[str, str]:
    env_path = root / ".env"
    load_dotenv(env_path, override=False)
    merged: dict[str, str] = {}
    if env_path.is_file():
        for k, v in dotenv_values(env_path).items():
            if v is not None:
                merged[k] = str(v)
    for k, v in os.environ.items():
        if v:
            merged.setdefault(k, v)
    return merged


def query_daily_email_schedule(*, force_refresh: bool = False) -> dict[str, Any]:
    """Query daily digest email schedule status with a 60s TTL cache to avoid blocking PowerShell calls."""
    global _SCHEDULE_CACHE
    if os.name != "nt":
        return {
            "supported": False,
            "enabled": False,
            "send_time": "16:00",
            "timezone": "Asia/Shanghai (UTC+8)",
            "note": "非 Windows 系统可通过 crontab 配置：0 16 * * * job-agent daily-cycle --skip-sync --skip-edge --skip-prefilter --skip-llm --send-email",
        }
    now = time.monotonic()
    if not force_refresh:
        with _SCHEDULE_CACHE_LOCK:
            if _SCHEDULE_CACHE is not None and (now - _SCHEDULE_CACHE[0]) < _SCHEDULE_CACHE_TTL_SEC:
                return dict(_SCHEDULE_CACHE[1])
    try:
        ps_cmd = (
            "$t = Get-ScheduledTask -TaskName $env:JA_TASK_NAME -ErrorAction SilentlyContinue; "
            "if ($null -eq $t) { Write-Output '{\"enabled\":false}' } "
            "else { "
            "$tr = $t.Triggers | Select-Object -First 1; "
            "$sb = if ($tr.StartBoundary) { $tr.StartBoundary } else { '' }; "
            "$info = Get-ScheduledTaskInfo -TaskName $t.TaskName -ErrorAction SilentlyContinue; "
            "Write-Output (@{enabled=($t.State -ne 'Disabled');state=[string]$t.State;start_boundary=$sb;next_run=([string]$info.NextRunTime)} | ConvertTo-Json -Compress) "
            "}"
        )
        ps_env = {**os.environ, "JA_TASK_NAME": SCHEDULE_TASK_NAME}
        proc = subprocess.run(
            ["powershell", "-NoProfile", "-Command", ps_cmd],
            capture_output=True,
            text=True,
            timeout=6,
            check=False,
            env=ps_env,
        )
        raw = (proc.stdout or "").strip()
        data = json.loads(raw) if raw.startswith("{") else {}
        sb = str(data.get("start_boundary") or "")
        m = re.search(r"T(\d{2}:\d{2})", sb)
        send_time = m.group(1) if m else "16:00"
        result = {
            "supported": True,
            "task_name": SCHEDULE_TASK_NAME,
            "enabled": bool(data.get("enabled", False)),
            "state": data.get("state", "NotRegistered"),
            "send_time": send_time,
            "next_run": data.get("next_run", ""),
            "timezone": "China Standard Time (UTC+8 东八区)",
        }
        with _SCHEDULE_CACHE_LOCK:
            _SCHEDULE_CACHE = (time.monotonic(), dict(result))
        return result
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError) as exc:
        return {
            "supported": True,
            "enabled": False,
            "send_time": "16:00",
            "timezone": "China Standard Time (UTC+8 东八区)",
            "error": str(exc),
        }


def configure_daily_email_schedule(
    *,
    enabled: bool,
    send_time: str = "16:00",
    root: Path | None = None,
) -> dict[str, Any]:
    """Enable/disable Windows Task Scheduler daily email trigger cleanly."""
    clean_time = (send_time or "16:00").strip()
    if not _TIME_RE.match(clean_time):
        raise ValueError(f"时间格式须为 HH:MM（例如 16:00），收到：{send_time!r}")
    resolved_root = (root or get_project_root()).resolve()

    if os.name != "nt":
        hh, mm = clean_time.split(":")
        return {
            "status": "unsupported_os",
            "enabled": False,
            "send_time": clean_time,
            "cron_hint": f"{int(mm)} {int(hh)} * * * cd {resolved_root} && .venv/bin/python -m job_agent.cli daily-cycle --skip-sync --skip-edge --skip-prefilter --skip-llm --send-email",
        }

    bat_path = resolved_root / "scripts" / "send_daily_email.bat"
    if getattr(sys, "frozen", False):
        exe_path = Path(sys.executable).resolve()
        arg = (
            f'/c "set JOB_AUTO_ROOT={resolved_root}&& '
            f'\\"{exe_path}\\" daily-cycle --skip-sync --skip-edge --skip-prefilter --skip-llm --send-email"'
        )
        task_exec = "cmd.exe"
        task_arg = arg
    else:
        task_exec = "cmd.exe"
        task_arg = f'/c "{bat_path}"'

    if enabled:
        ps_cmd = (
            "$action = New-ScheduledTaskAction -Execute $env:JA_TASK_EXEC -Argument $env:JA_TASK_ARG -WorkingDirectory $env:JA_TASK_WORKDIR; "
            "$trigger = New-ScheduledTaskTrigger -Daily -At $env:JA_TASK_TIME; "
            "$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries; "
            "Register-ScheduledTask -TaskName $env:JA_TASK_NAME -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null"
        )
    else:
        ps_cmd = "Unregister-ScheduledTask -TaskName $env:JA_TASK_NAME -Confirm:$false -ErrorAction SilentlyContinue"

    ps_env = {
        **os.environ,
        "JA_TASK_NAME": SCHEDULE_TASK_NAME,
        "JA_TASK_EXEC": task_exec,
        "JA_TASK_ARG": task_arg,
        "JA_TASK_WORKDIR": str(resolved_root),
        "JA_TASK_TIME": clean_time,
    }
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-Command", ps_cmd],
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
        env=ps_env,
    )
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.strip() or proc.stdout.strip() or "修改计划任务失败")
    return {"status": "ok", **query_daily_email_schedule(force_refresh=True)}


def _load_root_config(resolved_root: Path) -> UserConfig:
    local_cfg = resolved_root / "config" / "user_config.yaml"
    if local_cfg.is_file():
        return load_user_config(config_path=local_cfg)
    ex_cfg = resolved_root / "config" / "user_config.example.yaml"
    if ex_cfg.is_file():
        return load_user_config(config_path=ex_cfg)
    return load_user_config()


def read_safe_app_settings(
    *,
    root: Path | None = None,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Return non-secret settings view + presets + master resume status for the UI."""
    resolved_root = (root or get_project_root()).resolve()
    resolved_db = (db_path or (resolved_root / "data" / "job_agent.db")).resolve()
    cfg = _load_root_config(resolved_root)
    env_map = _read_env_map(resolved_root)

    llm_preset = resolve_llm_preset(cfg.llm.primary_provider)
    llm_env_name = (cfg.llm.api_key_env or llm_preset.get("api_key_env") or "LLM_API_KEY").strip()
    llm_key_raw = env_map.get(llm_env_name, "")

    fb_env_name = (cfg.llm.fallback_api_key_env or "FALLBACK_LLM_API_KEY").strip()
    fb_key_raw = env_map.get(fb_env_name, "")

    smtp_host_val = (env_map.get(cfg.notifications.smtp_host_env, "") or cfg.notifications.smtp_host).strip()
    smtp_port_val = (
        env_map.get(cfg.notifications.smtp_port_env, "").strip()
        or (str(cfg.notifications.smtp_port) if cfg.notifications.smtp_port else "")
        or str(resolve_email_preset(cfg.notifications.email_preset).get("port") or 465)
    )
    smtp_user_val = env_map.get(cfg.notifications.smtp_user_env, "").strip()
    smtp_pass_raw = env_map.get(cfg.notifications.smtp_pass_env, "")
    push_env_name = (cfg.notifications.push_webhook_env or "PUSH_WEBHOOK_URL").strip()
    push_url_raw = env_map.get(push_env_name, "")
    relay_env_name = (cfg.cloud_relay.relay_secret_env or "CLOUD_RELAY_SECRET").strip()
    relay_secret_raw = env_map.get(relay_env_name, "")
    from .company_check import (
        COMPANY_MCP_PRESETS,
        resolve_company_api_key,
        resolve_company_check_endpoint,
    )

    cc_url, cc_env_name = resolve_company_check_endpoint(cfg)
    cc_key_raw = env_map.get(cc_env_name, "") if cc_env_name else ""
    cc_token, cc_auth_source = resolve_company_api_key(cfg, root=resolved_root)
    cc_oauth_ready = bool(cc_token and cc_auth_source == "tyc_oauth")

    master_summary: dict[str, Any] = {"loaded": False, "version_tag": None, "bullets": 0}
    if resolved_db.is_file():
        db = Database(resolved_db)
        with db.connect() as conn:
            row = conn.execute(
                "SELECT version_tag, profile_json, created_at FROM master_versions ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if row:
                bullets = 0
                school = ""
                major_val = ""
                grad_val: int | None = None
                skills_count = 0
                experiences_preview: list[dict[str, Any]] = []
                try:
                    prof = json.loads(row["profile_json"] or "{}")
                    edu = prof.get("education") or {}
                    school = str(edu.get("school") or "")
                    major_val = str(edu.get("major") or "")
                    if edu.get("graduation_year"):
                        grad_val = int(edu["graduation_year"])
                    skills_count = len(prof.get("skills") or [])
                    for exp in prof.get("experiences") or []:
                        b_list = exp.get("bullets") or []
                        bullets += len(b_list)
                        experiences_preview.append(
                            {
                                "organization": str(exp.get("organization") or ""),
                                "role": str(exp.get("role") or ""),
                                "period": str(exp.get("period") or ""),
                                "category": str(exp.get("category") or "project"),
                                "bullet_count": len(b_list),
                            }
                        )
                except (json.JSONDecodeError, ValueError, TypeError):
                    pass
                master_summary = {
                    "loaded": True,
                    "version_tag": row["version_tag"],
                    "school": school,
                    "major": major_val,
                    "graduation_year": grad_val,
                    "bullets": bullets,
                    "experiences_count": len(experiences_preview),
                    "skills_count": skills_count,
                    "demo_url": str(prof.get("demo_url") or "").strip(),
                    "certifications": [str(c).strip() for c in (prof.get("certifications") or []) if str(c).strip()],
                    "experiences_preview": experiences_preview,
                    "uploaded_docs": list_uploaded_master_docs(resolved_root),
                    "updated_at": row["created_at"],
                }
    if "uploaded_docs" not in master_summary:
        master_summary["uploaded_docs"] = list_uploaded_master_docs(resolved_root)

    from .filters import REFERENCE_FILTER_TEMPLATES

    provider_models: dict[str, str] = {
        str(k): str(v).strip()
        for k, v in (cfg.llm.provider_models or {}).items()
        if str(k).strip() and str(v).strip()
    }
    if (cfg.llm.default_model or "").strip():
        provider_models[str(llm_preset["id"])] = str(cfg.llm.default_model).strip()

    provider_base_urls: dict[str, str] = {
        str(k): str(v).strip()
        for k, v in (cfg.llm.provider_base_urls or {}).items()
        if str(k).strip() and str(v).strip()
    }
    if (cfg.llm.base_url or "").strip():
        provider_base_urls[str(llm_preset["id"])] = str(cfg.llm.base_url).strip()

    annotated_llm_presets: list[dict[str, Any]] = []
    for p in LLM_PROVIDER_PRESETS.values():
        pid = str(p["id"])
        p_env = str(p.get("api_key_env") or "LLM_API_KEY").strip()
        p_key_raw = env_map.get(p_env, "")
        annotated_llm_presets.append(
            {
                **p,
                "configured_model": provider_models.get(pid, ""),
                "configured_base_url": provider_base_urls.get(pid) or str(p.get("base_url") or ""),
                "api_key_set": bool(p_key_raw) or (p.get("requires_key") is False),
                "api_key_masked": _mask_secret(p_key_raw),
            }
        )

    return {
        "status": "ok",
        "llm_presets": annotated_llm_presets,
        "email_presets": list(EMAIL_PROVIDER_PRESETS.values()),
        "push_presets": list(PUSH_PROVIDER_PRESETS.values()),
        "filter_reference_templates": REFERENCE_FILTER_TEMPLATES,
        "company_check_presets": [
            {"id": k, **v} for k, v in COMPANY_MCP_PRESETS.items()
        ],
        "llm": {
            "primary_provider": cfg.llm.primary_provider,
            "primary_provider_label": llm_preset.get("label", cfg.llm.primary_provider),
            "base_url": cfg.llm.base_url or llm_preset.get("base_url", ""),
            "default_model": cfg.llm.default_model,
            "reasoning_model": cfg.llm.reasoning_model,
            "provider_models": provider_models,
            "provider_base_urls": provider_base_urls,
            "api_key_env": llm_env_name,
            "api_key_set": bool(llm_key_raw) or (llm_preset.get("requires_key") is False),
            "api_key_masked": _mask_secret(llm_key_raw),
            "fallback_enabled": cfg.llm.fallback_enabled,
            "fallback_base_url": cfg.llm.fallback_base_url,
            "fallback_model": cfg.llm.fallback_model,
            "fallback_api_key_env": fb_env_name,
            "fallback_api_key_set": bool(fb_key_raw),
            "fallback_api_key_masked": _mask_secret(fb_key_raw),
        },
        "notifications": {
            "strategy": cfg.notifications.strategy,
            "desktop_notify_enabled": cfg.notifications.desktop_notify_enabled,
            "push_preset": cfg.notifications.push_preset,
            "push_webhook_env": push_env_name,
            "push_webhook_set": bool(push_url_raw),
            "push_webhook_masked": _mask_secret(push_url_raw),
            "provider": cfg.notifications.provider,
            "email_preset": cfg.notifications.email_preset,
            "email_to": cfg.notifications.email_to,
            "smtp_host": smtp_host_val,
            "smtp_port": int(smtp_port_val) if str(smtp_port_val).isdigit() else 465,
            "smtp_security": cfg.notifications.smtp_security,
            "smtp_user": smtp_user_val,
            "smtp_pass_set": bool(smtp_pass_raw),
            "smtp_pass_masked": _mask_secret(smtp_pass_raw),
        },
        "profile": {
            "resume_path": cfg.profile.resume_path,
            "graduation_year": cfg.profile.graduation_year,
            "degree": cfg.profile.degree,
            "major": cfg.profile.major,
            "target_roles": cfg.profile.target_roles,
        },
        "preferences": {
            "primary_cities": cfg.preferences.primary_cities,
            "secondary_cities": cfg.preferences.secondary_cities,
            "excluded_keywords": cfg.preferences.excluded_keywords,
            "custom_filter": cfg.preferences.custom_filter.model_dump(),
        },
        "scoring": {
            "min_score_for_package": cfg.scoring.min_score_for_package,
            "daily_top_n": cfg.scoring.daily_top_n,
        },
        "master": master_summary,
        "schedule": query_daily_email_schedule(),
        "cloud_relay": {
            "enabled": cfg.cloud_relay.enabled,
            "provider": cfg.cloud_relay.provider,
            "endpoint_url": cfg.cloud_relay.endpoint_url,
            "pairing_id": cfg.cloud_relay.pairing_id,
            "relay_secret_env": relay_env_name,
            "relay_secret_set": bool(relay_secret_raw),
            "relay_secret_masked": _mask_secret(relay_secret_raw),
            "ttl_days": cfg.cloud_relay.ttl_days,
            "auto_fallback_to_email": cfg.cloud_relay.auto_fallback_to_email,
            "auto_sync_enabled": cfg.cloud_relay.auto_sync_enabled,
            "auto_pull_interval_minutes": cfg.cloud_relay.auto_pull_interval_minutes,
        },
        "company_check": {
            "enabled": cfg.company_check.enabled,
            "provider": cfg.company_check.provider,
            "mcp_url": cc_url,
            "api_key_env": cc_env_name,
            "api_key_set": bool(cc_key_raw or cc_oauth_ready),
            "api_key_masked": (
                _mask_secret(cc_key_raw)
                if cc_key_raw
                else ("tyc CLI OAuth 已登录（免填 Key）" if cc_oauth_ready else "")
            ),
            "cache_days": cfg.company_check.cache_days,
            "min_score_to_check": cfg.company_check.min_score_to_check,
            "auto_reject_severe_risk": cfg.company_check.auto_reject_severe_risk,
            "max_companies_per_run": cfg.company_check.max_companies_per_run,
        },
    }


def save_app_settings(
    payload: dict[str, Any],
    *,
    root: Path | None = None,
) -> dict[str, Any]:
    """Validate and persist GUI configuration into config/user_config.yaml and .env."""
    resolved_root = (root or get_project_root()).resolve()
    cfg_path = resolved_root / "config" / "user_config.yaml"
    if cfg_path.is_file():
        raw_cfg = yaml.safe_load(cfg_path.read_text(encoding="utf-8")) or {}
    else:
        ex = resolved_root / "config" / "user_config.example.yaml"
        raw_cfg = yaml.safe_load(ex.read_text(encoding="utf-8")) if ex.is_file() else {}
    if not isinstance(raw_cfg, dict):
        raw_cfg = {}

    env_updates: dict[str, str] = {}

    if "llm" in payload and isinstance(payload["llm"], dict):
        lin = payload["llm"]
        preset = resolve_llm_preset(lin.get("primary_provider"))
        provider_id = str(preset["id"])
        sec = dict(raw_cfg.get("llm") or {})
        sec["primary_provider"] = provider_id
        sec["base_url"] = str(lin.get("base_url") if lin.get("base_url") is not None else preset.get("base_url", "")).strip()
        saved_model = str(lin.get("default_model") or "").strip()
        sec["default_model"] = saved_model
        sec["reasoning_model"] = str(lin.get("reasoning_model") or saved_model).strip()
        sec["lite_model"] = saved_model
        p_models = dict(sec.get("provider_models") or {})
        if saved_model:
            p_models[provider_id] = saved_model
        else:
            p_models.pop(provider_id, None)
        sec["provider_models"] = p_models

        p_bases = dict(sec.get("provider_base_urls") or {})
        if sec["base_url"]:
            p_bases[provider_id] = sec["base_url"]
        else:
            p_bases.pop(provider_id, None)
        sec["provider_base_urls"] = p_bases

        env_name = str(lin.get("api_key_env") or preset.get("api_key_env") or "LLM_API_KEY").strip()
        sec["api_key_env"] = env_name
        sec["fallback_enabled"] = bool(lin.get("fallback_enabled", False))
        sec["fallback_base_url"] = str(lin.get("fallback_base_url") or "").strip()
        sec["fallback_model"] = str(lin.get("fallback_model") or "").strip()
        sec["fallback_api_key_env"] = str(lin.get("fallback_api_key_env") or "FALLBACK_LLM_API_KEY").strip()
        raw_cfg["llm"] = sec

        if lin.get("api_key"):
            env_updates[env_name] = str(lin["api_key"]).strip()
        if sec["base_url"] and preset["mode"] != "gemini":
            env_updates["LLM_BASE_URL"] = sec["base_url"]
        if lin.get("fallback_api_key"):
            env_updates[sec["fallback_api_key_env"]] = str(lin["fallback_api_key"]).strip()

    if "notifications" in payload and isinstance(payload["notifications"], dict):
        nin = payload["notifications"]
        epreset = resolve_email_preset(nin.get("email_preset"))
        ppreset = resolve_push_preset(nin.get("push_preset"))
        sec = dict(raw_cfg.get("notifications") or {})
        strat = str(nin.get("strategy") or sec.get("strategy") or "app_first").strip().lower()
        if strat in {"app_first", "app_and_email", "app_only", "email_only"}:
            sec["strategy"] = strat
        if nin.get("desktop_notify_enabled") is not None:
            sec["desktop_notify_enabled"] = bool(nin.get("desktop_notify_enabled"))
        if nin.get("push_preset") is not None:
            sec["push_preset"] = str(ppreset["id"])
        push_env = str(sec.get("push_webhook_env") or "PUSH_WEBHOOK_URL")
        if nin.get("push_webhook_url"):
            env_updates[push_env] = str(nin["push_webhook_url"]).strip()

        provider_val = str(nin.get("provider") or sec.get("provider") or "email_smtp").strip()
        sec["provider"] = provider_val if provider_val in {"email_smtp", "webhook", "none"} else "email_smtp"
        if nin.get("email_preset") is not None:
            sec["email_preset"] = str(epreset["id"])
        if nin.get("email_to") is not None:
            sec["email_to"] = str(nin.get("email_to") or "").strip()
        if nin.get("smtp_host") is not None or "email_preset" in nin:
            smtp_host = str(nin.get("smtp_host") if nin.get("smtp_host") is not None else epreset.get("host", "")).strip()
            sec["smtp_host"] = smtp_host
            if smtp_host:
                env_updates[str(sec.get("smtp_host_env") or "SMTP_HOST")] = smtp_host
        if nin.get("smtp_port") is not None or "email_preset" in nin:
            smtp_port = int(nin.get("smtp_port") or epreset.get("port") or 465)
            sec["smtp_port"] = smtp_port
            env_updates[str(sec.get("smtp_port_env") or "SMTP_PORT")] = str(smtp_port)
        if nin.get("smtp_security") is not None or "email_preset" in nin:
            sec_mode = str(nin.get("smtp_security") or epreset.get("security") or "auto").strip().lower()
            sec["smtp_security"] = sec_mode if sec_mode in {"auto", "ssl", "starttls", "none"} else "auto"
        raw_cfg["notifications"] = sec

        user_env = str(sec.get("smtp_user_env") or "SMTP_USER")
        pass_env = str(sec.get("smtp_pass_env") or "SMTP_PASS")
        if nin.get("smtp_user"):
            env_updates[user_env] = str(nin["smtp_user"]).strip()
        if nin.get("smtp_pass"):
            env_updates[pass_env] = str(nin["smtp_pass"]).strip()

    if "profile" in payload and isinstance(payload["profile"], dict):
        pin = payload["profile"]
        sec = dict(raw_cfg.get("profile") or {})
        if pin.get("graduation_year"):
            sec["graduation_year"] = int(pin["graduation_year"])
        if pin.get("degree") is not None:
            sec["degree"] = str(pin["degree"]).strip() or "本科"
        if pin.get("major") is not None:
            sec["major"] = str(pin["major"]).strip()
        if pin.get("target_roles") is not None:
            sec["target_roles"] = _split_csv_tokens(pin["target_roles"])
        raw_cfg["profile"] = sec

    if "preferences" in payload and isinstance(payload["preferences"], dict):
        pref_in = payload["preferences"]
        sec = dict(raw_cfg.get("preferences") or {})
        if pref_in.get("primary_cities") is not None:
            sec["primary_cities"] = _split_csv_tokens(pref_in["primary_cities"])
        if pref_in.get("secondary_cities") is not None:
            sec["secondary_cities"] = _split_csv_tokens(pref_in["secondary_cities"])
        if pref_in.get("excluded_keywords") is not None:
            sec["excluded_keywords"] = _split_csv_tokens(pref_in["excluded_keywords"])
        if isinstance(pref_in.get("custom_filter"), dict):
            cf_in = pref_in["custom_filter"]
            cf_sec = dict(sec.get("custom_filter") or {})
            if cf_in.get("enabled") is not None:
                cf_sec["enabled"] = bool(cf_in["enabled"])
            if cf_in.get("mode") in {"override", "blend"}:
                cf_sec["mode"] = str(cf_in["mode"])
            if cf_in.get("base_score") is not None:
                cf_sec["base_score"] = max(0, min(100, int(cf_in["base_score"])))
            if cf_in.get("min_display_score") is not None:
                cf_sec["min_display_score"] = max(0, min(200, int(cf_in["min_display_score"])))
            if cf_in.get("city_scope") in {"all", "primary_only", "primary_and_secondary", "allow_nationwide"}:
                cf_sec["city_scope"] = str(cf_in["city_scope"])
            if isinstance(cf_in.get("rules"), list):
                cleaned_rules: list[dict[str, Any]] = []
                for idx, r in enumerate(cf_in["rules"]):
                    if not isinstance(r, dict):
                        continue
                    cleaned_rules.append(
                        {
                            "id": str(r.get("id") or f"rule_{idx + 1}").strip(),
                            "name": str(r.get("name") or f"自定义口径 {idx + 1}").strip(),
                            "enabled": bool(r.get("enabled", True)),
                            "field": str(r.get("field") or "any_text"),
                            "match_mode": str(r.get("match_mode") or "multi_any"),
                            "values": _split_csv_tokens(r.get("values")),
                            "action": str(r.get("action") or "add"),
                            "score": max(0, min(200, int(r.get("score") if r.get("score") is not None else 20))),
                        }
                    )
                cf_sec["rules"] = cleaned_rules
            for list_key in (
                "custom_cities",
                "job_types",
                "apply_channels",
                "factcheck_statuses",
                "sources",
                "include_keywords",
                "excluded_keywords",
            ):
                if cf_in.get(list_key) is not None:
                    cf_sec[list_key] = _split_csv_tokens(cf_in[list_key])
            sec["custom_filter"] = cf_sec
        raw_cfg["preferences"] = sec

    if "scoring" in payload and isinstance(payload["scoring"], dict):
        sin = payload["scoring"]
        sec = dict(raw_cfg.get("scoring") or {})
        if sin.get("min_score_for_package") is not None:
            sec["min_score_for_package"] = int(sin["min_score_for_package"])
        if sin.get("daily_top_n") is not None:
            sec["daily_top_n"] = int(sin["daily_top_n"])
        raw_cfg["scoring"] = sec

    if "cloud_relay" in payload and isinstance(payload["cloud_relay"], dict):
        rin = payload["cloud_relay"]
        sec = dict(raw_cfg.get("cloud_relay") or {})
        if rin.get("enabled") is not None:
            sec["enabled"] = bool(rin["enabled"])
        if rin.get("provider") in {"none", "cloudflare_worker", "custom_http"}:
            sec["provider"] = str(rin["provider"])
        if rin.get("endpoint_url") is not None:
            sec["endpoint_url"] = str(rin["endpoint_url"] or "").strip()
        if rin.get("pairing_id") is not None:
            sec["pairing_id"] = str(rin["pairing_id"] or "").strip()
        if rin.get("ttl_days") is not None:
            sec["ttl_days"] = max(1, min(30, int(rin["ttl_days"])))
        if rin.get("auto_fallback_to_email") is not None:
            sec["auto_fallback_to_email"] = bool(rin["auto_fallback_to_email"])
        if rin.get("auto_sync_enabled") is not None:
            sec["auto_sync_enabled"] = bool(rin["auto_sync_enabled"])
        if rin.get("auto_pull_interval_minutes") is not None:
            sec["auto_pull_interval_minutes"] = max(5, min(120, int(rin["auto_pull_interval_minutes"])))
        sec["relay_secret_env"] = str(rin.get("relay_secret_env") or sec.get("relay_secret_env") or "CLOUD_RELAY_SECRET").strip()

        # Enforce globally unique pairing_id (account name) when remote cloud relay is enabled
        eff_enabled = bool(sec.get("enabled"))
        eff_provider = str(sec.get("provider") or "none")
        eff_endpoint = str(sec.get("endpoint_url") or "").strip()
        eff_pid = str(sec.get("pairing_id") or "").strip()
        eff_secret = str(rin.get("relay_secret") or "").strip() or os.environ.get(sec["relay_secret_env"], "").strip()
        if rin.get("relay_secret") and len(str(rin["relay_secret"]).strip()) < 12:
            raise ValueError("端到端加密口令长度至少需要 12 个字符（建议使用 16 位以上强随机口令）。")
        if eff_enabled and eff_provider != "none" and eff_endpoint:
            from .cloud_relay import _is_allowed_relay_endpoint, verify_remote_pairing_ownership

            if not _is_allowed_relay_endpoint(eff_endpoint):
                raise ValueError("远端云中继必须使用 HTTPS 地址（仅本机 127.0.0.1 / localhost 允许 HTTP 调试）。")
            if eff_pid:
                if not re.match(r"^[a-zA-Z0-9._-]{1,96}$", eff_pid):
                    raise ValueError("账户名（pairing_id）格式无效，仅支持 1-96 位字母、数字、点、下划线或短横线。")
                chk = verify_remote_pairing_ownership(eff_endpoint, eff_pid, eff_secret)
                if chk.get("state") == "taken":
                    raise ValueError(
                        str(chk.get("error") or "该账户名（pairing_id）已被占用，不允许重复使用，请更换独立账户名或核对原密码。")
                    )
                if chk.get("state") == "invalid":
                    raise ValueError(str(chk.get("error") or "账户名（pairing_id）格式无效。"))

        raw_cfg["cloud_relay"] = sec
        if rin.get("relay_secret"):
            env_updates[sec["relay_secret_env"]] = str(rin["relay_secret"]).strip()

    if "company_check" in payload and isinstance(payload["company_check"], dict):
        from .company_check import COMPANY_MCP_PRESETS

        ccin = payload["company_check"]
        sec = dict(raw_cfg.get("company_check") or {})
        if ccin.get("enabled") is not None:
            sec["enabled"] = bool(ccin["enabled"])
        prov = str(ccin.get("provider") or sec.get("provider") or "tianyancha_mcp").strip()
        if prov in COMPANY_MCP_PRESETS:
            sec["provider"] = prov
        preset = COMPANY_MCP_PRESETS.get(prov, {})
        if ccin.get("mcp_url") is not None:
            sec["mcp_url"] = str(ccin["mcp_url"] or "").strip()
        elif prov != "custom_mcp" and preset.get("mcp_url"):
            sec["mcp_url"] = preset["mcp_url"]
        if ccin.get("cache_days") is not None:
            sec["cache_days"] = max(1, min(365, int(ccin["cache_days"])))
        if ccin.get("min_score_to_check") is not None:
            sec["min_score_to_check"] = max(0, min(200, int(ccin["min_score_to_check"])))
        if ccin.get("auto_reject_severe_risk") is not None:
            sec["auto_reject_severe_risk"] = bool(ccin["auto_reject_severe_risk"])
        if ccin.get("max_companies_per_run") is not None:
            sec["max_companies_per_run"] = max(1, min(200, int(ccin["max_companies_per_run"])))
        key_env = str(
            ccin.get("api_key_env") or sec.get("api_key_env") or preset.get("default_key_env") or "TYC_MCP_API_KEY"
        ).strip()
        sec["api_key_env"] = key_env
        raw_cfg["company_check"] = sec
        if ccin.get("api_key"):
            env_updates[key_env] = str(ccin["api_key"]).strip()

    # Validate before writing disk so malformed config never breaks startup.
    validated = UserConfig.model_validate(raw_cfg)
    cfg_path.parent.mkdir(parents=True, exist_ok=True)
    cfg_path.write_text(
        yaml.safe_dump(raw_cfg, allow_unicode=True, sort_keys=False),
        encoding="utf-8",
    )
    updated_env = upsert_env_vars(resolved_root / ".env", env_updates)
    return {
        "status": "ok",
        "config_path": str(cfg_path),
        "updated_env_keys": updated_env,
        "primary_provider": validated.llm.primary_provider,
        "email_preset": validated.notifications.email_preset,
    }


def _extract_resume_text(raw_bytes: bytes, suffix: str) -> str:
    if suffix == ".pdf":
        reader = PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        return "\n".join(pages).strip()
    if suffix == ".docx":
        with zipfile.ZipFile(io.BytesIO(raw_bytes)) as zf:
            xml_bytes = zf.read("word/document.xml")
        root_el = ET.fromstring(xml_bytes)
        ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
        paras: list[str] = []
        for p in root_el.findall(".//w:p", ns):
            texts = [t.text for t in p.findall(".//w:t", ns) if t.text]
            if texts:
                paras.append("".join(texts).strip())
        return "\n".join(paras).strip()
    if suffix in {".html", ".htm"}:
        raw_html = raw_bytes.decode("utf-8", errors="ignore")
        cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.IGNORECASE | re.DOTALL)
        cleaned = re.sub(r"<(br|p|div|li|tr|h[1-6])[^>]*>", "\n", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"<[^>]+>", " ", cleaned)
        cleaned = html_lib.unescape(cleaned)
        lines = [re.sub(r"[ \t]+", " ", ln).strip() for ln in cleaned.splitlines()]
        return "\n".join(ln for ln in lines if ln).strip()
    return raw_bytes.decode("utf-8", errors="ignore").strip()


def _extract_demo_url_from_text(text: str) -> str:
    """Deterministically extract a project demo / portfolio URL from extracted resume text."""
    if not text:
        return ""
    # PDF text extraction sometimes wraps a long URL across a newline (e.g. feishu.cn/wiki/N7kG\nwyep...)
    normalized = re.sub(
        r"(https?://[^\s<>\"'）]+)\r?\n([A-Za-z0-9_~:/?#\[\]@!$&()*+,;=%.-]{4,60})",
        r"\1\2",
        text,
    )
    # Prefer URLs near 项目演示 / DEMO / 作品 / 开源 / github / feishu
    for pat in (
        r"(?:项目演示|项目展示|DEMO|作品集|在线演示)[^\n]{0,20}?(https?://[A-Za-z0-9._~:/?#\[\]@!$&()*+,;=%-]+)",
        r"(https?://(?:my\.feishu\.cn|github\.com|gitee\.com|notion\.so|yuque\.com)/[A-Za-z0-9._~:/?#\[\]@!$&()*+,;=%-]+)",
    ):
        m = re.search(pat, normalized, flags=re.IGNORECASE)
        if m:
            return m.group(1).rstrip(".,;。，；）)")
    return ""


def _sync_demo_url_to_secrets(vault_dir: Path, demo_url: str) -> None:
    """Persist extracted demo_url into local vault/personal_secrets.json (never tracked in git)."""
    clean_url = (demo_url or "").strip()
    if not clean_url:
        return
    secrets_path = vault_dir / "personal_secrets.json"
    try:
        data = json.loads(secrets_path.read_text(encoding="utf-8")) if secrets_path.is_file() else {}
        if not isinstance(data, dict):
            data = {}
        if data.get("demo_url") != clean_url:
            data["demo_url"] = clean_url
            secrets_path.parent.mkdir(parents=True, exist_ok=True)
            secrets_path.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    except (OSError, json.JSONDecodeError):
        pass


def _parse_resume_with_llm(
    extracted_text: str,
    cfg: UserConfig,
    *,
    version_tag: str,
    root: Path | None = None,
) -> tuple[MasterProfile, dict[str, Any]] | None:
    """Use the user's configured LLM to extract a complete factual MasterProfile + profile preferences."""
    if os.getenv("PYTEST_CURRENT_TEST"):
        return None
    try:
        from .llm import PromptAsset, build_llm_provider

        provider = build_llm_provider(cfg, project_root=root or get_project_root())
    except Exception:  # noqa: BLE001 — fallback cleanly if LLM isn't configured
        return None

    system_prompt = (
        "你是严谨的中文简历结构化解析与多份简历融合引擎。你必须严格忠于用户提供的简历原文，"
        "严禁编造任何未出现的数字、公司、项目、学校或技能。只返回合法 JSON。"
        "用户可能同时上传了多份面向不同方向的个人简历（如财务、审计、ERP、数据分析、AI自动化等），"
        "请你去重并全面融合所有真实经历（区分 internship 实习经历、project 个人/开发项目、training 校园/实训经历）、"
        "所有专业技能、证书、核心课程以及项目演示/作品集链接（demo_url，如飞书文档、GitHub、在线演示网址等），"
        "生成一份完整且丰富的 Master 简历母版。"
        "技能分类（category）请统一归纳为 3-4 个简洁大类（如：财税与ERP系统、审计与风控、数据与分析、AI与自动化），不要拆成十几个零散小类。"
        "注意：不要在学院名后添加多余宣传头衔（如国家一流本科专业建设点等）。"
    )
    resume_parse_schema: dict[str, Any] = {
        "type": "object",
        "properties": {
            "demo_url": {"type": "string"},
            "education": {
                "type": "object",
                "properties": {
                    "school": {"type": "string"},
                    "college": {"type": "string"},
                    "major": {"type": "string"},
                    "degree": {"type": "string"},
                    "period": {"type": "string"},
                    "graduation_year": {"type": "integer"},
                    "core_courses": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["school", "major", "degree", "period", "graduation_year"],
            },
            "certifications": {"type": "array", "items": {"type": "string"}},
            "skills": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "name": {"type": "string"},
                        "level": {"type": "string"},
                        "category": {"type": "string"},
                    },
                    "required": ["name", "level", "category"],
                },
            },
            "experiences": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {"type": "string"},
                        "category": {"type": "string", "enum": ["internship", "project", "training"]},
                        "organization": {"type": "string"},
                        "role": {"type": "string"},
                        "period": {"type": "string"},
                        "bullets": {
                            "type": "array",
                            "items": {
                                "type": "object",
                                "properties": {
                                    "id": {"type": "string"},
                                    "text": {"type": "string"},
                                    "tags": {"type": "array", "items": {"type": "string"}},
                                    "facts": {"type": "array", "items": {"type": "string"}},
                                },
                                "required": ["text"],
                            },
                        },
                    },
                    "required": ["category", "organization", "role", "period", "bullets"],
                },
            },
            "proper_nouns_whitelist": {"type": "array", "items": {"type": "string"}},
            "suggested_preferences": {
                "type": "object",
                "properties": {
                    "major": {"type": "string"},
                    "graduation_year": {"type": "integer"},
                    "degree": {"type": "string"},
                    "target_roles": {"type": "array", "items": {"type": "string"}},
                    "primary_cities": {"type": "array", "items": {"type": "string"}},
                },
            },
        },
        "required": ["education", "skills", "experiences"],
    }
    asset = PromptAsset(
        task="resume_parse",
        prompt_version="v1.1",
        recommended_model=cfg.llm.default_model or "gemini-3.8-flash",
        temperature=0.0,
        system_instruction=system_prompt,
        response_schema=resume_parse_schema,
    )
    try:
        raw = provider.generate_json(
            asset=asset,
            payload={"resume_text": extracted_text[:36000]},
            model_override=cfg.llm.default_model or None,
        )
        if not isinstance(raw, dict):
            return None
        edu_raw = raw.get("education") or {}
        grad_yr = int(edu_raw.get("graduation_year") or cfg.profile.graduation_year or 2027)
        edu = MasterEducation(
            school=str(edu_raw.get("school") or "未填写院校").strip(),
            college=str(edu_raw.get("college") or "").strip(),
            major=str(edu_raw.get("major") or cfg.profile.major or "未填写专业").strip(),
            degree=str(edu_raw.get("degree") or cfg.profile.degree or "本科").strip(),
            period=str(edu_raw.get("period") or f"{grad_yr - 4}.09 - {grad_yr}.06").strip(),
            graduation_year=grad_yr,
            core_courses=[str(c).strip() for c in (edu_raw.get("core_courses") or []) if str(c).strip()],
        )
        skills: list[SkillItem] = []
        for s in raw.get("skills") or []:
            if isinstance(s, dict) and str(s.get("name") or "").strip():
                skills.append(
                    SkillItem(
                        name=str(s["name"]).strip(),
                        level=str(s.get("level") or "熟练").strip(),
                        category=str(s.get("category") or "专业技能").strip(),
                    )
                )
        exps: list[MasterExperience] = []
        b_seq = 1
        for e_idx, exp in enumerate(raw.get("experiences") or [], start=1):
            if not isinstance(exp, dict):
                continue
            cat = str(exp.get("category") or "project").strip().lower()
            if cat not in {"internship", "project", "training"}:
                cat = "project"
            bullets: list[MasterBullet] = []
            for b in exp.get("bullets") or []:
                b_txt = str(b.get("text") if isinstance(b, dict) else b or "").strip()
                if not b_txt:
                    continue
                bullets.append(
                    MasterBullet(
                        id=f"B{b_seq}",
                        text=b_txt[:400],
                        tags=[str(t).strip() for t in (b.get("tags") or []) if str(t).strip()] if isinstance(b, dict) else [],
                        facts=[str(f).strip() for f in (b.get("facts") or []) if str(f).strip()] if isinstance(b, dict) else [],
                    )
                )
                b_seq += 1
            if not bullets:
                continue
            exps.append(
                MasterExperience(
                    id=f"EXP{e_idx}",
                    category=cat,  # type: ignore[arg-type]
                    organization=str(exp.get("organization") or f"经历 {e_idx}").strip(),
                    role=str(exp.get("role") or "核心成员").strip(),
                    period=str(exp.get("period") or "").strip(),
                    bullets=bullets,
                )
            )
        if not exps:
            return None
        parsed_demo_url = str(raw.get("demo_url") or "").strip()
        if not parsed_demo_url:
            parsed_demo_url = _extract_demo_url_from_text(extracted_text)
        profile = MasterProfile(
            version_tag=version_tag,
            education=edu,
            certifications=[str(c).strip() for c in (raw.get("certifications") or []) if str(c).strip()],
            skills=skills,
            experiences=exps,
            proper_nouns_whitelist=[
                str(w).strip() for w in (raw.get("proper_nouns_whitelist") or []) if str(w).strip()
            ],
            demo_url=parsed_demo_url,
        )
        prefs = raw.get("suggested_preferences") if isinstance(raw.get("suggested_preferences"), dict) else {}
        return profile, prefs
    except Exception:  # noqa: BLE001 — fallback cleanly to heuristic parser
        return None


def _build_starter_master_from_text(text: str, cfg: UserConfig, *, version_tag: str) -> MasterProfile:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    bullets: list[MasterBullet] = []
    for idx, ln in enumerate(lines[:10], start=1):
        clean_ln = re.sub(r"^[-*•·\d.)\s]+", "", ln).strip()
        if len(clean_ln) < 6:
            continue
        bullets.append(
            MasterBullet(
                id=f"B{idx}",
                text=clean_ln[:240],
                tags=[cfg.profile.major or "通用"],
                facts=[clean_ln[:120]],
            )
        )
    if not bullets:
        bullets.append(
            MasterBullet(
                id="B1",
                text=f"{cfg.profile.graduation_year} 届{cfg.profile.degree}（{cfg.profile.major or '相关专业'}）求职背景简历",
                tags=["教育背景"],
                facts=[],
            )
        )

    return MasterProfile(
        version_tag=version_tag,
        education=MasterEducation(
            school="个人院校（可在简历模板继续完善）",
            major=cfg.profile.major or "未填写专业",
            degree=cfg.profile.degree or "本科",
            period=f"{cfg.profile.graduation_year - 4}.09 - {cfg.profile.graduation_year}.06",
            graduation_year=cfg.profile.graduation_year,
        ),
        certifications=list(cfg.profile.certifications),
        skills=[],
        experiences=[
            MasterExperience(
                id="EXP1",
                category="project",
                organization="个人导入简历摘要",
                role=" / ".join(cfg.profile.target_roles[:2]) or "应届生",
                period=str(cfg.profile.graduation_year),
                bullets=bullets,
            )
        ],
        proper_nouns_whitelist=[],
        demo_url=_extract_demo_url_from_text(text),
    )


def import_resume_artifact(
    *,
    filename: str = "resume.txt",
    content_text: str | None = None,
    content_base64: str | None = None,
    auto_sync_profile: bool = True,
    db_path: Path | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    """Import a user's resume (.pdf/.docx/.md/.txt/.html/.json), parse into MasterProfile, and optionally sync preferences."""
    resolved_root = (root or get_project_root()).resolve()
    resolved_db = (db_path or (resolved_root / "data" / "job_agent.db")).resolve()
    vault_dir = resolved_root / "vault"
    vault_dir.mkdir(parents=True, exist_ok=True)

    safe_name = Path(filename or "resume.txt").name
    suffix = Path(safe_name).suffix.lower() or ".txt"
    if suffix not in _MASTER_DOC_EXTS:
        raise ValueError(f"不支持的简历文件格式：{suffix}（仅支持 {', '.join(sorted(_MASTER_DOC_EXTS))}）")
    if content_base64:
        raw_bytes = base64.b64decode(content_base64.encode("ascii"))
    else:
        raw_bytes = (content_text or "").encode("utf-8")
    if len(raw_bytes) > _MAX_RESUME_UPLOAD_BYTES:
        raise ValueError("简历文件体积超过 20 MB 上限，请压缩后重试。")
    if not raw_bytes:
        raise ValueError("简历内容为空，请选择 PDF/DOCX/TXT/MD/HTML/JSON 文件或粘贴简历正文。")

    saved_raw = vault_dir / f"uploaded_{safe_name}"
    saved_raw.write_bytes(raw_bytes)

    cfg = _load_root_config(resolved_root)
    db = Database(resolved_db)
    db.init_schema()

    parsed_with_llm = False
    suggested_prefs: dict[str, Any] = {}
    if suffix == ".json":
        profile = MasterProfile.model_validate(json.loads(raw_bytes.decode("utf-8")))
        qa_bank = QABank(version_tag=profile.version_tag, items=[])
        extracted_chars = len(raw_bytes)
    else:
        extracted = _extract_resume_text(raw_bytes, suffix)
        if not extracted:
            raise ValueError("未能从文件中提取文字，请尝试文本版 PDF/DOCX 或直接粘贴简历文本。")
        text_path = vault_dir / "resume_extracted_latest.txt"
        text_path.write_text(extracted, encoding="utf-8")
        stamp = datetime.now().strftime("ui-%Y%m%d-%H%M%S")
        llm_parsed = _parse_resume_with_llm(extracted, cfg, version_tag=stamp, root=resolved_root)
        if llm_parsed is not None:
            profile, suggested_prefs = llm_parsed
            parsed_with_llm = True
        else:
            profile = _build_starter_master_from_text(extracted, cfg, version_tag=stamp)
        qa_bank = QABank(version_tag=stamp, items=[])
        extracted_chars = len(extracted)

    master_id = db.upsert_master_version(
        version_tag=profile.version_tag,
        profile_json=profile.model_dump_json(),
        qa_bank_json=qa_bank.model_dump_json(),
    )
    if profile.demo_url:
        _sync_demo_url_to_secrets(vault_dir, profile.demo_url)

    synced_profile: dict[str, Any] = {}
    cfg_path = resolved_root / "config" / "user_config.yaml"
    if cfg_path.is_file():
        raw_cfg = yaml.safe_load(cfg_path.read_text(encoding="utf-8")) or {}
        if isinstance(raw_cfg, dict):
            prof_sec = dict(raw_cfg.get("profile") or {})
            prof_sec["resume_path"] = str(saved_raw)
            if auto_sync_profile:
                cand_major = str(suggested_prefs.get("major") or profile.education.major or "").strip()
                if cand_major and cand_major not in {"未填写专业", ""}:
                    prof_sec["major"] = cand_major
                    synced_profile["major"] = cand_major
                cand_grad = suggested_prefs.get("graduation_year") or profile.education.graduation_year
                if cand_grad and 2020 <= int(cand_grad) <= 2035:
                    prof_sec["graduation_year"] = int(cand_grad)
                    synced_profile["graduation_year"] = int(cand_grad)
                cand_deg = str(suggested_prefs.get("degree") or profile.education.degree or "").strip()
                if cand_deg:
                    prof_sec["degree"] = cand_deg
                    synced_profile["degree"] = cand_deg
                if profile.certifications:
                    prof_sec["certifications"] = list(profile.certifications)
                    synced_profile["certifications"] = list(profile.certifications)
                roles = [str(r).strip() for r in (suggested_prefs.get("target_roles") or []) if str(r).strip()]
                if roles:
                    prof_sec["target_roles"] = roles
                    synced_profile["target_roles"] = roles
            raw_cfg["profile"] = prof_sec
            cfg_path.write_text(yaml.safe_dump(raw_cfg, allow_unicode=True, sort_keys=False), encoding="utf-8")

    return {
        "status": "ok",
        "master_id": master_id,
        "version_tag": profile.version_tag,
        "saved_path": str(saved_raw),
        "bullets_count": len(profile.all_bullet_ids()),
        "experiences_count": len(profile.experiences),
        "skills_count": len(profile.skills),
        "school": profile.education.school,
        "major": profile.education.major,
        "graduation_year": profile.education.graduation_year,
        "parsed_with_llm": parsed_with_llm,
        "synced_profile": synced_profile,
        "uploaded_docs": list_uploaded_master_docs(resolved_root),
        "extracted_chars": extracted_chars,
    }


_MASTER_DOC_EXTS = {".pdf", ".docx", ".md", ".txt", ".html", ".htm", ".json"}
_MAX_RESUME_UPLOAD_BYTES = 20 * 1024 * 1024


def _master_docs_dir(root: Path) -> Path:
    return root / "vault" / "master_docs"


def list_uploaded_master_docs(root: Path | None = None) -> list[dict[str, Any]]:
    """List uploaded Master Resume source files stored in vault/master_docs (and legacy vault/uploaded_*)."""
    resolved_root = (root or get_project_root()).resolve()
    items: list[dict[str, Any]] = []
    seen: set[str] = set()

    docs_dir = _master_docs_dir(resolved_root)
    if docs_dir.is_dir():
        for p in docs_dir.iterdir():
            if p.is_file() and p.suffix.lower() in _MASTER_DOC_EXTS:
                stat = p.stat()
                items.append(
                    {
                        "filename": p.name,
                        "size_bytes": int(stat.st_size),
                        "updated_at": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                    }
                )
                seen.add(p.name)

    vault_dir = resolved_root / "vault"
    if vault_dir.is_dir():
        for p in vault_dir.iterdir():
            if (
                p.is_file()
                and p.name.startswith("uploaded_")
                and p.suffix.lower() in _MASTER_DOC_EXTS
                and p.name not in seen
            ):
                stat = p.stat()
                items.append(
                    {
                        "filename": p.name,
                        "size_bytes": int(stat.st_size),
                        "updated_at": datetime.fromtimestamp(stat.st_mtime).isoformat(timespec="seconds"),
                    }
                )
                seen.add(p.name)

    items.sort(key=lambda x: x["updated_at"], reverse=True)
    return items


def _rebuild_master_from_docs(
    *,
    resolved_root: Path,
    resolved_db: Path,
    auto_sync_profile: bool = True,
) -> dict[str, Any]:
    """Re-extract text across all stored master docs and update SQLite MasterProfile."""
    docs = list_uploaded_master_docs(resolved_root)
    if not docs:
        return {"rebuilt": False, "uploaded_docs": []}

    docs_dir = _master_docs_dir(resolved_root)
    vault_dir = resolved_root / "vault"
    cfg = _load_root_config(resolved_root)
    db = Database(resolved_db)
    db.init_schema()

    chunks: list[str] = []
    json_profile: MasterProfile | None = None
    for item in docs:
        fname = item["filename"]
        fpath = docs_dir / fname
        if not fpath.is_file():
            fpath = vault_dir / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_bytes()
        suf = fpath.suffix.lower()
        if suf == ".json":
            try:
                json_profile = MasterProfile.model_validate(json.loads(raw.decode("utf-8")))
            except Exception:  # noqa: BLE001 — fallback to text
                chunks.append(f"=== {fname} ===\n{raw.decode('utf-8', errors='ignore')}")
        else:
            txt = _extract_resume_text(raw, suf)
            if txt:
                chunks.append(f"=== {fname} ===\n{txt}")

    combined = "\n\n".join(chunks).strip()
    parsed_with_llm = False
    suggested_prefs: dict[str, Any] = {}
    stamp = datetime.now().strftime("ui-%Y%m%d-%H%M%S")

    if combined:
        (vault_dir / "resume_extracted_latest.txt").write_text(combined, encoding="utf-8")
        llm_parsed = _parse_resume_with_llm(combined, cfg, version_tag=stamp, root=resolved_root)
        if llm_parsed is not None:
            profile, suggested_prefs = llm_parsed
            parsed_with_llm = True
        else:
            existing_mv = db.get_latest_master_version()
            if existing_mv is not None and "个人院校（可在简历模板继续完善）" not in str(existing_mv.get("profile_json") or ""):
                raise ValueError("AI 模型解析上传的简历失败，为保护你现有的完整简历母版，本次未覆盖，请检查 AI 模型配置后重试。")
            profile = _build_starter_master_from_text(combined, cfg, version_tag=stamp)
    elif json_profile is not None:
        profile = json_profile
    else:
        raise ValueError("已上传的文件中未能提取有效文字，请确认 PDF 为可复制文本版。")

    qa_bank = QABank(version_tag=profile.version_tag, items=[])
    master_id = db.upsert_master_version(
        version_tag=profile.version_tag,
        profile_json=profile.model_dump_json(),
        qa_bank_json=qa_bank.model_dump_json(),
    )
    if profile.demo_url:
        _sync_demo_url_to_secrets(vault_dir, profile.demo_url)

    synced_profile: dict[str, Any] = {}
    cfg_path = resolved_root / "config" / "user_config.yaml"
    if cfg_path.is_file():
        raw_cfg = yaml.safe_load(cfg_path.read_text(encoding="utf-8")) or {}
        if isinstance(raw_cfg, dict):
            prof_sec = dict(raw_cfg.get("profile") or {})
            if auto_sync_profile:
                cand_major = str(suggested_prefs.get("major") or profile.education.major or "").strip()
                if cand_major and cand_major not in {"未填写专业", ""}:
                    prof_sec["major"] = cand_major
                    synced_profile["major"] = cand_major
                cand_grad = suggested_prefs.get("graduation_year") or profile.education.graduation_year
                if cand_grad and 2020 <= int(cand_grad) <= 2035:
                    prof_sec["graduation_year"] = int(cand_grad)
                    synced_profile["graduation_year"] = int(cand_grad)
                cand_deg = str(suggested_prefs.get("degree") or profile.education.degree or "").strip()
                if cand_deg:
                    prof_sec["degree"] = cand_deg
                    synced_profile["degree"] = cand_deg
                if profile.certifications:
                    prof_sec["certifications"] = list(profile.certifications)
                    synced_profile["certifications"] = list(profile.certifications)
                roles = [str(r).strip() for r in (suggested_prefs.get("target_roles") or []) if str(r).strip()]
                if roles:
                    prof_sec["target_roles"] = roles
                    synced_profile["target_roles"] = roles
            raw_cfg["profile"] = prof_sec
            cfg_path.write_text(yaml.safe_dump(raw_cfg, allow_unicode=True, sort_keys=False), encoding="utf-8")

    return {
        "rebuilt": True,
        "master_id": master_id,
        "version_tag": profile.version_tag,
        "bullets_count": len(profile.all_bullet_ids()),
        "experiences_count": len(profile.experiences),
        "skills_count": len(profile.skills),
        "school": profile.education.school,
        "major": profile.education.major,
        "graduation_year": profile.education.graduation_year,
        "parsed_with_llm": parsed_with_llm,
        "synced_profile": synced_profile,
        "uploaded_docs": docs,
        "extracted_chars": len(combined),
    }


def import_resume_batch(
    *,
    files: list[dict[str, Any]],
    auto_sync_profile: bool = True,
    db_path: Path | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    """Batch-import multiple PDF/DOCX/MD/TXT/HTML/JSON resume files into vault/master_docs and rebuild MasterProfile."""
    if not files:
        raise ValueError("请至少选择 1 份简历文件进行导入。")

    resolved_root = (root or get_project_root()).resolve()
    resolved_db = (db_path or (resolved_root / "data" / "job_agent.db")).resolve()
    docs_dir = _master_docs_dir(resolved_root)
    docs_dir.mkdir(parents=True, exist_ok=True)

    saved_names: list[str] = []
    for entry in files:
        raw_name = str(entry.get("filename") or "resume.pdf").strip()
        safe_name = Path(raw_name).name
        if not safe_name or safe_name in {".", ".."}:
            continue
        suffix = Path(safe_name).suffix.lower() or ".txt"
        if suffix not in _MASTER_DOC_EXTS:
            raise ValueError(f"不支持的文件格式：{safe_name}")
        b64 = entry.get("content_base64")
        txt = entry.get("content_text")
        raw_bytes = base64.b64decode(str(b64).encode("ascii")) if b64 else str(txt or "").encode("utf-8")
        if len(raw_bytes) > _MAX_RESUME_UPLOAD_BYTES:
            raise ValueError(f"简历文件体积超过 20 MB 上限：{safe_name}")
        if not raw_bytes:
            continue
        (docs_dir / safe_name).write_bytes(raw_bytes)
        saved_names.append(safe_name)

    if not saved_names:
        raise ValueError("所选文件内容均为空，未能导入。")

    rebuilt = _rebuild_master_from_docs(
        resolved_root=resolved_root,
        resolved_db=resolved_db,
        auto_sync_profile=auto_sync_profile,
    )
    return {
        "status": "ok",
        "imported_count": len(saved_names),
        "imported_files": saved_names,
        **rebuilt,
    }


def delete_uploaded_master_doc(
    *,
    filename: str,
    db_path: Path | None = None,
    root: Path | None = None,
) -> dict[str, Any]:
    """Delete a previously imported Master Resume file and rebuild MasterProfile from remaining docs if any."""
    safe_name = Path(str(filename or "").strip()).name
    if not safe_name or safe_name != str(filename or "").strip() or safe_name in {".", ".."}:
        raise ValueError("无效的文件名")

    resolved_root = (root or get_project_root()).resolve()
    resolved_db = (db_path or (resolved_root / "data" / "job_agent.db")).resolve()

    candidates = [_master_docs_dir(resolved_root) / safe_name]
    if safe_name.startswith("uploaded_"):
        candidates.append(resolved_root / "vault" / safe_name)

    deleted = False
    for target in candidates:
        if target.is_file():
            target.unlink()
            deleted = True
            break

    if not deleted:
        raise FileNotFoundError(f"未找到已导入的简历文件：{safe_name}")

    rebuilt = _rebuild_master_from_docs(
        resolved_root=resolved_root,
        resolved_db=resolved_db,
        auto_sync_profile=False,
    )
    return {
        "status": "ok",
        "deleted_filename": safe_name,
        **rebuilt,
    }
