import { putAsset } from "@/lib/assetStore";
import type { ProjectDocument } from "@/types/project";

/**
 * Browser-native equivalent of POST /api/projects/upload.
 *
 * The web build is the exact same static export Electron loads. Electron always
 * has the FastAPI backend on loopback, but a public HTTPS page (GitHub Pages)
 * cannot reach a plain-HTTP loopback backend: Chromium's Private Network Access
 * blocks the request. Importing and dropping an image must still work there, so
 * when the backend is unreachable we decode the file in the browser and build
 * the *same* ProjectDocument the backend would have returned. Everything the
 * editor does before an AI call (canvas, drawing tools, layers, exports,
 * autosave) is client-side already, so the document is fully functional.
 */

/** Must match backend `max_image_dimension` (backend/app/config.py). */
const MAX_IMAGE_DIMENSION = 4096;

interface DecodedImage {
  width: number;
  height: number;
  /** Compact content-addressed reference — never a base64 string in the document. */
  assetRef: string;
}

async function decodeToBitmap(file: File): Promise<ImageBitmap | HTMLImageElement> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file);
    } catch {
      // Some browsers reject certain encoded files in createImageBitmap but the
      // <img> decoder handles them; fall through to the object-URL path.
    }
  }
  const url = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new window.Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error("That image could not be decoded."));
      image.src = url;
    });
  } finally {
    // The decoded pixels already live on the image element, so the blob URL can
    // go as soon as the load handler has fired.
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function bitmapSize(image: ImageBitmap | HTMLImageElement): { width: number; height: number } {
  return image instanceof HTMLImageElement
    ? { width: image.naturalWidth, height: image.naturalHeight }
    : { width: image.width, height: image.height };
}

/** Decode, cap to the backend limit, and normalise to PNG (as the backend does). */
async function normaliseToPng(file: File): Promise<DecodedImage> {
  const image = await decodeToBitmap(file);
  try {
    const source = bitmapSize(image);
    if (!source.width || !source.height) throw new Error("That image has no pixels.");
    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(source.width, source.height));
    const width = Math.max(1, Math.round(source.width * scale));
    const height = Math.max(1, Math.round(source.height * scale));

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas is unavailable in this browser.");
    ctx.drawImage(image, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("Could not encode that image as PNG."));
      }, "image/png");
    });
    // Stored once and deduplicated by content hash; both document fields below
    // reference the same asset, so a 4096px image costs one copy, not two.
    const assetRef = await putAsset(blob);
    return { width, height, assetRef };
  } finally {
    if (typeof ImageBitmap !== "undefined" && image instanceof ImageBitmap) image.close();
  }
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `${prefix}_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Build a ready-to-edit document from a File without contacting the backend.
 * The shape is intentionally identical to `create_project_from_upload` in
 * backend/app/services/pipeline.py, including the `background` defaults, so no
 * editor component needs a web-only branch.
 */
export async function createLocalProjectFromFile(file: File): Promise<ProjectDocument> {
  const { width, height, assetRef } = await normaliseToPng(file);
  const now = new Date().toISOString();
  const name = (file.name.replace(/\.[^.]+$/, "") || "Untitled").slice(0, 80);

  return {
    id: randomId("local"),
    version: 1,
    name,
    width,
    height,
    originalImageUrl: assetRef,
    background: {
      id: "background",
      type: "background",
      name: "Background",
      imageUrl: assetRef,
      cleanPlateUrl: null,
      combinedMaskUrl: null,
      plateRevision: 0,
      erasedMaskUrls: [],
      variations: [],
      visible: true,
      opacity: 1,
    },
    objects: [],
    texts: [],
    layerOrder: [],
    status: "ready",
    activeJobId: null,
    errorMessage: null,
    dilationRadius: 10,
    inpaintMode: "lama",
    qualityMode: "balanced",
    hotspots: [],
    scopedEdits: [],
    steps: [],
    createdAt: now,
    updatedAt: now,
  };
}
