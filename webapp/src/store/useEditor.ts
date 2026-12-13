import { create } from "zustand";
import type {
  BackgroundLayer,
  Box,
  Layer,
  ObjectLayer,
  Point,
  Project,
  ShapeType,
  TextLayer,
  Tool,
} from "../types";
import * as engineModule from "../lib/engine";
import {
  dataToUrl,
  detectTextRegions,
  grabObject,
  loadImage,
  urlToData,
} from "../lib/engine";

const uid = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}`;

interface EditorState {
  project: Project | null;
  tool: Tool;
  shapeType: ShapeType;
  zoom: number;
  selectedId: string | null;
  brushSize: number;
  brushPoints: (Point & { label?: number })[];
  includePoints: Point[];
  busy: string | null;
  status: string;
  compare: boolean;
  history: string[];
  future: string[];
  showShortcuts: boolean;
  showPreflight: boolean;
  exportOpen: boolean;
  toast: string | null;

  loadImage: (file: File) => Promise<void>;
  loadProject: (project: Project) => void;
  newProject: () => void;
  setTool: (tool: Tool) => void;
  setShapeType: (shape: ShapeType) => void;
  select: (id: string | null) => void;
  setZoom: (zoom: number) => void;
  toggleCompare: () => void;
  setDialog: (dialog: "shortcuts" | "preflight" | null) => void;
  setExportOpen: (open: boolean) => void;
  clearToast: () => void;
  grabAt: (point: Point) => Promise<void>;
  grabInBox: (box: Box) => Promise<void>;
  addBrushPoint: (point: Point, remove?: boolean) => void;
  applyBrush: () => Promise<void>;
  addIncludePoint: (point: Point) => void;
  detectAllText: () => Promise<void>;
  addTextAt: (point: Point) => void;
  addShapeAt: (shape: ShapeType, point: Point) => void;
  eraseAt: (point: Point) => Promise<void>;
  autoDetect: () => Promise<Point[]>;
  updateLayer: (id: string, patch: Record<string, unknown>) => void;
  removeLayer: (id: string) => void;
  reorderLayer: (id: string, direction: "up" | "down") => void;
  duplicateLayer: (id: string) => void;
  undo: () => void;
  redo: () => void;
}

const snapshot = (layers: Layer[]) => JSON.stringify(layers);

/** Replace the background's visible plate and push the previous state to history. */
function commit(state: EditorState, layers: Layer[]): Partial<EditorState> {
  if (!state.project) return {};
  return {
    project: { ...state.project, layers },
    history: [...state.history.slice(-29), snapshot(state.project.layers)],
    future: [],
  };
}

export const useEditor = create<EditorState>((set, get) => ({
  project: null,
  tool: "select",
  shapeType: "rectangle",
  zoom: 1,
  selectedId: null,
  brushSize: 24,
  brushPoints: [],
  includePoints: [],
  busy: null,
  status: "Ready",
  compare: false,
  history: [],
  future: [],
  showShortcuts: false,
  showPreflight: false,
  exportOpen: false,
  toast: null,

  loadImage: async (file: File) => {
    try {
      if (!file.type.startsWith("image/")) throw new Error("Choose a PNG, JPG or WebP image.");
      if (file.size > 15 * 1024 * 1024) throw new Error("Images are limited to 15 MB.");
      const url = URL.createObjectURL(file);
      const img = await loadImage(url);
      if (Math.max(img.naturalWidth, img.naturalHeight) > 4096) {
        throw new Error("Images up to 4096 px on the long side are supported.");
      }
      const canvas = document.createElement("canvas");
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext("2d")!.drawImage(img, 0, 0);
      const dataUrl = canvas.toDataURL("image/png");
      URL.revokeObjectURL(url);
      const background: BackgroundLayer = {
        id: "background",
        kind: "background",
        name: "Background",
        dataUrl,
        originalUrl: dataUrl,
        visible: true,
        locked: false,
        opacity: 1,
      };
      set({
        project: {
          id: `p_${Date.now().toString(36)}`,
          name: file.name.replace(/\.[^.]+$/, ""),
          width: img.naturalWidth,
          height: img.naturalHeight,
          layers: [background],
          createdAt: new Date().toISOString(),
        },
        tool: "select",
        selectedId: null,
        history: [],
        future: [],
        zoom: 1,
        toast: `${img.naturalWidth} × ${img.naturalHeight} image loaded`,
      });
    } catch (err) {
      set({ toast: err instanceof Error ? err.message : "Could not open that image." });
    }
  },

  loadProject: (project) =>
    set({ project, history: [], future: [], selectedId: null, zoom: 1, toast: "Project restored" }),

  newProject: () =>
    set({
      project: null,
      selectedId: null,
      history: [],
      future: [],
      tool: "select",
      compare: false,
    }),

  setTool: (tool) => set({ tool, brushPoints: [], includePoints: [] }),
  setShapeType: (shapeType) => set({ shapeType }),
  select: (selectedId) => set({ selectedId }),
  setZoom: (zoom) => set({ zoom: Math.max(0.1, Math.min(8, zoom)) }),
  toggleCompare: () => set((s) => ({ compare: !s.compare })),
  setDialog: (dialog) =>
    set({ showShortcuts: dialog === "shortcuts", showPreflight: dialog === "preflight" }),
  setExportOpen: (exportOpen) => set({ exportOpen }),
  clearToast: () => set({ toast: null }),

  grabAt: async (point) => {
    const state = get();
    if (!state.project) return;
    set({ busy: "Finding the object…", status: "Segmenting" });
    try {
      const source = await urlToData((state.project.layers[0] as BackgroundLayer).dataUrl);
      const result = grabObject(source, point, {
        include: state.includePoints,
        tolerance: 42,
        edgeThreshold: 110,
      });
      const layer: ObjectLayer = {
        id: uid("obj"),
        kind: "object",
        name: `Object ${state.project.layers.filter((l) => l.kind === "object").length + 1}`,
        dataUrl: dataToUrl(result.cutout),
        x: result.box.x,
        y: result.box.y,
        width: result.box.width,
        height: result.box.height,
        confidence: result.confidence,
        visible: true,
        locked: false,
        opacity: 1,
        tint: null,
        tintStrength: 0.8,
      };
      const layers = [...state.project.layers];
      layers[0] = { ...(layers[0] as BackgroundLayer), dataUrl: dataToUrl(result.plate) };
      layers.push(layer);
      set({
        ...commit(state, layers),
        selectedId: layer.id,
        includePoints: [],
        busy: null,
        status: `${layer.name} extracted · ${Math.round(result.confidence * 100)}% match`,
        toast: `${layer.name} added as an editable layer`,
      });
    } catch (err) {
      set({ busy: null, status: "Ready", toast: err instanceof Error ? err.message : "Extraction failed." });
    }
  },

  grabInBox: async (box) => {
    const state = get();
    if (!state.project) return;
    set({ busy: "Grabbing selection…", status: "Segmenting" });
    try {
      const source = await urlToData((state.project.layers[0] as BackgroundLayer).dataUrl);
      const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const result = grabObject(source, point, { box });
      const layer: ObjectLayer = {
        id: uid("obj"),
        kind: "object",
        name: `Object ${state.project.layers.filter((l) => l.kind === "object").length + 1}`,
        dataUrl: dataToUrl(result.cutout),
        x: result.box.x,
        y: result.box.y,
        width: result.box.width,
        height: result.box.height,
        confidence: result.confidence,
        visible: true,
        locked: false,
        opacity: 1,
        tint: null,
        tintStrength: 0.8,
      };
      const layers = [...state.project.layers];
      layers[0] = { ...(layers[0] as BackgroundLayer), dataUrl: dataToUrl(result.plate) };
      layers.push(layer);
      set({
        ...commit(state, layers),
        selectedId: layer.id,
        busy: null,
        status: `${layer.name} extracted`,
        toast: `${layer.name} added as an editable layer`,
      });
    } catch (err) {
      set({ busy: null, status: "Ready", toast: err instanceof Error ? err.message : "Extraction failed." });
    }
  },

  addBrushPoint: (point, remove = false) =>
    set((s) => ({ brushPoints: [...s.brushPoints, { ...point, label: remove ? 0 : 1 }] })),

  applyBrush: async () => {
    const state = get();
    const painted = state.brushPoints.filter((p) => p.label === 1);
    if (!state.project || painted.length < 2) {
      set({ toast: "Paint at least two points with the brush first." });
      return;
    }
    set({ busy: "Extracting painted object…", status: "Segmenting" });
    try {
      const source = await urlToData((state.project.layers[0] as BackgroundLayer).dataUrl);
      const result = grabObject(source, painted[0], { include: painted.slice(1) });
      const layer: ObjectLayer = {
        id: uid("obj"),
        kind: "object",
        name: `Brushed Object ${state.project.layers.filter((l) => l.kind === "object").length + 1}`,
        dataUrl: dataToUrl(result.cutout),
        x: result.box.x,
        y: result.box.y,
        width: result.box.width,
        height: result.box.height,
        confidence: result.confidence,
        visible: true,
        locked: false,
        opacity: 1,
        tint: null,
        tintStrength: 0.8,
      };
      const layers = [...state.project.layers];
      layers[0] = { ...(layers[0] as BackgroundLayer), dataUrl: dataToUrl(result.plate) };
      layers.push(layer);
      set({
        ...commit(state, layers),
        selectedId: layer.id,
        brushPoints: [],
        busy: null,
        status: `${layer.name} extracted`,
        toast: "Brush selection extracted",
      });
    } catch (err) {
      set({ busy: null, status: "Ready", toast: err instanceof Error ? err.message : "Extraction failed." });
    }
  },

  addIncludePoint: (point) => set((s) => ({ includePoints: [...s.includePoints, point] })),

  detectAllText: async () => {
    const state = get();
    if (!state.project) return;
    set({ busy: "Detecting text…", status: "OCR" });
    try {
      const source = await urlToData((state.project.layers[0] as BackgroundLayer).dataUrl);
      const regions = detectTextRegions(source);
      const existing = state.project.layers.filter((l) => l.kind === "text").length;
      const layers: Layer[] = [...state.project.layers];
      regions.forEach((region, i) => {
        const layer: TextLayer = {
          id: uid("txt"),
          kind: "text",
          name: `Text region ${existing + i + 1}`,
          text: region.text,
          x: region.box.x,
          y: region.box.y,
          width: region.box.width,
          height: region.box.height,
          fontSize: region.fontSize,
          fontFamily: "sans-serif",
          fontWeight: 600,
          fill: region.color,
          rotation: 0,
          visible: true,
          locked: false,
          opacity: 1,
        };
        layers.push(layer);
      });
      set({
        ...commit(state, layers),
        busy: null,
        status: `${regions.length} text regions found`,
        toast: regions.length ? `${regions.length} editable text layers added` : "No typography regions detected",
      });
    } catch (err) {
      set({ busy: null, status: "Ready", toast: err instanceof Error ? err.message : "Text detection failed." });
    }
  },

  addTextAt: (point) => {
    const state = get();
    if (!state.project) return;
    const layer: TextLayer = {
      id: uid("txt"),
      kind: "text",
      name: `Text ${state.project.layers.filter((l) => l.kind === "text").length + 1}`,
      text: "Double-click to edit",
      x: point.x,
      y: point.y,
      width: 260,
      height: 48,
      fontSize: 32,
      fontFamily: "sans-serif",
      fontWeight: 600,
      fill: "#111827",
      rotation: 0,
      visible: true,
      locked: false,
      opacity: 1,
    };
    set({ ...commit(state, [...state.project.layers, layer]), selectedId: layer.id, tool: "select" });
  },

  addShapeAt: (shape, point) => {
    const state = get();
    if (!state.project) return;
    const layer = {
      id: uid("shp"),
      kind: "shape" as const,
      shape,
      name: shape[0].toUpperCase() + shape.slice(1),
      x: point.x,
      y: point.y,
      width: 160,
      height: 120,
      fill: "#6366f1",
      stroke: "#4338ca",
      strokeWidth: 2,
      visible: true,
      locked: false,
      opacity: 1,
    };
    set({ ...commit(state, [...state.project.layers, layer]), selectedId: layer.id, tool: "select" });
  },

  eraseAt: async (point) => {
    const state = get();
    if (!state.project) return;
    set({ busy: "Erasing…", status: "Inpainting" });
    try {
      const source = await urlToData((state.project.layers[0] as BackgroundLayer).dataUrl);
      const result = grabObject(source, point, { tolerance: 34 });
      const layers = [...state.project.layers];
      layers[0] = { ...(layers[0] as BackgroundLayer), dataUrl: dataToUrl(result.plate) };
      set({
        ...commit(state, layers),
        busy: null,
        status: "Region erased and inpainted",
        toast: "Region erased — no layer created",
      });
    } catch (err) {
      set({ busy: null, status: "Ready", toast: err instanceof Error ? err.message : "Erase failed." });
    }
  },

  autoDetect: async () => {
    const state = get();
    if (!state.project) return [];
    set({ busy: "Scanning for objects…", status: "Detecting" });
    try {
      const source = await urlToData((state.project.layers[0] as BackgroundLayer).dataUrl);
      const { autoDetectObjects: detect } = engineModule;
      const points = detect(source, 6);
      set({ busy: null, status: `${points.length} objects found`, toast: `${points.length} candidate objects found` });
      return points;
    } catch (err) {
      set({ busy: null, status: "Ready", toast: err instanceof Error ? err.message : "Detection failed." });
      return [];
    }
  },

  updateLayer: (id, patch) => {
    const state = get();
    if (!state.project) return;
    const layers = state.project.layers.map((l) =>
      l.id === id ? ({ ...l, ...patch } as Layer) : l,
    );
    set({ ...commit(state, layers) });
  },

  removeLayer: (id) => {
    const state = get();
    if (!state.project || id === "background") return;
    set({
      ...commit(state, state.project.layers.filter((l) => l.id !== id)),
      selectedId: state.selectedId === id ? null : state.selectedId,
      toast: "Layer removed",
    });
  },

  reorderLayer: (id, direction) => {
    const state = get();
    if (!state.project) return;
    const layers = [...state.project.layers];
    const index = layers.findIndex((l) => l.id === id);
    const target = direction === "up" ? index + 1 : index - 1;
    if (index < 0 || target < 1 || target >= layers.length) return;
    [layers[index], layers[target]] = [layers[target], layers[index]];
    set(commit(state, layers));
  },

  duplicateLayer: (id) => {
    const state = get();
    if (!state.project) return;
    const source = state.project.layers.find((l) => l.id === id);
    if (!source || source.kind === "background") return;
    const copy = { ...source, id: uid("dup"), name: `${source.name} copy` } as Layer;
    set({ ...commit(state, [...state.project.layers, copy]), selectedId: copy.id, toast: "Layer duplicated" });
  },

  undo: () => {
    const state = get();
    if (!state.project || !state.history.length) return;
    const previous = state.history[state.history.length - 1];
    const layers = JSON.parse(previous) as Layer[];
    set({
      project: { ...state.project, layers },
      history: state.history.slice(0, -1),
      future: [...state.future, snapshot(state.project.layers)],
      toast: "Undo",
    });
  },

  redo: () => {
    const state = get();
    if (!state.project || !state.future.length) return;
    const next = state.future[state.future.length - 1];
    const layers = JSON.parse(next) as Layer[];
    set({
      project: { ...state.project, layers },
      future: state.future.slice(0, -1),
      history: [...state.history, snapshot(state.project.layers)],
      toast: "Redo",
    });
  },
}));
