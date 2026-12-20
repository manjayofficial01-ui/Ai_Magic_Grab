"use client";

import { Boxes, Scan, Sparkles, Type } from "lucide-react";

interface MinimalActionBarProps {
  busy: boolean;
  /** True while the canvas is blank, so the extraction commands have nothing to read. */
  disabled?: boolean;
  hasLayers: boolean;
  toolHint: string;
  /** True while the Grab text tool mode is the active tool, so the button reads as a mode, not a one-shot action. */
  grabTextActive?: boolean;
  onAutoDetect: () => void;
  onGrabText: () => void;
  onExtractAll: () => void;
  onUnflatten: () => void;
}

const button =
  "inline-flex h-8 items-center gap-1.5 rounded-md border border-(--border-subtle) bg-(--bg-panel) px-2.5 text-xs font-medium text-(--text-secondary) hover:border-(--accent) hover:text-(--text-primary) disabled:cursor-not-allowed disabled:opacity-40";

/* F06: at narrow widths the labels hide, so the 1.24:1 subtle border would
   leave icon-only controls with no visible boundary. Use the 3%+ border. */
const iconOnlySafe =
  "border-(--border-strong) sm:border-(--border-subtle)";

/** A command that is currently the active tool mode reads as pressed. */
const modeActive =
  "border-(--accent) bg-(--bg-active) text-(--text-primary) hover:border-(--accent)";

export function MinimalActionBar({
  busy,
  disabled = false,
  hasLayers,
  toolHint,
  grabTextActive = false,
  onAutoDetect,
  onGrabText,
  onExtractAll,
  onUnflatten,
}: MinimalActionBarProps) {
  return (
    <div className="@container flex h-11 shrink-0 items-center gap-2 border-b border-(--border-subtle) bg-(--bg-panel) px-3">
      {/* The hint needs ~34rem of bar width. Below that it used to truncate to a
          one-glyph sliver at 1024px with both side panels open, so hide it. */}
      <span className="hidden min-w-0 flex-1 truncate text-xs text-(--text-muted) @min-[34rem]:block">
        {toolHint}
      </span>
      <div className="ml-auto flex items-center gap-1.5">
        {/* Boxes, not Layers3: at phone widths the top bar's "Toggle layers"
            (Layers icon) sits directly above this button, and two near-identical
            stacked-layer glyphs for different functions read as the same control. */}
        <button type="button" disabled={busy || disabled} onClick={onAutoDetect} className={`${button} ${iconOnlySafe}`} title="Auto-detect objects" aria-label="Auto grab">
          <Boxes className="h-4 w-4" />
          <span className="hidden sm:inline">Auto grab</span>
        </button>
        <button
          type="button"
          disabled={busy || disabled}
          onClick={onGrabText}
          aria-pressed={grabTextActive}
          className={`${button} ${iconOnlySafe} ${grabTextActive ? modeActive : ""}`}
          title="Drag a box around text to grab it"
          aria-label="Grab text in a box"
        >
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
          className={`${button} ${hasLayers ? "border-(--border-strong) text-(--text-primary)" : ""}`}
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
