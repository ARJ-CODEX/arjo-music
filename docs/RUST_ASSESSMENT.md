# ARJO Music — Rust Assessment

Standing law: assess Rust first for every app; use it where it measurably
improves speed, security, memory, or reliability, with a safe fallback.

## Candidate workloads

| Workload | Verdict |
|---|---|
| Waveform peaks + loudness over decoded PCM | **Rust/WASM implemented** |
| Playback / EQ / visualizer | Web Audio API (native, hardware-paced) — Rust would add risk, no gain |
| ID3 parsing, playlists, queue, search | Small, string-heavy, UI-bound — JavaScript is clearer and fast enough |
| Library storage | IndexedDB (platform) |

## Implementation

`rust/peaks.rs` is a `no_std`, zero-dependency Rust module compiled with
plain `rustc --target wasm32-unknown-unknown` (panic=abort, LTO, stripped).
Static input/output buffers avoid an allocator entirely, which keeps the
module at **2,092 bytes**. It computes, in one pass over mono PCM:

- per-bucket min/max peaks for the waveform (up to 4,096 buckets),
- RMS, peak, RMS dBFS, and crest factor for the loudness readout.

Long tracks are processed in chunks of 2,097,152 samples with proportional
bucket allocation, so accuracy does not degrade with track length. The
module is base64-embedded in `peaks-wasm.js` because `fetch()` of a
`.wasm` file is unreliable from `file://` inside a WebView. If WebAssembly
is unavailable or instantiation fails, `core.js` runs the identical
algorithm in JavaScript — results are interchangeable.

Rebuild:

```sh
rustc -O --target wasm32-unknown-unknown --crate-type cdylib \
  -C panic=abort -C lto=fat -C opt-level=3 -C strip=symbols \
  -o rust/peaks.wasm rust/peaks.rs
# then base64-embed into peaks-wasm.js (see tools note in LESSONS.md)
```

## Measured results (node tests/bench.mjs, median of 30)

| Case | JS | Rust/WASM | Speedup |
|---|---|---|---|
| 2,097,152 samples, 480 buckets, peaks+loudness | 7.59 ms | 5.92 ms (incl. copy-in) | **1.28×** |
| 30 s track (1.32M samples), 240 buckets | 4.80 ms | 3.63 ms (incl. copy-in) | **1.32×** |

Correctness: peak arrays are **bit-identical** between Rust and JS
(max diff 0); RMS dBFS and crest factor agree to 4 decimal places
(-7.9693 dBFS, 6.0301 dB on the test signal). Unit tests assert this.

## Honest conclusion

The win is real but modest (~1.3×), because modern JIT JavaScript is good
at simple typed-array loops and copy-in cost eats part of the gain. Rust
is kept because: the module is only 2.1 KB, it is deterministic and
allocation-free (no GC pressure during batch import analysis), the
fallback is exact, and the same core can later move to a native Android
library if a native player engine is built for Pro. If the module ever
grew large or the fallback diverged, dropping it would be the right call.
