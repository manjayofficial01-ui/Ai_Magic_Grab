from __future__ import annotations

from datetime import datetime, timezone
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class PipelineStage(str, Enum):
    QUEUED = "queued"
    SEGMENTING = "segmenting"
    OCR = "ocr"
    MATCHING_FONTS = "matching_fonts"
    INPAINTING = "inpainting"
    READY = "ready"
    ERROR = "error"


class InpaintMode(str, Enum):
    TELEA = "telea"
    LAMA = "lama"
    FLUX_ERASE = "flux_erase"
    FLUX_FILL = "flux_fill"
    # Automatic routing: the pipeline classifies the hole's surroundings (report §14.5)
    # and picks the engine — OpenCV for tiny defects, LaMa for texture, hosted generative
    # for complex semantic scenes when a key is configured.
    AUTO = "auto"


class BackgroundVariation(BaseModel):
    """One ranked alternative reconstruction of the background plate (report §14.9).

    The plate uses the best-scoring candidate; the runners-up stay on the document so
    the user can switch reconstructions with one click instead of re-running a model.
    """

    model_config = ConfigDict(populate_by_name=True)

    id: str
    image_url: str = Field(alias="imageUrl")
    engine: str
    score: float = Field(ge=0.0, le=1.0)
    note: str = ""


class LayerShadowParams(BaseModel):
    """Synthetic shadow parameters (report §16.3/16.4).

    `direction_deg` is the shadow offset direction in image coordinates (x right,
    y down): 0° casts right, 90° casts down. The shadow is a separate renderable
    asset under the object, never baked into the object's own pixels.
    """

    model_config = ConfigDict(populate_by_name=True)

    direction_deg: float = Field(default=90.0, alias="directionDeg")
    softness_px: float = Field(default=12.0, ge=0.0, le=200.0, alias="softnessPx")
    strength: float = Field(default=0.8, ge=0.0, le=1.0)
    support_y: float | None = Field(default=None, alias="supportY")
    source: Literal["synthetic_contact", "estimated_cast"] = "synthetic_contact"


class LayerHarmonizationParams(BaseModel):
    """Reversible scene tone match applied to a cutout (report §16.5).

    The original cutout asset is preserved on ``ObjectLayer.original_image_url``
    so the match can always be reverted or re-applied without stacking edits.
    """

    model_config = ConfigDict(populate_by_name=True)

    strength: float = Field(default=0.35, ge=0.0, le=1.0)
    note: str = ""


class PolygonPoint(BaseModel):
    x: float
    y: float


SurfaceTopology = Literal["planar_angled", "cylindrical", "spherical", "draped_fabric"]
PrintFinish = Literal[
    "screen_print_matte",
    "glossy_ceramic_decal",
    "metallic_foil_stamp",
    "embossed_debossed",
    "painted_signage",
    "glowing_neon",
]


class TextWarp(BaseModel):
    """Surface placement for a text layer.

    The 4 corners are image pixels in TL, TR, BR, BL order. The arc values bend
    each edge as a share of the box size, so one grid fits any zoom level.
    """

    model_config = ConfigDict(populate_by_name=True)

    corners: list[PolygonPoint] = Field(min_length=4, max_length=4)
    top_arc: float = Field(default=0.0, ge=-0.5, le=0.5, alias="topArc")
    bottom_arc: float = Field(default=0.0, ge=-0.5, le=0.5, alias="bottomArc")
    left_arc: float = Field(default=0.0, ge=-0.5, le=0.5, alias="leftArc")
    right_arc: float = Field(default=0.0, ge=-0.5, le=0.5, alias="rightArc")
    topology: SurfaceTopology = "planar_angled"
    finish: PrintFinish = "screen_print_matte"
    target_mask_url: str | None = Field(default=None, alias="targetMaskUrl")
    target_label: str | None = Field(default=None, alias="targetLabel")
    render_state: Literal["draft_preview", "surface_rendered"] = Field(
        default="draft_preview", alias="renderState"
    )
    note: str = ""


class BoundingBox(BaseModel):
    x: float
    y: float
    width: float = Field(ge=1.0)
    height: float = Field(ge=1.0)


class FontCandidate(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    family: str
    source: Literal["google", "whatfontis", "mixfont", "system"]
    weight: int = 400
    style: Literal["normal", "italic"] = "normal"
    confidence: float = Field(ge=0.0, le=1.0)
    google_font_url: str | None = Field(default=None, alias="googleFontUrl")


class BackgroundLayer(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str = "background"
    type: Literal["background"] = "background"
    name: str = "Background"
    image_url: str = Field(alias="imageUrl")
    clean_plate_url: str | None = Field(default=None, alias="cleanPlateUrl")
    combined_mask_url: str | None = Field(default=None, alias="combinedMaskUrl")
    # How many times the plate was rebuilt. 0 means the plate is the untouched original.
    plate_revision: int = Field(default=0, ge=0, alias="plateRevision")
    # Regions erased without a layer. They stay removed on every plate rebuild.
    erased_mask_urls: list[str] = Field(default_factory=list, alias="erasedMaskUrls")
    # Ranked alternative reconstructions of the plate (report §14.9). `imageUrl` holds
    # the winner; runners-up live here for one-click background switching.
    variations: list[BackgroundVariation] = Field(default_factory=list)
    visible: bool = True
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)


class Smart3DPartOverride(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    visible: bool | None = None
    color: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    roughness: float | None = Field(default=None, ge=0.0, le=1.0)
    metalness: float | None = Field(default=None, ge=0.0, le=1.0)
    material_preset: str | None = Field(default=None, alias="materialPreset")
    coat: float | None = Field(default=None, ge=0.0, le=1.0)
    sheen: float | None = Field(default=None, ge=0.0, le=1.0)
    texture_pattern: str | None = Field(default=None, alias="texturePattern")
    manual_offset: list[float] | None = Field(default=None, alias="manualOffset")


class Smart3DCamera(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    position: list[float] = Field(min_length=3, max_length=3)
    target: list[float] = Field(min_length=3, max_length=3)
    fov: float = Field(default=35.0, ge=5.0, le=120.0)


class Smart3DLighting(BaseModel):
    """Diffable lighting rig for a 3D Smart Layer."""

    model_config = ConfigDict(populate_by_name=True)

    key_azimuth: float = Field(default=38.0, alias="keyAzimuth")
    key_elevation: float = Field(default=48.0, alias="keyElevation")
    key_intensity: float = Field(default=2.1, ge=0.0, le=4.0, alias="keyIntensity")
    ambient_intensity: float = Field(default=0.75, ge=0.0, le=2.0, alias="ambientIntensity")
    fill_intensity: float | None = Field(default=None, ge=0.0, le=4.0, alias="fillIntensity")
    rim_intensity: float | None = Field(default=None, ge=0.0, le=4.0, alias="rimIntensity")
    shadow: bool = True


class Smart3DLayerData(BaseModel):
    """Diffable state behind a 3D Smart Layer (procedural Three.js model).

    The layer's ``imageUrl`` holds the last rendered frame; this holds the state
    that produced it. No mesh files: the model is rebuilt from its factory + spec.
    """

    model_config = ConfigDict(populate_by_name=True)

    model_id: str = Field(alias="modelId")
    spec: dict[str, Any] = Field(default_factory=dict)
    camera: Smart3DCamera
    explode_factor: float = Field(default=0.0, ge=0.0, le=1.0, alias="explodeFactor")
    joint_values: dict[str, float] = Field(default_factory=dict, alias="jointValues")
    part_overrides: dict[str, Smart3DPartOverride] = Field(
        default_factory=dict, alias="partOverrides"
    )
    region_confidence: dict[str, Literal["verified", "inferred", "occluded"]] = Field(
        default_factory=dict, alias="regionConfidence"
    )
    # Numeric confidence in the shape img2threejs actually records (0..1).
    part_confidence: dict[str, float] = Field(default_factory=dict, alias="partConfidence")
    selected_part_id: str | None = Field(default=None, alias="selectedPartId")
    revision: int = Field(default=0, ge=0)
    lighting: Smart3DLighting | None = None
    contract_version: str | None = Field(default=None, alias="contractVersion")


class ObjectLayer(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    type: Literal["object"] = "object"
    name: str
    image_url: str = Field(alias="imageUrl")
    mask_url: str = Field(alias="maskUrl")
    x: float
    y: float
    width: float = Field(ge=1.0)
    height: float = Field(ge=1.0)
    original_bbox: BoundingBox = Field(alias="originalBbox")
    rotation: float = 0.0
    scale_x: float = Field(default=1.0, alias="scaleX")
    scale_y: float = Field(default=1.0, alias="scaleY")
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    visible: bool = True
    locked: bool = False
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    # Recolor is a render-time tint on the cutout: the crop pixels stay untouched.
    tint: str | None = Field(default=None, pattern=r"^#[0-9A-Fa-f]{6}$")
    tint_strength: float = Field(default=0.8, ge=0.0, le=1.0, alias="tintStrength")
    # Non-destructive compositing, applied at render/export time only.
    blend_mode: Literal[
        "source-over", "multiply", "screen", "overlay", "darken", "lighten"
    ] = Field(default="source-over", alias="blendMode")
    brightness: float = Field(default=0.0, ge=-0.5, le=0.5)
    contrast: float = Field(default=0.0, ge=-0.5, le=0.5)
    saturation: float = Field(default=0.0, ge=-0.5, le=0.5)
    source_prompt: str = Field(default="auto", alias="sourcePrompt")
    source_layer_id: str | None = Field(default=None, alias="sourceLayerId")
    extraction_prompt: str | None = Field(default=None, alias="extractionPrompt")
    merged_layer_ids: list[str] = Field(default_factory=list, alias="mergedLayerIds")
    # Separate shadow layer asset (report §16.1): a full-frame BGRA image that darkens
    # the background under/behind this object. Kept apart from the cutout so shadow,
    # object and background stay independently editable/reversible.
    shadow_url: str | None = Field(default=None, alias="shadowUrl")
    shadow: LayerShadowParams | None = None
    # Reversible tone match (report §16.5): `original_image_url` keeps the pristine
    # cutout while `image_url` carries the harmonized copy.
    original_image_url: str | None = Field(default=None, alias="originalImageUrl")
    harmonization: LayerHarmonizationParams | None = None
    # Mean tonal relative depth (0..1, closer = higher) over the object mask at
    # extraction time (report §15.4). An estimate for ordering/scale hints, never a
    # measured distance.
    relative_depth: float | None = Field(default=None, ge=0.0, le=1.0, alias="relativeDepth")
    # 3D Smart Layer: procedural Three.js model state. None for ordinary cutouts.
    smart3d: Smart3DLayerData | None = None


class TextLayer(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    type: Literal["text"] = "text"
    name: str
    text: str
    x: float
    y: float
    width: float = Field(ge=1.0)
    height: float = Field(ge=1.0)
    polygon: list[PolygonPoint] = Field(default_factory=list)
    rotation: float = 0.0
    font_size: float = Field(default=24.0, ge=4.0, alias="fontSize")
    font_family: str = Field(default="Inter", alias="fontFamily")
    font_weight: int = Field(default=600, ge=100, le=900, alias="fontWeight")
    font_style: Literal["normal", "italic"] = Field(default="normal", alias="fontStyle")
    # `None` is Fill: None — the layer keeps its box and mask but paints
    # nothing. The hex pattern still applies to every non-null value.
    fill: str | None = Field(default="#111827", pattern=r"^#[0-9A-Fa-f]{6}$")
    align: Literal["left", "center", "right"] = "left"
    line_height: float = Field(default=1.2, ge=0.5, le=4.0, alias="lineHeight")
    letter_spacing: float = Field(default=0.0, alias="letterSpacing")
    opacity: float = Field(default=1.0, ge=0.0, le=1.0)
    visible: bool = True
    locked: bool = False
    mask_url: str = Field(alias="maskUrl")
    confidence: float = Field(default=1.0, ge=0.0, le=1.0)
    matched_fonts: list[FontCandidate] = Field(default_factory=list, alias="matchedFonts")
    # Original pixels kept when Unflatten converts raster text to a live layer.
    backup_image_url: str | None = Field(default=None, alias="backupImageUrl")
    # Set when the text sits on a surface and must be warped, not placed flat.
    warp: TextWarp | None = None


class Hotspot(BaseModel):
    """A white-circle pin over one scanned object region."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    label: str
    source: Literal["auto_scan", "user_pin"] = "auto_scan"
    x: float
    y: float
    width: float = Field(ge=1.0)
    height: float = Field(ge=1.0)
    point: PolygonPoint
    mask_url: str = Field(alias="maskUrl")
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)
    visible: bool = True


class HotspotScanRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    max_hotspots: int = Field(default=6, ge=1, le=12, alias="maxHotspots")


class HotspotScanResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    hotspots: list[Hotspot] = Field(default_factory=list)
    note: str


class HotspotScanRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    max_hotspots: int = Field(default=6, ge=1, le=12, alias="maxHotspots")


class HotspotPointRequest(BaseModel):
    """Manual pin: click an area the scan missed."""

    model_config = ConfigDict(populate_by_name=True)

    point: PointPrompt
    label: str | None = Field(default=None, max_length=48)


class ScopedEdit(BaseModel):
    """One scoped edit turn. `previous_edit_id` chains turns like a session id."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    instruction: str = ""
    hotspot_ids: list[str] = Field(default_factory=list, alias="hotspotIds")
    mask_url: str = Field(alias="maskUrl")
    layer_ids: list[str] = Field(default_factory=list, alias="layerIds")
    previous_edit_id: str | None = Field(default=None, alias="previousEditId")
    note: str = ""
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), alias="createdAt")


class ScopedEditRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    hotspot_ids: list[str] = Field(min_length=1, alias="hotspotIds")
    instruction: str = Field(default="", max_length=280)
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")


class SurfaceTextRequest(BaseModel):
    """Create warped text on one hotspot's surface."""

    model_config = ConfigDict(populate_by_name=True)

    hotspot_id: str = Field(alias="hotspotId")
    text: str = Field(default="YOUR TEXT", min_length=1, max_length=120)
    font_family: str = Field(default="Inter", max_length=80, alias="fontFamily")
    font_weight: int = Field(default=700, ge=100, le=900, alias="fontWeight")
    fill: str = Field(default="#FFFFFF", pattern=r"^#[0-9A-Fa-f]{6}$")
    topology: SurfaceTopology | None = None
    finish: PrintFinish = "screen_print_matte"


class ExtractionStepRecord(BaseModel):
    """A typed, replayable AI operation (audit U4).

    The record stores parameters and affected IDs/assets, never a full document
    snapshot. `before*` fields are the minimal state needed to roll the edit back.
    """

    model_config = ConfigDict(populate_by_name=True)

    id: str
    job_id: str = Field(alias="jobId")
    tool: str
    label: str
    params: dict[str, Any] = Field(default_factory=dict)
    result_layer_ids: list[str] = Field(default_factory=list, alias="resultLayerIds")
    result_asset_refs: list[str] = Field(default_factory=list, alias="resultAssetRefs")
    removed_hotspot_ids: list[str] = Field(default_factory=list, alias="removedHotspotIds")
    before_layer_order: list[str] = Field(default_factory=list, alias="beforeLayerOrder")
    before_hotspot_ids: list[str] = Field(default_factory=list, alias="beforeHotspotIds")
    before_removed_objects: list[dict[str, Any]] = Field(default_factory=list, alias="beforeRemovedObjects")
    before_removed_texts: list[dict[str, Any]] = Field(default_factory=list, alias="beforeRemovedTexts")
    before_removed_hotspots: list[dict[str, Any]] = Field(default_factory=list, alias="beforeRemovedHotspots")
    before_background: dict[str, Any] = Field(default_factory=dict, alias="beforeBackground")
    after_background: dict[str, Any] = Field(default_factory=dict, alias="afterBackground")
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), alias="createdAt")
    note: str = ""


class ProjectDocument(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    version: Literal[1] = 1
    name: str
    width: int = Field(ge=1, le=4096)
    height: int = Field(ge=1, le=4096)
    original_image_url: str = Field(alias="originalImageUrl")
    background: BackgroundLayer
    objects: list[ObjectLayer] = Field(default_factory=list)
    texts: list[TextLayer] = Field(default_factory=list)
    layer_order: list[str] = Field(default_factory=list, alias="layerOrder")
    status: PipelineStage = PipelineStage.READY
    active_job_id: str | None = Field(default=None, alias="activeJobId")
    error_message: str | None = Field(default=None, alias="errorMessage")
    dilation_radius: int = Field(default=10, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode = Field(default=InpaintMode.LAMA, alias="inpaintMode")
    # Extraction quality ladder (report §20.2 hardware tiers, mapped to CPU):
    # instant = cheapest path, balanced = matte + guided refinement (default),
    # ultra = + foreground colour recovery and a fine second pass.
    quality_mode: Literal["instant", "balanced", "ultra"] = Field(
        default="balanced", alias="qualityMode"
    )
    hotspots: list[Hotspot] = Field(default_factory=list)
    scoped_edits: list[ScopedEdit] = Field(default_factory=list, alias="scopedEdits")
    steps: list[ExtractionStepRecord] = Field(default_factory=list, alias="steps")
    created_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), alias="createdAt")
    updated_at: datetime = Field(default_factory=lambda: datetime.now(timezone.utc), alias="updatedAt")


class PointPrompt(BaseModel):
    x: float = Field(ge=0.0)
    y: float = Field(ge=0.0)
    label: int = Field(default=1, ge=0, le=1)


class BoxPrompt(BaseModel):
    x: float = Field(ge=0.0)
    y: float = Field(ge=0.0)
    width: float = Field(ge=1.0)
    height: float = Field(ge=1.0)


class PolygonPrompt(BaseModel):
    points: list[PolygonPoint] = Field(min_length=3)


class StrokePrompt(BaseModel):
    """A painted brush stroke: a polyline with a brush width in source-image pixels."""

    points: list[PolygonPoint] = Field(min_length=2)
    width: float = Field(default=24.0, ge=1.0, le=240.0)


class GrabObjectRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    point: PointPrompt | None = None
    points: list[PointPrompt] = Field(default_factory=list, max_length=64)
    box: BoxPrompt | None = None
    polygon: PolygonPrompt | None = None
    stroke: StrokePrompt | None = None
    source_layer_id: str | None = Field(default=None, alias="sourceLayerId")
    name: str | None = None
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    discard_layer: bool = Field(default=False, alias="discardLayer")
    dilation_radius: int | None = Field(default=None, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")
    # Hard-mask lock: white pixels may change, black pixels are protected. PNG data URL
    # at the exact project size. The selection is intersected with this mask.
    mask_png: str | None = Field(default=None, alias="maskPng", max_length=12_000_000)
    # Synthetic contact/cast shadow layer generation (report §16). Enabled by default;
    # the shadow is a separate layer asset, never baked into the cutout.
    generate_shadow: bool = Field(default=True, alias="generateShadow")


class ShadowLayerRequest(BaseModel):
    """Create, restyle or remove the synthetic shadow of one object layer."""

    model_config = ConfigDict(populate_by_name=True)

    layer_id: str = Field(alias="layerId")
    direction_deg: float | None = Field(default=None, ge=-360.0, le=360.0, alias="directionDeg")
    softness_px: float | None = Field(default=None, ge=0.0, le=200.0, alias="softnessPx")
    strength: float | None = Field(default=None, ge=0.0, le=1.0)
    remove: bool = False


class HarmonizeLayerRequest(BaseModel):
    """Apply or revert a reversible scene tone match on one object layer."""

    model_config = ConfigDict(populate_by_name=True)

    layer_id: str = Field(alias="layerId")
    strength: float = Field(default=0.35, ge=0.0, le=1.0)
    remove: bool = False


class PerspectiveScaleRequest(BaseModel):
    """Ask for a depth-aware scale suggestion between two scene points (report §15.5)."""

    model_config = ConfigDict(populate_by_name=True)

    source_point: PolygonPoint = Field(alias="sourcePoint")
    dest_point: PolygonPoint = Field(alias="destPoint")


class PerspectiveScaleResponse(BaseModel):
    """The suggested scale with the tonal-depth evidence and an honest caveat."""

    model_config = ConfigDict(populate_by_name=True)

    suggested_scale: float = Field(alias="suggestedScale", ge=0.05, le=20.0)
    source_depth: float = Field(alias="sourceDepth")
    dest_depth: float = Field(alias="destDepth")
    note: str = ""


class AutoDetectObjectsRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    max_objects: int = Field(default=6, ge=1, le=20, alias="maxObjects")
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")


class ClientTextDetection(BaseModel):
    """One text line already read on the client (local Tesseract OCR)."""

    model_config = ConfigDict(populate_by_name=True)

    text: str = Field(min_length=1, max_length=600)
    bbox: BoxPrompt
    confidence: float = Field(default=0.9, ge=0.0, le=1.0)


class GrabTextRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    point: PointPrompt | None = None
    box: BoxPrompt | None = None
    detections: list[ClientTextDetection] | None = None
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")


class TextSelectRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    prompt: str = Field(min_length=2, max_length=160)
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")


class MergeLayersRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    layer_ids: list[str] = Field(min_length=2, alias="layerIds")


class ReInpaintRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    dilation_radius: int = Field(default=10, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode = Field(default=InpaintMode.LAMA, alias="inpaintMode")
    excluded_layer_ids: list[str] = Field(default_factory=list, alias="excludedLayerIds")


class FullExtractRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    detect_objects: bool = Field(default=True, alias="detectObjects")
    detect_text: bool = Field(default=True, alias="detectText")
    max_objects: int = Field(default=6, ge=1, le=20, alias="maxObjects")
    dilation_radius: int = Field(default=10, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode = Field(default=InpaintMode.LAMA, alias="inpaintMode")


class DetectedObjectPreview(BaseModel):
    """One auto-detected object candidate returned for hover previews (no layers created)."""

    x: float
    y: float
    width: float
    height: float
    confidence: float
    label: str = "Object"


class DetectPreviewResponse(BaseModel):
    boxes: list[DetectedObjectPreview] = Field(default_factory=list)


class SelectionPreviewRequest(BaseModel):
    """A selection prompt the user wants to check before the grab runs."""

    model_config = ConfigDict(populate_by_name=True)

    point: PointPrompt | None = None
    points: list[PointPrompt] = Field(default_factory=list, max_length=64)
    box: BoxPrompt | None = None
    polygon: PolygonPrompt | None = None
    stroke: StrokePrompt | None = None
    source_layer_id: str | None = Field(default=None, alias="sourceLayerId")
    # Pixels the user already added or removed by hand. The selection is limited to this.
    mask_png: str | None = Field(default=None, alias="maskPng", max_length=12_000_000)


class SelectionCandidate(BaseModel):
    """One ranked alternative selection mask (report §12.4/§12.5).

    When several masks plausibly match the user's click (a jacket, the whole person,
    a clothing group), all are returned ranked by the weighted candidate score so the
    UI can cycle between them instead of forcing one guess.
    """

    model_config = ConfigDict(populate_by_name=True)

    mask_png: str = Field(alias="maskPng")
    score: float = Field(ge=0.0, le=1.0)
    factors: dict[str, float] = Field(default_factory=dict)
    area: int = 0
    bbox: BoundingBox
    label: str = "Object"
    note: str = ""


class SelectionPreviewResponse(BaseModel):
    """The proposed object area, so the user can confirm it before the grab."""

    model_config = ConfigDict(populate_by_name=True)

    mask_png: str = Field(alias="maskPng")
    label: str = "Object"
    confidence: float = 0.0
    area: int = 0
    bbox: BoundingBox
    note: str = ""
    # Ranked alternatives (first entry = the primary proposal). Empty for prompts that
    # cannot produce alternatives; `selectedIndex` always points at the shown one.
    candidates: list[SelectionCandidate] = Field(default_factory=list)
    selected_index: int = Field(default=0, ge=0, alias="selectedIndex")


class RemoveBackgroundRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    replacement: Literal["white", "transparent"] = "white"
    max_objects: int = Field(default=8, ge=1, le=20, alias="maxObjects")
    keep_existing_layers: bool = Field(default=True, alias="keepExistingLayers")
    dilation_radius: int | None = Field(default=None, ge=0, le=64, alias="dilationRadius")


class DepthPreviewResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    depth_url: str = Field(alias="depthUrl")
    normal_url: str = Field(alias="normalUrl")
    width: int
    height: int
    note: str


class BatchItemStatus(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    filename: str
    project_id: str | None = Field(default=None, alias="projectId")
    stage: PipelineStage = PipelineStage.QUEUED
    progress: int = Field(default=0, ge=0, le=100)
    message: str = "Queued"
    error: str | None = None
    object_count: int = Field(default=0, alias="objectCount")
    text_count: int = Field(default=0, alias="textCount")


class BatchStatusResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    batch_id: str = Field(alias="batchId")
    stage: Literal["running", "ready", "error"] = "running"
    total: int
    completed: int = 0
    items: list[BatchItemStatus] = Field(default_factory=list)


class JobStatusResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    job_id: str = Field(alias="jobId")
    project_id: str = Field(alias="projectId")
    stage: PipelineStage
    progress: int = Field(ge=0, le=100)
    message: str
    error: str | None = None
    project: ProjectDocument | None = None


class UnflattenRequest(BaseModel):
    """Stage an Unflatten preview. Nothing is written to the project until Apply."""

    model_config = ConfigDict(populate_by_name=True)

    mode: Literal["text", "design"] = "text"
    engine: str | None = None
    prompt: str | None = Field(default=None, max_length=300)
    consent: bool = False
    include_live_text: bool = Field(default=False, alias="includeLiveText")
    max_layers: int = Field(default=6, ge=1, le=10, alias="maxLayers")
    dilation_radius: int = Field(default=10, ge=0, le=64, alias="dilationRadius")
    inpaint_mode: InpaintMode = Field(default=InpaintMode.LAMA, alias="inpaintMode")


class UnflattenApplyRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    stage_id: str = Field(alias="stageId", min_length=3, max_length=80)


class UnflattenProvenanceItem(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    layer_id: str = Field(alias="layerId")
    name: str
    kind: Literal["raster", "live_text", "filled"]
    badge: str = ""
    note: str = ""


class UnflattenMetrics(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    width: int
    height: int
    layer_count: int = Field(alias="layerCount")
    text_count: int = Field(alias="textCount")
    recomposite_mae: float | None = Field(default=None, alias="recompositeMae")
    recomposite_p99: float | None = Field(default=None, alias="recompositeP99")
    duration_seconds: float = Field(alias="durationSeconds")


class UnflattenStageResponse(BaseModel):
    """A staged, non-destructive preview of an Unflatten run."""

    model_config = ConfigDict(populate_by_name=True)

    stage_id: str = Field(alias="stageId")
    project_id: str = Field(alias="projectId")
    mode: Literal["text", "design"]
    engine: str
    engine_label: str = Field(alias="engineLabel")
    provider: str
    created_at: datetime = Field(alias="createdAt")
    expires_at: datetime = Field(alias="expiresAt")
    preview: ProjectDocument
    provenance: list[UnflattenProvenanceItem] = Field(default_factory=list)
    metrics: UnflattenMetrics
    warnings: list[str] = Field(default_factory=list)
    cost_estimate_usd: float | None = Field(default=None, alias="costEstimateUsd")
    cost_note: str = Field(default="", alias="costNote")
    image_left_device: bool = Field(default=False, alias="imageLeftDevice")
    note: str = ""


class UnflattenEngineInfo(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str
    label: str
    provider: str
    available: bool
    detail: str
    needs_key: str = Field(alias="needsKey")
    price_note: str = Field(alias="priceNote")
    estimated_usd: float = Field(alias="estimatedUsd")
    max_layers: int = Field(alias="maxLayers")
    level: Literal["raster"] = "raster"


class UnflattenCapabilitiesResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    text_available: bool = Field(alias="textAvailable")
    text_detail: str = Field(alias="textDetail")
    offline_engine: bool = Field(alias="offlineEngine")
    engines: list[UnflattenEngineInfo] = Field(default_factory=list)
    note: str = ""


class BridgeManifestResponse(BaseModel):
    """Machine-readable contract for a stateless hosted FastAPI bridge (U3)."""

    model_config = ConfigDict(populate_by_name=True)

    version: str = "1"
    mode: str = "stateless-http"
    base_url: str = Field(alias="baseUrl")
    auth_header: str = Field(default="Authorization", alias="authHeader")
    auth_modes: list[str] = Field(default_factory=lambda: ["none", "bearer"], alias="authModes")
    key_custody: str = Field(
        default="Provider keys stay in the backend; browsers never receive them.",
        alias="keyCustody",
    )
    endpoints: list[str] = Field(default_factory=list)
    cors_note: str = Field(
        default="Bridge must allow this page origin and Authorization headers.",
        alias="corsNote",
    )


class ObjectBackgroundRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    layer_id: str = Field(alias="layerId")
    feather_px: int = Field(default=1, ge=0, le=8, alias="featherPx")


class AIProviderConfigRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    active_provider: str | None = Field(default=None, alias="activeProvider")
    providers: dict[str, dict[str, Any]] = Field(default_factory=dict)


class AIProviderRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    provider: str
    api_key: str | None = Field(default=None, alias="apiKey")
    base_url: str | None = Field(default=None, alias="baseUrl")
    model: str | None = None


class AIChatRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    messages: list[dict[str, str]] = Field(min_length=1)
    provider: str | None = None
    api_key: str | None = Field(default=None, alias="apiKey")
    base_url: str | None = Field(default=None, alias="baseUrl")
    model: str | None = None
    project_id: str | None = Field(default=None, alias="projectId")
    selected_layer_ids: list[str] = Field(default_factory=list, alias="selectedLayerIds")
    context: dict[str, Any] = Field(default_factory=dict)

    @property
    def context_notes(self) -> str:
        notes = self.context.get("customNotes") or self.context.get("custom_notes") or ""
        return str(notes)
    temperature: float = Field(default=0.4, ge=0.0, le=2.0)


class SmartContextRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    project_id: str = Field(alias="projectId")
    include_project: bool = Field(default=True, alias="includeProject")
    include_layers: bool = Field(default=True, alias="includeLayers")
    include_selection: bool = Field(default=True, alias="includeSelection")
    include_detection: bool = Field(default=True, alias="includeDetection")
    include_settings: bool = Field(default=False, alias="includeSettings")
    selected_layer_ids: list[str] = Field(default_factory=list, alias="selectedLayerIds")
    custom_notes: str = Field(default="", alias="customNotes")


class MCPServerRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    id: str | None = None
    name: str
    transport: Literal["stdio", "http"] = "stdio"
    command: str = ""
    args: list[str] = Field(default_factory=list)
    env: dict[str, str] = Field(default_factory=dict)
    url: str = ""
    headers: dict[str, str] = Field(default_factory=dict)
    enabled: bool = True


class MCPToolCallRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    server_id: str = Field(alias="serverId")
    name: str
    arguments: dict[str, Any] = Field(default_factory=dict)


class Sand3DValidateRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    source: str


class Sand3DValidateResponse(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    ok: bool
    errors: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
    imports: list[str] = Field(default_factory=list)
    form: str = "parts"
    node_count: int = Field(default=0, alias="nodeCount")
