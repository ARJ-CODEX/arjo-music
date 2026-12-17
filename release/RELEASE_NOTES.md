# ARJO Music 1.0.1 for Android

A polished offline music player by A.R.J for your own audio files. No account, no streaming, no tracking, no internet permission.

- Import many audio files at once; title/artist/album read from ID3 tags or file names, duration from the audio itself. Library stored privately on the phone.
- Flagship Now Playing stage: spinning vinyl with tonearm, real-time spectrum visualizer, waveform seeking computed from the track samples (Rust/WASM core with JavaScript fallback), loudness readout, animated equalizer bars.
- Playlists (create, rename, add, play, shuffle, export/import JSON and M3U), queue with play-next, shuffle, repeat off/all/one, favorites, recently played, search and six sort orders.
- 5-band equalizer with ten presets and a safety limiter, playback speed 0.5x-2x, sleep timer, per-track lyrics, listening stats and top tracks.
- Backup export/import (metadata only) with hostile-safe validation; generated original test tone to explore without files.
- Hamburger drawer, bottom navigation, mini player, reduced-motion support, complete in-app guide.
- Honest limit: background playback continues only while Android keeps the app process alive; there is no lock-screen/notification player in this version (native media service planned for Pro).
- Hardened Android shell: predictive back, WebView lifecycle teardown, file-chooser callback cleanup, state-restore fallback, runtime-only asset whitelist, recursive dex completeness verification.
- Heavy-test hardening: system save dialog for exports (WebView cannot download blob URLs), modal focus trap and back-history discipline, hostile backup/playlist/ID3 handling, EQ Custom persistence, and storage-failure reporting instead of silent data loss.
- Back law: Back on the main screen asks Stay/Exit; unsaved edits ask Discard/Keep editing instead of being lost silently.
- Signed with the A.R.J Android release key. Android only.
- Official downloads: https://github.com/ARJ-CODEX/arjo-music/releases (tag `v1.0.1`). Verify assets against `SHA256SUMS`.
