"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Archive, ArchiveRestore, Download, Trash2, X } from "lucide-react";
import { trapDialogFocus } from "@/lib/dialogFocus";
import {
  deleteProjectFromDb,
  exportProjectArchive,
  listRecentProjects,
  loadProjectFromDb,
  setProjectArchived,
  type StoredProjectSummary,
} from "@/lib/projectStorage";

interface RecentProjectsDialogProps {
  onClose: () => void;
  onOpen: (id: string) => void;
  onChanged: () => void;
}

/**
 * Explicit project management. Nothing here is destructive without a second
 * confirmation, and archiving is reversible (audit S2).
 */
export function RecentProjectsDialog({ onClose, onOpen, onChanged }: RecentProjectsDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const [items, setItems] = useState<StoredProjectSummary[]>([]);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    listRecentProjects({ includeArchived: true })
      .then(setItems)
      .catch(() => setError("Could not read saved projects."));
  }, []);

  useEffect(() => {
    refresh();
    closeRef.current?.focus();
    const releaseTrap = dialogRef.current ? trapDialogFocus(dialogRef.current) : undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseTrap?.();
    };
  }, [onClose, refresh]);

  const act = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      refresh();
      onChanged();
    } catch {
      setError("That action failed. Your project files were not changed.");
    } finally {
      setBusy(false);
    }
  };

  const download = async (id: string) => {
    const project = await loadProjectFromDb(id);
    if (!project) throw new Error("Missing project");
    await exportProjectArchive(project);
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
        aria-labelledby="recent-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="recent-title" className="text-base font-bold text-[var(--text-primary)]">
              Saved projects
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {items.filter((item) => !item.archived).length} active ·{" "}
              {items.filter((item) => item.archived).length} archived. Nothing is deleted automatically.
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close saved projects"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="amg-panel-scroll min-h-0 flex-1 overflow-y-auto p-3">
          {error ? <p role="alert" className="px-2 pb-2 text-xs text-[var(--danger)]">{error}</p> : null}
          {items.length === 0 ? (
            <p className="px-2 py-8 text-center text-xs text-[var(--text-muted)]">
              No saved projects yet. Your work is stored locally as you edit.
            </p>
          ) : (
            <ul className="space-y-1.5">
              {items.map((item) => (
                <li
                  key={item.id}
                  className={`flex items-center gap-3 rounded-md border px-3 py-2 ${
                    item.archived
                      ? "border-[var(--border-subtle)] bg-[var(--bg-elevated)] opacity-70"
                      : "border-[var(--border-subtle)] bg-[var(--bg-panel)]"
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-medium text-[var(--text-primary)]">{item.name}</span>
                      {item.archived ? (
                        <span className="rounded border border-[var(--border-strong)] px-1 py-0.5 text-xs text-[var(--text-muted)]">
                          Archived
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate text-xs text-[var(--text-muted)]">
                      {item.width}×{item.height} · {item.layerCount} layers ·{" "}
                      {new Date(item.updatedAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {!item.archived ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => { onOpen(item.id); onClose(); }}
                        className="inline-flex h-8 rounded-md border border-[var(--border-strong)] px-2 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                      >
                        Open
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      title="Download .layercraft.json archive"
                      aria-label={`Download archive of ${item.name}`}
                      onClick={() => void act(() => download(item.id))}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                    >
                      <Download className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      title={item.archived ? "Restore" : "Archive"}
                      aria-label={`${item.archived ? "Restore" : "Archive"} ${item.name}`}
                      onClick={() => void act(() => setProjectArchived(item.id, !item.archived))}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
                    >
                      {item.archived ? <ArchiveRestore className="h-4 w-4" /> : <Archive className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      title={confirmDelete === item.id ? "Confirm permanent deletion" : "Delete permanently"}
                      aria-label={`Delete ${item.name}`}
                      onClick={() => {
                        if (confirmDelete !== item.id) { setConfirmDelete(item.id); return; }
                        setConfirmDelete(null);
                        void act(() => deleteProjectFromDb(item.id));
                      }}
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-md ${
                        confirmDelete === item.id
                          ? "bg-[var(--danger)] text-white"
                          : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--danger)]"
                      }`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
