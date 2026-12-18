import * as THREE from "three";

/**
 * Calibrated physical material presets & colour-channel bounds ported from
 * `sand3d/materials.py` and `comfyui-dust/execute/color_bounds.py`.
 */

export interface Sand3DMaterialPreset {
  id: string;
  label: string;
  category: "wood" | "metal" | "polymer" | "mineral" | "textile" | "natural" | "media";
  color: string;
  roughness: number;
  metallic?: number;
  coat?: number;
  sheen?: number;
  transmission?: number;
  ior?: number;
  opacity?: number;
  emission?: number;
  /** Optional default tileable procedural pattern from `patterns.ts`. */
  defaultPattern?: string;
}

export const SAND3D_MATERIAL_PRESETS: Record<string, Sand3DMaterialPreset> = {
  // Woods
  oak: { id: "oak", label: "Oak", category: "wood", color: "#b48a5a", roughness: 0.55, defaultPattern: "strands" },
  walnut: { id: "walnut", label: "Walnut", category: "wood", color: "#5e3b25", roughness: 0.45, defaultPattern: "strands" },
  pine: { id: "pine", label: "Pine", category: "wood", color: "#d9b27c", roughness: 0.6, defaultPattern: "strands" },
  birch: { id: "birch", label: "Birch", category: "wood", color: "#e2c9a0", roughness: 0.55, defaultPattern: "strands" },
  // Metals
  steel: { id: "steel", label: "Steel", category: "metal", color: "#a8abb0", roughness: 0.3, metallic: 1.0 },
  brushed_steel: {
    id: "brushed_steel",
    label: "Brushed steel",
    category: "metal",
    color: "#b4b7bb",
    roughness: 0.35,
    metallic: 1.0,
    defaultPattern: "stripes",
  },
  chrome: { id: "chrome", label: "Chrome", category: "metal", color: "#e6e8ea", roughness: 0.05, metallic: 1.0 },
  aluminium: { id: "aluminium", label: "Aluminium", category: "metal", color: "#c9ccd0", roughness: 0.4, metallic: 1.0 },
  brass: { id: "brass", label: "Brass", category: "metal", color: "#c9a24a", roughness: 0.25, metallic: 1.0 },
  copper: { id: "copper", label: "Copper", category: "metal", color: "#c47a52", roughness: 0.25, metallic: 1.0 },
  painted_metal: {
    id: "painted_metal",
    label: "Painted metal",
    category: "metal",
    color: "#2b2d30",
    roughness: 0.4,
    metallic: 0.2,
    coat: 0.3,
  },
  // Polymers, glass, ceramic
  plastic: { id: "plastic", label: "Plastic", category: "polymer", color: "#d8d8d8", roughness: 0.5 },
  glossy_plastic: {
    id: "glossy_plastic",
    label: "Glossy plastic",
    category: "polymer",
    color: "#d8d8d8",
    roughness: 0.12,
    coat: 0.5,
  },
  rubber: { id: "rubber", label: "Rubber", category: "polymer", color: "#202020", roughness: 0.9, defaultPattern: "perlin" },
  glass: {
    id: "glass",
    label: "Glass",
    category: "polymer",
    color: "#ffffff",
    roughness: 0.04,
    transmission: 0.85,
    ior: 1.5,
    opacity: 0.45,
    coat: 1.0,
  },
  ceramic: { id: "ceramic", label: "Ceramic", category: "mineral", color: "#f2f0ea", roughness: 0.15, coat: 0.6 },
  // Soft goods, stone
  fabric: { id: "fabric", label: "Fabric", category: "textile", color: "#8a8f96", roughness: 0.85, sheen: 0.6, defaultPattern: "strands" },
  velvet: { id: "velvet", label: "Velvet", category: "textile", color: "#2f4f5f", roughness: 0.9, sheen: 1.0 },
  leather: { id: "leather", label: "Leather", category: "textile", color: "#6b3e26", roughness: 0.5, defaultPattern: "cells" },
  marble: { id: "marble", label: "Marble", category: "mineral", color: "#e8e6e1", roughness: 0.15, coat: 0.4, defaultPattern: "turbulence" },
  concrete: { id: "concrete", label: "Concrete", category: "mineral", color: "#9a9893", roughness: 0.85, defaultPattern: "perlin" },
  // Natural surfaces
  bark: { id: "bark", label: "Bark", category: "natural", color: "#69503b", roughness: 0.9, defaultPattern: "creases" },
  leaf: { id: "leaf", label: "Leaf", category: "natural", color: "#52703d", roughness: 0.5, coat: 0.12 },
  moss: { id: "moss", label: "Moss", category: "natural", color: "#596344", roughness: 0.95 },
  grass: { id: "grass", label: "Grass", category: "natural", color: "#68794a", roughness: 0.8 },
  rock: { id: "rock", label: "Rock", category: "natural", color: "#85827b", roughness: 0.9, defaultPattern: "ridged" },
  soil: { id: "soil", label: "Soil", category: "natural", color: "#66503c", roughness: 1.0 },
  sand: { id: "sand", label: "Sand", category: "natural", color: "#c5b58e", roughness: 0.9 },
  water: {
    id: "water",
    label: "Water",
    category: "media",
    color: "#b8e8ed",
    roughness: 0.08,
    transmission: 0.85,
    ior: 1.333,
    opacity: 0.6,
    defaultPattern: "bubbles",
  },
  snow: { id: "snow", label: "Snow", category: "natural", color: "#eef1f3", roughness: 0.85, coat: 0.03 },
  foam: { id: "foam", label: "Foam", category: "media", color: "#f5f5f2", roughness: 0.95, defaultPattern: "bubbles" },
  smoke: { id: "smoke", label: "Smoke", category: "media", color: "#d6d6d6", roughness: 0.9, opacity: 0.35 },
  fog: { id: "fog", label: "Fog", category: "media", color: "#eef1f3", roughness: 0.95, opacity: 0.2 },
  light: { id: "light", label: "Emissive light", category: "media", color: "#fff1dc", roughness: 0.5, emission: 2.0 },
};

export const SAND3D_MATERIAL_LIST: Sand3DMaterialPreset[] = Object.values(SAND3D_MATERIAL_PRESETS);

/** Clamps finite RGB channels to [0, 1] (`comfyui-dust/execute/color_bounds.py`). */
export function boundRgb(rgb: [number, number, number]): [number, number, number] {
  return [
    Number.isFinite(rgb[0]) ? Math.min(1, Math.max(0, rgb[0])) : 0.5,
    Number.isFinite(rgb[1]) ? Math.min(1, Math.max(0, rgb[1])) : 0.5,
    Number.isFinite(rgb[2]) ? Math.min(1, Math.max(0, rgb[2])) : 0.5,
  ];
}

export function clampUnit(value: number | undefined, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.min(1, Math.max(0, value));
}

export function normalizeHex(color: string | undefined, fallback = "#8b93a1"): string {
  if (typeof color === "string" && /^#[0-9A-Fa-f]{6}$/.test(color)) return color.toLowerCase();
  return fallback;
}

export function buildMaterialFromPreset(
  kind: string,
  overrides: {
    color?: string;
    roughness?: number;
    metallic?: number;
    coat?: number;
    sheen?: number;
    opacity?: number;
    emission?: number;
    doubleSided?: boolean;
  } = {}
): THREE.MeshPhysicalMaterial {
  const preset = SAND3D_MATERIAL_PRESETS[kind] ?? SAND3D_MATERIAL_PRESETS.plastic;
  const color = normalizeHex(overrides.color, preset.color);
  const roughness = clampUnit(overrides.roughness, preset.roughness);
  const metalness = clampUnit(overrides.metallic, preset.metallic ?? 0);
  const clearcoat = clampUnit(overrides.coat, preset.coat ?? 0);
  const sheen = clampUnit(overrides.sheen, preset.sheen ?? 0);
  const opacity = clampUnit(overrides.opacity, preset.opacity ?? 1);
  const transmission = clampUnit(preset.transmission, 0);
  const emission =
    typeof overrides.emission === "number" && Number.isFinite(overrides.emission)
      ? Math.max(0, overrides.emission)
      : preset.emission ?? 0;

  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    roughness,
    metalness,
    clearcoat,
    clearcoatRoughness: clearcoat > 0 ? 0.08 : 0.5,
    sheen,
    sheenRoughness: 0.7,
    sheenColor: sheen > 0 ? new THREE.Color(color).lerp(new THREE.Color("#ffffff"), 0.35) : new THREE.Color(0x000000),
    ior: preset.ior ?? 1.5,
    transmission,
    transparent: opacity < 1 || transmission > 0,
    opacity,
    emissive: emission > 0 ? new THREE.Color(color) : new THREE.Color(0x000000),
    emissiveIntensity: emission,
    side: overrides.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}
