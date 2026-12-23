/* Qwen recheck9 fixes: sleep single-fire, Back-then-Close, modal
   history deferral, panels on Back, focus, Android back reset,
   Linux import memory cap, deb depends, changelog consolidation. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("B1: sleep expiry is single-fire via generation guard", () => {
  const app = read("app.js");
  assert.match(app, /function fireSleepTimer\(generation\) \{\s*if \(generation !== sleepGeneration\) return;\s*sleepGeneration\+\+;/);
  assert.match(app, /clearTimeout\(sleepTimer\); sleepTimer = 0;\s*state\.sleepDeadline = 0;/);
  /* Both expiry paths route through fireSleepTimer. */
  assert.match(app, /sleepTimer = setTimeout/); assert.match(app, /sleepEndsAt/);
  assert.match(app, /fireSleepTimer\(sleepGeneration\);/);
  /* The old immediate-pause timeupdate path is gone. */
  assert.doesNotMatch(app, /state\.sleepDeadline = 0; state\.settings\.sleepMinutes = 0; saveKvSoon\(\);\s*pauseIntent = true; audio\.pause\(\);/);
  /* setSleep and cleanup invalidate armed timers/fades. */
  assert.match(app, /function setSleep\(minutes, silent, endsAt\) \{[\s\S]{0,120}?sleepGeneration\+\+;/);
  assert.match(app, /if \(fadeGeneration !== sleepGeneration\)/);
  /* Exactly one good-night toast site remains. */
  assert.equal(app.split("Sleep timer: music paused").length - 1, 1);
});

test("B2/B3: Back consumes layer once; layer push defers during traversal", () => {
  const app = read("app.js");
  assert.match(app, /function consumeLayerBack\(\)/);
  assert.match(app, /if \(CFG\.viaHistory && CFG\.viaHistory\(\)\) \{ consumeLayerBack\(\); return "back"; \}/);
  /* Deferred modal/drawer history entries. */
  assert.match(app, /var pendingLayerPush = null;/);
  assert.match(app, /pendingLayerPush = \{ kind: "modal", replace: !!replaceHistory \};/);
  assert.match(app, /pendingLayerPush = \{ kind: "drawer", replace: false \};/);
  /* Closing before the deferred push lands cancels it. */
  assert.match(app, /if \(pendingLayerPush && pendingLayerPush\.kind === "modal"\) pendingLayerPush = null;/);
  assert.match(app, /if \(pendingLayerPush && pendingLayerPush\.kind === "drawer"\) pendingLayerPush = null;/);
  /* A traversal that never lands cannot wedge suppression forever. */
  assert.match(app, /function suppressNextPop\(\)/);
  assert.match(app, /suppressTokens\.splice\(i, 1\);/);
  assert.doesNotMatch(app, /suppressPop\+\+; history\.back\(\)/);
});

test("B4/B8: panels close on Back; focus lands on play button", () => {
  const app = read("app.js");
  assert.match(app, /function closeOpenPanel\(\)/);
  assert.match(app, /if \(state\.view === "now" && closeOpenPanel\(\)\) return "handled";/);
  assert.match(app, /if \(state\.view === "now" && closeOpenPanel\(\)\) \{\s*\/\* Browser Back/);
  assert.match(app, /else closeOpenPanel\(\); \}/); /* Escape */
  assert.match(app, /showView\("now"\);\s*\/\* B8:/);
  assert.match(app, /var pb = \$\("playBtn"\); if \(pb\) pb\.focus\(\);/);
});

test("B5: Android renderer-gone resets pending Back state", () => {
  const java = read("android/src/com/arj/arjomusic/MainActivity.java");
  const gone = java.slice(java.indexOf("onRenderProcessGone"));
  assert.match(gone, /backPending = false;\s*backGeneration\+\+;/);
  assert.ok(gone.indexOf("backPending = false") < gone.indexOf("recreate()"));
});

test("B6/B7: Linux import batch cap, fewer copies, deb depends", () => {
  const main = read("main.js");
  assert.match(main, /maxTotalBytes: 256\*1024\*1024/);
  assert.doesNotMatch(main, /maxTotalBytes: 512\*1024\*1024/);
  assert.doesNotMatch(main, /data: new Uint8Array\(data\)/);
  assert.match(read("app.js"), /f\.data = null; \/\* B6:/);
  const pkg = JSON.parse(read("package.json"));
  const depends = pkg.build.deb.depends;
  for (const dep of ["libxkbcommon0", "libxcb-dri3-0",
                     "libgtk-3-0 | libgtk-3-0t64", "libasound2 | libasound2t64"]) {
    assert.ok(depends.includes(dep), "deb depends: " + dep);
  }
  assert.equal(pkg.version, "1.0.5", "final release version");
});

test("hygiene: 1.0.4 changelog section", () => {
  const changelog = read("CHANGELOG.md");
  assert.equal(changelog.split("## 1.0.4").length - 1, 1);
  assert.match(changelog, /Sleep timer expiry is single-fire/);
  assert.match(changelog, /Qwen C1-C6:/);
});
