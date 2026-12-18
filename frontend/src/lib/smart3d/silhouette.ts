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
 * original crop onto the front face. v1.12.0 can add two optional evidence
 * sources: the app's local tonal depth estimate, and a user-supplied side-view
 * cutout. They vary rim thickness and shade the front relief, but hidden
 * surfaces remain inferred. Every camera-style interaction still works, with
 * honest provenance in the UI.
 *
 * See docs/smart3d-img2threejs-2.5.0-research-2026-12-17/README.md §5–6.
 */

export type Point2 = [number, number];

export type SilhouetteGeometrySource =
  | "silhouette"
  | "silhouette+depth"
  | "silhouette+side"
  | "silhouette+depth+side";

export interface SilhouetteSpec {
  /** Outline in centred model coordinates, max dimension 2 units. */
  contour: Point2[];
  /** Sample width/height, kept for provenance. */
  sampleWidth: number;
  sampleHeight: number;
  /** Pixel bounds of the traced contour in the cutout image: [minX, minY, maxX, maxY]. */
  sourceBounds?: [number, number, number, number];
  /** Extrusion depth in model units. */
  depth: number;
  /** How strongly depth evidence changes displacement and relief shading, 0..1. */
  depthStrength?: number;
  /** One 0..1 nearness value per contour point, from the local depth estimate. */
  depthProfile?: number[];
  /** One 0..1 thickness value per contour point, from an optional side-view cutout. */
  sideProfile?: number[];
  /** Asset ref or data URL for the projected front-face texture. */
  textureUrl?: string | null;
  /** Asset ref for the local depth estimate, used as a shared bump texture. */
  depthUrl?: string | null;
  /** Which optional evidence powered the geometry. */
  geometrySource?: SilhouetteGeometrySource;
  /** Human-readable caveat from the depth service, retained in the diffable spec. */
  depthNote?: string | null;
  frontColor: string;
  rimColor: string;
  backColor: string;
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

  let best: Int32Array = new Int32Array(0);
  const queue = new Int32Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i] || visited[i]) continue;
    let head = 0;
    let tail = 0;
    queue[tail++] = i;
    visited[i] = 1;
    while (head < tail) {
      const current = queue[head++];
      const x = current % width;
      const y = (current - x) / width;
      if (x > 0 && mask[current - 1] && !visited[current - 1]) {
        visited[current - 1] = 1;
        queue[tail++] = current - 1;
      }
      if (x < width - 1 && mask[current + 1] && !visited[current + 1]) {
        visited[current + 1] = 1;
        queue[tail++] = current + 1;
      }
      if (y > 0 && mask[current - width] && !visited[current - width]) {
        visited[current - width] = 1;
        queue[tail++] = current - width;
      }
      if (y < height - 1 && mask[current + width] && !visited[current + width]) {
        visited[current + width] = 1;
        queue[tail++] = current + width;
      }
    }
    if (tail > best.length) best = queue.slice(0, tail);
  }

  const kept = new Uint8Array(mask.length);
  for (let i = 0; i < best.length; i += 1) kept[best[i]] = 1;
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
): {
  contour: Point2[];
  sourceBounds: [number, number, number, number];
  alphaCoverage: number;
  componentRatio: number;
} {
  const { mask: kept, kept: count, total } = largestComponent(mask, width, height);
  const raw = traceContour(kept, width, height);
  const simplified = simplifyClosedContour(raw, Math.max(1, Math.min(width, height) * 0.012));
  const sourceBounds = boundsOf(simplified);
  return {
    contour: normalizeContour(simplified, width, height),
    sourceBounds,
    alphaCoverage: total === 0 ? 0 : total / mask.length,
    componentRatio: total === 0 ? 0 : count / total,
  };
}

/** Pixel bounds of a contour, used to map model-space points back to the crop. */
export function boundsOf(points: Point2[]): [number, number, number, number] {
  if (points.length === 0) return [0, 0, 1, 1];
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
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

// --------------------------------------------------------------------------- depth / side evidence

const clamp01 = (value: number): number => Math.max(0, Math.min(1, value));

/** Inverse of `normalizeContour`: model point → pixel inside the cutout image. */
export function contourToSourcePixel(
  point: Point2,
  sourceBounds: [number, number, number, number] | undefined
): Point2 {
  if (!sourceBounds) {
    // Legacy spec without pixel bounds; assume the contour already spans
    // [-1, 1] over the crop, which is how the original normaliser worked.
    return [(point[0] + 1) / 2, (1 - point[1]) / 2];
  }
  const [minX, minY, maxX, maxY] = sourceBounds;
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  const span = Math.max(maxX - minX, maxY - minY, 1);
  const scale = 2 / span;
  return [cx + point[0] / scale, cy - point[1] / scale];
}

/**
 * Samples a 0..1 signal at every contour point. The sampler receives normalised
 * cutout coordinates (u, v), so the same pure function serves depth images,
 * synthetic tests and any future evidence source.
 */
export function sampleProfileAtContour(
  contour: Point2[],
  sourceBounds: [number, number, number, number] | undefined,
  sampler: (u: number, v: number) => number
): number[] {
  if (!sourceBounds) return contour.map((point) => clamp01(sampler(...contourToSourcePixel(point, undefined))));
  const [minX, minY, maxX, maxY] = sourceBounds;
  const spanX = Math.max(1e-6, maxX - minX);
  const spanY = Math.max(1e-6, maxY - minY);
  return contour.map((point) => {
    const [px, py] = contourToSourcePixel(point, sourceBounds);
    return clamp01(sampler((px - minX) / spanX, (py - minY) / spanY));
  });
}

/** Row-wise width of an alpha silhouette, smoothed and normalised to 0..1. */
export function sideWidthProfile(mask: Uint8Array, width: number, height: number): number[] {
  const raw: number[] = [];
  const row = new Uint8Array(width);
  for (let y = 0; y < height; y += 1) {
    row.fill(0);
    let minX = width;
    let maxX = -1;
    for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      row[x] = 1;
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
    }
    raw.push(maxX < 0 ? 0 : (maxX - minX + 1) / width);
  }
  const smoothed = raw.map((_, y) => {
    const a = raw[Math.max(0, y - 1)];
    const b = raw[y];
    const c = raw[Math.min(raw.length - 1, y + 1)];
    return (a + b + c) / 3;
  });
  const max = Math.max(...smoothed, 0);
  if (max <= 0) return smoothed.map(() => 0);
  return smoothed.map((value) => clamp01(value / max));
}

/** Maps a row-wise side profile onto the ordered front contour by Y position. */
export function mapSideProfileToContour(
  contour: Point2[],
  widths: number[]
): number[] {
  if (widths.length === 0) return contour.map(() => 0);
  const ys = contour.map(([, y]) => y);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(1e-6, maxY - minY);
  return ys.map((y) => {
    const row = Math.round((1 - (y - minY) / span) * (widths.length - 1));
    return clamp01(widths[Math.max(0, Math.min(widths.length - 1, row))]);
  });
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

  const { contour, sourceBounds, alphaCoverage, componentRatio } = analyzeMask(mask, width, height);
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
      sourceBounds,
      depth: 0.32,
      depthStrength: 0,
      depthProfile: [],
      sideProfile: [],
      frontColor,
      rimColor: shade(frontColor, 0.62),
      backColor: shade(frontColor, 0.42),
      textureUrl: null,
      depthUrl: null,
      geometrySource: "silhouette",
      depthNote: null,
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

// --------------------------------------------------------------------------- optional evidence sampling

export interface DepthEvidenceInput {
  depthImage: HTMLImageElement | ImageBitmap;
  spec: SilhouetteSpec;
  /** Original image-space bbox of the source cutout. */
  objectBbox: { x: number; y: number; width: number; height: number };
  projectSize: { width: number; height: number };
}

/**
 * Reads the app's local tonal depth preview at every contour point. High
 * grayscale means "near" in the existing depth service, so the returned
 * profile is a nearness score — not a measured distance.
 */
export function sampleDepthEvidence(input: DepthEvidenceInput): { profile: number[] } {
  const { depthImage, spec, objectBbox, projectSize } = input;
  const maxSide = 256;
  const scale = Math.min(1, maxSide / Math.max(depthImage.width, depthImage.height, 1));
  const width = Math.max(8, Math.round(depthImage.width * scale));
  const height = Math.max(8, Math.round(depthImage.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D unavailable for depth sampling.");
  ctx.drawImage(depthImage as CanvasImageSource, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;

  const cutoutWidth = Math.max(1, spec.sampleWidth || objectBbox.width);
  const cutoutHeight = Math.max(1, spec.sampleHeight || objectBbox.height);
  const projectWidth = Math.max(1, projectSize.width);
  const projectHeight = Math.max(1, projectSize.height);

  const sampler = (u: number, v: number): number => {
    const sourceX = u * cutoutWidth;
    const sourceY = v * cutoutHeight;
    const projectX = objectBbox.x + (sourceX / cutoutWidth) * objectBbox.width;
    const projectY = objectBbox.y + (sourceY / cutoutHeight) * objectBbox.height;
    const du = clamp01(projectX / projectWidth);
    const dv = clamp01(projectY / projectHeight);
    const px = Math.min(width - 1, Math.max(0, Math.round(du * (width - 1))));
    const py = Math.min(height - 1, Math.max(0, Math.round(dv * (height - 1))));
    const offset = (py * width + px) * 4;
    return (pixels[offset] + pixels[offset + 1] + pixels[offset + 2]) / (3 * 255);
  };

  return { profile: sampleProfileAtContour(spec.contour, spec.sourceBounds, sampler) };
}

/** Extracts a thickness-by-height profile from a user-supplied side-view cutout. */
export function sampleSideProfileEvidence(
  image: HTMLImageElement | ImageBitmap,
  contour: Point2[],
  maxSide = 160
): number[] {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height, 1));
  const width = Math.max(8, Math.round(image.width * scale));
  const height = Math.max(8, Math.round(image.height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D unavailable for side-view sampling.");
  ctx.drawImage(image as CanvasImageSource, 0, 0, width, height);
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i += 1) mask[i] = pixels[i * 4 + 3] >= 48 ? 1 : 0;
  return mapSideProfileToContour(contour, sideWidthProfile(mask, width, height));
}

// --------------------------------------------------------------------------- texture cache

const textureCache = new Map<string, THREE.CanvasTexture>();
const depthTextureCache = new Map<string, THREE.CanvasTexture>();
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

export function getDepthTexture(ref: string | null | undefined): THREE.CanvasTexture | null {
  if (!ref) return null;
  return depthTextureCache.get(ref) ?? null;
}

export function hasDepthTexture(ref: string | null | undefined): boolean {
  return Boolean(ref && depthTextureCache.has(ref));
}

/** Depth maps are data, not colour: keep them linear and shared across renders. */
export async function primeDepthTexture(ref: string): Promise<THREE.CanvasTexture | null> {
  const cached = depthTextureCache.get(ref);
  if (cached) return cached;
  try {
    const image = await loadCutoutImage(ref);
    const maxSide = 512;
    const scale = Math.min(1, maxSide / Math.max(image.width, image.height, 1));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(8, Math.round(image.width * scale));
    canvas.height = Math.max(8, Math.round(image.height * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const texture = markSharedTexture(new THREE.CanvasTexture(canvas));
    texture.colorSpace = THREE.NoColorSpace;
    texture.anisotropy = 2;
    texture.needsUpdate = true;
    depthTextureCache.set(ref, texture);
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

function specProfile(value: unknown, count: number): number[] {
  if (!Array.isArray(value)) return [];
  const numbers = value
    .filter((item): item is number => typeof item === "number" && Number.isFinite(item))
    .map(clamp01);
  if (numbers.length === count) return numbers;
  if (numbers.length === 0) return [];
  // A resized contour must still get a finite profile; nearest-neighbour
  // resampling keeps the evidence attached to the same angular positions.
  return Array.from({ length: count }, (_, i) => {
    const source = Math.round((i / Math.max(1, count - 1)) * (numbers.length - 1));
    return numbers[source];
  });
}

function depthFactors(
  depth: number,
  depthProfile: number[],
  sideProfile: number[],
  strength: number
): number[] {
  return depthProfile.map((nearness, i) => {
    const relief = 1 + strength * (nearness - 0.5) * 1.2;
    const side = sideProfile.length ? 0.35 + 0.65 * sideProfile[i] : 1;
    return Math.max(0.04, Math.min(1.3, depth * relief * side));
  });
}

/** Flat-shaded side wall whose front/back Z varies around the contour. */
function buildVariableRim(points: Point2[], depths: number[]): THREE.BufferGeometry {
  const positions = new Float32Array(points.length * 18);
  let offset = 0;
  for (let i = 0; i < points.length; i += 1) {
    const next = (i + 1) % points.length;
    const ax = points[i][0];
    const ay = points[i][1];
    const bx = points[next][0];
    const by = points[next][1];
    const az = depths[i] * 0.5;
    const bz = depths[next] * 0.5;
    // Triangle 1: frontA -> frontB -> backB
    positions[offset++] = ax;
    positions[offset++] = ay;
    positions[offset++] = az;
    positions[offset++] = bx;
    positions[offset++] = by;
    positions[offset++] = bz;
    positions[offset++] = bx;
    positions[offset++] = by;
    positions[offset++] = -bz;
    // Triangle 2: frontA -> backB -> backA
    positions[offset++] = ax;
    positions[offset++] = ay;
    positions[offset++] = az;
    positions[offset++] = bx;
    positions[offset++] = by;
    positions[offset++] = -bz;
    positions[offset++] = ax;
    positions[offset++] = ay;
    positions[offset++] = -az;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Uniform 2D spatial bucket index over contour points so front-face vertices
 * find their nearest contour depth in O(1) expected time instead of O(P).
 */
function buildDepthLookup(
  points: Point2[],
  depths: number[],
  minX: number,
  minY: number,
  spanX: number,
  spanY: number
): (x: number, y: number) => number {
  const count = points.length;
  if (count <= 24) {
    return (x, y) => {
      let best = 0;
      let bestDistance = Infinity;
      for (let i = 0; i < count; i += 1) {
        const dx = points[i][0] - x;
        const dy = points[i][1] - y;
        const distance = dx * dx + dy * dy;
        if (distance < bestDistance) {
          bestDistance = distance;
          best = i;
        }
      }
      return depths[best];
    };
  }
  const gridDim = 16;
  const cells: number[][] = Array.from({ length: gridDim * gridDim }, () => []);
  const cellX = (x: number) =>
    Math.max(0, Math.min(gridDim - 1, Math.floor(((x - minX) / spanX) * (gridDim - 1))));
  const cellY = (y: number) =>
    Math.max(0, Math.min(gridDim - 1, Math.floor(((y - minY) / spanY) * (gridDim - 1))));
  for (let i = 0; i < count; i += 1) {
    cells[cellY(points[i][1]) * gridDim + cellX(points[i][0])].push(i);
  }
  return (x, y) => {
    const cx = cellX(x);
    const cy = cellY(y);
    let best = -1;
    let bestDistance = Infinity;
    for (let ring = 0; ring <= 2; ring += 1) {
      const x0 = Math.max(0, cx - ring);
      const x1 = Math.min(gridDim - 1, cx + ring);
      const y0 = Math.max(0, cy - ring);
      const y1 = Math.min(gridDim - 1, cy + ring);
      for (let gy = y0; gy <= y1; gy += 1) {
        for (let gx = x0; gx <= x1; gx += 1) {
          if (ring > 0 && gx > x0 && gx < x1 && gy > y0 && gy < y1) continue;
          const bucket = cells[gy * gridDim + gx];
          for (let b = 0; b < bucket.length; b += 1) {
            const idx = bucket[b];
            const dx = points[idx][0] - x;
            const dy = points[idx][1] - y;
            const d = dx * dx + dy * dy;
            if (d < bestDistance) {
              bestDistance = d;
              best = idx;
            }
          }
        }
      }
      if (best >= 0 && ring >= 1) return depths[best];
    }
    if (best >= 0) return depths[best];
    for (let i = 0; i < count; i += 1) {
      const dx = points[i][0] - x;
      const dy = points[i][1] - y;
      const d = dx * dx + dy * dy;
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    }
    return depths[Math.max(0, best)];
  };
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

  const baseDepth = specDepth(spec.depth);
  const strength = clamp01(
    typeof spec.depthStrength === "number" && Number.isFinite(spec.depthStrength)
      ? spec.depthStrength
      : 0
  );
  const depthProfile = specProfile(spec.depthProfile, points.length);
  const sideProfile = specProfile(spec.sideProfile, points.length);
  const depths = depthFactors(
    baseDepth,
    depthProfile.length ? depthProfile : points.map(() => 0.5),
    sideProfile,
    strength
  );
  const maxDepth = Math.max(...depths, baseDepth);

  const frontColor = specString(spec.frontColor, "#8b93a1");
  const rimColor = specString(spec.rimColor, shade(frontColor, 0.62));
  const backColor = specString(spec.backColor, shade(frontColor, 0.42));
  const texture = getSilhouetteTexture(
    typeof spec.textureUrl === "string" ? spec.textureUrl : null
  );
  const depthTexture = getDepthTexture(
    typeof spec.depthUrl === "string" ? spec.depthUrl : null
  );

  // Front face: project the original crop with planar UVs and lift boundary
  // vertices by the sampled nearness profile. Interior relief comes from the
  // shared depth texture as a bump map — honest 2.5D shading, not invented mesh.
  const frontGeometry = new THREE.ShapeGeometry(shape);
  const position = frontGeometry.getAttribute("position");
  const uv = frontGeometry.getAttribute("uv");
  const nearestDepth = buildDepthLookup(points, depths, minX, minY, spanX, spanY);
  for (let i = 0; i < position.count; i += 1) {
    uv.setXY(i, (position.getX(i) - minX) / spanX, (position.getY(i) - minY) / spanY);
    position.setZ(i, nearestDepth(position.getX(i), position.getY(i)) / 2);
  }
  uv.needsUpdate = true;
  position.needsUpdate = true;
  frontGeometry.computeVertexNormals();

  const frontMaterial = new THREE.MeshStandardMaterial({
    color: texture ? "#ffffff" : frontColor,
    map: texture,
    bumpMap: depthTexture,
    bumpScale: depthTexture ? strength * 0.18 : 0,
    roughness: 0.62,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const frontMesh = new THREE.Mesh(frontGeometry, frontMaterial);

  const rimMesh = new THREE.Mesh(
    buildVariableRim(points, depths),
    new THREE.MeshStandardMaterial({
      color: rimColor,
      roughness: 0.75,
      metalness: 0.02,
      side: THREE.DoubleSide,
    })
  );

  const backMesh = new THREE.Mesh(
    new THREE.ShapeGeometry(shape),
    new THREE.MeshStandardMaterial({ color: backColor, roughness: 0.8, metalness: 0, side: THREE.DoubleSide })
  );
  backMesh.position.z = -maxDepth / 2 - 0.008;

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

  const front = addPart("front", frontMesh, 0, 1);
  const rim = addPart("rim", rimMesh, 0, 0);
  const back = addPart("back", backMesh, 0, 1);

  const axis = new THREE.Object3D();
  axis.name = "front-axis";
  axis.userData.socketId = "front-axis";
  root.add(axis);
  sockets["front-axis"] = axis;

  const face = new THREE.Object3D();
  face.name = "front-face";
  face.userData.socketId = "front-face";
  face.position.z = maxDepth / 2;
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
  description:
    "Extrudes a selected object's own alpha silhouette; optional depth and side-view evidence vary its relief.",
  explodeMode: "coaxial",
  parts: ["front", "rim", "back"],
  defaultSpec: {
    contour: [],
    sampleWidth: 0,
    sampleHeight: 0,
    sourceBounds: [0, 0, 1, 1],
    depth: 0.32,
    depthStrength: 0,
    depthProfile: [],
    sideProfile: [],
    frontColor: "#8b93a1",
    rimColor: "#565d68",
    backColor: "#3a3f47",
    textureUrl: null,
    depthUrl: null,
    geometrySource: "silhouette",
    depthNote: null,
    alphaCoverage: 0,
    componentRatio: 0,
  },
  specParams: [{ key: "depth", label: "Extrusion depth", min: 0.04, max: 1.2, step: 0.02 }],
  specColors: [
    { key: "frontColor", label: "Front" },
    { key: "rimColor", label: "Rim" },
    { key: "backColor", label: "Back" },
  ],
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
      "2.5D silhouette proxy from the cutout alpha — not a photo reconstruction. Optional local depth and side-view evidence vary relief and rim thickness, but hidden sides are still inferred and interior holes are not cut.",
  },
  partEvidence: {
    front: { confidence: 0.9 },
    rim: { confidence: 0.55, geometrySource: "agent-inferred" },
    back: { confidence: 0.3, geometrySource: "agent-inferred" },
  },
  unknowns: ["The object's hidden sides and any interior openings are not present in a single cutout."],
  axisSocketId: "front-axis",
};
