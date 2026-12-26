/* 1.0.5 regression: no backdrop-filter / filter blur jank, version sync.
   Copyright (c) A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");

test("1.0.5: no backdrop-filter or blur filter in shipped CSS", () => {
  const css = read("style.css");
  assert.doesNotMatch(css, /backdrop-filter/);
  assert.doesNotMatch(css, /filter\s*:\s*blur/);
  assert.match(css, /\.orb\{[^}]*radial-gradient/);
});

test("1.0.6: version consistent everywhere current", () => {
  assert.equal(JSON.parse(read("package.json")).version, "1.0.6");
  assert.match(read("android/AndroidManifest.xml"),
    /versionCode="10006" android:versionName="1\.0\.6"/);
  assert.match(read("android/build.py"), /VERSION = "1\.0\.6"/);
  for (const f of ["README.md", "GUIDE.md", "guide.js", "index.html", "app.js"]) {
    assert.doesNotMatch(read(f), /1\.0\.5/, f + " still mentions 1.0.5");
    assert.match(read(f), /1\.0\.6/, f + " mentions 1.0.6");
  }
  const changelog = read("CHANGELOG.md");
  assert.equal(changelog.split("## 1.0.6").length - 1, 1);
  assert.equal(changelog.split("## 1.0.5").length - 1, 1, "history kept");
  assert.equal(changelog.split("## 1.0.4").length - 1, 1, "history kept");
});
