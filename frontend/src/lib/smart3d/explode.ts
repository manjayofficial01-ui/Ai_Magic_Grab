import * as THREE from "three";
import type { Smart3DLayerData, Smart3DPartOverride } from "@/types/project";
import { readSculptRuntime } from "./contract";
import { applyJointPoses, readModelJoints, type Smart3DJointSpec } from "./joints";
import { SAND3D_MATERIAL_PRESETS, clampUnit, normalizeHex } from "./materials";
import { PATTERN_KINDS, getPatternMaps, type PatternKind } from "./patterns";

export interface PartAnchor {
  id: string;
  node: THREE.Object3D;
  restPos: THREE.Vector3;
  /** Unit direction the part travels along. */
  dir: THREE.Vector3;
  /** Distance travelled at explodeFactor = 1. */
  travel: number;
  /** Hierarchy depth below the model root (outer housings are shallower). */
  depth: number;
}

/** Gap left between neighbouring parts at full explode, in model units. */
const CLEARANCE_RATIO = 0.08;

function worldBox(node: THREE.Object3D): THREE.Box3 {
  return new THREE.Box3().setFromObject(node);
}

/** Projects a box onto `axis`, returning `[min, max]` in root space. */
function projectBox(box: THREE.Box3, axis: THREE.Vector3): [number, number] {
  let min = Infinity;
  let max = -Infinity;
  const corner = new THREE.Vector3();
  for (let i = 0; i < 8; i += 1) {
    corner.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z
    );
    const t = corner.dot(axis);
    if (t < min) min = t;
    if (t > max) max = t;
  }
  return [min, max];
}

function hierarchyDepth(node: THREE.Object3D, root: THREE.Object3D): number {
  let depth = 0;
  let current: THREE.Object3D | null = node;
  while (current && current !== root) {
    depth += 1;
    current = current.parent;
  }
  return Math.max(1, depth);
}

/**
 * Captures each named part's immutable rest transform and computes its
 * deterministic separation vector.
 *
 * - **coaxial** — parts travel along the assembly axis, read from the socket's
 *   orientation (`axisSocketId`, falling back to +Z). Parts are laid out
 *   sequentially from the split point using their real extents along that axis
 *   plus a clearance, so concentric rings cannot interpenetrate when exploded.
 *   A part with `explodeWeight === 0` is the fixed anchor; otherwise the root
 *   bounding-box centre splits the assembly.
 * - **radial** — parts travel outward from the root bounding-box centre,
 *   scaled by hierarchy depth so outer housings travel further than the parts
 *   nested inside them.
 */
export function computeAnchors(
  root: THREE.Group,
  mode: "coaxial" | "radial",
  axisSocketId?: string
): PartAnchor[] {
  const runtime = readSculptRuntime(root);
  if (!runtime) return [];

  root.updateMatrixWorld(true);

  const rootBox = worldBox(root);
  const rootCenter = rootBox.getCenter(new THREE.Vector3());
  const layoutScale = rootBox.getSize(new THREE.Vector3()).length() * 0.35;

  const axis = new THREE.Vector3(0, 0, 1);
  if (mode === "coaxial") {
    const socket =
      (axisSocketId ? runtime.sockets[axisSocketId] : undefined) ??
      Object.values(runtime.sockets)[0];
    if (socket) {
      const orientation = socket.getWorldQuaternion(new THREE.Quaternion());
      axis.set(0, 0, 1).applyQuaternion(orientation).normalize();
    }
  }

  const entries = Object.entries(runtime.nodes).map(([id, node]) => {
    const box = worldBox(node);
    const center = box.getCenter(new THREE.Vector3());
    const weight =
      typeof node.userData.explodeWeight === "number" ? node.userData.explodeWeight : 1;
    const [minT, maxT] = projectBox(box, axis);
    return { id, node, center, weight, minT, maxT, centerT: center.dot(axis) };
  });

  const anchors: PartAnchor[] = [];

  if (mode === "coaxial") {
    const fixed = entries.find((entry) => entry.weight === 0);
    const splitT = fixed ? fixed.centerT : rootCenter.dot(axis);
    const clearance = layoutScale * CLEARANCE_RATIO;

    const place = (list: typeof entries, sign: 1 | -1) => {
      let cursor = fixed ? (sign === 1 ? fixed.maxT : fixed.minT) : splitT;
      for (const entry of list) {
        const half = (entry.maxT - entry.minT) / 2;
        const gap = clearance * Math.max(0.25, entry.weight);
        const target = sign === 1 ? cursor + gap + half : cursor - gap - half;
        const travel = sign === 1 ? Math.max(0, target - entry.centerT) : Math.max(0, entry.centerT - target);
        cursor = sign === 1 ? target + half : target - half;
        anchors.push({
          id: entry.id,
          node: entry.node,
          restPos: entry.node.position.clone(),
          dir: axis.clone().multiplyScalar(sign),
          travel,
          depth: hierarchyDepth(entry.node, root),
        });
      }
    };

    const ahead = entries
      .filter((entry) => entry !== fixed && entry.centerT >= splitT)
      .sort((a, b) => a.centerT - b.centerT);
    const behind = entries
      .filter((entry) => entry !== fixed && entry.centerT < splitT)
      .sort((a, b) => b.centerT - a.centerT);

    place(ahead, 1);
    place(behind, -1);

    if (fixed) {
      anchors.push({
        id: fixed.id,
        node: fixed.node,
        restPos: fixed.node.position.clone(),
        dir: axis.clone(),
        travel: 0,
        depth: hierarchyDepth(fixed.node, root),
      });
    }
    return anchors;
  }

  for (const entry of entries) {
    const dir = entry.center.clone().sub(rootCenter);
    if (dir.lengthSq() < 1e-6) dir.set(0, 1, 0);
    dir.normalize();
    const depth = hierarchyDepth(entry.node, root);
    anchors.push({
      id: entry.id,
      node: entry.node,
      restPos: entry.node.position.clone(),
      dir,
      travel: entry.weight * layoutScale * (1 + 0.25 * (depth - 1)),
      depth,
    });
  }
  return anchors;
}

/** Applies the explode factor (cubic ease-out) plus any manual per-part nudge. */
export function applyExplode(
  anchors: PartAnchor[],
  explodeFactor: number,
  overrides: Record<string, Smart3DPartOverride>,
  additive = false
): void {
  const t = Math.min(1, Math.max(0, explodeFactor));
  const eased = 1 - Math.pow(1 - t, 3);
  for (const a of anchors) {
    const ov = overrides[a.id];
    a.node.visible = ov?.visible ?? true;
    if (!additive) {
      a.node.position.copy(a.restPos);
    }
    a.node.position.addScaledVector(a.dir, a.travel * eased);
    if (ov?.manualOffset) {
      a.node.position.x += ov.manualOffset[0] ?? 0;
      a.node.position.y += ov.manualOffset[1] ?? 0;
      a.node.position.z += ov.manualOffset[2] ?? 0;
    }
  }
}

/** Removes any previous selection outline meshes/lines and disposes their own GPU buffers. */
export function clearSelectionHighlight(root: THREE.Object3D): void {
  const toRemove: THREE.Object3D[] = [];
  root.traverse((child) => {
    if (child.name === "__selection-edges" || child.name === "__selection-overlay") {
      toRemove.push(child);
    }
  });
  for (const item of toRemove) {
    if (item.name === "__selection-edges") {
      const line = item as THREE.LineSegments;
      line.geometry?.dispose();
      const mat = line.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    } else {
      // __selection-overlay shares mesh.geometry with its parent mesh: only dispose its material.
      const overlay = item as THREE.Mesh;
      const mat = overlay.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat?.dispose();
    }
    item.removeFromParent();
  }
}

/**
 * Adds a non-destructive selection outline to a part.
 *
 * The part's PBR material is left untouched — the document this feature was
 * built from warns that overwriting emissive destroys the material read the
 * reconstruction worked for. Instead the outline is an `EdgesGeometry`
 * wireframe plus a faint overlay mesh parented to the part's own meshes, so it
 * follows the part through explode and is disposed with the model.
 */
export function addSelectionHighlight(node: THREE.Object3D, color = "#4f46e5"): void {
  const targets: THREE.Mesh[] = [];
  node.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.isMesh && !(mesh as unknown as THREE.InstancedMesh).isInstancedMesh) targets.push(mesh);
  });

  for (const mesh of targets) {
    const edges = new THREE.EdgesGeometry(mesh.geometry, 30);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95 })
    );
    line.name = "__selection-edges";
    line.raycast = () => undefined;

    const overlay = new THREE.Mesh(
      mesh.geometry,
      new THREE.MeshBasicMaterial({
        color,
        transparent: true,
        opacity: 0.16,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      })
    );
    overlay.name = "__selection-overlay";
    overlay.raycast = () => undefined;

    mesh.add(line, overlay);
  }
}

interface BaseMaterialSnapshot {
  colorHex: string;
  roughness: number;
  metalness: number;
  clearcoat?: number;
  sheen?: number;
  bumpMap: THREE.Texture | null;
  roughnessMap: THREE.Texture | null;
  bumpScale: number;
}

function isPatternKind(value: string | null | undefined): value is PatternKind {
  return Boolean(value && (PATTERN_KINDS as readonly string[]).includes(value));
}

function applyMaterialOverride(node: THREE.Object3D, ov: Smart3DPartOverride | undefined): void {
  const preset = ov?.materialPreset ? SAND3D_MATERIAL_PRESETS[ov.materialPreset] : undefined;
  const patternId =
    ov?.texturePattern === "none"
      ? null
      : isPatternKind(ov?.texturePattern)
        ? ov.texturePattern
        : ov?.texturePattern === undefined && preset?.defaultPattern && isPatternKind(preset.defaultPattern)
          ? preset.defaultPattern
          : null;
  const maps = patternId ? getPatternMaps(patternId) : null;

  node.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (child.name === "__selection-overlay" || child.name === "__selection-edges") return;
    const mat = mesh.material as THREE.MeshStandardMaterial & {
      clearcoat?: number;
      sheen?: number;
    };
    if (!mat || !("color" in mat)) return;

    if (!mat.userData.__baseLook) {
      mat.userData.__baseLook = {
        colorHex: `#${mat.color.getHexString()}`,
        roughness: mat.roughness,
        metalness: mat.metalness,
        clearcoat: "clearcoat" in mat ? mat.clearcoat : undefined,
        sheen: "sheen" in mat ? mat.sheen : undefined,
        bumpMap: mat.bumpMap ?? null,
        roughnessMap: mat.roughnessMap ?? null,
        bumpScale: mat.bumpScale ?? 0,
      } satisfies BaseMaterialSnapshot;
    }

    const base = mat.userData.__baseLook as BaseMaterialSnapshot;
    const nextColor = ov?.color ? normalizeHex(ov.color, base.colorHex) : preset ? preset.color : base.colorHex;
    mat.color.set(nextColor);
    mat.roughness = clampUnit(ov?.roughness ?? preset?.roughness, base.roughness);
    mat.metalness = clampUnit(ov?.metalness ?? preset?.metallic, base.metalness);

    if ("clearcoat" in mat && base.clearcoat !== undefined) {
      mat.clearcoat = clampUnit(ov?.coat ?? preset?.coat, base.clearcoat);
    }
    if ("sheen" in mat && base.sheen !== undefined) {
      mat.sheen = clampUnit(ov?.sheen ?? preset?.sheen, base.sheen);
    }

    if (maps) {
      mat.bumpMap = maps.bumpMap;
      mat.bumpScale = 0.035;
      mat.roughnessMap = maps.roughnessMap;
      mat.needsUpdate = true;
    } else if (mat.bumpMap !== base.bumpMap || mat.roughnessMap !== base.roughnessMap) {
      mat.bumpMap = base.bumpMap;
      mat.bumpScale = base.bumpScale;
      mat.roughnessMap = base.roughnessMap;
      mat.needsUpdate = true;
    }
  });
}

/**
 * Applies every piece of Smart3DLayerData idempotently to a model (either
 * freshly built or leased across interactive slider frames): joints, explode,
 * per-part visibility, material presets / procedural textures, and selection outline.
 */
export function applySmart3DState(
  root: THREE.Group,
  data: Smart3DLayerData,
  mode: "coaxial" | "radial",
  axisSocketId?: string,
  joints?: Smart3DJointSpec[]
): void {
  const runtime = readSculptRuntime(root);
  if (!runtime) return;

  clearSelectionHighlight(root);

  // Restore rest transform for every node before composing joints + explode.
  for (const node of Object.values(runtime.nodes)) {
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

  let anchors = root.userData.__explodeAnchors as PartAnchor[] | undefined;
  if (!anchors) {
    anchors = computeAnchors(root, mode, axisSocketId);
    root.userData.__explodeAnchors = anchors;
  }

  const effectiveJoints = joints && joints.length > 0 ? joints : readModelJoints(root);
  applyJointPoses(runtime, effectiveJoints, data.jointValues);
  applyExplode(anchors, data.explodeFactor, data.partOverrides, true);

  for (const [id, node] of Object.entries(runtime.nodes)) {
    const ov = data.partOverrides[id];
    if (ov?.visible === false) node.visible = false;
    applyMaterialOverride(node, ov);
    if (data.selectedPartId === id) addSelectionHighlight(node);
  }
}

/**
 * Exhaustive recursive disposal preventing BufferGeometry, Material and Texture
 * VRAM leaks. Every geometry/material/texture is disposed once, even if shared
 * across meshes; `InstancedMesh` also releases its instance buffers.
 */
export function disposeObjectGraph(root: THREE.Object3D): void {
  const disposedGeos = new Set<THREE.BufferGeometry>();
  const disposedMats = new Set<THREE.Material>();
  const disposedTexs = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
      disposedGeos.add(mesh.geometry);
      mesh.geometry.dispose();
    }
    const mats = Array.isArray(mesh.material)
      ? mesh.material
      : mesh.material
        ? [mesh.material]
        : [];
    for (const mat of mats) {
      if (disposedMats.has(mat)) continue;
      disposedMats.add(mat);
      for (const val of Object.values(mat)) {
        const tex = val as THREE.Texture;
        // Cutout textures are cached across renders for every 3D layer that
        // references the same asset. Disposing one here would blank the next.
        if (tex && tex.isTexture && tex.userData?.shared !== true && !disposedTexs.has(tex)) {
          disposedTexs.add(tex);
          tex.dispose();
        }
      }
      mat.dispose();
    }
    const instanced = obj as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) instanced.dispose();
  });
  root.removeFromParent();
}
