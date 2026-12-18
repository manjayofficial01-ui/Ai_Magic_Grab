import * as THREE from "three";

/**
 * Deterministic seeded tileable pattern & PBR map generator ported from
 * `sand3d/implicit.py` and `sand3d/textures.py`.
 *
 * Uses the exact 32-bit hash mixing constants (`2246822519`, `3266489917`,
 * `1597334677`, `3812015801`) so patterns are reproducible and tile seamlessly.
 * Generated textures are marked `userData.shared = true` and cached in an LRU
 * map so they never allocate per frame or leak GPU textures.
 */

export const PATTERN_KINDS = [
  "perlin",
  "ridged",
  "turbulence",
  "cells",
  "creases",
  "strands",
  "bubbles",
  "stripes",
] as const;

export type PatternKind = (typeof PATTERN_KINDS)[number];

export interface PatternTextureMaps {
  bumpMap: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
}

const MAX_PATTERN_CACHE = 32;
const patternCache = new Map<string, PatternTextureMaps>();

function mix32(h: number, seed: number): number {
  let x = (h ^ (seed >>> 0)) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  x = Math.imul(x, 2246822519) >>> 0;
  x = (x ^ (x >>> 13)) >>> 0;
  x = Math.imul(x, 3266489917) >>> 0;
  x = (x ^ (x >>> 16)) >>> 0;
  return x >>> 0;
}

function hash2D(ix: number, iy: number, period: number, seed: number): number {
  const wx = ((ix % period) + period) % period;
  const wy = ((iy % period) + period) % period;
  const h = (Math.imul(wx >>> 0, 1597334677) ^ Math.imul(wy >>> 0, 3812015801)) >>> 0;
  return mix32(h, seed);
}

function unit2D(ix: number, iy: number, period: number, seed: number): number {
  return hash2D(ix, iy, period, seed) / 4294967296;
}

function fade5(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function samplePerlin2D(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const uFade = fade5(fx);
  const vFade = fade5(fy);

  let sum = 0;
  for (let dy = 0; dy <= 1; dy += 1) {
    for (let dx = 0; dx <= 1; dx += 1) {
      const h = hash2D(x0 + dx, y0 + dy, period, seed);
      const angle = (h / 4294967296) * Math.PI * 2;
      const gx = Math.cos(angle);
      const gy = Math.sin(angle);
      const dot = gx * (fx - dx) + gy * (fy - dy);
      const wx = dx ? uFade : 1 - uFade;
      const wy = dy ? vFade : 1 - vFade;
      sum += wx * wy * dot;
    }
  }
  return Math.max(-1, Math.min(1, sum * 1.4));
}

function sampleCells2D(u: number, v: number, period: number, seed: number): number {
  const x = u * period;
  const y = v * period;
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  let minD2 = 10;
  for (let dy = -1; dy <= 1; dy += 1) {
    for (let dx = -1; dx <= 1; dx += 1) {
      const ox = unit2D(x0 + dx, y0 + dy, period, seed + 1013);
      const oy = unit2D(x0 + dx, y0 + dy, period, seed + 2026);
      const rx = dx + ox - fx;
      const ry = dy + oy - fy;
      const d2 = rx * rx + ry * ry;
      if (d2 < minD2) minD2 = d2;
    }
  }
  return 1 - 2 * Math.min(1, Math.sqrt(minD2) / Math.SQRT2);
}

/** Evaluates a tileable `sand3d` pattern in `[0, 1]` at `(u, v)`. */
export function evaluatePattern(
  kind: PatternKind,
  u: number,
  v: number,
  scale = 8,
  octaves = 2,
  seed = 0
): number {
  let value = 0;
  let amp = 1;
  let norm = 0;
  for (let oct = 0; oct < octaves; oct += 1) {
    const period = Math.max(2, Math.round(scale * (1 << oct)));
    const s = seed + oct * 97;
    let n = 0;
    if (kind === "perlin") {
      n = samplePerlin2D(u, v, period, s) * 0.5 + 0.5;
    } else if (kind === "ridged") {
      n = 1 - Math.abs(samplePerlin2D(u, v, period, s));
    } else if (kind === "turbulence") {
      n = Math.abs(samplePerlin2D(u, v, period, s));
    } else if (kind === "cells") {
      n = sampleCells2D(u, v, period, s) * 0.5 + 0.5;
    } else if (kind === "creases") {
      const c = sampleCells2D(u, v, period, s);
      n = Math.abs(c);
    } else if (kind === "strands") {
      const warp = samplePerlin2D(u, v, Math.max(2, Math.round(period * 0.25)), s) * 0.08;
      n = 0.5 + 0.5 * Math.cos(((v + warp) * period * 2) * Math.PI * 2);
      n = Math.pow(n, 2.2);
    } else if (kind === "bubbles") {
      const c = sampleCells2D(u, v, period, s);
      n = Math.max(0, 1 - (1 - (c * 0.5 + 0.5)) * 1.6);
    } else {
      // stripes (brushed metal / directional grain)
      const jitter = samplePerlin2D(u, v * 0.25, period, s) * 0.25;
      n = Math.max(0, Math.min(1, 0.5 + 0.35 * Math.sin(v * period * Math.PI * 2) + jitter));
    }
    value += n * amp;
    norm += amp;
    amp *= 0.5;
  }
  return Math.max(0, Math.min(1, value / Math.max(1e-6, norm)));
}

/**
 * Generates (and LRU-caches) tileable bump & roughness `CanvasTexture`s for a
 * named `sand3d` pattern. Returned textures carry `userData.shared = true`.
 */
export function getPatternMaps(
  kind: PatternKind,
  options: { scale?: number; octaves?: number; seed?: number; size?: number } = {}
): PatternTextureMaps | null {
  if (typeof document === "undefined") return null;
  const scale = options.scale ?? 8;
  const octaves = options.octaves ?? 2;
  const seed = options.seed ?? 0;
  const size = options.size ?? 128;
  const key = `${kind}:${scale}:${octaves}:${seed}:${size}`;

  const existing = patternCache.get(key);
  if (existing) {
    patternCache.delete(key);
    patternCache.set(key, existing);
    return existing;
  }

  const bumpCanvas = document.createElement("canvas");
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bCtx = bumpCanvas.getContext("2d");

  const roughCanvas = document.createElement("canvas");
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rCtx = roughCanvas.getContext("2d");

  if (!bCtx || !rCtx) return null;

  const bImg = bCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  for (let y = 0; y < size; y += 1) {
    const v = y / size;
    for (let x = 0; x < size; x += 1) {
      const u = x / size;
      const val = evaluatePattern(kind, u, v, scale, octaves, seed);
      const bByte = Math.round(val * 255);
      // Roughness map stays centred around mid-high variance so base roughness stays authentic
      const rByte = Math.round((0.65 + val * 0.35) * 255);
      const idx = (y * size + x) * 4;
      bImg.data[idx] = bByte;
      bImg.data[idx + 1] = bByte;
      bImg.data[idx + 2] = bByte;
      bImg.data[idx + 3] = 255;

      rImg.data[idx] = rByte;
      rImg.data[idx + 1] = rByte;
      rImg.data[idx + 2] = rByte;
      rImg.data[idx + 3] = 255;
    }
  }

  bCtx.putImageData(bImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const configure = (tex: THREE.CanvasTexture) => {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 2;
    tex.userData.shared = true;
    tex.needsUpdate = true;
    return tex;
  };

  const maps: PatternTextureMaps = {
    bumpMap: configure(new THREE.CanvasTexture(bumpCanvas)),
    roughnessMap: configure(new THREE.CanvasTexture(roughCanvas)),
  };

  patternCache.set(key, maps);
  while (patternCache.size > MAX_PATTERN_CACHE) {
    const oldestKey = patternCache.keys().next().value;
    if (oldestKey === undefined) break;
    const dropped = patternCache.get(oldestKey);
    patternCache.delete(oldestKey);
    dropped?.bumpMap.dispose();
    dropped?.roughnessMap.dispose();
  }
  return maps;
}
