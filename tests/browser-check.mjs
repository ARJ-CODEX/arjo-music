/* ARJO Music Chromium smoke test by A.R.J.
   Headless Chromium, generated audio only: import, play, seek, EQ,
   playlist, favorite, search, drawer, guide, overflow, console errors,
   screenshots (mobile + desktop). */
import { createRequire } from "node:module";
import fs from "node:fs";
import assert from "node:assert/strict";

const require = createRequire("/home/hatch/workspace/app-audit/tools/package.json");
const { chromium } = require("playwright-core");
const Core = require("/home/hatch/workspace/arjo-music/core.js");
const exeDir = fs.readdirSync(process.env.HOME + "/.cache/ms-playwright")
  .filter((d) => d.startsWith("chromium_headless_shell")).sort().pop();
const browser = await chromium.launch({
  executablePath: `${process.env.HOME}/.cache/ms-playwright/${exeDir}/chrome-headless-shell-linux64/chrome-headless-shell`,
  args: ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"]
});
const errors = [];
const wav = Buffer.from(Core.encodeWav(Core.testToneSamples(10, 44100), 44100));
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("pageerror", (e) => errors.push("PAGEERROR " + String(e)));
  await page.goto("file:///home/hatch/workspace/arjo-music/index.html", { waitUntil: "load" });
  await page.waitForTimeout(700);
  assert.match(await page.textContent("body"), /ARJO Music/);
  assert.match(await page.textContent("#trackList"), /Your stage is empty/);

  // Hamburger drawer opens/closes
  await page.click("#menuBtn");
  await page.waitForTimeout(450);
  assert.equal(await page.getAttribute("#drawer", "aria-hidden"), "false");
  await page.screenshot({ path: "/home/hatch/workspace/arjo-music/screenshots/drawer-mobile.png" });
  await page.click("#drawerClose");
  await page.waitForTimeout(450);

  // Import two generated files (one with Artist - Title name)
  await page.setInputFiles("#audioInput", [
    { name: "Golden Hour - Midnight Drive.wav", mimeType: "audio/wav", buffer: wav },
    { name: "Red Horizon.wav", mimeType: "audio/wav", buffer: wav }
  ]);
  await page.waitForFunction(() => document.querySelectorAll("#trackList .track").length === 2, null, { timeout: 15000 });
  assert.match(await page.textContent("#trackList"), /Midnight Drive/);
  assert.match(await page.textContent("#trackList"), /Golden Hour/);
  await page.screenshot({ path: "/home/hatch/workspace/arjo-music/screenshots/library-mobile.png" });

  // Play first track -> Now Playing, vinyl spinning, time advances
  await page.click("#trackList .track .track-main");
  await page.waitForTimeout(1600);
  assert.equal(await page.isHidden("#view-now"), false);
  const t1 = await page.evaluate(() => document.getElementById("audioEl").currentTime);
  const paused = await page.evaluate(() => document.getElementById("audioEl").paused);
  assert.equal(paused, false, "audio playing");
  assert.ok(t1 > 0.4, "currentTime advanced: " + t1);
  assert.equal(await page.evaluate(() =>
    document.getElementById("vinyl").classList.contains("spinning")), true);
  // Waveform computed (Rust/WASM or JS fallback) -> loudness badge appears
  await page.waitForFunction(() =>
    document.getElementById("nowBadges").textContent.includes("Loudness"), null, { timeout: 15000 });
  await page.screenshot({ path: "/home/hatch/workspace/arjo-music/screenshots/now-playing-mobile.png" });

  // Seek via slider, pause, resume
  await page.evaluate(() => {
    const s = document.getElementById("seekSlider");
    s.value = 500; s.dispatchEvent(new Event("input", { bubbles: true }));
    s.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForTimeout(400);
  const t2 = await page.evaluate(() => document.getElementById("audioEl").currentTime);
  assert.ok(t2 > 3.5 && t2 < 7, "seeked near half: " + t2);
  await page.click("#playBtn");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => document.getElementById("audioEl").paused), true);

  // EQ preset + shuffle/repeat/speed toggles
  await page.click('[data-preset="Bass"]');
  assert.equal(await page.textContent("#eqPresetName"), "Bass");
  await page.click("#shuffleBtn");
  assert.equal(await page.getAttribute("#shuffleBtn", "aria-pressed"), "true");
  await page.click("#repeatBtn");
  assert.match(await page.getAttribute("#repeatBtn", "title"), /all/);
  await page.click("#speedBtn");
  assert.match(await page.textContent("#speedBtn"), /1\.25/);
  await page.click("#favNowBtn");
  assert.match(await page.textContent("#favNowBtn"), /Favorited/);
  // Lyrics save
  await page.click("#lyricsBtn");
  await page.fill("#lyricsText", "Driving through the red horizon");
  await page.click("#lyricsSaveBtn");
  await page.waitForTimeout(300);

  // EQ slider -> Custom (must survive reload, checked below)
  await page.evaluate(() => {
    const i = document.querySelector("#eqSliders input");
    i.value = 6; i.dispatchEvent(new Event("input", { bubbles: true }));
  });
  assert.equal(await page.textContent("#eqPresetName"), "Custom");

  // Queue panel
  await page.click("#queueBtn");
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#queueList"), /Midnight Drive|Red Horizon/);

  // Library search + favorites filter
  await page.click('#bottomNav [data-view="library"]');
  await page.fill("#searchInput", "horizon");
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() =>
    document.querySelectorAll("#trackList .track").length), 1);
  await page.fill("#searchInput", "");
  await page.click('[data-filter="favorites"]');
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() =>
    document.querySelectorAll("#trackList .track").length), 1);
  await page.click('[data-filter="all"]');

  // Playlist create + add track via menu
  await page.click('#bottomNav [data-view="playlists"]');
  await page.click("#newPlaylistBtn");
  await page.fill("#plName", "Night Drive");
  await page.click("#plCreate");
  await page.waitForTimeout(400);
  assert.match(await page.textContent("#playlistList"), /Night Drive/);
  await page.click("#plAdd");
  await page.waitForTimeout(300);
  await page.click("#modalBody .pick-row");
  await page.waitForTimeout(300);
  await page.click("#atDone");
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#playlistDetail"), /1 track|Midnight|Red Horizon/);
  // Reopening Add tracks must not accumulate modal handlers (toggle once)
  await page.click("#plAdd");
  await page.waitForTimeout(300);
  await page.locator("#modalBody .pick-row").nth(1).click();
  await page.waitForTimeout(300);
  await page.click("#atDone");
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#playlistList"), /2 tracks/);
  await page.screenshot({ path: "/home/hatch/workspace/arjo-music/screenshots/playlists-mobile.png" });

  // More: stats + guide + about
  await page.click('#bottomNav [data-view="more"]');
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#statsGrid"), /Tracks/);
  await page.click("#guideBtn");
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#modalBody"), /Sleep timer/);
  assert.match(await page.textContent("#modalBody"), /Background playback/);
  // Modal focus trap: Tab never leaves the dialog; Escape restores focus.
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    assert.equal(await page.evaluate(() =>
      document.getElementById("modal").contains(document.activeElement)), true, "focus trapped");
  }
  await page.keyboard.press("Escape");
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => document.activeElement.id), "guideBtn");
  await page.click("#aboutBtn");
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#modalBody"), /no checkout/i);
  await page.click("#modalClose");

  // Reduced motion toggle
  await page.check("#motionToggle");
  assert.equal(await page.evaluate(() => document.body.classList.contains("reduced-motion")), true);
  await page.uncheck("#motionToggle");

  // Overflow check (mobile)
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow <= 1, "horizontal overflow px: " + overflow);

  // Persistence: reload keeps library (IndexedDB) + playlist (localStorage)
  await page.reload({ waitUntil: "load" });
  await page.waitForFunction(() =>
    document.querySelectorAll("#trackList .track").length === 2, null, { timeout: 15000 });
  await page.click('#bottomNav [data-view="playlists"]');
  await page.waitForTimeout(300);
  assert.match(await page.textContent("#playlistList"), /Night Drive/);
  assert.equal(await page.textContent("#eqPresetName"), "Custom", "EQ Custom survives reload");

  // Desktop screenshot + overflow
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.click('#bottomNav [data-view="library"]');
  await page.waitForTimeout(500);
  await page.screenshot({ path: "/home/hatch/workspace/arjo-music/screenshots/library-desktop.png" });
  const overflow2 = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert.ok(overflow2 <= 1, "desktop overflow px: " + overflow2);

  // Small phone: Now Playing controls fit at 320px with >=44px targets
  await page.setViewportSize({ width: 320, height: 700 });
  await page.click('#bottomNav [data-view="now"]');
  await page.waitForTimeout(300);
  const ctl = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    minCtl: Math.min(...[...document.querySelectorAll(".controls button")]
      .map((b) => b.getBoundingClientRect().width))
  }));
  assert.ok(ctl.overflow <= 1, "320px overflow: " + ctl.overflow);
  assert.ok(ctl.minCtl >= 44, "control target px: " + ctl.minCtl);

  // Hostile import: XSS filename is inert text, corrupt/empty files reported
  await page.click('#bottomNav [data-view="library"]');
  await page.setInputFiles("#audioInput", [
    { name: '<img src=x onerror=window.__xss=1> - Song.wav', mimeType: "audio/wav", buffer: wav },
    { name: "Corrupt.mp3", mimeType: "audio/mpeg", buffer: Buffer.from("not audio at all") },
    { name: "Empty.mp3", mimeType: "audio/mpeg", buffer: Buffer.alloc(0) }
  ]);
  await page.waitForFunction(() =>
    document.getElementById("toast").textContent.includes("could not read"), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => window.__xss || 0), 0);
  assert.equal(await page.evaluate(() =>
    document.querySelectorAll("#trackList img").length), 0);

  assert.deepEqual(errors.filter((e) => !e.includes("ERR_REQUEST_RANGE_NOT_SATISFIABLE")), [],
    "console/page errors: " + errors.join(" | "));
  console.log("BROWSER SMOKE OK");
} finally {
  await browser.close();
}
