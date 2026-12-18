"use client";

import { useEffect, useMemo, useRef } from "react";
import { History, X } from "lucide-react";
import type { HistoryEntry } from "@/store/editorStore";
import { trapDialogFocus } from "@/lib/dialogFocus";

interface EditHistoryDialogProps {
  /**
   * Undo states oldest → newest. Each entry's label names the edit that
   * produced the NEXT state, so the newest entry's label names the current
   * document — the same convention Photoshop's History panel uses.
   */
  past: HistoryEntry[];
  /** Redo states newest-first; future[0].label names the state after "current". */
  future: HistoryEntry[];
  /** The live document as it is right now. */
  project: { id: string; width: number; height: number } | null;
  canRedo: boolean;
  onClose: () => void;
  /** Undo exactly `steps` times; the panel maps row clicks onto this. */
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

/**
 * Photoshop-style History panel for editor actions (distinct from the typed
 * AI step timeline). Every undoable action appends a labelled state; clicking
 * an earlier row undoes back to it, and one later edit discards the redo
 * trail — the Photoshop convention.
 */
export function EditHistoryDialog({
  past,
  future,
  project,
  canRedo,
  onClose,
  onUndo,
  onRedo,
  onClear,
}: EditHistoryDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    closeRef.current?.focus();
    const releaseTrap = dialogRef.current ? trapDialogFocus(dialogRef.current) : undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseTrap?.();
    };
  }, [onClose]);

  const rows = useMemo(() => {
    // State k lives in past[k]; the current state follows past[past.length-1].
    // past[k].label names the edit that produced state k+1 from state k, so the
    // row for state k is labelled by past[k-1].label — the edit that made it.
    const states = [...past, null];
    const rowsOut = states.map((entry, index) => {
      const isCurrent = entry === null;
      const label = isCurrent
        ? future[0]?.label ?? past[past.length - 1]?.label ?? "Current"
        : index === 0
          ? "Open"
          : past[index - 1]?.label ?? "Edit";
      return {
        key: `${entry?.recordedAt ?? "current"}-${index}`,
        label,
        time: entry ? formatTime(entry.recordedAt) : "",
        // Reaching state k takes (past.length - k) undos; the current row is a no-op.
        undos: past.length - index,
      };
    });
    // Redo states appear below current, newest first; each needs (index) redos.
    future.forEach((entry, offset) => {
      rowsOut.push({
        key: `future-${entry.recordedAt}-${offset}`,
        label: entry.label,
        time: formatTime(entry.recordedAt),
        undos: -(offset + 1),
      });
    });
    return rowsOut;
  }, [past, future]);

  // Keep the newest state visible when the panel opens or a row is undone.
  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [past.length]);

  const clickRow = (undos: number) => {
    if (undos < 0) {
      for (let i = 0; i < -undos; i += 1) onRedo();
      return;
    }
    for (let i = 0; i < undos; i += 1) onUndo();
  };

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center bg-black/40 p-4"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Edit history"
        className="flex max-h-[80vh] w-full max-w-sm flex-col overflow-hidden rounded-2xl border border-(--border-strong) bg-(--bg-panel) shadow-(--shadow-e3)"
      >
        <div className="flex items-center justify-between gap-2 border-b border-(--border-subtle) px-4 py-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-(--text-primary)">
            <History className="h-4 w-4" /> Edit history
          </h2>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close history"
            className="rounded-md p-1 text-(--text-muted) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="px-4 pt-3 text-[11px] leading-4 text-(--text-muted)">
          Every editor change records a state. Click a row to jump back to that state —
          later edits are discarded, the Photoshop way.
        </p>

        <div ref={listRef} className="mt-2 flex-1 overflow-y-auto px-2 pb-2" role="listbox" aria-label="History states">
          {rows.length === 0 ? (
            <p className="px-2 py-6 text-center text-xs text-(--text-muted)">
              No history yet — make a change to the project.
            </p>
          ) : (
            rows.map((row, index) => {
              const isCurrent = row.undos === 0;
              return (
                <button
                  key={row.key}
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  onClick={() => clickRow(row.undos)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1.5 text-left text-xs transition-colors ${
                    isCurrent
                      ? "bg-(--accent) text-white"
                      : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        isCurrent ? "bg-white" : "bg-(--border-strong)"
                      }`}
                    />
                    <span className="truncate">{row.label}</span>
                  </span>
                  <span className={`shrink-0 tabular-nums ${isCurrent ? "opacity-80" : "text-(--text-muted)"}`}>
                    {row.time}
                  </span>
                </button>
              );
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-(--border-subtle) px-3 py-2">
          <span className="text-[10px] text-(--text-muted)">
            {project ? `${project.width}×${project.height}` : ""}
            {canRedo ? " · redo available" : ""}
          </span>
          <button
            type="button"
            onClick={onClear}
            className="rounded-md border border-(--border-strong) px-2 py-1 text-[11px] text-(--text-secondary) hover:border-(--accent) hover:text-(--text-primary)"
          >
            Clear history
          </button>
        </div>
      </div>
    </div>
  );
}