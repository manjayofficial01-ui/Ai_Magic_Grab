import type { Hotspot, ObjectLayer, ProjectDocument, TextLayer, ExtractionStep } from "@/types/project";

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stringOr<T extends string>(value: unknown, fallback: T): T {
  return typeof value === "string" ? (value as T) : fallback;
}

/**
 * Build the document state that existed before a typed AI step.
 *
 * Only layers/pins that the step removed are copied into the step record, so
 * this restores a real checkpoint without storing a full document per edit.
 */
export function restoreProjectBeforeStep(
  project: ProjectDocument,
  step: ExtractionStep
): ProjectDocument {
  const next = clone(project);
  const resultIds = new Set(step.resultLayerIds);

  next.objects = next.objects.filter((layer) => !resultIds.has(layer.id));
  next.texts = next.texts.filter((layer) => !resultIds.has(layer.id));

  const objectMap = new Map(next.objects.map((layer) => [layer.id, layer]));
  const textMap = new Map(next.texts.map((layer) => [layer.id, layer]));
  for (const raw of step.beforeRemovedObjects ?? []) {
    if (isRecord(raw) && typeof raw.id === "string" && raw.type === "object") {
      objectMap.set(raw.id, raw as unknown as ObjectLayer);
    }
  }
  for (const raw of step.beforeRemovedTexts ?? []) {
    if (isRecord(raw) && typeof raw.id === "string" && raw.type === "text") {
      textMap.set(raw.id, raw as unknown as TextLayer);
    }
  }

  const order = step.beforeLayerOrder.filter(
    (id) => id === "background" || objectMap.has(id) || textMap.has(id)
  );
  const orderSet = new Set(order);
  next.layerOrder = order;
  next.objects = [...objectMap.values()].filter((layer) => orderSet.has(layer.id));
  next.texts = [...textMap.values()].filter((layer) => orderSet.has(layer.id));

  const before = step.beforeBackground ?? {};
  next.background = {
    ...next.background,
    imageUrl: stringOr(before.imageUrl, next.background.imageUrl),
    cleanPlateUrl:
      before.cleanPlateUrl === null || typeof before.cleanPlateUrl === "string"
        ? before.cleanPlateUrl
        : next.background.cleanPlateUrl,
    combinedMaskUrl:
      before.combinedMaskUrl === null || typeof before.combinedMaskUrl === "string"
        ? before.combinedMaskUrl
        : next.background.combinedMaskUrl,
    plateRevision:
      typeof before.plateRevision === "number"
        ? before.plateRevision
        : next.background.plateRevision,
    erasedMaskUrls: Array.isArray(before.erasedMaskUrls)
      ? before.erasedMaskUrls.filter((item): item is string => typeof item === "string")
      : next.background.erasedMaskUrls,
  };

  const hotspotMap = new Map(next.hotspots.map((item) => [item.id, item]));
  for (const raw of step.beforeRemovedHotspots ?? []) {
    if (isRecord(raw) && typeof raw.id === "string") {
      hotspotMap.set(raw.id, raw as unknown as Hotspot);
    }
  }
  if (step.beforeHotspotIds && step.beforeHotspotIds.length > 0) {
    const wanted = new Set(step.beforeHotspotIds);
    next.hotspots = [...hotspotMap.values()].filter((item) => wanted.has(item.id));
  } else {
    next.hotspots = [...hotspotMap.values()];
  }

  const steps = project.steps ?? [];
  const index = steps.findIndex((item) => item.id === step.id);
  next.steps = index >= 0 ? steps.slice(0, index) : steps.filter((item) => item.id !== step.id);
  next.status = "ready";
  next.activeJobId = null;
  next.errorMessage = null;
  next.updatedAt = new Date().toISOString();
  return next;
}
