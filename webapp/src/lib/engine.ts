/**
 * Browser-only image engine for Ai Magic Grab Web.
 *
 * Deterministic, offline, dependency-free: seeded region growing with gradient
 * barriers for object cutouts, connected-component analysis for typography
 * regions, and Telea-style diffusion inpainting for the clean plate. Every
 * operation works on ImageData so nothing ever leaves the browser.
 */

import type { Box, Point } from "../types";

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface ExtractResult {
  /** Transparent RGBA cutout cropped to the object's bounding box. */
  cutout: ImageData;
  /** Alpha mask at full image size (255 inside the object). */
  mask: Uint8ClampedArray;
  /** Bounding box of the detected region in source pixels. */
  box: Box;
  /** 0..1 heuristic confidence from region cohesion and edge strength. */
  confidence: number;
  /** Clean plate after inpainting the object region. */
  plate: ImageData;
}

export interface TextRegion {
  box: Box;
  text: string;
  color: string;
  fontSize: number;
  confidence: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Load an image element from a URL (data URL or blob URL). */
export function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode the image."));
    img.src = url;
  });
}

/** Draw an image into an offscreen canvas and return its pixels. */
export function imageToData(img: HTMLImageElement): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D is unavailable in this browser.");
  ctx.drawImage(img, 0, 0);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

export function dataToUrl(data: ImageData): string {
  const canvas = document.createElement("canvas");
  canvas.width = data.width;
  canvas.height = data.height;
  canvas.getContext("2d")!.putImageData(data, 0, 0);
  return canvas.toDataURL("image/png");
}

export function urlToData(url: string): Promise<ImageData> {
  return loadImage(url).then(imageToData);
}

function colorDistance(a: Uint8ClampedArray, ai: number, b: RGB): number {
  const dr = a[ai] - b.r;
  const dg = a[ai + 1] - b.g;
  const db = a[ai + 2] - b.b;
  // Weighted Euclidean approximates perceptual distance well enough here.
  return Math.sqrt(0.3 * dr * dr + 0.59 * dg * dg + 0.11 * db * db);
}

/** Sobel gradient magnitude at (x, y), normalised to 0..255. */
function gradient(data: Uint8ClampedArray, w: number, h: number, x: number, y: number): number {
  const lum = (px: number, py: number) => {
    const i = (clamp(py, 0, h - 1) * w + clamp(px, 0, w - 1)) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  const gx =
    -lum(x - 1, y - 1) - 2 * lum(x - 1, y) - lum(x - 1, y + 1) +
    lum(x + 1, y - 1) + 2 * lum(x + 1, y) + lum(x + 1, y + 1);
  const gy =
    -lum(x - 1, y - 1) - 2 * lum(x, y - 1) - lum(x + 1, y - 1) +
    lum(x - 1, y + 1) + 2 * lum(x, y + 1) + lum(x + 1, y + 1);
  return Math.min(255, Math.hypot(gx, gy));
}

/**
 * Grab one object from a seed point.
 *
 * Region growing compares each candidate pixel to a running region colour and
 * respects Sobel edges. Brush strokes add/remove seeds; a box constrains the
 * search. The resulting alpha is feathered with a two-band soft edge.
 */
export function grabObject(
  source: ImageData,
  seed: Point,
  options: {
    box?: Box;
    include?: Point[];
    exclude?: Point[];
    tolerance?: number;
    edgeThreshold?: number;
  } = {},
): ExtractResult {
  const { width: w, height: h, data } = source;
  const tolerance = options.tolerance ?? 42;
  const edgeThreshold = options.edgeThreshold ?? 110;
  const visited = new Uint8Array(w * h);
  const mask = new Uint8ClampedArray(w * h);
  const seeds: Point[] = [seed, ...(options.include ?? [])];
  const excluded = new Set((options.exclude ?? []).map((p) => p.y * w + p.x));

  // Seed colour is the median of a small neighbourhood, more robust than one pixel.
  const sx = clamp(Math.round(seed.x), 0, w - 1);
  const sy = clamp(Math.round(seed.y), 0, h - 1);
  const samples: RGB[] = [];
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const i = (clamp(sy + dy, 0, h - 1) * w + clamp(sx + dx, 0, w - 1)) * 4;
      samples.push({ r: data[i], g: data[i + 1], b: data[i + 2] });
    }
  }
  const channel = (key: keyof RGB) => samples.map((s) => s[key]).sort((a, b) => a - b)[12];
  const target: RGB = { r: channel("r"), g: channel("g"), b: channel("b") };

  const inBox = (x: number, y: number) =>
    !options.box ||
    (x >= options.box.x && x < options.box.x + options.box.width &&
      y >= options.box.y && y < options.box.y + options.box.height);

  const queue: number[] = [];
  for (const p of seeds) {
    const px = clamp(Math.round(p.x), 0, w - 1);
    const py = clamp(Math.round(p.y), 0, h - 1);
    const idx = py * w + px;
    if (!visited[idx] && inBox(px, py) && !excluded.has(idx)) {
      visited[idx] = 1;
      queue.push(idx);
    }
  }

  let sumR = 0, sumG = 0, sumB = 0, count = 0;
  const neighbours = [-1, 1, -w, w];
  let head = 0;
  while (head < queue.length) {
    const idx = queue[head++];
    mask[idx] = 255;
    const i = idx * 4;
    sumR += data[i]; sumG += data[i + 1]; sumB += data[i + 2]; count++;
    const running: RGB = { r: sumR / count, g: sumG / count, b: sumB / count };

    for (const n of neighbours) {
      const ni = idx + n;
      if (ni < 0 || ni >= w * h || visited[ni] || excluded.has(ni)) continue;
      const nx = ni % w;
      const ny = (ni / w) | 0;
      // Prevent horizontal wrap at row boundaries.
      if (n === -1 && nx === w - 1) continue;
      if (n === 1 && nx === 0) continue;
      if (!inBox(nx, ny)) continue;
      const ni4 = ni * 4;
      const distToTarget = colorDistance(data, ni4, target);
      const distToRegion = colorDistance(data, ni4, running);
      if (Math.min(distToTarget, distToRegion) > tolerance) continue;
      if (gradient(data, w, h, nx, ny) > edgeThreshold) continue;
      visited[ni] = 1;
      queue.push(ni);
    }
  }

  // Feather: 1px interior shrink + 1px partial-alpha rim, two-band soft edge.
  const feathered = new Uint8ClampedArray(mask);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const idx = y * w + x;
      if (!mask[idx]) continue;
      const interior =
        mask[idx - 1] && mask[idx + 1] && mask[idx - w] && mask[idx + w];
      if (!interior) feathered[idx] = 165;
    }
  }

  // Bounding box from the mask.
  let minX = w, minY = h, maxX = -1, maxY = -1, area = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (feathered[y * w + x]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        area++;
      }
    }
  }
  if (maxX < 0) {
    minX = clamp(sx - 1, 0, w - 1); minY = clamp(sy - 1, 0, h - 1);
    maxX = clamp(sx + 1, 0, w - 1); maxY = clamp(sy + 1, 0, h - 1);
  }
  const bbox: Box = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };

  // Crop the cutout.
  const cutout = new ImageData(bbox.width, bbox.height);
  for (let y = 0; y < bbox.height; y++) {
    for (let x = 0; x < bbox.width; x++) {
      const si = ((bbox.y + y) * w + (bbox.x + x)) * 4;
      const di = (y * bbox.width + x) * 4;
      cutout.data[di] = data[si];
      cutout.data[di + 1] = data[si + 1];
      cutout.data[di + 2] = data[si + 2];
      cutout.data[di + 3] = feathered[(bbox.y + y) * w + (bbox.x + x)];
    }
  }

  const plate = inpaint(source, feathered);
  const coverage = area / (w * h);
  const confidence = clamp(0.62 + Math.min(0.3, count / (w * h) * 4) - Math.min(0.2, coverage), 0.4, 0.98);
  return { cutout, mask: feathered, box: bbox, confidence, plate };
}

/**
 * Telea-style diffusion inpainting. Masked pixels are repeatedly replaced by
 * the average of their known neighbours. Converges quickly for flat and
 * textured backgrounds without reading any external model.
 */
export function inpaint(source: ImageData, mask: Uint8ClampedArray, iterations = 60): ImageData {
  const { width: w, height: h } = source;
  const out = new ImageData(new Uint8ClampedArray(source.data), w, h);
  const known = new Uint8Array(w * h);
  for (let i = 0; i < mask.length; i++) known[i] = mask[i] ? 0 : 1;

  const neighbours = [-1, 1, -w, w];
  for (let pass = 0; pass < iterations; pass++) {
    let filled = 0;
    // Snapshot per pass so propagation is symmetric.
    const snapshot = new Uint8ClampedArray(out.data);
    for (let idx = 0; idx < w * h; idx++) {
      if (known[idx]) continue;
      const x = idx % w;
      let r = 0, g = 0, b = 0, n = 0;
      for (const off of neighbours) {
        const ni = idx + off;
        if (ni < 0 || ni >= w * h) continue;
        if (off === -1 && x === 0) continue;
        if (off === 1 && x === w - 1) continue;
        if (!known[ni]) continue;
        r += snapshot[ni * 4]; g += snapshot[ni * 4 + 1]; b += snapshot[ni * 4 + 2]; n++;
      }
      if (n) {
        out.data[idx * 4] = r / n;
        out.data[idx * 4 + 1] = g / n;
        out.data[idx * 4 + 2] = b / n;
        out.data[idx * 4 + 3] = 255;
        known[idx] = 1;
        filled++;
      }
    }
    if (!filled) break;
  }
  return out;
}

function hex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map((v) => clamp(Math.round(v), 0, 255).toString(16).padStart(2, "0")).join("");
}

/**
 * Detect typography-like regions using local contrast and connected components.
 * Deterministic and provider-free: returns region boxes with sampled ink colour
 * and an estimated font size. The text string is intentionally blank — the
 * desktop app labels unknown glyphs "Text region N" until an OCR provider is set.
 */
export function detectTextRegions(source: ImageData, maxRegions = 12): TextRegion[] {
  const { width: w, height: h, data } = source;
  const lum = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    lum[i] = 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
  }
  // Estimate background luminance from the image border.
  let border = 0, bn = 0;
  for (let x = 0; x < w; x++) { border += lum[x]; border += lum[(h - 1) * w + x]; bn += 2; }
  for (let y = 0; y < h; y++) { border += lum[y * w]; border += lum[y * w + w - 1]; bn += 2; }
  const bg = border / bn;

  const ink = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) ink[i] = Math.abs(lum[i] - bg) > 46 ? 1 : 0;

  const seen = new Uint8Array(w * h);
  const regions: { minX: number; minY: number; maxX: number; maxY: number; count: number }[] = [];
  for (let i = 0; i < w * h; i++) {
    if (!ink[i] || seen[i]) continue;
    const stack = [i];
    seen[i] = 1;
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
    while (stack.length) {
      const idx = stack.pop()!;
      const x = idx % w, y = (idx / w) | 0;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      count++;
      for (const off of [-1, 1, -w, w]) {
        const ni = idx + off;
        if (ni < 0 || ni >= w * h || seen[ni] || !ink[ni]) continue;
        if (off === -1 && x === 0) continue;
        if (off === 1 && x === w - 1) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    regions.push({ minX, minY, maxX, maxY, count });
  }

  // Keep compact components with plausible text aspect ratios, then group
  // glyphs that share a baseline into a single text line.
  const components = regions
    .map((r) => ({
      box: { x: r.minX, y: r.minY, width: r.maxX - r.minX + 1, height: r.maxY - r.minY + 1 },
      count: r.count,
    }))
    .filter((r) => r.box.width >= 3 && r.box.height >= 5 && r.box.height <= h * 0.5 && r.count > 12)
    .sort((a, b) => a.box.y - b.box.y);

  const lines: { box: { x: number; y: number; width: number; height: number }; count: number }[] = [];
  for (const c of components) {
    const line = lines.find((l) => {
      const cy = (l.box.y + l.box.height / 2);
      const cc = c.box.y + c.box.height / 2;
      return Math.abs(cy - cc) < Math.max(l.box.height, c.box.height) * 0.6 &&
        c.box.x < l.box.x + l.box.width + 3 * l.box.height &&
        c.box.x + c.box.width > l.box.x - 3 * c.box.height;
    });
    if (line) {
      const nx = Math.min(line.box.x, c.box.x);
      const ny = Math.min(line.box.y, c.box.y);
      const ex = Math.max(line.box.x + line.box.width, c.box.x + c.box.width);
      const ey = Math.max(line.box.y + line.box.height, c.box.y + c.box.height);
      line.box = { x: nx, y: ny, width: ex - nx, height: ey - ny };
      line.count += c.count;
    } else {
      lines.push({ box: { ...c.box }, count: c.count });
    }
  }
  const candidates = lines
    .filter((l) => l.box.width >= 8 && l.count > 20)
    .sort((a, b) => b.count - a.count)
    .slice(0, maxRegions);

  return candidates.map((r, i) => {
    // Sample the most common dark/light ink colour inside the box.
    const buckets = new Map<string, { n: number; r: number; g: number; b: number }>();
    for (let y = r.box.y; y < r.box.y + r.box.height; y++) {
      for (let x = r.box.x; x < r.box.x + r.box.width; x++) {
        const idx = y * w + x;
        if (!ink[idx]) continue;
        const key = `${data[idx * 4] >> 4},${data[idx * 4 + 1] >> 4},${data[idx * 4 + 2] >> 4}`;
        const entry = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
        entry.n++; entry.r += data[idx * 4]; entry.g += data[idx * 4 + 1]; entry.b += data[idx * 4 + 2];
        buckets.set(key, entry);
      }
    }
    const top = [...buckets.values()].sort((a, b) => b.n - a.n)[0];
    const color = top ? hex(top.r / top.n, top.g / top.n, top.b / top.n) : "#111827";
    return {
      box: r.box,
      text: `Text region ${i + 1}`,
      color,
      fontSize: clamp(r.box.height * 0.86, 8, 200),
      confidence: clamp(0.55 + Math.min(0.35, r.count / 900), 0.4, 0.94),
    };
  });
}

/** Auto-detect up to `max` distinct objects by scanning colour-coherent blobs. */
export function autoDetectObjects(source: ImageData, max = 6): Point[] {
  const { width: w, height: h, data } = source;
  const visited = new Uint8Array(w * h);
  const found: { point: Point; size: number }[] = [];
  const step = Math.max(1, Math.floor(Math.min(w, h) / 90));
  for (let y = step; y < h - step; y += step) {
    for (let x = step; x < w - step; x += step) {
      const idx = y * w + x;
      if (visited[idx]) continue;
      if (gradient(data, w, h, x, y) < 24) continue;
      const seed = { x, y };
      const result = grabObject(source, seed, { tolerance: 34, edgeThreshold: 95 });
      let area = 0;
      for (let i = 0; i < result.mask.length; i++) if (result.mask[i]) area++;
      for (let yy = Math.max(0, y - 10); yy < Math.min(h, y + 10); yy++) {
        for (let xx = Math.max(0, x - 10); xx < Math.min(w, x + 10); xx++) visited[yy * w + xx] = 1;
      }
      if (area > (w * h) * 0.004 && area < (w * h) * 0.6) found.push({ point: seed, size: area });
      if (found.length >= max * 2) break;
    }
    if (found.length >= max * 2) break;
  }
  found.sort((a, b) => b.size - a.size);
  return found.slice(0, max).map((f) => f.point);
}

/** Composite all visible layers into a single ImageData (source pixel size). */
export function composite(
  width: number,
  height: number,
  layers: {
    kind: string;
    dataUrl?: string;
    text?: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    fontSize?: number;
    fontFamily?: string;
    fontWeight?: number;
    fill?: string;
    visible: boolean;
    opacity: number;
  }[],
): Promise<HTMLCanvasElement> {
  return (async () => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    for (const layer of layers) {
      if (!layer.visible) continue;
      ctx.globalAlpha = layer.opacity;
      if (layer.kind === "background" && layer.dataUrl) {
        const img = await loadImage(layer.dataUrl);
        ctx.drawImage(img, 0, 0, width, height);
      } else if (layer.kind === "object" && layer.dataUrl) {
        const img = await loadImage(layer.dataUrl);
        ctx.drawImage(img, layer.x ?? 0, layer.y ?? 0, layer.width ?? img.width, layer.height ?? img.height);
      } else if (layer.kind === "text" && layer.text) {
        const size = layer.fontSize ?? 24;
        ctx.font = `${layer.fontWeight ?? 600} ${size}px ${layer.fontFamily ?? "sans-serif"}`;
        ctx.fillStyle = layer.fill ?? "#111827";
        ctx.textBaseline = "top";
        ctx.fillText(layer.text, layer.x ?? 0, layer.y ?? 0);
      }
    }
    ctx.globalAlpha = 1;
    return canvas;
  })();
}
