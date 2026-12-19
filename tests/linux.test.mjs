import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Module from "node:module";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

/* Load main.js with a fake Electron so the real close/IPC wiring runs. */
function loadMain({ saveDialogResult, openDialogResult, messageBoxResponse } = {}) {
  const handlers = { on: {}, handle: {}, appOn: {} };
  const state = { quit: 0, destroyed: 0, windows: [], saveDialogCalls: [], openDialogCalls: [], messageBoxCalls: [], messageBoxResponse };
  class FakeWindow {
    constructor(opts) {
      this.opts = opts;
      this.listeners = {};
      this.mainFrame = { url: "file://" + path.join(root, "index.html") };
      this.webContents = {
        mainFrame: this.mainFrame,
        setWindowOpenHandler: (fn) => { this.windowOpenHandler = fn; },
        on: (ev, fn) => { this.listeners["wc:" + ev] = fn; },
        executeJavaScript: (code) => {
          this.lastJs = code;
          return this.jsHang ? new Promise(() => {}) : Promise.resolve(this.jsResult);
        },
      };
      state.windows.push(this);
    }
    removeMenu() {}
    destroy() { state.destroyed++; }
    isDestroyed() { return state.destroyed > 0; }
    on(ev, fn) { this.listeners[ev] = fn; }
    loadFile() {}
    isMinimized() { return false; }
    restore() {}
    focus() {}
  }
  const electron = {
    app: {
      requestSingleInstanceLock: () => true,
      on: (ev, fn) => { handlers.appOn[ev] = fn; },
      whenReady: () => Promise.resolve(),
      quit: () => { state.quit++; },
      getPath: () => os.tmpdir(),
    },
    BrowserWindow: Object.assign(FakeWindow, { getAllWindows: () => state.windows }),
    dialog: {
      showSaveDialog: async (win, opts) => {
        state.saveDialogCalls.push(opts);
        return saveDialogResult || { canceled: true };
      },
      showOpenDialog: async (win, opts) => {
        state.openDialogCalls.push(opts);
        return openDialogResult || { canceled: true, filePaths: [] };
      },
      showMessageBox: async (win, opts) => {
        state.messageBoxCalls.push(opts);
        return { response: state.messageBoxResponse ?? 0 };
      },
    },
    ipcMain: {
      on: (ch, fn) => { handlers.on[ch] = fn; },
      handle: (ch, fn) => { handlers.handle[ch] = fn; },
    },
    shell: { openExternal: () => {} },
  };
  const require = createRequire(import.meta.url);
  const mainPath = path.join(root, "main.js");
  delete require.cache[mainPath];
  const originalLoad = Module._load;
  Module._load = function (request, ...args) {
    if (request === "electron") return electron;
    return originalLoad.call(this, request, ...args);
  };
  try { require(mainPath); } finally { Module._load = originalLoad; }
  return { handlers, state };
}

async function boot(opts) {
  const ctx = loadMain(opts);
  await new Promise((r) => setImmediate(r)); // whenReady().then(create)
  assert.equal(ctx.state.windows.length, 1, "one window created");
  return { ...ctx, win: ctx.state.windows[0] };
}
const trustedEvent = (win) => ({ sender: win.webContents, senderFrame: win.mainFrame });
const tick = () => new Promise((r) => setImmediate(r));

test("linux window is desktop-sized, isolated, and navigation is locked down", async () => {
  const { win } = await boot();
  assert.ok(win.opts.width >= 1100 && win.opts.height >= 700);
  assert.equal(win.opts.webPreferences.contextIsolation, true);
  assert.equal(win.opts.webPreferences.nodeIntegration, false);
  assert.equal(win.opts.webPreferences.sandbox, true);
  assert.match(win.opts.webPreferences.preload, /preload\.js$/);
  assert.deepEqual(win.windowOpenHandler({ url: "https://example.com" }), { action: "deny" });
  let prevented = false;
  win.listeners["wc:will-navigate"]({ preventDefault: () => { prevented = true; } }, "https://evil.example/");
  assert.equal(prevented, true);
});

test("close asks Stay/Exit via __arjRequestExit; Stay keeps the window", async () => {
  const { win, state, handlers } = await boot();
  win.jsResult = true; // prompt opened in renderer
  let prevented = false;
  win.listeners.close({ preventDefault: () => { prevented = true; } });
  await tick(); await tick();
  assert.equal(prevented, true);
  assert.match(win.lastJs, /__arjRequestExit/);
  assert.equal(state.quit, 0, "Stay must not quit");
  assert.equal(state.destroyed, 0);
  // A second close click while the prompt is open does not stack prompts.
  win.listeners.close({ preventDefault: () => {} });
  await tick();
  // User chose Stay: arj:stay clears the guard so closing asks again.
  handlers.on["arj:stay"](trustedEvent(win));
  win.jsResult = true;
  win.listeners.close({ preventDefault: () => {} });
  await tick(); await tick();
  assert.equal(state.quit, 0);
});

test("Exit path: trusted arj:exit quits, untrusted sender is ignored", async () => {
  const { win, state, handlers } = await boot();
  handlers.on["arj:exit"]({ sender: {}, senderFrame: win.mainFrame });
  assert.equal(state.quit, 0, "foreign sender cannot exit the app");
  handlers.on["arj:exit"]({ sender: win.webContents, senderFrame: { url: "https://evil.example/" } });
  assert.equal(state.quit, 0, "foreign frame cannot exit the app");
  handlers.on["arj:exit"](trustedEvent(win));
  assert.equal(state.destroyed, 1, "confirmed exit destroys, bypassing beforeunload veto");
  // After confirmed exit, close no longer blocks.
  let prevented = false;
  win.listeners.close({ preventDefault: () => { prevented = true; } });
  assert.equal(prevented, false);
});

test("missing exit hook quits instead of trapping the user", async () => {
  const { win, state } = await boot();
  win.jsResult = null;
  win.listeners.close({ preventDefault: () => {} });
  await tick(); await tick();
  assert.equal(state.quit, 1);
});

test("save dialog writes real bytes, sanitizes name, rejects bad payloads", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arjo-music-linux-test-"));
  const target = path.join(dir, "backup.json");
  const { win, state, handlers } = await boot({
    saveDialogResult: { canceled: false, filePath: target },
  });
  const save = handlers.handle["arj:save-file"];
  const ok = await save(trustedEvent(win), { name: "../../backup.json", data: new Uint8Array([123, 125, 10]) });
  assert.equal(ok.ok, true);
  assert.deepEqual([...fs.readFileSync(target)], [123, 125, 10]);
  assert.equal(path.basename(state.saveDialogCalls[0].defaultPath), "backup.json", "path traversal stripped");
  assert.equal((await save({ sender: {}, senderFrame: win.mainFrame },
    { name: "x.json", data: new Uint8Array([1]) })).ok, false);
  assert.equal((await save(trustedEvent(win), { name: "x.json", data: new Uint8Array(0) })).ok, false);
  assert.equal((await save(trustedEvent(win), { name: "..", data: new Uint8Array([1]) })).ok, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("save dialog cancel reports canceled and writes nothing", async () => {
  const { win, handlers } = await boot({ saveDialogResult: { canceled: true } });
  const res = await handlers.handle["arj:save-file"](trustedEvent(win),
    { name: "mix.m3u", data: new Uint8Array([35, 69]) });
  assert.deepEqual(res, { ok: false, canceled: true });
});

test("open dialog reads picked audio files, rejects bad kind/sender, cancel is clean", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arjo-music-open-test-"));
  const a = path.join(dir, "Golden Hour - Midnight Drive.wav");
  const b = path.join(dir, "Red Horizon.mp3");
  fs.writeFileSync(a, Buffer.from([82, 73, 70, 70]));
  fs.writeFileSync(b, Buffer.from([73, 68, 51]));
  const { win, state, handlers } = await boot({
    openDialogResult: { canceled: false, filePaths: [a, b, dir] },
  });
  const open = handlers.handle["arj:open-files"];
  const res = await open(trustedEvent(win), { kind: "audio" });
  assert.equal(res.ok, true);
  assert.equal(res.files.length, 3);
  assert.equal(res.files[0].name, "Golden Hour - Midnight Drive.wav");
  assert.deepEqual([...res.files[0].data], [82, 73, 70, 70]);
  assert.deepEqual([...res.files[1].data], [73, 68, 51]);
  assert.ok(res.files[2].error, "directory entry reported, not read");
  const call = state.openDialogCalls[0];
  assert.ok(call.properties.includes("multiSelections"), "audio import is multi-select");
  assert.ok(call.filters[0].extensions.includes("mp3") && call.filters[0].extensions.includes("flac"));
  assert.equal((await open(trustedEvent(win), { kind: "../../etc/passwd" })).ok, false);
  assert.equal((await open(trustedEvent(win), {})).ok, false);
  assert.equal((await open({ sender: {}, senderFrame: win.mainFrame }, { kind: "audio" })).ok, false);
  fs.rmSync(dir, { recursive: true, force: true });

  const c = await boot({ openDialogResult: { canceled: true, filePaths: [] } });
  assert.deepEqual(await c.handlers.handle["arj:open-files"](trustedEvent(c.win), { kind: "backup" }),
    { ok: false, canceled: true });
  assert.ok(!c.state.openDialogCalls[0].properties.includes("multiSelections"),
    "backup import is single-select");
  assert.deepEqual(c.state.openDialogCalls[0].filters[0].extensions, ["json"]);
});

test("open dialog enforces per-kind size caps", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arjo-music-cap-test-"));
  const big = path.join(dir, "big.m3u");
  fs.writeFileSync(big, Buffer.alloc(5 * 1024 * 1024 + 1, 35));
  const { win, handlers } = await boot({
    openDialogResult: { canceled: false, filePaths: [big] },
  });
  const res = await handlers.handle["arj:open-files"](trustedEvent(win), { kind: "playlist" });
  assert.equal(res.ok, true);
  assert.ok(res.files[0].error && !res.files[0].data, "oversized playlist not read into memory");
  fs.rmSync(dir, { recursive: true, force: true });
});

test("renderer wires native open/save + exit, package is 1.0.4 linux-ready", () => {
  const app = read("app.js"), preload = read("preload.js");
  assert.match(app, /ArjNative\.saveFile/);
  assert.match(app, /ArjNative\.openFiles/);
  assert.match(app, /nativeOpen\("audio"\)/);
  assert.match(app, /nativeOpen\("backup"\)/);
  assert.match(app, /nativeOpen\("playlist"\)/);
  assert.match(app, /Save canceled/);
  assert.match(app, /window\.__arjRequestExit/);
  assert.match(app, /ArjNative\.stayApp/);
  assert.match(preload, /arj:save-file/);
  assert.match(preload, /arj:open-files/);
  assert.match(preload, /arj:exit/);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "1.0.4");
  assert.equal(pkg.author, "A.R.J");
  assert.equal(pkg.main, "main.js");
  const targets = pkg.build.linux.target.map((x) => x.target).sort();
  assert.deepEqual(targets, ["AppImage", "deb"]);
  for (const f of ["main.js", "preload.js", "index.html", "app.js", "core.js",
                   "peaks-wasm.js", "guide.js", "locale-en.js"]) {
    assert.ok(pkg.build.files.includes(f), f + " packaged");
  }
  assert.match(read("android/AndroidManifest.xml"), /versionCode="10004" android:versionName="1\.0\.4"/);
  assert.match(read("GUIDE.md"), /ARJO Music on Linux/);
  assert.match(read("guide.js"), /ARJO Music on Linux/);
  assert.match(read("README.md"), /1\.0\.4-linux-x86_64\.AppImage/);
});
