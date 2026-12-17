/**
 * Governance gate for procedural factory source.
 *
 * This is the policy the integration spec asked for, corrected against the
 * real img2threejs v2.5.0 emitter (see
 * docs/smart3d-img2threejs-2.5.0-research-2026-12-17/):
 *
 *  - A real factory imports `three` **and** five `three/examples/jsm/*` modules
 *    (RoomEnvironment, EffectComposer, RenderPass, BokehPass, UnrealBloomPass,
 *    OrbitControls) — the old "three only" rule rejected every genuine build.
 *  - A real factory calls `document.createElement('canvas')` to paint procedural
 *    PBR textures — the old blanket `document` ban rejected every genuine build.
 *  - A real factory may call `THREE.TextureLoader().load(url)` when a material
 *    carries reference PBR maps, so "no network at runtime" is not a property
 *    of the format; it is a policy decision the host must make explicitly.
 *
 * What stays banned: eval, Function, fetch, XHR, WebSocket, storage, workers,
 * dynamic import, require, and every `document` member other than
 * `createElement('canvas')`.
 *
 * This is a static guard rail, not a sandbox. Untrusted code still needs an
 * isolated execution boundary; note that a Web Worker pre-check cannot run real
 * factories because they need `document` for canvas textures.
 */

const ALLOWED_IMPORT_PREFIXES = ["three", "three/examples/jsm/", "three/addons/"];

const BANNED_IDENTIFIERS = [
  "eval",
  "Function",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "localStorage",
  "sessionStorage",
  "indexedDB",
  "globalThis",
  "process",
  "require",
  "navigator",
  "importScripts",
  "Worker",
  "SharedWorker",
  "window",
];

/** `document` members a factory may use. Everything else is refused. */
const ALLOWED_DOCUMENT_MEMBERS = new Set(["createElement"]);

export interface FactoryPolicy {
  /**
   * Allow `new THREE.TextureLoader().load(url)`. Off by default: a factory that
   * loads reference maps reaches the network, which the "code-only" promise
   * does not cover.
   */
  allowReferenceTextures?: boolean;
}

export interface FactoryValidation {
  ok: boolean;
  errors: string[];
  warnings: string[];
  /** True when the source carries the emitter's pass-gated draft marker. */
  passGated: boolean;
  /** Module specifiers the source imports, for provenance display. */
  imports: string[];
}

/**
 * Blanks out comments and string/template literals so identifier scanning
 * cannot be fooled by prose (or by a banned word inside a string).
 */
function stripCommentsAndStrings(source: string): string {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += quote;
      i += 1;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") i += 1;
        i += 1;
      }
      out += quote;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function isAllowedImport(specifier: string): boolean {
  return ALLOWED_IMPORT_PREFIXES.some(
    (prefix) => specifier === prefix || specifier.startsWith(prefix)
  );
}

export function validateFactorySource(
  source: string,
  policy: FactoryPolicy = {}
): FactoryValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const imports: string[] = [];

  if (typeof source !== "string" || source.trim().length === 0) {
    return { ok: false, errors: ["Factory source is empty."], warnings, passGated: false, imports };
  }

  const code = stripCommentsAndStrings(source);

  // 1. Static imports: `three` and its example addons only.
  const staticImport = /import\s+[^;()]*?from\s+(['"])([^'"]+)\1/g;
  let match: RegExpExecArray | null;
  while ((match = staticImport.exec(source)) !== null) {
    const specifier = match[2];
    imports.push(specifier);
    if (!isAllowedImport(specifier)) {
      errors.push(
        `Disallowed import "${specifier}". Only "three" and "three/examples/jsm/*" may be imported.`
      );
    }
  }
  const bareImport = /import\s+(['"])([^'"]+)\1/g;
  while ((match = bareImport.exec(source)) !== null) {
    const specifier = match[2];
    imports.push(specifier);
    if (!isAllowedImport(specifier)) {
      errors.push(`Disallowed side-effect import "${specifier}".`);
    }
  }

  // 2. Dynamic import and CommonJS require are refused outright.
  if (/\bimport\s*\(/.test(code)) errors.push("Dynamic import() is not allowed.");
  if (/\brequire\s*\(/.test(code)) errors.push("require() is not allowed.");

  // 3. Banned globals.
  for (const identifier of BANNED_IDENTIFIERS) {
    if (new RegExp(`\\b${identifier}\\b`).test(code)) {
      errors.push(`Disallowed identifier: "${identifier}".`);
    }
  }

  // 4. `document` is allowed for canvas creation only.
  const documentUses = [...code.matchAll(/\bdocument\s*\.\s*([A-Za-z_$][\w$]*)/g)].map((m) => m[1]);
  for (const member of new Set(documentUses)) {
    if (!ALLOWED_DOCUMENT_MEMBERS.has(member)) {
      errors.push(`Disallowed document access: "document.${member}". Only document.createElement('canvas') is permitted.`);
    }
  }
  if (/\bdocument\b(?!\s*\.)/.test(code)) {
    errors.push("Bare `document` reference is not allowed; use document.createElement('canvas').");
  }
  if (documentUses.includes("createElement") && !/createElement\(\s*['"]canvas['"]\s*\)/.test(source)) {
    errors.push("document.createElement may only be called with 'canvas'.");
  }

  // 5. Reference textures reach the network — opt in explicitly.
  if (/\bTextureLoader\s*\(/.test(code)) {
    const message =
      "Factory loads textures with THREE.TextureLoader; reference PBR maps are fetched at runtime.";
    if (policy.allowReferenceTextures) warnings.push(`${message} Allowed by policy.`);
    else errors.push(`${message} Pass { allowReferenceTextures: true } to accept it.`);
  }

  // 6. Must expose a factory function.
  if (!/export\s+function\s+create\w*Model\s*\(/.test(code)) {
    errors.push("Source must export a create<Name>Model(...) factory.");
  }

  const passGated = /pass-gated/i.test(source);
  if (passGated) {
    warnings.push("Source is marked pass-gated: it is a draft that upstream replaces as passes complete.");
  }

  return {
    ok: errors.length === 0,
    errors: [...new Set(errors)],
    warnings: [...new Set(warnings)],
    passGated,
    imports: [...new Set(imports)],
  };
}
