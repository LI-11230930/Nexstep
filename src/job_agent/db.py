"""SQLite WAL-mode database initialization and repository layer."""

from __future__ import annotations

import json
import re
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any

from .sources.base import (
    canonicalize_company,
    canonicalize_title,
    compute_canonical_key,
    normalize_job_url,
    normalize_text,
)

SCHEMA_SQL = """
PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;

CREATE TABLE IF NOT EXISTS master_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version_tag TEXT NOT NULL UNIQUE,
    profile_json TEXT NOT NULL,
    qa_bank_json TEXT NOT NULL,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source TEXT NOT NULL,
    source_job_id TEXT NOT NULL DEFAULT '',
    company TEXT NOT NULL,
    title TEXT NOT NULL,
    cities_json TEXT NOT NULL DEFAULT '[]',
    job_type TEXT NOT NULL DEFAULT '未知',
    jd_text TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL DEFAULT '',
    apply_channel TEXT NOT NULL DEFAULT 'unknown',
    apply_target TEXT NOT NULL DEFAULT '',
    deadline TEXT NOT NULL DEFAULT '',
    industry TEXT NOT NULL DEFAULT '',
    company_logo_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active',
    dedup_hash TEXT NOT NULL UNIQUE,
    priority_rank INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_jobs_company ON jobs(company);
CREATE INDEX IF NOT EXISTS idx_jobs_status_source ON jobs(status, source);
CREATE INDEX IF NOT EXISTS idx_jobs_status_job_type ON jobs(status, job_type);
CREATE INDEX IF NOT EXISTS idx_jobs_status_id ON jobs(status, id DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_created_at ON jobs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_jobs_url ON jobs(url);

CREATE TABLE IF NOT EXISTS matches (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    master_version_id INTEGER NOT NULL REFERENCES master_versions(id),
    rule_pass INTEGER NOT NULL,
    score INTEGER NOT NULL DEFAULT 0,
    reasons_json TEXT NOT NULL DEFAULT '[]',
    gaps_json TEXT NOT NULL DEFAULT '[]',
    strategy_json TEXT NOT NULL DEFAULT '{}',
    model TEXT NOT NULL DEFAULT '',
    prompt_version TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS packages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    match_id INTEGER NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    master_version_id INTEGER NOT NULL REFERENCES master_versions(id),
    resume_pdf_path TEXT NOT NULL DEFAULT '',
    diff_md_path TEXT NOT NULL DEFAULT '',
    qa_json TEXT NOT NULL DEFAULT '{}',
    greeting TEXT NOT NULL DEFAULT '',
    retry_count INTEGER NOT NULL DEFAULT 0,
    factcheck_status TEXT NOT NULL DEFAULT 'blocked',
    factcheck_log TEXT NOT NULL DEFAULT '',
    is_manual INTEGER NOT NULL DEFAULT 0,
    deleted_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS decisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    package_id INTEGER NOT NULL REFERENCES packages(id) ON DELETE CASCADE,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    decision TEXT NOT NULL CHECK (decision IN ('approve', 'reject', 'later')),
    reason TEXT NOT NULL DEFAULT '',
    decided_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
    package_id INTEGER REFERENCES packages(id) ON DELETE SET NULL,
    channel TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('manual', 'assist', 'auto')),
    status TEXT NOT NULL DEFAULT '待提交',
    submitted_at TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    run_type TEXT NOT NULL,
    status TEXT NOT NULL,
    stats_json TEXT NOT NULL DEFAULT '{}',
    error_log TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL,
    finished_at TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS app_notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    level TEXT NOT NULL DEFAULT 'info',
    category TEXT NOT NULL DEFAULT 'daily_digest',
    action_tab TEXT NOT NULL DEFAULT 'detail',
    payload_json TEXT NOT NULL DEFAULT '{}',
    delivered_channels_json TEXT NOT NULL DEFAULT '[]',
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_app_notifications_unread ON app_notifications(is_read, id DESC);

CREATE TABLE IF NOT EXISTS company_verifications (
    company_key TEXT PRIMARY KEY,
    company_name TEXT NOT NULL,
    matched_company_name TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT '',
    reg_status TEXT NOT NULL DEFAULT '',
    risk_level TEXT NOT NULL DEFAULT 'unknown',
    risk_summary TEXT NOT NULL DEFAULT '',
    tags_json TEXT NOT NULL DEFAULT '[]',
    raw_json TEXT NOT NULL DEFAULT '{}',
    source_tools TEXT NOT NULL DEFAULT '',
    error_message TEXT NOT NULL DEFAULT '',
    logo_url TEXT NOT NULL DEFAULT '',
    checked_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_matches_job_id_id ON matches(job_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_matches_master_rule_score ON matches(master_version_id, rule_pass, score DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_packages_job_id_id ON packages(job_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_packages_match_id ON packages(match_id);
CREATE INDEX IF NOT EXISTS idx_decisions_package_id_id ON decisions(package_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_applications_package_id_id ON applications(package_id, id DESC);
"""


def utc_now_iso() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def normalize_job_type_filter(job_type: str | None) -> str:
    """Normalize track filter aliases ('秋招'/'校招' -> '校招', '实习' -> '实习', else 'all')."""
    raw = (job_type or "").strip()
    if raw in {"秋招", "校招", "校园"}:
        return "校招"
    if raw == "实习":
        return "实习"
    return "all"


class Database:
    """Thin, deterministic SQLite wrapper for Job-auto."""

    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)

    def _ensure_column(self, conn: sqlite3.Connection, table: str, column: str, ddl: str) -> None:
        cols = {str(r[1]) for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
        if column not in cols:
            conn.execute(f"ALTER TABLE {table} ADD COLUMN {column} {ddl}")

    def init_schema(self) -> None:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        with self.connect() as conn:
            conn.executescript(SCHEMA_SQL)
            self._ensure_column(conn, "jobs", "company_logo_url", "TEXT NOT NULL DEFAULT ''")
            self._ensure_column(conn, "company_verifications", "logo_url", "TEXT NOT NULL DEFAULT ''")
            self._ensure_column(conn, "packages", "is_manual", "INTEGER NOT NULL DEFAULT 0")
            self._ensure_column(conn, "packages", "deleted_at", "TEXT NOT NULL DEFAULT ''")

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, timeout=15.0)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON")
        conn.execute("PRAGMA busy_timeout = 15000")
        conn.execute("PRAGMA synchronous = NORMAL")
        conn.execute("PRAGMA temp_store = MEMORY")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def start_run(self, run_type: str) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                "INSERT INTO runs (run_type, status, started_at) VALUES (?, 'running', ?)",
                (run_type, utc_now_iso()),
            )
            return int(cur.lastrowid)

    def finish_run(
        self,
        run_id: int,
        *,
        status: str,
        stats: dict[str, Any],
        error_log: str = "",
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                UPDATE runs
                SET status = ?, stats_json = ?, error_log = ?, finished_at = ?
                WHERE id = ?
                """,
                (status, json.dumps(stats, ensure_ascii=False), error_log, utc_now_iso(), run_id),
            )

    @staticmethod
    def _lookup_canonical_record(
        by_canonical: dict[str, dict[str, Any]],
        *,
        company: str,
        title: str,
        job_type: str,
    ) -> dict[str, Any] | None:
        ckey = compute_canonical_key(company=company, title=title, job_type=job_type)
        if not ckey:
            return None
        if ckey in by_canonical:
            return by_canonical[ckey]
        comp = canonicalize_company(company)
        ttl = canonicalize_title(title)
        jtype = normalize_text(job_type)
        if jtype in {"校招", "实习"}:
            return by_canonical.get(f"{comp}|{ttl}|未知")
        if jtype == "未知":
            return by_canonical.get(f"{comp}|{ttl}|校招") or by_canonical.get(f"{comp}|{ttl}|实习")
        return None

    def upsert_jobs(self, jobs: list[dict[str, Any]]) -> dict[str, int]:
        """Insert new jobs or merge cities/upgrade apply_channel across exact and canonical duplicates."""
        if not jobs:
            return {"inserted": 0, "updated": 0, "skipped": 0}
        inserted = 0
        updated = 0
        skipped = 0
        now = utc_now_iso()

        with self.connect() as conn:
            by_hash: dict[str, dict[str, Any]] = {}
            by_canonical: dict[str, dict[str, Any]] = {}
            by_url: dict[str, dict[str, Any]] = {}
            for row in conn.execute(
                "SELECT id, dedup_hash, company, title, job_type, url, apply_target, cities_json, priority_rank, length(jd_text) AS jd_len, deadline, company_logo_url FROM jobs"
            ):
                rec = {
                    "id": int(row["id"]),
                    "company_canon": canonicalize_company(row["company"]),
                    "title": row["title"] or "",
                    "cities_json": row["cities_json"] or "[]",
                    "priority_rank": int(row["priority_rank"] or 0),
                    "jd_len": int(row["jd_len"] or 0),
                    "deadline": row["deadline"] or "",
                    "company_logo_url": row["company_logo_url"] or "",
                }
                by_hash[row["dedup_hash"]] = rec
                ckey = compute_canonical_key(
                    company=row["company"],
                    title=row["title"],
                    job_type=row["job_type"],
                )
                if ckey:
                    by_canonical.setdefault(ckey, rec)
                for raw_u in (row["apply_target"], row["url"]):
                    u_key = normalize_job_url(raw_u, require_specific=True)
                    if u_key:
                        by_url.setdefault(u_key, rec)

            for item in jobs:
                dedup_hash = item["dedup_hash"]
                comp_canon = canonicalize_company(item.get("company"))
                existing = by_hash.get(dedup_hash)
                if existing is None:
                    existing = self._lookup_canonical_record(
                        by_canonical,
                        company=item.get("company", ""),
                        title=item.get("title", ""),
                        job_type=item.get("job_type", "未知"),
                    )
                if existing is None:
                    for raw_u in (item.get("apply_target"), item.get("url")):
                        u_key = normalize_job_url(raw_u, require_specific=True)
                        if u_key and u_key in by_url:
                            cand = by_url[u_key]
                            if not comp_canon or not cand["company_canon"] or cand["company_canon"] == comp_canon:
                                existing = cand
                                break

                new_cities = list(dict.fromkeys(item.get("cities") or []))
                incoming_logo = str(item.get("company_logo_url") or "").strip()
                if existing is None:
                    cur = conn.execute(
                        """
                        INSERT INTO jobs (
                            source, source_job_id, company, title, cities_json, job_type,
                            jd_text, url, apply_channel, apply_target, deadline, industry,
                            company_logo_url, status, dedup_hash, priority_rank, created_at, updated_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            item["source"],
                            item.get("source_job_id", ""),
                            item["company"],
                            item["title"],
                            json.dumps(new_cities, ensure_ascii=False),
                            item.get("job_type", "未知"),
                            item.get("jd_text", ""),
                            item.get("url", ""),
                            item.get("apply_channel", "unknown"),
                            item.get("apply_target", ""),
                            item.get("deadline", ""),
                            item.get("industry", ""),
                            incoming_logo,
                            item.get("status", "active"),
                            dedup_hash,
                            int(item.get("priority_rank", 0)),
                            now,
                            now,
                        ),
                    )
                    rec = {
                        "id": int(cur.lastrowid),
                        "company_canon": comp_canon,
                        "title": item.get("title", ""),
                        "cities_json": json.dumps(new_cities, ensure_ascii=False),
                        "priority_rank": int(item.get("priority_rank", 0)),
                        "jd_len": len(item.get("jd_text", "")),
                        "deadline": item.get("deadline", ""),
                        "company_logo_url": incoming_logo,
                    }
                    by_hash[dedup_hash] = rec
                    ckey = compute_canonical_key(
                        company=item.get("company", ""),
                        title=item.get("title", ""),
                        job_type=item.get("job_type", "未知"),
                    )
                    if ckey:
                        by_canonical.setdefault(ckey, rec)
                    for raw_u in (item.get("apply_target"), item.get("url")):
                        u_key = normalize_job_url(raw_u, require_specific=True)
                        if u_key:
                            by_url.setdefault(u_key, rec)
                    inserted += 1
                    continue

                old_cities = json.loads(existing["cities_json"])
                merged_cities = list(dict.fromkeys([*old_cities, *new_cities]))
                new_rank = int(item.get("priority_rank", 0))
                should_upgrade_channel = new_rank > int(existing["priority_rank"])
                new_jd_len = len(item.get("jd_text", ""))
                has_richer_jd = new_jd_len > int(existing["jd_len"] or 0)
                new_deadline = item.get("deadline") or existing["deadline"] or ""
                old_title = str(existing.get("title") or "").strip()
                new_title = str(item.get("title") or "").strip()
                should_repair_title = False
                if new_title and old_title and len(new_title) > len(old_title):
                    # True when old_title is a strict subsequence of new_title (e.g. "务实习" -> "财务实习生")
                    it = iter(new_title)
                    should_repair_title = all(ch in it for ch in old_title if not ch.isspace())

                should_set_logo = bool(
                    incoming_logo and not str(existing.get("company_logo_url") or "").strip()
                )
                if (
                    merged_cities != old_cities
                    or should_upgrade_channel
                    or has_richer_jd
                    or should_repair_title
                    or should_set_logo
                    or (new_deadline != (existing["deadline"] or ""))
                ):
                    final_title = new_title if should_repair_title else old_title
                    if should_upgrade_channel:
                        conn.execute(
                            """
                            UPDATE jobs
                            SET title = ?, cities_json = ?, source = ?, source_job_id = ?, url = ?,
                                apply_channel = ?, apply_target = ?, priority_rank = ?,
                                jd_text = CASE WHEN length(?) > length(jd_text) THEN ? ELSE jd_text END,
                                company_logo_url = CASE WHEN company_logo_url = '' AND ? != '' THEN ? ELSE company_logo_url END,
                                deadline = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (
                                final_title,
                                json.dumps(merged_cities, ensure_ascii=False),
                                item["source"],
                                item.get("source_job_id", ""),
                                item.get("url", ""),
                                item.get("apply_channel", "unknown"),
                                item.get("apply_target", ""),
                                new_rank,
                                item.get("jd_text", ""),
                                item.get("jd_text", ""),
                                incoming_logo,
                                incoming_logo,
                                new_deadline,
                                now,
                                existing["id"],
                            ),
                        )
                        existing["priority_rank"] = new_rank
                    else:
                        conn.execute(
                            """
                            UPDATE jobs
                            SET title = ?, cities_json = ?,
                                jd_text = CASE WHEN length(?) > length(jd_text) THEN ? ELSE jd_text END,
                                company_logo_url = CASE WHEN company_logo_url = '' AND ? != '' THEN ? ELSE company_logo_url END,
                                deadline = ?, updated_at = ?
                            WHERE id = ?
                            """,
                            (
                                final_title,
                                json.dumps(merged_cities, ensure_ascii=False),
                                item.get("jd_text", ""),
                                item.get("jd_text", ""),
                                incoming_logo,
                                incoming_logo,
                                new_deadline,
                                now,
                                existing["id"],
                            ),
                        )
                    existing["title"] = final_title
                    existing["cities_json"] = json.dumps(merged_cities, ensure_ascii=False)
                    if has_richer_jd:
                        existing["jd_len"] = new_jd_len
                    if should_set_logo:
                        existing["company_logo_url"] = incoming_logo
                    existing["deadline"] = new_deadline
                    updated += 1
                else:
                    skipped += 1

        return {"inserted": inserted, "updated": updated, "skipped": skipped}

    def list_portal_urls(self, pattern: str, *, limit: int = 100) -> list[tuple[str, str]]:
        """Return distinct (company, url) pairs matching a URL pattern from active jobs."""
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT company, url FROM jobs
                WHERE status = 'active' AND url LIKE ?
                ORDER BY id DESC
                LIMIT ?
                """,
                (pattern, int(limit)),
            ).fetchall()
        return [(str(r["company"]), str(r["url"])) for r in rows]

    def count_jobs(self) -> int:
        with self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) AS cnt FROM jobs").fetchone()
            return int(row["cnt"])

    def upsert_master_version(
        self,
        *,
        version_tag: str,
        profile_json: str,
        qa_bank_json: str,
    ) -> int:
        now = utc_now_iso()
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT id FROM master_versions WHERE version_tag = ?",
                (version_tag,),
            ).fetchone()
            if existing is not None:
                conn.execute(
                    """
                    UPDATE master_versions
                    SET profile_json = ?, qa_bank_json = ?
                    WHERE id = ?
                    """,
                    (profile_json, qa_bank_json, existing["id"]),
                )
                return int(existing["id"])
            cur = conn.execute(
                """
                INSERT INTO master_versions (version_tag, profile_json, qa_bank_json, created_at)
                VALUES (?, ?, ?, ?)
                """,
                (version_tag, profile_json, qa_bank_json, now),
            )
            return int(cur.lastrowid)

    def get_latest_master_version(self, *, prefer_real: bool = True) -> dict[str, Any] | None:
        with self.connect() as conn:
            if prefer_real:
                real_row = conn.execute(
                    "SELECT * FROM master_versions WHERE version_tag != 'v1.0-demo' ORDER BY id DESC LIMIT 1"
                ).fetchone()
                if real_row is not None:
                    return dict(real_row)
            row = conn.execute(
                "SELECT * FROM master_versions ORDER BY id DESC LIMIT 1"
            ).fetchone()
            return dict(row) if row is not None else None

    def insert_match(
        self,
        *,
        job_id: int,
        master_version_id: int,
        rule_pass: bool,
        score: int,
        reasons: list[dict[str, Any]],
        gaps: list[str],
        strategy: dict[str, Any],
        model: str,
        prompt_version: str,
    ) -> int:
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO matches (
                    job_id, master_version_id, rule_pass, score,
                    reasons_json, gaps_json, strategy_json, model, prompt_version, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job_id,
                    master_version_id,
                    1 if rule_pass else 0,
                    score,
                    json.dumps(reasons, ensure_ascii=False),
                    json.dumps(gaps, ensure_ascii=False),
                    json.dumps(strategy, ensure_ascii=False),
                    model,
                    prompt_version,
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def insert_package(
        self,
        *,
        job_id: int,
        match_id: int,
        master_version_id: int,
        resume_pdf_path: str,
        diff_md_path: str,
        qa: dict[str, Any],
        greeting: str,
        retry_count: int,
        factcheck_status: str,
        factcheck_log: str = "",
        is_manual: bool = False,
    ) -> int:
        with self.connect() as conn:
            job_row = conn.execute(
                "SELECT company, title FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        existing = self.find_existing_package_location(
            job_id=job_id,
            company=str(job_row["company"] or "") if job_row else "",
            title=str(job_row["title"] or "") if job_row else "",
        )
        if existing is not None:
            return int(existing["package_id"])
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO packages (
                    job_id, match_id, master_version_id, resume_pdf_path, diff_md_path,
                    qa_json, greeting, retry_count, factcheck_status, factcheck_log, is_manual, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job_id,
                    match_id,
                    master_version_id,
                    resume_pdf_path,
                    diff_md_path,
                    json.dumps(qa, ensure_ascii=False),
                    greeting,
                    retry_count,
                    factcheck_status,
                    factcheck_log,
                    1 if is_manual else 0,
                    utc_now_iso(),
                ),
            )
            return int(cur.lastrowid)

    def get_matches_needing_packages(
        self,
        *,
        master_version_id: int,
        min_score: int,
        limit: int = 20,
    ) -> list[tuple[dict[str, Any], dict[str, Any]]]:
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT m.*, j.source AS j_source, j.company AS j_company, j.title AS j_title,
                       j.cities_json AS j_cities_json, j.job_type AS j_job_type,
                       j.jd_text AS j_jd_text, j.url AS j_url, j.apply_channel AS j_apply_channel
                FROM matches m
                JOIN jobs j ON j.id = m.job_id
                LEFT JOIN packages p ON p.match_id = m.id
                WHERE m.master_version_id = ?
                  AND m.rule_pass = 1
                  AND m.score >= ?
                  AND p.id IS NULL
                ORDER BY m.score DESC, m.id DESC
                LIMIT ?
                """,
                (master_version_id, min_score, limit),
            ).fetchall()
        results: list[tuple[dict[str, Any], dict[str, Any]]] = []
        for row in rows:
            d = dict(row)
            job_dict = {
                "id": d["job_id"],
                "source": d.pop("j_source"),
                "company": d.pop("j_company"),
                "title": d.pop("j_title"),
                "cities_json": d.pop("j_cities_json"),
                "job_type": d.pop("j_job_type"),
                "jd_text": d.pop("j_jd_text"),
                "url": d.pop("j_url"),
                "apply_channel": d.pop("j_apply_channel"),
            }
            results.append((job_dict, d))
        return results

    def list_packages_for_review(
        self,
        *,
        decision_filter: str = "all",
        job_type_filter: str = "all",
        min_score: int = 0,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        """List generated packages with job, match, latest decision, and application status."""
        norm_type = normalize_job_type_filter(job_type_filter)
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT p.id AS package_id,
                       p.job_id,
                       p.match_id,
                       p.resume_pdf_path,
                       p.diff_md_path,
                       p.qa_json,
                       p.greeting,
                       p.retry_count,
                       p.factcheck_status,
                       COALESCE(p.is_manual, 0) AS is_manual,
                       p.created_at AS package_created_at,
                       m.score,
                       m.reasons_json,
                       m.gaps_json,
                       m.strategy_json,
                       m.model,
                       j.source,
                       j.company,
                       j.title,
                       j.cities_json,
                       j.job_type,
                       j.deadline,
                       j.url,
                       j.apply_channel,
                       j.apply_target,
                       j.company_logo_url,
                       j.status AS job_status,
                       j.jd_text,
                       COALESCE(
                           (SELECT d.decision FROM decisions d
                            WHERE d.package_id = p.id
                            ORDER BY d.id DESC LIMIT 1),
                           'pending'
                       ) AS decision,
                       COALESCE(
                           (SELECT d.reason FROM decisions d
                            WHERE d.package_id = p.id
                            ORDER BY d.id DESC LIMIT 1),
                           ''
                       ) AS decision_reason,
                       COALESCE(
                           (SELECT a.status FROM applications a
                            WHERE a.package_id = p.id
                            ORDER BY a.id DESC LIMIT 1),
                           ''
                       ) AS application_status
                FROM packages p
                JOIN matches m ON m.id = p.match_id
                JOIN jobs j ON j.id = p.job_id
                WHERE COALESCE(p.deleted_at, '') = ''
                  AND (m.score >= ? OR COALESCE(p.is_manual, 0) = 1)
                ORDER BY m.score DESC, p.id DESC
                LIMIT ?
                """,
                (
                    min_score,
                    limit * 5 if (decision_filter != "all" or norm_type != "all") else limit,
                ),
            ).fetchall()

        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            if item.get("job_status") == "restricted_campus" and item["decision"] == "pending":
                continue
            if decision_filter != "all" and item["decision"] != decision_filter:
                continue
            if norm_type != "all" and item.get("job_type") != norm_type:
                continue
            for col in ("cities_json", "reasons_json", "gaps_json", "strategy_json", "qa_json"):
                key = col.removesuffix("_json")
                try:
                    item[key] = json.loads(item.get(col) or ("{}" if col in ("strategy_json", "qa_json") else "[]"))
                except json.JSONDecodeError:
                    item[key] = {} if col in ("strategy_json", "qa_json") else []
            out.append(item)
            if len(out) >= limit:
                break
        return out

    def trash_package(self, package_id: int) -> dict[str, Any]:
        """Soft-delete a review package into Trash and remove its application queue entries."""
        now = utc_now_iso()
        with self.connect() as conn:
            row = conn.execute(
                "SELECT id, job_id FROM packages WHERE id = ?",
                (package_id,),
            ).fetchone()
            if row is None:
                raise LookupError(f"Package {package_id} not found")
            conn.execute(
                "UPDATE packages SET deleted_at = ? WHERE id = ?",
                (now, package_id),
            )
            cur = conn.execute(
                "DELETE FROM applications WHERE package_id = ?",
                (package_id,),
            )
            removed_apps = int(cur.rowcount or 0)
        return {
            "package_id": package_id,
            "job_id": int(row["job_id"]),
            "deleted_at": now,
            "removed_applications": removed_apps,
        }

    def restore_package(self, package_id: int) -> dict[str, Any]:
        """Restore a soft-deleted package from Trash back to Review."""
        with self.connect() as conn:
            row = conn.execute(
                "SELECT id, job_id FROM packages WHERE id = ?",
                (package_id,),
            ).fetchone()
            if row is None:
                raise LookupError(f"Package {package_id} not found")
            conn.execute(
                "UPDATE packages SET deleted_at = '' WHERE id = ?",
                (package_id,),
            )
        return {"package_id": package_id, "job_id": int(row["job_id"]), "restored": True}

    def permanently_delete_package(self, package_id: int) -> dict[str, Any]:
        """Permanently delete a package from Trash."""
        with self.connect() as conn:
            cur = conn.execute("DELETE FROM packages WHERE id = ?", (package_id,))
            if not cur.rowcount:
                raise LookupError(f"Package {package_id} not found")
        return {"package_id": package_id, "deleted": True}

    def empty_trashed_packages(self) -> dict[str, Any]:
        """Permanently delete all trashed packages."""
        with self.connect() as conn:
            cur = conn.execute("DELETE FROM packages WHERE COALESCE(deleted_at, '') != ''")
            count = int(cur.rowcount or 0)
        return {"deleted_count": count}

    def list_trashed_packages(self, *, limit: int = 200) -> list[dict[str, Any]]:
        """List soft-deleted packages currently in Trash."""
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT p.id AS package_id,
                       p.job_id,
                       COALESCE(p.is_manual, 0) AS is_manual,
                       p.deleted_at,
                       p.created_at AS package_created_at,
                       m.score,
                       j.source,
                       j.company,
                       j.title,
                       j.cities_json,
                       j.job_type,
                       j.url,
                       COALESCE(
                           (SELECT d.decision FROM decisions d
                            WHERE d.package_id = p.id
                            ORDER BY d.id DESC LIMIT 1),
                           'pending'
                       ) AS decision
                FROM packages p
                JOIN matches m ON m.id = p.match_id
                JOIN jobs j ON j.id = p.job_id
                WHERE COALESCE(p.deleted_at, '') != ''
                ORDER BY p.deleted_at DESC, p.id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            try:
                item["cities"] = json.loads(item.get("cities_json") or "[]")
            except json.JSONDecodeError:
                item["cities"] = []
            out.append(item)
        return out

    def find_existing_package_location(
        self,
        *,
        job_id: int,
        company: str = "",
        title: str = "",
    ) -> dict[str, Any] | None:
        """Find whether a job (by job_id or normalized company+title) already exists in review, queue, or trash."""
        norm_c = (company or "").strip().lower()
        norm_t = (title or "").strip().lower()
        with self.connect() as conn:
            if norm_c and norm_t:
                rows = conn.execute(
                    """
                    SELECT p.id AS package_id,
                           p.job_id,
                           COALESCE(p.deleted_at, '') AS deleted_at,
                           j.company,
                           j.title,
                           COALESCE(
                               (SELECT d.decision FROM decisions d
                                WHERE d.package_id = p.id
                                ORDER BY d.id DESC LIMIT 1),
                               'pending'
                           ) AS decision,
                           (SELECT COUNT(*) FROM applications a
                            WHERE a.package_id = p.id OR a.job_id = p.job_id) AS app_count
                    FROM packages p
                    JOIN jobs j ON j.id = p.job_id
                    WHERE p.job_id = ?
                       OR (lower(trim(j.company)) = ? AND lower(trim(j.title)) = ?)
                    ORDER BY (CASE WHEN COALESCE(p.deleted_at, '') = '' THEN 1 ELSE 0 END) DESC,
                             app_count DESC,
                             p.id DESC
                    LIMIT 1
                    """,
                    (int(job_id), norm_c, norm_t),
                ).fetchall()
            else:
                rows = conn.execute(
                    """
                    SELECT p.id AS package_id,
                           p.job_id,
                           COALESCE(p.deleted_at, '') AS deleted_at,
                           j.company,
                           j.title,
                           COALESCE(
                               (SELECT d.decision FROM decisions d
                                WHERE d.package_id = p.id
                                ORDER BY d.id DESC LIMIT 1),
                               'pending'
                           ) AS decision,
                           (SELECT COUNT(*) FROM applications a
                            WHERE a.package_id = p.id OR a.job_id = p.job_id) AS app_count
                    FROM packages p
                    JOIN jobs j ON j.id = p.job_id
                    WHERE p.job_id = ?
                    ORDER BY (CASE WHEN COALESCE(p.deleted_at, '') = '' THEN 1 ELSE 0 END) DESC,
                             app_count DESC,
                             p.id DESC
                    LIMIT 1
                    """,
                    (int(job_id),),
                ).fetchall()
        if not rows:
            return None
        row = dict(rows[0])
        if str(row.get("deleted_at") or "").strip():
            loc, label = "trash", "垃圾箱"
        elif int(row.get("app_count") or 0) > 0 or str(row.get("decision") or "") == "approve":
            loc, label = "queue", "投递"
        else:
            loc, label = "review", "审阅"
        return {
            "package_id": int(row["package_id"]),
            "job_id": int(row["job_id"]),
            "company": str(row.get("company") or ""),
            "title": str(row.get("title") or ""),
            "decision": str(row.get("decision") or "pending"),
            "location": loc,
            "location_label": label,
        }

    def deduplicate_packages_and_applications(self) -> dict[str, int]:
        """Permanently delete duplicate packages/applications so each job appears at most once across review/queue/trash."""
        removed_pkgs = 0
        removed_apps = 0
        with self.connect() as conn:
            rows = conn.execute(
                """
                SELECT p.id AS package_id,
                       p.job_id,
                       COALESCE(p.deleted_at, '') AS deleted_at,
                       lower(trim(j.company)) AS norm_company,
                       lower(trim(j.title)) AS norm_title,
                       COALESCE(
                           (SELECT d.decision FROM decisions d
                            WHERE d.package_id = p.id
                            ORDER BY d.id DESC LIMIT 1),
                           'pending'
                       ) AS decision,
                       (SELECT COUNT(*) FROM applications a WHERE a.package_id = p.id) AS app_count
                FROM packages p
                JOIN jobs j ON j.id = p.job_id
                ORDER BY p.id DESC
                """
            ).fetchall()

            def _priority(r: sqlite3.Row) -> tuple[int, int, int, int]:
                in_queue = 1 if (int(r["app_count"] or 0) > 0 or r["decision"] == "approve") else 0
                not_trashed = 1 if not str(r["deleted_at"] or "").strip() else 0
                has_decision = 1 if r["decision"] != "pending" else 0
                return (not_trashed, in_queue, has_decision, int(r["package_id"]))

            groups_by_key: dict[tuple[str, str], list[sqlite3.Row]] = {}
            for r in rows:
                key = (
                    (str(r["norm_company"] or ""), str(r["norm_title"] or ""))
                    if (r["norm_company"] and r["norm_title"])
                    else (f"job:{r['job_id']}", "")
                )
                groups_by_key.setdefault(key, []).append(r)

            for group in groups_by_key.values():
                if len(group) <= 1:
                    continue
                group.sort(key=_priority, reverse=True)
                keep = group[0]
                keep_id = int(keep["package_id"])
                for dup in group[1:]:
                    dup_id = int(dup["package_id"])
                    # Re-point any application on dup to keep if keep doesn't already have one, else delete dup app
                    dup_apps = conn.execute(
                        "SELECT id FROM applications WHERE package_id = ?",
                        (dup_id,),
                    ).fetchall()
                    if dup_apps:
                        has_keep_app = conn.execute(
                            "SELECT id FROM applications WHERE package_id = ? OR job_id = ? LIMIT 1",
                            (keep_id, int(keep["job_id"])),
                        ).fetchone()
                        if has_keep_app is None:
                            conn.execute(
                                "UPDATE applications SET package_id = ?, job_id = ? WHERE id = ?",
                                (keep_id, int(keep["job_id"]), int(dup_apps[0]["id"])),
                            )
                            for extra_app in dup_apps[1:]:
                                conn.execute("DELETE FROM applications WHERE id = ?", (int(extra_app["id"]),))
                                removed_apps += 1
                        else:
                            for extra_app in dup_apps:
                                conn.execute("DELETE FROM applications WHERE id = ?", (int(extra_app["id"]),))
                                removed_apps += 1
                    conn.execute("DELETE FROM packages WHERE id = ?", (dup_id,))
                    removed_pkgs += 1

            # Also deduplicate applications by job_id (keep latest/most advanced)
            dup_app_jobs = conn.execute(
                "SELECT job_id FROM applications GROUP BY job_id HAVING COUNT(*) > 1"
            ).fetchall()
            for (jid,) in dup_app_jobs:
                app_rows = conn.execute(
                    "SELECT id FROM applications WHERE job_id = ? ORDER BY id DESC",
                    (int(jid),),
                ).fetchall()
                for extra in app_rows[1:]:
                    conn.execute("DELETE FROM applications WHERE id = ?", (int(extra["id"]),))
                    removed_apps += 1

        return {"removed_packages": removed_pkgs, "removed_applications": removed_apps}

    def get_package_detail(self, package_id: int) -> dict[str, Any] | None:
        """Fetch full package details including diff.md text if present on disk."""
        with self.connect() as conn:
            row = conn.execute(
                """
                SELECT p.id AS package_id,
                       p.job_id,
                       p.match_id,
                       p.resume_pdf_path,
                       p.diff_md_path,
                       p.qa_json,
                       p.greeting,
                       p.retry_count,
                       p.factcheck_status,
                       COALESCE(p.is_manual, 0) AS is_manual,
                       p.created_at AS package_created_at,
                       m.score,
                       m.reasons_json,
                       m.gaps_json,
                       m.strategy_json,
                       m.model,
                       j.source,
                       j.company,
                       j.title,
                       j.cities_json,
                       j.job_type,
                       j.deadline,
                       j.url,
                       j.apply_channel,
                       j.apply_target,
                       j.company_logo_url,
                       j.status AS job_status,
                       j.jd_text,
                       COALESCE(
                           (SELECT d.decision FROM decisions d
                            WHERE d.package_id = p.id
                            ORDER BY d.id DESC LIMIT 1),
                           'pending'
                       ) AS decision,
                       COALESCE(
                           (SELECT d.reason FROM decisions d
                            WHERE d.package_id = p.id
                            ORDER BY d.id DESC LIMIT 1),
                           ''
                       ) AS decision_reason,
                       COALESCE(
                           (SELECT a.status FROM applications a
                            WHERE a.package_id = p.id
                            ORDER BY a.id DESC LIMIT 1),
                           ''
                       ) AS application_status
                FROM packages p
                JOIN matches m ON m.id = p.match_id
                JOIN jobs j ON j.id = p.job_id
                WHERE p.id = ?
                LIMIT 1
                """,
                (int(package_id),),
            ).fetchone()
        if row is None:
            return None
        item = dict(row)
        for col in ("cities_json", "reasons_json", "gaps_json", "strategy_json", "qa_json"):
            key = col.removesuffix("_json")
            try:
                item[key] = json.loads(item.get(col) or ("{}" if col in ("strategy_json", "qa_json") else "[]"))
            except json.JSONDecodeError:
                item[key] = {} if col in ("strategy_json", "qa_json") else []
        diff_text = ""
        diff_p = Path(item.get("diff_md_path") or "")
        if diff_p.is_file():
            diff_text = diff_p.read_text(encoding="utf-8", errors="replace")
        item["diff_md_text"] = diff_text
        pdf_p = Path(item.get("resume_pdf_path") or "")
        item["pdf_exists"] = pdf_p.is_file()
        return item

    def record_decision(
        self,
        *,
        package_id: int,
        decision: str,
        reason: str = "",
        default_mode: str = "assist",
    ) -> dict[str, Any]:
        """Record human decision ('approve'|'reject'|'later') and enqueue approved jobs."""
        if decision not in {"approve", "reject", "later"}:
            raise ValueError(f"Invalid decision: {decision}")
        now = utc_now_iso()
        with self.connect() as conn:
            pkg = conn.execute(
                """
                SELECT p.id, p.job_id, j.apply_channel
                FROM packages p
                JOIN jobs j ON j.id = p.job_id
                WHERE p.id = ?
                """,
                (package_id,),
            ).fetchone()
            if pkg is None:
                raise LookupError(f"Package not found: {package_id}")

            cur = conn.execute(
                """
                INSERT INTO decisions (package_id, job_id, decision, reason, decided_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (package_id, int(pkg["job_id"]), decision, reason, now),
            )
            decision_id = int(cur.lastrowid)
            application_id = None
            if decision == "approve":
                existing_app = conn.execute(
                    "SELECT id FROM applications WHERE package_id = ? ORDER BY id DESC LIMIT 1",
                    (package_id,),
                ).fetchone()
                if existing_app is not None:
                    application_id = int(existing_app["id"])
                else:
                    mode = default_mode if default_mode in {"manual", "assist", "auto"} else "assist"
                    app_cur = conn.execute(
                        """
                        INSERT INTO applications (
                            job_id, package_id, channel, mode, status, submitted_at, notes, updated_at
                        ) VALUES (?, ?, ?, ?, '待提交', '', ?, ?)
                        """,
                        (
                            int(pkg["job_id"]),
                            package_id,
                            str(pkg["apply_channel"] or "unknown"),
                            mode,
                            reason,
                            now,
                        ),
                    )
                    application_id = int(app_cur.lastrowid)
        return {
            "decision_id": decision_id,
            "package_id": package_id,
            "job_id": int(pkg["job_id"]),
            "decision": decision,
            "application_id": application_id,
        }

    def undo_decision(self, package_id: int) -> dict[str, Any]:
        """Undo the most recent human decision for package_id without deleting submitted applications."""
        with self.connect() as conn:
            latest = conn.execute(
                """
                SELECT id, job_id, decision
                FROM decisions
                WHERE package_id = ?
                ORDER BY id DESC
                LIMIT 1
                """,
                (package_id,),
            ).fetchone()
            if latest is None:
                return {"status": "noop", "package_id": package_id, "undone_decision": None}

            conn.execute("DELETE FROM decisions WHERE id = ?", (int(latest["id"]),))
            removed_draft_app = False
            if str(latest["decision"]) == "approve":
                app_row = conn.execute(
                    """
                    SELECT id, status FROM applications
                    WHERE package_id = ?
                    ORDER BY id DESC LIMIT 1
                    """,
                    (package_id,),
                ).fetchone()
                if app_row is not None and str(app_row["status"] or "") == "待提交":
                    conn.execute("DELETE FROM applications WHERE id = ?", (int(app_row["id"]),))
                    removed_draft_app = True

        return {
            "status": "ok",
            "package_id": package_id,
            "job_id": int(latest["job_id"]),
            "undone_decision": str(latest["decision"]),
            "removed_draft_application": removed_draft_app,
        }

    def list_applications(
        self,
        *,
        status: str | None = None,
        job_type: str | None = None,
        limit: int = 200,
    ) -> list[dict[str, Any]]:
        """List Stage 3/4 delivery queue rows joined with job and package paths."""
        sql = """
            SELECT a.*, j.company, j.title, j.cities_json, j.job_type, j.url, j.source,
                   j.apply_channel, j.apply_target, j.company_logo_url, j.deadline, j.jd_text,
                   p.resume_pdf_path, p.greeting, p.qa_json, m.score
            FROM applications a
            JOIN jobs j ON j.id = a.job_id
            LEFT JOIN packages p ON p.id = a.package_id
            LEFT JOIN matches m ON m.id = p.match_id
        """
        clauses: list[str] = []
        params: list[Any] = []
        if status:
            clauses.append("a.status = ?")
            params.append(status)
        norm_type = normalize_job_type_filter(job_type)
        if norm_type != "all":
            clauses.append("j.job_type = ?")
            params.append(norm_type)
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY a.id DESC LIMIT ?"
        params.append(limit)
        with self.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            try:
                item["cities"] = json.loads(item.get("cities_json") or "[]")
            except json.JSONDecodeError:
                item["cities"] = []
            try:
                qa_raw = json.loads(item.get("qa_json") or "{}")
                item["qa"] = qa_raw if isinstance(qa_raw, dict) else {}
            except json.JSONDecodeError:
                item["qa"] = {}
            out.append(item)
        return out

    def enrich_job_delivery_details(
        self,
        *,
        job_id: int,
        jd_text: str | None = None,
        apply_channel: str | None = None,
        apply_target: str | None = None,
    ) -> None:
        """Persist enriched JD details or upgraded apply target onto jobs row."""
        now = utc_now_iso()
        updates: list[str] = ["updated_at = ?"]
        params: list[Any] = [now]
        if jd_text is not None:
            updates.append("jd_text = ?")
            params.append(jd_text)
        if apply_channel:
            updates.append("apply_channel = ?")
            params.append(apply_channel)
        if apply_target:
            updates.append("apply_target = ?")
            params.append(apply_target)
        params.append(job_id)
        with self.connect() as conn:
            conn.execute(
                f"UPDATE jobs SET {', '.join(updates)} WHERE id = ?",
                params,
            )

    def update_application_status(
        self,
        *,
        application_id: int,
        status: str,
        notes: str | None = None,
    ) -> dict[str, Any]:
        """Update submission tracking status and record timestamp when submitted."""
        now = utc_now_iso()
        submitted_at = now if status == "已投递" else ""
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT id, submitted_at, notes FROM applications WHERE id = ?",
                (application_id,),
            ).fetchone()
            if existing is None:
                raise LookupError(f"Application not found: {application_id}")
            keep_submitted = existing["submitted_at"] or submitted_at
            keep_notes = existing["notes"] if notes is None else notes
            conn.execute(
                """
                UPDATE applications
                SET status = ?, notes = ?, submitted_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (status, keep_notes, keep_submitted, now, application_id),
            )
        return {
            "application_id": application_id,
            "status": status,
            "notes": keep_notes,
            "updated_at": now,
        }

    def add_notification(
        self,
        *,
        title: str,
        body: str,
        level: str = "info",
        category: str = "daily_digest",
        action_tab: str = "detail",
        payload: dict[str, Any] | None = None,
        delivered_channels: list[str] | None = None,
    ) -> int:
        """Persist an in-app / desktop notification event for the standalone App inbox."""
        now = utc_now_iso()
        with self.connect() as conn:
            cur = conn.execute(
                """
                INSERT INTO app_notifications (
                    title, body, level, category, action_tab,
                    payload_json, delivered_channels_json, is_read, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
                """,
                (
                    title.strip()[:200],
                    body.strip()[:2000],
                    level.strip() or "info",
                    category.strip() or "daily_digest",
                    action_tab.strip() or "detail",
                    json.dumps(payload or {}, ensure_ascii=False),
                    json.dumps(delivered_channels or [], ensure_ascii=False),
                    now,
                ),
            )
            assert cur.lastrowid is not None
            return int(cur.lastrowid)

    def update_notification_channels(self, notification_id: int, channels: list[str]) -> None:
        with self.connect() as conn:
            conn.execute(
                "UPDATE app_notifications SET delivered_channels_json = ? WHERE id = ?",
                (json.dumps(channels, ensure_ascii=False), notification_id),
            )

    def count_unread_notifications(self) -> int:
        with self.connect() as conn:
            row = conn.execute("SELECT COUNT(*) FROM app_notifications WHERE is_read = 0").fetchone()
            return int(row[0]) if row else 0

    def list_notifications(
        self,
        *,
        unread_only: bool = False,
        limit: int = 50,
    ) -> list[dict[str, Any]]:
        where = "WHERE is_read = 0" if unread_only else ""
        with self.connect() as conn:
            rows = conn.execute(
                f"""
                SELECT id, title, body, level, category, action_tab,
                       payload_json, delivered_channels_json, is_read, created_at
                FROM app_notifications
                {where}
                ORDER BY id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        out: list[dict[str, Any]] = []
        for r in rows:
            item = dict(r)
            try:
                item["payload"] = json.loads(item.pop("payload_json", "{}") or "{}")
            except json.JSONDecodeError:
                item["payload"] = {}
            try:
                item["delivered_channels"] = json.loads(item.pop("delivered_channels_json", "[]") or "[]")
            except json.JSONDecodeError:
                item["delivered_channels"] = []
            item["is_read"] = bool(item.get("is_read"))
            out.append(item)
        return out

    def mark_notifications_read(self, notification_ids: list[int] | None = None) -> int:
        with self.connect() as conn:
            if notification_ids:
                clean_ids = [int(x) for x in notification_ids]
                placeholders = ",".join("?" for _ in clean_ids)
                cur = conn.execute(
                    f"UPDATE app_notifications SET is_read = 1 WHERE id IN ({placeholders}) AND is_read = 0",
                    clean_ids,
                )
            else:
                cur = conn.execute("UPDATE app_notifications SET is_read = 1 WHERE is_read = 0")
            return int(cur.rowcount or 0)

    def _ensure_company_verifications_table(self, conn: sqlite3.Connection) -> None:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS company_verifications (
                company_key TEXT PRIMARY KEY,
                company_name TEXT NOT NULL,
                matched_company_name TEXT NOT NULL DEFAULT '',
                provider TEXT NOT NULL DEFAULT '',
                reg_status TEXT NOT NULL DEFAULT '',
                risk_level TEXT NOT NULL DEFAULT 'unknown',
                risk_summary TEXT NOT NULL DEFAULT '',
                tags_json TEXT NOT NULL DEFAULT '[]',
                raw_json TEXT NOT NULL DEFAULT '{}',
                source_tools TEXT NOT NULL DEFAULT '',
                error_message TEXT NOT NULL DEFAULT '',
                logo_url TEXT NOT NULL DEFAULT '',
                checked_at TEXT NOT NULL
            )
            """
        )
        self._ensure_column(conn, "company_verifications", "logo_url", "TEXT NOT NULL DEFAULT ''")

    def upsert_company_verification(self, record: dict[str, Any]) -> None:
        """Persist or refresh one enterprise background verification cache entry."""
        now = str(record.get("checked_at") or utc_now_iso())
        with self.connect() as conn:
            self._ensure_company_verifications_table(conn)
            conn.execute(
                """
                INSERT INTO company_verifications (
                    company_key, company_name, matched_company_name, provider,
                    reg_status, risk_level, risk_summary, tags_json, raw_json,
                    source_tools, error_message, logo_url, checked_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(company_key) DO UPDATE SET
                    company_name = excluded.company_name,
                    matched_company_name = excluded.matched_company_name,
                    provider = excluded.provider,
                    reg_status = excluded.reg_status,
                    risk_level = excluded.risk_level,
                    risk_summary = excluded.risk_summary,
                    tags_json = excluded.tags_json,
                    raw_json = excluded.raw_json,
                    source_tools = excluded.source_tools,
                    error_message = excluded.error_message,
                    logo_url = CASE
                        WHEN excluded.logo_url != '' THEN excluded.logo_url
                        ELSE company_verifications.logo_url
                    END,
                    checked_at = excluded.checked_at
                """,
                (
                    str(record.get("company_key") or "").strip(),
                    str(record.get("company_name") or "").strip(),
                    str(record.get("matched_company_name") or "").strip(),
                    str(record.get("provider") or "").strip(),
                    str(record.get("reg_status") or "").strip(),
                    str(record.get("risk_level") or "unknown").strip(),
                    str(record.get("risk_summary") or "").strip(),
                    json.dumps(record.get("tags") or [], ensure_ascii=False),
                    json.dumps(record.get("raw") or {}, ensure_ascii=False),
                    str(record.get("source_tools") or "").strip(),
                    str(record.get("error_message") or "").strip(),
                    str(record.get("logo_url") or "").strip(),
                    now,
                ),
            )

    def upsert_company_verifications_batch(self, records: list[dict[str, Any]]) -> int:
        """Persist or refresh multiple company verification cache entries in one transaction."""
        if not records:
            return 0
        default_now = utc_now_iso()
        params = [
            (
                str(record.get("company_key") or "").strip(),
                str(record.get("company_name") or "").strip(),
                str(record.get("matched_company_name") or "").strip(),
                str(record.get("provider") or "").strip(),
                str(record.get("reg_status") or "").strip(),
                str(record.get("risk_level") or "unknown").strip(),
                str(record.get("risk_summary") or "").strip(),
                json.dumps(record.get("tags") or [], ensure_ascii=False),
                json.dumps(record.get("raw") or {}, ensure_ascii=False),
                str(record.get("source_tools") or "").strip(),
                str(record.get("error_message") or "").strip(),
                str(record.get("logo_url") or "").strip(),
                str(record.get("checked_at") or default_now),
            )
            for record in records
        ]
        with self.connect() as conn:
            self._ensure_company_verifications_table(conn)
            conn.executemany(
                """
                INSERT INTO company_verifications (
                    company_key, company_name, matched_company_name, provider,
                    reg_status, risk_level, risk_summary, tags_json, raw_json,
                    source_tools, error_message, logo_url, checked_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(company_key) DO UPDATE SET
                    company_name = excluded.company_name,
                    matched_company_name = excluded.matched_company_name,
                    provider = excluded.provider,
                    reg_status = excluded.reg_status,
                    risk_level = excluded.risk_level,
                    risk_summary = excluded.risk_summary,
                    tags_json = excluded.tags_json,
                    raw_json = excluded.raw_json,
                    source_tools = excluded.source_tools,
                    error_message = excluded.error_message,
                    logo_url = CASE
                        WHEN excluded.logo_url != '' THEN excluded.logo_url
                        ELSE company_verifications.logo_url
                    END,
                    checked_at = excluded.checked_at
                """,
                params,
            )
        return len(records)

    def resolve_company_logo_candidates(self, company_name: str, company_key: str) -> dict[str, list[str]]:
        """Collect candidate logo URLs and portal URLs for a company from verifications and jobs."""
        logo_urls: list[str] = []
        portal_urls: list[str] = []
        seen_logos: set[str] = set()
        seen_portals: set[str] = set()
        with self.connect() as conn:
            self._ensure_company_verifications_table(conn)
            if company_key:
                vrow = conn.execute(
                    "SELECT logo_url FROM company_verifications WHERE company_key = ?",
                    (company_key,),
                ).fetchone()
                if vrow is not None:
                    v_logo = str(vrow["logo_url"] or "").strip()
                    if v_logo and v_logo not in seen_logos:
                        seen_logos.add(v_logo)
                        logo_urls.append(v_logo)
            if company_name:
                jrows = conn.execute(
                    """
                    SELECT company_logo_url, apply_target, url
                    FROM jobs
                    WHERE company = ?
                    ORDER BY id DESC
                    LIMIT 10
                    """,
                    (company_name,),
                ).fetchall()
                for jr in jrows:
                    j_logo = str(jr["company_logo_url"] or "").strip()
                    if j_logo and j_logo not in seen_logos:
                        seen_logos.add(j_logo)
                        logo_urls.append(j_logo)
                    for p_col in ("apply_target", "url"):
                        p_url = str(jr[p_col] or "").strip()
                        if p_url and p_url not in seen_portals:
                            seen_portals.add(p_url)
                            portal_urls.append(p_url)
        return {"logo_urls": logo_urls, "portal_urls": portal_urls}

    def get_company_verification(self, company_key: str) -> dict[str, Any] | None:
        with self.connect() as conn:
            self._ensure_company_verifications_table(conn)
            row = conn.execute(
                "SELECT * FROM company_verifications WHERE company_key = ?",
                (company_key,),
            ).fetchone()
        if row is None:
            return None
        return self._decode_company_row(dict(row))

    def list_company_verifications_map(self) -> dict[str, dict[str, Any]]:
        with self.connect() as conn:
            self._ensure_company_verifications_table(conn)
            rows = conn.execute("SELECT * FROM company_verifications").fetchall()
        return {
            str(r["company_key"]): self._decode_company_row(dict(r))
            for r in rows
        }

    def _decode_company_row(self, item: dict[str, Any]) -> dict[str, Any]:
        try:
            item["tags"] = json.loads(item.pop("tags_json", "[]") or "[]")
        except json.JSONDecodeError:
            item["tags"] = []
        try:
            item["raw"] = json.loads(item.pop("raw_json", "{}") or "{}")
        except json.JSONDecodeError:
            item["raw"] = {}
        return item

    def archive_expired_jobs(self, *, today: date | None = None) -> dict[str, int]:
        """Mark active jobs whose parsed deadline date is strictly before today as expired."""
        ref_day = today or datetime.now().date()
        now = utc_now_iso()
        expired_ids: list[int] = []

        with self.connect() as conn:
            rows = conn.execute(
                "SELECT id, deadline FROM jobs WHERE status = 'active' AND deadline != ''"
            ).fetchall()
            for row in rows:
                text = str(row["deadline"] or "").strip()
                if not text or any(tok in text for tok in ("长期", "招满", "不限", "持续", "3000", "2099")):
                    continue
                m = re.search(r"(20\d{2})[-/.年](\d{1,2})[-/.月](\d{1,2})日?", text)
                if not m:
                    continue
                try:
                    dl_date = date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
                except ValueError:
                    continue
                if dl_date < ref_day:
                    expired_ids.append(int(row["id"]))

            if expired_ids:
                conn.executemany(
                    "UPDATE jobs SET status = 'expired', updated_at = ? WHERE id = ?",
                    [(now, jid) for jid in expired_ids],
                )

        return {"checked": len(rows), "archived": len(expired_ids)}
