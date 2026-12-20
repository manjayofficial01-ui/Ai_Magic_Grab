"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  Command,
  Download,
  Eye,
  FileJson,
  FilePlus2,
  Grid2X2,
  HelpCircle,
  Images,
  Layers,
  Maximize2,
  Minimize2,
  MoreHorizontal,
  Palette,
  Plug,
  Redo2,
  RotateCcw,
  Ruler,
  Settings,
  ShieldCheck,
  Sliders,
  Undo2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type { ExportFormat } from "@/lib/export";
import type { PrintGuidePreset } from "@/types/project";

export type SaveStatus = "saved" | "saving" | "unsaved";
export type ExportStatus = "idle" | "exporting" | "success" | "error";

interface MinimalTopBarProps {
  projectName: string;
  zoom: number;
  canUndo: boolean;
  canRedo: boolean;
  saveStatus: SaveStatus;
  exportStatus: ExportStatus;
  exportFormat: ExportFormat;
  preflightIssueCount: number;
  showOriginal: boolean;
  showRulers: boolean;
  printGuide: PrintGuidePreset;
  mobileDrawer: "none" | "layers" | "inspector";
  isFullscreen: boolean;
  onToggleMobileDrawer: (drawer: "layers" | "inspector") => void;
  onUndo: () => void;
  onRedo: () => void;
  onZoomChange: (zoom: number) => void;
  onFitView: () => void;
  onToggleFullscreen: () => void;
  onExport: (format: ExportFormat) => void;
  onSaveArchive: () => void;
  onNewProject: () => void;
  onToggleOriginal: () => void;
  onToggleRulers: () => void;
  onPrintGuideChange: (guide: PrintGuidePreset) => void;
  onOpenBatch: () => void;
  onOpenPreflight: () => void;
  onOpenCommands: () => void;
  onOpenPreferences: () => void;
  onOpenAI: () => void;
  onOpenMCP: () => void;
  onOpenColorWheel: () => void;
  onOpenHelp: () => void;
}

const EXPORT_LABELS: Record<ExportFormat, string> = {
  png: "PNG",
  jpeg: "JPG",
  webp: "WebP",
  psd: "PSD",
  svg: "SVG",
  png2x: "PNG 2×",
};

/** Visible and announced save state. Never colour-only: text carries the state. */
const SAVE_STATUS_LABELS: Record<SaveStatus, string> = {
  saved: "Saved",
  saving: "Saving…",
  unsaved: "Not saved",
};

const GUIDES: { id: PrintGuidePreset; label: string }[] = [
  { id: "none", label: "None" },
  { id: "thirds", label: "Thirds" },
  { id: "golden", label: "Golden ratio" },
  { id: "editorial_12", label: "12-column" },
  { id: "bleed_safe", label: "Bleed / safe" },
  { id: "trifold", label: "Tri-fold" },
  { id: "book_spine", label: "Book spine" },
];

/** Zoom steps offered by the zoom menu, as a fraction of the canvas size. */
const ZOOM_PRESETS = [0.25, 0.5, 1, 2, 4];

const iconButton =
  "inline-flex h-8 w-8 items-center justify-center rounded-md max-sm:h-11 max-sm:w-11 text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary) disabled:opacity-30";

/** A toggle that is currently on, so the state is readable without a tooltip. */
const iconButtonActive =
  "inline-flex h-8 w-8 items-center justify-center rounded-md max-sm:h-11 max-sm:w-11 bg-(--bg-active) text-(--text-primary) hover:bg-(--bg-active)";

const iconButtonMenu =
  "inline-flex h-8 w-8 items-center justify-center rounded-md max-sm:h-11 max-sm:w-11 text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)";

/**
 * Wraps a command so its label appears on hover and on keyboard focus.
 *
 * The bar is icon-only; the tooltip is the label. `aria-label` on the button
 * carries the same text to assistive technology, so the name is never
 * hover-only.
 */
function Tip({
  label,
  align = "center",
  className = "",
  children,
}: {
  label: string;
  align?: "center" | "end";
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={`relative inline-flex ${className} ${align === "end" ? "mcode-tip mcode-tip-end" : "mcode-tip"}`}
      data-tip={label}
    >
      {children}
    </span>
  );
}

export function MinimalTopBar({
  projectName,
  zoom,
  canUndo,
  canRedo,
  saveStatus,
  exportStatus,
  exportFormat,
  preflightIssueCount,
  showOriginal,
  showRulers,
  printGuide,
  mobileDrawer,
  isFullscreen,
  onToggleMobileDrawer,
  onUndo,
  onRedo,
  onZoomChange,
  onFitView,
  onToggleFullscreen,
  onExport,
  onSaveArchive,
  onNewProject,
  onToggleOriginal,
  onToggleRulers,
  onPrintGuideChange,
  onOpenBatch,
  onOpenPreflight,
  onOpenCommands,
  onOpenPreferences,
  onOpenAI,
  onOpenMCP,
  onOpenColorWheel,
  onOpenHelp,
}: MinimalTopBarProps) {
  const [exportOpen, setExportOpen] = useState(false);
  const [guidesOpen, setGuidesOpen] = useState(false);
  const [zoomOpen, setZoomOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const exportRef = useRef<HTMLDivElement | null>(null);
  const guidesRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef<HTMLDivElement | null>(null);
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!exportOpen && !guidesOpen && !zoomOpen && !moreOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (exportOpen && !exportRef.current?.contains(target)) setExportOpen(false);
      if (guidesOpen && !guidesRef.current?.contains(target)) setGuidesOpen(false);
      if (zoomOpen && !zoomRef.current?.contains(target)) setZoomOpen(false);
      if (moreOpen && !moreRef.current?.contains(target)) setMoreOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        // Dismissing a menu must not also reach the editor's global Escape handler,
        // which clears the layer selection and resets the active tool.
        event.stopPropagation();
        setExportOpen(false);
        setGuidesOpen(false);
        setZoomOpen(false);
        setMoreOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [exportOpen, guidesOpen, zoomOpen, moreOpen]);

  const closeMenus = () => {
    setExportOpen(false);
    setGuidesOpen(false);
    setZoomOpen(false);
    setMoreOpen(false);
  };

  const runExport = (format: ExportFormat) => {
    closeMenus();
    onExport(format);
  };

  const dropdownItem = (
    label: string,
    icon: ReactNode,
    action: () => void,
    trailing?: ReactNode
  ) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        closeMenus();
        action();
      }}
      className="flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
    >
      <span className="text-(--text-muted)">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {trailing}
    </button>
  );

  /** Compact labelled row used by the small-screen command sheet. */
  const sheetItem = (
    label: string,
    icon: ReactNode,
    action: () => void,
    options?: { disabled?: boolean; trailing?: ReactNode }
  ) => (
    <button
      type="button"
      role="menuitem"
      disabled={options?.disabled}
      onClick={() => {
        closeMenus();
        action();
      }}
      className="flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary) disabled:opacity-35"
    >
      <span className="text-(--text-muted)">{icon}</span>
      <span className="flex-1 truncate">{label}</span>
      {options?.trailing}
    </button>
  );

  const sheetHeading = (title: string) => (
    <div className="px-2.5 pb-1 pt-2 text-xs font-medium uppercase tracking-[0.08em] text-(--text-muted)">
      {title}
    </div>
  );

  const zoomPercent = Math.round(zoom * 100);
  const guideLabel = GUIDES.find((guide) => guide.id === printGuide)?.label ?? "None";

  return (
    <header className="relative z-40 flex h-14 shrink-0 items-center gap-2 border-b border-(--border-subtle) bg-(--bg-panel) px-3">
      {/* Always in the tree, even at widths where the project block is hidden. */}
      <span className="sr-only" role="status" aria-live="polite">
        {SAVE_STATUS_LABELS[saveStatus]}
      </span>
      <div className="flex min-w-0 shrink items-center gap-2.5">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-(--accent) text-xs font-medium text-white">
          M
        </div>
        <div className="hidden min-w-0 max-w-45 lg:block">
          <div className="truncate text-xs font-medium leading-4">Ai Magic Grab</div>
          <div className="flex items-center gap-1.5 text-xs leading-4 text-(--text-muted)">
            <span className="truncate">{projectName}</span>
            <span
              aria-hidden="true"
              className={`inline-flex shrink-0 items-center gap-1 ${
                saveStatus === "unsaved" ? "text-(--danger)" : ""
              }`}
            >
              <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                  saveStatus === "saved"
                    ? "bg-(--success)"
                    : saveStatus === "saving"
                      ? "bg-(--warning)"
                      : "bg-(--danger)"
                }`}
              />
              {SAVE_STATUS_LABELS[saveStatus]}
            </span>
          </div>
        </div>
      </div>

      {/*
        The command bar. Order is by how often each command is used, so the
        highest-traffic commands sit closest to the left edge where the eye
        starts: history first, then the file and view commands, then the
        assistive and settings commands.
      */}
      <div className="hidden min-w-0 flex-1 items-center gap-0.5 lg:flex">
        {/* Undo sits left of Redo, matching every desktop editor and the
            Ctrl+Z / Ctrl+Shift+Z pair the tooltips advertise. */}
        <Tip label="Undo (Ctrl+Z)">
          <button type="button" className={iconButton} disabled={!canUndo} onClick={onUndo} aria-label="Undo">
            <Undo2 className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label="Redo (Ctrl+Shift+Z)">
          <button type="button" className={iconButton} disabled={!canRedo} onClick={onRedo} aria-label="Redo">
            <Redo2 className="h-4 w-4" />
          </button>
        </Tip>

        <span className="mx-1 h-5 w-px bg-(--border-subtle)" aria-hidden="true" />

        <Tip label="New project">
          <button type="button" className={iconButton} onClick={onNewProject} aria-label="New project">
            <FilePlus2 className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label={showRulers ? "Hide rulers (Ctrl+R)" : "Show rulers (Ctrl+R)"}>
          <button
            type="button"
            className={showRulers ? iconButtonActive : iconButton}
            onClick={onToggleRulers}
            aria-label={showRulers ? "Hide rulers" : "Show rulers"}
            aria-pressed={showRulers}
          >
            <Ruler className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label={showOriginal ? "Hide original image" : "Compare original image"}>
          <button
            type="button"
            className={showOriginal ? iconButtonActive : iconButton}
            onClick={onToggleOriginal}
            aria-label={showOriginal ? "Hide original image" : "Compare original image"}
            aria-pressed={showOriginal}
          >
            <Eye className="h-4 w-4" />
          </button>
        </Tip>

        <div className="relative" ref={guidesRef}>
          <Tip label={`Guides — ${guideLabel}`}>
            <button
              type="button"
              className={iconButtonMenu}
              onClick={() => {
                setGuidesOpen((value) => !value);
                setZoomOpen(false);
                setExportOpen(false);
                setMoreOpen(false);
              }}
              aria-label={`Guides, currently ${guideLabel}`}
              aria-haspopup="menu"
              aria-expanded={guidesOpen}
            >
              <Grid2X2 className="h-4 w-4" />
            </button>
          </Tip>
          {guidesOpen ? (
            <div
              role="menu"
              aria-label="Canvas guides"
              className="absolute left-0 top-10 z-50 w-60 rounded-xl border border-(--border-subtle) bg-(--bg-panel) p-1.5 shadow-(--shadow-e3)"
            >
              <div className="px-2.5 pb-1 pt-1.5 text-xs font-medium uppercase tracking-[0.08em] text-(--text-muted)">
                Guides
              </div>
              <div className="grid grid-cols-2 gap-0.5 px-1">
                {GUIDES.map((guide) => (
                  <button
                    key={guide.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={printGuide === guide.id}
                    onClick={() => {
                      onPrintGuideChange(guide.id);
                      setGuidesOpen(false);
                    }}
                    className={`flex h-7 items-center justify-between rounded-md px-2 text-xs ${
                      printGuide === guide.id
                        ? "bg-(--bg-elevated) text-(--text-primary)"
                        : "text-(--text-muted) hover:text-(--text-primary)"
                    }`}
                  >
                    {guide.label}
                    {printGuide === guide.id ? <Check className="h-4 w-4" /> : null}
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <Tip label="Batch extraction">
          <button type="button" className={iconButton} onClick={onOpenBatch} aria-label="Batch extraction">
            <Images className="h-4 w-4" />
          </button>
        </Tip>
        <Tip
          label={
            preflightIssueCount > 0
              ? `Pre-flight check — ${preflightIssueCount} issue${preflightIssueCount === 1 ? "" : "s"}`
              : "Pre-flight check"
          }
        >
          <button type="button" className={iconButton} onClick={onOpenPreflight} aria-label="Pre-flight check">
            <ShieldCheck className="h-4 w-4" />
            {preflightIssueCount > 0 ? (
              <span
                aria-hidden="true"
                className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-(--warning)"
              />
            ) : null}
          </button>
        </Tip>
        <Tip label="Command palette (Ctrl+K)">
          <button type="button" className={iconButton} onClick={onOpenCommands} aria-label="Command palette">
            <Command className="h-4 w-4" />
          </button>
        </Tip>

        <span className="mx-1 h-5 w-px bg-(--border-subtle)" aria-hidden="true" />

        <Tip label="AI assistant">
          <button type="button" className={iconButton} onClick={onOpenAI} aria-label="AI assistant">
            <Bot className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label="MCP servers">
          <button type="button" className={iconButton} onClick={onOpenMCP} aria-label="MCP servers">
            <Plug className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label="Preferences">
          <button type="button" className={iconButton} onClick={onOpenPreferences} aria-label="Preferences">
            <Settings className="h-4 w-4" />
          </button>
        </Tip>
        {/* Plugins sit with the other assistive commands, immediately before help. */}
        <Tip label="Color Wheel plugin">
          <button type="button" className={iconButton} onClick={onOpenColorWheel} aria-label="Color Wheel plugin">
            <Palette className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label="Shortcuts &amp; help (?)">
          <button type="button" className={iconButton} onClick={onOpenHelp} aria-label="Shortcuts and help">
            <HelpCircle className="h-4 w-4" />
          </button>
        </Tip>
      </div>

      <div className="ml-auto flex items-center gap-1.5">
        {/*
          Below lg the command bar above is hidden to protect the workspace.
          This sheet is its overflow: every command stays reachable with a
          visible label on tablets and phones, where no keyboard shortcut or
          hover tooltip can stand in for the missing bar.
        */}
        <div className="relative lg:hidden" ref={moreRef}>
          <button
            type="button"
            onClick={() => {
              setMoreOpen((value) => !value);
              setGuidesOpen(false);
              setZoomOpen(false);
              setExportOpen(false);
            }}
            className={iconButton}
            aria-label="More commands"
            aria-haspopup="menu"
            aria-expanded={moreOpen}
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
          {moreOpen ? (
            <div
              role="menu"
              aria-label="All commands"
              className="amg-panel-scroll fixed right-3 top-16 z-50 max-h-[calc(100dvh-5rem)] w-72 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-(--border-subtle) bg-(--bg-panel) p-1.5 shadow-(--shadow-e3)"
            >
              {sheetHeading("History")}
              {sheetItem("Undo", <Undo2 className="h-4 w-4" />, onUndo, {
                disabled: !canUndo,
                trailing: <span className="text-(--text-muted)">Ctrl+Z</span>,
              })}
              {sheetItem("Redo", <Redo2 className="h-4 w-4" />, onRedo, {
                disabled: !canRedo,
                trailing: <span className="text-(--text-muted)">Ctrl+Shift+Z</span>,
              })}

              {sheetHeading("Document & view")}
              {sheetItem("New project", <FilePlus2 className="h-4 w-4" />, onNewProject)}
              {sheetItem(showRulers ? "Hide rulers" : "Show rulers", <Ruler className="h-4 w-4" />, onToggleRulers, {
                trailing: showRulers ? <Check className="h-4 w-4 text-(--accent-text)" /> : undefined,
              })}
              {sheetItem(showOriginal ? "Hide original image" : "Compare original image", <Eye className="h-4 w-4" />, onToggleOriginal, {
                trailing: showOriginal ? <Check className="h-4 w-4 text-(--accent-text)" /> : undefined,
              })}
              {sheetItem("Zoom in", <ZoomIn className="h-4 w-4" />, () => onZoomChange(Math.min(4, zoom + 0.15)), {
                trailing: <span className="text-(--text-muted)">+</span>,
              })}
              {sheetItem("Zoom out", <ZoomOut className="h-4 w-4" />, () => onZoomChange(Math.max(0.25, zoom - 0.15)), {
                trailing: <span className="text-(--text-muted)">−</span>,
              })}
              {sheetItem("Reset view — 100%", <RotateCcw className="h-4 w-4" />, onFitView)}
              {sheetItem(isFullscreen ? "Exit full screen" : "Full screen", isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />, onToggleFullscreen, {
                trailing: isFullscreen ? <Check className="h-4 w-4 text-(--accent-text)" /> : undefined,
              })}
              {sheetItem("Save project archive", <FileJson className="h-4 w-4" />, onSaveArchive)}
              <div className="px-2.5 pb-1 pt-2 text-xs font-medium uppercase tracking-[0.08em] text-(--text-muted)">
                Guides — {guideLabel}
              </div>
              <div className="grid grid-cols-2 gap-0.5 px-1">
                {GUIDES.map((guide) => (
                  <button
                    key={guide.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={printGuide === guide.id}
                    onClick={() => {
                      closeMenus();
                      onPrintGuideChange(guide.id);
                    }}
                    className={`flex h-8 items-center justify-between rounded-md px-2 text-left text-xs ${
                      printGuide === guide.id
                        ? "bg-(--bg-elevated) text-(--text-primary)"
                        : "text-(--text-muted) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
                    }`}
                  >
                    <span className="truncate">{guide.label}</span>
                    {printGuide === guide.id ? <Check className="h-4 w-4 shrink-0" /> : null}
                  </button>
                ))}
              </div>

              {sheetHeading("Tools")}
              {sheetItem("Batch extraction", <Images className="h-4 w-4" />, onOpenBatch)}
              {sheetItem("Pre-flight check", <ShieldCheck className="h-4 w-4" />, onOpenPreflight, {
                trailing:
                  preflightIssueCount > 0 ? (
                    <span className="text-(--text-muted)">{preflightIssueCount}</span>
                  ) : undefined,
              })}
              {sheetItem("Command palette", <Command className="h-4 w-4" />, onOpenCommands, {
                trailing: <span className="text-(--text-muted)">Ctrl+K</span>,
              })}

              {sheetHeading("Application")}
              {sheetItem("AI assistant", <Bot className="h-4 w-4" />, onOpenAI)}
              {sheetItem("MCP servers", <Plug className="h-4 w-4" />, onOpenMCP)}
              {sheetItem("Preferences", <Settings className="h-4 w-4" />, onOpenPreferences)}
              {sheetItem("Color Wheel plugin", <Palette className="h-4 w-4" />, onOpenColorWheel)}
              {sheetItem("Shortcuts & help", <HelpCircle className="h-4 w-4" />, onOpenHelp)}
            </div>
          ) : null}
        </div>

        <button
          type="button"
          onClick={() => onToggleMobileDrawer("layers")}
          className={`${iconButton} lg:hidden`}
          aria-label="Toggle layers"
          aria-pressed={mobileDrawer === "layers"}
        >
          <Layers className="h-4 w-4" />
        </button>
        <button
          type="button"
          onClick={() => onToggleMobileDrawer("inspector")}
          className={`${iconButton} lg:hidden`}
          aria-label="Toggle properties"
          aria-pressed={mobileDrawer === "inspector"}
        >
          <Sliders className="h-4 w-4" />
        </button>

        {/* Compact zoom strip for widths where the full command bar does not fit. */}
        <div className="hidden items-center rounded-md border border-(--border-subtle) md:flex lg:hidden">
          <button
            type="button"
            className={iconButton}
            onClick={() => onZoomChange(Math.max(0.25, zoom - 0.15))}
            aria-label="Zoom out"
            title="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            className="h-8 min-w-11 px-1 font-mono text-xs text-(--text-secondary) hover:text-(--text-primary)"
            onClick={onFitView}
            title="Reset view"
            aria-label="Reset view"
          >
            {zoomPercent}%
          </button>
          <button
            type="button"
            className={iconButton}
            onClick={() => onZoomChange(Math.min(4, zoom + 0.15))}
            aria-label="Zoom in"
            title="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
        </div>

        <div className="relative hidden lg:block" ref={zoomRef}>
          <Tip label={`Zoom — ${zoomPercent}%`} align="end">
            <button
              type="button"
              className={iconButtonMenu}
              onClick={() => {
                setZoomOpen((value) => !value);
                setGuidesOpen(false);
                setExportOpen(false);
                setMoreOpen(false);
              }}
              aria-label={`Zoom, currently ${zoomPercent} percent`}
              aria-haspopup="menu"
              aria-expanded={zoomOpen}
            >
              <ZoomIn className="h-4 w-4" />
            </button>
          </Tip>
          {zoomOpen ? (
            <div
              role="menu"
              aria-label="Zoom"
              className="absolute right-0 top-10 z-50 w-44 rounded-xl border border-(--border-subtle) bg-(--bg-panel) p-1.5 shadow-(--shadow-e3)"
            >
              {dropdownItem(
                "Zoom in",
                <ZoomIn className="h-4 w-4" />,
                () => onZoomChange(Math.min(4, zoom + 0.15)),
                <span className="text-xs text-(--text-muted)">+</span>
              )}
              {dropdownItem(
                "Zoom out",
                <ZoomOut className="h-4 w-4" />,
                () => onZoomChange(Math.max(0.25, zoom - 0.15)),
                <span className="text-xs text-(--text-muted)">−</span>
              )}
              <div className="my-1 h-px bg-(--border-subtle)" />
              {ZOOM_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  role="menuitemradio"
                  aria-checked={Math.abs(zoom - preset) < 0.001}
                  onClick={() => {
                    onZoomChange(preset);
                    setZoomOpen(false);
                  }}
                  className={`flex min-h-8 w-full items-center justify-between rounded-md px-2.5 text-left text-xs ${
                    Math.abs(zoom - preset) < 0.001
                      ? "text-(--text-primary)"
                      : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
                  }`}
                >
                  <span>{Math.round(preset * 100)}%</span>
                  {Math.abs(zoom - preset) < 0.001 ? <Check className="h-4 w-4" /> : null}
                </button>
              ))}
            </div>
          ) : null}
        </div>

        {/* Below sm the bar only has room for the drawer toggles and Export;
            these three stay reachable through the desktop command bar. */}
        <Tip label="Reset view — 100% and centred" align="end" className="max-sm:hidden">
          <button type="button" className={iconButton} onClick={onFitView} aria-label="Reset view">
            <RotateCcw className="h-4 w-4" />
          </button>
        </Tip>
        <Tip label={isFullscreen ? "Exit full screen (F11)" : "Full screen (F11)"} align="end" className="max-sm:hidden">
          <button
            type="button"
            className={isFullscreen ? iconButtonActive : iconButton}
            onClick={onToggleFullscreen}
            aria-label={isFullscreen ? "Exit full screen" : "Enter full screen"}
            aria-pressed={isFullscreen}
          >
            {isFullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
        </Tip>
        <Tip label="Save project archive (Ctrl+S)" align="end" className="max-sm:hidden">
          <button type="button" className={iconButton} onClick={onSaveArchive} aria-label="Save project archive">
            <FileJson className="h-4 w-4" />
          </button>
        </Tip>

        <div className="relative flex" ref={exportRef}>
          {/* F08/F19: one rounded group keeps the segmented control intact and
              the short label prevents "Export PNG" wrapping at 375px. */}
          <div className="flex shrink-0 overflow-hidden rounded-lg">
            <button
              type="button"
              disabled={exportStatus === "exporting"}
              aria-busy={exportStatus === "exporting"}
              onClick={() => runExport(exportFormat)}
              className="inline-flex h-8 items-center gap-1.5 whitespace-nowrap bg-(--accent) px-3 text-xs font-medium text-white hover:bg-(--accent-hover) disabled:opacity-45"
            >
              <Download className="h-4 w-4" />
              <span className="hidden sm:inline">
                {exportStatus === "exporting" ? "Exporting…" : `Export ${EXPORT_LABELS[exportFormat]}`}
              </span>
              <span className="sm:hidden">{exportStatus === "exporting" ? "…" : "Export"}</span>
            </button>
            <button
              type="button"
              disabled={exportStatus === "exporting"} aria-busy={exportStatus === "exporting"}
              onClick={() => {
                setExportOpen((value) => !value);
                setGuidesOpen(false);
                setZoomOpen(false);
                setMoreOpen(false);
              }}
              aria-label="Choose export format"
              aria-haspopup="menu"
              aria-expanded={exportOpen}
              className="inline-flex h-8 w-8 items-center justify-center border-l border-white/20 bg-(--accent) text-white hover:bg-(--accent-hover) disabled:opacity-45"
            >
              <ChevronDown className="h-4 w-4" />
            </button>
          </div>
          {exportOpen ? (
            <div
              role="menu"
              aria-label="Export format"
              className="absolute right-0 top-10 z-50 w-48 rounded-xl border border-(--border-subtle) bg-(--bg-panel) p-1.5 shadow-(--shadow-e3)"
            >
              {(Object.keys(EXPORT_LABELS) as ExportFormat[]).map((format) => (
                <button
                  key={format}
                  type="button"
                  role="menuitemradio"
                  aria-checked={format === exportFormat}
                  onClick={() => runExport(format)}
                  className="flex min-h-8 w-full items-center justify-between rounded-md px-2.5 text-left text-xs text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
                >
                  {EXPORT_LABELS[format]}
                  {format === exportFormat ? <Check className="h-4 w-4" /> : null}
                </button>
              ))}
              <div className="my-1 h-px bg-(--border-subtle)" />
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setExportOpen(false);
                  onSaveArchive();
                }}
                className="flex min-h-8 w-full items-center gap-2 rounded-md px-2.5 text-left text-xs text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
              >
                <FileJson className="h-4 w-4" />
                Project archive
              </button>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
