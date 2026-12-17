import type * as THREE from "three";

/**
 * The img2threejs v2.5.0 runtime contract, transcribed from the emitter.
 *
 * Source of truth: `forge/stage3_build/generate_threejs_factory.py` in the
 * upstream checkout (tag v2.5.0).
 *   - `ProceduralModelOptions`  — line 2329
 *   - `ProceduralModelRuntime`  — line 2338
 *   - `root.userData.sculptRuntime = { nodes, meshes, sockets, colliders, destructionGroups }` — line 3899
 *   - `root.userData.rig = { bones, skeleton, boneOrder, boneIndexOf, bound }` — line 2014
 *   - `root.userData.reconstructionEvidence` — line 3459
 *
 * The upstream README/docs still advertise `createObjectNameModel(spec, options)`
 * and a runtime without `meshes`; the emitter is what actually ships, so the
 * emitter wins. See docs/smart3d-img2threejs-2.5.0-research-2026-12-17/.
 */

/** Options a real emitted factory accepts. Note: there is no `spec` parameter. */
export interface ProceduralModelOptions {
  wireframe?: boolean;
  castShadow?: boolean;
  receiveShadow?: boolean;
  textureSize?: number;
  textureAnisotropy?: number;
  qualityPriority?: "reference-fidelity" | "balanced";
}

/** Option shape used by this app's built-in catalog factories. */
export interface CatalogFactoryOptions {
  quality?: "interactive" | "final";
}

export type Smart3DFactoryOptions = ProceduralModelOptions & CatalogFactoryOptions;

/**
 * What a factory attaches to `root.userData.sculptRuntime`.
 *
 * `colliders` is typed `unknown` upstream because colliders are physics proxies
 * of no fixed shape — they are not guaranteed to be `THREE.Mesh`.
 */
export interface ProceduralModelRuntime {
  nodes: Record<string, THREE.Object3D>;
  meshes: Record<string, THREE.Mesh>;
  sockets: Record<string, THREE.Object3D>;
  colliders: Record<string, unknown>;
  destructionGroups: Record<string, THREE.Object3D[]>;
}

/** Camera pose the pipeline estimated for the reference photo. */
export interface ReferenceCamera {
  solved?: boolean;
  fovDegrees?: number;
  aspect?: number;
  orientation?: { yaw?: number; pitch?: number; roll?: number };
  positionHint?: [number, number, number];
  note?: string;
}

export interface ReconstructionEvidence {
  itemFamily?: string | null;
  subtype?: string | null;
  componentAdapter?: string | null;
  route?: string | null;
  exactnessTier?: string | null;
  referenceCamera?: ReferenceCamera;
  approximationNotes?: unknown[];
  [key: string]: unknown;
}

export interface ModelRig {
  bones: THREE.Bone[];
  skeleton: THREE.Skeleton;
  boneOrder: string[];
  boneIndexOf: Record<string, number>;
  /** Computed by the emitter, never asserted: true only when every skinned mesh bound. */
  bound: boolean;
}

export interface RuntimeDiagnostics {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/** A factory that takes a spec (this app's built-in catalog). */
export type SpecFactory = (
  spec: Record<string, unknown>,
  options?: Smart3DFactoryOptions
) => THREE.Group;

/** A factory emitted by img2threejs: options only, spec baked into the source. */
export type SpecFreeFactory = (options?: ProceduralModelOptions) => THREE.Group;

export type AnyFactory = SpecFactory | SpecFreeFactory;

function isObject3D(value: unknown): value is THREE.Object3D {
  return Boolean(value && typeof (value as THREE.Object3D).isObject3D === "boolean");
}

function isMesh(value: unknown): value is THREE.Mesh {
  return Boolean(value && typeof (value as THREE.Mesh).isMesh === "boolean");
}

function recordOf(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * Reads `root.userData.sculptRuntime` and normalises it to the real contract.
 *
 * Tolerant on purpose: catalog factories written before this upgrade expose only
 * `nodes` / `sockets` / `colliders`, so `meshes` is derived by traversing the
 * nodes and `destructionGroups` defaults to empty. A missing runtime is an
 * error, not a silent empty model.
 */
export function readSculptRuntime(root: THREE.Object3D): ProceduralModelRuntime | null {
  const raw = recordOf(root.userData?.sculptRuntime);
  const nodes = recordOf(raw.nodes);
  if (Object.keys(nodes).length === 0) return null;

  const normalizedNodes: Record<string, THREE.Object3D> = {};
  for (const [id, node] of Object.entries(nodes)) {
    if (isObject3D(node)) normalizedNodes[id] = node;
  }

  const meshes: Record<string, THREE.Mesh> = {};
  const rawMeshes = recordOf(raw.meshes);
  for (const [id, mesh] of Object.entries(rawMeshes)) {
    if (isMesh(mesh)) meshes[id] = mesh;
  }
  if (Object.keys(meshes).length === 0) {
    for (const [id, node] of Object.entries(normalizedNodes)) {
      const first = firstMeshOf(node);
      if (first) meshes[id] = first;
    }
  }

  const sockets: Record<string, THREE.Object3D> = {};
  for (const [id, socket] of Object.entries(recordOf(raw.sockets))) {
    if (isObject3D(socket)) sockets[id] = socket;
  }

  const destructionGroups: Record<string, THREE.Object3D[]> = {};
  for (const [id, group] of Object.entries(recordOf(raw.destructionGroups))) {
    if (!Array.isArray(group)) continue;
    const members = group.filter(isObject3D);
    if (members.length > 0) destructionGroups[id] = members;
  }

  return {
    nodes: normalizedNodes,
    meshes,
    sockets,
    colliders: recordOf(raw.colliders),
    destructionGroups,
  };
}

function firstMeshOf(node: THREE.Object3D): THREE.Mesh | null {
  let found: THREE.Mesh | null = null;
  node.traverse((child) => {
    if (!found && isMesh(child)) found = child;
  });
  return found;
}

/** Validates a built model against the contract and explains what is missing. */
export function assertSculptRuntime(root: THREE.Object3D): RuntimeDiagnostics {
  const errors: string[] = [];
  const warnings: string[] = [];

  const raw = root.userData?.sculptRuntime;
  if (!raw || typeof raw !== "object") {
    return { ok: false, errors: ["root.userData.sculptRuntime is missing."], warnings };
  }
  const runtime = readSculptRuntime(root);
  if (!runtime) {
    errors.push("sculptRuntime.nodes is empty — the factory exposes no named parts.");
    return { ok: false, errors, warnings };
  }

  if (Object.keys(recordOf((raw as Record<string, unknown>).meshes)).length === 0) {
    warnings.push("sculptRuntime.meshes is absent; derived from nodes by traversal.");
  }
  if (Object.keys(runtime.sockets).length === 0) {
    warnings.push("sculptRuntime.sockets is empty; coaxial explode falls back to +Z.");
  }
  for (const [id, node] of Object.entries(runtime.nodes)) {
    if (typeof node.userData?.partId !== "string") {
      warnings.push(`node "${id}" has no userData.partId; picking walks up to the nearest tagged ancestor.`);
      break;
    }
  }
  const rig = root.userData?.rig as ModelRig | undefined;
  if (rig && rig.bound !== true) {
    warnings.push("root.userData.rig.bound is false — the skeleton did not bind every skinned mesh.");
  }
  return { ok: errors.length === 0, errors, warnings };
}

/** Reads the pipeline's estimated camera for the reference photo, when present. */
export function readReferenceCamera(root: THREE.Object3D): ReferenceCamera | null {
  const evidence = root.userData?.reconstructionEvidence as ReconstructionEvidence | undefined;
  const camera = evidence?.referenceCamera;
  return camera && typeof camera === "object" ? camera : null;
}

/** Reads the rig payload, when the build produced one (character track only). */
export function readRig(root: THREE.Object3D): ModelRig | null {
  const rig = root.userData?.rig as ModelRig | undefined;
  return rig && Array.isArray(rig.bones) ? rig : null;
}

/**
 * Wraps either factory shape in the spec-taking signature the app uses.
 *
 * A real img2threejs factory is `create<Name>Model(options = {})` — its
 * declared arity is 0 — and its spec is baked into the module, so the spec
 * argument is ignored. Catalog factories are `(spec, options = {})` and have
 * arity 1. Pass `arity` explicitly when a factory's defaults make `length`
 * ambiguous.
 */
export function createFactoryAdapter(factory: AnyFactory, arity?: "spec" | "options"): SpecFactory {
  const resolved = arity ?? (factory.length === 0 ? "options" : "spec");
  if (resolved === "options") {
    const specFree = factory as SpecFreeFactory;
    return (_spec, options) => specFree(options);
  }
  return factory as SpecFactory;
}
