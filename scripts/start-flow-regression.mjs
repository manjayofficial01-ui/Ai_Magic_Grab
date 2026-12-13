// Start-flow regression.
//
// The app must open straight into the workspace: a blank canvas that accepts a
// dropped image, with no upload screen in front of it. This drives that flow —
// including the upload API, mocked so the check does not need the backend.
//
//   BASE_URL=http://127.0.0.1:3005 node scripts/start-flow-regression.mjs
import { createRequire } from "node:module";
const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const { chromium } = require("playwright");

const BASE = process.env.BASE_URL || "http://127.0.0.1:3005";
const pixel =
  "data:image/svg+xml;base64," +
  Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#243044"/></svg>`
  ).toString("base64");

const uploadedProject = {
  id: "proj_dropped",
  version: 1,
  name: "photo",
  width: 640,
  height: 420,
  originalImageUrl: pixel,
  background: {
    id: "bg", type: "background", name: "Background", imageUrl: pixel, cleanPlateUrl: null,
    combinedMaskUrl: null, plateRevision: 0, erasedMaskUrls: [], visible: true, opacity: 1,
  },
  objects: [],
  texts: [],
  layerOrder: [],
  status: "ready",
  activeJobId: null,
  errorMessage: null,
  dilationRadius: 10,
  inpaintMode: "telea",
  hotspots: [],
  scopedEdits: [],
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

const browser = await chromium.launch({ headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));

let uploadCalls = 0;
await page.route("**/api/projects/upload", async (route) => {
  uploadCalls += 1;
  await route.fulfill({
    status: 200,
    contentType: "application/json",
    body: JSON.stringify(uploadedProject),
  });
});

await page.addInitScript(() => {
  // Seed once per tab; a reload must see what the app itself persisted.
  if (sessionStorage.getItem("start-flow-seeded")) return;
  sessionStorage.setItem("start-flow-seeded", "1");
  localStorage.clear();
  indexedDB.deleteDatabase("layercraft-projects");
});
await page.goto(BASE, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);

const results = {};
const check = (key, ok, detail) => {
  results[key] = { pass: !!ok, detail };
};

const storedProject = () =>
  page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open("layercraft-projects", 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (!db.objectStoreNames.contains("projects")) {
      db.close();
      return null;
    }
    const rows = await new Promise((res, rej) => {
      const r = db.transaction("projects", "readonly").objectStore("projects").getAll();
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    db.close();
    return rows[0]?.project ?? null;
  });

const makeDataTransfer = async (name, type) => {
  const handle = await page.evaluateHandle(
    ({ name, type }) => {
      const dt = new DataTransfer();
      // A real 1x1 PNG: the "place as layer" path measures the file, so a fake
      // header would fail before it ever reaches the document.
      const b64 =
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      dt.items.add(new File([bytes], name, { type }));
      return dt;
    },
    { name, type }
  );
  return handle;
};

// ---------- 1. Boots into the workspace ----------
const bodyText = await page.locator("body").innerText();
check(
  "no_start_screen",
  !/Turn one image into editable layers/i.test(bodyText) && !/Recent Local Projects/i.test(bodyText),
  bodyText.slice(0, 120)
);
check("editor_chrome_present", (await page.getByRole("button", { name: "New project" }).count()) === 1);
check("tool_rail_present", (await page.getByRole("button", { name: "Add text" }).count()) === 1);
check("blank_canvas_hint", (await page.getByText("Drop an image to start").count()) === 1);
check("project_name_untitled", /Untitled/.test(bodyText), bodyText.slice(0, 60));
check("blank_canvas_not_persisted", (await storedProject()) === null);
check(
  "blank_canvas_disables_extraction",
  (await page.getByRole("button", { name: "Auto grab" }).isDisabled()) &&
    (await page.getByRole("button", { name: "Extract all" }).isDisabled())
);

// ---------- 2. Drag feedback ----------
const dt = await makeDataTransfer("photo.png", "image/png");
await page.dispatchEvent("main", "dragenter", { dataTransfer: dt });
await page.waitForTimeout(250);
check("drop_overlay_visible", (await page.getByText("Drop to open").count()) === 1);
await page.dispatchEvent("main", "dragleave", { dataTransfer: dt });
await page.waitForTimeout(250);
check("drop_overlay_clears", (await page.getByText("Drop to open").count()) === 0);

// ---------- 3. Dropping an image starts the document ----------
await page.dispatchEvent("main", "dragenter", { dataTransfer: dt });
await page.dispatchEvent("main", "drop", { dataTransfer: dt });
await page.waitForTimeout(1500);
check("upload_called_once", uploadCalls === 1, uploadCalls);
check("canvas_hint_gone", (await page.getByText("Drop an image to start").count()) === 0);
const afterDrop = await page.locator("body").innerText();
check("project_name_from_upload", /photo/.test(afterDrop), afterDrop.slice(0, 80));
const saved = await storedProject();
check("dropped_project_saved", saved?.id === "proj_dropped", saved?.id);
check("dropped_project_keeps_image_size", saved?.width === 640 && saved?.height === 420, `${saved?.width}x${saved?.height}`);
check("dropped_project_has_background", Boolean(saved?.background?.imageUrl?.startsWith("data:image/")));

// ---------- 4. The dropped project survives a reload ----------
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1500);
const afterReload = await page.locator("body").innerText();
check("dropped_project_restored_on_reload", /photo/.test(afterReload) && !/Drop an image to start/.test(afterReload), afterReload.slice(0, 80));
check(
  "extraction_enabled_once_image_exists",
  !(await page.getByRole("button", { name: "Auto grab" }).isDisabled())
);

// ---------- 5. A second drop lands as a layer, not a new document ----------
const dt2 = await makeDataTransfer("photo.png", "image/png");
await page.dispatchEvent("main", "dragenter", { dataTransfer: dt2 });
await page.dispatchEvent("main", "drop", { dataTransfer: dt2 });
await page.waitForTimeout(1200);
const afterSecond = await storedProject();
check("second_drop_adds_layer", afterSecond?.objects?.length === 1, afterSecond?.objects?.length);
check("second_drop_keeps_document", afterSecond?.id === "proj_dropped", afterSecond?.id);
check("second_drop_skips_upload", uploadCalls === 1, uploadCalls);

// ---------- 6. New returns to a blank canvas ----------
await page.getByRole("button", { name: "New project" }).click();
await page.waitForTimeout(400);
await page.getByRole("button", { name: "Start blank canvas" }).click();
await page.waitForTimeout(800);
check("new_returns_to_blank_canvas", (await page.getByText("Drop an image to start").count()) === 1);
const afterNew = await page.locator("body").innerText();
check("new_resets_project_name", /Untitled/.test(afterNew), afterNew.slice(0, 60));
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(1500);
const afterNewReload = await page.locator("body").innerText();
check(
  "new_blank_survives_reload",
  /Untitled/.test(afterNewReload) && /Drop an image to start/.test(afterNewReload),
  afterNewReload.slice(0, 80)
);

// ---------- 7. Import button opens a picker and starts the document ----------
const pngBuffer = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
check("import_button_on_blank_canvas", (await page.getByRole("button", { name: "Import image" }).count()) === 1);
const [chooser] = await Promise.all([
  page.waitForEvent("filechooser"),
  page.getByRole("button", { name: "Import image" }).click(),
]);
await chooser.setFiles({ name: "imported.png", mimeType: "image/png", buffer: pngBuffer });
await page.waitForTimeout(1500);
check("import_calls_upload", uploadCalls === 2, uploadCalls);
const afterImport = await page.locator("body").innerText();
check("import_starts_document", /photo/.test(afterImport) && !/Drop an image to start/.test(afterImport), afterImport.slice(0, 80));

// ---------- 8. Archive entry point exists ----------
await page.keyboard.press("Control+k");
await page.waitForTimeout(500);
const palette = await page.locator("body").innerText();
check(
  "palette_has_open_archive",
  /Open Project Archive/i.test(palette),
  palette.slice(0, 200)
);

await page.screenshot({ path: "evidence/start-flow-blank-2026-12-13.png" });
check("no_page_errors", errors.length === 0, errors.join(" | "));

const failed = Object.entries(results).filter(([, r]) => !r.pass);
console.log(JSON.stringify(results, null, 2));
console.log(`\n${Object.keys(results).length - failed.length}/${Object.keys(results).length} passed`);
if (failed.length) {
  console.log("FAILED:", failed.map(([k]) => k).join(", "));
  process.exitCode = 1;
}
await browser.close();
