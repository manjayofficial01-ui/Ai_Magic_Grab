"use client";

import { useState, type DragEvent, type MouseEvent } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  History,
  Image as ImageIcon,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Trash2,
  Type,
  Unlock,
  X,
} from "lucide-react";
import { useAssetUrl } from "@/lib/assetStore";
import type { ObjectLayer, ProjectDocument, TextLayer } from "@/types/project";

/** Resolves a document asset reference for a synchronous <img src>. */
function AssetThumb({ assetRef, className }: { assetRef: string; className?: string }) {
  const src = useAssetUrl(assetRef);
  // eslint-disable-next-line @next/next/no-img-element
  return src ? <img src={src} alt="" className={className} /> : null;
}

interface MinimalLayerPanelProps {
  project: ProjectDocument;
  selectedLayerId: string | null;
  selectedLayerIds: string[];
  onSelect: (id: string, modifiers?: { additive?: boolean; range?: boolean }) => void;
  onToggleVisibility: (id: string) => void;
  onToggleLock: (id: string) => void;
  onMove: (id: string, direction: "up" | "down") => void;
  onReorder: (order: string[]) => void;
  onDelete: (id: string) => void;
  onMerge: () => void;
  onClearSelection: () => void;
  onAddLayer?: () => void;
  /** Opens the typed AI step timeline (audit U4). */
  stepCount?: number;
  onOpenHistory?: () => void;
  className?: string;
  onCloseDrawer?: () => void;
  /** Shrinks the panel to a narrow rail that only holds the expand button. */
  collapsed?: boolean;
  onToggleCollapsed?: () => void;
}

const iconButton =
  "inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-25";

export function MinimalLayerPanel({
  project,
  selectedLayerId,
  selectedLayerIds,
  onSelect,
  onToggleVisibility,
  onToggleLock,
  onMove,
  onReorder,
  onDelete,
  onMerge,
  onClearSelection,
  onAddLayer,
  stepCount = 0,
  onOpenHistory,
  className = "",
  onCloseDrawer,
  collapsed = false,
  onToggleCollapsed,
}: MinimalLayerPanelProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const objectMap = new Map<string, ObjectLayer>(project.objects.map((item) => [item.id, item]));
  const textMap = new Map<string, TextLayer>(project.texts.map((item) => [item.id, item]));
  const ordered = [...project.layerOrder].reverse();
  const count = ordered.length + 1;

  const handleDrop = (event: DragEvent<HTMLDivElement>, index: number) => {
    event.preventDefault();
    const id = draggedId ?? event.dataTransfer.getData("text/plain");
    setDraggedId(null);
    const from = ordered.indexOf(id);
    if (from < 0 || from === index) return;
    const next = [...ordered];
    next.splice(from, 1);
    next.splice(index, 0, id);
    onReorder([...next].reverse());
  };

  const rowClick = (id: string, event: MouseEvent) => {
    onSelect(id, { additive: event.metaKey || event.ctrlKey, range: event.shiftKey });
  };

  return (
    <aside
      className={`${collapsed ? "w-11 sm:w-11" : "w-full sm:w-56"} shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--bg-panel)] ${className}`}
    >
      <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-[var(--border-strong)] sm:hidden" />
      {collapsed ? (
        <div className="flex h-11 shrink-0 items-center justify-center border-b border-[var(--border-subtle)]">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Expand layers panel"
            aria-expanded={false}
            title="Show layers panel"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      {!collapsed ? (
        <>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] px-3">
        <span className="text-xs font-medium">Layers</span>
        <span className="font-mono text-xs text-[var(--text-muted)]">{count}</span>
        <div className="ml-auto flex items-center gap-0.5">
          {selectedLayerIds.length > 1 ? (
            <>
              <button type="button" onClick={onClearSelection} title="Clear selection" className={iconButton}>
                <X className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onMerge}
                className="h-6 rounded bg-[var(--accent)] px-2 text-xs font-medium text-white"
              >
                Merge
              </button>
            </>
          ) : null}
          {onOpenHistory ? (
            <button
              type="button"
              onClick={onOpenHistory}
              title={`Extraction history${stepCount ? ` (${stepCount})` : ""}`}
              aria-label="Open extraction history"
              className={iconButton}
            >
              <History className="h-4 w-4" />
            </button>
          ) : null}
          {onAddLayer ? (
            <button type="button" onClick={onAddLayer} title="New layer" aria-label="New layer" className={iconButton}>
              <Plus className="h-4 w-4" />
            </button>
          ) : null}
          {onToggleCollapsed ? (
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="Shrink layers panel"
              aria-expanded={true}
              title="Hide layers panel"
              className={iconButton}
            >
              <PanelLeftClose className="h-4 w-4" />
            </button>
          ) : null}
          {onCloseDrawer ? (
            <button type="button" onClick={onCloseDrawer} aria-label="Close layers" className={`${iconButton} lg:hidden`}>
              <X className="h-4 w-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* A plain list, not a listbox: ARIA makes the descendants of an option
          presentational, which would hide the per-row actions from assistive
          technology and from the keyboard. */}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2" role="list" aria-label="Layers">
        {ordered.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-[var(--text-muted)]">No layers yet.</p>
        ) : null}

        {ordered.map((id, index) => {
          const object = objectMap.get(id);
          const text = textMap.get(id);
          const layer = object ?? text;
          if (!layer) return null;
          const selected = selectedLayerIds.includes(id);
          const isTop = index === 0;
          const isBottom = index === ordered.length - 1;
          return (
            <div
              key={id}
              role="listitem"
              aria-current={selected ? "true" : undefined}
              tabIndex={0}
              draggable
              onDragStart={(event) => {
                setDraggedId(id);
                event.dataTransfer.setData("text/plain", id);
              }}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => handleDrop(event, index)}
              onDragEnd={() => setDraggedId(null)}
              onClick={(event) => rowClick(id, event)}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(id, { additive: event.metaKey || event.ctrlKey, range: event.shiftKey });
                }
              }}
              className={`group flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 ${
                selected
                  ? "border-[var(--accent)] bg-[var(--bg-elevated)]"
                  : "border-transparent bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)]"
              } ${draggedId === id ? "opacity-40" : ""}`}
            >
              <div className="checkerboard-bg flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--border-subtle)]">
                {object ? (
                  <AssetThumb assetRef={object.imageUrl} className="max-h-full max-w-full object-contain" />
                ) : (
                  <Type className="h-4 w-4 text-[var(--text-secondary)]" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className={`truncate text-xs ${selected ? "font-medium" : ""}`}>
                  {text ? text.text || text.name : layer.name}
                </div>
                <div className="truncate text-xs leading-4 text-[var(--text-muted)]">
                  {text ? text.fontFamily : `${Math.round(layer.width)}×${Math.round(layer.height)}`}
                </div>
              </div>
              {/* Revealed on hover, on keyboard focus, and always on touch devices,
                  where there is no hover to reveal them. */}
              <div className="flex max-w-0 shrink-0 items-center overflow-hidden opacity-0 transition-all group-hover:max-w-32 group-hover:opacity-100 group-focus-within:max-w-32 group-focus-within:opacity-100 [@media(hover:none)]:max-w-32 [@media(hover:none)]:opacity-100">
                <button type="button" disabled={isTop} onClick={(e) => { e.stopPropagation(); onMove(id, "up"); }} title="Bring forward" aria-label={`Bring ${layer.name} forward`} className={iconButton}>
                  <ArrowUp className="h-4 w-4" />
                </button>
                <button type="button" disabled={isBottom} onClick={(e) => { e.stopPropagation(); onMove(id, "down"); }} title="Send backward" aria-label={`Send ${layer.name} backward`} className={iconButton}>
                  <ArrowDown className="h-4 w-4" />
                </button>
                <button type="button" onClick={(e) => { e.stopPropagation(); onToggleVisibility(id); }} title={layer.visible ? "Hide" : "Show"} aria-label={`${layer.visible ? "Hide" : "Show"} ${layer.name}`} className={iconButton}>
                  {layer.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
                </button>
                <button type="button" onClick={(e) => { e.stopPropagation(); onToggleLock(id); }} title={layer.locked ? "Unlock" : "Lock"} aria-label={`${layer.locked ? "Unlock" : "Lock"} ${layer.name}`} className={iconButton}>
                  {layer.locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />}
                </button>
                <button type="button" onClick={(e) => { e.stopPropagation(); onDelete(id); }} title="Delete" aria-label={`Delete ${layer.name}`} className={`${iconButton} hover:text-[var(--danger)]`}>
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            </div>
          );
        })}

        <div
          role="listitem"
          aria-current={selectedLayerIds.includes("background") ? "true" : undefined}
          tabIndex={0}
          onClick={(event) => rowClick("background", event)}
          className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 ${
            selectedLayerIds.includes("background")
              ? "border-[var(--accent)] bg-[var(--bg-elevated)]"
              : "border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
          }`}
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-[var(--border-subtle)]">
            <AssetThumb
              assetRef={project.background.cleanPlateUrl || project.background.imageUrl}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs">Background</div>
            <div className="flex items-center gap-1 text-xs leading-4 text-[var(--text-muted)]">
              <ImageIcon className="h-2.5 w-2.5" /> Base
            </div>
          </div>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onToggleVisibility("background"); }}
            title={project.background.visible ? "Hide background" : "Show background"}
            className={iconButton}
          >
            {project.background.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
          </button>
        </div>
      </div>
        </>
      ) : null}
    </aside>
  );
}
