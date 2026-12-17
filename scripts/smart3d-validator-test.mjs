// Verifies the factory governance policy against a real img2threejs-shaped
// factory. The old "three-only / no document" rule rejected every genuine
// build; this test locks in the corrected policy.
// Usage: node scripts/smart3d-validator-test.mjs
import { createRequire } from "node:module";
import fs from "node:fs";

const require = createRequire(new URL("../frontend/package.json", import.meta.url));
const ts = require("typescript");

const source = fs.readFileSync(
  new URL("../frontend/src/lib/smart3d/validate.ts", import.meta.url),
  "utf8"
);
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const module = { exports: {} };
new Function("module", "exports", js)(module, module.exports);
const { validateFactorySource } = module.exports;

// Mirrors the imports and canvas texture creation of an emitted v2.5.0 factory.
const REAL_SHAPED_SOURCE = `
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
export function createLensModel(options = {}) {
  const canvas = document.createElement('canvas');
  const texture = new THREE.CanvasTexture(canvas);
  const root = new THREE.Group();
  root.userData.sculptRuntime = { nodes: {}, meshes: {}, sockets: {}, colliders: {}, destructionGroups: {} };
  return root;
}
`;

const results = [];
function check(name, ok, detail = "") {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

const real = validateFactorySource(REAL_SHAPED_SOURCE);
check("real-shaped factory accepted", real.ok, real.errors.join(" | "));
check("three/examples imports recorded", real.imports.some((i) => i.includes("RoomEnvironment")));

const withTexture = validateFactorySource(
  REAL_SHAPED_SOURCE + "\nconst t = new THREE.TextureLoader().load(url);\n",
  { allowReferenceTextures: true }
);
check("reference textures allowed by explicit policy", withTexture.ok, withTexture.errors.join(" | "));
check("opt-in recorded as warning", withTexture.warnings.some((w) => w.includes("TextureLoader")));

const withoutOptIn = validateFactorySource(
  REAL_SHAPED_SOURCE + "\nconst t = new THREE.TextureLoader().load(url);\n"
);
check("reference textures blocked by default", !withoutOptIn.ok);

const banned = validateFactorySource(`
import * as THREE from 'three';
export function createBadModel() {
  eval('1');
  fetch('/api');
  document.cookie;
  return new THREE.Group();
}
`);
check("eval blocked", banned.errors.some((e) => e.includes('"eval"')));
check("fetch blocked", banned.errors.some((e) => e.includes('"fetch"')));
check("document.cookie blocked", banned.errors.some((e) => e.includes("document.cookie")));

const wrongImport = validateFactorySource(`
import fs from 'node:fs';
export function createBadModel() { return new THREE.Group(); }
`);
check("non-three import blocked", wrongImport.errors.some((e) => e.includes("node:fs")));

const noFactory = validateFactorySource("import * as THREE from 'three';\nconst x = 1;");
check("missing factory export blocked", !noFactory.ok);

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed === 0 ? 0 : 1);
