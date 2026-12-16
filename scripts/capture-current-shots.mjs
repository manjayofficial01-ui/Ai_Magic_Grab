// Regenerate the v1.10.1 README screenshots from the current static frontend.
// Usage: backend on :8000 + serve frontend/out on :3005, then
//   BASE_URL=http://127.0.0.1:3005 node scripts/capture-current-shots.mjs
// Every capture is the application viewport only (Playwright page.screenshot),
// so no browser title bar, tabs, toolbar, address bar or bookmarks appear.
// Capture current v1.10.1 application screenshots: viewport pixels only,
// no browser chrome, no local-font panel, no placeholder text layers.
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const SAMPLE = fileURLToPath(new URL("./capture-sample.png", import.meta.url));
const OUT = fileURLToPath(new URL("../docs/screenshots", import.meta.url));
const W = 1440;
const H = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.addInitScript(() => {
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
});
await page.goto(BASE, { waitUntil: "networkidle" });
await sleep(2500);

const readProject = () =>
  page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("layercraft-projects", 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains("projects")) return null;
    const rows = await new Promise((res, rej) => {
      const r = db.transaction("projects", "readonly").objectStore("projects").getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return rows.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0]?.project ?? null;
  });
const waitFor = async (label, predicate, timeout = 180000) => {
  const t0 = Date.now();
  const check = new Function("p", `return (${predicate})(p)`);
  while (Date.now() - t0 < timeout) {
    const p = await readProject();
    try {
      if (p && check(p)) return p;
    } catch {}
    await sleep(400);
  }
  throw new Error(`timeout waiting for ${label}`);
};
const shot = async (name) => {
  await page.mouse.move(W - 40, H - 40);
  for (const b of await page.locator('[aria-label="Dismiss error"], [aria-label="Dismiss notification"]').all()) {
    await b.click({ force: true }).catch(() => {});
  }
  await sleep(900);
  await page.screenshot({ path: path.join(OUT, name + ".png") });
  console.log("SHOT", name);
};
const btn = (aria) => page.getByRole("button", { name: aria, exact: true }).first();

// 01 — blank workspace (no local-font panel in current app)
await shot("01-workspace");

// 02 — sample image loaded
await page.locator("#blank-canvas-image-input").setInputFiles(SAMPLE);
await waitFor("upload", "p => p.width === 960 && p.height === 640", 60000);
await sleep(2500);
await shot("02-editor");

// Stage-to-image mapping for the 960x640 sample.
const stage = await page.locator(".konvajs-content").first().boundingBox();
const scale = Math.max(0.05, Math.min((stage.width - 64) / 960, (stage.height - 64) / 640, 2.2));
const ox = (stage.width - 960 * scale) / 2;
const oy = (stage.height - 640 * scale) / 2;
const pt = (x, y) => ({ x: stage.x + ox + x * scale, y: stage.y + oy + y * scale });
const drag = async (x0, y0, x1, y1) => {
  const a = pt(x0, y0);
  const b = pt(x1, y1);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 8 });
  await page.mouse.move(b.x, b.y, { steps: 8 });
  await page.mouse.up();
};

// 03 — Grab Text reads real words from a dragged box.
await btn("Grab text in a box").click();
await sleep(300);
await drag(70, 48, 470, 110);
const grabbed = await waitFor("grab text", "p => p.status === 'ready' && p.texts.length >= 1", 180000);
console.log("grabbed layers:", grabbed.texts.map((t) => t.text));
await shot("03-grab-text");

// 04 — text layer inspector with the recognised text (not a placeholder).
const textRow = page.getByText(/^Text: /).first();
if (await textRow.count()) await textRow.click().catch(() => {});
await sleep(700);
await shot("04-text-inspector");

// 05 — Extract all objects and text.
await btn("Extract all objects and text").click();
await sleep(1000);
if (await btn("Replace layers").count()) await btn("Replace layers").click().catch(() => {});
const extracted = await waitFor("extract all", "p => p.status === 'ready' && p.objects.length >= 2 && p.texts.length >= 1", 240000);
console.log("extracted layers:", extracted.objects.length, "objects,", extracted.texts.map((t) => t.text));
const objectRow = page.getByText("Sports Ball", { exact: false }).last();
if (await objectRow.count()) await objectRow.click().catch(() => {});
await shot("05-extract-all");

// 06 — Grab Object preview bar.
await page.keyboard.press("Escape");
await btn("Grab object").click();
const sphere = pt(252, 355);
await page.mouse.click(sphere.x, sphere.y);
for (let i = 0; i < 60; i++) {
  if (await page.getByText(/Is this the object you want/i).count()) break;
  await sleep(1000);
}
await sleep(800);
await shot("06-grab-object");

// 07 — command palette
await page.keyboard.press("Escape");
await page.keyboard.press("Control+k");
await sleep(1000);
await shot("07-command-palette");

// 08 — pre-flight inspector
await page.keyboard.press("Escape");
await btn("Pre-flight check").click();
await sleep(1200);
await shot("08-preflight");

// 09 — export format menu
await page.keyboard.press("Escape");
const exportBtn = btn("Choose export format");
if (await exportBtn.count()) {
  await exportBtn.click();
  await sleep(800);
} else {
  await page.getByRole("button", { name: /Export PNG/ }).first().click();
  await sleep(800);
}
await shot("09-export");

// 10 — shortcuts and help
await page.keyboard.press("Escape");
await btn("Shortcuts and help").click();
await sleep(1200);
await shot("10-shortcuts");

console.log("ERRORS", JSON.stringify(errors));
await browser.close();
process.exit(errors.length ? 1 : 0);
