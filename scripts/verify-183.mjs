// Temporary verification for v1.8.3 fixes.
import { createRequire } from "node:module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

await page.addInitScript(() => {
  if (sessionStorage.getItem("verify183")) return;
  sessionStorage.setItem("verify183", "1");
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
});
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".konvajs-content", { timeout: 30000 });
await page.waitForTimeout(1000);

const storedProject = () =>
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
    return rows[0]?.project ?? null;
  });

const results = {};
const check = (key, value) => { results[key] = value; };

// Scrollbar + both align groups.
check("scrollbar", await page.evaluate(() => {
  const el = document.querySelector(".amg-panel-scroll");
  return el ? { hasClass: true, overflow: getComputedStyle(el).overflowY } : { hasClass: false };
}));
const canvasBox = await page.locator(".konvajs-content").boundingBox();
const fitScale = Math.max(0.05, Math.min((canvasBox.width - 64) / 1280, (canvasBox.height - 64) / 800, 2.2));
const originX = (canvasBox.width - 1280 * fitScale) / 2;
const originY = (canvasBox.height - 800 * fitScale) / 2;
const toScreen = (ix, iy) => ({
  x: canvasBox.x + originX + ix * fitScale,
  y: canvasBox.y + originY + iy * fitScale,
});
const drawShape = async (ix, iy) => {
  await page.locator('button[title="Shape — Rectangle"]').click();
  await page.waitForTimeout(180);
  const p = toScreen(ix, iy);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(350);
};

await drawShape(180, 140);
await drawShape(700, 400);
let proj = await storedProject();
const shapes = (proj?.objects ?? []).filter((o) => o.shape?.kind === "rectangle");
check("shapesCreated", shapes.length);

// Select both on canvas with shift-click.
await page.getByRole("button", { name: "Select", exact: true }).click();
const center = (o) => ({ x: o.x + (o.width * (o.scaleX || 1)) / 2, y: o.y + (o.height * (o.scaleY || 1)) / 2 });
for (const [i, shape] of shapes.entries()) {
  const p = toScreen(center(shape).x, center(shape).y);
  if (i > 0) await page.keyboard.down("Shift");
  await page.mouse.click(p.x, p.y);
  if (i > 0) await page.keyboard.up("Shift");
  await page.waitForTimeout(200);
}
// Merge through the Layers panel.
const mergeButton = page.getByRole("button", { name: "Merge", exact: true });
check("mergeButtonVisible", await mergeButton.isVisible());
await mergeButton.click();
await page.waitForTimeout(600);
proj = await storedProject();
check("afterMerge", {
  objects: proj?.objects?.length ?? 0,
  merged: (proj?.objects ?? []).filter((o) => o.name === "Merged Shapes").length,
  hasImage: (proj?.objects ?? []).some((o) => o.name === "Merged Shapes" && o.imageUrl.startsWith("data:image/png")),
});

// Fill/stroke swap on a fresh shape.
await drawShape(300, 600);
proj = await storedProject();
const fresh = (proj?.objects ?? []).find((o) => o.shape?.kind === "rectangle" && o.name !== "Merged Shapes");
if (fresh) {
  const p = toScreen(center(fresh).x, center(fresh).y);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(200);
}
check("alignGroups", await page.evaluate(() => {
  const text = document.body.innerText.toLowerCase();
  return {
    selection: text.includes("align to selection"),
    canvas: text.includes("align to canvas"),
    hint: text.includes("select 2+ layers"),
  };
}));
await page.click('button[aria-label="Color Wheel plugin"]');
await page.waitForSelector("#colorwheel-title");
await page.locator('input[aria-label="Hex value"]').fill("12B886");
await page.locator('input[aria-label="Hex value"]').press("Enter");
await page.click('button[aria-label^="Apply target:"]');
await page.locator('button[title^="Apply stroke colour"]').click();
await page.waitForTimeout(500);
proj = await storedProject();
check("strokeApply", {
  targetLabel: await page.locator('button[aria-label^="Apply target:"]').getAttribute("aria-label"),
  stroke: (proj?.objects ?? []).find((o) => o.id === fresh?.id)?.shape?.stroke ?? null,
  fill: (proj?.objects ?? []).find((o) => o.id === fresh?.id)?.shape?.fill ?? null,
});

check("errors", errors);
console.log(JSON.stringify(results, null, 2));
await browser.close();
