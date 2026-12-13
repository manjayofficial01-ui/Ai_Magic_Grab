"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { GripVertical } from "lucide-react";

export interface DragHandleProps {
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void;
  onDoubleClick: () => void;
  /** What is being moved, for assistive technology: "selection toolbar". */
  label: string;
}

/**
 * The grip at the end of a floating bar. It carries the whole drag: the bar
 * itself keeps normal buttons, so pressing them never moves it.
 */
export function DragHandle({ label, ...handlers }: DragHandleProps) {
  return (
    <button
      type="button"
      aria-label={`Drag to move this ${label}. Double-click to put it back.`}
      title="Drag to move · double-click to reset"
      {...handlers}
      className="flex h-7 w-7 shrink-0 cursor-grab touch-none select-none items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4" />
    </button>
  );
}
