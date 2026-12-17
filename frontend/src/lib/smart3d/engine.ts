"use client";

import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { Smart3DLayerData, Smart3DLighting } from "@/types/project";
import { assertSculptRuntime, type RuntimeDiagnostics } from "./contract";
import { applySmart3DState, disposeObjectGraph } from "./explode";
import { SMART3D_MODELS } from "./registry";
import type { Smart3DModelDef } from "./types";

/**
 * Pooled Three.js renderer for 3D Smart Layers.
 *
 * Browsers cap active WebGL contexts per page (8-16), so every 3D layer shares
 * ONE offscreen WebGLRenderer. A layer renders only when its data changes: the
 * result is cached as an immutable PNG data URL (the "bitmap freeze") keyed by
 * the full render state, and the geometry is disposed immediately after, so
 * `renderer.info.memory` returns to baseline between renders.
 *
 * The lighting rig, shadow catcher and tiled hi-res export follow the
 * integration spec; the runtime contract follows the real img2threejs v2.5.0
 * emitter (see ./contract and docs/smart3d-img2threejs-2.5.0-research-2026-12-17/).
 */

const MAX_CACHED_FRAMES = 24;
const MIN_SIDE = 64;

export const DEFAULT_SMART3D_LIGHTING: Smart3DLighting = {
  keyAzimuth: 38,
  keyElevation: 48,
  keyIntensity: 2.1,
  ambientIntensity: 0.75,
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

let renderer: THREE.WebGLRenderer | null = null;
let environment: THREE.Texture | null = null;
let contextLost = false;
let renderCount = 0;
const frameCache = new Map<string, string>();
const diagnosticsCache = new Map<string, RuntimeDiagnostics>();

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
      },
      false
    );
    canvas.addEventListener(
      "webglcontextrestored",
      () => {
        // Everything is rebuilt from the factory + spec, so recovery is lossless:
        // dropping the frozen frames is enough.
        contextLost = false;
        frameCache.clear();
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

function frameKey(data: Smart3DLayerData, width: number, height: number, quality: string): string {
  return JSON.stringify([
    data.modelId,
    data.spec,
    data.camera,
    data.explodeFactor,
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

interface BuiltScene {
  scene: THREE.Scene;
  root: THREE.Group;
  camera: THREE.PerspectiveCamera;
}

/**
 * Builds scene, model and camera for one render. The caller owns disposal:
 * `disposeRenderScene(scene)` when done.
 */
function buildScene(
  data: Smart3DLayerData,
  def: Smart3DModelDef,
  width: number,
  height: number,
  quality: "interactive" | "final"
): BuiltScene {
  const lighting = lightingOf(data);
  const scene = new THREE.Scene();
  scene.environment = environment;

  const hemi = new THREE.HemisphereLight(0xffffff, 0x30323a, lighting.ambientIntensity);

  const az = (lighting.keyAzimuth * Math.PI) / 180;
  const el = (lighting.keyElevation * Math.PI) / 180;
  const keyLight = new THREE.DirectionalLight(0xffffff, lighting.keyIntensity);
  keyLight.position.set(
    Math.cos(el) * Math.sin(az) * 8,
    Math.sin(el) * 8,
    Math.cos(el) * Math.cos(az) * 8
  );
  keyLight.castShadow = lighting.shadow;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.radius = 4;

  const fill = new THREE.DirectionalLight(0xbfd4ff, 0.65);
  fill.position.set(-5, 2, -4);
  const rim = new THREE.DirectionalLight(0xffffff, 0.75);
  rim.position.set(-2, -4, 3);
  scene.add(hemi, keyLight, fill, rim);

  const root = def.create(data.spec, { quality, qualityPriority: "balanced" });
  applySmart3DState(root, data, def.explodeMode, def.axisSocketId);
  scene.add(root);

  const diagnostics = diagnosticsCache.get(def.id);
  if (!diagnostics) {
    const result = assertSculptRuntime(root);
    diagnosticsCache.set(def.id, result);
    if (!result.ok) console.error(`[smart3d] "${def.id}" breaks the runtime contract:`, result.errors);
    else if (result.warnings.length > 0) console.info(`[smart3d] "${def.id}":`, result.warnings);
  }

  // Shadow catcher: an invisible ground plane snapped to the model's lowest
  // point, so the layer composites over the 2D backdrop with a contact shadow.
  if (lighting.shadow) {
    const box = new THREE.Box3().setFromObject(root);
    const size = box.getSize(new THREE.Vector3());
    const radius = Math.max(1, size.length() * 1.4);
    const catcher = new THREE.Mesh(
      new THREE.PlaneGeometry(radius * 2, radius * 2),
      new THREE.ShadowMaterial({ opacity: 0.28 })
    );
    catcher.rotation.x = -Math.PI / 2;
    catcher.position.set(box.getCenter(new THREE.Vector3()).x, box.min.y - 0.001, box.getCenter(new THREE.Vector3()).z);
    catcher.receiveShadow = true;
    catcher.name = "__shadow-catcher";
    scene.add(catcher);

    const shadowCamera = keyLight.shadow.camera;
    shadowCamera.left = -radius;
    shadowCamera.right = radius;
    shadowCamera.top = radius;
    shadowCamera.bottom = -radius;
    shadowCamera.near = 0.1;
    shadowCamera.far = radius * 6;
    shadowCamera.updateProjectionMatrix();
    keyLight.target.position.copy(box.getCenter(new THREE.Vector3()));
    scene.add(keyLight.target);
  }

  const camera = new THREE.PerspectiveCamera(data.camera.fov, width / height, 0.05, 200);
  camera.position.set(data.camera.position[0], data.camera.position[1], data.camera.position[2]);
  camera.lookAt(data.camera.target[0], data.camera.target[1], data.camera.target[2]);
  camera.updateMatrixWorld();

  return { scene, root, camera };
}

/** True when the shared renderer exists and its context is healthy. */
export function isSmart3DRendererAvailable(): boolean {
  return ensureRenderer() !== null && !contextLost;
}

/**
 * Disposes everything a render allocated. Per-render lights own their shadow
 * render targets, and `renderer.info` does not free them when the scene is
 * merely cleared — so each light's shadow map must be disposed explicitly or
 * `info.memory.textures` grows by one on every render.
 */
function disposeRenderScene(scene: THREE.Scene): void {
  scene.traverse((object) => {
    const light = object as THREE.Light;
    if (light.isLight && light.shadow) light.shadow.dispose();
  });
  disposeObjectGraph(scene);
  scene.clear();
}

/** Contract diagnostics recorded the first time a model was built. */
export function getSmart3DDiagnostics(modelId: string): RuntimeDiagnostics | null {
  return diagnosticsCache.get(modelId) ?? null;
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

/**
 * Renders a 3D Smart Layer to a PNG data URL at `width` × `height`.
 * Returns null when WebGL is unavailable — callers keep the previous frame.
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
    frameCache.delete(key); // LRU touch
    frameCache.set(key, cached);
    return cached;
  }

  const r = ensureRenderer();
  if (!r || contextLost) return null;

  const def = SMART3D_MODELS[data.modelId];
  if (!def) return null;

  const { scene, camera } = buildScene(data, def, w, h, "interactive");

  r.setSize(w, h, false);
  r.render(scene, camera);
  renderCount += 1;
  const url = r.domElement.toDataURL("image/png");

  disposeRenderScene(scene);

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

  const { scene, camera } = buildScene(data, def, fullW, fullH, "final");

  r.setSize(tileSize, tileSize, false);
  for (let y = 0; y < fullH; y += tileSize) {
    for (let x = 0; x < fullW; x += tileSize) {
      const w = Math.min(tileSize, fullW - x);
      const h = Math.min(tileSize, fullH - y);
      camera.setViewOffset(fullW, fullH, x, y, w, h);
      r.setViewport(0, 0, w, h);
      r.render(scene, camera);
      ctx.drawImage(r.domElement, 0, 0, w, h, x, y, w, h);
    }
  }
  camera.clearViewOffset();
  renderCount += 1;

  disposeRenderScene(scene);

  return out.toDataURL("image/png");
}

/** Drops cached frames (used when a document is closed or for tests). */
export function clearSmart3DFrameCache(): void {
  frameCache.clear();
}
