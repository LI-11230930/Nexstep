/**
 * Job-auto Zero-Knowledge Cloud Relay (Cloudflare Worker + KV)
 *
 * Security model:
 * - Zero knowledge: plaintext resume/job data & encryption passphrase NEVER reach this Worker.
 * - Worker only stores AES-256-GCM ciphertext envelopes (`batch:<pairing_id>`, `actions:<pairing_id>`)
 *   with automatic TTL expiry (`ttl_days`, default 7 days).
 * - `/mobile` serves the standalone WebCrypto client so phones decrypt locally in memory over HTTPS.
 *
 * Required Worker binding:
 * - KV Namespace binding name: `RELAY_KV`
 */

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
};

const MOBILE_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
  "img-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'";

const MAX_BODY_BYTES = 512 * 1024;
const AUTH_TTL_SECONDS = 180 * 86400;

function corsHeadersFor(request, env) {
  const allowOrigin = String((env && env.ALLOWED_ORIGIN) || "").trim();
  const origin = String((request && request.headers.get("origin")) || "").trim();
  const headers = {
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    Vary: "Origin",
  };
  if (allowOrigin && (allowOrigin === "*" || origin === allowOrigin)) {
    headers["Access-Control-Allow-Origin"] = allowOrigin;
  }
  return headers;
}

function constantTimeEqual(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i += 1) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text || "")));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

function extractBearerToken(request) {
  const auth = (request.headers.get("authorization") || "").trim();
  const m = auth.match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
}

async function verifyAuth(request, env, pid, { allowClaim = false } = {}) {
  const token = extractBearerToken(request);
  const configuredToken = String((env && env.RELAY_WRITE_TOKEN) || "").trim();
  if (configuredToken) {
    if (!token || !constantTimeEqual(token, configuredToken)) {
      return jsonResponse({ status: "error", code: "unauthorized", error: "鉴权失败：无效令牌" }, 401, request, env);
    }
    return null;
  }
  if (!token || token.length < 32) {
    return jsonResponse(
      { status: "error", code: "missing_auth", error: "缺少鉴权令牌（需由账户名与端到端密码派生）" },
      401,
      request,
      env,
    );
  }
  const tokenHash = await sha256Hex(token);
  const authKey = `auth:${pid}`;
  const existingHash = await env.RELAY_KV.get(authKey);
  if (!existingHash) {
    if (!allowClaim) {
      return jsonResponse(
        { status: "error", code: "not_found_or_unauthorized", error: "该账户名尚未初始化或鉴权失败" },
        401,
        request,
        env,
      );
    }
    await env.RELAY_KV.put(authKey, tokenHash, { expirationTtl: AUTH_TTL_SECONDS });
    return null;
  }
  if (!constantTimeEqual(tokenHash, existingHash)) {
    return jsonResponse(
      {
        status: "error",
        code: allowClaim ? "pairing_id_taken" : "unauthorized",
        error: allowClaim
          ? "该账户名（pairing_id）已被占用，不允许重复使用，请更换独立账户名或核对原密码。"
          : "鉴权未通过：账户名或端到端密码不匹配。",
      },
      allowClaim ? 409 : 401,
      request,
      env,
    );
  }
  if (allowClaim) {
    await env.RELAY_KV.put(authKey, existingHash, { expirationTtl: AUTH_TTL_SECONDS });
  }
  return null;
}

function jsonResponse(payload, status = 200, request = null, env = null) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...SECURITY_HEADERS,
      ...(request ? corsHeadersFor(request, env) : {}),
    },
  });
}

function parseJsonBody(raw) {
  try {
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function cleanPairingId(raw) {
  const pid = String(raw || "").trim();
  if (!pid || pid.length > 96 || !/^[a-zA-Z0-9._-]+$/.test(pid)) {
    return "";
  }
  return pid;
}

function resolveTtlSeconds(ttlDays) {
  const days = Number(ttlDays);
  const clamped = Number.isFinite(days) ? Math.min(Math.max(Math.round(days), 1), 30) : 7;
  return clamped * 86400;
}

function renderMobileHtml() {
  return `<!doctype html>
<html lang="zh-CN" data-theme="light" data-palette="cobalt">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,viewport-fit=cover" />
  <meta name="theme-color" content="#DFEAFA" id="metaThemeColor" />
  <title>下一站 · Nexstep — 零知识加密审阅端</title>
  <style>
    :root {
      --bg-sky-inner: #DFEAFA;
      --bg-sky-mid: #CAD9EC;
      --bg-sky-outer: #BDCDE2;
      --petal-a: rgba(47, 136, 255, 0.28);
      --petal-b: rgba(18, 85, 220, 0.18);
      --petal-c: rgba(155, 210, 255, 0.36);
      --accent: #1E5FE8;
      --accent-soft: rgba(30, 95, 232, 0.12);
      --accent-border: rgba(30, 95, 232, 0.28);
      --vermilion: #FF5E1A;
      --obsidian: #121317;
      --ink: #111827;
      --ink-secondary: #374151;
      --muted: #64748B;
      --glass: rgba(255, 255, 255, 0.72);
      --glass-strong: rgba(255, 255, 255, 0.88);
      --glass-border: rgba(255, 255, 255, 0.72);
      --glass-line: rgba(15, 23, 42, 0.08);
      --input-bg: rgba(255, 255, 255, 0.78);
      --shadow-card: 0 12px 32px -12px rgba(15, 23, 42, 0.12), 0 1px 2px rgba(15, 23, 42, 0.04);
      --shadow-dock: 0 18px 42px -10px rgba(15, 23, 42, 0.22);
      --ok-bg: rgba(16, 185, 129, 0.12);
      --ok-fg: #047857;
      --ok-solid: #059669;
      --warn-bg: rgba(245, 158, 11, 0.13);
      --warn-fg: #B45309;
      --warn-solid: #D97706;
      --bad-bg: rgba(239, 68, 68, 0.11);
      --bad-fg: #B91C1C;
      --bad-solid: #DC2626;
      --pill-bg: rgba(15, 23, 42, 0.055);
      --pill-fg: #334155;
    }

    html[data-palette="emerald"] {
      --bg-sky-inner: #E1F0EB; --bg-sky-mid: #CBE0D8; --bg-sky-outer: #BCD4CB;
      --petal-a: rgba(45, 212, 191, 0.26); --petal-b: rgba(15, 118, 110, 0.17); --petal-c: rgba(153, 246, 228, 0.34);
      --accent: #0D9488; --accent-soft: rgba(13, 148, 136, 0.12); --accent-border: rgba(13, 148, 136, 0.30);
    }
    html[data-palette="amber"] {
      --bg-sky-inner: #F4EDE3; --bg-sky-mid: #E5DAC9; --bg-sky-outer: #D8CAB6;
      --petal-a: rgba(245, 158, 11, 0.24); --petal-b: rgba(180, 83, 9, 0.15); --petal-c: rgba(253, 230, 138, 0.36);
      --accent: #B45309; --accent-soft: rgba(180, 83, 9, 0.12); --accent-border: rgba(180, 83, 9, 0.30);
    }
    html[data-palette="graphite"] {
      --bg-sky-inner: #E7EBF2; --bg-sky-mid: #D4DBE6; --bg-sky-outer: #C4CDD9;
      --petal-a: rgba(100, 116, 139, 0.22); --petal-b: rgba(51, 65, 85, 0.15); --petal-c: rgba(203, 213, 225, 0.36);
      --accent: #334155; --accent-soft: rgba(51, 65, 85, 0.12); --accent-border: rgba(51, 65, 85, 0.28);
    }

    html[data-theme="dark"] {
      --bg-sky-inner: #131D30; --bg-sky-mid: #0B111E; --bg-sky-outer: #070A12;
      --petal-a: rgba(37, 99, 235, 0.28); --petal-b: rgba(21, 62, 154, 0.24); --petal-c: rgba(96, 165, 250, 0.16);
      --accent: #4F8BFF; --accent-soft: rgba(79, 139, 255, 0.16); --accent-border: rgba(79, 139, 255, 0.34);
      --ink: #F8FAFC;
      --ink-secondary: #CBD5E1;
      --muted: #94A3B8;
      --glass: rgba(17, 23, 36, 0.72);
      --glass-strong: rgba(17, 23, 36, 0.88);
      --glass-border: rgba(255, 255, 255, 0.10);
      --glass-line: rgba(255, 255, 255, 0.08);
      --input-bg: rgba(9, 13, 22, 0.62);
      --shadow-card: 0 18px 40px -14px rgba(0, 0, 0, 0.52), inset 0 1px 0 rgba(255, 255, 255, 0.06);
      --shadow-dock: 0 20px 48px -10px rgba(0, 0, 0, 0.68);
      --ok-bg: rgba(16, 185, 129, 0.16); --ok-fg: #34D399; --ok-solid: #10B981;
      --warn-bg: rgba(245, 158, 11, 0.16); --warn-fg: #FBBF24; --warn-solid: #D97706;
      --bad-bg: rgba(239, 68, 68, 0.16); --bad-fg: #F87171; --bad-solid: #EF4444;
      --pill-bg: rgba(255, 255, 255, 0.075); --pill-fg: #CBD5E1;
    }
    html[data-theme="dark"][data-palette="emerald"] {
      --bg-sky-inner: #0E201D; --bg-sky-mid: #081312; --bg-sky-outer: #050B0A;
      --petal-a: rgba(20, 184, 166, 0.25); --petal-b: rgba(15, 92, 84, 0.24); --petal-c: rgba(94, 234, 212, 0.14);
      --accent: #2DD4BF; --accent-soft: rgba(45, 212, 191, 0.16); --accent-border: rgba(45, 212, 191, 0.34);
    }
    html[data-theme="dark"][data-palette="amber"] {
      --bg-sky-inner: #211912; --bg-sky-mid: #130E0A; --bg-sky-outer: #0B0806;
      --petal-a: rgba(217, 119, 6, 0.24); --petal-b: rgba(124, 62, 11, 0.24); --petal-c: rgba(252, 211, 77, 0.14);
      --accent: #F59E0B; --accent-soft: rgba(245, 158, 11, 0.16); --accent-border: rgba(245, 158, 11, 0.34);
    }
    html[data-theme="dark"][data-palette="graphite"] {
      --bg-sky-inner: #181C24; --bg-sky-mid: #0D1015; --bg-sky-outer: #07080B;
      --petal-a: rgba(71, 85, 105, 0.28); --petal-b: rgba(38, 48, 63, 0.24); --petal-c: rgba(148, 163, 184, 0.15);
      --accent: #94A3B8; --accent-soft: rgba(148, 163, 184, 0.16); --accent-border: rgba(148, 163, 184, 0.32);
    }

    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    html, body { margin: 0; padding: 0; min-height: 100%; }
    body {
      font-family: "Inter", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", system-ui, -apple-system, sans-serif;
      color: var(--ink);
      background: radial-gradient(120% 90% at 50% 0%, var(--bg-sky-inner) 0%, var(--bg-sky-mid) 52%, var(--bg-sky-outer) 100%);
      background-attachment: fixed;
      transition: background 0.35s ease, color 0.25s ease;
      overflow-x: hidden;
    }

    .ambient-layer {
      position: fixed; inset: 0; pointer-events: none; z-index: 0; overflow: hidden;
    }
    .petal {
      position: absolute; border-radius: 999px; filter: blur(72px); opacity: 0.9;
      transition: background 0.45s ease;
    }
    .petal-1 { width: 420px; height: 420px; top: -140px; right: -110px; background: var(--petal-a); }
    .petal-2 { width: 380px; height: 380px; bottom: -120px; left: -120px; background: var(--petal-b); }
    .petal-3 { width: 300px; height: 300px; top: 38%; left: 52%; transform: translateX(-50%); background: var(--petal-c); }

    .shell {
      position: relative; z-index: 1;
      max-width: 760px; margin: 0 auto;
      padding: 18px 16px calc(104px + env(safe-area-inset-bottom, 0px));
    }

    .topbar {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      margin-bottom: 16px; flex-wrap: wrap;
    }
    .brand { display: flex; align-items: center; gap: 11px; }
    .brand-mark {
      width: 38px; height: 38px; flex-shrink: 0; border-radius: 11px;
      box-shadow: 0 8px 20px -6px rgba(18, 19, 23, 0.38);
      display: block;
    }
    .brand-title {
      font-size: 16.5px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.2;
      display: flex; align-items: center; gap: 6px;
    }
    .brand-tag {
      font-size: 10.5px; font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase;
      padding: 2px 7px; border-radius: 999px;
      background: var(--accent-soft); color: var(--accent); border: 1px solid var(--accent-border);
    }
    .brand-sub { font-size: 12px; color: var(--muted); margin-top: 2px; }

    .theme-dock {
      display: flex; align-items: center; gap: 8px;
      padding: 5px 8px; border-radius: 999px;
      background: var(--glass); border: 1px solid var(--glass-border);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      box-shadow: var(--shadow-card);
    }
    .swatch-group { display: flex; align-items: center; gap: 6px; padding: 0 4px; }
    .swatch {
      width: 16px; height: 16px; border-radius: 999px; border: 2px solid transparent;
      cursor: pointer; padding: 0; transition: transform 0.16s ease, box-shadow 0.16s ease;
    }
    .swatch:hover { transform: scale(1.12); }
    .swatch.active { box-shadow: 0 0 0 2px var(--glass-strong), 0 0 0 3.5px var(--accent); transform: scale(1.08); }
    .divider-v { width: 1px; height: 16px; background: var(--glass-line); }
    .mode-btn {
      display: inline-flex; align-items: center; justify-content: center;
      width: 28px; height: 28px; border-radius: 999px; border: none;
      background: transparent; color: var(--ink-secondary); cursor: pointer;
      transition: background 0.18s ease, color 0.18s ease;
    }
    .mode-btn:hover { background: var(--pill-bg); color: var(--ink); }

    .glass-card {
      background: var(--glass);
      border: 1px solid var(--glass-border);
      border-radius: 20px;
      padding: 18px;
      backdrop-filter: blur(22px) saturate(140%);
      -webkit-backdrop-filter: blur(22px) saturate(140%);
      box-shadow: var(--shadow-card);
      margin-bottom: 14px;
      transition: transform 0.2s ease, border-color 0.2s ease, background 0.25s ease;
    }

    .auth-header {
      display: flex; align-items: center; justify-content: space-between; gap: 10px;
      margin-bottom: 14px; flex-wrap: wrap;
    }
    .auth-heading { font-size: 14.5px; font-weight: 650; display: flex; align-items: center; gap: 8px; }
    .e2ee-badge {
      display: inline-flex; align-items: center; gap: 5px;
      font-size: 11.5px; font-weight: 500; color: var(--ok-fg);
      background: var(--ok-bg); padding: 4px 10px; border-radius: 999px;
    }

    .field-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    @media (max-width: 580px) { .field-grid { grid-template-columns: 1fr; } }
    .field label {
      display: block; font-size: 12px; font-weight: 600; color: var(--ink-secondary);
      margin-bottom: 6px; letter-spacing: 0.01em;
    }
    .input-wrap { position: relative; display: flex; align-items: center; }
    .input-wrap input {
      width: 100%; height: 42px; padding: 0 13px; border-radius: 12px;
      border: 1px solid var(--glass-line); background: var(--input-bg);
      color: var(--ink); font-size: 14px; outline: none;
      transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
    }
    .input-wrap input.has-eye { padding-right: 42px; }
    .input-wrap input:focus {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px var(--accent-soft);
      background: var(--glass-strong);
    }
    .eye-btn {
      position: absolute; right: 6px; width: 32px; height: 32px;
      border-radius: 8px; border: none; background: transparent;
      color: var(--muted); cursor: pointer; display: inline-flex;
      align-items: center; justify-content: center;
    }
    .eye-btn:hover { color: var(--ink); background: var(--pill-bg); }

    .auth-footer {
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      margin-top: 14px; flex-wrap: wrap;
    }
    .privacy-note {
      font-size: 11.5px; color: var(--muted); line-height: 1.5; flex: 1; min-width: 200px;
    }
    .btn-primary {
      display: inline-flex; align-items: center; justify-content: center; gap: 8px;
      height: 42px; padding: 0 18px; border-radius: 12px; border: none;
      background: var(--obsidian); color: #FFFFFF;
      font-size: 13.5px; font-weight: 600; cursor: pointer;
      box-shadow: 0 10px 24px -8px rgba(18, 19, 23, 0.45);
      transition: transform 0.15s ease, opacity 0.15s ease, background 0.2s ease;
      white-space: nowrap;
    }
    html[data-theme="dark"] .btn-primary {
      background: var(--accent); color: #FFFFFF;
      box-shadow: 0 10px 24px -8px rgba(30, 95, 232, 0.45);
    }
    html[data-theme="dark"][data-palette="emerald"] .btn-primary,
    html[data-theme="dark"][data-palette="amber"] .btn-primary,
    html[data-theme="dark"][data-palette="emerald"] .fpill.active,
    html[data-theme="dark"][data-palette="amber"] .fpill.active {
      color: #090D16;
    }
    .btn-primary:hover { transform: translateY(-1px); opacity: 0.94; }
    .btn-primary:active { transform: translateY(0); }
    .btn-primary:disabled { opacity: 0.55; cursor: not-allowed; transform: none; }

    .status-banner {
      display: none; align-items: center; gap: 9px;
      padding: 11px 14px; border-radius: 14px; font-size: 13px; line-height: 1.45;
      margin-bottom: 14px; border: 1px solid var(--accent-border);
      background: var(--glass-strong); color: var(--ink);
      backdrop-filter: blur(18px); -webkit-backdrop-filter: blur(18px);
      box-shadow: var(--shadow-card);
    }
    .status-banner.show { display: flex; }
    .status-banner.ok { border-color: rgba(16, 185, 129, 0.35); color: var(--ok-fg); }
    .status-banner.err { border-color: rgba(239, 68, 68, 0.35); color: var(--bad-fg); }

    .toolbar {
      display: none; align-items: center; justify-content: space-between; gap: 10px;
      margin-bottom: 14px; flex-wrap: wrap;
    }
    .toolbar.show { display: flex; }
    .filter-pills { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .fpill {
      border: 1px solid var(--glass-border); background: var(--glass);
      color: var(--ink-secondary); font-size: 12px; font-weight: 550;
      padding: 6px 12px; border-radius: 999px; cursor: pointer;
      backdrop-filter: blur(14px); -webkit-backdrop-filter: blur(14px);
      transition: all 0.16s ease;
    }
    .fpill.active { background: var(--obsidian); color: #FFFFFF; border-color: transparent; }
    html[data-theme="dark"] .fpill.active { background: var(--accent); color: #FFFFFF; }
    .batch-meta { font-size: 12px; color: var(--muted); }

    .job-card { position: relative; padding: 16px 18px; }
    .job-card.state-approved { border-color: rgba(16, 185, 129, 0.42); }
    .job-card.state-later { border-color: rgba(245, 158, 11, 0.42); }
    .job-card.state-rejected { opacity: 0.72; }

    .job-head { display: flex; align-items: flex-start; gap: 12px; }
    .co-avatar {
      width: 42px; height: 42px; border-radius: 12px; flex-shrink: 0;
      display: flex; align-items: center; justify-content: center;
      font-size: 14px; font-weight: 700; letter-spacing: 0.02em;
      border: 1px solid rgba(255, 255, 255, 0.35);
    }
    .job-head-main { flex: 1; min-width: 0; }
    .job-co { font-size: 12.5px; font-weight: 600; color: var(--muted); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .job-title { font-size: 16px; font-weight: 700; letter-spacing: -0.01em; margin: 2px 0 0; line-height: 1.35; color: var(--ink); }
    .score-chip {
      flex-shrink: 0; padding: 5px 10px; border-radius: 11px;
      font-size: 13px; font-weight: 750; font-variant-numeric: tabular-nums;
      background: var(--accent-soft); color: var(--accent); border: 1px solid var(--accent-border);
    }
    .score-chip.high { background: var(--ok-bg); color: var(--ok-fg); border-color: rgba(16, 185, 129, 0.3); }
    .score-chip.mid { background: var(--accent-soft); color: var(--accent); border-color: var(--accent-border); }
    .score-chip.low { background: var(--warn-bg); color: var(--warn-fg); border-color: rgba(245, 158, 11, 0.3); }

    .meta-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-top: 10px; font-size: 12px; color: var(--muted); }
    .chip {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 3px 9px; border-radius: 999px;
      background: var(--pill-bg); color: var(--pill-fg); font-size: 11.5px; font-weight: 500;
    }
    .chip.dec-approved { background: var(--ok-bg); color: var(--ok-fg); font-weight: 650; }
    .chip.dec-later { background: var(--warn-bg); color: var(--warn-fg); font-weight: 650; }
    .chip.dec-rejected { background: var(--bad-bg); color: var(--bad-fg); font-weight: 650; }
    .job-link {
      display: inline-flex; align-items: center; gap: 3px;
      color: var(--accent); text-decoration: none; font-weight: 600; font-size: 12px; margin-left: auto;
    }
    .job-link:hover { text-decoration: underline; }

    .insight-box {
      margin-top: 11px; padding: 10px 12px; border-radius: 12px;
      font-size: 12.5px; line-height: 1.55;
      background: var(--pill-bg); color: var(--ink-secondary);
    }
    .insight-box.gap { margin-top: 8px; background: var(--warn-bg); color: var(--warn-fg); }
    .insight-label { font-weight: 700; margin-right: 4px; }

    .acts {
      display: grid; grid-template-columns: 1.35fr 1fr 1fr; gap: 8px;
      margin-top: 13px; padding-top: 12px; border-top: 1px solid var(--glass-line);
    }
    .act-btn {
      height: 38px; border-radius: 11px; border: 1px solid var(--glass-line);
      background: var(--input-bg); color: var(--ink-secondary);
      font-size: 12.5px; font-weight: 600; cursor: pointer;
      display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      transition: all 0.16s ease;
    }
    .act-btn:hover { border-color: var(--accent-border); color: var(--ink); }
    .act-btn.ok.picked { background: var(--ok-solid); color: #FFFFFF; border-color: transparent; box-shadow: 0 6px 16px -4px rgba(5, 150, 105, 0.45); }
    .act-btn.warn.picked { background: var(--warn-solid); color: #FFFFFF; border-color: transparent; box-shadow: 0 6px 16px -4px rgba(217, 119, 6, 0.45); }
    .act-btn.bad.picked { background: var(--bad-solid); color: #FFFFFF; border-color: transparent; box-shadow: 0 6px 16px -4px rgba(220, 38, 38, 0.42); }

    .empty-state { text-align: center; padding: 36px 20px; color: var(--muted); }
    .empty-title { font-size: 14.5px; font-weight: 650; color: var(--ink); margin-bottom: 6px; }
    .empty-desc { font-size: 12.5px; line-height: 1.6; max-width: 420px; margin: 0 auto; }

    .submit-dock {
      position: fixed; left: 50%; bottom: calc(16px + env(safe-area-inset-bottom, 0px));
      transform: translate(-50%, 120%); opacity: 0; pointer-events: none;
      width: min(728px, calc(100% - 28px)); z-index: 30;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
      padding: 10px 12px 10px 16px; border-radius: 18px;
      background: var(--glass-strong); border: 1px solid var(--glass-border);
      backdrop-filter: blur(24px) saturate(160%); -webkit-backdrop-filter: blur(24px) saturate(160%);
      box-shadow: var(--shadow-dock);
      transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.22s ease;
    }
    .submit-dock.show { transform: translate(-50%, 0); opacity: 1; pointer-events: auto; }
    .dock-summary { font-size: 13px; font-weight: 650; color: var(--ink); }
    .dock-sub { font-size: 11.5px; color: var(--muted); margin-top: 2px; }
    .btn-submit {
      height: 40px; padding: 0 18px; border-radius: 12px; border: none;
      background: var(--vermilion); color: #FFFFFF;
      font-size: 13px; font-weight: 700; cursor: pointer; white-space: nowrap;
      box-shadow: 0 10px 22px -6px rgba(255, 94, 26, 0.52);
      transition: transform 0.15s ease, opacity 0.15s ease;
    }
    .btn-submit:hover { transform: translateY(-1px); opacity: 0.94; }
    .btn-submit:disabled { opacity: 0.6; cursor: not-allowed; }
  </style>
</head>
<body>
  <div class="ambient-layer" aria-hidden="true">
    <div class="petal petal-1"></div>
    <div class="petal petal-2"></div>
    <div class="petal petal-3"></div>
  </div>

  <div class="shell">
    <header class="topbar">
      <div class="brand">
        <svg class="brand-mark" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <rect width="64" height="64" rx="16" fill="#121317"/>
          <path d="M18 46V18H24.6L39.4 37.8V18H46V46H39.4L24.6 26.2V46H18Z" fill="#FFFFFF"/>
          <circle cx="48.5" cy="15.5" r="5" fill="#FF5E1A"/>
        </svg>
        <div>
          <div class="brand-title">
            <span>下一站 · Nexstep</span>
            <span class="brand-tag">E2EE Relay</span>
          </div>
          <div class="brand-sub">零知识端到端加密审阅端 · 仅本地内存解密</div>
        </div>
      </div>

      <div class="theme-dock" role="toolbar" aria-label="外观与主题切换">
        <div class="swatch-group" id="paletteSwatches">
          <button type="button" class="swatch active" data-palette="cobalt" title="钴蓝 · 空间极光" style="background:#1E5FE8;"></button>
          <button type="button" class="swatch" data-palette="emerald" title="松石 · 矿物翡翠" style="background:#0D9488;"></button>
          <button type="button" class="swatch" data-palette="amber" title="暖珀 · 沙金矿石" style="background:#B45309;"></button>
          <button type="button" class="swatch" data-palette="graphite" title="石墨 · 纯粹单色" style="background:#334155;"></button>
        </div>
        <div class="divider-v"></div>
        <button type="button" class="mode-btn" id="btnThemeToggle" title="切换浅色 / 深色模式" aria-label="切换浅色或深色模式">
          <svg id="iconSun" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="display:none;">
            <circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>
          </svg>
          <svg id="iconMoon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>
          </svg>
        </button>
      </div>
    </header>

    <section class="glass-card" aria-label="配对与解锁">
      <div class="auth-header">
        <div class="auth-heading">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>
          </svg>
          <span>配对验证与密文拉取</span>
        </div>
        <span class="e2ee-badge">AES-256-GCM · Zero-Knowledge</span>
      </div>

      <div class="field-grid">
        <div class="field">
          <label for="pid">设备配对 ID（账号）</label>
          <div class="input-wrap">
            <input id="pid" placeholder="例如：my-phone-01" autocomplete="username" />
          </div>
        </div>
        <div class="field">
          <label for="sec">端到端配对口令（密码）</label>
          <div class="input-wrap">
            <input id="sec" class="has-eye" type="password" placeholder="与桌面端「云端中继」口令一致" autocomplete="current-password" />
            <button type="button" class="eye-btn" id="btnToggleSec" title="显示或隐藏口令" aria-label="显示或隐藏口令">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>
              </svg>
            </button>
          </div>
        </div>
      </div>

      <div class="auth-footer">
        <div class="privacy-note">账户名独立唯一，绑定后不可被其他密码重复占用；口令只保留在当前页面内存，刷新即清空。</div>
        <button type="button" class="btn-primary" id="btnPull">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line>
          </svg>
          <span>拉取并本地解密</span>
        </button>
      </div>
    </section>

    <div id="statusMsg" class="status-banner" role="status" aria-live="polite"></div>

    <div id="toolbar" class="toolbar">
      <div class="filter-pills" id="filterPills">
        <button type="button" class="fpill active" data-filter="all">全部</button>
        <button type="button" class="fpill" data-filter="pending">未处理</button>
        <button type="button" class="fpill" data-filter="approved">已通过</button>
        <button type="button" class="fpill" data-filter="later">暂缓</button>
        <button type="button" class="fpill" data-filter="rejected">不考虑</button>
      </div>
      <div class="batch-meta" id="batchMeta"></div>
    </div>

    <main id="jobsList"></main>
  </div>

  <div id="submitDock" class="submit-dock" role="region" aria-label="提交审批决策">
    <div>
      <div class="dock-summary">已标记 <span id="actCnt">0</span> 条岗位决策</div>
      <div class="dock-sub" id="dockBreakdown">通过 0 · 暂缓 0 · 不考虑 0</div>
    </div>
    <button type="button" class="btn-submit" id="btnFlush">加密回传至云端</button>
  </div>

<script>
(() => {
  const el = (id) => document.getElementById(id);
  const enc = new TextEncoder();
  const dec = new TextDecoder();

  const THEME_KEY = 'nextstop_relay_theme';
  const PALETTE_KEY = 'nextstop_relay_palette';
  const PID_KEY = 'nextstop_relay_last_pid';
  const SKY_COLORS = {
    light: { cobalt: '#DFEAFA', emerald: '#E1F0EB', amber: '#F4EDE3', graphite: '#E7EBF2' },
    dark: { cobalt: '#131D30', emerald: '#0E201D', amber: '#211912', graphite: '#181C24' },
  };
  function applyAppearance(theme, palette) {
    const t = theme === 'dark' ? 'dark' : 'light';
    const p = ['cobalt', 'emerald', 'amber', 'graphite'].includes(palette) ? palette : 'cobalt';
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.setAttribute('data-palette', p);
    const meta = el('metaThemeColor');
    if (meta) meta.setAttribute('content', SKY_COLORS[t][p]);
    el('iconSun').style.display = t === 'dark' ? 'block' : 'none';
    el('iconMoon').style.display = t === 'dark' ? 'none' : 'block';
    document.querySelectorAll('#paletteSwatches .swatch').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-palette') === p);
    });
    try { localStorage.setItem(THEME_KEY, t); localStorage.setItem(PALETTE_KEY, p); } catch (_) {}
  }
  const initTheme = (() => {
    try { return localStorage.getItem(THEME_KEY) || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'); } catch (_) { return 'light'; }
  })();
  const initPalette = (() => {
    try { return localStorage.getItem(PALETTE_KEY) || 'cobalt'; } catch (_) { return 'cobalt'; }
  })();
  applyAppearance(initTheme, initPalette);

  el('btnThemeToggle').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const pal = document.documentElement.getAttribute('data-palette');
    applyAppearance(cur === 'dark' ? 'light' : 'dark', pal);
  });
  document.querySelectorAll('#paletteSwatches .swatch').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyAppearance(document.documentElement.getAttribute('data-theme'), btn.getAttribute('data-palette'));
    });
  });

  el('btnToggleSec').addEventListener('click', () => {
    const inp = el('sec');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });
  const qsPid = new URLSearchParams(window.location.search).get('pairing_id');
  if (qsPid) {
    el('pid').value = qsPid;
  } else {
    try { const savedPid = localStorage.getItem(PID_KEY); if (savedPid) el('pid').value = savedPid; } catch (_) {}
  }

  const b64uToBytes = (str) => {
    const pad = '='.repeat((4 - (str.length % 4)) % 4);
    const bin = atob((str + pad).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const bytesToB64u = (bytes) => {
    let bin = '';
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
  };
  const KDF_NAME = 'PBKDF2-SHA256';
  const KDF_ITERATIONS = 600000;
  const MAX_KDF_ITERATIONS = 2000000;

  function buildAadV2(v, alg, pid, kdf, iter, saltB64, createdAt) {
    return enc.encode('v=' + v + '|alg=' + alg + '|pid=' + pid + '|kdf=' + kdf + '|iter=' + iter + '|salt=' + saltB64 + '|created_at=' + createdAt);
  }
  async function deriveAesKeyV1(secret) {
    if (!window.crypto || !crypto.subtle) throw new Error('当前浏览器不支持 WebCrypto（请使用 HTTPS 访问）');
    const raw = enc.encode((secret || '').trim());
    if (!raw.length) throw new Error('请先输入端到端加密口令');
    const digest = await crypto.subtle.digest('SHA-256', raw);
    return crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['decrypt']);
  }
  async function deriveAesKeyV2(secret, saltBytes, iterations) {
    if (!window.crypto || !crypto.subtle) throw new Error('当前浏览器不支持 WebCrypto（请使用 HTTPS 访问）');
    const clean = (secret || '').trim();
    if (!clean) throw new Error('请先输入端到端加密口令');
    if (iterations < 100000 || iterations > MAX_KDF_ITERATIONS) throw new Error('不支持的 KDF 迭代次数');
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(clean), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations }, baseKey, 256);
    return crypto.subtle.importKey('raw', bits, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  }
  async function openEnvelope(envelope, secret) {
    if (!envelope || envelope.alg !== 'AES-256-GCM') throw new Error('无效密文格式');
    const iv = b64uToBytes(String(envelope.nonce || ''));
    const ct = b64uToBytes(String(envelope.ciphertext || ''));
    const pid = String(envelope.pairing_id || '');
    const ver = Number(envelope.v || 1);
    let key;
    const params = { name: 'AES-GCM', iv, tagLength: 128 };
    if (ver >= 2 || envelope.kdf === KDF_NAME) {
      const kdf = String(envelope.kdf || KDF_NAME);
      if (kdf !== KDF_NAME) throw new Error('不支持的 KDF 算法');
      const iter = Number(envelope.iterations || KDF_ITERATIONS);
      const saltB64 = String(envelope.salt || '');
      const saltBytes = b64uToBytes(saltB64);
      const createdAt = String(envelope.created_at || '');
      key = await deriveAesKeyV2(secret, saltBytes, iter);
      params.additionalData = buildAadV2(ver, 'AES-256-GCM', pid, kdf, iter, saltB64, createdAt);
    } else {
      key = await deriveAesKeyV1(secret);
      if (pid) params.additionalData = enc.encode(pid);
    }
    const plain = await crypto.subtle.decrypt(params, key, ct);
    return JSON.parse(dec.decode(plain));
  }
  const authTokCache = new Map();
  async function deriveAuthToken(secret, pairingId) {
    const cleanSecret = (secret || '').trim();
    const cleanPid = (pairingId || '').trim();
    if (!cleanSecret || !cleanPid) return '';
    const ck = cleanPid + '\\0' + cleanSecret;
    if (authTokCache.has(ck)) return authTokCache.get(ck);
    const saltBuf = await crypto.subtle.digest('SHA-256', enc.encode('job-auto-relay-auth:v2:' + cleanPid));
    const baseKey = await crypto.subtle.importKey('raw', enc.encode(cleanSecret), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(saltBuf), iterations: KDF_ITERATIONS }, baseKey, 256);
    const tok = Array.from(new Uint8Array(bits), (b) => b.toString(16).padStart(2, '0')).join('');
    authTokCache.set(ck, tok);
    return tok;
  }
  async function sealEnvelope(data, secret, pairingId) {
    const saltBytes = crypto.getRandomValues(new Uint8Array(16));
    const saltB64 = bytesToB64u(saltBytes);
    const createdAt = new Date().toISOString();
    const key = await deriveAesKeyV2(secret, saltBytes, KDF_ITERATIONS);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = enc.encode(JSON.stringify(data));
    const params = {
      name: 'AES-GCM', iv, tagLength: 128,
      additionalData: buildAadV2(2, 'AES-256-GCM', pairingId, KDF_NAME, KDF_ITERATIONS, saltB64, createdAt),
    };
    const ctBuf = await crypto.subtle.encrypt(params, key, plain);
    return {
      v: 2, alg: 'AES-256-GCM', kdf: KDF_NAME, iterations: KDF_ITERATIONS, salt: saltB64,
      pairing_id: pairingId, created_at: createdAt,
      nonce: bytesToB64u(iv), ciphertext: bytesToB64u(new Uint8Array(ctBuf)),
    };
  }

  const GEO_PREFIXES = ['北京', '上海', '广州', '深圳', '杭州', '成都', '南京', '武汉', '西安', '苏州', '重庆', '天津', '厦门', '青岛', '中国'];
  const AVATAR_TONES = [
    ['rgba(30,95,232,0.14)', '#1E5FE8'],
    ['rgba(13,148,136,0.14)', '#0D9488'],
    ['rgba(180,83,9,0.14)', '#B45309'],
    ['rgba(124,58,237,0.14)', '#7C3AED'],
    ['rgba(219,39,119,0.14)', '#BE185D'],
    ['rgba(51,65,85,0.14)', '#334155'],
  ];
  function companyMonogram(name) {
    let clean = String(name || '岗').trim().replace(/[（(].*?[）)]/g, '');
    for (const geo of GEO_PREFIXES) {
      if (clean.startsWith(geo) && clean.length > geo.length + 1) {
        clean = clean.slice(geo.length).replace(/^[市省自治区]+/, '');
        break;
      }
    }
    clean = clean.replace(/(股份)?有限公司|科技|网络|信息|技术|集团/g, '').trim() || String(name || '岗').trim();
    return clean.slice(0, 2).toUpperCase();
  }
  function avatarTone(name) {
    let h = 0;
    const s = String(name || '');
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return AVATAR_TONES[h % AVATAR_TONES.length];
  }

  const pendingActions = new Map();
  let itemsCache = [];
  let activeFilter = 'all';
  let lastGeneratedAt = '';
  const DEC_LABEL = { approved: '已选：通过入队列', later: '已选：暂缓', rejected: '已选：不考虑' };

  function showStatus(msg, tone) {
    const b = el('statusMsg');
    b.textContent = msg;
    b.className = 'status-banner show' + (tone ? ' ' + tone : '');
  }

  function updateDock() {
    let okN = 0, laterN = 0, badN = 0;
    pendingActions.forEach((v) => {
      if (v.decision === 'approved') okN += 1;
      else if (v.decision === 'later') laterN += 1;
      else if (v.decision === 'rejected') badN += 1;
    });
    el('actCnt').textContent = String(pendingActions.size);
    el('dockBreakdown').textContent = '通过 ' + okN + ' · 暂缓 ' + laterN + ' · 不考虑 ' + badN;
    el('submitDock').classList.toggle('show', pendingActions.size > 0);
  }

  document.querySelectorAll('#filterPills .fpill').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.getAttribute('data-filter') || 'all';
      document.querySelectorAll('#filterPills .fpill').forEach((b) => {
        b.classList.toggle('active', b === btn);
      });
      renderJobs();
    });
  });

  function renderJobs() {
    const box = el('jobsList');
    box.replaceChildren();
    el('toolbar').classList.toggle('show', itemsCache.length > 0);
    if (itemsCache.length > 0) {
      el('batchMeta').textContent = '共 ' + itemsCache.length + ' 条 · 生成于 ' + (lastGeneratedAt || '-');
    }

    if (!itemsCache.length) {
      const card = document.createElement('div');
      card.className = 'glass-card empty-state';
      const t = document.createElement('div');
      t.className = 'empty-title';
      t.textContent = '暂无待审岗位批次';
      const d = document.createElement('div');
      d.className = 'empty-desc';
      d.textContent = '请先在桌面端「下一站 · 设置 → 云端中继」点击「立即加密推送到云端」，再回来拉取解密。';
      card.appendChild(t);
      card.appendChild(d);
      box.appendChild(card);
      return;
    }

    const filtered = itemsCache.filter((p) => {
      const pid = p.package_id || p.id;
      const picked = pendingActions.get(pid)?.decision || '';
      if (activeFilter === 'all') return true;
      if (activeFilter === 'pending') return !picked;
      return picked === activeFilter;
    });

    if (!filtered.length) {
      const card = document.createElement('div');
      card.className = 'glass-card empty-state';
      const t = document.createElement('div');
      t.className = 'empty-title';
      t.textContent = '当前筛选分类下没有岗位';
      const d = document.createElement('div');
      d.className = 'empty-desc';
      d.textContent = '点击上方「全部」查看本批次的全部待审岗位。';
      card.appendChild(t);
      card.appendChild(d);
      box.appendChild(card);
      return;
    }

    filtered.forEach((p) => {
      const pid = p.package_id || p.id;
      const picked = pendingActions.get(pid)?.decision || '';
      const rawUrl = String(p.url || '').trim();
      const safeUrl = /^https?:\\/\\//i.test(rawUrl) ? rawUrl : '';

      const card = document.createElement('article');
      card.className = 'glass-card job-card' + (picked ? ' state-' + picked : '');

      const head = document.createElement('div');
      head.className = 'job-head';

      const [avBg, avFg] = avatarTone(p.company);
      const av = document.createElement('div');
      av.className = 'co-avatar';
      av.style.background = avBg;
      av.style.color = avFg;
      av.textContent = companyMonogram(p.company);
      head.appendChild(av);

      const main = document.createElement('div');
      main.className = 'job-head-main';
      const co = document.createElement('div');
      co.className = 'job-co';
      co.textContent = String(p.company || '未知公司');
      const title = document.createElement('div');
      title.className = 'job-title';
      title.textContent = String(p.title || '未命名岗位');
      main.appendChild(co);
      main.appendChild(title);
      head.appendChild(main);

      const numScore = Number(p.score);
      const scoreChip = document.createElement('div');
      scoreChip.className = 'score-chip ' + (Number.isFinite(numScore) ? (numScore >= 85 ? 'high' : numScore >= 70 ? 'mid' : 'low') : 'mid');
      scoreChip.textContent = (p.score ?? '--') + ' 分';
      head.appendChild(scoreChip);
      card.appendChild(head);

      const meta = document.createElement('div');
      meta.className = 'meta-row';
      const addChip = (text, extraCls) => {
        const sp = document.createElement('span');
        sp.className = 'chip' + (extraCls ? ' ' + extraCls : '');
        sp.textContent = text;
        meta.appendChild(sp);
      };
      addChip(String(p.job_type || '校招'));
      addChip((p.cities || []).join(' / ') || '城市未标注');
      if (p.deadline) addChip('截止 ' + String(p.deadline));
      if (p.source) addChip(String(p.source));
      if (picked) addChip(DEC_LABEL[picked] || picked, 'dec-' + picked);
      if (safeUrl) {
        const a = document.createElement('a');
        a.className = 'job-link';
        a.href = safeUrl;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = '原岗位 ↗';
        meta.appendChild(a);
      }
      card.appendChild(meta);

      if ((p.reasons || []).length) {
        const rBox = document.createElement('div');
        rBox.className = 'insight-box';
        const rLab = document.createElement('span');
        rLab.className = 'insight-label';
        rLab.textContent = '匹配亮点：';
        rBox.appendChild(rLab);
        rBox.appendChild(document.createTextNode(p.reasons.join('；')));
        card.appendChild(rBox);
      }
      if ((p.gaps || []).length) {
        const gBox = document.createElement('div');
        gBox.className = 'insight-box gap';
        const gLab = document.createElement('span');
        gLab.className = 'insight-label';
        gLab.textContent = '短板提示：';
        gBox.appendChild(gLab);
        gBox.appendChild(document.createTextNode(p.gaps.join('；')));
        card.appendChild(gBox);
      }

      const acts = document.createElement('div');
      acts.className = 'acts';
      [
        ['approved', '✓ 通过入队列', 'ok'],
        ['later', '◷ 暂缓', 'warn'],
        ['rejected', '✕ 不考虑', 'bad'],
      ].forEach(([act, label, cls]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'act-btn ' + cls + (picked === act ? ' picked' : '');
        b.textContent = label;
        b.addEventListener('click', () => {
          if (picked === act) {
            pendingActions.delete(pid);
          } else {
            pendingActions.set(pid, { package_id: pid, decision: act, reason: 'mobile_relay_' + act });
          }
          updateDock();
          renderJobs();
        });
        acts.appendChild(b);
      });
      card.appendChild(acts);
      box.appendChild(card);
    });
  }

  function formatRelayError(err, phase) {
    const raw = String((err && err.message) || err || '');
    const name = String((err && err.name) || '');
    if (name === 'OperationError' || /OperationError/i.test(raw)) {
      return '解密失败：账户名（配对 ID）或端到端密码不匹配，请核对后重试；如桌面端已更换密码，请先在桌面端重新「立即加密推送到云端」。';
    }
    if (/pairing_id_taken|已被占用|HTTP 409/i.test(raw)) {
      return '该账户名已被占用且与当前密码不匹配，不允许重复使用或覆盖他人数据，请更换独立账户名或核对原密码。';
    }
    if (/HTTP 401|Unauthorized|鉴权/i.test(raw)) {
      return '鉴权未通过：请确认账户名与端到端密码完整正确。';
    }
    if (/Failed to fetch|NetworkError|Load failed/i.test(raw)) {
      return '网络连接失败：无法连接云端中继服务，请检查网络后重试。';
    }
    return (phase === 'submit' ? '提交失败：' : '拉取或解密失败：') + (raw || '未知错误');
  }

  async function pullAndDecrypt() {
    const btn = el('btnPull');
    try {
      const pairingId = (el('pid').value || '').trim();
      const secret = el('sec').value || '';
      if (!pairingId) throw new Error('请输入设备配对 ID（账户名）');
      try { localStorage.setItem(PID_KEY, pairingId); } catch (_) {}
      btn.disabled = true;
      showStatus('正在拉取云端密文并在本机浏览器解密...', '');
      const authToken = await deriveAuthToken(secret, pairingId);
      const headers = authToken ? { Authorization: 'Bearer ' + authToken } : {};
      const resp = await fetch(window.location.origin + '/pull-batch?pairing_id=' + encodeURIComponent(pairingId), { headers });
      if (!resp.ok) {
        let errMsg = 'HTTP ' + resp.status;
        try { const ej = await resp.json(); if (ej && ej.error) errMsg = ej.error; } catch (_) {}
        throw new Error(errMsg);
      }
      const data = await resp.json();
      if (!data.envelope) {
        itemsCache = [];
        lastGeneratedAt = '';
        renderJobs();
        showStatus('云端当前没有该账户名的待审密文批次，请核对账户名或先在桌面端推送。', '');
        return;
      }
      const opened = await openEnvelope(data.envelope, secret);
      itemsCache = opened.items || [];
      lastGeneratedAt = opened.generated_at || '-';
      renderJobs();
      showStatus('本地解密成功：共 ' + itemsCache.length + ' 条待审岗位（生成于 ' + lastGeneratedAt + '）。', 'ok');
    } catch (err) {
      showStatus(formatRelayError(err, 'pull'), 'err');
    } finally {
      btn.disabled = false;
    }
  }

  el('btnPull').addEventListener('click', pullAndDecrypt);
  ['pid', 'sec'].forEach((id) => {
    el(id).addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); pullAndDecrypt(); }
    });
  });

  el('btnFlush').addEventListener('click', async () => {
    const btn = el('btnFlush');
    try {
      const pairingId = (el('pid').value || '').trim();
      const secret = el('sec').value || '';
      const actions = Array.from(pendingActions.values());
      if (!actions.length) return;
      btn.disabled = true;
      showStatus('正在加密并回传 ' + actions.length + ' 条审批决策...', '');
      const envelope = await sealEnvelope({ actions, submitted_at: new Date().toISOString() }, secret, pairingId);
      const authToken = await deriveAuthToken(secret, pairingId);
      const headers = { 'Content-Type': 'application/json' };
      if (authToken) headers['Authorization'] = 'Bearer ' + authToken;
      const resp = await fetch(window.location.origin + '/ack-actions', {
        method: 'POST', headers,
        body: JSON.stringify({ envelope }),
      });
      if (!resp.ok) {
        let errMsg = 'HTTP ' + resp.status;
        try { const ej = await resp.json(); if (ej && ej.error) errMsg = ej.error; } catch (_) {}
        throw new Error(errMsg);
      }
      showStatus('已加密回传 ' + actions.length + ' 条审批决定，回桌面端「下一站」点击「拉取手机端审批结果」即可同步入列。', 'ok');
      pendingActions.clear();
      updateDock();
      renderJobs();
    } catch (err) {
      showStatus(formatRelayError(err, 'submit'), 'err');
    } finally {
      btn.disabled = false;
    }
  });
})();
</script>
</body>
</html>`;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...SECURITY_HEADERS, ...corsHeadersFor(request, env) } });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";

    if (request.method === "GET" && (path === "/health" || (path === "/" && !(request.headers.get("accept") || "").includes("text/html")))) {
      return jsonResponse(
        {
          status: "ok",
          provider: "cloudflare_worker_kv",
          service: "job-auto-relay",
          kv_bound: Boolean(env && env.RELAY_KV),
        },
        200,
        request,
        env,
      );
    }

    if (request.method === "GET" && (path === "/mobile" || path === "/")) {
      return new Response(renderMobileHtml(), {
        status: 200,
        headers: {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "Content-Security-Policy": MOBILE_CSP,
          ...SECURITY_HEADERS,
        },
      });
    }

    if (!env || !env.RELAY_KV) {
      return jsonResponse({ status: "error", error: "Missing RELAY_KV namespace binding" }, 500, request, env);
    }

    if (request.method === "GET" && path === "/check-pairing") {
      const pid = cleanPairingId(url.searchParams.get("pairing_id"));
      if (!pid) {
        return jsonResponse(
          { status: "error", code: "invalid_pairing_id", error: "账户名格式无效（仅支持字母、数字、点、下划线、短横线）" },
          400,
          request,
          env,
        );
      }
      const existingHash = await env.RELAY_KV.get(`auth:${pid}`);
      if (!existingHash) {
        const existingBatch = await env.RELAY_KV.get(`batch:${pid}`);
        if (!existingBatch) {
          return jsonResponse({ status: "ok", state: "available", pairing_id: pid, message: "该账户名可用" }, 200, request, env);
        }
        return jsonResponse(
          {
            status: "conflict",
            state: "taken",
            code: "pairing_id_taken",
            pairing_id: pid,
            error: "该账户名（pairing_id）已被占用，不允许重复使用，请更换独立账户名或核对原密码。",
          },
          409,
          request,
          env,
        );
      }
      const token = extractBearerToken(request);
      if (token && token.length >= 32) {
        const tokenHash = await sha256Hex(token);
        if (constantTimeEqual(tokenHash, existingHash)) {
          return jsonResponse({ status: "ok", state: "owned", pairing_id: pid, message: "账户名校验通过" }, 200, request, env);
        }
      }
      return jsonResponse(
        {
          status: "conflict",
          state: "taken",
          code: "pairing_id_taken",
          pairing_id: pid,
          error: "该账户名（pairing_id）已被占用，不允许重复使用，请更换独立账户名或核对原密码。",
        },
        409,
        request,
        env,
      );
    }

    if (request.method === "POST" && path === "/push-batch") {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return jsonResponse({ status: "error", error: "Envelope exceeds 512KB limit" }, 413, request, env);
      }
      const body = parseJsonBody(raw);
      if (!body) {
        return jsonResponse({ status: "error", error: "Invalid JSON body" }, 400, request, env);
      }
      const envelope = body.envelope;
      const pid = cleanPairingId(envelope && envelope.pairing_id);
      if (!pid || !envelope || envelope.alg !== "AES-256-GCM" || !envelope.ciphertext) {
        return jsonResponse({ status: "error", error: "Invalid AES-256-GCM envelope or pairing_id" }, 400, request, env);
      }
      const ttl = resolveTtlSeconds(body.ttl_days);
      const authErr = await verifyAuth(request, env, pid, { allowClaim: true });
      if (authErr) return authErr;
      await env.RELAY_KV.put(`batch:${pid}`, JSON.stringify(envelope), { expirationTtl: ttl });
      return jsonResponse({ status: "ok", pairing_id: pid, ttl_seconds: ttl }, 200, request, env);
    }

    if (request.method === "GET" && path === "/pull-batch") {
      const pid = cleanPairingId(url.searchParams.get("pairing_id"));
      if (!pid) return jsonResponse({ status: "error", error: "Invalid pairing_id" }, 400, request, env);
      const authErr = await verifyAuth(request, env, pid, { allowClaim: false });
      if (authErr) return authErr;
      const envelope = await env.RELAY_KV.get(`batch:${pid}`, { type: "json" });
      if (!envelope) return jsonResponse({ status: "empty", envelope: null }, 200, request, env);
      return jsonResponse({ status: "ok", envelope }, 200, request, env);
    }

    if (request.method === "POST" && path === "/ack-actions") {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return jsonResponse({ status: "error", error: "Envelope exceeds 512KB limit" }, 413, request, env);
      }
      const body = parseJsonBody(raw);
      if (!body) {
        return jsonResponse({ status: "error", error: "Invalid JSON body" }, 400, request, env);
      }
      const envelope = body.envelope;
      const pid = cleanPairingId(envelope && envelope.pairing_id);
      if (!pid || !envelope || envelope.alg !== "AES-256-GCM" || !envelope.ciphertext) {
        return jsonResponse({ status: "error", error: "Invalid AES-256-GCM envelope or pairing_id" }, 400, request, env);
      }
      const authErr = await verifyAuth(request, env, pid, { allowClaim: false });
      if (authErr) return authErr;
      const existing = (await env.RELAY_KV.get(`actions:${pid}`, { type: "json" })) || [];
      const queue = Array.isArray(existing) ? existing.slice(-19) : [existing];
      queue.push(envelope);
      await env.RELAY_KV.put(`actions:${pid}`, JSON.stringify(queue), { expirationTtl: 7 * 86400 });
      return jsonResponse({ status: "ok", pairing_id: pid, queued: queue.length }, 200, request, env);
    }

    if (request.method === "GET" && path === "/pull-actions") {
      const pid = cleanPairingId(url.searchParams.get("pairing_id"));
      if (!pid) return jsonResponse({ status: "error", error: "Invalid pairing_id" }, 400, request, env);
      const authErr = await verifyAuth(request, env, pid, { allowClaim: false });
      if (authErr) return authErr;
      const stored = await env.RELAY_KV.get(`actions:${pid}`, { type: "json" });
      if (!stored) return jsonResponse({ status: "empty", envelope: null, envelopes: [] }, 200, request, env);
      const envelopes = Array.isArray(stored) ? stored : [stored];
      return jsonResponse(
        {
          status: "ok",
          envelope: envelopes[envelopes.length - 1] || null,
          envelopes,
        },
        200,
        request,
        env,
      );
    }

    if (request.method === "POST" && path === "/ack-consumed") {
      const raw = await request.text();
      if (raw.length > MAX_BODY_BYTES) {
        return jsonResponse({ status: "error", error: "Payload exceeds 512KB limit" }, 413, request, env);
      }
      const body = parseJsonBody(raw);
      const pid = cleanPairingId(body && body.pairing_id);
      if (!pid) return jsonResponse({ status: "error", error: "Invalid pairing_id" }, 400, request, env);
      const authErr = await verifyAuth(request, env, pid, { allowClaim: false });
      if (authErr) return authErr;
      await env.RELAY_KV.delete(`actions:${pid}`);
      return jsonResponse({ status: "ok", pairing_id: pid, cleared: true }, 200, request, env);
    }

    return jsonResponse({ status: "not_found" }, 404, request, env);
  },
};
