'use strict';
/* ARJO Music Linux desktop shell by A.R.J. Renderer has no Node access. */
const { app, BrowserWindow, dialog, ipcMain, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const APP_PATH = path.join(__dirname, 'index.html');
const APP_URL = pathToFileURL(APP_PATH).href;
const CLOSE_HOOK_TIMEOUT_MS = (() => {
  const n = Number(process.env.ARJO_MUSIC_CLOSE_TIMEOUT_MS);
  return Number.isFinite(n) && n >= 10 && n <= 60000 ? n : 5000;
})();

let win = null;
let confirmedExit = false;
let closePromptInFlight = false;
const MAX_SAVE_BYTES = 64 * 1024 * 1024;
const AUDIO_EXTS = ['mp3','m4a','aac','ogg','opus','wav','flac','webm'];
const OPEN_KINDS = {
  audio: { title: 'Import music', multi: true, maxBytes: 1024*1024*1024, maxFiles: 2000, maxTotalBytes: 512*1024*1024,
    filters: [{ name: 'Audio files', extensions: AUDIO_EXTS }, { name: 'All files', extensions: ['*'] }] },
  backup: { title: 'Import ARJO Music backup', multi: false, maxBytes: 32*1024*1024, maxFiles: 1,
    filters: [{ name: 'ARJO Music backup (JSON)', extensions: ['json'] }] },
  playlist: { title: 'Import playlist', multi: false, maxBytes: 5*1024*1024, maxFiles: 1,
    filters: [{ name: 'Playlist (JSON or M3U)', extensions: ['json','m3u','m3u8'] }] },
};

if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
});

/* The app page itself, ignoring hash/search: the menu and guide push
   #menu/#guide history states, which must not break trust (N1).
   Protocol, host, and pathname still have to match exactly. */
const APP_URL_PARTS = new URL(APP_URL);
function isAppUrl(url) {
  try {
    const u = new URL(url);
    return u.protocol === APP_URL_PARTS.protocol &&
      u.host === APP_URL_PARTS.host &&
      u.pathname === APP_URL_PARTS.pathname;
  } catch { return false; }
}

/* Only the app's own main frame may use privileged IPC. */
function isTrustedSender(event) {
  if (!win || event.sender !== win.webContents) return false;
  const frame = event.senderFrame;
  if (!frame || frame !== win.webContents.mainFrame) return false;
  return isAppUrl(frame.url);
}

ipcMain.on('arj:exit', (event) => {
  if (!isTrustedSender(event)) return;
  confirmedExit = true;
  closePromptInFlight = false;
  /* destroy() bypasses the renderer beforeunload veto: the user already
     confirmed Exit in the Stay/Exit dialog (B1). */
  if (win && !win.isDestroyed()) win.destroy();
  else app.quit();
});

ipcMain.on('arj:stay', (event) => {
  if (!isTrustedSender(event)) return;
  closePromptInFlight = false;
});

/* Real native open dialog: audio import (multi), backup and playlist
   import. Only files the user picks in the dialog are read, size-capped
   per kind; bytes return to the trusted renderer as Uint8Array. */
ipcMain.handle('arj:open-files', async (event, payload) => {
  if (!isTrustedSender(event)) return { ok: false, error: 'untrusted sender' };
  const kind = payload && typeof payload.kind === 'string' ? payload.kind : '';
  const spec = OPEN_KINDS[kind];
  if (!spec) return { ok: false, error: 'invalid kind' };
  const result = await dialog.showOpenDialog(win, {
    title: spec.title,
    defaultPath: app.getPath('music'),
    filters: spec.filters,
    properties: spec.multi ? ['openFile', 'multiSelections'] : ['openFile'],
  });
  if (result.canceled || !result.filePaths || !result.filePaths.length) {
    return { ok: false, canceled: true };
  }
  const paths = result.filePaths.slice(0, spec.maxFiles);
  const files = [];
  let totalBytes = 0; /* total budget: per-file caps alone allow OOM */
  for (const filePath of paths) {
    try {
      const st = await fs.promises.stat(filePath);
      if (!st.isFile()) { files.push({ name: path.basename(filePath), error: 'not a file' }); continue; }
      if (st.size > spec.maxBytes) { files.push({ name: path.basename(filePath), error: 'file too large' }); continue; }
      if (spec.maxTotalBytes && totalBytes + st.size > spec.maxTotalBytes) {
        files.push({ name: path.basename(filePath), error: 'import size limit reached; import the rest in a second batch' }); continue;
      }
      totalBytes += st.size;
      const data = await fs.promises.readFile(filePath);
      if (data.byteLength > spec.maxBytes) { files.push({ name: path.basename(filePath), error: 'file too large' }); continue; }
      files.push({ name: path.basename(filePath), data: new Uint8Array(data) });
    } catch {
      files.push({ name: path.basename(filePath), error: 'could not read file' });
    }
  }
  return { ok: true, files };
});

/* Real native save dialog for backup / playlist JSON / M3U exports. */
ipcMain.handle('arj:save-file', async (event, payload) => {
  if (!isTrustedSender(event)) return { ok: false, error: 'untrusted sender' };
  const rawName = payload && typeof payload.name === 'string' ? payload.name : '';
  const name = path.basename(rawName).replace(/[^\p{L}\p{N}._\- ]+/gu, '_').slice(0, 120);
  const data = payload && payload.data;
  const bytes = data instanceof Uint8Array ? data
    : (data && data.type === 'Buffer' && Array.isArray(data.data) ? Uint8Array.from(data.data) : null);
  if (!name || name === '.' || name === '..' || !bytes) return { ok: false, error: 'invalid file' };
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SAVE_BYTES) {
    return { ok: false, error: 'file size out of range' };
  }
  const ext = path.extname(name).slice(1).toLowerCase();
  const filters = ext === 'json' ? [{ name: 'ARJO Music JSON', extensions: ['json'] }]
    : (ext === 'm3u' || ext === 'm3u8') ? [{ name: 'M3U playlist', extensions: ['m3u', 'm3u8'] }]
    : ext === 'txt' ? [{ name: 'Text', extensions: ['txt'] }]
    : [{ name: 'All files', extensions: ['*'] }];
  const result = await dialog.showSaveDialog(win, {
    title: 'Save from ARJO Music',
    defaultPath: path.join(app.getPath('downloads'), name),
    filters,
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  /* Atomic save (B3): write a temp file in the same directory, fsync,
     then rename over the target, so a crash mid-write can never truncate
     an existing backup. */
  const dir = path.dirname(result.filePath);
  const tmp = path.join(dir, '.arjo-music-' + process.pid + '-' +
    crypto.randomBytes(6).toString('hex') + '.tmp');
  try {
    const handle = await fs.promises.open(tmp, 'wx');
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally { await handle.close(); }
    await fs.promises.rename(tmp, result.filePath);
    try { const dh = await fs.promises.open(dir, 'r'); await dh.sync(); await dh.close(); } catch { /* dir fsync is best effort */ }
    return { ok: true, name: path.basename(result.filePath) };
  } catch {
    try { await fs.promises.unlink(tmp); } catch { /* already gone */ }
    return { ok: false, error: 'could not write file' };
  }
});

function create() {
  win = new BrowserWindow({
    width: 1280, height: 900, minWidth: 760, minHeight: 560,
    title: 'ARJO Music by A.R.J', backgroundColor: '#0a0a0c', autoHideMenuBar: true,
    icon: path.join(__dirname, 'icon-512.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true,
    },
  });
  win.removeMenu();
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  /* Only the app's own page may ever load in this window (B2): a dropped
     or linked local HTML file must not replace the editor. */
  win.webContents.on('will-navigate', (e, url) => {
    if (!isAppUrl(url)) e.preventDefault();
  });
  win.webContents.on('will-frame-navigate', (e, url) => {
    const target = typeof url === 'string' ? url : (e && e.url);
    if (target && !isAppUrl(target)) e.preventDefault();
  });
  /* A crashed renderer can never answer the Stay/Exit prompt; clear the
     one-prompt guard so the next close click can retry (N2). */
  const resetClosePrompt = () => { closePromptInFlight = false; };
  win.webContents.on('render-process-gone', resetClosePrompt);
  win.webContents.on('crashed', resetClosePrompt);
  win.webContents.on('will-prevent-unload', (e) => {
    if (confirmedExit) e.preventDefault(); /* allow the confirmed exit (B1) */
  });
  /* Root close asks Stay/Exit in-app (Back law, Linux alike).
     The renderer exposes __arjRequestExit(): it shows the Stay/Exit dialog;
     choosing Exit calls ArjNative.exitApp() ('arj:exit' above), choosing
     Stay resolves false and the window stays open. If the hook is missing
     or throws, quit rather than trapping the user in an unclosable window. */
  win.on('close', (e) => {
    if (confirmedExit) return;
    e.preventDefault();
    if (closePromptInFlight) return; /* one prompt at a time */
    closePromptInFlight = true;
    /* Start the in-app prompt without awaiting the user's decision, but
       time out a hung renderer (R1) and fall back to a native prompt. */
    const hook = win.webContents.executeJavaScript(
      'typeof window.__arjRequestExit === "function" ? (window.__arjRequestExit(), true) : null'
    );
    let timer = null;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => resolve('timeout'), CLOSE_HOOK_TIMEOUT_MS);
      if (timer.unref) timer.unref();
    });
    Promise.race([hook, timeout]).then((result) => {
      clearTimeout(timer);
      if (result === null) { /* hook missing: never trap the user */
        confirmedExit = true; closePromptInFlight = false; app.quit();
      } else if (result === 'timeout') {
        dialog.showMessageBox(win, {
          type: 'question', buttons: ['Stay', 'Exit'], defaultId: 0, cancelId: 0,
          title: 'Exit ARJO Music?', message: 'Exit ARJO Music, or stay?',
        }).then(({ response }) => {
          closePromptInFlight = false;
          if (response === 1) {
            confirmedExit = true;
            if (win && !win.isDestroyed()) win.destroy(); else app.quit();
          }
        }).catch(() => { closePromptInFlight = false; });
      }
      /* result true: prompt is open; Exit arrives via arj:exit,
         Stay via arj:stay, either of which clears closePromptInFlight. */
    }).catch(() => { clearTimeout(timer); confirmedExit = true; closePromptInFlight = false; app.quit(); });
  });
  win.on('closed', () => { win = null; });
  win.loadFile(APP_PATH);
}

app.whenReady().then(create);
app.on('window-all-closed', () => app.quit());
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) create(); });
