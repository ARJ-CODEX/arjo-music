/* ARJO Music unit tests by A.R.J. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
const Core = createRequire(import.meta.url)("../core.js");

test("fmtTime / fmtBytes / digits", () => {
  assert.equal(Core.fmtTime(0), "0:00");
  assert.equal(Core.fmtTime(65), "1:05");
  assert.equal(Core.fmtTime(3725), "1:02:05");
  assert.equal(Core.fmtTime(-5), "0:00");
  assert.equal(Core.fmtBytes(512), "512 B");
  assert.match(Core.fmtBytes(5 * 1024 * 1024), /5\.0 MB/);
  assert.equal(Core.normalizeDigits("۱۲۳٤٥6"), "123456");
});

test("parseFilename", () => {
  assert.deepEqual(Core.parseFilename("01 - Golden Hour - Midnight Drive.mp3"),
    { artist: "Golden Hour", title: "Midnight Drive" });
  assert.deepEqual(Core.parseFilename("My_Song.flac"), { artist: "Unknown artist", title: "My Song" });
  assert.equal(Core.parseFilename("").title, "Untitled track");
});

function id3Frame(id, text) {
  const payload = Buffer.concat([Buffer.from([3]), Buffer.from(text, "utf8")]);
  const head = Buffer.alloc(10);
  head.write(id, 0, "ascii"); head.writeUInt32BE(payload.length, 4);
  return Buffer.concat([head, payload]);
}
test("parseId3 reads tags and survives hostile input", () => {
  const frames = Buffer.concat([id3Frame("TIT2", "Red Horizon"), id3Frame("TPE1", "A.R.J Test"),
    id3Frame("TALB", "Stage Lights"), id3Frame("TYER", "2026")]);
  const head = Buffer.alloc(10);
  head.write("ID3", 0, "ascii"); head[3] = 3;
  head[6] = (frames.length >> 21) & 0x7f; head[7] = (frames.length >> 14) & 0x7f;
  head[8] = (frames.length >> 7) & 0x7f; head[9] = frames.length & 0x7f;
  const tag = Core.parseId3(new Uint8Array(Buffer.concat([head, frames])));
  assert.equal(tag.title, "Red Horizon");
  assert.equal(tag.artist, "A.R.J Test");
  assert.equal(tag.album, "Stage Lights");
  assert.deepEqual(Core.parseId3(new Uint8Array([1, 2, 3])), {});
  assert.deepEqual(Core.parseId3(new Uint8Array(Buffer.from("ID3\x03\x00\x00\x7f\x7f\x7f\x7fXXXX"))), {});
  const evil = Buffer.concat([head, Buffer.from("TIT2\xff\xff\xff\xff\x00\x00garbage!!")]);
  assert.doesNotThrow(() => Core.parseId3(new Uint8Array(evil)));
});

test("sanitize + hostile backup", () => {
  assert.equal(Core.sanitizeTrack(null), null);
  assert.equal(Core.sanitizeTrack({ id: "../etc" }), null);
  const t = Core.sanitizeTrack({ id: "trk-1", title: "x".repeat(999), duration: 1e9, favorite: "yes" });
  assert.equal(t.title.length, 300);
  assert.equal(t.duration, 86400);
  assert.equal(t.favorite, false);
  assert.throws(() => Core.sanitizeBackup({ app: "Other", kind: "backup" }));
  const hostile = JSON.parse('{"app":"ARJO Music","kind":"backup","__proto__":{"polluted":1},' +
    '"tracks":[{"id":"a1","title":"Song","artist":"Singer","duration":100,"lyrics":"la"}],' +
    '"playlists":[{"id":"p1","name":"Mix","trackIds":["a1","a1","ghost"]}],' +
    '"settings":{"volume":99,"speed":7,"repeat":"forever","eq":[99,-99,0,0,0,0,0]},"stats":{"totalPlays":3}}');
  const clean = Core.sanitizeBackup(hostile);
  assert.equal({}.polluted, undefined);
  assert.equal(clean.tracks.length, 1);
  assert.deepEqual(clean.playlists[0].trackIds, ["a1", "ghost"]); // ghost kept for remap, deduped
  assert.equal(clean.settings.volume, 1);
  assert.equal(clean.settings.speed, 1);
  assert.equal(clean.settings.repeat, "off");
  assert.deepEqual(clean.settings.eq, [12, -12, 0, 0, 0]);
  const round = Core.sanitizeBackup(Core.makeBackup({
    tracks: clean.tracks, playlists: clean.playlists, settings: clean.settings, stats: clean.stats }));
  assert.equal(round.tracks[0].lyrics, "la");
});

test("search / sort / stats", () => {
  const tracks = [
    { id: "1", title: "Beta", artist: "Zed", album: "", genre: "Rock", duration: 100, favorite: true, playCount: 5, addedAt: 3, lastPlayedAt: 9 },
    { id: "2", title: "Alpha", artist: "Amy", album: "Gold", genre: "", duration: 300, favorite: false, playCount: 1, addedAt: 2, lastPlayedAt: 1 }
  ].map((t) => Core.sanitizeTrack(t));
  assert.equal(Core.searchTracks(tracks, "gold")[0].id, "2");
  assert.equal(Core.sortTracks(tracks, "title")[0].title, "Alpha");
  assert.equal(Core.sortTracks(tracks, "duration")[0].id, "2");
  const s = Core.statsSummary(tracks, { totalPlaySeconds: 600 });
  assert.equal(s.totalDuration, 400); assert.equal(s.favorites, 1);
  assert.equal(s.top[0].id, "1"); assert.equal(s.listeningSeconds, 600);
});

test("shuffle deterministic + nextPosition repeat logic", () => {
  const a = Core.shuffledOrder(20, 42, 3), b = Core.shuffledOrder(20, 42, 3);
  assert.deepEqual(a, b);
  assert.equal(a[0], 3);
  assert.deepEqual(a.slice().sort((x, y) => x - y), Array.from({ length: 20 }, (_, i) => i));
  assert.equal(Core.nextPosition(2, 3, "off", 1, false), -1);
  assert.equal(Core.nextPosition(2, 3, "all", 1, false), 0);
  assert.equal(Core.nextPosition(1, 3, "one", 1, false), 1);
  assert.equal(Core.nextPosition(1, 3, "one", 1, true), 2);
  assert.equal(Core.nextPosition(0, 3, "off", -1, true), 0);
  assert.equal(Core.nextPosition(0, 0, "all", 1, true), -1);
  assert.deepEqual(Core.queueInsert(["a", "b"], 0, "x", "next"), ["a", "x", "b"]);
  assert.deepEqual(Core.queueInsert(["a"], 0, "x", "end"), ["a", "x"]);
});

test("m3u + playlist json round trip and matching", () => {
  const tracks = [{ id: "1", title: "Song One", artist: "Singer", fileName: "one.mp3", duration: 61 },
    { id: "2", title: "Song Two", artist: "Singer", fileName: "two.mp3", duration: 62 }]
    .map((t) => Core.sanitizeTrack(t));
  const byId = Object.fromEntries(tracks.map((t) => [t.id, t]));
  const pl = { id: "p", name: "Mix", trackIds: ["1", "2"] };
  const entries = Core.parseM3u(Core.toM3u(pl, byId));
  assert.equal(entries.length, 2);
  assert.equal(entries[0].title, "Song One");
  assert.deepEqual(Core.matchEntries(entries, tracks), { ids: ["1", "2"], missing: 0 });
  const json = Core.parsePlaylistJson(Core.playlistJson(pl, byId));
  assert.equal(json.name, "Mix");
  assert.throws(() => Core.parsePlaylistJson({ app: "X" }));
  const hostile = Core.parseM3u("#EXTM3U\n" + "../".repeat(50) + "evil.mp3\n".repeat(3));
  assert.ok(hostile.length <= 3);
});

test("peaks + loudness JS reference", () => {
  const s = new Float32Array([0, 0.5, -0.5, 1, -1, 0.25]);
  const p = Core.peaksJS(s, 3);
  assert.deepEqual(Array.from(p), [0, 0.5, -0.5, 1, -1, 0.25]);
  const loud = Core.loudnessJS(new Float32Array(44100).fill(0.5));
  assert.ok(Math.abs(loud.rmsDb - -6.02) < 0.01);
  assert.ok(Math.abs(loud.crestDb) < 0.01);
  assert.equal(Core.loudnessJS(new Float32Array(0)).rms, 0);
});

test("Rust/WASM peaks match JS exactly and loudness within tolerance", async () => {
  const bytes = fs.readFileSync(new URL("../rust/peaks.wasm", import.meta.url));
  assert.ok(bytes.length < 8192, "wasm stays tiny: " + bytes.length);
  const { instance } = await WebAssembly.instantiate(bytes, {});
  const ex = instance.exports;
  const n = 44100 * 5, s = new Float32Array(n);
  for (let i = 0; i < n; i++) s[i] = Math.sin(i * 0.01) * 0.8 * Math.sin(i * 0.0004);
  new Float32Array(ex.memory.buffer).set(s, ex.input_ptr() / 4);
  assert.equal(ex.analyze(n, 240), 0);
  const out = new Float32Array(ex.memory.buffer, ex.output_ptr(), 8196);
  const js = Core.peaksJS(s, 240);
  for (let i = 0; i < js.length; i++) assert.equal(out[i], js[i]);
  const jl = Core.loudnessJS(s);
  assert.ok(Math.abs(out[8194] - jl.rmsDb) < 0.001, out[8194] + " vs " + jl.rmsDb);
  assert.ok(Math.abs(out[8195] - jl.crestDb) < 0.001);
  assert.equal(ex.analyze(n, 0), -1);
  assert.equal(ex.analyze(ex.input_cap() + 1, 10), -1);
});

test("generated test tone wav is valid and original", () => {
  const samples = Core.testToneSamples(2, 44100);
  assert.equal(samples.length, 88200);
  assert.ok(Math.max(...samples.map(Math.abs)) <= 1);
  const wav = Core.encodeWav(samples, 44100);
  assert.equal(Buffer.from(wav.subarray(0, 4)).toString(), "RIFF");
  assert.equal(Buffer.from(wav.subarray(8, 12)).toString(), "WAVE");
  assert.equal(wav.length, 44 + 88200 * 2);
});

test("eq presets and speeds are sane", () => {
  for (const [name, gains] of Object.entries(Core.EQ_PRESETS)) {
    assert.equal(gains.length, 5, name);
    gains.forEach((g) => assert.ok(g >= -12 && g <= 12));
  }
  assert.ok(Core.SPEEDS.includes(1));
  assert.equal(Core.sleepRemainingMs(Date.now() - 1000), 0);
});

/* ---- heavy-test regressions (2026-12-16) ---- */

test("str strips CR/LF/bidi and never splits surrogates; fmt guards Infinity", () => {
  assert.equal(Core.str("a\nb\rc\td"), "a b c d");
  assert.equal(Core.str("evil\u202Etxt"), "evil txt");
  const s = Core.str("x".repeat(299) + "\u{1F600}\u{1F600}");
  assert.ok(!/[\uD800-\uDBFF]$/.test(s));
  assert.equal(Core.fmtTime(Infinity), "0:00");
  assert.equal(Core.fmtBytes(Infinity), "0 B");
});

test("M3U export cannot be injected through metadata", () => {
  const t = Core.sanitizeTrack({ id: "a", title: "A\n#EXTINF:9,Hacked", artist: "B",
    fileName: "x.mp3\n/evil.mp3", duration: 10 });
  const m3u = Core.toM3u({ name: "Mix\n#PLAYLIST:evil", trackIds: ["a"] }, { a: t });
  assert.equal(m3u.trim().split("\n").length, 4);
  assert.ok(!m3u.includes("\n#EXTINF:9"));
  assert.ok(!m3u.includes("\n#PLAYLIST:evil"));
});

test("__proto__/constructor ids survive backup, playlist and matching", () => {
  const clean = Core.sanitizeBackup({ app: "ARJO Music", kind: "backup",
    tracks: [{ id: "__proto__", title: "A", artist: "B" }, { id: "constructor", title: "C", artist: "D" }],
    playlists: [{ id: "p", name: "x", trackIds: ["__proto__", "constructor"] },
                { id: "p", name: "duplicate id dropped", trackIds: [] }],
    settings: { eqPreset: "__proto__" } });
  assert.equal(clean.tracks.length, 2);
  assert.deepEqual(clean.playlists[0].trackIds, ["__proto__", "constructor"]);
  assert.equal(clean.playlists.length, 1);
  assert.equal(clean.settings.eqPreset, "Flat");
  assert.equal({}.polluted, undefined);
  const m = Core.matchEntries([{ fileName: "__proto__", title: "", artist: "" }],
    [Core.sanitizeTrack({ id: "a1", title: "x", artist: "y", fileName: "__proto__" })]);
  assert.deepEqual(m, { ids: ["a1"], missing: 0 });
});

test("EQ Custom preset survives sanitize (reload/backup)", () => {
  const s = Core.sanitizeSettings({ eqPreset: "Custom", eq: [1, 2, 3, 4, 5] });
  assert.equal(s.eqPreset, "Custom");
  assert.deepEqual(s.eq, [1, 2, 3, 4, 5]);
});

test("ID3 v2.2, extended header, UTF-16BE BOM, genre code, multi-value", () => {
  const frame = (id, payload, ver = 3) => {
    const h = Buffer.alloc(10); h.write(id, 0, "ascii");
    if (ver >= 4) { h[4] = (payload.length >> 21) & 127; h[5] = (payload.length >> 14) & 127; h[6] = (payload.length >> 7) & 127; h[7] = payload.length & 127; }
    else h.writeUInt32BE(payload.length, 4);
    return Buffer.concat([h, payload]);
  };
  const tag = (frames, ver = 3, flags = 0) => {
    const h = Buffer.alloc(10); h.write("ID3", 0, "ascii"); h[3] = ver; h[5] = flags;
    h[6] = (frames.length >> 21) & 127; h[7] = (frames.length >> 14) & 127;
    h[8] = (frames.length >> 7) & 127; h[9] = frames.length & 127;
    return new Uint8Array(Buffer.concat([h, frames]));
  };
  const bomBe = Buffer.concat([Buffer.from([1, 0xfe, 0xff]), Buffer.from("BOM BE", "utf16le").swap16()]);
  assert.equal(Core.parseId3(tag(frame("TIT2", bomBe))).title, "BOM BE");
  const ext = Buffer.concat([Buffer.from([0, 0, 0, 6, 0, 0, 0, 0, 0, 0]),
    frame("TIT2", Buffer.concat([Buffer.from([3]), Buffer.from("AfterExt")]))]);
  assert.equal(Core.parseId3(tag(ext, 3, 0x40)).title, "AfterExt");
  const v22 = Buffer.concat([Buffer.from("TT2"), Buffer.from([0, 0, 6]), Buffer.from([0]), Buffer.from("Hello")]);
  assert.equal(Core.parseId3(tag(v22, 2)).title, "Hello");
  assert.equal(Core.parseId3(tag(frame("TCON", Buffer.from([3, ...Buffer.from("(17)")])))).genre, "Rock");
  assert.equal(Core.parseId3(tag(frame("TPE1", Buffer.from([3, ...Buffer.from("A\0B")])), 4)).artist, "A, B");
  // unsynchronisation: FF 00 in tag body decodes to FF
  const unsyncPayload = Buffer.concat([Buffer.from([0]), Buffer.from("Caf"), Buffer.from([0xe9])]);
  assert.ok(Core.parseId3(tag(frame("TIT2", unsyncPayload), 3, 0x80)).title.startsWith("Caf"));
});

test("queue/shuffle guards reject out-of-range positions", () => {
  assert.deepEqual(Core.shuffledOrder(5, 42, -1).slice().sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.deepEqual(Core.shuffledOrder(5, 42, 99).slice().sort((a, b) => a - b), [0, 1, 2, 3, 4]);
  assert.ok(Core.nextPosition(NaN, 3, "off", 1, true) >= 0);
  assert.deepEqual(Core.queueInsert(["a", "b"], -5, "x", "next"), ["x", "a", "b"]);
  assert.deepEqual(Core.queueInsert(null, 0, "x", "end"), ["x"]);
});

test("loudness/peaks hostile samples match Rust semantics", () => {
  assert.equal(Core.loudnessJS(new Float32Array(100)).rmsDb, -120);
  const l = Core.loudnessJS(new Float32Array([NaN, Infinity, -Infinity, 0.5]));
  assert.ok(Math.abs(l.rms - 0.25) < 1e-9);
  assert.equal(l.peak, 0.5);
  assert.deepEqual(Array.from(Core.peaksJS(new Float32Array([Infinity, 0.5]), 1)), [0.5, 0.5]);
  assert.deepEqual(Array.from(Core.peaksJS(null, 2)), [0, 0, 0, 0]);
});

test("search normalizes Persian/Arabic digits; null-safe helpers", () => {
  const tracks = [Core.sanitizeTrack({ id: "1", title: "Track 123", artist: "A" })];
  assert.equal(Core.searchTracks(tracks, "۱۲۳").length, 1);
  assert.deepEqual(Core.searchTracks(null, "x"), []);
  assert.equal(Core.sortTracks([{ id: 1 }, { id: 2 }], "title").length, 2);
  assert.equal(Core.statsSummary(null, null).trackCount, 0);
});

test("stress: 2000-track library search/sort/stats/backup stay fast", () => {
  const tracks = Array.from({ length: 2000 }, (_, i) => Core.sanitizeTrack({
    id: "t" + i, title: "Track " + i, artist: "Artist " + (i % 100), album: "Album",
    genre: "Rock", duration: 180, addedAt: i, playCount: i, lastPlayedAt: i,
    fileName: "f" + i + ".mp3" }));
  const t0 = performance.now();
  assert.equal(Core.searchTracks(tracks, "track 1999").length, 1);
  assert.equal(Core.sortTracks(tracks, "title").length, 2000);
  assert.equal(Core.statsSummary(tracks, {}).trackCount, 2000);
  assert.equal(Core.shuffledOrder(2000, 42, 0).length, 2000);
  const backup = Core.sanitizeBackup(Core.makeBackup({ tracks,
    playlists: [{ id: "p", name: "All", trackIds: tracks.map((t) => t.id) }],
    settings: {}, stats: {} }));
  assert.equal(backup.tracks.length, 2000);
  assert.equal(backup.playlists[0].trackIds.length, 2000);
  assert.ok(performance.now() - t0 < 5000, "stress budget");
});

test("wavDuration fast path parses RIFF and rejects hostile headers", () => {
  const wav = Core.encodeWav(Core.testToneSamples(2, 44100), 44100);
  assert.ok(Math.abs(Core.wavDuration(wav, wav.length) - 2) < 0.01);
  assert.equal(Core.wavDuration(new Uint8Array([1, 2, 3]), 3), 0);
  const evil = new Uint8Array(wav); evil[40] = 0xff; evil[41] = 0xff; evil[42] = 0xff; evil[43] = 0x7f;
  assert.ok(Core.wavDuration(evil, wav.length) <= 2.01, "data size clamped to file size");
});
