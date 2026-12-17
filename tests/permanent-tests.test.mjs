/* Permanent regression tests (2026-12-17 MiniMax lessons audit, group B).
   Copyright (c) A.R.J. Evidence level E1 (static/unit) unless noted:
   CSP computed-style and overflow bounding-box checks were run in real
   Chromium (E2) during the audit; real-phone checks remain E4-pending.
   Locks in: no inline style attributes under style-src 'self' (they are
   silently dropped), maskable icon opaque full-bleed with artwork inside
   the 66/108 safe circle, root Back Stay/Exit + dirty guard presence,
   dex completeness incl. anonymous inner classes, round launcher icon,
   and adversarial core-input handling. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(root, f), "utf8");
const require = createRequire(import.meta.url);
const Core = require(path.join(root, "core.js"));

function pngPixels(file) {
  const buf = fs.readFileSync(file);
  assert.equal(buf.subarray(1, 4).toString(), "PNG");
  let off = 8, width = 0, height = 0, colorType = 0; const idat = [];
  while (off < buf.length) {
    const len = buf.readUInt32BE(off), type = buf.subarray(off + 4, off + 8).toString();
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === "IHDR") { width = data.readUInt32BE(0); height = data.readUInt32BE(4); colorType = data[9]; }
    if (type === "IDAT") idat.push(data);
    off += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  assert.ok(bpp, "unsupported PNG color type " + colorType);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp, out = Buffer.alloc(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const prev = y ? out.subarray((y - 1) * stride, y * stride) : Buffer.alloc(stride);
    const cur = out.subarray(y * stride, (y + 1) * stride);
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
      let v = row[x];
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      cur[x] = v & 255;
    }
  }
  return { width, height, bpp, data: out };
}

test("CSP: style-src 'self' without unsafe-inline, no inline style attributes", () => {
  const html = read("index.html");
  const csp = (html.match(/Content-Security-Policy" content="([^"]*)"/) || [])[1] || "";
  assert.match(csp, /style-src 'self'(;| |$)/, "style-src must be 'self': " + csp);
  assert.doesNotMatch(csp, /unsafe-inline/);
  for (const f of ["index.html", "app.js", "guide.js"]) {
    if (!fs.existsSync(path.join(root, f))) continue;
    assert.doesNotMatch(read(f), /style\s*=\s*"/, f + " has an inline style attribute (dropped under CSP)");
  }
});

test("maskable icon: 512x512, fully opaque full-bleed, no white", () => {
  const p = pngPixels(path.join(root, "icon-maskable-512.png"));
  assert.equal(p.width, 512); assert.equal(p.height, 512);
  let white = 0;
  for (let i = 0; i < p.data.length; i += p.bpp) {
    if (p.bpp === 4) assert.equal(p.data[i + 3], 255, "maskable must be opaque everywhere");
    if (p.data[i] > 240 && p.data[i + 1] > 240 && p.data[i + 2] > 240) white++;
  }
  assert.equal(white, 0, "no white/off-white in icon");
});

test("maskable artwork fits the 66/108 safe circle width", () => {
  const p = pngPixels(path.join(root, "icon-maskable-512.png"));
  const bg = [p.data[0], p.data[1], p.data[2]];
  let minX = 512, maxX = -1, minY = 512, maxY = -1;
  for (let y = 0; y < 512; y++) for (let x = 0; x < 512; x++) {
    const i = (y * 512 + x) * p.bpp;
    if (Math.abs(p.data[i] - bg[0]) + Math.abs(p.data[i + 1] - bg[1]) + Math.abs(p.data[i + 2] - bg[2]) > 24) {
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
  }
  const safe = Math.round(512 * 66 / 108);
  assert.ok(maxX - minX + 1 <= safe + 2, `artwork width ${maxX - minX + 1} > safe ${safe}`);
  assert.ok(maxY - minY + 1 <= safe + 2, `artwork height ${maxY - minY + 1} > safe ${safe}`);
});

test("back law: root Stay/Exit, dirty guard, no unref/spawn in app code", () => {
  const app = read("app.js");
  assert.match(app, /__arjBack/, "Android shell back hook present");
  assert.match(app, /"Stay"/); assert.match(app, /"Exit"/);
  assert.match(app, /dirty|unsaved/i, "dirty/unsaved guard present");
  assert.doesNotMatch(app + read("core.js"), /\.unref\(|child_process/);
});

function stagedApk() {
  const dirs = [path.join(root, "release"),
    path.join(root, "..", "native-releases-2026-12-16", path.basename(root))];
  for (const d of dirs) {
    if (!fs.existsSync(d)) continue;
    const apks = fs.readdirSync(d).filter((f) => f.endsWith(".apk")).sort();
    if (apks.length) return path.join(d, apks[apks.length - 1]);
  }
  return null;
}
function zipEntries(buf) {
  const out = new Map(); let off = buf.length - 22;
  while (off >= 0 && buf.readUInt32LE(off) !== 0x06054b50) off--;
  assert.ok(off >= 0, "zip EOCD");
  let cd = buf.readUInt32LE(off + 16); const n = buf.readUInt16LE(off + 10);
  for (let i = 0; i < n; i++) {
    const nameLen = buf.readUInt16LE(cd + 28), extraLen = buf.readUInt16LE(cd + 30),
      commentLen = buf.readUInt16LE(cd + 32), method = buf.readUInt16LE(cd + 10),
      compSize = buf.readUInt32LE(cd + 20), local = buf.readUInt32LE(cd + 42);
    const name = buf.subarray(cd + 46, cd + 46 + nameLen).toString();
    const lNameLen = buf.readUInt16LE(local + 26), lExtraLen = buf.readUInt16LE(local + 28);
    const start = local + 30 + lNameLen + lExtraLen;
    const comp = buf.subarray(start, start + compSize);
    out.set(name, method === 8 ? zlib.inflateRawSync(comp) : Buffer.from(comp));
    cd += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
function dexClasses(dex) {
  const u = (o) => dex.readUInt32LE(o);
  const strOff = u(0x3c), typeSize = u(0x40), typeOff = u(0x44),
    classSize = u(0x60), classOff = u(0x64);
  const str = (i) => { let p = u(strOff + 4 * i); while (dex[p] & 0x80) p++; p++;
    return dex.subarray(p, dex.indexOf(0, p)).toString(); };
  const types = Array.from({ length: typeSize }, (_, i) => str(u(typeOff + 4 * i)));
  return Array.from({ length: classSize }, (_, i) => types[u(classOff + 32 * i)]);
}

test("staged APK: dex completeness (inner classes), round icon, launcher inset", (t) => {
  const apk = stagedApk();
  if (!apk) { t.skip("no staged APK beside repo (E4/staging pending)"); return; }
  const entries = zipEntries(fs.readFileSync(apk));
  const dex = entries.get("classes.dex");
  assert.ok(dex, "classes.dex present");
  const classes = dexClasses(dex);
  assert.ok(classes.some((c) => c.endsWith("/MainActivity;")), classes.join(","));
  assert.ok(classes.some((c) => /MainActivity\$\d+;/.test(c)),
    "anonymous inner classes in dex: " + classes.join(","));
  const names = [...entries.keys()];
  assert.ok(names.some((n) => n.includes("ic_launcher_round")), "round launcher icon: " + names.join(","));
  const iconName = names.find((n) => /ic_launcher\.png$/.test(n));
  const tmp = path.join(root, "tests", ".tmp-icon.png");
  fs.writeFileSync(tmp, entries.get(iconName));
  try {
    const p = pngPixels(tmp);
    let minX = p.width, maxX = -1;
    for (let y = 0; y < p.height; y++) for (let x = 0; x < p.width; x++) {
      if (p.bpp === 4 && p.data[(y * p.width + x) * 4 + 3] > 8) {
        if (x < minX) minX = x; if (x > maxX) maxX = x;
      }
    }
    assert.ok(maxX - minX + 1 <= Math.round(p.width * 0.78),
      `launcher artwork ${maxX - minX + 1}/${p.width} exceeds ~75% inset`);
  } finally { fs.unlinkSync(tmp); }
});

test("core adversarial: M3U traversal, truncated ID3, backup marker", () => {
  const rows = Core.parseM3u("#EXTM3U\n../../etc/passwd\nhttp://evil.example/x.mp3\n");
  for (const r of rows) assert.doesNotMatch(r.fileName, /\/|\.\./);
  assert.deepEqual(Core.parseId3(new Uint8Array(0)), {});
  assert.throws(() => Core.sanitizeBackup({ app: "Nope", kind: "backup" }));
});
