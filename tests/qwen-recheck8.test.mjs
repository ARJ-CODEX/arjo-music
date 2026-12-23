/* Qwen recheck8 fixes: B1 history desync, B3 icon generator, mediums. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));

test("B1: view push during suppressed history traversal is deferred", () => {
  const app = read("app.js");
  assert.match(app, /var pendingViewPush = null;/);
  assert.match(app, /if \(suppressPop > 0\) pendingViewPush = \{ view: view, replace: push === "replace" \};/);
  assert.match(app, /if \(suppressPop > 0\) \{\s*var tok = suppressTokens\.shift\(\);/);
  assert.match(app, /function flushPendingViewPush\(\) \{\s*if \(suppressPop > 0\) return;/);
  /* Both reported call sites still close then navigate; deferral is central. */
  assert.match(app, /closeModal\(\);\s*\/\* Play from the list/);
  assert.match(app, /closeModal\(\); showView\("playlists"\); renderPlaylists\(\);/);
});

test("B3: icon generator fits maskable safe circle and emits round densities", () => {
  const gen = read("tools_make_icons.py");
  assert.match(gen, /icon\.resize\(\(372, 372\), Image\.LANCZOS\)/);
  assert.doesNotMatch(gen, /inner = icon\.resize\(\(512, 512\)/);
  for (const d of ["mdpi", "hdpi", "xhdpi", "xxhdpi", "xxxhdpi"]) {
    assert.match(gen, new RegExp(`\\("${d}",`));
  }
  assert.match(gen, /"ic_launcher\.png", "ic_launcher_round\.png"/);
  const sizes = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [density, px] of Object.entries(sizes)) {
    for (const name of ["ic_launcher.png", "ic_launcher_round.png"]) {
      const buf = fs.readFileSync(path.join(root, "android/res", `mipmap-${density}`, name));
      assert.equal(buf.subarray(1, 4).toString(), "PNG");
      assert.equal(buf.readUInt32BE(16), px, `${density}/${name} width`);
      assert.equal(buf.readUInt32BE(20), px, `${density}/${name} height`);
    }
  }
});

test("medium: sampled fingerprint distinguishes mid/tail, legacy kept for dedupe", () => {
  const head = new Uint8Array([1, 2, 3]);
  const a = Core.fingerprintSamples([
    { offset: 0, bytes: head }, { offset: 500, bytes: new Uint8Array([9]) },
    { offset: 900, bytes: new Uint8Array([7]) }], 1000);
  const same = Core.fingerprintSamples([
    { offset: 0, bytes: head }, { offset: 500, bytes: new Uint8Array([9]) },
    { offset: 900, bytes: new Uint8Array([7]) }], 1000);
  const diffMid = Core.fingerprintSamples([
    { offset: 0, bytes: head }, { offset: 500, bytes: new Uint8Array([8]) },
    { offset: 900, bytes: new Uint8Array([7]) }], 1000);
  const diffTail = Core.fingerprintSamples([
    { offset: 0, bytes: head }, { offset: 500, bytes: new Uint8Array([9]) },
    { offset: 900, bytes: new Uint8Array([6]) }], 1000);
  assert.equal(a, same);
  assert.notEqual(a, diffMid);
  assert.notEqual(a, diffTail);
  const app = read("app.js");
  assert.match(app, /sampleAt\(midOff\)/);
  assert.match(app, /sampleAt\(tailOff\)/);
  assert.match(app, /existing\[key\] \|\| existing\[legacyKey\]/);
  /* Long file names must not truncate the fingerprint hash away. */
  const fp = "x".repeat(120) + "|" + a;
  assert.equal(Core.sanitizeTrack({ id: "trk-1", fingerprint: fp }).fingerprint, fp);
});

test("medium: Android export cap counts UTF-8 bytes, not UTF-16 chars", () => {
  for (const s of ["", "abc", "é€", "🎵music", "a".repeat(1000) + "🎵".repeat(50)]) {
    assert.equal(Core.utf8ByteLength(s), Buffer.byteLength(s, "utf8"), JSON.stringify(s.slice(0, 12)));
  }
  assert.ok(Core.utf8ByteLength("🎵".repeat(100), 10) > 10, "early exit past cap");
  assert.match(read("app.js"), /Core\.utf8ByteLength\(text, 40 \* 1024 \* 1024\)/);
});

test("medium: embedded WASM is byte-identical to rust/peaks.wasm", () => {
  const js = read("peaks-wasm.js");
  const b64 = (js.match(/ArjoPeaksWasmBase64="([^"]+)"/) || [])[1];
  assert.ok(b64, "base64 module present");
  const embedded = Buffer.from(b64, "base64");
  const file = fs.readFileSync(path.join(root, "rust/peaks.wasm"));
  assert.ok(embedded.equals(file), `embedded ${embedded.length} vs file ${file.length}`);
});

test("medium/lows: t64 deb alternatives, dead bridges, CFG, crash reset, id guard", () => {
  const pkg = JSON.parse(read("package.json"));
  const depends = pkg.build.deb.depends.join("\n");
  assert.match(depends, /libgtk-3-0 \| libgtk-3-0t64/);
  assert.match(depends, /libatspi2\.0-0 \| libatspi2\.0-0t64/);
  assert.match(depends, /libasound2 \| libasound2t64/);
  const app = read("app.js");
  assert.doesNotMatch(app, /ChatForgeNative|NoteForgeNative|TaskForgeNative|HealthForgeNative/);
  assert.match(app, /viaHistory: function \(\) \{ return modalPushed \|\| drawerPushed; \}/);
  assert.match(app, /exclude: "#searchInput"/);
  assert.match(read("main.js"), /did-finish-load.*crashReloads = 0/);
  assert.equal(Core.sanitizeTrack({ id: ".." }), null);
  assert.equal(Core.sanitizeTrack({ id: "." }), null);
  assert.ok(Core.sanitizeTrack({ id: "trk.1" }));
  assert.match(app, /if \(!audio\.paused\) countPendingPlay\(\);/);
});
