"use client";

import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  ChevronsDown,
  ChevronsUp,
  Move,
  MoveDown,
  MoveUp,
} from "lucide-react";
import type { AlignMode } from "@/store/editorStore";

export type LayerBounds = { x: number; y: number; width: number; height: number };

interface PositionPanelProps {
  /** Bounding boxes of every selected layer, in image pixels. */
  bounds: LayerBounds[];
  /** The whole document frame, for canvas-relative alignment. */
  canvas: { width: number; height: number };
  onAlign: (mode: AlignMode) => void;
  onDistribute: (axis: "horizontal" | "vertical") => void;
  onOrder: (direction: "front" | "back" | "forward" | "backward") => void;
}

const groupButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-md border border-[var(--border-strong)] text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-35";
const activeGroupButton = `${groupButton} border-[var(--accent)] bg-[var(--bg-elevated)] text-[var(--text-primary)]`;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <span className="block text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">{title}</span>
      <div className="flex flex-wrap gap-1.5">{children}</div>
    </div>
  );
}

/**
 * Position tool (Canva's "Position" / Photoshop's "Move + Align"): align,
 * distribute and reorder the selected layers. Shown by the inspector when the
 * Position tool is active or layers are selected.
 */
export function PositionPanel({ bounds, canvas, onAlign, onDistribute, onOrder }: PositionPanelProps) {
  const count = bounds.length;
  const disabled = count === 0;

  // Selection frame = union of all selected bounds; falls back to the canvas.
  const selectionBounds = disabled
    ? { x: 0, y: 0, width: canvas.width, height: canvas.height }
    : {
        x: Math.min(...bounds.map((b) => b.x)),
        y: Math.min(...bounds.map((b) => b.y)),
        width: 0,
        height: 0,
      };
  if (count > 0) {
    selectionBounds.width =
      Math.max(...bounds.map((b) => b.x + b.width)) - selectionBounds.x;
    selectionBounds.height =
      Math.max(...bounds.map((b) => b.y + b.height)) - selectionBounds.y;
  }

  const relative = (mode: AlignMode) => () => onAlign(mode);
  const canvasMode = (mode: AlignMode) => () => onAlign(mode);

  return (
    <div className="space-y-4">
      <p className="flex items-center gap-1.5 text-xs leading-5 text-[var(--text-secondary)]">
        <Move className="h-3.5 w-3.5" />
        {count > 1
          ? `${count} layers selected — align them to each other or the canvas.`
          : count === 1
            ? "One layer selected — align it to the canvas."
            : "Select a layer to align it."}
      </p>

      <Section title="Align to selection">
        <button type="button" disabled={count < 2} onClick={relative("left")} className={groupButton} title="Align left edges" aria-label="Align left">
          <AlignStartVertical className="h-4 w-4" />
        </button>
        <button type="button" disabled={count < 2} onClick={relative("center-h")} className={groupButton} title="Center horizontally" aria-label="Center horizontal">
          <AlignCenterVertical className="h-4 w-4" />
        </button>
        <button type="button" disabled={count < 2} onClick={relative("right")} className={groupButton} title="Align right edges" aria-label="Align right">
          <AlignEndVertical className="h-4 w-4" />
        </button>
        <button type="button" disabled={count < 2} onClick={relative("top")} className={groupButton} title="Align top edges" aria-label="Align top">
          <AlignStartHorizontal className="h-4 w-4" />
        </button>
        <button type="button" disabled={count < 2} onClick={relative("center-v")} className={groupButton} title="Center vertically" aria-label="Center vertical">
          <AlignCenterHorizontal className="h-4 w-4" />
        </button>
        <button type="button" disabled={count < 2} onClick={relative("bottom")} className={groupButton} title="Align bottom edges" aria-label="Align bottom">
          <AlignEndHorizontal className="h-4 w-4" />
        </button>
      </Section>

      <Section title="Align to canvas">
        <button type="button" disabled={disabled} onClick={canvasMode("canvas-left")} className={groupButton} title="Left edge of canvas" aria-label="Canvas left">
          <AlignStartVertical className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={canvasMode("canvas-center-h")} className={groupButton} title="Horizontal center of canvas" aria-label="Canvas center horizontal">
          <AlignCenterVertical className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={canvasMode("canvas-right")} className={groupButton} title="Right edge of canvas" aria-label="Canvas right">
          <AlignEndVertical className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={canvasMode("canvas-top")} className={groupButton} title="Top edge of canvas" aria-label="Canvas top">
          <AlignStartHorizontal className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={canvasMode("canvas-center-v")} className={groupButton} title="Vertical center of canvas" aria-label="Canvas center vertical">
          <AlignCenterHorizontal className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={canvasMode("canvas-bottom")} className={groupButton} title="Bottom edge of canvas" aria-label="Canvas bottom">
          <AlignEndHorizontal className="h-4 w-4" />
        </button>
      </Section>

      <Section title="Space evenly">
        <button type="button" disabled={count < 3} onClick={() => onDistribute("horizontal")} className={groupButton} title="Distribute horizontally" aria-label="Distribute horizontal">
          <AlignHorizontalSpaceAround className="h-4 w-4" />
        </button>
        <button type="button" disabled={count < 3} onClick={() => onDistribute("vertical")} className={groupButton} title="Distribute vertically" aria-label="Distribute vertical">
          <AlignVerticalSpaceAround className="h-4 w-4" />
        </button>
        <span className="ml-1 self-center text-[11px] leading-4 text-[var(--text-muted)]">
          Equal gaps across the selection.
        </span>
      </Section>

      <Section title="Layer order">
        <button type="button" disabled={disabled} onClick={() => onOrder("front")} className={groupButton} title="Bring to front" aria-label="Bring to front">
          <ChevronsUp className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={() => onOrder("forward")} className={groupButton} title="Bring forward one level" aria-label="Bring forward">
          <MoveUp className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={() => onOrder("backward")} className={groupButton} title="Send backward one level" aria-label="Send backward">
          <MoveDown className="h-4 w-4" />
        </button>
        <button type="button" disabled={disabled} onClick={() => onOrder("back")} className={groupButton} title="Send to back" aria-label="Send to back">
          <ChevronsDown className="h-4 w-4" />
        </button>
      </Section>

      {count > 1 ? (
        <p className="rounded-md bg-[var(--bg-elevated)] p-2 text-[11px] leading-4 text-[var(--text-muted)]">
          Selection frame {Math.round(selectionBounds.width)} × {Math.round(selectionBounds.height)} px
        </p>
      ) : null}
    </div>
  );
}

export { activeGroupButton, groupButton };
