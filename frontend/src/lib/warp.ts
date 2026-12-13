import type {
  PrintFinish,
  SurfaceTopology,
  TextLayer,
  TextWarp,
  WarpCorner,
} from "@/types/project";

export interface Point {
  x: number;
  y: number;
}

export interface WarpRender {
  canvas: HTMLCanvasElement;
  /** Top-left of the canvas in image pixels. */
  x: number;
  y: number;
}

export const SURFACE_TOPOLOGY_OPTIONS: {
  id: SurfaceTopology;
  label: string;
  hint: string;
}[] = [
  { id: "planar_angled", label: "Flat plate", hint: "Signs, book covers, screens" },
  { id: "cylindrical", label: "Cylinder", hint: "Mugs, cans, bottles" },
  { id: "spherical", label: "Ball", hint: "Helmets, round labels" },
  { id: "draped_fabric", label: "Fabric", hint: "T-shirts, tote bags, flags" },
];

export const PRINT_FINISH_OPTIONS: { id: PrintFinish; label: string }[] = [
  { id: "screen_print_matte", label: "Screen print (matte)" },
  { id: "glossy_ceramic_decal", label: "Glossy ceramic decal" },
  { id: "metallic_foil_stamp", label: "Metallic foil stamp" },
  { id: "embossed_debossed", label: "Embossed / debossed" },
  { id: "painted_signage", label: "Painted signage" },
  { id: "glowing_neon", label: "Glowing neon" },
];

/** Arc presets. A positive arc bends the edge down or right. */
const PRESET_ARCS: Record<SurfaceTopology, Omit<TextWarp, "corners" | "topology" | "finish" | "targetMaskUrl" | "targetLabel" | "renderState" | "note">> = {
  planar_angled: { topArc: 0, bottomArc: 0, leftArc: 0, rightArc: 0 },
  cylindrical: { topArc: 0.1, bottomArc: 0.1, leftArc: 0, rightArc: 0 },
  spherical: { topArc: 0.12, bottomArc: -0.12, leftArc: 0.09, rightArc: -0.09 },
  draped_fabric: { topArc: 0.06, bottomArc: -0.04, leftArc: 0.05, rightArc: -0.02 },
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function warpSize(warp: TextWarp): { width: number; height: number } {
  const [tl, tr, br, bl] = warp.corners;
  return {
    width: Math.max(8, (distance(tl, tr) + distance(bl, br)) / 2),
    height: Math.max(8, (distance(tl, bl) + distance(tr, br)) / 2),
  };
}

/** Map (u, v) in 0..1 to the bent surface. Coons patch with straight corners. */
export function coonsPoint(warp: TextWarp, u: number, v: number): Point {
  const [tl, tr, br, bl] = warp.corners;
  const { width, height } = warpSize(warp);
  const bow = Math.sin(Math.PI * clamp(u, 0, 1));
  const bowV = Math.sin(Math.PI * clamp(v, 0, 1));

  const top = { x: lerp(tl.x, tr.x, u), y: lerp(tl.y, tr.y, u) + warp.topArc * height * bow };
  const bottom = {
    x: lerp(bl.x, br.x, u),
    y: lerp(bl.y, br.y, u) + warp.bottomArc * height * bow,
  };
  const left = {
    x: lerp(tl.x, bl.x, v) + warp.leftArc * width * bowV,
    y: lerp(tl.y, bl.y, v),
  };
  const right = {
    x: lerp(tr.x, br.x, v) + warp.rightArc * width * bowV,
    y: lerp(tr.y, br.y, v),
  };

  const bilinearX =
    (1 - u) * (1 - v) * tl.x + u * (1 - v) * tr.x + u * v * br.x + (1 - u) * v * bl.x;
  const bilinearY =
    (1 - u) * (1 - v) * tl.y + u * (1 - v) * tr.y + u * v * br.y + (1 - u) * v * bl.y;

  return {
    x: (1 - v) * top.x + v * bottom.x + (1 - u) * left.x + u * right.x - bilinearX,
    y: (1 - v) * top.y + v * bottom.y + (1 - u) * left.y + u * right.y - bilinearY,
  };
}

export function warpBounds(warp: TextWarp): { x: number; y: number; width: number; height: number } {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const steps = 16;
  for (let i = 0; i <= steps; i += 1) {
    for (let j = 0; j <= steps; j += 1) {
      const point = coonsPoint(warp, i / steps, j / steps);
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

export function translateWarp(warp: TextWarp, dx: number, dy: number): TextWarp {
  return {
    ...warp,
    corners: warp.corners.map((corner) => ({ x: corner.x + dx, y: corner.y + dy })) as [
      WarpCorner,
      WarpCorner,
      WarpCorner,
      WarpCorner,
    ],
  };
}

export function applySurfacePreset(warp: TextWarp, topology: SurfaceTopology): TextWarp {
  return { ...warp, topology, ...PRESET_ARCS[topology] };
}

export function buildSurfacePrompt(layer: TextLayer): string {
  const warp = layer.warp;
  const label = warp?.targetLabel || "the selected object";
  const shape = warp?.topology.replace(/_/g, " ") ?? "flat";
  const finish = (warp?.finish ?? "screen_print_matte").replace(/_/g, " ");
  return [
    `Render the exact text "${layer.text}" on the masked surface of ${label}.`,
    `Typography: ${layer.fontFamily}, weight ${layer.fontWeight}, color ${layer.fill ?? "none"}, ${finish}.`,
    `Surface shape: ${shape}. Warp and foreshorten every letter to follow the surface curve, perspective and folds.`,
    "Keep all unmasked pixels identical. Verify the spelling character by character.",
  ].join(" ");
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split(/\r?\n/)) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let line = words[0];
    for (const word of words.slice(1)) {
      const candidate = `${line} ${word}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        line = candidate;
      } else {
        lines.push(line);
        line = word;
      }
    }
    lines.push(line);
  }
  return lines;
}

function expandTriangle(a: Point, b: Point, c: Point, amount: number): void {
  const cx = (a.x + b.x + c.x) / 3;
  const cy = (a.y + b.y + c.y) / 3;
  const grow = (point: Point) => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const length = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / length) * amount, y: point.y + (dy / length) * amount };
  };
  const ga = grow(a);
  const gb = grow(b);
  const gc = grow(c);
  a.x = ga.x;
  a.y = ga.y;
  b.x = gb.x;
  b.y = gb.y;
  c.x = gc.x;
  c.y = gc.y;
}

function drawTriangle(
  ctx: CanvasRenderingContext2D,
  image: CanvasImageSource,
  s0: Point,
  s1: Point,
  s2: Point,
  d0: Point,
  d1: Point,
  d2: Point
): void {
  const denom = (s1.x - s0.x) * (s2.y - s0.y) - (s2.x - s0.x) * (s1.y - s0.y);
  if (Math.abs(denom) < 1e-6) return;

  const a = ((d1.x - d0.x) * (s2.y - s0.y) - (d2.x - d0.x) * (s1.y - s0.y)) / denom;
  const b = ((d1.y - d0.y) * (s2.y - s0.y) - (d2.y - d0.y) * (s1.y - s0.y)) / denom;
  const c = ((d2.x - d0.x) * (s1.x - s0.x) - (d1.x - d0.x) * (s2.x - s0.x)) / denom;
  const d = ((d2.y - d0.y) * (s1.x - s0.x) - (d1.y - d0.y) * (s2.x - s0.x)) / denom;
  const e = d0.x - a * s0.x - c * s0.y;
  const f = d0.y - b * s0.x - d * s0.y;

  ctx.save();
  ctx.beginPath();
  expandTriangle(d0, d1, d2, 0.6);
  ctx.moveTo(d0.x, d0.y);
  ctx.lineTo(d1.x, d1.y);
  ctx.lineTo(d2.x, d2.y);
  ctx.closePath();
  ctx.clip();
  ctx.transform(a, b, c, d, e, f);
  ctx.drawImage(image, 0, 0);
  ctx.restore();
}

const renderCache = new Map<string, WarpRender>();

/** Drop cached glyph meshes after a font finishes loading. */
export function clearWarpCache(): void {
  renderCache.clear();
}

function cacheKey(layer: TextLayer): string {
  const warp = layer.warp;
  return JSON.stringify({
    text: layer.text,
    family: layer.fontFamily,
    weight: layer.fontWeight,
    style: layer.fontStyle,
    size: layer.fontSize,
    fill: layer.fill,
    align: layer.align,
    lineHeight: layer.lineHeight,
    letterSpacing: layer.letterSpacing,
    corners: warp?.corners,
    arcs: [warp?.topArc, warp?.bottomArc, warp?.leftArc, warp?.rightArc],
  });
}

/**
 * Draw the text into a mesh and warp it. Runs in the browser, so the editor
 * shows the exact pixels that the PNG, PSD and SVG exports use.
 */
export function renderWarpedText(layer: TextLayer): WarpRender | null {
  const warp = layer.warp;
  if (!warp || typeof document === "undefined") return null;

  const key = cacheKey(layer);
  const cached = renderCache.get(key);
  if (cached) return cached;

  const { width: boxWidth, height: boxHeight } = warpSize(warp);
  const sourceWidth = Math.max(16, Math.round(boxWidth));
  const sourceHeight = Math.max(16, Math.round(boxHeight));

  const source = document.createElement("canvas");
  source.width = sourceWidth;
  source.height = sourceHeight;
  const sctx = source.getContext("2d");
  if (!sctx) return null;

  sctx.font = `${layer.fontStyle} ${layer.fontWeight} ${layer.fontSize}px "${layer.fontFamily}", sans-serif`;
  sctx.fillStyle = layer.fill ?? "transparent";
  sctx.textBaseline = "top";
  sctx.textAlign = layer.align;
  const spaced = sctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if (layer.letterSpacing && "letterSpacing" in spaced) {
    spaced.letterSpacing = `${layer.letterSpacing}px`;
  }

  const lines = wrapLines(sctx, layer.text, sourceWidth);
  const lineHeight = layer.fontSize * (layer.lineHeight || 1.1);
  const anchorX = layer.align === "center" ? sourceWidth / 2 : layer.align === "right" ? sourceWidth : 0;
  lines.forEach((line, index) => {
    sctx.fillText(line, anchorX, index * lineHeight);
  });

  const bounds = warpBounds(warp);
  const pad = 2;
  const out = document.createElement("canvas");
  out.width = Math.max(1, Math.ceil(bounds.width + pad * 2));
  out.height = Math.max(1, Math.ceil(bounds.height + pad * 2));
  const ctx = out.getContext("2d");
  if (!ctx) return null;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  const originX = bounds.x - pad;
  const originY = bounds.y - pad;
  ctx.translate(-originX, -originY);

  const cols = clamp(Math.ceil(sourceWidth / 16), 8, 64);
  const rows = clamp(Math.ceil(sourceHeight / 16), 4, 32);

  for (let row = 0; row < rows; row += 1) {
    for (let col = 0; col < cols; col += 1) {
      const u0 = col / cols;
      const u1 = (col + 1) / cols;
      const v0 = row / rows;
      const v1 = (row + 1) / rows;
      const s00 = { x: u0 * sourceWidth, y: v0 * sourceHeight };
      const s10 = { x: u1 * sourceWidth, y: v0 * sourceHeight };
      const s11 = { x: u1 * sourceWidth, y: v1 * sourceHeight };
      const s01 = { x: u0 * sourceWidth, y: v1 * sourceHeight };
      const d00 = coonsPoint(warp, u0, v0);
      const d10 = coonsPoint(warp, u1, v0);
      const d11 = coonsPoint(warp, u1, v1);
      const d01 = coonsPoint(warp, u0, v1);
      drawTriangle(ctx, source, s00, s10, s11, d00, d10, d11);
      drawTriangle(ctx, source, s00, s11, s01, d00, d11, d01);
    }
  }

  const result: WarpRender = { canvas: out, x: originX, y: originY };
  if (renderCache.size >= 48) {
    const oldest = renderCache.keys().next().value;
    if (oldest) renderCache.delete(oldest);
  }
  renderCache.set(key, result);
  return result;
}
