"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowLeftRight,
  Check,
  ChevronDown,
  Clipboard,
  History,
  Palette,
  Pipette,
  RotateCcw,
  Save,
  Shuffle,
  Trash2,
  X,
} from "lucide-react";
import { DragHandle } from "@/components/DragHandle";
import {
  CVD_MODES,
  HARMONY_MODES,
  bestTextColor,
  contrastRatio,
  exportPalette,
  formatStrings,
  harmonies,
  hexToHsl,
  hslToHex,
  isValidHex,
  shadeScale,
  simulateCvd,
  wcagBadge,
  type CvdMode,
  type ExportFormat,
  type HarmonyMode,
  type SavedPalette,
} from "@/lib/colorWheel";

interface EyeDropperResult {
  sRGBHex: string;
}
interface EyeDropperLike {
  open: (options?: { signal?: AbortSignal }) => Promise<EyeDropperResult>;
}

export interface ApplyResult {
  applied: number;
  message: string;
}

export type ApplyTarget = "fill" | "stroke";

interface ColorWheelDialogProps {
  onClose: () => void;
  selectionCount: number;
  onApplyColor?: (hex: string, target: ApplyTarget) => ApplyResult;
}

const HISTORY_KEY = "amg.colorwheel.history";
const SAVED_KEY = "amg.colorwheel.saved";
const SESSION_KEY = "amg.colorwheel.session";
const WHEEL_SIZE = 190;

interface PluginSession {
  hex: string;
  lightness: number;
  mode: HarmonyMode;
  customAngle: number;
  cvd: CvdMode;
}

const DEFAULT_SESSION: PluginSession = {
  hex: "#7c3aed",
  lightness: 50,
  mode: "analogous",
  customAngle: 30,
  cvd: "none",
};
const EXPORT_FORMATS: { id: ExportFormat; label: string }[] = [
  { id: "css", label: "CSS variables" },
  { id: "modern", label: "CSS Color 4 + P3" },
  { id: "scss", label: "SCSS variables" },
  { id: "tailwind", label: "Tailwind @theme" },
  { id: "json", label: "Design token JSON" },
];

function readStored<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeStored(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage may be unavailable (private mode); the plugin still works in-session.
  }
}

/** Restore the last colour and settings, ignoring anything malformed. */
function readSession(): PluginSession {
  const raw = readStored<Partial<PluginSession>>(SESSION_KEY, {});
  const numberIn = (value: unknown, min: number, max: number, fallback: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
  return {
    hex: typeof raw.hex === "string" && isValidHex(raw.hex) ? raw.hex.toLowerCase() : DEFAULT_SESSION.hex,
    lightness: numberIn(raw.lightness, 0, 100, DEFAULT_SESSION.lightness),
    mode: HARMONY_MODES.some((item) => item.id === raw.mode) ? (raw.mode as HarmonyMode) : DEFAULT_SESSION.mode,
    customAngle: numberIn(raw.customAngle, 5, 120, DEFAULT_SESSION.customAngle),
    cvd: CVD_MODES.some((item) => item.id === raw.cvd) ? (raw.cvd as CvdMode) : DEFAULT_SESSION.cvd,
  };
}

async function copyText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch {
    // Fall through to the textarea fallback.
  }
  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const chipClass =
  "inline-flex h-7 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-40";

export function ColorWheelDialog({ onClose, selectionCount, onApplyColor }: ColorWheelDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const draggingRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  // Restored once on mount so a modeless close/reopen keeps the last colour.
  const [initial] = useState(readSession);
  const [hex, setHex] = useState(initial.hex);
  const [hexDraft, setHexDraft] = useState(initial.hex.slice(1).toUpperCase());
  const [lightness, setLightness] = useState(initial.lightness);
  const [mode, setMode] = useState<HarmonyMode>(initial.mode);
  const [customAngle, setCustomAngle] = useState(initial.customAngle);
  const [cvd, setCvd] = useState<CvdMode>(initial.cvd);
  const [tab, setTab] = useState<"palette" | "scale" | "saved">("palette");
  const [history, setHistory] = useState<string[]>(() => readStored<string[]>(HISTORY_KEY, []));
  const [saved, setSaved] = useState<SavedPalette[]>(() => readStored<SavedPalette[]>(SAVED_KEY, []));
  const [notice, setNotice] = useState<string | null>(null);
  const [exportOpen, setExportOpen] = useState(false);
  const [eyedropperSupported, setEyedropperSupported] = useState(false);
  // Photoshop-style target toggle for the Apply action.
  const [applyTarget, setApplyTarget] = useState<ApplyTarget>("fill");
  // Window position is null while docked in the centre; dragging switches to
  // viewport coordinates so the plugin behaves like a small movable tool window.
  const [windowPos, setWindowPos] = useState<{ x: number; y: number } | null>(null);
  const windowDragRef = useRef<{ pointerX: number; pointerY: number; left: number; top: number } | null>(null);

  const palette = useMemo(() => harmonies(hex, mode, customAngle), [hex, mode, customAngle]);
  const hsl = useMemo(() => hexToHsl(hex), [hex]);
  const formats = useMemo(() => formatStrings(hex), [hex]);
  const scale = useMemo(() => shadeScale(hex), [hex]);

  const flash = useCallback((message: string) => {
    setNotice(message);
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 2200);
  }, []);

  useEffect(() => () => {
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
  }, []);

  // Keep the last colour/settings across closes, reloads and canvas work.
  useEffect(() => {
    writeStored(SESSION_KEY, { hex, lightness, mode, customAngle, cvd } satisfies PluginSession);
  }, [hex, lightness, mode, customAngle, cvd]);

  useEffect(() => {
    setEyedropperSupported(typeof window !== "undefined" && "EyeDropper" in window);
    // Modeless: no focus trap, so canvas clicks and shortcuts keep working.
    // Escape closes only while focus is inside this window; on the canvas it
    // remains the editor's deselect shortcut.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (!dialogRef.current?.contains(document.activeElement)) return;
      if (exportOpen) {
        setExportOpen(false);
        return;
      }
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, exportOpen]);

  const clampToViewport = useCallback((x: number, y: number) => {
    const width = dialogRef.current?.offsetWidth ?? 0;
    const height = dialogRef.current?.offsetHeight ?? 0;
    return {
      x: Math.min(Math.max(8, x), Math.max(8, window.innerWidth - width - 8)),
      y: Math.min(Math.max(8, y), Math.max(8, window.innerHeight - height - 8)),
    };
  }, []);

  const onWindowDragDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = dialogRef.current?.getBoundingClientRect();
    windowDragRef.current = {
      pointerX: event.clientX,
      pointerY: event.clientY,
      left: rect?.left ?? 0,
      top: rect?.top ?? 0,
    };
  };

  const onWindowDragMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const drag = windowDragRef.current;
    if (!drag) return;
    setWindowPos(clampToViewport(drag.left + event.clientX - drag.pointerX, drag.top + event.clientY - drag.pointerY));
  };

  const onWindowDragUp = (event: ReactPointerEvent<HTMLButtonElement>) => {
    windowDragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  // A resized window keeps a moved plugin inside the visible area.
  useEffect(() => {
    if (!windowPos) return;
    const keepInView = () => setWindowPos((current) => (current ? clampToViewport(current.x, current.y) : current));
    window.addEventListener("resize", keepInView);
    return () => window.removeEventListener("resize", keepInView);
  }, [windowPos, clampToViewport]);

  // Retina wheel: 360 hue wedges, lightness gradient, harmony polygon and nodes.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const pixels = Math.round(WHEEL_SIZE * dpr);
    if (canvas.width !== pixels || canvas.height !== pixels) {
      canvas.width = pixels;
      canvas.height = pixels;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pixels, pixels);
    ctx.scale(pixels / WHEEL_SIZE, pixels / WHEEL_SIZE);
    const center = WHEEL_SIZE / 2;

    for (let angle = 0; angle < 360; angle++) {
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(center, center, center, ((angle - 0.6) * Math.PI) / 180, ((angle + 1.2) * Math.PI) / 180);
      ctx.closePath();
      ctx.fillStyle = `hsl(${angle}, 100%, 50%)`;
      ctx.fill();
    }

    const light = ctx.createRadialGradient(center, center, 0, center, center, center);
    light.addColorStop(0, "rgba(255,255,255,0.92)");
    light.addColorStop(0.7, "rgba(255,255,255,0.18)");
    light.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.arc(center, center, center, 0, Math.PI * 2);
    ctx.fill();

    const shade = ctx.createRadialGradient(center, center, 0, center, center, center);
    shade.addColorStop(0, "rgba(0,0,0,0.30)");
    shade.addColorStop(0.4, "rgba(0,0,0,0)");
    ctx.fillStyle = shade;
    ctx.beginPath();
    ctx.arc(center, center, center, 0, Math.PI * 2);
    ctx.fill();

    if (palette.length > 1 && mode !== "monochromatic" && mode !== "shades") {
      const points = palette.map((color) => {
        const { h, s } = hexToHsl(color);
        const angle = (h * Math.PI) / 180;
        const distance = (s / 100) * center;
        return { x: center + distance * Math.cos(angle), y: center + distance * Math.sin(angle) };
      });
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(points[0].x, points[0].y);
      for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
      if (points.length > 2) ctx.closePath();
      ctx.strokeStyle = "rgba(255,255,255,0.5)";
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.stroke();
      if (points.length > 2) {
        ctx.fillStyle = "rgba(255,255,255,0.08)";
        ctx.fill();
      }
      ctx.restore();
    }

    palette.forEach((color) => {
      const { h, s } = hexToHsl(color);
      const angle = (h * Math.PI) / 180;
      const distance = (s / 100) * center;
      const x = center + distance * Math.cos(angle);
      const y = center + distance * Math.sin(angle);
      const isBase = color.toLowerCase() === hex.toLowerCase();
      ctx.beginPath();
      ctx.arc(x, y, isBase ? 8 : 5.5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = isBase ? 2.5 : 1.5;
      ctx.strokeStyle = isBase ? "#ffffff" : "rgba(255,255,255,0.7)";
      ctx.stroke();
    });
  }, [palette, hex, mode]);

  const commitColor = useCallback(
    (nextHex: string, options?: { record?: boolean }) => {
      if (!isValidHex(nextHex)) return false;
      const normalized = nextHex.toLowerCase();
      setHex(normalized);
      setHexDraft(normalized.slice(1).toUpperCase());
      if (options?.record !== false) {
        setHistory((current) => {
          const updated = [normalized, ...current.filter((item) => item !== normalized)].slice(0, 30);
          writeStored(HISTORY_KEY, updated);
          return updated;
        });
      }
      return true;
    },
    []
  );

  const setFromHsl = (h: number, s: number, l: number, record = false) => {
    commitColor(hslToHex(h, s, l), { record });
    setLightness(l);
  };

  const wheelPointer = (event: ReactPointerEvent<HTMLCanvasElement>, finish = false) => {
    if (!finish && draggingRef.current !== null && draggingRef.current !== event.pointerId) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    const distance = Math.hypot(x, y);
    if (distance > rect.width / 2) return false;
    let h = (Math.atan2(y, x) * 180) / Math.PI;
    if (h < 0) h += 360;
    const s = Math.max(0, Math.min(100, (distance / (rect.width / 2)) * 100));
    commitColor(hslToHex(h, s, lightness), { record: false });
    return true;
  };

  const onWheelDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 || !wheelPointer(event)) return;
    draggingRef.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const onWheelMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (draggingRef.current !== event.pointerId) return;
    wheelPointer(event);
    event.preventDefault();
  };

  const onWheelUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (draggingRef.current !== event.pointerId) return;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    draggingRef.current = null;
    setHistory((current) => {
      const updated = [hex, ...current.filter((item) => item !== hex)].slice(0, 30);
      writeStored(HISTORY_KEY, updated);
      return updated;
    });
  };

  const apply = (color: string) => {
    if (!onApplyColor) return;
    const result = onApplyColor(color, applyTarget);
    flash(result.message || (result.applied > 0 ? `Applied ${color.toUpperCase()} to ${result.applied} layer(s)` : "No layers selected"));
  };

  const copy = async (value: string, label: string) => {
    flash((await copyText(value)) ? `${label} copied` : "Copy failed");
  };

  const randomize = () => {
    const h = Math.floor(Math.random() * 360);
    const s = 55 + Math.floor(Math.random() * 40);
    const l = 40 + Math.floor(Math.random() * 30);
    setFromHsl(h, s, l, true);
    flash("Random colour picked");
  };

  const openEyedropper = async () => {
    const EyeDropperCtor = (window as unknown as { EyeDropper?: new () => EyeDropperLike }).EyeDropper;
    if (!EyeDropperCtor) {
      flash("Screen eyedropper is not available in this browser");
      return;
    }
    try {
      const result = await new EyeDropperCtor().open();
      if (isValidHex(result.sRGBHex)) {
        commitColor(result.sRGBHex);
        setLightness(hexToHsl(result.sRGBHex).l);
        flash(`Picked ${result.sRGBHex.toUpperCase()}`);
      }
    } catch {
      flash("Eyedropper cancelled");
    }
  };

  const savePalette = () => {
    const entry: SavedPalette = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name: `${HARMONY_MODES.find((item) => item.id === mode)?.label ?? mode} palette`,
      base: hex,
      colors: palette,
      mode,
      createdAt: Date.now(),
    };
    const updated = [entry, ...saved].slice(0, 40);
    setSaved(updated);
    writeStored(SAVED_KEY, updated);
    setTab("saved");
    flash("Palette saved to library");
  };

  const cursorX = (hsl.s / 100) * (WHEEL_SIZE / 2) * Math.cos((hsl.h * Math.PI) / 180) + WHEEL_SIZE / 2;
  const cursorY = (hsl.s / 100) * (WHEEL_SIZE / 2) * Math.sin((hsl.h * Math.PI) / 180) + WHEEL_SIZE / 2;
  const baseGrade = wcagBadge(hex);
  const contrastWhite = contrastRatio(hex, "#ffffff").toFixed(2);
  const contrastBlack = contrastRatio(hex, "#000000").toFixed(2);

  return (
    // Modeless tool window: no scrim, no modal focus trap. Clicks outside the
    // window reach the canvas, so objects can be selected while it stays open.
    <div className="pointer-events-none fixed inset-0 z-[60] flex items-center justify-center p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-labelledby="colorwheel-title"
        tabIndex={-1}
        style={windowPos ? { left: windowPos.x, top: windowPos.y } : undefined}
        className={`pointer-events-auto flex max-h-[86vh] w-full max-w-[520px] flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)] ${
          windowPos ? "absolute left-0 top-0" : ""
        }`}
      >
        {/* Header — the grip moves the whole window; double-click re-centres it. */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <DragHandle
              label="Color Wheel window"
              onPointerDown={onWindowDragDown}
              onPointerMove={onWindowDragMove}
              onPointerUp={onWindowDragUp}
              onPointerCancel={onWindowDragUp}
              onDoubleClick={() => setWindowPos(null)}
            />
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-white">
              <Palette className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 id="colorwheel-title" className="truncate text-xs font-semibold text-[var(--text-primary)]">
                Color Wheel <span className="font-normal text-[var(--text-muted)]">· Plugin</span>
              </h2>
              <p className="truncate text-[10px] text-[var(--text-muted)]">
                Pick, harmonise, check and export colors.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {notice ? (
              <span aria-live="polite" className="rounded-md bg-[var(--bg-elevated)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                {notice}
              </span>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Color Wheel"
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 overflow-hidden p-3 sm:grid-cols-2">
          {/* Left: wheel + inputs — both columns stretch to the same height. */}
          <div className="flex min-h-0 min-w-0 flex-col gap-2.5 overflow-y-auto pr-0.5">
            <div
              className="relative mx-auto aspect-square w-full max-w-[190px] touch-none rounded-full border border-[var(--border-subtle)] shadow-[var(--shadow-e2)]"
              style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
            >
              <canvas
                ref={canvasRef}
                role="slider"
                tabIndex={0}
                aria-label="Color wheel. Drag to pick hue and saturation; use arrow keys to adjust."
                aria-valuetext={`${Math.round(hsl.h)} degrees hue, ${Math.round(hsl.s)} percent saturation, ${Math.round(hsl.l)} percent lightness`}
                aria-valuemin={0}
                aria-valuemax={360}
                aria-valuenow={Math.round(hsl.h)}
                onPointerDown={onWheelDown}
                onPointerMove={onWheelMove}
                onPointerUp={onWheelUp}
                onPointerCancel={onWheelUp}
                onKeyDown={(event) => {
                  const isHorizontal = event.key === "ArrowLeft" || event.key === "ArrowRight";
                  const isVertical = event.key === "ArrowUp" || event.key === "ArrowDown";
                  if (!isHorizontal && !isVertical) return;
                  event.preventDefault();
                  const step = event.shiftKey ? 10 : 2;
                  const nextH = isHorizontal
                    ? (hsl.h + (event.key === "ArrowRight" ? step : -step) + 360) % 360
                    : hsl.h;
                  const nextS = isVertical
                    ? Math.max(0, Math.min(100, hsl.s + (event.key === "ArrowUp" ? step : -step)))
                    : hsl.s;
                  setFromHsl(nextH, nextS, lightness);
                }}
                className="h-full w-full cursor-crosshair rounded-full outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                style={{ width: WHEEL_SIZE, height: WHEEL_SIZE }}
              />
              <span
                aria-hidden="true"
                className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-[0_1px_4px_rgba(0,0,0,0.4)]"
                style={{ left: cursorX, top: cursorY, backgroundColor: hex }}
              />
            </div>

            {/* Base color entry */}
            <div className="flex items-center gap-1.5">
              <label className="relative h-8 w-9 shrink-0 cursor-pointer overflow-hidden rounded-md border border-[var(--border-strong)]">
                <span className="absolute inset-0" style={{ backgroundColor: hex }} />
                <input
                  type="color"
                  value={hex}
                  onChange={(event) => {
                    commitColor(event.target.value);
                    setLightness(hexToHsl(event.target.value).l);
                  }}
                  aria-label="Native color picker"
                  className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                />
              </label>
              <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2">
                <span className="text-[11px] text-[var(--text-muted)]">#</span>
                <input
                  value={hexDraft}
                  onChange={(event) => setHexDraft(event.target.value.replace(/[^0-9a-fA-F]/g, "").slice(0, 6))}
                  onBlur={() => {
                    if (!commitColor(`#${hexDraft}`)) setHexDraft(hex.slice(1).toUpperCase());
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      if (!commitColor(`#${hexDraft}`)) setHexDraft(hex.slice(1).toUpperCase());
                      event.currentTarget.blur();
                    }
                    if (event.code === "Space") event.stopPropagation();
                  }}
                  aria-label="Hex value"
                  spellCheck={false}
                  className="h-8 min-w-0 flex-1 bg-transparent font-mono text-xs uppercase text-[var(--text-primary)] outline-none"
                />
              </div>
              <button
                type="button"
                onClick={randomize}
                title="Random colour (Space)"
                aria-label="Random colour"
                className={chipClass}
              >
                <Shuffle className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void openEyedropper()}
                disabled={!eyedropperSupported}
                title={eyedropperSupported ? "Pick a pixel from the screen" : "Screen eyedropper unavailable"}
                aria-label="Screen eyedropper"
                className={chipClass}
              >
                <Pipette className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* HSL sliders */}
            <div className="space-y-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2.5">
              {[
                { label: "Hue", value: Math.round(hsl.h), max: 360, suffix: "°", update: (v: number) => setFromHsl(v, hsl.s, lightness) },
                { label: "Saturation", value: Math.round(hsl.s), max: 100, suffix: "%", update: (v: number) => setFromHsl(hsl.h, v, lightness) },
                { label: "Lightness", value: Math.round(lightness), max: 100, suffix: "%", update: (v: number) => setFromHsl(hsl.h, hsl.s, v) },
              ].map((slider) => (
                <label key={slider.label} className="block">
                  <span className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>{slider.label}</span>
                    <span className="font-mono">{slider.value}{slider.suffix}</span>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={slider.max}
                    value={slider.value}
                    onChange={(event) => slider.update(Number(event.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                  />
                </label>
              ))}
              <div className="flex items-center justify-between border-t border-[var(--border-subtle)] pt-2 text-[10px] text-[var(--text-muted)]">
                <span>{baseGrade.grade === "AA18" ? "AA large text" : baseGrade.grade} · {baseGrade.ratio}:1 on {baseGrade.on}</span>
                <span title="Contrast against white / black">W {contrastWhite} · B {contrastBlack}</span>
              </div>
            </div>

            {/* Harmony modes — directly under the sliders that drive them. */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2.5">
              <span className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                Harmony
              </span>
              <div className="grid grid-cols-2 gap-1">
                {HARMONY_MODES.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMode(item.id)}
                    title={item.hint}
                    aria-pressed={mode === item.id}
                    className={`flex h-[26px] items-center truncate rounded-md px-1.5 text-left text-[10px] ${
                      mode === item.id
                        ? "bg-[var(--accent)] text-white"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
              {mode === "custom" ? (
                <label className="mt-2 block">
                  <span className="mb-1 flex justify-between text-[11px] text-[var(--text-secondary)]">
                    <span>Angle</span><span className="font-mono">{customAngle}°</span>
                  </span>
                  <input
                    type="range"
                    min={5}
                    max={120}
                    value={customAngle}
                    onChange={(event) => setCustomAngle(Number(event.target.value))}
                    className="h-1.5 w-full cursor-pointer accent-[var(--accent)]"
                  />
                </label>
              ) : null}
            </div>

            {/* Recent colors */}
            {history.length > 0 ? (
              <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2">
                <span className="mb-1 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  <History className="h-3 w-3" /> Recent
                </span>
                <div className="flex flex-wrap gap-1.5">
                  {history.slice(0, 12).map((color) => (
                    <button
                      key={color}
                      type="button"
                      onClick={() => { commitColor(color); setLightness(hexToHsl(color).l); }}
                      title={color.toUpperCase()}
                      aria-label={`Use ${color.toUpperCase()}`}
                      className="h-5 w-5 rounded border border-[var(--border-subtle)]"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>
              </div>
            ) : null}
          </div>

          {/* Right: formats + palette tabs */}
          <div className="flex min-h-0 min-w-0 flex-col gap-2.5">
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] p-2.5">
              <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Formats — click to copy
                </span>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setExportOpen((open) => !open)}
                    aria-haspopup="menu"
                    aria-expanded={exportOpen}
                    className={chipClass}
                  >
                    Export <ChevronDown className="h-3 w-3" />
                  </button>
                  {exportOpen ? (
                    <div
                      role="menu"
                      aria-label="Palette export format"
                      className="absolute right-0 top-8 z-10 w-48 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-overlay)] p-1 shadow-[var(--shadow-e3)]"
                    >
                      {EXPORT_FORMATS.map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setExportOpen(false);
                            void copy(exportPalette(item.id, hex, mode, customAngle), item.label);
                          }}
                          className="flex h-7 w-full items-center rounded-md px-2 text-left text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                          {item.label}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-1">
                {formats.map((format) => (
                  <button
                    key={format.label}
                    type="button"
                    onClick={() => void copy(format.value, format.label)}
                    title={`Copy ${format.label}: ${format.value}`}
                    className="flex min-w-0 flex-col items-start rounded-md border border-[var(--border-subtle)] bg-[var(--bg-overlay)] px-2 py-1 text-left hover:border-[var(--accent)]"
                  >
                    <span className="text-[9px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">{format.label}</span>
                    <span className="max-w-full truncate font-mono text-[10px] text-[var(--text-primary)]">{format.value}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex min-h-0 flex-col rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)]">
              <div className="flex shrink-0 items-center justify-between gap-1 border-b border-[var(--border-subtle)] px-2 py-1.5">
                <div className="flex items-center gap-0.5">
                  {([
                    { id: "palette", label: "Palette" },
                    { id: "scale", label: "Shades" },
                    { id: "saved", label: "Saved" },
                  ] as const).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setTab(item.id)}
                      aria-pressed={tab === item.id}
                      title={item.id === "saved" ? `${saved.length} saved palette(s)` : item.label}
                      className={`inline-flex h-6 items-center rounded-md px-1.5 text-[10px] ${
                        tab === item.id
                          ? "bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                          : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
                {tab === "palette" ? (
                  <select
                    value={cvd}
                    onChange={(event) => setCvd(event.target.value as CvdMode)}
                    aria-label="Color vision simulation"
                    title="Color vision simulation"
                    className="h-6 w-[78px] rounded-md border border-[var(--border-subtle)] bg-[var(--bg-overlay)] px-1 text-[9px] text-[var(--text-secondary)] outline-none"
                  >
                    {CVD_MODES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                  </select>
                ) : null}
              </div>

              <div className="max-h-[300px] overflow-y-auto p-2.5">
                {tab === "palette" ? (
                  <div className="grid grid-cols-2 gap-1.5">
                    {palette.map((color, index) => {
                      const display = simulateCvd(color, cvd);
                      const textColor = bestTextColor(display);
                      const badge = wcagBadge(color);
                      return (
                        <div
                          key={`${color}-${index}`}
                          className="flex min-h-[78px] flex-col justify-between rounded-lg p-1.5"
                          style={{ backgroundColor: display, color: textColor }}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="rounded bg-black/15 px-1 py-0.5 text-[9px] font-semibold">
                              {badge.grade === "AA18" ? "AA L" : badge.grade} {badge.ratio}:1
                            </span>
                            {color.toLowerCase() === hex.toLowerCase() ? (
                              <span className="rounded bg-black/15 px-1 py-0.5 text-[9px]">base</span>
                            ) : null}
                          </div>
                          <div className="space-y-1.5">
                            <button
                              type="button"
                              onClick={() => void copy(color.toUpperCase(), "HEX")}
                              className="block w-full text-left font-mono text-[11px] font-semibold underline-offset-2 hover:underline"
                            >
                              {color.toUpperCase()}
                            </button>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                onClick={() => { commitColor(color); setLightness(hexToHsl(color).l); }}
                                className="flex-1 rounded border border-current/30 px-1 py-0.5 text-[9px] hover:bg-black/10"
                              >
                                Use
                              </button>
                              <button
                                type="button"
                                onClick={() => apply(color)}
                                className="flex-1 rounded border border-current/30 px-1 py-0.5 text-[9px] hover:bg-black/10"
                              >
                                Apply
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : null}

                {tab === "scale" ? (
                  <div className="grid grid-cols-3 gap-1">
                    {scale.map((step) => (
                      <button
                        key={step.name}
                        type="button"
                        onClick={() => void copy(step.hex, `${step.name} hex`)}
                        title={`Copy ${step.hex}`}
                        className="flex h-16 flex-col items-start justify-between rounded-md p-1.5 text-left"
                        style={{ backgroundColor: step.hex, color: bestTextColor(step.hex) }}
                      >
                        <span className="text-[10px] font-semibold">{step.name}</span>
                        <span className="font-mono text-[9px]">{step.hex.toUpperCase()}</span>
                      </button>
                    ))}
                  </div>
                ) : null}

                {tab === "saved" ? (
                  <div className="space-y-2">
                    {saved.length === 0 ? (
                      <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                        No saved palettes yet. Build a harmony and choose Save palette.
                      </p>
                    ) : (
                      saved.map((item) => (
                        <div key={item.id} className="flex items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-overlay)] p-2">
                          <div className="flex shrink-0 gap-0.5">
                            {item.colors.slice(0, 6).map((color, index) => (
                              <span key={`${color}-${index}`} className="h-8 w-4 first:rounded-l last:rounded-r" style={{ backgroundColor: color }} />
                            ))}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[11px] font-medium text-[var(--text-primary)]">{item.name}</div>
                            <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                              {item.colors.map((color) => color.toUpperCase()).join(" · ")}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              commitColor(item.base);
                              setMode(item.mode);
                              setLightness(hexToHsl(item.base).l);
                              setTab("palette");
                              flash("Palette loaded");
                            }}
                            className={chipClass}
                          >
                            Load
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const updated = saved.filter((entry) => entry.id !== item.id);
                              setSaved(updated);
                              writeStored(SAVED_KEY, updated);
                            }}
                            aria-label={`Delete ${item.name}`}
                            className={chipClass}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void copy(formatStrings(hex).find((item) => item.label === "HEX")?.value ?? hex, "HEX")}
              title="Copy HEX"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Clipboard className="h-3.5 w-3.5" /> Copy
            </button>
            <button
              type="button"
              onClick={savePalette}
              title="Save palette to library"
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Save className="h-3.5 w-3.5" /> Save
            </button>
            <button
              type="button"
              onClick={() => { setFromHsl(210, 66, 50); setMode("analogous"); setCvd("none"); }}
              title="Reset to default color"
              aria-label="Reset color"
              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="max-w-[74px] truncate text-[9px] text-[var(--text-muted)]" title={`${selectionCount} layer(s) selected`}>
              {selectionCount > 0 ? `${selectionCount} selected` : "No selection"}
            </span>
            <button
              type="button"
              onClick={() => setApplyTarget((target) => (target === "fill" ? "stroke" : "fill"))}
              title={`Applying to ${applyTarget} — click to swap`}
              aria-label={`Apply target: ${applyTarget}. Click to swap fill and stroke.`}
              className="inline-flex h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] px-1.5 text-[10px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeftRight className="h-3 w-3" />
              <span className="capitalize">{applyTarget}</span>
            </button>
            <button
              type="button"
              onClick={() => apply(hex)}
              disabled={selectionCount === 0 || !onApplyColor}
              title={`Apply ${applyTarget} colour to selected layers`}
              className="inline-flex h-7 items-center gap-1 rounded-md bg-[var(--accent)] px-2 text-[10px] font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-40"
            >
              <Check className="h-3.5 w-3.5" /> Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
