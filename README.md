# ARJO Music

**Your music, center stage.** ARJO Music is a polished, fully offline Android
player for your own audio files, by A.R.J. No account, no streaming service,
no ads, no tracking — and no internet permission.

![ARJO Music icon](icon-192.png)

<!-- download-status:start -->
## Download

**Current version:** 1.0.1 (2026-12-17)

**Official downloads:** [GitHub Releases](https://github.com/ARJ-CODEX/arjo-music/releases) (tag `v1.0.1`)

Version 1.0.1 is a native Android release by A.R.J. Download `ARJO-Music-1.0.1-android.apk` from the official GitHub Releases page above; it is signed with the A.R.J Android release key. There is no Web/PWA release.

### Verify before installing

- Download only from the official GitHub Releases page above.
- Verify the SHA-256 checksum of every downloaded asset against `SHA256SUMS` published with this release before installing or running it; checksum verification does not replace code signing.
- No Pro checkout, sponsor link, crypto gateway, or wallet address is configured in this release, and no payment is taken in the app. The free version is complete.
- See [CHANGELOG.md](CHANGELOG.md) for version history and update notes. Back up or export your data before updating when the app provides an export option.
<!-- download-status:end -->

## Back button and exiting

Back inside ARJO Music works immediately: it closes the open panel, sheet, or view and returns to the previous screen. Back on the main (root) screen does not exit silently; it asks **Stay** or **Exit** first. If unsaved changes or a running operation would be lost, the prompt says so clearly, and unsaved edits ask **Discard** or **Keep editing** instead of being lost silently.

## Highlights

- **Flagship Now Playing stage** — spinning vinyl with a moving tonearm,
  real-time spectrum visualizer, animated equalizer bars, and waveform
  seeking computed from the track's real samples.
- **Rust/WASM analysis core** — waveform peaks and loudness (dBFS) computed
  by a tiny `no_std` Rust module (2.1 KB) with an identical JavaScript
  fallback. See [docs/RUST_ASSESSMENT.md](docs/RUST_ASSESSMENT.md).
- **Complete library** — multi-file import, ID3 tag reading (title, artist,
  album, genre, year) with file-name fallback, search, six sort orders,
  favorites and recently played.
- **Playlists & queue** — create/rename/delete, play-next, add-to-queue,
  shuffle, repeat off/all/one, export/import as JSON or M3U.
- **Sound shaping** — 5-band equalizer (60 Hz–14 kHz) with ten presets,
  custom sliders, a safety limiter, volume and 0.5×–2× playback speed.
- **Extras that matter** — sleep timer, per-track lyrics, listening stats
  and top tracks, backup export/import, and a generated original test tone
  so the player can be explored without any files.
- **Calm when you want it** — hamburger drawer, bottom navigation, mini
  player, reduced-motion support, large touch targets, readable type.

## Honest limits

Background playback continues only while Android keeps the app process
alive; this version has no lock-screen/notification player or native media
service (planned for Pro). Waveform analysis is skipped for files over
60 MB or longer than 30 minutes to protect memory; seeking still works. Only import audio you have
the right to play.

## Guide

The complete user guide is inside the app (menu → User guide) and in
[GUIDE.md](GUIDE.md).

## Development

- `core.js` — pure, unit-tested logic (metadata, playlists, queue, peaks).
- `app.js` — UI, playback graph (Web Audio), IndexedDB library.
- `rust/peaks.rs` — `no_std` Rust → WebAssembly peaks/loudness core.
- `android/` — hardened WebView shell + signed APK pipeline
  (`python3 android/build.py`).
- Tests: `npm test` (21 unit tests) and `npm run smoke` (headless Chromium
  heavy-usage flow: import, play, seek, EQ, queue, playlists, hostile
  imports, focus trap, small-screen overflow).

## License

Proprietary A.R.J license. Copyright (c) A.R.J. All rights reserved.
See [LICENSE](LICENSE). Project home: https://github.com/ARJ-CODEX/arjo-music
