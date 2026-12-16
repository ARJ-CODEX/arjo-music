/* ARJO Music Rust/WASM vs JS peaks+loudness benchmark by A.R.J.
   Run: node tests/bench.mjs */
import fs from "node:fs";
import { createRequire } from "node:module";
const Core = createRequire(import.meta.url)("../core.js");
const bytes = fs.readFileSync(new URL("../rust/peaks.wasm", import.meta.url));
const { instance } = await WebAssembly.instantiate(bytes, {});
const ex = instance.exports, cap = ex.input_cap();
console.log("wasm bytes", bytes.length, "cap", cap);
function wasmAnalyze(samples, buckets) {
  new Float32Array(ex.memory.buffer).set(samples.subarray(0, cap), ex.input_ptr() / 4);
  if (ex.analyze(Math.min(samples.length, cap), buckets) !== 0) throw new Error("analyze failed");
  const out = new Float32Array(ex.memory.buffer, ex.output_ptr(), 8196);
  return { peaks: out.slice(0, buckets * 2), rmsDb: out[8194], crestDb: out[8195] };
}
const n = 44100 * 10, s = new Float32Array(n);
for (let i = 0; i < n; i++) s[i] = Math.sin(i * 0.01) * 0.8 * Math.sin(i * 0.0003);
const w = wasmAnalyze(s, 240), j = Core.peaksJS(s, 240), jl = Core.loudnessJS(s);
let maxDiff = 0;
for (let i = 0; i < j.length; i++) maxDiff = Math.max(maxDiff, Math.abs(j[i] - w.peaks[i]));
console.log("maxPeakDiff", maxDiff, "wasm rmsDb", w.rmsDb.toFixed(4), "js rmsDb", jl.rmsDb.toFixed(4),
  "wasm crestDb", w.crestDb.toFixed(4), "js crestDb", jl.crestDb.toFixed(4));
function bench(fn, label) {
  const ts = [];
  for (let r = 0; r < 30; r++) { const t0 = performance.now(); fn(); ts.push(performance.now() - t0); }
  ts.sort((a, b) => a - b);
  console.log(label, "median ms", ts[15].toFixed(2), "min", ts[0].toFixed(2));
}
const big = new Float32Array(cap);
for (let i = 0; i < cap; i++) big[i] = Math.sin(i * 0.013) * 0.9;
bench(() => { Core.peaksJS(big, 480); Core.loudnessJS(big); }, "JS peaks+loudness 2M samples");
bench(() => wasmAnalyze(big, 480), "WASM analyze 2M (incl copy-in)");
bench(() => { ex.analyze(cap, 480); }, "WASM analyze 2M (no copy)");
const small = new Float32Array(44100 * 30);
for (let i = 0; i < small.length; i++) small[i] = Math.sin(i * 0.02) * 0.7;
bench(() => { Core.peaksJS(small, 240); Core.loudnessJS(small); }, "JS 30s track");
bench(() => wasmAnalyze(small, 240), "WASM 30s track (incl copy-in)");
