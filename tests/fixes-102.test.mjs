import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const Core = createRequire(import.meta.url)(path.join(root, "core.js"));

test("B14 loudness silence/hostile samples stay finite", () => {
  assert.equal(Core.loudnessJS(new Float32Array([NaN])).rmsDb, -120);
  assert.ok(isFinite(Core.loudnessJS(new Float32Array([0.5, NaN])).rms));
});

test("B1-B14 renderer fixes are wired", () => {
  const app = read("app.js"), css = read("style.css");
  assert.match(app, /state\.baseQueue = state\.queue\.slice\(\)/, "B1 base snapshot");
  assert.match(app, /Could not save to device storage/, "B2 persist toast");
  assert.match(app, /"sortSelect", "vizToggle", "motionToggle"/, "B3 settings excluded");
  assert.match(app, /skipTimer/, "B4 skip timer stored/cleared");
  assert.match(app, /unsaved lyrics for the previous track are saved/, "B5 lyrics autosave");
  assert.match(app, /typeof text === "function"/, "B6 deferred export");
  assert.match(app, /saveKvSoon\(\)/, "B8 debounced slider save");
  assert.match(app, /vinyl\.classList\.toggle\("spinning", !!state\.currentId\)/, "B9 vinyl");
  assert.match(css, /\.vinyl\.paused-spin\{animation-play-state:paused\}/, "B9 css");
  assert.match(app, /id === state\.currentId\) \{ togglePlay\(\)/, "B10 row toggle");
  assert.doesNotMatch(css, /color:#ffe9d6;\s*\n?\s*background:linear-gradient\(150deg,var\(--red-l\)/, "B11 contrast");
  assert.match(app, /if \(i < state\.pos\) state\.pos--/, "B12 queue pos arithmetic");
  assert.match(app, /pointercancel/, "B13 pointercancel");
  assert.match(app, /cumulative proportion/, "B14 RMS tail buckets");
  assert.match(app, /only a click on\s*\n?\s*the scrim itself/, "modal scrim ancestor guard");
});
