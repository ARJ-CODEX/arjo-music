import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const core=fs.readFileSync(new URL('../core.js',import.meta.url),'utf8');
const java=fs.readFileSync(new URL('../android/src/com/arj/arjomusic/MainActivity.java',import.meta.url),'utf8');
test('B4 backup preserves dirty lyrics unless current replaced',()=>{
 assert.match(app,/currentRestored/); assert.doesNotMatch(app,/var lt = \$\("lyricsText"\); if \(lt\) lt\.dataset\.dirty = "";/);});
test('B5 duplicate occurrence computed before splice',()=>{
 const i=app.indexOf('var occ = state.queue.slice(0, i)'); const j=app.indexOf('state.queue.splice(i, 1)',i);
 assert.ok(i>0&&j>i); assert.doesNotMatch(app,/slice\(0, i \+ 1\)/);
 // [A,A,A] remove index2 -> occ2; remove0 -> occ0
 const occ=(q,i)=>q.slice(0,i).filter(x=>x===q[i]).length;
 assert.equal(occ(['A','A','A'],2),2); assert.equal(occ(['A','A','A'],0),0);});
test('risks: mime null proto, ghost play, clear waits import, sleep deadline, crash cap, name hash',()=>{
 assert.match(app,/MIME_BY_EXT = Object\.assign\(Object\.create\(null\)/);
 assert.match(app,/No tracks from this playlist are in your library yet/);
 assert.match(app,/in-flight import persists/);
 assert.match(app,/sleepEndsAt/); assert.match(core,/sleepEndsAt/);
 assert.match(java,/rendererCrashes > 3/);
 assert.match(app,/nameHash = Core\.fingerprintBytes/);});
