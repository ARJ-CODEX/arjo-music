/* ARJO Music in-app guide. Copyright (c) A.R.J. All rights reserved. */
(function (root) {
  "use strict";
  root.ArjoMusicGuide = [
    { title: "Download", body: ["Current version: 1.0.6 (2026-12-26)", "Official downloads: GitHub Releases: https://github.com/ARJ-CODEX/arjo-music/releases (tag v1.0.6)", "Version 1.0.6 is a native Android and Linux release by A.R.J. Download ARJO-Music-1.0.6-android.apk for Android (signed with the A.R.J Android release key), or ARJO-Music-1.0.6-linux-x86_64.AppImage / ARJO-Music-1.0.6-linux-amd64.deb for Linux (unsigned) from the official GitHub Releases page above. There is no Web/PWA release.", "Verify before installing", "Download only from the official GitHub Releases page above. Verify the SHA-256 checksum of every downloaded asset against SHA256SUMS published with this release before installing; checksum verification does not replace code signing. No Pro checkout, sponsor link, crypto gateway, or wallet address is configured in this release, and no payment is taken in the app. The free version is complete. See CHANGELOG.md for version history and update notes. Back up or export your data before updating when the app provides an export option."] },
    { title: "Start in one minute", body: [
      "Tap Import music and choose audio files from this device. You can select many files at once. On Linux, a native open dialog lets you pick audio files from anywhere on your computer.",
      "Tap a track to play it. The mini player stays at the bottom while you browse; tap it to open the full Now Playing stage.",
      "No files handy? Tap Generated test tone in the Library header. ARJO Music synthesizes a short original melody on the device so you can try every control.",
      "ARJO Music plays only files you import. There is no streaming service, no account and no built-in music library." ] },
    { title: "Library, search and sorting", body: [
      "Title, artist and album are read from the file's ID3 tags when present, otherwise from the file name (Artist - Title works best). Duration is read from the audio itself.",
      "Search matches title, artist, album and genre. Sort by recently added, title, artist, longest, most played or recently played.",
      "Use the All tracks, Favorites and Recently played chips to filter. Tap the heart on any track to favorite it.",
      "Tap the ⋯ button on a track for Play next, Add to queue, Add to playlist, Edit details and lyrics, or Remove from library. Removing a track deletes ARJO Music's copy on this device; your original file is untouched." ] },
    { title: "Now Playing stage", body: [
      "The vinyl spins while music plays and the tonearm moves onto the record. The spectrum visualizer behind the disc reacts to the real audio; turn it off in More, Settings if you prefer a calm stage.",
      "Drag the seek slider, or tap and drag directly on the waveform. The waveform is computed from the track's real samples, and the gold part shows how far you have listened.",
      "Shuffle plays the queue in a random order. Repeat cycles Off, All (loop the queue) and One (loop this track). Tap speed to cycle 0.5× to 2×.",
      "Queue shows what plays next: tap any entry to jump to it, remove entries, or clear the queue. Play next and Add to queue insert tracks without interrupting the current song." ] },
    { title: "Equalizer and volume", body: [
      "Five bands (60 Hz, 230 Hz, 910 Hz, 3.6 kHz, 14 kHz) shape the sound in real time. Start from a preset such as Bass, Vocal or Rock, then fine-tune the sliders; moving a slider switches to a Custom setting.",
      "A gentle limiter protects your ears and speakers from harsh peaks when several bands are boosted.",
      "Volume here works together with your device's own volume buttons." ] },
    { title: "Playlists", body: [
      "Create a playlist, then add tracks from any track's ⋯ menu or from the playlist page. Play all starts the whole list; Shuffle play randomizes it.",
      "Export a playlist as an ARJO Music JSON file (best for restoring here) or as M3U (readable by many other players); a native save dialog asks where to save the file. Import either format from More, Import playlist (a native open dialog on Linux); tracks are matched to your library by title and artist first, then by file name, and anything missing is reported, never silently dropped.",
      "Renaming or deleting a playlist never deletes the tracks themselves." ] },
    { title: "Lyrics and notes", body: [
      "Open Now Playing, tap Lyrics, paste or write the words, and save. Lyrics belong to the track and are included in backups.",
      "ARJO Music does not fetch lyrics from the internet; what you write stays private on this device." ] },
    { title: "Sleep timer", body: [
      "Tap the moon button at the top (or Sleep timer in the menu) and choose 5 to 60 minutes, or Off. When the timer ends, playback pauses gently. Open the sleep timer again to see how much time is left." ] },
    { title: "Stats", body: [
      "More shows your track count, total library duration, favorites, total plays and listening time, plus your top tracks. Stats are counted only on this device." ] },
    { title: "Backup and restore", body: [
      "Export backup saves playlists, favorites, lyrics, play counts and settings as one JSON file; a native save dialog asks where to save it. Audio files are not included, so keep your music files safe separately.",
      "To restore on a new device: import your audio files first, then import the backup. ARJO Music matches tracks by title and artist and re-applies favorites, lyrics and playlists.",
      "Imported files are treated as untrusted: only known fields are read, sizes are capped, and nothing in a backup can run code." ] },
    { title: "Privacy and data safety", body: [
      "Everything is stored on this device. ARJO Music has no account, no ads, no analytics and needs no internet connection for playback.",
      "Imported audio is copied into the app's private storage so your library survives even if originals move. Clear library in More, Settings removes those copies.",
      "Only import audio you have the right to play." ] },
    { title: "Background playback", body: [
      "Music keeps playing while you browse inside ARJO Music. If you switch apps or lock the screen, playback continues only while Android keeps the app process alive; Android may pause or stop it to save battery, and there is no lock-screen or notification player in this version.",
      "For the most reliable background listening, keep ARJO Music open, or set its battery mode to unrestricted in Android settings. A native media service is planned for a future Pro release." ] },
    { title: "Accessibility and comfort", body: [
      "Reduced motion (More, Settings) calms the vinyl, background orbs and transitions; the system reduced-motion setting is honored automatically.",
      "All controls have clear labels, touch targets are large, and text stays readable at large system font sizes. The waveform seek bar also works with arrow keys." ] },
    { title: "Troubleshooting", body: [
      "A file will not import: the format may be unsupported by this device's audio engine (common formats such as MP3, M4A/AAC, OGG/Opus, WAV and FLAC usually work). The import report names every skipped file.",
      "No sound: check the in-app volume, the phone volume, and that the equalizer bands are not all at minimum.",
      "Waveform missing: files over 30 MB or longer than 15 minutes skip waveform analysis to save memory and show a flat seek bar; seeking still works.",
      "Library empty after reinstall: app storage was cleared. Re-import your files, then restore your backup to recover playlists and favorites." ] },
    { title: "Pro and sponsoring", body: [
      "ARJO Music's core player is complete and free. A Pro tier (native background playback with lock-screen controls, advanced library tools) is being prepared by A.R.J; see About and Pro in More.",
      "There is no fake checkout in the app and Pro cannot be bought yet. To support A.R.J voluntarily, tap the coffee icon in the menu — it opens the official donate page (arj-donate.pages.dev). Never send payment to any other page or address claiming to represent ARJO Music or A.R.J." ] },
    { title: "ARJO Music on Linux", body: [
      "The Linux app (AppImage or deb) has the same library, Now Playing stage, playlists, queue, equalizer, visualizer, waveform seeking, lyrics, sleep timer and stats as Android, in a desktop window.",
      "Importing music, a backup or a playlist opens a native open dialog; exporting a backup or a playlist opens a native save dialog, so you choose exactly where each file is read from and written to. Cancelling a dialog changes nothing.",
      "Your library is stored privately in the app's own storage on your computer, so imported tracks survive restarts even if the original files move. Closing the window asks Stay or Exit first, and warns while music is playing." ] },
    { title: "Back button", body: [
      "Pressing Android Back on the main screen, or closing the Linux window, asks Stay or Exit before ARJO Music closes.",
      "Inside the app, Back closes the open panel or returns to the previous screen immediately. Edit-track and edit-playlist dialogs ask before discarding unsaved edits, and the exit prompt warns while music is playing." ] }
  ];
})(typeof self !== "undefined" ? self : this);
