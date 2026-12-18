// Tests for the ported sand3d & comfyui-dust frontend engines:
// materials.ts, patterns.ts, joints.ts, and sand3dProgram.ts.
// Usage: node scripts/sand3d-engines-test.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const ts = require("typescript");
const THREE = require("three");

const cache = new Map();
function loadTs(relPath) {
  const full = path.resolve("frontend/src/lib/smart3d", relPath);
  if (cache.has(full)) return cache.get(full);
  const src = fs.readFileSync(full, "utf8");
  const js = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const mod = { exports: {} };
  cache.set(full, mod.exports);
  const localRequire = (id) => {
    if (id === "three") return THREE;
    if (id.startsWith("./")) return loadTs(`${id.slice(2)}.ts`);
    return require(id);
  };
  new Function("module", "exports", "require", js)(mod, mod.exports, localRequire);
  cache.set(full, mod.exports);
  return mod.exports;
}

const { SAND3D_MATERIAL_PRESETS, SAND3D_MATERIAL_LIST, boundRgb } = loadTs("materials.ts");
const { PATTERN_KINDS, evaluatePattern } = loadTs("patterns.ts");
const { cleanAxis, resolveJointValues } = loadTs("joints.ts");
const {
  SAND3D_EXAMPLES,
  checkSand3DProgramPolicy,
  compileSand3DProgram,
} = loadTs("sand3dProgram.ts");

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

// 1. Material presets & RGB bounding
check("33+ sand3d material presets loaded", SAND3D_MATERIAL_LIST.length >= 33, `${SAND3D_MATERIAL_LIST.length}`);
check("brushed_steel preset has metallic=1", SAND3D_MATERIAL_PRESETS.brushed_steel?.metallic === 1);
const bounded = boundRgb([-0.5, 1.8, NaN]);
check("boundRgb clamps and sanitizes channels", bounded[0] === 0 && bounded[1] === 1 && bounded[2] === 0.5);

// 2. Deterministic patterns
check("all 8 pattern kinds present", PATTERN_KINDS.length === 8);
const p1 = evaluatePattern("perlin", 0.25, 0.75, 8, 2, 42);
const p2 = evaluatePattern("perlin", 0.25, 0.75, 8, 2, 42);
check("seeded pattern is bit-deterministic", p1 === p2 && p1 >= 0 && p1 <= 1, `${p1.toFixed(4)}`);
check(
  "every pattern stays in [0, 1]",
  PATTERN_KINDS.every((k) => {
    const v = evaluatePattern(k, 0.37, 0.61, 6, 2, 7);
    return Number.isFinite(v) && v >= 0 && v <= 1;
  })
);

// 3. Kinematic joints & float-dust axis snapping
const cleaned = cleanAxis([1e-9, -1, 1e-8]);
check("cleanAxis snaps 1e-9 dust to 0", cleaned.x === 0 && cleaned.y === -1 && cleaned.z === 0);
const jointVals = resolveJointValues(
  [
    { name: "dial", partId: "dial", kind: "continuous", pivot: [0, 0, 0], axis: [0, 0, 1] },
    { name: "knob", partId: "knob", kind: "continuous", pivot: [0, 0, 0], axis: [0, 0, 1], follows: "dial", ratio: 2 },
    { name: "arm", partId: "arm", kind: "revolute", pivot: [0, 0, 0], axis: [0, 1, 0], range: [-30, 30] },
  ],
  { dial: 45, arm: 120 }
);
check("follower joint multiplies leader by ratio", jointVals.knob === 90);
check("revolute joint clamps to range", jointVals.arm === 30);

// 4. Sand3D program policy + compiler
const badPolicy = checkSand3DProgramPolicy("import os\nos.system('rm -rf /')");
check("sand3d policy blocks os/system", !badPolicy.ok);
const evalPolicy = checkSand3DProgramPolicy("import sand3d as s3d\neval('1')");
check("sand3d policy blocks eval", !evalPolicy.ok);

for (const [key, example] of Object.entries(SAND3D_EXAMPLES)) {
  const compiled = compileSand3DProgram(example.code);
  check(
    `sand3d example '${key}' compiles cleanly`,
    compiled.errors.length === 0 && compiled.parts.length >= 3 && Boolean(compiled.root.userData.sculptRuntime),
    `${compiled.parts.length} parts, ${compiled.joints.length} joints`
  );
}

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
