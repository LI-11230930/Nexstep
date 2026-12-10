"""Connected job-source account status & HR delivery-invitation inspector (CDP 9222, zero CAPTCHA bypass)."""

from __future__ import annotations

import contextlib
import json
import os
import time
from datetime import datetime
from pathlib import Path
from typing import Any

from ..config import get_project_root
from ..db import Database
from ..launcher import launch_cdp_browser
from ..sources.edge_takeover import is_gated_page
from ..stage5.daily_cycle import _probe_edge_cdp

SOURCE_ACCOUNT_PLATFORMS: list[dict[str, Any]] = [
    {
        "id": "zhipin",
        "name": "Boss直聘",
        "db_sources": ["zhipin"],
        "home_url": "https://www.zhipin.com/web/geek/jobs?experience=108",
        "messages_url": "https://www.zhipin.com/web/geek/chat",
        "supports_live_scan": True,
        "description": "查看 Boss直聘登录态、未读沟通与 HR 主动发起的投递邀请",
    },
    {
        "id": "zhaopin",
        "name": "智联招聘",
        "db_sources": ["zhaopin"],
        "home_url": "https://xiaoyuan.zhaopin.com/",
        "messages_url": "https://i.zhaopin.com/im",
        "supports_live_scan": True,
        "description": "查看智联招聘消息中心（IM）、HR 沟通与投递邀请",
    },
    {
        "id": "shixiseng",
        "name": "实习僧",
        "db_sources": ["shixiseng", "campus_site:shixiseng"],
        "home_url": "https://www.shixiseng.com/",
        "messages_url": "https://www.shixiseng.com/my/deliver",
        "supports_live_scan": True,
        "description": "查看实习僧投递箱进度与企业邀约状态",
    },
    {
        "id": "iguopin",
        "name": "国聘网",
        "db_sources": ["iguopin"],
        "home_url": "https://www.iguopin.com/",
        "messages_url": "https://www.iguopin.com/user/center",
        "supports_live_scan": True,
        "description": "查看国聘网个人中心、央国企网申通知与笔面试邀约",
    },
    {
        "id": "nowcoder",
        "name": "牛客校招",
        "db_sources": ["nowcoder", "campus_site:niuke"],
        "home_url": "https://www.nowcoder.com/jobs/recommend/campus",
        "messages_url": "https://www.nowcoder.com/jobs/recommend/campus",
        "supports_live_scan": False,
        "description": "一键直达牛客校招账号与投递记录",
    },
    {
        "id": "ncss",
        "name": "国家大学生就业平台",
        "db_sources": ["ncss"],
        "home_url": "https://www.ncss.cn/student/jobs/index.html",
        "messages_url": "https://www.ncss.cn/student/jobs/index.html",
        "supports_live_scan": False,
        "description": "一键直达教育部 24365 就业平台个人中心",
    },
    {
        "id": "51job",
        "name": "前程无忧",
        "db_sources": ["51job"],
        "home_url": "https://www.51job.com/",
        "messages_url": "https://i.51job.com/userset/my_51job.php",
        "supports_live_scan": False,
        "description": "一键直达前程无忧个人中心与谁看过我",
    },
    {
        "id": "liepin",
        "name": "猎聘",
        "db_sources": ["liepin"],
        "home_url": "https://www.liepin.com/",
        "messages_url": "https://c.liepin.com/",
        "supports_live_scan": False,
        "description": "一键直达猎聘个人账号与猎头/HR 邀约",
    },
]

_PLATFORM_MAP = {p["id"]: p for p in SOURCE_ACCOUNT_PLATFORMS}
_INVITE_HINTS = ("邀请", "投递", "简历", "面试", "聊聊", "合适", "欢迎", "打招呼", "意向", "沟通")

_EXTRACT_CHAT_DOM_JS = """
(site) => {
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const bodyHead = (document.body ? document.body.innerText : '').slice(0, 3500);
  const url = window.location.href || '';
  const items = [];
  let accountName = '';
  let unreadTotal = 0;

  if (site === 'zhipin') {
    accountName = clean(
      document.querySelector('.nav-figure .label-text, .user-nav .label-text, .nav-user-name, [class*="user-name"]')?.textContent
    );
    document.querySelectorAll('.user-list li, .friend-content, .geek-item, [role="listitem"]').forEach((el) => {
      const hrName = clean(el.querySelector('.name-text, .boss-name, .name, .title-box .name')?.textContent);
      const company = clean(el.querySelector('.name-box .gray, .company, .sub-title, .company-name')?.textContent);
      const jobTitle = clean(el.querySelector('.job-name, .position-name, .title')?.textContent);
      const msg = clean(el.querySelector('.last-msg-text, .last-msg, .msg-text, .text')?.textContent);
      const tm = clean(el.querySelector('.time, .time-text')?.textContent);
      const badgeTxt = clean(el.querySelector('.badge-count, .unread-count, .notice-badge')?.textContent);
      const unread = parseInt(badgeTxt, 10) || 0;
      unreadTotal += unread;
      if (hrName || company || msg) {
        items.push({
          hr_name: hrName || '招聘者',
          company: company || '',
          job_title: jobTitle || '',
          message: msg || '',
          time: tm || '',
          unread,
          url,
        });
      }
    });
  } else if (site === 'zhaopin') {
    accountName = clean(
      document.querySelector('.zp-passport-widget__username, .home-header__user-name, .user-name, [class*="userName"]')?.textContent
    );
    document.querySelectorAll('.im-session-item').forEach((el) => {
      const hrName = clean(el.querySelector('.im-session-item__name')?.textContent);
      const company = clean(el.querySelector('.im-session-item__company-name, .im-session-item__company')?.textContent);
      const jobTitle = clean(el.querySelector('.im-session-item__job')?.textContent);
      const salary = clean(el.querySelector('.im-session-item__salary')?.textContent);
      const preview = clean(el.querySelector('.im-session-item__preview, .im-session-item__preview-row')?.textContent);
      const tm = clean(el.querySelector('.im-session-item__time, [class*="time"]')?.textContent);
      const badgeTxt = clean(el.querySelector('[class*="badge"], [class*="unread"], .el-badge__content')?.textContent);
      const unread = parseInt(badgeTxt, 10) || 0;
      unreadTotal += unread;
      if (hrName || company || preview) {
        const jobLabel = salary && jobTitle ? `${jobTitle} (${salary})` : (jobTitle || salary);
        items.push({
          hr_name: hrName || '招聘者',
          company: company || '',
          job_title: jobLabel || '',
          message: preview || '',
          time: tm || '',
          unread,
          url,
        });
      }
    });
    if (items.length === 0) {
      document.querySelectorAll('.schedule-item, .message-item, .chat-item, .deliver-item, [class*="deliver-card"], [class*="message-card"]').forEach((el) => {
        const title = clean(el.querySelector('[class*="job"], [class*="title"], h3, h4')?.textContent);
        const company = clean(el.querySelector('[class*="company"], [class*="corp"]')?.textContent);
        const msg = clean(el.querySelector('[class*="status"], [class*="desc"], [class*="msg"], p')?.textContent);
        const tm = clean(el.querySelector('[class*="time"], [class*="date"]')?.textContent);
        if (title || company || msg) {
          items.push({
            hr_name: 'HR / 企业反馈',
            company: company || '',
            job_title: title || '',
            message: msg || '',
            time: tm || '',
            unread: 0,
            url,
          });
        }
      });
    }
  } else if (site === 'shixiseng' || site === 'iguopin') {
    accountName = clean(document.querySelector('.user-name, .nickname, [class*="user-name"], [class*="username"]')?.textContent);
    document.querySelectorAll('.deliver-item, .delivery-item, .msg-item, .ant-list-item, [class*="deliver"], [class*="record-item"]').forEach((el) => {
      const title = clean(el.querySelector('a, [class*="job"], [class*="title"]')?.textContent);
      const company = clean(el.querySelector('[class*="company"], [class*="org"], [class*="corp"]')?.textContent);
      const msg = clean(el.querySelector('[class*="status"], [class*="state"], [class*="msg"]')?.textContent);
      const tm = clean(el.querySelector('[class*="time"], [class*="date"]')?.textContent);
      if (title || company) {
        items.push({
          hr_name: '企业招聘',
          company: company || '',
          job_title: title || '',
          message: msg || '',
          time: tm || '',
          unread: 0,
          url,
        });
      }
    });
  }

  return {
    url,
    bodyHead,
    accountName,
    unreadTotal,
    items: items.slice(0, 25),
  };
}
"""


def _cache_path(root: Path) -> Path:
    return root / "local" / "source_accounts_cache.json"


def _load_cache(root: Path) -> dict[str, Any]:
    p = _cache_path(root)
    if not p.is_file():
        return {}
    try:
        data = json.loads(p.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def _save_cache(root: Path, cache: dict[str, Any]) -> None:
    p = _cache_path(root)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(cache, ensure_ascii=False, indent=2), encoding="utf-8")


def _extract_zhipin_chat_xhr(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Parse Boss直聘 wapi/zprelation/friend/getGeekFriendList JSON into HR invitation items."""
    zp_data = payload.get("zpData")
    if not isinstance(zp_data, dict):
        return []
    raw_list = zp_data.get("result") or zp_data.get("friendList") or []
    if not isinstance(raw_list, list):
        return []
    out: list[dict[str, Any]] = []
    for item in raw_list[:30]:
        if not isinstance(item, dict):
            continue
        hr_name = str(item.get("name") or item.get("bossName") or "").strip()
        company = str(item.get("brandName") or item.get("companyName") or "").strip()
        job_title = str(item.get("jobName") or "").strip()
        msg = str(item.get("lastText") or item.get("lastMsg") or "").strip()
        tm = str(item.get("lastTS") or item.get("lastMsgTime") or "").strip()
        unread = int(item.get("unreadMsgCount") or item.get("unreadCount") or 0)
        if not (hr_name or company or msg):
            continue
        is_inv = bool(unread > 0 or any(k in msg for k in _INVITE_HINTS))
        out.append(
            {
                "hr_name": hr_name or "招聘者",
                "company": company,
                "job_title": job_title,
                "message": msg[:180],
                "time": tm,
                "unread": unread,
                "is_invitation": is_inv,
                "url": "https://www.zhipin.com/web/geek/chat",
            }
        )
    return out


def list_source_accounts(db: Database, *, root: Path | None = None) -> dict[str, Any]:
    """Return all connected recruitment platforms with DB job counts and cached account/invitation state."""
    resolved_root = (root or get_project_root()).resolve()
    cache = _load_cache(resolved_root)

    source_counts: dict[str, int] = {}
    with db.connect() as conn:
        for row in conn.execute("SELECT source, COUNT(*) AS cnt FROM jobs GROUP BY source").fetchall():
            source_counts[str(row["source"])] = int(row["cnt"])

    platforms: list[dict[str, Any]] = []
    for spec in SOURCE_ACCOUNT_PLATFORMS:
        pid = spec["id"]
        job_count = sum(source_counts.get(src, 0) for src in spec["db_sources"])
        cached = cache.get(pid) if isinstance(cache.get(pid), dict) else {}
        invitations = cached.get("invitations") if isinstance(cached.get("invitations"), list) else []
        platforms.append(
            {
                "id": pid,
                "name": spec["name"],
                "home_url": spec["home_url"],
                "messages_url": spec["messages_url"],
                "supports_live_scan": spec["supports_live_scan"],
                "description": spec["description"],
                "job_count": job_count,
                "status": cached.get("status", "unknown"),  # logged_in | needs_login | unknown | error
                "account_name": cached.get("account_name", ""),
                "unread_count": int(cached.get("unread_count") or 0),
                "invitation_count": len(invitations),
                "invitations": invitations,
                "checked_at": cached.get("checked_at", ""),
                "note": cached.get("note", ""),
            }
        )

    return {
        "status": "ok",
        "cdp_available": _probe_edge_cdp("http://127.0.0.1:9222"),
        "platforms": platforms,
    }


def open_source_account_page(
    platform_id: str,
    *,
    target: str = "messages",
    root: Path | None = None,
) -> dict[str, Any]:
    """Open the platform's Messages / HR Invitations page in the persistent Edge 9222 browser."""
    spec = _PLATFORM_MAP.get(platform_id)
    if spec is None:
        raise ValueError(f"不支持的平台：{platform_id}")
    url = spec["home_url"] if target == "home" else spec["messages_url"]
    resolved_root = (root or get_project_root()).resolve()
    res = launch_cdp_browser(url=url, root=resolved_root)
    return {
        "status": "ok" if res.get("ok") else "error",
        "platform": platform_id,
        "url": url,
        **res,
    }


def sync_source_accounts(
    db: Database,
    *,
    platform: str | None = None,
    cdp_url: str = "http://127.0.0.1:9222",
    root: Path | None = None,
) -> dict[str, Any]:
    """Check login status and extract HR invitations/messages via user's persistent Edge 9222 session.

    Strictly compliant: never bypasses login or CAPTCHA walls; if a site requires login,
    marks status='needs_login' and leaves it for the user to log in via 1-click open.
    """
    resolved_root = (root or get_project_root()).resolve()
    cache = _load_cache(resolved_root)

    if platform:
        if platform not in _PLATFORM_MAP:
            raise ValueError(f"不支持的平台：{platform}")
        targets = [_PLATFORM_MAP[platform]]
    else:
        targets = [p for p in SOURCE_ACCOUNT_PLATFORMS if p["supports_live_scan"]]

    if os.getenv("PYTEST_CURRENT_TEST"):
        return list_source_accounts(db, root=resolved_root)

    cdp_ready = _probe_edge_cdp(cdp_url)
    if not cdp_ready and (resolved_root / "local" / "edge_profile").is_dir():
        launch_res = launch_cdp_browser(url=targets[0]["messages_url"], root=resolved_root)
        if launch_res.get("ok"):
            for _ in range(16):
                time.sleep(0.5)
                if _probe_edge_cdp(cdp_url):
                    cdp_ready = True
                    break

    if not cdp_ready:
        return {
            **list_source_accounts(db, root=resolved_root),
            "sync_error": "未检测到 9222 采集浏览器，请先点击任意平台的「打开消息页」登录一次。",
        }

    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")

    def _match_open_page(pages: list[Any], pid: str) -> Any | None:
        url_hints = {
            "zhipin": ("zhipin.com/web/geek/chat", "zhipin.com"),
            "zhaopin": ("i.zhaopin.com/im", "i.zhaopin.com/schedule", "i.zhaopin.com"),
            "shixiseng": ("shixiseng.com/my/deliver", "shixiseng.com/chat", "shixiseng.com"),
            "iguopin": ("iguopin.com/user", "iguopin.com"),
        }.get(pid, (pid,))
        for hint in url_hints:
            for pg in pages:
                if hint in (pg.url or "").lower():
                    return pg
        return None

    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp(cdp_url)
        try:
            ctx = browser.contexts[0] if browser.contexts else browser.new_context()
            for spec in targets:
                pid = spec["id"]
                msg_url = spec["messages_url"]
                existing_pg = _match_open_page(list(ctx.pages), pid)
                reused_tab = existing_pg is not None
                page = existing_pg if reused_tab else ctx.new_page()
                leave_open = reused_tab
                xhr_invites: list[dict[str, Any]] = []

                def _on_resp(resp: Any, _pid: str = pid, _buf: list[dict[str, Any]] = xhr_invites) -> None:
                    with contextlib.suppress(Exception):
                        if _pid == "zhipin" and "getGeekFriendList" in (resp.url or "") and resp.status == 200:
                            data = resp.json()
                            if isinstance(data, dict):
                                _buf.extend(_extract_zhipin_chat_xhr(data))

                page.on("response", _on_resp)
                try:
                    # Only navigate if we opened a new tab or the existing tab is not already on the messages page
                    cur_low = (page.url or "").lower()
                    already_on_msg = (
                        (pid == "zhipin" and "zhipin.com/web/geek/chat" in cur_low)
                        or (pid == "zhaopin" and ("i.zhaopin.com/im" in cur_low or "i.zhaopin.com/schedule" in cur_low))
                        or (pid == "shixiseng" and ("shixiseng.com/my/deliver" in cur_low or "shixiseng.com/chat" in cur_low))
                        or (pid == "iguopin" and "iguopin.com/user" in cur_low)
                    )
                    if not already_on_msg:
                        page.goto(msg_url, wait_until="domcontentloaded", timeout=18000)
                        with contextlib.suppress(PlaywrightError):
                            page.wait_for_load_state("networkidle", timeout=5000)
                        time.sleep(2.2)

                    res = page.evaluate(_EXTRACT_CHAT_DOM_JS, pid) or {}
                    cur_url = str(res.get("url") or page.url or "")
                    head = str(res.get("bodyHead") or "")
                    if is_gated_page(cur_url, head):
                        # Never close a login/verification tab so the user can log in calmly
                        leave_open = True
                        cache[pid] = {
                            "status": "needs_login",
                            "account_name": "",
                            "unread_count": 0,
                            "invitations": [],
                            "checked_at": now_str,
                            "note": "尚未登录或需要验证，请在已打开的浏览器标签页扫码登录后，再点击「同步该平台邀请」。",
                        }
                    else:
                        dom_items = res.get("items") if isinstance(res.get("items"), list) else []
                        merged: list[dict[str, Any]] = []
                        seen_keys: set[tuple[str, str, str]] = set()
                        for entry in [*xhr_invites, *dom_items]:
                            if not isinstance(entry, dict):
                                continue
                            key = (
                                str(entry.get("hr_name") or ""),
                                str(entry.get("company") or ""),
                                str(entry.get("message") or "")[:40],
                            )
                            if key in seen_keys:
                                continue
                            seen_keys.add(key)
                            msg_txt = str(entry.get("message") or "")
                            merged.append(
                                {
                                    "hr_name": str(entry.get("hr_name") or "招聘者"),
                                    "company": str(entry.get("company") or ""),
                                    "job_title": str(entry.get("job_title") or ""),
                                    "message": msg_txt[:180],
                                    "time": str(entry.get("time") or ""),
                                    "unread": int(entry.get("unread") or 0),
                                    "is_invitation": bool(
                                        entry.get("is_invitation")
                                        or int(entry.get("unread") or 0) > 0
                                        or any(k in msg_txt for k in _INVITE_HINTS)
                                    ),
                                    "url": str(entry.get("url") or msg_url),
                                }
                            )
                        unread_total = max(
                            int(res.get("unreadTotal") or 0),
                            sum(int(it.get("unread") or 0) for it in merged),
                        )
                        cache[pid] = {
                            "status": "logged_in",
                            "account_name": str(res.get("accountName") or "").strip(),
                            "unread_count": unread_total,
                            "invitations": merged[:25],
                            "checked_at": now_str,
                            "note": f"已连接账号，共读取 {len(merged)} 条近期 HR 沟通/投递动态。",
                        }
                except PlaywrightError as exc:
                    cache[pid] = {
                        "status": "error",
                        "account_name": "",
                        "unread_count": 0,
                        "invitations": cache.get(pid, {}).get("invitations", []),
                        "checked_at": now_str,
                        "note": f"检测超时或页面受限：{type(exc).__name__}",
                    }
                finally:
                    with contextlib.suppress(Exception):
                        page.remove_listener("response", _on_resp)
                    if not leave_open:
                        with contextlib.suppress(PlaywrightError):
                            page.close()
        finally:
            browser.close()

    _save_cache(resolved_root, cache)
    return list_source_accounts(db, root=resolved_root)
