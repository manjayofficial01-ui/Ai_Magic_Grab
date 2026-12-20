"use client";

import { useEffect, useRef, useState } from "react";
import { Download, RotateCcw, Server, Settings, Upload, X } from "lucide-react";
import {
  configureBackend,
  fetchHealth,
  getApiBaseUrl,
  getBackendConfig,
  probeBackendUrl,
  type HealthReport,
} from "@/lib/api";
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
import type { InpaintMode, QualityMode } from "@/types/project";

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
  { id: "text_grab", label: "Grab Text in Box" },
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
  const [backendConfig, setBackendConfig] = useState(() => getBackendConfig());
  const [backendUrl, setBackendUrl] = useState(() => {
    const config = getBackendConfig();
    return config.backendConfigured || config.isElectron ? config.apiBaseUrl : "";
  });
  const [connectBusy, setConnectBusy] = useState(false);
  const [connectMessage, setConnectMessage] = useState<string | null>(null);
  const [connectOk, setConnectOk] = useState(false);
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
    const config = getBackendConfig();
    setBackendConfig(config);
    setBackendUrl(config.backendConfigured || config.isElectron ? config.apiBaseUrl : "");
    // In browser-local mode there is no backend to probe; show the explanatory
    // panel instead of a raw "Failed to fetch" error.
    if (!config.enabled) return;
    fetchHealth()
      .then((report) => {
        setHealth(report);
        setHealthError(null);
        setBackendConfig((prev) => ({ ...prev, localMode: false }));
      })
      .catch((err) =>
        setHealthError(err instanceof Error ? err.message : "Backend unreachable")
      );
  }, []);

  const handleConnectBackend = async () => {
    const url = backendUrl.trim().replace(/\/$/, "");
    setConnectMessage(null);
    if (!/^https?:\/\//i.test(url)) {
      setConnectOk(false);
      setConnectMessage("Enter a full http:// or https:// backend URL.");
      return;
    }
    setConnectBusy(true);
    try {
      const report = await probeBackendUrl(url);
      configureBackend(url);
      setHealth(report);
      setHealthError(null);
      setBackendConfig(getBackendConfig());
      setConnectOk(true);
      setConnectMessage(
        `Connected to backend ${report.version || ""}. AI tools are now available in this session.`
      );
    } catch (err) {
      const reason = err instanceof Error ? err.message : "unknown error";
      setConnectOk(false);
      setConnectMessage(
        `Could not reach ${url} (${reason}). The backend must allow this page's origin; from GitHub Pages an HTTPS URL is required because browsers block plain-HTTP loopback calls.`
      );
    } finally {
      setConnectBusy(false);
    }
  };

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-(--scrim) p-4"
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby="prefs-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-xl flex-col rounded-xl border border-(--border-subtle) bg-(--bg-overlay) shadow-(--shadow-e3)"
      >
        <div className="flex items-center justify-between gap-3 border-b border-(--border-subtle) px-5 py-4">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-(--accent-text)" />
            <h2 id="prefs-title" className="text-base font-bold text-(--text-primary)">
              Preferences &amp; Provider Status
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close preferences"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-(--text-muted) hover:text-(--text-primary)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 text-xs">
          <section className="space-y-3">
            <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-(--text-secondary)">
              Accessibility &amp; Shortcuts
            </h3>
            <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-(--border-subtle) bg-(--bg-canvas) p-3">
              <div>
                <div className="font-medium text-(--text-primary)">
                  Enable single-key tool shortcuts (V, G, B…)
                </div>
                <p className="mt-0.5 text-xs text-(--text-secondary)">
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
                className="mt-1 h-4 w-4 accent-(--accent)"
              />
            </label>

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {TOOL_LABELS.map((tool) => (
                <div
                  key={tool.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-(--border-subtle) bg-(--bg-canvas) px-2.5 py-1.5"
                >
                  <label htmlFor={`shortcut-${tool.id}`} className="truncate text-(--text-secondary)">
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
                    className="h-7 w-9 rounded border border-(--border-strong) bg-(--bg-panel) text-center font-mono text-xs uppercase text-(--text-primary) disabled:opacity-45"
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="space-y-3 border-t border-(--border-subtle) pt-4">
            <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-(--text-secondary)">
              Editor Defaults
            </h3>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-(--text-secondary)" htmlFor="pref-dilation">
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
                  className="h-6 w-full accent-(--accent)"
                />
              </div>
              <div>
                <label className="mb-1 block text-(--text-secondary)" htmlFor="pref-inpaint">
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
                  className="min-h-8 w-full rounded-md border border-(--border-strong) bg-(--bg-canvas) px-2.5 text-xs text-(--text-primary)"
                >
                  {INPAINT_ENGINES.map((engine) => (
                    <option key={engine.id} value={engine.id}>
                      {engine.label}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-(--text-secondary)" htmlFor="pref-quality">
                  Default Extraction Quality
                </label>
                <select
                  id="pref-quality"
                  value={preferences.defaultQualityMode}
                  onChange={(event) =>
                    onChange({
                      ...preferences,
                      defaultQualityMode: event.target.value as QualityMode,
                    })
                  }
                  className="min-h-8 w-full rounded-md border border-(--border-strong) bg-(--bg-canvas) px-2.5 text-xs text-(--text-primary)"
                >
                  <option value="instant">Instant — fastest, plain feather</option>
                  <option value="balanced">Balanced — refined edges + shadow</option>
                  <option value="ultra">Ultra — colour recovery, best edges</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-(--text-secondary)" htmlFor="pref-export">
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
                  className="min-h-8 w-full rounded-md border border-(--border-strong) bg-(--bg-canvas) px-2.5 text-xs text-(--text-primary)"
                >
                  <option value="png">Flattened PNG</option>
                  <option value="jpeg">Flattened JPG</option>
                  <option value="webp">Optimized WebP</option>
                  <option value="psd">Layered PSD</option>
                  <option value="svg">Editable SVG</option>
                  <option value="png2x">PNG 2× Upscale</option>
                </select>
              </div>
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-md border border-(--border-subtle) bg-(--bg-canvas) px-3 py-2 sm:col-span-2">
                <span className="text-(--text-primary)">Show transparency grid backdrop</span>
                <input
                  type="checkbox"
                  checked={preferences.showCanvasGrid}
                  onChange={(event) =>
                    onChange({ ...preferences, showCanvasGrid: event.target.checked })
                  }
                  className="h-4 w-4 accent-(--accent)"
                />
              </label>
            </div>
          </section>

          <section className="space-y-2 border-t border-(--border-subtle) pt-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-medium uppercase tracking-[0.08em] text-(--text-secondary)">
                Workspace Panels
              </h3>
              <button
                type="button"
                onClick={onResetToolbarLayouts}
                className="inline-flex min-h-7 items-center gap-1 rounded-md border border-(--border-subtle) bg-(--bg-canvas) px-2 text-xs text-(--text-secondary) hover:border-(--accent-border) hover:text-(--text-primary)"
              >
                <RotateCcw className="h-4 w-4" />
                Reset layout
              </button>
            </div>
            <p className="text-xs leading-4 text-(--text-muted)">
              The minimal workspace keeps one panel configurable. The tool rail and the Properties panel
              are always docked to their edges, so orientation, position and docking controls were
              removed rather than left without an effect. Values are exported with Preferences.
            </p>
            <div className="rounded-lg border border-(--border-subtle) bg-(--bg-canvas) p-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="toolbar-visible-layers"
                  className="text-xs font-medium text-(--text-primary)"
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
                  className="h-4 w-4 accent-(--accent)"
                />
              </div>
            </div>
          </section>

          <section className="space-y-2 border-t border-(--border-subtle) pt-4">
            <div className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-[0.08em] text-(--text-secondary)">
              <Server className="h-4 w-4 text-(--accent-text)" />
              Backend AI Providers (configured in .env)
            </div>
            {health ? (
              <div className="grid grid-cols-2 gap-2 rounded-lg border border-(--border-subtle) bg-(--bg-canvas) p-3 font-mono text-xs sm:grid-cols-3">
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
            ) : backendConfig.localMode ? (
              <div className="rounded-lg border border-(--accent-border)/50 bg-(--bg-canvas) p-3 text-xs leading-5 text-(--text-secondary)">
                <p className="font-medium text-(--text-primary)">Browser-local mode — no backend connected.</p>
                <p className="mt-1">
                  Image import, drag &amp; drop, drawing tools, layers, style editing, exports and
                  autosave all work offline. AI tools (extract object, grab text, inpaint, OCR and
                  font matching) need the FastAPI backend. This is expected on the hosted web
                  version — the browser blocks calls from a public HTTPS page to a local HTTP
                  backend.
                </p>
              </div>
            ) : healthError ? (
              <div className="rounded-lg border border-(--border-subtle) bg-(--bg-canvas) p-3 text-xs leading-5">
                <p className="text-(--danger)">
                  Backend unreachable at {backendConfig.apiBaseUrl} — {healthError}
                </p>
                <p className="mt-1 text-(--text-muted)">
                  Local editing and exports still work. Start the backend or point the app at a
                  reachable HTTPS host below to enable AI tools.
                </p>
              </div>
            ) : (
              <p className="text-(--text-muted)">Checking backend health...</p>
            )}

            <div className="rounded-lg border border-(--border-subtle) bg-(--bg-canvas) p-3 text-xs leading-5 text-(--text-secondary)">
              <p className="font-medium text-(--text-primary)">Web AI bridge contract</p>
              <p className="mt-1">
                A compatible HTTPS host can serve the same FastAPI routes with bearer-token
                auth and CORS for this page origin. Provider keys stay server-side; the browser
                only sends images and job parameters. The static web build discovers the host
                through <span className="font-mono">?api=</span> or the saved backend URL.
              </p>
              <a
                href={`${getApiBaseUrl()}/api/bridge/manifest`}
                target="_blank"
                rel="noreferrer"
                className="mt-1.5 inline-flex text-(--accent-text) hover:underline"
              >
                Open machine-readable bridge manifest
              </a>
            </div>

            {!health ? (
              <div className="space-y-1.5">
                <label htmlFor="backend-url" className="block text-xs font-medium text-(--text-secondary)">
                  Backend API URL
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id="backend-url"
                    value={backendUrl}
                    onChange={(event) => setBackendUrl(event.target.value)}
                    placeholder="https://your-backend.example"
                    spellCheck={false}
                    className="min-w-0 flex-1 rounded-md border border-(--border-subtle) bg-(--bg-canvas) px-2 py-1.5 font-mono text-xs text-(--text-primary) outline-none focus:border-(--accent)"
                  />
                  <button
                    type="button"
                    disabled={connectBusy}
                    onClick={() => void handleConnectBackend()}
                    className="inline-flex min-h-7 items-center rounded-md border border-(--accent-border) bg-(--bg-panel) px-2.5 text-xs font-medium text-(--accent-text) hover:border-(--accent) disabled:opacity-50"
                  >
                    {connectBusy ? "Connecting…" : "Connect"}
                  </button>
                </div>
                <p className="text-xs leading-4 text-(--text-muted)">
                  Saved to <span className="font-mono">localStorage["amg.apiBaseUrl"]</span> and used on the next
                  load; <span className="font-mono">?api=</span> overrides it.
                </p>
              </div>
            ) : null}
            {connectMessage ? (
              <p role="status" className={`text-xs leading-4 ${connectOk ? "text-(--success)" : "text-(--danger)"}`}>
                {connectMessage}
              </p>
            ) : null}

            <p className="font-mono text-xs text-(--text-muted)">
              Backend URL: {backendConfig.apiBaseUrl} · {backendConfig.isElectron ? "Electron" : "Web"}
            </p>
            <p className="font-mono text-xs text-(--text-muted)">
              App: v{APP_VERSION} · build {APP_BUILD}
            </p>
          </section>

          {notice ? (
            <p role="status" className="text-xs text-(--success)">
              {notice}
            </p>
          ) : null}
          {importError ? (
            <p role="alert" className="text-xs text-(--danger)">
              {importError}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-(--border-subtle) px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={exportConfig}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-xs text-(--text-primary) hover:border-(--accent-border)"
            >
              <Download className="h-4 w-4" />
              Export JSON
            </button>
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-xs text-(--text-primary) hover:border-(--accent-border)"
            >
              <Upload className="h-4 w-4" />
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
              className="inline-flex min-h-8 items-center gap-1.5 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-2.5 text-xs text-(--text-secondary) hover:text-(--text-primary)"
            >
              <RotateCcw className="h-4 w-4" />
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
              className="min-h-8 rounded-md border border-(--accent-border) bg-(--bg-elevated) px-3 text-xs font-medium text-(--accent-text)"
            >
              AI Providers
            </button>
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenMCP();
              }}
              className="min-h-8 rounded-md border border-(--border-subtle) bg-(--bg-elevated) px-3 text-xs font-medium text-(--text-primary)"
            >
              MCP Servers
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-8 rounded-md bg-(--accent) px-4 text-xs font-medium text-white hover:bg-(--accent-hover)"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
