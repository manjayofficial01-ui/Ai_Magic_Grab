// End-to-end check for converting an arbitrary object cutout into a 3D layer.
// Usage: serve frontend/out on :3005, then
//   BASE_URL=http://127.0.0.1:3005 node scripts/smart3d-convert-e2e.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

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
page.on("pageerror", (err) => errors.push(err.message));

try {
  await page.goto(BASE, { waitUntil: "domcontentloaded" });
  await sleep(1200);

  // A synthetic cutout: an orange ellipse on transparent pixels.
  const imageUrl = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = 120;
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "#e0663f";
    ctx.beginPath();
    ctx.ellipse(80, 60, 68, 44, 0, 0, Math.PI * 2);
    ctx.fill();
    return canvas.toDataURL("image/png");
  });

  const now = new Date().toISOString();
  const project = {
    id: "proj_silhouette_e2e",
    version: 1,
    name: "Cutout conversion test",
    width: 400,
    height: 300,
    originalImageUrl: "",
    background: {
      id: "bg",
      type: "background",
      name: "Background",
      imageUrl: "",
      cleanPlateUrl: null,
      combinedMaskUrl: null,
      plateRevision: 0,
      erasedMaskUrls: [],
      visible: true,
      opacity: 1,
    },
    objects: [
      {
        id: "obj_cutout",
        type: "object",
        name: "Test cutout",
        imageUrl,
        maskUrl: "",
        x: 120,
        y: 90,
        width: 160,
        height: 120,
        originalBbox: { x: 120, y: 90, width: 160, height: 120 },
        rotation: 0,
        scaleX: 1,
        scaleY: 1,
        opacity: 1,
        visible: true,
        locked: false,
        confidence: 0.9,
        tint: null,
        tintStrength: 0,
        sourcePrompt: "test",
        shape: null,
        origin: "extraction",
      },
    ],
    texts: [],
    layerOrder: ["obj_cutout"],
    status: "ready",
    activeJobId: null,
    errorMessage: null,
    dilationRadius: 10,
    inpaintMode: "telea",
    hotspots: [],
    scopedEdits: [],
    steps: [],
    createdAt: now,
    updatedAt: now,
  };
  const archivePath = path.join(os.tmpdir(), "smart3d-cutout-e2e.layercraft.json");
  fs.writeFileSync(archivePath, JSON.stringify({ schema: "layercraft-project-v1", project }));

  await page.locator('input[type="file"][accept*="json"]').setInputFiles(archivePath);
  await page.getByText('Opened project "Cutout conversion test".').waitFor({ timeout: 15000 });
  check("archive with cutout opened", true);

  // Select the object layer via the layer panel.
  await page.getByText("Test cutout", { exact: true }).first().click();
  await sleep(400);
  const convertButton = page.getByRole("button", { name: "Convert object to 3D" });
  check("convert action enabled for cutout", await convertButton.isEnabled());

  await convertButton.click();
  await page
    .getByText(/3D silhouette proxy added/)
    .waitFor({ timeout: 20000 });
  check("conversion completed", true);

  check(
    "geometry evidence controls shown",
    await page.getByRole("button", { name: "Add local depth estimate" }).isVisible() &&
      await page.getByRole("button", { name: "Use side-view image" }).isVisible()
  );

  const text = await page.locator("body").innerText();
  check("silhouette layer selected", /Object from cutout/.test(text));
  check("honest provenance shown", /Derived from your object/.test(text));
  check(
    "2.5D caveat shown",
    /2\.5D silhouette proxy from the cutout alpha/.test(text)
  );
  check("telemetry still visible", /GPU: \d+ geometries/.test(text));
  check("no runtime errors", errors.length === 0, errors.slice(0, 3).join(" | "));
} catch (err) {
  check("e2e run", false, String(err).slice(0, 300));
} finally {
  await browser.close();
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
