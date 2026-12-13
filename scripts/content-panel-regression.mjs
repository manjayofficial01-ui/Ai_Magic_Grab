// Regression harness for the content-aware panel properties integrated on
// 2026-12-13. Seeds text + shape layers, drives the new controls and asserts the
// document/store value changed. Run with a dev server:
//   BASE_URL=http://127.0.0.1:3000 node scripts/content-panel-regression.mjs
import { createRequire } from "node:module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const pixel = "data:image/svg+xml;base64," + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#1c2230"/></svg>`
).toString("base64");
const text = {
  id: "t1", type: "text", name: "Headline", text: "PANEL TEST", x: 40, y: 40, width: 300, height: 80,
  polygon: [], rotation: 0, fontSize: 32, fontFamily: "Inter", fontWeight: 400, fontStyle: "normal",
  fill: "#ffffff", align: "left", lineHeight: 1.2, letterSpacing: 0, opacity: 1, visible: true,
  locked: false, maskUrl: "", confidence: 1, matchedFonts: [], warp: null,
};
const shape = {
  id: "o1", type: "object", name: "Rectangle", imageUrl: pixel, maskUrl: "", x: 300, y: 200,
  width: 160, height: 120, originalBbox: { x: 0, y: 0, width: 640, height: 420 }, rotation: 0,
  scaleX: 1, scaleY: 1, opacity: 1, visible: true, locked: false, confidence: 1, tint: null,
  tintStrength: 0, sourcePrompt: "new_layer", shape: {
    kind: "rectangle", fill: "#6366F1", stroke: "#312E81", strokeWidth: 2, cornerRadius: 8,
    sides: 5, dash: [],
  }, origin: "shape",
};
const project = {
  id: "panel-test", version: 1, name: "Panel test", width: 640, height: 420, originalImageUrl: pixel,
  background: { id: "bg", type: "background", name: "Background", imageUrl: pixel, cleanPlateUrl: null,
    combinedMaskUrl: null, plateRevision: 0, erasedMaskUrls: [], visible: true, opacity: 1 },
  objects: [shape], texts: [text], layerOrder: ["o1", "t1"], status: "ready", activeJobId: null,
  errorMessage: null, dilationRadius: 10, inpaintMode: "telea", hotspots: [], scopedEdits: [],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript((p) => {
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
  localStorage.setItem("layercraft.project.v1", JSON.stringify(p));
}, project);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1000);

const doc = () => page.evaluate(async () => {
  const db = await new Promise((res, rej) => {
    const r = indexedDB.open("layercraft-projects", 1);
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  const rows = await new Promise((res, rej) => {
    const r = db.transaction("projects", "readonly").objectStore("projects").getAll();
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
  db.close();
  return rows[0]?.project ?? null;
});
const selectRow = async (name) => {
  await page.locator('[role="listitem"]').filter({ hasText: name }).first().click();
  await page.waitForTimeout(250);
};
const results = {};
const check = (key, ok, detail) => { results[key] = { pass: !!ok, detail }; };

// ---- TEXT ----
await selectRow("PANEL TEST");
check("text_sections", await page.getByRole("heading", { name: "Character" }).count() === 1 &&
  await page.getByRole("heading", { name: "Paragraph" }).count() === 1 &&
  await page.getByRole("heading", { name: "Transform" }).count() === 1);
const before = await doc();
await page.getByRole("button", { name: "Bold", exact: true }).click();
await page.waitForTimeout(700);
check("text_bold", (await doc()).texts[0].fontWeight >= 600, (await doc()).texts[0].fontWeight);
await page.getByRole("button", { name: "Italic" }).click();
await page.waitForTimeout(700);
check("text_italic", (await doc()).texts[0].fontStyle === "italic", (await doc()).texts[0].fontStyle);
const sizeInput = page.getByRole("spinbutton", { name: "Font size" });
const oldSize = Number(await sizeInput.inputValue());
await page.getByRole("button", { name: "Increase font size" }).click();
await page.waitForTimeout(700);
check("text_size_stepper", Number(await sizeInput.inputValue()) === oldSize + 1, `${oldSize} -> ${await sizeInput.inputValue()}`);
await page.getByRole("button", { name: "Align right", exact: true }).click();
await page.waitForTimeout(700);
check("text_align", (await doc()).texts[0].align === "right", (await doc()).texts[0].align);
const wField = page.getByRole("spinbutton", { name: "W" });
await wField.fill("360");
await page.waitForTimeout(700);
check("text_width", (await doc()).texts[0].width === 360, (await doc()).texts[0].width);
await page.getByRole("button", { name: "Align left to canvas" }).click();
await page.waitForTimeout(700);
check("text_align_canvas", (await doc()).texts[0].x === 0, (await doc()).texts[0].x);
await page.getByRole("button", { name: "Lock layer" }).click();
await page.waitForTimeout(700);
check("text_lock", (await doc()).texts[0].locked === true, (await doc()).texts[0].locked);
await page.getByRole("button", { name: "Unlock layer" }).click();
await page.waitForTimeout(700);

// ---- OBJECT ----
await selectRow("Rectangle");
check("object_sections", await page.getByRole("heading", { name: "Transform" }).count() === 1 &&
  await page.getByRole("heading", { name: "Appearance" }).count() === 1);
await page.getByRole("button", { name: "Flip horizontal" }).click();
await page.waitForTimeout(700);
check("object_flip_h", (await doc()).objects[0].scaleX === -1, (await doc()).objects[0].scaleX);
await page.getByRole("button", { name: "Flip vertical" }).click();
await page.waitForTimeout(700);
check("object_flip_v", (await doc()).objects[0].scaleY === -1, (await doc()).objects[0].scaleY);
const blend = page.locator('aside select').filter({ has: page.locator('option[value="multiply"]') }).first();
await blend.selectOption("multiply");
await page.waitForTimeout(700);
check("object_blend", (await doc()).objects[0].blendMode === "multiply", (await doc()).objects[0].blendMode);
await page.getByRole("button", { name: "Link width and height" }).click();
check("object_link_aspect", await page.getByRole("button", { name: "Unlink width and height" }).count() === 1);
await page.getByRole("button", { name: "Bring to front" }).click();
await page.waitForTimeout(700);
check("object_order", (await doc()).layerOrder.at(-1) === "o1", (await doc()).layerOrder);
await page.getByRole("button", { name: "Hide layer" }).click();
await page.waitForTimeout(700);
check("object_hide", (await doc()).objects[0].visible === false, (await doc()).objects[0].visible);
await page.getByRole("button", { name: "Show layer" }).click();
await page.waitForTimeout(700);

// focus ring + small text regression
const small = await page.evaluate(() => {
  const out = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent?.trim(); if (!t) continue;
    const p = n.parentElement; if (!p || !p.offsetParent) continue;
    if (parseFloat(getComputedStyle(p).fontSize) < 11) out.push(t.slice(0, 30));
  }
  return out;
});
check("no_sub_11px_text", small.length === 0, small);
check("no_errors", errors.length === 0, errors);

const pass = Object.values(results).every((r) => r.pass);
console.log(JSON.stringify({ pass, results, beforeX: before.texts[0].x }, null, 2));
await browser.close();
process.exit(pass ? 0 : 1);
