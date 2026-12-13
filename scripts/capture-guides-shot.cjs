const path = require("path");
const fs = require("fs");
const { chromium } = require(path.join(__dirname, "..", "frontend", "node_modules", "playwright"));
const OUT = path.join(__dirname, "..", "docs", "screenshots");
const APP = "http://localhost:3000";
const SAMPLE = path.join(__dirname, "capture-sample.png");
const W = 1440, H = 900;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const browser = await chromium.launch({ channel: "msedge", headless: true });
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2 });
  const page = await ctx.newPage();
  await page.goto(APP, { waitUntil: "networkidle" });
  await sleep(2000);
  await page.locator("#blank-canvas-image-input").setInputFiles(SAMPLE);
  await sleep(5000);
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Extract all", exact: true }).first().click();
  await sleep(1200);
  const c = page.getByRole("button", { name: "Replace layers", exact: true });
  if (await c.count()) await c.first().click().catch(() => {});
  const t0 = Date.now();
  while (Date.now() - t0 < 180000) {
    await sleep(2000);
    const busy = await page.locator("text=/segmenting|inpainting|extracting|matching fonts|running/i").count();
    const rows = await page.getByText(/^(Object \d+|Text region \d+|Background)$/).count();
    if (rows > 3 && busy === 0) break;
  }
  await sleep(2000);
  await page.keyboard.press("Escape");
  // ensure rulers on
  const ruler = page.getByRole("button", { name: "Show rulers", exact: true }).first();
  if (await ruler.count()) await ruler.click().catch(() => {});
  await sleep(500);
  await page.getByRole("button", { name: /^Guides,/ }).first().click();
  await sleep(700);
  await page.screenshot({ path: path.join(OUT, "11-guides-rulers.png") });
  console.log("done");
  await browser.close();
})();
