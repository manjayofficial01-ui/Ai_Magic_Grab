"use client";

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Smart3DLayerData, Smart3DLighting } from "@/types/project";
import { assertSculptRuntime, readSculptRuntime, type RuntimeDiagnostics } from "./contract";
import { applySmart3DState, disposeObjectGraph } from "./explode";
import { readModelJoints, type Smart3DJointSpec } from "./joints";
import { SMART3D_MODELS } from "./registry";
import type { Smart3DModelDef } from "./types";

/**
 * Pooled Three.js renderer for 3D Smart Layers with interactive scene leasing
 * and zero-copy live canvas caching.
 *
 * - During active slider drags (`renderSmart3DInteractive`), the built scene,
 *   geometries, lights, and shadow catcher stay leased across frames so
 *   orbiting, relighting, exploding, and posing joints never rebuild geometry
 *   or block the main thread on `toDataURL("image/png")`.
 * - After a short idle timeout (`LEASE_IDLE_MS`), or during `renderSmart3D` /
 *   `renderSmart3DHiRes`, the leased GPU graph is exhaustively disposed so
 *   `renderer.info.memory` returns to baseline (`0` leaked geometries/textures).
 */

const MAX_CACHED_FRAMES = 24;
const MIN_SIDE = 64;
const LEASE_IDLE_MS = 80;

export const DEFAULT_SMART3D_LIGHTING: Smart3DLighting = {
  keyAzimuth: 38,
  keyElevation: 48,
  keyIntensity: 2.1,
  ambientIntensity: 0.75,
  fillIntensity: 0.65,
  rimIntensity: 0.75,
  shadow: true,
};

export interface Smart3DTelemetry {
  available: boolean;
  contextLost: boolean;
  geometries: number;
  textures: number;
  programs: number;
  cachedFrames: number;
  renders: number;
}

export interface Smart3DRuntimeMetadata {
  parts: string[];
  joints: Smart3DJointSpec[];
  partCount: number;
  triangleCount: number;
  size: [number, number, number];
}

function summarizeRoot(root: THREE.Object3D, parts: string[], joints: Smart3DJointSpec[]): Smart3DRuntimeMetadata {
  const box = new THREE.Box3().setFromObject(root);
  const sizeVec = box.isEmpty() ? new THREE.Vector3() : box.getSize(new THREE.Vector3());
  let triangleCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const pos = mesh.geometry.getAttribute("position");
    const count = pos ? pos.count : 0;
    const instCount = (mesh as unknown as THREE.InstancedMesh).isInstancedMesh
      ? (mesh as unknown as THREE.InstancedMesh).count
      : 1;
    const idx = mesh.geometry.getIndex();
    const tris = idx ? idx.count / 3 : count / 3;
    triangleCount += Math.round(tris * instCount);
  });
  const round2 = (v: number) => Math.round(v * 100) / 100;
  return {
    parts,
    joints,
    partCount: parts.length,
    triangleCount,
    size: [round2(sizeVec.x), round2(sizeVec.y), round2(sizeVec.z)],
  };
}

interface LeasedScene {
  specKey: string;
  scene: THREE.Scene;
  root: THREE.Group;
  hemi: THREE.HemisphereLight;
  keyLight: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  rim: THREE.DirectionalLight;
  catcher: THREE.Mesh;
  camera: THREE.PerspectiveCamera;
}

let renderer: THREE.WebGLRenderer | null = null;
let environment: THREE.Texture | null = null;
let contextLost = false;
let renderCount = 0;
let leasedScene: LeasedScene | null = null;
let leaseTimer: ReturnType<typeof setTimeout> | null = null;
const frameCache = new Map<string, string>();
const liveCanvasCache = new Map<string, HTMLCanvasElement>();
const diagnosticsCache = new Map<string, RuntimeDiagnostics>();
const metadataCache = new Map<string, Smart3DRuntimeMetadata>();

function ensureRenderer(): THREE.WebGLRenderer | null {
  if (typeof window === "undefined") return null;
  if (renderer) return renderer;
  try {
    const canvas = document.createElement("canvas");
    const created = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: true,
      preserveDrawingBuffer: true,
      powerPreference: "high-performance",
    });
    created.setPixelRatio(1);
    created.outputColorSpace = THREE.SRGBColorSpace;
    created.toneMapping = THREE.ACESFilmicToneMapping;
    created.toneMappingExposure = 1.05;
    created.setClearColor(0x000000, 0);
    created.shadowMap.enabled = true;
    created.shadowMap.type = THREE.PCFSoftShadowMap;

    canvas.addEventListener(
      "webglcontextlost",
      (event) => {
        event.preventDefault();
        contextLost = true;
        releaseSmart3DLease();
      },
      false
    );
    canvas.addEventListener(
      "webglcontextrestored",
      () => {
        contextLost = false;
        frameCache.clear();
        liveCanvasCache.clear();
      },
      false
    );

    const pmrem = new THREE.PMREMGenerator(created);
    environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    renderer = created;
    return created;
  } catch (error) {
    console.warn("[smart3d] WebGL unavailable; 3D layers cannot render.", error);
    renderer = null;
    return null;
  }
}

function specSignature(modelId: string, spec: Record<string, unknown>, quality: string): string {
  return JSON.stringify([modelId, spec, quality]);
}

function frameKey(data: Smart3DLayerData, width: number, height: number, quality: string): string {
  return JSON.stringify([
    data.modelId,
    data.spec,
    data.camera,
    data.explodeFactor,
    data.jointValues ?? null,
    data.partOverrides,
    data.selectedPartId ?? null,
    data.lighting ?? null,
    data.revision,
    width,
    height,
    quality,
  ]);
}

function lightingOf(data: Smart3DLayerData): Smart3DLighting {
  return { ...DEFAULT_SMART3D_LIGHTING, ...(data.lighting ?? {}) };
}

function createLeasedScene(
  data: Smart3DLayerData,
  def: Smart3DModelDef,
  quality: "interactive" | "final"
): LeasedScene {
  const scene = new THREE.Scene();
  scene.environment = environment;

  const hemi = new THREE.HemisphereLight(0xffffff, 0x30323a, DEFAULT_SMART3D_LIGHTING.ambientIntensity);
  const keyLight = new THREE.DirectionalLight(0xffffff, DEFAULT_SMART3D_LIGHTING.keyIntensity);
  const shadowSize = quality === "final" ? 1024 : 512;
  keyLight.shadow.mapSize.set(shadowSize, shadowSize);
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.radius = quality === "final" ? 4 : 2;

  const fill = new THREE.DirectionalLight(0xbfd4ff, DEFAULT_SMART3D_LIGHTING.fillIntensity ?? 0.65);
  fill.position.set(-5, 2, -4);
  const rim = new THREE.DirectionalLight(0xffffff, DEFAULT_SMART3D_LIGHTING.rimIntensity ?? 0.75);
  rim.position.set(-2, -4, 3);
  scene.add(hemi, keyLight, keyLight.target, fill, rim);

  const root = def.create(data.spec, { quality, qualityPriority: "balanced" });
  scene.add(root);

  const catcher = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShadowMaterial({ opacity: 0.28 })
  );
  catcher.rotation.x = -Math.PI / 2;
  catcher.receiveShadow = true;
  catcher.name = "__shadow-catcher";
  scene.add(catcher);

  if (!diagnosticsCache.has(def.id)) {
    const result = assertSculptRuntime(root);
    diagnosticsCache.set(def.id, result);
    if (!result.ok) console.error(`[smart3d] "${def.id}" breaks the runtime contract:`, result.errors);
    else if (result.warnings.length > 0) console.info(`[smart3d] "${def.id}":`, result.warnings);
  }

  const sig = specSignature(data.modelId, data.spec, quality);
  const runtime = readSculptRuntime(root);
  const joints = def.joints && def.joints.length > 0 ? def.joints : readModelJoints(root);
  const parts = runtime ? Object.keys(runtime.nodes) : def.parts;
  metadataCache.set(sig, summarizeRoot(root, parts, joints));

  const camera = new THREE.PerspectiveCamera(data.camera.fov, 1, 0.05, 200);
  return {
    specKey: sig,
    scene,
    root,
    hemi,
    keyLight,
    fill,
    rim,
    catcher,
    camera,
  };
}

function updateSceneForState(
  leased: LeasedScene,
  data: Smart3DLayerData,
  def: Smart3DModelDef,
  width: number,
  height: number
): void {
  const lighting = lightingOf(data);
  const joints = def.joints && def.joints.length > 0 ? def.joints : readModelJoints(leased.root);
  applySmart3DState(leased.root, data, def.explodeMode, def.axisSocketId, joints);

  leased.hemi.intensity = lighting.ambientIntensity;
  const az = (lighting.keyAzimuth * Math.PI) / 180;
  const el = (lighting.keyElevation * Math.PI) / 180;
  leased.keyLight.intensity = lighting.keyIntensity;
  leased.keyLight.position.set(
    Math.cos(el) * Math.sin(az) * 8,
    Math.sin(el) * 8,
    Math.cos(el) * Math.cos(az) * 8
  );
  leased.keyLight.castShadow = lighting.shadow;
  leased.fill.intensity = lighting.fillIntensity ?? 0.65;
  leased.rim.intensity = lighting.rimIntensity ?? 0.75;

  leased.catcher.visible = lighting.shadow;
  if (lighting.shadow) {
    const box = new THREE.Box3().setFromObject(leased.root);
    const size = box.getSize(new THREE.Vector3());
    const center = box.getCenter(new THREE.Vector3());
    const radius = Math.max(1, size.length() * 1.4);
    leased.catcher.scale.set(radius, radius, 1);
    leased.catcher.position.set(center.x, box.min.y - 0.001, center.z);

    const shadowCamera = leased.keyLight.shadow.camera;
    shadowCamera.left = -radius;
    shadowCamera.right = radius;
    shadowCamera.top = radius;
    shadowCamera.bottom = -radius;
    shadowCamera.near = 0.1;
    shadowCamera.far = radius * 6;
    shadowCamera.updateProjectionMatrix();
    leased.keyLight.target.position.copy(center);
    leased.keyLight.target.updateMatrixWorld();
  }

  leased.camera.fov = data.camera.fov;
  leased.camera.aspect = width / height;
  leased.camera.updateProjectionMatrix();
  leased.camera.position.set(data.camera.position[0], data.camera.position[1], data.camera.position[2]);
  leased.camera.lookAt(data.camera.target[0], data.camera.target[1], data.camera.target[2]);
  leased.camera.updateMatrixWorld();
}

function disposeRenderScene(scene: THREE.Scene): void {
  scene.traverse((object) => {
    const light = object as THREE.Light;
    if (light.isLight && light.shadow) light.shadow.dispose();
  });
  disposeObjectGraph(scene);
  scene.clear();
}

function acquireLeasedScene(
  data: Smart3DLayerData,
  def: Smart3DModelDef,
  quality: "interactive" | "final"
): LeasedScene {
  const sig = specSignature(data.modelId, data.spec, quality);
  if (leasedScene && leasedScene.specKey === sig) {
    return leasedScene;
  }
  releaseSmart3DLease();
  leasedScene = createLeasedScene(data, def, quality);
  return leasedScene;
}

function scheduleLeaseRelease(): void {
  if (leaseTimer !== null) clearTimeout(leaseTimer);
  leaseTimer = setTimeout(() => {
    leaseTimer = null;
    releaseSmart3DLease();
  }, LEASE_IDLE_MS);
}

/** Immediately disposes any leased interactive Three.js scene. */
export function releaseSmart3DLease(): void {
  if (leaseTimer !== null) {
    clearTimeout(leaseTimer);
    leaseTimer = null;
  }
  if (leasedScene) {
    disposeRenderScene(leasedScene.scene);
    leasedScene = null;
  }
}

/** Borrows the currently leased root (if matching spec) for zero-rebuild raycasting. */
export function borrowLeasedRootForPick(data: Smart3DLayerData): THREE.Group | null {
  const sig = specSignature(data.modelId, data.spec, "interactive");
  if (!leasedScene || leasedScene.specKey !== sig) return null;
  const def = SMART3D_MODELS[data.modelId];
  if (!def) return null;
  const joints = def.joints && def.joints.length > 0 ? def.joints : readModelJoints(leasedScene.root);
  applySmart3DState(leasedScene.root, data, def.explodeMode, def.axisSocketId, joints);
  leasedScene.root.updateMatrixWorld(true);
  return leasedScene.root;
}

/** True when the shared renderer exists and its context is healthy. */
export function isSmart3DRendererAvailable(): boolean {
  return ensureRenderer() !== null && !contextLost;
}

/** Contract diagnostics recorded the first time a model was built. */
export function getSmart3DDiagnostics(modelId: string): RuntimeDiagnostics | null {
  return diagnosticsCache.get(modelId) ?? null;
}

/** Returns dynamic part IDs, kinematic joints, and geometry summary for a layer's current spec. */
export function getSmart3DRuntimeMetadata(data: Smart3DLayerData): Smart3DRuntimeMetadata {
  const def = SMART3D_MODELS[data.modelId];
  if (!def) return { parts: [], joints: [], partCount: 0, triangleCount: 0, size: [0, 0, 0] };
  const sig = specSignature(data.modelId, data.spec, "interactive");
  const cached = metadataCache.get(sig);
  if (cached) return cached;

  const root = def.create(data.spec, { quality: "interactive", qualityPriority: "balanced" });
  const runtime = readSculptRuntime(root);
  const joints = def.joints && def.joints.length > 0 ? def.joints : readModelJoints(root);
  const parts = runtime ? Object.keys(runtime.nodes) : def.parts;
  const meta = summarizeRoot(root, parts, joints);
  metadataCache.set(sig, meta);
  disposeObjectGraph(root);
  return meta;
}

/** GPU resource counters, for leak checks and the inspector readout. */
export function getSmart3DTelemetry(): Smart3DTelemetry {
  const r = renderer;
  return {
    available: r !== null,
    contextLost,
    geometries: r?.info.memory.geometries ?? 0,
    textures: r?.info.memory.textures ?? 0,
    programs: r?.info.programs?.length ?? 0,
    cachedFrames: frameCache.size,
    renders: renderCount,
  };
}

function cacheLiveCanvas(key: string, source: HTMLCanvasElement, w: number, h: number): HTMLCanvasElement {
  let target = liveCanvasCache.get(key);
  if (!target) {
    target = document.createElement("canvas");
    target.width = w;
    target.height = h;
  } else {
    liveCanvasCache.delete(key);
    if (target.width !== w || target.height !== h) {
      target.width = w;
      target.height = h;
    }
  }
  const ctx = target.getContext("2d");
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(source, 0, 0, w, h);
  }
  liveCanvasCache.set(key, target);
  while (liveCanvasCache.size > MAX_CACHED_FRAMES) {
    const oldest = liveCanvasCache.keys().next().value;
    if (oldest === undefined) break;
    liveCanvasCache.delete(oldest);
  }
  return target;
}

/** Synchronous live canvas lookup for zero-flicker 60fps Konva rendering. */
export function getSmart3DLiveCanvas(
  data: Smart3DLayerData,
  width: number,
  height: number
): HTMLCanvasElement | null {
  const w = Math.max(MIN_SIDE, Math.round(width));
  const h = Math.max(MIN_SIDE, Math.round(height));
  const key = frameKey(data, w, h, "interactive");
  return liveCanvasCache.get(key) ?? null;
}

/**
 * Fast interactive render path for slider drags: reuses the leased scene without
 * rebuilding geometry, draws to a synchronous `HTMLCanvasElement` (skipping PNG
 * encoding), and schedules automatic GPU disposal when dragging pauses.
 */
export function renderSmart3DInteractive(
  data: Smart3DLayerData,
  width: number,
  height: number
): HTMLCanvasElement | null {
  const w = Math.max(MIN_SIDE, Math.round(width));
  const h = Math.max(MIN_SIDE, Math.round(height));
  const key = frameKey(data, w, h, "interactive");
  const existing = liveCanvasCache.get(key);
  if (existing) {
    liveCanvasCache.delete(key);
    liveCanvasCache.set(key, existing);
    return existing;
  }

  const r = ensureRenderer();
  if (!r || contextLost) return null;
  const def = SMART3D_MODELS[data.modelId];
  if (!def) return null;

  const leased = acquireLeasedScene(data, def, "interactive");
  updateSceneForState(leased, data, def, w, h);
  r.setSize(w, h, false);
  r.render(leased.scene, leased.camera);
  renderCount += 1;

  const live = cacheLiveCanvas(key, r.domElement, w, h);
  scheduleLeaseRelease();
  return live;
}

/**
 * Renders a 3D Smart Layer to a PNG data URL at `width` × `height` and releases
 * any temporary interactive GPU lease so `renderer.info.memory` stays at baseline.
 */
export function renderSmart3D(
  data: Smart3DLayerData,
  width: number,
  height: number
): string | null {
  const w = Math.max(MIN_SIDE, Math.round(width));
  const h = Math.max(MIN_SIDE, Math.round(height));
  const key = frameKey(data, w, h, "interactive");

  const cached = frameCache.get(key);
  if (cached) {
    frameCache.delete(key);
    frameCache.set(key, cached);
    releaseSmart3DLease();
    return cached;
  }

  // If the interactive pass already rendered this exact frame, encode straight from it.
  const live = liveCanvasCache.get(key);
  if (live) {
    releaseSmart3DLease();
    const url = live.toDataURL("image/png");
    frameCache.set(key, url);
    while (frameCache.size > MAX_CACHED_FRAMES) {
      const oldest = frameCache.keys().next().value;
      if (oldest === undefined) break;
      frameCache.delete(oldest);
    }
    return url;
  }

  const r = ensureRenderer();
  if (!r || contextLost) return null;
  const def = SMART3D_MODELS[data.modelId];
  if (!def) return null;

  const leased = acquireLeasedScene(data, def, "interactive");
  updateSceneForState(leased, data, def, w, h);
  r.setSize(w, h, false);
  r.render(leased.scene, leased.camera);
  renderCount += 1;
  cacheLiveCanvas(key, r.domElement, w, h);
  const url = r.domElement.toDataURL("image/png");
  releaseSmart3DLease();

  frameCache.set(key, url);
  while (frameCache.size > MAX_CACHED_FRAMES) {
    const oldest = frameCache.keys().next().value;
    if (oldest === undefined) break;
    frameCache.delete(oldest);
  }
  return url;
}

/**
 * Renders a layer at `scale`× its on-canvas size by walking the frame in tiles
 * with `camera.setViewOffset`, so an 8K export never needs a framebuffer
 * larger than `tileSize` and cannot overflow `MAX_TEXTURE_SIZE`.
 */
export function renderSmart3DHiRes(
  data: Smart3DLayerData,
  width: number,
  height: number,
  scale = 2,
  tileSize = 2048
): string | null {
  releaseSmart3DLease();
  const r = ensureRenderer();
  if (!r || contextLost) return null;
  const def = SMART3D_MODELS[data.modelId];
  if (!def) return null;

  const fullW = Math.max(MIN_SIDE, Math.round(width * scale));
  const fullH = Math.max(MIN_SIDE, Math.round(height * scale));
  const out = document.createElement("canvas");
  out.width = fullW;
  out.height = fullH;
  const ctx = out.getContext("2d");
  if (!ctx) return null;

  const finalScene = createLeasedScene(data, def, "final");
  updateSceneForState(finalScene, data, def, fullW, fullH);

  r.setSize(tileSize, tileSize, false);
  for (let y = 0; y < fullH; y += tileSize) {
    for (let x = 0; x < fullW; x += tileSize) {
      const w = Math.min(tileSize, fullW - x);
      const h = Math.min(tileSize, fullH - y);
      finalScene.camera.setViewOffset(fullW, fullH, x, y, w, h);
      r.setViewport(0, 0, w, h);
      r.render(finalScene.scene, finalScene.camera);
      ctx.drawImage(r.domElement, 0, 0, w, h, x, y, w, h);
    }
  }
  finalScene.camera.clearViewOffset();
  renderCount += 1;

  disposeRenderScene(finalScene.scene);

  return out.toDataURL("image/png");
}

/** Drops cached frames (used when a document is closed or for tests). */
export function clearSmart3DFrameCache(): void {
  releaseSmart3DLease();
  frameCache.clear();
  liveCanvasCache.clear();
}

