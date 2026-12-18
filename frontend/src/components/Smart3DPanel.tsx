"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Box, Download, Eye, EyeOff, Play, RotateCcw } from "lucide-react";
import type {
  ObjectLayer,
  Smart3DConfidence,
  Smart3DLayerData,
  Smart3DLighting,
  Smart3DPartOverride,
} from "@/types/project";
import {
  DEFAULT_SMART3D_LIGHTING,
  getSmart3DRuntimeMetadata,
  getSmart3DTelemetry,
  renderSmart3D,
  renderSmart3DHiRes,
  renderSmart3DInteractive,
  type Smart3DTelemetry,
} from "@/lib/smart3d/engine";
import { cameraFromOrbit, orbitFromCamera } from "@/lib/smart3d/camera";
import { exportSmart3DModelBlob } from "@/lib/smart3d/export3d";
import { resolveJointValues } from "@/lib/smart3d/joints";
import { SAND3D_MATERIAL_LIST } from "@/lib/smart3d/materials";
import { PATTERN_KINDS } from "@/lib/smart3d/patterns";
import {
  SMART3D_CONTRACT_VERSION,
  SMART3D_MODELS,
  partConfidence,
} from "@/lib/smart3d/registry";
import {
  SAND3D_EXAMPLES,
  checkSand3DProgramPolicy,
  compileSand3DProgram,
} from "@/lib/smart3d/sand3dProgram";
import { displayConfidence, specColor, specNumber } from "@/lib/smart3d/types";
import { previewDepth } from "@/lib/api";
import {
  SILHOUETTE_MODEL_ID,
  hasAttemptedTexture,
  hasDepthTexture,
  hasSilhouetteTexture,
  loadCutoutImage,
  primeDepthTexture,
  primeSilhouetteTexture,
  sampleDepthEvidence,
  sampleSideProfileEvidence,
  type SilhouetteGeometrySource,
  type SilhouetteSpec,
} from "@/lib/smart3d/silhouette";

const CONFIDENCE_COLOR: Record<Smart3DConfidence, string> = {
  verified: "#16a34a",
  inferred: "#d97706",
  occluded: "#be123c",
};

const GENERATOR_LABEL: Record<"app-catalog" | "img2threejs" | "app-inferred", string> = {
  "app-catalog": "App catalog",
  img2threejs: "img2threejs",
  "app-inferred": "Derived from your object",
};

const CONFIDENCE_LABEL: Record<Smart3DConfidence, string> = {
  verified: "High confidence in the source evidence",
  inferred: "Inferred — check before relying on it",
  occluded: "Low confidence — the source does not support this geometry",
};

const GEOMETRY_LABEL: Record<SilhouetteGeometrySource, string> = {
  silhouette: "Cutout silhouette only",
  "silhouette+depth": "Cutout + local depth estimate",
  "silhouette+side": "Cutout + side view",
  "silhouette+depth+side": "Cutout + depth + side view",
};

const smallButton =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-(--border-strong) px-2 text-xs text-(--text-secondary) hover:border-(--accent) hover:text-(--text-primary) disabled:opacity-40";

function RangeRow({
  label,
  value,
  min,
  max,
  step,
  unit,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  const progress = Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100));
  return (
    <label className="block">
      <span className="mb-1 flex items-center justify-between text-[11px] text-(--text-muted)">
        <span>{label}</span>
        <span className="tabular-nums text-(--text-primary)">
          {Math.round(value * 100) / 100}
          {unit}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="ui-range w-full"
        style={{ "--range-fill": `${progress}%` } as CSSProperties}
        aria-label={label}
      />
    </label>
  );
}

/**
 * Inspector controls for a 3D Smart Layer.
 *
 * Interactive drags render via `renderSmart3DInteractive` (scene lease + live
 * canvas, zero PNG encoding) at 60fps; 160ms after interaction pauses, a
 * trailing freeze commits the crisp PNG `imageUrl` and releases GPU resources.
 */
export function Smart3DPanel({
  layer,
  projectId,
  projectSize,
  onChange,
}: {
  layer: ObjectLayer;
  projectId: string | null;
  projectSize: { width: number; height: number };
  onChange: (patch: Partial<ObjectLayer>) => void;
}) {
  const data = layer.smart3d;
  const def = data ? SMART3D_MODELS[data.modelId] : undefined;

  const pendingRef = useRef<Smart3DLayerData | null>(null);
  const frameRef = useRef<number | null>(null);
  const freezeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestCommittedRef = useRef<Smart3DLayerData | null>(null);
  const lastCommitTimeRef = useRef<number>(0);
  const rapidDragRef = useRef<boolean>(false);
  const sideInputRef = useRef<HTMLInputElement | null>(null);
  const [telemetry, setTelemetry] = useState<Smart3DTelemetry | null>(null);
  const [exporting, setExporting] = useState(false);
  const [evidenceBusy, setEvidenceBusy] = useState(false);
  const [evidenceMessage, setEvidenceMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(
    null
  );
  const [codeDraft, setCodeDraft] = useState<string>("");
  const [codeErrors, setCodeErrors] = useState<string[]>([]);

  useEffect(() => {
    if (def?.specCodeKey && data?.spec) {
      const code = data.spec[def.specCodeKey];
      if (typeof code === "string") setCodeDraft(code);
    }
  }, [layer.id, def?.specCodeKey, data?.spec]);

  const scheduleFreeze = useCallback(
    (snapshot: Smart3DLayerData) => {
      if (freezeTimerRef.current !== null) clearTimeout(freezeTimerRef.current);
      freezeTimerRef.current = setTimeout(() => {
        freezeTimerRef.current = null;
        const target = latestCommittedRef.current ?? snapshot;
        const url = renderSmart3D(target, layer.width, layer.height);
        if (url) {
          onChange({ smart3d: target, imageUrl: url });
        }
        setTelemetry(getSmart3DTelemetry());
      }, 80);
    },
    [layer.height, layer.width, onChange]
  );

  const flush = useCallback(() => {
    frameRef.current = null;
    const next = pendingRef.current;
    pendingRef.current = null;
    if (!next) return;
    latestCommittedRef.current = next;
    if (rapidDragRef.current) {
      renderSmart3DInteractive(next, layer.width, layer.height);
      onChange({ smart3d: next });
      setTelemetry(getSmart3DTelemetry());
      scheduleFreeze(next);
    } else {
      if (freezeTimerRef.current !== null) {
        clearTimeout(freezeTimerRef.current);
        freezeTimerRef.current = null;
      }
      const url = renderSmart3D(next, layer.width, layer.height);
      onChange({ smart3d: next, imageUrl: url ?? layer.imageUrl });
      setTelemetry(getSmart3DTelemetry());
    }
  }, [layer.height, layer.imageUrl, layer.width, onChange, scheduleFreeze]);

  const commit = useCallback(
    (next: Smart3DLayerData) => {
      const now = performance.now();
      rapidDragRef.current = now - lastCommitTimeRef.current < 220;
      lastCommitTimeRef.current = now;
      pendingRef.current = { ...next, revision: (data?.revision ?? 0) + 1 };
      if (frameRef.current === null) {
        frameRef.current = requestAnimationFrame(flush);
      }
    },
    [data?.revision, flush]
  );

  useEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      if (freezeTimerRef.current !== null) clearTimeout(freezeTimerRef.current);
    },
    []
  );

  useEffect(() => {
    setTelemetry(getSmart3DTelemetry());
  }, [data?.revision]);

  useEffect(() => {
    const url = typeof data?.spec?.textureUrl === "string" ? data.spec.textureUrl : null;
    if (!url || hasSilhouetteTexture(url) || hasAttemptedTexture(url)) return;
    let cancelled = false;
    void primeSilhouetteTexture(url).then((texture) => {
      if (cancelled || !texture || !data) return;
      onChange({ smart3d: { ...data, revision: (data.revision ?? 0) + 1 } });
    });
    return () => {
      cancelled = true;
    };
  }, [data, onChange]);

  useEffect(() => {
    const url = typeof data?.spec?.depthUrl === "string" ? data.spec.depthUrl : null;
    if (!url || hasDepthTexture(url)) return;
    let cancelled = false;
    void primeDepthTexture(url).then((texture) => {
      if (cancelled || !texture || !data) return;
      onChange({ smart3d: { ...data, revision: (data.revision ?? 0) + 1 } });
    });
    return () => {
      cancelled = true;
    };
  }, [data, onChange]);

  const runtimeMeta = useMemo(() => {
    if (!data) return { parts: [] as string[], joints: [], partCount: 0, triangleCount: 0, size: [0, 0, 0] as [number, number, number] };
    return getSmart3DRuntimeMetadata(data);
  }, [data]);

  if (!data || !def) return null;

  const activeParts = runtimeMeta.parts.length > 0 ? runtimeMeta.parts : def.parts;
  const activeJoints = runtimeMeta.joints;
  const resolvedJoints = resolveJointValues(activeJoints, data.jointValues);

  const lighting: Smart3DLighting = { ...DEFAULT_SMART3D_LIGHTING, ...(data.lighting ?? {}) };
  const orbit = orbitFromCamera(data.camera);
  const setOrbit = (patch: Partial<typeof orbit>) =>
    commit({ ...data, camera: cameraFromOrbit(data.camera, { ...orbit, ...patch }) });
  const setLighting = (patch: Partial<Smart3DLighting>) =>
    commit({ ...data, lighting: { ...lighting, ...patch } });

  const setPart = (id: string, patch: Smart3DPartOverride) =>
    commit({
      ...data,
      partOverrides: { ...data.partOverrides, [id]: { ...(data.partOverrides[id] ?? {}), ...patch } },
    });

  const selectPart = (id: string) =>
    commit({ ...data, selectedPartId: data.selectedPartId === id ? null : id });

  const specParams = def.specParams ?? [];
  const specColors = def.specColors ?? [];

  const setSpecNumber = (key: string, value: number, integer?: boolean) =>
    commit({ ...data, spec: { ...data.spec, [key]: integer ? Math.round(value) : value } });

  const setSpecColor = (key: string, value: string) =>
    commit({ ...data, spec: { ...data.spec, [key]: value } });

  const specNumberValue = (key: string, min: number, max: number): number => {
    const fallbackRaw = def.defaultSpec[key];
    const fallback =
      typeof fallbackRaw === "number" && Number.isFinite(fallbackRaw) ? fallbackRaw : min;
    return specNumber(data.spec, key, fallback, min, max);
  };

  const specColorValue = (key: string): string => {
    const fallbackRaw = def.defaultSpec[key];
    return specColor(data.spec, key, typeof fallbackRaw === "string" ? fallbackRaw : "#8b93a1");
  };

  const selectedPartId =
    data.selectedPartId && activeParts.includes(data.selectedPartId) ? data.selectedPartId : null;
  const selectedOverride: Smart3DPartOverride = selectedPartId
    ? (data.partOverrides[selectedPartId] ?? {})
    : {};

  const setPartMaterial = (patch: Smart3DPartOverride) => {
    if (!selectedPartId) return;
    setPart(selectedPartId, patch);
  };

  const clearPartMaterial = () => {
    if (!selectedPartId) return;
    const next: Record<string, Smart3DPartOverride> = { ...data.partOverrides };
    const ov: Smart3DPartOverride = { ...(next[selectedPartId] ?? {}) };
    delete ov.roughness;
    delete ov.metalness;
    delete ov.coat;
    delete ov.sheen;
    delete ov.materialPreset;
    delete ov.texturePattern;
    delete ov.manualOffset;
    next[selectedPartId] = ov;
    commit({ ...data, partOverrides: next });
  };

  const confidence = activeParts
    .map((id) => partConfidence(def, id, data.regionConfidence[id]))
    .reduce(
      (acc, level) => ({ ...acc, [level]: acc[level] + 1 }),
      { verified: 0, inferred: 0, occluded: 0 } as Record<Smart3DConfidence, number>
    );

  const exportHiRes = (scale: number) => {
    setExporting(true);
    try {
      const url = renderSmart3DHiRes(data, layer.width, layer.height, scale);
      if (!url) return;
      const link = document.createElement("a");
      link.href = url;
      link.download = `${def.id}-${layer.width * scale}x${layer.height * scale}.png`;
      link.click();
      setTelemetry(getSmart3DTelemetry());
    } finally {
      setExporting(false);
    }
  };

  const export3DFile = async (format: "glb" | "obj" | "stl" | "trace") => {
    setExporting(true);
    try {
      const out = await exportSmart3DModelBlob(data, format);
      if (!out) return;
      const url = URL.createObjectURL(out.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = out.filename;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } finally {
      setExporting(false);
    }
  };

  const runSand3DCode = (code: string, exampleKey?: string) => {
    const policy = checkSand3DProgramPolicy(code);
    if (!policy.ok) {
      setCodeErrors(policy.errors);
      return;
    }
    const compiled = compileSand3DProgram(code);
    if (compiled.errors.length > 0) {
      setCodeErrors(compiled.errors);
      return;
    }
    setCodeErrors([]);
    const nextSpec = {
      ...data.spec,
      code,
      ...(exampleKey ? { activeExample: exampleKey } : {}),
    };
    const next: Smart3DLayerData = {
      ...data,
      spec: nextSpec,
      jointValues: {},
      selectedPartId: null,
      revision: (data.revision ?? 0) + 1,
    };
    const url = renderSmart3D(next, layer.width, layer.height);
    onChange({ smart3d: next, imageUrl: url ?? layer.imageUrl });
    setTelemetry(getSmart3DTelemetry());
  };

  const commitEvidence = (
    specPatch: Record<string, unknown>,
    confidencePatch: Record<string, number>,
    geometrySource: SilhouetteGeometrySource,
    message: string
  ) => {
    const nextPartConfidence = { ...(data.partConfidence ?? {}), ...confidencePatch };
    const nextRegionConfidence = { ...(data.regionConfidence ?? {}) };
    for (const [partId, value] of Object.entries(confidencePatch)) {
      nextRegionConfidence[partId] = displayConfidence({
        confidence: value,
        geometrySource: partId === "front" ? "spec" : partId === "rim" ? "agent-inferred" : undefined,
      });
    }
    commit({
      ...data,
      spec: { ...data.spec, ...specPatch, geometrySource },
      partConfidence: nextPartConfidence,
      regionConfidence: nextRegionConfidence,
    });
    setEvidenceMessage({ kind: "ok", text: message });
  };

  const addDepthEvidence = async () => {
    if (!projectId) return;
    setEvidenceBusy(true);
    setEvidenceMessage(null);
    try {
      const depth = await previewDepth(projectId);
      const image = await loadCutoutImage(depth.depthUrl);
      const { profile } = sampleDepthEvidence({
        depthImage: image,
        spec: data.spec as unknown as SilhouetteSpec,
        objectBbox: layer.originalBbox,
        projectSize,
      });
      await primeDepthTexture(depth.depthUrl);
      const hasSide =
        Array.isArray(data.spec.sideProfile) && data.spec.sideProfile.length > 0;
      commitEvidence(
        {
          depthUrl: depth.depthUrl,
          depthProfile: profile,
          depthStrength: 0.6,
          depthNote: depth.note,
        },
        { front: 0.9, rim: 0.68, back: 0.3 },
        hasSide ? "silhouette+depth+side" : "silhouette+depth",
        "Depth estimate applied — relief and rim thickness now follow the local tonal preview."
      );
    } catch (error) {
      setEvidenceMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not estimate depth for this project.",
      });
    } finally {
      setEvidenceBusy(false);
    }
  };

  const applySideView = async (file: File) => {
    setEvidenceBusy(true);
    setEvidenceMessage(null);
    const url = URL.createObjectURL(file);
    try {
      const image = await loadCutoutImage(url);
      const profile = sampleSideProfileEvidence(
        image,
        data.spec.contour as Array<[number, number]>
      );
      if (profile.length === 0 || profile.every((value) => value === 0)) {
        throw new Error("The side view has no opaque silhouette to measure.");
      }
      const hasDepth =
        typeof data.spec.depthUrl === "string" &&
        Array.isArray(data.spec.depthProfile) &&
        data.spec.depthProfile.length > 0;
      commitEvidence(
        {
          sideProfile: profile,
          depthStrength: hasDepth ? Math.max(0.6, Number(data.spec.depthStrength) || 0) : 0.45,
        },
        { front: 0.9, rim: 0.72, back: 0.3 },
        hasDepth ? "silhouette+depth+side" : "silhouette+side",
        "Side view applied — rim thickness now follows its width by height."
      );
    } catch (error) {
      setEvidenceMessage({
        kind: "error",
        text: error instanceof Error ? error.message : "Could not read the side-view image.",
      });
    } finally {
      URL.revokeObjectURL(url);
      setEvidenceBusy(false);
    }
  };

  const geometrySource: SilhouetteGeometrySource =
    (data.spec.geometrySource as SilhouetteGeometrySource | undefined) ?? "silhouette";

  return (
    <section className="space-y-3">
      <div className="rounded-md border border-(--border-subtle) bg-(--bg-panel) px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-(--text-primary)">{def.label}</span>
          <span className="rounded border border-(--border-strong) px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-(--text-muted)">
            3D Smart Layer
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-4 text-(--text-muted)">
          Procedural Three.js model · rebuilt from its spec, rendered locally, no upload.
        </p>
        <p className="mt-1 text-[11px] leading-4 text-(--text-muted)">
          {confidence.verified} high confidence
          {confidence.inferred > 0 ? ` · ${confidence.inferred} inferred` : ""}
          {confidence.occluded > 0 ? ` · ${confidence.occluded} low confidence` : ""}
        </p>
        <p className="mt-1 text-[10px] leading-4 text-(--text-muted)">
          {GENERATOR_LABEL[def.provenance.generator]} · contract {def.provenance.contractVersion}
          {def.provenance.draft ? " · draft" : ""}
          {def.provenance.pass ? ` · pass ${def.provenance.pass}` : ""}
        </p>
        {runtimeMeta.partCount > 0 ? (
          <p className="mt-1 text-[10px] leading-4 text-(--text-muted)">
            Trace: {runtimeMeta.partCount} parts · {runtimeMeta.triangleCount.toLocaleString()} tris ·{" "}
            {runtimeMeta.size.map((n) => n.toFixed(2)).join("×")} units
          </p>
        ) : null}
        {def.provenance.note ? (
          <p className="mt-1 text-[10px] leading-4 text-(--text-muted)">{def.provenance.note}</p>
        ) : null}
        {def.unknowns.length > 0 ? (
          <ul className="mt-1 space-y-0.5 text-[10px] leading-4 text-(--text-muted)">
            {def.unknowns.map((unknown) => (
              <li key={unknown}>Unknown: {unknown}</li>
            ))}
          </ul>
        ) : null}
      </div>

      {def.specCodeKey ? (
        <div className="space-y-2 rounded-md border border-(--border-subtle) bg-(--bg-panel) px-2.5 py-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">
              Sand3D Program
            </p>
            <select
              aria-label="Sand3D example preset"
              value={String(data.spec.activeExample ?? "lamp")}
              onChange={(event) => {
                const key = event.target.value;
                const ex = SAND3D_EXAMPLES[key];
                if (!ex) return;
                setCodeDraft(ex.code);
                runSand3DCode(ex.code, key);
              }}
              className="rounded border border-(--border-strong) bg-(--bg-surface) px-1.5 py-0.5 text-[11px] text-(--text-primary)"
            >
              {Object.entries(SAND3D_EXAMPLES).map(([key, item]) => (
                <option key={key} value={key}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <textarea
            aria-label="Sand3D Python source"
            value={codeDraft}
            onChange={(event) => setCodeDraft(event.target.value)}
            rows={8}
            spellCheck={false}
            className="w-full rounded border border-(--border-strong) bg-(--bg-surface) p-2 font-mono text-[10px] leading-4 text-(--text-primary)"
          />
          <button
            type="button"
            className={`${smallButton} w-full`}
            onClick={() => runSand3DCode(codeDraft)}
          >
            <Play className="h-3.5 w-3.5" /> Run Sand3D Program
          </button>
          {codeErrors.length > 0 ? (
            <ul role="alert" className="space-y-0.5 text-[10px] leading-4 text-(--danger)">
              {codeErrors.slice(0, 4).map((err) => (
                <li key={err}>{err}</li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {data.modelId === SILHOUETTE_MODEL_ID ? (
        <div className="space-y-2 rounded-md border border-(--border-subtle) bg-(--bg-panel) px-2.5 py-2">
          <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">
            Geometry evidence
          </p>
          <p className="text-[10px] leading-4 text-(--text-muted)">
            {GEOMETRY_LABEL[geometrySource]}. Depth and side evidence change relief and rim
            thickness; they are estimates, not measured 3D scans. Hidden surfaces remain inferred.
          </p>
          {data.spec.depthNote && typeof data.spec.depthNote === "string" ? (
            <p className="text-[10px] leading-4 text-(--text-muted)">{data.spec.depthNote}</p>
          ) : null}
          <div className="flex gap-1.5">
            <button
              type="button"
              className={`${smallButton} flex-1`}
              disabled={evidenceBusy || !projectId}
              onClick={() => void addDepthEvidence()}
              aria-label="Add local depth estimate"
            >
              Depth estimate
            </button>
            <input
              ref={sideInputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void applySideView(file);
                event.target.value = "";
              }}
            />
            <button
              type="button"
              className={`${smallButton} flex-1`}
              disabled={evidenceBusy}
              onClick={() => sideInputRef.current?.click()}
              aria-label="Use side-view image"
            >
              Side view
            </button>
          </div>
          {geometrySource !== "silhouette" ? (
            <RangeRow
              label="Depth strength"
              value={Number(data.spec.depthStrength) || 0}
              min={0}
              max={1}
              step={0.05}
              onChange={(value) => commit({ ...data, spec: { ...data.spec, depthStrength: value } })}
            />
          ) : null}
          {evidenceMessage ? (
            <p
              role={evidenceMessage.kind === "error" ? "alert" : "status"}
              className={`text-[10px] leading-4 ${
                evidenceMessage.kind === "error" ? "text-(--danger)" : "text-(--success)"
              }`}
            >
              {evidenceMessage.text}
            </p>
          ) : null}
        </div>
      ) : null}

      {specParams.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">
            Shape
          </p>
          {specParams.map((param) => (
            <RangeRow
              key={param.key}
              label={param.label}
              value={specNumberValue(param.key, param.min, param.max)}
              min={param.min}
              max={param.max}
              step={param.step}
              onChange={(value) => setSpecNumber(param.key, value, param.integer)}
            />
          ))}
        </div>
      ) : null}

      {specColors.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">
            Colours
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1.5">
            {specColors.map((color) => (
              <label
                key={color.key}
                className="flex items-center gap-1.5 text-[11px] text-(--text-muted)"
              >
                <input
                  type="color"
                  aria-label={`${color.label} colour`}
                  value={specColorValue(color.key)}
                  onChange={(event) => setSpecColor(color.key, event.target.value)}
                  className="h-6 w-7 cursor-pointer rounded border border-(--border-strong) bg-transparent p-0"
                />
                {color.label}
              </label>
            ))}
          </div>
        </div>
      ) : null}

      {activeJoints.length > 0 ? (
        <div className="space-y-2">
          <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">
            Joints (pose)
          </p>
          {activeJoints.map((joint) => {
            if (joint.follows) {
              return (
                <p key={joint.name} className="text-[10px] leading-4 text-(--text-muted)">
                  {joint.name} follows {joint.follows} (×{joint.ratio ?? 1}):{" "}
                  {Math.round((resolvedJoints[joint.name] ?? 0) * 10) / 10}
                  {joint.kind === "prismatic" ? "" : "°"}
                </p>
              );
            }
            const min = joint.kind === "continuous" ? 0 : (joint.range?.[0] ?? -90);
            const max = joint.kind === "continuous" ? 360 : (joint.range?.[1] ?? 90);
            const step = joint.kind === "prismatic" ? 0.05 : 1;
            const unit = joint.kind === "prismatic" ? "" : "°";
            return (
              <RangeRow
                key={joint.name}
                label={joint.name.replace(/_/g, " ")}
                value={resolvedJoints[joint.name] ?? 0}
                min={min}
                max={max}
                step={step}
                unit={unit}
                onChange={(value) =>
                  commit({
                    ...data,
                    jointValues: { ...(data.jointValues ?? {}), [joint.name]: value },
                  })
                }
              />
            );
          })}
        </div>
      ) : null}

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">Orbit</p>
        <RangeRow
          label="Azimuth"
          value={orbit.azimuth}
          min={-180}
          max={180}
          step={1}
          unit="°"
          onChange={(azimuth) => setOrbit({ azimuth })}
        />
        <RangeRow
          label="Elevation"
          value={orbit.elevation}
          min={-60}
          max={80}
          step={1}
          unit="°"
          onChange={(elevation) => setOrbit({ elevation })}
        />
        <RangeRow
          label="Distance"
          value={orbit.distance}
          min={2}
          max={10}
          step={0.1}
          onChange={(distance) => setOrbit({ distance })}
        />
        <RangeRow
          label="Field of view"
          value={data.camera.fov}
          min={15}
          max={90}
          step={1}
          unit="°"
          onChange={(fov) => commit({ ...data, camera: { ...data.camera, fov } })}
        />
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">Light</p>
        <RangeRow
          label="Key azimuth"
          value={lighting.keyAzimuth}
          min={-180}
          max={180}
          step={1}
          unit="°"
          onChange={(keyAzimuth) => setLighting({ keyAzimuth })}
        />
        <RangeRow
          label="Key elevation"
          value={lighting.keyElevation}
          min={5}
          max={85}
          step={1}
          unit="°"
          onChange={(keyElevation) => setLighting({ keyElevation })}
        />
        <RangeRow
          label="Key intensity"
          value={lighting.keyIntensity}
          min={0}
          max={4}
          step={0.05}
          onChange={(keyIntensity) => setLighting({ keyIntensity })}
        />
        <RangeRow
          label="Ambient"
          value={lighting.ambientIntensity}
          min={0}
          max={2}
          step={0.05}
          onChange={(ambientIntensity) => setLighting({ ambientIntensity })}
        />
        <RangeRow
          label="Fill light"
          value={lighting.fillIntensity ?? 0.65}
          min={0}
          max={3}
          step={0.05}
          onChange={(fillIntensity) => setLighting({ fillIntensity })}
        />
        <RangeRow
          label="Rim light"
          value={lighting.rimIntensity ?? 0.75}
          min={0}
          max={3}
          step={0.05}
          onChange={(rimIntensity) => setLighting({ rimIntensity })}
        />
        <label className="flex items-center gap-2 text-[11px] text-(--text-muted)">
          <input
            type="checkbox"
            checked={lighting.shadow}
            onChange={(event) => setLighting({ shadow: event.target.checked })}
          />
          Ground shadow catcher
        </label>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">Explode</p>
        <RangeRow
          label="Separation"
          value={data.explodeFactor * 100}
          min={0}
          max={100}
          step={1}
          unit="%"
          onChange={(value) => commit({ ...data, explodeFactor: value / 100 })}
        />
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">Parts</p>
        {activeParts.map((id) => {
          const override = data.partOverrides[id] ?? {};
          const level = partConfidence(def, id, data.regionConfidence[id]);
          const selected = data.selectedPartId === id;
          const hidden = override.visible === false;
          return (
            <div
              key={id}
              className={`flex items-center gap-1.5 rounded-md border px-1.5 py-1 ${
                selected
                  ? "border-(--accent) bg-(--bg-panel)"
                  : "border-(--border-subtle)"
              }`}
            >
              <button
                type="button"
                onClick={() => selectPart(id)}
                title={CONFIDENCE_LABEL[level]}
                aria-pressed={selected}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-(--text-primary)"
              >
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: CONFIDENCE_COLOR[level] }}
                />
                <span className={`truncate ${hidden ? "line-through opacity-60" : ""}`}>{id}</span>
              </button>
              <input
                type="color"
                aria-label={`${id} colour`}
                value={override.color ?? "#8b93a1"}
                onChange={(event) => setPart(id, { color: event.target.value })}
                className="h-6 w-7 cursor-pointer rounded border border-(--border-strong) bg-transparent p-0"
              />
              <button
                type="button"
                aria-label={hidden ? `Show ${id}` : `Hide ${id}`}
                aria-pressed={hidden}
                onClick={() => setPart(id, { visible: hidden })}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-(--text-muted) hover:text-(--text-primary)"
              >
                {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          );
        })}
        <p className="text-[10px] leading-4 text-(--text-muted)">
          Click a part on the canvas to select it. Selection draws an outline; the part&apos;s
          material is never rewritten.
        </p>
        {selectedPartId ? (
          <div className="space-y-2 rounded-md border border-(--border-subtle) px-1.5 py-1.5">
            <p className="text-[10px] font-medium uppercase tracking-wider text-(--text-muted)">
              {selectedPartId} · material, texture &amp; offset
            </p>
            <label className="block text-[11px] text-(--text-muted)">
              <span className="mb-1 block">Material preset</span>
              <select
                aria-label="Material preset"
                value={selectedOverride.materialPreset ?? ""}
                onChange={(event) =>
                  setPartMaterial({ materialPreset: event.target.value || null })
                }
                className="w-full rounded border border-(--border-strong) bg-(--bg-surface) px-1.5 py-1 text-xs text-(--text-primary)"
              >
                <option value="">Authored look</option>
                {SAND3D_MATERIAL_LIST.map((preset) => (
                  <option key={preset.id} value={preset.id}>
                    {preset.label} ({preset.category})
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-[11px] text-(--text-muted)">
              <span className="mb-1 block">Procedural surface pattern</span>
              <select
                aria-label="Surface pattern"
                value={selectedOverride.texturePattern ?? ""}
                onChange={(event) =>
                  setPartMaterial({ texturePattern: event.target.value || null })
                }
                className="w-full rounded border border-(--border-strong) bg-(--bg-surface) px-1.5 py-1 text-xs text-(--text-primary)"
              >
                <option value="">Auto (from preset)</option>
                <option value="none">None (smooth)</option>
                {PATTERN_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {kind}
                  </option>
                ))}
              </select>
            </label>
            <RangeRow
              label="Roughness"
              value={selectedOverride.roughness ?? 0.5}
              min={0}
              max={1}
              step={0.05}
              onChange={(roughness) => setPartMaterial({ roughness })}
            />
            <RangeRow
              label="Metalness"
              value={selectedOverride.metalness ?? 0.5}
              min={0}
              max={1}
              step={0.05}
              onChange={(metalness) => setPartMaterial({ metalness })}
            />
            <RangeRow
              label="Clearcoat"
              value={selectedOverride.coat ?? 0}
              min={0}
              max={1}
              step={0.05}
              onChange={(coat) => setPartMaterial({ coat })}
            />
            <RangeRow
              label="Sheen"
              value={selectedOverride.sheen ?? 0}
              min={0}
              max={1}
              step={0.05}
              onChange={(sheen) => setPartMaterial({ sheen })}
            />
            {([0, 1, 2] as const).map((axis) => (
              <RangeRow
                key={axis}
                label={["Offset X", "Offset Y", "Offset Z"][axis]}
                value={selectedOverride.manualOffset?.[axis] ?? 0}
                min={-1}
                max={1}
                step={0.01}
                onChange={(value) => {
                  const current = selectedOverride.manualOffset ?? [0, 0, 0];
                  const next: [number, number, number] = [current[0], current[1], current[2]];
                  next[axis] = value;
                  setPartMaterial({ manualOffset: next });
                }}
              />
            ))}
            <p className="text-[10px] leading-4 text-(--text-muted)">
              Roughness/metalness show 0.5 until moved — the authored material is untouched before
              that.
            </p>
            <button
              type="button"
              className={`${smallButton} w-full`}
              onClick={clearPartMaterial}
              aria-label="Clear part material and offset"
            >
              Clear material &amp; offset
            </button>
          </div>
        ) : null}
      </div>

      <div className="flex gap-1.5">
        <button
          type="button"
          className={`${smallButton} flex-1`}
          onClick={() => commit({ ...data, camera: def.defaultCamera })}
        >
          <RotateCcw className="h-3.5 w-3.5" /> Reset camera
        </button>
        <button
          type="button"
          className={`${smallButton} flex-1`}
          onClick={() => {
            const spec: Record<string, unknown> = { ...data.spec };
            for (const param of specParams) spec[param.key] = def.defaultSpec[param.key];
            for (const color of specColors) spec[color.key] = def.defaultSpec[color.key];
            commit({
              ...data,
              spec,
              camera: def.defaultCamera,
              explodeFactor: 0,
              jointValues: {},
              partOverrides: {},
              selectedPartId: null,
              lighting: { ...DEFAULT_SMART3D_LIGHTING },
            });
          }}
        >
          Reset all
        </button>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-wider text-(--text-muted)">Export</p>
        <div className="flex gap-1.5">
          <button
            type="button"
            className={`${smallButton} flex-1`}
            disabled={exporting}
            onClick={() => exportHiRes(2)}
          >
            <Download className="h-3.5 w-3.5" /> 2× PNG
          </button>
          <button
            type="button"
            className={`${smallButton} flex-1`}
            disabled={exporting}
            onClick={() => exportHiRes(4)}
          >
            <Download className="h-3.5 w-3.5" /> 4× PNG
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1">
          {(["glb", "obj", "stl", "trace"] as const).map((fmt) => (
            <button
              key={fmt}
              type="button"
              className={smallButton}
              disabled={exporting}
              onClick={() => void export3DFile(fmt)}
            >
              <Box className="h-3 w-3" /> {fmt.toUpperCase()}
            </button>
          ))}
        </div>
        <p className="text-[10px] leading-4 text-(--text-muted)">
          Tiled PNG via camera.setViewOffset (≤2048 px), plus GLB/OBJ/STL meshes &amp; JSON trace.
        </p>
      </div>

      {telemetry ? (
        <p className="text-[10px] leading-4 text-(--text-muted)">
          GPU: {telemetry.geometries} geometries · {telemetry.textures} textures · {telemetry.programs}{" "}
          programs · {telemetry.cachedFrames} cached frames · {telemetry.renders} renders
          {telemetry.contextLost ? " · context lost" : ""}
        </p>
      ) : null}
      <p className="text-[10px] leading-4 text-(--text-muted)">
        Contract {SMART3D_CONTRACT_VERSION}: runtime exposes nodes, meshes, sockets, colliders and
        destruction groups.
      </p>
    </section>
  );
}

