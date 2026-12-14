import { putAsset } from "@/lib/assetStore";
import { createLocalProjectFromFile } from "@/lib/localProject";
import type { ObjectLayer, ProjectDocument } from "@/types/project";

export interface MigrationPair {
  key: string;
  name: string;
  background: File | null;
  cutout: File | null;
}

const BACKGROUND_WORDS = /(background|backdrop|plate|base|\bbg\b)/i;
const CUTOUT_WORDS = /(cutout|foreground|product|object|subject|alpha|transparent|\bfg\b)/i;
const ROLE_WORDS = /(background|backdrop|cutout|foreground|product|object|subject|alpha|transparent|plate|base|bg|fg)/gi;

function cleanStem(filename: string): string {
  return filename.replace(/\.[^.]+$/, "").trim();
}

function groupKey(filename: string): string {
  return cleanStem(filename)
    .replace(ROLE_WORDS, "")
    .replace(/[-_.\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

/** Pair `product-bg.png` with `product-cutout.png` (and common variants). */
export function groupMigrationFiles(files: File[]): MigrationPair[] {
  const groups = new Map<string, MigrationPair>();
  for (const file of files) {
    const stem = cleanStem(file.name);
    const key = groupKey(file.name) || stem.toLowerCase();
    const group =
      groups.get(key) ??
      { key, name: key.replace(/-/g, " ").replace(/\b\w/g, (char) => char.toUpperCase()), background: null, cutout: null };
    const isBackground = BACKGROUND_WORDS.test(stem);
    const isCutout = CUTOUT_WORDS.test(stem);
    if (isBackground && !isCutout) group.background = file;
    else group.cutout = file; // Explicit cutouts and unlabelled images become layers.
    groups.set(key, group);
  }
  return [...groups.values()].filter((group) => group.cutout || group.background);
}

async function whitePngAsset(width: number, height: number): Promise<string> {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas is unavailable in this browser.");
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("Could not create a white background."));
    }, "image/png");
  });
  return putAsset(blob);
}

function randomId(prefix: string): string {
  const bytes = new Uint8Array(6);
  if (typeof crypto !== "undefined" && "getRandomValues" in crypto) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return `${prefix}_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/**
 * Convert one existing cutout (+ optional background) into the same layered
 * ProjectDocument the editor already exports. No account, credits or AI call.
 */
export async function createMigratedProject(pair: MigrationPair): Promise<ProjectDocument> {
  if (!pair.cutout) throw new Error(`No cutout found for "${pair.name}".`);
  const cutout = await createLocalProjectFromFile(pair.cutout);
  const project = pair.background
    ? await createLocalProjectFromFile(pair.background)
    : {
        ...cutout,
        background: {
          ...cutout.background,
          imageUrl: await whitePngAsset(cutout.width, cutout.height),
          cleanPlateUrl: null,
          combinedMaskUrl: null,
          name: "White background",
        },
      };

  const width = Math.min(cutout.width, project.width);
  const height = Math.min(cutout.height, project.height);
  const layer: ObjectLayer = {
    id: randomId("migrated"),
    type: "object",
    name: pair.name.slice(0, 48) || "Cutout",
    imageUrl: cutout.originalImageUrl,
    // A supplied transparent PNG is its own mask; canvas compositing honours alpha.
    maskUrl: cutout.originalImageUrl,
    x: Math.round((project.width - width) / 2),
    y: Math.round((project.height - height) / 2),
    width,
    height,
    originalBbox: { x: 0, y: 0, width, height },
    rotation: 0,
    scaleX: 1,
    scaleY: 1,
    opacity: 1,
    visible: true,
    locked: false,
    confidence: 1,
    tint: null,
    tintStrength: 0,
    sourcePrompt: "migration",
    shape: null,
    origin: "upload",
  };

  return {
    ...project,
    name: pair.name.slice(0, 80),
    objects: [layer],
    layerOrder: [layer.id],
    status: "ready",
    activeJobId: null,
    errorMessage: null,
    steps: [],
    updatedAt: new Date().toISOString(),
  };
}
