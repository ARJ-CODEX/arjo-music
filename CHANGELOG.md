# Changelog

Official downloads: https://github.com/ARJ-CODEX/arjo-music/releases

## 1.0.3

- Reliability fixes: Escape/Back on the Stay/Exit dialog now runs the Stay
  path (Linux window can never become unclosable); Linux import has a total
  size budget; IndexedDB load failure no longer wipes playlist memberships
  and DB open can retry; imports are serialized and wait for library load;
  lyrics edited in the modal are never overwritten by a stale panel; backup
  restore is idempotent and never collapses duplicate recordings; playlist
  matching scores title/artist above duplicate file names and counts repeats;
  import dedupe includes file size; queue position is arithmetic so duplicate
  tracks keep their occurrence; Play-next after removing the current track
  keeps the upcoming queue; waveform analysis decodes at 8 kHz with tighter
  gates; Android export toast is honest and concurrent exports are rejected;
  playlist caps fit localStorage quota; MediaSession play/pause state is
  correct; bfcache restore keeps the audio graph.
- Android APK rebuilt and signed with the stable A.R.J release key
  (versionCode 10003).

## 1.0.2

- Native Linux desktop app (Electron, AppImage + deb, unsigned) with the
  full Android feature set: library, Now Playing stage, playlists, queue,
  equalizer, visualizer, waveform seeking, lyrics, sleep timer, stats.
- Linux native open dialogs for audio, backup and playlist import; native
  save dialogs for backup and playlist (JSON/M3U) export, with honest
  saved/canceled feedback. Renderer stays isolated (context isolation,
  sandbox, no Node access, trusted-sender IPC, navigation lockdown).
- Closing the Linux window asks Stay/Exit first and warns while music is
  playing, matching the Android Back law.
- Quality fixes: shuffle base-queue sync, queue position re-anchoring,
  broken-track skip timer, unsaved-lyrics autosave, storage-failure
  toasts, settings controls no longer counted as unsaved edits, deferred
  export serialization, debounced slider saves, vinyl pause without
  snap-back, current-row tap toggles playback, stronger text contrast,
  waveform pointer-cancel cleanup, and RMS tail analysis.
- Android APK rebuilt and signed with the stable A.R.J release key
  (versionCode 10002).

## 1.0.1

- Back law: pressing Back on the main screen now asks Stay/Exit before closing; unsaved form edits (and running work where applicable) ask Discard/Keep editing instead of being lost silently. Ordinary internal Back stays immediate.

## 1.0.0 (heavy-test hardening)

- Fixed modal handler accumulation that duplicated queue entries and
  silently dropped playlist adds on reopen.
- Android export now uses the system save dialog (WebView cannot download
  blob URLs); navigation scheme whitelist; file access hardened.
- Hostile-input fixes: M3U line injection via metadata, `__proto__` /
  `constructor` ids, EQ preset validation, backup/playlist import size caps.
- ID3: v2.2 frames, extended headers, unsynchronisation, UTF-16BE BOM,
  genre codes, multi-value artists.
- EQ Custom preset survives reload; volume no longer double-attenuated;
  plays counted only when audio starts; broken tracks skipped safely.
- Removed tracks no longer resurrect from late waveform analysis; storage
  failures are reported instead of silent.
- Modal focus trap + focus restore, drawer inert, history/back discipline,
  reduced-motion completeness, 320 px controls, larger touch targets.
- Faster import (WAV duration fast path, parallel probes), waveform memory
  gates by duration, search digit normalization.

## 1.0.0

- First release of ARJO Music for Android by A.R.J.
- Offline library with multi-file import, ID3 metadata, search, sorting,
  favorites and recently played.
- Now Playing stage with spinning vinyl, tonearm, spectrum visualizer,
  waveform seeking (Rust/WASM peaks + loudness, JS fallback) and animated
  equalizer bars.
- Playlists with JSON/M3U export-import, queue, shuffle, repeat, speed,
  sleep timer, lyrics, stats, backup export/import.
- 5-band equalizer with ten presets and safety limiter.
- Hamburger drawer, mini player, reduced-motion support, in-app guide.
- Hardened Android shell: predictive back, lifecycle teardown,
  file-chooser callback cleanup, dex completeness verification,
  runtime-only asset whitelist. Signed with the A.R.J release key.
