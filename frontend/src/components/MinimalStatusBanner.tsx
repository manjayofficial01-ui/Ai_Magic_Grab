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
      <div role="alert" className="pointer-events-auto absolute left-1/2 top-3 z-30 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-2 rounded-lg border border-[var(--danger)]/40 bg-[var(--bg-panel)] px-3 py-2 text-xs shadow-[var(--shadow-e2)]">
        <AlertCircle className="h-3.5 w-3.5 shrink-0 text-[var(--danger)]" />
        <span className="truncate text-[var(--text-primary)]">{job.error}</span>
        {onDismissError ? (
          <button
            type="button"
            onClick={onDismissError}
            aria-label="Dismiss error"
            title="Dismiss"
            className="ml-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-3 w-3" />
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div role="status" aria-live="polite" className="pointer-events-auto absolute left-1/2 top-3 z-30 flex w-max max-w-[90%] -translate-x-1/2 items-center gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 text-xs shadow-[var(--shadow-e2)]">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-secondary)]" />
      <span className="max-w-64 truncate text-[var(--text-primary)]">{job.message || "Working…"}</span>
      <span className="font-mono text-[11px] text-[var(--text-muted)]">{job.progress}%</span>
      {onCancel ? (
        <button
          type="button"
          onClick={onCancel}
          disabled={cancelling}
          className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
        >
          {cancelling ? "Stopping" : "Stop"}
        </button>
      ) : null}
    </div>
  );
}
