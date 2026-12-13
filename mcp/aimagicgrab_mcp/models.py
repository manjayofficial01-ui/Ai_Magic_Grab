"""Pydantic input models for the MCP tools.

Field names match the backend JSON (camelCase aliases) so payloads can be
forwarded verbatim. Inputs are validated before any network call.
"""

from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class StrictModel(BaseModel):
    model_config = ConfigDict(populate_by_name=True, extra="forbid", str_strip_whitespace=True)


class InpaintMode(str, Enum):
    TELEA = "telea"
    LAMA = "lama"
    FLUX_ERASE = "flux_erase"
    FLUX_FILL = "flux_fill"


class Point(StrictModel):
    x: float = Field(..., ge=0, description="X coordinate in source-image pixels")
    y: float = Field(..., ge=0, description="Y coordinate in source-image pixels")
    label: int = Field(default=1, ge=0, le=1, description="1 = include point, 0 = exclude point")


class Box(StrictModel):
    x: float = Field(..., ge=0, description="Left edge in source-image pixels")
    y: float = Field(..., ge=0, description="Top edge in source-image pixels")
    width: float = Field(..., gt=0, description="Box width in pixels")
    height: float = Field(..., gt=0, description="Box height in pixels")


class PolygonPoint(StrictModel):
    x: float = Field(..., description="X coordinate in source-image pixels")
    y: float = Field(..., description="Y coordinate in source-image pixels")


class Polygon(StrictModel):
    points: list[PolygonPoint] = Field(..., min_length=3, description="Three or more polygon vertices")


class Stroke(StrictModel):
    points: list[PolygonPoint] = Field(..., min_length=2, description="Two or more brush-path points")
    width: float = Field(default=24, ge=1, le=240, description="Brush width in source-image pixels")


class GrabObjectInput(StrictModel):
    project_id: str = Field(..., alias="projectId", description="Project ID returned by amg_upload_image")
    point: Point | None = Field(default=None, description="Single click point on the object")
    points: list[Point] = Field(default_factory=list, max_length=64, description="Multi-point prompts")
    box: Box | None = Field(default=None, description="Bounding box around the object")
    polygon: Polygon | None = Field(default=None, description="Polygon lasso selection")
    stroke: Stroke | None = Field(default=None, description="Painted brush stroke selection")
    name: str | None = Field(default=None, max_length=80, description="Name for the extracted layer")
    source_layer_id: str | None = Field(default=None, alias="sourceLayerId", description="Restrict selection to a layer")
    auto_inpaint: bool = Field(default=True, alias="autoInpaint", description="Rebuild background after extraction")
    discard_layer: bool = Field(default=False, alias="discardLayer", description="Erase only, do not create a layer")
    dilation_radius: int | None = Field(default=None, alias="dilationRadius", ge=0, le=64)
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")
    wait: bool = Field(default=True, description="Wait for the job to finish and return the project")
    timeout: float = Field(default=600, ge=1, le=3600, description="Max seconds to wait")


class SelectByTextInput(StrictModel):
    project_id: str = Field(..., alias="projectId", description="Project ID")
    prompt: str = Field(..., min_length=2, max_length=160, description="Free-form description, e.g. 'the red hat'")
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, alias="dilationRadius", ge=0, le=64)
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")
    wait: bool = Field(default=True)
    timeout: float = Field(default=600, ge=1, le=3600)


class GrabTextInput(StrictModel):
    project_id: str = Field(..., alias="projectId", description="Project ID")
    point: Point | None = Field(default=None, description="Grab only the text region under this point")
    box: Box | None = Field(default=None, description="Grab only text inside this box")
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, alias="dilationRadius", ge=0, le=64)
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")
    wait: bool = Field(default=True)
    timeout: float = Field(default=600, ge=1, le=3600)


class ExtractAllInput(StrictModel):
    project_id: str = Field(..., alias="projectId", description="Project ID")
    detect_objects: bool = Field(default=True, alias="detectObjects")
    detect_text: bool = Field(default=True, alias="detectText")
    max_objects: int = Field(default=6, alias="maxObjects", ge=1, le=20)
    dilation_radius: int = Field(default=10, alias="dilationRadius", ge=0, le=64)
    inpaint_mode: InpaintMode = Field(default=InpaintMode.LAMA, alias="inpaintMode")
    wait: bool = Field(default=True)
    timeout: float = Field(default=900, ge=1, le=3600)


class AutoDetectInput(StrictModel):
    project_id: str = Field(..., alias="projectId", description="Project ID")
    max_objects: int = Field(default=6, alias="maxObjects", ge=1, le=20)
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, alias="dilationRadius", ge=0, le=64)
    inpaint_mode: InpaintMode | None = Field(default=None, alias="inpaintMode")
    wait: bool = Field(default=True)
    timeout: float = Field(default=600, ge=1, le=3600)


class PreviewSelectionInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    point: Point | None = Field(default=None)
    points: list[Point] = Field(default_factory=list, max_length=64)
    box: Box | None = Field(default=None)
    polygon: Polygon | None = Field(default=None)
    stroke: Stroke | None = Field(default=None)
    source_layer_id: str | None = Field(default=None, alias="sourceLayerId")


class RemoveBackgroundInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    replacement: Literal["white", "transparent"] = Field(default="white")
    max_objects: int = Field(default=8, alias="maxObjects", ge=1, le=20)
    keep_existing_layers: bool = Field(default=True, alias="keepExistingLayers")
    wait: bool = Field(default=True)
    timeout: float = Field(default=600, ge=1, le=3600)


class ReInpaintInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    dilation_radius: int = Field(default=10, alias="dilationRadius", ge=0, le=64)
    inpaint_mode: InpaintMode = Field(default=InpaintMode.LAMA, alias="inpaintMode")
    excluded_layer_ids: list[str] = Field(default_factory=list, alias="excludedLayerIds")
    wait: bool = Field(default=True)
    timeout: float = Field(default=600, ge=1, le=3600)


class HotspotScanInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    max_hotspots: int = Field(default=6, alias="maxHotspots", ge=1, le=12)


class AddHotspotInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    point: Point
    label: str | None = Field(default=None, max_length=48)


class ApplyHotspotsInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    hotspot_ids: list[str] = Field(..., alias="hotspotIds", min_length=1)
    instruction: str = Field(default="", max_length=280)
    auto_inpaint: bool = Field(default=True, alias="autoInpaint")
    dilation_radius: int | None = Field(default=None, alias="dilationRadius", ge=0, le=64)
    wait: bool = Field(default=True)
    timeout: float = Field(default=600, ge=1, le=3600)


class SurfaceTextInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    hotspot_id: str = Field(..., alias="hotspotId", description="ID of a detected hotspot")
    text: str = Field(default="YOUR TEXT", min_length=1, max_length=120)
    font_family: str = Field(default="Inter", alias="fontFamily", max_length=80)
    font_weight: int = Field(default=700, alias="fontWeight", ge=100, le=900)
    fill: str = Field(default="#FFFFFF", pattern=r"^#[0-9A-Fa-f]{6}$")
    topology: Literal["planar_angled", "cylindrical", "spherical", "draped_fabric"] | None = None
    finish: Literal[
        "screen_print_matte", "glossy_ceramic_decal", "metallic_foil_stamp",
        "embossed_debossed", "painted_signage", "glowing_neon",
    ] = "screen_print_matte"


class MergeLayersInput(StrictModel):
    project_id: str = Field(..., alias="projectId")
    layer_ids: list[str] = Field(..., alias="layerIds", min_length=2)


class BatchExtractInput(StrictModel):
    paths: list[str] = Field(..., min_length=1, max_length=20, description="Local image file paths")
    max_objects: int = Field(default=6, alias="maxObjects", ge=1, le=20)
    detect_text: bool = Field(default=True, alias="detectText")
    wait: bool = Field(default=True)
    timeout: float = Field(default=900, ge=1, le=3600)
