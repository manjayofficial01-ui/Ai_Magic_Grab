"use client";

import { CircleDot, Eye, EyeOff, ScanLine, Sparkles, Type, X } from "lucide-react";
import type { Hotspot } from "@/types/project";

interface HotspotDockProps {
  hotspots: Hotspot[];
  selectedIds: string[];
  showHotspots: boolean;
  busy: boolean;
  notice: string | null;
  instruction: string;
  onToggleShow: () => void;
  onScan: () => void;
  onToggle: (id: string) => void;
  onRemove: (id: string) => void;
  onInstructionChange: (value: string) => void;
  onApply: () => void;
  onAddText: () => void;
}

const chipBase =
  "inline-flex min-h-8 items-center gap-1.5 rounded-full border px-1.5 py-1 text-xs transition-colors";

export function HotspotDock({
  hotspots,
  selectedIds,
  showHotspots,
  busy,
  notice,
  instruction,
  onToggleShow,
  onScan,
  onToggle,
  onRemove,
  onInstructionChange,
  onApply,
  onAddText,
}: HotspotDockProps) {
  return (
    <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
          <CircleDot className="h-3.5 w-3.5 text-[var(--accent-text)]" />
          Object hotspots
          <span className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 font-mono text-xs leading-[18px] text-[var(--text-muted)]">
            {hotspots.length}
          </span>
        </span>

        <button
          type="button"
          disabled={busy}
          onClick={onScan}
          title="Scan the image and place a white circle on each object"
                              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)] disabled:opacity-45"
        >
          <ScanLine className="h-3.5 w-3.5 text-[var(--accent-text)]" />
          {busy ? "Working..." : "Scan objects"}
        </button>

        <button
          type="button"
          onClick={onToggleShow}
          title={showHotspots ? "Hide pins" : "Show pins"}
          aria-pressed={showHotspots}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-transparent px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          {showHotspots ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
          {showHotspots ? "Hide pins" : "Show pins"}
        </button>

        <span className="text-xs leading-[18px] text-[var(--text-muted)]">
          Hotspot tool: click the image to add a pin
        </span>
      </div>

      {hotspots.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {hotspots.map((hotspot, index) => {
            const selected = selectedIds.includes(hotspot.id);
            return (
              <span
                key={hotspot.id}
                className={`${chipBase} ${
                  selected
                    ? "border-[var(--accent-border)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onToggle(hotspot.id)}
                  aria-pressed={selected}
                  title={`${hotspot.label} · ${Math.round(hotspot.confidence * 100)}% confidence`}
                  className="inline-flex min-h-6 items-center gap-1.5 rounded-full px-1"
                >
                  <span
                    className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold ${
                      selected
                        ? "bg-[var(--accent)] text-white"
                        : "bg-[var(--surface-chip)] text-[var(--chip-ink)] ring-1 ring-[var(--chip-ink)]"
                    }`}
                  >
                    {index + 1}
                  </span>
                  <span className="max-w-[10rem] truncate">{hotspot.label}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onRemove(hotspot.id)}
                  aria-label={`Dismiss ${hotspot.label}`}
                  title="Dismiss this pin"
                  className="inline-flex h-7 w-7 items-center justify-center rounded-full text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            );
          })}
        </div>
      ) : null}

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          type="text"
          value={instruction}
          onChange={(event) => onInstructionChange(event.target.value)}
          placeholder="Edit instruction, for example: separate the pinned objects"
          aria-label="Scoped edit instruction"
          className="min-h-8 w-full min-w-0 flex-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-primary)] sm:min-w-56"
        />
        <button
          type="button"
          disabled={busy || selectedIds.length !== 1}
          onClick={onAddText}
          title="Place text that bends with the selected object's surface"
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] disabled:opacity-45"
        >
          <Type className="h-3.5 w-3.5 text-[var(--accent-text)]" />
          Add text
        </button>
        <button
          type="button"
          disabled={busy || selectedIds.length === 0}
          onClick={onApply}
          title="Cut only the selected pins into layers and rebuild only those pixels"
          className="inline-flex min-h-8 items-center gap-1.5 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Scoped edit{selectedIds.length > 0 ? ` (${selectedIds.length})` : ""}
        </button>
      </div>

      {notice ? (
        <p className="mt-1.5 text-xs leading-[18px] text-[var(--text-muted)]">{notice}</p>
      ) : (
        <p className="mt-1.5 text-xs leading-[18px] text-[var(--text-muted)]">
          Only the pinned area changes. Unpinned pixels stay as they are.
        </p>
      )}
    </div>
  );
}
