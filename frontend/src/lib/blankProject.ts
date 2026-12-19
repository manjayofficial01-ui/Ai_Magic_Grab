import type { ProjectDocument } from "@/types/project";

/** Canvas a blank document starts at, before any image is dropped on it. */
export const BLANK_CANVAS = { width: 1280, height: 800 } as const;

/**
 * An empty document the editor can open on.
 *
 * The app used to open on an upload screen and only build a document once an
 * image arrived. Booting straight into the workspace needs a document that is
 * valid but has no pixels: no background image, no layers, and a canvas of a
 * neutral working size that the first dropped image replaces.
 */
export function createBlankProject(overrides?: {
  name?: string;
  width?: number;
  height?: number;
}): ProjectDocument {
  const now = new Date().toISOString();
  return {
    id: `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    version: 1,
    name: overrides?.name ?? "Untitled",
    width: overrides?.width ?? BLANK_CANVAS.width,
    height: overrides?.height ?? BLANK_CANVAS.height,
    originalImageUrl: "",
    background: {
      id: "bg",
      type: "background",
      name: "Background",
      imageUrl: "",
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
    inpaintMode: "telea",
    qualityMode: "balanced",
    hotspots: [],
    scopedEdits: [],
    steps: [],
    createdAt: now,
    updatedAt: now,
  };
}

/**
 * True while the document is still the untouched blank canvas — nothing to
 * save, nothing to export, and a dropped image should start the document
 * rather than be placed on top of it.
 */
export function isBlankProject(project: ProjectDocument | null | undefined): boolean {
  if (!project) return true;
  return (
    project.objects.length === 0 &&
    project.texts.length === 0 &&
    !project.background.imageUrl &&
    !project.background.cleanPlateUrl
  );
}
