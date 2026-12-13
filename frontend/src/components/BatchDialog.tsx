"use client";

import { useEffect, useRef, useState, type DragEvent } from "react";
import { AlertCircle, CheckCircle2, FolderOpen, Images, Loader2, X } from "lucide-react";
import { getBatchStatus, startBatchExtract } from "@/lib/api";
import { trapDialogFocus } from "@/lib/dialogFocus";
import type { BatchStatusResponse, PipelineStage } from "@/types/project";

interface BatchDialogProps {
  onClose: () => void;
  onOpenProject: (projectId: string) => void;
}

const STAGE_LABEL: Record<PipelineStage, string> = {
  queued: "Queued",
  segmenting: "Segmenting",
  ocr: "Reading text",
  matching_fonts: "Matching fonts",
  inpainting: "Inpainting",
  ready: "Ready",
  error: "Failed",
};

export function BatchDialog({ onClose, onOpenProject }: BatchDialogProps) {
  const [files, setFiles] = useState<File[]>([]);
  const [batch, setBatch] = useState<BatchStatusResponse | null>(null);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    // Chromium/Electron folder picker: the attribute is not in the React typings.
    folderInputRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.focus();
    // Keep Tab inside the dialog and return focus to the toolbar on close.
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

  const batchId = batch?.batchId;
  const running = batch?.stage === "running";

  useEffect(() => {
    if (!batchId || !running) return;
    const timer = window.setInterval(() => {
      getBatchStatus(batchId)
        .then((next) => setBatch(next))
        .catch((err) =>
          setError(err instanceof Error ? err.message : "Could not read batch status.")
        );
    }, 900);
    return () => window.clearInterval(timer);
  }, [batchId, running]);

  const addFiles = (incoming: FileList | null) => {
    if (!incoming || incoming.length === 0) return;
    const accepted = Array.from(incoming).filter(
      (file) =>
        ["image/png", "image/jpeg", "image/webp"].includes(file.type) ||
        /\.(png|jpe?g|webp)$/i.test(file.name)
    );
    setFiles((current) => [...current, ...accepted].slice(0, 20));
    setError(null);
  };

  const start = async () => {
    if (files.length === 0) {
      setError("Add at least one image.");
      return;
    }
    setStarting(true);
    setError(null);
    try {
      setBatch(await startBatchExtract(files, { maxObjects: 6, detectText: true }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not start the batch.");
    } finally {
      setStarting(false);
    }
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragging(false);
    addFiles(event.dataTransfer.files);
  };

  const reset = () => {
    setBatch(null);
    setFiles([]);
    setError(null);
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
        aria-labelledby="batch-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-start gap-2.5">
            <Images className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-text)]" />
            <div>
              <h2 id="batch-title" className="text-base font-semibold text-[var(--text-primary)]">
                Batch extraction
              </h2>
              <p className="mt-1 text-xs text-[var(--text-secondary)]">
                Run object and text extraction on up to 20 images. A failed file does not stop
                the run.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close batch dialog"
            className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
          {!batch ? (
            <>
              <div
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={handleDrop}
                className={`rounded-xl border-2 border-dashed p-5 text-center transition-colors ${
                  dragging
                    ? "border-[var(--accent-border)] bg-[var(--bg-panel)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-panel)]"
                }`}
              >
                <p className="text-xs font-medium text-[var(--text-primary)]">
                  Drop images here, or choose files or a folder.
                </p>
                <p className="mt-1 text-xs text-[var(--text-secondary)]">
                  PNG, JPG, WebP · up to 20 files · 4096 px per side
                </p>
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                  >
                    Choose images
                  </button>
                  <button
                    type="button"
                    onClick={() => folderInputRef.current?.click()}
                    className="inline-flex min-h-9 items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                  >
                    <FolderOpen className="h-3.5 w-3.5" />
                    Choose folder
                  </button>
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  className="hidden"
                  onChange={(event) => {
                    addFiles(event.target.files);
                    event.target.value = "";
                  }}
                />
              </div>

              {files.length > 0 ? (
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-xs text-[var(--text-secondary)]">
                    <span>{files.length} image(s) ready</span>
                    <button
                      type="button"
                      onClick={() => setFiles([])}
                      className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    >
                      Clear
                    </button>
                  </div>
                  <ul className="space-y-1">
                    {files.map((file, index) => (
                      <li
                        key={`${file.name}-${index}`}
                        className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]"
                      >
                        <span className="truncate">{file.name}</span>
                        <span className="shrink-0 font-mono text-[11px] text-[var(--text-muted)]">
                          {(file.size / 1024 / 1024).toFixed(1)} MB
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </>
          ) : (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                <span>
                  {batch.completed} of {batch.total} finished
                </span>
                <span className="inline-flex items-center gap-1">
                  {running ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--accent-text)]" />
                      Running
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 text-[var(--success)]" />
                      Done
                    </>
                  )}
                </span>
              </div>
              <ul className="space-y-2">
                {batch.items.map((item, index) => {
                  const failed = item.stage === "error";
                  return (
                    <li
                      key={`${item.filename}-${index}`}
                      className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {item.filename}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium ${
                            failed
                              ? "bg-[var(--danger)]/15 text-[var(--danger)]"
                              : item.stage === "ready"
                                ? "bg-[var(--success)]/15 text-[var(--success)]"
                                : "bg-[var(--accent)]/15 text-[var(--accent-text)]"
                          }`}
                        >
                          {STAGE_LABEL[item.stage]}
                        </span>
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-panel)]">
                        <div
                          className={`h-full rounded-full ${
                            failed ? "bg-[var(--danger)]" : "bg-[var(--accent)]"
                          }`}
                          style={{ width: `${item.progress}%` }}
                        />
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 truncate text-[11px] text-[var(--text-secondary)]">
                          {failed
                            ? item.error
                            : item.stage === "ready"
                              ? `${item.objectCount} objects · ${item.textCount} text layers`
                              : item.message}
                        </span>
                        {item.stage === "ready" && item.projectId ? (
                          <button
                            type="button"
                            onClick={() => onOpenProject(item.projectId as string)}
                            className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)]"
                          >
                            Open
                          </button>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {error ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-md border border-[var(--danger)]/50 bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--text-primary)]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
              <span>{error}</span>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] px-5 py-3">
          {batch ? (
            <button
              type="button"
              onClick={reset}
              disabled={running}
              className="min-h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)] disabled:opacity-45"
            >
              New batch
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="min-h-9 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 text-xs font-medium text-[var(--text-primary)]"
          >
            Close
          </button>
          {!batch ? (
            <button
              type="button"
              onClick={() => void start()}
              disabled={starting || files.length === 0}
              className="min-h-9 rounded-md bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:opacity-45"
            >
              {starting ? "Starting..." : `Run batch (${files.length})`}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}
