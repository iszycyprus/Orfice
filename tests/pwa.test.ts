import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import manifest from "../src/app/manifest";

const rootDir = path.resolve(__dirname, "..", "..");

test("PWA manifest defines ORFFICE identity, standalone mode, and required icons", () => {
  const data = manifest();
  assert.equal(data.short_name, "ORFFICE");
  assert.equal(data.display, "standalone");
  assert.equal(data.start_url, "/app");
  assert.equal(data.scope, "/");
  assert.ok(Array.isArray(data.icons) && data.icons.length >= 3);

  const iconPaths = data.icons.map((icon: { src: string }) => icon.src);
  assert.ok(iconPaths.includes("/icons/icon-192.png"));
  assert.ok(iconPaths.includes("/icons/icon-512.png"));
  assert.ok(iconPaths.includes("/icons/icon-maskable-512.png"));

  for (const icon of data.icons) {
    const filePath = path.join(rootDir, "public", icon.src.replace(/^\//, ""));
    assert.ok(fs.existsSync(filePath), `Missing icon asset: ${filePath}`);
    assert.ok(fs.statSync(filePath).size > 0, `Empty icon asset: ${filePath}`);
  }
});

test("Service worker exists and excludes /api/ routes from caching", () => {
  const swPath = path.join(rootDir, "public", "sw.js");
  assert.ok(fs.existsSync(swPath), "public/sw.js must exist");
  const swSource = fs.readFileSync(swPath, "utf8");
  assert.match(swSource, /url\.pathname\.startsWith\("\/api\/"\)/);
  assert.match(swSource, /\/offline/);
  assert.match(swSource, /SKIP_WAITING/);
  assert.match(swSource, /addEventListener\("push"/);
  assert.match(swSource, /addEventListener\("notificationclick"/);
});
