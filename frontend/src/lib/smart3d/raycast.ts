import * as THREE from "three";
import type { Smart3DLayerData } from "@/types/project";
import { readSculptRuntime } from "./contract";
import { borrowLeasedRootForPick } from "./engine";
import { applySmart3DState, disposeObjectGraph } from "./explode";
import { readModelJoints } from "./joints";
import { SMART3D_MODELS } from "./registry";

/**
 * Zero-mask semantic part picking: raycast against the rebuilt model and walk up
 * to the nearest ancestor carrying `userData.partId`. No selection mask is
 * needed — the named hierarchy is the hit target.
 *
 * Two stages, as the integration spec describes: the runtime's `colliders`
 * (physics proxies) are tested first for a cheap broad hit, and the full node
 * tree is the fallback. Hidden parts are skipped explicitly because three's
 * `Raycaster` does not test `visible`.
 */

export interface Smart3DPick {
  partId: string;
  /** Hit point in model space. */
  point: [number, number, number];
  distance: number;
}

export interface Smart3DPin {
  partId: string;
  /** Layer-local pixel coordinates (0..width, 0..height). */
  x: number;
  y: number;
  /** False when the anchor is behind the camera. */
  inFront: boolean;
  visible: boolean;
}

function isVisibleChain(object: THREE.Object3D, root: THREE.Object3D): boolean {
  let current: THREE.Object3D | null = object;
  while (current) {
    if (current.visible === false) return false;
    if (current === root) break;
    current = current.parent;
  }
  return true;
}

function resolvePartId(object: THREE.Object3D): string | null {
  let node: THREE.Object3D | null = object;
  while (node) {
    if (typeof node.userData.partId === "string") return node.userData.partId;
    node = node.parent;
  }
  return null;
}

function buildPickingScene(data: Smart3DLayerData, width: number, height: number) {
  const leased = borrowLeasedRootForPick(data);
  let root: THREE.Group;
  let owned = false;
  if (leased) {
    root = leased;
  } else {
    const def = SMART3D_MODELS[data.modelId];
    if (!def) return null;
    root = def.create(data.spec, { quality: "interactive", qualityPriority: "balanced" });
    const joints = def.joints && def.joints.length > 0 ? def.joints : readModelJoints(root);
    applySmart3DState(root, data, def.explodeMode, def.axisSocketId, joints);
    root.updateMatrixWorld(true);
    owned = true;
  }

  const camera = new THREE.PerspectiveCamera(data.camera.fov, width / height, 0.05, 200);
  camera.position.set(data.camera.position[0], data.camera.position[1], data.camera.position[2]);
  camera.lookAt(data.camera.target[0], data.camera.target[1], data.camera.target[2]);
  camera.updateMatrixWorld(true);

  return { root, camera, owned };
}

/**
 * Picks the semantic part under a point given in normalized device coordinates
 * (`ndcX`, `ndcY` in [-1, 1], +Y up).
 */
export function pickSmart3DPart(
  data: Smart3DLayerData,
  width: number,
  height: number,
  ndcX: number,
  ndcY: number
): Smart3DPick | null {
  const built = buildPickingScene(data, width, height);
  if (!built) return null;
  const { root, camera, owned } = built;

  const runtime = readSculptRuntime(root);
  const raycaster = new THREE.Raycaster();
  raycaster.setFromCamera(new THREE.Vector2(ndcX, ndcY), camera);

  const colliders = runtime
    ? Object.values(runtime.colliders).filter(
        (value): value is THREE.Object3D =>
          Boolean(value) && typeof (value as THREE.Object3D).isObject3D === "boolean"
      )
    : [];

  let hits = colliders.length > 0 ? raycaster.intersectObjects(colliders, true) : [];
  if (hits.length === 0) hits = raycaster.intersectObject(root, true);

  let result: Smart3DPick | null = null;
  for (const hit of hits) {
    if (!isVisibleChain(hit.object, root)) continue;
    const partId = resolvePartId(hit.object);
    if (!partId) continue;
    result = {
      partId,
      point: [hit.point.x, hit.point.y, hit.point.z],
      distance: hit.distance,
    };
    break;
  }

  if (owned) disposeObjectGraph(root);
  return result;
}

/** Converts a point in the layer's local pixel space to NDC for raycasting. */
export function localPointToNdc(
  localX: number,
  localY: number,
  width: number,
  height: number
): { ndcX: number; ndcY: number } {
  return {
    ndcX: (localX / Math.max(1, width)) * 2 - 1,
    ndcY: -((localY / Math.max(1, height)) * 2 - 1),
  };
}

/**
 * Projects every named part's anchor into layer-local 2D coordinates so vector
 * leader lines and callout labels stay pinned to the parts while the camera
 * orbits or the explode slider moves.
 */
export function projectSmart3DPins(
  data: Smart3DLayerData,
  width: number,
  height: number
): Smart3DPin[] {
  const built = buildPickingScene(data, width, height);
  if (!built) return [];
  const { root, camera, owned } = built;
  const runtime = readSculptRuntime(root);

  const pins: Smart3DPin[] = [];
  if (runtime) {
    const anchor = new THREE.Vector3();
    for (const [partId, node] of Object.entries(runtime.nodes)) {
      const box = new THREE.Box3().setFromObject(node);
      box.getCenter(anchor);
      anchor.project(camera);
      pins.push({
        partId,
        x: (anchor.x * 0.5 + 0.5) * width,
        y: (-anchor.y * 0.5 + 0.5) * height,
        inFront: anchor.z < 1,
        visible: node.visible !== false,
      });
    }
  }

  if (owned) disposeObjectGraph(root);
  return pins;
}

/** True when the runtime exposes named parts (sanity check for a factory result). */
export function hasSculptRuntime(root: THREE.Object3D): boolean {
  return readSculptRuntime(root) !== null;
}
