"use client";

import { useEffect } from "react";

/**
 * Route-level error boundary. Without one, a single render throw inside the editor
 * (a malformed layer, a failed warp mesh, a bad Konva node) unmounts the whole
 * tree and leaves a blank window — in the desktop build there is no server error
 * page to fall back to.
 */
export default function EditorErrorBoundary({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Keep the diagnosis in the console; the user sees a recoverable panel below.
    console.error("Ai Magic Grab editor error:", error);
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#f6f7f9] p-8">
      <div className="w-full max-w-md rounded-xl border border-[#e5e7eb] bg-white p-6 shadow-sm">
        <h1 className="text-lg font-bold text-[var(--text-primary)]">The editor hit an unexpected error</h1>
        <p className="mt-2 text-sm leading-relaxed text-[#4b5563]">
          Your project data is still in the browser — reloading the editor restores it. If the
          problem repeats, try exporting your project archive first.
        </p>
        {error.digest ? (
          <p className="mt-3 font-mono text-xs text-[#6b7280]">Reference: {error.digest}</p>
        ) : null}
        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={() => reset()}
            className="rounded-md bg-[var(--accent)] px-3 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
          >
            Try again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-md border border-[var(--border-strong)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
          >
            Reload editor
          </button>
        </div>
      </div>
    </div>
  );
}
