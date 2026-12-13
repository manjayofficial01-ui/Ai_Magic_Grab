// Regression harness for the text-tool data-loss bug fixed on 2026-12-13.
//
// Starts from an empty project, creates a text layer with the Add text tool,
// types into the inline editor, clicks the canvas to commit, and asserts the
// typed string survives in the persisted project (IndexedDB) and the layer list.
//
// Run:  BASE_URL=http://127.0.0.1:3000 node scripts/text-tool-regression.mjs
import { createRequire } from "node:module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const TYPED = "MY TYPED HEADLINE";
const pixel =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#1c2230"/></svg>`
  ).toString("base64");
const emptyProject = {
  id: "text-regression", version: 1, name: "Text regression", width: 640, height: 420,
  originalImageUrl: pixel,
  background: { id: "bg", type: "background", name: "Background", imageUrl: pixel,
    cleanPlateUrl: null, combinedMaskUrl: null, plateRevision: 0, erasedMaskUrls: [],
    visible: true, opacity: 1 },
  objects: [], texts: [], layerOrder: [], status: "ready", activeJobId: null,
  errorMessage: null, dilationRadius: 10, inpaintMode: "telea", hotspots: [],
  scopedEdits: [], createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript((p) => {
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
  localStorage.setItem("layercraft.project.v1", JSON.stringify(p));
}, emptyProject);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1000);

const savedTexts = () =>
  page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("layercraft-projects", 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rows = await new Promise((res, rej) => {
      const r = db.transaction("projects", "readonly").objectStore("projects").getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return (rows[0]?.project.texts ?? []).map((t) => t.text);
  });

await page.getByRole("button", { name: "Add text" }).click();
const box = await page.locator("canvas").first().boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
await page.waitForTimeout(500);

const editor = page.locator('textarea[aria-label="Edit layer text"]');
const opened = (await editor.count()) === 1;
const seededValue = opened ? await editor.inputValue() : null;
if (opened) await editor.fill(TYPED);
await page.waitForTimeout(200);
await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.85);
await page.waitForTimeout(1200);
const texts = await savedTexts();
const rows = await page.evaluate(() =>
  [...document.querySelectorAll('[role="listitem"]')].map((r) => r.textContent.trim())
);

const pass =
  opened && seededValue === "Your text" && texts.length === 1 && texts[0] === TYPED &&
  rows.some((r) => r.includes(TYPED)) && errors.length === 0;
console.log(JSON.stringify({ pass, opened, seededValue, texts, rows, errors }, null, 2));
await browser.close();
process.exit(pass ? 0 : 1);
