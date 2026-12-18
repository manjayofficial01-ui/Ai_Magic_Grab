import * as THREE from "three";
import { createFactoryAdapter, type ProceduralModelRuntime } from "./contract";
import type { Smart3DJointSpec } from "./joints";
import {
  DEFAULT_SAND3D_CODE,
  compileSand3DProgram,
} from "./sand3dProgram";
import { OBJECT_SILHOUETTE_DEF } from "./silhouette";
import { specColor, specNumber, type Smart3DModelDef } from "./types";

/**
 * Procedural model factories.
 *
 * Every factory is pure Three.js — no DOM, no imports beyond `three` — and
 * follows the img2threejs v2.5.0 output contract: `create<Name>Model(spec,
 * options)` returns a `THREE.Group` whose `userData.sculptRuntime` exposes
 * `nodes`, `meshes`, `sockets`, `colliders` and `destructionGroups`. Geometry
 * is rebuilt from primitives on every render; nothing is fetched.
 *
 * Construction follows the v2.5.0 "editable procedural details" methods
 * (`grimoire/build/detail_construction.md`, `grimoire/build/studies/`):
 * stepped **hollow** rims revolved from a closed lathe profile, plates with
 * **real** cutouts via `THREE.Shape.holes`, and repeating details emitted as
 * `THREE.InstancedMesh` rather than duplicated meshes.
 */

const TO_Z = Math.PI / 2;
const TAU = Math.PI * 2;

function partGroup(id: string, x = 0, y = 0, z = 0): THREE.Group {
  const group = new THREE.Group();
  group.name = id;
  group.userData.partId = id;
  group.position.set(x, y, z);
  return group;
}

function metal(
  color: string,
  metalness: number,
  roughness: number,
  doubleSided = false
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    metalness,
    roughness,
    side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
  });
}

function glass(color: string): THREE.MeshPhysicalMaterial {
  return new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(color),
    metalness: 0,
    roughness: 0.04,
    transparent: true,
    opacity: 0.42,
    clearcoat: 1,
    clearcoatRoughness: 0.05,
    side: THREE.DoubleSide,
  });
}

/**
 * Revolves a closed `[radius, z]` profile around the optical (Z) axis.
 * LatheGeometry revolves around Y, so the geometry is rotated once here and
 * every caller can think in Z.
 */
function revolve(
  profile: [number, number][],
  material: THREE.Material,
  segments: number
): THREE.Mesh {
  const outline = profile.map(([r, z]) => new THREE.Vector2(r, z));
  const geometry = new THREE.LatheGeometry(outline, segments);
  geometry.rotateX(TO_Z);
  return new THREE.Mesh(geometry, material);
}

/**
 * Builds a closed stepped-rim profile: an outer wall made of radius steps,
 * then back down the bore so the rim is genuinely hollow rather than a solid
 * cylinder with a darker disc painted on the end.
 */
function steppedRimProfile(
  steps: { r: number; z0: number; z1: number }[],
  bore: number
): [number, number][] {
  const outer: [number, number][] = [];
  for (const step of steps) outer.push([step.r, step.z0], [step.r, step.z1]);
  const first = steps[0];
  const last = steps[steps.length - 1];
  return [...outer, [bore, last.z1], [bore, first.z0], [first.r, first.z0]];
}

/** Flattened spherical dome facing +Z (or -Z when `flip`). */
function dome(radius: number, flatten: number, flip = false): THREE.SphereGeometry {
  const geo = new THREE.SphereGeometry(radius, 48, 24, 0, TAU, 0, Math.PI / 2);
  geo.scale(1, flatten, 1);
  geo.rotateX(flip ? -TO_Z : TO_Z);
  return geo;
}

/**
 * A plate with real cutouts: an optional central bore plus any number of
 * perforation rings, cut with `THREE.Shape.holes` and extruded. Holes wind
 * clockwise against the counter-clockwise outer contour, which is what
 * `ShapeGeometry`/`ExtrudeGeometry` require.
 */
function perforatedPlate(options: {
  outerRadius: number;
  bore?: number;
  rings: { radius: number; count: number; holeRadius: number; phase?: number }[];
  depth: number;
  material: THREE.Material;
  curveSegments?: number;
}): THREE.Mesh {
  const shape = new THREE.Shape();
  shape.absarc(0, 0, options.outerRadius, 0, TAU, false);

  if (options.bore && options.bore > 0) {
    const bore = new THREE.Path();
    bore.absarc(0, 0, options.bore, 0, TAU, true);
    shape.holes.push(bore);
  }
  for (const ring of options.rings) {
    for (let i = 0; i < ring.count; i += 1) {
      const angle = (ring.phase ?? 0) + (i / ring.count) * TAU;
      const hole = new THREE.Path();
      hole.absarc(
        Math.cos(angle) * ring.radius,
        Math.sin(angle) * ring.radius,
        ring.holeRadius,
        0,
        TAU,
        true
      );
      shape.holes.push(hole);
    }
  }

  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: options.depth,
    bevelEnabled: true,
    bevelSize: 0.008,
    bevelThickness: 0.008,
    bevelSegments: 1,
    curveSegments: options.curveSegments ?? 48,
  });
  geometry.translate(0, 0, -options.depth / 2);
  return new THREE.Mesh(geometry, options.material);
}

/**
 * Repeating detail as one `InstancedMesh` — the repeater pattern the v2.5.0
 * emitter uses for clustered parts, so a 36-rib grip costs one draw call and
 * one geometry instead of 36 of each.
 */
function instancedRing(options: {
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  count: number;
  radius: number;
  z?: number;
  phase?: number;
}): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(options.geometry, options.material, options.count);
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3(1, 1, 1);
  const axis = new THREE.Vector3(0, 0, 1);
  for (let i = 0; i < options.count; i += 1) {
    const angle = (options.phase ?? 0) + (i / options.count) * TAU;
    position.set(Math.cos(angle) * options.radius, Math.sin(angle) * options.radius, options.z ?? 0);
    quaternion.setFromAxisAngle(axis, angle);
    matrix.compose(position, quaternion, scale);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  return mesh;
}

function socket(id: string, x = 0, y = 0, z = 0): THREE.Object3D {
  const node = new THREE.Object3D();
  node.name = id;
  node.userData.socketId = id;
  node.position.set(x, y, z);
  return node;
}

function attachRuntime(
  root: THREE.Group,
  runtime: ProceduralModelRuntime
): THREE.Group {
  root.userData.sculptRuntime = runtime;
  return root;
}

// --------------------------------------------------------------------------- lens

/**
 * A camera zoom lens, coaxial along Z: mount → barrel → focus ring → aperture
 * ring → front ring → front glass, with a rear element.
 *
 * - barrel / front ring / mount are stepped **hollow** rims (closed lathe
 *   profiles with a real bore), not solid cylinders;
 * - the aperture ring is a plate with real cut-outs (`Shape.holes`);
 * - the focus-ring grip ribs are an `InstancedMesh` repeater.
 */
export function createCameraLensModel(
  spec: Record<string, unknown>,
  options: { quality?: "interactive" | "final" } = {}
): THREE.Group {
  const segments = options.quality === "final" ? 96 : 56;
  const accent = specColor(spec, "accentColor", "#c8452d");
  const body = specColor(spec, "bodyColor", "#23272e");
  const ring = specColor(spec, "ringColor", "#14161a");
  const rimSteps = Math.round(specNumber(spec, "rimSteps", 3, 1, 6));
  const ribs = Math.round(specNumber(spec, "ribs", 36, 8, 72));
  const apertureHoles = Math.round(specNumber(spec, "apertureHoles", 8, 0, 24));

  const root = new THREE.Group();
  root.name = "camera-lens";

  const nodes: Record<string, THREE.Object3D> = {};
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};

  const addPart = (
    id: string,
    z: number,
    primary: THREE.Mesh,
    weight: number,
    extra: THREE.Object3D[] = []
  ): THREE.Group => {
    const group = partGroup(id, 0, 0, z);
    group.userData.explodeWeight = weight;
    group.add(primary, ...extra);
    root.add(group);
    nodes[id] = group;
    meshes[id] = primary;
    colliders[id] = primary;
    return group;
  };

  // Mount (rear) — hollow bayonet ring.
  const mountMesh = revolve(
    steppedRimProfile(
      [
        { r: 1.0, z0: -0.16, z1: -0.06 },
        { r: 0.95, z0: -0.06, z1: 0.16 },
      ],
      0.72
    ),
    metal("#3a3f47", 0.95, 0.35, true),
    segments
  );
  addPart("mount", -1.55, mountMesh, 1.0);

  // Barrel — stepped outer wall with a real bore.
  const barrelMesh = revolve(
    steppedRimProfile(
      [
        { r: 1.28, z0: -0.75, z1: -0.15 },
        { r: 1.22, z0: -0.15, z1: 0.75 },
      ],
      1.02
    ),
    metal(body, 0.85, 0.3, true),
    segments
  );
  addPart("barrel", -0.55, barrelMesh, 0.8, [
    // Iris: an opaque stop with a real central opening, so the hollow barrel
    // reads as an optical assembly instead of an empty pipe.
    (() => {
      const iris = perforatedPlate({
        outerRadius: 1.03,
        bore: 0.34,
        rings: [],
        depth: 0.04,
        material: metal("#0c0d10", 0.4, 0.7, true),
        curveSegments: 32,
      });
      iris.position.z = 0.3;
      return iris;
    })(),
  ]);

  // Focus ring — rubber grip with instanced ribs.
  const focusSleeve = revolve(
    steppedRimProfile([{ r: 1.36, z0: -0.25, z1: 0.25 }], 1.2),
    metal(ring, 0.1, 0.85, true),
    segments
  );
  const ribGeometry = new THREE.BoxGeometry(0.06, 0.035, 0.44);
  const ribMaterial = metal("#2a2d33", 0.2, 0.8);
  const ribRepeater = instancedRing({
    geometry: ribGeometry,
    material: ribMaterial,
    count: ribs,
    radius: 1.375,
  });
  // `rimSteps` still drives concentric ridges, so existing documents keep working.
  const ridgeExtras: THREE.Object3D[] = [];
  for (let i = 0; i < rimSteps; i += 1) {
    const t = (i + 0.5) / rimSteps;
    const ridge = revolve(
      steppedRimProfile([{ r: 1.395, z0: -0.025, z1: 0.025 }], 1.34),
      metal("#2a2d33", 0.2, 0.8, true),
      segments
    );
    ridge.position.z = (t - 0.5) * 0.42;
    ridgeExtras.push(ridge);
  }
  addPart("focus-ring", 0.38, focusSleeve, 0.62, [ribRepeater, ...ridgeExtras]);

  // Aperture ring — plate with real cut-outs around the barrel.
  const apertureMesh = perforatedPlate({
    outerRadius: 1.33,
    bore: 1.04,
    rings:
      apertureHoles > 0
        ? [{ radius: 1.19, count: apertureHoles, holeRadius: 0.045, phase: Math.PI / apertureHoles }]
        : [],
    depth: 0.26,
    material: metal(accent, 0.7, 0.35, true),
    curveSegments: segments,
  });
  addPart("aperture-ring", 0.78, apertureMesh, 0.5);

  // Front ring — stepped hollow rim with a bevelled lip.
  const frontRingMesh = revolve(
    steppedRimProfile(
      [
        { r: 1.3, z0: -0.15, z1: 0.02 },
        { r: 1.24, z0: 0.02, z1: 0.15 },
      ],
      1.0
    ),
    metal(body, 0.9, 0.25, true),
    segments
  );
  addPart("front-ring", 1.05, frontRingMesh, 0.44);

  // Front glass
  const frontGlassMesh = new THREE.Mesh(dome(0.98, 0.32), glass("#8fb6d9"));
  addPart("front-glass", 0.96, frontGlassMesh, 0.3);

  // Rear glass
  const rearGlassMesh = new THREE.Mesh(dome(0.7, 0.3, true), glass("#8fb6d9"));
  addPart("rear-glass", -1.42, rearGlassMesh, 1.08);

  // Sockets: the optical axis defines the coaxial explode direction.
  sockets["optical-axis"] = socket("optical-axis");
  sockets["mount-face"] = socket("mount-face", 0, 0, -1.72);
  sockets["front-element"] = socket("front-element", 0, 0, 1.2);
  root.add(sockets["optical-axis"], sockets["mount-face"], sockets["front-element"]);

  const destructionGroups: Record<string, THREE.Object3D[]> = {
    optics: [nodes["front-glass"], nodes["rear-glass"]],
    housing: [nodes.barrel, nodes.mount, nodes["front-ring"]],
    controls: [nodes["focus-ring"], nodes["aperture-ring"]],
  };

  root.userData.joints = [
    {
      name: "focus_turn",
      partId: "focus-ring",
      kind: "continuous",
      pivot: [0, 0, 0],
      axis: [0, 0, 1],
    },
    {
      name: "aperture_turn",
      partId: "aperture-ring",
      kind: "revolute",
      pivot: [0, 0, 0],
      axis: [0, 0, 1],
      range: [-45, 45],
    },
  ] satisfies Smart3DJointSpec[];

  return attachRuntime(root, { nodes, meshes, sockets, colliders, destructionGroups });
}

// --------------------------------------------------------------------------- radio

/**
 * A pocket radio, radial explode: body, speaker grille, tuning dial, knob and
 * antenna. The speaker panel is a plate with real perforations cut through it
 * (`Shape.holes`) over a recessed dark backing, and the dial's tick marks are
 * an `InstancedMesh` repeater.
 */
export function createPocketRadioModel(
  spec: Record<string, unknown>,
  options: { quality?: "interactive" | "final" } = {}
): THREE.Group {
  const segments = options.quality === "final" ? 96 : 56;
  const shell = specColor(spec, "bodyColor", "#d9d2c5");
  const accent = specColor(spec, "accentColor", "#2f6f8f");
  const grille = specColor(spec, "grilleColor", "#3b3f46");
  const grilleRings = Math.round(specNumber(spec, "grilleRings", 3, 1, 6));
  const dialTicks = Math.round(specNumber(spec, "dialTicks", 24, 0, 60));

  const root = new THREE.Group();
  root.name = "pocket-radio";

  const nodes: Record<string, THREE.Object3D> = {};
  const meshes: Record<string, THREE.Mesh> = {};
  const sockets: Record<string, THREE.Object3D> = {};
  const colliders: Record<string, unknown> = {};

  const addPart = (
    id: string,
    x: number,
    y: number,
    z: number,
    primary: THREE.Mesh,
    weight: number,
    extra: THREE.Object3D[] = []
  ): THREE.Group => {
    const group = partGroup(id, x, y, z);
    group.userData.explodeWeight = weight;
    group.add(primary, ...extra);
    root.add(group);
    nodes[id] = group;
    meshes[id] = primary;
    colliders[id] = primary;
    return group;
  };

  // Body (stays put when exploded)
  const bodyMesh = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.5, 0.9), metal(shell, 0.05, 0.6));
  addPart("body", 0, 0, 0, bodyMesh, 0);

  // Speaker — perforated plate over a recessed backing.
  const perforationRings = [];
  for (let i = 0; i < grilleRings; i += 1) {
    const radius = 0.42 - i * (0.34 / grilleRings);
    perforationRings.push({
      radius,
      count: 6 * (i + 1),
      holeRadius: Math.max(0.018, 0.04 - i * 0.006),
      phase: i * 0.35,
    });
  }
  const speakerPlate = perforatedPlate({
    outerRadius: 0.52,
    rings: perforationRings,
    depth: 0.1,
    material: metal(grille, 0.8, 0.4, true),
    curveSegments: 32,
  });
  const backing = new THREE.Mesh(
    new THREE.CircleGeometry(0.5, 48),
    metal("#101214", 0.2, 0.9)
  );
  backing.position.z = -0.07;
  addPart("speaker", -0.55, 0.05, 0.5, speakerPlate, 1.0, [backing]);

  // Tuning dial with instanced tick marks.
  const dialMesh = revolve(
    steppedRimProfile([{ r: 0.3, z0: -0.05, z1: 0.05 }], 0.0),
    metal(accent, 0.3, 0.45, true),
    segments
  );
  const tickExtras: THREE.Object3D[] = [];
  if (dialTicks > 0) {
    tickExtras.push(
      instancedRing({
        geometry: new THREE.BoxGeometry(0.05, 0.012, 0.012),
        material: metal("#f5f1e6", 0.1, 0.5),
        count: dialTicks,
        radius: 0.24,
        z: 0.056,
      })
    );
  }
  addPart("dial", 0.55, 0.3, 0.5, dialMesh, 1.0, tickExtras);

  // Knob
  const knobMesh = revolve(
    steppedRimProfile([{ r: 0.18, z0: -0.08, z1: 0.08 }], 0.0),
    metal("#8a8f98", 0.9, 0.3, true),
    segments
  );
  addPart("knob", 0.55, -0.3, 0.5, knobMesh, 0.95);

  // Antenna
  const antennaMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.045, 0.045, 1.9, 24),
    metal("#9aa1ab", 0.95, 0.25)
  );
  addPart("antenna", 1.05, 1.55, -0.2, antennaMesh, 1.0);

  sockets["body-centre"] = socket("body-centre");
  sockets["front-face"] = socket("front-face", 0, 0, 0.45);
  root.add(sockets["body-centre"], sockets["front-face"]);

  const destructionGroups: Record<string, THREE.Object3D[]> = {
    enclosure: [nodes.body],
    frontPanel: [nodes.speaker, nodes.dial, nodes.knob],
    antenna: [nodes.antenna],
  };

  root.userData.joints = [
    {
      name: "dial_turn",
      partId: "dial",
      kind: "continuous",
      pivot: [0, 0, 0],
      axis: [0, 0, 1],
    },
    {
      name: "knob_turn",
      partId: "knob",
      kind: "continuous",
      pivot: [0, 0, 0],
      axis: [0, 0, 1],
      follows: "dial_turn",
      ratio: 2.0,
    },
    {
      name: "antenna_slide",
      partId: "antenna",
      kind: "prismatic",
      pivot: [0, 0, 0],
      axis: [0, 1, 0],
      range: [0, 1.2],
    },
  ] satisfies Smart3DJointSpec[];

  return attachRuntime(root, { nodes, meshes, sockets, colliders, destructionGroups });
}

// --------------------------------------------------------------------------- sand3d program

export function createSand3DProgramModel(
  spec: Record<string, unknown>,
  _options: { quality?: "interactive" | "final" } = {}
): THREE.Group {
  const code = typeof spec.code === "string" && spec.code.trim() ? spec.code : DEFAULT_SAND3D_CODE;
  const compiled = compileSand3DProgram(code);
  return compiled.root;
}

// --------------------------------------------------------------------------- catalog

const CATALOG_NOTE =
  "Hand-authored demo geometry, not a photo reconstruction. Confidence values are illustrative.";

export const SMART3D_MODEL_DEFS: Smart3DModelDef[] = [
  {
    id: "camera-lens",
    label: "Camera lens",
    description: "Coaxial zoom lens with stepped hollow rims, a cut-out aperture ring and glass elements.",
    explodeMode: "coaxial",
    parts: ["front-glass", "front-ring", "aperture-ring", "focus-ring", "barrel", "mount", "rear-glass"],
    defaultSpec: {
      accentColor: "#c8452d",
      bodyColor: "#23272e",
      ringColor: "#14161a",
      rimSteps: 3,
      ribs: 36,
      apertureHoles: 8,
    },
    specParams: [
      { key: "rimSteps", label: "Rim steps", min: 1, max: 6, step: 1, integer: true },
      { key: "ribs", label: "Grip ribs", min: 8, max: 72, step: 1, integer: true },
      { key: "apertureHoles", label: "Aperture holes", min: 0, max: 24, step: 1, integer: true },
    ],
    specColors: [
      { key: "accentColor", label: "Accent" },
      { key: "bodyColor", label: "Body" },
      { key: "ringColor", label: "Ring" },
    ],
    defaultCamera: { position: [3.1, 1.7, 4.6], target: [0, 0, 0], fov: 35 },
    create: createFactoryAdapter(createCameraLensModel, "spec"),
    arity: "spec",
    provenance: { generator: "app-catalog", contractVersion: "2.5.0", pass: null, draft: false, note: CATALOG_NOTE },
    partEvidence: {
      "front-glass": { confidence: 0.9 },
      "front-ring": { confidence: 0.88 },
      "aperture-ring": { confidence: 0.82 },
      "focus-ring": { confidence: 0.86 },
      barrel: { confidence: 0.84 },
      mount: { confidence: 0.55, geometrySource: "agent-inferred" },
      "rear-glass": { confidence: 0.3, geometrySource: "agent-inferred" },
    },
    unknowns: ["Rear element and mount face are not visible in a front three-quarter product photo."],
    axisSocketId: "optical-axis",
  },
  {
    id: "pocket-radio",
    label: "Pocket radio",
    description: "Retro pocket radio with a perforated speaker panel, dial, knob and antenna.",
    explodeMode: "radial",
    parts: ["antenna", "dial", "knob", "speaker", "body"],
    defaultSpec: {
      bodyColor: "#d9d2c5",
      accentColor: "#2f6f8f",
      grilleColor: "#3b3f46",
      grilleRings: 3,
      dialTicks: 24,
    },
    specParams: [
      { key: "grilleRings", label: "Grille rings", min: 1, max: 6, step: 1, integer: true },
      { key: "dialTicks", label: "Dial ticks", min: 0, max: 60, step: 1, integer: true },
    ],
    specColors: [
      { key: "bodyColor", label: "Body" },
      { key: "accentColor", label: "Accent" },
      { key: "grilleColor", label: "Grille" },
    ],
    defaultCamera: { position: [3.4, 2.1, 4.8], target: [0, 0.35, 0], fov: 35 },
    create: createFactoryAdapter(createPocketRadioModel, "spec"),
    arity: "spec",
    provenance: { generator: "app-catalog", contractVersion: "2.5.0", pass: null, draft: false, note: CATALOG_NOTE },
    partEvidence: {
      antenna: { confidence: 0.9 },
      dial: { confidence: 0.85 },
      knob: { confidence: 0.82 },
      speaker: { confidence: 0.88 },
      body: { confidence: 0.6, geometrySource: "agent-inferred" },
    },
    unknowns: ["Rear panel and battery door are not visible in the reference framing."],
  },
  {
    id: "sand3d-program",
    label: "Sand3D Program",
    description: "Parametric 3D assembly compiled safely from sand3d Python code with materials and joints.",
    explodeMode: "radial",
    parts: ["base", "stem", "arm", "shade"],
    defaultSpec: {
      code: DEFAULT_SAND3D_CODE,
      activeExample: "lamp",
    },
    specCodeKey: "code",
    defaultCamera: { position: [2.8, 1.9, 4.2], target: [0, 0.2, 0], fov: 36 },
    create: createFactoryAdapter(createSand3DProgramModel, "spec"),
    arity: "spec",
    provenance: {
      generator: "app-catalog",
      contractVersion: "2.5.0",
      pass: null,
      draft: false,
      note: "Compiled locally by the AST-gated sand3d Three.js runtime (zero eval, no Blender process required).",
    },
    partEvidence: {
      base: { confidence: 0.95 },
      stem: { confidence: 0.95 },
      arm: { confidence: 0.95 },
      shade: { confidence: 0.95 },
    },
    unknowns: [],
  },
  OBJECT_SILHOUETTE_DEF,
];
