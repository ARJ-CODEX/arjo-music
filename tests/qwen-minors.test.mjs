import test from "node:test"; import assert from "node:assert/strict";
import {readFileSync} from "node:fs"; import {join} from "node:path";
const R=new URL("..",import.meta.url).pathname;
const app=readFileSync(join(R,"app.js"),"utf8");
const html=readFileSync(join(R,"index.html"),"utf8");
const css=readFileSync(join(R,"style.css"),"utf8");
const java=readFileSync(join(R,"android/src/com/arj/arjomusic/MainActivity.java"),"utf8");
test("auto repeat-one does not inflate play stats, manual restart counts",()=>{
  assert.match(app,/pendingCountId = null; \/\* auto-repeat is not a new play/);
  assert.match(app,/state\.queue\[n\] === state\.currentId && manual\) \{\s*pendingCountId = state\.currentId;/);});
test("sleep fade follows current volume and clears persisted minutes",()=>{
  assert.doesNotMatch(app,/baseVolume/);
  assert.match(app,/state\.settings\.volume \* f/);
  assert.match(app,/pauseIntent = true; audio\.pause\(\); applySettings\(\);/);
  assert.ok((app.match(/state\.settings\.sleepMinutes = 0/g)||[]).length>=1);});
test("persisted sleep timer re-arms silently on startup and restore",()=>{
  assert.match(app,/setSleep\(state\.settings\.sleepMinutes, true, state\.settings\.sleepEndsAt/);
  assert.match(app,/setSleep\(state\.settings\.sleepMinutes \|\| 0, true, state\.settings\.sleepEndsAt/);});
test("exit prompt warns while an import is running",()=>{
  assert.match(app,/importsRunning\+\+/);
  assert.match(app,/importsRunning = Math\.max\(0, importsRunning - 1\)/);
  assert.match(app,/An import is still running\. Exit ARJO Music and interrupt it, or stay\?/);});
test("library load rejection is handled",()=>{
  assert.match(app,/\}\)\.catch\(function \(\) \{\s*libraryReady = true;/);});
test("filter chips are toggle buttons; track list is not a chatty live region",()=>{
  assert.doesNotMatch(html,/role="tab/); assert.doesNotMatch(html,/aria-selected/);
  assert.match(html,/role="group" aria-label="Library filter"/);
  assert.match(app,/setAttribute\("aria-pressed"/);
  assert.doesNotMatch(html,/id="trackList"[^>]*aria-live/);});
test("dvh has vh fallback for old WebViews",()=>{
  assert.match(css,/min-height:100vh;min-height:100dvh/);
  assert.match(css,/max-height:86vh;max-height:86dvh/);});
test("Android export cap prechecked; exit dialog cannot stack",()=>{
  assert.match(app,/Core\.utf8ByteLength\(text, 40 \* 1024 \* 1024\) > 40 \* 1024 \* 1024/);
  assert.match(java,/exitDialog != null && exitDialog\.isShowing\(\)/);
  assert.match(java,/exitDialog\.dismiss\(\)/);});
test("docs match waveform gate and dedupe fingerprint",()=>{
  const research=readFileSync(join(R,"docs/RESEARCH.md"),"utf8");
  const lessons=readFileSync(join(R,"docs/LESSONS.md"),"utf8");
  assert.match(research,/30 MB or longer than 15 minutes/);
  assert.match(lessons,/immutable import fingerprint/);
  assert.doesNotMatch(lessons,/duplicates\s*\n?\s*detected by title\+artist\+duration/);});
