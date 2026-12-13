// Browser smoke test + README screenshots for Ai Magic Grab Web.
// Headless fixed viewport, deviceScaleFactor 2 -> clean viewport-only PNGs.
const path = require("path");
const fs = require("fs");
const { chromium } = require(path.join(__dirname, "..", "frontend", "node_modules", "playwright"));

const OUT = path.join(__dirname, "screenshots");
const APP = "http://localhost:3000";
const SAMPLE = path.join(__dirname, "..", "scripts", "capture-sample.png");
const W = 1440, H = 900;
fs.mkdirSync(OUT, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  const shot = async (name) => { await page.mouse.move(W - 30, H - 30); await sleep(500); await page.screenshot({ path: path.join(OUT, name + ".png") }); console.log("SHOT", name); };

  await page.goto(APP, { waitUntil: "networkidle" });
  await sleep(1200);
  await shot("01-landing");

  // Upload via the hidden file input.
  await page.locator('input[type="file"][accept*="image"]').setInputFiles(SAMPLE);
  await sleep(1800);
  await shot("02-editor");

  // Grab an object by clicking on the canvas (object around 39%/47% of the sample).
  await page.getByRole("button", { name: /Grab object/i }).first().click();
  const box = await page.locator("canvas").first().boundingBox();
  if (box) await page.mouse.click(box.x + box.width * 0.39, box.y + box.height * 0.47);
  await sleep(2200);
  await shot("03-object-grabbed");

  // Grab all text from the layer panel action.
  await page.getByRole("button", { name: "Grab all text", exact: true }).click();
  await sleep(2200);
  await shot("04-text-layers");

  // Shortcuts dialog.
  await page.getByRole("button", { name: /Shortcuts and help/i }).click();
  await sleep(600);
  await shot("05-shortcuts");
  await page.keyboard.press("Escape");
  await sleep(300);

  // Pre-flight dialog.
  await page.getByRole("button", { name: /Pre-flight check/i }).click();
  await sleep(600);
  await shot("06-preflight");
  await page.keyboard.press("Escape");
  await sleep(300);

  // Export menu.
  await page.getByRole("button", { name: /Export/i }).first().click();
  await sleep(500);
  await shot("07-export-menu");

  console.log("CANVAS", JSON.stringify(box));
  console.log("ERRORS", JSON.stringify(errors));
  await browser.close();
})();
