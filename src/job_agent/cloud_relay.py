"""Pluggable zero-knowledge encrypted cloud relay client & local stub (P8 deferred interface)."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import threading
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any, Protocol
from urllib.parse import urlparse

import httpx
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from dotenv import load_dotenv

from .config import CloudRelayConfig, UserConfig, get_project_root

if TYPE_CHECKING:
    from .db import Database

RELAY_KDF_NAME = "PBKDF2-SHA256"
RELAY_KDF_ITERATIONS = 600_000
RELAY_MAX_KDF_ITERATIONS = 2_000_000
RELAY_SALT_BYTES = 16
_AUTH_TOKEN_CACHE_LOCK = threading.Lock()
_AUTH_TOKEN_CACHE: dict[tuple[str, str], str] = {}
_PAIRING_ID_RE = re.compile(r"^[a-zA-Z0-9._-]{1,96}$")

_SYNC_STATE_LOCK = threading.Lock()
_RELAY_SYNC_STATE: dict[str, Any] = {
    "last_push_at": "",
    "last_push_count": 0,
    "last_pull_at": "",
    "last_pull_applied": 0,
    "last_error": "",
}


def get_relay_sync_state() -> dict[str, Any]:
    """Return a snapshot of the latest in-process cloud relay sync timestamps and counts."""
    with _SYNC_STATE_LOCK:
        return dict(_RELAY_SYNC_STATE)


def _record_relay_sync(
    *,
    kind: str,
    count: int = 0,
    error: str = "",
) -> None:
    now_iso = datetime.now(UTC).isoformat()
    with _SYNC_STATE_LOCK:
        if kind == "push":
            _RELAY_SYNC_STATE["last_push_at"] = now_iso
            _RELAY_SYNC_STATE["last_push_count"] = int(count)
        elif kind == "pull":
            _RELAY_SYNC_STATE["last_pull_at"] = now_iso
            _RELAY_SYNC_STATE["last_pull_applied"] = int(count)
        _RELAY_SYNC_STATE["last_error"] = str(error or "")


def _is_allowed_relay_endpoint(url: str) -> bool:
    """Require HTTPS for remote relay endpoints; allow plain HTTP only for loopback dev/tests."""
    raw = (url or "").strip()
    if not raw:
        return False
    try:
        parsed = urlparse(raw)
    except ValueError:
        return False
    scheme = (parsed.scheme or "").lower()
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return False
    if scheme == "https":
        return True
    return bool(scheme == "http" and host in {"127.0.0.1", "localhost", "::1"})


def _sanitize_stub_pairing_id(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(raw or "").strip())
    cleaned = re.sub(r"\.{2,}", "_", cleaned).strip("._")
    return cleaned[:96] or "default"


def _derive_aes_key_v1(secret: str) -> bytes:
    """Legacy v1 SHA-256 derivation (read-only backwards compatibility for old envelopes)."""
    clean = (secret or "").strip()
    if not clean:
        raise ValueError("Encryption secret cannot be empty")
    return hashlib.sha256(clean.encode("utf-8")).digest()


def _derive_aes_key_v2(secret: str, salt: bytes, iterations: int) -> bytes:
    """Derive a 256-bit AES key using salted PBKDF2-HMAC-SHA256."""
    clean = (secret or "").strip()
    if not clean:
        raise ValueError("Encryption secret cannot be empty")
    if not salt or len(salt) < 8:
        raise ValueError("Invalid KDF salt")
    if iterations < 100_000 or iterations > RELAY_MAX_KDF_ITERATIONS:
        raise ValueError(f"Unsupported PBKDF2 iteration count: {iterations}")
    return hashlib.pbkdf2_hmac("sha256", clean.encode("utf-8"), salt, iterations, dklen=32)


def _build_envelope_aad_v2(
    *,
    v: int,
    alg: str,
    pairing_id: str,
    kdf: str,
    iterations: int,
    salt_b64: str,
    created_at: str,
) -> bytes:
    canonical = (
        f"v={v}|alg={alg}|pid={pairing_id}|kdf={kdf}|"
        f"iter={iterations}|salt={salt_b64}|created_at={created_at}"
    )
    return canonical.encode("utf-8")


def _b64u_encode(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64u_decode(txt: str) -> bytes:
    pad = "=" * (-len(txt) % 4)
    return base64.urlsafe_b64decode(txt + pad)


def seal_payload(
    data: dict[str, Any],
    secret: str,
    *,
    pairing_id: str = "",
    iterations: int = RELAY_KDF_ITERATIONS,
) -> dict[str, Any]:
    """Encrypt arbitrary JSON dict locally using AES-256-GCM + salted PBKDF2-HMAC-SHA256 (v2)."""
    salt = secrets.token_bytes(RELAY_SALT_BYTES)
    salt_b64 = _b64u_encode(salt)
    key = _derive_aes_key_v2(secret, salt, iterations)
    nonce = secrets.token_bytes(12)
    created_at = datetime.now(UTC).isoformat()
    plaintext = json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    aad = _build_envelope_aad_v2(
        v=2,
        alg="AES-256-GCM",
        pairing_id=pairing_id,
        kdf=RELAY_KDF_NAME,
        iterations=iterations,
        salt_b64=salt_b64,
        created_at=created_at,
    )
    ciphertext = AESGCM(key).encrypt(nonce, plaintext, aad)
    return {
        "v": 2,
        "alg": "AES-256-GCM",
        "kdf": RELAY_KDF_NAME,
        "iterations": int(iterations),
        "salt": salt_b64,
        "pairing_id": pairing_id,
        "created_at": created_at,
        "nonce": _b64u_encode(nonce),
        "ciphertext": _b64u_encode(ciphertext),
    }


def open_payload(envelope: dict[str, Any], secret: str) -> dict[str, Any]:
    """Decrypt a zero-knowledge AES-256-GCM envelope (supports v2 PBKDF2 and legacy v1)."""
    if envelope.get("alg") != "AES-256-GCM":
        raise ValueError(f"Unsupported relay cipher: {envelope.get('alg')}")
    nonce = _b64u_decode(str(envelope["nonce"]))
    ciphertext = _b64u_decode(str(envelope["ciphertext"]))
    pairing_id = str(envelope.get("pairing_id") or "")
    version = int(envelope.get("v") or 1)
    if version >= 2 or envelope.get("kdf") == RELAY_KDF_NAME:
        kdf = str(envelope.get("kdf") or RELAY_KDF_NAME)
        if kdf != RELAY_KDF_NAME:
            raise ValueError(f"Unsupported relay KDF: {kdf}")
        iterations = int(envelope.get("iterations") or RELAY_KDF_ITERATIONS)
        salt_b64 = str(envelope.get("salt") or "")
        salt = _b64u_decode(salt_b64)
        created_at = str(envelope.get("created_at") or "")
        key = _derive_aes_key_v2(secret, salt, iterations)
        aad = _build_envelope_aad_v2(
            v=version,
            alg="AES-256-GCM",
            pairing_id=pairing_id,
            kdf=kdf,
            iterations=iterations,
            salt_b64=salt_b64,
            created_at=created_at,
        )
    else:
        key = _derive_aes_key_v1(secret)
        aad = pairing_id.encode("utf-8") if pairing_id else None
    plaintext = AESGCM(key).decrypt(nonce, ciphertext, aad)
    return json.loads(plaintext.decode("utf-8"))


class CloudRelayBackend(Protocol):
    """Protocol implemented by both remote HTTP relays (Workers/Docker) and the local offline stub."""

    mode: str

    def health(self) -> dict[str, Any]: ...

    def push_batch(self, envelope: dict[str, Any]) -> dict[str, Any]: ...

    def pull_batch(self, pairing_id: str) -> dict[str, Any]: ...

    def ack_actions(self, envelope: dict[str, Any]) -> dict[str, Any]: ...

    def pull_actions(self, pairing_id: str) -> dict[str, Any]: ...


class LocalLoopbackRelayStub:
    """Zero-cloud offline relay stub stored strictly inside local/relay_stub for demo & testing."""

    mode = "local_stub"

    def __init__(self, stub_dir: Path) -> None:
        self.stub_dir = stub_dir
        self.stub_dir.mkdir(parents=True, exist_ok=True)

    def health(self) -> dict[str, Any]:
        return {
            "status": "stub_ready",
            "mode": self.mode,
            "configured": False,
            "note": "尚未绑定云端服务器；当前使用本地加密回环演示模式（邮件兜底开关处于就绪态）。",
        }

    def _resolve_target(self, prefix: str, raw_pid: str) -> tuple[str, Path]:
        pid = _sanitize_stub_pairing_id(raw_pid)
        base = self.stub_dir.resolve()
        target = (base / f"{prefix}_{pid}.json").resolve()
        if not target.is_relative_to(base):
            raise ValueError("Invalid stub pairing_id path")
        return pid, target

    def push_batch(self, envelope: dict[str, Any]) -> dict[str, Any]:
        pid, target = self._resolve_target("batch", str(envelope.get("pairing_id") or "default"))
        target.write_text(json.dumps(envelope, ensure_ascii=False, indent=2), encoding="utf-8")
        return {"status": "stored_locally", "mode": self.mode, "pairing_id": pid, "path": str(target)}

    def pull_batch(self, pairing_id: str) -> dict[str, Any]:
        _, target = self._resolve_target("batch", pairing_id or "default")
        if not target.is_file():
            return {"status": "empty", "mode": self.mode, "envelope": None}
        return {"status": "ok", "mode": self.mode, "envelope": json.loads(target.read_text(encoding="utf-8"))}

    def ack_actions(self, envelope: dict[str, Any]) -> dict[str, Any]:
        pid, target = self._resolve_target("actions", str(envelope.get("pairing_id") or "default"))
        target.write_text(json.dumps(envelope, ensure_ascii=False, indent=2), encoding="utf-8")
        return {"status": "stored_locally", "mode": self.mode, "pairing_id": pid}

    def pull_actions(self, pairing_id: str) -> dict[str, Any]:
        _, target = self._resolve_target("actions", pairing_id or "default")
        if not target.is_file():
            return {"status": "empty", "mode": self.mode, "envelope": None}
        payload = json.loads(target.read_text(encoding="utf-8"))
        target.unlink(missing_ok=True)
        return {"status": "ok", "mode": self.mode, "envelope": payload}


def derive_relay_auth_token(secret: str, pairing_id: str) -> str:
    """Derive a domain-separated Bearer token via PBKDF2-HMAC-SHA256 (600k rounds).

    Separates relay authentication from the per-envelope salted AES-256-GCM key while
    making offline dictionary attacks against stored KV hashes dramatically slower.
    """
    clean_secret = (secret or "").strip()
    clean_pid = (pairing_id or "").strip()
    if not clean_secret or not clean_pid:
        return ""
    cache_key = (hashlib.sha256(clean_secret.encode("utf-8")).hexdigest(), clean_pid)
    with _AUTH_TOKEN_CACHE_LOCK:
        cached = _AUTH_TOKEN_CACHE.get(cache_key)
        if cached:
            return cached
    salt = hashlib.sha256(f"job-auto-relay-auth:v2:{clean_pid}".encode()).digest()
    tok = hashlib.pbkdf2_hmac(
        "sha256",
        clean_secret.encode("utf-8"),
        salt,
        RELAY_KDF_ITERATIONS,
        dklen=32,
    ).hex()
    with _AUTH_TOKEN_CACHE_LOCK:
        if len(_AUTH_TOKEN_CACHE) >= 32:
            _AUTH_TOKEN_CACHE.clear()
        _AUTH_TOKEN_CACHE[cache_key] = tok
    return tok


class HttpCloudRelayClient:
    """Standard 4-route REST adapter targeting any future Cloudflare Worker or VPS Docker host."""

    mode = "remote_http"

    def __init__(
        self,
        endpoint_url: str,
        *,
        ttl_days: int = 7,
        timeout: float = 8.0,
        auth_token: str = "",
    ) -> None:
        self.endpoint_url = endpoint_url.rstrip("/")
        self.ttl_days = ttl_days
        self.timeout = timeout
        self.auth_token = (auth_token or "").strip()

    def _auth_headers(self, auth_token: str = "") -> dict[str, str]:
        tok = (auth_token or self.auth_token).strip()
        return {"Authorization": f"Bearer {tok}"} if tok else {}

    def health(self) -> dict[str, Any]:
        try:
            with httpx.Client(trust_env=False, timeout=self.timeout) as client:
                r = client.get(f"{self.endpoint_url}/health")
                r.raise_for_status()
                return {"status": "ok", "mode": self.mode, "configured": True, "remote": r.json()}
        except (httpx.HTTPError, OSError, ValueError) as exc:
            return {"status": "unreachable", "mode": self.mode, "configured": True, "error": str(exc)}

    @staticmethod
    def _extract_error_message(resp: httpx.Response) -> str:
        try:
            data = resp.json()
            if isinstance(data, dict) and data.get("error"):
                return str(data["error"])
        except ValueError:
            pass
        return f"HTTP {resp.status_code}"

    def check_pairing(self, pairing_id: str, *, auth_token: str = "") -> dict[str, Any]:
        """Check whether a pairing_id is available or owned by the caller's derived auth token."""
        try:
            with httpx.Client(trust_env=False, timeout=min(self.timeout, 8.0)) as client:
                r = client.get(
                    f"{self.endpoint_url}/check-pairing",
                    params={"pairing_id": pairing_id},
                    headers=self._auth_headers(auth_token),
                )
                if r.status_code == 409:
                    return {
                        "status": "conflict",
                        "state": "taken",
                        "error": self._extract_error_message(r),
                    }
                if r.status_code == 404:
                    return {"status": "unsupported", "state": "unknown"}
                if r.status_code == 400:
                    return {
                        "status": "invalid",
                        "state": "invalid",
                        "error": self._extract_error_message(r),
                    }
                r.raise_for_status()
                data = r.json()
                return data if isinstance(data, dict) else {"status": "ok", "state": "available"}
        except (httpx.HTTPError, OSError, ValueError) as exc:
            return {"status": "unreachable", "state": "unknown", "error": str(exc)}

    def push_batch(self, envelope: dict[str, Any], *, auth_token: str = "") -> dict[str, Any]:
        with httpx.Client(trust_env=False, timeout=self.timeout) as client:
            r = client.post(
                f"{self.endpoint_url}/push-batch",
                json={"ttl_days": self.ttl_days, "envelope": envelope},
                headers=self._auth_headers(auth_token),
            )
            if r.status_code in (401, 409):
                raise ValueError(self._extract_error_message(r))
            r.raise_for_status()
            return r.json()

    def pull_batch(self, pairing_id: str, *, auth_token: str = "") -> dict[str, Any]:
        with httpx.Client(trust_env=False, timeout=self.timeout) as client:
            r = client.get(
                f"{self.endpoint_url}/pull-batch",
                params={"pairing_id": pairing_id},
                headers=self._auth_headers(auth_token),
            )
            if r.status_code in (401, 403, 409):
                raise ValueError(self._extract_error_message(r))
            r.raise_for_status()
            return r.json()

    def ack_actions(self, envelope: dict[str, Any], *, auth_token: str = "") -> dict[str, Any]:
        with httpx.Client(trust_env=False, timeout=self.timeout) as client:
            r = client.post(
                f"{self.endpoint_url}/ack-actions",
                json={"envelope": envelope},
                headers=self._auth_headers(auth_token),
            )
            if r.status_code in (401, 409):
                raise ValueError(self._extract_error_message(r))
            r.raise_for_status()
            return r.json()

    def pull_actions(self, pairing_id: str, *, auth_token: str = "") -> dict[str, Any]:
        with httpx.Client(trust_env=False, timeout=self.timeout) as client:
            r = client.get(
                f"{self.endpoint_url}/pull-actions",
                params={"pairing_id": pairing_id},
                headers=self._auth_headers(auth_token),
            )
            if r.status_code in (401, 403, 409):
                raise ValueError(self._extract_error_message(r))
            r.raise_for_status()
            return r.json()

    def ack_consumed(self, pairing_id: str, *, auth_token: str = "") -> dict[str, Any]:
        with httpx.Client(trust_env=False, timeout=self.timeout) as client:
            r = client.post(
                f"{self.endpoint_url}/ack-consumed",
                json={"pairing_id": pairing_id},
                headers=self._auth_headers(auth_token),
            )
            if r.status_code == 404:
                return {"status": "unsupported"}
            if r.status_code in (401, 403, 409):
                raise ValueError(self._extract_error_message(r))
            r.raise_for_status()
            return r.json()


def verify_remote_pairing_ownership(
    endpoint_url: str,
    pairing_id: str,
    secret: str,
) -> dict[str, Any]:
    """Verify against a remote relay that pairing_id is either unclaimed or owned by secret."""
    clean_ep = (endpoint_url or "").strip().rstrip("/")
    clean_pid = (pairing_id or "").strip()
    if not clean_ep or not clean_pid:
        return {"status": "skipped", "state": "unknown"}
    if not _is_allowed_relay_endpoint(clean_ep):
        return {
            "status": "invalid",
            "state": "invalid",
            "error": "远端云中继必须使用 HTTPS 地址（仅本机 127.0.0.1 / localhost 允许 HTTP 调试）。",
        }
    token = derive_relay_auth_token(secret, clean_pid) if (secret or "").strip() else ""
    client = HttpCloudRelayClient(clean_ep, timeout=6.0)
    return client.check_pairing(clean_pid, auth_token=token)


def build_relay_client(
    relay_cfg: CloudRelayConfig,
    *,
    project_root: Path | None = None,
    auth_token: str = "",
) -> CloudRelayBackend:
    """Return remote HTTP adapter if enabled + endpoint configured; otherwise return zero-network stub."""
    url = (relay_cfg.endpoint_url or "").strip()
    if relay_cfg.enabled and relay_cfg.provider != "none" and url:
        if not _is_allowed_relay_endpoint(url):
            raise ValueError("远端云中继必须使用 HTTPS 地址（仅本机 127.0.0.1 / localhost 允许 HTTP 调试）。")
        return HttpCloudRelayClient(url, ttl_days=relay_cfg.ttl_days, auth_token=auth_token)
    root = project_root or get_project_root()
    return LocalLoopbackRelayStub(root / "local" / "relay_stub")


_RELAY_DECISION_ALIASES = {
    "approve": "approve",
    "approved": "approve",
    "later": "later",
    "reject": "reject",
    "rejected": "reject",
}


def _get_or_create_local_stub_secret(root: Path) -> str:
    """Return a per-machine random local-only passphrase for offline loopback demos."""
    secret_file = root / "local" / "relay_stub" / ".local_stub_secret"
    secret_file.parent.mkdir(parents=True, exist_ok=True)
    if secret_file.is_file():
        existing = secret_file.read_text(encoding="utf-8").strip()
        if len(existing) >= 16:
            return existing
    generated = secrets.token_hex(24)
    secret_file.write_text(generated, encoding="utf-8")
    return generated


def _resolve_relay_credentials(
    cfg: UserConfig,
    *,
    project_root: Path | None = None,
) -> tuple[Path, str, str, bool]:
    """Load local .env if present and resolve pairing_id + local-only encryption passphrase."""
    root = project_root or get_project_root()
    load_dotenv(root / ".env", override=False)
    relay_cfg = cfg.cloud_relay
    pairing_id = (relay_cfg.pairing_id or "").strip() or "demo-pair-local"
    env_name = (relay_cfg.relay_secret_env or "CLOUD_RELAY_SECRET").strip() or "CLOUD_RELAY_SECRET"
    env_secret = os.environ.get(env_name, "").strip()
    return root, pairing_id, env_secret, bool(env_secret)


def _format_relay_text(item: Any) -> str:
    if isinstance(item, dict):
        dim = str(item.get("dimension") or "").strip()
        ev = str(item.get("evidence") or item.get("text") or "").strip()
        if dim and ev:
            return f"[{dim}] {ev}"
        return ev or dim or json.dumps(item, ensure_ascii=False)
    return str(item or "")


def _serialize_package_for_relay(item: dict[str, Any]) -> dict[str, Any]:
    """Strip local filesystem paths and return compact mobile-friendly review summary."""
    return {
        "package_id": int(item["package_id"]),
        "job_id": int(item.get("job_id") or 0),
        "company": str(item.get("company") or ""),
        "title": str(item.get("title") or ""),
        "job_type": str(item.get("job_type") or ""),
        "cities": list(item.get("cities") or []),
        "deadline": str(item.get("deadline") or ""),
        "score": int(item.get("score") or 0),
        "reasons": [_format_relay_text(x) for x in (item.get("reasons") or [])][:4],
        "gaps": [_format_relay_text(x) for x in (item.get("gaps") or [])][:3],
        "greeting": str(item.get("greeting") or "")[:400],
        "url": str(item.get("url") or ""),
        "apply_channel": str(item.get("apply_channel") or ""),
        "source": str(item.get("source") or ""),
        "decision": str(item.get("decision") or "pending"),
    }


def run_relay_sync_preview(
    cfg: UserConfig,
    *,
    jobs_summary: list[dict[str, Any]],
    project_root: Path | None = None,
) -> dict[str, Any]:
    """Generate an end-to-end encrypted preview envelope (uses local stub cleanly if cloud is unconfigured)."""
    root, pairing_id, secret, secret_configured = _resolve_relay_credentials(
        cfg, project_root=project_root
    )
    relay_cfg = cfg.cloud_relay
    client = build_relay_client(relay_cfg, project_root=root)

    if client.mode == "remote_http" and not secret_configured:
        return {
            "status": "fallback_email_triggered",
            "mode": client.mode,
            "configured": True,
            "secret_configured": False,
            "fallback_to_email_ready": bool(relay_cfg.auto_fallback_to_email),
            "error": "未配置端到端加密口令 CLOUD_RELAY_SECRET，已拒绝向远端中转推送",
        }
    effective_secret = secret or _get_or_create_local_stub_secret(root)

    packet = {
        "generated_at": datetime.now(UTC).isoformat(),
        "items": jobs_summary[:10],
    }
    envelope = seal_payload(packet, effective_secret, pairing_id=pairing_id)

    try:
        if isinstance(client, HttpCloudRelayClient):
            tok = derive_relay_auth_token(effective_secret, pairing_id)
            push_res = client.push_batch(envelope, auth_token=tok)
            pull_res = client.pull_batch(pairing_id, auth_token=tok)
        else:
            push_res = client.push_batch(envelope)
            pull_res = client.pull_batch(pairing_id)
        roundtrip_ok = False
        if pull_res.get("envelope"):
            opened = open_payload(pull_res["envelope"], effective_secret)
            roundtrip_ok = len(opened.get("items") or []) == len(packet["items"])
        return {
            "status": "ok",
            "mode": client.mode,
            "configured": client.mode == "remote_http",
            "secret_configured": secret_configured,
            "fallback_to_email_ready": bool(relay_cfg.auto_fallback_to_email),
            "pairing_id": pairing_id,
            "ciphertext_preview": str(envelope["ciphertext"])[:72] + "...",
            "plaintext_count": len(packet["items"]),
            "roundtrip_verified": roundtrip_ok,
            "push_result": push_res,
        }
    except (httpx.HTTPError, OSError, ValueError) as exc:
        return {
            "status": "fallback_email_triggered",
            "mode": client.mode,
            "configured": True,
            "secret_configured": secret_configured,
            "fallback_to_email_ready": bool(relay_cfg.auto_fallback_to_email),
            "error": str(exc),
        }


def push_packages_to_relay(
    db: Database,
    cfg: UserConfig,
    *,
    limit: int = 20,
    decision_filter: str = "pending",
    project_root: Path | None = None,
) -> dict[str, Any]:
    """Encrypt candidate review packages locally and push ciphertexts to the configured relay."""
    root, pairing_id, secret, secret_configured = _resolve_relay_credentials(
        cfg, project_root=project_root
    )
    relay_cfg = cfg.cloud_relay
    client = build_relay_client(relay_cfg, project_root=root)
    if client.mode == "remote_http" and not secret_configured:
        return {
            "status": "fallback_email_triggered",
            "mode": client.mode,
            "configured": True,
            "secret_configured": False,
            "pairing_id": pairing_id,
            "pushed_count": 0,
            "fallback_to_email_ready": bool(relay_cfg.auto_fallback_to_email),
            "error": "未配置端到端加密口令 CLOUD_RELAY_SECRET，已拒绝向远端中转推送",
        }
    effective_secret = secret or _get_or_create_local_stub_secret(root)
    bounded_limit = max(1, min(int(limit), 50))
    packages = db.list_packages_for_review(
        decision_filter=decision_filter,
        job_type_filter="all",
        min_score=0,
        limit=bounded_limit * 3 if cfg.preferences.custom_filter.enabled else bounded_limit,
    )
    if cfg.preferences.custom_filter.enabled:
        from .filters import matches_custom_filter

        packages = [pkg for pkg in packages if matches_custom_filter(pkg, cfg)][:bounded_limit]
    items = [_serialize_package_for_relay(pkg) for pkg in packages]
    packet = {
        "schema": "job-auto.relay.batch.v1",
        "generated_at": datetime.now(UTC).isoformat(),
        "pairing_id": pairing_id,
        "count": len(items),
        "items": items,
    }
    envelope = seal_payload(packet, effective_secret, pairing_id=pairing_id)

    try:
        if isinstance(client, HttpCloudRelayClient):
            push_res = client.push_batch(
                envelope,
                auth_token=derive_relay_auth_token(effective_secret, pairing_id),
            )
        else:
            push_res = client.push_batch(envelope)
        _record_relay_sync(kind="push", count=len(items), error="")
        return {
            "status": "ok",
            "mode": client.mode,
            "configured": client.mode == "remote_http",
            "secret_configured": secret_configured,
            "pairing_id": pairing_id,
            "pushed_count": len(items),
            "decision_filter": decision_filter,
            "ttl_days": int(relay_cfg.ttl_days),
            "ciphertext_bytes": len(str(envelope.get("ciphertext") or "")),
            "push_result": push_res,
        }
    except (httpx.HTTPError, OSError, ValueError) as exc:
        _record_relay_sync(kind="push", count=0, error=str(exc))
        if relay_cfg.auto_fallback_to_email:
            db.add_notification(
                title="云端加密中转推送失败，已触发本地邮件兜底提醒",
                body=f"目标：{relay_cfg.endpoint_url or client.mode}；原因：{exc}",
                level="warning",
                category="cloud_relay",
                action_tab="settings",
                payload={"error": str(exc)},
            )
        return {
            "status": "fallback_email_triggered",
            "mode": client.mode,
            "configured": client.mode == "remote_http",
            "secret_configured": secret_configured,
            "pairing_id": pairing_id,
            "pushed_count": 0,
            "fallback_to_email_ready": bool(relay_cfg.auto_fallback_to_email),
            "error": str(exc),
        }


def pull_and_apply_relay_actions(
    db: Database,
    cfg: UserConfig,
    *,
    project_root: Path | None = None,
) -> dict[str, Any]:
    """Pull encrypted mobile decisions from relay, decrypt locally, and write back to SQLite."""
    from .stage3.digest import resolve_delivery_mode

    root, pairing_id, secret, secret_configured = _resolve_relay_credentials(
        cfg, project_root=project_root
    )
    relay_cfg = cfg.cloud_relay
    client = build_relay_client(relay_cfg, project_root=root)
    if client.mode == "remote_http" and not secret_configured:
        return {
            "status": "error",
            "mode": client.mode,
            "pairing_id": pairing_id,
            "secret_configured": False,
            "applied_count": 0,
            "error": "未配置端到端加密口令 CLOUD_RELAY_SECRET，已拒绝拉取并解密远端密文",
        }
    effective_secret = secret or _get_or_create_local_stub_secret(root)

    auth_tok = derive_relay_auth_token(effective_secret, pairing_id) if isinstance(client, HttpCloudRelayClient) else ""
    try:
        if isinstance(client, HttpCloudRelayClient):
            res = client.pull_actions(pairing_id, auth_token=auth_tok)
        else:
            res = client.pull_actions(pairing_id)
    except (httpx.HTTPError, OSError, ValueError) as exc:
        _record_relay_sync(kind="pull", count=0, error=str(exc))
        return {
            "status": "error",
            "mode": client.mode,
            "pairing_id": pairing_id,
            "secret_configured": secret_configured,
            "applied_count": 0,
            "error": str(exc),
        }

    raw_envelopes: list[dict[str, Any]] = []
    if isinstance(res.get("envelopes"), list):
        raw_envelopes.extend(e for e in res["envelopes"] if isinstance(e, dict))
    if isinstance(res.get("envelope"), dict):
        raw_envelopes.append(res["envelope"])

    if not raw_envelopes:
        _record_relay_sync(kind="pull", count=0, error="")
        return {
            "status": "empty",
            "mode": client.mode,
            "pairing_id": pairing_id,
            "secret_configured": secret_configured,
            "applied_count": 0,
            "applied": [],
            "skipped": [],
        }

    applied: list[dict[str, Any]] = []
    skipped: list[dict[str, Any]] = []
    decrypt_errors: list[str] = []

    for env in raw_envelopes:
        try:
            opened = open_payload(env, effective_secret)
        except Exception as exc:  # noqa: BLE001 — surface invalid passphrase / tamper cleanly
            decrypt_errors.append(str(exc))
            continue

        actions = opened.get("actions")
        if not isinstance(actions, list):
            continue
        for entry in actions:
            if not isinstance(entry, dict):
                continue
            try:
                pkg_id = int(entry.get("package_id") or 0)
            except (TypeError, ValueError):
                skipped.append({"reason": "invalid_package_id", "entry": entry})
                continue
            raw_dec = str(entry.get("decision") or "").strip().lower()
            decision = _RELAY_DECISION_ALIASES.get(raw_dec, "")
            if pkg_id <= 0 or not decision:
                skipped.append({"package_id": pkg_id, "reason": "invalid_decision"})
                continue

            detail = db.get_package_detail(pkg_id)
            if not detail:
                skipped.append({"package_id": pkg_id, "reason": "package_not_found"})
                continue

            user_reason = str(entry.get("reason") or "").strip()
            tag = "[手机端零知识审阅]"
            reason = f"{tag} {user_reason}".strip() if user_reason else tag
            default_mode = resolve_delivery_mode(cfg, str(detail.get("apply_channel") or ""))
            dec_res = db.record_decision(
                package_id=pkg_id,
                decision=decision,
                reason=reason,
                default_mode=default_mode,
            )
            applied.append(
                {
                    "package_id": pkg_id,
                    "company": detail.get("company") or "",
                    "title": detail.get("title") or "",
                    "decision": decision,
                    "application_id": dec_res.get("application_id"),
                }
            )

    if applied:
        summary_lines = ", ".join(
            f"{a['company']}·{a['title']}({a['decision']})" for a in applied[:4]
        )
        db.add_notification(
            title=f"已同步 {len(applied)} 条手机端零知识审阅结果",
            body=summary_lines,
            level="info",
            category="cloud_relay",
            action_tab="queue",
            payload={"applied_count": len(applied)},
        )

    if isinstance(client, HttpCloudRelayClient) and not decrypt_errors:
        try:
            client.ack_consumed(pairing_id, auth_token=auth_tok)
        except (httpx.HTTPError, OSError, ValueError):
            pass

    status = "ok"
    if decrypt_errors and not applied:
        status = "decrypt_failed"
    _record_relay_sync(
        kind="pull",
        count=len(applied),
        error=decrypt_errors[0] if (decrypt_errors and not applied) else "",
    )

    return {
        "status": status,
        "mode": client.mode,
        "pairing_id": pairing_id,
        "secret_configured": secret_configured,
        "applied_count": len(applied),
        "applied": applied,
        "skipped": skipped,
        "decrypt_errors": decrypt_errors,
    }


def run_background_relay_pull_once(
    db: Database,
    *,
    project_root: Path | None = None,
) -> dict[str, Any]:
    """Silently pull mobile decisions once if cloud relay auto-sync is enabled and configured."""
    from .config import load_user_config

    cfg = load_user_config()
    rc = cfg.cloud_relay
    if not (rc.enabled and rc.auto_sync_enabled and rc.provider != "none" and rc.endpoint_url.strip()):
        return {"status": "skipped"}
    try:
        return pull_and_apply_relay_actions(db, cfg, project_root=project_root)
    except Exception as exc:  # noqa: BLE001 — background daemon must never crash the server
        _record_relay_sync(kind="pull", count=0, error=str(exc))
        return {"status": "error", "error": str(exc)}
