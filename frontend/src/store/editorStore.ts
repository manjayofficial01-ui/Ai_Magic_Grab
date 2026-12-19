import { create } from "zustand";
import { createBlankProject } from "@/lib/blankProject";
import { preloadMatchedFonts } from "@/lib/fonts";
import type {
  CopiedLayerStyle,
  InpaintMode,
  ObjectLayer,
  PipelineStage,
  ProjectDocument,
  QualityMode,
  ShapeDescriptor,
  ShapeKind,
  TextLayer,
} from "@/types/project";

export type EditorTool = "select" | "text" | "image" | ShapeKind;
/** Alignment modes for the Position tool. "canvas" aligns to the whole project frame. */
export type AlignMode =
  | "left" | "center-h" | "right"
  | "top" | "center-v" | "bottom"
  | "canvas-left" | "canvas-center-h" | "canvas-right"
  | "canvas-top" | "canvas-center-v" | "canvas-bottom";

export const DEFAULT_SHAPE_STYLE: ShapeDescriptor = {
  kind: "rectangle",
  fill: "#6366F1",
  stroke: "#312E81",
  strokeWidth: 2,
  cornerRadius: 8,
  sides: 3,
  dash: [],
};

export type ToolMode =
  | "select"
  | "click_grab"
  | "box_grab"
  | "brush_grab"
  | "free_lasso"
  | "polygon_lasso"
  | "ai_select"
  | "hotspot_edit"
  | "text_grab"
  | "eraser_click"
  | "style_copy"
  | "pan";

export interface JobProgressState {
  active: boolean;
  stage: PipelineStage | null;
  progress: number;
  message: string;
  error: string | null;
}

/**
 * A non-printing alignment guide on the canvas, dragged in from a ruler.
 * `position` is in image pixels: for "h" it is the y of a horizontal line,
 * for "v" it is the x of a vertical line.
 */
export interface CanvasGuide {
  id: string;
  orientation: "h" | "v";
  position: number;
}

const GUIDES_STORAGE_KEY = "layercraft.guides.v1";
const PALETTE_STORAGE_KEY = "layercraft.palette.v1";

export interface ToolPalettePlacement {
  docked: boolean;
  offset: { x: number; y: number };
}

function loadPalettePlacement(): ToolPalettePlacement {
  if (typeof window === "undefined") return { docked: true, offset: { x: 24, y: 88 } };
  try {
    const raw = window.localStorage.getItem(PALETTE_STORAGE_KEY);
    if (!raw) return { docked: true, offset: { x: 24, y: 88 } };
    const parsed = JSON.parse(raw) as Partial<ToolPalettePlacement>;
    const docked = typeof parsed.docked === "boolean" ? parsed.docked : true;
    const offset =
      parsed.offset &&
      typeof parsed.offset === "object" &&
      typeof (parsed.offset as { x?: unknown }).x === "number" &&
      typeof (parsed.offset as { y?: unknown }).y === "number"
        ? { x: parsed.offset.x, y: parsed.offset.y }
        : { x: 24, y: 88 };
    return { docked, offset };
  } catch {
    return { docked: true, offset: { x: 24, y: 88 } };
  }
}

function savePalettePlacement(placement: ToolPalettePlacement): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PALETTE_STORAGE_KEY, JSON.stringify(placement));
  } catch {
    // Non-fatal.
  }
}

const initialPalettePlacement = loadPalettePlacement();

function readGuideMap(): Record<string, CanvasGuide[]> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(GUIDES_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CanvasGuide[]>) : {};
  } catch {
    return {};
  }
}

function writeGuidesForProject(projectId: string, guides: CanvasGuide[]): void {
  if (typeof window === "undefined") return;
  try {
    const map = readGuideMap();
    map[projectId] = guides;
    window.localStorage.setItem(GUIDES_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage quota issues are non-fatal for guides.
  }
}

function sanitizeGuideList(raw: unknown): CanvasGuide[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is CanvasGuide => {
      if (!item || typeof item !== "object") return false;
      const g = item as Partial<CanvasGuide>;
      return (
        typeof g.id === "string" &&
        (g.orientation === "h" || g.orientation === "v") &&
        typeof g.position === "number" &&
        Number.isFinite(g.position)
      );
    })
    .slice(0, 200);
}

export interface HistoryEntry {
  project: ProjectDocument;
  selectedLayerId: string | null;
  selectedLayerIds: string[];
  /** Human-readable label derived by diffing the document before/after this entry. */
  label: string;
  /** ISO timestamp when the state was recorded. */
  recordedAt: string;
}

interface EditorState {
  project: ProjectDocument | null;
  past: HistoryEntry[];
  future: HistoryEntry[];
  selectedLayerId: string | null;
  selectedLayerIds: string[];
  editingTextId: string | null;
  toolMode: ToolMode;
  /** Canva-style editor toolbar selection (text, shapes, uploaded image). */
  editorTool: EditorTool;
  shapeStyle: ShapeDescriptor;
  /** Style sampled by the Style copy tool, waiting to be applied to a layer. */
  copiedStyle: CopiedLayerStyle | null;
  zoom: number;
  pan: { x: number; y: number };
  showOriginalOverlay: boolean;
  jobProgress: JobProgressState;
  toolPaletteDocked: boolean;
  toolPaletteOffset: { x: number; y: number };
  guides: CanvasGuide[];

  setProject: (project: ProjectDocument, recordHistory?: boolean) => void;
  resetProject: () => void;
  setSelectedLayerId: (id: string | null) => void;
  setSelectedLayerIds: (ids: string[]) => void;
  toggleLayerSelection: (id: string) => void;
  selectLayerRange: (id: string) => void;
  clearLayerSelection: () => void;
  setEditingTextId: (id: string | null) => void;
  setToolMode: (mode: ToolMode) => void;
  setEditorTool: (tool: EditorTool) => void;
  setShapeStyle: (patch: Partial<ShapeDescriptor>) => void;
  setCopiedStyle: (style: CopiedLayerStyle | null) => void;
  setZoom: (zoom: number) => void;
  setPan: (pan: { x: number; y: number }) => void;
  setShowOriginalOverlay: (show: boolean) => void;
  setJobProgress: (patch: Partial<JobProgressState>) => void;

  updateObjectLayer: (id: string, patch: Partial<ObjectLayer>, recordHistory?: boolean) => void;
  updateTextLayer: (id: string, patch: Partial<TextLayer>, recordHistory?: boolean) => void;
  updateBackground: (patch: { visible?: boolean; opacity?: number }, recordHistory?: boolean) => void;
  toggleLayerVisibility: (id: string) => void;
  toggleLayerLock: (id: string) => void;
  deleteLayer: (id: string) => void;
  moveLayerOrder: (id: string, direction: "up" | "down" | "top" | "bottom") => void;
  /** Replace the whole stacking order (drag a layer row up or down in the panel). */
  setLayerOrder: (order: string[]) => void;
  /** Alignment actions shared by the Position tool (Move tool in Canva/Photoshop). */
  alignLayers: (ids: string[], bounds: { x: number; y: number; width: number; height: number }, mode: AlignMode) => void;
  distributeLayers: (ids: string[], axis: "horizontal" | "vertical") => void;
  reorderLayerRelative: (id: string, direction: "front" | "back" | "forward" | "backward") => void;
  setDilationRadius: (radius: number) => void;
  setInpaintMode: (mode: InpaintMode) => void;
  /** Extraction quality ladder (report §20.2): instant | balanced | ultra. */
  setQualityMode: (mode: QualityMode) => void;

  undo: () => void;
  redo: () => void;
  /** Drops the whole undo/redo trail (History panel "Clear history"). */
  clearEditorHistory: () => void;

  /** Floating tool palette state. Kept small enough for localStorage persistence. */
  setToolPaletteDocked: (docked: boolean) => void;
  setToolPaletteOffset: (offset: { x: number; y: number }) => void;
  loadGuidesForProject: (projectId: string) => void;
  addGuide: (guide: { orientation: "h" | "v"; position: number }) => void;
  moveGuide: (id: string, position: number) => void;
  removeGuide: (id: string) => void;
  clearGuides: () => void;
}

/**
 * History is bounded by serialized bytes, not only by entry count (audit S1).
 * With `asset://` references a document is tiny, but legacy documents still
 * contain data URLs — the byte cap protects those too.
 */
const MAX_HISTORY = 40;
const MAX_HISTORY_BYTES = 64 * 1024 * 1024;

function cloneDoc(doc: ProjectDocument): ProjectDocument {
  return JSON.parse(JSON.stringify(doc)) as ProjectDocument;
}

function entryBytes(entry: HistoryEntry): number {
  return JSON.stringify(entry).length * 2; // UTF-16 code units
}

function pushPast(
  past: HistoryEntry[],
  state: Pick<EditorState, "project" | "selectedLayerId" | "selectedLayerIds">,
  label?: string
): HistoryEntry[] {
  if (!state.project) return past;
  const entry: HistoryEntry = {
    project: cloneDoc(state.project),
    selectedLayerId: state.selectedLayerId,
    selectedLayerIds: [...state.selectedLayerIds],
    label: label ?? "Edit",
    recordedAt: new Date().toISOString(),
  };
  const next = [...past, entry];
  if (next.length > MAX_HISTORY) next.splice(0, next.length - MAX_HISTORY);
  let total = next.reduce((sum, item) => sum + entryBytes(item), 0);
  while (next.length > 1 && total > MAX_HISTORY_BYTES) {
    total -= entryBytes(next.shift()!);
  }
  return next;
}

function pruneSelection(project: ProjectDocument | null, ids: string[]): string[] {
  if (!project) return [];
  const valid = new Set<string>(project.layerOrder);
  valid.add("background");
  return ids.filter((id) => valid.has(id));
}

/**
 * Reads a friendly label out of a patch object for the common field-level
 * edits (opacity, position, colour, text content). Falls back to `fallback`.
 */
function describePatchLabel(patch: Record<string, unknown>, fallback: string): string {
  const keys = Object.keys(patch);
  if (keys.includes("visible")) return patch.visible ? "Showed layer" : "Hid layer";
  if (keys.includes("locked")) return patch.locked ? "Locked layer" : "Unlocked layer";
  if (keys.includes("x") || keys.includes("y")) return "Moved layer";
  if (keys.includes("opacity")) return "Changed opacity";
  if (keys.includes("rotation")) return "Rotated layer";
  if (keys.includes("scaleX") || keys.includes("scaleY")) return "Scaled layer";
  if (keys.includes("fill")) return "Recoloured text";
  if (keys.includes("fontSize") || keys.includes("fontFamily") || keys.includes("fontWeight")) return "Restyled text";
  if (keys.includes("text")) return "Edited text";
  if (keys.includes("tint") || keys.includes("tintStrength")) return "Tinted layer";
  if (keys.includes("smart3d")) return "Adjusted 3D layer";
  return fallback;
}

/** All editable layers in a project, keyed by id. */
function layerIndex(project: ProjectDocument): Map<string, ObjectLayer | TextLayer> {
  const map = new Map<string, ObjectLayer | TextLayer>();
  for (const layer of project.objects) map.set(layer.id, layer);
  for (const layer of project.texts) map.set(layer.id, layer);
  return map;
}

/**
 * Derives a short, Photoshop-style label for the edit that produced `next` from
 * `prev`, by diffing the two documents. Used to name history states so the
 * panel reads like "Added Shape", "Moved 2 layers", "Deleted Text", etc.
 */
function describeChange(prev: ProjectDocument, next: ProjectDocument): string {
  if (prev.width !== next.width || prev.height !== next.height) {
    return "Resized canvas";
  }
  const prevLayers = layerIndex(prev);
  const nextLayers = layerIndex(next);

  const added: (ObjectLayer | TextLayer)[] = [];
  const removed: (ObjectLayer | TextLayer)[] = [];
  const changed: (ObjectLayer | TextLayer)[] = [];
  for (const [id, layer] of nextLayers) {
    if (!prevLayers.has(id)) added.push(layer);
    else if (JSON.stringify(prevLayers.get(id)) !== JSON.stringify(layer)) changed.push(layer);
  }
  for (const [id, layer] of prevLayers) {
    if (!nextLayers.has(id)) removed.push(layer);
  }

  const kind = (layer: ObjectLayer | TextLayer): string => {
    if (layer.type === "text") return "Text";
    if (layer.smart3d) return "3D layer";
    if (layer.shape) return "Shape";
    return "Object";
  };

  if (added.length > 0 && added.length === nextLayers.size && prevLayers.size === 0) {
    return "Initial state";
  }
  if (added.length > 0) {
    const first = added[added.length - 1];
    return added.length === 1 ? `Added ${kind(first)}` : `Added ${added.length} layers`;
  }
  if (removed.length > 0) {
    return removed.length === 1 ? `Deleted ${kind(removed[0])}` : `Deleted ${removed.length} layers`;
  }
  if (prev.layerOrder.join("|") !== next.layerOrder.join("|")) {
    return "Reordered layers";
  }
  if (changed.length > 0) {
    const sample = changed[0];
    const before = prevLayers.get(sample.id);
    if (before) {
      if (before.x !== sample.x || before.y !== sample.y) {
        return changed.length === 1 ? `Moved ${kind(sample)}` : `Moved ${changed.length} layers`;
      }
      if (before.visible !== sample.visible) {
        return sample.visible ? "Showed layer" : "Hid layer";
      }
      if (before.locked !== sample.locked) {
        return sample.locked ? "Locked layer" : "Unlocked layer";
      }
      if (before.opacity !== sample.opacity) {
        return "Changed opacity";
      }
      if (sample.type === "text" && before.type === "text" && before.text !== sample.text) {
        return "Edited text";
      }
      if (sample.type === "object" && before.type === "object" && sample.smart3d && before.smart3d) {
        return "Adjusted 3D layer";
      }
    }
    return changed.length === 1 ? `Edited ${kind(sample)}` : `Edited ${changed.length} layers`;
  }
  if (JSON.stringify(prev.background) !== JSON.stringify(next.background)) {
    return "Changed background";
  }
  return "Edit";
}

export const useEditorStore = create<EditorState>((set, get) => ({
  project: null,
  past: [],
  future: [],
  selectedLayerId: null,
  selectedLayerIds: [],
  editingTextId: null,
  toolMode: "select",
  editorTool: "select",
  shapeStyle: { ...DEFAULT_SHAPE_STYLE },
  copiedStyle: null,
  zoom: 1,
  pan: { x: 0, y: 0 },
  showOriginalOverlay: false,
  jobProgress: {
    active: false,
    stage: null,
    progress: 0,
    message: "",
    error: null,
  },
  toolPaletteDocked: initialPalettePlacement.docked,
  toolPaletteOffset: initialPalettePlacement.offset,
  guides: [],

  setProject: (project, recordHistory = true) => {
    for (const txt of project.texts) {
      void preloadMatchedFonts(txt.matchedFonts);
    }
    set((state) => {
      const selectedLayerIds = pruneSelection(project, state.selectedLayerIds);
      const previous = state.project;
      const label = previous ? describeChange(previous, project) : "Initial state";
      return {
        project: cloneDoc(project),
        selectedLayerIds,
        selectedLayerId: selectedLayerIds.includes(state.selectedLayerId ?? "")
          ? state.selectedLayerId
          : selectedLayerIds[selectedLayerIds.length - 1] ?? null,
        editingTextId: selectedLayerIds.includes(state.editingTextId ?? "")
          ? state.editingTextId
          : null,
        past: recordHistory && previous ? pushPast(state.past, state, label) : state.past,
        future: recordHistory && previous ? [] : state.future,
      };
    });
  },

  // Resetting lands on a blank canvas rather than an empty store: the editor is
  // always showing a document, so every screen can assume one exists.
  resetProject: () =>
    set({
      project: createBlankProject(),
      past: [],
      future: [],
      selectedLayerId: null,
      selectedLayerIds: [],
      editingTextId: null,
      toolMode: "select",
      editorTool: "select",
      zoom: 1,
      pan: { x: 0, y: 0 },
      showOriginalOverlay: false,
      guides: [],
      jobProgress: { active: false, stage: null, progress: 0, message: "", error: null },
    }),
  setSelectedLayerId: (id) => set({ selectedLayerId: id, selectedLayerIds: id ? [id] : [] }),

  setSelectedLayerIds: (ids) =>
    set((state) => {
      const selectedLayerIds = pruneSelection(state.project, ids);
      return {
        selectedLayerIds,
        selectedLayerId: selectedLayerIds[selectedLayerIds.length - 1] ?? null,
      };
    }),

  toggleLayerSelection: (id) =>
    set((state) => {
      const next = state.selectedLayerIds.includes(id)
        ? state.selectedLayerIds.filter((item) => item !== id)
        : [...state.selectedLayerIds, id];
      const selectedLayerIds = pruneSelection(state.project, next);
      return {
        selectedLayerIds,
        selectedLayerId: selectedLayerIds[selectedLayerIds.length - 1] ?? null,
      };
    }),

  selectLayerRange: (id) =>
    set((state) => {
      if (!state.project) return state;
      const order = state.project.layerOrder;
      const anchor = state.selectedLayerId;
      let ids: string[] = [id];
      if (anchor && anchor !== id) {
        const anchorIndex = order.indexOf(anchor);
        const targetIndex = order.indexOf(id);
        if (anchorIndex >= 0 && targetIndex >= 0) {
          const low = Math.min(anchorIndex, targetIndex);
          const high = Math.max(anchorIndex, targetIndex);
          ids = order.slice(low, high + 1);
        } else if (anchor === "background" || id === "background") {
          ids = [anchor, id];
        }
      }
      const selectedLayerIds = pruneSelection(state.project, ids);
      return {
        selectedLayerIds,
        selectedLayerId: selectedLayerIds[selectedLayerIds.length - 1] ?? null,
      };
    }),

  clearLayerSelection: () => set({ selectedLayerId: null, selectedLayerIds: [] }),

  setEditingTextId: (id) => set({ editingTextId: id }),
  setToolMode: (mode) => set({ toolMode: mode, editingTextId: null }),
  setEditorTool: (tool) =>
    set({ editorTool: tool, toolMode: "select", editingTextId: null }),
  setShapeStyle: (patch) =>
    set((state) => ({ shapeStyle: { ...state.shapeStyle, ...patch } })),
  setCopiedStyle: (style) => set({ copiedStyle: style }),
  setZoom: (zoom) => set({ zoom: Math.max(0.15, Math.min(4.0, zoom)) }),
  setPan: (pan) => set({ pan }),
  setShowOriginalOverlay: (show) => set({ showOriginalOverlay: show }),

  setJobProgress: (patch) =>
    set((state) => ({ jobProgress: { ...state.jobProgress, ...patch } })),

  updateObjectLayer: (id, patch, recordHistory = true) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.objects = next.objects.map((o) => (o.id === id ? { ...o, ...patch } : o));
      return {
        project: next,
        past: recordHistory ? pushPast(state.past, state, describePatchLabel(patch, "Edited object")) : state.past,
        future: recordHistory ? [] : state.future,
      };
    }),

  updateTextLayer: (id, patch, recordHistory = true) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.texts = next.texts.map((t) => (t.id === id ? { ...t, ...patch } : t));
      return {
        project: next,
        past: recordHistory ? pushPast(state.past, state, describePatchLabel(patch, "Edited text")) : state.past,
        future: recordHistory ? [] : state.future,
      };
    }),

  updateBackground: (patch, recordHistory = true) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.background = { ...next.background, ...patch };
      return {
        project: next,
        past: recordHistory ? pushPast(state.past, state, describePatchLabel(patch, "Changed background")) : state.past,
        future: recordHistory ? [] : state.future,
      };
    }),

  toggleLayerVisibility: (id) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      if (id === "background") {
        next.background.visible = !next.background.visible;
      } else {
        next.objects = next.objects.map((o) =>
          o.id === id ? { ...o, visible: !o.visible } : o
        );
        next.texts = next.texts.map((t) => (t.id === id ? { ...t, visible: !t.visible } : t));
      }
      return {
        project: next,
        past: pushPast(state.past, state, "Toggled visibility"),
        future: [],
      };
    }),

  toggleLayerLock: (id) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.objects = next.objects.map((o) => (o.id === id ? { ...o, locked: !o.locked } : o));
      next.texts = next.texts.map((t) => (t.id === id ? { ...t, locked: !t.locked } : t));
      return {
        project: next,
        past: pushPast(state.past, state, "Toggled lock"),
        future: [],
      };
    }),

  deleteLayer: (id) =>
    set((state) => {
      if (!state.project || id === "background") return state;
      const next = cloneDoc(state.project);
      next.objects = next.objects.filter((o) => o.id !== id);
      next.texts = next.texts.filter((t) => t.id !== id);
      next.layerOrder = next.layerOrder.filter((lid) => lid !== id);
      const selectedLayerIds = pruneSelection(next, state.selectedLayerIds.filter((item) => item !== id));
      return {
        project: next,
        selectedLayerIds,
        selectedLayerId: selectedLayerIds.includes(state.selectedLayerId ?? "")
          ? state.selectedLayerId
          : selectedLayerIds[selectedLayerIds.length - 1] ?? null,
        editingTextId: state.editingTextId === id ? null : state.editingTextId,
        past: pushPast(state.past, state, "Deleted layer"),
        future: [],
      };
    }),

  moveLayerOrder: (id, direction) =>
    set((state) => {
      if (!state.project) return state;
      const order = [...state.project.layerOrder];
      const idx = order.indexOf(id);
      if (idx === -1) return state;

      order.splice(idx, 1);
      if (direction === "up") {
        order.splice(Math.min(order.length, idx + 1), 0, id);
      } else if (direction === "down") {
        order.splice(Math.max(0, idx - 1), 0, id);
      } else if (direction === "top") {
        order.push(id);
      } else {
        order.unshift(id);
      }

      const next = cloneDoc(state.project);
      next.layerOrder = order;
      return {
        project: next,
        past: pushPast(state.past, state, "Reordered layers"),
        future: [],
      };
    }),

  setLayerOrder: (order) =>
    set((state) => {
      if (!state.project) return state;
      const current = state.project.layerOrder;
      // Ignore unknown ids and keep every existing layer exactly once.
      const valid = order.filter((id, index) => current.includes(id) && order.indexOf(id) === index);
      const missing = current.filter((id) => !valid.includes(id));
      const nextOrder = [...valid, ...missing];
      if (nextOrder.join("|") === current.join("|")) return state;
      const next = cloneDoc(state.project);
      next.layerOrder = nextOrder;
      return {
        project: next,
        past: pushPast(state.past, state, "Reordered layers"),
        future: [],
      };
    }),

  alignLayers: (ids, bounds, mode) =>
    set((state) => {
      if (!state.project || ids.length === 0) return state;
      const idSet = new Set(ids);
      const next = cloneDoc(state.project);
      // Every selected layer keeps its size; only the position changes.
      const applyPos = (layer: { x: number; y: number }, target: { x: number; y: number }) => {
        layer.x = Math.round(target.x * 10) / 10;
        layer.y = Math.round(target.y * 10) / 10;
      };
      const rectOf = (layer: ObjectLayer | TextLayer) => {
        // Objects keep their resize in scaleX/scaleY (Konva transformer), so the
        // alignment frame must use the VISUAL size, not the raw width/height.
        const scaleX = "scaleX" in layer ? layer.scaleX || 1 : 1;
        const scaleY = "scaleY" in layer ? layer.scaleY || 1 : 1;
        return {
          x: layer.x,
          y: layer.y,
          width: layer.width * scaleX,
          height: layer.height * scaleY,
        };
      };
      for (const obj of next.objects) {
        if (!idSet.has(obj.id)) continue;
        const rect = rectOf(obj);
        if (mode === "left") applyPos(obj, { x: bounds.x, y: rect.y });
        else if (mode === "center-h") applyPos(obj, { x: bounds.x + (bounds.width - rect.width) / 2, y: rect.y });
        else if (mode === "right") applyPos(obj, { x: bounds.x + bounds.width - rect.width, y: rect.y });
        else if (mode === "top") applyPos(obj, { x: rect.x, y: bounds.y });
        else if (mode === "center-v") applyPos(obj, { x: rect.x, y: bounds.y + (bounds.height - rect.height) / 2 });
        else if (mode === "bottom") applyPos(obj, { x: rect.x, y: bounds.y + bounds.height - rect.height });
        else if (mode === "canvas-left") applyPos(obj, { x: 0, y: rect.y });
        else if (mode === "canvas-center-h") applyPos(obj, { x: (next.width - rect.width) / 2, y: rect.y });
        else if (mode === "canvas-right") applyPos(obj, { x: next.width - rect.width, y: rect.y });
        else if (mode === "canvas-top") applyPos(obj, { x: rect.x, y: 0 });
        else if (mode === "canvas-center-v") applyPos(obj, { x: rect.x, y: (next.height - rect.height) / 2 });
        else if (mode === "canvas-bottom") applyPos(obj, { x: rect.x, y: next.height - rect.height });
      }
      for (const txt of next.texts) {
        if (!idSet.has(txt.id)) continue;
        const rect = rectOf(txt);
        if (mode === "left") applyPos(txt, { x: bounds.x, y: rect.y });
        else if (mode === "center-h") applyPos(txt, { x: bounds.x + (bounds.width - rect.width) / 2, y: rect.y });
        else if (mode === "right") applyPos(txt, { x: bounds.x + bounds.width - rect.width, y: rect.y });
        else if (mode === "top") applyPos(txt, { x: rect.x, y: bounds.y });
        else if (mode === "center-v") applyPos(txt, { x: rect.x, y: bounds.y + (bounds.height - rect.height) / 2 });
        else if (mode === "bottom") applyPos(txt, { x: rect.x, y: bounds.y + bounds.height - rect.height });
        else if (mode === "canvas-left") applyPos(txt, { x: 0, y: rect.y });
        else if (mode === "canvas-center-h") applyPos(txt, { x: (next.width - rect.width) / 2, y: rect.y });
        else if (mode === "canvas-right") applyPos(txt, { x: next.width - rect.width, y: rect.y });
        else if (mode === "canvas-top") applyPos(txt, { x: rect.x, y: 0 });
        else if (mode === "canvas-center-v") applyPos(txt, { x: rect.x, y: (next.height - rect.height) / 2 });
        else if (mode === "canvas-bottom") applyPos(txt, { x: rect.x, y: next.height - rect.height });
      }
      return {
        project: next,
        past: pushPast(state.past, state, "Aligned layers"),
        future: [],
      };
    }),

  distributeLayers: (ids, axis) =>
    set((state) => {
      // Equal-spacing distribution over the current span of the selection.
      if (!state.project || ids.length < 3) return state;
      const idSet = new Set(ids);
      const located = (state.project.objects.filter((o) => idSet.has(o.id)) as (ObjectLayer | TextLayer)[])
        .concat(state.project.texts.filter((t) => idSet.has(t.id)));
      if (located.length < 3) return state;
      const key = axis === "horizontal" ? "x" : "y";
      const sizeKey = axis === "horizontal" ? "width" : "height";
      const visualSize = (item: ObjectLayer | TextLayer) => {
        const scale = axis === "horizontal" ? ("scaleX" in item ? item.scaleX || 1 : 1) : "scaleY" in item ? item.scaleY || 1 : 1;
        return (item[sizeKey] as number) * scale;
      };
      const sorted = [...located].sort((a, b) => a[key] - b[key]);
      const first = sorted[0];
      const last = sorted[sorted.length - 1];
      const span = last[key] + visualSize(last) - first[key];
      const totalSizes = sorted.reduce((sum, item) => sum + visualSize(item), 0);
      const gap = (span - totalSizes) / (sorted.length - 1);
      // Snapshot the pre-distribution document BEFORE computing any position, so undo
      // restores the original layout. Writing the positions onto the live layer objects
      // first would corrupt the snapshot and the store state in place.
      const past = pushPast(state.past, state, "Distributed layers");
      const next = cloneDoc(state.project);
      const positions = new Map<string, number>();
      sorted.forEach((item, index) => {
        const offset =
          first[key] +
          sorted.slice(0, index).reduce((sum, prev) => sum + visualSize(prev) + gap, 0);
        positions.set(item.id, Math.round(offset * 10) / 10);
      });
      for (const obj of next.objects) {
        const position = positions.get(obj.id);
        if (position !== undefined) {
          if (key === "x") obj.x = position;
          else obj.y = position;
        }
      }
      for (const txt of next.texts) {
        const position = positions.get(txt.id);
        if (position !== undefined) {
          if (key === "x") txt.x = position;
          else txt.y = position;
        }
      }
      return {
        project: next,
        past,
        future: [],
      };
    }),

  reorderLayerRelative: (id, direction) =>
    set((state) => {
      if (!state.project) return state;
      const order = [...state.project.layerOrder];
      const idx = order.indexOf(id);
      if (idx === -1) return state;
      order.splice(idx, 1);
      if (direction === "front") order.push(id);
      else if (direction === "back") order.unshift(id);
      else if (direction === "forward") order.splice(Math.min(order.length, idx + 1), 0, id);
      else order.splice(Math.max(0, idx - 1), 0, id);
      if (order.join("|") === state.project.layerOrder.join("|")) return state;
      const next = cloneDoc(state.project);
      next.layerOrder = order;
      return {
        project: next,
        past: pushPast(state.past, state, "Reordered layers"),
        future: [],
      };
    }),

  setDilationRadius: (radius) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.dilationRadius = Math.max(0, Math.min(64, radius));
      return { project: next };
    }),

  setInpaintMode: (mode) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.inpaintMode = mode;
      return { project: next };
    }),

  setQualityMode: (mode) =>
    set((state) => {
      if (!state.project) return state;
      const next = cloneDoc(state.project);
      next.qualityMode = mode;
      return { project: next };
    }),

  setToolPaletteDocked: (docked) =>
    set((state) => {
      savePalettePlacement({ docked, offset: state.toolPaletteOffset });
      return { toolPaletteDocked: docked };
    }),
  setToolPaletteOffset: (offset) =>
    set((state) => {
      savePalettePlacement({ docked: state.toolPaletteDocked, offset });
      return { toolPaletteOffset: offset };
    }),

  loadGuidesForProject: (projectId) =>
    set(() => {
      const stored = readGuideMap()[projectId];
      return { guides: sanitizeGuideList(stored) };
    }),

  addGuide: (guide) =>
    set((state) => {
      if (!state.project) return state;
      const width = state.project.width;
      const height = state.project.height;
      const position =
        guide.orientation === "h"
          ? Math.max(0, Math.min(height, guide.position))
          : Math.max(0, Math.min(width, guide.position));
      if (!Number.isFinite(position)) return state;
      const next: CanvasGuide = {
        id: `guide_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        orientation: guide.orientation,
        position,
      };
      const guides = [...state.guides, next].slice(-200);
      writeGuidesForProject(state.project.id, guides);
      return { guides };
    }),

  moveGuide: (id, position) =>
    set((state) => {
      if (!state.project) return state;
      const width = state.project.width;
      const height = state.project.height;
      const guides = state.guides.map((g) => {
        if (g.id !== id) return g;
        const clamped =
          g.orientation === "h"
            ? Math.max(0, Math.min(height, position))
            : Math.max(0, Math.min(width, position));
        return Number.isFinite(clamped) ? { ...g, position: clamped } : g;
      });
      writeGuidesForProject(state.project.id, guides);
      return { guides };
    }),

  removeGuide: (id) =>
    set((state) => {
      if (!state.project) return state;
      const guides = state.guides.filter((g) => g.id !== id);
      writeGuidesForProject(state.project.id, guides);
      return { guides };
    }),

  clearGuides: () =>
    set((state) => {
      if (!state.project) return state;
      writeGuidesForProject(state.project.id, []);
      return { guides: [] };
    }),

  clearEditorHistory: () => set({ past: [], future: [] }),

  undo: () =>
    set((state) => {
      if (!state.project || state.past.length === 0) return state;
      const previous = state.past[state.past.length - 1];
      const restoredIds = pruneSelection(previous.project, previous.selectedLayerIds);
      const restoredPrimary =
        previous.selectedLayerId && restoredIds.includes(previous.selectedLayerId)
          ? previous.selectedLayerId
          : restoredIds[restoredIds.length - 1] ?? null;
      const futureEntry: HistoryEntry = {
        project: cloneDoc(state.project),
        selectedLayerId: state.selectedLayerId,
        selectedLayerIds: [...state.selectedLayerIds],
        // The state being undone was produced by the edit named on the entry we
        // are about to pop; the same name names the state we push to future.
        label: previous.label,
        recordedAt: new Date().toISOString(),
      };
      return {
        project: cloneDoc(previous.project),
        selectedLayerIds: restoredIds,
        selectedLayerId: restoredPrimary,
        past: state.past.slice(0, -1),
        future: [futureEntry, ...state.future].slice(0, MAX_HISTORY),
        editingTextId: null,
      };
    }),

  redo: () =>
    set((state) => {
      if (!state.project || state.future.length === 0) return state;
      const next = state.future[0];
      const restoredIds = pruneSelection(next.project, next.selectedLayerIds);
      const restoredPrimary =
        next.selectedLayerId && restoredIds.includes(next.selectedLayerId)
          ? next.selectedLayerId
          : restoredIds[restoredIds.length - 1] ?? null;
      return {
        project: cloneDoc(next.project),
        selectedLayerIds: restoredIds,
        selectedLayerId: restoredPrimary,
        past: pushPast(state.past, state, next.label),
        future: state.future.slice(1),
        editingTextId: null,
      };
    }),
}));
