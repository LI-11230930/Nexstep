"""Security hardening regression tests (v1.4.2 P0/P1/P2 audit fixes)."""

from __future__ import annotations

import base64
import hashlib
import json
from datetime import UTC, datetime
from pathlib import Path

import httpx
import pytest
from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi.testclient import TestClient

from job_agent.cloud_relay import (
    LocalLoopbackRelayStub,
    build_relay_client,
    open_payload,
    seal_payload,
)
from job_agent.company_logo import detect_image_type, get_or_fetch_company_logo
from job_agent.config import CloudRelayConfig
from job_agent.db import Database
from job_agent.settings_store import _mask_secret, import_resume_artifact, save_app_settings
from job_agent.stage3.review_server import create_review_app


def test_e2ee_v2_aad_protects_metadata_and_reads_legacy_v1() -> None:
    secret = "StrongTestPassphrase!2026"
    env = seal_payload({"items": [1, 2]}, secret, pairing_id="pair-v2")
    assert env["v"] == 2
    assert env["kdf"] == "PBKDF2-SHA256"

    # Mutating envelope created_at must break GCM authentication tag in v2
    tampered_meta = dict(env, created_at="2099-01-01T00:00:00+00:00")
    with pytest.raises(InvalidTag):
        open_payload(tampered_meta, secret)

    # Unsupported / excessive iteration count must be rejected
    bad_iter = dict(env, iterations=99_999_999)
    with pytest.raises(ValueError, match="iteration"):
        open_payload(bad_iter, secret)

    # Legacy v1 SHA-256 envelope remains readable for seamless migration
    key = hashlib.sha256(secret.encode("utf-8")).digest()
    nonce = b"\x01" * 12
    pt = json.dumps({"legacy": True}).encode("utf-8")
    ct = AESGCM(key).encrypt(nonce, pt, b"pair-legacy")
    v1_env = {
        "v": 1,
        "alg": "AES-256-GCM",
        "pairing_id": "pair-legacy",
        "created_at": datetime.now(UTC).isoformat(),
        "nonce": base64.urlsafe_b64encode(nonce).decode().rstrip("="),
        "ciphertext": base64.urlsafe_b64encode(ct).decode().rstrip("="),
    }
    assert open_payload(v1_env, secret) == {"legacy": True}


def test_mask_secret_and_relay_validation(tmp_path: Path) -> None:
    assert _mask_secret("") == ""
    assert _mask_secret("123456") == "****"
    assert _mask_secret("1234567") == "****"  # previously leaked all 7 chars
    assert _mask_secret("123456789012345") == "****"
    assert _mask_secret("abcdefghijklmnop") == "ab...op"

    # Reject short relay_secret (< 12 chars)
    with pytest.raises(ValueError, match="12"):
        save_app_settings({"cloud_relay": {"relay_secret": "short123"}}, root=tmp_path)

    # Reject plain http:// for non-loopback remote relay
    with pytest.raises(ValueError, match="HTTPS"):
        save_app_settings(
            {
                "cloud_relay": {
                    "enabled": True,
                    "provider": "cloudflare_worker",
                    "endpoint_url": "http://evil-relay.example.com",
                    "pairing_id": "my-pair",
                }
            },
            root=tmp_path,
        )

    cfg_http = CloudRelayConfig(
        enabled=True,
        provider="cloudflare_worker",
        endpoint_url="http://evil-relay.example.com",
        pairing_id="my-pair",
    )
    with pytest.raises(ValueError, match="HTTPS"):
        build_relay_client(cfg_http, project_root=tmp_path)

    # Loopback HTTP remains allowed for local testing
    cfg_local = CloudRelayConfig(
        enabled=True,
        provider="custom_http",
        endpoint_url="http://127.0.0.1:8799",
        pairing_id="local-pair",
    )
    assert build_relay_client(cfg_local, project_root=tmp_path).mode == "remote_http"


def test_local_stub_sanitizes_path_traversal(tmp_path: Path) -> None:
    stub = LocalLoopbackRelayStub(tmp_path / "stub")
    res = stub.push_batch({"pairing_id": "../../escape_attempt", "ciphertext": "abc", "alg": "AES-256-GCM"})
    target = Path(res["path"]).resolve()
    assert target.is_relative_to((tmp_path / "stub").resolve())
    assert ".." not in target.name


def test_sensitive_get_routes_require_token_and_block_foreign_extensions(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    monkeypatch.setenv("JOB_AUTO_API_TOKEN", "session-tok-abc123")
    app = create_review_app(db_path=tmp_path / "data" / "job_agent.db", output_root=tmp_path / "output")
    client = TestClient(app)

    # /relay-mobile injects session token meta for same-origin local stub submissions
    mob = client.get("/relay-mobile")
    assert mob.status_code == 200
    assert 'name="job-auto-token" content="session-tok-abc123"' in mob.text

    # Sensitive GET routes blocked without token
    for path in ("/api/system/settings", "/api/autofill/bundle", "/api/relay/stub/health"):
        assert client.get(path).status_code == 403, f"Expected 403 without token for {path}"

    # Random browser extension origin blocked on sensitive GET even with token
    evil_ext = "chrome-extension://" + "a" * 32
    assert (
        client.get(
            "/api/system/settings",
            headers={"Origin": evil_ext, "X-JobAuto-Token": "session-tok-abc123"},
        ).status_code
        == 403
    )

    # Companion extension ingest remains allowed without session token
    ingest = client.post(
        "/api/ingest-page",
        json={"url": "https://www.zhipin.com/", "site": "zhipin", "cards": []},
        headers={"Origin": evil_ext},
    )
    assert ingest.status_code == 200

    # Valid token from localhost succeeds
    assert (
        client.get(
            "/api/system/settings",
            headers={"Origin": "http://127.0.0.1:8788", "X-JobAuto-Token": "session-tok-abc123"},
        ).status_code
        == 200
    )


def test_logo_redirect_ssrf_and_svg_xss_defense(tmp_path: Path) -> None:
    assert detect_image_type(b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>') is None
    assert (
        detect_image_type(
            b'<svg xmlns="http://www.w3.org/2000/svg"><foreignObject></foreignObject></svg>'
        )
        is None
    )
    assert detect_image_type(b'<svg xmlns="http://www.w3.org/2000/svg"><circle r="5"/></svg>') == (
        "svg",
        "image/svg+xml",
    )

    db = Database(tmp_path / "logo.db")
    db.init_schema()
    seen_urls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen_urls.append(str(request.url))
        return httpx.Response(302, headers={"Location": "http://127.0.0.1:8788/api/system/settings"})

    with httpx.Client(transport=httpx.MockTransport(handler), follow_redirects=False) as mock_client:
        hit = get_or_fetch_company_logo(
            db,
            "RedirectTestCo",
            cache_dir=tmp_path / "logos",
            explicit_url="https://cdn.public-example.org/logo.png",
            allow_network=True,
            client=mock_client,
        )
    assert hit is None
    assert seen_urls == ["https://cdn.public-example.org/logo.png"]


def test_import_resume_artifact_validates_extension_and_size(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="不支持"):
        import_resume_artifact(
            filename="payload.exe",
            content_text="binary",
            root=tmp_path,
            db_path=tmp_path / "data" / "job_agent.db",
        )

    big_b64 = base64.b64encode(b"x" * (20 * 1024 * 1024 + 1)).decode("ascii")
    with pytest.raises(ValueError, match="20 MB"):
        import_resume_artifact(
            filename="huge.txt",
            content_base64=big_b64,
            root=tmp_path,
            db_path=tmp_path / "data" / "job_agent.db",
        )


def test_api_company_logo_sets_svg_sandbox_headers(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from job_agent.company_logo import logo_cache_stem, normalize_company_key_local

    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    db_path = tmp_path / "data" / "job_agent.db"
    app = create_review_app(db_path=db_path, output_root=tmp_path / "output")
    cache_dir = db_path.parent / "logo_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    stem = logo_cache_stem(normalize_company_key_local("SvgCo"))
    (cache_dir / f"{stem}.svg").write_bytes(b'<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>')

    resp = TestClient(app).get("/api/company-logo?company=SvgCo&fetch=false")
    assert resp.status_code == 200
    assert resp.headers.get("x-content-type-options") == "nosniff"
    assert "sandbox" in (resp.headers.get("content-security-policy") or "")
