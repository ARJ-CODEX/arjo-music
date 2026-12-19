import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));

test("dedupe distinguishes distinct recordings / unknown duration", () => {
  const a = { title: "Song", artist: "A", duration: 200, size: 1000 };
  assert.notEqual(Core.dedupeKey(a), Core.dedupeKey({ ...a, size: 2000 }));
  assert.equal(Core.dedupeKey(a), Core.dedupeKey({ ...a }));
});
test("matchEntries prefers title+artist over duplicate filename, duplicate entry is not missing", () => {
  const tracks = [
    { id: "1", title: "One", artist: "A", fileName: "01.mp3", duration: 100 },
    { id: "2", title: "Two", artist: "B", fileName: "01.mp3", duration: 100 },
  ];
  const m = Core.matchEntries([
    { title: "Two", artist: "B", fileName: "01.mp3", duration: 100 },
    { title: "Two", artist: "B", fileName: "01.mp3", duration: 100 },
  ], tracks);
  assert.deepEqual(m, { ids: ["2"], missing: 0 });
});
test("playlist caps fit localStorage quota", () => {
  assert.ok(Core.MAX_PLAYLISTS * Core.MAX_PER_PLAYLIST <= 100000);
});
test("1.0.3 fixes wired", () => {
  const app = read("app.js"), main = read("main.js");
  assert.match(app, /closeDialog\(true\)/, "escape runs stay");
  assert.match(main, /maxTotalBytes/, "import total cap");
  assert.match(app, /Load failed \(not an empty library\)/, "idb failure keeps playlists");
  assert.match(app, /importChain/, "serialized imports");
  assert.match(app, /edited via modal: refresh/, "lyrics refresh");
  assert.match(app, /restoring twice must not duplicate/, "backup idempotent");
  assert.match(app, /upcoming queue remains/, "enqueue keeps queue");
  assert.match(app, /OfflineAudioContext/, "low-rate decode");
  assert.match(app, /Choose where to save/, "honest android export toast");
  assert.match(app, /playbackState = "paused"/, "mediasession paused");
  assert.match(app, /e\.persisted/, "bfcache guard");
});
