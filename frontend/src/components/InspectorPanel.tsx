"use client";

import { useEffect, useRef, useState } from "react";
import { FillSwatch } from "@/components/FillSwatch";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  EyeOff,
  ImagePlus,
  Layers,
  Link2,
  Maximize2,
  Minimize2,
  Palette,
  RefreshCw,
  ScanLine,
  ShieldCheck,
  Sliders,
  Sparkles,
  Trash2,
  Type,
  Upload,
  X,
} from "lucide-react";
import { fetchHealth, previewDepth } from "@/lib/api";
import { describeInpaintEngine, INPAINT_ENGINES, type InpaintEngineMap } from "@/lib/inpaintEngines";
import { CURATED_GOOGLE_FONTS, ensureWebFontLoaded } from "@/lib/fonts";
import {
  listLocalFonts,
  loadLocalFonts,
  removeLocalFont,
  uploadLocalFont,
  type LocalFont,
} from "@/lib/localFonts";
import { contextTitle, type ExtractionAction, type PropertiesContext } from "@/components/toolbarContext";
import type { ToolMode } from "@/store/editorStore";
import {
  applySurfacePreset,
  buildSurfacePrompt,
  PRINT_FINISH_OPTIONS,
  SURFACE_TOPOLOGY_OPTIONS,
} from "@/lib/warp";
import type {
  BlendMode,
  DepthPreview,
  InpaintMode,
  ObjectLayer,
  PrintFinish,
  ProjectDocument,
  SurfaceTopology,
  TextLayer,
  TextWarp,
} from "@/types/project";

export interface InspectorPanelProps {
  project: ProjectDocument;
  selectedLayerId: string | null;
  selectedLayerIds: string[];
  toolMode: ToolMode;
  busy: boolean;
  aiPrompt: string;
  aiBusy: boolean;
  onAiPromptChange: (value: string) => void;
  onAiSelect: () => void;
  onMerge: () => void;
  onClearSelection: () => void;
  onUpdateObject: (id: string, patch: Partial<ObjectLayer>) => void;
  onUpdateText: (id: string, patch: Partial<TextLayer>) => void;
  onUpdateBackground: (patch: { opacity?: number }) => void;
  onChangeDilation: (radius: number) => void;
  onChangeInpaintMode: (mode: InpaintMode) => void;
  onReInpaint: () => void;
  onRemoveBackground: (replacement: "white" | "transparent") => void;
  onRemoveObjectBackground: () => void;
  objectBgBusy: boolean;
  maskLockName: string | null;
  onMaskLockChange: (file: File | null) => void;
  className?: string;
  onCloseDrawer?: () => void;
  /** Which side of the workspace this panel occupies. */
  side?: "left" | "right";
  /** Active toolbar tool; renders a tool-specific card above the layer settings. */
  context?: PropertiesContext | null;
  onCloseProperties?: () => void;
  onAddImage?: (file: File) => void;
  onRunExtractionAction?: (action: ExtractionAction) => void;
  collapsed?: boolean;
  onLayoutChange?: (patch: { collapsed?: boolean; visible?: boolean }) => void;
}

const DEFAULT_TINT = "#4F46E5";

const CAPTURE_HINTS: Record<ToolMode, string> = {
  select: "Click any layer on the canvas or in the Layers panel to edit its live properties below.",
  click_grab: "Click the object you want. The selection snaps to the whole silhouette, not a colour patch.",
  box_grab: "Drag a box around a single object. The whole object is refined inside that box.",
  brush_grab: "Paint over the object. The brush is a seed; the final mask grows to the complete region.",
  free_lasso: "Draw a freehand loop around the object to seed the silhouette.",
  polygon_lasso: "Click points around the object, then close the polygon to seed the silhouette.",
  ai_select: "Describe the object below. AI Select separates the dominant match into a new layer.",
  hotspot_edit: "Click the image to place white pins. Select pins to scope an edit to those objects.",
  text_grab: "Click the words you want. Existing text layers stay untouched.",
  eraser_click: "Click an object to erase it from the image without creating a layer.",
  style_copy: "Click a layer to sample its fill, stroke and opacity, then click another layer to apply that style.",
  pan: "Drag the canvas to pan. Use the zoom controls in the header for scale.",
};

const ACTION_HINTS: Record<ExtractionAction, string> = {
  autoDetect: "Finds up to six object silhouettes and turns each into an editable layer.",
  grabText: "Reads typography regions and rebuilds them as editable text layers.",
  extractAll: "Combines object extraction, text extraction, and clean-plate reconstruction in one pass.",
  batch: "Runs the full extraction pipeline across up to twenty images with per-file status.",
};

type DimensionUnit = "px" | "mm" | "cm" | "in";

const DIMENSION_UNITS: { id: DimensionUnit; label: string }[] = [
  { id: "px", label: "px" },
  { id: "mm", label: "mm" },
  { id: "cm", label: "cm" },
  { id: "in", label: "in" },
];

function pxToUnit(px: number, unit: DimensionUnit): number {
  if (unit === "px") return Math.round(px);
  const inches = px / 96;
  if (unit === "in") return Math.round(inches * 100) / 100;
  if (unit === "cm") return Math.round(inches * 2.54 * 100) / 100;
  return Math.round(inches * 25.4 * 10) / 10;
}

function unitToPx(value: number, unit: DimensionUnit): number {
  if (unit === "px") return value;
  if (unit === "in") return value * 96;
  if (unit === "cm") return (value / 2.54) * 96;
  return (value / 25.4) * 96;
}

const BLEND_MODES: { value: BlendMode; label: string }[] = [
  { value: "source-over", label: "Normal" },
  { value: "multiply", label: "Multiply" },
  { value: "screen", label: "Screen" },
  { value: "overlay", label: "Overlay" },
  { value: "darken", label: "Darken" },
  { value: "lighten", label: "Lighten" },
];

const TONE_CONTROLS: { key: "brightness" | "contrast" | "saturation"; label: string }[] = [
  { key: "brightness", label: "Brightness" },
  { key: "contrast", label: "Contrast" },
  { key: "saturation", label: "Saturation" },
];

const fieldClass =
  "w-full min-h-8 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]";
const labelClass = "mb-1 block text-[13px] leading-[18px] text-[var(--text-secondary)]";
const mutedClass = "text-[13px] leading-[18px] text-[var(--text-muted)]";

export function InspectorPanel({
  project,
  selectedLayerId,
  selectedLayerIds,
  toolMode,
  busy,
  aiPrompt,
  aiBusy,
  onAiPromptChange,
  onAiSelect,
  onMerge,
  onClearSelection,
  onUpdateObject,
  onUpdateText,
  onUpdateBackground,
  onChangeDilation,
  onChangeInpaintMode,
  onReInpaint,
  onRemoveBackground,
  onRemoveObjectBackground,
  objectBgBusy,
  maskLockName,
  onMaskLockChange,
  className = "",
  onCloseDrawer,
  side = "right",
  context = null,
  onCloseProperties,
  onAddImage,
  onRunExtractionAction,
  collapsed = false,
  onLayoutChange,
}: InspectorPanelProps) {
  const selectedObject = project.objects.find((object) => object.id === selectedLayerId) || null;
  const selectedText = project.texts.find((text) => text.id === selectedLayerId) || null;
  const surfaceWarp = selectedText?.warp ?? null;

  const [inpaintEngines, setInpaintEngines] = useState<InpaintEngineMap>({});
  const plateRevision = project.background.plateRevision;
  useEffect(() => {
    // Refetched after every rebuild: a model that failed to load shows up here.
    let alive = true;
    fetchHealth()
      .then((health) => {
        if (alive) setInpaintEngines(health.inpaintEngines ?? {});
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [plateRevision]);

  const updateWarp = (patch: Partial<TextWarp>) => {
    if (!selectedText || !selectedText.warp) return;
    onUpdateText(selectedText.id, { warp: { ...selectedText.warp, ...patch } });
  };

  const [depth, setDepth] = useState<DepthPreview | null>(null);
  const [depthBusy, setDepthBusy] = useState(false);
  const [depthError, setDepthError] = useState<string | null>(null);
  const [localFonts, setLocalFonts] = useState<LocalFont[]>([]);
  const [fontBusy, setFontBusy] = useState(false);
  const [fontError, setFontError] = useState<string | null>(null);
  const [fontNotice, setFontNotice] = useState<string | null>(null);
  const contextImageRef = useRef<HTMLInputElement | null>(null);
  const [dimensionUnit, setDimensionUnit] = useState<DimensionUnit>("px");
  const [dimensionsLinked, setDimensionsLinked] = useState(false);

  useEffect(() => {
    setDepth(null);
    setDepthError(null);
  }, [project.id]);

  useEffect(() => {
    loadLocalFonts()
      .then(setLocalFonts)
      .catch(() => setLocalFonts([]));
  }, []);

  const loadDepth = async () => {
    setDepthBusy(true);
    setDepthError(null);
    try {
      setDepth(await previewDepth(project.id));
    } catch (error) {
      setDepthError(error instanceof Error ? error.message : "Depth preview failed.");
    } finally {
      setDepthBusy(false);
    }
  };

  const applyFont = async (
    layer: TextLayer,
    family: string,
    weight = layer.fontWeight,
    style = layer.fontStyle,
    explicitUrl?: string | null
  ) => {
    await ensureWebFontLoaded(family, weight, style, explicitUrl);
    onUpdateText(layer.id, { fontFamily: family, fontWeight: weight, fontStyle: style });
  };

  const handleUploadFont = async (file: File | null) => {
    if (!file) return;
    setFontBusy(true);
    setFontError(null);
    setFontNotice(null);
    try {
      const record = await uploadLocalFont(file);
      setLocalFonts(await listLocalFonts());
      if (selectedText) {
        await applyFont(selectedText, record.family);
        setFontNotice(`Added and applied "${record.family}".`);
      } else {
        setFontNotice(`Added "${record.family}". Select a text layer, then press Apply.`);
      }
    } catch (error) {
      setFontError(error instanceof Error ? error.message : "Could not add the font.");
    } finally {
      setFontBusy(false);
    }
  };

  const handleApplyLocalFont = async (family: string) => {
    if (!selectedText) {
      setFontError("Select a text layer first, then apply the font.");
      return;
    }
    setFontError(null);
    await applyFont(selectedText, family);
    setFontNotice(`Applied "${family}".`);
  };

  const handleRemoveLocalFont = async (font: LocalFont) => {
    setFontError(null);
    try {
      await removeLocalFont(font.id);
      setLocalFonts(await listLocalFonts());
      setFontNotice(`Removed "${font.family}". Existing text keeps the name and falls back.`);
    } catch (error) {
      setFontError(error instanceof Error ? error.message : "Could not remove the font.");
    }
  };

  const contextLabel = context ? contextTitle(context) : "Inspector";
  const contextHint = !context
    ? null
    : context.kind === "editor"
      ? context.tool === "text"
        ? "Click the canvas to place a text box, then edit copy, typeface, size and colour below."
        : context.tool === "image"
          ? "Add a PNG, JPG or WebP image. It becomes a movable object layer with full properties below."
          : context.tool === "select"
            ? "Select any layer on the canvas or in the Layers panel to edit its live properties below."
            : "Click the canvas to place the shape. Its fill, stroke and border width live in the bar above the canvas."
      : context.kind === "capture"
        ? CAPTURE_HINTS[context.tool]
        : ACTION_HINTS[context.action];

  return (
    <aside
      data-editor-inspector="true"
      className={`flex shrink-0 flex-col border-[var(--border-subtle)] bg-[var(--bg-panel)] ${
        collapsed ? "w-11" : "w-76 max-w-[90vw]"
      } ${side === "left" ? "border-r" : "border-l"} ${className}`}
    >
      <div
        className={`border-b border-[var(--border-subtle)] text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] ${
          collapsed ? "flex flex-col items-center gap-1 px-1 py-2" : "flex items-center justify-between gap-2 px-3 py-2.5"
        }`}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Sliders className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" />
          {!collapsed ? (
            <span className="truncate">{context ? `Properties · ${contextLabel}` : "Inspector"}</span>
          ) : null}
        </span>
        <div className={collapsed ? "flex flex-col items-center gap-1" : "flex items-center gap-1"}>
          {onLayoutChange ? (
            <button
              type="button"
              onClick={() => onLayoutChange({ collapsed: !collapsed })}
              aria-label={collapsed ? "Expand inspector panel" : "Shrink inspector panel"}
              title={collapsed ? "Expand panel" : "Shrink to icons"}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              {collapsed ? <Maximize2 className="h-4 w-4" /> : <Minimize2 className="h-4 w-4" />}
            </button>
          ) : null}
          {onCloseProperties ? (
            <button
              type="button"
              onClick={onCloseProperties}
              aria-label="Close properties panel"
              title="Close properties and restore the Inspector"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
          {onCloseDrawer ? (
            <button
              type="button"
              onClick={onCloseDrawer}
              aria-label="Close inspector panel"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] lg:hidden"
            >
              <X className="h-4 w-4" />
            </button>
          ) : null}
          {onLayoutChange ? (
            <button
              type="button"
              onClick={() => onLayoutChange({ visible: false })}
              aria-label="Hide inspector panel"
              title="Hide panel"
              className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <EyeOff className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      <div className={`amg-panel-scroll min-h-0 flex-1 space-y-5 overflow-y-scroll p-3 text-xs ${collapsed ? "hidden" : ""}`}>
        {context && contextHint ? (
          <section className="space-y-3 rounded-xl border border-[var(--accent-border)]/50 bg-[var(--bg-canvas)] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--accent-text)]">
              <Sliders className="h-3.5 w-3.5" />
              {contextLabel}
            </div>
            <p className="text-xs leading-5 text-[var(--text-secondary)]">{contextHint}</p>

            {context.kind === "editor" && context.tool === "image" && onAddImage ? (
              <div>
                <input
                  ref={contextImageRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) onAddImage(file);
                    event.target.value = "";
                  }}
                />
                <button
                  type="button"
                  onClick={() => contextImageRef.current?.click()}
                  className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  <ImagePlus className="h-4 w-4" />
                  Choose image
                </button>
              </div>
            ) : null}


            {/* Auto grab / Grab text / Extract all are permanent buttons on the
                canvas action bar, so the panel only offers the one command the
                bar does not have. */}
            {context.kind === "action" && context.action === "batch" && onRunExtractionAction ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => onRunExtractionAction(context.action)}
                className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Sparkles className="h-4 w-4" />
                {busy ? "Working..." : "Open batch dialog"}
              </button>
            ) : null}
          </section>
        ) : null}

        {toolMode === "ai_select" ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onAiSelect();
            }}
            className="space-y-3 rounded-xl border border-[var(--accent-border)]/50 bg-[var(--bg-canvas)] p-3"
          >
            <div className="flex items-center gap-1.5 font-semibold text-[var(--accent-text)]">
              <Sparkles className="h-3.5 w-3.5" />
              AI-Powered Selection
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Describe what to select. The most dominant matching object is separated into its own
              layer.
            </p>
            <div>
              <label className={labelClass} htmlFor="ai-selection-prompt">
                Selection prompt
              </label>
              <input
                id="ai-selection-prompt"
                type="text"
                value={aiPrompt}
                onChange={(event) => onAiPromptChange(event.target.value)}
                placeholder="Describe an object, e.g. the largest fruit"
                className={fieldClass}
              />
            </div>
            <button
              type="submit"
              disabled={aiBusy || aiPrompt.trim().length < 2}
              className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              <Sparkles className="h-3.5 w-3.5" />
              {aiBusy ? "Selecting..." : "Select dominant match"}
            </button>
          </form>
        ) : null}

        {selectedLayerIds.length > 1 ? (
          <div className="space-y-2.5 rounded-xl border border-[var(--accent-border)]/50 bg-[var(--bg-canvas)] p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--accent-text)]">
                {selectedLayerIds.length} layers selected
              </span>
              <button
                type="button"
                onClick={onClearSelection}
                aria-label="Clear layer selection"
                className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-secondary)]">
              Merge combines selected layers into one editable object. Text layers are rasterized
              into the merged cutout.
            </p>
            <button
              type="button"
              onClick={onMerge}
              disabled={busy || aiBusy}
              className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              <Layers className="h-3.5 w-3.5" />
              Merge selected layers
            </button>
          </div>
        ) : null}

        {selectedText ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--success)]">
                <Type className="h-3.5 w-3.5" />
                <span>Typography</span>
              </div>
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-xs text-[var(--success)]">
                {Math.round(selectedText.confidence * 100)}% OCR
              </span>
            </div>

            {/* Text content is edited inline on the canvas (double-click). This
                panel keeps the typography controls only; a second textarea here
                duplicated the inline editor and could drift from its draft. */}
            <p className={mutedClass}>Double-click the text on the canvas to edit its wording.</p>

            {selectedText.matchedFonts.length > 0 ? (
              <div>
                <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                  <span>Matched Fonts</span>
                  <span className="text-xs text-[var(--accent-text)]">Click to apply</span>
                </div>
                <div className="space-y-1">
                  {selectedText.matchedFonts.map((candidate) => {
                    const active = selectedText.fontFamily === candidate.family;
                    return (
                      <button
                        key={`${candidate.source}-${candidate.family}`}
                        type="button"
                        onClick={() =>
                          void applyFont(
                            selectedText,
                            candidate.family,
                            candidate.weight,
                            candidate.style,
                            candidate.googleFontUrl
                          )
                        }
                        aria-pressed={active}
                        className={`flex min-h-8 w-full items-center justify-between rounded-md border px-2.5 py-1.5 text-left transition-colors ${
                          active
                            ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--accent-border)]"
                        }`}
                      >
                        <span className="truncate font-medium" style={{ fontFamily: candidate.family }}>
                          {candidate.family}
                        </span>
                        <span className="ml-2 shrink-0 font-mono text-xs text-[var(--text-muted)]">
                          {candidate.source} · {Math.round(candidate.confidence * 100)}%
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            <div>
              <label className={labelClass} htmlFor="font-family">
                Font Family
              </label>
              <select
                id="font-family"
                value={selectedText.fontFamily}
                onChange={(event) => void applyFont(selectedText, event.target.value)}
                className={fieldClass}
              >
                {Array.from(
                  new Set([
                    selectedText.fontFamily,
                    ...selectedText.matchedFonts.map((match) => match.family),
                    ...localFonts.map((font) => font.family),
                    ...CURATED_GOOGLE_FONTS,
                  ])
                ).map((family) => (
                  <option key={family} value={family}>
                    {family}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className={labelClass} htmlFor="font-size">
                  Size (px)
                </label>
                <input
                  id="font-size"
                  type="number"
                  min={6}
                  max={300}
                  value={Math.round(selectedText.fontSize)}
                  onChange={(event) =>
                    onUpdateText(selectedText.id, {
                      fontSize: Math.max(6, Number(event.target.value) || 12),
                    })
                  }
                  className={fieldClass}
                />
              </div>
              <div>
                <span className={labelClass}>Color</span>
                <div className="flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2 py-1">
                  <FillSwatch
                    label="Text colour"
                    value={selectedText.fill}
                    className="h-6 w-8"
                    onChange={(fill) => onUpdateText(selectedText.id, { fill: fill.toUpperCase() })}
                  />
                  <span className="font-mono text-xs uppercase text-[var(--text-secondary)]">
                    {selectedText.fill ?? "None"}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateText(selectedText.id, { fill: selectedText.fill === null ? "#111827" : null })
                    }
                    aria-pressed={selectedText.fill === null}
                    aria-label="No fill"
                    title={selectedText.fill === null ? "Restore a colour" : "None — paint nothing"}
                    className={`ml-auto inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border ${
                      selectedText.fill === null
                        ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                        : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <svg viewBox="0 0 16 16" aria-hidden="true" className="h-3.5 w-3.5">
                      <rect
                        x="1.25"
                        y="1.25"
                        width="13.5"
                        height="13.5"
                        rx="1.5"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.4"
                      />
                      <line x1="2" y1="14" x2="14" y2="2" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  </button>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className={labelClass} htmlFor="font-weight">
                  Weight
                </label>
                <select
                  id="font-weight"
                  value={selectedText.fontWeight}
                  onChange={(event) =>
                    onUpdateText(selectedText.id, { fontWeight: Number(event.target.value) })
                  }
                  className={fieldClass}
                >
                  {[400, 500, 600, 700, 800].map((weight) => (
                    <option key={weight} value={weight}>
                      {weight}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <span className={labelClass}>Alignment</span>
                <div
                  role="group"
                  aria-label="Text alignment"
                  className="flex min-h-8 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-0.5"
                >
                  {(
                    [
                      { id: "left", icon: AlignLeft, label: "Align left" },
                      { id: "center", icon: AlignCenter, label: "Align center" },
                      { id: "right", icon: AlignRight, label: "Align right" },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => onUpdateText(selectedText.id, { align: item.id })}
                        title={item.label}
                        aria-label={item.label}
                        aria-pressed={selectedText.align === item.id}
                        className={`inline-flex min-h-7 flex-1 items-center justify-center rounded ${
                          selectedText.align === item.id
                            ? "bg-[var(--accent)] text-white"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className={labelClass} htmlFor="text-pos-x">
                  X (px)
                </label>
                <input
                  id="text-pos-x"
                  type="number"
                  value={Math.round(selectedText.x)}
                  onChange={(event) =>
                    onUpdateText(selectedText.id, { x: Number(event.target.value) || 0 })
                  }
                  className={fieldClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="text-pos-y">
                  Y (px)
                </label>
                <input
                  id="text-pos-y"
                  type="number"
                  value={Math.round(selectedText.y)}
                  onChange={(event) =>
                    onUpdateText(selectedText.id, { y: Number(event.target.value) || 0 })
                  }
                  className={fieldClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="text-width">
                  Width ({dimensionUnit})
                </label>
                <div className="flex gap-1">
                  <input
                    id="text-width"
                    type="number"
                    min={dimensionUnit === "px" ? 24 : 0.01}
                    step={dimensionUnit === "px" ? 1 : 0.01}
                    value={pxToUnit(selectedText.width, dimensionUnit)}
                    onChange={(event) => {
                      const px = unitToPx(Number(event.target.value) || 0, dimensionUnit);
                      onUpdateText(selectedText.id, { width: Math.max(24, Math.round(px)) });
                    }}
                    className={fieldClass}
                  />
                  <select
                    aria-label="Text width unit"
                    value={dimensionUnit}
                    onChange={(event) => setDimensionUnit(event.target.value as DimensionUnit)}
                    className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1 text-xs text-[var(--text-primary)]"
                  >
                    {DIMENSION_UNITS.map((unit) => (
                      <option key={unit.id} value={unit.id}>{unit.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="space-y-2.5">
              <div>
                <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                  <span>Rotation</span>
                  <span className="font-mono">{Math.round(selectedText.rotation)}°</span>
                </div>
                <input
                  type="range"
                  min={-180}
                  max={180}
                  value={selectedText.rotation}
                  aria-label="Text rotation"
                  onChange={(event) =>
                    onUpdateText(selectedText.id, { rotation: Number(event.target.value) })
                  }
                  className="h-6 w-full accent-[var(--accent)]"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                  <span>Opacity</span>
                  <span className="font-mono">{Math.round(selectedText.opacity * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selectedText.opacity}
                  aria-label="Text opacity"
                  onChange={(event) =>
                    onUpdateText(selectedText.id, { opacity: Number(event.target.value) })
                  }
                  className="h-6 w-full accent-[var(--accent)]"
                />
              </div>
            </div>
            {surfaceWarp ? (
              <div className="space-y-3 rounded-xl border border-[var(--accent-border)]/50 bg-[var(--bg-canvas)] p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent-text)]">
                    <ScanLine className="h-3.5 w-3.5" />
                    Surface warp
                  </span>
                  <span className="max-w-[45%] truncate rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                    On {surfaceWarp.targetLabel ?? "object"}
                  </span>
                </div>
                <p className={mutedClass}>{surfaceWarp.note}</p>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className={labelClass} htmlFor="surface-shape">
                      Shape
                    </label>
                    <select
                      id="surface-shape"
                      value={surfaceWarp.topology}
                      onChange={(event) =>
                        onUpdateText(selectedText!.id, {
                          warp: applySurfacePreset(
                            surfaceWarp,
                            event.target.value as SurfaceTopology
                          ),
                        })
                      }
                      className={fieldClass}
                    >
                      {SURFACE_TOPOLOGY_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="surface-finish">
                      Ink finish
                    </label>
                    <select
                      id="surface-finish"
                      value={surfaceWarp.finish}
                      onChange={(event) => updateWarp({ finish: event.target.value as PrintFinish })}
                      className={fieldClass}
                    >
                      {PRINT_FINISH_OPTIONS.map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="space-y-2">
                  {(
                    [
                      { key: "topArc", label: "Top curve" },
                      { key: "bottomArc", label: "Bottom curve" },
                      { key: "leftArc", label: "Left curve" },
                      { key: "rightArc", label: "Right curve" },
                    ] as const
                  ).map(({ key, label }) => (
                    <div key={key}>
                      <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                        <span>{label}</span>
                        <span className="font-mono">{surfaceWarp[key].toFixed(2)}</span>
                      </div>
                      <input
                        type="range"
                        min={-0.4}
                        max={0.4}
                        step={0.01}
                        value={surfaceWarp[key]}
                        aria-label={label}
                        onChange={(event) =>
                          updateWarp({ [key]: Number(event.target.value) } as Partial<TextWarp>)
                        }
                        className="h-6 w-full accent-[var(--accent)]"
                      />
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-1">
                  {SURFACE_TOPOLOGY_OPTIONS.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      title={option.hint}
                      onClick={() =>
                        onUpdateText(selectedText!.id, {
                          warp: applySurfacePreset(surfaceWarp, option.id),
                        })
                      }
                      className="min-h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
                    >
                      {option.label}
                    </button>
                  ))}
                </div>

                <details>
                  <summary className="cursor-pointer text-xs text-[var(--text-secondary)]">
                    Model prompt (not sent in local mode)
                  </summary>
                  <p className="mt-1.5 whitespace-pre-wrap rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                    {buildSurfacePrompt(selectedText!)}
                  </p>
                </details>
              </div>
            ) : null}
          </div>
        ) : null}

        {selectedObject ? (
          <div className="space-y-4">
            {selectedObject.shape ? (
              <div className="space-y-3 rounded-xl border border-[var(--accent-border)]/50 bg-[var(--bg-canvas)] p-3">
                <div className="font-semibold text-[var(--accent-text)]">
                  {selectedObject.shape.kind[0].toUpperCase() + selectedObject.shape.kind.slice(1)} properties
                </div>
                <p className={mutedClass}>Vector shape. Changes stay live and export to SVG and PSD.</p>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className={labelClass} htmlFor="shape-fill">Fill</label>
                    <div className="flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] px-2">
                      <input id="shape-fill" type="color" value={selectedObject.shape.fill} onChange={(e) => onUpdateObject(selectedObject.id, { shape: { ...selectedObject.shape!, fill: e.target.value.toUpperCase() } })} className="h-6 w-7 cursor-pointer border-0 bg-transparent p-0" />
                      <span className="font-mono text-[11px]">{selectedObject.shape.fill}</span>
                    </div>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="shape-stroke">Stroke</label>
                    <div className="flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] px-2">
                      <input id="shape-stroke" type="color" value={selectedObject.shape.stroke} onChange={(e) => onUpdateObject(selectedObject.id, { shape: { ...selectedObject.shape!, stroke: e.target.value.toUpperCase() } })} className="h-6 w-7 cursor-pointer border-0 bg-transparent p-0" />
                      <span className="font-mono text-[11px]">{selectedObject.shape.stroke}</span>
                    </div>
                  </div>
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]"><span>Stroke width</span><span className="font-mono">{selectedObject.shape.strokeWidth} px</span></div>
                  <input type="range" min={0} max={20} step={1} aria-label="Shape stroke width" value={selectedObject.shape.strokeWidth} onChange={(e) => onUpdateObject(selectedObject.id, { shape: { ...selectedObject.shape!, strokeWidth: Number(e.target.value) } })} className="h-6 w-full accent-[var(--accent)]" />
                </div>
                {selectedObject.shape.kind === "rectangle" ? (
                  <div>
                    <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]"><span>Corner radius</span><span className="font-mono">{selectedObject.shape.cornerRadius} px</span></div>
                    <input type="range" min={0} max={80} step={1} aria-label="Shape corner radius" value={selectedObject.shape.cornerRadius} onChange={(e) => onUpdateObject(selectedObject.id, { shape: { ...selectedObject.shape!, cornerRadius: Number(e.target.value) } })} className="h-6 w-full accent-[var(--accent)]" />
                  </div>
                ) : null}
                {selectedObject.shape.kind === "star" ? (
                  <div>
                    <label className={labelClass} htmlFor="shape-sides">Points</label>
                    <input id="shape-sides" type="number" min={3} max={12} value={selectedObject.shape.sides} onChange={(e) => onUpdateObject(selectedObject.id, { shape: { ...selectedObject.shape!, sides: Math.max(3, Math.min(12, Number(e.target.value) || 5)) } })} className={fieldClass} />
                  </div>
                ) : null}
              </div>
            ) : null}

            <div className="flex items-center justify-between">
              <span className="font-semibold text-[var(--accent-text)]">Object Layer</span>
              <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-xs text-[var(--accent-text)]">
                {Math.round(selectedObject.confidence * 100)}% mask
              </span>
            </div>

            <div>
              <label className={labelClass} htmlFor="layer-name">
                Layer Name
              </label>
              <input
                id="layer-name"
                type="text"
                value={selectedObject.name}
                onChange={(event) => onUpdateObject(selectedObject.id, { name: event.target.value })}
                className={fieldClass}
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label className={labelClass} htmlFor="obj-pos-x">
                  X (px)
                </label>
                <input
                  id="obj-pos-x"
                  type="number"
                  value={Math.round(selectedObject.x)}
                  onChange={(event) =>
                    onUpdateObject(selectedObject.id, { x: Number(event.target.value) || 0 })
                  }
                  className={fieldClass}
                />
              </div>
              <div>
                <label className={labelClass} htmlFor="obj-pos-y">
                  Y (px)
                </label>
                <input
                  id="obj-pos-y"
                  type="number"
                  value={Math.round(selectedObject.y)}
                  onChange={(event) =>
                    onUpdateObject(selectedObject.id, { y: Number(event.target.value) || 0 })
                  }
                  className={fieldClass}
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-1">
                  <label className={labelClass} htmlFor="obj-width">
                    Width ({dimensionUnit})
                  </label>
                  <button
                    type="button"
                    onClick={() => setDimensionsLinked((value) => !value)}
                    aria-pressed={dimensionsLinked}
                    title={dimensionsLinked ? "Unlink width and height" : "Link width and height proportionally"}
                    aria-label={dimensionsLinked ? "Unlink width and height" : "Link width and height proportionally"}
                    className={`inline-flex h-6 w-6 items-center justify-center rounded border ${
                      dimensionsLinked
                        ? "border-[var(--accent-border)] bg-[var(--accent)]/15 text-[var(--accent-text)]"
                        : "border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                  </button>
                </div>
                <div className="flex gap-1">
                  <input
                    id="obj-width"
                    type="number"
                    min={dimensionUnit === "px" ? 12 : 0.01}
                    step={dimensionUnit === "px" ? 1 : 0.01}
                    value={pxToUnit(selectedObject.width * selectedObject.scaleX, dimensionUnit)}
                    onChange={(event) => {
                      const targetW = Math.max(12, unitToPx(Number(event.target.value) || 0, dimensionUnit));
                      const currentW = Math.max(1, selectedObject.width * selectedObject.scaleX);
                      const currentH = Math.max(1, selectedObject.height * selectedObject.scaleY);
                      const patch: Partial<ObjectLayer> = {
                        scaleX: targetW / Math.max(1, selectedObject.width),
                      };
                      if (dimensionsLinked) {
                        patch.scaleY = (targetW * (currentH / currentW)) / Math.max(1, selectedObject.height);
                      }
                      onUpdateObject(selectedObject.id, patch);
                    }}
                    className={fieldClass}
                  />
                  <select
                    aria-label="Object width unit"
                    value={dimensionUnit}
                    onChange={(event) => setDimensionUnit(event.target.value as DimensionUnit)}
                    className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1 text-xs text-[var(--text-primary)]"
                  >
                    {DIMENSION_UNITS.map((unit) => (
                      <option key={unit.id} value={unit.id}>{unit.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className={labelClass} htmlFor="obj-height">
                  Height ({dimensionUnit})
                </label>
                <div className="flex gap-1">
                  <input
                    id="obj-height"
                    type="number"
                    min={dimensionUnit === "px" ? 12 : 0.01}
                    step={dimensionUnit === "px" ? 1 : 0.01}
                    value={pxToUnit(selectedObject.height * selectedObject.scaleY, dimensionUnit)}
                    onChange={(event) => {
                      const targetH = Math.max(12, unitToPx(Number(event.target.value) || 0, dimensionUnit));
                      const currentW = Math.max(1, selectedObject.width * selectedObject.scaleX);
                      const currentH = Math.max(1, selectedObject.height * selectedObject.scaleY);
                      const patch: Partial<ObjectLayer> = {
                        scaleY: targetH / Math.max(1, selectedObject.height),
                      };
                      if (dimensionsLinked) {
                        patch.scaleX = (targetH * (currentW / currentH)) / Math.max(1, selectedObject.width);
                      }
                      onUpdateObject(selectedObject.id, patch);
                    }}
                    className={fieldClass}
                  />
                  <select
                    aria-label="Object height unit"
                    value={dimensionUnit}
                    onChange={(event) => setDimensionUnit(event.target.value as DimensionUnit)}
                    className="h-8 w-16 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1 text-xs text-[var(--text-primary)]"
                  >
                    {DIMENSION_UNITS.map((unit) => (
                      <option key={unit.id} value={unit.id}>{unit.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                <span>Rotation</span>
                <span className="font-mono">{Math.round(selectedObject.rotation)}°</span>
              </div>
              <input
                type="range"
                min={-180}
                max={180}
                value={selectedObject.rotation}
                aria-label="Object rotation"
                onChange={(event) =>
                  onUpdateObject(selectedObject.id, { rotation: Number(event.target.value) })
                }
                className="h-6 w-full accent-[var(--accent)]"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                <span>Opacity</span>
                <span className="font-mono">{Math.round(selectedObject.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={selectedObject.opacity}
                aria-label="Object opacity"
                onChange={(event) =>
                  onUpdateObject(selectedObject.id, { opacity: Number(event.target.value) })
                }
                className="h-6 w-full accent-[var(--accent)]"
              />
            </div>

            <div>
              <div className="mb-1 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1">
                  <Palette className="h-3.5 w-3.5" />
                  Recolor (tint)
                </span>
                <span className="font-mono">
                  {selectedObject.tint ? selectedObject.tint.toUpperCase() : "Off"}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={selectedObject.tint ?? DEFAULT_TINT}
                  aria-label="Object tint color"
                  onChange={(event) =>
                    onUpdateObject(selectedObject.id, {
                      tint: event.target.value.toUpperCase(),
                      tintStrength: selectedObject.tintStrength || 0.8,
                    })
                  }
                  className="h-7 w-9 cursor-pointer rounded border border-[var(--border-strong)] bg-transparent p-0"
                />
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={selectedObject.tintStrength ?? 0.8}
                  aria-label="Object tint strength"
                  onChange={(event) =>
                    onUpdateObject(selectedObject.id, {
                      tintStrength: Number(event.target.value),
                    })
                  }
                  className="h-6 flex-1 accent-[var(--accent)]"
                />
                <button
                  type="button"
                  disabled={!selectedObject.tint}
                  onClick={() => onUpdateObject(selectedObject.id, { tint: null })}
                  className="min-h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-40"
                >
                  Clear
                </button>
              </div>
              <p className={mutedClass}>
                Colors the cutout only. The source pixels stay unchanged.
              </p>
            </div>

            {!selectedObject.shape ? (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
                <div className="mb-1.5 font-semibold text-[var(--text-primary)]">Selected object background</div>
                <p className={mutedClass}>Keeps this object and makes everything else in its crop transparent. The clean plate stays untouched.</p>
                <button
                  type="button"
                  disabled={objectBgBusy || busy}
                  onClick={onRemoveObjectBackground}
                  className="mt-2 min-h-9 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-45"
                >
                  {objectBgBusy ? "Removing background..." : "Remove background from object"}
                </button>
              </div>
            ) : null}

            <div className="border-t border-[var(--border-subtle)] pt-4">
              <div className="mb-2 flex items-center justify-between">
                <span className="font-semibold text-[var(--accent-text)]">Compositing & tone</span>
                <button
                  type="button"
                  disabled={
                    (!selectedObject.blendMode || selectedObject.blendMode === "source-over") &&
                    (selectedObject.brightness ?? 0) === 0 &&
                    (selectedObject.contrast ?? 0) === 0 &&
                    (selectedObject.saturation ?? 0) === 0
                  }
                  onClick={() =>
                    onUpdateObject(selectedObject.id, {
                      blendMode: "source-over",
                      brightness: 0,
                      contrast: 0,
                      saturation: 0,
                    })
                  }
                  className="min-h-7 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-40"
                >
                  Reset
                </button>
              </div>

              <label className={labelClass} htmlFor="object-blend">
                Blend mode
              </label>
              <select
                id="object-blend"
                value={selectedObject.blendMode ?? "source-over"}
                onChange={(event) =>
                  onUpdateObject(selectedObject.id, {
                    blendMode: event.target.value as BlendMode,
                  })
                }
                className={fieldClass}
              >
                {BLEND_MODES.map((mode) => (
                  <option key={mode.value} value={mode.value}>
                    {mode.label}
                  </option>
                ))}
              </select>

              <div className="mt-3 space-y-2">
                {TONE_CONTROLS.map((control) => {
                  const value = selectedObject[control.key] ?? 0;
                  return (
                    <div key={control.key}>
                      <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                        <span>{control.label}</span>
                        <span className="font-mono">
                          {value > 0 ? "+" : ""}
                          {Math.round(value * 100)}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={-0.5}
                        max={0.5}
                        step={0.05}
                        value={value}
                        aria-label={`Object ${control.label.toLowerCase()}`}
                        onChange={(event) =>
                          onUpdateObject(selectedObject.id, {
                            [control.key]: Number(event.target.value),
                          })
                        }
                        className="h-6 w-full accent-[var(--accent)]"
                      />
                    </div>
                  );
                })}
              </div>
              <p className={mutedClass}>
                Applied at render and export time. The source cutout pixels are never modified.
              </p>
            </div>
          </div>
        ) : null}

        {selectedLayerId === "background" ? (
          <div className="space-y-3">
            <div className="font-semibold text-[var(--text-primary)]">Background Layer</div>
            <div>
              <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                <span>Opacity</span>
                <span className="font-mono">{Math.round(project.background.opacity * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={project.background.opacity}
                aria-label="Background opacity"
                onChange={(event) => onUpdateBackground({ opacity: Number(event.target.value) })}
                className="h-6 w-full accent-[var(--accent)]"
              />
            </div>
          </div>
        ) : null}

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <div className="mb-3 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Sparkles className="h-3.5 w-3.5 text-[var(--warning)]" />
            <span>Background Inpainting</span>
          </div>

          <div className="space-y-3">
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-secondary)]">Grab source</span>
                <span className="font-mono text-[11px] text-[var(--accent-text)]">
                  {project.background.cleanPlateUrl
                    ? `plate v${project.background.plateRevision}`
                    : "original image"}
                </span>
              </div>
              <p className={mutedClass}>
                Each grab reads this image and then rebuilds it, so removed pixels cannot
                come back in a later grab. The original image stays unchanged for the
                Original comparison. A filled area is a reconstruction, not recovered truth.
              </p>
            </div>

            <div>
              <label className={labelClass} htmlFor="mask-lock">
                Protected mask (hard lock)
              </label>
              <input
                id="mask-lock"
                type="file"
                accept="image/png"
                onChange={(event) => {
                  onMaskLockChange(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
                className="block w-full cursor-pointer text-xs text-[var(--text-secondary)] file:mr-2 file:min-h-7 file:rounded-md file:border-0 file:bg-[var(--bg-elevated)] file:px-2 file:text-xs file:font-medium file:text-[var(--text-primary)]"
              />
              <p className={mutedClass}>
                White pixels may change; black pixels stay protected. Use a PNG at {" "}
                {project.width}×{project.height} px.
              </p>
              {maskLockName ? (
                <div className="mt-1.5 flex items-center justify-between gap-2 rounded-md border border-[var(--success)]/50 bg-[var(--bg-canvas)] px-2 py-1">
                  <span className="inline-flex min-w-0 items-center gap-1 text-xs text-[var(--success)]">
                    <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">Locked: {maskLockName}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => onMaskLockChange(null)}
                    aria-label="Clear mask lock"
                    className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              ) : null}
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs text-[var(--text-secondary)]">
                <span>Mask Dilation Radius</span>
                <span className="font-mono text-[var(--accent-text)]">{project.dilationRadius} px</span>
              </div>
              <input
                type="range"
                min={0}
                max={32}
                step={1}
                value={project.dilationRadius}
                aria-label="Mask dilation radius"
                onChange={(event) => onChangeDilation(Number(event.target.value))}
                className="h-6 w-full accent-[var(--accent)]"
              />
              <p className={mutedClass}>
                Expands object and text masks to remove drop shadows and edge halos.
              </p>
            </div>

            <div>
              <label className={labelClass} htmlFor="inpainter-engine">
                Fill Engine
              </label>
              <select
                id="inpainter-engine"
                value={project.inpaintMode}
                onChange={(event) => onChangeInpaintMode(event.target.value as InpaintMode)}
                className={fieldClass}
              >
                {INPAINT_ENGINES.map((engine) => (
                  <option key={engine.id} value={engine.id}>
                    {engine.label}
                  </option>
                ))}
              </select>
              <p className={`${mutedClass} mt-1.5`}>
                {describeInpaintEngine(project.inpaintMode, inpaintEngines, project.dilationRadius)}
              </p>
            </div>

            <button
              type="button"
              disabled={busy || (project.objects.length === 0 && project.texts.length === 0)}
              onClick={onReInpaint}
              className="flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Re-Inpaint Clean Plate
            </button>

            <div>
              <label className={labelClass} htmlFor="remove-background">
                Remove Background
              </label>
              <div className="flex gap-2">
                <button
                  id="remove-background"
                  type="button"
                  disabled={busy}
                  onClick={() => onRemoveBackground("white")}
                  className="min-h-9 flex-1 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
                >
                  To White
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onRemoveBackground("transparent")}
                  className="min-h-9 flex-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-45"
                >
                  To Transparent
                </button>
              </div>
              <p className={mutedClass}>
                Detects the foreground subjects, keeps them as layers, and replaces the
                background in one click.
              </p>
            </div>
          </div>
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <div className="mb-2 flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <ScanLine className="h-3.5 w-3.5 text-[var(--accent-text)]" />
            <span>Depth Estimate</span>
          </div>
          <p className={mutedClass}>
            A local tonal preview of depth and surface normals. Estimate only, not a
            measurement.
          </p>
          <button
            type="button"
            onClick={() => void loadDepth()}
            disabled={depthBusy}
            className="mt-2 flex min-h-9 w-full items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-45"
          >
            <ScanLine className="h-3.5 w-3.5" />
            {depthBusy ? "Estimating..." : depth ? "Refresh estimate" : "Estimate depth & normals"}
          </button>
          {depthError ? (
            <p className="mt-2 text-xs text-[var(--danger)]" role="alert">
              {depthError}
            </p>
          ) : null}
          {depth ? (
            <div className="mt-2 grid grid-cols-2 gap-2">
              <figure>
                <img
                  src={depth.depthUrl}
                  alt="Depth estimate preview"
                  className="w-full rounded-md border border-[var(--border-subtle)]"
                />
                <figcaption className={mutedClass}>Depth</figcaption>
              </figure>
              <figure>
                <img
                  src={depth.normalUrl}
                  alt="Surface normal estimate preview"
                  className="w-full rounded-md border border-[var(--border-subtle)]"
                />
                <figcaption className={mutedClass}>Normals</figcaption>
              </figure>
            </div>
          ) : null}
        </div>

        <div className="border-t border-[var(--border-subtle)] pt-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Type className="h-3.5 w-3.5 text-[var(--success)]" />
              <span>Local Fonts</span>
            </div>
            <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-xs text-[var(--text-muted)]">
              {localFonts.length}
            </span>
          </div>
          <label className={labelClass} htmlFor="local-font-upload">
            Upload font file
          </label>
          <input
            id="local-font-upload"
            type="file"
            accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
            disabled={fontBusy}
            onChange={(event) => {
              void handleUploadFont(event.target.files?.[0] ?? null);
              event.target.value = "";
            }}
            className="block w-full cursor-pointer text-xs text-[var(--text-secondary)] file:mr-2 file:min-h-7 file:rounded-md file:border-0 file:bg-[var(--bg-elevated)] file:px-2 file:text-xs file:font-medium file:text-[var(--text-primary)] disabled:opacity-50"
          />
          <p className={mutedClass}>
            TTF, OTF, WOFF or WOFF2 up to 8 MB. The font stays in this browser and is used
            in PNG, PSD and SVG exports.
          </p>
          {fontBusy ? (
            <p className="mt-1.5 inline-flex items-center gap-1 text-xs text-[var(--accent-text)]">
              <Upload className="h-3.5 w-3.5" />
              Reading font...
            </p>
          ) : null}
          {fontNotice ? (
            <p className="mt-1.5 text-xs text-[var(--success)]" role="status">
              {fontNotice}
            </p>
          ) : null}
          {fontError ? (
            <p className="mt-1.5 text-xs text-[var(--danger)]" role="alert">
              {fontError}
            </p>
          ) : null}
          {localFonts.length > 0 ? (
            <ul className="mt-2 space-y-1">
              {localFonts.map((font) => (
                <li
                  key={font.id}
                  className="flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1.5"
                >
                  <span
                    className="min-w-0 flex-1 truncate text-xs text-[var(--text-primary)]"
                    style={{ fontFamily: `"${font.family}", sans-serif` }}
                    title={font.fileName}
                  >
                    {font.family}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleApplyLocalFont(font.family)}
                    disabled={!selectedText}
                    className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-40"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRemoveLocalFont(font)}
                    aria-label={`Remove ${font.family}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--danger)]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-[var(--text-muted)]">No local fonts yet.</p>
          )}
        </div>
      </div>
    </aside>
  );
}
