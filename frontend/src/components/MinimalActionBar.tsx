"use client";

import { Layers3, Sparkles, Type } from "lucide-react";

interface MinimalActionBarProps {
  busy: boolean;
  /** True while the canvas is blank, so the extraction commands have nothing to read. */
  disabled?: boolean;
  hasLayers: boolean;
  toolHint: string;
  onAutoDetect: () => void;
  onGrabText: () => void;
  onExtractAll: () => void;
}

const button =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40";

export function MinimalActionBar({
  busy,
  disabled = false,
  hasLayers,
  toolHint,
  onAutoDetect,
  onGrabText,
  onExtractAll,
}: MinimalActionBarProps) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3">
      <span className="hidden min-w-0 flex-1 truncate text-[11px] text-[var(--text-muted)] md:block">
        {toolHint}
      </span>
      <div className="flex items-center gap-1.5 md:ml-0 ml-auto">
        <button type="button" disabled={busy || disabled} onClick={onAutoDetect} className={button} title="Auto-detect objects">
          <Layers3 className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Auto grab</span>
        </button>
        <button type="button" disabled={busy || disabled} onClick={onGrabText} className={button} title="Grab all text">
          <Type className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Grab text</span>
        </button>
        <button
          type="button"
          disabled={busy || disabled}
          onClick={onExtractAll}
          className={`inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-semibold text-white disabled:cursor-not-allowed disabled:opacity-40 ${
            hasLayers
              ? "border border-[var(--border-strong)] bg-[var(--accent)] hover:bg-[var(--accent-hover)]"
              : "bg-[var(--accent)] hover:bg-[var(--accent-hover)]"
          }`}
          title="Extract all objects and text"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Extract all
        </button>
      </div>
    </div>
  );
}
