"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Cloud, Eye, Layers, MonitorSmartphone, X } from "lucide-react";
import {
  applyUnflatten,
  discardUnflatten,
  getUnflattenCapabilities,
  stageUnflatten,
} from "@/lib/api";
import { trapDialogFocus } from "@/lib/dialogFocus";
import type {
  ProjectDocument,
  UnflattenCapabilities,
  UnflattenStageResponse,
} from "@/types/project";

interface UnflattenDialogProps {
  project: ProjectDocument;
  onClose: () => void;
  /** Called after the server commits the staged layers. One history entry is pushed. */
  onApplied: (project: ProjectDocument, stage: UnflattenStageResponse) => void;
}

type Mode = "text" | "design";

/**
 * Unflatten proof sheet: stage a preview, inspect what was found, then Apply.
 * Nothing changes in the project until Apply. Hosted design split needs an
 * explicit consent tick for each image and shows its cost first.
 */
export function UnflattenDialog({ project, onClose, onApplied }: UnflattenDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const requestRef = useRef(0);
  const stageRef = useRef<UnflattenStageResponse | null>(null);

  const [caps, setCaps] = useState<UnflattenCapabilities | null>(null);
  const [capsError, setCapsError] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("text");
  const [engineId, setEngineId] = useState("wavespeed_seedream");
  const [consent, setConsent] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [includeLiveText, setIncludeLiveText] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<UnflattenStageResponse | null>(null);
  const [showMask, setShowMask] = useState(false);
  const [applying, setApplying] = useState(false);

  const selectedEngine = caps?.engines.find((item) => item.id === engineId) ?? caps?.engines[0] ?? null;

  useEffect(() => {
    let alive = true;
    getUnflattenCapabilities()
      .then((next) => {
        if (!alive) return;
        setCaps(next);
        const firstAvailable = next.engines.find((item) => item.available);
        if (firstAvailable) setEngineId(firstAvailable.id);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setCapsError(err instanceof Error ? err.message : "Could not read Unflatten engines.");
      });
    return () => {
      alive = false;
    };
  }, []);

  const dropStaged = useCallback(() => {
    const current = stageRef.current;
    if (current) {
      stageRef.current = null;
      void discardUnflatten(project.id, current.stageId);
    }
  }, [project.id]);

  const handleClose = useCallback(() => {
    requestRef.current += 1;
    dropStaged();
    onClose();
  }, [dropStaged, onClose]);

  // Keep the latest handlers in refs. The listeners below must subscribe once:
  // re-running this effect on a parent render would steal focus to Close and
  // discard the staged preview that the proof sheet is still showing.
  const handleCloseRef = useRef(handleClose);
  handleCloseRef.current = handleClose;
  const closeBlockedRef = useRef(false);
  closeBlockedRef.current = busy || applying;

  useEffect(() => {
    closeRef.current?.focus();
    const releaseTrap = dialogRef.current ? trapDialogFocus(dialogRef.current) : undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !closeBlockedRef.current) handleCloseRef.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      releaseTrap?.();
    };
  }, []);

  // If the dialog unmounts while a staged preview is still open, discard it.
  useEffect(() => {
    return () => {
      const current = stageRef.current;
      if (current) {
        stageRef.current = null;
        void discardUnflatten(project.id, current.stageId);
      }
    };
  }, [project.id]);

  const canStageText = Boolean(caps?.textAvailable) && !busy;
  const canStageDesign =
    Boolean(selectedEngine?.available) && consent && !busy && !caps?.offlineEngine;
  const canStage = mode === "text" ? canStageText : canStageDesign;

  const handleStage = async () => {
    if (!canStage) return;
    const token = ++requestRef.current;
    setBusy(true);
    setError(null);
    dropStaged();
    setStage(null);
    setShowMask(false);
    try {
      const next = await stageUnflatten(project.id, {
        mode,
        engine: mode === "design" ? selectedEngine?.id : undefined,
        prompt: mode === "design" && prompt.trim() ? prompt.trim() : undefined,
        consent: mode === "design" ? consent : undefined,
        includeLiveText: mode === "design" ? includeLiveText : undefined,
        maxLayers: selectedEngine?.maxLayers ?? 6,
        dilationRadius: project.dilationRadius,
        inpaintMode: project.inpaintMode,
      });
      if (token !== requestRef.current) {
        // The dialog was closed while the run finished. Drop the late preview.
        void discardUnflatten(project.id, next.stageId);
        return;
      }
      stageRef.current = next;
      setStage(next);
    } catch (err: unknown) {
      if (token === requestRef.current) {
        setError(err instanceof Error ? err.message : "Unflatten failed. The project was not changed.");
      }
    } finally {
      if (token === requestRef.current) setBusy(false);
    }
  };

  const handleBack = () => {
    dropStaged();
    setStage(null);
    setError(null);
    setShowMask(false);
  };

  const handleApply = async () => {
    if (!stage || applying) return;
    setApplying(true);
    setError(null);
    try {
      const updated = await applyUnflatten(project.id, stage.stageId);
      const appliedStage = stage;
      stageRef.current = null;
      onApplied(updated, appliedStage);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Could not apply the preview.");
    } finally {
      setApplying(false);
    }
  };

  const textById = new Map((stage?.preview.texts ?? []).map((item) => [item.id, item]));
  const busyLabel = mode === "text" ? "Reading text and rebuilding the plate…" : "Splitting the design on the provider…";

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4"
      onMouseDown={() => {
        if (!busy && !applying) handleClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="unflatten-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0 flex-1">
            <h2 id="unflatten-title" className="text-base font-bold text-[var(--text-primary)]">
              Unflatten image
            </h2>
            <p className="mt-1 text-xs text-[var(--text-secondary)]">
              {stage
                ? "Proof sheet. Nothing changed in your project yet."
                : "Make a flat image editable. Preview first, then apply."}
            </p>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={handleClose}
            disabled={busy || applying}
            aria-label="Close Unflatten"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="amg-panel-scroll min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {error ? (
            <p role="alert" className="mb-3 rounded-md border border-[var(--danger)] bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--danger)]">
              {error}
            </p>
          ) : null}

          {!stage ? (
            <div className="space-y-4">
              {capsError ? (
                <p role="alert" className="text-xs text-[var(--danger)]">{capsError}</p>
              ) : null}
              {!caps && !capsError ? (
                <p className="text-xs text-[var(--text-muted)]">Checking engines…</p>
              ) : null}

              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-[var(--text-primary)]">Method</legend>
                <label className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${mode === "text" ? "border-[var(--accent)] bg-[var(--bg-panel)]" : "border-[var(--border-strong)]"}`}>
                  <input
                    type="radio"
                    name="unflatten-mode"
                    checked={mode === "text"}
                    onChange={() => setMode("text")}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <MonitorSmartphone className="h-4 w-4" /> Text to layers (local)
                      <span className="rounded border border-[var(--border-strong)] px-1 text-xs text-[var(--text-muted)]">No cost · stays on device</span>
                    </span>
                    <span className="mt-1 block text-xs text-[var(--text-secondary)]">
                      Reads real words with the bundled local OCR engine, creates editable text layers, and rebuilds the plate without the text. Original pixels are kept as a backup for each line.
                    </span>
                    {caps && !caps.textAvailable ? (
                      <span className="mt-1 block text-xs text-[var(--danger)]">{caps.textDetail}</span>
                    ) : null}
                  </span>
                </label>
                <label className={`flex cursor-pointer items-start gap-3 rounded-md border p-3 ${mode === "design" ? "border-[var(--accent)] bg-[var(--bg-panel)]" : "border-[var(--border-strong)]"}`}>
                  <input
                    type="radio"
                    name="unflatten-mode"
                    checked={mode === "design"}
                    onChange={() => setMode("design")}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 text-xs font-medium text-[var(--text-primary)]">
                      <Cloud className="h-4 w-4" /> Whole design split (hosted, opt-in)
                    </span>
                    <span className="mt-1 block text-xs text-[var(--text-secondary)]">
                      Sends this image to a hosted provider. You get raster element layers and a generated background. Filled areas are AI estimates, not recovered originals. Quality is not yet verified.
                    </span>
                  </span>
                </label>
              </fieldset>

              {mode === "design" && caps ? (
                <div className="space-y-3">
                  <div
                    role="note"
                    className="rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 py-2 text-xs leading-5 text-[var(--text-primary)]"
                  >
                    <span className="font-medium">Quality not yet verified.</span>{" "}
                    <span className="text-[var(--text-secondary)]">
                      This engine&apos;s output has not been measured on held-out designs. Treat the
                      layers as a starting point and check them before relying on them. The safety
                      steps below (consent, cost estimate, preview before Apply) are tested.
                    </span>
                  </div>
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-primary)]">Engine</span>
                    <select
                      value={selectedEngine?.id ?? ""}
                      onChange={(event) => setEngineId(event.target.value)}
                      className="mt-1 h-9 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                    >
                      {caps.engines.map((item) => (
                        <option key={item.id} value={item.id}>
                          {item.label} — {item.provider}{item.available ? "" : " (not configured)"}
                        </option>
                      ))}
                    </select>
                  </label>
                  {selectedEngine ? (
                    <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2 text-xs leading-5 text-[var(--text-secondary)]">
                      <p>{selectedEngine.detail}</p>
                      <p className="mt-1 text-[var(--text-muted)]">{selectedEngine.priceNote}</p>
                      <p className="mt-1 tabular-nums text-[var(--text-primary)]">
                        Estimated cost for this run: about USD {selectedEngine.estimatedUsd.toFixed(2)}
                      </p>
                    </div>
                  ) : null}
                  <label className="block">
                    <span className="text-xs font-medium text-[var(--text-primary)]">Prompt (optional)</span>
                    <input
                      type="text"
                      value={prompt}
                      maxLength={300}
                      onChange={(event) => setPrompt(event.target.value)}
                      placeholder="Example: split the poster headline, product and badge"
                      className="mt-1 h-9 w-full rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 text-xs text-[var(--text-primary)]"
                    />
                  </label>
                  <label className="flex items-start gap-2 text-xs text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={includeLiveText}
                      onChange={(event) => setIncludeLiveText(event.target.checked)}
                      className="mt-0.5"
                    />
                    <span>Also add live text layers from local OCR. Raster layers are kept too.</span>
                  </label>
                  <label className="flex items-start gap-2 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] p-3 text-xs text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={consent}
                      disabled={!selectedEngine?.available || caps.offlineEngine}
                      onChange={(event) => setConsent(event.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      I agree to send this image to {selectedEngine?.provider ?? "the provider"} for this run only. I understand the estimated cost and that each submit can be billed.
                    </span>
                  </label>
                  {caps.offlineEngine ? (
                    <p className="text-xs text-[var(--danger)]">
                      Offline engine is on. Hosted split is blocked until the backend sets OFFLINE_ENGINE=false.
                    </p>
                  ) : null}
                </div>
              ) : null}

              {mode === "text" ? (
                <p className="text-xs text-[var(--text-muted)]">
                  Existing text layers are replaced when you apply. Object layers stay. The new text layers are editable on the canvas.
                </p>
              ) : null}

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={busy}
                  className="inline-flex h-9 items-center rounded-md border border-[var(--border-strong)] px-3 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleStage()}
                  disabled={!canStage}
                  aria-busy={busy}
                  className="inline-flex h-9 items-center gap-1.5 rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-xs font-medium text-white hover:border-[var(--accent-hover)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Layers className="h-4 w-4" />
                  {busy ? "Building preview…" : "Create preview"}
                </button>
              </div>
              <p role="status" aria-live="polite" className="min-h-[1rem] text-right text-xs text-[var(--text-muted)]">
                {busy ? busyLabel : ""}
              </p>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded border border-[var(--border-strong)] bg-[var(--bg-panel)] px-2 py-0.5 font-medium text-[var(--text-primary)]">
                  {stage.engineLabel}
                </span>
                {stage.imageLeftDevice ? (
                  <span className="rounded border border-[var(--border-strong)] px-2 py-0.5 text-[var(--text-primary)]">
                    Image left this device
                  </span>
                ) : (
                  <span className="rounded border border-[var(--border-strong)] px-2 py-0.5 text-[var(--text-primary)]">
                    Stayed on this device
                  </span>
                )}
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {stage.metrics.layerCount} {stage.mode === "text" ? "text lines" : "element layers"}
                  {stage.metrics.textCount > 0 && stage.mode === "design" ? ` · ${stage.metrics.textCount} live text lines` : ""}
                  {" · "}{stage.metrics.durationSeconds.toFixed(1)} s
                </span>
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {stage.costEstimateUsd && stage.costEstimateUsd > 0
                    ? `~USD ${stage.costEstimateUsd.toFixed(2)}`
                    : "USD 0.00"}
                </span>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <figure className="min-w-0">
                  <figcaption className="mb-1 text-xs text-[var(--text-muted)]">Original</figcaption>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={project.originalImageUrl}
                    alt="Original image"
                    className="max-h-64 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] object-contain"
                  />
                </figure>
                <figure className="min-w-0">
                  <figcaption className="mb-1 text-xs text-[var(--text-muted)]">Rebuilt background (preview)</figcaption>
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={stage.preview.background.imageUrl}
                      alt="Staged rebuilt background"
                      className="max-h-64 w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] object-contain"
                    />
                    {showMask && stage.preview.background.combinedMaskUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={stage.preview.background.combinedMaskUrl}
                        alt="Rebuilt areas mask"
                        className="pointer-events-none absolute inset-0 h-full w-full object-contain opacity-60 mix-blend-multiply"
                      />
                    ) : null}
                  </div>
                </figure>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  aria-pressed={showMask}
                  disabled={!stage.preview.background.combinedMaskUrl}
                  onClick={() => setShowMask((value) => !value)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-strong)] px-2.5 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                >
                  <Eye className="h-4 w-4" />
                  {showMask ? "Hide rebuilt areas" : "Show rebuilt areas"}
                </button>
                <span className="text-xs text-[var(--text-muted)]">
                  Filled areas are rebuilt, not recovered.
                </span>
              </div>

              {stage.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-panel)] px-3 py-2 text-xs text-[var(--text-primary)]">
                  {stage.warnings.map((warning, index) => (
                    <li key={index}>{warning}</li>
                  ))}
                </ul>
              ) : null}

              <div>
                <h3 className="mb-1.5 text-xs font-medium text-[var(--text-primary)]">What will be added</h3>
                <ul className="space-y-1">
                  {stage.provenance.map((item) => {
                    const textLayer = textById.get(item.layerId);
                    return (
                      <li
                        key={`${item.kind}-${item.layerId}`}
                        className="flex items-start gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-3 py-2"
                      >
                        <span
                          className={`mt-0.5 shrink-0 rounded border border-[var(--border-strong)] px-1.5 py-0.5 text-xs ${
                            item.kind === "live_text"
                              ? "text-[var(--text-primary)]"
                              : "text-[var(--text-secondary)]"
                          }`}
                        >
                          {item.badge}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-[var(--text-primary)]">
                            {item.name}
                          </span>
                          {textLayer ? (
                            <span className="block truncate text-xs text-[var(--text-primary)]">
                              “{textLayer.text}” · OCR confidence {Math.round(textLayer.confidence * 100)}%
                            </span>
                          ) : null}
                          {item.note ? (
                            <span className="block text-xs text-[var(--text-muted)]">{item.note}</span>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>

              {stage.metrics.recompositeMae !== null ? (
                <p className="tabular-nums text-xs text-[var(--text-muted)]">
                  Recomposite check against the source: mean difference {stage.metrics.recompositeMae.toFixed(1)}/255, 99th percentile {stage.metrics.recompositeP99?.toFixed(1) ?? "–"}/255.
                </p>
              ) : null}
              <p className="text-xs text-[var(--text-muted)]">{stage.note} {stage.costNote}</p>

              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={applying}
                  className="inline-flex h-9 items-center rounded-md border border-[var(--border-strong)] px-3 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleBack}
                  disabled={applying}
                  className="inline-flex h-9 items-center rounded-md border border-[var(--border-strong)] px-3 text-xs text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] disabled:opacity-40"
                >
                  Back
                </button>
                <button
                  type="button"
                  onClick={() => void handleApply()}
                  disabled={applying}
                  aria-busy={applying}
                  className="inline-flex h-9 items-center rounded-md border border-[var(--accent)] bg-[var(--accent)] px-4 text-xs font-medium text-white hover:border-[var(--accent-hover)] hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {applying ? "Applying…" : "Apply to project"}
                </button>
              </div>
              <p className="text-right text-xs text-[var(--text-muted)]">
                Apply adds one step to history. Undo reverts it.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
