"use client";

import { useEffect, type ReactNode, type RefObject } from "react";
import { Move3d, X } from "lucide-react";
import { DragHandle } from "@/components/DragHandle";
import { floatingBarStyle, useFloatingBar } from "@/lib/useFloatingBar";

interface FloatingPositionPanelProps {
  /** The canvas area the panel floats over. */
  hostRef: RefObject<HTMLElement | null>;
  /** Re-docks the panel when the selection changes. */
  resetKey: string;
  onClose: () => void;
  children: ReactNode;
}

/**
 * The Position tool's properties (align / distribute / layer order), floated
 * over the canvas the way Canva does. It only exists while the Position tool
 * is open, so nothing about it lives in the right-hand inspector.
 */
export function FloatingPositionPanel({ hostRef, resetKey, onClose, children }: FloatingPositionPanelProps) {
  const bar = useFloatingBar(hostRef, resetKey);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [onClose]);

  return (
    <div
      ref={bar.barRef}
      role="dialog"
      aria-label="Position panel"
      data-floating-position-panel=""
      style={floatingBarStyle(bar.pos, "min(320px, calc(100% - 16px))")}
      className={`absolute z-30 w-80 rounded-xl border border-(--border-subtle) bg-(--bg-overlay) p-3 text-xs text-(--text-primary) shadow-(--shadow-e3) ${
        bar.pos ? "left-0 top-0" : "left-1/2 top-28 -translate-x-1/2"
      }`}
    >
      <div className="mb-3 flex items-center gap-2">
        <DragHandle {...bar.dragHandleProps} label="Move position panel" />
        <Move3d className="h-4 w-4 text-(--text-muted)" />
        <span className="text-xs font-medium">Position</span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Position panel"
          className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-md text-(--text-muted) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      {children}
    </div>
  );
}
