"""Release readiness tests for v1.0.0: E2EE cloud relay loop, WebCrypto interop, calendar view, autofill bundle & packaging metadata."""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tomllib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from job_agent import __version__ as pkg_version
from job_agent.cloud_relay import (
    open_payload,
    pull_and_apply_relay_actions,
    push_packages_to_relay,
    seal_payload,
)
from job_agent.config import CloudRelayConfig, UserConfig
from job_agent.db import Database
from job_agent.demo_seed import seed_demo_workspace
from job_agent.relay_mobile_ui import render_relay_mobile_html
from job_agent.stage3.review_server import create_review_app
from job_agent.stage5.daily_cycle import run_daily_cycle


def _repo_root() -> Path:
    return Path(__file__).resolve().parents[1]


def test_version_alignment_and_release_workflow_contracts() -> None:
    root = _repo_root()
    pyproject = tomllib.loads((root / "pyproject.toml").read_text(encoding="utf-8"))
    py_ver = pyproject["project"]["version"]
    desktop_pkg = json.loads((root / "desktop" / "package.json").read_text(encoding="utf-8"))
    ext_manifest = json.loads(
        (root / "extensions" / "job_auto_collector" / "manifest.json").read_text(encoding="utf-8")
    )

    assert pkg_version == "1.4.2"
    assert py_ver == "1.4.2"
    assert desktop_pkg["version"] == "1.4.2"
    assert ext_manifest["version"] == "1.4.2"

    workflow = (root / ".github" / "workflows" / "release.yml").read_text(encoding="utf-8")
    assert "pytest -v" in workflow
    assert "ruff check" in workflow
    assert "electron-builder --win portable nsis" in workflow
    assert "SHA256SUMS.txt" in workflow


def test_python_and_real_worker_js_webcrypto_interop(tmp_path: Path) -> None:
    node_bin = shutil.which("node")
    if not node_bin:
        pytest.skip("Node.js not installed")

    from job_agent.cloud_relay import derive_relay_auth_token

    secret = "cross-runtime-relay-secret-2026"
    pairing_id = "pair-interop-01"
    py_packet = {
        "schema": "job-auto.relay.batch.v1",
        "items": [
            {"package_id": 101, "company": "示例会计师事务所", "title": "审计助理", "score": 93}
        ],
    }
    py_env = seal_payload(py_packet, secret, pairing_id=pairing_id)
    assert py_env["v"] == 2
    assert py_env["kdf"] == "PBKDF2-SHA256"
    assert py_env["iterations"] == 600_000
    assert py_env["salt"]

    py_auth_tok = derive_relay_auth_token(secret, pairing_id)
    worker_path = _repo_root() / "deploy" / "cloudflare-worker" / "worker.js"
    worker_src = worker_path.read_text(encoding="utf-8")
    mobile_html = render_relay_mobile_html()

    # Extract actual inline crypto functions from rendered mobile HTML inside worker.js
    in_path = tmp_path / "py_env.json"
    out_path = tmp_path / "js_actions_env.json"
    in_path.write_text(json.dumps(py_env, ensure_ascii=False), encoding="utf-8")

    # Save a copy of worker.js without changing repo; test real fetch() + real inline JS crypto!
    worker_copy = tmp_path / "worker.mjs"
    worker_copy.write_text(worker_src, encoding="utf-8")
    mobile_copy = tmp_path / "mobile_check.html"
    mobile_copy.write_text(mobile_html, encoding="utf-8")

    js_script = tmp_path / "worker_interop_test.mjs"
    js_script.write_text(
        f"""
import fs from 'node:fs';
import vm from 'node:vm';
import {{ webcrypto as crypto }} from 'node:crypto';
import worker from {json.dumps(worker_copy.as_uri())};

// 1) Extract & execute the REAL crypto functions from worker.js rendered /mobile HTML
const mobResp = await worker.fetch(new Request('https://relay.test/mobile'), {{}});
if (mobResp.status !== 200) throw new Error('Expected /mobile 200');
const csp = mobResp.headers.get('content-security-policy') || '';
if (!csp.includes("frame-ancestors 'none'")) throw new Error('Missing CSP frame-ancestors');
if (mobResp.headers.get('x-frame-options') !== 'DENY') throw new Error('Missing X-Frame-Options');
if (mobResp.headers.get('x-content-type-options') !== 'nosniff') throw new Error('Missing nosniff');
if (mobResp.headers.get('referrer-policy') !== 'no-referrer') throw new Error('Missing referrer-policy');
if (mobResp.headers.get('access-control-allow-origin') === '*') throw new Error('Wildcard CORS must be disabled');

const mobHtml = await mobResp.text();
const m = mobHtml.match(/<script>([\\s\\S]*?)<\\/script>/);
if (!m) throw new Error('No inline script in worker /mobile');

// Slice real helper block from inline script (enc/dec/b64u/KDF/openEnvelope/deriveAuthToken/sealEnvelope)
const src = m[1];
const startIdx = src.indexOf('const b64uToBytes');
const endIdx = src.indexOf('const GEO_PREFIXES');
if (startIdx < 0 || endIdx < 0) throw new Error('Could not locate crypto helpers inside worker.js');
const helperCode = src.slice(startIdx, endIdx);

const sandbox = {{
  crypto,
  window: {{ crypto }},
  enc: new TextEncoder(),
  dec: new TextDecoder(),
  atob: (s) => Buffer.from(s, 'base64').toString('binary'),
  btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
  Uint8Array, Array, String, Number, JSON, Date, Map, Error,
}};
vm.createContext(sandbox);
vm.runInContext(helperCode + '\\nthis.api = {{ openEnvelope, sealEnvelope, deriveAuthToken }};', sandbox);

const secret = {json.dumps(secret)};
const pairingId = {json.dumps(pairing_id)};
const pyAuthTok = {json.dumps(py_auth_tok)};

const jsAuthTok = await sandbox.api.deriveAuthToken(secret, pairingId);
if (jsAuthTok !== pyAuthTok) throw new Error('PBKDF2 auth token mismatch: ' + jsAuthTok + ' vs ' + pyAuthTok);

const incoming = JSON.parse(fs.readFileSync({json.dumps(str(in_path))}, 'utf8'));
const decoded = await sandbox.api.openEnvelope(incoming, secret);
if (decoded.items[0].package_id !== 101 || decoded.items[0].company !== '示例会计师事务所') {{
  throw new Error('Decrypted payload mismatch');
}}

const outgoing = await sandbox.api.sealEnvelope(
  {{ actions: [{{ package_id: 101, decision: 'approved', reason: 'webcrypto_v2_ok' }}] }},
  secret,
  pairingId,
);
if (outgoing.v !== 2 || outgoing.kdf !== 'PBKDF2-SHA256') throw new Error('Expected v2 envelope from worker JS');
fs.writeFileSync({json.dumps(str(out_path))}, JSON.stringify(outgoing), 'utf8');

// 2) Exercise real worker.js fetch() auth, malformed JSON, non-destructive GET, ack-consumed
const store = new Map();
const env = {{
  RELAY_KV: {{
    async get(k, opts) {{
      const val = store.get(k);
      if (val === undefined) return null;
      return opts && opts.type === 'json' ? JSON.parse(val) : val;
    }},
    async put(k, v) {{ store.set(k, String(v)); }},
    async delete(k) {{ store.delete(k); }},
  }},
}};

const badJson = await worker.fetch(new Request('https://relay.test/push-batch', {{
  method: 'POST', body: '{{broken',
}}), env);
if (badJson.status !== 400) throw new Error('Expected 400 on malformed JSON, got ' + badJson.status);

const unauthPullBatch = await worker.fetch(new Request('https://relay.test/pull-batch?pairing_id=' + pairingId), env);
if (unauthPullBatch.status !== 401) throw new Error('Expected 401 on unauth /pull-batch, got ' + unauthPullBatch.status);

const unauthPullActions = await worker.fetch(new Request('https://relay.test/pull-actions?pairing_id=' + pairingId), env);
if (unauthPullActions.status !== 401) throw new Error('Expected 401 on unauth /pull-actions, got ' + unauthPullActions.status);

const pushOk = await worker.fetch(new Request('https://relay.test/push-batch', {{
  method: 'POST',
  headers: {{ 'Content-Type': 'application/json', Authorization: 'Bearer ' + jsAuthTok }},
  body: JSON.stringify({{ ttl_days: 7, envelope: incoming }}),
}}), env);
if (pushOk.status !== 200) throw new Error('Expected 200 on push-batch, got ' + pushOk.status);

const hijack = await worker.fetch(new Request('https://relay.test/push-batch', {{
  method: 'POST',
  headers: {{ 'Content-Type': 'application/json', Authorization: 'Bearer ' + 'f'.repeat(64) }},
  body: JSON.stringify({{ ttl_days: 7, envelope: incoming }}),
}}), env);
if (hijack.status !== 409) throw new Error('Expected 409 on hijack push, got ' + hijack.status);

const wrongRead = await worker.fetch(new Request('https://relay.test/pull-batch?pairing_id=' + pairingId, {{
  headers: {{ Authorization: 'Bearer ' + 'e'.repeat(64) }},
}}), env);
if (wrongRead.status !== 401) throw new Error('Expected 401 on wrong-token pull-batch, got ' + wrongRead.status);

const pullOk = await worker.fetch(new Request('https://relay.test/pull-batch?pairing_id=' + pairingId, {{
  headers: {{ Authorization: 'Bearer ' + jsAuthTok }},
}}), env);
if (pullOk.status !== 200) throw new Error('Expected 200 on authed pull-batch');

const ackAct = await worker.fetch(new Request('https://relay.test/ack-actions', {{
  method: 'POST',
  headers: {{ 'Content-Type': 'application/json', Authorization: 'Bearer ' + jsAuthTok }},
  body: JSON.stringify({{ envelope: outgoing }}),
}}), env);
if (ackAct.status !== 200) throw new Error('Expected 200 on ack-actions');

// Non-destructive GET /pull-actions returns queue twice until POST /ack-consumed
const pa1 = await (await worker.fetch(new Request('https://relay.test/pull-actions?pairing_id=' + pairingId, {{
  headers: {{ Authorization: 'Bearer ' + jsAuthTok }},
}}), env)).json();
const pa2 = await (await worker.fetch(new Request('https://relay.test/pull-actions?pairing_id=' + pairingId, {{
  headers: {{ Authorization: 'Bearer ' + jsAuthTok }},
}}), env)).json();
if (pa1.envelopes.length !== 1 || pa2.envelopes.length !== 1) throw new Error('GET /pull-actions must be non-destructive');

const consumed = await worker.fetch(new Request('https://relay.test/ack-consumed', {{
  method: 'POST',
  headers: {{ 'Content-Type': 'application/json', Authorization: 'Bearer ' + jsAuthTok }},
  body: JSON.stringify({{ pairing_id: pairingId }}),
}}), env);
if (consumed.status !== 200) throw new Error('Expected 200 on ack-consumed');

const pa3 = await (await worker.fetch(new Request('https://relay.test/pull-actions?pairing_id=' + pairingId, {{
  headers: {{ Authorization: 'Bearer ' + jsAuthTok }},
}}), env)).json();
if (pa3.status !== 'empty') throw new Error('Expected empty queue after ack-consumed');
""",
        encoding="utf-8",
    )

    proc = subprocess.run([node_bin, str(js_script)], check=False, capture_output=True, text=True)
    assert proc.returncode == 0, proc.stderr + proc.stdout

    js_env = json.loads(out_path.read_text(encoding="utf-8"))
    opened = open_payload(js_env, secret)
    assert opened["actions"] == [{"package_id": 101, "decision": "approved", "reason": "webcrypto_v2_ok"}]


def test_relay_bidirectional_api_and_autofill_bundle(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    monkeypatch.setenv("CLOUD_RELAY_SECRET", "e2ee-test-passphrase-99")

    app = create_review_app(db_path=tmp_path / "data" / "job_agent.db", output_root=tmp_path / "output")
    client = TestClient(app)

    assert client.post("/api/system/bootstrap").status_code == 200
    assert client.post("/api/system/seed-demo").status_code == 200
    assert client.post(
        "/api/system/settings",
        json={
            "cloud_relay": {
                "enabled": True,
                "provider": "none",
                "endpoint_url": "",
                "pairing_id": "pair-unit-test",
                "ttl_days": 7,
                "auto_fallback_to_email": True,
            }
        },
    ).status_code == 200

    # Import a tiny master resume so /api/autofill/bundle includes parsed profile fields
    imp = client.post(
        "/api/system/import-resume",
        json={
            "filename": "test_master.txt",
            "content_text": "张三\n北京大学 信息管理与信息系统 本科 2026届\n电话：13800138000\n邮箱：demo@example.com\n实习经历：北京某科技公司数据分析实习生（2025.07-2025.09）\n",
        },
    )
    assert imp.status_code == 200

    push_resp = client.post("/api/relay/push")
    assert push_resp.status_code == 200
    push_data = push_resp.json()
    assert push_data["status"] == "ok"
    assert push_data["pushed_count"] >= 2
    assert push_data["secret_configured"] is True

    # Pull ciphertext batch via stub HTTP route and decrypt locally
    stub_pull = client.get("/api/relay/stub/pull-batch", params={"pairing_id": "pair-unit-test"})
    assert stub_pull.status_code == 200
    batch_plain = open_payload(stub_pull.json()["envelope"], "e2ee-test-passphrase-99")
    items = batch_plain["items"]
    assert len(items) >= 2
    first_pid = items[0]["package_id"]
    second_pid = items[1]["package_id"]

    # Simulate mobile reviewer encrypting decisions back into stub ack-actions
    actions_env = seal_payload(
        {
            "actions": [
                {"package_id": first_pid, "decision": "approved", "reason": "go"},
                {"package_id": second_pid, "decision": "later", "reason": "wait"},
                {"package_id": 999999, "decision": "approved"},
            ]
        },
        "e2ee-test-passphrase-99",
        pairing_id="pair-unit-test",
    )
    ack = client.post("/api/relay/stub/ack-actions", json={"envelope": actions_env})
    assert ack.status_code == 200

    pull_resp = client.post("/api/relay/pull")
    assert pull_resp.status_code == 200
    pull_data = pull_resp.json()
    assert pull_data["applied_count"] == 2
    assert len(pull_data["skipped"]) == 1

    # Approved package must appear in /api/applications with deadline key exposed for Calendar view
    apps_resp = client.get("/api/applications")
    assert apps_resp.status_code == 200
    apps = apps_resp.json()["applications"]
    assert any(int(a["package_id"]) == first_pid and "deadline" in a for a in apps)

    # /api/autofill/bundle must return campus/intern profiles + package greeting
    bundle = client.get("/api/autofill/bundle").json()
    assert bundle["status"] == "ok"
    assert len(bundle["profiles"]) == 2
    assert len(bundle["packages"]) >= 1

    # /relay-mobile page renders cleanly and passes node --check
    mobile_html = client.get("/relay-mobile").text
    assert "AES-256-GCM" in mobile_html
    assert "btnPull" in mobile_html


def test_relay_push_network_failure_triggers_fallback_signal(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    monkeypatch.setenv("CLOUD_RELAY_SECRET", "fallback-secret-01")
    db = Database(tmp_path / "data" / "job_agent.db")
    db.init_schema()
    seed_demo_workspace(db, output_root=tmp_path / "output")

    cfg = UserConfig(
        cloud_relay=CloudRelayConfig(
            enabled=True,
            provider="cloudflare_worker",
            endpoint_url="http://127.0.0.1:59999",
            pairing_id="pair-unreachable",
            auto_fallback_to_email=True,
        )
    )
    res = push_packages_to_relay(db, cfg, project_root=tmp_path)
    assert res["status"] == "fallback_email_triggered"
    assert res["fallback_to_email_ready"] is True
    notes = db.list_notifications(limit=5)
    assert any(n["category"] == "cloud_relay" for n in notes)


def test_daily_cycle_with_sync_relay_and_ui_assets(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("JOB_AUTO_ROOT", str(tmp_path))
    monkeypatch.setenv("CLOUD_RELAY_SECRET", "cycle-secret-01")
    db = Database(tmp_path / "data" / "job_agent.db")
    db.init_schema()
    seed_demo_workspace(db, output_root=tmp_path / "output")

    cfg = UserConfig(
        cloud_relay=CloudRelayConfig(
            enabled=True,
            provider="none",
            endpoint_url="",
            pairing_id="pair-cycle",
        )
    )
    res = run_daily_cycle(
        db,
        cfg=cfg,
        output_root=tmp_path / "output",
        prompts_root=_repo_root() / "prompts",
        sync_sources=False,
        sync_edge=False,
        run_prefilter=False,
        run_llm=False,
        send_email=False,
        sync_relay=True,
        refresh_progress=False,
    )
    assert res["status"] == "ok"
    assert res["steps"]["relay_push"]["status"] == "ok"

    # Pull loop stays clean when no actions pending
    pull_empty = pull_and_apply_relay_actions(db, cfg, project_root=tmp_path)
    assert pull_empty["status"] == "empty"

    # Verify Calendar Month View + Relay buttons exist in workbench UI & JS compiles cleanly
    app = create_review_app(db_path=tmp_path / "data" / "job_agent.db", output_root=tmp_path / "output")
    review_html = TestClient(app).get("/legacy").text
    for marker in (
        "btnToggleCalendar",
        "renderCalendarMonthView",
        "cal-grid",
        "btnRelayPush",
        "btnRelayPull",
        'href="/relay-mobile"',
    ):
        assert marker in review_html

    node_bin = shutil.which("node")
    if node_bin:
        root = _repo_root()
        for js_path in (
            root / "deploy" / "cloudflare-worker" / "worker.js",
            root / "extensions" / "job_auto_collector" / "popup.js",
            root / "extensions" / "job_auto_collector" / "background.js",
        ):
            proc = subprocess.run(
                [node_bin, "--check", str(js_path)], check=False, capture_output=True, text=True
            )
            assert proc.returncode == 0, f"{js_path}: {proc.stderr}"

        mob_match = re.search(r"<script>(.*?)</script>", render_relay_mobile_html(), flags=re.DOTALL)
        assert mob_match is not None
        mob_js = tmp_path / "relay_mobile_check.js"
        mob_js.write_text(mob_match.group(1), encoding="utf-8")
        proc = subprocess.run(
            [node_bin, "--check", str(mob_js)], check=False, capture_output=True, text=True
        )
        assert proc.returncode == 0, proc.stderr
