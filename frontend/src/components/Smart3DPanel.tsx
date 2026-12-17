"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { Download, Eye, EyeOff, RotateCcw } from "lucide-react";
import type {
  ObjectLayer,
  Smart3DConfidence,
  Smart3DLayerData,
  Smart3DLighting,
  Smart3DPartOverride,
} from "@/types/project";
import {
  DEFAULT_SMART3D_LIGHTING,
  getSmart3DTelemetry,
  renderSmart3D,
  renderSmart3DHiRes,
  type Smart3DTelemetry,
} from "@/lib/smart3d/engine";
import { cameraFromOrbit, orbitFromCamera } from "@/lib/smart3d/camera";
import { SMART3D_CONTRACT_VERSION, SMART3D_MODELS, partConfidence } from "@/lib/smart3d/registry";
import {
  hasAttemptedTexture,
  hasSilhouetteTexture,
  primeSilhouetteTexture,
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

const smallButton =
  "inline-flex h-8 items-center justify-center gap-1.5 rounded-md border border-[var(--border-strong)] px-2 text-xs text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)] disabled:opacity-40";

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
      <span className="mb-1 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
        <span>{label}</span>
        <span className="tabular-nums text-[var(--text-primary)]">
          {Math.round(value * 10) / 10}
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
 * Inspector controls for a 3D Smart Layer. Every edit mutates the diffable
 * Smart3DLayerData (camera, lighting, explode, part overrides) and re-renders
 * the layer's bitmap through the shared Three.js renderer — the layer's own
 * pixels are never edited in place, and the procedural factory rebuilds from
 * the spec.
 *
 * Renders are coalesced to one per animation frame, so dragging a slider
 * rebuilds geometry once per frame instead of once per input event.
 */
export function Smart3DPanel({
  layer,
  onChange,
}: {
  layer: ObjectLayer;
  onChange: (patch: Partial<ObjectLayer>) => void;
}) {
  const data = layer.smart3d;
  const def = data ? SMART3D_MODELS[data.modelId] : undefined;

  const pendingRef = useRef<Smart3DLayerData | null>(null);
  const frameRef = useRef<number | null>(null);
  const [telemetry, setTelemetry] = useState<Smart3DTelemetry | null>(null);
  const [exporting, setExporting] = useState(false);

  const flush = useCallback(() => {
    frameRef.current = null;
    const next = pendingRef.current;
    pendingRef.current = null;
    if (!next) return;
    const url = renderSmart3D(next, layer.width, layer.height);
    onChange({ smart3d: next, imageUrl: url ?? layer.imageUrl });
    setTelemetry(getSmart3DTelemetry());
  }, [layer.height, layer.imageUrl, layer.width, onChange]);

  const commit = useCallback(
    (next: Smart3DLayerData) => {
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
    },
    []
  );

  useEffect(() => {
    setTelemetry(getSmart3DTelemetry());
  }, [data?.revision]);

  // A reloaded silhouette layer has a texture ref in its spec but no cached
  // pixels yet. Prime it once, then bump the revision so the freeze is redrawn
  // with the original cutout projected onto the front face.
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

  if (!data || !def) return null;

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

  const paramKey = data.modelId === "camera-lens" ? "rimSteps" : "grilleRings";
  const paramValue = Number(data.spec[paramKey] ?? 3);
  const setParam = (value: number) =>
    commit({ ...data, spec: { ...data.spec, [paramKey]: Math.round(value) } });

  const confidence = def.parts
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

  return (
    <section className="space-y-3">
      <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-panel)] px-2.5 py-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-[var(--text-primary)]">{def.label}</span>
          <span className="rounded border border-[var(--border-strong)] px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
            3D Smart Layer
          </span>
        </div>
        <p className="mt-1 text-[11px] leading-4 text-[var(--text-muted)]">
          Procedural Three.js model · rebuilt from its spec, rendered locally, no upload.
        </p>
        <p className="mt-1 text-[11px] leading-4 text-[var(--text-muted)]">
          {confidence.verified} high confidence
          {confidence.inferred > 0 ? ` · ${confidence.inferred} inferred` : ""}
          {confidence.occluded > 0 ? ` · ${confidence.occluded} low confidence` : ""}
        </p>
        <p className="mt-1 text-[10px] leading-4 text-[var(--text-muted)]">
          {GENERATOR_LABEL[def.provenance.generator]} · contract {def.provenance.contractVersion}
          {def.provenance.draft ? " · draft" : ""}
          {def.provenance.pass ? ` · pass ${def.provenance.pass}` : ""}
        </p>
        {def.provenance.note ? (
          <p className="mt-1 text-[10px] leading-4 text-[var(--text-muted)]">{def.provenance.note}</p>
        ) : null}
        {def.unknowns.length > 0 ? (
          <ul className="mt-1 space-y-0.5 text-[10px] leading-4 text-[var(--text-muted)]">
            {def.unknowns.map((unknown) => (
              <li key={unknown}>Unknown: {unknown}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">Orbit</p>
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
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">Light</p>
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
        <label className="flex items-center gap-2 text-[11px] text-[var(--text-muted)]">
          <input
            type="checkbox"
            checked={lighting.shadow}
            onChange={(event) => setLighting({ shadow: event.target.checked })}
          />
          Ground shadow catcher
        </label>
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">Explode</p>
        <RangeRow
          label="Separation"
          value={data.explodeFactor * 100}
          min={0}
          max={100}
          step={1}
          unit="%"
          onChange={(value) => commit({ ...data, explodeFactor: value / 100 })}
        />
        <RangeRow
          label={data.modelId === "camera-lens" ? "Rim steps" : "Grille rings"}
          value={paramValue}
          min={1}
          max={6}
          step={1}
          onChange={setParam}
        />
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">Parts</p>
        {def.parts.map((id) => {
          const override = data.partOverrides[id] ?? {};
          const level = partConfidence(def, id, data.regionConfidence[id]);
          const selected = data.selectedPartId === id;
          const hidden = override.visible === false;
          return (
            <div
              key={id}
              className={`flex items-center gap-1.5 rounded-md border px-1.5 py-1 ${
                selected
                  ? "border-[var(--accent)] bg-[var(--bg-panel)]"
                  : "border-[var(--border-subtle)]"
              }`}
            >
              <button
                type="button"
                onClick={() => selectPart(id)}
                title={CONFIDENCE_LABEL[level]}
                aria-pressed={selected}
                className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-[var(--text-primary)]"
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
                className="h-6 w-7 cursor-pointer rounded border border-[var(--border-strong)] bg-transparent p-0"
              />
              <button
                type="button"
                aria-label={hidden ? `Show ${id}` : `Hide ${id}`}
                aria-pressed={hidden}
                onClick={() => setPart(id, { visible: hidden })}
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                {hidden ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              </button>
            </div>
          );
        })}
        <p className="text-[10px] leading-4 text-[var(--text-muted)]">
          Click a part on the canvas to select it. Selection draws an outline; the part&apos;s
          material is never rewritten.
        </p>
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
          onClick={() =>
            commit({
              ...data,
              camera: def.defaultCamera,
              explodeFactor: 0,
              partOverrides: {},
              selectedPartId: null,
              lighting: { ...DEFAULT_SMART3D_LIGHTING },
            })
          }
        >
          Reset all
        </button>
      </div>

      <div className="space-y-1.5">
        <p className="text-xs font-medium uppercase tracking-wider text-[var(--text-muted)]">Export</p>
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
        <p className="text-[10px] leading-4 text-[var(--text-muted)]">
          Tiled render via camera.setViewOffset — no framebuffer larger than 2048 px.
        </p>
      </div>

      {telemetry ? (
        <p className="text-[10px] leading-4 text-[var(--text-muted)]">
          GPU: {telemetry.geometries} geometries · {telemetry.textures} textures · {telemetry.programs}{" "}
          programs · {telemetry.cachedFrames} cached frames · {telemetry.renders} renders
          {telemetry.contextLost ? " · context lost" : ""}
        </p>
      ) : null}
      <p className="text-[10px] leading-4 text-[var(--text-muted)]">
        Contract {SMART3D_CONTRACT_VERSION}: runtime exposes nodes, meshes, sockets, colliders and
        destruction groups.
      </p>
    </section>
  );
}
