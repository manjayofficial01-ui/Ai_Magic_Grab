import * as THREE from "three";
import type { ProceduralModelRuntime } from "./contract";

/**
 * Kinematic joint & pose engine ported from `sand3d/joints.py` and `sand3d/frames.py`.
 *
 * Joints live declaratively on a model (`root.userData.joints` or `Smart3DModelDef.joints`),
 * supporting `revolute`, `continuous`, `prismatic`, and `free` kinds, plus coupled
 * `follows` + `ratio` chains with cycle detection and float-dust axis snapping (`1e-6`).
 */

export type Smart3DJointKind = "revolute" | "continuous" | "prismatic" | "free";

export interface Smart3DJointSpec {
  name: string;
  partId: string;
  kind: Smart3DJointKind;
  /** Pivot in the part's local space (at rest). */
  pivot: [number, number, number];
  /** Unit axis in the part's local space. */
  axis: [number, number, number];
  /** `[min, max]` in degrees (revolute) or model units (prismatic). */
  range?: [number, number] | null;
  /** Optional leader joint name that this joint tracks at `ratio * leaderValue`. */
  follows?: string | null;
  ratio?: number;
  defaultValue?: number;
}

/** Snaps near-zero float dust (`< 1e-6`), mirroring `sand3d/frames.py:_clean`. */
export function cleanAxis(axis: [number, number, number]): THREE.Vector3 {
  const v = new THREE.Vector3(axis[0], axis[1], axis[2]);
  if (v.lengthSq() < 1e-12) return new THREE.Vector3(0, 0, 1);
  v.normalize();
  if (Math.abs(v.x) < 1e-6) v.x = 0;
  if (Math.abs(v.y) < 1e-6) v.y = 0;
  if (Math.abs(v.z) < 1e-6) v.z = 0;
  return v.lengthSq() < 1e-12 ? new THREE.Vector3(0, 0, 1) : v.normalize();
}

export function clampJointValue(spec: Smart3DJointSpec, raw: number): number {
  const val = Number.isFinite(raw) ? raw : spec.defaultValue ?? 0;
  if (spec.kind === "continuous") return ((val % 360) + 360) % 360;
  if (spec.kind === "free") return 0;
  if (spec.range) {
    return Math.min(spec.range[1], Math.max(spec.range[0], val));
  }
  return val;
}

/**
 * Resolves effective joint values including `follows * ratio` chains, with
 * deterministic cycle breaking.
 */
export function resolveJointValues(
  specs: Smart3DJointSpec[],
  userValues: Record<string, number> | undefined
): Record<string, number> {
  const byName = new Map<string, Smart3DJointSpec>();
  for (const s of specs) byName.set(s.name, s);

  const resolved: Record<string, number> = {};
  const visiting = new Set<string>();

  const evalJoint = (name: string): number => {
    if (name in resolved) return resolved[name];
    const spec = byName.get(name);
    if (!spec) return 0;
    if (visiting.has(name)) return spec.defaultValue ?? 0;
    visiting.add(name);
    let value: number;
    if (spec.follows && byName.has(spec.follows)) {
      const ratio = typeof spec.ratio === "number" && Number.isFinite(spec.ratio) && spec.ratio !== 0 ? spec.ratio : 1;
      value = evalJoint(spec.follows) * ratio;
    } else {
      const raw = userValues?.[spec.name];
      value = clampJointValue(spec, typeof raw === "number" ? raw : spec.defaultValue ?? 0);
    }
    visiting.delete(name);
    resolved[name] = value;
    return value;
  };

  for (const spec of specs) evalJoint(spec.name);
  return resolved;
}

/** Reads joint specs attached to `root.userData.joints` (if any). */
export function readModelJoints(root: THREE.Object3D): Smart3DJointSpec[] {
  const raw = root.userData?.joints;
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (j): j is Smart3DJointSpec =>
      Boolean(j) && typeof j.name === "string" && typeof j.partId === "string"
  );
}

/**
 * Applies joint poses onto a runtime's nodes AFTER capturing/restoring rest
 * transforms and BEFORE explode offsets are layered, so exploded views and
 * articulated poses compose cleanly.
 */
export function applyJointPoses(
  runtime: ProceduralModelRuntime,
  specs: Smart3DJointSpec[],
  userValues: Record<string, number> | undefined
): void {
  if (specs.length === 0) return;

  // Capture immutable rest transforms on first visit so repeated interactive
  // poses on a leased scene always evaluate cleanly from rest (`sand3d/joints.py:_restore`).
  for (const spec of specs) {
    const node = runtime.nodes[spec.partId];
    if (!node) continue;
    if (!node.userData.__restTransform) {
      node.userData.__restTransform = {
        pos: node.position.clone(),
        quat: node.quaternion.clone(),
      };
    } else {
      const rest = node.userData.__restTransform as { pos: THREE.Vector3; quat: THREE.Quaternion };
      node.position.copy(rest.pos);
      node.quaternion.copy(rest.quat);
    }
  }

  const values = resolveJointValues(specs, userValues);
  const offset = new THREE.Vector3();
  const rotQuat = new THREE.Quaternion();

  for (const spec of specs) {
    const node = runtime.nodes[spec.partId];
    if (!node) continue;
    const val = values[spec.name] ?? 0;
    if (Math.abs(val) < 1e-7) continue;

    const axis = cleanAxis(spec.axis);
    if (spec.kind === "prismatic") {
      node.position.addScaledVector(axis, val);
    } else if (spec.kind === "revolute" || spec.kind === "continuous") {
      const rad = (val * Math.PI) / 180;
      const pivot = new THREE.Vector3(spec.pivot[0], spec.pivot[1], spec.pivot[2]);
      rotQuat.setFromAxisAngle(axis, rad);
      // Rotate around pivot in parent space: p' = restPos + pivot + R*( -pivot )
      offset.copy(pivot).negate().applyQuaternion(rotQuat).add(pivot);
      node.position.add(offset);
      node.quaternion.multiply(rotQuat);
    }
  }
}
