import {
  writePsdBuffer,
  type BlendMode as PsdBlendMode,
  type Layer as PsdLayer,
  type Psd,
} from "ag-psd";
import { resolveAssetUrl } from "@/lib/assetStore";
import { ensureWebFontLoaded } from "@/lib/fonts";
import { getLocalFontDataUrl } from "@/lib/localFonts";
import { createTintedCanvas } from "@/lib/tint";
import { renderWarpedText } from "@/lib/warp";
import type { BlendMode, ObjectLayer, ProjectDocument, TextLayer } from "@/types/project";

export type ExportFormat = "png" | "jpeg" | "webp" | "psd" | "svg" | "png2x";

async function loadImage(url: string): Promise<HTMLImageElement> {
  // Browser-local projects hold `asset://<hash>` refs; resolve them to object
  // URLs before the <img> loader sees them. Backend URLs pass through.
  const resolved = await resolveAssetUrl(url);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image for export: ${url}`));
    img.src = resolved;
  });
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.replace("#", "");
  const num = Number.parseInt(clean, 16);
  if (Number.isNaN(num)) return { r: 17, g: 24, b: 39 };
  return {
    r: (num >> 16) & 255,
    g: (num >> 8) & 255,
    b: num & 255,
  };
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Imported archives are untrusted; never interpolate a raw value into XML attributes. */
function safeNumber(value: unknown, fallback = 0): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/** Backend default for new text layers (`backend/app/schemas/project.py`). */
const DEFAULT_LINE_HEIGHT = 1.2;

/** Tint strength used when a layer carries a tint colour but no explicit strength. */
const DEFAULT_TINT_STRENGTH = 0.8;

/**
 * The canvas renders a layer through Konva with
 * `fontStyle={"${fontStyle} ${fontWeight >= 600 ? "bold" : "normal"}"}`
 * (`frontend/src/components/CanvasStage.tsx`), and Konva builds its context font as
 * `fontStyle + " " + fontVariant + " " + fontSize + "px " + family`. So a weight of
 * 600+ is painted as **bold (700)** and anything below as **normal (400)** on the
 * canvas. The export must reproduce that exact weight, otherwise the same layer
 * measures and paints differently in the file the user receives.
 */
function canvasFontWeight(layer: TextLayer): "bold" | "normal" {
  return safeNumber(layer.fontWeight, 400) >= 600 ? "bold" : "normal";
}

/** Canvas font used to both measure and paint text, so wrapping matches the paint. */
function textFontString(layer: TextLayer): string {
  return `${layer.fontStyle} ${canvasFontWeight(layer)} ${safeNumber(layer.fontSize, 24)}px "${layer.fontFamily}", sans-serif`;
}

/** Letter spacing is only honoured by Chromium-based canvas engines. */
function setLetterSpacing(ctx: CanvasRenderingContext2D, spacing: number): void {
  if (!("letterSpacing" in ctx)) return;
  ctx.letterSpacing = `${spacing}px`;
}

/** Break opportunity for Konva's word wrap: a space or a dash ends a line. */
interface WrapChunk {
  /** Text inserted before the chunk when it is appended to the current line. */
  separator: string;
  text: string;
}

/** Split a source line into the chunks Konva is allowed to break between. */
function wrapChunks(source: string): WrapChunk[] {
  const chunks: WrapChunk[] = [];
  source.split(" ").forEach((word, wordIndex) => {
    const separator = wordIndex === 0 ? "" : " ";
    const pieces = word.match(/[^-]*-+|[^-]+/g);
    if (!pieces) {
      chunks.push({ separator, text: "" });
      return;
    }
    pieces.forEach((piece, pieceIndex) => {
      chunks.push({ separator: pieceIndex === 0 ? separator : "", text: piece });
    });
  });
  return chunks;
}

/**
 * Reproduce Konva's text layout (Konva 9 `Text`: `wrap: "word"`, `verticalAlign: "top"`,
 * `padding: 0`): every source line is greedily wrapped at `layer.width`, breaking on
 * spaces and dashes, so the exported line breaks match the ones rendered on canvas.
 *
 * A word that is wider than the box keeps its own line instead of being split, which
 * is the one deliberate deviation from Konva (Konva breaks such a word per character).
 */
function layoutTextLines(ctx: CanvasRenderingContext2D, layer: TextLayer): string[] {
  const width = safeNumber(layer.width, 0);
  const letterSpacing = safeNumber(layer.letterSpacing, 0);
  // Konva measures with an auto width (no wrapping) when the node has no width.
  const maxWidth = width > 0 ? width : Number.POSITIVE_INFINITY;

  ctx.save();
  ctx.font = textFontString(layer);
  // Measure without letter spacing and add it per character, exactly like Konva's
  // `Text._getTextWidth`, so the measurement is identical on every engine.
  setLetterSpacing(ctx, 0);
  const measure = (text: string): number =>
    ctx.measureText(text).width + letterSpacing * text.length;

  const lines: string[] = [];
  for (const source of String(layer.text ?? "").split(/\r?\n/)) {
    if (source.trim() === "") {
      // A blank source line stays a blank rendered line.
      lines.push(measure(source) <= maxWidth ? source : "");
      continue;
    }
    if (measure(source) <= maxWidth) {
      lines.push(source);
      continue;
    }
    let current = "";
    for (const chunk of wrapChunks(source)) {
      const candidate = current === "" ? chunk.text : current + chunk.separator + chunk.text;
      if (current !== "" && measure(candidate) > maxWidth) {
        lines.push(current.trimEnd());
        current = chunk.text.trimStart();
      } else {
        current = candidate;
      }
    }
    if (current !== "") lines.push(current.trimEnd());
  }
  ctx.restore();
  return lines;
}

/** Line height in pixels, using the backend default when the layer has no value. */
function lineHeightPx(layer: TextLayer): number {
  const lineHeight = safeNumber(layer.lineHeight, 0) || DEFAULT_LINE_HEIGHT;
  return safeNumber(layer.fontSize, 24) * lineHeight;
}

/** Horizontal anchor of a text box, matching Konva's per-line alignment. */
function textAnchorX(layer: TextLayer): number {
  const width = safeNumber(layer.width, 0);
  return layer.align === "center" ? width / 2 : layer.align === "right" ? width : 0;
}

/** True when the layer carries a tint that should be applied. */
function appliesTint(layer: ObjectLayer): boolean {
  return Boolean(layer.tint) && (layer.tintStrength ?? DEFAULT_TINT_STRENGTH) > 0;
}

let measuringContext: CanvasRenderingContext2D | null | undefined;

/** Off-screen context used only to measure text for the SVG export. */
function getMeasuringContext(): CanvasRenderingContext2D | null {
  if (measuringContext === undefined) {
    const canvas = document.createElement("canvas");
    canvas.width = 1;
    canvas.height = 1;
    measuringContext = canvas.getContext("2d");
  }
  return measuringContext;
}

/** Loads an image, returning null when there is no usable URL or the asset fails. */
async function loadImageOrNull(url: string | null | undefined): Promise<HTMLImageElement | null> {
  if (!url) return null;
  try {
    return await loadImage(url);
  } catch {
    return null;
  }
}

const SVG_BLEND_MODES: Record<BlendMode, string> = {
  "source-over": "normal",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
};

const PSD_BLEND_MODES: Record<BlendMode, PsdBlendMode> = {
  "source-over": "normal",
  multiply: "multiply",
  screen: "screen",
  overlay: "overlay",
  darken: "darken",
  lighten: "lighten",
};

function blendFor(mode: BlendMode | undefined): BlendMode {
  return mode && mode in SVG_BLEND_MODES ? mode : "source-over";
}

async function imageToDataUrl(url: string): Promise<string> {
  const resp = await fetch(url);
  if (!resp.ok) throw new Error(`Could not read export asset (${resp.status}).`);
  const blob = await resp.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not encode an export asset."));
    reader.readAsDataURL(blob);
  });
}

function drawTextToContext(
  ctx: CanvasRenderingContext2D,
  layer: TextLayer,
  offsetX = 0,
  offsetY = 0
): void {
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  ctx.translate(layer.x - offsetX, layer.y - offsetY);
  if (layer.rotation !== 0) {
    ctx.rotate((layer.rotation * Math.PI) / 180);
  }
  ctx.font = textFontString(layer);
  ctx.fillStyle = layer.fill ?? "transparent";
  // Konva draws with `textBaseline: "middle"` because `Konva._fixTextRendering` is false.
  ctx.textBaseline = "middle";
  ctx.textAlign = layer.align;
  setLetterSpacing(ctx, safeNumber(layer.letterSpacing, 0));

  const lines = layoutTextLines(ctx, layer);
  const linePx = lineHeightPx(layer);
  const anchorX = textAnchorX(layer);

  lines.forEach((line, idx) => {
    ctx.fillText(line, anchorX, idx * linePx + linePx / 2);
  });
  ctx.restore();
}

function drawObjectToContext(
  ctx: CanvasRenderingContext2D,
  layer: ObjectLayer,
  image: HTMLImageElement,
  shadow?: HTMLImageElement | null
): void {
  const hasTone =
    (layer.brightness ?? 0) !== 0 ||
    (layer.contrast ?? 0) !== 0 ||
    (layer.saturation ?? 0) !== 0;
  const source =
    appliesTint(layer) || hasTone
      ? createTintedCanvas(image, layer.tint, layer.tintStrength ?? DEFAULT_TINT_STRENGTH, {
          brightness: layer.brightness,
          contrast: layer.contrast,
          saturation: layer.saturation,
        })
      : image;
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  if (layer.blendMode && layer.blendMode !== "source-over") {
    ctx.globalCompositeOperation = layer.blendMode;
  }
  ctx.translate(layer.x, layer.y);
  if (layer.rotation !== 0) {
    ctx.rotate((layer.rotation * Math.PI) / 180);
  }
  ctx.scale(layer.scaleX, layer.scaleY);
  // Report §16: the synthetic shadow is a full-frame BGRA asset. Map it back to
  // the object's local origin via `originalBbox` so soft cast shading can extend
  // beyond the cutout crop box.
  if (shadow) {
    const originX = layer.originalBbox?.x ?? layer.x;
    const originY = layer.originalBbox?.y ?? layer.y;
    ctx.drawImage(shadow, -originX, -originY, shadow.naturalWidth, shadow.naturalHeight);
  }
  ctx.drawImage(source, 0, 0, layer.width, layer.height);
  ctx.restore();
}

function drawShapeToContext(ctx: CanvasRenderingContext2D, layer: ObjectLayer): void {
  const shape = layer.shape;
  if (!shape) return;
  const strokeWidth = safeNumber(shape.strokeWidth, 0);
  const cornerRadius = safeNumber(shape.cornerRadius, 0);
  ctx.save();
  ctx.globalAlpha = layer.opacity;
  if (layer.blendMode && layer.blendMode !== "source-over") {
    ctx.globalCompositeOperation = layer.blendMode;
  }
  ctx.translate(layer.x, layer.y);
  if (layer.rotation) ctx.rotate((layer.rotation * Math.PI) / 180);
  ctx.scale(layer.scaleX, layer.scaleY);
  ctx.fillStyle = shape.fill;
  ctx.strokeStyle = shape.stroke;
  ctx.lineWidth = strokeWidth;
  ctx.setLineDash(shape.dash ?? []);
  ctx.beginPath();
  if (shape.kind === "rectangle") {
    const r = Math.min(cornerRadius, layer.width / 2, layer.height / 2);
    ctx.roundRect(0, 0, layer.width, layer.height, r);
  } else if (shape.kind === "ellipse") {
    ctx.ellipse(layer.width / 2, layer.height / 2, layer.width / 2, layer.height / 2, 0, 0, Math.PI * 2);
  } else if (shape.kind === "line") {
    ctx.moveTo(0, layer.height / 2);
    ctx.lineTo(layer.width, layer.height / 2);
  } else {
    const sides = shape.kind === "triangle" ? 3 : Math.max(3, shape.sides || 5);
    const radius = Math.min(layer.width, layer.height) / 2;
    for (let i = 0; i < sides; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI * 2) / sides;
      const px = radius + Math.cos(angle) * radius;
      const py = radius + Math.sin(angle) * radius;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }
  if (shape.kind !== "line") ctx.fill();
  if (strokeWidth > 0) ctx.stroke();
  ctx.restore();
}

export async function exportFlattenedImage(
  project: ProjectDocument,
  format: "png" | "jpeg" | "webp",
  scale = 1
): Promise<void> {
  await Promise.all(
    project.texts.map((t) => ensureWebFontLoaded(t.fontFamily, t.fontWeight, t.fontStyle))
  );

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(project.width * scale));
  canvas.height = Math.max(1, Math.round(project.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create 2D export canvas.");
  ctx.scale(scale, scale);

  if (format === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, project.width, project.height);
  }

  if (project.background.visible) {
    const bgUrl = project.background.cleanPlateUrl || project.background.imageUrl;
    if (bgUrl) {
      const bgImg = await loadImage(bgUrl);
      ctx.save();
      ctx.globalAlpha = project.background.opacity;
      ctx.drawImage(bgImg, 0, 0, project.width, project.height);
      ctx.restore();
    }
  }

  const objectMap = new Map<string, ObjectLayer>(project.objects.map((o) => [o.id, o]));
  const textMap = new Map<string, TextLayer>(project.texts.map((t) => [t.id, t]));

  for (const id of project.layerOrder) {
    const obj = objectMap.get(id);
    if (obj && obj.visible) {
      if (obj.shape) {
        drawShapeToContext(ctx, obj);
      } else if (obj.imageUrl) {
        const img = await loadImage(obj.imageUrl);
        const shadow = await loadImageOrNull(obj.shadowUrl);
        drawObjectToContext(ctx, obj, img, shadow);
      }
      continue;
    }

    const txt = textMap.get(id);
    if (txt && txt.visible) {
      const warped = txt.warp ? renderWarpedText(txt) : null;
      if (warped) {
        ctx.save();
        ctx.globalAlpha = txt.opacity;
        ctx.drawImage(warped.canvas, warped.x, warped.y);
        ctx.restore();
      } else {
        drawTextToContext(ctx, txt);
      }
    }
  }

  const mime =
    format === "png" ? "image/png" : format === "webp" ? "image/webp" : "image/jpeg";
  const ext = format === "png" ? "png" : format === "webp" ? "webp" : "jpg";
  const suffix = scale !== 1 ? `@${scale}x` : "";
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas export produced empty blob."))),
      mime,
      0.95
    );
  });
  triggerDownload(blob, `${project.name || "layercraft-export"}${suffix}.${ext}`);
}

/**
 * Layered SVG: live text elements plus embedded raster object layers. Object layers are
 * baked as PNG images because a cutout mask cannot be preserved as editable vector paths.
 */
function shapeSvgElement(layer: ObjectLayer): string {
  const shape = layer.shape;
  if (!shape) return "";
  const common = `fill="${escapeXml(shape.fill)}" stroke="${escapeXml(shape.stroke)}" stroke-width="${safeNumber(shape.strokeWidth)}" stroke-dasharray="${(shape.dash ?? []).map((value) => safeNumber(value)).join(" ")}"`;
  let body = "";
  if (shape.kind === "rectangle") {
    body = `<rect x="0" y="0" width="${safeNumber(layer.width)}" height="${safeNumber(layer.height)}" rx="${safeNumber(shape.cornerRadius)}" ${common}/>`;
  } else if (shape.kind === "ellipse") {
    body = `<ellipse cx="${safeNumber(layer.width / 2)}" cy="${safeNumber(layer.height / 2)}" rx="${safeNumber(layer.width / 2)}" ry="${safeNumber(layer.height / 2)}" ${common}/>`;
  } else if (shape.kind === "line") {
    body = `<line x1="0" y1="${safeNumber(layer.height / 2)}" x2="${safeNumber(layer.width)}" y2="${safeNumber(layer.height / 2)}" stroke="${escapeXml(shape.stroke)}" stroke-width="${safeNumber(shape.strokeWidth)}"/>`;
  } else {
    const sides = shape.kind === "triangle" ? 3 : Math.max(3, shape.sides || 5);
    const radius = Math.min(layer.width, layer.height) / 2;
    const points = Array.from({ length: sides }, (_, index) => {
      const angle = -Math.PI / 2 + (index * Math.PI * 2) / sides;
      return `${safeNumber(radius + Math.cos(angle) * radius)},${safeNumber(radius + Math.sin(angle) * radius)}`;
    }).join(" ");
    body = `<polygon points="${points}" ${common}/>`;
  }
  return `<g id="${escapeXml(layer.id)}" data-name="${escapeXml(layer.name)}" data-vector="true" opacity="${safeNumber(layer.opacity, 1)}" style="mix-blend-mode:${SVG_BLEND_MODES[blendFor(layer.blendMode)]}" transform="translate(${safeNumber(layer.x)} ${safeNumber(layer.y)}) rotate(${safeNumber(layer.rotation)}) scale(${safeNumber(layer.scaleX, 1)} ${safeNumber(layer.scaleY, 1)})"${layer.visible ? "" : ' display="none"'}>${body}</g>`;
}

export async function exportSvg(project: ProjectDocument): Promise<void> {
  await Promise.all(
    project.texts.map((t) => ensureWebFontLoaded(t.fontFamily, t.fontWeight, t.fontStyle))
  );

  const objectMap = new Map<string, ObjectLayer>(project.objects.map((o) => [o.id, o]));
  const textMap = new Map<string, TextLayer>(project.texts.map((t) => [t.id, t]));

  const parts: string[] = [];
  parts.push('<?xml version="1.0" encoding="UTF-8"?>');
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${safeNumber(project.width)}" height="${safeNumber(project.height)}" viewBox="0 0 ${safeNumber(project.width)} ${safeNumber(project.height)}">`
  );
  parts.push(`<title>${escapeXml(project.name || "Ai Magic Grab export")}</title>`);
  parts.push(
    "<desc>Flat text layers are live, selectable SVG text. Warped surface text and object layers are embedded raster PNG images: a mesh warp and a cutout mask are not vector paths. Uploaded local fonts are embedded; other fonts are referenced by family name.</desc>"
  );

  const usedFamilies = Array.from(
    new Set(project.texts.filter((text) => text.visible).map((text) => text.fontFamily))
  );
  const embeddedFaces: string[] = [];
  for (const family of usedFamilies) {
    const dataUrl = await getLocalFontDataUrl(family).catch(() => null);
    if (!dataUrl) continue;
    const safeFamily = family.replace(/'/g, "\\'").replace(/\n/g, " ");
    embeddedFaces.push(
      `@font-face{font-family:'${safeFamily}';src:url('${dataUrl}');font-weight:100 900;font-style:normal;}`
    );
  }
  if (embeddedFaces.length > 0) {
    parts.push(`<defs><style>${embeddedFaces.join("")}</style></defs>`);
  }

  if (project.background.visible) {
    const bgUrl = project.background.cleanPlateUrl || project.background.imageUrl;
    if (bgUrl) {
      const bgHref = await imageToDataUrl(bgUrl);
      parts.push(
        `<g id="background" opacity="${safeNumber(project.background.opacity, 1)}"><image href="${bgHref}" x="0" y="0" width="${safeNumber(project.width)}" height="${safeNumber(project.height)}" preserveAspectRatio="none"/></g>`
      );
    }
  }

  for (const id of project.layerOrder) {
    const obj = objectMap.get(id);
    if (obj) {
      if (obj.shape) {
        parts.push(shapeSvgElement(obj));
        continue;
      }
      if (!obj.imageUrl) continue;
      const img = await loadImage(obj.imageUrl);
      const tinted = createTintedCanvas(img, obj.tint, obj.tintStrength ?? DEFAULT_TINT_STRENGTH, {
        brightness: obj.brightness,
        contrast: obj.contrast,
        saturation: obj.saturation,
      });
      const href = tinted.toDataURL("image/png");
      const hidden = obj.visible ? "" : ' display="none"';
      const shadowOriginX = -(obj.originalBbox?.x ?? obj.x);
      const shadowOriginY = -(obj.originalBbox?.y ?? obj.y);
      const shadowEl = obj.shadowUrl
        ? await imageToDataUrl(obj.shadowUrl)
            .then(
              (shadowHref) =>
                `<image href="${shadowHref}" x="${safeNumber(shadowOriginX)}" y="${safeNumber(shadowOriginY)}" width="${safeNumber(project.width)}" height="${safeNumber(project.height)}" preserveAspectRatio="none"/>`
            )
            .catch(() => "")
        : "";
      parts.push(
        `<g id="${escapeXml(obj.id)}" data-name="${escapeXml(obj.name)}" data-raster="true" opacity="${safeNumber(obj.opacity, 1)}" style="mix-blend-mode:${SVG_BLEND_MODES[blendFor(obj.blendMode)]}" transform="translate(${safeNumber(obj.x)} ${safeNumber(obj.y)}) rotate(${safeNumber(obj.rotation)}) scale(${safeNumber(obj.scaleX, 1)} ${safeNumber(obj.scaleY, 1)})"${hidden}>${shadowEl}<image href="${href}" x="0" y="0" width="${safeNumber(obj.width)}" height="${safeNumber(obj.height)}" preserveAspectRatio="none"/></g>`
      );
      continue;
    }

    const txt = textMap.get(id);
    if (!txt) continue;
    if (txt.warp) {
      const warped = renderWarpedText(txt);
      if (!warped) continue;
      const href = warped.canvas.toDataURL("image/png");
      const hidden = txt.visible ? "" : ' display="none"';
      parts.push(
        `<g id="${escapeXml(txt.id)}" data-name="${escapeXml(txt.name)}" data-raster="true" data-surface="true" opacity="${safeNumber(txt.opacity, 1)}"${hidden}><image href="${href}" x="${warped.x}" y="${warped.y}" width="${warped.canvas.width}" height="${warped.canvas.height}" preserveAspectRatio="none"/></g>`
      );
      continue;
    }
    const measureCtx = getMeasuringContext();
    const lines = measureCtx ? layoutTextLines(measureCtx, txt) : txt.text.split(/\r?\n/);
    const linePx = lineHeightPx(txt);
    const anchorX = textAnchorX(txt);
    const anchor = txt.align === "center" ? "middle" : txt.align === "right" ? "end" : "start";
    const tspans = lines
      .map(
        (line, index) =>
          `<tspan x="${safeNumber(anchorX)}" y="${safeNumber(index * linePx + linePx / 2)}">${escapeXml(line)}</tspan>`
      )
      .join("");
    const hidden = txt.visible ? "" : ' display="none"';
    parts.push(
      `<g id="${escapeXml(txt.id)}" data-name="${escapeXml(txt.name)}" opacity="${safeNumber(txt.opacity, 1)}" transform="translate(${safeNumber(txt.x)} ${safeNumber(txt.y)}) rotate(${safeNumber(txt.rotation)})"${hidden}><text x="${safeNumber(anchorX)}" y="0" font-family="${escapeXml(txt.fontFamily)}" font-size="${safeNumber(txt.fontSize, 24)}" font-weight="${canvasFontWeight(txt)}" font-style="${escapeXml(txt.fontStyle)}" letter-spacing="${safeNumber(txt.letterSpacing)}" fill="${txt.fill ? escapeXml(txt.fill) : "none"}" text-anchor="${anchor}" dominant-baseline="central">${tspans}</text></g>`
    );
  }

  parts.push("</svg>");
  const blob = new Blob([parts.join("\n")], { type: "image/svg+xml;charset=utf-8" });
  triggerDownload(blob, `${project.name || "layercraft-layers"}.svg`);
}

export async function exportLayeredPsd(project: ProjectDocument): Promise<void> {
  await Promise.all(
    project.texts.map((t) => ensureWebFontLoaded(t.fontFamily, t.fontWeight, t.fontStyle))
  );

  const children: PsdLayer[] = [];

  const objectMap = new Map<string, ObjectLayer>(project.objects.map((o) => [o.id, o]));
  const textMap = new Map<string, TextLayer>(project.texts.map((t) => [t.id, t]));

  // ag-psd expects `children` in Photoshop order (top to bottom), while
  // `project.layerOrder` is bottom-first, so walk it in reverse.
  for (const id of [...project.layerOrder].reverse()) {
    const obj = objectMap.get(id);
    if (obj) {
      const layerCanvas = document.createElement("canvas");
      layerCanvas.width = project.width;
      layerCanvas.height = project.height;
      const lctx = layerCanvas.getContext("2d");
      if (obj.shape) {
        if (lctx) drawShapeToContext(lctx, obj);
      } else {
        if (!obj.imageUrl) continue;
        const img = await loadImage(obj.imageUrl);
        const hasTone =
          (obj.brightness ?? 0) !== 0 ||
          (obj.contrast ?? 0) !== 0 ||
          (obj.saturation ?? 0) !== 0;
        const source =
          appliesTint(obj) || hasTone
            ? createTintedCanvas(img, obj.tint, obj.tintStrength ?? DEFAULT_TINT_STRENGTH, {
                brightness: obj.brightness,
                contrast: obj.contrast,
                saturation: obj.saturation,
              })
            : img;
        if (lctx) {
          lctx.save();
          lctx.translate(obj.x, obj.y);
          if (obj.rotation !== 0) lctx.rotate((obj.rotation * Math.PI) / 180);
          lctx.scale(obj.scaleX, obj.scaleY);
          const shadow = await loadImageOrNull(obj.shadowUrl);
          if (shadow) {
            const originX = obj.originalBbox?.x ?? obj.x;
            const originY = obj.originalBbox?.y ?? obj.y;
            lctx.drawImage(shadow, -originX, -originY, shadow.naturalWidth, shadow.naturalHeight);
          }
          lctx.drawImage(source, 0, 0, obj.width, obj.height);
          lctx.restore();
        }
      }
      children.push({
        name: obj.name,
        left: 0,
        top: 0,
        opacity: obj.opacity,
        blendMode: PSD_BLEND_MODES[blendFor(obj.blendMode)],
        hidden: !obj.visible,
        canvas: layerCanvas,
      });
      continue;
    }

    const txt = textMap.get(id);
    if (txt) {
      if (txt.warp) {
        const warped = renderWarpedText(txt);
        if (!warped) continue;
        const warpCanvas = document.createElement("canvas");
        warpCanvas.width = project.width;
        warpCanvas.height = project.height;
        const wctx = warpCanvas.getContext("2d");
        if (wctx) wctx.drawImage(warped.canvas, warped.x, warped.y);
        children.push({
          name: txt.name || `Text on ${txt.warp.targetLabel ?? "surface"}`,
          left: 0,
          top: 0,
          opacity: txt.opacity,
          hidden: !txt.visible,
          canvas: warpCanvas,
        });
        continue;
      }
      const textCanvas = document.createElement("canvas");
      textCanvas.width = project.width;
      textCanvas.height = project.height;
      const tctx = textCanvas.getContext("2d");
      if (tctx) {
        drawTextToContext(tctx, { ...txt, opacity: 1.0 });
      }
      // Fill: None has no ink to describe; the rasterised canvas already
      // carries the (empty) paint, so the style block omits fillColor.
      const rgb = txt.fill ? hexToRgb(txt.fill) : null;
      children.push({
        name: txt.name || txt.text.slice(0, 24),
        left: 0,
        top: 0,
        opacity: txt.opacity,
        hidden: !txt.visible,
        canvas: textCanvas,
        text: {
          text: txt.text,
          transform: [1, 0, 0, 1, txt.x, txt.y + txt.fontSize],
          style: {
            font: { name: txt.fontFamily },
            fontSize: txt.fontSize,
            ...(rgb ? { fillColor: rgb } : {}),
          },
        },
      });
    }
  }

  // The background is the bottom-most layer, so it is pushed last.
  if (project.background.visible) {
    const bgUrl = project.background.cleanPlateUrl || project.background.imageUrl;
    const bgImg = await loadImageOrNull(bgUrl);
    if (bgImg) {
      const bgCanvas = document.createElement("canvas");
      bgCanvas.width = project.width;
      bgCanvas.height = project.height;
      const bgCtx = bgCanvas.getContext("2d");
      if (bgCtx) {
        bgCtx.drawImage(bgImg, 0, 0, project.width, project.height);
      }
      children.push({
        name: project.background.name || "Background",
        left: 0,
        top: 0,
        opacity: project.background.opacity,
        hidden: false,
        canvas: bgCanvas,
      });
    }
  }

  const psd: Psd = {
    width: project.width,
    height: project.height,
    children,
  };

  const buffer = writePsdBuffer(psd);
  const bytes = new Uint8Array(buffer.byteLength);
  bytes.set(new Uint8Array(buffer));
  const blob = new Blob([bytes.buffer], { type: "application/octet-stream" });
  triggerDownload(blob, `${project.name || "layercraft-layers"}.psd`);
}
