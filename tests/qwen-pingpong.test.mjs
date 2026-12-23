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
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));

function id3Frame(id, payload, flags = [0, 0], version = 3) {
  const b = Buffer.alloc(10 + payload.length);
  b.write(id, 0, "ascii");
  if (version >= 4) {
    b[4] = (payload.length >> 21) & 127; b[5] = (payload.length >> 14) & 127;
    b[6] = (payload.length >> 7) & 127; b[7] = payload.length & 127;
  } else b.writeUInt32BE(payload.length, 4);
  b[8] = flags[0]; b[9] = flags[1];
  payload.copy(b, 10);
  return b;
}
function id3(frames, version = 3) {
  const body = Buffer.concat(frames);
  const head = Buffer.alloc(10);
  head.write("ID3"); head[3] = version;
  head[6] = (body.length >> 21) & 127; head[7] = (body.length >> 14) & 127;
  head[8] = (body.length >> 7) & 127; head[9] = body.length & 127;
  return new Uint8Array(Buffer.concat([head, body]));
}
const textFrame = (id, text, flags, version) =>
  id3Frame(id, Buffer.concat([Buffer.from([3]), Buffer.from(text)]), flags, version);

test("ID3: large cover frame does not hide later title/artist", () => {
  const tag = id3([
    id3Frame("APIC", Buffer.alloc(2 * 1024 * 1024, 1)),
    textFrame("TIT2", "Hello"), textFrame("TPE1", "Singer"),
  ]);
  assert.deepEqual(Core.parseId3(tag), { title: "Hello", artist: "Singer" });
});

test("ID3 v2.4 frame flags: data-length indicator and unsynchronisation", () => {
  const dli = id3Frame("TIT2",
    Buffer.concat([Buffer.from([0, 0, 0, 9, 3]), Buffer.from("WithDLI!")]), [0, 0x01], 4);
  assert.equal(Core.parseId3(id3([dli], 4)).title, "WithDLI!");
  // UTF-8 bytes containing FF 00 must de-unsynchronise back to FF.
  const raw = Buffer.from([3, 0x41, 0xff, 0x00, 0x42]);
  const unsync = id3Frame("TIT2", raw, [0, 0x02], 4);
  assert.ok(Core.parseId3(id3([unsync], 4)).title.startsWith("A"));
});

test("loudness clamp agrees with analysis (-120), M3U/search/fmt lows", () => {
  assert.equal(Core.sanitizeTrack({ id: "x", loudnessDb: -120 }).loudnessDb, -120);
  const entries = Core.parseM3u("#EXTM3U\n#EXTINF:10,Song Only\nsong.mp3\n");
  assert.equal(entries[0].artist, "", "no fake Unknown-artist match bonus");
  assert.equal(Core.searchTracks([{ title: "A", artist: "B", fileName: "golden.mp3" }], "golden").length, 1);
  assert.equal(Core.fmtBytes(512.6), "513 B");
});

function loadMain({ lock = true, saveResult, openResult, saveDelay, openDelay } = {}) {
  const handlers = { on: {}, handle: {}, appOn: {} };
  const state = { quit: 0, destroyed: 0, windows: [], saveCalls: [], openCalls: [],
    permissionRequest: null, permissionCheck: null };
  class FakeWindow {
    constructor(opts) {
      this.opts = opts; this.listeners = {};
      this.mainFrame = { url: "file://" + path.join(root, "index.html") };
      this.webContents = {
        mainFrame: this.mainFrame,
        session: {
          setPermissionRequestHandler: (fn) => { state.permissionRequest = fn; },
          setPermissionCheckHandler: (fn) => { state.permissionCheck = fn; },
        },
        setWindowOpenHandler: () => {},
        on: (ev, fn) => { this.listeners["wc:" + ev] = fn; },
        executeJavaScript: () => Promise.resolve(true),
        reload: () => { state.reloaded = (state.reloaded || 0) + 1; },
      };
      state.windows.push(this);
    }
    removeMenu() {} destroy() { state.destroyed++; }
    isDestroyed() { return state.destroyed > 0; }
    on(ev, fn) { this.listeners[ev] = fn; }
    loadFile() {} isMinimized() { return false; } restore() {} focus() {}
  }
  const electron = {
    app: {
      requestSingleInstanceLock: () => lock,
      on: (ev, fn) => { handlers.appOn[ev] = fn; },
      whenReady: () => Promise.resolve(),
      quit: () => { state.quit++; },
      getPath: () => os.tmpdir(),
    },
    BrowserWindow: Object.assign(FakeWindow, { getAllWindows: () => state.windows }),
    dialog: {
      showSaveDialog: async (win, opts) => {
        state.saveCalls.push(opts);
        if (saveDelay) await saveDelay;
        return saveResult || { canceled: true };
      },
      showOpenDialog: async (win, opts) => {
        state.openCalls.push(opts);
        if (openDelay) await openDelay;
        return openResult || { canceled: true, filePaths: [] };
      },
      showMessageBox: async () => ({ response: 0 }),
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
  await new Promise((r) => setImmediate(r));
  return { ...ctx, win: ctx.state.windows[0] };
}
const trusted = (win) => ({ sender: win.webContents, senderFrame: win.mainFrame });

test("main: __proto__/constructor kinds cannot bypass caps", async () => {
  const { win, handlers } = await boot();
  const open = handlers.handle["arj:open-files"];
  assert.equal((await open(trusted(win), { kind: "__proto__" })).ok, false);
  assert.equal((await open(trusted(win), { kind: "constructor" })).ok, false);
});

test("main: save ext allowlist, long name keeps extension, permissions denied", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arjo-music-pp-"));
  const target = path.join(dir, "out.json");
  const { win, state, handlers } = await boot({
    saveResult: { canceled: false, filePath: target },
  });
  const save = handlers.handle["arj:save-file"];
  assert.equal((await save(trusted(win),
    { name: "evil.desktop", data: new Uint8Array([1]) })).ok, false);
  const longName = "p".repeat(120) + ".arjo-playlist.json";
  assert.equal((await save(trusted(win),
    { name: longName, data: new Uint8Array([123, 125]) })).ok, true);
  const shown = path.basename(state.saveCalls[0].defaultPath);
  assert.ok(shown.endsWith(".arjo-playlist.json"), shown);
  assert.ok(shown.length <= 120, shown);
  let granted = null;
  state.permissionRequest(null, "media", (v) => { granted = v; });
  assert.equal(granted, false);
  assert.equal(state.permissionCheck(), false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test("main: open/save dialogs are single-flight", async () => {
  let releaseOpen, releaseSave;
  const openDelay = new Promise((r) => { releaseOpen = r; });
  const saveDelay = new Promise((r) => { releaseSave = r; });
  const { win, handlers } = await boot({ openDelay, saveDelay });
  const open = handlers.handle["arj:open-files"];
  const save = handlers.handle["arj:save-file"];
  const firstOpen = open(trusted(win), { kind: "audio" });
  assert.equal((await open(trusted(win), { kind: "audio" })).busy, true);
  releaseOpen(); await firstOpen;
  const firstSave = save(trusted(win), { name: "x.json", data: new Uint8Array([1]) });
  assert.equal((await save(trusted(win),
    { name: "x.json", data: new Uint8Array([1]) })).busy, true);
  releaseSave(); await firstSave;
});

test("main: losing single-instance lock creates no window or handlers", async () => {
  const { handlers, state } = loadMain({ lock: false });
  await new Promise((r) => setImmediate(r));
  assert.equal(state.quit, 1);
  assert.equal(state.windows.length, 0);
  assert.deepEqual(Object.keys(handlers.handle), []);
});

test("renderer/android/css/docs ping-pong fixes are wired", () => {
  const app = read("app.js");
  assert.match(app, /dialogKind === "exit"/);
  assert.match(app, /__arjDismissDialog/);
  assert.match(app, /e\.key === "Tab" && dialog/);
  assert.match(app, /contextIds\.indexOf\(id\)/);
  assert.match(app, /newPlaylistModal\(function \(p\) \{ p\.trackIds\.push\(trackId\)/);
  assert.match(app, /Restore backup/, "backup scored matching + confirm");
  assert.match(app, /import size limit reached/);
  assert.match(app, /libraryGeneration\+\+/);
  assert.match(app, /pauseIntent/);
  assert.match(app, /baseIndexForQueuePos/);
  assert.match(app, /sleepFadeTimer/);
  assert.doesNotMatch(app, /on this phone|phone's audio engine/);
  const java = read("android/src/com/arj/arjomusic/MainActivity.java");
  assert.match(java, /new Thread\(new Runnable\(\)/);
  assert.match(java, /onRenderProcessGone/);
  assert.match(java, /backGeneration/);
  assert.match(java, /Truncate the stem, never the extension/);
  assert.match(read("android/AndroidManifest.xml"), /uiMode\|fontScale\|locale/);
  const css = read("style.css");
  assert.match(css, /safe-area-inset-top/);
  assert.match(css, /brand-text strong\{[^}]*text-overflow:ellipsis/);
  assert.match(css, /@media \(max-width:380px\)/);
  for (const f of ["README.md", "GUIDE.md", "guide.js"]) {
    assert.doesNotMatch(read(f), /60 MB|30 minutes|by file name, then by title/, f);
  }
  assert.doesNotMatch(read("tests/browser-check.mjs"), /\/home\/hatch/);
  const pkg = JSON.parse(read("package.json"));
  assert.equal(pkg.version, "1.0.5", "final release version");
  assert.match(pkg.devDependencies.electron, /^\^45\./);
  const lock = JSON.parse(read("package-lock.json"));
  assert.match(lock.packages["node_modules/electron"].version, /^45\./);
});
test("second audit + MiniMax fixes wired", () => {
  const app = read("app.js");
  assert.match(app, /createObjectStore\("meta"/, "meta store split from blobs");
  assert.match(app, /Meta-only write: never rewrites the audio blob/);
  assert.match(app, /tx\.oncomplete/, "idb resolves on commit");
  assert.match(app, /could not be loaded and were skipped; playlists kept as-is/);
  assert.match(app, /Restore backup\?/, "backup confirmation");
  assert.match(app, /waveformChain/, "waveform serialized");
  assert.match(app, /honest flat placeholder/);
  assert.match(app, /fingerprintBytes/);
  assert.match(app, /Already in /);
  assert.match(app, /already imported/);
  assert.match(app, /unsaved lyrics/);
});
test("matchEntries requires qualifying identity", () => {
  const tracks = [{ id: "1", title: "Real", artist: "A", fileName: "real.mp3", duration: 101 }];
  assert.deepEqual(Core.matchEntries([{ title: "Nope", artist: "Nobody", fileName: "nope.mp3", duration: 100 }], tracks),
    { ids: [], missing: 1 });
  assert.deepEqual(Core.matchEntries([{ title: "Nope", artist: "A", fileName: "x.mp3", duration: 0 }], tracks),
    { ids: [], missing: 1 });
  assert.deepEqual(Core.matchEntries([{ title: "Real", artist: "", fileName: "", duration: 100 }], tracks),
    { ids: ["1"], missing: 0 });
  const dup = [
    { id: "1", title: "Same", artist: "A", fileName: "a.mp3", duration: 100 },
    { id: "2", title: "Same", artist: "A", fileName: "b.mp3", duration: 100 },
  ];
  assert.deepEqual(Core.matchEntries([{ title: "Same", artist: "A", fileName: "", duration: 100 }], dup),
    { ids: [], missing: 1 }, "unresolved tie is missing, not a guess");
  assert.deepEqual(Core.matchEntries([{ title: "Same", artist: "A", fileName: "b.mp3", duration: 100 }], dup),
    { ids: ["2"], missing: 0 });
});
test("settings/stats/genre/fingerprint lows", () => {
  assert.equal(Core.sanitizeSettings({ volume: "loud" }).volume, 0.9);
  assert.deepEqual(Core.sanitizeSettings({ eq: [undefined, "x", 1, 2, 3] }).eq, [0, 0, 1, 2, 3]);
  assert.equal(Core.statsSummary([{ playCount: 2, duration: 10 }],
    { totalPlaySeconds: 5, totalPlays: 999 }).totalPlays, 999);
  assert.equal(Core.parseId3(new Uint8Array()).genre, undefined);
  const a = Core.fingerprintBytes(new Uint8Array([1, 2, 3]), 100);
  assert.notEqual(a, Core.fingerprintBytes(new Uint8Array([1, 2, 4]), 100));
  assert.equal(Core.dedupeKey({ fingerprint: a, title: "X", artist: "Y", duration: 1, size: 2 }),
    Core.dedupeKey({ fingerprint: a, title: "Edited", artist: "Z", duration: 9, size: 2 }));
});
test("hostile WAV byteRate rejected", () => {
  const wav = Core.encodeWav(Core.testToneSamples(1, 44100), 44100);
  assert.ok(Math.abs(Core.wavDuration(wav, wav.length) - 1) < 0.1);
  const bad = new Uint8Array(wav);
  bad[28] = 0xff; bad[29] = 0xff; bad[30] = 0xff; bad[31] = 0x7f; /* byteRate */
  assert.equal(Core.wavDuration(bad, bad.length), 0);
});
