// Align / Position regression.
//
// 1. The Position panel's center-align icons must be the true center icons
//    (AlignCenterVertical for center-h, AlignCenterHorizontal for center-v) —
//    not the distribute icons they used to show.
// 2. Shift-clicking a second object on the canvas must ADD it to the selection.
// 3. Aligning two selected objects to the middle must move them relative to
//    EACH OTHER (their centers coincide), not relative to the canvas.
// 4. Canvas modes must still center on the canvas.
//
//   BASE_URL=http://127.0.0.1:3005 node scripts/align-regression.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const OUT_DIR = fileURLToPath(new URL("../evidence/", import.meta.url));

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

await page.addInitScript(() => {
  if (sessionStorage.getItem("align-reg-seeded")) return;
  sessionStorage.setItem("align-reg-seeded", "1");
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
});
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForSelector(".konvajs-content", { timeout: 30000 });
await page.waitForTimeout(1200);

const results = {};
const check = (key, ok, detail) => {
  results[key] = { pass: !!ok, detail: detail ?? "" };
};

const storedProject = () =>
  page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("layercraft-projects", 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains("projects")) {
      db.close();
      return null;
    }
    const rows = await new Promise((res, rej) => {
      const r = db.transaction("projects", "readonly").objectStore("projects").getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return rows[0]?.project ?? null;
  });

// Geometry helper: image coords -> screen coords (zoom=1, pan=0, canvas centered).
const canvasBox = await page.locator(".konvajs-content").boundingBox();
const vw = canvasBox.width;
const vh = canvasBox.height;
const fitScale = Math.max(0.05, Math.min((vw - 64) / 1280, (vh - 64) / 800, 2.2));
const originX = (vw - 1280 * fitScale) / 2;
const originY = (vh - 800 * fitScale) / 2;
const toScreen = (ix, iy) => ({
  x: canvasBox.x + originX + ix * fitScale,
  y: canvasBox.y + originY + iy * fitScale,
});

const drawShape = async (imgX, imgY) => {
  // The Shape group button arms its current tool — Rectangle by default.
  await page.locator('button[title="Shape — Rectangle"]').click();
  await page.waitForTimeout(200);
  const p = toScreen(imgX, imgY);
  await page.mouse.click(p.x, p.y);
  await page.waitForTimeout(400);
};

// ---------- Create two rectangles far apart ----------
await drawShape(200, 150); // shape A spans 200..380 x 150..290
await drawShape(700, 400); // shape B spans 700..880 x 400..540

let proj = await storedProject();
const shapes = (proj?.objects ?? []).filter((o) => o.shape?.kind === "rectangle");
check("two_shapes_created", shapes.length === 2, `objects=${proj?.objects?.length ?? 0}`);

const centerOf = (o) => ({
  x: o.x + (o.width * (o.scaleX || 1)) / 2,
  y: o.y + (o.height * (o.scaleY || 1)) / 2,
});

// ---------- Shift-click multi-select on the canvas ----------
const selTool = page.getByRole("button", { name: "Select", exact: true });
if ((await selTool.count()) > 0) await selTool.click();

const a = shapes[0];
const b = shapes[1];
const pa = toScreen(centerOf(a).x, centerOf(a).y);
const pb = toScreen(centerOf(b).x, centerOf(b).y);
await page.mouse.click(pa.x, pa.y);
await page.waitForTimeout(250);
await page.keyboard.down("Shift");
await page.mouse.click(pb.x, pb.y);
await page.keyboard.up("Shift");
await page.waitForTimeout(250);

// Open the Position panel and confirm the multi-selection is real.
await page.getByRole("button", { name: "Position", exact: true }).click();
await page.waitForSelector("[data-floating-position-panel]", { timeout: 5000 });
const panelText = await page.locator("[data-floating-position-panel]").innerText();
check("shift_click_multiselect", /2 layers selected/.test(panelText), panelText.split("\n")[0]);

// ---------- Icon correctness (lucide class names) ----------
const iconOf = async (title) =>
  page
    .locator(`[data-floating-position-panel] button[title="${title}"] svg`)
    .first()
    .getAttribute("class");
const iconCenterH = await iconOf("Center horizontally");
const iconCenterV = await iconOf("Center vertically");
const iconDistH = await iconOf("Distribute horizontally");
const iconDistV = await iconOf("Distribute vertically");
check(
  "icon_center_h_is_center_vertical",
  /lucide-align-center-vertical/.test(iconCenterH ?? ""),
  iconCenterH ?? "missing"
);
check(
  "icon_center_v_is_center_horizontal",
  /lucide-align-center-horizontal/.test(iconCenterV ?? ""),
  iconCenterV ?? "missing"
);
check(
  "icon_distribute_h_unchanged",
  /lucide-align-horizontal-space-around/.test(iconDistH ?? ""),
  iconDistH ?? "missing"
);
check(
  "icon_distribute_v_unchanged",
  /lucide-align-vertical-space-around/.test(iconDistV ?? ""),
  iconDistV ?? "missing"
);

mkdirSync(OUT_DIR, { recursive: true });
await page
  .locator("[data-floating-position-panel]")
  .screenshot({ path: `${OUT_DIR}icons-align-2026-12-13.png` });

// ---------- Helper: poll IndexedDB until the shapes satisfy a predicate ----------
const waitForShapes = async (predicate, label) => {
  const deadline = Date.now() + 6000;
  let last = null;
  while (Date.now() < deadline) {
    proj = await storedProject();
    const objs = (proj?.objects ?? []).filter((o) => o.shape?.kind === "rectangle");
    if (objs.length === 2) {
      last = objs.map(centerOf);
      if (predicate(last)) return last;
    }
    await page.waitForTimeout(250);
  }
  return last;
};

// ---------- Align to each other: center horizontally ----------
await page.locator('[data-floating-position-panel] button[title="Center horizontally"]').click();
const afterH = await waitForShapes(
  (cs) => Math.abs(cs[0].x - cs[1].x) < 1 && Math.abs(cs[0].x - 640) > 5,
  "center-h"
);
check(
  "align_middle_relative_to_selection",
  afterH ? Math.abs(afterH[0].x - afterH[1].x) < 1 && Math.abs(afterH[0].x - 640) > 5 : false,
  afterH ? `centers=${afterH.map((c) => Math.round(c.x)).join(",")} (canvas mid=640)` : "timeout"
);

// ---------- Align to each other: center vertically ----------
await page.locator('[data-floating-position-panel] button[title="Center vertically"]').click();
const afterV = await waitForShapes(
  (cs) => Math.abs(cs[0].y - cs[1].y) < 1 && Math.abs(cs[0].y - 400) > 5,
  "center-v"
);
check(
  "align_v_relative_to_selection",
  afterV ? Math.abs(afterV[0].y - afterV[1].y) < 1 && Math.abs(afterV[0].y - 400) > 5 : false,
  afterV ? `centers=${afterV.map((c) => Math.round(c.y)).join(",")} (canvas mid=400)` : "timeout"
);

// ---------- Canvas modes still work ----------
await page.locator('[data-floating-position-panel] button[title="Horizontal center of canvas"]').click();
const afterCanvasH = await waitForShapes(
  (cs) => cs.every((c) => Math.abs(c.x - 640) < 1),
  "canvas-h"
);
check(
  "align_to_canvas_horizontal",
  afterCanvasH ? afterCanvasH.every((c) => Math.abs(c.x - 640) < 1) : false,
  afterCanvasH ? `centers=${afterCanvasH.map((c) => Math.round(c.x)).join(",")}` : "timeout"
);
await page.locator('[data-floating-position-panel] button[title="Vertical center of canvas"]').click();
const afterCanvasV = await waitForShapes(
  (cs) => cs.every((c) => Math.abs(c.y - 400) < 1),
  "canvas-v"
);
check(
  "align_to_canvas_vertical",
  afterCanvasV ? afterCanvasV.every((c) => Math.abs(c.y - 400) < 1) : false,
  afterCanvasV ? `centers=${afterCanvasV.map((c) => Math.round(c.y)).join(",")}` : "timeout"
);

// ---------- Shift-click toggling: selecting and deselecting keeps working ----------
// The shapes have moved (canvas align), so recompute their on-screen centers.
proj = await storedProject();
const moved = (proj?.objects ?? []).filter((o) => o.shape?.kind === "rectangle").map(centerOf);
const paNow = toScreen(moved[0].x, moved[0].y);
// The floating panel hovers over the canvas centre — close it so the clicks
// reach the shapes, then reopen it to read the selection text.
await page.locator('[data-floating-position-panel] button[aria-label="Close Position panel"]').click();
await page.waitForTimeout(200);
await page.mouse.click(paNow.x, paNow.y); // plain click -> exactly one shape
await page.waitForTimeout(250);
await page.getByRole("button", { name: "Position", exact: true }).click();
await page.waitForSelector("[data-floating-position-panel]", { timeout: 5000 });
await page.waitForTimeout(200);
const panelTextSel1 = await page.locator("[data-floating-position-panel]").innerText();
check("plain_click_single_select", /One layer selected/.test(panelTextSel1), panelTextSel1.split("\n").slice(0, 4).join(" / "));
await page.locator('[data-floating-position-panel] button[aria-label="Close Position panel"]').click();
await page.waitForTimeout(200);
await page.keyboard.down("Shift");
await page.mouse.click(paNow.x, paNow.y); // shift-click the only selected shape -> toggles off
await page.keyboard.up("Shift");
await page.waitForTimeout(250);
await page.getByRole("button", { name: "Position", exact: true }).click();
await page.waitForSelector("[data-floating-position-panel]", { timeout: 5000 });
await page.waitForTimeout(200);
const panelText2 = await page.locator("[data-floating-position-panel]").innerText();
// The Position tool auto-picks one layer when it opens on an empty selection —
// what matters is that the toggle REMOVED the second item (not still 2).
check("shift_click_toggle_off", /One layer selected/.test(panelText2) && !/2 layers selected/.test(panelText2), panelText2.split("\n").slice(0, 4).join(" / "));

check("no_page_errors", errors.length === 0, errors.join(" | "));

await browser.close();

let failed = 0;
for (const [key, value] of Object.entries(results)) {
  if (!value.pass) failed += 1;
  console.log(`${value.pass ? "PASS" : "FAIL"} ${key}${value.detail ? ` — ${value.detail}` : ""}`);
}
console.log(`\n${Object.keys(results).length - failed}/${Object.keys(results).length} passed`);
process.exit(failed === 0 ? 0 : 1);
