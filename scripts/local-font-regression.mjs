// Regression harness for local font import/persistence/removal from the DEFAULT
// right-hand panel. Run with a dev server up:
//   BASE_URL=http://127.0.0.1:3000 TEST_FONT=C:\Windows\Fonts\CascadiaCode.ttf \
//     node scripts/local-font-regression.mjs
import { createRequire } from "node:module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const FONT = process.env.TEST_FONT || "C:\\Windows\\Fonts\\CascadiaCode.ttf";
const FAMILY = "CascadiaCode";
const pixel =
  "data:image/svg+xml;base64," +
  Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#1c2230"/></svg>`).toString("base64");
const text = {
  id: "t1", type: "text", name: "Headline", text: "FONT TEST", x: 40, y: 40, width: 300,
  height: 80, polygon: [], rotation: 0, fontSize: 40, fontFamily: "Inter", fontWeight: 700,
  fontStyle: "normal", fill: "#fff", align: "left", lineHeight: 1.2, letterSpacing: 0,
  opacity: 1, visible: true, locked: false, maskUrl: "", confidence: 1, matchedFonts: [],
  warp: null,
};
const project = {
  id: "font-regression", version: 1, name: "Font regression", width: 640, height: 420,
  originalImageUrl: pixel,
  background: { id: "bg", type: "background", name: "Background", imageUrl: pixel,
    cleanPlateUrl: null, combinedMaskUrl: null, plateRevision: 0, erasedMaskUrls: [],
    visible: true, opacity: 1 },
  objects: [], texts: [text], layerOrder: ["t1"], status: "ready", activeJobId: null,
  errorMessage: null, dilationRadius: 10, inpaintMode: "telea", hotspots: [], scopedEdits: [],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript((p) => {
  if (!localStorage.getItem("layercraft.project.v1"))
    localStorage.setItem("layercraft.project.v1", JSON.stringify(p));
}, project);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1000);
const selectLayer = async () => {
  await page.locator('[role="listitem"]').filter({ hasText: "FONT TEST" }).first().click();
  await page.waitForTimeout(250);
};
const fontSelect = () =>
  page.evaluate(() => {
    const s = [...document.querySelectorAll("aside select")].find((e) =>
      [...e.options].some((o) => o.value === "Inter")
    );
    return { value: s?.value, options: s ? [...s.options].map((o) => o.value) : [] };
  });
await selectLayer();

const hasUpload = (await page.locator("#minimal-local-font-upload").count()) === 1;
await page.locator("#minimal-local-font-upload").setInputFiles(FONT);
await page.waitForTimeout(1200);
const afterImport = await fontSelect();

await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1100);
await selectLayer();
const afterReload = await fontSelect();

const remove = page.getByRole("button", { name: new RegExp(`Remove ${FAMILY}`) });
const hadRemove = (await remove.count()) === 1;
if (hadRemove) {
  await remove.click();
  await page.waitForTimeout(800);
}
const afterRemove = await page.evaluate((family) =>
  [...document.querySelectorAll("aside li")].some((e) => e.textContent.includes(family)), FAMILY);

const pass =
  hasUpload &&
  afterImport.options.includes(FAMILY) && afterImport.value === FAMILY &&
  afterReload.options.includes(FAMILY) &&
  hadRemove && afterRemove === false && errors.length === 0;
console.log(JSON.stringify({ pass, hasUpload, afterImport, afterReload, hadRemove, afterRemove, errors }, null, 2));
await browser.close();
process.exit(pass ? 0 : 1);
