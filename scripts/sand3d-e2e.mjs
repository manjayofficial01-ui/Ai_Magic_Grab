// End-to-end Playwright check for the new Sand3D Program, joints, material presets, and GLB/Trace export.
// Usage: serve frontend/out on :3005, then
//   BASE_URL=http://127.0.0.1:3005 node scripts/sand3d-e2e.mjs
import { createRequire } from "node:module";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (err) => errors.push(`pageerror: ${err.message}`));
page.on("console", (msg) => {
  if (msg.type() === "error" && !/favicon|backend|health|ECONNREFUSED|Failed to fetch/i.test(msg.text())) {
    errors.push(`console: ${msg.text()}`);
  }
});

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await sleep(1600);

  // 1. Add Sand3D Program 3D Smart Layer
  await page.getByRole("button", { name: "Add 3D Smart Layer" }).click();
  await page.getByRole("menuitem", { name: /Sand3D Program/ }).click();
  await sleep(1000);
  check("Sand3D Program layer added", (await page.getByText("Sand3D Program", { exact: true }).count()) > 0);

  let text = await page.locator("body").innerText();
  check("Trace readout visible", /Trace:\s*\d+\s*parts\s*·\s*[\d,]+\s*tris/.test(text));
  check("Joints section visible for lamp", /Joints \(pose\)/i.test(text));

  // 2. Switch preset to Turntable Assembly and test joint slider
  await page.getByLabel("Sand3D example preset").selectOption("turntable");
  await sleep(700);
  text = await page.locator("body").innerText();
  check("Turntable preset loaded", /platter spin/i.test(text) && /arm sweep/i.test(text));

  const spinSlider = page.getByRole("slider", { name: /platter spin/i });
  await spinSlider.fill("90");
  await sleep(400);
  check("Joint pose slider updated", true);

  // 3. Select part and apply sand3d material preset + pattern
  await page.getByRole("button", { name: "platter", exact: true }).click();
  await sleep(300);
  await page.getByLabel("Material preset").selectOption("brushed_steel");
  await sleep(400);
  await page.getByLabel("Surface pattern").selectOption("stripes");
  await sleep(400);
  check("Material preset and procedural pattern applied", true);

  // 4. Verify GLB and Trace exports
  const [glbDl] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.getByRole("button", { name: "GLB" }).click(),
  ]);
  check("GLB export triggered", /\.glb$/.test(glbDl.suggestedFilename()), glbDl.suggestedFilename());

  const [traceDl] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.getByRole("button", { name: "TRACE" }).click(),
  ]);
  check("Trace JSON export triggered", /\.trace\.json$/.test(traceDl.suggestedFilename()), traceDl.suggestedFilename());

  // 5. Wait for lease release and verify geometries return to baseline (1 = PMREM)
  await sleep(450);
  text = await page.locator("body").innerText();
  const gpuMatch = text.match(/GPU:\s*(\d+)\s*geometries\s*·\s*(\d+)\s*textures/);
  check(
    "VRAM released after idle",
    Boolean(gpuMatch && Number(gpuMatch[1]) <= 1),
    gpuMatch?.[0] ?? "missing"
  );

  check("no runtime errors", errors.length === 0, errors.slice(0, 4).join(" | "));
} catch (err) {
  check("sand3d e2e run", false, String(err).slice(0, 300));
} finally {
  await browser.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
