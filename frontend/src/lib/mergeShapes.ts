import type { BoundingBox, ObjectLayer } from "@/types/project";

export interface LocalMergeResult {
  dataUrl: string;
  bbox: BoundingBox;
}

/**
 * Rasterize vector shape layers into one bitmap on the client.
 *
 * Shapes are editor-only layers with no asset on the backend, so the server's
 * merge endpoint cannot see them. Rendering them here lets users merge exactly
 * the same way they merge extracted objects.
 */
export function rasterizeShapeLayers(
  layers: ObjectLayer[],
  canvasWidth: number,
  canvasHeight: number
): LocalMergeResult | null {
  const shapes = layers.filter((layer) => layer.shape);
  if (shapes.length < 2) return null;

  const canvas = document.createElement("canvas");
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const layer of shapes) {
    const shape = layer.shape!;
    const cx = layer.x + layer.width / 2;
    const cy = layer.y + layer.height / 2;
    const angle = ((layer.rotation || 0) * Math.PI) / 180;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const sx = layer.scaleX ?? 1;
    const sy = layer.scaleY ?? 1;
    const hw = (layer.width * sx) / 2;
    const hh = (layer.height * sy) / 2;

    // Union bounds of the transformed shape, used to crop the merged bitmap.
    for (const [dx, dy] of [
      [-hw, -hh], [hw, -hh], [hw, hh], [-hw, hh],
    ]) {
      const px = cx + dx * cos - dy * sin;
      const py = cy + dx * sin + dy * cos;
      minX = Math.min(minX, px);
      minY = Math.min(minY, py);
      maxX = Math.max(maxX, px);
      maxY = Math.max(maxY, py);
    }

    ctx.save();
    ctx.globalAlpha = layer.opacity;
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.scale(sx, sy);
    const w = layer.width;
    const h = layer.height;
    ctx.beginPath();

    if (shape.kind === "rectangle") {
      const radius = Math.max(0, Math.min(shape.cornerRadius || 0, Math.min(w, h) / 2));
      if (typeof ctx.roundRect === "function") ctx.roundRect(-w / 2, -h / 2, w, h, radius);
      else ctx.rect(-w / 2, -h / 2, w, h);
    } else if (shape.kind === "ellipse") {
      ctx.ellipse(0, 0, Math.max(1, w / 2), Math.max(1, h / 2), 0, 0, Math.PI * 2);
    } else if (shape.kind === "line") {
      ctx.moveTo(-w / 2, 0);
      ctx.lineTo(w / 2, 0);
    } else if (shape.kind === "triangle") {
      ctx.moveTo(0, -h / 2);
      ctx.lineTo(w / 2, h / 2);
      ctx.lineTo(-w / 2, h / 2);
      ctx.closePath();
    } else {
      // Star and any polygon use the descriptor's side count.
      const points = Math.max(3, shape.sides || 5);
      const outer = Math.min(w, h) / 2;
      const inner = outer * 0.45;
      for (let i = 0; i < points * 2; i++) {
        const radius = i % 2 === 0 ? outer : inner;
        const theta = (i * Math.PI) / points - Math.PI / 2;
        const x = Math.cos(theta) * radius;
        const y = Math.sin(theta) * radius;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    }

    ctx.fillStyle = shape.fill;
    if (shape.kind !== "line") ctx.fill();
    if (shape.strokeWidth > 0 && shape.stroke) {
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = shape.strokeWidth;
      ctx.setLineDash(shape.dash?.length ? shape.dash : []);
      ctx.stroke();
    }
    ctx.restore();
  }

  if (!Number.isFinite(minX)) return null;

  const x = Math.max(0, Math.floor(minX));
  const y = Math.max(0, Math.floor(minY));
  const right = Math.min(canvasWidth, Math.ceil(maxX));
  const bottom = Math.min(canvasHeight, Math.ceil(maxY));
  const width = Math.max(1, right - x);
  const height = Math.max(1, bottom - y);

  const cropped = document.createElement("canvas");
  cropped.width = width;
  cropped.height = height;
  const croppedCtx = cropped.getContext("2d");
  if (!croppedCtx) return null;
  croppedCtx.drawImage(canvas, x, y, width, height, 0, 0, width, height);

  return {
    dataUrl: cropped.toDataURL("image/png"),
    bbox: { x, y, width, height },
  };
}
