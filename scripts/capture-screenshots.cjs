// README screenshot driver. Headless, fixed viewport, so each capture holds
// page pixels only — no browser title bar, menu or bookmarks.
// Usage (backend on :8000, frontend on :3000):  node scripts/capture-screenshots.cjs
// SHOT_ONLY=03-extracted,05-color-wheel  re-captures only those steps.
const path = require("path");
const fs = require("fs");
const { chromium } = require(path.join(__dirname, "..", "frontend", "node_modules", "playwright"));

const OUT = path.join(__dirname, "..", "docs", "screenshots");
const APP = "http://localhost:3000";
const SAMPLE = path.join(__dirname, "capture-sample.png");
const WIDTH = Number(process.env.SHOT_W || 1440);
const HEIGHT = Number(process.env.SHOT_H || 900);
const ONLY = process.env.SHOT_ONLY ? process.env.SHOT_ONLY.split(",") : null;
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const shot = async (name) => {
    await page.mouse.move(WIDTH - 60, HEIGHT - 60);
    for (const b of await page.locator('[aria-label="Dismiss error"], [aria-label="Dismiss notification"]').all()) {
      await b.click({ force: true }).catch(() => {});
    }
    await sleep(900);
    await page.screenshot({ path: path.join(OUT, name + ".png") });
    console.log("shot", name);
  };
  const want = (name) => !ONLY || ONLY.includes(name);
  const step = async (name, fn) => {
    try { await fn(); } catch (e) { console.log("STEP FAILED", name, String(e).split("\n")[0].slice(0, 200)); }
    if (want(name)) await shot(name);
  };
  const btn = (name) => page.getByRole("button", { name, exact: true }).first();
  const layerRow = (name) => page.getByText(name, { exact: true }).last();
  const dismissToasts = async () => {
    for (const b of await page.locator('button[aria-label*="lose" i], button[aria-label*="ismiss" i]').all()) {
      await b.click({ force: true }).catch(() => {});
    }
  };

  await page.goto(APP, { waitUntil: "networkidle" });
  await sleep(2500);

  await step("01-start", async () => {});

  await step("02-editor", async () => {
    await page.locator("#blank-canvas-image-input").setInputFiles(SAMPLE);
    await sleep(6000);
    await btn("Reset view").click();
    await page.mouse.move(WIDTH - 60, HEIGHT - 60);
    await page.keyboard.press("Escape");
  });

  await step("03-extracted", async () => {
    await page.getByRole("button", { name: "Extract all", exact: true }).first().click();
    await sleep(1500);
    const confirm = btn("Replace layers");
    if (await confirm.count()) await confirm.click();
    const t0 = Date.now();
    while (Date.now() - t0 < 180000) {
      await sleep(2000);
      const busy = await page.locator("text=/segmenting|inpainting|extracting|matching fonts|running/i").count();
      const rows = await page.locator("text=/Object \\d|Text region \\d|Background/").count();
      if (rows > 3 && busy === 0) break;
    }
    await sleep(3000);
    await layerRow(/Object 2/).click();
    await dismissToasts();
  });

  await step("04-text-layer", async () => {
    await layerRow(/Text region 1/).click();
  });

  await step("05-grab-object", async () => {
    await page.keyboard.press("Escape");
    await btn("Grab object").click();
    const box = await page.locator("canvas").first().boundingBox();
    await page.mouse.click(box.x + box.width * 0.39, box.y + box.height * 0.47);
    await sleep(800);
    await page.mouse.move(WIDTH - 60, HEIGHT - 60);
    const t0 = Date.now();
    while (Date.now() - t0 < 60000 && (await page.getByText(/Is this the object you want|Finding the object/).count())) {
      if (await page.getByText("Is this the object you want").count()) break;
      await sleep(1000);
    }
    await sleep(1500);
    await page.mouse.move(WIDTH - 60, HEIGHT - 60);
    await sleep(600);
  });

  await step("06-shape-tools", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /^Shape tool/ }).first().click({ button: "right" });
    await sleep(700);
  });

  await step("07-color-wheel", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Color Wheel/i }).first().click();
    await sleep(1500);
    await page.mouse.move(WIDTH - 60, HEIGHT - 60);
    await sleep(600);
  });

  await step("08-command-palette", async () => {
    await btn("Close Color Wheel").click();
    await page.keyboard.press("Control+k");
    await sleep(900);
  });

  await step("09-preflight", async () => {
    await page.keyboard.press("Escape");
    await btn("Pre-flight check").click();
    await sleep(1200);
  });

  await step("10-export-menu", async () => {
    await page.keyboard.press("Escape");
    await btn("Choose export format").click();
    await sleep(700);
  });

  await step("11-guides-rulers", async () => {
    await page.keyboard.press("Escape");
    await btn("Show rulers").click();
    await page.getByRole("button", { name: /^Guides/ }).first().click();
    await sleep(700);
  });

  await step("12-preferences", async () => {
    await page.keyboard.press("Escape");
    await btn("Preferences").click();
    await sleep(1000);
  });

  await step("13-ai-assistant", async () => {
    await page.keyboard.press("Escape");
    await btn("AI assistant").click();
    await sleep(1200);
  });

  await step("14-batch-extraction", async () => {
    await page.keyboard.press("Escape");
    await btn("Batch extraction").click();
    await sleep(1000);
  });

  await step("15-shortcuts", async () => {
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Shortcuts/i }).first().click();
    await sleep(1000);
  });

  console.log("TEXT>>>" + (await page.evaluate(() => document.body.innerText)).slice(0, 1500));
  console.log("ERRORS", JSON.stringify(errors));
  await browser.close();
})();
