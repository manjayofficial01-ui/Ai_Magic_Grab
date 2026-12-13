// Duplicate-control audit.
//
// Every property must have exactly one home on screen. This walks the states
// where two surfaces used to overlap (text tool + text layer, shape tool +
// shape layer, Position panel open) and asserts no visible control is rendered
// twice. It also drives the moved shape fill/stroke controls to prove they
// still work from the inspector.
//
//   BASE_URL=http://127.0.0.1:3005 node scripts/duplicate-controls-audit.mjs
import { createRequire } from "node:module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const pixel =
  "data:image/svg+xml;base64," +
  Buffer.from(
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
  id: "dedupe", version: 1, name: "Dedupe", width: 640, height: 420, originalImageUrl: pixel,
  background: { id: "bg", type: "background", name: "Background", imageUrl: pixel, cleanPlateUrl: null,
    combinedMaskUrl: null, plateRevision: 0, erasedMaskUrls: [], visible: true, opacity: 1 },
  objects: [shape], texts: [text], layerOrder: ["o1", "t1"], status: "ready", activeJobId: null,
  errorMessage: null, dilationRadius: 10, inpaintMode: "telea", hotspots: [], scopedEdits: [],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript((p) => {
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
  localStorage.setItem("layercraft.project.v1", JSON.stringify(p));
}, project);
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);

const doc = () =>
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
    return rows[0]?.project ?? null;
  });

const results = {};
const check = (key, ok, detail) => {
  results[key] = { pass: !!ok, detail };
};

const duplicates = () =>
  page.evaluate(() => {
    const counts = {};
    for (const el of Array.from(document.querySelectorAll("[aria-label]"))) {
      const label = el.getAttribute("aria-label");
      if (!label) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (getComputedStyle(el).visibility === "hidden") continue;
      counts[label] = (counts[label] ?? 0) + 1;
    }
    return Object.entries(counts)
      .filter(([, n]) => n > 1)
      .map(([label, n]) => `${label} x${n}`);
  });

const selectLayer = async (name) => {
  await page.locator('[role="listitem"]').filter({ hasText: name }).first().click();
  await page.waitForTimeout(350);
};

const stage = async (key) => {
  const dupes = await duplicates();
  check(key, dupes.length === 0, dupes);
};

// A — select tool, text layer
await selectLayer("PANEL TEST");
await stage("no_dupes_select_tool_text");

// B — text tool, text layer: the floating property bar used to duplicate the
// whole Character/Paragraph block here.
await page.getByRole("button", { name: "Add text" }).click();
await page.waitForTimeout(500);
await selectLayer("PANEL TEST");
await stage("no_dupes_text_tool_text_layer");
check(
  "text_tool_has_no_floating_bar",
  (await page.locator("[data-floating-shape-defaults]").count()) === 0 &&
    (await page.getByRole("toolbar", { name: "Text formatting" }).count()) === 0
);

// C — text tool with nothing selected: the hint that used to live in the
// floating bar is now the inspector's empty state. Checked on a project with no
// layers, because any selection replaces the hint with that layer's controls.
const emptyPage = await ctx.newPage();
await emptyPage.addInitScript((p) => {
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
  localStorage.setItem("layercraft.project.v1", JSON.stringify(p));
}, { ...project, objects: [], texts: [], layerOrder: [] });
await emptyPage.goto(BASE, { waitUntil: "networkidle" });
await emptyPage.waitForTimeout(1000);
await emptyPage.getByRole("button", { name: "Add text" }).click();
await emptyPage.waitForTimeout(500);
const hint = await emptyPage.locator("aside").last().innerText();
check("text_tool_hint_in_inspector", /click the canvas to add text/i.test(hint), hint.slice(0, 140));
await emptyPage.close();

// D — shape tool, nothing selected: next-shape defaults bar is the only
// floating surface, and it holds no layer properties.
await page.getByRole("button", { name: "Shape tool" }).click();
await page.waitForTimeout(600);
const bar = page.locator("[data-floating-shape-defaults]");
check("shape_defaults_bar_visible_while_drawing", (await bar.count()) === 1);
const nextShapeBar = page.getByRole("toolbar", { name: "Next shape style" });
const barLabels = await bar.evaluate((el) =>
  Array.from(el.querySelectorAll("[aria-label]")).map((n) => n.getAttribute("aria-label"))
);
check(
  "shape_defaults_bar_is_next_shape_only",
  (await nextShapeBar.count()) === 1 &&
    (await bar.getByText("Next shape").count()) === 1 &&
    (await bar.locator('[aria-label="Opacity"], [aria-label="Font size"], [aria-label="Bold"]').count()) === 0,
  barLabels
);
await stage("no_dupes_shape_tool_drawing");

// E — shape tool, shape selected: bar goes away, the inspector owns fill/stroke
await selectLayer("Rectangle");
await page.waitForTimeout(500);
check("shape_bar_hidden_when_shape_selected", (await bar.count()) === 0);
await stage("no_dupes_shape_tool_shape_layer");

const fillBox = page.getByRole("textbox", { name: "Fill hex value" });
check("shape_fill_in_inspector", (await fillBox.count()) === 1);
await fillBox.click();
await fillBox.press("Control+a");
await fillBox.type("#22c55e", { delay: 40 });
await fillBox.press("Enter");
await page.waitForTimeout(600);
check("shape_fill_edits_document", (await doc()).objects[0].shape.fill === "#22c55e", (await doc()).objects[0].shape.fill);

const strokeBox = page.getByRole("textbox", { name: "Stroke hex value" });
await strokeBox.click();
await strokeBox.press("Control+a");
await strokeBox.type("#f97316", { delay: 40 });
await strokeBox.press("Enter");
await page.waitForTimeout(600);
check("shape_stroke_edits_document", (await doc()).objects[0].shape.stroke === "#f97316", (await doc()).objects[0].shape.stroke);

const strokeWidth = page.getByRole("spinbutton", { name: "Stroke width value" });
await strokeWidth.click();
await strokeWidth.press("Control+a");
await strokeWidth.type("9", { delay: 40 });
await strokeWidth.press("Enter");
await page.waitForTimeout(600);
check("shape_stroke_width_edits_document", (await doc()).objects[0].shape.strokeWidth === 9, (await doc()).objects[0].shape.strokeWidth);

// F — Position panel open: align/order used to appear in both surfaces
await page.getByRole("button", { name: "Position" }).first().click();
await page.waitForTimeout(700);
await stage("no_dupes_position_panel_open");
const arrangeHeading = await page.locator("aside").last().getByRole("heading", { name: "Arrange" }).count();
check("arrange_withdrawn_while_position_open", arrangeHeading === 0, `Arrange headings: ${arrangeHeading}`);

await page.screenshot({ path: "evidence/dedupe-position-2026-12-13.png" });

// G — advanced panel ("More") replaces the default one, so nothing may repeat
// across the two tiers while the shape defaults bar is also on screen.
await page.getByRole("button", { name: "Close Position panel" }).click();
await page.waitForTimeout(400);
await selectLayer("Rectangle");
await page.getByRole("button", { name: "More layer properties" }).click();
await page.waitForTimeout(700);
await stage("no_dupes_advanced_panel");
await page.getByRole("button", { name: "Shape tool" }).click();
await page.waitForTimeout(600);
await stage("no_dupes_advanced_panel_plus_shape_bar");

check("no_page_errors", errors.length === 0, errors.join(" | "));

const failed = Object.entries(results).filter(([, r]) => !r.pass);
console.log(JSON.stringify(results, null, 2));
console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} passed`);
if (failed.length) {
  console.log("FAILED:", failed.map(([k]) => k).join(", "));
  process.exitCode = 1;
}
await browser.close();
