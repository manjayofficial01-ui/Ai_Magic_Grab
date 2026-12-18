import type * as THREE from "three";
import type { SpecFactory } from "./contract";
import type { Smart3DJointSpec } from "./joints";
import type { Smart3DCamera, Smart3DConfidence } from "@/types/project";

/**
 * App-level description of a procedural model the editor can instantiate.
 *
 * The upstream contract (`./contract`) says nothing about catalogs, explode
 * modes or confidence — those are host concerns. What it does fix is the
 * factory shape and the runtime payload, which `create` and `arity` below
 * carry through unchanged.
 */

/** Where a model came from, so the UI can be honest about what it is showing. */
export interface Smart3DProvenance {
  generator: "app-catalog" | "img2threejs" | "app-inferred";
  /** Upstream contract version this entry was written against. */
  contractVersion: string;
  /** Build pass the factory was emitted for, when known (factories are pass-gated drafts). */
  pass?: string | null;
  /** True when the source may be replaced by a later pass. */
  draft?: boolean;
  note?: string;
}

/**
 * Per-part evidence in the shape upstream actually records it: a numeric
 * confidence plus a `geometrySource` that marks geometry the spec could not
 * justify. There is no `verified | inferred | occluded` enum upstream — the
 * display tri-state is derived from these numbers.
 */
export interface Smart3DPartEvidence {
  /** 0..1, as validated by `validate_sculpt_spec.py`. */
  confidence: number;
  geometrySource?: "spec" | "agent-inferred";
}

/**
 * A numeric spec parameter the factory reads, declared so the inspector can
 * render a slider for it. Every factory parameter the user should reach must
 * be listed here — the panel is data-driven and shows exactly this list.
 */
export interface Smart3DSpecParam {
  /** Key inside `Smart3DLayerData.spec` and `defaultSpec`. */
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  /** The factory treats this as a count; the inspector rounds edits to integers. */
  integer?: boolean;
}

/** A `#RRGGBB` spec parameter the factory reads, exposed as a colour picker. */
export interface Smart3DSpecColor {
  key: string;
  label: string;
}

export interface Smart3DModelDef {
  id: string;
  label: string;
  description: string;
  /** How parts travel when exploded: along the assembly axis, or outward from the centre. */
  explodeMode: "coaxial" | "radial";
  /** Display order of the named parts. */
  parts: string[];
  /** ObjectSculptSpec-style parameters the factory reads. */
  defaultSpec: Record<string, unknown>;
  /**
   * Every numeric spec parameter the factory reads that the user can adjust.
   * The inspector renders one slider per entry; anything a factory reads but
   * omits here is unreachable from the UI.
   */
  specParams?: Smart3DSpecParam[];
  /** Colour spec parameters the factory reads; one picker per entry. */
  specColors?: Smart3DSpecColor[];
  defaultCamera: Smart3DCamera;
  /** Always `(spec, options)` — see `createFactoryAdapter` for spec-free factories. */
  create: SpecFactory;
  /** Declared shape of the underlying factory, before adaptation. */
  arity: "spec" | "options";
  /** True when a layer must be built from a source object rather than added blank. */
  requiresSource?: boolean;
  provenance: Smart3DProvenance;
  partEvidence: Record<string, Smart3DPartEvidence>;
  /** `preSpecAssessment.unknownsToResolveBeforeImplementation`, when recorded. */
  unknowns: string[];
  /** Socket id whose orientation defines the assembly axis for coaxial explode. */
  axisSocketId?: string;
  /** Optional kinematic joints exposed as interactive pose sliders (`sand3d/joints.py`). */
  joints?: Smart3DJointSpec[];
  /** Optional code editor key inside `spec` (for `sand3d-program`). */
  specCodeKey?: string;
}

/** Reads a numeric spec parameter with a fallback, clamped to a sane range. */
export function specNumber(
  spec: Record<string, unknown>,
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  const raw = spec[key];
  const value = typeof raw === "number" && Number.isFinite(raw) ? raw : fallback;
  return Math.min(max, Math.max(min, value));
}

/** Reads a `#RRGGBB` spec parameter with a fallback. */
export function specColor(
  spec: Record<string, unknown>,
  key: string,
  fallback: string
): string {
  const raw = spec[key];
  return typeof raw === "string" && /^#[0-9A-Fa-f]{6}$/.test(raw) ? raw : fallback;
}

/**
 * Derives the display tri-state from upstream's numeric evidence.
 *
 * The thresholds are a host decision, not an upstream guarantee: upstream
 * records confidence per view evidence / dimension / pivot / material, and
 * marks unjustified geometry `agent-inferred`. "occluded" here means "the photo
 * does not support this geometry", which is the honest reading of a low score —
 * it is not a per-azimuth map, because upstream does not produce one.
 */
export function displayConfidence(evidence: Smart3DPartEvidence | undefined): Smart3DConfidence {
  if (!evidence) return "inferred";
  if (evidence.geometrySource === "agent-inferred") return "inferred";
  if (evidence.confidence >= 0.8) return "verified";
  if (evidence.confidence >= 0.45) return "inferred";
  return "occluded";
}

/** Convenience: build a `THREE.Group` through the adapted factory. */
export function instantiate(def: Smart3DModelDef, spec: Record<string, unknown>): THREE.Group {
  return def.create(spec, { quality: "interactive", qualityPriority: "balanced" });
}
