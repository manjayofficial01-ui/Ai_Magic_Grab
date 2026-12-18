import * as THREE from "three";
import { GLTFExporter } from "three/examples/jsm/exporters/GLTFExporter.js";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";
import type { Smart3DLayerData } from "@/types/project";
import { readSculptRuntime } from "./contract";
import { applySmart3DState, clearSelectionHighlight, disposeObjectGraph } from "./explode";
import { readModelJoints, resolveJointValues, type Smart3DJointSpec } from "./joints";
import { boundRgb } from "./materials";
import { SMART3D_MODELS } from "./registry";

/**
 * Multi-format 3D export & structural trace (`sand3d/assembly.py`, `trace.py`,
 * `comfyui-dust/execute/material_glb.py`).
 *
 * Exports any Smart 3D layer (built-in procedural models, sand3d programs, or
 * 2.5D converted cutouts) as binary `.glb`, `.obj`, `.stl`, or `.trace.json`.
 */

export interface Smart3DTrace {
  modelId: string;
  bbox: { min: [number, number, number]; max: [number, number, number] } | null;
  size: [number, number, number];
  partCount: number;
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  materials: string[];
  joints: Array<{
    name: string;
    partId: string;
    kind: string;
    axis: [number, number, number];
    range: [number, number] | null;
    value: number;
  }>;
}

function clampMaterialsForExport(root: THREE.Object3D): string[] {
  const names = new Set<string>();
  let fallback: THREE.MeshStandardMaterial | null = null;

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    if (!mesh.material) {
      if (!fallback) {
        fallback = new THREE.MeshStandardMaterial({
          name: "Unassigned surface",
          color: new THREE.Color(0.5, 0.5, 0.5),
          roughness: 0.8,
          metalness: 0.0,
        });
      }
      mesh.material = fallback;
    }
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const mat of mats) {
      const std = mat as THREE.MeshStandardMaterial;
      if (std.color) {
        const [r, g, b] = boundRgb([std.color.r, std.color.g, std.color.b]);
        std.color.setRGB(r, g, b);
      }
      if (std.emissive) {
        const [r, g, b] = boundRgb([std.emissive.r, std.emissive.g, std.emissive.b]);
        std.emissive.setRGB(r, g, b);
      }
      if (typeof std.roughness === "number") std.roughness = Math.min(1, Math.max(0, std.roughness));
      if (typeof std.metalness === "number") std.metalness = Math.min(1, Math.max(0, std.metalness));
      names.add(mat.name || "surface");
    }
  });
  return [...names];
}

function buildExportGraph(data: Smart3DLayerData): {
  root: THREE.Group;
  joints: Smart3DJointSpec[];
  materials: string[];
} | null {
  const def = SMART3D_MODELS[data.modelId];
  if (!def) return null;
  const root = def.create(data.spec, { quality: "final", qualityPriority: "reference-fidelity" });
  const modelJoints = def.joints && def.joints.length > 0 ? def.joints : readModelJoints(root);
  applySmart3DState(root, data, def.explodeMode, def.axisSocketId, modelJoints);
  clearSelectionHighlight(root);
  const materials = clampMaterialsForExport(root);

  // Attach sand3d-style joint extras to nodes for glTF/GLB consumers (`sand3d/urdf.py`).
  const runtime = readSculptRuntime(root);
  const resolved = resolveJointValues(modelJoints, data.jointValues);
  if (runtime && modelJoints.length > 0) {
    for (const j of modelJoints) {
      const node = runtime.nodes[j.partId];
      if (!node) continue;
      node.userData.s3d_joints = [
        ...(Array.isArray(node.userData.s3d_joints) ? node.userData.s3d_joints : []),
        {
          name: j.name,
          kind: j.kind,
          axis: j.axis,
          range: j.range ?? null,
          value: resolved[j.name] ?? 0,
        },
      ];
    }
  }
  root.updateMatrixWorld(true);
  return { root, joints: modelJoints, materials };
}

export function inspectSmart3DTrace(data: Smart3DLayerData): Smart3DTrace | null {
  const built = buildExportGraph(data);
  if (!built) return null;
  const { root, joints, materials } = built;

  const box = new THREE.Box3().setFromObject(root);
  const sizeVec = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  const runtime = readSculptRuntime(root);
  const resolved = resolveJointValues(joints, data.jointValues);

  let meshCount = 0;
  let vertexCount = 0;
  let triangleCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    meshCount += 1;
    const pos = mesh.geometry.getAttribute("position");
    const count = pos ? pos.count : 0;
    const instCount = (mesh as unknown as THREE.InstancedMesh).isInstancedMesh
      ? (mesh as unknown as THREE.InstancedMesh).count
      : 1;
    vertexCount += count * instCount;
    const idx = mesh.geometry.getIndex();
    const tris = idx ? idx.count / 3 : count / 3;
    triangleCount += Math.round(tris * instCount);
  });

  const round3 = (v: number) => Math.round(v * 1000) / 1000;
  const trace: Smart3DTrace = {
    modelId: data.modelId,
    bbox: box.isEmpty()
      ? null
      : {
          min: [round3(box.min.x), round3(box.min.y), round3(box.min.z)],
          max: [round3(box.max.x), round3(box.max.y), round3(box.max.z)],
        },
    size: [round3(sizeVec.x), round3(sizeVec.y), round3(sizeVec.z)],
    partCount: runtime ? Object.keys(runtime.nodes).length : 0,
    meshCount,
    vertexCount,
    triangleCount,
    materials,
    joints: joints.map((j) => ({
      name: j.name,
      partId: j.partId,
      kind: j.kind,
      axis: j.axis,
      range: j.range ?? null,
      value: round3(resolved[j.name] ?? 0),
    })),
  };

  disposeObjectGraph(root);
  return trace;
}

export async function exportSmart3DModelBlob(
  data: Smart3DLayerData,
  format: "glb" | "obj" | "stl" | "trace"
): Promise<{ blob: Blob; filename: string } | null> {
  if (format === "trace") {
    const trace = inspectSmart3DTrace(data);
    if (!trace) return null;
    return {
      blob: new Blob([JSON.stringify(trace, null, 2)], { type: "application/json" }),
      filename: `${data.modelId}.trace.json`,
    };
  }

  const built = buildExportGraph(data);
  if (!built) return null;
  const { root } = built;

  try {
    if (format === "glb") {
      const exporter = new GLTFExporter();
      const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
        exporter.parse(
          root,
          (result) => {
            if (result instanceof ArrayBuffer) resolve(result);
            else reject(new Error("Expected binary GLB output."));
          },
          (err) => reject(err instanceof Error ? err : new Error(String(err))),
          { binary: true }
        );
      });
      return {
        blob: new Blob([buffer], { type: "model/gltf-binary" }),
        filename: `${data.modelId}.glb`,
      };
    }

    if (format === "obj") {
      const exporter = new OBJExporter();
      const text = exporter.parse(root);
      return {
        blob: new Blob([text], { type: "text/plain;charset=utf-8" }),
        filename: `${data.modelId}.obj`,
      };
    }

    const exporter = new STLExporter();
    const view = exporter.parse(root, { binary: true }) as DataView;
    const copy = new Uint8Array(view.byteLength);
    copy.set(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
    return {
      blob: new Blob([copy], { type: "model/stl" }),
      filename: `${data.modelId}.stl`,
    };
  } finally {
    disposeObjectGraph(root);
  }
}
