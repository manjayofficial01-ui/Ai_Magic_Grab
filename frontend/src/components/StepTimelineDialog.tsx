"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, History, Play, RotateCcw, X } from "lucide-react";
import type { StepParamEdits } from "@/lib/api";
import { trapDialogFocus } from "@/lib/dialogFocus";
import type { ExtractionStep, InpaintMode } from "@/types/project";

interface StepTimelineDialogProps {
  steps: ExtractionStep[];
  busy: boolean;
  /** True when the hosted web edition has no AI backend attached. */
  disabled: boolean;
  onClose: () => void;
  onRestore: (step: ExtractionStep) => void;
  onRerun: (step: ExtractionStep, edits: StepParamEdits) => void;
}

const REPLAYABLE_TOOLS = new Set([
  "grab_object",
  "erase_object",
  "grab_text",
  "text_select",
  "auto_detect_objects",
  "remove_background",
  "extract_all",
  "re_inpaint",
]);

function asNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function paramSummary(step: ExtractionStep): string {
  const params = step.params;
  const bits: string[] = [];
  if (typeof params.prompt === "string" && params.prompt.trim()) bits.push(`“${params.prompt.trim()}”`);
  if (typeof params.maxObjects === "number") bits.push(`${params.maxObjects} objects`);
  if (typeof params.dilationRadius === "number") bits.push(`${params.dilationRadius}px edge`);
  if (typeof params.replacement === "string") bits.push(params.replacement);
  if (params.autoInpaint === false) bits.push("no inpaint");
  if (params.maskRef || params.maskAttached) bits.push("masked");
  return bits.length > 0 ? bits.join(" · ") : "No adjustable parameters";
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Unknown time" : date.toLocaleString();
}

/**
 * Typed AI history (audit U4). Each entry stores parameters and result IDs,
 * not a cloned document. Replay restores the step baseline before re-running,
 * so the result is deterministic without multiplying undo memory.
 */
export function StepTimelineDialog({
  steps,
  busy,
  disabled,
  onClose,
  onRestore,
  onRerun,
}: StepTimelineDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const ordered = useMemo(() => [...steps].reverse(), [steps]);
  const [selectedId, setSelectedId] = useState<string | null>(ordered[0]?.id ?? null);
  const [edits, setEdits] = useState<StepParamEdits>({});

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

  useEffect(() => {
    if (!ordered.some((step) => step.id === selectedId)) {
      setSelectedId(ordered[0]?.id ?? null);
    }
  }, [ordered, selectedId]);

  const selected = ordered.find((step) => step.id === selectedId) ?? ordered[0] ?? null;

  useEffect(() => {
    if (!selected) {
      setEdits({});
      return;
    }
    const params = selected.params;
    setEdits({
      dilationRadius: asNumber(params.dilationRadius, 10),
      inpaintMode: (asString(params.inpaintMode) || "telea") as InpaintMode,
      maxObjects: asNumber(params.maxObjects, 6),
      prompt: asString(params.prompt),
      replacement: asString(params.replacement) === "transparent" ? "transparent" : "white",
      autoInpaint: params.autoInpaint !== false,
    });
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const canReplay = selected ? REPLAYABLE_TOOLS.has(selected.tool) : false;

  const set = <K extends keyof StepParamEdits>(key: K, value: StepParamEdits[K]) => {
    setEdits((current) => ({ ...current, [key]: value }));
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
        aria-labelledby="step-timeline-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <History className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id="step-timeline-title" className="text-base font-bold text-[var(--text-primary)]">
              Extraction history
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {steps.length === 0
                ? "No AI steps recorded for this project yet."
                : `${steps.length} typed step${steps.length === 1 ? "" : "s"} · restore or replay without replaying the whole pipeline.`}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close extraction history"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {disabled ? (
          <div className="mx-5 mt-4 flex items-start gap-2 rounded-lg border border-[var(--warning)]/50 bg-[var(--warning)]/10 px-3 py-2 text-xs text-[var(--text-secondary)]">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--warning)]" />
            <span>
              This web edition has no AI backend attached. History is read-only until you connect one in Preferences.
            </span>
          </div>
        ) : null}

        <div className="grid min-h-0 flex-1 gap-0 overflow-hidden md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="min-h-0 overflow-y-auto border-b border-[var(--border-subtle)] p-3 md:border-b-0 md:border-r">
            {ordered.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-[var(--text-muted)]">
                Run an AI action such as Grab Text, Extract All or Rebuild Background. Its step appears here.
              </p>
            ) : null}
            <ol className="space-y-1.5" aria-label="AI extraction steps">
              {ordered.map((step, index) => {
                const active = step.id === selected?.id;
                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(step.id)}
                      aria-current={active ? "step" : undefined}
                      className={`w-full rounded-lg border px-3 py-2.5 text-left transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent)]/10"
                          : "border-[var(--border-subtle)] bg-[var(--bg-panel)] hover:bg-[var(--bg-elevated)]"
                      }`}
                    >
                      <div className="flex items-center gap-2">
                        <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--bg-elevated)] font-mono text-[10px] text-[var(--text-secondary)]">
                          {ordered.length - index}
                        </span>
                        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-[var(--text-primary)]">
                          {step.label}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">{step.tool}</span>
                      </div>
                      <p className="mt-1.5 truncate pl-7 text-[11px] text-[var(--text-secondary)]">
                        {paramSummary(step)}
                      </p>
                      <p className="mt-0.5 pl-7 text-[10px] text-[var(--text-muted)]">
                        {formatTime(step.createdAt)} · {step.resultLayerIds.length} layer
                        {step.resultLayerIds.length === 1 ? "" : "s"}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>

          <div className="min-h-0 overflow-y-auto p-4">
            {!selected ? (
              <p className="pt-8 text-center text-xs text-[var(--text-muted)]">Select a step to inspect it.</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <p className="text-sm font-semibold text-[var(--text-primary)]">{selected.label}</p>
                  <p className="mt-1 text-[11px] leading-5 text-[var(--text-muted)]">{selected.note}</p>
                </div>

                <dl className="grid grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-[var(--bg-panel)] px-3 py-2">
                    <dt className="text-[var(--text-muted)]">Result layers</dt>
                    <dd className="mt-0.5 font-mono text-[var(--text-primary)]">{selected.resultLayerIds.length}</dd>
                  </div>
                  <div className="rounded-lg bg-[var(--bg-panel)] px-3 py-2">
                    <dt className="text-[var(--text-muted)]">Result assets</dt>
                    <dd className="mt-0.5 font-mono text-[var(--text-primary)]">{selected.resultAssetRefs.length}</dd>
                  </div>
                </dl>

                <div className="space-y-2.5 rounded-lg border border-[var(--border-subtle)] p-3">
                  <p className="text-xs font-semibold text-[var(--text-primary)]">Replay parameters</p>
                  {typeof selected.params.prompt === "string" ? (
                    <label className="block text-[11px] text-[var(--text-secondary)]">
                      Prompt
                      <input
                        value={edits.prompt ?? ""}
                        onChange={(event) => set("prompt", event.target.value)}
                        className="mt-1 h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                      />
                    </label>
                  ) : null}
                  {selected.tool === "auto_detect_objects" || selected.tool === "extract_all" ? (
                    <label className="block text-[11px] text-[var(--text-secondary)]">
                      Maximum objects
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={edits.maxObjects ?? 6}
                        onChange={(event) => set("maxObjects", Math.max(1, Math.min(20, Number(event.target.value))))}
                        className="mt-1 h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                      />
                    </label>
                  ) : null}
                  {canReplay ? (
                    <>
                      <label className="block text-[11px] text-[var(--text-secondary)]">
                        Edge feather (px)
                        <input
                          type="number"
                          min={0}
                          max={64}
                          value={edits.dilationRadius ?? 10}
                          onChange={(event) => set("dilationRadius", Math.max(0, Math.min(64, Number(event.target.value))))}
                          className="mt-1 h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                        />
                      </label>
                      <label className="block text-[11px] text-[var(--text-secondary)]">
                        Inpaint mode
                        <select
                          value={edits.inpaintMode ?? "telea"}
                          onChange={(event) => set("inpaintMode", event.target.value as InpaintMode)}
                          className="mt-1 h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                        >
                          <option value="telea">Telea</option>
                          <option value="lama">LaMa</option>
                          <option value="flux_erase">Flux erase</option>
                          <option value="flux_fill">Flux fill</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-2 text-[11px] text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={edits.autoInpaint !== false}
                          onChange={(event) => set("autoInpaint", event.target.checked)}
                        />
                        Rebuild the background
                      </label>
                    </>
                  ) : null}
                  {selected.tool === "remove_background" ? (
                    <label className="block text-[11px] text-[var(--text-secondary)]">
                      Replacement
                      <select
                        value={edits.replacement ?? "white"}
                        onChange={(event) => set("replacement", event.target.value as "white" | "transparent")}
                        className="mt-1 h-8 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                      >
                        <option value="white">White</option>
                        <option value="transparent">Transparent</option>
                      </select>
                    </label>
                  ) : null}
                  {!canReplay ? (
                    <p className="text-[11px] leading-5 text-[var(--text-muted)]">
                      This recorded step can be restored, but it has no automatic replay handler yet.
                    </p>
                  ) : null}
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => onRestore(selected)}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RotateCcw className="h-4 w-4" />
                    Restore before this step
                  </button>
                  <button
                    type="button"
                    disabled={busy || disabled || !canReplay}
                    onClick={() => {
                      onRerun(selected, edits);
                      onClose();
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--accent)] bg-[var(--accent)] px-3 text-xs font-semibold text-white hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <Play className="h-4 w-4" />
                    Replay with these parameters
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
