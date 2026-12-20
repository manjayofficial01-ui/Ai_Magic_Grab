import type { ExportFormat } from "@/lib/export";
import { isInpaintMode } from "@/lib/inpaintEngines";
import type { ToolMode } from "@/store/editorStore";
import type { InpaintMode, PrintGuidePreset, QualityMode } from "@/types/project";

export const PREFS_STORAGE_KEY = "layercraft.prefs.v1";

export type ToolbarId = "capture" | "editor" | "palette" | "layers" | "inspector";

/** Colour schemes. `canva` is the bright, rounded Canva-style workspace. */
export type AppTheme = "dark" | "light" | "canva";
export type ToolbarOrientation = "horizontal" | "vertical";

export interface ToolbarLayout {
  visible: boolean;
  orientation: ToolbarOrientation;
  position: { x: number; y: number };
  collapsed: boolean;
  docked: boolean;
}

export type ToolbarLayoutMap = Record<ToolbarId, ToolbarLayout>;

export const TOOLBAR_LABELS: Record<ToolbarId, string> = {
  capture: "Extraction toolbar",
  editor: "Image editing toolbar",
  palette: "Selection tool palette",
  layers: "Layers panel",
  inspector: "Inspector / Properties",
};

export const DEFAULT_TOOLBAR_LAYOUTS: ToolbarLayoutMap = {
  capture: {
    visible: true,
    orientation: "horizontal",
    position: { x: 336, y: 92 },
    collapsed: false,
    docked: false,
  },
  editor: {
    visible: true,
    orientation: "vertical",
    position: { x: 336, y: 190 },
    collapsed: false,
    docked: false,
  },
  palette: {
    visible: true,
    orientation: "horizontal",
    position: { x: 24, y: 88 },
    collapsed: false,
    docked: true,
  },
  layers: {
    visible: true,
    orientation: "vertical",
    position: { x: 16, y: 88 },
    collapsed: false,
    docked: true,
  },
  inspector: {
    visible: true,
    orientation: "vertical",
    position: { x: 1136, y: 56 },
    collapsed: false,
    docked: true,
  },
};

export const DEFAULT_TOOL_SHORTCUTS: Record<ToolMode, string> = {
  select: "v",
  click_grab: "g",
  box_grab: "b",
  brush_grab: "w",
  free_lasso: "l",
  polygon_lasso: "p",
  ai_select: "a",
  hotspot_edit: "o",
  text_grab: "t",
  eraser_click: "e",
  style_copy: "c",
  pan: "h",
};

export interface AppPreferences {
  /** v1: showCanvasGrid was inert (always-on checkerboard). v2: the toggle is live;
   *  legacy documents materialize the old effective value (true) on load.
   *  v3: LaMa is the default fill engine. A stored "telea" in an older document
   *  was that document's default, not a choice, so it is moved to LaMa on load. */
  version: 1 | 2 | 3;
  theme: AppTheme;
  singleKeyShortcutsEnabled: boolean;
  toolShortcuts: Record<ToolMode, string>;
  defaultDilationRadius: number;
  defaultInpaintMode: InpaintMode;
  /** Extraction quality ladder (report §20.2): instant | balanced | ultra. */
  defaultQualityMode: QualityMode;
  defaultExportFormat: ExportFormat;
  showCanvasGrid: boolean;
  /** Non-printing canvas guide preset used for editorial / print layouts. */
  printGuide: PrintGuidePreset;
  /** Page count used by the parametric book-spine guide. */
  bookPages: number;
  /** Paper caliper in mm per page (80gsm white ≈ 0.0572, 90gsm cream ≈ 0.0635). */
  paperCaliperMm: number;
  /** Photoshop-style horizontal/vertical rulers around the canvas. */
  showRulers: boolean;
  /** User-controlled placement for every movable workspace toolbar. */
  toolbars: ToolbarLayoutMap;
}

export const DEFAULT_PREFERENCES: AppPreferences = {
  version: 3,
  theme: "light",
  singleKeyShortcutsEnabled: true,
  toolShortcuts: { ...DEFAULT_TOOL_SHORTCUTS },
  defaultDilationRadius: 10,
  defaultInpaintMode: "lama",
  defaultQualityMode: "balanced",
  defaultExportFormat: "png",
  showCanvasGrid: false,
  printGuide: "none",
  bookPages: 200,
  paperCaliperMm: 0.0572,
  showRulers: false,
  toolbars: {
    capture: { ...DEFAULT_TOOLBAR_LAYOUTS.capture, position: { ...DEFAULT_TOOLBAR_LAYOUTS.capture.position } },
    editor: { ...DEFAULT_TOOLBAR_LAYOUTS.editor, position: { ...DEFAULT_TOOLBAR_LAYOUTS.editor.position } },
    palette: { ...DEFAULT_TOOLBAR_LAYOUTS.palette, position: { ...DEFAULT_TOOLBAR_LAYOUTS.palette.position } },
    layers: { ...DEFAULT_TOOLBAR_LAYOUTS.layers, position: { ...DEFAULT_TOOLBAR_LAYOUTS.layers.position } },
    inspector: {
      ...DEFAULT_TOOLBAR_LAYOUTS.inspector,
      position: { ...DEFAULT_TOOLBAR_LAYOUTS.inspector.position },
    },
  },
};

const PRINT_GUIDES: PrintGuidePreset[] = [
  "none",
  "thirds",
  "golden",
  "editorial_12",
  "bleed_safe",
  "trifold",
  "book_spine",
];

function sanitizeShortcutKey(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.trim().toLowerCase();
  return /^[a-z0-9]$/.test(cleaned) ? cleaned : fallback;
}

function sanitizeNumber(raw: unknown, fallback: number, min: number, max: number): number {
  return typeof raw === "number" && Number.isFinite(raw)
    ? Math.max(min, Math.min(max, Math.round(raw)))
    : fallback;
}

function sanitizeToolbarLayout(raw: unknown, fallback: ToolbarLayout): ToolbarLayout {
  const value = raw as Partial<ToolbarLayout> | null;
  const position = value?.position as Partial<{ x: number; y: number }> | undefined;
  return {
    visible: typeof value?.visible === "boolean" ? value.visible : fallback.visible,
    orientation:
      value?.orientation === "horizontal" || value?.orientation === "vertical"
        ? value.orientation
        : fallback.orientation,
    position: {
      x: sanitizeNumber(position?.x, fallback.position.x, 0, 4096),
      y: sanitizeNumber(position?.y, fallback.position.y, 0, 4096),
    },
    collapsed: typeof value?.collapsed === "boolean" ? value.collapsed : fallback.collapsed,
    docked: typeof value?.docked === "boolean" ? value.docked : fallback.docked,
  };
}

function sanitizeToolbarLayouts(raw: unknown): ToolbarLayoutMap {
  const value = (raw && typeof raw === "object" ? raw : {}) as Partial<ToolbarLayoutMap>;
  return {
    capture: sanitizeToolbarLayout(value.capture, DEFAULT_TOOLBAR_LAYOUTS.capture),
    editor: sanitizeToolbarLayout(value.editor, DEFAULT_TOOLBAR_LAYOUTS.editor),
    palette: sanitizeToolbarLayout(value.palette, DEFAULT_TOOLBAR_LAYOUTS.palette),
    layers: sanitizeToolbarLayout(value.layers, DEFAULT_TOOLBAR_LAYOUTS.layers),
    inspector: sanitizeToolbarLayout(value.inspector, DEFAULT_TOOLBAR_LAYOUTS.inspector),
  };
}

export function normalizePreferences(raw: unknown): AppPreferences {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_PREFERENCES,
      toolShortcuts: { ...DEFAULT_TOOL_SHORTCUTS },
      toolbars: sanitizeToolbarLayouts(undefined),
    };
  }
  const obj = raw as Partial<AppPreferences>;
  const toolShortcuts = { ...DEFAULT_TOOL_SHORTCUTS };
  if (obj.toolShortcuts && typeof obj.toolShortcuts === "object") {
    for (const key of Object.keys(DEFAULT_TOOL_SHORTCUTS) as ToolMode[]) {
      toolShortcuts[key] = sanitizeShortcutKey(obj.toolShortcuts[key], DEFAULT_TOOL_SHORTCUTS[key]);
    }
  }
  const radius =
    typeof obj.defaultDilationRadius === "number" && Number.isFinite(obj.defaultDilationRadius)
      ? Math.max(0, Math.min(32, Math.round(obj.defaultDilationRadius)))
      : DEFAULT_PREFERENCES.defaultDilationRadius;
  // v2 wrote "telea" into every profile because it was the default, not because
  // it was chosen, so those profiles move to LaMa. v3 profiles honor the choice.
  const legacyEngine = (obj.version ?? 1) < 3;
  const inpaint: InpaintMode =
    legacyEngine && obj.defaultInpaintMode === "telea"
      ? DEFAULT_PREFERENCES.defaultInpaintMode
      : isInpaintMode(obj.defaultInpaintMode)
        ? obj.defaultInpaintMode
        : DEFAULT_PREFERENCES.defaultInpaintMode;
  const legacyGrid = (obj.version ?? 1) < 2;
  const exportFmt: ExportFormat =
    obj.defaultExportFormat === "png" ||
    obj.defaultExportFormat === "jpeg" ||
    obj.defaultExportFormat === "webp" ||
    obj.defaultExportFormat === "psd" ||
    obj.defaultExportFormat === "svg" ||
    obj.defaultExportFormat === "png2x"
      ? obj.defaultExportFormat
      : DEFAULT_PREFERENCES.defaultExportFormat;

  return {
    version: 3,
    theme:
      obj.theme === "light" || obj.theme === "canva" || obj.theme === "dark"
        ? obj.theme
        : DEFAULT_PREFERENCES.theme,
    singleKeyShortcutsEnabled:
      typeof obj.singleKeyShortcutsEnabled === "boolean"
        ? obj.singleKeyShortcutsEnabled
        : DEFAULT_PREFERENCES.singleKeyShortcutsEnabled,
    toolShortcuts,
    defaultDilationRadius: radius,
    defaultInpaintMode: inpaint,
    defaultQualityMode:
      obj.defaultQualityMode === "instant" ||
      obj.defaultQualityMode === "balanced" ||
      obj.defaultQualityMode === "ultra"
        ? obj.defaultQualityMode
        : DEFAULT_PREFERENCES.defaultQualityMode,
    defaultExportFormat: exportFmt,
    // v1 documents stored an inert default (false) written by whole-object saves;
    // the effective behavior was always-on, so legacy loads materialize true. v2
    // documents honor the user's explicit choice.
    showCanvasGrid: legacyGrid
      ? true
      : typeof obj.showCanvasGrid === "boolean"
        ? obj.showCanvasGrid
        : DEFAULT_PREFERENCES.showCanvasGrid,
    printGuide: PRINT_GUIDES.includes(obj.printGuide as PrintGuidePreset)
      ? (obj.printGuide as PrintGuidePreset)
      : DEFAULT_PREFERENCES.printGuide,
    bookPages:
      typeof obj.bookPages === "number" && Number.isFinite(obj.bookPages)
        ? Math.max(1, Math.min(2000, Math.round(obj.bookPages)))
        : DEFAULT_PREFERENCES.bookPages,
    paperCaliperMm:
      typeof obj.paperCaliperMm === "number" && Number.isFinite(obj.paperCaliperMm)
        ? Math.max(0.03, Math.min(0.2, obj.paperCaliperMm))
        : DEFAULT_PREFERENCES.paperCaliperMm,
    showRulers:
      typeof obj.showRulers === "boolean"
        ? obj.showRulers
        : DEFAULT_PREFERENCES.showRulers,
    toolbars: sanitizeToolbarLayouts(obj.toolbars),
  };
}

export function loadPreferences(): AppPreferences {
  if (typeof window === "undefined") return DEFAULT_PREFERENCES;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return normalizePreferences(undefined);
    return normalizePreferences(JSON.parse(raw));
  } catch {
    return normalizePreferences(undefined);
  }
}

export function savePreferences(prefs: AppPreferences): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota issues for preferences.
  }
}
