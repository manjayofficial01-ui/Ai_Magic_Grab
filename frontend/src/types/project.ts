export type PipelineStage =
  | "queued"
  | "segmenting"
  | "ocr"
  | "matching_fonts"
  | "inpainting"
  | "ready"
  | "error";

export type InpaintMode = "telea" | "lama" | "flux_erase" | "flux_fill" | "auto";

export type QualityMode = "instant" | "balanced" | "ultra";

/** One ranked alternative background reconstruction (report §14.9). */
export interface BackgroundVariation {
  id: string;
  imageUrl: string;
  engine: string;
  score: number;
  note: string;
}

/** Synthetic shadow parameters (report §16.3/16.4); 0° casts right, 90° down. */
export interface LayerShadowParams {
  directionDeg: number;
  softnessPx: number;
  strength: number;
  supportY: number | null;
  source: "synthetic_contact" | "estimated_cast";
}

/** Reversible tone match of a cutout toward its scene (report §16.5). */
export interface LayerHarmonizationParams {
  strength: number;
  note: string;
}

export interface PolygonPoint {
  x: number;
  y: number;
}

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SurfaceTopology = "planar_angled" | "cylindrical" | "spherical" | "draped_fabric";

export type PrintFinish =
  | "screen_print_matte"
  | "glossy_ceramic_decal"
  | "metallic_foil_stamp"
  | "embossed_debossed"
  | "painted_signage"
  | "glowing_neon";

export interface WarpCorner {
  x: number;
  y: number;
}

/** Text placement on a surface: corners plus edge bend, all in image pixels. */
export interface TextWarp {
  corners: [WarpCorner, WarpCorner, WarpCorner, WarpCorner];
  topArc: number;
  bottomArc: number;
  leftArc: number;
  rightArc: number;
  topology: SurfaceTopology;
  finish: PrintFinish;
  targetMaskUrl: string | null;
  targetLabel: string | null;
  renderState: "draft_preview" | "surface_rendered";
  note: string;
}

export interface FontCandidate {
  family: string;
  source: "google" | "whatfontis" | "mixfont" | "system";
  weight: number;
  style: "normal" | "italic";
  confidence: number;
  googleFontUrl: string | null;
}

export interface BackgroundLayer {
  id: string;
  type: "background";
  name: string;
  imageUrl: string;
  cleanPlateUrl: string | null;
  combinedMaskUrl: string | null;
  /** 0 means the plate is the untouched original. Each rebuild adds one. */
  plateRevision: number;
  /** Regions erased without a layer; they stay removed on every plate rebuild. */
  erasedMaskUrls: string[];
  /** Ranked alternative reconstructions of the plate; click to switch (report §14.9). */
  variations: BackgroundVariation[];
  visible: boolean;
  opacity: number;
}

export type BlendMode =
  | "source-over"
  | "multiply"
  | "screen"
  | "overlay"
  | "darken"
  | "lighten";

export type ShapeKind = "rectangle" | "ellipse" | "triangle" | "line" | "star";

/** Vector object rendered by the editor toolbar and preserved in PSD/SVG exports. */
export interface ShapeDescriptor {
  kind: ShapeKind;
  fill: string;
  stroke: string;
  strokeWidth: number;
  cornerRadius: number;
  sides: number;
  dash: number[];
}

/**
 * The appearance sampled by the Style copy tool, ready to be applied to another
 * layer.
 *
 * `fill` is the common denominator every layer can take: a shape's or text
 * layer's fill colour, or a bitmap layer's tint. It is `null` when the source
 * has no paintable colour. `shape` is present only when the source was a vector
 * shape, so the stroke and geometry can travel with the colour.
 */
export interface CopiedLayerStyle {
  fill: string | null;
  opacity: number;
  shape?: Omit<ShapeDescriptor, "kind" | "fill">;
  /** Cutout layers only: how strongly the colour is applied (1 = full replacement). */
  tintStrength?: number;
}

export type PrintGuidePreset =
  | "none"
  | "thirds"
  | "editorial_12"
  | "bleed_safe"
  | "trifold"
  | "book_spine";

export type Smart3DConfidence = "verified" | "inferred" | "occluded";

export interface Smart3DPartOverride {
  visible?: boolean;
  /** Render-time PBR base colour for this part, `#RRGGBB`. */
  color?: string;
  roughness?: number;
  metalness?: number;
  /** Sand3D material preset id (e.g. "brushed_steel", "oak", "ceramic"). */
  materialPreset?: string | null;
  /** Clearcoat weight 0..1 (from sand3d `coat`). */
  coat?: number;
  /** Fabric sheen weight 0..1 (from sand3d `sheen`). */
  sheen?: number;
  /** Procedural tileable pattern id (e.g. "perlin", "strands", "creases", "bubbles", "stripes"). */
  texturePattern?: string | null;
  /** Manual nudge applied on top of the explode offset. */
  manualOffset?: [number, number, number];
}

export interface Smart3DCamera {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

/** Lighting rig for a 3D Smart Layer. All fields are plain numbers so the layer stays diffable. */
export interface Smart3DLighting {
  /** Key light azimuth around Y, degrees. */
  keyAzimuth: number;
  /** Key light elevation above the horizon, degrees. */
  keyElevation: number;
  keyIntensity: number;
  ambientIntensity: number;
  /** Cool fill light intensity; older documents fall back to the engine default. */
  fillIntensity?: number;
  /** Back rim light intensity; older documents fall back to the engine default. */
  rimIntensity?: number;
  /** Render the ground shadow-catcher pass. */
  shadow: boolean;
}

/**
 * A 3D Smart Layer: a procedural Three.js model that renders itself into the
 * layer's bitmap. `imageUrl` holds the last rendered frame; this object holds
 * the diffable state that produced it. Nothing here is a mesh file — the model
 * is rebuilt from its factory + spec on every render.
 */
export interface Smart3DLayerData {
  /** Catalog id of the procedural factory, e.g. "camera-lens". */
  modelId: string;
  /** ObjectSculptSpec-style parameters (parts, rims, colours) the factory reads. */
  spec: Record<string, unknown>;
  camera: Smart3DCamera;
  /** 0 = assembled, 1 = fully exploded. */
  explodeFactor: number;
  /** Kinematic joint pose values keyed by joint name (degrees or model units). */
  jointValues?: Record<string, number>;
  partOverrides: Record<string, Smart3DPartOverride>;
  /**
   * Display confidence per part. Derived from the numeric evidence below —
   * upstream records confidence as a number, not as this tri-state.
   */
  regionConfidence: Record<string, Smart3DConfidence>;
  /** Numeric per-part confidence (0..1) in the shape upstream records it. */
  partConfidence?: Record<string, number>;
  selectedPartId?: string | null;
  /** Monotonic counter; the renderer redraws when it changes. */
  revision: number;
  /** Lighting rig; older documents fall back to the engine defaults. */
  lighting?: Smart3DLighting;
  /** Upstream contract version the factory targets, e.g. "2.5.0". */
  contractVersion?: string;
}

export interface ObjectLayer {
  id: string;
  type: "object";
  name: string;
  imageUrl: string;
  maskUrl: string;
  x: number;
  blendMode?: BlendMode;
  brightness?: number;
  contrast?: number;
  saturation?: number;
  y: number;
  width: number;
  height: number;
  originalBbox: BoundingBox;
  rotation: number;
  scaleX: number;
  scaleY: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  confidence: number;
  /** Render-time recolor of the cutout. `null` keeps the original pixels. */
  tint: string | null;
  /** How strongly the tint covers the cutout, 0..1. */
  tintStrength: number;
  sourcePrompt: string;
  /** Layer the object was separated from. Selecting the source never selects this object. */
  sourceLayerId?: string | null;
  /** Human-readable prompt used for text-driven selection, when applicable. */
  extractionPrompt?: string | null;
  /** IDs of layers consumed by a merge operation. */
  mergedLayerIds?: string[];
  /** Set for vector shapes created by the editor toolbar. */
  shape?: ShapeDescriptor | null;
  /** Separate synthetic shadow asset rendered beneath the object (report §16.1). */
  shadowUrl?: string | null;
  /** Shadow parameters; null when the layer has no synthetic shadow. */
  shadow?: LayerShadowParams | null;
  /** Pristine cutout kept while a reversible tone match replaces `imageUrl` (report §16.5). */
  originalImageUrl?: string | null;
  /** Present when a reversible lighting/tone match is applied to this object. */
  harmonization?: LayerHarmonizationParams | null;
  /** Mean tonal relative depth (0..1, higher = closer) at extraction time (report §15.4). */
  relativeDepth?: number | null;
  /** Set for 3D Smart Layers rendered from a procedural Three.js factory. */
  smart3d?: Smart3DLayerData | null;
  /** How this object entered the document. */
  origin?: "extraction" | "shape" | "upload" | "text" | "smart3d";
}

export interface TextLayer {
  id: string;
  type: "text";
  name: string;
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  polygon: PolygonPoint[];
  rotation: number;
  fontSize: number;
  fontFamily: string;
  fontWeight: number;
  fontStyle: "normal" | "italic";
  /**
   * Paint colour, or `null` for Fill: None. A no-fill text layer keeps its
   * box, spacing and mask so the wording can be re-inked later; it simply
   * paints nothing, matching InDesign's Fill: None behaviour.
   */
  fill: string | null;
  align: "left" | "center" | "right";
  lineHeight: number;
  letterSpacing: number;
  opacity: number;
  visible: boolean;
  locked: boolean;
  maskUrl: string;
  confidence: number;
  matchedFonts: FontCandidate[];
  /** Original pixels kept when Unflatten converts raster text to a live layer. */
  backupImageUrl?: string | null;
  /** Set when the text is warped onto an object surface. */
  warp: TextWarp | null;
}

export type EditableLayer = ObjectLayer | TextLayer;

/** A white-circle pin over one detected object region. */
export interface Hotspot {
  id: string;
  label: string;
  source: "auto_scan" | "user_pin";
  x: number;
  y: number;
  width: number;
  height: number;
  /** Interior anchor for the white circle, in image pixels. */
  point: PolygonPoint;
  maskUrl: string;
  confidence: number;
  visible: boolean;
}

/** One scoped edit turn. `previousEditId` chains turns. */
export interface ScopedEdit {
  id: string;
  instruction: string;
  hotspotIds: string[];
  maskUrl: string;
  layerIds: string[];
  previousEditId: string | null;
  note: string;
  createdAt: string;
}

export type ExtractionStepTool =
  | "grab_object"
  | "erase_object"
  | "grab_text"
  | "text_select"
  | "auto_detect_objects"
  | "remove_background"
  | "extract_all"
  | "re_inpaint"
  | "apply_hotspots"
  | "scoped_edit"
  | string;

/** One typed AI operation. Results are IDs/asset refs, never a full snapshot. */
export interface ExtractionStep {
  id: string;
  jobId: string;
  tool: ExtractionStepTool;
  label: string;
  params: Record<string, unknown>;
  resultLayerIds: string[];
  resultAssetRefs: string[];
  removedHotspotIds: string[];
  beforeLayerOrder: string[];
  beforeHotspotIds?: string[];
  beforeRemovedObjects?: Record<string, unknown>[];
  beforeRemovedTexts?: Record<string, unknown>[];
  beforeRemovedHotspots?: Record<string, unknown>[];
  beforeBackground: Record<string, unknown>;
  afterBackground: Record<string, unknown>;
  createdAt: string;
  note: string;
}

export interface OcrGrabDetection {
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
  confidence: number;
}

/** One ranked alternative selection mask (report §12.4/12.5); Tab cycles them. */
export interface SelectionCandidate {
  maskPng: string;
  score: number;
  factors: Record<string, number>;
  area: number;
  bbox: BoundingBox;
  label: string;
  note: string;
}

export interface SelectionPreviewResponse {
  maskPng: string;
  label: string;
  confidence: number;
  area: number;
  bbox: BoundingBox;
  note: string;
  candidates: SelectionCandidate[];
  selectedIndex: number;
}

export interface PerspectiveScaleResponse {
  suggestedScale: number;
  sourceDepth: number;
  destDepth: number;
  note: string;
}

export interface ShadowLayerRequest {
  layerId: string;
  directionDeg?: number | null;
  softnessPx?: number | null;
  strength?: number | null;
  remove?: boolean;
}

export interface HarmonizeLayerRequest {
  layerId: string;
  strength?: number;
  remove?: boolean;
}

export interface ProjectDocument {
  id: string;
  version: 1;
  name: string;
  width: number;
  height: number;
  originalImageUrl: string;
  background: BackgroundLayer;
  objects: ObjectLayer[];
  texts: TextLayer[];
  layerOrder: string[];
  status: PipelineStage;
  activeJobId: string | null;
  errorMessage: string | null;
  dilationRadius: number;
  inpaintMode: InpaintMode;
  /** Extraction quality ladder (report §20.2): instant | balanced | ultra. */
  qualityMode: QualityMode;
  hotspots: Hotspot[];
  scopedEdits: ScopedEdit[];
  /** Older saved projects have no typed step history. */
  steps?: ExtractionStep[];
  createdAt: string;
  updatedAt: string;
}

export interface UnflattenProvenanceItem {
  layerId: string;
  name: string;
  kind: "raster" | "live_text" | "filled";
  badge: string;
  note: string;
}

export interface UnflattenMetrics {
  width: number;
  height: number;
  layerCount: number;
  textCount: number;
  recompositeMae: number | null;
  recompositeP99: number | null;
  durationSeconds: number;
}

export interface UnflattenStageResponse {
  stageId: string;
  projectId: string;
  mode: "text" | "design";
  engine: string;
  engineLabel: string;
  provider: string;
  createdAt: string;
  expiresAt: string;
  preview: ProjectDocument;
  provenance: UnflattenProvenanceItem[];
  metrics: UnflattenMetrics;
  warnings: string[];
  costEstimateUsd: number | null;
  costNote: string;
  imageLeftDevice: boolean;
  note: string;
}

export interface UnflattenEngineInfo {
  id: string;
  label: string;
  provider: string;
  available: boolean;
  detail: string;
  needsKey: string;
  priceNote: string;
  estimatedUsd: number;
  maxLayers: number;
  level: "raster";
}

export interface UnflattenCapabilities {
  textAvailable: boolean;
  textDetail: string;
  offlineEngine: boolean;
  engines: UnflattenEngineInfo[];
  note: string;
}

export interface BridgeManifestResponse {
  version: string;
  mode: string;
  baseUrl: string;
  authHeader: string;
  authModes: string[];
  keyCustody: string;
  endpoints: string[];
  corsNote: string;
}

export interface JobStatusResponse {
  jobId: string;
  projectId: string;
  stage: PipelineStage;
  progress: number;
  message: string;
  error: string | null;
  project: ProjectDocument | null;
}

export interface DepthPreview {
  depthUrl: string;
  normalUrl: string;
  width: number;
  height: number;
  note: string;
}

export interface BatchItemStatus {
  filename: string;
  projectId: string | null;
  stage: PipelineStage;
  progress: number;
  message: string;
  error: string | null;
  objectCount: number;
  textCount: number;
}

export interface BatchStatusResponse {
  batchId: string;
  stage: "running" | "ready" | "error";
  total: number;
  completed: number;
  items: BatchItemStatus[];
}

export interface PointPrompt {
  x: number;
  y: number;
  label?: 0 | 1;
}

export interface BoxPrompt {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PolygonPrompt {
  points: PolygonPoint[];
}
