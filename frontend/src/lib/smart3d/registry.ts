import { SMART3D_MODEL_DEFS } from "./models";
import { displayConfidence, type Smart3DModelDef } from "./types";
import type { Smart3DConfidence } from "@/types/project";

/**
 * Model registry with a fail-loud preflight.
 *
 * img2threejs refuses a registry whose plugin ids collide
 * (`forge/preflight.py` raises "invalid or duplicate plugin") rather than
 * letting one entry silently shadow another. The catalog follows the same
 * rule: a duplicate id is an error, the first entry wins, and the diagnostic
 * is exposed instead of being swallowed.
 */

export const SMART3D_CONTRACT_VERSION = "2.5.0";

export interface RegistryPreflight {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

const ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,63}$/;

export function preflightRegistry(defs: Smart3DModelDef[]): RegistryPreflight {
  const errors: string[] = [];
  const warnings: string[] = [];
  const seen = new Map<string, number>();

  defs.forEach((def, index) => {
    if (!ID_PATTERN.test(def.id)) {
      errors.push(`Model #${index} has an invalid id "${def.id}" (expected lowercase kebab-case).`);
    }
    const first = seen.get(def.id);
    if (first !== undefined) {
      errors.push(`Duplicate model id "${def.id}" at entries #${first} and #${index}; refusing to shadow the first.`);
    } else {
      seen.set(def.id, index);
    }
    if (typeof def.create !== "function") {
      errors.push(`Model "${def.id}" has no factory.`);
    }
    if (def.parts.length === 0) {
      errors.push(`Model "${def.id}" declares no parts; picking and explode would be empty.`);
    }
    if (new Set(def.parts).size !== def.parts.length) {
      errors.push(`Model "${def.id}" lists a part twice.`);
    }
    if (def.provenance.contractVersion !== SMART3D_CONTRACT_VERSION) {
      warnings.push(
        `Model "${def.id}" targets contract ${def.provenance.contractVersion}; this build reads ${SMART3D_CONTRACT_VERSION}.`
      );
    }
    for (const partId of def.parts) {
      if (!def.partEvidence[partId]) {
        warnings.push(`Model "${def.id}" has no evidence for part "${partId}"; it will display as inferred.`);
      }
    }
    if (def.explodeMode === "coaxial" && !def.axisSocketId) {
      warnings.push(`Model "${def.id}" is coaxial without an axis socket; explode falls back to +Z.`);
    }
    for (const param of def.specParams ?? []) {
      if (!(param.key in def.defaultSpec)) {
        warnings.push(`Model "${def.id}" declares slider "${param.key}" but defaultSpec has no such key.`);
      }
      if (!(param.min < param.max) || !Number.isFinite(param.min) || !Number.isFinite(param.max) || param.step <= 0) {
        warnings.push(`Model "${def.id}" slider "${param.key}" has an invalid range (${param.min}..${param.max}, step ${param.step}).`);
      }
    }
    for (const color of def.specColors ?? []) {
      if (!(color.key in def.defaultSpec)) {
        warnings.push(`Model "${def.id}" declares colour "${color.key}" but defaultSpec has no such key.`);
      }
    }
  });

  return { ok: errors.length === 0, errors, warnings };
}

const preflight = preflightRegistry(SMART3D_MODEL_DEFS);
export const SMART3D_REGISTRY_ERRORS = preflight.errors;
export const SMART3D_REGISTRY_WARNINGS = preflight.warnings;

if (!preflight.ok && typeof console !== "undefined") {
  console.error("[smart3d] model registry preflight failed:", preflight.errors);
}

/** Catalog keyed by model id. On a duplicate id the first entry wins. */
export const SMART3D_MODELS: Record<string, Smart3DModelDef> = SMART3D_MODEL_DEFS.reduce<
  Record<string, Smart3DModelDef>
>((acc, def) => {
  if (!acc[def.id]) acc[def.id] = def;
  return acc;
}, {});

export const SMART3D_MODEL_LIST: Smart3DModelDef[] = Object.values(SMART3D_MODELS);

/** Models that can be added from a blank toolbar action (no source object needed). */
export const SMART3D_ADDABLE_MODELS: Smart3DModelDef[] = SMART3D_MODEL_LIST.filter(
  (def) => !def.requiresSource
);

export function getSmart3DModel(id: string): Smart3DModelDef | undefined {
  return SMART3D_MODELS[id];
}

/**
 * Display confidence for a part, derived from upstream-shaped numeric evidence
 * rather than asserted. A layer may override it per part.
 */
export function partConfidence(
  def: Smart3DModelDef,
  partId: string,
  override?: Smart3DConfidence
): Smart3DConfidence {
  return override ?? displayConfidence(def.partEvidence[partId]);
}
