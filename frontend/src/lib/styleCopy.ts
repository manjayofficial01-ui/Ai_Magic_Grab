/**
 * Colour sampling for the Style copy tool.
 *
 * A cutout layer carries its colour in its own pixels — the alpha cutout is
 * already baked into the PNG — so an eyedropper that only reads the style
 * fields would find nothing to copy. This samples the paint colour of the
 * opaque pixels instead, which is what "copy the style of this layer" means
 * for the layer kind the app produces most.
 */

import { resolveAssetUrl } from "@/lib/assetStore";

/** The colour is read at a reduced size: the average is the same, the cost is not. */
const SAMPLE_SIZE = 64;

/** Alpha below this counts as background, not paint. */
const ALPHA_FLOOR = 24;

/**
 * The average colour of the opaque pixels of an image, as `#rrggbb`.
 *
 * Returns `null` when the image cannot be read (a cross-origin image the
 * canvas is not allowed to sample, or a decode failure) or when it carries no
 * opaque pixel at all.
 */
export async function samplePaintColour(imageUrl: string | null | undefined): Promise<string | null> {
  if (!imageUrl) return null;
  try {
    const image = await loadImage(imageUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (!width || !height) return null;
    const scale = Math.min(1, SAMPLE_SIZE / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(image, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    let r = 0;
    let g = 0;
    let b = 0;
    let weight = 0;
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3];
      if (alpha < ALPHA_FLOOR) continue;
      // Semi-transparent edge pixels are weighted by their own alpha, so a
      // feathered edge does not drag the average towards the background.
      const a = alpha / 255;
      r += data[i] * a;
      g += data[i + 1] * a;
      b += data[i + 2] * a;
      weight += a;
    }
    if (weight === 0) return null;
    const channel = (value: number) => Math.round(value / weight).toString(16).padStart(2, "0");
    return `#${channel(r)}${channel(g)}${channel(b)}`;
  } catch {
    return null;
  }
}

async function loadImage(url: string): Promise<HTMLImageElement> {
  const resolved = await resolveAssetUrl(url);
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    // A data/blob URL needs no cross-origin permission; a remote one must be
    // readable, otherwise the canvas would be tainted and unreadable.
    if (!resolved.startsWith("data:") && !resolved.startsWith("blob:")) image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not read the layer image."));
    image.src = resolved;
  });
}
