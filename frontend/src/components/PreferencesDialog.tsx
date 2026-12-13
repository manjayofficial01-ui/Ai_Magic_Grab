"use client";

import { useEffect, useRef, useState } from "react";
import { Download, RotateCcw, Server, Settings, Upload, X } from "lucide-react";
import { fetchHealth, type HealthReport } from "@/lib/api";
import { INPAINT_ENGINES } from "@/lib/inpaintEngines";
import { trapDialogFocus } from "@/lib/dialogFocus";
import { APP_VERSION, APP_BUILD } from "@/lib/version";
import {
  DEFAULT_TOOL_SHORTCUTS,
  TOOLBAR_LABELS,
  normalizePreferences,
  type AppPreferences,
  type ToolbarId,
  type ToolbarLayoutMap,
} from "@/lib/preferences";
import type { ExportFormat } from "@/lib/export";
import type { ToolMode } from "@/store/editorStore";
import type { InpaintMode } from "@/types/project";

interface PreferencesDialogProps {
  preferences: AppPreferences;
  onChange: (next: AppPreferences) => void;
  onClose: () => void;
  onOpenAI: () => void;
  onOpenMCP: () => void;
  onToolbarLayoutChange: (id: ToolbarId, patch: Partial<ToolbarLayoutMap[ToolbarId]>) => void;
  onResetToolbarLayouts: () => void;
}

const TOOL_LABELS: { id: ToolMode; label: string }[] = [
  { id: "select", label: "Select" },
  { id: "click_grab", label: "Click Grab" },
  { id: "box_grab", label: "Box Grab" },
  { id: "brush_grab", label: "Brush Grab" },
  { id: "free_lasso", label: "Free Lasso" },
  { id: "polygon_lasso", label: "Polygon Lasso" },
  { id: "ai_select", label: "AI Select" },
  { id: "hotspot_edit", label: "Hotspots" },
  { id: "text_grab", label: "Grab Text Here" },
  { id: "eraser_click", label: "Erase Object" },
  { id: "style_copy", label: "Style Copy" },
  { id: "pan", label: "Pan" },
];

export function PreferencesDialog({
  preferences,
  onChange,
  onClose,
  onOpenAI,
  onOpenMCP,
  onToolbarLayoutChange,
  onResetToolbarLayouts,
}: PreferencesDialogProps) {
  const [health, setHealth] = useState<HealthReport | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.focus();
    const releaseTrap = dialog ? trapDialogFocus(dialog) : undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseTrap?.();
    };
  }, [onClose]);

  useEffect(() => {
    fetchHealth()
      .then(setHealth)
      .catch((err) => setHealthError(err instanceof Error ? err.message : "Backend unreachable"));
  }, []);

  const updateShortcut = (tool: ToolMode, value: string) => {
    const cleaned = value.trim().slice(-1).toLowerCase();
    if (cleaned && !/^[a-z0-9]$/.test(cleaned)) return;
    onChange({
      ...preferences,
      toolShortcuts: {
        ...preferences.toolShortcuts,
        [tool]: cleaned || DEFAULT_TOOL_SHORTCUTS[tool],
      },
    });
  };

  const exportConfig = () => {
    const blob = new Blob([JSON.stringify(preferences, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "layercraft-preferences.json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    setNotice("Preferences exported.");
  };

  const handleImportConfig = async (file: File | null) => {
    if (!file) return;
    setImportError(null);
    setNotice(null);
    try {
      const parsed = JSON.parse(await file.text());
      onChange(normalizePreferences(parsed));
      setNotice("Preferences imported.");
    } catch {
      setImportError("Could not parse preferences JSON.");
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby="prefs-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-[var(--accent-text)]" />
            <h2 id="prefs-title" className="text-base font-semibold text-[var(--text-primary)]">
              Preferences &amp; Provider Status
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preferences"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          <section className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Accessibility &amp; Shortcuts
            </h3>
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div>
                <div className="font-medium text-[var(--text-primary)]">
                  Enable single-key tool shortcuts (V, G, B…)
                </div>
                <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                  Turn off for speech-input or screen-reader workflows (WCAG 2.1.4). Modifier shortcuts
                  (Ctrl+Z, Ctrl+K) stay active.
                </p>
              </div>
              <input
                type="checkbox"
                checked={preferences.singleKeyShortcutsEnabled}
                onChange={(event) =>
                  onChange({ ...preferences, singleKeyShortcutsEnabled: event.target.checked })
                }
                aria-label="Enable single-key tool shortcuts"
                className="mt-1 h-4 w-4 accent-[var(--accent)]"
              />
            </label>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TOOL_LABELS.map((tool) => (
                <div
                  key={tool.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5"
                >
                  <label htmlFor={`shortcut-${tool.id}`} className="truncate text-[var(--text-secondary)]">
                    {tool.label}
                  </label>
                  <input
                    id={`shortcut-${tool.id}`}
                    type="text"
                    maxLength={1}
                    disabled={!preferences.singleKeyShortcutsEnabled}
                    value={preferences.toolShortcuts[tool.id].toUpperCase()}
                    onChange={(event) => updateShortcut(tool.id, event.target.value)}
                    aria-label={`${tool.label} shortcut key`}
                    className="h-7 w-9 rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] text-center font-mono text-xs uppercase text-[var(--text-primary)] disabled:opacity-45"
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Editor Defaults
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]" htmlFor="pref-dilation">
                  Default Mask Dilation ({preferences.defaultDilationRadius} px)
                </label>
                <input
                  id="pref-dilation"
                  type="range"
                  min={0}
                  max={32}
                  value={preferences.defaultDilationRadius}
                  onChange={(event) =>
                    onChange({ ...preferences, defaultDilationRadius: Number(event.target.value) })
                  }
                  className="h-6 w-full accent-[var(--accent)]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]" htmlFor="pref-inpaint">
                  Default Inpainter Engine
                </label>
                <select
                  id="pref-inpaint"
                  value={preferences.defaultInpaintMode}
                  onChange={(event) =>
                    onChange({
                      ...preferences,
                      defaultInpaintMode: event.target.value as InpaintMode,
                    })
                  }
                  className="min-h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  {INPAINT_ENGINES.map((engine) => (
                    <option key={engine.id} value={engine.id}>
                      {engine.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[var(--text-secondary)]" htmlFor="pref-export">
                  Quick Export Format
                </label>
                <select
                  id="pref-export"
                  value={preferences.defaultExportFormat}
                  onChange={(event) =>
                    onChange({
                      ...preferences,
                      defaultExportFormat: event.target.value as ExportFormat,
                    })
                  }
                  className="min-h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="png">Flattened PNG</option>
                  <option value="jpeg">Flattened JPG</option>
                  <option value="webp">Optimized WebP</option>
                  <option value="psd">Layered PSD</option>
                  <option value="svg">Editable SVG</option>
                  <option value="png2x">PNG 2× Upscale</option>
                </select>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 sm:col-span-2">
                <span className="text-[var(--text-primary)]">Show transparency grid backdrop</span>
                <input
                  type="checkbox"
                  checked={preferences.showCanvasGrid}
                  onChange={(event) =>
                    onChange({ ...preferences, showCanvasGrid: event.target.checked })
                  }
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
            </div>
          </section>

          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Workspace Panels
              </h3>
              <button
                type="button"
                onClick={onResetToolbarLayouts}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 text-[11px] text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
                Reset layout
              </button>
            </div>
            <p className="text-[11px] leading-4 text-[var(--text-muted)]">
              The minimal workspace keeps one panel configurable. The tool rail and the Properties panel
              are always docked to their edges, so orientation, position and docking controls were
              removed rather than left without an effect. Values are exported with Preferences.
            </p>
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="toolbar-visible-layers"
                  className="text-xs font-medium text-[var(--text-primary)]"
                >
                  {TOOLBAR_LABELS.layers}
                </label>
                <input
                  id="toolbar-visible-layers"
                  type="checkbox"
                  checked={preferences.toolbars.layers.visible}
                  onChange={(event) =>
                    onToolbarLayoutChange("layers", { visible: event.target.checked })
                  }
                  aria-label={`Show ${TOOLBAR_LABELS.layers}`}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </div>
            </div>
          </section>

          <section className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              <Server className="h-3.5 w-3.5 text-[var(--accent-text)]" />
              Backend AI Providers (configured in .env)
            </div>
            {healthError ? (
              <p className="text-[var(--danger)]">{healthError}</p>
            ) : health ? (
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 font-mono text-[11px] sm:grid-cols-3">
                <div>Engine: {health.segmentationEngine || health.sam2Provider}</div>
                <div>SAM 2: {health.sam2Provider}</div>
                <div>OCR: {health.ocrProvider}</div>
                <div>Fonts: {health.fontMatchProvider}</div>
                <div>Inpaint: {health.inpaintProvider}</div>
                <div className="col-span-2 truncate sm:col-span-3" title={health.inpaintEngines?.lama?.detail}>
                  LaMa model: {health.inpaintEngines?.lama?.detail || "unknown"}
                </div>
                <div>Storage: {health.storageBackend}</div>
                <div>Backend: {health.version || "unknown"}</div>
              </div>
            ) : (
              <p className="text-[var(--text-muted)]">Checking backend health...</p>
            )}
            <p className="font-mono text-[11px] text-[var(--text-muted)]">
              App: v{APP_VERSION} · build {APP_BUILD}
            </p>
          </section>

          {notice ? (
            <p role="status" className="text-xs text-[var(--success)]">
              {notice}
            </p>
          ) : null}
          {importError ? (
            <p role="alert" className="text-xs text-[var(--danger)]">
              {importError}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportConfig}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)] hover:border-[var(--accent-border)]"
            >
              <Download className="h-3.5 w-3.5" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-primary)] hover:border-[var(--accent-border)]"
            >
              <Upload className="h-3.5 w-3.5" />
              Import JSON
            </button>
            <input
              ref={importRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(event) => {
                void handleImportConfig(event.target.files?.[0] ?? null);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              onClick={() => {
                onChange(normalizePreferences(undefined));
                setNotice("Preferences reset to defaults.");
              }}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2.5 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenAI();
              }}
              className="min-h-8 rounded-md border border-[var(--accent-border)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--accent-text)]"
            >
              AI Providers
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMCP();
              }}
              className="min-h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)]"
            >
              MCP Servers
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-8 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
