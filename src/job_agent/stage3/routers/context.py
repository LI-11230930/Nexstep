"""Shared runtime context and request schemas for Stage 3 workbench routers."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from pydantic import BaseModel, Field

from ...config import UserConfig
from ...db import Database


class DecisionRequest(BaseModel):
    decision: str = Field(..., pattern="^(approve|reject|later)$")
    reason: str = ""


class ApplicationStatusRequest(BaseModel):
    status: str = Field(..., min_length=1, max_length=32)
    notes: str | None = None


class ResumeImportRequest(BaseModel):
    filename: str = "resume.txt"
    content_text: str | None = None
    content_base64: str | None = None
    auto_sync_profile: bool = True


class ResumeBatchImportRequest(BaseModel):
    files: list[ResumeImportRequest] = Field(default_factory=list)
    auto_sync_profile: bool = True


class ScheduleUpdateRequest(BaseModel):
    enabled: bool = True
    send_time: str = "16:00"


class MarkNotificationsReadRequest(BaseModel):
    ids: list[int] | None = None


class CompanyVerifyRequest(BaseModel):
    company: str = Field(..., min_length=1, max_length=200)
    force: bool = False


class EmailSendRequest(BaseModel):
    to_email: str = ""
    subject: str = Field(..., min_length=1, max_length=200)
    body: str = Field(..., min_length=1, max_length=10000)
    test_mode: bool = True


class ParseJobsTextRequest(BaseModel):
    raw_text: str = Field(..., min_length=4, max_length=60000)
    mode: str = Field(default="split", pattern="^(auto|single|split)$")


class ImportParsedJobsRequest(BaseModel):
    jobs: list[dict[str, Any]] = Field(default_factory=list)


@dataclass
class WorkbenchContext:
    root: Path
    resolved_db: Path
    resolved_output: Path
    cfg: UserConfig
    db: Database
    dash_cache: dict[str, Any] = field(default_factory=dict)
    logo_cache_dir: Path = field(default_factory=lambda: Path("logo_cache"))
    logo_neg_cache: dict[str, float] = field(default_factory=dict)

    def resolve_item_logo_url(
        self,
        company: str,
        *,
        job_logo: str = "",
        cc_rec: dict[str, Any] | None = None,
        portal_url: str = "",
        cached_stems: set[str] | None = None,
    ) -> str:
        from ...company_logo import build_company_logo_api_url

        raw_logo = str(job_logo or (cc_rec.get("logo_url") if cc_rec else "") or "").strip()
        return build_company_logo_api_url(
            company,
            raw_logo_url=raw_logo,
            own_portal_url=portal_url,
            cached_stems=cached_stems,
        )
