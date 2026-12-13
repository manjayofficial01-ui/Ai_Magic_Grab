"use client";

import { useEffect, useRef } from "react";
import { HelpCircle, Keyboard, X } from "lucide-react";
import { trapDialogFocus } from "@/lib/dialogFocus";
import type { AppPreferences } from "@/lib/preferences";

interface HelpDialogProps {
  preferences: AppPreferences;
  onOpenPreferences: () => void;
  onClose: () => void;
}

export function HelpDialog({ preferences, onOpenPreferences, onClose }: HelpDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);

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

  const shortcutList = [
    { action: "Command Palette", keys: "Ctrl+K / Cmd+K" },
    { action: "Undo / Redo", keys: "Ctrl+Z / Ctrl+Shift+Z" },
    { action: "Copy / Cut / Paste Layers", keys: "Ctrl+C / Ctrl+X / Ctrl+V" },
    { action: "Duplicate Selected Layers", keys: "Ctrl+D" },
    { action: "Select All Layers", keys: "Ctrl+A" },
    { action: "Save Project Archive", keys: "Ctrl+S" },
    { action: "Zoom In / Out / Reset Fit", keys: "Ctrl+= / Ctrl+- / Ctrl+0" },
    { action: "Hold Space for Hand Tool", keys: "Spacebar" },
    { action: "Show / Hide Rulers", keys: "Ctrl+R / Cmd+R" },
    { action: "Nudge Selected Layer (Select mode)", keys: "Arrow keys (Shift = 10 px)" },
    { action: "Scale text with its frame — font size follows the resize", keys: "Hold Ctrl / Cmd while dragging a text-box handle" },
    { action: "Deselect and Return to Select Tool", keys: "Escape" },
    { action: "Delete Selected Layer", keys: "Delete / Backspace" },
    { action: "Help & Shortcuts", keys: "?" },
    { action: "Color Wheel plugin — pick, harmonise and apply colors", keys: "Top bar · palette icon" },
    {
      action: "Tool Shortcuts (V, G, B, W, L, P, A, O, T, E, H)",
      keys: preferences.singleKeyShortcutsEnabled
        ? Object.values(preferences.toolShortcuts)
            .map((k) => k.toUpperCase())
            .join(" · ")
        : "Disabled in Preferences",
    },
    { action: "Guides: drag out of a ruler onto the canvas · double-click a guide or drag it back to a ruler to remove", keys: "Mouse" },
    { action: "Tool palette: drag the grip to float it · double-click or drop near the top edge to re-dock", keys: "Mouse" },
  ];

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
        aria-labelledby="help-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <HelpCircle className="h-5 w-5 text-[var(--accent-text)]" />
            <h2 id="help-title" className="text-base font-semibold text-[var(--text-primary)]">
              Shortcuts &amp; Quick Guide
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close help dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          <div className="space-y-2">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Keyboard className="h-4 w-4 text-[var(--accent-text)]" />
              Keyboard Navigation
            </div>
            <div className="divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
              {shortcutList.map((row) => (
                <div key={row.action} className="flex items-center justify-between gap-3 px-3 py-2">
                  <span className="text-[var(--text-secondary)]">{row.action}</span>
                  <kbd className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]">
                    {row.keys}
                  </kbd>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-[var(--text-secondary)]">
            <div className="font-semibold text-[var(--text-primary)]">Workflow Tips</div>
            <p>• Use Click Grab + Shift-click to include parts, Alt-click to exclude, Enter to extract.</p>
            <p>• Double-click any text layer to edit inline; use Inspector X/Y/W/H for keyboard placement.</p>
            <p>• Projects autosave to IndexedDB; use Export → Save Project Archive (.layercraft.json) for portable backups.</p>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenPreferences();
            }}
            className="min-h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)]"
          >
            Customize Shortcuts
          </button>
          <button
            type="button"
            onClick={onClose}
            className="min-h-8 rounded-md bg-[var(--accent)] px-4 text-xs font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
