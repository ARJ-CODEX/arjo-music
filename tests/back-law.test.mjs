import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (n) => fs.readFileSync(path.join(root, n), "utf8");
const java = fs.readdirSync(path.join(root, "android/src"), { recursive: true })
  .filter((n) => String(n).endsWith("MainActivity.java"))
  .map((n) => read(path.join("android/src", String(n)))).join("\n");

test("back law: root Stay/Exit, dirty Discard/Keep editing", () => {
  const app = read("app.js");
  assert.ok(app.includes("window.__arjBack"), "page back handler");
  assert.ok(app.includes("window.__arjRootExit"), "root exit handler");
  assert.ok(app.includes('"Stay"') && app.includes('"Exit"'), "Stay/Exit options");
  assert.ok(app.includes('"Keep editing"') && app.includes('"Discard"'), "dirty options");
  assert.ok(app.includes("arj-back-dialog"), "branded dialog");
  assert.ok(java.includes("__arjBack"), "shell asks page before history");
  assert.ok(java.includes("showExitDialog"), "native fallback never exits silently");
  assert.ok(java.includes("exitApp"), "exit only via bridge after choice");
  assert.ok(!/if \(web != null && web\.canGoBack\(\)\) web\.goBack\(\);\s*else finish\(\);/.test(java),
    "no silent root finish");
  assert.ok(read("GUIDE.md").includes("## Back button"), "guide documents Back");
  assert.ok(read("guide.js").includes("Back button"), "in-app guide documents Back");
  assert.ok(read("docs/LESSONS.md").includes("Back law"), "lesson recorded");
});
