"use client";

import { Minus, Plus } from "lucide-react";
import { DragHandle } from "@/components/DragHandle";
import { FillSwatch } from "@/components/FillSwatch";
import { floatingBarClass, floatingBarStyle } from "@/lib/useFloatingBar";
import { useFloatingBar } from "@/lib/useFloatingBar";
import type { EditorTool } from "@/store/editorStore";
import type { ShapeDescriptor } from "@/types/project";

export const SHAPE_TOOLS = ["rectangle", "ellipse", "triangle", "star"] as const;

const barClass =
  "absolute z-30 flex items-center gap-1 whitespace-nowrap rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] px-2 py-1.5 text-xs text-[var(--text-primary)] shadow-[var(--shadow-e3)]";
const buttonClass =
  "inline-flex h-7 min-w-7 items-center justify-center rounded-md px-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:pointer-events-none disabled:opacity-40";
const microLabel = "text-[11px] text-[var(--text-muted)]";

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (value: number) => void;
}) {
  return (
    <span className="flex items-center gap-1">
      <span className={microLabel}>{label}</span>
      <button
        type="button"
        aria-label={`Decrease ${label.toLowerCase()}`}
        disabled={value <= min}
        onClick={() => onChange(Math.max(min, value - 1))}
        className={buttonClass}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <span aria-label={`${label} value`} className="w-5 text-center text-xs tabular-nums">
        {value}
      </span>
      <button
        type="button"
        aria-label={`Increase ${label.toLowerCase()}`}
        disabled={value >= max}
        onClick={() => onChange(Math.min(max, value + 1))}
        className={buttonClass}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </span>
  );
}

/**
 * Style of the *next* shape, shown only while a shape tool is armed and no
 * shape is selected.
 *
 * These are tool defaults, not layer properties: they describe a shape that
 * does not exist yet, so the inspector (which always describes the selection)
 * has nowhere to put them. Everything that belongs to a real layer — fill,
 * stroke, stroke width, opacity, blend, tint — lives in the inspector instead,
 * which is why this bar deliberately holds no layer controls and disappears as
 * soon as a shape is selected.
 */
export function FloatingShapeDefaults({
  hostRef,
  tool,
  style,
  onChange,
}: {
  hostRef: React.RefObject<HTMLElement | null>;
  /** Active shape tool; re-docks the bar and picks the tool-specific control. */
  tool: EditorTool;
  style: ShapeDescriptor;
  onChange: (patch: Partial<ShapeDescriptor>) => void;
}) {
  const bar = useFloatingBar(hostRef, tool);

  return (
    <div
      ref={bar.barRef}
      role="toolbar"
      aria-label="Next shape style"
      data-floating-shape-defaults={tool}
      style={floatingBarStyle(bar.pos)}
      className={floatingBarClass(bar.pos, barClass)}
    >
      <DragHandle {...bar.dragHandleProps} label="Next shape style" />
      <span className="shrink-0 px-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
        Next shape
      </span>
      <span className="flex items-center gap-1">
        <span className={microLabel}>Fill</span>
        <FillSwatch
          label="Fill of the next shape"
          value={style.fill}
          fallback={style.fill}
          onChange={(fill) => onChange({ fill })}
        />
      </span>
      <span className="flex items-center gap-1">
        <span className={microLabel}>Stroke</span>
        <FillSwatch
          label="Border colour of the next shape"
          value={style.stroke}
          fallback={style.stroke}
          onChange={(stroke) => onChange({ stroke })}
        />
      </span>
      <Stepper
        label="Width"
        value={Math.round(style.strokeWidth)}
        min={0}
        max={60}
        onChange={(strokeWidth) => onChange({ strokeWidth })}
      />
      {tool === "rectangle" ? (
        <Stepper
          label="Corners"
          value={Math.round(style.cornerRadius)}
          min={0}
          max={80}
          onChange={(cornerRadius) => onChange({ cornerRadius })}
        />
      ) : null}
      {tool === "star" ? (
        <Stepper
          label="Points"
          value={Math.round(style.sides)}
          min={3}
          max={12}
          onChange={(sides) => onChange({ sides })}
        />
      ) : null}
    </div>
  );
}
