// Live UI audit harness for the graphic-design pass.
// Seeds a deterministic project into localStorage so the editor renders without
// a backend, then measures computed styles/geometry and captures screenshots.
import { createRequire } from "node:module";
import fs from "node:fs";
// Playwright is installed in frontend/node_modules; resolve from there explicitly
// so this harness runs from the repository root or the scripts directory.
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3000";
const OUT = process.env.OUT_DIR || "audit-output";
const TAG = process.env.TAG || "before";
fs.mkdirSync(OUT, { recursive: true });

const pixel = "data:image/svg+xml;base64," + Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#1c2230"/><circle cx="180" cy="150" r="90" fill="#e0603a"/><rect x="330" y="120" width="220" height="180" rx="16" fill="#3d7dd8"/></svg>`
).toString("base64");

const project = {
  id: "audit-project",
  version: 1,
  name: "Design audit fixture",
  width: 640,
  height: 420,
  originalImageUrl: pixel,
  background: {
    id: "bg", type: "background", name: "Background", imageUrl: pixel,
    cleanPlateUrl: null, combinedMaskUrl: null, plateRevision: 0,
    erasedMaskUrls: [], visible: true, opacity: 1,
  },
  objects: [{
    id: "obj-1", type: "object", name: "Circle", imageUrl: pixel,
    x: 90, y: 60, width: 180, height: 180, polygon: [], rotation: 0,
    opacity: 1, visible: true, locked: false, maskUrl: pixel,
    confidence: 0.9, origin: "extraction",
  }],
  texts: [{
    id: "txt-1", type: "text", name: "Headline", text: "SUMMER STUDIO",
    x: 330, y: 120, width: 220, height: 60, polygon: [], rotation: 0,
    fontSize: 32, fontFamily: "Inter", fontWeight: 700, fontStyle: "normal",
    fill: "#ffffff", align: "left", lineHeight: 1.2, letterSpacing: 0,
    opacity: 1, visible: true, locked: false, maskUrl: "", confidence: 0.9,
    matchedFonts: [], warp: null,
  }],
  layerOrder: ["txt-1", "obj-1"],
  status: "ready", activeJobId: null, errorMessage: null,
  dilationRadius: 10, inpaintMode: "telea", hotspots: [], scopedEdits: [],
  createdAt: "2026-12-13T00:00:00.000Z", updatedAt: "2026-12-13T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
const consoleErrors = [];
page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text()); });
page.on("pageerror", (e) => consoleErrors.push("pageerror: " + e.message));

await page.addInitScript((p) => {
  localStorage.setItem("layercraft.project.v1", JSON.stringify(p));
}, project);

await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);

// Select the text layer so the inspector shows its form controls.
const textRow = page.locator('[role="listitem"]').filter({ hasText: "SUMMER STUDIO" });
if (await textRow.count()) await textRow.first().click();
await page.waitForTimeout(500);

const report = await page.evaluate(() => {
  const cs = (el) => el ? getComputedStyle(el) : null;
  const rect = (el) => { const r = el?.getBoundingClientRect(); return r ? { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) } : null; };
  const out = {};
  // Inspector inputs
  const inputs = [...document.querySelectorAll('aside input, aside select, aside textarea')].filter(e => e.offsetParent !== null);
  out.inspectorInputs = inputs.slice(0, 12).map((e) => ({
    tag: e.tagName, type: e.getAttribute("type"), aria: e.getAttribute("aria-label"),
    borderColor: cs(e).borderTopColor, borderWidth: cs(e).borderTopWidth,
    bg: cs(e).backgroundColor, rect: rect(e),
  }));
  // Tool rail buttons
  const rail = document.querySelector('nav[aria-label="Tools"]');
  const railBtns = rail ? [...rail.querySelectorAll("button")] : [];
  out.rail = {
    rect: rect(rail), count: railBtns.length,
    firstThree: railBtns.slice(0, 3).map((b) => rect(b)),
    gaps: railBtns.slice(1, 4).map((b, i) => +(rect(b).y - (rect(railBtns[i]).y + rect(railBtns[i]).h)).toFixed(1)),
    scrollH: rail?.scrollHeight, clientH: rail?.clientHeight,
  };
  // Save status dot
  const dot = document.querySelector('[title="Autosaving"]');
  out.saveStatus = dot ? { rect: rect(dot), title: dot.getAttribute("title"), aria: dot.getAttribute("aria-label"), text: dot.textContent } : null;
  // All text nodes below 11px that are visible
  const small = [];
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const t = n.textContent?.trim(); if (!t) continue;
    const p = n.parentElement; if (!p || !p.offsetParent) continue;
    const s = cs(p); const size = parseFloat(s.fontSize);
    if (size < 11) small.push({ text: t.slice(0, 40), size, cls: (p.className || "").toString().slice(0, 80) });
  }
  out.smallText = small.slice(0, 40);
  out.smallTextCount = small.length;
  // Focus ring on a rail button
  if (railBtns[0]) { railBtns[0].focus(); out.focusRing = { outline: cs(railBtns[0]).outline, outlineColor: cs(railBtns[0]).outlineColor }; }
  out.docWidth = document.documentElement.scrollWidth;
  out.viewportWidth = window.innerWidth;
  return out;
});

await page.screenshot({ path: `${OUT}/${TAG}-editor-1280.png`, fullPage: false });

await page.setViewportSize({ width: 1024, height: 700 });
await page.waitForTimeout(400);
const narrow = await page.evaluate(() => {
  const btns = [...document.querySelectorAll('header button')].filter(b => b.offsetParent);
  const last = btns[btns.length - 1];
  const r = last?.getBoundingClientRect();
  return { docWidth: document.documentElement.scrollWidth, viewport: innerWidth,
    lastButton: r ? { x: +r.x.toFixed(1), right: +r.right.toFixed(1), w: +r.width.toFixed(1), label: last.getAttribute("aria-label") } : null };
});
await page.screenshot({ path: `${OUT}/${TAG}-editor-1024.png`, fullPage: false });

fs.writeFileSync(`${OUT}/${TAG}-report.json`, JSON.stringify({ report, narrow, consoleErrors }, null, 2));
console.log(JSON.stringify({ inspectorInputs: report.inspectorInputs.length, rail: report.rail, saveStatus: report.saveStatus, smallTextCount: report.smallTextCount, focusRing: report.focusRing, narrow, consoleErrors }, null, 2));
await browser.close();
