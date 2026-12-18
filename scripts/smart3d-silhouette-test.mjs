// Pure-function tests for the arbitrary-object silhouette pipeline.
// Usage: node scripts/smart3d-silhouette-test.mjs
import { createRequire } from "node:module";
import fs from "node:fs";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const ts = require("typescript");
const source = fs.readFileSync(
  new URL("../frontend/src/lib/smart3d/silhouette.ts", import.meta.url),
  "utf8"
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const module = { exports: {} };
const stubRequire = (id) =>
  id === "@/lib/assetStore" ? { resolveAssetUrl: async (ref) => ref } : require(id);
new Function("module", "exports", "require", js)(module, module.exports, stubRequire);
const {
  largestComponent,
  traceContour,
  simplifyContour,
  analyzeMask,
  normalizeContour,
  contourToSourcePixel,
  sampleProfileAtContour,
  sideWidthProfile,
  mapSideProfileToContour,
} = module.exports;

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

// 12x8 mask: a solid 4x3 block plus one stray antialiased island.
const W = 12;
const H = 8;
const mask = new Uint8Array(W * H);
for (let y = 1; y <= 3; y += 1) for (let x = 1; x <= 4; x += 1) mask[y * W + x] = 1;
mask[6 * W + 10] = 1;

const component = largestComponent(mask, W, H);
check("largest component keeps the block", component.kept === 12, `kept ${component.kept}`);
check("stray island rejected", component.total === 13 && component.mask[6 * W + 10] === 0);

const contour = traceContour(component.mask, W, H);
const xs = contour.map(([x]) => x);
const ys = contour.map(([, y]) => y);
check(
  "contour traced around the whole block",
  contour.length >= 6 &&
    Math.min(...xs) === 1 &&
    Math.max(...xs) === 4 &&
    Math.min(...ys) === 1 &&
    Math.max(...ys) === 3,
  `${contour.length} points, bounds x ${Math.min(...xs)}-${Math.max(...xs)}, y ${Math.min(...ys)}-${Math.max(...ys)}`
);
check(
  "contour stays on the boundary",
  contour.every(([x, y]) => component.mask[y * W + x] === 1)
);

const line = [
  [0, 0],
  [1, 0],
  [2, 0],
  [3, 0],
  [4, 0],
];
const simplified = simplifyContour(line, 0.5);
check("collinear points simplified", simplified.length === 2, `${simplified.length} points`);

const analysed = analyzeMask(mask, W, H);
check("coverage measured", Math.abs(analysed.alphaCoverage - 13 / (W * H)) < 1e-9);
check("component ratio measured", Math.abs(analysed.componentRatio - 12 / 13) < 1e-9);
check("analysed contour present", analysed.contour.length >= 6, `${analysed.contour.length} points`);

const normalized = normalizeContour(
  [
    [0, 0],
    [8, 0],
    [8, 4],
    [0, 4],
  ],
  12,
  8
);
const spans = [
  Math.max(...normalized.map((p) => p[0])) - Math.min(...normalized.map((p) => p[0])),
  Math.max(...normalized.map((p) => p[1])) - Math.min(...normalized.map((p) => p[1])),
];
check("contour scaled to 2 units", Math.abs(Math.max(...spans) - 2) < 1e-9, `spans ${spans}`);
check(
  "contour centred",
  Math.abs((Math.min(...normalized.map((p) => p[0])) + Math.max(...normalized.map((p) => p[0]))) / 2) < 1e-9
);

// v1.12.0 depth / side-view evidence helpers.
check(
  "analysed source bounds track the cutout",
  JSON.stringify(analysed.sourceBounds) === JSON.stringify([1, 1, 4, 3]),
  JSON.stringify(analysed.sourceBounds)
);
const firstPixel = contourToSourcePixel(analysed.contour[0], analysed.sourceBounds);
check(
  "normalised contour maps back into the crop",
  firstPixel[0] >= 1 - 1e-9 &&
    firstPixel[0] <= 4 + 1e-9 &&
    firstPixel[1] >= 1 - 1e-9 &&
    firstPixel[1] <= 3 + 1e-9,
  `${firstPixel.map((n) => n.toFixed(2)).join(", ")}`
);
const depthProfile = sampleProfileAtContour(
  analysed.contour,
  analysed.sourceBounds,
  (u, v) => 0.5 * u + 0.5 * v
);
check(
  "depth profile has one bounded sample per contour point",
  depthProfile.length === analysed.contour.length &&
    depthProfile.every((value) => value >= 0 && value <= 1),
  `${depthProfile.length} samples`
);
const sideMask = new Uint8Array(W * H);
for (let y = 1; y <= 6; y += 1) {
  const half = y <= 2 ? 1 : y <= 4 ? 3 : 2;
  for (let x = 4 - half; x <= 4 + half; x += 1) sideMask[y * W + x] = 1;
}
const widths = sideWidthProfile(sideMask, W, H);
check(
  "side profile peaks where the silhouette is widest",
  widths.length === H && Math.abs(Math.max(...widths) - 1) < 1e-9 && widths[0] < widths[3]
);
const mapped = mapSideProfileToContour(
  [
    [0, 1],
    [0, -1],
  ],
  widths
);
check(
  "side profile maps by height onto the front contour",
  mapped.length === 2 && mapped[0] < mapped[1],
  `${mapped.map((n) => n.toFixed(2)).join(", ")}`
);

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
