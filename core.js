/* ARJO Music core logic by A.R.J. Pure, testable, no DOM.
   Copyright (c) A.R.J. All rights reserved. */
(function (root, factory) {
  "use strict";
  var api = factory();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  root.ArjoMusicCore = api;
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  /* Caps sized so playlists JSON stays well under localStorage quota. */
  var MAX_TRACKS = 2000, MAX_PLAYLISTS = 50, MAX_PER_PLAYLIST = 2000;
  var MAX_STR = 300, MAX_LYRICS = 20000;
  var EQ_FREQS = [60, 230, 910, 3600, 14000];
  var EQ_PRESETS = {
    Flat: [0, 0, 0, 0, 0],
    Bass: [7, 5, 1, -1, -2],
    Vocal: [-2, 1, 5, 4, 1],
    Treble: [-3, -1, 1, 5, 7],
    Rock: [6, 3, -1, 3, 6],
    Jazz: [4, 2, 1, 2, 4],
    Classical: [3, 1, 0, 1, 3],
    Dance: [7, 4, 0, 2, 5],
    Acoustic: [3, 2, 2, 3, 2],
    Loudness: [6, 2, -2, 2, 6]
  };
  var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  function clamp(n, lo, hi) { n = Number(n); if (!isFinite(n)) return lo; return Math.min(hi, Math.max(lo, n)); }
  function str(v, max) {
    if (typeof v !== "string") return "";
    /* Single-line display string: strip controls (incl. CR/LF/TAB, so a title
       can never inject extra M3U lines) and bidi-override spoofing marks. */
    var clean = v.replace(/[\u0000-\u001F\u007F\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, " ");
    clean = clean.replace(/\s+/g, " ").trim();
    var limit = max || MAX_STR;
    if (clean.length > limit) {
      clean = clean.slice(0, limit);
      /* never split a surrogate pair */
      var last = clean.charCodeAt(clean.length - 1);
      if (last >= 0xD800 && last <= 0xDBFF) clean = clean.slice(0, -1);
      clean = clean.trim();
    }
    return clean;
  }
  function nullMap() { return Object.create(null); }
  function normalizeDigits(s) {
    return String(s == null ? "" : s).replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x06F0); })
      .replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x0660); });
  }
  function fmtTime(sec) {
    sec = Number(sec); if (!isFinite(sec)) sec = 0;
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var mm = h ? String(m).padStart(2, "0") : String(m);
    return (h ? h + ":" : "") + mm + ":" + String(s).padStart(2, "0");
  }
  function fmtBytes(n) {
    n = Number(n); if (!isFinite(n)) n = 0;
    n = Math.max(0, n);
    if (n < 1023.5) return Math.round(n) + " B";
    var u = ["KB", "MB", "GB"], v = n;
    for (var i = 0; i < u.length; i++) { v /= 1024; if (v < 1023.5 || i === u.length - 1) return v.toFixed(v >= 100 ? 0 : 1) + " " + u[i]; }
    return n + " B";
  }
  function fmtNum(n) { return new Intl.NumberFormat("en-US").format(Number(n) || 0); }
  function uid(prefix) {
    var r = "";
    try { var a = new Uint32Array(3); (typeof crypto !== "undefined" ? crypto : require("crypto").webcrypto).getRandomValues(a); r = Array.from(a).map(function (x) { return x.toString(36); }).join(""); }
    catch (e) { r = Math.random().toString(36).slice(2) + Date.now().toString(36); }
    return (prefix || "id") + "-" + r.slice(0, 20);
  }
  function isSafeKey(k) { return k !== "__proto__" && k !== "constructor" && k !== "prototype"; }

  /* "Artist - Title (feat. X).mp3" -> {artist, title}; also strips track numbers. */
  function parseFilename(name) {
    var leaf = String(name || "").split(/[\\/]/).pop();
    var base = str(leaf.replace(/\.[a-z0-9]{1,5}$/i, ""), MAX_STR)
      .replace(/^\s*\d{1,3}\s*[-._)]\s*/, "").replace(/_/g, " ").replace(/\s+/g, " ").trim()
      .replace(/^-+|-+$/g, "").trim();
    var parts = base.split(/\s+-\s+/);
    if (parts.length >= 2 && parts[0] && parts.slice(1).join(" - ")) {
      return { artist: str(parts[0]), title: str(parts.slice(1).join(" - ")) || "Untitled track" };
    }
    return { artist: "Unknown artist", title: base || "Untitled track" };
  }

  var ID3_GENRES = ("Blues|Classic Rock|Country|Dance|Disco|Funk|Grunge|Hip-Hop|Jazz|Metal|New Age|Oldies|Other|Pop|R&B|Rap|Reggae|Rock|Techno|Industrial|Alternative|Ska|Death Metal|Pranks|Soundtrack|Euro-Techno|Ambient|Trip-Hop|Vocal|Jazz+Funk|Fusion|Trance|Classical|Instrumental|Acid|House|Game|Sound Clip|Gospel|Noise|AlternRock|Bass|Soul|Punk|Space|Meditative|Instrumental Pop|Instrumental Rock|Ethnic|Gothic|Darkwave|Techno-Industrial|Electronic|Pop-Folk|Eurodance|Dream|Southern Rock|Comedy|Cult|Gangsta|Top 40|Christian Rap|Pop/Funk|Jungle|Native American|Cabaret|New Wave|Psychadelic|Rave|Showtunes|Trailer|Lo-Fi|Tribal|Acid Punk|Acid Jazz|Polka|Retro|Musical|Rock & Roll|Hard Rock|Folk|Folk-Rock|National Folk|Swing|Fast Fusion|Bebob|Latin|Revival|Celtic|Bluegrass|Avantgarde|Gothic Rock|Progressive Rock|Psychedelic Rock|Symphonic Rock|Slow Rock|Big Band|Chorus|Easy Listening|Acoustic|Humour|Speech|Chanson|Opera|Chamber Music|Sonata|Symphony|Booty Bass|Primus|Porn Groove|Satire|Slow Jam|Club|Tango|Samba|Folklore|Ballad|Power Ballad|Rhythmic Soul|Freestyle|Duet|Punk Rock|Drum Solo|Acapella|Euro-House|Dance Hall").split("|");
  function cleanGenre(text) {
    var codes = [], rest = String(text || "");
    var m;
    while ((m = rest.match(/^\((\d+)\)\s*/))) {
      var idx = Number(m[1]);
      if (idx < ID3_GENRES.length) codes.push(ID3_GENRES[idx]);
      rest = rest.slice(m[0].length);
    }
    if (rest && rest !== "(RX)" && rest !== "(CR)") codes.push(str(rest));
    return str(codes.filter(Boolean).join(", "));
  }
  function decodeId3Text(p) {
    if (!p.length) return "";
    var enc = p[0], body = p.subarray(1), text = "";
    if (enc === 3) text = new TextDecoder("utf-8").decode(body);
    else if (enc === 1 || enc === 2) {
      /* enc 1 is UTF-16 with BOM; TextDecoder("utf-16") assumes little-endian
         and mangles big-endian BOM tags, so detect the BOM ourselves. */
      var be = enc === 2;
      if (body.length >= 2 && body[0] === 0xFE && body[1] === 0xFF) { be = true; body = body.subarray(2); }
      else if (body.length >= 2 && body[0] === 0xFF && body[1] === 0xFE) { be = false; body = body.subarray(2); }
      if (body.length % 2) body = body.subarray(0, body.length - 1);
      text = new TextDecoder(be ? "utf-16be" : "utf-16le").decode(body);
    } else text = new TextDecoder("iso-8859-1").decode(body);
    /* v2.4 multi-value fields are NUL-separated; keep every value. */
    return str(text.split("\u0000").map(function (x) { return x.trim(); }).filter(Boolean).join(", "));
  }
  /* ID3v2.2/v2.3/v2.4 reader: title/artist/album/year/genre.
     Hostile-safe bounds: every size is checked before any read. */
  function parseId3(buf) {
    var out = {};
    try {
      var b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return out;
      var ver = b[3], flags = b[5];
      if (ver < 2 || ver > 4) return out;
      var size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
      var end = Math.min(b.length, 10 + size), pos = 10, frames = 0;
      var tag = b.subarray(10, end);
      if (flags & 0x80) { /* unsynchronisation: FF 00 -> FF */
        var clean = new Uint8Array(tag.length), w = 0;
        for (var i = 0; i < tag.length; i++) {
          clean[w++] = tag[i];
          if (tag[i] === 0xFF && tag[i + 1] === 0x00) i++;
        }
        tag = clean.subarray(0, w); end = 10 + w;
      }
      var at = function (off) { return tag[off - 10]; };
      if ((flags & 0x40) && ver >= 3 && pos + 4 <= end) {
        /* extended header: v2.3 size excludes itself, v2.4 includes itself */
        var ext = ver >= 4
          ? ((at(pos) & 0x7f) << 21) | ((at(pos + 1) & 0x7f) << 14) | ((at(pos + 2) & 0x7f) << 7) | (at(pos + 3) & 0x7f)
          : (at(pos) << 24) | (at(pos + 1) << 16) | (at(pos + 2) << 8) | at(pos + 3);
        pos += ver >= 4 ? Math.max(6, ext) : 4 + Math.max(0, ext);
        if (pos > end) return out;
      }
      var want = ver === 2
        ? { TT2: "title", TP1: "artist", TAL: "album", TYE: "year", TCO: "genre" }
        : { TIT2: "title", TPE1: "artist", TALB: "album", TYER: "year", TDRC: "year", TCON: "genre" };
      var headLen = ver === 2 ? 6 : 10;
      while (pos + headLen <= end && frames++ < 200) {
        var id = ver === 2
          ? String.fromCharCode(at(pos), at(pos + 1), at(pos + 2))
          : String.fromCharCode(at(pos), at(pos + 1), at(pos + 2), at(pos + 3));
        if (ver === 2 ? !/^[A-Z0-9]{3}$/.test(id) : !/^[A-Z0-9]{4}$/.test(id)) break;
        var fsize = ver === 2
          ? (at(pos + 3) << 16) | (at(pos + 4) << 8) | at(pos + 5)
          : ver >= 4
            ? ((at(pos + 4) & 0x7f) << 21) | ((at(pos + 5) & 0x7f) << 14) | ((at(pos + 6) & 0x7f) << 7) | (at(pos + 7) & 0x7f)
            : (at(pos + 4) << 24) | (at(pos + 5) << 16) | (at(pos + 6) << 8) | at(pos + 7);
        if (fsize <= 0 || pos + headLen + fsize > end) break;
        /* A large embedded cover (APIC) must not hide later text frames:
           skip oversized frames instead of abandoning the whole tag. */
        if (want[id] && !out[want[id]] && fsize <= 1024 * 1024) {
          var payload = tag.subarray(pos + headLen - 10, pos + headLen - 10 + fsize);
          if (ver >= 3) {
            var flag2 = at(pos + 9);
            var compressed = ver >= 4 ? (flag2 & 0x08) : (flag2 & 0x80);
            var encrypted = ver >= 4 ? (flag2 & 0x04) : (flag2 & 0x40);
            var grouped = ver >= 4 ? (flag2 & 0x40) : (flag2 & 0x20);
            if (!compressed && !encrypted) {
              if (grouped && payload.length > 1) payload = payload.subarray(1);
              if (ver >= 4 && (flag2 & 0x01) && payload.length > 4) {
                payload = payload.subarray(4); /* data length indicator */
              }
              if (ver >= 4 && (flag2 & 0x02)) { /* per-frame unsynchronisation */
                var cleanF = new Uint8Array(payload.length), wF = 0;
                for (var iF = 0; iF < payload.length; iF++) {
                  cleanF[wF++] = payload[iF];
                  if (payload[iF] === 0xFF && payload[iF + 1] === 0x00) iF++;
                }
                payload = cleanF.subarray(0, wF);
              }
              var text = decodeId3Text(payload);
              if (want[id] === "genre") text = cleanGenre(text);
              if (text) out[want[id]] = text;
            }
          } else {
            var text2 = decodeId3Text(payload);
            if (want[id] === "genre") text2 = cleanGenre(text2);
            if (text2) out[want[id]] = text2;
          }
        }
        pos += headLen + fsize;
      }
    } catch (e) { /* malformed tag: filename fallback wins */ }
    return out;
  }

  function sanitizeTrack(t) {
    if (!t || typeof t !== "object" || Array.isArray(t)) return null;
    var id = str(t.id, 80); if (!id || id === "." || id === ".." || !/^[A-Za-z0-9._-]+$/.test(id)) return null;
    return {
      id: id,
      title: str(t.title) || "Untitled track",
      artist: str(t.artist) || "Unknown artist",
      album: str(t.album), genre: str(t.genre), year: str(t.year, 12),
      fileName: str(t.fileName), mime: str(t.mime, 80),
      size: clamp(t.size, 0, 4e9), duration: clamp(t.duration, 0, 86400),
      favorite: t.favorite === true,
      lyrics: typeof t.lyrics === "string" ? (function (v) {
        v = v.replace(/\u0000/g, "").slice(0, MAX_LYRICS);
        var last = v.charCodeAt(v.length - 1);
        return (last >= 0xD800 && last <= 0xDBFF) ? v.slice(0, -1) : v;
      })(t.lyrics) : "",
      playCount: Math.floor(clamp(t.playCount, 0, 1e9)),
      lastPlayedAt: clamp(t.lastPlayedAt, 0, 9e15),
      addedAt: clamp(t.addedAt, 0, 9e15),
      loudnessDb: (typeof t.loudnessDb === "number" && isFinite(t.loudnessDb)) ? clamp(t.loudnessDb, -120, 6) : null,
      fingerprint: str(t.fingerprint, 512)
    };
  }
  function sanitizePlaylist(p, validIds) {
    if (!p || typeof p !== "object" || Array.isArray(p)) return null;
    var id = str(p.id, 80); if (!id || !/^[A-Za-z0-9._-]+$/.test(id)) return null;
    var seen = nullMap(), ids = [];
    (Array.isArray(p.trackIds) ? p.trackIds.slice(0, MAX_PER_PLAYLIST) : []).forEach(function (x) {
      x = str(x, 80);
      if (x && !seen[x] && (!validIds || validIds[x])) { seen[x] = 1; ids.push(x); }
    });
    return { id: id, name: str(p.name, 120) || "Untitled playlist", trackIds: ids,
      createdAt: clamp(p.createdAt, 0, 9e15) };
  }
  function sanitizeSettings(s) {
    s = (s && typeof s === "object" && !Array.isArray(s)) ? s : {};
    var eq = (Array.isArray(s.eq) ? s.eq : []).slice(0, 5).map(function (v) {
      return (typeof v === "number" && isFinite(v)) ? clamp(v, -12, 12) : 0;
    });
    while (eq.length < 5) eq.push(0);
    return {
      volume: (typeof s.volume === "number" && isFinite(s.volume)) ? clamp(s.volume, 0, 1) : 0.9,
      speed: SPEEDS.indexOf(Number(s.speed)) >= 0 ? Number(s.speed) : 1,
      shuffle: s.shuffle === true,
      repeat: ["off", "all", "one"].indexOf(s.repeat) >= 0 ? s.repeat : "off",
      eqPreset: (Object.prototype.hasOwnProperty.call(EQ_PRESETS, s.eqPreset) || s.eqPreset === "Custom") ? s.eqPreset : "Flat",
      eq: eq,
      visualizer: s.visualizer !== false,
      reducedMotion: s.reducedMotion === true,
      sort: ["added", "title", "artist", "duration", "plays", "recent"].indexOf(s.sort) >= 0 ? s.sort : "added",
      sleepMinutes: (typeof s.sleepMinutes === "number" && isFinite(s.sleepMinutes)) ? clamp(s.sleepMinutes, 0, 60) : 0,
      sleepEndsAt: (typeof s.sleepEndsAt === "number" && isFinite(s.sleepEndsAt)) ? clamp(s.sleepEndsAt, 0, 9e15) : 0
    };
  }
  /* Hostile-safe backup import: whitelisted fields only, caps, no proto keys. */
  function sanitizeBackup(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("Backup is not a valid ARJO Music file.");
    if (obj.app !== "ARJO Music" || obj.kind !== "backup") throw new Error("This file is not an ARJO Music backup.");
    var tracks = [], valid = nullMap();
    (Array.isArray(obj.tracks) ? obj.tracks.slice(0, MAX_TRACKS) : []).forEach(function (t) {
      var s = sanitizeTrack(t);
      if (s && !valid[s.id]) { valid[s.id] = 1; tracks.push(s); }
    });
    var playlists = [], seenPl = nullMap();
    (Array.isArray(obj.playlists) ? obj.playlists.slice(0, MAX_PLAYLISTS) : []).forEach(function (p) {
      var s = sanitizePlaylist(p, null);
      if (s && !seenPl[s.id]) { seenPl[s.id] = 1; playlists.push(s); }
    });
    var st = (obj.stats && typeof obj.stats === "object") ? obj.stats : {};
    return { tracks: tracks, playlists: playlists, settings: sanitizeSettings(obj.settings),
      stats: { totalPlaySeconds: clamp(st.totalPlaySeconds, 0, 1e12),
               totalPlays: Math.floor(clamp(st.totalPlays, 0, 1e9)) } };
  }
  function makeBackup(state) {
    return { app: "ARJO Music", kind: "backup", version: 1,
      exportedAt: new Date().toISOString(),
      note: "Metadata only. Audio files are not included; re-import your files, then restore this backup to recover playlists, favorites and lyrics by matching titles.",
      tracks: (state.tracks || []).map(sanitizeTrack).filter(Boolean),
      playlists: (state.playlists || []).map(function (p) { return sanitizePlaylist(p, null); }).filter(Boolean),
      settings: sanitizeSettings(state.settings),
      stats: { totalPlaySeconds: clamp(state.stats && state.stats.totalPlaySeconds, 0, 1e12),
               totalPlays: Math.floor(clamp(state.stats && state.stats.totalPlays, 0, 1e9)) } };
  }

  function searchTracks(tracks, q) {
    if (!Array.isArray(tracks)) return [];
    q = normalizeDigits(str(q, 120)).toLowerCase(); if (!q) return tracks.slice();
    return tracks.filter(function (t) {
      if (!t) return false;
      var hay = [t.title, t.artist, t.album, t.genre, t.fileName].map(function (x) { return x || ""; }).join(" ");
      var h = normalizeDigits(hay).toLowerCase();
      return q.split(/\s+/).every(function (tok) { return h.indexOf(tok) >= 0; });
    });
  }
  function sortTracks(tracks, mode) {
    var a = (Array.isArray(tracks) ? tracks : []).filter(Boolean).slice();
    var num = function (t, k) { return Number(t[k]) || 0; };
    var txt = function (t, k) { return typeof t[k] === "string" ? t[k] : ""; };
    var by = {
      added: function (x, y) { return num(y, "addedAt") - num(x, "addedAt"); },
      title: function (x, y) { return txt(x, "title").localeCompare(txt(y, "title"), "en"); },
      artist: function (x, y) { return txt(x, "artist").localeCompare(txt(y, "artist"), "en") || txt(x, "title").localeCompare(txt(y, "title"), "en"); },
      duration: function (x, y) { return num(y, "duration") - num(x, "duration"); },
      plays: function (x, y) { return num(y, "playCount") - num(x, "playCount"); },
      recent: function (x, y) { return num(y, "lastPlayedAt") - num(x, "lastPlayedAt"); }
    };
    return a.sort(by[mode] || by.added);
  }
  /* Deterministic shuffle order (seeded) so tests and queue restore agree. */
  function shuffledOrder(n, seed, keepFirst) {
    var idx = []; for (var i = 0; i < n; i++) idx.push(i);
    var s = (seed >>> 0) || 1;
    function rnd() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
    for (var j = n - 1; j > 0; j--) { var k = Math.floor(rnd() * (j + 1)); var t = idx[j]; idx[j] = idx[k]; idx[k] = t; }
    if (keepFirst != null && n > 1 && Math.floor(keepFirst) === keepFirst && keepFirst >= 0 && keepFirst < n) {
      var p = idx.indexOf(keepFirst); idx.splice(p, 1); idx.unshift(keepFirst);
    }
    return idx;
  }
  /* Next queue position. dir=+1/-1. Returns -1 for stop. */
  function nextPosition(pos, len, repeat, dir, manual) {
    len = Math.floor(Number(len)) || 0;
    if (len <= 0) return -1;
    pos = Math.floor(Number(pos));
    if (!isFinite(pos) || pos < 0) pos = 0;
    if (pos >= len) pos = len - 1;
    dir = dir < 0 ? -1 : 1;
    if (repeat === "one" && dir > 0 && (!manual || len === 1)) return pos;
    var n = pos + dir;
    if (n >= len) return repeat === "all" ? 0 : -1;
    if (n < 0) return repeat === "all" ? len - 1 : 0;
    return n;
  }
  function queueInsert(queue, pos, id, mode) { /* mode: next|end */
    var q = (Array.isArray(queue) ? queue : []).slice();
    pos = Math.floor(Number(pos)); if (!isFinite(pos)) pos = q.length - 1;
    pos = Math.max(-1, Math.min(pos, q.length - 1));
    if (mode === "next") q.splice(Math.min(pos + 1, q.length), 0, id); else q.push(id);
    return q;
  }
  function dedupeKey(t) {
    /* Immutable import fingerprint wins: editing title/artist or a
       duration correction must not let the same file import twice, and
       distinct recordings with identical metadata stay distinct. */
    if (t && typeof t.fingerprint === "string" && t.fingerprint) return "fp|" + t.fingerprint;
    return (str(t.title).toLowerCase() + "|" + str(t.artist).toLowerCase() + "|" +
      Math.round(Number(t.duration) || 0) + "|" + Math.round(Number(t.size) || 0));
  }
  function fingerprintSamples(samples, size) {
    /* FNV-1a over head/middle/tail samples with offsets mixed in, so
       recordings sharing only a head (or only a tail) stay distinct. */
    var h = 0x811c9dc5;
    (Array.isArray(samples) ? samples : []).forEach(function (s) {
      var off = Math.max(0, Math.floor(Number(s && s.offset) || 0));
      for (var k = 0; k < 6; k++) { h ^= (off >> (k * 8)) & 0xff; h = Math.imul(h, 0x01000193) >>> 0; }
      var b = (s && s.bytes) || [];
      for (var i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; }
      h ^= 0xff; h = Math.imul(h, 0x01000193) >>> 0;
    });
    return Math.round(Number(size) || 0) + "-" + h.toString(36) + "-s" +
      (Array.isArray(samples) ? samples.length : 0);
  }
  function utf8ByteLength(text, cap) {
    /* UTF-8 byte count with early exit past cap (export memory guard:
       40M UTF-16 chars can be ~120 MB of UTF-8 on the Android bridge). */
    var s = String(text == null ? "" : text), limit = (cap === undefined || cap === null || !isFinite(Number(cap))) ? Infinity : Math.max(0, Number(cap)), n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length &&
               s.charCodeAt(i + 1) >= 0xDC00 && s.charCodeAt(i + 1) <= 0xDFFF) { n += 4; i++; }
      else n += 3;
      if (n > limit) return n;
    }
    return n;
  }
  function fingerprintBytes(bytes, size) {
    /* FNV-1a over the file head + size: cheap, stable across metadata
       edits, and different for different recordings. */
    var h = 0x811c9dc5, b = bytes || [];
    for (var i = 0; i < b.length; i++) { h ^= b[i]; h = Math.imul(h, 0x01000193) >>> 0; }
    return Math.round(Number(size) || 0) + "-" + h.toString(36) + "-" + b.length;
  }
  function statsSummary(tracks, stats) {
    var totalDur = 0, favs = 0, plays = 0;
    (Array.isArray(tracks) ? tracks : []).forEach(function (t) { if (!t) return; totalDur += Number(t.duration) || 0; if (t.favorite) favs++; plays += Number(t.playCount) || 0; });
    return { trackCount: (Array.isArray(tracks) ? tracks : []).filter(Boolean).length, totalDuration: totalDur, favorites: favs,
      totalPlays: Math.max(plays, Math.floor(clamp(stats && stats.totalPlays, 0, 1e9))),
      listeningSeconds: (stats && stats.totalPlaySeconds) || 0,
      top: sortTracks((Array.isArray(tracks) ? tracks : []).filter(function (t) { return t && t.playCount > 0; }), "plays").slice(0, 5) };
  }

  function toM3u(playlist, tracksById) {
    var lines = ["#EXTM3U", "#PLAYLIST:" + str(playlist && playlist.name, 120)];
    ((playlist && playlist.trackIds) || []).forEach(function (id) {
      var t = tracksById && tracksById[id]; if (!t || typeof t !== "object") return;
      /* str() strips CR/LF, so metadata can never inject extra M3U lines. */
      lines.push("#EXTINF:" + Math.round(clamp(t.duration, 0, 86400)) + "," +
        str(t.artist) + " - " + str(t.title));
      var file = str(String(t.fileName || "").split(/[\\/]/).pop());
      if (!file || file === "." || file === "..") file = (str(t.title).replace(/[\\/]+/g, "-") || "track") + ".mp3";
      if (file.charAt(0) === "#") file = "./" + file;
      lines.push(file);
    });
    return lines.join("\n") + "\n";
  }
  function parseM3u(text) {
    var entries = [], pending = null;
    String(text || "").slice(0, 2e6).split(/\r?\n/).slice(0, 10000).forEach(function (line) {
      line = line.trim(); if (!line) return;
      if (line.indexOf("#EXTINF:") === 0) {
        var m = line.match(/^#EXTINF:(-?\d+(?:\.\d+)?),(.*)$/);
        pending = { duration: m ? clamp(m[1], 0, 86400) : 0, label: m ? str(m[2]) : "" };
      } else if (line[0] !== "#") {
        var meta = parseFilename(line.split(/[\\/]/).pop());
        var labelMeta = pending && pending.label ? parseFilename(pending.label + ".mp3") : null;
        entries.push({ fileName: str(line.split(/[\\/]/).pop()), title: labelMeta ? labelMeta.title : meta.title,
          artist: labelMeta ? (labelMeta.artist === "Unknown artist" ? "" : labelMeta.artist)
                            : (meta.artist === "Unknown artist" ? "" : meta.artist),
          duration: pending ? pending.duration : 0 });
        pending = null;
      }
    });
    return entries.slice(0, MAX_PER_PLAYLIST);
  }
  function playlistJson(playlist, tracksById) {
    return { app: "ARJO Music", kind: "playlist", version: 1, name: playlist.name,
      tracks: playlist.trackIds.map(function (id) { var t = tracksById[id]; return t ? { title: t.title, artist: t.artist, fileName: t.fileName, duration: t.duration } : null; }).filter(Boolean) };
  }
  function parsePlaylistJson(obj) {
    if (!obj || typeof obj !== "object" || obj.app !== "ARJO Music" || obj.kind !== "playlist") throw new Error("Not an ARJO Music playlist file.");
    return { name: str(obj.name, 120) || "Imported playlist",
      entries: (Array.isArray(obj.tracks) ? obj.tracks.slice(0, MAX_PER_PLAYLIST) : []).map(function (t) {
        return { title: str(t && t.title), artist: str(t && t.artist), fileName: str(t && t.fileName), duration: clamp(t && t.duration, 0, 86400) };
      }).filter(function (e) { return e.title || e.fileName; }) };
  }
  function matchEntries(entries, tracks) {
    /* Qualifying identity is required: title+artist, exact filename, or
       title+duration. Artist or duration alone never matches a wrong
       track; they only rank qualifying candidates. Unresolved ties are
       reported missing instead of silently picking a recording. */
    var list = (Array.isArray(tracks) ? tracks : []).filter(Boolean);
    var byTitleArtist = nullMap(), byFile = nullMap(), byTitle = nullMap();
    var norm = function (v) { return str(v).toLowerCase(); };
    list.forEach(function (t) {
      var ta = norm(t.title) + "|" + norm(t.artist);
      (byTitleArtist[ta] = byTitleArtist[ta] || []).push(t);
      if (t.fileName) (byFile[norm(t.fileName)] = byFile[norm(t.fileName)] || []).push(t);
      (byTitle[norm(t.title)] = byTitle[norm(t.title)] || []).push(t);
    });
    var ids = [], seenIds = nullMap(), missing = 0;
    (Array.isArray(entries) ? entries : []).forEach(function (e) {
      if (!e) return;
      var cand = nullMap(), candidates = [];
      var add = function (arr) {
        (arr || []).forEach(function (t) {
          if (!cand[t.id]) { cand[t.id] = 1; candidates.push(t); }
        });
      };
      if (e.title && e.artist) add(byTitleArtist[norm(e.title) + "|" + norm(e.artist)]);
      if (e.fileName) add(byFile[norm(e.fileName)]);
      if (e.title && e.duration) add(byTitle[norm(e.title)]);
      var best = null, bestScore = -1, tied = false;
      candidates.forEach(function (t) {
        var titleEq = e.title && norm(e.title) === norm(t.title);
        var artistEq = e.artist && norm(e.artist) === norm(t.artist);
        var fileEq = e.fileName && norm(e.fileName) === norm(t.fileName);
        var durEq = e.duration && t.duration && Math.abs(e.duration - t.duration) <= 2;
        if (!((titleEq && artistEq) || fileEq || (titleEq && durEq))) return;
        var score = (titleEq ? 4 : 0) + (artistEq ? 2 : 0) + (fileEq ? 3 : 0) + (durEq ? 1 : 0);
        if (score > bestScore) { bestScore = score; best = t; tied = false; }
        else if (score === bestScore) tied = true;
      });
      if (best && !tied && !seenIds[best.id]) { seenIds[best.id] = 1; ids.push(best.id); }
      else if (!(best && !tied && seenIds[best.id])) missing++; /* duplicate entry, not missing */
    });
    return { ids: ids, missing: missing };
  }

  /* Waveform peaks + loudness over mono PCM. JS reference; Rust/WASM twin. */
  function peaksJS(samples, buckets) {
    buckets = Math.max(1, Math.min(4096, Math.floor(buckets) || 1));
    var out = new Float32Array(buckets * 2), n = samples ? samples.length : 0;
    for (var b = 0; b < buckets; b++) {
      var start = Math.floor(b * n / buckets), end = Math.max(start + 1, Math.floor((b + 1) * n / buckets));
      var mn = Infinity, mx = -Infinity;
      for (var i = start; i < end && i < n; i++) { var v = samples[i]; if (!isFinite(v)) continue; if (v < mn) mn = v; if (v > mx) mx = v; }
      out[b * 2] = isFinite(mn) ? mn : 0; out[b * 2 + 1] = isFinite(mx) ? mx : 0;
    }
    return out;
  }
  function loudnessJS(samples) {
    /* Matches the Rust core: non-finite samples are skipped, silence is
       -120 dBFS (never -Infinity, which would poison badges and JSON). */
    var sum = 0, peak = 0, n = samples ? samples.length : 0;
    for (var i = 0; i < n; i++) {
      var v = samples[i]; if (!isFinite(v)) continue;
      sum += v * v; var a = Math.abs(v); if (a > peak) peak = a;
    }
    var rms = n ? Math.sqrt(sum / n) : 0;
    return { rms: rms, peak: peak, rmsDb: rms > 0 ? Math.max(-120, 20 * Math.log10(rms)) : -120,
      peakDb: peak > 0 ? Math.max(-120, 20 * Math.log10(peak)) : -120,
      crestDb: (rms > 0 && peak > 0) ? 20 * Math.log10(peak / rms) : 0 };
  }
  /* Original generated test melody as 16-bit PCM WAV bytes (no copyrighted audio). */
  function encodeWav(samples, sampleRate) {
    sampleRate = Math.round(clamp(sampleRate, 8000, 192000)) || 44100;
    var n = samples ? samples.length : 0, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    function ws(off, s) { for (var i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); }
    ws(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); ws(8, "WAVEfmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, sampleRate, true); v.setUint32(28, sampleRate * 2, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); ws(36, "data");
    v.setUint32(40, n * 2, true);
    for (var i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round((isFinite(samples[i]) ? clamp(samples[i], -1, 1) : 0) * 32767), true);
    return new Uint8Array(buf);
  }
  function testToneSamples(seconds, sampleRate) {
    seconds = clamp(seconds || 8, 1, 30); sampleRate = sampleRate || 44100;
    var notes = [261.63, 329.63, 392.0, 523.25, 392.0, 329.63, 293.66, 261.63];
    var n = Math.floor(seconds * sampleRate), out = new Float32Array(n), per = n / notes.length;
    for (var i = 0; i < n; i++) {
      var idx = Math.min(notes.length - 1, Math.floor(i / per)), t = i / sampleRate;
      var local = (i - idx * per) / per, env = Math.min(1, local * 12) * Math.min(1, (1 - local) * 4 + 0.15);
      out[i] = env * 0.42 * (Math.sin(2 * Math.PI * notes[idx] * t) + 0.35 * Math.sin(4 * Math.PI * notes[idx] * t) + 0.12 * Math.sin(6 * Math.PI * notes[idx] * t));
    }
    return out;
  }
  function sleepRemainingMs(deadline, now) { return Math.max(0, (deadline || 0) - (now || Date.now())); }
  /* Fast WAV duration from the RIFF header (bounded chunk walk), so importing
     many WAV files does not serialize on media-element metadata probes.
     Returns 0 when the header is not a consistent PCM/float WAV. */
  function wavDuration(buf, fileSize) {
    try {
      var b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
      if (b.length < 44) return 0;
      var tag = function (o) { return String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]); };
      if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return 0;
      var u32 = function (o) { return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0; };
      var byteRate = 0, pos = 12, chunks = 0;
      while (pos + 8 <= b.length && chunks++ < 64) {
        var id = tag(pos), size = u32(pos + 4);
        if (id === "fmt " && size >= 16 && pos + 8 + 16 <= b.length) {
          var channels = b[pos + 10] | (b[pos + 11] << 8);
          var sampleRate = u32(pos + 12);
          var blockAlign = b[pos + 20] | (b[pos + 21] << 8);
          var bits = b[pos + 22] | (b[pos + 23] << 8);
          byteRate = u32(pos + 16);
          /* Hostile byteRate must not falsify duration: it has to agree
             with sampleRate * blockAlign (and channels/bits). */
          if (!channels || channels > 64 || !sampleRate || sampleRate > 768000 ||
              !blockAlign || byteRate !== sampleRate * blockAlign ||
              (bits && blockAlign !== channels * Math.ceil(bits / 8))) return 0;
        } else if (id === "data") {
          if (!byteRate) return 0;
          var avail = Math.max(0, (Number(fileSize) || b.length) - (pos + 8));
          var dataBytes = size === 0xFFFFFFFF ? avail : Math.min(size, avail);
          var dur = dataBytes / byteRate;
          return isFinite(dur) && dur > 0 && dur <= 86400 ? dur : 0;
        }
        if (size > 0x7FFFFFFF) return 0;
        pos += 8 + size + (size % 2);
      }
      return 0;
    } catch (e) { return 0; }
  }

  return { MAX_TRACKS: MAX_TRACKS, MAX_PLAYLISTS: MAX_PLAYLISTS, MAX_PER_PLAYLIST: MAX_PER_PLAYLIST, EQ_FREQS: EQ_FREQS, EQ_PRESETS: EQ_PRESETS, SPEEDS: SPEEDS,
    clamp: clamp, str: str, normalizeDigits: normalizeDigits, fmtTime: fmtTime, fmtBytes: fmtBytes,
    fmtNum: fmtNum, uid: uid, isSafeKey: isSafeKey, parseFilename: parseFilename, parseId3: parseId3,
    sanitizeTrack: sanitizeTrack, sanitizePlaylist: sanitizePlaylist, sanitizeSettings: sanitizeSettings,
    sanitizeBackup: sanitizeBackup, makeBackup: makeBackup, searchTracks: searchTracks,
    sortTracks: sortTracks, shuffledOrder: shuffledOrder, nextPosition: nextPosition,
    queueInsert: queueInsert, dedupeKey: dedupeKey, fingerprintBytes: fingerprintBytes,
    fingerprintSamples: fingerprintSamples, utf8ByteLength: utf8ByteLength, statsSummary: statsSummary,
    toM3u: toM3u, parseM3u: parseM3u, playlistJson: playlistJson, parsePlaylistJson: parsePlaylistJson,
    matchEntries: matchEntries, peaksJS: peaksJS, loudnessJS: loudnessJS,
    encodeWav: encodeWav, testToneSamples: testToneSamples, sleepRemainingMs: sleepRemainingMs,
    wavDuration: wavDuration };
});
