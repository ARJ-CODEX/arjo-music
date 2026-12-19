# ARJO Music — Lessons Learned

Recorded for reuse in later A.R.J apps.

1. **`[hidden]` loses to `display:grid/flex`.** The modal scrim used
   `display:grid`, which silently overrode the `hidden` attribute and
   blocked every click. Fix: global `[hidden]{display:none!important}`.
   The Chromium smoke test caught it on the first click.
2. **CSP `style-src 'self'` blocks inline `style="…"` in generated HTML.**
   Animation delays and layout tweaks in template strings were blocked
   (console errors, lost styling). Fix: classes for static styling,
   CSSOM (`el.style.x = …`) for dynamic values — CSSOM is not blocked.
3. **Std Rust/WASM is 103 KB; `no_std` + static buffers is 2.1 KB.**
   For a single numeric kernel, drop the allocator: fixed input/output
   buffers, chunk long inputs in JS, hand-roll `sqrt`/`log10`
   (Newton + atanh series) since float math methods need std.
   Verify against the JS reference bit-for-bit in unit tests.
4. **`fetch()` of `.wasm` from `file://` is unreliable in WebView.**
   Base64-embed small WASM modules in a JS file and instantiate from
   bytes. At 2.1 KB the overhead is negligible.
5. **Background playback in a WebView shell is a stated limit, not a
   feature.** Not forwarding `onPause()` lets audio continue while the
   process lives, but without a native media session + foreground
   service there are no lock-screen controls and no guarantee. Say so in
   the guide, README, and release notes; plan the native service for Pro.
6. **Top bar real estate on small phones.** Hamburger + logo + brand +
   sleep + import overflows 390 px and clips the brand. Secondary
   actions belong in the drawer; hide the sleep button under 560 px.
7. **Visualizer honesty.** Log-spaced analyser bands + peak caps look
   alive on real music and correctly quiet on a pure test tone. Draw
   only while playing + visible + on-stage; cancel RAF on pause/hide.
8. **Import is a hostile-input boundary.** ID3 frames, backup JSON, and
   M3U paths are all bounds-checked, capped, and whitelisted; duplicates
   detected by an immutable import fingerprint (file name + head/middle/
   tail sample hash + size; legacy head-only fingerprints still match), so metadata edits never re-import the same file; every skipped
   file is reported by
   name instead of failing the batch.
9. **Dex completeness, always.** Recursive class glob + compiled-vs-dex
   assertion in the build pipeline (see native-build crash lesson);
   static checks alone never prove launch.
10. **Generated test tone = zero-content demo.** Synthesizing an original
    melody in-app lets anyone verify playback/EQ/visualizer with no
    files and no copyrighted audio — and doubles as a smoke-test fixture.

11. **Modal body listeners accumulate.** `wire()` added a click handler to the
    persistent `#modalBody` node on every open, so stale handlers from earlier
    modals fired again: queue entries duplicated and playlist add-toggles
    fired multiple times (tracks silently not added). Fix: replace the modal
    body with a fresh clone node on every `openModal`. Any delegated-handler
    container that is re-wired per open needs the same treatment. Caught only
    by heavy real-usage simulation (menu -> menu, add-tracks reopen), not by
    single-flow smoke tests.
12. **Android WebView cannot download `blob:` URLs.** Export buttons that work
    in desktop Chromium silently do nothing in the APK without a
    `DownloadListener`/save bridge. Fix: validated `ArjoNativeSave`
    JavascriptInterface + `ACTION_CREATE_DOCUMENT` system save dialog,
    filename/MIME/size validation, scheme whitelist for navigation
    (only http/https leave the app), `setAllowFileAccess(false)` (bundled
    assets still load).
13. **Plain `{}` maps break on hostile ids.** Track ids `__proto__` and
    `constructor` were silently dropped from backups/playlists and
    `matchEntries` returned `Object.prototype` as a track id; an EQ preset
    named `__proto__` passed validation via prototype lookup. Fix:
    `Object.create(null)` maps everywhere ids/names are keys, and
    `hasOwnProperty` checks for preset names. Also: `str()` must strip CR/LF
    or metadata injects extra M3U lines on export.
14. **ID3 in the wild is wider than v2.3 UTF-8.** Big-endian UTF-16 with BOM
    (TextDecoder("utf-16") assumes little-endian and mangles it), extended
    headers, unsynchronisation, v2.2 three-letter frames, `(17)` genre codes
    and NUL-separated multi-value artists all occur in real files. Detect the
    BOM manually; bounds-check every frame size before reading.
15. **Element volume + gain node double-attenuates.** Once the Web Audio graph
    exists, the gain node owns volume; leaving `audio.volume` at the setting
    made 100% actually 90%. Set element volume to 1 when the graph is built
    and whenever settings are applied while it exists. Related: count a play
    on the `play` event, not on `loadAndPlay`, so blocked/corrupt starts do
    not inflate stats; skip broken tracks with a bounded error streak.
16. **Async work must not resurrect deleted data.** Waveform analysis that
    finished after a track was removed re-persisted it to IndexedDB, so it
    came back on next launch. Guard every late persist with an identity
    check (`state.tracks.get(id) === rec`). Same family: never lose data
    silently — surface localStorage/IndexedDB save failures in the toast.
17. **Gate decode by duration, not just file size.** A small compressed file
    can decode to hours of PCM; waveform analysis now skips files over 30 MB
    *or* 15 minutes, caps decoded length, and downsamples to ~4M mono
    samples. Silence must report -120 dBFS in both Rust and JS (never
    `-Infinity`, which poisons badges and JSON).
18. **History discipline for modal/drawer.** Pushing a history entry on open
    but not consuming it on UI-close made Android back need extra presses.
    UI-close consumes its entry (`history.back()` + suppress flag), nested
    modals replace instead of pushing, drawer-to-view/modal replaces the
    drawer entry, and same-view nav does not push. Modal focus is trapped
    and restored; the drawer is `inert` while closed.
19. **Import probing serializes on the media pipeline.** Metadata probes cost
    ~45 ms/file and barely parallelize; a RIFF-header fast path for WAV
    duration plus 4 workers and non-blocking IndexedDB persistence keeps
    large imports responsive. Headless `setInputFiles` transfer time is not
    app time — measure in-page before optimizing the wrong thing.

- Icon framing lesson (2026-12-16): legacy launcher icons that fill 84-95% of the canvas get their frame cropped by circle/squircle launcher masks, and a missing roundIcon leaves round launchers to guess. Fix: inset launcher artwork to 75% of the 192px canvas with transparent padding, ship ic_launcher_round, declare android:roundIcon, and verify with a mask/size contact sheet (circle/squircle/rounded, 96/64/48/32) before release. Maskable icons must also be inset, not identical to the unmasked icon.

- **Back law (2026-12-17).** Root Back must ask Stay/Exit; internal Back is immediate unless unsaved data or a running operation would be lost, then Discard/Keep editing. The Android shell asks the page (`window.__arjBack()`) before any WebView history step, because history-first Back silently discarded dirty sheets in ARJO Music. The page tracks form edits against their focus-time values (autosave/search/composer surfaces excluded per app) and exits only through the native `exitApp` bridge after the user chooses Exit; if the page cannot answer, the shell shows a native Stay/Exit dialog instead of finishing silently.

## Permanent-test audit group B (2026-12-17)

- Verified: M3U import strips path traversal to bare filenames, truncated ID3 returns {}, backup marker enforced; permanent tests added to the explicit npm test list.
- Maskable icon regenerated opaque full-bleed (glossy black) with artwork fitted to the 66/108 safe-circle width; previously transparent corners and/or artwork beyond the safe circle (Canvas excepted, see its note).
- Permanent regression tests: `tests/permanent-tests.test.mjs` (CSP/no inline styles, maskable opacity/safe circle, back-law presence, staged-APK dex completeness incl. inner classes + round icon + launcher inset, adversarial core inputs). E1 static/unit; Chromium CSP/overflow/back-dialog checks were E2 in the audit; real-phone install/launch/icon/back remains E4-pending and untested.
- Root Back verified in Chromium: single `__arjBack()` opens Stay/Exit, Back while dialog = Stay (single dialog, no stacking).
