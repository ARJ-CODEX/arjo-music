import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (name) => readFileSync(join(root, name), "utf8");

// A.R.J links are menu-only in ARJO Music: the app already has a bottom
// navigation bar plus a mini-player above it, so a bottom pill would
// float over content or need a ~176px reserved strip (~258px with the
// mini-player). The three 46px icons live in the drawer footer above
// "© A.R.J" (no year), in flow after the menu items: zero overlap.
test("A.R.J links: menu-only, exact destinations, no bottom pill", () => {
  const html = read("index.html");
  for (const href of [
    "https://github.com/ARJ-CODEX",
    "https://arj-apps.pages.dev",
    "https://arj-donate.pages.dev",
  ]) {
    const occurrences = html.split(`href="${href}" target="_blank" rel="noopener noreferrer"`).length - 1;
    assert.equal(occurrences, 1, `${href} must appear once, in the drawer footer`);
  }
  assert.equal(html.split('class="arj-links"').length - 1, 1);
  assert.ok(!html.includes("arj-footer"), "no bottom pill footer");
  const drawer = html.slice(html.indexOf('id="drawer"'), html.indexOf("</aside>"));
  assert.match(drawer, /drawer-foot[\s\S]*class="arj-links"[\s\S]*<p class="arj-copy">© A\.R\.J<\/p>/);
  assert.doesNotMatch(html, /©\s*(?:19|20)\d\d/);
  for (const asset of ["arj-home.webp", "arj-donate.webp"]) {
    assert.ok(existsSync(join(root, asset)), `${asset} must ship with the app`);
    const bytes = readFileSync(join(root, asset));
    assert.equal(bytes.subarray(0, 4).toString("ascii"), "RIFF", asset);
    assert.equal(bytes.subarray(8, 12).toString("ascii"), "WEBP", asset);
  }
});

test("A.R.J links: no pill geometry left; nav/mini/toast clear each other", () => {
  const css = read("style.css");
  assert.match(css, /\.arj-links a\{width:46px;height:46px;flex:none;border-radius:50%/);
  assert.ok(!css.includes(".arj-footer"), "pill CSS removed");
  // Reserved strip: #main scroller ends above nav / mini-player.
  assert.match(css, /html,body\{height:100dvh;overflow:hidden\}/);
  assert.match(css, /#main\{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin-bottom:calc\(var\(--nav-h\) \+ env\(safe-area-inset-bottom\)\)\}/);
  assert.match(css, /body:has\(#miniPlayer:not\(\[hidden\]\)\) #main\{margin-bottom:calc\(var\(--nav-h\) \+ env\(safe-area-inset-bottom\) \+ 92px\)\}/);
  assert.match(read("app.js"), /\$\("main"\)\.scrollTo\(\{ top: 0,/);
  // Toast clears the nav, and the mini-player when visible.
  assert.match(css, /#toast\{position:fixed;left:50%;bottom:calc\(var\(--nav-h\) \+ env\(safe-area-inset-bottom\) \+ 22px\);/);
  assert.match(css, /body:has\(#miniPlayer:not\(\[hidden\]\)\) #toast\{bottom:calc\(var\(--nav-h\) \+ env\(safe-area-inset-bottom\) \+ 94px\)\}/);
});
