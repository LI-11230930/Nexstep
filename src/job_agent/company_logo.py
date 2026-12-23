"""Company logo extraction, safe downloading, disk caching, and URL resolution."""

from __future__ import annotations

import hashlib
import html as _html
import ipaddress
import re
import socket
import time
from pathlib import Path
from typing import TYPE_CHECKING
from urllib.parse import quote, urljoin, urlparse

import httpx

if TYPE_CHECKING:
    from .db import Database

MAX_LOGO_BYTES = 512 * 1024
NEGATIVE_CACHE_TTL_SEC = 1800.0
NEGATIVE_CACHE_MAX_ENTRIES = 2000

SHARED_PORTAL_HOSTS: tuple[str, ...] = (
    "shixiseng.com",
    "ncss.cn",
    "nowcoder.com",
    "zhaopin.com",
    "zhipin.com",
    "51job.com",
    "iguopin.com",
    "liepin.com",
    "yingjiesheng.com",
    "deepoffer.cn",
    "ciiczhaopin.com",
    "wecruit.hotjob.cn",
    "hotjob.cn",
    "mokahr.com",
    "beisen.com",
    "zhiye.com",
    "wjx.cn",
    "jinshuju.net",
    "example.com",
    "example.org",
    "example.net",
)

_PLACEHOLDER_MARKERS: tuple[str, ...] = (
    "default_logo",
    "default-logo",
    "default_avatar",
    "default-avatar",
    "no_logo",
    "nologo",
    "blank.png",
    "blank.gif",
    "placeholder",
)

_LOGO_EXT_MEDIA_TYPES: tuple[tuple[str, str], ...] = (
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("webp", "image/webp"),
    ("ico", "image/x-icon"),
    ("svg", "image/svg+xml"),
    ("gif", "image/gif"),
)

_LINK_TAG_RE = re.compile(r"<link\b[^>]*>", re.IGNORECASE | re.DOTALL)
_META_TAG_RE = re.compile(r"<meta\b[^>]*>", re.IGNORECASE | re.DOTALL)
_ATTR_RE = re.compile(r'([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|\'([^\']*)\'|([^\s>]+))')

_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
    ),
    "Accept": "image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8",
}


def normalize_company_key_local(company_name: str) -> str:
    """Normalize company display names into stable deduplication keys."""
    raw = str(company_name or "").strip()
    if not raw:
        return ""
    cleaned = re.sub(r"[\s·•\-—_()（）\[\]【】]+", "", raw)
    return cleaned.lower()


def normalize_logo_url(raw_url: str, base_url: str = "") -> str:
    """Normalize candidate logo URL, resolving relative paths and filtering placeholders."""
    val = _html.unescape(str(raw_url or "").strip())
    if not val:
        return ""
    low = val.lower()
    if low.startswith(("data:", "javascript:", "vbscript:", "blob:")):
        return ""
    if val.startswith("//"):
        val = "https:" + val
    elif not low.startswith(("http://", "https://")):
        if base_url:
            val = urljoin(base_url, val)
        else:
            return ""
    low_resolved = val.lower()
    if not low_resolved.startswith(("http://", "https://")):
        return ""
    if any(marker in low_resolved for marker in _PLACEHOLDER_MARKERS):
        return ""
    return val


def _is_public_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def _resolve_host_is_public(host: str) -> bool:
    """Resolve DNS records for host and ensure all returned IPs are publicly routable."""
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except OSError:
        return False
    if not infos:
        return False
    for info in infos:
        addr = info[4][0]
        try:
            ip = ipaddress.ip_address(addr)
        except ValueError:
            return False
        if not _is_public_ip(ip):
            return False
    return True


def is_safe_logo_url(url: str, *, resolve_dns: bool = False) -> bool:
    """Allow only public http/https URLs; reject loopback, private, and link-local hosts."""
    if not url:
        return False
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    if parsed.scheme.lower() not in {"http", "https"}:
        return False
    host = (parsed.hostname or "").strip().lower()
    if not host:
        return False
    if host == "localhost" or host.endswith((".localhost", ".local", ".internal")):
        return False
    try:
        ip = ipaddress.ip_address(host)
        return _is_public_ip(ip)
    except ValueError:
        # Hostname is a domain name rather than a literal IP address.
        if resolve_dns:
            return _resolve_host_is_public(host)
    return True


def _parse_attrs(tag_html: str) -> dict[str, str]:
    attrs: dict[str, str] = {}
    for m in _ATTR_RE.finditer(tag_html):
        k = m.group(1).lower()
        v = m.group(2) if m.group(2) is not None else (m.group(3) if m.group(3) is not None else m.group(4))
        attrs[k] = v or ""
    return attrs


def extract_logo_url_from_html(html_text: str, base_url: str) -> str:
    """Extract apple-touch-icon, favicon, or og:image URL from company portal HTML."""
    if not html_text:
        return ""
    head_slice = html_text[:65536]
    candidates: list[tuple[int, str]] = []

    for m in _LINK_TAG_RE.finditer(head_slice):
        attrs = _parse_attrs(m.group(0))
        rel = attrs.get("rel", "").lower()
        href = attrs.get("href", "").strip()
        if not rel or not href:
            continue
        rel_tokens = set(rel.split())
        if "apple-touch-icon" in rel_tokens or "apple-touch-icon-precomposed" in rel_tokens:
            candidates.append((0, href))
        elif "icon" in rel_tokens:
            candidates.append((1, href))
        elif "shortcut" in rel_tokens and "icon" in rel:
            candidates.append((2, href))

    for m in _META_TAG_RE.finditer(head_slice):
        attrs = _parse_attrs(m.group(0))
        prop = (attrs.get("property") or attrs.get("name") or "").lower()
        content = attrs.get("content", "").strip()
        if prop == "og:image" and content:
            candidates.append((3, content))

    candidates.sort(key=lambda item: item[0])
    for _, raw_href in candidates:
        norm = normalize_logo_url(raw_href, base_url=base_url)
        if norm and is_safe_logo_url(norm):
            return norm
    return ""


def logo_cache_stem(company_key: str) -> str:
    """Return deterministic filesystem-safe stem for a normalized company key."""
    return hashlib.sha1(company_key.encode("utf-8")).hexdigest()[:20]


def list_cached_logo_stems(cache_dir: Path) -> set[str]:
    """Return cached logo file stems currently on disk."""
    if not cache_dir.is_dir():
        return set()
    stems: set[str] = set()
    try:
        for entry in cache_dir.iterdir():
            if entry.is_file() and entry.stem:
                stems.add(entry.stem)
    except OSError:
        return set()
    return stems


def find_cached_logo(cache_dir: Path, company_key: str) -> tuple[Path, str] | None:
    """Locate an already-cached logo file for company_key."""
    if not company_key or not cache_dir.is_dir():
        return None
    stem = logo_cache_stem(company_key)
    for ext, media_type in _LOGO_EXT_MEDIA_TYPES:
        cand = cache_dir / f"{stem}.{ext}"
        if cand.is_file():
            return cand, media_type
    return None


def detect_image_type(data: bytes, content_type: str = "") -> tuple[str, str] | None:
    """Validate image magic bytes (or safe SVG) and return (ext, media_type)."""
    if not data or len(data) > MAX_LOGO_BYTES:
        return None
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "png", "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "jpg", "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "gif", "image/gif"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "webp", "image/webp"
    if data.startswith((b"\x00\x00\x01\x00", b"\x00\x00\x02\x00")):
        return "ico", "image/x-icon"

    head = data[:512].lstrip().lower()
    low_all = data.lower()
    ct_low = (content_type or "").lower()
    unsafe_svg_markers = (
        b"<script",
        b"<foreignobject",
        b"javascript:",
        b"vbscript:",
        b"data:text/html",
    )
    has_event_attr = bool(re.search(rb"\bon[a-z]+\s*=", low_all))
    if (
        (b"<svg" in head and (b"xmlns=" in head or "svg" in ct_low))
        and not any(marker in low_all for marker in unsafe_svg_markers)
        and not has_event_attr
    ):
        return "svg", "image/svg+xml"
    return None


def is_own_company_portal(url_str: str) -> bool:
    """Return True when url_str points to a non-shared company domain."""
    raw = str(url_str or "").strip()
    if not raw.lower().startswith(("http://", "https://")):
        return False
    try:
        host = (urlparse(raw).hostname or "").lower()
    except ValueError:
        return False
    if not host or any(shared in host for shared in SHARED_PORTAL_HOSTS):
        return False
    return is_safe_logo_url(raw)


def _prune_negative_cache(negative_cache: dict[str, float], now: float) -> None:
    if len(negative_cache) <= NEGATIVE_CACHE_MAX_ENTRIES:
        return
    expired = [k for k, ts in negative_cache.items() if now - ts >= NEGATIVE_CACHE_TTL_SEC]
    for k in expired:
        negative_cache.pop(k, None)
    if len(negative_cache) > NEGATIVE_CACHE_MAX_ENTRIES:
        negative_cache.clear()


def get_or_fetch_company_logo(
    db: Database,
    company_name: str,
    *,
    cache_dir: Path,
    explicit_url: str = "",
    allow_network: bool = True,
    client: httpx.Client | None = None,
    negative_cache: dict[str, float] | None = None,
) -> tuple[Path, str] | None:
    """Return cached local (Path, media_type) for a company logo, fetching safely on miss."""
    clean_name = str(company_name or "").strip()
    key = normalize_company_key_local(clean_name)
    if not key:
        return None

    cached = find_cached_logo(cache_dir, key)
    if cached is not None:
        return cached

    if not allow_network:
        return None

    now = time.monotonic()
    if negative_cache is not None:
        prev_ts = negative_cache.get(key)
        if prev_ts is not None and (now - prev_ts) < NEGATIVE_CACHE_TTL_SEC:
            return None

    candidates: list[str] = []
    seen: set[str] = set()

    def _add_candidate(raw_u: str) -> None:
        norm = normalize_logo_url(raw_u)
        if norm and is_safe_logo_url(norm) and norm not in seen:
            seen.add(norm)
            candidates.append(norm)

    if explicit_url:
        _add_candidate(explicit_url)

    resolved = db.resolve_company_logo_candidates(clean_name, key)
    for u in resolved.get("logo_urls", []):
        _add_candidate(u)
    for p_url in resolved.get("portal_urls", []):
        if is_own_company_portal(p_url):
            parsed = urlparse(p_url)
            favicon_url = f"{parsed.scheme}://{parsed.netloc}/favicon.ico"
            _add_candidate(favicon_url)

    if not candidates:
        if negative_cache is not None:
            _prune_negative_cache(negative_cache, now)
            negative_cache[key] = now
        return None

    own_client = client is None
    active_client = (
        client
        if client is not None
        else httpx.Client(headers=_HEADERS, timeout=3.0, follow_redirects=False, trust_env=False)
    )
    try:
        for cand_url in candidates[:3]:
            try:
                cur_url = cand_url
                resp: httpx.Response | None = None
                for _hop in range(4):
                    if not is_safe_logo_url(cur_url, resolve_dns=(own_client)):
                        resp = None
                        break
                    parsed_c = urlparse(cur_url)
                    referer = f"{parsed_c.scheme}://{parsed_c.netloc}/"
                    resp = active_client.get(cur_url, headers={**_HEADERS, "Referer": referer})
                    if resp.status_code in {301, 302, 303, 307, 308}:
                        loc = (resp.headers.get("location") or "").strip()
                        if not loc:
                            resp = None
                            break
                        cur_url = urljoin(cur_url, loc)
                        continue
                    break
                if resp is None or resp.status_code >= 400:
                    continue
                img_info = detect_image_type(resp.content, resp.headers.get("content-type", ""))
                if img_info is None:
                    continue
                ext, media_type = img_info
                cache_dir.mkdir(parents=True, exist_ok=True)
                target = cache_dir / f"{logo_cache_stem(key)}.{ext}"
                tmp_target = cache_dir / f".{logo_cache_stem(key)}.tmp"
                tmp_target.write_bytes(resp.content)
                tmp_target.replace(target)
                return target, media_type
            except (httpx.HTTPError, OSError):
                continue
    finally:
        if own_client:
            active_client.close()

    if negative_cache is not None:
        _prune_negative_cache(negative_cache, now)
        negative_cache[key] = now
    return None


def build_company_logo_api_url(
    company: str,
    *,
    raw_logo_url: str = "",
    own_portal_url: str = "",
    cached_stems: set[str] | None = None,
) -> str:
    """Return local cached logo proxy URL if any logo source or cached asset exists, else ''."""
    clean_name = str(company or "").strip()
    if not clean_name:
        return ""
    key = normalize_company_key_local(clean_name)
    has_cached = bool(cached_stems and key and logo_cache_stem(key) in cached_stems)
    has_raw = bool(normalize_logo_url(raw_logo_url))
    has_portal = bool(own_portal_url and is_own_company_portal(own_portal_url))
    if has_cached or has_raw or has_portal:
        return f"/api/company-logo?company={quote(clean_name)}"
    return ""
