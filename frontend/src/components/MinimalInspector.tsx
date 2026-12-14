"use client";

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDownToLine,
  ArrowUpToLine,
  Bold,
  ChevronDown,
  Copy,
  Eye,
  EyeOff,
  FlipHorizontal,
  FlipVertical,
  Italic,
  Link2,
  Lock,
  Minus,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Unlock,
  Upload,
  X,
} from "lucide-react";
import { InspectorPanel, type InspectorPanelProps } from "@/components/InspectorPanel";
import { FillSwatch } from "@/components/FillSwatch";
import type { AlignMode } from "@/store/editorStore";
import { contextTitle } from "@/components/toolbarContext";
import { CAPTURE_TOOL_LABELS } from "@/components/toolbarContext";
import { isBlankProject } from "@/lib/blankProject";
import { CURATED_GOOGLE_FONTS, ensureWebFontLoaded } from "@/lib/fonts";
import {
  listLocalFonts,
  loadLocalFonts,
  removeLocalFont,
  uploadLocalFont,
  type LocalFont,
} from "@/lib/localFonts";
import type { ObjectLayer, TextLayer } from "@/types/project";

interface MinimalInspectorProps extends InspectorPanelProps {
  /**
   * Canvas-relative alignment and stacking actions used by the Arrange rows.
   * Both are withdrawn while the Position panel is open — that panel already
   * carries align/distribute/order, and offering the same buttons twice on one
   * screen is exactly the duplication this inspector avoids.
   */
  onAlign?: (mode: AlignMode) => void;
  selectionCount?: number;
  onOrder?: (direction: "front" | "back" | "forward" | "backward") => void;
  onDuplicate?: () => void;
  onToggleLock?: (id: string) => void;
  onToggleVisibility?: (id: string) => void;
  onDelete?: (id: string) => void;
}

const BLANK_CANVAS_HINT =
  "Drop an image on the canvas to begin, or draw with the tools in the rail.";

const EDITOR_HINTS: Record<string, string> = {
  text: "Click the canvas to add text, or double-click existing text to edit it.",
  rectangle: "Drag on the canvas to draw a rectangle.",
  ellipse: "Drag on the canvas to draw a circle.",
  triangle: "Drag on the canvas to draw a triangle.",
  star: "Drag on the canvas to draw a star.",
  line: "Drag on the canvas to draw a line.",
  image: "Drop an image on the canvas, or use Add image in the tool rail.",
};

const CAPTURE_HINTS: Record<string, string> = {
  select: "Click a layer to edit it.",
  click_grab: "Click the object you want to grab.",
  box_grab: "Drag a box around one object.",
  brush_grab: "Paint over the object.",
  free_lasso: "Draw around the object.",
  polygon_lasso: "Click points around the object, then close the shape.",
  ai_select: "Describe the object below, then run AI Select.",
  hotspot_edit: "Place pins on objects, then apply a scoped edit.",
  text_grab: "Click the words you want to edit.",
  eraser_click: "Click an object to remove it.",
  style_copy: "Click a layer to copy its style, then click another to apply it.",
  pan: "Drag the canvas to move around.",
};

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
        {label}
      </span>
      {children}
    </label>
  );
}

/*
 * Form-control boundaries are the only thing that identifies these inputs, so
 * they use --border-strong (3.44:1 on the panel), clearing WCAG 2.2 §1.4.11's
 * 3:1 non-text floor. --border-subtle (1.24:1) is reserved for panel dividers.
 * The focus ring comes from the global :focus-visible rule; do not remove it.
 */
const inputClass =
  "h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)]";
const smallButton =
  "inline-flex h-8 items-center justify-center rounded-md border border-[var(--border-strong)] text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-40";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">{title}</h3>
      {children}
    </section>
  );
}

/**
 * Label + value on one line, rail across the full panel width underneath.
 *
 * Side by side, two of these shared a 264px panel and each rail ended up about
 * 66px long — too short to aim at a half-pixel step, and the number box stole
 * space from the rail it was supposed to support. Stacking restores a full
 * 264px rail and keeps the numeric entry for exact values.
 *
 * The number box holds an uncommitted draft while focused so a half-typed "-"
 * or "1." is not coerced to 0 mid-keystroke; it commits on blur or Enter.
 */
function SliderField({
  label,
  value,
  min,
  max,
  step,
  defaultValue,
  scale = 1,
  unit,
  hint,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  defaultValue: number;
  /** Display multiplier: 1 keeps raw units, 100 shows 0–1 as a percentage. */
  scale?: number;
  unit?: string;
  hint?: string;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const displayStep = step * scale;
  const decimals = displayStep >= 1 ? 0 : displayStep >= 0.1 ? 1 : 2;
  const shown = Number((value * scale).toFixed(decimals));
  const progress = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  const dirty = Math.abs(value - defaultValue) > 1e-9;

  // A value arriving from elsewhere (slider drag, another layer) wins over a
  // stale draft; commit() has already cleared the draft by then.
  useEffect(() => setDraft(null), [value]);

  const commit = (raw: string) => {
    const parsed = Number(raw);
    if (raw.trim() !== "" && Number.isFinite(parsed)) {
      onChange(Math.min(max, Math.max(min, parsed / scale)));
    }
    setDraft(null);
  };

  return (
    <div>
      <div className="mb-1 flex items-center gap-1">
        <span
          className="min-w-0 flex-1 truncate text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]"
          title={hint ?? label}
        >
          {label}
        </span>
        {dirty ? (
          <button
            type="button"
            onClick={() => onChange(defaultValue)}
            aria-label={`Reset ${label.toLowerCase()} to ${Number((defaultValue * scale).toFixed(decimals))}`}
            title="Reset to default"
            className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
        ) : null}
        <span className="flex shrink-0 items-center gap-0.5">
          <input
            type="number"
            inputMode="decimal"
            min={min * scale}
            max={max * scale}
            step={displayStep}
            value={draft ?? shown}
            aria-label={`${label} value`}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={(event) => commit(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                commit(event.currentTarget.value);
                event.currentTarget.blur();
              } else if (event.key === "Escape") {
                setDraft(null);
                event.currentTarget.blur();
              }
            }}
            className="h-6 w-[56px] shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-1 text-right text-xs text-[var(--text-primary)] focus:border-[var(--accent)]"
          />
          {unit ? <span className="text-xs leading-none text-[var(--text-muted)]">{unit}</span> : null}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        aria-label={label}
        className="ui-range"
        style={{ "--range-fill": `${progress}%` } as CSSProperties}
      />
    </div>
  );
}

const HEX_COLOUR = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

/**
 * Fill colour with an explicit "None" state.
 *
 * Designers look for the None swatch — a red diagonal over white — wherever a
 * fill can be switched off, so it sits next to the picker rather than being
 * buried in a menu. `null` is what gets stored: the layer keeps its geometry
 * and simply paints nothing, which is what InDesign's Fill: None does.
 */
function ColorField({
  label,
  value,
  fallback,
  allowNone = true,
  onChange,
}: {
  label: string;
  value: string | null;
  /** Colour restored when None is toggled back off. */
  fallback: string;
  /** Shape fills and strokes are always painted, so they hide the None toggle. */
  allowNone?: boolean;
  onChange: (value: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const none = allowNone && value === null;
  const swatch = value ?? fallback;

  useEffect(() => setDraft(null), [value]);

  const commit = (raw: string) => {
    const text = raw.trim();
    if (text !== "") {
      const withHash = text.startsWith("#") ? text : `#${text}`;
      if (HEX_COLOUR.test(withHash)) {
        const hex =
          withHash.length === 4
            ? `#${withHash[1]}${withHash[1]}${withHash[2]}${withHash[2]}${withHash[3]}${withHash[3]}`
            : withHash;
        onChange(hex.toLowerCase());
      }
    }
    setDraft(null);
  };

  return (
    <div>
      <span className="mb-1 block text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
        {label}
      </span>
      <div className="flex items-center gap-1.5">
        <FillSwatch label={label} value={value} fallback={fallback} onChange={onChange} />
        <input
          type="text"
          value={draft ?? (none ? "" : swatch.toUpperCase())}
          placeholder={none ? "None" : undefined}
          spellCheck={false}
          aria-label={`${label} hex value`}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={(event) => commit(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              commit(event.currentTarget.value);
              event.currentTarget.blur();
            } else if (event.key === "Escape") {
              setDraft(null);
              event.currentTarget.blur();
            }
          }}
          className={`${inputClass} min-w-0 flex-1 font-mono uppercase placeholder:normal-case placeholder:text-[var(--text-muted)]`}
        />
        {allowNone ? (
          <button
            type="button"
            onClick={() => onChange(none ? fallback : null)}
            aria-pressed={none}
            aria-label="No fill"
            title={none ? "Restore a colour" : "None — paint nothing"}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border ${
              none
                ? "border-[var(--accent)] bg-[var(--accent)] text-white"
                : "border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
            }`}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" className="h-4 w-4">
              <rect x="1.25" y="1.25" width="13.5" height="13.5" rx="1.5" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <line x1="2" y1="14" x2="14" y2="2" stroke="currentColor" strokeWidth="1.4" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  );
}

const iconButton =
  "inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-35";
const activeIconButton =
  "inline-flex h-7 w-7 items-center justify-center rounded-md border border-[var(--accent)] bg-[var(--accent)] text-white hover:bg-[var(--accent-hover)]";

function IconToggle({
  label,
  pressed,
  disabled,
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={pressed ? activeIconButton : iconButton}
    >
      {children}
    </button>
  );
}

// All object-align icons come from one lucide family, matching the Position
// panel: Start/Center/End + Vertical/Horizontal. Text alignment below keeps its
// own separate AlignLeft/Center/Right family.
type AlignAction = { mode: AlignMode; label: string; icon: typeof AlignStartVertical };
const SELECTION_ALIGN_ACTIONS: AlignAction[] = [
  { mode: "left", label: "Align left edges of selection", icon: AlignStartVertical },
  { mode: "center-h", label: "Centre selection horizontally", icon: AlignCenterVertical },
  { mode: "right", label: "Align right edges of selection", icon: AlignEndVertical },
  { mode: "top", label: "Align top edges of selection", icon: AlignStartHorizontal },
  { mode: "center-v", label: "Centre selection vertically", icon: AlignCenterHorizontal },
  { mode: "bottom", label: "Align bottom edges of selection", icon: AlignEndHorizontal },
];
const CANVAS_ALIGN_ACTIONS: AlignAction[] = [
  { mode: "canvas-left", label: "Align left to canvas", icon: AlignStartVertical },
  { mode: "canvas-center-h", label: "Align horizontal centre to canvas", icon: AlignCenterVertical },
  { mode: "canvas-right", label: "Align right to canvas", icon: AlignEndVertical },
  { mode: "canvas-top", label: "Align top to canvas", icon: AlignStartHorizontal },
  { mode: "canvas-center-v", label: "Align vertical centre to canvas", icon: AlignCenterHorizontal },
  { mode: "canvas-bottom", label: "Align bottom to canvas", icon: AlignEndHorizontal },
];

function ArrangeRow({
  onAlign,
  onOrder,
  selectionCount = 0,
}: {
  onAlign?: (mode: AlignMode) => void;
  onOrder?: (direction: "front" | "back" | "forward" | "backward") => void;
  selectionCount?: number;
}) {
  if (!onAlign && !onOrder) return null;
  return (
    <div className="space-y-2">
      {onAlign ? (
        <div className="space-y-1">
          <div className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Align to selection {selectionCount < 2 ? "· select 2+ layers" : ""}
          </div>
          <div className="flex justify-between gap-1">
            {SELECTION_ALIGN_ACTIONS.map(({ mode, label, icon: Icon }) => (
              <IconToggle key={mode} label={label} disabled={selectionCount < 2} onClick={() => onAlign(mode)}>
                <Icon className="h-4 w-4" />
              </IconToggle>
            ))}
          </div>
          <div className="pt-1 text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
            Align to canvas
          </div>
          <div className="flex justify-between gap-1">
            {CANVAS_ALIGN_ACTIONS.map(({ mode, label, icon: Icon }) => (
              <IconToggle key={mode} label={label} onClick={() => onAlign(mode)}>
                <Icon className="h-4 w-4" />
              </IconToggle>
            ))}
          </div>
        </div>
      ) : null}
      {onOrder ? (
        <div className="flex items-center gap-1.5">
          <span className="w-10 shrink-0 text-xs text-[var(--text-muted)]">Order</span>
          <div className="flex gap-1">
            <IconToggle label="Bring to front" onClick={() => onOrder("front")}>
              <ArrowUpToLine className="h-4 w-4" />
            </IconToggle>
            <IconToggle label="Send to back" onClick={() => onOrder("back")}>
              <ArrowDownToLine className="h-4 w-4" />
            </IconToggle>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function LayerActionsRow({
  id,
  locked,
  visible,
  onDuplicate,
  onToggleLock,
  onToggleVisibility,
  onDelete,
}: {
  id: string;
  locked: boolean;
  visible: boolean;
  onDuplicate?: () => void;
  onToggleLock?: (id: string) => void;
  onToggleVisibility?: (id: string) => void;
  onDelete?: (id: string) => void;
}) {
  const actions = [
    onDuplicate ? { label: "Duplicate layer", icon: Copy, run: () => onDuplicate() } : null,
    onToggleLock
      ? {
          label: locked ? "Unlock layer" : "Lock layer",
          icon: locked ? Lock : Unlock,
          run: () => onToggleLock(id),
        }
      : null,
    onToggleVisibility
      ? {
          label: visible ? "Hide layer" : "Show layer",
          icon: visible ? Eye : EyeOff,
          run: () => onToggleVisibility(id),
        }
      : null,
    onDelete ? { label: "Delete layer", icon: Trash2, run: () => onDelete(id) } : null,
  ].filter(Boolean) as { label: string; icon: typeof Copy; run: () => void }[];
  if (actions.length === 0) return null;
  return (
    <div className="flex gap-1">
      {actions.map(({ label, icon: Icon, run }) => (
        <IconToggle key={label} label={label} onClick={run}>
          <Icon className="h-4 w-4" />
        </IconToggle>
      ))}
    </div>
  );
}

export function MinimalInspector(props: MinimalInspectorProps) {
  const [advanced, setAdvanced] = useState(false);
  const {
    project,
    selectedLayerId,
    context,
    onUpdateObject,
    onUpdateText,
    onUpdateBackground,
    onRemoveObjectBackground,
    objectBgBusy,
    onCloseDrawer,
    onCloseProperties,
    onAlign,
    selectionCount = 0,
    onOrder,
    onDuplicate,
    onToggleLock,
    onToggleVisibility,
    onDelete,
    className = "",
  } = props;
  const [dimensionsLinked, setDimensionsLinked] = useState(false);

  /*
   * Local fonts are stored in IndexedDB by localFonts.ts and registered with
   * the browser at startup. They must also be reachable from this default
   * panel: without them here an imported font could not be selected or removed
   * without opening the advanced inspector.
   */
  const [localFonts, setLocalFonts] = useState<LocalFont[]>([]);
  const [fontBusy, setFontBusy] = useState(false);
  const [fontNotice, setFontNotice] = useState<string | null>(null);
  const [fontError, setFontError] = useState<string | null>(null);
  const fontInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    // Registration happens once at app startup (EditorShell). Read the store
    // directly so fonts imported earlier in this session are always listed.
    void loadLocalFonts()
      .then(() => listLocalFonts())
      .then(setLocalFonts)
      .catch(() => setLocalFonts([]));
  }, []);

  const importFont = async (file: File | null) => {
    if (!file) return;
    setFontBusy(true);
    setFontNotice(null);
    setFontError(null);
    try {
      const record = await uploadLocalFont(file);
      setLocalFonts(await listLocalFonts());
      const selected = project.texts.find((item) => item.id === selectedLayerId);
      if (selected) {
        await applyFontToText(record.family, selected);
        setFontNotice(`Imported and applied "${record.family}".`);
      } else {
        setFontNotice(`Imported "${record.family}". Select a text layer to apply it.`);
      }
    } catch (error) {
      setFontError(error instanceof Error ? error.message : "Could not import the font.");
    } finally {
      setFontBusy(false);
    }
  };

  const applyFontToText = async (family: string, layer: TextLayer) => {
    await ensureWebFontLoaded(family, layer.fontWeight, layer.fontStyle);
    onUpdateText(layer.id, { fontFamily: family });
  };

  const applyLocalFont = async (family: string) => {
    const selected = project.texts.find((item) => item.id === selectedLayerId);
    if (!selected) {
      setFontError("Select a text layer first, then apply the font.");
      return;
    }
    setFontError(null);
    await applyFontToText(family, selected);
    setFontNotice(`Applied "${family}".`);
  };

  const removeFont = async (font: LocalFont) => {
    setFontError(null);
    try {
      await removeLocalFont(font.id);
      setLocalFonts(await listLocalFonts());
      setFontNotice(`Removed "${font.family}". Existing text keeps the name and falls back.`);
    } catch (error) {
      setFontError(error instanceof Error ? error.message : "Could not remove the font.");
    }
  };

  if (advanced) {
    return (
      <div className={`flex w-72 shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-panel)] ${className}`}>
        <InspectorPanel {...props} side="right" className="w-full flex-1 border-0" />
      </div>
    );
  }

  const object = project.objects.find((item) => item.id === selectedLayerId) as ObjectLayer | undefined;
  const text = project.texts.find((item) => item.id === selectedLayerId) as TextLayer | undefined;
  const title = object ? object.name : text ? "Text" : context ? contextTitle(context) : "Properties";

  const numberField = (
    label: string,
    value: number,
    onChange: (value: number) => void,
    step = 1
  ) => (
    <Field label={label}>
      <input
        type="number"
        value={Math.round(value * 10) / 10}
        step={step}
        onChange={(event) => onChange(Number(event.target.value) || 0)}
        aria-label={label}
        className={inputClass}
      />
    </Field>
  );

  const rangeField = (
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    onChange: (value: number) => void
  ) => (
    <SliderField
      label={label}
      value={value}
      min={min}
      max={max}
      step={step}
      defaultValue={label === "Opacity" ? 1 : 0}
      scale={label === "Opacity" ? 100 : 1}
      unit={label === "Opacity" ? "%" : label === "Rotation" ? "°" : undefined}
      hint={label === "Opacity" ? "Layer opacity" : "Rotation in degrees"}
      onChange={onChange}
    />
  );

  return (
    <aside
      className={`flex w-full shrink-0 flex-col border-l border-[var(--border-subtle)] bg-[var(--bg-panel)] sm:w-72 ${className}`}
    >
      {/* Bottom-sheet grab handle (F07): visible only while the mobile drawer is open. */}
      <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-[var(--border-strong)] sm:hidden" />
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3">
        <SlidersHorizontal className="h-4 w-4 text-[var(--text-muted)]" />
        <span className="min-w-0 flex-1 truncate text-xs font-medium">{title}</span>
        <button
          type="button"
          onClick={() => setAdvanced(true)}
          className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-strong)] px-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          aria-label="More layer properties"
        >
          More <ChevronDown className="h-4 w-4" />
        </button>
        {(onCloseDrawer || onCloseProperties) && (
          <button
            type="button"
            onClick={onCloseDrawer ?? onCloseProperties}
            aria-label="Close properties"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)] lg:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      <div className="amg-panel-scroll min-h-0 flex-1 space-y-4 overflow-y-scroll p-3">
        {object ? (
          <>
            <Section title="Object">
              <Field label="Name">
                <input
                  value={object.name}
                  onChange={(event) => onUpdateObject(object.id, { name: event.target.value })}
                  className={inputClass}
                />
              </Field>
            </Section>

            <Section title="Transform">
              <div className="grid grid-cols-2 gap-2">
                {numberField("X", object.x, (value) => onUpdateObject(object.id, { x: value }))}
                {numberField("Y", object.y, (value) => onUpdateObject(object.id, { y: value }))}
              </div>
              <div className="flex items-end gap-1.5">
                <div className="grid flex-1 grid-cols-2 gap-2">
                  <Field label="W">
                    <input
                      type="number"
                      value={Math.round(object.width * object.scaleX)}
                      aria-label="Object width"
                      onChange={(event) => {
                        const w = Math.max(12, Number(event.target.value) || 0);
                        const h = Math.max(1, object.height * object.scaleY);
                        const patch: Partial<ObjectLayer> = { scaleX: w / Math.max(1, object.width) };
                        if (dimensionsLinked) {
                          patch.scaleY = (w * (h / Math.max(1, object.width * object.scaleX))) / Math.max(1, object.height);
                        }
                        onUpdateObject(object.id, patch);
                      }}
                      className={inputClass}
                    />
                  </Field>
                  <Field label="H">
                    <input
                      type="number"
                      value={Math.round(object.height * object.scaleY)}
                      aria-label="Object height"
                      onChange={(event) => {
                        const h = Math.max(12, Number(event.target.value) || 0);
                        const w = Math.max(1, object.width * object.scaleX);
                        const patch: Partial<ObjectLayer> = { scaleY: h / Math.max(1, object.height) };
                        if (dimensionsLinked) {
                          patch.scaleX = (h * (w / Math.max(1, object.height * object.scaleY))) / Math.max(1, object.width);
                        }
                        onUpdateObject(object.id, patch);
                      }}
                      className={inputClass}
                    />
                  </Field>
                </div>
                <IconToggle
                  label={dimensionsLinked ? "Unlink width and height" : "Link width and height"}
                  pressed={dimensionsLinked}
                  onClick={() => setDimensionsLinked((value) => !value)}
                >
                  <Link2 className="h-4 w-4" />
                </IconToggle>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="w-10 shrink-0 text-xs text-[var(--text-muted)]">Flip</span>
                <IconToggle
                  label="Flip horizontal"
                  onClick={() => onUpdateObject(object.id, { scaleX: -object.scaleX })}
                >
                  <FlipHorizontal className="h-4 w-4" />
                </IconToggle>
                <IconToggle
                  label="Flip vertical"
                  onClick={() => onUpdateObject(object.id, { scaleY: -object.scaleY })}
                >
                  <FlipVertical className="h-4 w-4" />
                </IconToggle>
              </div>
              {rangeField("Rotation", object.rotation ?? 0, -180, 180, 1, (value) => onUpdateObject(object.id, { rotation: value }))}
              {rangeField("Opacity", object.opacity ?? 1, 0, 1, 0.01, (value) => onUpdateObject(object.id, { opacity: value }))}
            </Section>

            {onAlign || onOrder ? (
              <Section title="Arrange">
                <ArrangeRow onAlign={onAlign} onOrder={onOrder} selectionCount={selectionCount} />
              </Section>
            ) : null}

            <Section title="Appearance">
              {/* Vector shapes carry their own fill/stroke. They used to be
                  editable only in the floating bar; with that bar reduced to
                  next-shape defaults, this is their single home. */}
              {object.shape ? (
                <>
                  <ColorField
                    label="Fill"
                    value={object.shape.fill}
                    fallback={object.shape.fill}
                    allowNone={false}
                    onChange={(fill) =>
                      fill && onUpdateObject(object.id, { shape: { ...object.shape!, fill } })
                    }
                  />
                  <ColorField
                    label="Stroke"
                    value={object.shape.stroke}
                    fallback={object.shape.stroke}
                    allowNone={false}
                    onChange={(stroke) =>
                      stroke && onUpdateObject(object.id, { shape: { ...object.shape!, stroke } })
                    }
                  />
                  <SliderField
                    label="Stroke width"
                    value={object.shape.strokeWidth}
                    min={0}
                    max={60}
                    step={1}
                    defaultValue={2}
                    unit="px"
                    hint="Border thickness of the shape"
                    onChange={(strokeWidth) =>
                      onUpdateObject(object.id, { shape: { ...object.shape!, strokeWidth } })
                    }
                  />
                </>
              ) : null}
              <Field label="Blend mode">
                <select
                  value={object.blendMode ?? "source-over"}
                  onChange={(event) => onUpdateObject(object.id, { blendMode: event.target.value as ObjectLayer["blendMode"] })}
                  className={inputClass}
                >
                  <option value="source-over">Normal</option>
                  <option value="multiply">Multiply</option>
                  <option value="screen">Screen</option>
                  <option value="overlay">Overlay</option>
                  <option value="darken">Darken</option>
                  <option value="lighten">Lighten</option>
                </select>
              </Field>
              <Field label="Tint">
                <div className="flex items-center gap-2">
                  <FillSwatch
                    label="Tint colour"
                    value={object.tint}
                    className="h-8 w-10"
                    // Strength 0 hides the colour entirely, so picking one has
                    // to switch the tint on or the control looks broken.
                    onChange={(tint) =>
                      onUpdateObject(object.id, { tint, tintStrength: object.tintStrength || 1 })
                    }
                  />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.01}
                    value={object.tintStrength ?? 0}
                    onChange={(event) => onUpdateObject(object.id, { tintStrength: Number(event.target.value) })}
                    className="ui-range min-w-0 flex-1"
                    style={{ "--range-fill": `${Math.round((object.tintStrength ?? 0) * 100)}%` } as CSSProperties}
                    aria-label="Tint strength"
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateObject(object.id, { tint: null, tintStrength: 0 })}
                    className="text-xs text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    Clear
                  </button>
                </div>
              </Field>
              <button
                type="button"
                disabled={objectBgBusy}
                onClick={onRemoveObjectBackground}
                className={`${smallButton} w-full`}
              >
                {objectBgBusy ? "Removing…" : "Remove object background"}
              </button>
            </Section>

            <Section title="Layer">
              <LayerActionsRow
                id={object.id}
                locked={object.locked}
                visible={object.visible}
                onDuplicate={onDuplicate}
                onToggleLock={onToggleLock}
                onToggleVisibility={onToggleVisibility}
                onDelete={onDelete}
              />
            </Section>
          </>
        ) : text ? (
          <>
            {/* Text content is edited inline on the canvas (double-click). A
                second textarea here duplicated that editor and could drift from
                the live draft, so only the typography controls live here. */}
            <p className="text-xs leading-4 text-[var(--text-muted)]">
              Double-click the text on the canvas to edit its wording.
            </p>

            <Section title="Character">
              <Field label="Font">
                <select
                  value={text.fontFamily}
                  onChange={(event) => {
                    const family = event.target.value;
                    void ensureWebFontLoaded(family, text.fontWeight, text.fontStyle);
                    onUpdateText(text.id, { fontFamily: family });
                  }}
                  className={inputClass}
                >
                  {Array.from(
                    new Set([
                      text.fontFamily,
                      ...localFonts.map((font) => font.family),
                      ...CURATED_GOOGLE_FONTS,
                    ])
                  ).map((family) => (
                    <option key={family} value={family}>{family}</option>
                  ))}
                </select>
              </Field>
              <Field label="Size">
                <div className="flex items-center gap-1.5">
                  <IconToggle
                    label="Decrease font size"
                    disabled={text.fontSize <= 6}
                    onClick={() => onUpdateText(text.id, { fontSize: Math.max(6, text.fontSize - 1) })}
                  >
                    <Minus className="h-4 w-4" />
                  </IconToggle>
                  <input
                    type="number"
                    min={6}
                    max={300}
                    value={Math.round(text.fontSize)}
                    onChange={(event) => onUpdateText(text.id, { fontSize: Math.max(6, Number(event.target.value) || 12) })}
                    aria-label="Font size"
                    className={`${inputClass} min-w-0 flex-1 text-center`}
                  />
                  <IconToggle
                    label="Increase font size"
                    disabled={text.fontSize >= 300}
                    onClick={() => onUpdateText(text.id, { fontSize: Math.min(300, text.fontSize + 1) })}
                  >
                    <Plus className="h-4 w-4" />
                  </IconToggle>
                </div>
                <p className="mt-1 text-xs leading-4 text-[var(--text-muted)]">
                  Hold Ctrl / Cmd while dragging a text-box handle to scale the type with the frame.
                </p>
              </Field>
              <div className="flex items-end gap-2">
                <div className="flex-1">
                  <Field label="Weight">
                    <select
                      value={text.fontWeight}
                      onChange={(event) => onUpdateText(text.id, { fontWeight: Number(event.target.value) })}
                      className={inputClass}
                    >
                      <option value={400}>Regular</option>
                      <option value={500}>Medium</option>
                      <option value={600}>Semibold</option>
                      <option value={700}>Bold</option>
                    </select>
                  </Field>
                </div>
                <div className="flex gap-1 pb-0.5">
                  <IconToggle
                    label="Bold"
                    pressed={text.fontWeight >= 600}
                    onClick={() => onUpdateText(text.id, { fontWeight: text.fontWeight >= 600 ? 400 : 700 })}
                  >
                    <Bold className="h-4 w-4" />
                  </IconToggle>
                  <IconToggle
                    label="Italic"
                    pressed={text.fontStyle === "italic"}
                    onClick={() => onUpdateText(text.id, { fontStyle: text.fontStyle === "italic" ? "normal" : "italic" })}
                  >
                    <Italic className="h-4 w-4" />
                  </IconToggle>
                </div>
              </div>
              <ColorField
                label="Color"
                value={text.fill}
                fallback="#111827"
                onChange={(fill) => onUpdateText(text.id, { fill })}
              />
            </Section>

            <Section title="Paragraph">
              <div className="flex gap-1">
                {(["left", "center", "right"] as const).map((align) => {
                  const Icon = align === "left" ? AlignLeft : align === "center" ? AlignCenter : AlignRight;
                  return (
                    <IconToggle
                      key={align}
                      label={`Align ${align}`}
                      pressed={text.align === align}
                      onClick={() => onUpdateText(text.id, { align })}
                    >
                      <Icon className="h-4 w-4" />
                    </IconToggle>
                  );
                })}
              </div>
              <SliderField
                label="Letter spacing"
                value={text.letterSpacing}
                min={-5}
                max={80}
                step={0.5}
                defaultValue={0}
                unit="px"
                hint="Space between characters, in pixels"
                onChange={(value) => onUpdateText(text.id, { letterSpacing: value })}
              />
              <SliderField
                label="Line spacing"
                value={text.lineHeight}
                min={0.8}
                max={3}
                step={0.01}
                defaultValue={1.2}
                unit="×"
                hint="Line height as a multiple of the font size"
                onChange={(value) => onUpdateText(text.id, { lineHeight: value })}
              />
            </Section>

            <Section title="Transform">
              <div className="grid grid-cols-2 gap-2">
                {numberField("X", text.x, (value) => onUpdateText(text.id, { x: value }))}
                {numberField("Y", text.y, (value) => onUpdateText(text.id, { y: value }))}
                {numberField("W", text.width, (value) => onUpdateText(text.id, { width: Math.max(24, value) }))}
              </div>
              {rangeField("Rotation", text.rotation ?? 0, -180, 180, 1, (value) => onUpdateText(text.id, { rotation: value }))}
              {rangeField("Opacity", text.opacity ?? 1, 0, 1, 0.01, (value) => onUpdateText(text.id, { opacity: value }))}
            </Section>

            {onAlign || onOrder ? (
              <Section title="Arrange">
                <ArrangeRow onAlign={onAlign} onOrder={onOrder} selectionCount={selectionCount} />
              </Section>
            ) : null}

            <Section title="Layer">
              <LayerActionsRow
                id={text.id}
                locked={text.locked}
                visible={text.visible}
                onDuplicate={onDuplicate}
                onToggleLock={onToggleLock}
                onToggleVisibility={onToggleVisibility}
                onDelete={onDelete}
              />
            </Section>
          </>
        ) : selectedLayerId === "background" ? (
          <div className="space-y-3">
            {rangeField("Opacity", project.background.opacity ?? 1, 0, 1, 0.01, (value) => onUpdateBackground({ opacity: value }))}
          </div>
        ) : (
          <p className="text-xs leading-5 text-[var(--text-muted)]">
            {context?.kind === "editor"
              ? EDITOR_HINTS[context.tool] ??
                (isBlankProject(project) ? BLANK_CANVAS_HINT : "No layer selected.")
              : context?.kind === "capture"
                ? CAPTURE_HINTS[context.tool] ?? CAPTURE_TOOL_LABELS[context.tool]
                : context?.kind === "action"
                  ? "Choose an action, then click the image to refine the result."
                  : isBlankProject(project)
                    ? BLANK_CANVAS_HINT
                    : "No layer selected."}
          </p>
        )}

        {/* Local fonts persist in this browser until the user removes one here. */}
        <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">
              Local fonts
            </span>
            <span className="font-mono text-xs text-[var(--text-muted)]">{localFonts.length}</span>
          </div>
          {/*
            A native file input cannot be styled to match the panel and overflows
            its border at this width, so the visible control is a button and the
            input itself stays out of the layout.
          */}
          <button
            type="button"
            disabled={fontBusy}
            onClick={() => fontInputRef.current?.click()}
            className={`${smallButton} w-full gap-1.5`}
          >
            <Upload className="h-4 w-4" />
            {fontBusy ? "Reading font…" : "Import font file"}
          </button>
          <input
            ref={fontInputRef}
            id="minimal-local-font-upload"
            type="file"
            accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
            disabled={fontBusy}
            aria-label="Import font file"
            onChange={(event) => {
              void importFont(event.target.files?.[0] ?? null);
              event.target.value = "";
            }}
            className="sr-only"
          />
          <p className="text-xs leading-4 text-[var(--text-muted)]">
            TTF, OTF, WOFF or WOFF2 up to 8 MB. Stays in this browser until you remove it.
          </p>
          {fontNotice ? (
            <p className="text-xs leading-4 text-[var(--success)]" role="status">{fontNotice}</p>
          ) : null}
          {fontError ? (
            <p className="text-xs leading-4 text-[var(--danger)]" role="alert">{fontError}</p>
          ) : null}
          {localFonts.length > 0 ? (
            <ul className="space-y-1">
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
                    onClick={() => void applyLocalFont(font.family)}
                    disabled={!project.texts.some((item) => item.id === selectedLayerId)}
                    className="shrink-0 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-1.5 py-1 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-40"
                  >
                    Apply
                  </button>
                  <button
                    type="button"
                    onClick={() => void removeFont(font)}
                    aria-label={`Remove ${font.family}`}
                    title={`Remove ${font.family}`}
                    className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--danger)]"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-xs leading-4 text-[var(--text-muted)]">No local fonts yet.</p>
          )}
        </div>
      </div>
    </aside>
  );
}
