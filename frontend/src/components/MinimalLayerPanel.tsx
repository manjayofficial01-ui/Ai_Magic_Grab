"use client";

import { useEffect, useRef, useState, type DragEvent, type MouseEvent, type ReactNode } from "react";
import {
  ArrowDown,
  ArrowUp,
  Eye,
  EyeOff,
  History,
  Image as ImageIcon,
  Lock,
  MoreHorizontal,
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
  "inline-flex h-7 w-7 items-center justify-center rounded text-(--text-muted) hover:bg-(--bg-elevated) hover:text-(--text-primary) disabled:opacity-25";

/**
 * Per-layer actions behind one overflow trigger.
 *
 * They used to float over the row on hover/focus: four 28px buttons (112px)
 * covered the layer name (117px) inside a 207px row, so hovering made the row's
 * centre activate "Send backward" instead of selecting, and on touch the
 * cluster was always live. A single in-flow trigger keeps the row's click
 * target and its label intact at every width and input type.
 */
function LayerActionsMenu({
  layerName,
  isTop,
  isBottom,
  locked,
  onMove,
  onToggleLock,
  onDelete,
}: {
  layerName: string;
  isTop: boolean;
  isBottom: boolean;
  locked: boolean;
  onMove: (direction: "up" | "down") => void;
  onToggleLock: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; right: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Anchor to the row's trailing edge so the menu stays inside the panel.
    const row = triggerRef.current?.closest("[role='listitem']")?.getBoundingClientRect() ?? rect;
    // The list scrolls, so the menu is fixed to the viewport and flips above
    // the trigger when there is not enough room below.
    const menuHeight = 150;
    const below = rect.bottom + 4;
    const top =
      below + menuHeight > window.innerHeight - 8
        ? Math.max(8, rect.top - menuHeight - 4)
        : below;
    setPos({ top, right: Math.max(8, window.innerWidth - row.right) });
    setOpen(true);
  };

  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']:not(:disabled)")?.focus();
    const onPointerDown = (event: globalThis.MouseEvent) => {
      const target = event.target as Node;
      if (menuRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onDismiss = () => setOpen(false);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onDismiss, true);
    window.addEventListener("resize", onDismiss);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onDismiss, true);
      window.removeEventListener("resize", onDismiss);
    };
  }, [open]);

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };

  const item = (
    label: string,
    icon: ReactNode,
    action: () => void,
    disabled = false,
    danger = false
  ) => (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={(event) => {
        event.stopPropagation();
        run(action);
      }}
      className={`flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs disabled:opacity-35 ${
        danger
          ? "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--danger)"
          : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
      }`}
    >
      <span className="text-(--text-muted)">{icon}</span>
      {label}
    </button>
  );

  return (
    <div className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        onClick={(event) => {
          event.stopPropagation();
          if (open) setOpen(false);
          else openMenu();
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowRight") {
            event.preventDefault();
            event.stopPropagation();
            if (!open) openMenu();
          }
        }}
        aria-label={`Actions for ${layerName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        title="Layer actions"
        className={iconButton}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && pos ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Actions for ${layerName}`}
          style={{ position: "fixed", top: pos.top, right: pos.right }}
          className="z-50 w-44 rounded-xl border border-(--border-subtle) bg-(--bg-panel) p-1.5 shadow-(--shadow-e3)"
          onClick={(event) => event.stopPropagation()}
        >
          {item(
            "Bring forward",
            <ArrowUp className="h-4 w-4" />,
            () => onMove("up"),
            isTop
          )}
          {item(
            "Send backward",
            <ArrowDown className="h-4 w-4" />,
            () => onMove("down"),
            isBottom
          )}
          {item(
            locked ? "Unlock" : "Lock",
            locked ? <Lock className="h-4 w-4" /> : <Unlock className="h-4 w-4" />,
            onToggleLock
          )}
          <div className="my-1 h-px bg-(--border-subtle)" />
          {item("Delete", <Trash2 className="h-4 w-4" />, onDelete, false, true)}
        </div>
      ) : null}
    </div>
  );
}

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
      className={`${collapsed ? "w-11 sm:w-11" : "w-full sm:w-56"} shrink-0 flex-col border-r border-(--border-subtle) bg-(--bg-panel) ${className}`}
    >
      <div aria-hidden="true" className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-(--border-strong) sm:hidden" />
      {collapsed ? (
        <div className="flex h-11 shrink-0 items-center justify-center border-b border-(--border-subtle)">
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Expand layers panel"
            aria-expanded={false}
            title="Show layers panel"
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      ) : null}
      {!collapsed ? (
        <>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-(--border-subtle) px-3">
        <span className="text-xs font-medium">Layers</span>
        <span className="font-mono text-xs text-(--text-muted)">{count}</span>
        <div className="ml-auto flex items-center gap-0.5">
          {selectedLayerIds.length > 1 ? (
            <>
              <button type="button" onClick={onClearSelection} title="Clear selection" className={iconButton}>
                <X className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onMerge}
                className="h-6 rounded bg-(--accent) px-2 text-xs font-medium text-white"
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
          <p className="px-2 py-6 text-center text-xs leading-5 text-(--text-muted)">
            No editable layers yet.
            <br />
            Grab an object or text to add one.
          </p>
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
                // Only the row itself selects. Key events from the action
                // buttons inside it must reach those buttons untouched.
                if (event.target !== event.currentTarget) return;
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  onSelect(id, { additive: event.metaKey || event.ctrlKey, range: event.shiftKey });
                }
              }}
              className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 ${
                selected
                  ? "border-(--accent) bg-(--bg-elevated)"
                  : "border-transparent bg-(--bg-canvas) hover:bg-(--bg-hover)"
              } ${draggedId === id ? "opacity-40" : ""}`}
            >
              <div className="checkerboard-bg flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-(--border-subtle)">
                {object ? (
                  <AssetThumb assetRef={object.imageUrl} className="max-h-full max-w-full object-contain" />
                ) : (
                  <Type className="h-4 w-4 text-(--text-secondary)" />
                )}
              </div>
              <div className="min-w-0 flex-1">
                <div className={`truncate text-xs ${selected ? "font-medium" : ""}`}>
                  {text ? text.text || text.name : layer.name}
                </div>
                <div className="truncate text-xs leading-4 text-(--text-muted)">
                  {text ? text.fontFamily : `${Math.round(layer.width)}×${Math.round(layer.height)}`}
                </div>
              </div>
              {/* Two in-flow controls at the row's trailing edge: the overflow
                  menu for object commands and the persistent visibility state.
                  Neither overlaps the name, so the whole label area stays a
                  clean selection target on hover, focus and touch. */}
              <LayerActionsMenu
                layerName={layer.name}
                isTop={isTop}
                isBottom={isBottom}
                locked={layer.locked}
                onMove={(direction) => onMove(id, direction)}
                onToggleLock={() => onToggleLock(id)}
                onDelete={() => onDelete(id)}
              />
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onToggleVisibility(id); }}
                title={layer.visible ? "Hide" : "Show"}
                aria-label={`${layer.visible ? "Hide" : "Show"} ${layer.name}`}
                className={`${iconButton} relative z-10 shrink-0 ${layer.visible ? "" : "text-(--text-primary)"}`}
              >
                {layer.visible ? <Eye className="h-4 w-4" /> : <EyeOff className="h-4 w-4" />}
              </button>
            </div>
          );
        })}

        <div
          role="listitem"
          aria-current={selectedLayerIds.includes("background") ? "true" : undefined}
          tabIndex={0}
          onClick={(event) => rowClick("background", event)}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelect("background", { additive: event.metaKey || event.ctrlKey, range: event.shiftKey });
            }
          }}
          className={`flex cursor-pointer items-center gap-2 rounded-md border px-2 py-1.5 ${
            selectedLayerIds.includes("background")
              ? "border-(--accent) bg-(--bg-elevated)"
              : "border-(--border-subtle) bg-(--bg-canvas)"
          }`}
        >
          <div className="flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded border border-(--border-subtle)">
            <AssetThumb
              assetRef={project.background.cleanPlateUrl || project.background.imageUrl}
              className="h-full w-full object-cover"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate text-xs">Background</div>
            <div className="flex items-center gap-1 text-xs leading-4 text-(--text-muted)">
              <ImageIcon className="h-2.5 w-2.5" /> Base
            </div>
          </div>
          <button
            type="button"
            onClick={(event) => { event.stopPropagation(); onToggleVisibility("background"); }}
            title={project.background.visible ? "Hide background" : "Show background"}
            aria-label={project.background.visible ? "Hide background" : "Show background"}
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
