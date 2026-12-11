"""Localhost CORS, Origin/CSRF guard, and optional session token middleware."""

from __future__ import annotations

import hmac
import html
import os
import re

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

LOCAL_ORIGIN_REGEX = r"^(https?://(127\.0\.0\.1|localhost)(:\d+)?|(?:chrome-extension|extension)://[a-z]{32})$"
_LOCAL_ORIGIN_RE = re.compile(LOCAL_ORIGIN_REGEX)
_MUTATING_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def get_active_api_token() -> str:
    return os.environ.get("JOB_AUTO_API_TOKEN", "").strip()


def inject_api_token_meta(raw_html: str) -> str:
    """Inject a session-scoped API token meta tag into served local HTML when configured."""
    token = get_active_api_token()
    if not token:
        return raw_html
    meta = f'<meta name="job-auto-token" content="{html.escape(token, quote=True)}" />'
    if "</head>" in raw_html:
        return raw_html.replace("</head>", f"  {meta}\n</head>", 1)
    return meta + "\n" + raw_html


def install_local_security(
    app: FastAPI,
    *,
    token_exempt_paths: tuple[str, ...] = ("/api/ingest-page", "/api/inbox/ingest-page"),
) -> None:
    """Attach strict localhost/extension CORS and Origin + session token write protection."""
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[],
        allow_origin_regex=LOCAL_ORIGIN_REGEX,
        allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
        allow_headers=["Content-Type", "X-JobAuto-Token"],
    )

    exempt = set(token_exempt_paths)

    @app.middleware("http")
    async def _local_write_guard(request: Request, call_next):
        if request.method in _MUTATING_METHODS:
            origin = (request.headers.get("origin") or "").strip()
            if origin and not _LOCAL_ORIGIN_RE.match(origin):
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Blocked cross-origin write request"},
                )

            expected_token = get_active_api_token()
            if expected_token and request.url.path not in exempt:
                provided = (request.headers.get("x-jobauto-token") or "").strip()
                if not provided or not hmac.compare_digest(provided, expected_token):
                    return JSONResponse(
                        status_code=403,
                        content={"detail": "Missing or invalid X-JobAuto-Token"},
                    )

        return await call_next(request)
