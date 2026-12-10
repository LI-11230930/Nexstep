"""CDP takeover collector for user-opened normal Microsoft Edge (--remote-debugging-port).

How it stays compliant & avoids Boss直聘 auto-back loops:
- User launches normal Edge (via scripts/open_edge.bat, NO --enable-automation flag,
  so navigator.webdriver === false), manually logs in, and sets search filters.
- When the user says "take over", this module connects over localhost CDP (127.0.0.1:9222),
  scrolls open job portal tabs down smoothly until no new cards load (or Next pages),
  stops immediately on any verification/login wall (zero CAPTCHA bypass), extracts cards
  and HTML snapshots, and disconnects without closing the user's browser window.
"""

from __future__ import annotations

import contextlib
import random
import time
from collections.abc import Callable
from datetime import datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote

from .assisted_browser import normalize_dom_rows
from .html_import import extract_jobs_from_snapshot

_GATE_MARKERS = ("滑动验证", "安全验证", "请完成验证", "行为验证", "扫码登录", "请先登录")

_SCROLL_PROBE_JS = """
() => {
  const headText = (document.body ? document.body.innerText : '').slice(0, 3500);
  const url = window.location.href || '';
  const step = Math.max(500, Math.round(window.innerHeight * 0.85));
  window.scrollBy({ top: step, behavior: 'smooth' });
  const containers = document.querySelectorAll(
    '.job-list-box, .job-list-wrapper, .position-list, .el-scrollbar__wrap, main'
  );
  containers.forEach((c) => {
    if (c && c.scrollHeight > c.clientHeight + 40) {
      c.scrollTop = Math.min(c.scrollHeight, c.scrollTop + step);
    }
  });
  const maxContainerHeight = Array.from(containers).reduce(
    (mx, el) => Math.max(mx, el ? el.scrollHeight : 0), 0
  );
  const scrollHeight = Math.max(
    document.documentElement ? document.documentElement.scrollHeight : 0,
    document.body ? document.body.scrollHeight : 0,
    maxContainerHeight
  );
  const cardCount = document.querySelectorAll(
    '.job-card-wrapper, li.job-card-box, .position-list__item, .joblist-box__item, .joblist-item, .j_joblist .e, [data-intern-id]'
  ).length;
  return { url, headText, scrollHeight, cardCount };
}
"""

_EXTRACT_DOM_JS = """
(site) => {
  const clean = (s) => (s || '').replace(/\\s+/g, ' ').trim();
  const pickLogo = (root) => {
    const img = root.querySelector('img[class*="logo"], .company-logo img, .com-logo img, [class*="company"] img, [class*="corp"] img, img');
    const s = img?.getAttribute('src') || img?.getAttribute('data-src') || '';
    return s && !s.startsWith('data:') ? s : '';
  };
  const url = window.location.href;
  const rows = [];
  if (site === 'zhipin') {
    document.querySelectorAll('.job-card-wrapper, li.job-card-box, .job-card-box').forEach((el) => {
      const a = el.querySelector('a.job-name, a.job-title, a.job-card-left, a[href*="job_detail"]');
      const title = clean(a?.textContent || el.querySelector('.job-name, .job-title')?.textContent);
      const company = clean(el.querySelector('.company-name a, .company-name, .boss-name, [class*="company-name"]')?.textContent);
      const city = clean(el.querySelector('.job-area, .company-location, .job-area-wrapper')?.textContent);
      const salary = clean(el.querySelector('.salary, .job-salary')?.textContent);
      const tags = Array.from(el.querySelectorAll('.tag-list li, .job-tag, .job-card-footer li, ul li'))
        .map((t) => clean(t.textContent)).filter(Boolean).slice(0, 8);
      if (title && company) rows.push({ title, company, city, salary, tags, logo: pickLogo(el), url: a?.href || url });
    });
  } else if (site === 'zhaopin') {
    document.querySelectorAll('.position-list__item, .position-card').forEach((el) => {
      const card = el.classList.contains('position-card') ? el : (el.querySelector('.position-card') || el);
      const title = clean(card.querySelector('.position-card__job-name')?.textContent);
      const company = clean(card.querySelector('.position-card__company__name')?.textContent);
      const city = clean(card.querySelector('.position-card__city-name')?.textContent).replace(/[「」\\[\\]()]/g, '');
      const salary = clean(card.querySelector('.position-card__salary')?.textContent);
      const tags = Array.from(card.querySelectorAll('.position-card__tags__item'))
        .map((t) => clean(t.textContent)).filter(Boolean).slice(0, 8);
      let jobUrl = '';
      const rawOpt = card.getAttribute('data-sensors-exposure-option') || '';
      const m = rawOpt.match(/"jdno"\\s*:\\s*"([A-Za-z0-9_]+)"/);
      if (m) jobUrl = `https://jobs.zhaopin.com/${m[1]}.htm`;
      if (title && company) rows.push({ title, company, city, salary, tags, logo: pickLogo(card), url: jobUrl || url });
    });
    if (rows.length === 0) {
      document.querySelectorAll('.joblist-box__item, .positionlist__item').forEach((el) => {
        const title = clean(el.querySelector('.jobinfo__name, a[class*="job"]')?.textContent);
        const company = clean(el.querySelector('.companyinfo__name, a[class*="company"]')?.textContent);
        const infoItems = Array.from(el.querySelectorAll('.jobinfo__other-info-item')).map((x) => clean(x.textContent));
        const a = el.querySelector('a.jobinfo__name, a[href*="zhaopin.com"]');
        const salary = clean(el.querySelector('.jobinfo__salary')?.textContent);
        if (title && company) rows.push({ title, company, city: infoItems[0] || '', salary, tags: infoItems.slice(1, 6), logo: pickLogo(el), url: a?.href || url });
      });
    }
  } else if (site === '51job') {
    document.querySelectorAll('.joblist-item, .j_joblist .e').forEach((el) => {
      const title = clean(el.querySelector('.jname, .job-name')?.textContent);
      const company = clean(el.querySelector('.cname, .comp-name')?.textContent);
      const city = clean(el.querySelector('.area, .d.at')?.textContent);
      const salary = clean(el.querySelector('.sal, .salary')?.textContent);
      const a = el.querySelector('a[href*="51job.com"]');
      if (title && company) rows.push({ title, company, city, salary, tags: [], logo: pickLogo(el), url: a?.href || url });
    });
  } else if (site === 'iguopin') {
    document.querySelectorAll('.job-card').forEach((el) => {
      const title = clean((el.querySelector('.job-name') || el.querySelector('[class*="job-name"]') || el.querySelector('[class*="title"], h3, h4'))?.textContent);
      const company = clean(el.querySelector('a.company-name, .company-name, .department-name, [class*="company"], [class*="corp"], [class*="org"]')?.textContent);
      const city = clean(el.querySelector('.job-district, [class*="district"], [class*="city"], [class*="area"], [class*="location"]')?.textContent).replace(/[「」\\[\\]()]/g, '');
      const salary = clean(el.querySelector('.job-salary, [class*="salary"]')?.textContent);
      const tags = Array.from(el.querySelectorAll('.job-info .tag-item, .job-tag .ant-tag, .company-info .company-info-item'))
        .map((t) => clean(t.textContent)).filter(Boolean).slice(0, 8);
      const trackerId = clean(el.getAttribute('data-tracker'));
      const a = el.querySelector('a[href*="/job/detail"]');
      const jobUrl = a?.href || (trackerId ? `https://www.iguopin.com/job/detail?id=${trackerId}` : url);
      if (title && company) rows.push({ title, company, city, salary, tags, logo: pickLogo(el), url: jobUrl });
    });
    if (rows.length === 0) {
      document.querySelectorAll('a[href*="/job/detail/"]').forEach((a) => {
        const card = a.closest('div[class*="item"], li, .el-card') || a.parentElement?.parentElement;
        if (!card) return;
        const title = clean(card.querySelector('[class*="job-name"], [class*="title"], h3, h4')?.textContent || a.textContent);
        const company = clean(card.querySelector('[class*="company"], [class*="corp"], [class*="org"]')?.textContent);
        const city = clean(card.querySelector('[class*="city"], [class*="area"], [class*="location"]')?.textContent).replace(/[「」\\[\\]()]/g, '');
        if (title && company) rows.push({ title, company, city, salary: '', tags: [], logo: pickLogo(card), url: a.href || url });
      });
    }
  } else if (site === 'shixiseng') {
    document.querySelectorAll('.intern-wrap, [data-intern-id]').forEach((el) => {
      const a = el.querySelector('a.title.font, a[href*="/intern/"]');
      const title = clean(a?.textContent);
      const company = clean(el.querySelector('.intern-detail__company a.title, a[href*="/com/"], .company-name')?.textContent);
      const city = clean(el.querySelector('.city-ellipsis, .city')?.textContent);
      const salary = clean(el.querySelector('.day.font, .day')?.textContent);
      const tags = Array.from(el.querySelectorAll('.intern-label, .company-label')).map((t) => clean(t.textContent)).filter(Boolean).slice(0, 6);
      if (title && company) rows.push({ title, company, city, salary, tags: ['实习', ...tags], logo: pickLogo(el), url: a?.href || url });
    });
  } else if (site === 'nowcoder') {
    document.querySelectorAll('.job-card-item, .jobs-item, .reco-job-item, .campus-job-item').forEach((el) => {
      const a = el.querySelector('a[href*="/jobs/detail/"]');
      const title = clean((el.querySelector('.job-name, [class*="job-name"], [class*="job-title"]') || a)?.textContent);
      const company = clean(el.querySelector('.company-name, [class*="company-name"], [class*="company"]')?.textContent);
      const city = clean(el.querySelector('[class*="city"], [class*="area"], [class*="address"]')?.textContent).replace(/[「」\\[\\]()]/g, '');
      const salary = clean(el.querySelector('[class*="salary"]')?.textContent);
      const tags = Array.from(el.querySelectorAll('[class*="tag"], .tag-item')).map((t) => clean(t.textContent)).filter(Boolean).slice(0, 8);
      if (title && company) rows.push({ title, company, city, salary, tags, logo: pickLogo(el), url: a?.href || url });
    });
  } else if (site === 'yingjiesheng') {
    document.querySelectorAll('.job-list-item, .search-list-item, .enterprise-list-item, div[class*="joblist"] > div, li[class*="job"], .job-item').forEach((el) => {
      const a = el.querySelector('a[href*="/job/"], a[href*="/htmls/"], a');
      const title = clean((el.querySelector('.job-name, [class*="job-name"], .job-title, [class*="job-title"], h3, h4') || a)?.textContent);
      const company = clean(el.querySelector('.company-name, [class*="company-name"], [class*="corp-name"], .enterprise-list-title, [class*="company"]')?.textContent);
      const city = clean(el.querySelector('.job-city, [class*="city"], [class*="area"], [class*="location"], .work-place')?.textContent).replace(/[「」\\[\\]()]/g, '');
      const salary = clean(el.querySelector('.job-salary, [class*="salary"]')?.textContent);
      const tags = Array.from(el.querySelectorAll('.tag-item, .ant-tag, [class*="tag"]')).map((t) => clean(t.textContent)).filter(Boolean).slice(0, 8);
      if (title && company) rows.push({ title, company, city, salary, tags, logo: pickLogo(el), url: a?.href || url });
    });
  } else if (site === 'liepin') {
    document.querySelectorAll('.job-card-pc-container, .job-detail-box, [data-selector="job-card"]').forEach((el) => {
      const a = el.querySelector('a[href*="/job/"], a[href*="/a/"]');
      const title = clean((el.querySelector('.job-title-box .ellipsis-1, [class*="job-title"], [data-selector="job-title"]') || a)?.textContent);
      const company = clean(el.querySelector('.company-name, [class*="company-name"]')?.textContent);
      const city = clean(el.querySelector('.job-dq-box, [class*="dq"], [class*="city"], [class*="area"]')?.textContent).replace(/[「」\\[\\]()]/g, '');
      const salary = clean(el.querySelector('.job-salary, [class*="salary"]')?.textContent);
      const tags = Array.from(el.querySelectorAll('.labels-tag, .job-labels-box span')).map((t) => clean(t.textContent)).filter(Boolean).slice(0, 8);
      if (title && company) rows.push({ title, company, city, salary, tags, logo: pickLogo(el), url: a?.href || url });
    });
  }
  return rows;
}
"""

_NEXT_BTN_JS = """
(site) => {
  const bySite = {
    zhipin: ['.options-pages a.next:not(.disabled)', 'a i.ui-icon-arrow-right'],
    '51job': ['.el-pagination button.btn-next:not([disabled])', 'li.next:not(.disabled) a'],
    iguopin: [
      '.ant-pagination-next:not(.ant-pagination-disabled):not([aria-disabled="true"]) button',
      'li[title="下一页"][aria-disabled="false"] button',
      '.el-pagination button.btn-next:not([disabled])',
    ],
    zhaopin: [
      '.pagination__arrow-next:not(.pagination__arrow-next--disabled)',
      '.soupager a.btn:last-child',
      'button.btn-next:not([disabled])',
      '.el-pagination button.btn-next:not([disabled])',
    ],
    shixiseng: [
      'button.btn-next:not([disabled])',
      '.el-pagination button.btn-next:not([disabled])',
    ],
    yingjiesheng: [
      '.ant-pagination-next:not(.ant-pagination-disabled):not([aria-disabled="true"]) button',
      '.el-pagination button.btn-next:not([disabled])',
      'a.next:not(.disabled)',
    ],
    nowcoder: [
      '.el-pagination button.btn-next:not([disabled])',
      '.ant-pagination-next:not(.ant-pagination-disabled):not([aria-disabled="true"]) button',
    ],
    liepin: [
      '.ant-pagination-next:not(.ant-pagination-disabled):not([aria-disabled="true"]) button',
      'li[title="下一页"][aria-disabled="false"] button',
    ],
  };
  for (const sel of (bySite[site] || ['.el-pagination button.btn-next:not([disabled])'])) {
    const el = document.querySelector(sel);
    if (el) {
      const target = (el.tagName === 'I' && el.parentElement) ? el.parentElement : el;
      target.scrollIntoView({ block: 'center' });
      target.click();
      return true;
    }
  }
  return false;
}
"""


def detect_tab_site(url: str) -> str:
    low = (url or "").lower()
    if "zhipin.com" in low:
        return "zhipin"
    if "zhaopin.com" in low:
        return "zhaopin"
    if "51job.com" in low:
        return "51job"
    if "iguopin.com" in low:
        return "iguopin"
    if "shixiseng.com" in low:
        return "shixiseng"
    if "yingjiesheng.com" in low:
        return "yingjiesheng"
    if "nowcoder.com" in low:
        return "nowcoder"
    if "liepin.com" in low:
        return "liepin"
    return ""


def is_gated_page(url: str, body_head: str) -> bool:
    low = (url or "").lower()
    if any(k in low for k in ("login", "passport", "verify", "captcha")):
        return True
    return any(m in (body_head or "")[:3500] for m in _GATE_MARKERS)


def _safe_evaluate(page: Any, script: str, arg: Any = None, retries: int = 2) -> Any:
    """Run page.evaluate safely if an SPA navigation briefly destroys the context."""
    from playwright.sync_api import Error as PlaywrightError

    for attempt in range(retries + 1):
        try:
            return page.evaluate(script, arg) if arg is not None else page.evaluate(script)
        except PlaywrightError as exc:
            if "Execution context was destroyed" in str(exc) and attempt < retries:
                with contextlib.suppress(PlaywrightError):
                    page.wait_for_load_state("domcontentloaded", timeout=6000)
                time.sleep(0.8)
                continue
            raise
    return None


DEFAULT_SWEEP_ZHAOPIN_FILTERS: tuple[tuple[str, int], ...] = (
    ("", 4),
    ("计算机科学与技术", 3),
    ("工商管理", 3),
    ("经济学", 3),
    ("金融学", 3),
    ("人力资源管理", 3),
    ("电子商务", 2),
    ("财务管理", 2),
)

DEFAULT_SWEEP_SHIXISENG_QUERIES: tuple[tuple[str, str, int], ...] = (
    ("全国", "", 4),
    ("北京", "", 3),
    ("上海", "", 3),
    ("深圳", "", 3),
    ("杭州", "", 3),
    ("成都", "", 3),
    ("全国", "数据分析", 3),
    ("全国", "产品", 3),
    ("全国", "运营", 3),
    ("全国", "管培", 3),
    ("全国", "人力资源", 3),
    ("全国", "金融", 3),
    ("全国", "AI", 3),
    ("全国", "财务", 2),
)


def _collect_paginated_page(
    page: Any,
    *,
    site: str,
    snap_prefix: str,
    save_snapshot_dir: Path | None,
    max_scrolls: int,
    max_pages: int,
    page_delay_seconds: float,
    exclude_social: bool,
    dedup: dict[str, dict[str, Any]],
    on_page_jobs: Callable[[list[dict[str, Any]]], None] | None = None,
) -> dict[str, Any]:
    """Scroll, capture snapshot/DOM, and follow Next pagination on one Playwright page."""
    from playwright.sync_api import Error as PlaywrightError

    tab_extracted = 0
    pages_done = 0
    gated = False
    stop_reason = "completed"

    try:
        for page_num in range(1, max(1, max_pages) + 1):
            last_h = 0
            last_c = 0
            stagnant = 0
            for _scroll in range(max_scrolls):
                probe = _safe_evaluate(page, _SCROLL_PROBE_JS)
                if not probe or is_gated_page(probe.get("url", ""), probe.get("headText", "")):
                    gated = True
                    stop_reason = "gated_verification_or_login"
                    break
                cur_h = int(probe.get("scrollHeight") or 0)
                cur_c = int(probe.get("cardCount") or 0)
                if cur_h <= last_h + 20 and cur_c <= last_c:
                    stagnant += 1
                else:
                    stagnant = 0
                    last_h = cur_h
                    last_c = cur_c
                if stagnant >= 3:
                    stop_reason = "reached_bottom"
                    break
                time.sleep(random.uniform(1.1, 1.8))

            if gated:
                break

            html_text = page.content()
            if save_snapshot_dir:
                snap = save_snapshot_dir / site / f"{snap_prefix}_p{page_num}.html"
                snap.parent.mkdir(parents=True, exist_ok=True)
                snap.write_text(html_text, encoding="utf-8")

            dom_rows = _safe_evaluate(page, _EXTRACT_DOM_JS, site) or []
            sxs_font_map: dict[int, str] = {}
            if site == "shixiseng" and html_text:
                from .shixiseng import (
                    decode_shixiseng_text,
                    fetch_shixiseng_font_map,
                    parse_shixiseng_html,
                )

                sxs_font_map = fetch_shixiseng_font_map(html_text)
                if sxs_font_map and dom_rows:
                    decoded_rows = []
                    for r in dom_rows:
                        rc = dict(r)
                        for key in ("title", "company", "city", "salary"):
                            if rc.get(key):
                                rc[key] = decode_shixiseng_text(str(rc[key]), sxs_font_map)
                        if isinstance(rc.get("tags"), list):
                            rc["tags"] = [decode_shixiseng_text(str(t), sxs_font_map) for t in rc["tags"]]
                        decoded_rows.append(rc)
                    dom_rows = decoded_rows
            page_jobs = normalize_dom_rows(
                dom_rows, site=site, exclude_social=exclude_social
            )
            seen_hashes = {j["dedup_hash"] for j in page_jobs}
            snap_jobs = (
                parse_shixiseng_html(html_text, font_map=sxs_font_map)
                if site == "shixiseng"
                else extract_jobs_from_snapshot(
                    html_text, site=site, filename_hint=page.url, exclude_social=exclude_social
                )
            )
            for job in snap_jobs:
                if job["dedup_hash"] not in seen_hashes:
                    page_jobs.append(job)
                    seen_hashes.add(job["dedup_hash"])

            tab_extracted += len(page_jobs)
            for job in page_jobs:
                dedup.setdefault(job["dedup_hash"], job)
            if on_page_jobs and page_jobs:
                on_page_jobs(page_jobs)
            pages_done += 1

            if page_num < max_pages:
                moved = bool(_safe_evaluate(page, _NEXT_BTN_JS, site))
                if not moved:
                    break
                with contextlib.suppress(PlaywrightError):
                    page.wait_for_load_state("domcontentloaded", timeout=5000)
                time.sleep(page_delay_seconds + random.uniform(0.3, 1.1))
    except PlaywrightError as exc:
        stop_reason = f"tab_error:{type(exc).__name__}"

    return {
        "site": site,
        "url": page.url,
        "pages": pages_done,
        "extracted": tab_extracted,
        "gated": gated,
        "stop_reason": stop_reason,
    }


def collect_from_open_edge_cdp(
    *,
    cdp_url: str = "http://127.0.0.1:9222",
    site_filter: str = "auto",
    save_snapshot_dir: Path | None = None,
    max_scrolls: int = 30,
    max_pages: int = 1,
    page_delay_seconds: float = 4.5,
    exclude_social: bool = True,
) -> dict[str, Any]:
    """Attach to user's already-running normal Edge via CDP, scroll to bottom, and collect jobs."""
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    if save_snapshot_dir:
        save_snapshot_dir.mkdir(parents=True, exist_ok=True)

    dedup: dict[str, dict[str, Any]] = {}
    tab_reports: list[dict[str, Any]] = []
    session_tag = datetime.now().strftime("%Y%m%d_%H%M%S")

    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp(cdp_url)
        try:
            target_pages: list[tuple[str, Any]] = []
            for ctx in browser.contexts:
                for page in ctx.pages:
                    site = detect_tab_site(page.url)
                    if not site:
                        continue
                    if site_filter != "auto" and site != site_filter:
                        continue
                    target_pages.append((site, page))

            for idx, (site, page) in enumerate(target_pages, start=1):
                with contextlib.suppress(PlaywrightError):
                    page.bring_to_front()
                    page.wait_for_load_state("domcontentloaded", timeout=5000)
                rep = _collect_paginated_page(
                    page,
                    site=site,
                    snap_prefix=f"cdp_{session_tag}_t{idx}",
                    save_snapshot_dir=save_snapshot_dir,
                    max_scrolls=max_scrolls,
                    max_pages=max_pages,
                    page_delay_seconds=page_delay_seconds,
                    exclude_social=exclude_social,
                    dedup=dedup,
                )
                tab_reports.append(rep)
        finally:
            # Disconnects CDP client only; leaves user's normal Edge open
            browser.close()

    return {"tabs": tab_reports, "jobs": list(dedup.values())}


def collect_portal_sweep_cdp(
    *,
    cdp_url: str = "http://127.0.0.1:9222",
    site_filter: str = "all",
    save_snapshot_dir: Path | None = None,
    max_scrolls: int = 8,
    page_delay_seconds: float = 2.4,
    exclude_social: bool = False,
    on_batch: Callable[[list[dict[str, Any]]], None] | None = None,
) -> dict[str, Any]:
    """Recurring multi-query sweep across open Zhaopin Campus & Shixiseng tabs in Edge."""
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    dedup: dict[str, dict[str, Any]] = {}
    query_reports: list[dict[str, Any]] = []
    session_tag = datetime.now().strftime("%Y%m%d_%H%M%S")

    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp(cdp_url)
        try:
            pages = [pg for ctx in browser.contexts for pg in ctx.pages]
            zhaopin_pg = next((pg for pg in pages if "zhaopin.com" in pg.url), None)
            sxs_pg = next((pg for pg in pages if "shixiseng.com" in pg.url), None)

            if site_filter in ("all", "zhaopin") and zhaopin_pg is not None:
                for idx, (pill_text, max_p) in enumerate(DEFAULT_SWEEP_ZHAOPIN_FILTERS, start=1):
                    try:
                        zhaopin_pg.goto(
                            "https://xiaoyuan.zhaopin.com/search/index?refcode=4485",
                            wait_until="domcontentloaded",
                            timeout=18000,
                        )
                        time.sleep(2.2)
                        if pill_text:
                            loc = zhaopin_pg.get_by_text(pill_text, exact=True).first
                            if loc.count() > 0:
                                loc.click()
                                time.sleep(2.2)
                        rep = _collect_paginated_page(
                            zhaopin_pg,
                            site="zhaopin",
                            snap_prefix=f"sweep_{session_tag}_zp_{idx}",
                            save_snapshot_dir=save_snapshot_dir,
                            max_scrolls=max_scrolls,
                            max_pages=max_p,
                            page_delay_seconds=page_delay_seconds,
                            exclude_social=exclude_social,
                            dedup=dedup,
                            on_page_jobs=on_batch,
                        )
                        rep["query"] = pill_text or "不限"
                        query_reports.append(rep)
                        if rep["gated"]:
                            break
                    except PlaywrightError as exc:
                        query_reports.append(
                            {
                                "site": "zhaopin",
                                "query": pill_text or "不限",
                                "pages": 0,
                                "extracted": 0,
                                "gated": False,
                                "stop_reason": f"nav_error:{type(exc).__name__}",
                            }
                        )

            if site_filter in ("all", "shixiseng") and sxs_pg is not None:
                for idx, (city, kw, max_p) in enumerate(DEFAULT_SWEEP_SHIXISENG_QUERIES, start=1):
                    try:
                        url = (
                            f"https://www.shixiseng.com/interns?keyword={quote(kw)}"
                            f"&city={quote(city)}"
                        )
                        sxs_pg.goto(url, wait_until="domcontentloaded", timeout=18000)
                        time.sleep(2.2)
                        rep = _collect_paginated_page(
                            sxs_pg,
                            site="shixiseng",
                            snap_prefix=f"sweep_{session_tag}_sxs_{idx}",
                            save_snapshot_dir=save_snapshot_dir,
                            max_scrolls=max_scrolls,
                            max_pages=max_p,
                            page_delay_seconds=page_delay_seconds,
                            exclude_social=exclude_social,
                            dedup=dedup,
                            on_page_jobs=on_batch,
                        )
                        rep["query"] = f"{city}:{kw or '全岗'}"
                        query_reports.append(rep)
                        if rep["gated"]:
                            break
                    except PlaywrightError as exc:
                        query_reports.append(
                            {
                                "site": "shixiseng",
                                "query": f"{city}:{kw or '全岗'}",
                                "pages": 0,
                                "extracted": 0,
                                "gated": False,
                                "stop_reason": f"nav_error:{type(exc).__name__}",
                            }
                        )
        finally:
            browser.close()

    return {"queries": query_reports, "jobs": list(dedup.values())}


ZHIPIN_CITY_CODES: dict[str, str] = {
    "全国": "100010000",
    "北京": "101010100",
    "上海": "101020100",
    "天津": "101030100",
    "重庆": "101040100",
    "哈尔滨": "101050100",
    "长春": "101060100",
    "沈阳": "101070100",
    "大连": "101070200",
    "石家庄": "101090100",
    "太原": "101100100",
    "西安": "101110100",
    "济南": "101120100",
    "青岛": "101120200",
    "兰州": "101160100",
    "郑州": "101180100",
    "南京": "101190100",
    "无锡": "101190200",
    "苏州": "101190400",
    "武汉": "101200100",
    "杭州": "101210100",
    "宁波": "101210400",
    "合肥": "101220100",
    "福州": "101230100",
    "厦门": "101230200",
    "南昌": "101240100",
    "长沙": "101250100",
    "贵阳": "101260100",
    "成都": "101270100",
    "广州": "101280100",
    "深圳": "101280600",
    "佛山": "101280800",
    "东莞": "101281600",
    "昆明": "101290100",
    "南宁": "101300100",
}


def _extract_zhipin_xhr_rows(payload: dict[str, Any]) -> list[dict[str, Any]]:
    """Convert Boss直聘 wapi/zpgeek/search/joblist.json items into normalize_dom_rows input."""
    zp_data = payload.get("zpData")
    if not isinstance(zp_data, dict):
        return []
    job_list = zp_data.get("jobList")
    if not isinstance(job_list, list):
        return []
    rows: list[dict[str, Any]] = []
    for item in job_list:
        if not isinstance(item, dict):
            continue
        title = str(item.get("jobName") or "").strip()
        company = str(item.get("brandName") or "").strip()
        if not title or not company:
            continue
        city = str(item.get("cityName") or "").strip()
        area = str(item.get("areaDistrict") or "").strip()
        city_full = f"{city}·{area}" if (city and area) else city
        salary = str(item.get("salaryDesc") or "").strip()
        tags: list[str] = []
        for field in ("jobLabels", "skills", "welfareList"):
            vals = item.get(field)
            if isinstance(vals, list):
                tags.extend(str(v).strip() for v in vals if str(v).strip())
        exp_lbl = str(item.get("jobExperience") or "").strip()
        deg_lbl = str(item.get("jobDegree") or "").strip()
        if exp_lbl and exp_lbl not in tags:
            tags.insert(0, exp_lbl)
        if deg_lbl and deg_lbl not in tags:
            tags.insert(1, deg_lbl)
        enc_id = str(item.get("encryptJobId") or "").strip()
        lid = str(item.get("lid") or "").strip()
        if enc_id:
            url = f"https://www.zhipin.com/job_detail/{enc_id}.html"
            if lid:
                url = f"{url}?lid={quote(lid)}"
        else:
            url = "https://www.zhipin.com/web/geek/jobs"
        logo = str(item.get("brandLogo") or "").strip()
        rows.append(
            {
                "title": title,
                "company": company,
                "city": city_full,
                "salary": salary,
                "tags": tags[:10],
                "logo": logo,
                "url": url,
            }
        )
    return rows


def collect_zhipin_sweep_cdp(
    *,
    cdp_url: str = "http://127.0.0.1:9222",
    keywords: list[str] | None = None,
    cities: list[str] | None = None,
    save_snapshot_dir: Path | None = None,
    max_queries: int = 3,
    max_scrolls: int = 5,
    page_delay_seconds: float = 2.6,
    on_batch: Callable[[list[dict[str, Any]]], None] | None = None,
) -> dict[str, Any]:
    """Politely sweep Boss直聘 campus/intern listings via user's real Edge CDP session.

    Zero CAPTCHA bypass: stops immediately if Boss直聘 presents a login or verification wall.
    Captures both passive XHR JSON (/wapi/zpgeek/search/joblist.json) and DOM job cards.
    """
    from playwright.sync_api import Error as PlaywrightError
    from playwright.sync_api import sync_playwright

    clean_kws = [str(k).strip() for k in (keywords or []) if str(k).strip()][:3]
    if not clean_kws:
        clean_kws = ["管培生", "财务"]
    clean_cities = [str(c).strip() for c in (cities or []) if str(c).strip()][:2]
    if not clean_cities:
        clean_cities = ["全国"]

    query_plan: list[tuple[str, str, str]] = []
    for city in clean_cities:
        code = ZHIPIN_CITY_CODES.get(city, "100010000")
        for kw in clean_kws:
            query_plan.append((city, code, kw))
            if len(query_plan) >= max_queries:
                break
        if len(query_plan) >= max_queries:
            break

    dedup: dict[str, dict[str, Any]] = {}
    query_reports: list[dict[str, Any]] = []
    session_tag = datetime.now().strftime("%Y%m%d_%H%M%S")
    gated_any = False

    with sync_playwright() as p:
        browser = p.chromium.connect_over_cdp(cdp_url)
        try:
            ctx = browser.contexts[0] if browser.contexts else browser.new_context()
            zhipin_pg = next((pg for pg in ctx.pages if "zhipin.com" in (pg.url or "").lower()), None)
            opened_new = False
            if zhipin_pg is None:
                zhipin_pg = ctx.new_page()
                opened_new = True

            xhr_rows: list[dict[str, Any]] = []

            def _on_response(resp: Any) -> None:
                with contextlib.suppress(Exception):
                    if "wapi/zpgeek/search/joblist.json" in (resp.url or "") and resp.status == 200:
                        data = resp.json()
                        if isinstance(data, dict):
                            xhr_rows.extend(_extract_zhipin_xhr_rows(data))

            zhipin_pg.on("response", _on_response)
            try:
                for idx, (city_name, city_code, kw) in enumerate(query_plan, start=1):
                    xhr_rows.clear()
                    # experience=108 is Boss直聘 official 在校/应届 filter
                    url = (
                        f"https://www.zhipin.com/web/geek/jobs?query={quote(kw)}"
                        f"&city={city_code}&experience=108"
                    )
                    try:
                        zhipin_pg.goto(url, wait_until="domcontentloaded", timeout=20000)
                        with contextlib.suppress(PlaywrightError):
                            zhipin_pg.wait_for_load_state("networkidle", timeout=6000)
                        time.sleep(page_delay_seconds)
                    except PlaywrightError as exc:
                        query_reports.append(
                            {
                                "site": "zhipin",
                                "query": f"{city_name}:{kw}",
                                "extracted": 0,
                                "gated": False,
                                "stop_reason": f"nav_error:{type(exc).__name__}",
                            }
                        )
                        continue

                    gated = False
                    stop_reason = "done"
                    prev_cards = 0
                    stale = 0
                    for _ in range(max_scrolls):
                        try:
                            probe = _safe_evaluate(zhipin_pg, _SCROLL_PROBE_JS, retries=4) or {}
                        except PlaywrightError:
                            time.sleep(1.5)
                            continue
                        cur_url = str(probe.get("url") or zhipin_pg.url or "")
                        head_text = str(probe.get("headText") or "")
                        if is_gated_page(cur_url, head_text):
                            gated = True
                            gated_any = True
                            stop_reason = "verification_or_login_wall"
                            break
                        cur_cards = int(probe.get("cardCount") or 0)
                        if cur_cards > prev_cards:
                            prev_cards = cur_cards
                            stale = 0
                        else:
                            stale += 1
                            if stale >= 2:
                                break
                        time.sleep(random.uniform(1.0, 1.8))

                    if gated:
                        query_reports.append(
                            {
                                "site": "zhipin",
                                "query": f"{city_name}:{kw}",
                                "extracted": 0,
                                "gated": True,
                                "stop_reason": stop_reason,
                            }
                        )
                        break

                    if save_snapshot_dir is not None:
                        with contextlib.suppress(PlaywrightError, OSError):
                            snap_dir = save_snapshot_dir / "zhipin"
                            snap_dir.mkdir(parents=True, exist_ok=True)
                            (snap_dir / f"sweep_{session_tag}_zp_{idx}.html").write_text(
                                zhipin_pg.content(), encoding="utf-8"
                            )

                    try:
                        dom_rows = _safe_evaluate(zhipin_pg, _EXTRACT_DOM_JS, "zhipin", retries=4) or []
                    except PlaywrightError:
                        dom_rows = []
                    combined_rows = list(xhr_rows) + (dom_rows if isinstance(dom_rows, list) else [])
                    jobs = normalize_dom_rows(
                        combined_rows,
                        site="zhipin",
                        exclude_social=False,
                    )
                    new_batch: list[dict[str, Any]] = []
                    for job in jobs:
                        dh = job["dedup_hash"]
                        if dh not in dedup:
                            dedup[dh] = job
                            new_batch.append(job)
                    if new_batch and on_batch is not None:
                        on_batch(new_batch)

                    query_reports.append(
                        {
                            "site": "zhipin",
                            "query": f"{city_name}:{kw}",
                            "xhr_rows": len(xhr_rows),
                            "dom_rows": len(dom_rows) if isinstance(dom_rows, list) else 0,
                            "extracted": len(new_batch),
                            "gated": False,
                            "stop_reason": stop_reason,
                        }
                    )
                    time.sleep(random.uniform(page_delay_seconds, page_delay_seconds + 1.2))
            finally:
                with contextlib.suppress(Exception):
                    zhipin_pg.remove_listener("response", _on_response)
                if opened_new and not gated_any:
                    with contextlib.suppress(PlaywrightError):
                        zhipin_pg.close()
        finally:
            browser.close()

    return {"queries": query_reports, "jobs": list(dedup.values()), "gated": gated_any}
