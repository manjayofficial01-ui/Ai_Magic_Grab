import * as THREE from "three";
import { resolveAssetUrl } from "@/lib/assetStore";
import type { ProceduralModelRuntime } from "./contract";
import type { Smart3DModelDef } from "./types";

/**
 * Turns an arbitrary object cutout into a 3D Smart Layer.
 *
 * This is a **silhouette proxy**, not a photo reconstruction: one image cannot
 * reveal hidden surfaces. What is real evidence is the cutout's outline and
 * front-face colour, so the model extrudes that outline and projects the
 * original crop onto the front face. It is split into front/rim/back parts, so
 * every camera-style interaction (orbit, relight, explode, part pick, recolour,
 * tiled export) works for any object — with honest provenance in the UI.
 *
 * See docs/smart3d-img2threejs-2.5.0-research-2026-12-17/README.md §5.
 */

export type Point2 = [number, number];

export interface SilhouetteSpec {
  /** Outline in centred model coordinates, max dimension 2 units. */
  contour: Point2[];
  /** Sample width/height, kept for provenance. */
  sampleWidth: number;
  sampleHeight: number;
  /** Extrusion depth in model units. */
  depth: number;
  frontColor: string;
  rimColor: string;
  backColor: string;
  /** Asset ref or data URL for the projected front-face texture. */
  textureUrl?: string | null;
  /** Evidence about the cutout, used to derive display confidence. */
  alphaCoverage: number;
  componentRatio: number;
}

export interface SampledCutout {
  spec: SilhouetteSpec;
  alphaCoverage: number;
  componentRatio: number;
}

export const SILHOUETTE_MODEL_ID = "object-silhouette";

// --------------------------------------------------------------------------- pure mask analysis

function index(x: number, y: number, width: number): number {
  return y * width + x;
}

/**
 * Keeps only the largest 4-connected foreground component. A single stray
 * antialiased island must never become the object's outline.
 */
export function largestComponent(
  mask: Uint8Array,
  width: number,
  height: number
): { mask: Uint8Array; kept: number; total: number } {
  const visited = new Uint8Array(mask.length);
  let total = 0;
  for (let i = 0; i < mask.length; i += 1) if (mask[i]) total += 1;

  let best: number[] = [];
  const queue = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    const component: number[] = [];
    while (head < tail) {
      const current = queue[head++];
      component.push(current);
      const x = current % width;
      const y = Math.floor(current / width);
      const neighbours = [
        x > 0 ? current - 1 : -1,
        x < width - 1 ? current + 1 : -1,
        y > 0 ? current - width : -1,
        y < height - 1 ? current + width : -1,
      ];
      for (const next of neighbours) {
        if (next >= 0 && mask[next] && !visited[next]) {
          visited[next] = 1;
          queue[tail++] = next;
        }
      }
    }
    if (component.length > best.length) best = component;
  }

  const kept = new Uint8Array(mask.length);
  for (const i of best) kept[i] = 1;
  return { mask: kept, kept: best.length, total };
}

/** Clockwise Moore neighbourhood, starting due west. */
const NEIGHBORS: Point2[] = [
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
];

/**
 * Moore-neighbour boundary tracing of the largest component's outline.
 * Pure function: works on any binary mask, so it can be unit-tested in Node.
 */
export function traceContour(mask: Uint8Array, width: number, height: number): Point2[] {
  let start = -1;
  for (let i = 0; i < mask.length; i += 1) {
    if (mask[i]) {
      start = i;
      break;
    }
  }
  if (start < 0) return [];

  let px = start % width;
  let py = Math.floor(start / width);
  const sx = px;
  const sy = py;
  // The pixel due west of the start is background by construction (the start
  // is the topmost-leftmost foreground pixel), so it is a valid backtrack.
  let direction = 0;
  const contour: Point2[] = [[px, py]];
  const limit = mask.length * 4;

  for (let step = 0; step < limit; step += 1) {
    let moved = false;
    for (let offset = 1; offset <= 8; offset += 1) {
      const nextDirection = (direction + offset) % 8;
      const [dx, dy] = NEIGHBORS[nextDirection];
      const nx = px + dx;
      const ny = py + dy;
      if (nx < 0 || ny < 0 || nx >= width || ny >= height || !mask[index(nx, ny, width)]) continue;
      px = nx;
      py = ny;
      // The new backtrack is the neighbour examined immediately BEFORE the
      // one we moved into (it was background). Moore tracing must resume
      // clockwise from there; using the moved direction skips pixels.
      direction = (nextDirection + 7) % 8;
      contour.push([px, py]);
      moved = true;
      break;
    }
    if (!moved) break;
    if (px === sx && py === sy && contour.length > 3) break;
  }
  return contour;
}

/** Perpendicular distance from `p` to the segment a→b. */
function perpendicularDistance(p: Point2, a: Point2, b: Point2): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy))
  );
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Ramer–Douglas–Peucker simplification. Keeps endpoints, bounded detail. */
export function simplifyContour(points: Point2[], epsilon: number): Point2[] {
  if (points.length <= 3) return points.slice();
  let farthest = 0;
  let farthestIndex = -1;
  const first = points[0];
  const last = points[points.length - 1];
  for (let i = 1; i < points.length - 1; i += 1) {
    const d = perpendicularDistance(points[i], first, last);
    if (d > farthest) {
      farthest = d;
      farthestIndex = i;
    }
  }
  if (farthestIndex >= 0 && farthest > epsilon) {
    const left = simplifyContour(points.slice(0, farthest + 1), epsilon);
    const right = simplifyContour(points.slice(farthest), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/** Centres and scales a pixel contour into model coordinates (max span 2). */
export function normalizeContour(
  contour: Point2[],
  _sampleWidth: number,
  _sampleHeight: number
): Point2[] {
  if (contour.length === 0) return [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of contour) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(y, maxY);
  }
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const scale = 2 / span;
  return contour.map(([x, y]) => [(x - cx) * scale, -(y - cy) * scale] as Point2);
}

/**
 * Full pure analysis of a binary alpha mask: largest component, traced and
 * simplified outline, centred model-space contour and evidence numbers.
 */
export function analyzeMask(
  mask: Uint8Array,
  width: number,
  height: number
): { contour: Point2[]; alphaCoverage: number; componentRatio: number } {
  const { mask: kept, kept: count, total } = largestComponent(mask, width, height);
  const raw = traceContour(kept, width, height);
  const simplified = simplifyClosedContour(raw, Math.max(1, Math.min(width, height) * 0.012));
  return {
    contour: normalizeContour(simplified, width, height),
    alphaCoverage: total === 0 ? 0 : total / mask.length,
    componentRatio: total === 0 ? 0 : count / total,
  };
}

function simplifyClosedContour(points: Point2[], epsilon: number): Point2[] {
  // Closed ring: split at the farthest pair of points so RDP cannot collapse
  // a circle into a single segment.
  if (points.length < 8) return points;
  let first = 0;
  let second = 0;
  let bestDistance = -1;
  for (let i = 0; i < points.length; i += Math.max(1, Math.floor(points.length / 48))) {
    for (let j = i + 1; j < points.length; j += Math.max(1, Math.floor(points.length / 48))) {
      const d =
        (points[j][0] - points[i][0]) ** 2 + (points[j][1] - points[i][1]) ** 2;
      if (d > bestDistance) {
        bestDistance = d;
        first = i;
        second = j;
      }
    }
  }
  const a = points.slice(first, second + 1);
  const b = [...points.slice(second), ...points.slice(0, first + 1)];
  const simplifiedA = simplifyContour(a, epsilon);
  const simplifiedB = simplifyContour(b, epsilon);
  return [...simplifiedA.slice(0, -1), ...simplifiedB.slice(0, -1)];
}

// --------------------------------------------------------------------------- DOM sampling

function quantizeColor(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return `#${[clamp(r), clamp(g), clamp(b)]
    .map((v) => v.toString(16).padStart(2, "0"))
    .join("")}`;
}

function shade(hex: string, factor: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return quantizeColor(r * factor, g * factor, b * factor);
}

/** Samples alpha, dominant colour and evidence from a loaded cutout image. */
export function sampleCutoutImage(
  image: HTMLImageElement | ImageBitmap,
  maxSide = 192
): SampledCutout {
  const sourceWidth = image.width;
  const sourceHeight = image.height;
  const scale = Math.min(1, maxSide / Math.max(sourceWidth, sourceHeight, 1));
  const width = Math.max(8, Math.round(sourceWidth * scale));
  const height = Math.max(8, Math.round(sourceHeight * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D unavailable for silhouette sampling.");
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;

  const mask = new Uint8Array(width * height);
  const buckets = new Map<string, number>();
  for (let i = 0; i < mask.length; i += 1) {
    const r = pixels[i * 4];
    const g = pixels[i * 4 + 1];
    const b = pixels[i * 4 + 2];
    const a = pixels[i * 4 + 3];
    if (a < 48) continue;
    mask[i] = 1;
    const key = `${r >> 4}-${g >> 4}-${b >> 4}`;
    buckets.set(key, (buckets.get(key) ?? 0) + 1);
  }

  const { contour, alphaCoverage, componentRatio } = analyzeMask(mask, width, height);
  let frontColor = "#8b93a1";
  let bestCount = 0;
  for (const [key, count] of buckets) {
    if (count <= bestCount) continue;
    bestCount = count;
    const [r, g, b] = key.split("-").map((part) => (parseInt(part, 16) << 4) + 8);
    frontColor = quantizeColor(r, g, b);
  }

  return {
    spec: {
      contour,
      sampleWidth: sourceWidth,
      sampleHeight: sourceHeight,
      depth: 0.32,
      frontColor,
      rimColor: shade(frontColor, 0.62),
      backColor: shade(frontColor, 0.42),
      textureUrl: null,
      alphaCoverage,
      componentRatio,
    },
    alphaCoverage,
    componentRatio,
  };
}

export async function loadCutoutImage(ref: string): Promise<HTMLImageElement> {
  const url = await resolveAssetUrl(ref);
  if (!url) throw new Error("The layer image could not be resolved.");
  const image = new window.Image();
  image.crossOrigin = "anonymous";
  await new Promise<void>((resolve, reject) => {
    image.onload = () => resolve();
    image.onerror = () => reject(new Error("The layer image could not be loaded."));
    image.src = url;
  });
  return image;
}

// --------------------------------------------------------------------------- texture cache

const textureCache = new Map<string, THREE.CanvasTexture>();
const textureAttempts = new Set<string>();

/** Textures are shared across renders and must not be disposed per frame. */
export function markSharedTexture(texture: THREE.CanvasTexture): THREE.CanvasTexture {
  texture.userData.shared = true;
  return texture;
}

export function getSilhouetteTexture(ref: string | null | undefined): THREE.CanvasTexture | null {
  if (!ref) return null;
  return textureCache.get(ref) ?? null;
}

export function hasSilhouetteTexture(ref: string | null | undefined): boolean {
  return Boolean(ref && textureCache.has(ref));
}

export function hasAttemptedTexture(ref: string | null | undefined): boolean {
  return Boolean(ref && textureAttempts.has(ref));
}

export async function primeSilhouetteTexture(ref: string): Promise<THREE.CanvasTexture | null> {
  const cached = textureCache.get(ref);
  if (cached) return cached;
  textureAttempts.add(ref);
  try {
    const image = await loadCutoutImage(ref);
    const maxSide = 1024;
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(8, Math.round(image.width * scale));
    canvas.height = Math.max(8, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const texture = markSharedTexture(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    texture.needsUpdate = true;
    textureCache.set(ref, texture);
    return texture;
  } catch {
    return null;
  }
}

// --------------------------------------------------------------------------- factory

function specArray(value: unknown): Point2[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(
      (point): point is Point2 =>
        Array.isArray(point) &&
        point.length === 2 &&
        point.every((n) => typeof n === "number" && Number.isFinite(n))
    )
    .map((point) => [point[0], point[1]] as Point2);
}

function specString(value: unknown, fallback: string): string {
  return typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value) ? value : fallback;
}

function specDepth(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.max(0.04, Math.min(1.2, value))
    : 0.32;
}

/**
 * Spec-driven factory. The contour and colours live in the layer's JSON spec,
 * so the model is rebuildable from diffable state with no mesh file and no
 * runtime fetch beyond the already-project-owned cutout asset.
 */
export function createObjectSilhouetteModel(
  spec: Record<string, unknown>,
  _options: { quality?: "interactive" | "final" } = {}
): THREE.Group {
  const points = specArray(spec.contour);
  const root = new THREE.Group();
  root.name = "object-silhouette";

  const nodes: Record<string, THREE.Object3D> = {};
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};
  const destructionGroups: Record<string, THREE.Object3D[]> = {};

  if (points.length < 3) {
    // A malformed spec still produces a valid, inspectable runtime rather
    // than throwing inside the renderer.
    root.userData.sculptRuntime = {
      nodes,
      meshes,
      sockets,
      colliders,
      destructionGroups,
    } satisfies ProceduralModelRuntime;
    return root;
  }

  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i += 1) shape.lineTo(points[i][0], points[i][1]);
  shape.closePath();

  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = Math.max(0.001, maxX - minX);
  const spanY = Math.max(0.001, maxY - minY);

  const depth = specDepth(spec.depth);
  const frontColor = specString(spec.frontColor, "#8b93a1");
  const rimColor = specString(spec.rimColor, shade(frontColor, 0.62));
  const backColor = specString(spec.backColor, shade(frontColor, 0.42));
  const texture = getSilhouetteTexture(
    typeof spec.textureUrl === "string" ? spec.textureUrl : null
  );

  // Front face: project the original crop with planar UVs remapped from the
  // silhouette bounds, so the visible side keeps the object's real colours.
  const frontGeometry = new THREE.ShapeGeometry(shape);
  const position = frontGeometry.getAttribute("position");
  const uv = frontGeometry.getAttribute("uv");
  for (let i = 0; i < position.count; i += 1) {
    uv.setXY(i, (position.getX(i) - minX) / spanX, (position.getY(i) - minY) / spanY);
  }
  uv.needsUpdate = true;

  const frontMaterial = new THREE.MeshStandardMaterial({
    color: texture ? "#ffffff" : frontColor,
    map: texture,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const frontMesh = new THREE.Mesh(frontGeometry, frontMaterial);

  const rimGeometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: Math.min(0.025, depth * 0.12),
    bevelSize: 0.012,
    bevelSegments: 1,
    curveSegments: 1,
  });
  const rimMesh = new THREE.Mesh(
    rimGeometry,
    new THREE.MeshStandardMaterial({ color: rimColor, roughness: 0.75, metalness: 0.02 })
  );
  rimMesh.position.z = -depth / 2;

  const backMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({ color: backColor, roughness: 0.8, metalness: 0, side: THREE.DoubleSide })
  );
  backMesh.position.z = -depth / 2 - 0.008;

  const addPart = (id: string, mesh: THREE.Mesh, z: number, weight: number) => {
    const group = new THREE.Group();
    group.name = id;
    group.userData.partId = id;
    group.userData.explodeWeight = weight;
    group.position.z = z;
    group.add(mesh);
    root.add(group);
    nodes[id] = group;
    meshes[id] = mesh;
    colliders[id] = mesh;
    return group;
  };

  const front = addPart("front", frontMesh, depth / 2 + 0.008, 1);
  const rim = addPart("rim", rimMesh, 0, 0);
  const back = addPart("back", backMesh, -depth / 2 - 0.008, 1);

  const axis = new THREE.Object3D();
  axis.name = "front-axis";
  axis.userData.socketId = "front-axis";
  root.add(axis);
  sockets["front-axis"] = axis;

  const face = new THREE.Object3D();
  face.name = "front-face";
  face.userData.socketId = "front-face";
  face.position.z = depth / 2;
  root.add(face);
  sockets["front-face"] = face;

  destructionGroups.face = [front, back];
  destructionGroups.rim = [rim];

  root.userData.sculptRuntime = {
    nodes,
    meshes,
    sockets,
    colliders,
    destructionGroups,
  } satisfies ProceduralModelRuntime;

  return root;
}

export const OBJECT_SILHOUETTE_DEF: Smart3DModelDef = {
  id: SILHOUETTE_MODEL_ID,
  label: "Object from cutout",
  description: "Extrudes a selected object's own alpha silhouette into an editable 2.5D smart layer.",
  explodeMode: "coaxial",
  parts: ["front", "rim", "back"],
  defaultSpec: {
    contour: [],
    sampleWidth: 0,
    sampleHeight: 0,
    depth: 0.32,
    frontColor: "#8b93a1",
    rimColor: "#565d68",
    backColor: "#3a3f47",
    textureUrl: null,
    alphaCoverage: 0,
    componentRatio: 0,
  },
  defaultCamera: { position: [0, 0.35, 3.4], target: [0, 0, 0], fov: 38 },
  create: createObjectSilhouetteModel,
  arity: "spec",
  requiresSource: true,
  provenance: {
    generator: "app-inferred",
    contractVersion: "2.5.0",
    pass: null,
    draft: false,
    note:
      "2.5D silhouette proxy from the cutout alpha — not a photo reconstruction. Hidden sides are extruded from the visible outline; interior holes are not cut.",
  },
  partEvidence: {
    front: { confidence: 0.9 },
    rim: { confidence: 0.55, geometrySource: "agent-inferred" },
    back: { confidence: 0.3, geometrySource: "agent-inferred" },
  },
  unknowns: ["The object's hidden sides and any interior openings are not present in a single cutout."],
  axisSocketId: "front-axis",
};
