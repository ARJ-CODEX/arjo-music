# ARJO Music — Research Summary

Generic summary of the standards and common player patterns consulted before
building. No third-party product or person is named, and no external text or
code was copied; all implementation is original.

## Standards and platform guidance applied

- **Web Audio API graph model** — a single `AudioContext` created/resumed on
  a user gesture, `MediaElementSource → BiquadFilter ×5 → AnalyserNode →
  DynamicsCompressor (limiter) → GainNode → destination`. Shelf filters at
  the band edges, peaking filters in between, moderate Q, smoothed gain
  changes (`setTargetAtTime`) to avoid zipper noise.
- **Analyser practice** — `fftSize` 2048, `smoothingTimeConstant` ≈ 0.8,
  frequency bins grouped into logarithmically spaced bands (hearing is
  logarithmic; linear grouping starves the treble), fast-attack/slow-decay
  peak caps, and drawing only while playing, visible, and on the Now
  Playing view to protect battery and frame rate.
- **Media Session API** — metadata and action handlers are set when the
  platform supports them, guarded so unsupported WebViews degrade silently.
  Research confirms a WebView alone does not provide reliable lock-screen
  controls or guaranteed background playback on Android; that requires a
  native media session plus a foreground service. ARJO Music therefore
  states this limit honestly in the guide and release notes instead of
  pretending, and plans the native service for Pro.
- **ID3v2** — frame-accurate, bounds-checked parsing of text frames
  (title/artist/album/genre/year) with all three text encodings, syncsafe
  sizes for v2.4, hard caps on frame count/size, and file-name fallback.
  Malformed tags must never break import.
- **Accessibility (WCAG-minded)** — labelled controls, visible focus,
  large touch targets (≥44 px), readable type at large system fonts,
  `prefers-reduced-motion` honored plus an in-app toggle, keyboard-operable
  waveform seeking, no information carried by color alone.
- **Security** — strict Content-Security-Policy (`script-src 'self'
  'wasm-unsafe-eval'`, no inline styles/scripts), imported backup/playlist
  files treated as hostile (whitelisted fields, caps, type checks,
  prototype-pollution safe), no internet permission in the Android
  manifest, private on-device storage, no secrets anywhere.
- **Android shell hardening** — predictive back callback, file-chooser
  callback closed exactly once, state-restore fallback, full WebView
  teardown on destroy, recursive dex completeness assertion, runtime-only
  asset whitelist, zipalign → sign → verify → checksum in one pipeline.

## Common player patterns adopted (generic)

- Mini player that persists across views; full-screen Now Playing stage.
- Queue separate from library order, with play-next insertion.
- Shuffle that keeps the current track first; repeat off/all/one cycle.
- Waveform seek bar with played-portion highlighting.
- Equalizer presets plus manual bands; loudness readout per track.
- Sleep timer, playback speed, favorites, recently played, most played.
- Playlist interchange via M3U plus a richer app-native JSON.
- Metadata-only backup with restore-by-matching, clearly explained.

## Efficiency decisions

- Visualizer RAF runs only when needed; progress updates ride
  `timeupdate`; waveform peaks are computed once and cached per track.
- Waveform/loudness analysis in a tiny Rust/WASM core with an identical JS
  fallback (measured comparison in RUST_ASSESSMENT.md).
- Files over 30 MB or longer than 15 minutes skip waveform decode to
  bound memory; library capped
  at 2,000 tracks; all timers/RAF/audio nodes torn down on page hide —
  no zombie workers, timers, or audio nodes.
- English locale forced (`lang=en dir=ltr`, `en-US` formatting, digit
  normalization) so numbers never render in a device locale.
