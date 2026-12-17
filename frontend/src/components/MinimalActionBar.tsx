"use client";

import { useState } from "react";
import { Box, Layers3, Scan, Sparkles, Type } from "lucide-react";
import { SMART3D_ADDABLE_MODELS } from "@/lib/smart3d/registry";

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
  onAddSmart3D: (modelId: string) => void;
  /** True when a selected object cutout can become a 3D silhouette proxy. */
  canConvertTo3D?: boolean;
  onConvertTo3D?: () => void;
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
  onAddSmart3D,
  canConvertTo3D = false,
  onConvertTo3D,
}: MinimalActionBarProps) {
  const [menuOpen, setMenuOpen] = useState(false);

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
        <div className="relative">
          <button
            type="button"
            disabled={busy || !canConvertTo3D || !onConvertTo3D}
            onClick={() => onConvertTo3D?.()}
            className={`${button} ${iconOnlySafe}`}
            title="Turn the selected object cutout into a 3D Smart Layer (silhouette proxy)"
            aria-label="Convert object to 3D"
          >
            <Layers3 className="h-4 w-4" />
            <span className="hidden sm:inline">Make 3D</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => setMenuOpen((open) => !open)}
            className={`${button} ${iconOnlySafe}`}
            title="Add a procedural 3D Smart Layer"
            aria-label="Add 3D Smart Layer"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
          >
            <Box className="h-4 w-4" />
            <span className="hidden sm:inline">3D layer</span>
          </button>
          {menuOpen ? (
            <div
              role="menu"
              aria-label="3D Smart Layer models"
              className="absolute right-0 top-9 z-30 w-60 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] p-1 shadow-lg"
            >
              {SMART3D_ADDABLE_MODELS.map((model) => (
                <button
                  key={model.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setMenuOpen(false);
                    onAddSmart3D(model.id);
                  }}
                  className="block w-full rounded px-2 py-1.5 text-left text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  <span className="block font-medium">{model.label}</span>
                  <span className="block text-[11px] text-[var(--text-muted)]">{model.description}</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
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
