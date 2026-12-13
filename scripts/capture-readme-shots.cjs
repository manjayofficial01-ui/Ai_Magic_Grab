// README screenshot driver — viewport-only captures (no browser chrome).
// Headless fixed viewport, deviceScaleFactor 2 -> 2880x1800 PNGs.
// Usage: backend on :8000 + frontend on :3000, then `node scripts/capture-readme-shots.cjs`.
const path = require("path");
const fs = require("fs");
const { chromium } = require(path.join(__dirname, "..", "frontend", "node_modules", "playwright"));

const OUT = path.join(__dirname, "..", "docs", "screenshots");
const APP = "http://localhost:3000";
const SAMPLE = path.join(__dirname, "capture-sample.png");
const WIDTH = 1440;
const HEIGHT = 900;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));

  const shot = async (name) => {
    // hide any transient toast and park cursor away from controls
    await page.mouse.move(WIDTH - 40, HEIGHT - 40);
    for (const b of await page.locator('[aria-label="Dismiss error"], [aria-label="Dismiss notification"]').all()) {
      await b.click({ force: true }).catch(() => {});
    }
    await sleep(700);
    await page.screenshot({ path: path.join(OUT, name + ".png") });
    console.log("SHOT", name);
  };
  const btn = (name) => page.getByRole("button", { name, exact: true });
  const closeCW = async () => {
    const cw = page.getByRole("button", { name: "Close Color Wheel", exact: true });
    if (await cw.count()) await cw.first().click({ force: true }).catch(() => {});
    await sleep(400);
  };
  const freshLoad = async () => {
    await page.goto(APP, { waitUntil: "networkidle" });
    await sleep(2000);
  };

  // 01 — start / empty workspace
  await freshLoad();
  await shot("01-start");

  // 02 — sample image loaded on canvas
  await page.locator("#blank-canvas-image-input").setInputFiles(SAMPLE);
  await sleep(5000);
  await btn("Reset view").first().click().catch(() => {});
  await page.keyboard.press("Escape");
  await shot("02-editor");

  // 03 — "Extract all" produces editable layers
  await btn("Extract all").first().click();
  await sleep(1200);
  const confirm = btn("Replace layers");
  if (await confirm.count()) await confirm.first().click().catch(() => {});
  const t0 = Date.now();
  while (Date.now() - t0 < 180000) {
    await sleep(2000);
    const busy = await page.locator("text=/segmenting|inpainting|extracting|matching fonts|running/i").count();
    const rows = await page.getByText(/^(Object \d+|Text region \d+|Background)$/).count();
    if (rows > 3 && busy === 0) break;
  }
  await sleep(2500);
  await page.getByText(/^Object 2$/).last().click().catch(() => {});
  await shot("03-extracted");

  // 04 — text layer inspector
  await page.getByText(/^Text region 1$/).last().click().catch(() => {});
  await shot("04-text-layer");

  // 05 — click-grab selection confirmation bar
  await page.keyboard.press("Escape");
  await btn("Grab object").first().click().catch(() => {});
  const box = await page.locator("canvas").first().boundingBox();
  if (box) await page.mouse.click(box.x + box.width * 0.39, box.y + box.height * 0.47);
  await sleep(1500);
  await page.mouse.move(WIDTH - 40, HEIGHT - 40);
  await sleep(700);
  await shot("05-grab-object");

  // 06 — shape tool flyout
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Shape/ }).first().click({ button: "right" }).catch(() => {});
  await sleep(700);
  await shot("06-shape-tools");

  // 07 — Color Wheel plugin (before closing)
  await page.keyboard.press("Escape");
  await btn("Color Wheel plugin").first().click().catch(() => {});
  await sleep(1400);
  await page.mouse.move(WIDTH - 40, HEIGHT - 40);
  await shot("07-color-wheel");

  // 08 — Command palette
  await closeCW();
  await page.keyboard.press("Control+k");
  await sleep(900);
  await shot("08-command-palette");

  // 09 — Pre-flight inspector
  await page.keyboard.press("Escape");
  await btn("Pre-flight check").first().click().catch(() => {});
  await sleep(1100);
  await shot("09-preflight");

  // 10 — export format menu
  await page.keyboard.press("Escape");
  await btn("Choose export format").first().click().catch(() => {});
  await sleep(700);
  await shot("10-export-menu");

  // 11 — rulers + guides menu
  await page.keyboard.press("Escape");
  await btn("Show rulers").first().click().catch(() => {});
  await page.getByRole("button", { name: /^Guides,/ }).first().click().catch(() => {});
  await sleep(700);
  await shot("11-guides-rulers");

  // 12 — Preferences
  await page.keyboard.press("Escape");
  await btn("Preferences").first().click().catch(() => {});
  await sleep(1000);
  await shot("12-preferences");

  // 13 — AI assistant
  await page.keyboard.press("Escape");
  await btn("AI assistant").first().click().catch(() => {});
  await sleep(1200);
  await shot("13-ai-assistant");

  // 14 — Batch extraction
  await page.keyboard.press("Escape");
  await btn("Batch extraction").first().click().catch(() => {});
  await sleep(1000);
  await shot("14-batch-extraction");

  // 15 — Shortcuts & help
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /Shortcuts and help/i }).first().click().catch(() => {});
  await sleep(1000);
  await shot("15-shortcuts");

  console.log("ERRORS", JSON.stringify(errors));
  await browser.close();
})();
