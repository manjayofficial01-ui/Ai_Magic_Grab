/**
 * Local OCR for Grab Text, using Tesseract.js (WASM) with bundled assets.
 *
 * The engine, worker, WASM core and English language pack live under
 * /ocr/ (see public/ocr/), copied from the AiPDF Editor local OCR setup.
 * Nothing is sent to a server or the internet; recognition runs in a Web
 * Worker inside the app. The engine returns word boxes so the caller can
 * keep only words inside the user's drag box and send their text and
 * positions to the backend for editable text layers.
 *
 * Packaging notes (learned the hard way):
 * - The desktop app serves the page with a Content-Security-Policy. Tesseract
 *   creates its worker from a blob: URL by default, which that policy blocks,
 *   so the worker silently failed and Grab Text fell back to placeholder
 *   labels. `workerBlobURL: false` loads the worker straight from the
 *   same-origin worker script; electron/main.js also allows `worker-src blob:`.
 * - Tesseract reads dark ink on a light page best, so light-on-dark crops are
 *   inverted before recognition.
 * - Blurred or low-resolution screenshots get worse when enlarged: upscaling
 *   only interpolates the blur, and Tesseract's line reader is happiest near
 *   the native glyph size. So the first pass runs at native scale on a
 *   grayscale, sharpened, contrast-stretched crop, and larger / alternative
 *   passes only run when that read is weak.
 */

import type { BoxPrompt, OcrGrabDetection } from "@/types/project";
import { resolveAssetUrl } from "@/lib/assetStore";

interface TesseractBBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface TesseractWord {
  text?: string;
  bbox?: TesseractBBox;
  confidence?: number;
}

interface TesseractLine {
  text?: string;
  bbox?: TesseractBBox;
  confidence?: number;
  words?: TesseractWord[];
}

interface TesseractParagraph {
  lines?: TesseractLine[];
}

interface TesseractBlock {
  paragraphs?: TesseractParagraph[];
  lines?: TesseractLine[];
}

interface TesseractData {
  lines?: TesseractLine[];
  blocks?: TesseractBlock[];
}

interface TesseractWorker {
  recognize: (
    image: HTMLCanvasElement,
    options?: Record<string, string>,
    output?: Record<string, boolean>
  ) => Promise<{ data: TesseractData }>;
  terminate: () => Promise<unknown>;
}

interface TesseractGlobal {
  createWorker: (
    langs: string,
    oem: number,
    options: {
      workerPath: string;
      corePath: string;
      langPath: string;
      workerBlobURL?: boolean;
      logger?: (m: { status?: string; progress?: number }) => void;
    }
  ) => Promise<TesseractWorker>;
}

declare global {
  interface Window {
    Tesseract?: TesseractGlobal;
  }
}

type Rect = { x0: number; y0: number; x1: number; y1: number };

/** Recognition is local and fast; a hung worker must not freeze the Grab Text job. */
const RECOGNIZE_TIMEOUT_MS = 30_000;
/** Longest side of the canvas handed to Tesseract (memory + speed guard). */
const MAX_CANVAS_SIDE = 2600;
/** Tesseract word confidences below this (0–100) are noise, not text. */
const MIN_WORD_CONFIDENCE = 30;
/** A pass that read at least this many characters this confidently is trusted. */
const STRONG_MIN_CHARS = 2;
const STRONG_MIN_CONFIDENCE = 0.8;
/**
 * Below this confidence a read is treated as a miss. The bundled Tesseract
 * model only knows English, so on Chinese or other non-Latin text it tends to
 * hallucinate a few Latin letters at middling confidence; returning nothing
 * lets the caller hand the box to the backend's multilingual PP-OCRv4 models.
 */
const MIN_TRUST_CONFIDENCE = 0.7;
/** A fallback pass must beat the best result so far by this factor to win. */
const FALLBACK_SCORE_MARGIN = 1.08;

/** One recognition attempt: canvas scale, layout mode and preprocessing. */
interface OcrPass {
  scale: number;
  psm: "6" | "11";
  enhance: boolean;
}

interface PassOutcome {
  detections: OcrGrabDetection[];
  chars: number;
  confidence: number;
  score: number;
}

class OcrTimeoutError extends Error {
  constructor() {
    super("Reading the text took too long. Try a smaller box around one line.");
    this.name = "OcrTimeoutError";
  }
}

let workerPromise: Promise<TesseractWorker> | null = null;
/** Tesseract workers run one job at a time; chain calls so two grabs never collide. */
let queueTail: Promise<unknown> = Promise.resolve();

/**
 * Resolve an /ocr/ asset against the page the app was served from.
 *
 * The static export builds with a relative asset prefix on purpose, so the
 * same build runs at the Electron server root and under the GitHub Pages
 * subpath (…/Ai_Magic_Grab/). An origin-absolute path breaks the second case,
 * so every OCR asset URL follows the document base exactly like the rest.
 */
function ocrAssetUrl(file: string): string {
  return new URL(`ocr/${file}`, document.baseURI).href;
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[data-ocr-src="${src}"]`);
    if (existing && window.Tesseract) {
      resolve();
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.dataset.ocrSrc = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Could not load local OCR script: ${src}`));
    document.head.appendChild(script);
  });
}

/**
 * Confirm the English language pack is actually served before the worker is
 * created (the AiPDF editor's asset health check, adapted — there is no
 * dedicated health endpoint here, so probe the pack itself). The Tesseract
 * worker fetches it from deep inside a Web Worker, where a 404 surfaces as a
 * bare "NetworkError" that says nothing about the cause. Only a definitive
 * 404 reports; any other probe failure (older build, odd server method
 * handling) must not block recognition.
 */
async function assertLanguagePack(langPath: string): Promise<void> {
  try {
    const response = await fetch(`${langPath}/eng.traineddata.gz`, { method: "HEAD" });
    if (response.status === 404) {
      throw new Error(
        "The local OCR language data is missing from this build. Grab Text will use the backend OCR instead."
      );
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("The local OCR language data")) throw error;
  }
}

function discardWorker(): void {
  const pending = workerPromise;
  workerPromise = null;
  if (pending) {
    void pending.then((worker) => worker.terminate()).catch(() => undefined);
  }
}

async function getWorker(): Promise<TesseractWorker> {
  if (workerPromise) return workerPromise;
  workerPromise = (async () => {
    if (!window.Tesseract) {
      await loadScript(ocrAssetUrl("tesseract.min.js"));
    }
    const T = window.Tesseract;
    if (!T) throw new Error("Local OCR engine did not start.");
    const options = {
      workerPath: ocrAssetUrl("tesseract-worker.min.js"),
      corePath: ocrAssetUrl("tesscore"),
      langPath: ocrAssetUrl("tessdata"),
      // Load the worker from its same-origin script instead of a blob: URL.
      // Blob workers are blocked by the desktop app's Content-Security-Policy,
      // which used to make local OCR fail before it ever started.
      workerBlobURL: false,
    };
    await assertLanguagePack(options.langPath);
    // Worker creation importScripts the ~4 MB WASM core. A dropped connection
    // surfaces as "NetworkError … importScripts … failed to load"; one clean
    // retry after tearing down the half-built worker recovers from the
    // transient case (the same recovery the AiPDF editor ships).
    try {
      return await T.createWorker("eng", 1, options);
    } catch (first) {
      console.warn("Local OCR worker creation failed, retrying once.", first);
      await new Promise((resolve) => setTimeout(resolve, 500));
      try {
        return await T.createWorker("eng", 1, options);
      } catch (second) {
        throw new Error(
          `Local OCR engine could not start (${String((second as Error)?.message || second).slice(0, 160)}).`
        );
      }
    }
  })();
  try {
    return await workerPromise;
  } catch (error) {
    workerPromise = null;
    throw error;
  }
}

function enqueueOcr<T>(task: () => Promise<T>): Promise<T> {
  const run = queueTail.then(task, task);
  queueTail = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new OcrTimeoutError()), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new window.Image();
    image.crossOrigin = "anonymous";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not load the image for OCR."));
    image.src = url;
  });
}

function flattenLines(data: TesseractData): TesseractLine[] {
  // Tesseract.js v6 returns the hierarchy under `blocks[].paragraphs[].lines[]`;
  // older builds exposed a flat `lines` array. Accept both.
  if (Array.isArray(data?.lines) && data.lines.length) return data.lines;
  const lines: TesseractLine[] = [];
  for (const block of data?.blocks || []) {
    for (const paragraph of block.paragraphs || []) {
      for (const line of paragraph.lines || []) lines.push(line);
    }
    if (!block.paragraphs && Array.isArray(block.lines)) {
      for (const line of block.lines) lines.push(line);
    }
  }
  return lines;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function cleanWord(raw: unknown): string {
  return String(raw ?? "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Median luminance of the crop's outer border. Used to spot dark-theme cards:
 * light words on a dark background are inverted before Tesseract reads them.
 */
function borderLuma(image: HTMLImageElement, crop: Rect): number {
  const sw = 64;
  const sh = clamp(
    Math.round((sw * (crop.y1 - crop.y0)) / Math.max(1, crop.x1 - crop.x0)),
    8,
    64
  );
  const sample = document.createElement("canvas");
  sample.width = sw;
  sample.height = sh;
  const sctx = sample.getContext("2d", { willReadFrequently: true });
  if (!sctx) return 255;
  sctx.drawImage(image, crop.x0, crop.y0, crop.x1 - crop.x0, crop.y1 - crop.y0, 0, 0, sw, sh);
  const data = sctx.getImageData(0, 0, sw, sh).data;
  const lumas: number[] = [];
  const add = (x: number, y: number) => {
    const i = (y * sw + x) * 4;
    lumas.push(0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]);
  };
  for (let x = 0; x < sw; x += 1) {
    add(x, 0);
    add(x, sh - 1);
  }
  for (let y = 1; y < sh - 1; y += 1) {
    add(0, y);
    add(sw - 1, y);
  }
  lumas.sort((a, b) => a - b);
  return lumas[Math.floor(lumas.length / 2)] ?? 255;
}

/**
 * Turn Tesseract's line/word output into full-image detections.
 *
 * Only words whose centre lies inside the user's box are kept, and a word is
 * dropped only when it touches a padded crop edge (meaning the crop could have
 * cut the glyphs) — never because it sits at the box edge itself. Kept words
 * keep their full width so the editable layer is never narrower than the text.
 */
function collectDetections(
  data: TesseractData,
  crop: Rect,
  userBox: Rect,
  scale: number,
  edges: { left: boolean; top: boolean; right: boolean; bottom: boolean }
): OcrGrabDetection[] {
  const toFullX = (value: number) => crop.x0 + value / scale;
  const toFullY = (value: number) => crop.y0 + value / scale;
  const mapRect = (bbox: TesseractBBox): Rect => ({
    x0: toFullX(bbox.x0),
    y0: toFullY(bbox.y0),
    x1: toFullX(bbox.x1),
    y1: toFullY(bbox.y1),
  });
  const touchesCropEdge = (r: Rect): boolean =>
    (edges.left && r.x0 <= crop.x0 + 1) ||
    (edges.top && r.y0 <= crop.y0 + 1) ||
    (edges.right && r.x1 >= crop.x1 - 1) ||
    (edges.bottom && r.y1 >= crop.y1 - 1);
  const tolerance = Math.max(1.5, (userBox.y1 - userBox.y0) * 0.05);
  const centreInside = (r: Rect): boolean => {
    const cx = (r.x0 + r.x1) / 2;
    const cy = (r.y0 + r.y1) / 2;
    return (
      cx >= userBox.x0 - tolerance &&
      cx <= userBox.x1 + tolerance &&
      cy >= userBox.y0 - tolerance &&
      cy <= userBox.y1 + tolerance
    );
  };

  const detections: OcrGrabDetection[] = [];
  for (const line of flattenLines(data)) {
    const rawWords = line.words || [];
    if (rawWords.length) {
      const kept = rawWords
        .map((word) => ({
          text: cleanWord(word.text),
          confidence: clamp(Number(word.confidence ?? line.confidence ?? 0), 0, 100),
          rect: word.bbox ? mapRect(word.bbox) : null,
        }))
        .filter((word): word is { text: string; confidence: number; rect: Rect } => {
          if (!word.text || !word.rect) return false;
          // Garbage lines (smudges, neighbouring lines clipped by the crop)
          // come back with near-zero confidence; real words score far higher.
          if (word.confidence < MIN_WORD_CONFIDENCE) return false;
          if (touchesCropEdge(word.rect)) return false;
          return centreInside(word.rect);
        })
        .sort((a, b) => a.rect.x0 - b.rect.x0);
      if (!kept.length) continue;

      const x0 = Math.min(...kept.map((w) => w.rect.x0));
      const y0 = Math.min(...kept.map((w) => w.rect.y0));
      const x1 = Math.max(...kept.map((w) => w.rect.x1));
      const y1 = Math.max(...kept.map((w) => w.rect.y1));
      const chars = kept.reduce((sum, w) => sum + w.text.length, 0);
      const confidence = chars
        ? kept.reduce((sum, w) => sum + w.confidence * w.text.length, 0) / chars
        : 0;
      detections.push({
        text: kept.map((w) => w.text).join(" "),
        bbox: {
          x: round2(x0),
          y: round2(y0),
          width: round2(x1 - x0),
          height: round2(y1 - y0),
        },
        confidence: clamp(confidence / 100, 0, 1),
      });
      continue;
    }

    // A line result without word boxes: keep it only when the whole line box
    // sits inside the user's box and was not cut by the crop.
    const lineText = cleanWord(line.text);
    if (!line.bbox || !lineText) continue;
    const lineConfidence = clamp(Number(line.confidence ?? 0), 0, 100);
    if (lineConfidence < MIN_WORD_CONFIDENCE) continue;
    const rect = mapRect(line.bbox);
    if (touchesCropEdge(rect) || !centreInside(rect)) continue;
    detections.push({
      text: lineText,
      bbox: {
        x: round2(rect.x0),
        y: round2(rect.y0),
        width: round2(rect.x1 - rect.x0),
        height: round2(rect.y1 - rect.y0),
      },
      confidence: clamp(lineConfidence / 100, 0, 1),
    });
  }

  detections.sort((a, b) =>
    Math.abs(a.bbox.y - b.bbox.y) > 4 ? a.bbox.y - b.bbox.y : a.bbox.x - b.bbox.x
  );
  return detections;
}

/** Score a pass: more characters at higher confidence win; noise scores near zero. */
function scoreOutcome(detections: OcrGrabDetection[]): PassOutcome {
  let chars = 0;
  let weighted = 0;
  let score = 0;
  for (const detection of detections) {
    const n = detection.text.replace(/\s/g, "").length;
    chars += n;
    weighted += detection.confidence * n;
    score += n * detection.confidence * detection.confidence;
  }
  return {
    detections,
    chars,
    confidence: chars ? weighted / chars : 0,
    score,
  };
}

function isStrong(outcome: PassOutcome): boolean {
  return outcome.chars >= STRONG_MIN_CHARS && outcome.confidence >= STRONG_MIN_CONFIDENCE;
}

/**
 * Grayscale + unsharp mask + contrast stretch, done on raw pixels.
 *
 * Blurred or low-contrast crops (screenshots scaled up, faded cards) have soft
 * grey stroke edges that Tesseract splits into the wrong letters. Sharpening
 * tightens the edges and stretching the 2nd–98th percentile luminance to full
 * black and white gives the classifier clean ink. On crisp text those
 * percentiles already sit at ink and paper, so the pass is safe to run first
 * on every crop.
 */
function enhanceCanvas(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  const width = canvas.width;
  const height = canvas.height;
  const count = width * height;
  if (count < 4) return;
  const pixels = ctx.getImageData(0, 0, width, height);
  const data = pixels.data;

  const gray = new Float32Array(count);
  for (let i = 0, j = 0; j < count; i += 4, j += 1) {
    gray[j] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  }

  const SHARPEN_AMOUNT = 1;
  const sharpened = new Float32Array(count);
  const hist = new Uint32Array(256);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const centre = gray[i];
      const neighbours =
        (x > 0 ? gray[i - 1] : centre) +
        (x < width - 1 ? gray[i + 1] : centre) +
        (y > 0 ? gray[i - width] : centre) +
        (y < height - 1 ? gray[i + width] : centre);
      const value = centre + SHARPEN_AMOUNT * (centre - neighbours / 4);
      sharpened[i] = value;
      const bin = value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
      hist[bin] += 1;
    }
  }

  // 2nd and 98th percentile luminance from the histogram (no pixel sorting).
  const percentile = (fraction: number): number => {
    const target = count * fraction;
    let seen = 0;
    for (let bin = 0; bin < 256; bin += 1) {
      seen += hist[bin];
      if (seen >= target) return bin;
    }
    return 255;
  };
  const lo = percentile(0.02);
  const hi = percentile(0.98);
  const span = hi - lo;
  // A crop with almost no contrast (blank paper) must not be stretched into noise.
  const gain = span >= 24 ? 255 / span : 0;

  for (let j = 0, i = 0; j < count; j += 1, i += 4) {
    let value = sharpened[j];
    if (gain > 0) value = (value - lo) * gain;
    const out = value <= 0 ? 0 : value >= 255 ? 255 : Math.round(value);
    data[i] = out;
    data[i + 1] = out;
    data[i + 2] = out;
    data[i + 3] = 255;
  }
  ctx.putImageData(pixels, 0, 0);
}

/** Render the crop at the requested scale, inverted for dark cards, optionally enhanced. */
function renderCrop(
  image: HTMLImageElement,
  crop: Rect,
  scale: number,
  dark: boolean,
  enhance: boolean
): HTMLCanvasElement {
  const cropW = Math.max(1, crop.x1 - crop.x0);
  const cropH = Math.max(1, crop.y1 - crop.y0);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(cropW * scale));
  canvas.height = Math.max(1, Math.round(cropH * scale));
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas is not available for OCR.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  // Tesseract expects dark ink on a light page. Invert light-on-dark crops
  // (dark-theme cards) so white words become black-on-white.
  if (dark) ctx.filter = "invert(1)";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, crop.x0, crop.y0, cropW, cropH, 0, 0, canvas.width, canvas.height);
  ctx.filter = "none";
  if (enhance) enhanceCanvas(canvas);
  return canvas;
}

/**
 * Run local OCR on the area inside the drag box.
 *
 * The image around the box gets a small padding so Tesseract sees whole
 * glyphs. Recognized words are mapped back to full-image pixels and kept
 * only when their centre is inside the user's box, the crop did not cut
 * them and Tesseract is confident they are real words. Each kept line
 * becomes one text detection.
 *
 * Passes run cheapest-first at native scale with enhancement, then larger and
 * sparser-layout passes only when the read is weak, and the best-scoring
 * result wins. Enlarging helps tiny print but magnifies blur on low-resolution
 * screenshots (3x upscaling once turned a readable line into a single stray
 * letter), so it is never the default.
 */
export async function recognizeTextInBox(
  imageUrl: string,
  box: BoxPrompt
): Promise<OcrGrabDetection[]> {
  const resolved = await resolveAssetUrl(imageUrl);
  const image = await loadImage(resolved);
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  if (!width || !height) return [];

  const userBox: Rect = {
    x0: Math.max(0, Math.min(width, box.x)),
    y0: Math.max(0, Math.min(height, box.y)),
    x1: Math.max(0, Math.min(width, box.x + box.width)),
    y1: Math.max(0, Math.min(height, box.y + box.height)),
  };
  if (userBox.x1 - userBox.x0 < 4 || userBox.y1 - userBox.y0 < 4) return [];

  const boxW = userBox.x1 - userBox.x0;
  const boxH = userBox.y1 - userBox.y0;
  // Horizontal padding is generous; vertical padding stays modest so the crop
  // gives the line air without pulling in the neighbouring lines.
  const padX = Math.max(10, Math.min(40, Math.round(boxW * 0.04)));
  const padY = Math.max(6, Math.min(24, Math.round(boxH * 0.22)));
  const crop: Rect = {
    x0: Math.max(0, Math.floor(userBox.x0 - padX)),
    y0: Math.max(0, Math.floor(userBox.y0 - padY)),
    x1: Math.min(width, Math.ceil(userBox.x1 + padX)),
    y1: Math.min(height, Math.ceil(userBox.y1 + padY)),
  };
  const cropW = Math.max(1, crop.x1 - crop.x0);
  const cropH = Math.max(1, crop.y1 - crop.y0);

  const edges = {
    left: crop.x0 > 0,
    top: crop.y0 > 0,
    right: crop.x1 < width,
    bottom: crop.y1 < height,
  };
  const dark = borderLuma(image, crop) < 105;

  const maxScale = MAX_CANVAS_SIDE / Math.max(cropW, cropH);
  const nativeScale = Math.min(1, maxScale);
  const doubleScale = Math.min(2, maxScale);
  const canEnlarge = doubleScale > nativeScale * 1.25;

  const passes: OcrPass[] = [{ scale: nativeScale, psm: "6", enhance: true }];
  if (canEnlarge) passes.push({ scale: doubleScale, psm: "6", enhance: true });
  // PSM 11 (sparse text) recovers stylised layouts where PSM 6 (uniform block)
  // finds little; the unenhanced pass is a last resort for noisy crops that
  // the contrast stretch might over-clean.
  passes.push({ scale: nativeScale, psm: "11", enhance: true });
  if (canEnlarge) passes.push({ scale: doubleScale, psm: "11", enhance: true });
  passes.push({ scale: nativeScale, psm: "11", enhance: false });

  try {
    return await enqueueOcr(async () => {
      const worker = await getWorker();
      const deadline = Date.now() + RECOGNIZE_TIMEOUT_MS;
      let best: PassOutcome | null = null;
      for (const pass of passes) {
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          if (!best || !best.detections.length) throw new OcrTimeoutError();
          break;
        }
        const canvas = renderCrop(image, crop, pass.scale, dark, pass.enhance);
        let data: TesseractData;
        try {
          ({ data } = await withTimeout(
            worker.recognize(
              canvas,
              { tessedit_pageseg_mode: pass.psm },
              { blocks: true, text: true }
            ),
            remaining
          ));
        } finally {
          canvas.width = 0;
          canvas.height = 0;
        }
        const outcome = scoreOutcome(collectDetections(data, crop, userBox, pass.scale, edges));
        if (!best || outcome.score > best.score * FALLBACK_SCORE_MARGIN) best = outcome;
        // A confident read needs no further passes.
        if (isStrong(outcome)) break;
      }
      if (best && best.confidence < MIN_TRUST_CONFIDENCE) return [];
      return best?.detections ?? [];
    });
  } catch (error) {
    if (error instanceof OcrTimeoutError) discardWorker();
    throw error;
  }
}
