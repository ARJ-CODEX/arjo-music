import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
import { createRequire } from 'node:module';
const app=fs.readFileSync(new URL('../app.js',import.meta.url),'utf8');
const coreSrc=fs.readFileSync(new URL('../core.js',import.meta.url),'utf8');
const main=fs.readFileSync(new URL('../main.js',import.meta.url),'utf8');
const Core=createRequire(import.meta.url)('../core.js');
test('B4 exit message counts dirty modal and joins warnings',()=>{
 assert.match(app,/function exitMessage\(\)/);
 assert.match(app,/if \(dirtyEls\(\)\.length\)/);
 assert.doesNotMatch(app,/dirtyEls\(\)\.filter\(function \(el\) \{ return !inLayer\(el\); \}\)/);
 assert.match(app,/parts\.join\(" "\)/);
 assert.equal((app.match(/var msg = exitMessage\(\);/g)||[]).length,2);});
test('minors: popstate/cancel dirty guard, dirty prune',()=>{
 assert.match(app,/dirtyModal/); assert.match(app,/#edCancel,#plCancel/);
 assert.match(app,/if \(!el\.isConnected\) \{ dirty\.delete\(el\); return; \}/);});
test('minors: shuffle persist, add-tracks debounce, downloads fallback',()=>{
 assert.match(app,/state\.settings\.shuffle = true; syncToggleButtons\(\); saveKv\(\);/);
 assert.match(app,/saveKvSoon\(\); addTracksModal/);
 assert.match(main,/getPath\('downloads'\).*getPath\('home'\)/s);});
test('minors: sleep clamp 60, utf8 cap 0, M3U fallback separators',()=>{
 assert.match(coreSrc,/clamp\(s\.sleepMinutes, 0, 60\)/);
 assert.ok(Core.utf8ByteLength('a',0)>0);
 assert.equal(Core.utf8ByteLength('ab'),2);
 const m3u=Core.toM3u({name:'x',trackIds:['1','2']},{'1':{title:'a/b\\c',artist:'A',duration:1},'2':{title:'T',artist:'A',duration:1,fileName:'..'}});
 assert.match(m3u,/a-b-c\.mp3/); assert.doesNotMatch(m3u,/^\.\.$/m);});
test('minors2: sleep fade cancel, progress clamp, mini aria',()=>{
 assert.match(app,/function cancelSleepFade\(\)/);
 assert.ok((app.match(/cancelSleepFade\(\);/g)||[]).length>=2);
 assert.match(app,/Math\.min\(1, Math\.max\(0, now \/ dur\)\)/);
 assert.match(app,/\$\("miniPlay"\)\.setAttribute\("aria-label"/);});
test('minors2: search tokens, EXTINF float, duplicate not missing, fmtBytes',()=>{
 assert.equal(Core.searchTracks([{title:'Blue Sky',artist:'Nova'}],'Nova Blue').length,1);
 const e=Core.parseM3u('#EXTM3U\n#EXTINF:213.45,Artist - Song\nfile.mp3\n');
 assert.equal(e[0].duration,213.45); assert.equal(e[0].artist,'Artist');
 const m=Core.matchEntries([{title:'T',artist:'A'},{title:'T',artist:'A'}],[{id:'1',title:'T',artist:'A',duration:10}]);
 assert.deepEqual(m,{ids:['1'],missing:0});
 assert.equal(Core.fmtBytes(1023.6),'1.0 KB'); assert.equal(Core.fmtBytes(1048575),'1.0 MB');});
