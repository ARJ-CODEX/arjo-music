// Final release assembly (run only at final pack stage): copies Linux
// AppImage/deb from dist/ into release/, requires the signed APK and
// RELEASE_NOTES.md, regenerates SHA256SUMS for all four assets and
// verifies them. Fails without writing sums if any asset is missing.
import {copyFileSync, existsSync, readFileSync, writeFileSync} from "node:fs";
import {createHash} from "node:crypto";
import {join} from "node:path";
const root = process.argv[2] || new URL("..", import.meta.url).pathname;
const version = JSON.parse(readFileSync(join(root,"package.json"),"utf8")).version;
const linux = [`ARJO-Music-${version}-linux-x86_64.AppImage`,`ARJO-Music-${version}-linux-amd64.deb`];
const names = [`ARJO-Music-${version}-android.apk`,...linux,"RELEASE_NOTES.md"];
for (const n of linux) {
  const src = join(root,"dist",n);
  if (!existsSync(src)) { console.error(`missing dist/${n}`); process.exit(1); }
}
for (const n of [names[0],"RELEASE_NOTES.md"])
  if (!existsSync(join(root,"release",n))) { console.error(`missing release/${n}`); process.exit(1); }
for (const n of linux) copyFileSync(join(root,"dist",n), join(root,"release",n));
const sha = f => createHash("sha256").update(readFileSync(f)).digest("hex");
const sums = names.map(n=>`${sha(join(root,"release",n))}  ${n}`).join("\n")+"\n";
writeFileSync(join(root,"release","SHA256SUMS"), sums);
for (const line of sums.trim().split("\n")) {
  const [h,n]=line.split("  ");
  if (sha(join(root,"release",n))!==h) { console.error(`verify failed ${n}`); process.exit(1); }
}
console.log(`assembled ${version}: ${names.join(", ")} + SHA256SUMS verified`);
