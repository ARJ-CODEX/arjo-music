import test from "node:test"; import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,mkdirSync,writeFileSync,existsSync} from "node:fs";
import {tmpdir} from "node:os"; import {join} from "node:path";
import {execFileSync} from "node:child_process";
const R=new URL("..",import.meta.url).pathname;
const app=readFileSync(join(R,"app.js"),"utf8");
const java=readFileSync(join(R,"android/src/com/arj/arjomusic/MainActivity.java"),"utf8");
test("C1 dialog owns Tab",()=>{assert.match(app,/querySelector\("\.arj-back-dialog"\)\) return/);assert.match(app,/e\.stopPropagation\(\); \/\* C1/);});
test("C2 back generation invalidated both ways",()=>assert.equal((java.match(/backGeneration\+\+; \/\* C2/g)||[]).length,2));
test("C3 duplicate pos arithmetic",()=>{assert.match(app,/removedBeforePos/);assert.doesNotMatch(app,/state\.pos = state\.currentId \? state\.queue\.indexOf/);assert.match(app,/baseIndexForQueuePos\(\); \/\* C3/);});
test("C4 enqueue first play counts",()=>assert.match(app,/loadAndPlay\(id, true\); \/\* C4/));
test("C5 goRoot defined",()=>assert.match(app,/goRoot: function/));
test("C6 waveform docs 30MB/15min everywhere",()=>{
 for(const f of ["docs/LESSONS.md","docs/RESEARCH.md","GUIDE.md","guide.js"]){
  const s=readFileSync(join(R,f),"utf8");
  assert.doesNotMatch(s,/60 MB|30 minutes/,f); assert.match(s,/30 MB/,f);}});
test("R3 assemble copies linux, sums all, fails missing",()=>{
 const d=mkdtempSync(join(tmpdir(),"arj-rel-")); mkdirSync(join(d,"dist")); mkdirSync(join(d,"release"));
 writeFileSync(join(d,"package.json"),JSON.stringify({version:"9.9.9"}));
 const run=()=>execFileSync("node",[join(R,"tools/assemble-release.mjs"),d],{encoding:"utf8"});
 assert.throws(run); assert.equal(existsSync(join(d,"release/SHA256SUMS")),false);
 for(const n of ["ARJO-Music-9.9.9-linux-x86_64.AppImage","ARJO-Music-9.9.9-linux-amd64.deb"]) writeFileSync(join(d,"dist",n),n);
 writeFileSync(join(d,"release/ARJO-Music-9.9.9-android.apk"),"apk");
 writeFileSync(join(d,"release/RELEASE_NOTES.md"),"notes");
 assert.match(run(),/SHA256SUMS verified/);
 const sums=readFileSync(join(d,"release/SHA256SUMS"),"utf8");
 assert.equal(sums.trim().split("\n").length,4);
 execFileSync("sha256sum",["-c","SHA256SUMS"],{cwd:join(d,"release")});});
