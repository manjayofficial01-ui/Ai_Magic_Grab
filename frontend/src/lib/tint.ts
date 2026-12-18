/**
 * Render-time tint & non-destructive tone adjustments for a cutout. The source PNG
 * is never modified: filters and tint are applied only inside the cutout alpha.
 */
export function createTintedCanvas(
  image: HTMLImageElement | HTMLCanvasElement,
  tint: string | null | undefined,
  strength: number,
  tone?: { brightness?: number; contrast?: number; saturation?: number }
): HTMLCanvasElement {
  const width = Math.max(
    1,
    image instanceof HTMLImageElement ? image.naturalWidth || image.width : image.width
  );
  const height = Math.max(
    1,
    image instanceof HTMLImageElement ? image.naturalHeight || image.height : image.height
  );
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Could not create a tint canvas.");

  const b = 100 + Math.round((tone?.brightness ?? 0) * 100);
  const c = 100 + Math.round((tone?.contrast ?? 0) * 100);
  const s = 100 + Math.round((tone?.saturation ?? 0) * 100);
  if (b !== 100 || c !== 100 || s !== 100) {
    ctx.filter = `brightness(${Math.max(10, b)}%) contrast(${Math.max(10, c)}%) saturate(${Math.max(0, s)}%)`;
  }

  ctx.drawImage(image, 0, 0, width, height);
  ctx.filter = "none";

  if (tint && strength > 0) {
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = Math.max(0, Math.min(1, strength));
    ctx.fillStyle = tint;
    ctx.fillRect(0, 0, width, height);
  }
  return canvas;
}
