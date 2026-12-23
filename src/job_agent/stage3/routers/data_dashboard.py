"""Data overview dashboard and company logo caching routes."""

from __future__ import annotations

import heapq
import json
import re
from typing import Any

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from ...config import load_user_config
from .context import ImportParsedJobsRequest, ParseJobsTextRequest, WorkbenchContext


def build_data_dashboard_router(ctx: WorkbenchContext) -> APIRouter:
    router = APIRouter()
    db = ctx.db
    dash_cache = ctx.dash_cache
    logo_cache_dir = ctx.logo_cache_dir
    logo_neg_cache = ctx.logo_neg_cache

    @router.get("/api/company-logo")
    def api_company_logo(company: str = "", url: str = "", fetch: bool = True) -> FileResponse:
        from ...company_logo import get_or_fetch_company_logo

        clean_company = company.strip()
        if not clean_company:
            raise HTTPException(status_code=404, detail="Company name required")
        hit = get_or_fetch_company_logo(
            db,
            clean_company,
            cache_dir=logo_cache_dir,
            explicit_url=url.strip(),
            allow_network=fetch,
            negative_cache=logo_neg_cache,
        )
        if hit is None:
            raise HTTPException(status_code=404, detail="Company logo not available")
        logo_path, media_type = hit
        headers = {
            "Cache-Control": "public, max-age=86400",
            "X-Content-Type-Options": "nosniff",
        }
        if media_type == "image/svg+xml":
            headers["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return FileResponse(
            path=str(logo_path),
            media_type=media_type,
            headers=headers,
        )


    @router.get("/api/data/jobs-dashboard")
    def api_data_jobs_dashboard(
        source: str = "all",
        job_type: str = "all",
        status: str = "active",
        q: str = "",
        only_custom_matched: bool = False,
        limit: int = 120,
    ) -> dict[str, Any]:
        """Return detailed captured job breakdowns, metrics, runs, and filterable rows."""
        from datetime import UTC, datetime, timedelta

        from ...company_check import normalize_company_key
        from ...company_logo import list_cached_logo_stems
        from ...filters import compile_custom_filter, describe_custom_filter

        cur_cfg = load_user_config()
        cf_active = bool(cur_cfg.preferences.custom_filter.enabled)
        cf_compiled = compile_custom_filter(cur_cfg) if cf_active else None
        cc_map = db.list_company_verifications_map()
        cached_stems = list_cached_logo_stems(logo_cache_dir)

        cutoff_24h = (datetime.now(UTC) - timedelta(hours=24)).isoformat(timespec="seconds")
        source_labels = {
            "iguopin": "国聘网",
            "zhaopin": "智联招聘",
            "zhipin": "Boss直聘",
            "51job": "前程无忧",
            "ncss": "国家24365",
            "shixiseng": "实习僧",
            "yingjiesheng": "应届生求职网",
            "nowcoder": "牛客校招",
            "liepin": "猎聘",
            "wecruit": "微招聘ATS",
            "deepoffer": "DeepOffer",
            "ciiczhaopin": "中智央国企",
            "demo_sample": "示例演示",
            "manual": "手动录入",
            "manual_paste": "手动录入",
        }
        channel_labels = {
            "company_portal": "企业官网",
            "third_party": "招聘平台/第三方",
            "email": "邮箱直投",
            "unknown": "未标注",
        }

        def _src_bucket(s: str) -> str:
            low = (s or "").strip().lower()
            if low.startswith("campus_site"):
                return "campus_site"
            if low in {"manual", "manual_paste"}:
                return "manual"
            return low or "other"

        q_low = (q or "").strip().lower()
        src_filter = (source or "all").strip().lower()
        type_filter = (job_type or "all").strip()
        status_filter = (status or "all").strip().lower()
        bounded = max(1, min(int(limit), 300))

        cf_fp = (
            (
                cur_cfg.preferences.custom_filter.model_dump_json()
                + "|"
                + ",".join(cur_cfg.preferences.primary_cities)
                + "|"
                + ",".join(cur_cfg.preferences.secondary_cities)
            )
            if cf_active
            else ""
        )

        with db.connect() as conn:
            fp_row = conn.execute(
                """
                SELECT (SELECT COUNT(*) FROM jobs),
                       (SELECT COALESCE(MAX(id), 0) FROM jobs),
                       (SELECT COALESCE(MAX(updated_at), '') FROM jobs),
                       (SELECT COUNT(*) FROM matches),
                       (SELECT COUNT(*) FROM packages),
                       (SELECT COUNT(*) FROM runs)
                """
            ).fetchone()
            db_fp = tuple(fp_row) if fp_row is not None else (0, 0, "", 0, 0, 0)

            recent_24h = int(
                conn.execute("SELECT COUNT(*) FROM jobs WHERE created_at >= ?", (cutoff_24h,)).fetchone()[0]
            )

            cached_agg = dash_cache.get("agg") if dash_cache.get("db_fp") == db_fp else None
            if cached_agg is None:
                tot_row = conn.execute(
                    """
                    SELECT COUNT(*) AS total_jobs,
                           COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_jobs,
                           COUNT(DISTINCT CASE WHEN trim(company) != '' THEN trim(company) END) AS unique_companies
                    FROM jobs
                    """
                ).fetchone()
                total_jobs = int(tot_row["total_jobs"] or 0)
                active_jobs = int(tot_row["active_jobs"] or 0)
                unique_companies = int(tot_row["unique_companies"] or 0)

                source_counts: dict[str, dict[str, int]] = {}
                for s_row in conn.execute("SELECT source, status, COUNT(*) FROM jobs GROUP BY source, status"):
                    sb = _src_bucket(str(s_row[0] or ""))
                    st_val = str(s_row[1] or "active")
                    cnt = int(s_row[2] or 0)
                    entry = source_counts.setdefault(sb, {"total": 0, "active": 0})
                    entry["total"] += cnt
                    if st_val == "active":
                        entry["active"] += cnt

                type_counts: dict[str, int] = {}
                for t_row in conn.execute("SELECT job_type, COUNT(*) FROM jobs GROUP BY job_type"):
                    jt_key = str(t_row[0] or "未知")
                    type_counts[jt_key] = type_counts.get(jt_key, 0) + int(t_row[1] or 0)

                channel_counts: dict[str, int] = {}
                for c_row in conn.execute("SELECT apply_channel, COUNT(*) FROM jobs GROUP BY apply_channel"):
                    ch_key = str(c_row[0] or "unknown")
                    channel_counts[ch_key] = channel_counts.get(ch_key, 0) + int(c_row[1] or 0)

                city_counts: dict[str, int] = {}
                for (cjson,) in conn.execute(
                    "SELECT cities_json FROM jobs WHERE status = 'active' AND cities_json != '[]' AND cities_json != ''"
                ):
                    try:
                        parsed_cities = json.loads(cjson or "[]")
                    except json.JSONDecodeError:
                        continue
                    for c in parsed_cities:
                        c_clean = str(c).strip()
                        if c_clean:
                            city_counts[c_clean] = city_counts.get(c_clean, 0) + 1

                daily_rows = conn.execute(
                    """
                    SELECT substr(created_at, 1, 10) AS day_key,
                           COUNT(*) AS cnt,
                           SUM(CASE WHEN lower(source) IN ('manual', 'manual_paste') THEN 1 ELSE 0 END) AS manual_cnt
                    FROM jobs
                    WHERE length(created_at) >= 10
                    GROUP BY day_key
                    ORDER BY day_key DESC
                    LIMIT 10
                    """
                ).fetchall()
                daily_trend = [
                    {"date": str(dr[0]), "count": int(dr[1]), "manual_count": int(dr[2] or 0)}
                    for dr in reversed(daily_rows)
                ]

                latest_match_map: dict[int, int] = {
                    int(mr[0]): int(mr[1])
                    for mr in conn.execute(
                        """
                        SELECT m.job_id, m.score
                        FROM matches m
                        INNER JOIN (SELECT job_id, MAX(id) AS max_id FROM matches GROUP BY job_id) lm
                            ON lm.max_id = m.id
                        INNER JOIN jobs j ON j.id = m.job_id
                        """
                    )
                }
                latest_pkg_map: dict[int, int] = {
                    int(pr[0]): int(pr[1])
                    for pr in conn.execute(
                        """
                        SELECT p.job_id, MAX(p.id)
                        FROM packages p
                        INNER JOIN jobs j ON j.id = p.job_id
                        WHERE COALESCE(p.deleted_at, '') = ''
                        GROUP BY p.job_id
                        """
                    )
                }

                run_rows = conn.execute(
                    "SELECT id, run_type, status, stats_json, started_at FROM runs ORDER BY id DESC LIMIT 10"
                ).fetchall()
                recent_runs: list[dict[str, Any]] = []
                for rr in run_rows:
                    try:
                        stats_obj = json.loads(rr["stats_json"] or "{}")
                    except json.JSONDecodeError:
                        stats_obj = {}
                    recent_runs.append(
                        {
                            "id": int(rr["id"]),
                            "run_type": rr["run_type"],
                            "status": rr["status"],
                            "stats": stats_obj,
                            "started_at": rr["started_at"],
                        }
                    )

                cached_agg = {
                    "total_jobs": total_jobs,
                    "active_jobs": active_jobs,
                    "unique_companies": unique_companies,
                    "matched_jobs": len(latest_match_map),
                    "packages_jobs": len(latest_pkg_map),
                    "latest_match_map": latest_match_map,
                    "latest_pkg_map": latest_pkg_map,
                    "by_source": [
                        {
                            "key": k,
                            "label": source_labels.get(k, "校招站点" if k == "campus_site" else k),
                            "count": v["total"],
                            "active": v["active"],
                        }
                        for k, v in sorted(source_counts.items(), key=lambda kv: (-kv[1]["total"], kv[0]))
                    ],
                    "by_job_type": [
                        {"key": k, "label": k, "count": v}
                        for k, v in sorted(type_counts.items(), key=lambda kv: (-kv[1], kv[0]))
                    ],
                    "by_channel": [
                        {"key": k, "label": channel_labels.get(k, k), "count": v}
                        for k, v in sorted(channel_counts.items(), key=lambda kv: (-kv[1], kv[0]))
                    ],
                    "top_cities": [
                        {"city": k, "count": v}
                        for k, v in sorted(city_counts.items(), key=lambda kv: (-kv[1], kv[0]))[:14]
                    ],
                    "daily_trend": daily_trend,
                    "recent_runs": recent_runs,
                }
                dash_cache["db_fp"] = db_fp
                dash_cache["agg"] = cached_agg
                dash_cache.pop("cf_fp", None)
                dash_cache.pop("custom_passed_jobs", None)

            total_jobs = cached_agg["total_jobs"]
            active_jobs = cached_agg["active_jobs"]
            latest_match_map = cached_agg["latest_match_map"]
            latest_pkg_map = cached_agg["latest_pkg_map"]

            where_clauses: list[str] = []
            where_params: list[Any] = []
            if status_filter != "all":
                where_clauses.append("status = ?")
                where_params.append(status_filter)
            if src_filter != "all":
                if src_filter == "campus_site":
                    where_clauses.append("lower(source) LIKE 'campus_site%'")
                elif src_filter == "manual":
                    where_clauses.append("lower(source) IN ('manual', 'manual_paste')")
                elif src_filter == "other":
                    where_clauses.append("(trim(source) = '' AND status IS NOT NULL)")
                else:
                    where_clauses.append("lower(source) = ?")
                    where_params.append(src_filter)
            if type_filter != "all":
                if type_filter == "未知":
                    where_clauses.append("(job_type = '未知' OR job_type = '')")
                else:
                    where_clauses.append("job_type = ?")
                    where_params.append(type_filter)
            where_sql = (" WHERE " + " AND ".join(where_clauses)) if where_clauses else ""

            def _build_job_out(
                *,
                jid: int,
                src_raw: str,
                comp: str,
                title: str,
                cities: list[Any],
                jtype: str,
                ch: str,
                deadline: str,
                st: str,
                url: str,
                created: str,
                ev: dict[str, Any],
                job_logo: str = "",
                apply_target: str = "",
            ) -> dict[str, Any]:
                sb = _src_bucket(src_raw)
                cc_rec = cc_map.get(normalize_company_key(comp))
                return {
                    "id": jid,
                    "source": sb,
                    "source_raw": src_raw,
                    "source_label": source_labels.get(sb, "校招站点" if sb == "campus_site" else sb),
                    "company": comp,
                    "title": title,
                    "cities": cities,
                    "job_type": jtype,
                    "apply_channel": ch,
                    "channel_label": channel_labels.get(ch, ch),
                    "deadline": deadline,
                    "status": st,
                    "url": url,
                    "match_score": latest_match_map.get(jid),
                    "package_id": latest_pkg_map.get(jid),
                    "created_at": created,
                    "custom_passed": bool(ev["passed"]),
                    "custom_score": int(ev["effective_score"]),
                    "custom_hits": [
                        f"{h['name']}"
                        + (f"+{h['score_delta']}" if h["score_delta"] > 0 else (str(h["score_delta"]) if h["score_delta"] < 0 else ""))
                        for h in ev["hits"]
                    ],
                    "company_check": cc_rec,
                    "company_logo_url": ctx.resolve_item_logo_url(
                        comp,
                        job_logo=job_logo,
                        cc_rec=cc_rec,
                        portal_url=apply_target or url,
                        cached_stems=cached_stems,
                    ),
                }

            filtered_items: list[dict[str, Any]] = []
            matched_query_count = 0
            custom_passed_jobs: int

            if not cf_active or cf_compiled is None:
                custom_passed_jobs = active_jobs
                if not q_low:
                    matched_query_count = int(
                        conn.execute(f"SELECT COUNT(*) FROM jobs{where_sql}", where_params).fetchone()[0]
                    )
                    rows = conn.execute(
                        f"""
                        SELECT id, source, company, title, cities_json, job_type,
                               url, apply_channel, deadline, status, created_at,
                               company_logo_url, apply_target
                        FROM jobs{where_sql}
                        ORDER BY id DESC
                        LIMIT ?
                        """,
                        [*where_params, bounded],
                    ).fetchall()
                    for r in rows:
                        jid = int(r[0])
                        try:
                            cities = json.loads(r[4] or "[]")
                        except json.JSONDecodeError:
                            cities = []
                        filtered_items.append(
                            _build_job_out(
                                jid=jid,
                                src_raw=str(r[1] or ""),
                                comp=str(r[2] or "").strip(),
                                title=str(r[3] or ""),
                                cities=cities,
                                jtype=str(r[5] or "未知"),
                                ch=str(r[7] or "unknown"),
                                deadline=str(r[8] or ""),
                                st=str(r[9] or "active"),
                                url=str(r[6] or ""),
                                created=str(r[10] or ""),
                                ev={"passed": True, "effective_score": int(latest_match_map.get(jid) or 0), "hits": []},
                                job_logo=str(r[11] or ""),
                                apply_target=str(r[12] or ""),
                            )
                        )
                else:
                    cur = conn.execute(
                        f"""
                        SELECT id, source, company, title, cities_json, job_type,
                               url, apply_channel, deadline, status, created_at,
                               company_logo_url, apply_target
                        FROM jobs{where_sql}
                        ORDER BY id DESC
                        """,
                        where_params,
                    )
                    for r in cur:
                        src_raw = str(r[1] or "")
                        comp = str(r[2] or "").strip()
                        title = str(r[3] or "")
                        try:
                            cities = json.loads(r[4] or "[]")
                        except json.JSONDecodeError:
                            cities = []
                        blob = f"{comp} {title} {' '.join(str(x) for x in cities)} {src_raw}".lower()
                        if q_low not in blob:
                            continue
                        matched_query_count += 1
                        if len(filtered_items) < bounded:
                            jid = int(r[0])
                            filtered_items.append(
                                _build_job_out(
                                    jid=jid,
                                    src_raw=src_raw,
                                    comp=comp,
                                    title=title,
                                    cities=cities,
                                    jtype=str(r[5] or "未知"),
                                    ch=str(r[7] or "unknown"),
                                    deadline=str(r[8] or ""),
                                    st=str(r[9] or "active"),
                                    url=str(r[6] or ""),
                                    created=str(r[10] or ""),
                                    ev={"passed": True, "effective_score": int(latest_match_map.get(jid) or 0), "hits": []},
                                    job_logo=str(r[11] or ""),
                                    apply_target=str(r[12] or ""),
                                )
                            )
            else:
                need_jd = cf_compiled.needs_jd_text
                cached_cf_ok = (
                    dash_cache.get("cf_fp") == cf_fp
                    and dash_cache.get("custom_passed_jobs") is not None
                )
                can_compute_active_in_scan = (
                    not cached_cf_ok
                    and status_filter in ("active", "all")
                    and src_filter == "all"
                    and type_filter == "all"
                    and not q_low
                )
                jd_col = ", jd_text" if need_jd else ""
                cur = conn.execute(
                    f"""
                    SELECT id, source, company, title, cities_json, job_type,
                           url, apply_channel, deadline, status, created_at,
                           company_logo_url, apply_target{jd_col}
                    FROM jobs{where_sql}
                    ORDER BY id DESC
                    """,
                    where_params,
                )
                top_heap: list[tuple[int, int, int, tuple[Any, ...], list[Any], dict[str, Any]]] = []
                active_passed_in_scan = 0

                for r in cur:
                    jid = int(r[0])
                    src_raw = str(r[1] or "")
                    comp = str(r[2] or "").strip()
                    title = str(r[3] or "")
                    try:
                        cities = json.loads(r[4] or "[]")
                    except json.JSONDecodeError:
                        cities = []
                    jtype = str(r[5] or "未知")
                    ch = str(r[7] or "unknown")
                    st = str(r[9] or "active")
                    jd_val = str(r[13] or "") if need_jd else ""

                    ev_in = {
                        "id": jid,
                        "source": src_raw,
                        "company": comp,
                        "title": title,
                        "cities": cities,
                        "job_type": jtype,
                        "apply_channel": ch,
                        "jd_text": jd_val,
                        "match_score": latest_match_map.get(jid),
                    }
                    ev = cf_compiled.evaluate(ev_in)
                    if can_compute_active_in_scan and st == "active" and ev["passed"]:
                        active_passed_in_scan += 1

                    if only_custom_matched and not ev["passed"]:
                        continue
                    if q_low:
                        blob = f"{comp} {title} {' '.join(str(x) for x in cities)} {src_raw}".lower()
                        if q_low not in blob:
                            continue

                    matched_query_count += 1
                    entry = (
                        1 if ev["passed"] else 0,
                        int(ev["effective_score"]),
                        jid,
                        r,
                        cities,
                        ev,
                    )
                    if len(top_heap) < bounded:
                        heapq.heappush(top_heap, entry)
                    elif entry[:3] > top_heap[0][:3]:
                        heapq.heapreplace(top_heap, entry)

                top_heap.sort(key=lambda x: x[:3], reverse=True)
                for _, _, jid, r, cities, ev in top_heap:
                    filtered_items.append(
                        _build_job_out(
                            jid=jid,
                            src_raw=str(r[1] or ""),
                            comp=str(r[2] or "").strip(),
                            title=str(r[3] or ""),
                            cities=cities,
                            jtype=str(r[5] or "未知"),
                            ch=str(r[7] or "unknown"),
                            deadline=str(r[8] or ""),
                            st=str(r[9] or "active"),
                            url=str(r[6] or ""),
                            created=str(r[10] or ""),
                            ev=ev,
                            job_logo=str(r[11] or ""),
                            apply_target=str(r[12] or ""),
                        )
                    )

                if cached_cf_ok:
                    custom_passed_jobs = int(dash_cache["custom_passed_jobs"])
                elif can_compute_active_in_scan:
                    custom_passed_jobs = active_passed_in_scan
                    dash_cache["cf_fp"] = cf_fp
                    dash_cache["custom_passed_jobs"] = custom_passed_jobs
                else:
                    cnt_passed = 0
                    for r in conn.execute(
                        f"SELECT id, source, company, title, cities_json, job_type, apply_channel{jd_col} FROM jobs WHERE status = 'active'"
                    ):
                        try:
                            cities = json.loads(r[4] or "[]")
                        except json.JSONDecodeError:
                            cities = []
                        ev = cf_compiled.evaluate(
                            {
                                "id": int(r[0]),
                                "source": str(r[1] or ""),
                                "company": str(r[2] or "").strip(),
                                "title": str(r[3] or ""),
                                "cities": cities,
                                "job_type": str(r[5] or "未知"),
                                "apply_channel": str(r[6] or "unknown"),
                                "jd_text": str(r[7] or "") if need_jd else "",
                                "match_score": latest_match_map.get(int(r[0])),
                            }
                        )
                        if ev["passed"]:
                            cnt_passed += 1
                    custom_passed_jobs = cnt_passed
                    dash_cache["cf_fp"] = cf_fp
                    dash_cache["custom_passed_jobs"] = custom_passed_jobs

            trend_where = ["length(created_at) >= 10"]
            trend_params: list[Any] = []
            if src_filter != "all":
                if src_filter == "campus_site":
                    trend_where.append("LOWER(source) LIKE 'campus_site%'")
                elif src_filter == "manual":
                    trend_where.append("LOWER(source) IN ('manual', 'manual_paste')")
                else:
                    trend_where.append("LOWER(source) = ?")
                    trend_params.append(src_filter)
            if type_filter != "all":
                trend_where.append("job_type = ?")
                trend_params.append(type_filter)
            if status_filter != "all":
                trend_where.append("LOWER(status) = ?")
                trend_params.append(status_filter)
            if q_low:
                like_q = f"%{q_low}%"
                trend_where.append("(LOWER(company) LIKE ? OR LOWER(title) LIKE ? OR LOWER(cities_json) LIKE ?)")
                trend_params.extend([like_q, like_q, like_q])

            trend_sql = (
                "SELECT substr(created_at, 1, 10) AS day_key, COUNT(*) AS cnt, "
                "SUM(CASE WHEN LOWER(source) IN ('manual', 'manual_paste') THEN 1 ELSE 0 END) AS manual_cnt "
                f"FROM jobs WHERE {' AND '.join(trend_where)} "
                "GROUP BY day_key ORDER BY day_key DESC LIMIT 14"
            )
            filtered_trend_rows = conn.execute(trend_sql, trend_params).fetchall()
            filtered_daily_trend = [
                {"date": str(dr[0]), "count": int(dr[1]), "manual_count": int(dr[2] or 0)}
                for dr in reversed(filtered_trend_rows)
            ]

        return {
            "status": "ok",
            "summary": {
                "total_jobs": total_jobs,
                "active_jobs": active_jobs,
                "filtered_out_jobs": total_jobs - active_jobs,
                "matched_jobs": cached_agg["matched_jobs"],
                "packages_count": cached_agg["packages_jobs"],
                "unique_companies": cached_agg["unique_companies"],
                "recent_24h": recent_24h,
                "custom_filter_active": cf_active,
                "custom_filter_summary": describe_custom_filter(cur_cfg) if cf_active else "",
                "custom_passed_jobs": custom_passed_jobs if cf_active else active_jobs,
                "matched_query_count": matched_query_count,
                "returned_count": len(filtered_items),
            },
            "breakdowns": {
                "by_source": cached_agg["by_source"],
                "by_job_type": cached_agg["by_job_type"],
                "by_channel": cached_agg["by_channel"],
                "top_cities": cached_agg["top_cities"],
                "daily_trend": filtered_daily_trend,
            },
            "recent_runs": cached_agg["recent_runs"],
            "jobs": filtered_items,
        }

    @router.post("/api/jobs/parse-text")
    def api_parse_jobs_text(req: ParseJobsTextRequest) -> dict[str, Any]:
        """Parse pasted recruitment digest or single JD into previewable structured job items."""
        from ...config import get_code_root
        from ...llm import build_llm_provider
        from ...sources.manual_ingest import split_summary_post

        raw_text = req.raw_text.strip()
        if not raw_text:
            raise HTTPException(status_code=400, detail="请先粘贴招聘推文或 JD 文本。")

        cur_cfg = load_user_config()
        prompts_dir = get_code_root() / "prompts"
        if not prompts_dir.is_dir():
            prompts_dir = ctx.root / "prompts"
        try:
            llm = build_llm_provider(cur_cfg, project_root=ctx.root)
            parsed = split_summary_post(
                raw_text=raw_text,
                llm=llm,
                prompts_root=prompts_dir,
            )
            normalized: list[dict[str, Any]] = []
            for item in parsed:
                target = str(item.get("apply_target") or "").strip()
                is_email = item.get("apply_channel") == "email" or ("@" in target and not target.startswith("http"))
                normalized.append(
                    {
                        "company": str(item.get("company") or ""),
                        "title": str(item.get("title") or ""),
                        "cities": list(item.get("cities") or []),
                        "job_type": str(item.get("job_type") or "校招"),
                        "url": str(item.get("url") or ("" if is_email else target)),
                        "email": target if is_email else "",
                        "deadline": str(item.get("deadline") or ""),
                        "jd_text": str(item.get("jd_text") or ""),
                    }
                )
            if normalized:
                return {"status": "ok", "parser": "llm", "jobs": normalized}
            raise ValueError("模型未识别出有效岗位条目")
        except Exception as exc:  # noqa: BLE001 — graceful fallback prevents HTTP 500 on API/network errors
            # Graceful heuristic fallback when LLM key is unconfigured or offline
            fallback_jobs: list[dict[str, Any]] = []
            email_match = re.search(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", raw_text)
            url_match = re.search(r"https?://[^\s<>\"']+", raw_text)
            lines = [ln.strip() for ln in raw_text.splitlines() if ln.strip()]
            first_line = lines[0] if lines else "手工导入岗位"
            parts = re.split(r"[-—·|：:]+", first_line, maxsplit=1)
            comp = parts[0].strip()[:40] if len(parts) == 2 else "待补充公司"
            title = parts[1].strip()[:60] if len(parts) == 2 else first_line[:60]
            fallback_jobs.append(
                {
                    "company": comp,
                    "title": title,
                    "cities": [],
                    "job_type": "实习" if "实习" in raw_text[:120] else "校招",
                    "url": url_match.group(0) if url_match else "",
                    "email": email_match.group(0) if email_match else "",
                    "deadline": "",
                    "jd_text": raw_text,
                }
            )
            return {
                "status": "ok",
                "parser": "fallback",
                "notice": f"AI 模型暂不可用（{exc}），已按单条结构预填，请核对公司与岗位名后入库。",
                "jobs": fallback_jobs,
            }

    @router.post("/api/jobs/import-parsed")
    def api_import_parsed_jobs(req: ImportParsedJobsRequest) -> dict[str, Any]:
        """Deduplicate and upsert user-confirmed parsed jobs into SQLite."""
        from ...sources.manual_ingest import build_manual_job

        if not req.jobs:
            raise HTTPException(status_code=400, detail="请至少勾选一条有效岗位再入库。")
        records: list[dict[str, Any]] = []
        for row in req.jobs:
            comp = str(row.get("company") or "").strip()
            title = str(row.get("title") or "").strip()
            if not comp or not title:
                continue
            cities_val = row.get("cities")
            if isinstance(cities_val, list):
                cities_arg: list[str] | str = [str(c).strip() for c in cities_val if str(c).strip()]
            else:
                cities_arg = str(cities_val or "")
            records.append(
                build_manual_job(
                    company=comp,
                    title=title,
                    jd_text=str(row.get("jd_text") or ""),
                    cities=cities_arg,
                    job_type=str(row.get("job_type") or "校招"),
                    url=str(row.get("url") or ""),
                    email=str(row.get("email") or ""),
                    deadline=str(row.get("deadline") or ""),
                    industry=str(row.get("industry") or ""),
                )
            )
        if not records:
            raise HTTPException(status_code=400, detail="所选岗位缺少公司名或岗位名称。")
        stats = db.upsert_jobs(records)
        dash_cache.clear()
        return {"status": "ok", "total": len(records), **stats}

    @router.get("/api/accounts/sources")
    def api_list_source_accounts() -> dict[str, Any]:
        from ...stage4.source_accounts import list_source_accounts

        return list_source_accounts(db, root=ctx.root)

    @router.post("/api/accounts/sources/sync")
    def api_sync_source_accounts(payload: dict[str, Any] | None = None) -> dict[str, Any]:
        from ...stage4.source_accounts import sync_source_accounts

        body = payload or {}
        platform = str(body.get("platform") or "").strip() or None
        try:
            return sync_source_accounts(db, platform=platform, root=ctx.root)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    @router.post("/api/accounts/sources/{platform}/open")
    def api_open_source_account(platform: str, target: str = "messages") -> dict[str, Any]:
        from ...stage4.source_accounts import open_source_account_page

        try:
            return open_source_account_page(platform, target=target, root=ctx.root)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    return router
