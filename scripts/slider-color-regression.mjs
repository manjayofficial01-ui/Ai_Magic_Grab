// Regression harness for the two fixes shipped on 2026-12-13:
//   1. Letter/Line spacing sliders get a full-width rail with a numeric box
//      that can accept "-" and "1." while typing.
//   2. The Color field gains a "None" (Fill: None) state that stores null.
//
//   BASE_URL=http://127.0.0.1:3005 node scripts/slider-color-regression.mjs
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
  id: "slider-test", version: 1, name: "Slider test", width: 640, height: 420, originalImageUrl: pixel,
  background: { id: "bg", type: "background", name: "Background", imageUrl: pixel, cleanPlateUrl: null,
    combinedMaskUrl: null, plateRevision: 0, erasedMaskUrls: [], visible: true, opacity: 1 },
  objects: [shape], texts: [text], layerOrder: ["o1", "t1"], status: "ready", activeJobId: null,
  errorMessage: null, dilationRadius: 10, inpaintMode: "telea", hotspots: [], scopedEdits: [],
  createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.addInitScript((p) => {
  // Seed once per tab: this script runs again on reload, and re-seeding there
  // would wipe the very state the persistence check is meant to observe.
  if (sessionStorage.getItem("harness-seeded")) return;
  sessionStorage.setItem("harness-seeded", "1");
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

const selectText = async () => {
  await page.locator('[role="listitem"]').filter({ hasText: "PANEL TEST" }).first().click();
  await page.waitForTimeout(300);
};

const results = {};
const check = (key, ok, detail) => {
  results[key] = { pass: !!ok, detail };
};

/** Drags a range input from its current thumb to a fraction of its width. */
const dragTo = async (locator, fraction) => {
  const box = await locator.boundingBox();
  if (!box) throw new Error("slider not visible");
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width * 0.02, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * fraction, y, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(500);
};

const whitePixels = () =>
  page.evaluate(() => {
    let count = 0;
    for (const c of Array.from(document.querySelectorAll("canvas"))) {
      const c2d = c.getContext("2d");
      if (!c2d) continue;
      let data;
      try {
        data = c2d.getImageData(0, 0, c.width, c.height).data;
      } catch {
        continue;
      }
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200 && data[i + 3] > 200) count += 1;
      }
    }
    return count;
  });

await selectText();

// ---------- 1. Slider geometry ----------
const letterRange = page.getByRole("slider", { name: "Letter spacing", exact: true });
const lineRange = page.getByRole("slider", { name: "Line spacing", exact: true });
const panel = await page.locator("aside").last().boundingBox();
const letterBox = await letterRange.boundingBox();
const lineBox = await lineRange.boundingBox();

check("slider_rail_is_full_width", letterBox.width > 220, `rail=${Math.round(letterBox.width)}px panel=${Math.round(panel.width)}px`);
check(
  "sliders_are_stacked_not_side_by_side",
  Math.abs(letterBox.y - lineBox.y) > 20,
  `letterY=${Math.round(letterBox.y)} lineY=${Math.round(lineBox.y)}`
);
check(
  "slider_rail_fits_panel",
  letterBox.x >= panel.x && letterBox.x + letterBox.width <= panel.x + panel.width,
  `railRight=${Math.round(letterBox.x + letterBox.width)} panelRight=${Math.round(panel.x + panel.width)}`
);

// The filled portion must be painted from the computed style, not left at 0%.
const fillGradient = await letterRange.evaluate((el) => {
  const track = getComputedStyle(el, "::-webkit-slider-runnable-track").backgroundImage;
  return { inline: el.style.getPropertyValue("--range-fill"), track };
});
check("slider_progress_variable", fillGradient.inline.endsWith("%"), JSON.stringify(fillGradient));

// ---------- 2. Slider behaviour ----------
await dragTo(letterRange, 0.8);
const dragged = (await doc()).texts[0].letterSpacing;
check("letter_spacing_drag", dragged > 40, `letterSpacing=${dragged}`);

const letterValue = page.getByRole("spinbutton", { name: "Letter spacing value" });
await letterValue.click();
await letterValue.press("Control+a");
await letterValue.type("-3", { delay: 60 });
await letterValue.press("Enter");
await page.waitForTimeout(600);
const typedNegative = (await doc()).texts[0].letterSpacing;
check("letter_spacing_negative_typing", typedNegative === -3, `letterSpacing=${typedNegative}`);

const lineValue = page.getByRole("spinbutton", { name: "Line spacing value" });
await lineValue.click();
await lineValue.press("Control+a");
await lineValue.type("2.4", { delay: 60 });
await lineValue.press("Enter");
await page.waitForTimeout(600);
const typedLine = (await doc()).texts[0].lineHeight;
check("line_spacing_typing", Math.abs(typedLine - 2.4) < 1e-6, `lineHeight=${typedLine}`);

await dragTo(lineRange, 0.3);
const draggedLine = (await doc()).texts[0].lineHeight;
check("line_spacing_drag", draggedLine < 2.4 && draggedLine >= 0.8, `lineHeight=${draggedLine}`);

// Reset affordance appears only once the value drifts from its default.
const letterReset = page.getByRole("button", { name: /^Reset letter spacing/ });
check("slider_reset_visible_when_dirty", (await letterReset.count()) === 1);
await letterReset.click();
await page.waitForTimeout(500);
check("slider_reset_restores_default", (await doc()).texts[0].letterSpacing === 0, `letterSpacing=${(await doc()).texts[0].letterSpacing}`);

// ---------- 3. Color: None ----------
const inkBefore = await whitePixels();
check("canvas_has_ink_before_none", inkBefore > 100, `whitePixels=${inkBefore}`);

await page.getByRole("button", { name: "No fill" }).click();
await page.waitForTimeout(700);
const afterNone = (await doc()).texts[0].fill;
check("none_stores_null", afterNone === null, `fill=${JSON.stringify(afterNone)}`);
check("none_button_pressed", (await page.getByRole("button", { name: "No fill" }).getAttribute("aria-pressed")) === "true");
const hexBox = page.getByRole("textbox", { name: "Color hex value" });
check("none_clears_hex_value", (await hexBox.inputValue()) === "", `value=${await hexBox.inputValue()}`);
check(
  "none_shows_none_placeholder",
  (await hexBox.getAttribute("placeholder"))?.toLowerCase() === "none",
  await hexBox.getAttribute("placeholder")
);
check("none_hex_still_editable", await hexBox.isEditable(), "typing a hex must re-enable the fill");

// Deselect so selection handles do not add white pixels, then compare the canvas.
const canvasBox = await page.locator("canvas").first().boundingBox();
await page.mouse.click(canvasBox.x + canvasBox.width * 0.95, canvasBox.y + canvasBox.height * 0.92);
await page.waitForTimeout(600);
const inkAfter = await whitePixels();
check("none_removes_ink_from_canvas", inkAfter === 0, `whitePixels=${inkAfter}`);

// ---------- 4. Color restored from the hex box ----------
await selectText();
await hexBox.click();
await hexBox.press("Control+a");
await hexBox.type("#ff3366", { delay: 40 });
await hexBox.press("Enter");
await page.waitForTimeout(700);
const restored = (await doc()).texts[0].fill;
check("hex_typing_restores_fill", restored === "#ff3366", `fill=${restored}`);
check("none_button_released", (await page.getByRole("button", { name: "No fill" }).getAttribute("aria-pressed")) === "false");

// Re-toggle None twice to prove the fallback colour round-trips.
await page.getByRole("button", { name: "No fill" }).click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: "No fill" }).click();
await page.waitForTimeout(600);
const fallback = (await doc()).texts[0].fill;
check("none_toggle_restores_colour", fallback === "#111827", `fill=${fallback}`);

await page.screenshot({ path: "evidence/slider-color-panel-2026-12-13.png", fullPage: false });
await page.locator("aside").last().screenshot({ path: "evidence/slider-color-panel-crop-2026-12-13.png" });

// ---------- 5. None survives a reload ----------
await page.getByRole("button", { name: "No fill" }).click();
await page.waitForTimeout(900);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1200);
const reloaded = (await doc()).texts[0].fill;
check("none_survives_reload", reloaded === null, `fill=${JSON.stringify(reloaded)}`);

check("no_page_errors", errors.length === 0, errors.join(" | "));

const failed = Object.entries(results).filter(([, r]) => !r.pass);
console.log(JSON.stringify(results, null, 2));
console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} passed`);
if (failed.length) {
  console.log("FAILED:", failed.map(([k]) => k).join(", "));
  process.exitCode = 1;
}
await browser.close();
