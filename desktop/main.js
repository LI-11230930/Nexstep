const { app, BrowserWindow, Menu, Notification, Tray, ipcMain, nativeImage, shell } = require('electron');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

const HOST = '127.0.0.1';
const PORT = Number(process.env.JOB_AUTO_PORT || 8788);
const CDP_PORT = Number(process.env.JOB_AUTO_CDP_PORT || 9222);
const BASE_URL = `http://${HOST}:${PORT}`;
const SESSION_API_TOKEN = process.env.JOB_AUTO_API_TOKEN || crypto.randomBytes(24).toString('hex');

let mainWindow = null;
let tray = null;
let sidecarProc = null;
let startedSidecarByUs = false;
let isQuitting = false;
let lastNotifiedId = 0;
let notifyTimer = null;
let lastCacheSyncMs = 0;
let closePreference = 'ask';

function getWindowPrefsPath() {
  return path.join(resolveUserDataRoot(), 'logs', 'window_prefs.json');
}

function loadClosePreference() {
  try {
    const p = getWindowPrefsPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8') || '{}');
      if (parsed.closePreference === 'tray' || parsed.closePreference === 'quit') {
        closePreference = parsed.closePreference;
      }
    }
  } catch {
    // ignore invalid prefs file
  }
}

function saveClosePreference(pref) {
  closePreference = pref === 'tray' || pref === 'quit' ? pref : 'ask';
  try {
    const p = getWindowPrefsPath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify({ closePreference }), 'utf-8');
  } catch {
    // non-fatal
  }
}

// Minimal 16x16 PNG (indigo rounded square) encoded as base64 for system tray/window fallback icon
const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAWElEQVR4nGNgoBAwMjAw/GfAAf7//8/AyMiIrh4kB5KDqsNmADaD0NWD5ZDVMxBpAH4NoGkAYjD8Jz8AkQ3C5QZiDAALW0hNMDKgI3oYQM2Q4Q4DAwC8+A4RxR93+wAAAABJRU5ErkJggg==';

function loadAppIcon() {
  const candidates =
    process.platform === 'win32'
      ? [
          path.join(__dirname, 'assets', 'icon.ico'),
          path.join(__dirname, 'assets', 'icon.png'),
        ]
      : [
          path.join(__dirname, 'assets', 'icon.png'),
          path.join(__dirname, 'assets', 'icon.ico'),
        ];
  for (const iconPath of candidates) {
    if (fs.existsSync(iconPath)) {
      const img = nativeImage.createFromPath(iconPath);
      if (!img.isEmpty()) return img;
    }
  }
  return nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
}

const BADGE_GLYPHS = {
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '010', '010', '010'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '111'],
  '+': ['000', '010', '111', '010', '000'],
};

let lastBadgeCount = -1;

function createBadgeOverlayIcon(count) {
  const size = 16;
  const buf = Buffer.alloc(size * size * 4, 0);
  const cx = 7.5;
  const cy = 7.5;
  const r = 7.2;
  // Electron nativeImage.createFromBitmap expects BGRA on Windows
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const dist = Math.hypot(x - cx, y - cy);
      if (dist <= r) {
        const idx = (y * size + x) * 4;
        const alpha = dist > r - 1 ? Math.round(Math.max(0, r - dist) * 255) : 255;
        // #E11D48 (rose-600) in BGRA
        buf[idx] = 0x48;
        buf[idx + 1] = 0x1d;
        buf[idx + 2] = 0xe1;
        buf[idx + 3] = alpha;
      }
    }
  }
  const ch = count > 9 ? '+' : String(Math.max(1, count));
  const glyph = BADGE_GLYPHS[ch] || BADGE_GLYPHS['+'];
  const ox = 6;
  const oy = 5;
  for (let gy = 0; gy < glyph.length; gy += 1) {
    for (let gx = 0; gx < glyph[gy].length; gx += 1) {
      if (glyph[gy][gx] === '1') {
        const idx = ((oy + gy) * size + (ox + gx)) * 4;
        buf[idx] = 0xff;
        buf[idx + 1] = 0xff;
        buf[idx + 2] = 0xff;
        buf[idx + 3] = 0xff;
      }
    }
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function updateTaskbarBadge(count) {
  const safeCount = Math.max(0, Number(count) || 0);
  if (safeCount === lastBadgeCount) return;
  lastBadgeCount = safeCount;
  if (process.platform === 'win32') {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (safeCount <= 0) {
      mainWindow.setOverlayIcon(null, '');
    } else {
      const badgeImg = createBadgeOverlayIcon(safeCount);
      mainWindow.setOverlayIcon(badgeImg, `${safeCount} 项待审高分岗位或未读提醒`);
    }
  } else if (typeof app.setBadgeCount === 'function') {
    app.setBadgeCount(safeCount);
  }
}

function resolveProjectRoot() {
  if (app.isPackaged) {
    // In packaged mode, mutable user workspace lives alongside userData/portable dir while bundled code/resources live in resourcesPath
    const resDir = process.resourcesPath;
    if (
      fs.existsSync(path.join(resDir, 'backend')) ||
      fs.existsSync(path.join(resDir, 'prompts')) ||
      fs.existsSync(path.join(resDir, 'src'))
    ) {
      return resDir;
    }
  }
  return path.resolve(__dirname, '..');
}

function resolveUserDataRoot() {
  if (process.env.JOB_AUTO_ROOT && process.env.JOB_AUTO_ROOT.trim()) {
    return path.resolve(process.env.JOB_AUTO_ROOT.trim());
  }
  if (!app.isPackaged) {
    return resolveProjectRoot();
  }
  let cursor = path.dirname(process.execPath);
  for (let i = 0; i < 4; i += 1) {
    if (
      fs.existsSync(path.join(cursor, 'src')) &&
      fs.existsSync(path.join(cursor, '.venv'))
    ) {
      return cursor;
    }
    const parent = path.dirname(cursor);
    if (!parent || parent === cursor) break;
    cursor = parent;
  }
  const portableDir = process.env.PORTABLE_EXECUTABLE_DIR;
  if (portableDir && fs.existsSync(portableDir)) {
    return path.join(portableDir, 'Job-auto-Data');
  }
  return path.join(app.getPath('userData'), 'workspace');
}

function resolvePythonExecutable(projectRoot) {
  const candidates = [
    path.join(projectRoot, '.venv', 'Scripts', 'python.exe'),
    path.join(projectRoot, '.venv', 'bin', 'python'),
    path.join(resolveUserDataRoot(), '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.execPath, '..', '..', '..', '.venv', 'Scripts', 'python.exe'),
    path.resolve(process.execPath, '..', '.venv', 'Scripts', 'python.exe'),
    'python',
  ];
  for (const cand of candidates) {
    if (cand === 'python' || fs.existsSync(cand)) {
      return cand;
    }
  }
  return 'python';
}

function httpRequest(url, method = 'GET', timeoutMs = 1500) {
  return new Promise((resolve, reject) => {
    const req = http.request(url, { method, timeout: timeoutMs }, (res) => {
      let body = '';
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode || 0, body }));
    });
    req.on('error', reject);
    req.on('timeout', () => {
      req.destroy(new Error('Request timeout'));
    });
    req.end();
  });
}

async function isBackendReady(timeoutMs = 220) {
  try {
    const res = await httpRequest(`${BASE_URL}/health`, 'GET', timeoutMs);
    return res.status >= 200 && res.status < 300;
  } catch {
    return false;
  }
}

function resolveBackendCommand(codeRoot) {
  const exeName = process.platform === 'win32' ? 'job-agent-backend.exe' : 'job-agent-backend';
  const bundledCandidates = app.isPackaged
    ? [
        path.join(process.resourcesPath || '', 'backend', exeName),
        path.join(codeRoot, 'backend', exeName),
      ]
    : [];
  for (const exe of bundledCandidates) {
    if (exe && fs.existsSync(exe)) {
      return { cmd: exe, prefixArgs: [], mode: 'bundled_exe' };
    }
  }
  return {
    cmd: resolvePythonExecutable(codeRoot),
    prefixArgs: ['-m', 'job_agent.cli'],
    mode: 'python',
  };
}

async function ensureSidecarRunning() {
  if (await isBackendReady()) {
    return true;
  }
  const codeRoot = resolveProjectRoot();
  const dataRoot = resolveUserDataRoot();
  if (app.isPackaged && !fs.existsSync(dataRoot)) {
    fs.mkdirSync(dataRoot, { recursive: true });
  }
  const backend = resolveBackendCommand(codeRoot);
  const env = {
    ...process.env,
    PYTHONIOENCODING: 'utf-8',
    JOB_AUTO_ROOT: dataRoot,
    JOB_AUTO_CODE_ROOT: codeRoot,
    JOB_AUTO_API_TOKEN: SESSION_API_TOKEN,
    PYTHONPATH: [path.join(codeRoot, 'src'), process.env.PYTHONPATH || '']
      .filter(Boolean)
      .join(path.delimiter),
  };
  const args = [
    ...backend.prefixArgs,
    'up',
    '--no-browser',
    '--host',
    HOST,
    '--port',
    String(PORT),
    '--cdp-port',
    String(CDP_PORT),
  ];

  const logDir = path.join(dataRoot, 'logs');
  fs.mkdirSync(logDir, { recursive: true });
  const logFile = path.join(logDir, 'sidecar_desktop.log');

  sidecarProc = spawn(backend.cmd, args, {
    cwd: app.isPackaged ? dataRoot : codeRoot,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  startedSidecarByUs = true;

  const appendLog = (line) => {
    try {
      fs.appendFileSync(logFile, line, 'utf-8');
    } catch {
      // non-fatal log error
    }
  };
  appendLog(`[${new Date().toISOString()}] starting backend (${backend.mode}): ${backend.cmd}\n`);

  sidecarProc.on('error', (err) => {
    appendLog(`[sidecar spawn error] ${err.message}\n`);
  });
  sidecarProc.stdout.on('data', (d) => {
    process.stdout.write(`[sidecar] ${d}`);
    appendLog(`[stdout] ${d}`);
  });
  sidecarProc.stderr.on('data', (d) => {
    process.stderr.write(`[sidecar] ${d}`);
    appendLog(`[stderr] ${d}`);
  });
  sidecarProc.on('exit', (code) => {
    appendLog(`[sidecar exit] code=${code}\n`);
    sidecarProc = null;
  });

  const startedMs = Date.now();
  const deadline = startedMs + 25000;
  let pollCount = 0;
  while (Date.now() < deadline) {
    if (await isBackendReady()) {
      appendLog(`[sidecar ready] in ${Date.now() - startedMs}ms (polls=${pollCount + 1})\n`);
      return true;
    }
    const delayMs = pollCount < 15 ? 80 : (pollCount < 35 ? 150 : 250);
    pollCount += 1;
    await new Promise((r) => setTimeout(r, delayMs));
  }
  return false;
}

function stopSidecar() {
  if (!startedSidecarByUs || !sidecarProc) {
    return;
  }
  const pid = sidecarProc.pid;
  try {
    if (process.platform === 'win32' && pid) {
      spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
    } else {
      sidecarProc.kill('SIGTERM');
    }
  } catch {
    // ignore cleanup failures on shutdown
  }
  sidecarProc = null;
}

function getOptimisticCachePath() {
  return path.join(resolveUserDataRoot(), 'local', 'optimistic_cache.json');
}

function readOptimisticCache() {
  try {
    const p = getOptimisticCachePath();
    if (!fs.existsSync(p)) return { total: 0, items: [] };
    return JSON.parse(fs.readFileSync(p, 'utf-8'));
  } catch {
    return { total: 0, items: [] };
  }
}

async function syncOptimisticCache() {
  if (Date.now() - lastCacheSyncMs < 45000) return;
  try {
    const res = await httpRequest(`${BASE_URL}/api/packages?decision=all&job_type=all`, 'GET', 1800);
    if (res.status < 200 || res.status >= 300) return;
    const data = JSON.parse(res.body || '{}');
    const pkgs = Array.isArray(data.packages) ? data.packages : [];
    const compact = pkgs.slice(0, 15).map((p) => ({
      package_id: p.package_id,
      company: p.company,
      title: p.title,
      score: p.score,
      job_type: p.job_type,
      decision: p.decision,
    }));
    const cachePath = getOptimisticCachePath();
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(
      cachePath,
      JSON.stringify({ updated_at: new Date().toISOString(), total: pkgs.length, items: compact }),
      'utf-8',
    );
    lastCacheSyncMs = Date.now();
  } catch {
    // non-fatal cache refresh
  }
}

function compareSemver(a, b) {
  const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) > (pb[i] || 0)) return 1;
    if ((pa[i] || 0) < (pb[i] || 0)) return -1;
  }
  return 0;
}

function checkGitHubLatestRelease() {
  return new Promise((resolve) => {
    const req = https.request(
      'https://api.github.com/repos/LI-11230930/Nexstep/releases/latest',
      {
        method: 'GET',
        timeout: 5500,
        headers: { 'User-Agent': 'Nexstep-Desktop-Updater' },
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          try {
            const parsed = JSON.parse(raw || '{}');
            const currentVersion = app.getVersion();
            const latestTag = parsed.tag_name || null;
            const assets = Array.isArray(parsed.assets) ? parsed.assets : [];
            const setupAsset = assets.find((a) => /setup.*\.exe$/i.test(String(a.name || '')))
              || assets.find((a) => /\.exe$/i.test(String(a.name || '')));
            const hasUpdate = Boolean(latestTag && compareSemver(latestTag, currentVersion) > 0);
            resolve({
              ok: res.statusCode === 200,
              current_version: currentVersion,
              latest_tag: latestTag,
              has_update: hasUpdate,
              installer_name: setupAsset ? setupAsset.name : null,
              installer_url: setupAsset ? setupAsset.browser_download_url : null,
              html_url: parsed.html_url || 'https://github.com/LI-11230930/Nexstep/releases',
            });
          } catch {
            resolve({ ok: false, current_version: app.getVersion(), error: 'parse_error' });
          }
        });
      },
    );
    req.on('error', (err) => resolve({ ok: false, current_version: app.getVersion(), error: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, current_version: app.getVersion(), error: 'timeout' });
    });
    req.end();
  });
}

function getSplashThemePath() {
  return path.join(resolveUserDataRoot(), 'local', 'splash_theme.json');
}

const DEFAULT_SPLASH_THEME = {
  mode: 'sync',
  bgStart: '#F8FAFC',
  bgEnd: '#E8EFF8',
  accent: '#1E5FE8',
  textMode: 'dark',
};

function readSplashTheme() {
  try {
    const p = getSplashThemePath();
    if (!fs.existsSync(p)) return { ...DEFAULT_SPLASH_THEME };
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return {
      mode: parsed.mode === 'custom' ? 'custom' : 'sync',
      bgStart: typeof parsed.bgStart === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.bgStart) ? parsed.bgStart : DEFAULT_SPLASH_THEME.bgStart,
      bgEnd: typeof parsed.bgEnd === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.bgEnd) ? parsed.bgEnd : DEFAULT_SPLASH_THEME.bgEnd,
      accent: typeof parsed.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(parsed.accent) ? parsed.accent : DEFAULT_SPLASH_THEME.accent,
      textMode: parsed.textMode === 'light' ? 'light' : 'dark',
    };
  } catch {
    return { ...DEFAULT_SPLASH_THEME };
  }
}

function saveSplashTheme(payload) {
  try {
    const next = {
      mode: payload && payload.mode === 'custom' ? 'custom' : 'sync',
      bgStart: payload && typeof payload.bgStart === 'string' && /^#[0-9a-fA-F]{6}$/.test(payload.bgStart) ? payload.bgStart : DEFAULT_SPLASH_THEME.bgStart,
      bgEnd: payload && typeof payload.bgEnd === 'string' && /^#[0-9a-fA-F]{6}$/.test(payload.bgEnd) ? payload.bgEnd : DEFAULT_SPLASH_THEME.bgEnd,
      accent: payload && typeof payload.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(payload.accent) ? payload.accent : DEFAULT_SPLASH_THEME.accent,
      textMode: payload && payload.textMode === 'light' ? 'light' : 'dark',
    };
    const p = getSplashThemePath();
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, JSON.stringify(next, null, 2), 'utf-8');
    return next;
  } catch {
    return readSplashTheme();
  }
}

function registerIpcHandlers() {
  ipcMain.handle('desktop:get-cached-snapshot', () => readOptimisticCache());
  ipcMain.handle('desktop:get-splash-theme', () => readSplashTheme());
  ipcMain.handle('desktop:set-splash-theme', (_event, payload) => saveSplashTheme(payload));
  ipcMain.handle('desktop:open-logs', () => {
    const logsDir = path.join(resolveUserDataRoot(), 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    return shell.openPath(logsDir);
  });
  ipcMain.handle('desktop:open-offline-progress', () => {
    const progHtml = path.join(resolveUserDataRoot(), 'local', 'progress.html');
    if (fs.existsSync(progHtml) && mainWindow && !mainWindow.isDestroyed()) {
      return mainWindow.loadFile(progHtml);
    }
    return null;
  });
  ipcMain.handle('desktop:retry-sidecar', async () => {
    stopSidecar();
    const ok = await ensureSidecarRunning();
    if (ok && mainWindow && !mainWindow.isDestroyed()) {
      await mainWindow.loadURL(`${BASE_URL}/review`);
    } else if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sidecar:status', {
        state: 'error',
        message: '重试启动仍未就绪，请点击「打开日志目录」检查 sidecar_desktop.log 或端口 8788 是否被占用。',
      });
    }
    return ok;
  });
  ipcMain.handle('desktop:check-updates', () => checkGitHubLatestRelease());
  ipcMain.handle('desktop:get-close-pref', () => closePreference);
  ipcMain.handle('desktop:set-close-pref', (_event, pref) => {
    saveClosePreference(pref);
    return closePreference;
  });
  ipcMain.handle('desktop:window-action', (_event, action) => {
    if (action === 'request-close') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.close();
      }
      return true;
    }
    if (action === 'minimize-tray' || action === 'close-to-tray' || action === 'hide') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.hide();
      }
      return true;
    }
    if (action === 'minimize') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.minimize();
      }
      return true;
    }
    if (action === 'maximize') {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMaximized()) {
          mainWindow.unmaximize();
        } else {
          mainWindow.maximize();
        }
      }
      return true;
    }
    if (action === 'quit') {
      isQuitting = true;
      if (notifyTimer) clearInterval(notifyTimer);
      stopSidecar();
      app.quit();
      return true;
    }
    return false;
  });
}

function buildLoadingHtml(errorMessage = '') {
  const detail = errorMessage
    ? `<p style="color:#b91c1c;">${errorMessage}</p><p>内置本地服务未能正常启动，请检查 8788 端口是否被其他程序占用。</p>`
    : '<p>正在启动本地工作台与扩展接收器（127.0.0.1:8788）...</p>';
  return `data:text/html;charset=utf-8,${encodeURIComponent(`
    <!doctype html>
    <html lang="zh-CN">
      <body style="font-family:system-ui,-apple-system,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;background:#f8fafc;color:#0f172a;">
        <div style="text-align:center;max-width:460px;padding:24px;background:#fff;border:1px solid #e2e8f0;border-radius:12px;">
          <h2 style="margin:0 0 10px 0;">下一站 · Nexstep 求职智能体</h2>
          ${detail}
        </div>
      </body>
    </html>
  `)}`;
}

async function launchCollectorBrowser() {
  try {
    await httpRequest(`${BASE_URL}/api/system/launch-browser`, 'POST', 5000);
  } catch {
    // fallback: ignore if backend busy
  }
}

function showWindow(targetPath = '/review') {
  if (!mainWindow) {
    createWindow(targetPath);
    return;
  }
  if (mainWindow.isMinimized()) {
    mainWindow.restore();
  }
  mainWindow.show();
  mainWindow.focus();
  if (targetPath && mainWindow.webContents.getURL() !== `${BASE_URL}${targetPath}`) {
    mainWindow.loadURL(`${BASE_URL}${targetPath}`);
  }
}

function createTray() {
  if (tray) return;
  const icon = loadAppIcon();
  tray = new Tray(icon);
  tray.setToolTip('下一站 · Nexstep 求职智能体');
  const menu = Menu.buildFromTemplate([
    { label: '打开 下一站', click: () => showWindow('/review') },
    { label: '查看消息通知中心', click: () => showWindow('/review#inbox') },
    { label: '偏好与账号设置', click: () => showWindow('/review#settings') },
    { label: '打开开发进度看板 (浏览器)', click: () => shell.openExternal(`${BASE_URL}/progress`) },
    { type: 'separator' },
    {
      label: '立即同步手机端审阅结果',
      click: async () => {
        try {
          const res = await httpRequest(`${BASE_URL}/api/relay/pull`, 'POST', 8000);
          const data = JSON.parse(res.body || '{}');
          if (Notification.isSupported()) {
            const body = data.error
              ? `同步失败：${data.error}`
              : Number(data.applied_count || 0) > 0
                ? `已同步并应用 ${data.applied_count} 条手机端审阅结果`
                : '当前暂无新的手机端审阅结果';
            new Notification({ title: 'Nexstep 云端中继同步', body }).show();
          }
          await pollNotifications();
        } catch {
          // non-fatal
        }
      },
    },
    { label: '启动带插件采集浏览器 (9222)', click: () => launchCollectorBrowser() },
    {
      label: '检查 GitHub Releases 新版',
      click: async () => {
        const info = await checkGitHubLatestRelease();
        if (Notification.isSupported()) {
          new Notification({
            title: '下一站 GitHub Release 检查',
            body: info.ok && info.latest_tag
              ? (info.has_update
                ? `发现新版 ${info.latest_tag}（当前 ${info.current_version}），正在打开安装包下载`
                : `当前已是最新版本 ${info.current_version}`)
              : `当前版本 ${info.current_version}（暂未发布或网络不可达，点击前往 Releases）`,
          }).show();
        }
        const target = (info.has_update && info.installer_url) ? info.installer_url : info.html_url;
        if (target) shell.openExternal(target);
      },
    },
    { type: 'separator' },
    {
      label: '退出 下一站',
      click: () => {
        isQuitting = true;
        if (notifyTimer) clearInterval(notifyTimer);
        stopSidecar();
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
  tray.on('double-click', () => showWindow('/review'));
}

async function pollNotifications() {
  try {
    const res = await httpRequest(`${BASE_URL}/api/notifications?unread_only=true&limit=5`, 'GET', 2000);
    if (res.status < 200 || res.status >= 300) return;
    const data = JSON.parse(res.body || '{}');
    const unread = Number(data.unread_count || 0);
    const pendingHigh = Number(data.pending_high_score_count || 0);
    const badgeCount = pendingHigh > 0 ? pendingHigh : unread;
    updateTaskbarBadge(badgeCount);
    if (tray) {
      const parts = [];
      if (pendingHigh > 0) parts.push(`${pendingHigh} 份高分待审`);
      if (unread > 0) parts.push(`${unread} 条未读提醒`);
      tray.setToolTip(parts.length > 0 ? `Nexstep（${parts.join(' · ')}）` : '下一站 · Nexstep 求职智能体');
    }
    const items = Array.isArray(data.items) ? data.items : [];
    syncOptimisticCache();
    const newest = items[0];
    if (newest && Number(newest.id) > lastNotifiedId) {
      lastNotifiedId = Number(newest.id);
      if (Notification.isSupported()) {
        const toast = new Notification({
          title: newest.title || '下一站 求职提醒',
          body: newest.body || '',
        });
        toast.on('click', () => {
          const tab = newest.action_tab || 'inbox';
          showWindow(`/review#${tab}`);
        });
        toast.show();
      }
    }
  } catch {
    // Ignore transient startup/polling errors
  }
}

async function crossfadeSplashToMain(splashWin, mainWin) {
  if (!mainWin || mainWin.isDestroyed()) return;
  try {
    if (splashWin && !splashWin.isDestroyed()) {
      const b = splashWin.getBounds();
      mainWin.setBounds(b);
      splashWin.setAlwaysOnTop(true);
      splashWin.webContents.executeJavaScript("document.body.classList.add('exiting')").catch(() => {});
    }
    mainWin.setOpacity(0);
    mainWin.show();
    const durationMs = 340;
    const stepMs = 16;
    const totalSteps = Math.max(1, Math.round(durationMs / stepMs));
    for (let i = 1; i <= totalSteps; i += 1) {
      const t = i / totalSteps;
      // Smooth cubic ease-out: 1 - (1 - t)^3
      const eased = 1 - Math.pow(1 - t, 3);
      if (!mainWin.isDestroyed()) {
        mainWin.setOpacity(Math.min(1, eased));
      }
      if (splashWin && !splashWin.isDestroyed()) {
        splashWin.setOpacity(Math.max(0, 1 - eased));
      }
      await new Promise((r) => setTimeout(r, stepMs));
    }
    if (!mainWin.isDestroyed()) {
      mainWin.setOpacity(1);
      mainWin.focus();
    }
  } finally {
    if (splashWin && !splashWin.isDestroyed()) {
      splashWin.destroy();
    }
  }
}

async function createWindow(initialPath = '/review') {
  const icon = loadAppIcon();
  const splashTheme = readSplashTheme();
  const splashFile = path.join(__dirname, 'splash.html');
  const hasSplash = fs.existsSync(splashFile);
  let splashWin = null;
  const splashStartedAt = Date.now();

  if (hasSplash) {
    splashWin = new BrowserWindow({
      width: 1360,
      height: 860,
      center: true,
      frame: false,
      resizable: false,
      backgroundColor: splashTheme.bgStart || '#F8FAFC',
      title: '下一站 · Nexstep',
      icon,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    await splashWin.loadFile(splashFile, {
      query: {
        bgStart: splashTheme.bgStart,
        bgEnd: splashTheme.bgEnd,
        accent: splashTheme.accent,
        textMode: splashTheme.textMode,
      },
    });
  }

  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 980,
    minHeight: 680,
    center: true,
    show: !hasSplash,
    frame: false,
    backgroundColor: splashTheme.bgStart || '#F8FAFC',
    title: '下一站 · Nexstep',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://127.0.0.1:') || url.startsWith('http://localhost:')) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    if (isQuitting) return;
    if (closePreference === 'quit') {
      isQuitting = true;
      if (notifyTimer) clearInterval(notifyTimer);
      stopSidecar();
      return;
    }
    if (tray) {
      event.preventDefault();
      if (closePreference === 'tray') {
        mainWindow.hide();
      } else {
        mainWindow.webContents.send('desktop:request-close-confirm');
      }
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const sidecarPromise = ensureSidecarRunning();
  if (!hasSplash) {
    await mainWindow.loadURL(buildLoadingHtml());
  }

  const ready = await sidecarPromise;
  if (ready && mainWindow && !mainWindow.isDestroyed()) {
    await mainWindow.loadURL(`${BASE_URL}${initialPath}`);
    // Wait briefly so React Spatial Hub finishes first paint before revealing
    await new Promise((r) => setTimeout(r, 220));
    const minSplashMs = 1350;
    const elapsed = Date.now() - splashStartedAt;
    if (hasSplash && elapsed < minSplashMs) {
      await new Promise((r) => setTimeout(r, minSplashMs - elapsed));
    }
    if (splashWin && !splashWin.isDestroyed()) {
      await crossfadeSplashToMain(splashWin, mainWindow);
    } else if (!mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
    syncOptimisticCache();
  } else if (mainWindow && !mainWindow.isDestroyed()) {
    const errWin = splashWin && !splashWin.isDestroyed() ? splashWin : mainWindow;
    if (hasSplash) {
      errWin.webContents.send('sidecar:status', {
        state: 'error',
        message: '内置本地后端服务未能在 25 秒内就绪，请检查日志目录或 8788 端口占用。',
      });
    } else {
      await mainWindow.loadURL(buildLoadingHtml('内置本地后端服务未能在 25 秒内就绪。'));
    }
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', async () => {
    await ensureSidecarRunning();
    showWindow('/review');
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.reloadIgnoringCache();
    }
  });

  app.whenReady().then(async () => {
    loadClosePreference();
    registerIpcHandlers();
    createTray();
    await createWindow('/review');
    await pollNotifications();
    notifyTimer = setInterval(pollNotifications, 20000);
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (notifyTimer) clearInterval(notifyTimer);
    stopSidecar();
  });

  app.on('window-all-closed', () => {
    if (isQuitting || process.platform !== 'darwin') {
      if (isQuitting) {
        app.quit();
      }
    }
  });
}
