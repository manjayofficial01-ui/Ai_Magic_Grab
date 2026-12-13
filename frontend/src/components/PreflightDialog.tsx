"use client";

import { useEffect, useRef } from "react";
import { CheckCircle2, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { trapDialogFocus } from "@/lib/dialogFocus";
import type { PreflightIssue, PreflightReport } from "@/lib/preflight";

interface PreflightDialogProps {
  report: PreflightReport;
  onClose: () => void;
  onApplyFix: (issue: PreflightIssue) => void;
}

const STATUS_LABEL: Record<PreflightReport["status"], string> = {
  pass: "Ready",
  warn: "Needs review",
  fail: "Blocking issues",
};

export function PreflightDialog({ report, onClose, onApplyFix }: PreflightDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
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
  }, [onClose]);

  const failCount = report.issues.filter((issue) => issue.severity === "fail").length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      onMouseDown={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="preflight-title"
        aria-describedby="preflight-summary"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-start gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <ShieldCheck
            className={`mt-0.5 h-5 w-5 shrink-0 ${
              report.status === "fail"
                ? "text-[var(--danger)]"
                : report.status === "warn"
                  ? "text-[var(--warning)]"
                  : "text-[var(--success)]"
            }`}
          />
          <div className="min-w-0 flex-1">
            <h2 id="preflight-title" className="text-base font-semibold text-[var(--text-primary)]">
              Pre-flight Inspector
            </h2>
            <p id="preflight-summary" className="mt-1 text-xs text-[var(--text-secondary)]">
              Scanned the scene graph in {report.checkedAtMs} ms · {STATUS_LABEL[report.status]} ·{" "}
              {report.issues.length} issue{report.issues.length === 1 ? "" : "s"}
              {failCount > 0 ? ` (${failCount} blocking)` : ""}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close pre-flight inspector"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {report.issues.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--success)]/40 bg-[var(--success)]/8 px-3 py-3 text-xs text-[var(--text-primary)]">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--success)]" />
              Effective DPI, safe zones and text contrast all pass.
            </div>
          ) : (
            <ul className="space-y-2">
              {report.issues.map((issue) => (
                <li
                  key={issue.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-3"
                >
                  <div className="flex items-start gap-2">
                    <TriangleAlert
                      className={`mt-0.5 h-4 w-4 shrink-0 ${
                        issue.severity === "fail" ? "text-[var(--danger)]" : "text-[var(--warning)]"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {issue.check}
                        </span>
                        <span className="font-mono text-[10px] uppercase text-[var(--text-muted)]">
                          {issue.severity}
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {issue.message}
                      </p>
                      <button
                        type="button"
                        onClick={() => onApplyFix(issue)}
                        className="mt-2 min-h-7 rounded-md border border-[var(--accent-border)] bg-[var(--accent)]/10 px-2.5 text-[11px] font-semibold text-[var(--accent-text)] hover:bg-[var(--accent)]/20"
                      >
                        {issue.fixLabel}
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="border-t border-[var(--border-subtle)] px-5 py-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
          Automated checks estimate effective DPI from layer scale (not source pixels), flag the 24
          px safe zone, and check WCAG 2.2 AA contrast (4.5:1, or 3:1 for 24 px+ text) against
          light/dark baselines rather than sampled photo pixels. They do not replace a commercial
          print proof.
        </div>
      </div>
    </div>
  );
}
