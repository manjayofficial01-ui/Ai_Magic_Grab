"use client";

import { Layers3, Scan, Sparkles, Type } from "lucide-react";

interface MinimalActionBarProps {
  busy: boolean;
  /** True while the canvas is blank, so the extraction commands have nothing to read. */
  disabled?: boolean;
  hasLayers: boolean;
  toolHint: string;
  onAutoDetect: () => void;
  onGrabText: () => void;
  onExtractAll: () => void;
  onUnflatten: () => void;
}

const button =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 text-xs font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:cursor-not-allowed disabled:opacity-40";

/* F06: at narrow widths the labels hide, so the 1.24:1 subtle border would
   leave icon-only controls with no visible boundary. Use the 3%+ border. */
const iconOnlySafe =
  "border-[var(--border-strong)] sm:border-[var(--border-subtle)]";

export function MinimalActionBar({
  busy,
  disabled = false,
  hasLayers,
  toolHint,
  onAutoDetect,
  onGrabText,
  onExtractAll,
  onUnflatten,
}: MinimalActionBarProps) {
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3">
      <span className="hidden min-w-0 flex-1 truncate text-xs text-[var(--text-muted)] md:block">
        {toolHint}
      </span>
      <div className="ml-auto flex items-center gap-1.5 md:ml-0">
        <button type="button" disabled={busy || disabled} onClick={onAutoDetect} className={`${button} ${iconOnlySafe}`} title="Auto-detect objects" aria-label="Auto grab">
          <Layers3 className="h-4 w-4" />
          <span className="hidden sm:inline">Auto grab</span>
        </button>
        <button type="button" disabled={busy || disabled} onClick={onGrabText} className={`${button} ${iconOnlySafe}`} title="Drag a box around text to grab it" aria-label="Grab text in a box">
          <Type className="h-4 w-4" />
          <span className="hidden sm:inline">Grab text</span>
        </button>
        <button type="button" disabled={busy || disabled} onClick={onUnflatten} className={`${button} ${iconOnlySafe}`} title="Unflatten image into editable layers" aria-label="Unflatten image into editable layers">
          <Scan className="h-4 w-4" />
          <span className="hidden sm:inline">Unflatten</span>
        </button>
        {/*
          F01: Export PNG is the only primary CTA. Extract all stays the
          strongest secondary action via a 3:1 border, never a dark fill.
        */}
        <button
          type="button"
          disabled={busy || disabled}
          onClick={onExtractAll}
          className={`${button} ${hasLayers ? "border-[var(--border-strong)] text-[var(--text-primary)]" : ""}`}
          title="Extract all objects and text"
          aria-label="Extract all objects and text"
        >
          <Sparkles className="h-4 w-4" />
          <span className="hidden sm:inline">Extract all</span>
        </button>
      </div>
    </div>
  );
}
