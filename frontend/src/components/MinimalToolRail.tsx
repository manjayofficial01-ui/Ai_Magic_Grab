"use client";

import { useEffect, useRef, useState } from "react";
import {
  BoxSelect,
  Circle,
  Crosshair,
  Eraser,
  Hand,
  History,
  ImagePlus,
  Lasso,
  Minus,
  MousePointer2,
  Move,
  Paintbrush,
  PenTool,
  Pipette,
  Shapes,
  Spline,
  Square,
  Star,
  TextCursorInput,
  Triangle,
  WandSparkles,
  CircleDot,
  Type,
  type LucideIcon,
} from "lucide-react";
import type { EditorTool, ToolMode } from "@/store/editorStore";

interface MinimalToolRailProps {
  toolMode: ToolMode;
  editorTool: EditorTool;
  onSelectCapture: (mode: ToolMode) => void;
  onSelectEditor: (tool: EditorTool) => void;
  onAddImage: (file: File) => void;
  disabled?: boolean;
  /** Focuses the inspector's Position panel (align / distribute / layer order). */
  onOpenPosition?: () => void;
  /** True while the Position panel is open, so the rail button shows it as active. */
  positionActive?: boolean;
  /** Opens the Photoshop-style edit-history panel. */
  onOpenHistory?: () => void;
}

type Handlers = {
  capture: (mode: ToolMode) => void;
  editor: (tool: EditorTool) => void;
};

type ToolMember = {
  id: string;
  /** The value that marks this member as the active tool. */
  activeId: string;
  label: string;
  icon: LucideIcon;
  select: (handlers: Handlers) => void;
};

type ToolGroup = {
  id: string;
  label: string;
  /** The name given to assistive technology; the display label alone reads oddly. */
  ariaLabel: string;
  icon: LucideIcon;
  members: ToolMember[];
};

/** The extraction tools, in the order they have always had. */
const CAPTURE: ToolMember[] = [
  { id: "select", activeId: "select", label: "Select", icon: MousePointer2, select: (h) => h.capture("select") },
  { id: "click_grab", activeId: "click_grab", label: "Grab object", icon: Crosshair, select: (h) => h.capture("click_grab") },
  { id: "box_grab", activeId: "box_grab", label: "Box grab", icon: BoxSelect, select: (h) => h.capture("box_grab") },
  { id: "brush_grab", activeId: "brush_grab", label: "Brush grab", icon: Paintbrush, select: (h) => h.capture("brush_grab") },
  { id: "free_lasso", activeId: "free_lasso", label: "Lasso", icon: Lasso, select: (h) => h.capture("free_lasso") },
  { id: "polygon_lasso", activeId: "polygon_lasso", label: "Polygon lasso", icon: PenTool, select: (h) => h.capture("polygon_lasso") },
  { id: "text_grab", activeId: "text_grab", label: "Grab text", icon: Type, select: (h) => h.capture("text_grab") },
  { id: "eraser_click", activeId: "eraser_click", label: "Erase", icon: Eraser, select: (h) => h.capture("eraser_click") },
  { id: "pan", activeId: "pan", label: "Pan", icon: Hand, select: (h) => h.capture("pan") },
];

/**
 * The creation tools, in the order the workspace uses them most.
 *
 * Shapes live in one grouped control — the way a desktop editor keeps the
 * rectangle, circle, triangle and star behind a single Shape button. The
 * polygon lasso sits directly under the Lasso tool, as its pen-drawn twin.
 */
const MAIN: (ToolMember | ToolGroup)[] = [
  { id: "editor-text", activeId: "editor-text", label: "Add text", icon: TextCursorInput, select: (h) => h.editor("text") },
  {
    id: "shape",
    label: "Shape",
    ariaLabel: "Shape tool",
    icon: Shapes,
    members: [
      { id: "editor-rectangle", activeId: "editor-rectangle", label: "Rectangle", icon: Square, select: (h) => h.editor("rectangle") },
      { id: "editor-ellipse", activeId: "editor-ellipse", label: "Circle", icon: Circle, select: (h) => h.editor("ellipse") },
      { id: "editor-triangle", activeId: "editor-triangle", label: "Triangle", icon: Triangle, select: (h) => h.editor("triangle") },
      { id: "editor-star", activeId: "editor-star", label: "Star", icon: Star, select: (h) => h.editor("star") },
    ],
  },
  { id: "add-image", activeId: "add-image", label: "Add image", icon: ImagePlus, select: () => {} },
  { id: "style-copy", activeId: "style_copy", label: "Style copy", icon: Pipette, select: (h) => h.capture("style_copy") },
  { id: "position", activeId: "position", label: "Position", icon: Move, select: () => {} },
  {
    id: "lasso-tools",
    label: "Lasso tools",
    ariaLabel: "Lasso tools",
    icon: Spline,
    members: [
      { id: "ai_select", activeId: "ai_select", label: "AI select", icon: WandSparkles, select: (h) => h.capture("ai_select") },
      { id: "hotspot_edit", activeId: "hotspot_edit", label: "Hotspots", icon: CircleDot, select: (h) => h.capture("hotspot_edit") },
    ],
  },
];

/** Tools that stand on their own rather than belonging to a group. */
const STANDALONE: ToolMember[] = [
  { id: "editor-line", activeId: "editor-line", label: "Line", icon: Minus, select: (h) => h.editor("line") },
];

function isGroup(item: ToolMember | ToolGroup): item is ToolGroup {
  return "members" in item;
}

/**
 * A grouped tool, handled the way a desktop editor handles one.
 *
 * A click applies the group's current tool; click-and-hold (or right-click)
 * opens the flyout that lists the whole family.
 */
function GroupTool({
  group,
  activeId,
  disabled,
  currentMemberId,
  onPick,
}: {
  group: ToolGroup;
  activeId: string;
  disabled: boolean;
  currentMemberId: string;
  onPick: (member: ToolMember) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const holdTimer = useRef<number | null>(null);
  const openedByHold = useRef(false);

  // Keyboard access: ArrowDown opens the family and lands on the first tool;
  // Escape closes it and returns focus to the trigger.
  useEffect(() => {
    if (!open) return;
    const first = menuRef.current?.querySelector<HTMLButtonElement>("[role='menuitem']");
    first?.focus();
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  // Photoshop keeps the last-used tool's own icon in the toolbar slot and marks
  // the slot with a corner triangle; the flyout behind the triangle holds the
  // rest of the family.
  const current = group.members.find((member) => member.id === currentMemberId) ?? group.members[0];
  const Icon = current.icon;

  const startHold = () => {
    openedByHold.current = false;
    holdTimer.current = window.setTimeout(() => {
      openedByHold.current = true;
      setOpen(true);
    }, 450);
  };

  const endHold = () => {
    if (holdTimer.current !== null) {
      window.clearTimeout(holdTimer.current);
      holdTimer.current = null;
    }
  };

  return (
    <div className="relative shrink-0" ref={wrapRef}>
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowRight") {
            event.preventDefault();
            setOpen(true);
          }
        }}
        onPointerDown={startHold}
        onPointerUp={endHold}
        onPointerLeave={endHold}
        onContextMenu={(event) => {
          event.preventDefault();
          setOpen(true);
        }}
        onClick={() => {
          if (openedByHold.current) {
            openedByHold.current = false;
            return;
          }
          onPick(current);
        }}
        title={`${group.label} — ${current.label}`}
        aria-label={`${group.ariaLabel}, currently ${current.label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-pressed={activeId !== ""}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg max-sm:h-11 max-sm:w-11 transition-colors disabled:opacity-35 ${
          activeId
            ? "bg-(--accent) text-white"
            : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
        }`}
      >
        <Icon className="h-4 w-4" />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute bottom-0.5 right-0.5 h-0 w-0 border-b-[5px] border-l-[5px] border-b-transparent border-l-current opacity-70"
        />
      </button>
      {open ? (
        <div
          ref={menuRef}
          role="menu"
          aria-label={group.label}
          className="absolute left-11 top-0 z-50 flex w-max flex-col gap-0.5 rounded-xl border border-(--border-subtle) bg-(--bg-panel) p-1.5 shadow-(--shadow-e3)"
        >
          {group.members.map((member) => {
            const MemberIcon = member.icon;
            const active = activeId === member.activeId;
            return (
              <button
                key={member.id}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false);
                  onPick(member);
                }}
                className={`flex h-8 items-center gap-2 rounded-md px-2 text-left text-xs ${
                  active
                    ? "bg-(--accent) text-white"
                    : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
                }`}
              >
                <MemberIcon className="h-4 w-4" />
                {member.label}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

export function MinimalToolRail({
  toolMode,
  editorTool,
  onSelectCapture,
  onSelectEditor,
  onAddImage,
  disabled = false,
  onOpenPosition,
  positionActive,
  onOpenHistory,
}: MinimalToolRailProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  /** The member each group is currently standing on. */
  const [groupMember, setGroupMember] = useState<Record<string, string>>({
    shape: "editor-rectangle",
    "lasso-tools": "ai_select",
  });

  const handlers: Handlers = { capture: onSelectCapture, editor: onSelectEditor };
  const activeId = editorTool !== "select" ? `editor-${editorTool}` : toolMode;

  const renderMember = (item: ToolMember) => {
    const Icon = item.icon;
    const active = activeId === item.activeId;
    return (
      <button
        key={item.id}
        type="button"
        disabled={disabled}
        onClick={() => item.select(handlers)}
        title={item.label}
        aria-label={item.label}
        aria-pressed={active}
        className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg max-sm:h-11 max-sm:w-11 transition-colors disabled:opacity-35 ${
          active
            ? "bg-(--accent) text-white"
            : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
        }`}
      >
        <Icon className="h-4 w-4" />
      </button>
    );
  };

  return (
    <nav
      aria-label="Tools"
      className="amg-rail-scroll z-30 flex w-12 shrink-0 flex-col items-center gap-0.5 overflow-x-hidden overflow-y-auto border-r border-(--border-subtle) bg-(--bg-panel) py-2"
    >
      {CAPTURE.map(renderMember)}

      <div className="my-1 h-px w-6 shrink-0 bg-(--border-subtle)" />

      {MAIN.map((item) =>
        isGroup(item) ? (
          <GroupTool
            key={item.id}
            group={item}
            activeId={item.members.some((member) => member.activeId === activeId) ? activeId : ""}
            disabled={disabled}
            currentMemberId={groupMember[item.id] ?? item.members[0].id}
            onPick={(member) => {
              setGroupMember((current) => ({ ...current, [item.id]: member.id }));
              member.select(handlers);
            }}
          />
        ) : item.id === "add-image" ? (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => fileInputRef.current?.click()}
            title={item.label}
            aria-label={item.label}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary) max-sm:h-11 max-sm:w-11"
          >
            <ImagePlus className="h-4 w-4" />
          </button>
        ) : item.id === "position" ? (
          <button
            key={item.id}
            type="button"
            disabled={disabled}
            onClick={() => onOpenPosition?.()}
            title={item.label}
            aria-label={item.label}
            aria-pressed={positionActive}
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg max-sm:h-11 max-sm:w-11 ${
              positionActive
                ? "bg-(--bg-active) text-(--text-primary)"
                : "text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
            }`}
          >
            <Move className="h-4 w-4" />
          </button>
        ) : (
          renderMember(item)
        )
      )}

      <div className="my-1 h-px w-6 shrink-0 bg-(--border-subtle)" />

      {STANDALONE.map(renderMember)}

      <div className="my-1 h-px w-6 shrink-0 bg-(--border-subtle)" />

      <button
        type="button"
        disabled={disabled}
        onClick={() => onOpenHistory?.()}
        title="Edit history"
        aria-label="Edit history"
        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-(--text-secondary) hover:bg-(--bg-elevated) hover:text-(--text-primary) disabled:opacity-35 max-sm:h-11 max-sm:w-11"
      >
        <History className="h-4 w-4" />
      </button>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) onAddImage(file);
          event.target.value = "";
        }}
      />
    </nav>
  );
}
