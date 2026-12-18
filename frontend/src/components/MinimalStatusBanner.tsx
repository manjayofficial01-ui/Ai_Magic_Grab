"use client";

import { useEffect } from "react";
import { AlertCircle, Loader2, X } from "lucide-react";
import type { JobProgressState } from "@/store/editorStore";

interface MinimalStatusBannerProps {
  job: JobProgressState;
  onCancel?: () => void;
  onDismissError?: () => void;
  cancelling?: boolean;
}

/** Errors should inform, not camp on the canvas forever. */
const ERROR_TIMEOUT_MS = 6000;

export function MinimalStatusBanner({
  job,
  onCancel,
  onDismissError,
  cancelling = false,
}: MinimalStatusBannerProps) {
  useEffect(() => {
    if (!job.error || !onDismissError) return;
    const timer = window.setTimeout(onDismissError, ERROR_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [job.error, onDismissError]);

  if (!job.active && !job.error) return null;

  if (job.error) {
    return (
      <div role="alert" className="pointer-events-auto absolute left-1/2 top-3 z-30 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg border border-(--danger)/40 bg-(--bg-panel) px-3 py-2 text-xs shadow-(--shadow-e2)">
        <AlertCircle className="h-4 w-4 shrink-0 text-(--danger)" />
        <span className="truncate text-(--text-primary)">{job.error}</span>
        {onDismissError ? (
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss error"
            title="Dismiss"
            className="ml-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-(--text-muted) hover:bg-(--bg-elevated) hover:text-(--text-primary)"
          >
            <X className="h-4 w-4" />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className="pointer-events-auto absolute left-1/2 top-3 z-30 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-3 rounded-lg border border-(--border-subtle) bg-(--bg-panel) px-3 py-2 text-xs shadow-(--shadow-e2)">
      <Loader2 className="h-4 w-4 animate-spin text-(--text-secondary)" />
      <span className="max-w-64 truncate text-(--text-primary)">{job.message || "Working…"}</span>
      <span className="font-mono text-xs text-(--text-muted)">{job.progress}%</span>
      {onCancel ? (
        <button
          type="button"
          onClick={onCancel}
          disabled={cancelling}
          className="text-xs text-(--text-secondary) hover:text-(--text-primary) disabled:opacity-40"
        >
          {cancelling ? "Stopping" : "Stop"}
        </button>
      ) : null}
    </div>
  );
}
