#!/usr/bin/env python3
"""ARJO Music Android build by A.R.J — hardened shell pipeline.

Recursive class glob + compiled-vs-dex assertion, align/sign/verify/checksum
in-pipeline, runtime-only asset whitelist. Signs with the stable A.R.J key
(password via apksigner pass file only; never read or printed here).
"""
import hashlib, pathlib, re, shutil, subprocess, zipfile

ROOT = pathlib.Path.home() / "workspace"
APP = ROOT / "arjo-music"
NB = ROOT / "native-build"
BT = NB / "toolchain/android-sdk/build-tools/35.0.0"
JAR = NB / "toolchain/android-sdk/platforms/android-35/android.jar"
JDK = NB / "toolchain/jdk21"
SIGN = ROOT / "native-signing"
EXPECTED = "9aa27638b892a5b50a9501d4039a158b54abbb75e5b633234c76dacfa7e9afdc"
VERSION = "1.0.3"
PKG = "com.arj.arjomusic"
RELEASE_NOTES = """# ARJO Music 1.0.3 for Android and Linux

A polished offline music player by A.R.J for your own audio files. No account, no streaming, no tracking.

- New in 1.0.3: reliability fixes — Escape on the Linux Stay/Exit dialog no longer traps the window, imports are size-budgeted and serialized, a storage load failure can no longer wipe playlist memberships, backup restore is idempotent, playlist matching prefers title/artist over duplicate file names, distinct recordings are no longer rejected as duplicates, queue position survives duplicate tracks, waveform analysis decodes at low rate to avoid memory spikes, and Android export feedback is honest.
- On Linux, importing music, backups and playlists opens a native open dialog, and exporting a backup or playlist opens a native save dialog, so you choose exactly where each file is read from and written to. Closing the Linux window asks Stay or Exit first, and warns while music is playing.
- Import many audio files at once; title/artist/album read from ID3 tags or file names, duration from the audio itself. Library stored privately on the device.
- Flagship Now Playing stage: spinning vinyl with tonearm, real-time spectrum visualizer, waveform seeking computed from the track samples (Rust/WASM core with JavaScript fallback), loudness readout, animated equalizer bars.
- Playlists (create, rename, add, play, shuffle, export/import JSON and M3U), queue with play-next, shuffle, repeat off/all/one, favorites, recently played, search and six sort orders.
- 5-band equalizer with ten presets and a safety limiter, playback speed 0.5x-2x, sleep timer, per-track lyrics, listening stats and top tracks.
- Backup export/import (metadata only) with hostile-safe validation; generated original test tone to explore without files.
- Hamburger drawer, bottom navigation, mini player, reduced-motion support, complete in-app guide.
- Back law: Back on the main screen asks Stay/Exit; unsaved edits ask Discard/Keep editing instead of being lost silently.
- The Android APK is signed with the A.R.J Android release key. The Linux AppImage and deb are unsigned.
- Official downloads: https://github.com/ARJ-CODEX/arjo-music/releases (tag `v1.0.3`). Verify assets against `SHA256SUMS`.
"""
import os
env = dict(os.environ, JAVA_HOME=str(JDK),
           PATH=str(JDK / "bin") + ":" + os.environ["PATH"],
           TMPDIR=str(NB / "tmp"))

ASSETS = ["index.html", "style.css", "core.js", "app.js", "guide.js",
          "peaks-wasm.js", "locale-en.js", "manifest.webmanifest", "icon.svg",
          "icon-192.png", "icon-512.png", "icon-maskable-512.png",
          "apple-touch-icon.png", "favicon.ico", "GUIDE.md", "LICENSE"]

def run(cmd, **kw):
    subprocess.run([str(c) for c in cmd], check=True, env=env, **kw)

def sha256(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()

def dex_classes(apk):
    with zipfile.ZipFile(apk) as z:
        dex = z.read("classes.dex")
    tmp = NB / "tmp/_arjo-music_classes.dex"
    tmp.parent.mkdir(exist_ok=True)
    tmp.write_bytes(dex)
    out = subprocess.run([str(BT / "dexdump"), str(tmp)], env=env,
                         capture_output=True, text=True, check=True).stdout
    return re.findall(r"Class descriptor\s+:\s+'([^']+)'", out)

def main():
    work = APP / "android" / "build"
    if work.exists():
        shutil.rmtree(work)
    stage = work / "assets"
    stage.mkdir(parents=True)
    for name in ASSETS:
        src = APP / name
        assert src.exists(), src
        shutil.copy2(src, stage / name)
    assert (stage / "index.html").exists()

    run([BT / "aapt2", "compile", "--dir", APP / "android" / "res",
         "-o", work / "res.zip"])
    unsigned = work / "unsigned.apk"
    run([BT / "aapt2", "link", "-o", unsigned, "-I", JAR,
         "--manifest", APP / "android" / "AndroidManifest.xml",
         "-A", stage, work / "res.zip"])

    classes_dir = work / "classes"
    classes_dir.mkdir()
    src_file = APP / "android" / "src" / "com" / "arj" / "arjomusic" / "MainActivity.java"
    run([JDK / "bin/javac", "-source", "8", "-target", "8",
         "-bootclasspath", JAR, "-d", classes_dir, src_file])
    class_files = sorted(classes_dir.rglob("*.class"))
    assert len(class_files) >= 4, class_files
    expected = {"L" + str(c.relative_to(classes_dir))[:-len(".class")] + ";"
                for c in class_files}
    run([BT / "d8", "--lib", JAR, "--output", work, *map(str, class_files)])
    with zipfile.ZipFile(unsigned, "a", zipfile.ZIP_DEFLATED) as z:
        z.write(work / "classes.dex", "classes.dex")
    in_dex = {c for c in dex_classes(unsigned)
              if c.startswith("L" + PKG.replace(".", "/") + "/")}
    # d8 may add synthetic backport helpers (e.g. try-with-resources);
    # every compiled class must be present, extras must be synthetic only.
    assert expected <= in_dex, ("dex missing", expected - in_dex)
    assert all("$$" in c for c in in_dex - expected), ("dex extra", in_dex - expected)
    expected = in_dex

    aligned = work / "aligned.apk"
    run([BT / "zipalign", "-f", "-p", "4", unsigned, aligned])
    out_dir = APP / "release"
    out_dir.mkdir(exist_ok=True)
    dest = out_dir / f"ARJO-Music-{VERSION}-android.apk"
    run([BT / "apksigner", "sign", "--ks", SIGN / "arj-release.keystore",
         "--ks-key-alias", "arj-release",
         "--ks-pass", f"file:{SIGN}/apksigner-pass.txt",
         "--key-pass", f"file:{SIGN}/apksigner-pass.txt",
         "--out", dest, aligned])
    v = subprocess.run([str(BT / "apksigner"), "verify", "--verbose",
                        "--print-certs", str(dest)], env=env, check=True,
                       capture_output=True, text=True).stdout
    assert "Verifies" in v
    digest = [l for l in v.splitlines()
              if "SHA-256 digest" in l][0].split(":")[-1].strip()
    assert digest == EXPECTED, digest
    run([BT / "zipalign", "-c", "-p", "4", dest])
    badging = subprocess.run([str(BT / "aapt2"), "dump", "badging", str(dest)],
                             env=env, check=True, capture_output=True,
                             text=True).stdout
    pkg_info = re.search(
        r"package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'",
        badging).groups()
    assert pkg_info == (PKG, "10003", VERSION), pkg_info
    final_dex = {c for c in dex_classes(dest)
                 if c.startswith("L" + PKG.replace(".", "/") + "/")}
    assert final_dex == expected, (final_dex, expected)
    with zipfile.ZipFile(dest) as z:
        shipped = sorted(n[7:] for n in z.namelist()
                         if n.startswith("assets/") and not n.endswith("/"))
    assert shipped == sorted(ASSETS), shipped

    notes = out_dir / "RELEASE_NOTES.md"
    notes.write_text(RELEASE_NOTES)
    sums = out_dir / "SHA256SUMS"
    names = [dest.name,
             f"ARJO-Music-{VERSION}-linux-x86_64.AppImage",
             f"ARJO-Music-{VERSION}-linux-amd64.deb", "RELEASE_NOTES.md"]
    sums.write_text("".join(
        f"{sha256(out_dir / name)}  {name}\n"
        for name in names if (out_dir / name).exists()))
    subprocess.run(["sha256sum", "-c", "SHA256SUMS"], cwd=out_dir,
                   check=True, capture_output=True, text=True)
    print(f"OK {dest} bytes={dest.stat().st_size} sha256={sha256(dest)} "
          f"pkg={pkg_info} dex={sorted(final_dex)} assets={len(shipped)}")

if __name__ == "__main__":
    main()
