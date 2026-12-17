// Smoke test for the upgraded 3D Smart Layer contract, renderer and picking.
// Usage: serve frontend/out on :3005, then
//   BASE_URL=http://127.0.0.1:3005 node scripts/smart3d-smoke.mjs
import { createRequire } from "node:module";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await sleep(1800);

  // Add a 3D Smart Layer from the action bar.
  await page.getByRole("button", { name: "Add 3D Smart Layer" }).click();
  await page.getByRole("menuitem", { name: /Camera lens/ }).click();
  await sleep(1200);
  check("3D layer added", await page.getByText("3D Smart Layer", { exact: true }).count() > 0);

  const panelText = () => page.locator("body").innerText();
  let text = await panelText();
  const gpuBefore = text.match(/GPU:\s*(\d+)\s*geometries\s*·\s*(\d+)\s*textures/);
  const rendersBefore = Number(text.match(/(\d+)\s*renders/)?.[1] ?? 0);
  check("telemetry visible", Boolean(gpuBefore), gpuBefore?.[0] ?? "no GPU readout");
  check("contract version shown", /contract 2\.5\.0/.test(text));
  check("provenance disclosure shown", /App catalog/.test(text));

  // Orbit, lighting and explode: each edit must re-render without errors.
  for (const label of ["Azimuth", "Key azimuth", "Separation", "Rim steps"]) {
    const slider = page.getByRole("slider", { name: label, exact: true });
    if ((await slider.count()) === 0) {
      check(`slider ${label}`, false, "not found");
      continue;
    }
    await slider.fill(label === "Separation" ? "45" : "25");
    await sleep(500);
  }
  text = await panelText();
  const rendersAfter = Number(text.match(/(\d+)\s*renders/)?.[1] ?? 0);
  check("edits re-render", rendersAfter > rendersBefore, `${rendersBefore} → ${rendersAfter}`);

  const gpuAfter = text.match(/GPU:\s*(\d+)\s*geometries\s*·\s*(\d+)\s*textures/);
  check(
    "no VRAM growth",
    Boolean(gpuBefore && gpuAfter && gpuAfter[1] === gpuBefore[1] && gpuAfter[2] === gpuBefore[2]),
    `${gpuBefore?.[0]} → ${gpuAfter?.[0]}`
  );

  // Click the centre of the canvas over the 3D layer to trigger semantic picking.
  const stage = page.locator("canvas").first();
  const box = await stage.boundingBox();
  if (box) {
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await sleep(700);
  }
  text = await panelText();
  check("still healthy after canvas pick", !/WebGL could not start|contract failure/.test(text));

  // Tiled hi-res export: 4x render must produce a PNG download.
  try {
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      page.getByRole("button", { name: "4× PNG" }).click(),
    ]);
    check("hi-res tiled export", /\.png$/.test(download.suggestedFilename()), download.suggestedFilename());
  } catch (err) {
    check("hi-res tiled export", false, String(err).slice(0, 120));
  }

  // Arbitrary-object path: the conversion action is present and gated on a
  // selected cutout (a blank/new document has none).
  const convertButton = page.getByRole("button", { name: "Convert object to 3D" });
  check("convert-to-3D action present", (await convertButton.count()) > 0);
  check("convert-to-3D gated without selection", await convertButton.isDisabled());

  check("no runtime errors", errors.length === 0, errors.slice(0, 4).join(" | "));
} catch (err) {
  check("smoke run", false, String(err));
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
