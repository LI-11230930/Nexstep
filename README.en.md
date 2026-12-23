<div align="center">
  <img src="desktop/assets/icon.png" alt="Nexstep App Icon" width="128" height="128" />
  <h1>Nexstep · Local-First AI Job Search Desktop App</h1>
  <p>
    <strong>100% Local Privacy · Fact-Checked Tailored Resumes · One-Page PDF per Role · Zero-Knowledge E2EE Mobile Review</strong>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Version-v1.4.1-121317?style=flat-square" alt="Version v1.4.1" />
    <img src="https://img.shields.io/badge/Desktop-Electron%20%2B%20FastAPI-2e1065?style=flat-square" alt="Electron + FastAPI" />
    <img src="https://img.shields.io/badge/Python-3.12%2B-3776ab?style=flat-square" alt="Python 3.12+" />
    <img src="https://img.shields.io/badge/E2EE-AES--256--GCM-0f766e?style=flat-square" alt="AES-256-GCM" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MITNC--1.0-red?style=flat-square" alt="License MITNC-1.0" /></a>
  </p>
  <p>
    <a href="README.md">简体中文</a> | <strong>English</strong>
  </p>
  <br />
  <img src="assets/nexstep_demo.gif" alt="Nexstep live demo: job capture, single-page A4 WYSIWYG resume studio, and application pipeline" width="840" />
</div>

---

**Nexstep** is a standalone **Windows Desktop Application** built for campus recruiting and internship applications. It brings **job collection -> AI fit scoring -> single-page tailored resume PDF generation -> human-in-the-loop review -> application Kanban & deadline calendar -> browser autofill assistance** into one responsive, low-distraction workbench while staying strictly **Local-First**: your master resume profile, API keys, SQLite database, and generated PDFs never leave your machine, with zero third-party analytics or telemetry.

## Table of Contents

- [Key Features](#key-features)
- [Interface Showcase](#interface-showcase)
- [Quick Start (Zero-Setup Windows `.exe`)](#quick-start-zero-setup-windows-exe)
- [Detailed Usage Guide](#detailed-usage-guide)
- [Zero-Knowledge Mobile Review via Cloudflare Worker](#zero-knowledge-mobile-review-via-cloudflare-worker)
- [CLI Reference](#cli-reference)
- [Project Structure & Privacy Isolation](#project-structure--privacy-isolation)

---

## Key Features

1. **Six Spatial Workspaces (Orbital Hub + Adaptive Dark/Light Themes)**
   - **`Hub`**: Launches into an orbital overview of all six modules around a live telemetry core with magnetic hover focus, smooth vertical transitions, `Esc` quick return, and Dark/Light theme switching.
   - **`Review`**: Centered single-page A4 tailored PDF lightbox paired with an AI Match Lens (`reasons`, `gaps`, fact-check diff, and greeting QA) plus a bottom filmstrip switcher and keyboard triage (`A` Approve / `L` Later / `R` Skip).
   - **`Data`**: Full-library job signal spectrum, multi-source filters, cached company logo badges, and one-click local/MCP company background checks.
   - **`Queue`**: Deadline horizon bar and 4-stage horizontal application journey tracks (`Pending -> Applied -> Written Test -> Interview/Offer`) with one-click Edge portal launch and autofill bundle export.
   - **`Insights`**: Horizontal conversion river, per-stage bottleneck diagnostics, deadline alerts, and keyword exclusion tuning from skipped roles.
   - **`Inbox`**: Editorial notification stream and system tray alerts with **App-first + desktop/mobile push priority** and automatic email fallback.
   - **`Settings`**: Centered 6-tab instrument console (`AI Engine`, `Profile`, `Filter Rules`, `Company Check`, `Notifications`, `Appearance`) with secrets isolated strictly in local `.env`.

2. **Flexible Model Routing & Zero-Hallucination Fact Checking**
   - Freely switch between **Google Gemini**, **DeepSeek / OpenAI-compatible APIs**, and **local Ollama**.
   - Every tailored resume bullet is grounded strictly against facts from your master profile and explicitly flags missing credentials/gaps without fabricating scores, dates, or certifications.
   - **Zero-Key Guest Demo Mode**: New users without an API key yet can load the built-in sanitized demo workspace (`seed-demo`) to try the full review, calendar, and E2EE relay loop immediately.

3. **Companion Browser Extension (`v1.4.1`) · Capture & Autofill (Never Auto-Submit)**
   - The bundled Edge/Chrome extension (`extensions/job_auto_collector/`) captures job listings from Boss Zhipin, Zhilian, 51Job, iGuopin, and Shixiseng directly to your local workbench (`127.0.0.1:8788`).
   - During portal applications, it fills approved profile fields and opening messages for you—**strictly autofill-only, never auto-submitting**, keeping final review and click confirmation in your hands.

4. **Zero-Knowledge Mobile Review via Cloudflare Worker (`AES-256-GCM`)**
   - When away from your desk, the desktop client encrypts pending review batches locally with `AES-256-GCM` (`pairing_id` bound as AAD) and pushes ciphertext envelopes to your self-hosted Cloudflare Worker KV (`RELAY_KV`). Open `/mobile` on your phone, enter your local passphrase to decrypt and approve/defer in browser memory, and pull decisions back into your desktop queue—the relay server sees only ciphertext.

5. **Desktop Polish**
   - `Ctrl + K` global command palette, `120%` Care Font accessibility mode, `0.8s` optimistic cached splash screen, and Windows system tray integration.

---

## Interface Showcase

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/01_home_hub.png" alt="Orbital Hub with Live Telemetry Core" /><br/>
      <sub><strong>1. Orbital Hub:</strong> Six spatial modules with magnetic hover focus, live telemetry core & Dark/Light themes</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/02_review_workbench.png" alt="Review Workbench with Single-Page Tailored PDF Lightbox" /><br/>
      <sub><strong>2. Review Workbench:</strong> Centered A4 tailored PDF lightbox, AI match lens & bottom filmstrip switcher</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/03_data_dashboard.png" alt="Data Overview & Signal Spectrum" /><br/>
      <sub><strong>3. Data Overview:</strong> Full-library signal spectrum, multi-source filters & one-click company risk check</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/04_queue_tracks.png" alt="Application Queue & Deadline Horizon" /><br/>
      <sub><strong>4. Application Queue:</strong> Deadline horizon strip, 4-stage journey tracks & one-click Edge launch</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/05_insights_river.png" alt="Insights & Conversion River" /><br/>
      <sub><strong>5. Insights:</strong> Horizontal conversion river, stage diagnostics & exclusion keyword tuning</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/06_settings_console.png" alt="6-Tab Instrument Settings Console" /><br/>
      <sub><strong>6. Settings Console:</strong> Multi-model routing, profile preferences, company checks & appearance</sub>
    </td>
  </tr>
</table>

---

## Quick Start (Zero-Setup Windows `.exe`)

> **No Python, no Node.js, and no `.bat` scripts required** — both the Electron desktop shell and the local FastAPI/AI backend engine are bundled inside a single Windows release executable.

1. Go to the **[GitHub Releases](https://github.com/LI-11230930/Job-auto/releases)** page and download the latest Windows package (you can verify integrity against `SHA256SUMS.txt` on the same release):
   - **`Job-auto Setup 1.8.0.exe`**: Standard Windows installer wizard with Desktop / Start Menu shortcuts.
   - **`Job-auto 1.8.0.exe`**: Single-file Portable executable — **double-click and run**; user data is stored neatly beside the executable in `Job-auto-Data`.
2. On first launch without an API key, click **"载入示例体验数据"** (Load Demo Data) on the review screen to explore every feature immediately.

<details>
<summary>Developer Mode: Run from Source & Build Windows Installers</summary>

- Requirements: **Python 3.12+**, **Node.js 20+**
```bash
git clone https://github.com/LI-11230930/Job-auto.git
cd Job-auto
```
For local Windows development, build the frontend bundle first (`cd frontend && npm ci && npm run build`), then launch via `python -m job_agent.cli up --app` or `cd desktop && npm start`. To rebuild the full zero-dependency `.exe` locally:
```bash
cd frontend && npm ci && npm run build && cd ..
python desktop/build_backend.py
cd desktop && npm install && npx electron-builder --win portable nsis --publish never
```

</details>

---

## Detailed Usage Guide

### Step 1: Import Your Master Resume & Configure Models (`Settings`)

1. Open **Settings** from the left rail:
   - **AI Model & Cloud Relay**: Choose a provider (`Google Gemini`, `DeepSeek`, or `Ollama`), enter your API key (written strictly to local `.env`, never tracked by Git), and click **Test Connectivity**.
   - **Master Resume Profile**: Upload or paste your `.txt` / `.md` / `.pdf` / `.docx` master resume to build the verified fact baseline and application QA bank.
   - **Preferences & Filtering**: Configure target job keywords, preferred cities, exclusion keywords, and minimum score threshold.

### Step 2: Collect Job Listings

1. **Load the Companion Browser Extension**:
   - Open Microsoft Edge -> navigate to `edge://extensions` -> enable **Developer mode**.
   - Click **Load unpacked** and select `resources/extensions/job_auto_collector/` inside your installed app folder (or `extensions/job_auto_collector/` in the source tree).
2. **Capture Listings**:
   - Use **More Tools -> Launch Collector Browser (9222)** or click the extension icon while browsing supported job boards to push structured listings into the local workbench, or sync configured campus/public sources.

### Step 3: Run AI Matching & Single-Page PDF Tailoring

- Click **AI 智能匹配与定制** in the top bar (or run `job-agent run-stage2`) to pre-filter new listings, score fit dimensions, render tailored single-page A4 PDFs, and prepare opening greetings.

### Step 4: Review & Track Applications (`Review` & `Queue`)

1. **Review**: Inspect match evidence, gap prompts, and the rendered PDF, then choose **Approve to Queue**, **Later**, or **Reject**.
2. **Queue & Calendar**: Track progress across list rows, the 4-column Kanban board, and the monthly deadline calendar, then open the target portal and use extension autofill before manually submitting.

---

## Zero-Knowledge Mobile Review via Cloudflare Worker

The repository includes a ready-to-deploy relay worker under `deploy/cloudflare-worker/`:

1. Follow [deploy/cloudflare-worker/README.md](deploy/cloudflare-worker/README.md) to deploy `worker.js` with a bound KV namespace named **`RELAY_KV`**.
2. In Desktop **Settings -> Cloud Relay**:
   - Set **Provider** to `Cloudflare Workers + KV/D1`
   - Set **Pairing ID** (e.g., `my-phone-01`)
   - Set **Relay Endpoint URL** (e.g., `https://your-relay.workers.dev`)
   - Set your **E2EE Passphrase** (stored only in local `.env`, never sent to the Worker)
3. Click **Push Encrypted Batch**, visit `https://your-relay.workers.dev/mobile` on your phone, enter your Pairing ID & passphrase to decrypt and triage locally in the browser, then click **Pull Mobile Decisions** back on desktop.

---

## CLI Reference

With the Python package installed (`python -m job_agent.cli <subcommand>`):

| Command | Description |
| --- | --- |
| `job-agent doctor` | Check workspace paths, config, browser binary, and LLM readiness |
| `job-agent setup` | Initialize local workspace directories and copy `.example` config templates |
| `job-agent up` (or `start`) | Start the local FastAPI workbench & collector receiver (`--app` / `--port`) |
| `job-agent collect-browser` | Collect listings via controlled browser session |
| `job-agent prefilter` | Run rule-based filtering and deduplication on new jobs |
| `job-agent run-stage2` | Run AI match scoring and single-page tailored PDF rendering |
| `job-agent sync-campus` / `sync-public` | Sync configured campus or public job sources |
| `job-agent reminders` / `weekly-report` | Check upcoming deadlines and generate weekly analytics |

---

## Project Structure & Privacy Isolation

```text
Job-auto/
├── src/                        # Core Python backend (job_agent: sources, Stage 1-5 pipeline, FastAPI API)
├── frontend/                   # React + TypeScript + Tailwind SPA workbench (built via Vite to frontend/dist)
├── desktop/                    # Electron desktop shell, tray, splash, icons & PyInstaller/NSIS builders
│   ├── assets/                 # App icons (icon.png / icon.ico / icon.svg)
│   ├── main.js / preload.js / splash.html / build_backend.py
│   └── package.json            # electron-builder Windows portable & NSIS config
├── extensions/
│   └── job_auto_collector/     # Edge/Chrome companion extension (v1.4.1: capture + autofill)
├── deploy/
│   └── cloudflare-worker/      # Cloudflare Workers zero-knowledge relay script & deploy guide
├── config/                     # Sanitized template configs only (user_config.example.yaml / extensions.example.yaml)
├── prompts/                    # System prompts & JSON schemas for JD split, scoring, and resume tailoring
├── scripts/                    # Developer helper scripts (not needed for .exe release users)
├── tests/                      # Automated test suite (pytest + FastAPI + E2EE cross-runtime tests)
├── .github/workflows/          # GitHub Actions CI & v* release build workflow (release.yml)
├── pyproject.toml              # Python project metadata & dependencies
└── .env.example                # Local environment variable template
```

### Privacy Isolation (`.gitignore` Guarantees)

All personal profiles, credentials, and runtime outputs are strictly excluded from Git tracking:
- Private configs & secrets: `.env`, `config/user_config.yaml`, `config/extensions.yaml`
- Personal master resumes, certificates & generated files: `vault/`, `data/`, `output/`, `logs/`, `*.db`, `*.pdf`
- Build artifacts & local scratch data: `local/`, `desktop/dist/`, `desktop/node_modules/`, `desktop/backend-bin/`, `desktop/build-pyinstaller/`

---

## License

Released under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) (MIT-style terms for everyone except Anthropic, PBC).
