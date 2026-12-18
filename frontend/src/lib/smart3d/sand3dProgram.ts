import * as THREE from "three";
import type { ProceduralModelRuntime } from "./contract";
import type { Smart3DJointKind, Smart3DJointSpec } from "./joints";
import { buildMaterialFromPreset } from "./materials";

/**
 * Pure-TypeScript safe `sand3d` program validator & Three.js compiler.
 *
 * Implements the `comfyui-dust/execute/policy.py` static safety gate + a
 * deterministic recursive-descent AST evaluator for `sand3d` Python-subset
 * programs (`import sand3d as s3d`), compiling directly to a Three.js
 * `THREE.Group` with full `sculptRuntime` (`nodes`, `meshes`, `sockets`,
 * `colliders`, `destructionGroups`) and `joints`.
 *
 * Zero `eval()`, zero `Function()`, zero network or DOM side effects.
 */

const MAX_SOURCE_CHARS = 250_000;
const MAX_STATEMENTS = 5_000;
const MAX_LOOP_ITERATIONS = 512;

const ALLOWED_MODULES = new Set(["sand3d", "sky3d", "math", "random"]);
const DENIED_BUILTINS = new Set([
  "open",
  "exec",
  "eval",
  "compile",
  "__import__",
  "globals",
  "locals",
  "vars",
  "dir",
  "input",
  "getattr",
  "setattr",
  "delattr",
  "breakpoint",
]);
const DENIED_MODULES_OR_NAMES = new Set([
  "os",
  "sys",
  "subprocess",
  "socket",
  "ctypes",
  "shutil",
  "pathlib",
  "urllib",
  "http",
  "requests",
  "pickle",
  "importlib",
  "bpy",
  "bmesh",
]);

export interface Sand3DPolicyResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

export const SAND3D_EXAMPLES: Record<string, { label: string; code: string }> = {
  lamp: {
    label: "Desk Lamp (sand3d)",
    code: `import sand3d as s3d

def desk_lamp(base_d=140, stem_h=240, arm_len=160):
    base = s3d.revolve("base", [(0, 0), (base_d / 2, 0), (base_d * 0.42, 18), (18, 24), (0, 24)])
    s3d.material(base, "painted_metal", color="#23272e")

    stem = s3d.at(s3d.cylinder("stem", 14, stem_h), z=24)
    s3d.material(stem, "brass", color="#c9a24a")

    arm_pivot = s3d.local(stem, 0, 0, stem_h)
    arm = s3d.at(s3d.box("arm", arm_len, 16, 16), x=arm_len / 2 - 12, z=stem_h + 8)
    s3d.material(arm, "painted_metal", color="#c8452d")
    s3d.joint("arm_tilt", arm, arm_pivot, kind="revolute", axis="+Y", range=(-45, 45))

    shade_pivot = s3d.local(arm, arm_len - 18, 0, -4)
    shade = s3d.at(s3d.cone("shade", 96, 72, d2=36), on=shade_pivot, rx=180)
    s3d.material(shade, "ceramic", color="#f2ede4")
    s3d.joint("shade_nod", shade, shade_pivot, kind="revolute", axis="+Y", range=(-35, 35))

    return s3d.assembly("desk_lamp", base, stem, arm, shade)`,
  },
  bracket: {
    label: "Mounting Bracket (sand3d)",
    code: `import sand3d as s3d

def bracket(w=100, d=56, t=10, peg_h=26, count=4):
    plate = s3d.extrude("plate", s3d.rect(w, d, r=6), t)
    s3d.material(plate, "brushed_steel", color="#b4b7bb")

    pegs = s3d.at(s3d.cylinder("peg", 8, peg_h), on=s3d.grid(count, 1, w / (count + 0.5), 0), z=t)
    s3d.material(pegs, "brass", color="#c9a24a")

    flange = s3d.at(s3d.box("flange", 16, d, 42), x=-w / 2 + 8, z=t)
    s3d.material(flange, "painted_metal", color="#2b2d30")

    return s3d.assembly("bracket", plate, flange, *pegs)`,
  },
  turntable: {
    label: "Turntable Assembly (sand3d)",
    code: `import sand3d as s3d

def turntable(plinth_w=180, plinth_d=140, plinth_h=28, platter_d=115):
    plinth = s3d.extrude("plinth", s3d.rect(plinth_w, plinth_d, r=8), plinth_h)
    s3d.material(plinth, "walnut", color="#5e3b25")

    platter = s3d.at(s3d.cylinder("platter", platter_d, 10), x=-16, z=plinth_h + 2)
    s3d.material(platter, "aluminium", color="#c9ccd0")
    s3d.joint("platter_spin", platter, s3d.local(plinth, -16, 0, plinth_h + 2), kind="continuous", axis="+Z")

    tonearm = s3d.at(s3d.box("tonearm", 14, 92, 8), x=56, y=-4, z=plinth_h + 14)
    s3d.material(tonearm, "chrome", color="#e6e8ea")
    s3d.joint("arm_sweep", tonearm, s3d.local(plinth, 56, -42, plinth_h + 14), kind="revolute", axis="+Z", range=(-35, 35))

    return s3d.assembly("turntable", plinth, platter, tonearm)`,
  },
};

export const DEFAULT_SAND3D_CODE = SAND3D_EXAMPLES.lamp.code;

function stripCommentOutsideStrings(line: string): string {
  let quote: string | null = null;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quote) {
      if (ch === "\\" && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "#") return line.slice(0, i);
  }
  return line;
}

/** Static safety policy check mirroring `comfyui-dust/execute/policy.py`. */
export function checkSand3DProgramPolicy(source: string): Sand3DPolicyResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  if (typeof source !== "string" || !source.trim()) {
    return { ok: false, errors: ["Program source is empty."], warnings };
  }
  if (source.length > MAX_SOURCE_CHARS) {
    return { ok: false, errors: [`Program exceeds ${MAX_SOURCE_CHARS} characters.`], warnings };
  }
  if (source.includes("\0")) {
    return { ok: false, errors: ["Program contains a NUL byte."], warnings };
  }

  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i];
    const code = stripCommentOutsideStrings(raw).trim();
    if (!code) continue;

    const impMatch = code.match(/^import\s+([A-Za-z_][\w.]*)(?:\s+as\s+[A-Za-z_]\w*)?$/);
    if (impMatch) {
      const top = impMatch[1].split(".")[0];
      if (!ALLOWED_MODULES.has(top)) {
        errors.push(`Line ${i + 1}: import of '${impMatch[1]}' is not allowed.`);
      }
      continue;
    }
    const fromMatch = code.match(/^from\s+([A-Za-z_][\w.]*)\s+import\s+(.+)$/);
    if (fromMatch) {
      const top = fromMatch[1].split(".")[0];
      if (!ALLOWED_MODULES.has(top)) {
        errors.push(`Line ${i + 1}: import from '${fromMatch[1]}' is not allowed.`);
      }
      if (fromMatch[2].trim() === "*") {
        errors.push(`Line ${i + 1}: wildcard import '*' is not allowed.`);
      }
      continue;
    }
    for (const bad of DENIED_BUILTINS) {
      if (new RegExp(`\\b${bad}\\s*\\(`).test(code)) {
        errors.push(`Line ${i + 1}: builtin '${bad}()' is not available to sand3d programs.`);
      }
    }
    for (const badMod of DENIED_MODULES_OR_NAMES) {
      if (new RegExp(`\\b${badMod}\\b`).test(code)) {
        errors.push(`Line ${i + 1}: '${badMod}' is outside the sand3d program vocabulary.`);
      }
    }
    if (/\b__\w+__\b/.test(code)) {
      errors.push(`Line ${i + 1}: dunder identifier is not allowed.`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

// --------------------------------------------------------------------------- minimal Python-subset expression & statement evaluator

type S3DVal = unknown;

interface S3DProfile {
  kind: "shape";
  shape: THREE.Shape;
  points: [number, number][];
}

interface S3DFrame {
  kind: "frame";
  origin: THREE.Vector3;
  normal: THREE.Vector3;
  up: THREE.Vector3;
  part?: THREE.Object3D;
}

interface S3DObj {
  kind: "obj";
  name: string;
  object: THREE.Object3D;
  materialTag?: {
    kind: string;
    color?: string;
    roughness?: number;
    metallic?: number;
    coat?: number;
    sheen?: number;
    opacity?: number;
    emission?: number;
  };
}

interface S3DHandle {
  kind: "handle";
  root: S3DObj;
  anchors: Record<string, S3DVal>;
}

function isS3DObj(v: unknown): v is S3DObj {
  return Boolean(v && typeof v === "object" && (v as S3DObj).kind === "obj");
}

function isS3DHandle(v: unknown): v is S3DHandle {
  return Boolean(v && typeof v === "object" && (v as S3DHandle).kind === "handle");
}

function isS3DFrame(v: unknown): v is S3DFrame {
  return Boolean(v && typeof v === "object" && (v as S3DFrame).kind === "frame");
}

function isS3DProfile(v: unknown): v is S3DProfile {
  return Boolean(v && typeof v === "object" && (v as S3DProfile).kind === "shape");
}

function splitTopLevel(text: string, sep = ","): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if (ch === sep && depth === 0) {
      out.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = text.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function findTopLevel(text: string, op: string): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i <= text.length - op.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
    else if (depth === 0 && text.slice(i, i + op.length) === op) return i;
  }
  return -1;
}

function findMatchingParen(text: string, openIdx: number): number {
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIdx; i < text.length; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function isSingleStringLiteral(expr: string): boolean {
  const q = expr[0];
  if (q !== "'" && q !== '"') return false;
  for (let i = 1; i < expr.length; i += 1) {
    if (expr[i] === "\\") {
      i += 1;
      continue;
    }
    if (expr[i] === q) return i === expr.length - 1;
  }
  return false;
}

function evalExpr(raw: string, env: Record<string, S3DVal>, fns: Record<string, Callable>): S3DVal {
  const expr = raw.trim();
  if (!expr) return undefined;
  if (expr === "None") return null;
  if (expr === "True") return true;
  if (expr === "False") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(expr)) return Number(expr);
  if (isSingleStringLiteral(expr)) {
    return expr.slice(1, -1);
  }
  if (/^[A-Za-z_]\w*$/.test(expr)) {
    if (expr in env) return env[expr];
    if (expr in fns) return fns[expr];
    throw new Error(`Unknown identifier '${expr}'`);
  }

  // Strip outer balanced parens
  if (expr.startsWith("(") && findMatchingParen(expr, 0) === expr.length - 1) {
    const inner = expr.slice(1, -1);
    const tupleParts = splitTopLevel(inner, ",");
    if (tupleParts.length > 1 || inner.trim().endsWith(",")) {
      return tupleParts.map((p) => evalExpr(p, env, fns));
    }
    return evalExpr(inner, env, fns);
  }

  // List literal
  if (expr.startsWith("[") && expr.endsWith("]")) {
    const inner = expr.slice(1, -1).trim();
    if (!inner) return [];
    return splitTopLevel(inner, ",").map((p) => evalExpr(p, env, fns));
  }

  // Binary + / - (right-to-left outside parens, skipping unary sign)
  for (let i = expr.length - 1; i > 0; i -= 1) {
    const ch = expr[i];
    if (!isAtTopLevel(expr, i)) continue;
    if (ch === "+" || ch === "-") {
      let p = i - 1;
      while (p >= 0 && /\s/.test(expr[p])) p -= 1;
      const prevCh = p >= 0 ? expr[p] : "(";
      if (/[+\-*/,(]/.test(prevCh)) continue;
      const leftStr = expr.slice(0, i).trim();
      if (!leftStr || /[+\-*/eE]$/.test(leftStr)) continue;
      const a = evalExpr(leftStr, env, fns);
      const b = evalExpr(expr.slice(i + 1), env, fns);
      if (ch === "+") {
        if (Array.isArray(a) && Array.isArray(b)) return [...a, ...b];
        if (typeof a === "string" || typeof b === "string") return `${String(a)}${String(b)}`;
        return Number(a) + Number(b);
      }
      return Number(a) - Number(b);
    }
  }

  // Binary * / /
  for (let i = expr.length - 1; i > 0; i -= 1) {
    const ch = expr[i];
    if (!isAtTopLevel(expr, i)) continue;
    if (ch === "*" && expr[i - 1] !== "*" && expr[i + 1] !== "*") {
      const leftStr = expr.slice(0, i).trim();
      if (!leftStr) continue;
      const a = Number(evalExpr(leftStr, env, fns));
      const b = Number(evalExpr(expr.slice(i + 1), env, fns));
      return a * b;
    }
    if (ch === "/" && expr[i - 1] !== "/" && expr[i + 1] !== "/") {
      const a = Number(evalExpr(expr.slice(0, i), env, fns));
      const b = Number(evalExpr(expr.slice(i + 1), env, fns));
      return b === 0 ? 0 : a / b;
    }
  }

  // Unary - / *splat
  if (expr.startsWith("-")) {
    return -Number(evalExpr(expr.slice(1), env, fns));
  }

  // Function call or attribute chain: `a.b(c)` or `fn(args)`
  const callOpen = findCallOpen(expr);
  if (callOpen > 0 && expr.endsWith(")")) {
    const target = expr.slice(0, callOpen).trim();
    const argsText = expr.slice(callOpen + 1, -1);
    const { positional, keyword } = evalArgs(argsText, env, fns);
    const dotIdx = target.lastIndexOf(".");
    if (dotIdx > 0) {
      const ownerExpr = target.slice(0, dotIdx);
      const method = target.slice(dotIdx + 1);
      const owner = evalExpr(ownerExpr, env, fns) as Record<string, Callable>;
      const fn = owner?.[method];
      if (typeof fn !== "function") throw new Error(`'${target}' is not callable`);
      return fn(positional, keyword);
    }
    const fn = evalExpr(target, env, fns);
    if (typeof fn !== "function") throw new Error(`'${target}' is not callable`);
    return (fn as Callable)(positional, keyword);
  }

  // Attribute access: `a.b`
  const dot = lastTopLevelDot(expr);
  if (dot > 0) {
    const owner = evalExpr(expr.slice(0, dot), env, fns) as Record<string, unknown>;
    const attr = expr.slice(dot + 1).trim();
    if (owner && typeof owner === "object" && attr in owner) return owner[attr];
    throw new Error(`Unknown attribute '${attr}'`);
  }

  throw new Error(`Unsupported expression: ${expr}`);
}

function isAtTopLevel(text: string, idx: number): boolean {
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < idx; i += 1) {
    const ch = text[i];
    if (quote) {
      if (ch === "\\" && i + 1 < idx) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
    else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
  }
  return depth === 0 && !quote;
}

function findCallOpen(expr: string): number {
  if (!expr.endsWith(")")) return -1;
  let depth = 0;
  let quote: string | null = null;
  for (let i = expr.length - 1; i >= 0; i -= 1) {
    const ch = expr[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      continue;
    }
    if (ch === ")") depth += 1;
    else if (ch === "(") {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function lastTopLevelDot(expr: string): number {
  for (let i = expr.length - 1; i > 0; i -= 1) {
    if (expr[i] === "." && isAtTopLevel(expr, i)) {
      if (!/\d/.test(expr[i - 1]) || !/\d/.test(expr[i + 1])) return i;
    }
  }
  return -1;
}

function evalArgs(
  argsText: string,
  env: Record<string, S3DVal>,
  fns: Record<string, Callable>
): { positional: S3DVal[]; keyword: Record<string, S3DVal> } {
  const positional: S3DVal[] = [];
  const keyword: Record<string, S3DVal> = {};
  if (!argsText.trim()) return { positional, keyword };
  for (const part of splitTopLevel(argsText, ",")) {
    if (!part) continue;
    if (part.startsWith("*") && !part.startsWith("**")) {
      const val = evalExpr(part.slice(1), env, fns);
      if (Array.isArray(val)) positional.push(...val);
      else positional.push(val);
      continue;
    }
    const eq = findTopLevel(part, "=");
    if (eq > 0 && part[eq - 1] !== "=" && part[eq + 1] !== "=") {
      const key = part.slice(0, eq).trim();
      keyword[key] = evalExpr(part.slice(eq + 1), env, fns);
    } else {
      positional.push(evalExpr(part, env, fns));
    }
  }
  return { positional, keyword };
}

type Callable = (positional: S3DVal[], keyword: Record<string, S3DVal>) => S3DVal;

interface Sand3DCompileResult {
  root: THREE.Group;
  parts: string[];
  joints: Smart3DJointSpec[];
  errors: string[];
}

export function compileSand3DProgram(source: string): Sand3DCompileResult {
  const policy = checkSand3DProgramPolicy(source);
  if (!policy.ok) {
    const empty = new THREE.Group();
    empty.name = "sand3d-invalid";
    empty.userData.sculptRuntime = {
      nodes: {},
      meshes: {},
      sockets: {},
      colliders: {},
      destructionGroups: {},
    } satisfies ProceduralModelRuntime;
    return { root: empty, parts: [], joints: [], errors: policy.errors };
  }

  // Unit scale: sand3d defaults to mm. Scale 100 mm ≈ 1 Three.js scene unit so models
  // fit comfortably inside the standard [3.1, 1.7, 4.6] camera framing.
  let unitToMm = 1.0;
  const SCENE_SCALE = 0.01;
  const toScene = (v: number) => v * unitToMm * SCENE_SCALE;

  const joints: Smart3DJointSpec[] = [];
  const allObjects: S3DObj[] = [];

  const registerObj = (name: string, object: THREE.Object3D): S3DObj => {
    object.name = name;
    object.userData.partId = name;
    const obj: S3DObj = { kind: "obj", name, object };
    allObjects.push(obj);
    return obj;
  };

  const applyMaterialTag = (target: S3DObj, tag: NonNullable<S3DObj["materialTag"]>) => {
    target.materialTag = tag;
    const mat = buildMaterialFromPreset(tag.kind, {
      color: tag.color,
      roughness: tag.roughness,
      metallic: tag.metallic,
      coat: tag.coat,
      sheen: tag.sheen,
      opacity: tag.opacity,
      emission: tag.emission,
      doubleSided: true,
    });
    target.object.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.isMesh) mesh.material = mat;
    });
  };

  const makeDefaultMat = () => buildMaterialFromPreset("plastic", { color: "#9aa1ab", doubleSided: true });

  const makeFrame = (origin = new THREE.Vector3(), normal = new THREE.Vector3(0, 0, 1), part?: THREE.Object3D): S3DFrame => ({
    kind: "frame",
    origin,
    normal: normal.clone().normalize(),
    up: new THREE.Vector3(0, 1, 0),
    part,
  });

  const makeMeshObj = (name: string, geo: THREE.BufferGeometry): S3DObj => {
    const mesh = new THREE.Mesh(geo, makeDefaultMat());
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    const group = new THREE.Group();
    group.add(mesh);
    return registerObj(name, group);
  };

  const s3dLib: Record<string, Callable> = {
    units: ([u]) => {
      const map: Record<string, number> = { mm: 1, cm: 10, m: 1000 };
      if (typeof u === "string" && u in map) unitToMm = map[u];
      return u;
    },
    rect: ([w, d], kw) => {
      const hw = toScene(Number(w)) / 2;
      const hd = toScene(Number(d)) / 2;
      const r = Math.min(toScene(Number(kw.r ?? 0)), hw * 0.95, hd * 0.95);
      const shape = new THREE.Shape();
      if (r > 1e-5) {
        shape.moveTo(-hw + r, -hd);
        shape.lineTo(hw - r, -hd);
        shape.quadraticCurveTo(hw, -hd, hw, -hd + r);
        shape.lineTo(hw, hd - r);
        shape.quadraticCurveTo(hw, hd, hw - r, hd);
        shape.lineTo(-hw + r, hd);
        shape.quadraticCurveTo(-hw, hd, -hw, hd - r);
        shape.lineTo(-hw, -hd + r);
        shape.quadraticCurveTo(-hw, -hd, -hw + r, -hd);
      } else {
        shape.moveTo(-hw, -hd);
        shape.lineTo(hw, -hd);
        shape.lineTo(hw, hd);
        shape.lineTo(-hw, hd);
        shape.closePath();
      }
      return { kind: "shape", shape, points: [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]] } satisfies S3DProfile;
    },
    circle: ([d]) => {
      const r = toScene(Number(d)) / 2;
      const shape = new THREE.Shape();
      shape.absarc(0, 0, Math.max(0.005, r), 0, Math.PI * 2, false);
      return { kind: "shape", shape, points: [] } satisfies S3DProfile;
    },
    ellipse: ([w, d]) => {
      const rx = toScene(Number(w)) / 2;
      const ry = toScene(Number(d)) / 2;
      const shape = new THREE.Shape();
      shape.absellipse(0, 0, Math.max(0.005, rx), Math.max(0.005, ry), 0, Math.PI * 2, false, 0);
      return { kind: "shape", shape, points: [] } satisfies S3DProfile;
    },
    poly: ([pts]) => {
      const arr = Array.isArray(pts) ? pts : [];
      const points = arr
        .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2)
        .map((p) => [toScene(Number(p[0])), toScene(Number(p[1]))] as [number, number]);
      const shape = new THREE.Shape();
      if (points.length >= 2) {
        shape.moveTo(points[0][0], points[0][1]);
        for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
        shape.closePath();
      }
      return { kind: "shape", shape, points } satisfies S3DProfile;
    },
    polygon: ([n, d]) => {
      const sides = Math.max(3, Math.round(Number(n)));
      const r = toScene(Number(d)) / 2;
      const shape = new THREE.Shape();
      const pts: [number, number][] = [];
      for (let i = 0; i < sides; i += 1) {
        const a = (i / sides) * Math.PI * 2;
        const px = Math.cos(a) * r;
        const py = Math.sin(a) * r;
        pts.push([px, py]);
        if (i === 0) shape.moveTo(px, py);
        else shape.lineTo(px, py);
      }
      shape.closePath();
      return { kind: "shape", shape, points: pts } satisfies S3DProfile;
    },
    extrude: ([name, profile, h], kw) => {
      if (!isS3DProfile(profile)) throw new Error("extrude expects a profile");
      const height = Math.max(0.005, toScene(Number(h ?? kw.h ?? 10)));
      const both = Boolean(kw.both);
      const geo = new THREE.ExtrudeGeometry(profile.shape, {
        depth: height,
        bevelEnabled: false,
        curveSegments: 32,
      });
      // sand3d builds along +Z (Three Y-up maps sand3d Z -> Three Y for upright viewing, or keeps Z).
      // Keep Three.js Y-up by rotating -90° around X so sand3d Z becomes Three.js +Y!
      geo.rotateX(-Math.PI / 2);
      if (both) geo.translate(0, -height / 2, 0);
      return makeMeshObj(String(name), geo);
    },
    revolve: ([name, profile], kw) => {
      const rawPts = isS3DProfile(profile)
        ? profile.points
        : Array.isArray(profile)
          ? profile
              .filter((p): p is [number, number] => Array.isArray(p) && p.length >= 2)
              .map((p) => [toScene(Number(p[0])), toScene(Number(p[1]))] as [number, number])
          : [];
      const angle = ((Number(kw.angle ?? 360) * Math.PI) / 180) || Math.PI * 2;
      const outline = rawPts.map(([r, z]) => new THREE.Vector2(Math.max(0, r), z));
      const geo = new THREE.LatheGeometry(outline, 48, 0, angle);
      return makeMeshObj(String(name), geo);
    },
    box: ([name, w, d, h], kw) => {
      const sx = toScene(Number(w ?? kw.w ?? 20));
      const sz = toScene(Number(d ?? kw.d ?? 20));
      const sy = toScene(Number(h ?? kw.h ?? 20));
      const geo = new THREE.BoxGeometry(sx, sy, sz);
      geo.translate(0, sy / 2, 0);
      return makeMeshObj(String(name), geo);
    },
    cylinder: ([name, d, h], kw) => {
      const r = toScene(Number(d ?? kw.d ?? 20)) / 2;
      const height = toScene(Number(h ?? kw.h ?? 20));
      const geo = new THREE.CylinderGeometry(r, r, height, 40);
      geo.translate(0, height / 2, 0);
      return makeMeshObj(String(name), geo);
    },
    cone: ([name, d, h], kw) => {
      const r1 = toScene(Number(d ?? kw.d ?? 20)) / 2;
      const height = toScene(Number(h ?? kw.h ?? 20));
      const r2 = toScene(Number(kw.d2 ?? 0)) / 2;
      const geo = new THREE.CylinderGeometry(r2, r1, height, 40);
      geo.translate(0, height / 2, 0);
      return makeMeshObj(String(name), geo);
    },
    tube: ([name, d, dIn, h], kw) => {
      const rOut = toScene(Number(d ?? kw.d ?? 20)) / 2;
      const rIn = toScene(Number(dIn ?? kw.d_in ?? 10)) / 2;
      const height = toScene(Number(h ?? kw.h ?? 20));
      const pts = [
        new THREE.Vector2(rIn, 0),
        new THREE.Vector2(rOut, 0),
        new THREE.Vector2(rOut, height),
        new THREE.Vector2(rIn, height),
        new THREE.Vector2(rIn, 0),
      ];
      const geo = new THREE.LatheGeometry(pts, 40);
      return makeMeshObj(String(name), geo);
    },
    sphere: ([name, d], kw) => {
      const r = toScene(Number(d ?? kw.d ?? 20)) / 2;
      const geo = new THREE.SphereGeometry(r, 36, 24);
      geo.translate(0, r, 0);
      return makeMeshObj(String(name), geo);
    },
    torus: ([name, d, dWire], kw) => {
      const r = toScene(Number(d ?? kw.d ?? 40)) / 2;
      const tube = toScene(Number(dWire ?? kw.d_wire ?? 8)) / 2;
      const geo = new THREE.TorusGeometry(r, tube, 20, 48);
      geo.rotateX(Math.PI / 2);
      geo.translate(0, tube, 0);
      return makeMeshObj(String(name), geo);
    },
    dome: ([name, d, h], kw) => {
      const r = toScene(Number(d ?? kw.d ?? 20)) / 2;
      const height = toScene(Number(h ?? kw.h ?? 10));
      const geo = new THREE.SphereGeometry(r, 36, 18, 0, Math.PI * 2, 0, Math.PI / 2);
      geo.scale(1, height / Math.max(1e-4, r), 1);
      return makeMeshObj(String(name), geo);
    },
    local: ([ob, x = 0, y = 0, z = 0], kw) => {
      const target = isS3DHandle(ob) ? ob.root : isS3DObj(ob) ? ob : null;
      const ox = toScene(Number(kw.x ?? x));
      const oz = toScene(Number(kw.y ?? y));
      const oy = toScene(Number(kw.z ?? z));
      const world = new THREE.Vector3(ox, oy, oz);
      if (target) {
        target.object.updateMatrixWorld(true);
        world.add(target.object.position);
      }
      return makeFrame(world, new THREE.Vector3(0, 1, 0), target?.object);
    },
    Frame: ([origin, normal]) => {
      const o = Array.isArray(origin) ? origin : [0, 0, 0];
      const n = Array.isArray(normal) ? normal : [0, 0, 1];
      return makeFrame(
        new THREE.Vector3(toScene(Number(o[0])), toScene(Number(o[2])), toScene(Number(o[1]))),
        new THREE.Vector3(Number(n[0]), Number(n[2]), Number(n[1]))
      );
    },
    grid: ([nx, ny = 1, px = 0, py = 0], kw) => {
      const cx = Math.max(1, Math.round(Number(nx ?? kw.nx ?? 1)));
      const cy = Math.max(1, Math.round(Number(ny ?? kw.ny ?? 1)));
      const sx = toScene(Number(px ?? kw.px ?? 0));
      const sy = toScene(Number(py ?? kw.py ?? 0));
      const frames: S3DFrame[] = [];
      for (let ix = 0; ix < cx; ix += 1) {
        for (let iy = 0; iy < cy; iy += 1) {
          const ox = (ix - (cx - 1) / 2) * sx;
          const oz = (iy - (cy - 1) / 2) * sy;
          frames.push(makeFrame(new THREE.Vector3(ox, 0, oz)));
        }
      }
      return frames;
    },
    ring: ([n, r], kw) => {
      const count = Math.max(1, Math.round(Number(n ?? kw.n ?? 1)));
      const rad = toScene(Number(r ?? kw.r ?? 20));
      const startDeg = Number(kw.start ?? 0);
      const spanDeg = Number(kw.angle ?? 360);
      const frames: S3DFrame[] = [];
      for (let i = 0; i < count; i += 1) {
        const a = ((startDeg + (i / count) * spanDeg) * Math.PI) / 180;
        frames.push(makeFrame(new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad)));
      }
      return frames;
    },
    at: ([ob, x, y, z], kw) => {
      if (!isS3DObj(ob)) throw new Error("at expects an object");
      const placeOne = (src: S3DObj, frame?: S3DFrame): S3DObj => {
        const ox = toScene(Number(kw.x ?? x ?? 0));
        const oz = toScene(Number(kw.y ?? y ?? 0));
        const oy = toScene(Number(kw.z ?? z ?? 0));
        if (frame) {
          src.object.position.copy(frame.origin).add(new THREE.Vector3(ox, oy, oz));
        } else {
          src.object.position.set(ox, oy, oz);
        }
        const rx = ((Number(kw.rx ?? 0)) * Math.PI) / 180;
        const rz = ((Number(kw.ry ?? 0)) * Math.PI) / 180;
        const ry = ((Number(kw.rz ?? 0)) * Math.PI) / 180;
        src.object.rotation.set(rx, ry, rz);
        if (typeof kw.scale === "number" && Number.isFinite(kw.scale)) {
          src.object.scale.setScalar(kw.scale);
        }
        return src;
      };
      const on = kw.on;
      if (Array.isArray(on)) {
        return on.map((f, idx) => {
          const cloneObj = ob.object.clone();
          const copy = registerObj(`${ob.name}_${idx + 1}`, cloneObj);
          if (ob.materialTag) applyMaterialTag(copy, ob.materialTag);
          return placeOne(copy, isS3DFrame(f) ? f : undefined);
        });
      }
      return placeOne(ob, isS3DFrame(on) ? on : undefined);
    },
    copy: ([ob, name]) => {
      if (!isS3DObj(ob)) throw new Error("copy expects an object");
      const copy = registerObj(typeof name === "string" ? name : `${ob.name}_copy`, ob.object.clone());
      if (ob.materialTag) applyMaterialTag(copy, ob.materialTag);
      return copy;
    },
    material: ([ob, kind, color], kw) => {
      const targets = Array.isArray(ob) ? ob : [ob];
      const tag = {
        kind: String(kind ?? "plastic"),
        color: typeof (kw.color ?? color) === "string" ? String(kw.color ?? color) : undefined,
        roughness: kw.roughness !== undefined ? Number(kw.roughness) : undefined,
        metallic: kw.metallic !== undefined ? Number(kw.metallic) : undefined,
        coat: kw.coat !== undefined ? Number(kw.coat) : undefined,
        sheen: kw.sheen !== undefined ? Number(kw.sheen) : undefined,
        opacity: kw.opacity !== undefined ? Number(kw.opacity) : undefined,
        emission: kw.emission !== undefined ? Number(kw.emission) : undefined,
      };
      for (const item of targets) {
        if (isS3DObj(item)) applyMaterialTag(item, tag);
      }
      return ob;
    },
    joint: ([name, child, on], kw) => {
      const target = isS3DHandle(child) ? child.root : isS3DObj(child) ? child : null;
      if (!target || !isS3DFrame(on)) throw new Error("joint expects (name, child, frame)");
      const axisStr = String(kw.axis ?? "+Z").toUpperCase();
      const sign = axisStr.startsWith("-") ? -1 : 1;
      const letter = axisStr.replace(/^[+-]/, "");
      // Map sand3d axis (+X, +Y, +Z) -> Three.js Y-up (+X, +Z, +Y)
      const axis: [number, number, number] =
        letter === "X" ? [sign, 0, 0] : letter === "Y" ? [0, 0, sign] : [0, sign, 0];
      const pivotWorld = on.origin.clone();
      const localPivot = pivotWorld.sub(target.object.position);
      const rawRange = Array.isArray(kw.range) && kw.range.length === 2 ? kw.range : null;
      const kind = String(kw.kind ?? "revolute") as Smart3DJointKind;
      const scaleRange = kind === "prismatic" ? toScene(1) : 1;
      joints.push({
        name: String(name),
        partId: target.name,
        kind,
        pivot: [localPivot.x, localPivot.y, localPivot.z],
        axis,
        range: rawRange ? [Number(rawRange[0]) * scaleRange, Number(rawRange[1]) * scaleRange] : null,
        follows: typeof kw.follows === "string" ? kw.follows : null,
        ratio: typeof kw.ratio === "number" ? kw.ratio : 1,
      });
      return child;
    },
    group: ([name, ...children]) => {
      const grp = new THREE.Group();
      for (const c of children.flat()) {
        if (isS3DObj(c)) grp.add(c.object);
      }
      return registerObj(String(name), grp);
    },
    assembly: ([name, ...children], kw) => {
      const grp = new THREE.Group();
      for (const c of children.flat()) {
        if (isS3DObj(c)) grp.add(c.object);
      }
      const rootObj = registerObj(String(name), grp);
      return { kind: "handle", root: rootObj, anchors: kw } satisfies S3DHandle;
    },
    attach: ([handle, name, ...children]) => {
      const rootObj = isS3DHandle(handle) ? handle.root : isS3DObj(handle) ? handle : null;
      if (!rootObj) return null;
      const grp = new THREE.Group();
      for (const c of children.flat()) {
        if (isS3DObj(c)) grp.add(c.object);
      }
      const detail = registerObj(String(name), grp);
      rootObj.object.add(detail.object);
      return detail;
    },
  };

  const mathLib: Record<string, unknown> = {
    pi: Math.PI,
    tau: Math.PI * 2,
    sin: ([x]: S3DVal[]) => Math.sin(Number(x)),
    cos: ([x]: S3DVal[]) => Math.cos(Number(x)),
    tan: ([x]: S3DVal[]) => Math.tan(Number(x)),
    sqrt: ([x]: S3DVal[]) => Math.sqrt(Number(x)),
    abs: ([x]: S3DVal[]) => Math.abs(Number(x)),
    radians: ([x]: S3DVal[]) => (Number(x) * Math.PI) / 180,
    degrees: ([x]: S3DVal[]) => (Number(x) * 180) / Math.PI,
  };

  const builtins: Record<string, Callable> = {
    range: (args) => {
      const start = args.length > 1 ? Number(args[0]) : 0;
      const end = args.length > 1 ? Number(args[1]) : Number(args[0]);
      const step = args.length > 2 ? Number(args[2]) : 1;
      const out: number[] = [];
      for (let v = start; step > 0 ? v < end : v > end; v += step) {
        out.push(v);
        if (out.length >= MAX_LOOP_ITERATIONS) break;
      }
      return out;
    },
    len: ([v]) => (Array.isArray(v) || typeof v === "string" ? v.length : 0),
    min: (args) => Math.min(...args.map(Number)),
    max: (args) => Math.max(...args.map(Number)),
    abs: ([x]) => Math.abs(Number(x)),
    round: ([x]) => Math.round(Number(x)),
    float: ([x]) => Number(x),
    int: ([x]) => Math.trunc(Number(x)),
    str: ([x]) => String(x),
  };

  // Parse top-level functions & execute the first `def` (`sand3d/docs/guidelines.md` rule 1)
  interface PyFunc {
    name: string;
    params: { name: string; defaultExpr?: string }[];
    body: { indent: number; text: string }[];
  }

  const lines = source.split(/\r?\n/);
  const funcDefs: Record<string, PyFunc> = {};
  let firstFuncName: string | null = null;
  let currentFunc: PyFunc | null = null;
  const topLines: string[] = [];

  for (const raw of lines) {
    const stripped = stripCommentOutsideStrings(raw);
    if (!stripped.trim()) continue;
    const indent = raw.length - raw.trimStart().length;
    const trimmed = stripped.trim();
    if (indent === 0) {
      const defMatch = trimmed.match(/^def\s+([A-Za-z_]\w*)\s*\((.*)\)\s*:$/);
      if (defMatch) {
        const params = splitTopLevel(defMatch[2], ",").map((p) => {
          const eq = findTopLevel(p, "=");
          if (eq > 0) return { name: p.slice(0, eq).trim(), defaultExpr: p.slice(eq + 1).trim() };
          return { name: p.trim() };
        });
        currentFunc = { name: defMatch[1], params, body: [] };
        funcDefs[defMatch[1]] = currentFunc;
        if (!firstFuncName) firstFuncName = defMatch[1];
        continue;
      }
      currentFunc = null;
      topLines.push(trimmed);
    } else if (currentFunc) {
      currentFunc.body.push({ indent, text: trimmed });
    }
  }

  const globalEnv: Record<string, S3DVal> = {
    s3d: s3dLib,
    sand3d: s3dLib,
    math: mathLib,
  };
  const fnCallables: Record<string, Callable> = { ...builtins };

  const execBlock = (
    stmts: { indent: number; text: string }[],
    env: Record<string, S3DVal>,
    counter: { n: number }
  ): { returned: boolean; value: S3DVal } => {
    let i = 0;
    while (i < stmts.length) {
      counter.n += 1;
      if (counter.n > MAX_STATEMENTS) throw new Error("Statement budget exceeded");
      const { indent, text } = stmts[i];
      if (text.startsWith("return ")) {
        return { returned: true, value: evalExpr(text.slice(7), env, fnCallables) };
      }
      const forMatch = text.match(/^for\s+([A-Za-z_]\w*)\s+in\s+(.+):$/);
      if (forMatch) {
        const varName = forMatch[1];
        const iterable = evalExpr(forMatch[2], env, fnCallables);
        const body: { indent: number; text: string }[] = [];
        let j = i + 1;
        while (j < stmts.length && stmts[j].indent > indent) {
          body.push(stmts[j]);
          j += 1;
        }
        const items = Array.isArray(iterable) ? iterable : [];
        for (let k = 0; k < Math.min(items.length, MAX_LOOP_ITERATIONS); k += 1) {
          env[varName] = items[k];
          const res = execBlock(body, env, counter);
          if (res.returned) return res;
        }
        i = j;
        continue;
      }
      const augMatch = text.match(/^([A-Za-z_]\w*)\s*(\+=|-=)\s*(.+)$/);
      if (augMatch) {
        const [, name, op, rhs] = augMatch;
        const val = evalExpr(rhs, env, fnCallables);
        if (op === "+=" && Array.isArray(env[name]) && Array.isArray(val)) {
          env[name] = [...(env[name] as S3DVal[]), ...val];
        } else {
          env[name] = op === "+=" ? Number(env[name]) + Number(val) : Number(env[name]) - Number(val);
        }
        i += 1;
        continue;
      }
      const assignEq = findTopLevel(text, "=");
      if (assignEq > 0 && text[assignEq - 1] !== "=" && text[assignEq + 1] !== "=") {
        const lhs = text.slice(0, assignEq).trim();
        const rhsVal = evalExpr(text.slice(assignEq + 1), env, fnCallables);
        if (/^[A-Za-z_]\w*$/.test(lhs)) {
          env[lhs] = rhsVal;
        }
        i += 1;
        continue;
      }
      evalExpr(text, env, fnCallables);
      i += 1;
    }
    return { returned: false, value: null };
  };

  for (const name of Object.keys(funcDefs)) {
    const def = funcDefs[name];
    fnCallables[name] = (pos, kw) => {
      const localEnv: Record<string, S3DVal> = { ...globalEnv };
      def.params.forEach((p, idx) => {
        if (idx < pos.length) localEnv[p.name] = pos[idx];
        else if (p.name in kw) localEnv[p.name] = kw[p.name];
        else if (p.defaultExpr !== undefined) localEnv[p.name] = evalExpr(p.defaultExpr, localEnv, fnCallables);
      });
      const res = execBlock(def.body, localEnv, { n: 0 });
      return res.value;
    };
  }

  try {
    for (const line of topLines) {
      if (line.startsWith("import ") || line.startsWith("from ")) continue;
      execBlock([{ indent: 0, text: line }], globalEnv, { n: 0 });
    }
    let resultVal: S3DVal = null;
    if (firstFuncName && fnCallables[firstFuncName]) {
      resultVal = fnCallables[firstFuncName]([], {});
    }
    const rootObj = isS3DHandle(resultVal)
      ? resultVal.root
      : isS3DObj(resultVal)
        ? resultVal
        : allObjects[allObjects.length - 1];

    const root = new THREE.Group();
    root.name = rootObj?.name ?? "sand3d-program";
    const nodes: Record<string, THREE.Object3D> = {};
    const meshes: Record<string, THREE.Mesh> = {};
    const sockets: Record<string, THREE.Object3D> = {};
    const colliders: Record<string, unknown> = {};
    const destructionGroups: Record<string, THREE.Object3D[]> = {};

    if (rootObj) {
      // Flatten direct children of assembly/group so each named part becomes a selectable Smart3D node.
      const children =
        rootObj.object.children.length > 0 && !rootObj.object.children.every((c) => (c as THREE.Mesh).isMesh)
          ? [...rootObj.object.children]
          : [rootObj.object];
      for (const child of children) {
        const id = child.name || `part_${Object.keys(nodes).length + 1}`;
        child.userData.partId = id;
        child.userData.explodeWeight = 1;
        root.add(child);
        nodes[id] = child;
        colliders[id] = child;
        let firstMesh: THREE.Mesh | null = null;
        child.traverse((m) => {
          if (!firstMesh && (m as THREE.Mesh).isMesh) firstMesh = m as THREE.Mesh;
        });
        if (firstMesh) meshes[id] = firstMesh;
      }
      // Centre model around origin in XZ and rest on Y = -box.min.y * 0.5
      root.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(root);
      if (!box.isEmpty()) {
        const center = box.getCenter(new THREE.Vector3());
        for (const child of Object.values(nodes)) {
          child.position.x -= center.x;
          child.position.y -= center.y;
          child.position.z -= center.z;
        }
      }
    }

    const originSocket = new THREE.Object3D();
    originSocket.name = "assembly-origin";
    originSocket.userData.socketId = "assembly-origin";
    root.add(originSocket);
    sockets["assembly-origin"] = originSocket;

    root.userData.joints = joints;
    root.userData.sculptRuntime = {
      nodes,
      meshes,
      sockets,
      colliders,
      destructionGroups,
    } satisfies ProceduralModelRuntime;

    return { root, parts: Object.keys(nodes), joints, errors: [] };
  } catch (err) {
    const empty = new THREE.Group();
    empty.name = "sand3d-error";
    empty.userData.sculptRuntime = {
      nodes: {},
      meshes: {},
      sockets: {},
      colliders: {},
      destructionGroups: {},
    } satisfies ProceduralModelRuntime;
    return {
      root: empty,
      parts: [],
      joints: [],
      errors: [err instanceof Error ? err.message : "Failed to compile sand3d program."],
    };
  }
}
