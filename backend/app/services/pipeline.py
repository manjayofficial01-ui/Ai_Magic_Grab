from __future__ import annotations

import asyncio
import base64
import contextlib
import json
import math
import time
import uuid
from datetime import datetime, timezone
from typing import Any

import cv2
import numpy as np

from app.config import Settings
from app.schemas.project import (
    AutoDetectObjectsRequest,
    BackgroundLayer,
    BackgroundVariation,
    BatchItemStatus,
    BatchStatusResponse,
    BoundingBox,
    DepthPreviewResponse,
    ExtractionStepRecord,
    DetectPreviewResponse,
    DetectedObjectPreview,
    FullExtractRequest,
    GrabObjectRequest,
    GrabTextRequest,
    Hotspot,
    HotspotPointRequest,
    HotspotScanResponse,
    InpaintMode,
    JobStatusResponse,
    LayerHarmonizationParams,
    LayerShadowParams,
    ObjectBackgroundRequest,
    ObjectLayer,
    PerspectiveScaleRequest,
    PerspectiveScaleResponse,
    PipelineStage,
    PointPrompt,
    PolygonPoint,
    ProjectDocument,
    ReInpaintRequest,
    RemoveBackgroundRequest,
    ScopedEdit,
    ScopedEditRequest,
    SelectionCandidate,
    SelectionPreviewRequest,
    SelectionPreviewResponse,
    HarmonizeLayerRequest,
    ShadowLayerRequest,
    StrokePrompt,
    SurfaceTextRequest,
    TextLayer,
    TextSelectRequest,
    TextWarp,
)
from app.services.grounding import TextDetectionService, build_text_detection_service
from app.services.depth import (
    DEPTH_NOTE,
    estimate_depth_and_normals,
    estimate_relative_depth_map,
    suggest_perspective_scale,
)
from app.services.font_match import FontMatchService, build_font_match_service
from app.services.hotspots import (
    HOTSPOT_NOTE,
    MIN_MASK_PIXELS,
    SCOPED_EDIT_NOTE,
    dilate_union,
    keep_apart,
    label_for_mask,
    mask_bbox,
    min_pin_spacing,
    pole_of_inaccessibility,
)
from app.services.ocr import OCRDetection, build_text_mask, estimate_text_attributes
from app.services.inpainting import OpenCVMaskDilator, build_inpainting_service
from app.services.matting import refine_cutout
from app.services.object_refine import detect_region_candidates, remove_background_from_png
from app.services.reconstruction import (
    analyze_context_ring,
    enforce_protected_pixels,
    plan_reconstruction,
    rank_reconstructions,
)
from app.services.shadows import harmonize_lighting, synthesize_shadow
from app.services.selection import rank_candidates
from app.services.ocr import OCRService, build_ocr_service
from app.services.segmentation import SegmentationResult, SegmentationService, build_segmentation_service
from app.services.storage import StorageService
from app.services.surface import (
    SURFACE_NOTE,
    estimate_topology,
    fit_text_size,
    oriented_quad,
    surface_arcs,
)
from app.utils.image_ops import (
    MATTE_NOTE_COLOUR,
    ImageValidationError,
    build_object_matte,
    combine_masks,
    decode_image_bytes,
    decode_mask_bytes,
    decode_mask_data_url,
    detect_soft_shadow,
    encode_mask_png,
    encode_png,
    extract_rgba_cutout,
    refine_object_mask,
    validate_and_decode_image,
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def _versioned_url(url: str) -> str:
    sep = "&" if "?" in url else "?"
    return f"{url}{sep}v={int(time.time() * 1000)}"


def _engine_from_plan(recommended: str, settings: Settings) -> InpaintMode:
    """Map a reconstruction plan's engine recommendation (report §14.5) to an
    available InpaintMode. Hosted engines need a key and never run offline; they
    degrade to the local LaMa model like every other cloud path."""
    if recommended == "telea":
        return InpaintMode.TELEA
    if recommended == "hosted":
        if settings.bfl_api_key and not settings.use_offline_engine:
            return InpaintMode.FLUX_ERASE
        return InpaintMode.LAMA
    return InpaintMode.LAMA


TEXT_MASK_HALO_PAD = 2
"""How far (px) a text hole may grow past the detected line's own box.

Text lines on tight leading sit only a few pixels apart. Letting the inpainting
radius expand a text mask by its full 10 px reaches into the unselected
neighbouring line, so inpainting erases and smears those glyphs.
"""


def _dilate_text_mask(
    mask: np.ndarray,
    polygon: list[PolygonPoint] | None,
    image_bgr: np.ndarray,
    radius: int,
) -> np.ndarray:
    """Dilate a text layer's mask for inpainting without reaching neighbouring text.

    The hole may grow up to `radius` px inside the line's own detection box and
    at most `TEXT_MASK_HALO_PAD` px beyond it. Pixels in that narrow halo that
    already carry strong ink in the original image belong to another line and
    are kept out of the hole.
    """
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    if radius <= 0 or not binary.any():
        return binary
    h, w = binary.shape
    ys, xs = np.nonzero(binary)
    x0, y0, x1, y1 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    if polygon:
        px = [float(p.x) for p in polygon]
        py = [float(p.y) for p in polygon]
        x0 = min(x0, int(math.floor(min(px))))
        y0 = min(y0, int(math.floor(min(py))))
        x1 = max(x1, int(math.ceil(max(px))))
        y1 = max(y1, int(math.ceil(max(py))))
    grown = OpenCVMaskDilator.dilate(binary, radius)
    ax0 = max(0, x0 - TEXT_MASK_HALO_PAD)
    ay0 = max(0, y0 - TEXT_MASK_HALO_PAD)
    ax1 = min(w, x1 + TEXT_MASK_HALO_PAD)
    ay1 = min(h, y1 + TEXT_MASK_HALO_PAD)
    if ax1 <= ax0 or ay1 <= ay0:
        return binary
    allowed = np.zeros((h, w), dtype=np.uint8)
    allowed[ay0:ay1, ax0:ax1] = 255
    clipped = cv2.bitwise_and(grown, allowed)

    # Keep the halo off neighbouring glyphs: a pixel outside this layer's own
    # mask that is strong ink in the original belongs to something else.
    margin = 3
    px0 = max(0, ax0 - margin)
    py0 = max(0, ay0 - margin)
    px1 = min(w, ax1 + margin)
    py1 = min(h, ay1 + margin)
    roi = image_bgr[py0:py1, px0:px1]
    rh, rw = roi.shape[:2]
    if rh < 3 or rw < 3:
        return clipped
    band = max(1, min(2, rh // 4, rw // 4))
    ring = np.concatenate(
        [
            roi[:band].reshape(-1, 3),
            roi[-band:].reshape(-1, 3),
            roi[:, :band].reshape(-1, 3),
            roi[:, -band:].reshape(-1, 3),
        ],
        axis=0,
    ).astype(np.float32)
    bg = np.median(ring, axis=0)
    diff = np.linalg.norm(roi.astype(np.float32) - bg[None, None, :], axis=2)
    inner = diff[ay0 - py0 : ay1 - py0, ax0 - px0 : ax1 - px0]
    base = binary[ay0:ay1, ax0:ax1] > 0
    if not base.any():
        return clipped
    peak = float(inner[base].max())
    if peak < 22.0:
        return clipped
    strong_cut = max(24.0, peak * 0.55)
    foreign = (inner >= strong_cut) & ~base
    out = clipped[ay0:ay1, ax0:ax1].copy()
    out[foreign] = 0
    clipped[ay0:ay1, ax0:ax1] = out
    return clipped


JOB_TTL_SECONDS = 60 * 60
JOB_INDEX_KEY = "jobs/index.json"


class JobExpiredError(Exception):
    """A job handle outlived its TTL or belonged to a previous backend process."""

    def __init__(self, job_id: str) -> None:
        super().__init__(f"Job '{job_id}' has expired. Re-run the action on your saved project.")
        self.job_id = job_id


MAX_EXTRACTION_STEPS = 100


def _background_state(project: ProjectDocument) -> dict[str, Any]:
    """Minimal background state needed to undo or replay an AI step."""
    return {
        "imageUrl": project.background.image_url,
        "cleanPlateUrl": project.background.clean_plate_url,
        "combinedMaskUrl": project.background.combined_mask_url,
        "plateRevision": project.background.plate_revision,
        "erasedMaskUrls": list(project.background.erased_mask_urls),
    }


def _step_baseline(project: ProjectDocument) -> dict[str, Any]:
    """Capture IDs plus full data for layers/pins a step may remove.

    Only removed entries are copied into the persisted step, so this stays far
    smaller than cloning the whole document on every edit (audit U4).
    """
    return {
        "objectIds": [item.id for item in project.objects],
        "textIds": [item.id for item in project.texts],
        "hotspotIds": [item.id for item in project.hotspots],
        "objects": [
            _json_safe(item.model_dump(mode="json", by_alias=True)) for item in project.objects
        ],
        "texts": [
            _json_safe(item.model_dump(mode="json", by_alias=True)) for item in project.texts
        ],
        "hotspots": [
            _json_safe(item.model_dump(mode="json", by_alias=True)) for item in project.hotspots
        ],
        "layerOrder": list(project.layer_order),
        "background": _background_state(project),
    }


def _json_safe(value: Any) -> Any:
    """Pydantic models are dumped in JSON mode already; this catches stragglers."""
    try:
        return json.loads(json.dumps(value, default=str))
    except (TypeError, ValueError):
        return {"note": "Parameters could not be serialised for replay."}


class PipelineOrchestrator:
    """Coordinates project persistence, non-blocking inference jobs, and clean-plate inpainting."""

    def __init__(self, settings: Settings, storage: StorageService) -> None:
        self.settings = settings
        self.storage = storage
        self.segmentation: SegmentationService = build_segmentation_service(settings)
        self.ocr: OCRService = build_ocr_service(settings)
        self.font_matcher: FontMatchService = build_font_match_service(settings)
        self.text_detector: TextDetectionService | None = build_text_detection_service(settings)

        self._projects: dict[str, ProjectDocument] = {}
        self._jobs: dict[str, JobStatusResponse] = {}
        self._batches: dict[str, BatchStatusResponse] = {}
        self._project_locks: dict[str, asyncio.Lock] = {}
        self._tasks: set[asyncio.Task[None]] = set()
        self._job_tasks: dict[str, asyncio.Task[None]] = {}
        self._batch_tasks: dict[str, asyncio.Task[None]] = {}
        # Bounded, persisted job registry (audit S3). A backend restart can no
        # longer leave the UI polling a handle that simply returns 404.
        self._job_timestamps: dict[str, float] = {}
        self._known_jobs: dict[str, str] = {}

    async def load_persisted_jobs(self) -> None:
        """Restore knowledge of jobs from previous processes, marked expired."""
        try:
            raw = await self.storage.get_bytes(JOB_INDEX_KEY)
            payload = json.loads(raw.decode("utf-8"))
            if isinstance(payload, dict):
                self._known_jobs = {
                    str(key): str(value.get("projectId", ""))
                    for key, value in payload.items()
                    if isinstance(value, dict)
                }
        except (FileNotFoundError, ValueError, OSError, json.JSONDecodeError):
            self._known_jobs = {}

    def _persist_job_index(self) -> None:
        payload = {
            job_id: {
                "projectId": job.project_id,
                "stage": job.stage.value if hasattr(job.stage, "value") else str(job.stage),
                "updatedAt": self._job_timestamps.get(job_id, time.time()),
            }
            for job_id, job in self._jobs.items()
        }
        # Fire-and-forget: persistence must never block an inference job.
        task = asyncio.create_task(self.storage.put_bytes(JOB_INDEX_KEY, json.dumps(payload).encode("utf-8")))
        self._tasks.add(task)
        task.add_done_callback(self._tasks.discard)

    def _prune_expired_jobs(self) -> None:
        now = time.time()
        stale = [
            job_id
            for job_id, updated in self._job_timestamps.items()
            if now - updated > JOB_TTL_SECONDS
        ]
        for job_id in stale:
            self._jobs.pop(job_id, None)
            self._job_timestamps.pop(job_id, None)
            self._known_jobs[job_id] = self._known_jobs.get(job_id, "")
        if stale:
            self._persist_job_index()

    def _lock_for(self, project_id: str) -> asyncio.Lock:
        lock = self._project_locks.get(project_id)
        if lock is None:
            lock = asyncio.Lock()
            self._project_locks[project_id] = lock
        return lock

    async def _save_project(self, project: ProjectDocument) -> None:
        project.updated_at = _now()
        self._projects[project.id] = project
        key = f"projects/{project.id}/document.json"
        await self.storage.put_bytes(
            key,
            project.model_dump_json(by_alias=True, indent=2).encode("utf-8"),
            content_type="application/json",
        )

    async def get_project(self, project_id: str) -> ProjectDocument:
        if project_id in self._projects:
            return self._projects[project_id]
        key = f"projects/{project_id}/document.json"
        if await self.storage.exists(key):
            raw = await self.storage.get_bytes(key)
            doc = ProjectDocument.model_validate_json(raw.decode("utf-8"))
            self._projects[project_id] = doc
            return doc
        raise FileNotFoundError(f"Project '{project_id}' not found.")

    async def update_project(self, project_id: str, updated: ProjectDocument) -> ProjectDocument:
        async with self._lock_for(project_id):
            existing = await self.get_project(project_id)
            if updated.id != existing.id:
                raise ValueError("Project ID mismatch.")
            await self._save_project(updated)
            return updated

    def get_job(self, job_id: str) -> JobStatusResponse:
        self._prune_expired_jobs()
        job = self._jobs.get(job_id)
        if job is None:
            if job_id in self._known_jobs:
                raise JobExpiredError(job_id)
            raise FileNotFoundError(f"Job '{job_id}' not found.")
        return job

    def cancel_job(self, job_id: str) -> JobStatusResponse:
        job = self._jobs.get(job_id)
        if job is None:
            if job_id in self._known_jobs:
                raise JobExpiredError(job_id)
            raise FileNotFoundError(f"Job '{job_id}' not found.")

        project = self._projects.get(job.project_id)
        task = self._job_tasks.get(job_id)
        if task is not None and not task.done():
            task.cancel()
            if project is not None:
                self._update_job(
                    job_id,
                    project,
                    PipelineStage.ERROR,
                    100,
                    "Job cancelled",
                    error="Job cancelled",
                )
        elif job.stage not in (PipelineStage.READY, PipelineStage.ERROR) and project is not None:
            self._update_job(
                job_id,
                project,
                PipelineStage.ERROR,
                100,
                "Job cancelled",
                error="Job cancelled",
            )
        return self._jobs[job_id]

    def _update_job(
        self,
        job_id: str,
        project: ProjectDocument,
        stage: PipelineStage,
        progress: int,
        message: str,
        error: str | None = None,
    ) -> None:
        project.status = stage
        project.error_message = error
        if stage in (PipelineStage.READY, PipelineStage.ERROR):
            project.active_job_id = None
        else:
            project.active_job_id = job_id

        self._job_timestamps[job_id] = time.time()
        self._known_jobs[job_id] = project.id
        self._jobs[job_id] = JobStatusResponse(
            jobId=job_id,
            projectId=project.id,
            stage=stage,
            progress=progress,
            message=message,
            error=error,
            project=project if stage in (PipelineStage.READY, PipelineStage.ERROR) else None,
        )
        if stage in (PipelineStage.READY, PipelineStage.ERROR):
            self._persist_job_index()

    async def create_project_from_upload(self, filename: str, data: bytes) -> ProjectDocument:
        _, normalized_png, _, width, height = await asyncio.to_thread(
            validate_and_decode_image,
            data,
            filename,
            self.settings.max_upload_bytes,
            self.settings.max_image_dimension,
        )
        project_id = uuid.uuid4().hex[:12]
        orig_key = f"projects/{project_id}/original.png"
        orig_url = await self.storage.put_bytes(orig_key, normalized_png, content_type="image/png")

        clean_name = (filename.rsplit(".", 1)[0] if "." in filename else filename) or "Untitled"
        doc = ProjectDocument(
            id=project_id,
            name=clean_name[:80],
            width=width,
            height=height,
            originalImageUrl=orig_url,
            background=BackgroundLayer(
                id="background",
                name="Background",
                imageUrl=orig_url,
                cleanPlateUrl=None,
                combinedMaskUrl=None,
                visible=True,
                opacity=1.0,
            ),
            objects=[],
            texts=[],
            layerOrder=[],
            status=PipelineStage.READY,
            dilationRadius=self.settings.default_dilation_radius,
            inpaintMode=InpaintMode(self.settings.inpaint_provider),
            qualityMode=self.settings.default_quality_mode,
        )
        await self._save_project(doc)
        return doc

    async def _load_original_bgr(self, project_id: str) -> np.ndarray:
        orig_bytes = await self.storage.get_bytes(f"projects/{project_id}/original.png")
        return await asyncio.to_thread(decode_image_bytes, orig_bytes)

    async def _load_image_url(self, url: str) -> np.ndarray:
        data = await self.storage.get_bytes(self._asset_key(url))
        return await asyncio.to_thread(decode_image_bytes, data)

    async def _load_source_bgr(self, project: ProjectDocument) -> np.ndarray:
        """Load the image that the next grab reads from.

        The background plate is the current state of the artwork: the objects and text
        already extracted are gone from it. A second grab therefore reads the plate, not
        the pristine original, so it cannot pick up removed pixels again. The original
        is never overwritten; it stays available for comparison and re-analysis.
        """
        try:
            return await self._load_image_url(project.background.image_url)
        except (FileNotFoundError, RuntimeError, ValueError):
            return await self._load_original_bgr(project.id)

    def _asset_key(self, url: str) -> str:
        marker = "/api/assets/"
        if marker in url:
            return url.split(marker, 1)[1].split("?", 1)[0]
        base = (self.settings.s3_public_base_url or "").rstrip("/")
        if base and url.startswith(base + "/"):
            return url[len(base) + 1 :].split("?", 1)[0]
        return url.split("?", 1)[0].lstrip("/")

    async def _load_layer_mask(
        self, project: ProjectDocument, layer_id: str, shape: tuple[int, int]
    ) -> np.ndarray | None:
        if layer_id == "background":
            return None
        key = f"projects/{project.id}/masks/{layer_id}.png"
        if not await self.storage.exists(key):
            return None
        data = await self.storage.get_bytes(key)
        return await asyncio.to_thread(decode_mask_bytes, data, shape)

    async def _build_object_layer(
        self,
        project_id: str,
        image_bgr: np.ndarray,
        seg: SegmentationResult,
        custom_name: str | None = None,
        index_hint: int = 1,
        source_layer_id: str | None = "background",
        extraction_prompt: str | None = None,
        merged_layer_ids: list[str] | None = None,
        mask_constraint: np.ndarray | None = None,
        quality_mode: str = "balanced",
        generate_shadow: bool = False,
    ) -> ObjectLayer:
        layer_id = f"obj_{uuid.uuid4().hex[:8]}"

        # Cast-shadow preservation: detect a soft shadow attached to the object so it
        # travels with the cutout (soft alpha) and the background is reconstructed under it.
        # A hard-mask lock overrides shadow expansion: protected pixels must not move.
        extra_alpha: np.ndarray | None = None
        mask_for_layer = seg.mask
        if mask_constraint is not None:
            mask_for_layer = cv2.bitwise_and(seg.mask, mask_constraint)
            if int(np.count_nonzero(mask_for_layer)) < 25:
                raise ValueError("The selection does not overlap the white area of the mask.")

        cutout_mask = mask_constraint if mask_constraint is not None else seg.mask
        # Find an attached cast shadow against the TIGHT object silhouette. A loose grab
        # region holds background pixels, so a shadow found against it would include
        # background too, and the plate would lose a patch of its own colour.
        if mask_constraint is None and self.settings.shadow_detection:
            tight_alpha, _, _ = await asyncio.to_thread(
                build_object_matte, image_bgr, cutout_mask, None
            )
            solid = np.where(tight_alpha > 32, 255, 0).astype(np.uint8)
            if int(np.count_nonzero(solid)) >= 25:
                shadow = await asyncio.to_thread(
                    detect_soft_shadow, image_bgr, solid, self.settings.shadow_max_offset
                )
                if shadow is not None:
                    extra_alpha = shadow[1]

        # The cutout uses the object mask (or the locked mask); the shadow travels only as
        # soft `extra_alpha`, so it must not be flattened into the solid core. The matte
        # keeps the object pixels and makes the surrounding background transparent, and
        # its tight mask replaces the loose requested region for the plate rebuild: a
        # generous grab region must not wipe out a patch of its own background.
        #
        # Report §13 integration: `balanced`/`ultra` run the adaptive-trimap + guided
        # filter refinement (matting.refine_cutout) in place of the raw colour matte;
        # `ultra` also recovers edge colours. `instant` keeps the cheap legacy path.
        matte_pipeline = None
        if self.settings.segmentation_refinement == "guided" and quality_mode != "instant":
            requested_quality = quality_mode

            def matte_pipeline(
                img: np.ndarray, msk: np.ndarray, extra: np.ndarray | None
            ) -> tuple[np.ndarray, np.ndarray, str]:
                alpha, colour, note, _report = refine_cutout(img, msk, quality=requested_quality)
                if extra is not None:
                    alpha = np.maximum(alpha, extra).astype(np.uint8)
                if mask_constraint is not None:
                    # Hard mask lock: black pixels in the lock are protected, so the
                    # trimap's 3px support growth must never leak outside the white area.
                    alpha = cv2.bitwise_and(alpha, mask_constraint)
                return alpha, colour, note

        cutout_png, bbox, tight_mask = await asyncio.to_thread(
            extract_rgba_cutout, image_bgr, cutout_mask, True, extra_alpha, True, True, matte_pipeline
        )
        if mask_constraint is not None:
            tight_mask = cv2.bitwise_and(tight_mask, mask_constraint)
        if int(np.count_nonzero(tight_mask)) >= 25:
            mask_for_layer = tight_mask
        mask_png = await asyncio.to_thread(encode_mask_png, mask_for_layer)

        cutout_url = await self.storage.put_bytes(
            f"projects/{project_id}/objects/{layer_id}.png",
            cutout_png,
            content_type="image/png",
        )
        mask_url = await self.storage.put_bytes(
            f"projects/{project_id}/masks/{layer_id}.png",
            mask_png,
            content_type="image/png",
        )
        name = custom_name or (seg.label if seg.label != "Object" else f"Object {index_hint}")

        # Report §15.4: store the object's mean tonal relative depth so the editor can
        # offer depth-aware ordering and scale hints. Tonal estimate only — never a
        # measured distance.
        relative_depth: float | None = None
        if quality_mode != "instant":
            try:
                depth_map = await asyncio.to_thread(estimate_relative_depth_map, image_bgr)
                solid_for_depth = np.where(mask_for_layer > 0, 255, 0).astype(np.uint8)
                if int(np.count_nonzero(solid_for_depth)) >= 25:
                    relative_depth = round(float(depth_map[solid_for_depth > 0].mean()), 4)
            except Exception:
                relative_depth = None

        # Report §16.3/16.4: synthesize a contact/cast shadow as its OWN asset
        # (never baked into the cutout). Skipped when a real cast shadow was already
        # carried in `extra_alpha` — one shadow, not two.
        shadow_url: str | None = None
        shadow_params: LayerShadowParams | None = None
        if (
            generate_shadow
            and self.settings.shadow_synthesis
            and quality_mode != "instant"
            and extra_alpha is None
        ):
            shadow_asset = await self._build_shadow_asset(
                project_id, image_bgr, mask_for_layer
            )
            if shadow_asset is not None:
                shadow_url, shadow_params = shadow_asset

        return ObjectLayer(
            id=layer_id,
            name=name,
            imageUrl=cutout_url,
            maskUrl=mask_url,
            x=bbox.x,
            y=bbox.y,
            width=bbox.width,
            height=bbox.height,
            originalBbox=bbox,
            rotation=0.0,
            scaleX=1.0,
            scaleY=1.0,
            opacity=1.0,
            visible=True,
            locked=False,
            confidence=round(float(seg.confidence), 3),
            sourcePrompt=seg.prompt_summary,
            sourceLayerId=source_layer_id,
            extractionPrompt=extraction_prompt,
            mergedLayerIds=merged_layer_ids or [],
            relativeDepth=relative_depth,
            shadowUrl=shadow_url,
            shadow=shadow_params,
        )

    async def _build_shadow_asset(
        self,
        project_id: str,
        image_bgr: np.ndarray,
        object_mask: np.ndarray,
    ) -> tuple[str, LayerShadowParams] | None:
        """Synthesize one contact/cast shadow asset for a freshly grabbed object.

        The shadow is a full-frame BGRA asset attached to the object
        (``shadowUrl``) and rendered beneath it in the object's transformed local
        space; it is never baked into the cutout pixels, so the user can restyle
        or remove it without touching the object (report §16.1). The full frame is
        kept so cast shading can extend past the cutout crop box. Returns ``None``
        when no usable shadow could be generated.
        """
        try:
            result = await asyncio.to_thread(synthesize_shadow, image_bgr, object_mask)
        except Exception:
            return None
        alpha = result.rgba[:, :, 3]
        if int(np.count_nonzero(alpha)) < 200:
            return None
        shadow_id = f"shd_{uuid.uuid4().hex[:8]}"
        png = await asyncio.to_thread(encode_png, result.rgba)
        url = await self.storage.put_bytes(
            f"projects/{project_id}/shadows/{shadow_id}.png",
            png,
            content_type="image/png",
        )
        params = LayerShadowParams(
            directionDeg=round(float(result.params.direction_deg), 2),
            softnessPx=round(float(result.params.softness_px), 2),
            strength=round(float(result.params.strength), 3),
            supportY=(
                round(float(result.params.support_y), 2)
                if result.params.support_y is not None
                else None
            ),
            source=result.params.source,
        )
        return url, params

    async def _rebuild_clean_plate(
        self,
        project: ProjectDocument,
        dilation_radius: int,
        inpaint_mode: InpaintMode,
        excluded_layer_ids: set[str] | None = None,
        fill_only: bool = False,
        plate_suffix: str = "",
    ) -> None:
        """Rebuild the plate from the immutable original and every current removal.

        The plate is always derived from the original, never from the previous plate, so
        repeated grabs cannot stack blur into the fill. Every layer mask, plus every
        erased region recorded on the background, is combined before inpainting.
        """
        excluded = excluded_layer_ids or set()
        image_bgr = await self._load_original_bgr(project.id)
        h, w = image_bgr.shape[:2]
        # Even when AI reconstruction is disabled, the source image must no longer
        # contain the separated object. A fast local fill guarantees that invariant.
        effective_mode = InpaintMode.TELEA if fill_only else inpaint_mode
        effective_radius = min(dilation_radius, 6) if fill_only else dilation_radius
        masks: list[np.ndarray] = []

        # Surface text sits on top of the object; it must not erase that object's pixels.
        active_layers = [
            layer
            for layer in [*project.objects, *project.texts]
            if layer.id not in excluded
            and not (layer.type == "text" and layer.warp is not None)
        ]
        for layer in active_layers:
            mask_key = f"projects/{project.id}/masks/{layer.id}.png"
            if not await self.storage.exists(mask_key):
                continue
            mask_bytes = await self.storage.get_bytes(mask_key)
            mask = await asyncio.to_thread(decode_mask_bytes, mask_bytes, (h, w))
            if layer.type == "text":
                # Text holes are dilated here, clamped to the line's own box and
                # kept off neighbouring ink, so the inpainting radius can never
                # smear unselected text on tight leading.
                polygon = layer.polygon or None
                mask = await asyncio.to_thread(
                    _dilate_text_mask, mask, polygon, image_bgr, effective_radius
                )
            else:
                mask = await asyncio.to_thread(OpenCVMaskDilator.dilate, mask, effective_radius)
            masks.append(mask)

        # An object erased without a layer leaves no layer mask. Its stored mask keeps
        # the region removed on every later rebuild, so it cannot reappear.
        for erased_url in project.background.erased_mask_urls:
            try:
                erased_bytes = await self.storage.get_bytes(self._asset_key(erased_url))
            except FileNotFoundError:
                continue
            erased_mask = await asyncio.to_thread(decode_mask_bytes, erased_bytes, (h, w))
            masks.append(
                await asyncio.to_thread(OpenCVMaskDilator.dilate, erased_mask, effective_radius)
            )

        if not masks:
            project.background.clean_plate_url = None
            project.background.combined_mask_url = None
            project.background.image_url = project.original_image_url
            project.background.plate_revision = 0
            project.background.variations = []
            return

        combined = await asyncio.to_thread(combine_masks, masks, (h, w))
        hole_px = int(np.count_nonzero(combined))

        # Report §14.5 — automatic engine routing. `AUTO` classifies the hole's
        # surroundings (context ring texture/lines/complexity) and picks the engine;
        # the setting only decides whether AUTO is honoured.
        stats = None
        if inpaint_mode == InpaintMode.AUTO:
            if self.settings.inpaint_auto_route:
                stats = await asyncio.to_thread(analyze_context_ring, image_bgr, combined)
                plan = await asyncio.to_thread(plan_reconstruction, stats, hole_px, int(h * w))
                effective_mode = _engine_from_plan(plan.recommended_engine, self.settings)
            else:
                effective_mode = InpaintMode.LAMA
        else:
            effective_mode = inpaint_mode

        inpainter = build_inpainting_service(self.settings, effective_mode)
        # Masks were already dilated per layer above (text holes clamped to their
        # own line), so the engine must not expand them a second time.
        clean_bgr, dilated_mask = await inpainter.inpaint(image_bgr, combined, 0)
        # Report §14.10 — protected-pixel compositing: outside the approved hole the
        # original pixels are restored explicitly, whatever the engine did inside.
        clean_bgr = await asyncio.to_thread(enforce_protected_pixels, image_bgr, clean_bgr, combined)

        # Report §14.9 — ranked background variations: run the affordable alternative
        # engines on the same hole, score every candidate from image evidence, keep the
        # winner as the plate and store the runners-up for one-click switching.
        project.background.variations = []
        candidates: list[tuple[str, np.ndarray]] = [(effective_mode.value, clean_bgr)]
        if (
            self.settings.inpaint_variations
            and not fill_only
            and stats is None
            and effective_mode in (InpaintMode.LAMA, InpaintMode.TELEA)
            and hole_px * 4 < h * w
        ):
            stats = await asyncio.to_thread(analyze_context_ring, image_bgr, combined)
        if self.settings.inpaint_variations and not fill_only and stats is not None:
            alternates = [
                mode
                for mode in (InpaintMode.TELEA, InpaintMode.LAMA)
                if mode != effective_mode
            ]
            for alt in alternates:
                try:
                    alt_service = build_inpainting_service(self.settings, alt)
                    alt_bgr, _ = await alt_service.inpaint(image_bgr, combined, 0)
                    alt_bgr = await asyncio.to_thread(
                        enforce_protected_pixels, image_bgr, alt_bgr, combined
                    )
                    candidates.append((alt.value, alt_bgr))
                except Exception:
                    continue
            if len(candidates) >= 2:
                candidate_images = {name: image for name, image in candidates}
                ranked = await asyncio.to_thread(
                    rank_reconstructions, image_bgr, candidates, combined, stats
                )
                best = ranked[0]
                best_bgr = candidate_images[best.engine]
                if best.engine != effective_mode.value:
                    clean_bgr = best_bgr
                for item in ranked[1:3]:
                    var_png = await asyncio.to_thread(encode_png, candidate_images[item.engine])
                    var_url = await self.storage.put_bytes(
                        f"projects/{project.id}/variations/{uuid.uuid4().hex[:8]}.png",
                        var_png,
                        content_type="image/png",
                    )
                    project.background.variations.append(
                        BackgroundVariation(
                            id=f"var_{uuid.uuid4().hex[:8]}",
                            imageUrl=_versioned_url(var_url),
                            engine=item.engine,
                            score=round(float(item.score), 3),
                            note=item.note,
                        )
                    )

        clean_png = await asyncio.to_thread(encode_png, clean_bgr)
        dilated_png = await asyncio.to_thread(encode_mask_png, dilated_mask)

        clean_url = await self.storage.put_bytes(
            f"projects/{project.id}/clean_plate{plate_suffix}.png",
            clean_png,
            content_type="image/png",
        )
        combined_mask_url = await self.storage.put_bytes(
            f"projects/{project.id}/combined_mask{plate_suffix}.png",
            dilated_png,
            content_type="image/png",
        )

        versioned_clean = _versioned_url(clean_url)
        project.background.clean_plate_url = versioned_clean
        project.background.combined_mask_url = _versioned_url(combined_mask_url)
        project.background.image_url = versioned_clean
        project.background.plate_revision += 1
        project.dilation_radius = dilation_radius
        project.inpaint_mode = inpaint_mode

    async def _persist_step_mask(
        self, project_id: str, job_id: str, mask_png: Any
    ) -> str | None:
        """Move a replay mask out of the document and into the asset store."""
        if not isinstance(mask_png, str) or "," not in mask_png:
            return None
        if not mask_png.startswith("data:image/"):
            return None
        try:
            raw = base64.b64decode(mask_png.split(",", 1)[1], validate=False)
        except (ValueError, TypeError):
            return None
        if not raw or len(raw) > 8_000_000:
            return None
        try:
            return await self.storage.put_bytes(
                f"projects/{project_id}/step_masks/{job_id}.png",
                raw,
                content_type="image/png",
            )
        except (OSError, ValueError):
            return None

    async def _record_extraction_step(
        self,
        project: ProjectDocument,
        job_id: str,
        tool: str,
        label: str,
        params: dict[str, Any] | None,
        baseline: dict[str, Any],
    ) -> None:
        """Append one typed AI step after a job succeeds (audit U4)."""
        step_params = _json_safe(params or {})
        mask_png = step_params.pop("maskPng", None)
        mask_ref = await self._persist_step_mask(project.id, job_id, mask_png)
        if mask_ref:
            step_params["maskRef"] = mask_ref
        elif mask_png:
            step_params["maskAttached"] = True

        before_object_ids = list(baseline["objectIds"])
        before_text_ids = list(baseline["textIds"])
        before_hotspot_ids = list(baseline["hotspotIds"])
        before_objects = set(before_object_ids)
        before_texts = set(before_text_ids)
        after_objects = {item.id for item in project.objects}
        after_texts = {item.id for item in project.texts}
        after_hotspots = {item.id for item in project.hotspots}

        result_layer_ids = [item.id for item in project.objects if item.id not in before_objects]
        result_layer_ids += [item.id for item in project.texts if item.id not in before_texts]
        removed_object_ids = before_objects - after_objects
        removed_text_ids = before_texts - after_texts

        assets: list[str] = []
        for layer in project.objects:
            if layer.id in result_layer_ids:
                assets.extend([layer.image_url, layer.mask_url])
        for layer in project.texts:
            if layer.id in result_layer_ids:
                assets.append(layer.mask_url)
        after_bg = _background_state(project)
        before_bg = baseline["background"]
        for key in ("imageUrl", "cleanPlateUrl", "combinedMaskUrl"):
            if after_bg.get(key) and after_bg.get(key) != before_bg.get(key):
                assets.append(after_bg[key])
        if mask_ref:
            assets.append(mask_ref)

        # Persist only entries this step actually removed; unchanged layers stay
        # in the live document and do not need a second copy.
        before_removed_objects = [
            data for data in baseline["objects"] if data.get("id") in removed_object_ids
        ]
        before_removed_texts = [
            data for data in baseline["texts"] if data.get("id") in removed_text_ids
        ]
        removed_hotspot_ids = [item for item in before_hotspot_ids if item not in after_hotspots]
        before_removed_hotspots = [
            data for data in baseline["hotspots"] if data.get("id") in set(removed_hotspot_ids)
        ]

        step = ExtractionStepRecord(
            id=f"step_{uuid.uuid4().hex[:10]}",
            jobId=job_id,
            tool=tool,
            label=label,
            params=step_params,
            resultLayerIds=list(dict.fromkeys(result_layer_ids)),
            resultAssetRefs=[item for item in dict.fromkeys(assets) if isinstance(item, str) and item],
            removedHotspotIds=removed_hotspot_ids,
            beforeLayerOrder=list(baseline["layerOrder"]),
            beforeHotspotIds=before_hotspot_ids,
            beforeRemovedObjects=_json_safe(before_removed_objects),
            beforeRemovedTexts=_json_safe(before_removed_texts),
            beforeRemovedHotspots=_json_safe(before_removed_hotspots),
            beforeBackground=_json_safe(before_bg),
            afterBackground=_json_safe(after_bg),
            note="Replay restores this step's baseline before re-running it.",
        )
        project.steps = [*project.steps, step][-MAX_EXTRACTION_STEPS:]

    def _spawn_job(
        self,
        project_id: str,
        initial_stage: PipelineStage,
        message: str,
        coro_factory,
        step_tool: str | None = None,
        step_label: str | None = None,
        step_params: dict[str, Any] | None = None,
    ) -> JobStatusResponse:
        self._prune_expired_jobs()
        job_id = f"job_{uuid.uuid4().hex[:10]}"
        project = self._projects.get(project_id)
        if project is None:
            raise FileNotFoundError(f"Project '{project_id}' not found.")

        self._update_job(job_id, project, PipelineStage.QUEUED, 5, message)

        async def runner() -> None:
            async with self._lock_for(project_id):
                proj = await self.get_project(project_id)
                baseline = _step_baseline(proj) if step_tool else None
                try:
                    await coro_factory(job_id, proj)
                    if step_tool and baseline is not None:
                        await self._record_extraction_step(
                            proj,
                            job_id,
                            step_tool,
                            step_label or step_tool.replace("_", " "),
                            step_params,
                            baseline,
                        )
                    await self._save_project(proj)
                    self._update_job(job_id, proj, PipelineStage.READY, 100, "Complete")
                except asyncio.CancelledError:
                    self._update_job(
                        job_id,
                        proj,
                        PipelineStage.ERROR,
                        100,
                        "Job cancelled",
                        error="Job cancelled",
                    )
                    await self._save_project(proj)
                    raise
                except Exception as exc:
                    self._update_job(
                        job_id,
                        proj,
                        PipelineStage.ERROR,
                        100,
                        f"Pipeline failed: {exc}",
                        error=str(exc),
                    )
                    await self._save_project(proj)

        task = asyncio.create_task(runner())
        self._tasks.add(task)
        self._job_tasks[job_id] = task

        def _forget(done: asyncio.Task[None]) -> None:
            self._tasks.discard(done)
            self._job_tasks.pop(job_id, None)

        task.add_done_callback(_forget)
        return self._jobs[job_id]

    async def start_grab_object(self, project_id: str, req: GrabObjectRequest) -> JobStatusResponse:
        project = await self.get_project(project_id)
        if (
            req.point is None
            and not req.points
            and req.box is None
            and req.polygon is None
            and req.stroke is None
        ):
            raise ValueError("A `point`, `points`, `box`, `polygon`, or `stroke` prompt is required.")

        mask_lock: np.ndarray | None = None
        if req.mask_png:
            try:
                mask_lock = decode_mask_data_url(req.mask_png, (project.height, project.width))
            except ImageValidationError as exc:
                raise ValueError(str(exc)) from exc

        async def work(job_id: str, proj: ProjectDocument) -> None:
            self._update_job(job_id, proj, PipelineStage.SEGMENTING, 25, "Running SAM 2 segmentation...")
            image_bgr = await self._load_source_bgr(proj)

            if req.polygon is not None:
                seg = await self.segmentation.segment_polygon(image_bgr, req.polygon)
            elif req.points:
                seg = await self.segmentation.segment_points(image_bgr, req.points)
            elif req.stroke is not None:
                seg = await self.segmentation.segment_stroke(image_bgr, req.stroke)
            else:
                seg = await self.segmentation.segment_prompt(
                    image_bgr, point=req.point, box=req.box
                )

            source_id = req.source_layer_id or "background"
            source_mask = await self._load_layer_mask(proj, source_id, image_bgr.shape[:2])
            if source_mask is not None:
                seg.mask = cv2.bitwise_and(seg.mask, source_mask)
                if int(np.count_nonzero(seg.mask)) < 25:
                    raise ValueError(
                        "The selection does not overlap the selected source layer."
                    )

            # Hard-mask lock: only white pixels of the supplied mask may change.
            if mask_lock is not None:
                seg.mask = cv2.bitwise_and(seg.mask, mask_lock)
                if int(np.count_nonzero(seg.mask)) < 25:
                    raise ValueError("The selection does not overlap the white area of the mask.")

            if req.discard_layer:
                # Magic-eraser mode: erase the region from the base image without a layer.
                # The mask is recorded on the background, so later plate rebuilds keep
                # the region removed instead of bringing the pixels back.
                self._update_job(
                    job_id,
                    proj,
                    PipelineStage.INPAINTING,
                    70,
                    "Erasing the selected region...",
                )
                erased_url = await self.storage.put_bytes(
                    f"projects/{proj.id}/erased/{uuid.uuid4().hex[:8]}.png",
                    await asyncio.to_thread(encode_mask_png, seg.mask),
                    content_type="image/png",
                )
                proj.background.erased_mask_urls.append(erased_url)
                radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
                mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
                await self._rebuild_clean_plate(
                    proj, radius, mode, fill_only=not req.auto_inpaint
                )
                return

            layer = await self._build_object_layer(
                proj.id,
                image_bgr,
                seg,
                custom_name=req.name,
                index_hint=len(proj.objects) + 1,
                source_layer_id=source_id,
                mask_constraint=mask_lock,
                quality_mode=proj.quality_mode,
                generate_shadow=req.generate_shadow,
            )
            proj.objects.append(layer)
            proj.layer_order.append(layer.id)

            self._update_job(
                job_id,
                proj,
                PipelineStage.INPAINTING,
                70,
                "Separating object from its source layer...",
            )
            radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
            mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
            await self._rebuild_clean_plate(
                proj, radius, mode, fill_only=not req.auto_inpaint
            )

        return self._spawn_job(
            project_id,
            PipelineStage.SEGMENTING,
            "Queued object extraction...",
            work,
            step_tool="erase_object" if req.discard_layer else "grab_object",
            step_label="Magic Eraser" if req.discard_layer else "Grab Object",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def _make_hotspot(
        self,
        project: ProjectDocument,
        mask: np.ndarray,
        label: str,
        source: str,
        confidence: float,
        point: tuple[float, float] | None = None,
    ) -> Hotspot:
        """Store one pin mask and return its record."""
        hotspot_id = f"hs_{uuid.uuid4().hex[:8]}"
        binary = np.where(mask > 127, 255, 0).astype(np.uint8)
        mask_png = await asyncio.to_thread(encode_mask_png, binary)
        mask_url = await self.storage.put_bytes(
            f"projects/{project.id}/hotspot_masks/{hotspot_id}.png",
            mask_png,
            content_type="image/png",
        )
        anchor = point or pole_of_inaccessibility(binary)
        x, y, width, height = mask_bbox(binary)
        return Hotspot(
            id=hotspot_id,
            label=label,
            source=source,
            x=x,
            y=y,
            width=width,
            height=height,
            point=PolygonPoint(x=anchor[0], y=anchor[1]),
            maskUrl=mask_url,
            confidence=round(float(confidence), 3),
            visible=True,
        )

    async def place_surface_text(
        self, project_id: str, req: SurfaceTextRequest
    ) -> ProjectDocument:
        """Fit a warped text layer to one hotspot's surface.

        The layer is a draft: the corners and arcs come from the object outline. A
        generative pass would take the same mask to blend the ink into the surface.
        """
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            hotspot = next(
                (item for item in project.hotspots if item.id == req.hotspot_id), None
            )
            if hotspot is None:
                raise FileNotFoundError(f"Hotspot '{req.hotspot_id}' not found.")

            image_bgr = await self._load_original_bgr(project.id)
            height, width = image_bgr.shape[:2]
            mask_bytes = await self.storage.get_bytes(self._asset_key(hotspot.mask_url))
            mask = await asyncio.to_thread(decode_mask_bytes, mask_bytes, (height, width))
            if int(np.count_nonzero(mask > 127)) < 25:
                raise ValueError("That pin has no usable surface to place text on.")

            quad = oriented_quad(mask)
            topology = req.topology or estimate_topology(mask)
            arcs = surface_arcs(topology)
            x, y, box_width, box_height, font_size = fit_text_size(quad)

            layer = TextLayer(
                id=f"txt_{uuid.uuid4().hex[:8]}",
                name=f"Text on {hotspot.label}"[:48],
                text=req.text,
                x=x,
                y=y,
                width=box_width,
                height=box_height,
                polygon=[PolygonPoint(x=point[0], y=point[1]) for point in quad],
                rotation=0.0,
                fontSize=font_size,
                fontFamily=req.font_family,
                fontWeight=req.font_weight,
                fontStyle="normal",
                fill=req.fill,
                align="center",
                lineHeight=1.1,
                letterSpacing=0.0,
                opacity=1.0,
                visible=True,
                locked=False,
                maskUrl=hotspot.mask_url,
                confidence=hotspot.confidence,
                matchedFonts=[],
                warp=TextWarp(
                    corners=[PolygonPoint(x=point[0], y=point[1]) for point in quad],
                    topArc=arcs["top"],
                    bottomArc=arcs["bottom"],
                    leftArc=arcs["left"],
                    rightArc=arcs["right"],
                    topology=topology,
                    finish=req.finish,
                    targetMaskUrl=hotspot.mask_url,
                    targetLabel=hotspot.label,
                    renderState="draft_preview",
                    note=SURFACE_NOTE,
                ),
            )
            project.texts.append(layer)
            project.layer_order.append(layer.id)
            await self._save_project(project)
            return project

    async def scan_hotspots(
        self, project_id: str, max_hotspots: int = 6
    ) -> HotspotScanResponse:
        """Scan the image and place white-circle pins over detected objects.

        Manual pins are kept. New pins keep a minimum gap so circles do not overlap.
        """
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            image_bgr = await self._load_source_bgr(project)
            height, width = image_bgr.shape[:2]
            results = await self.segmentation.auto_detect_objects(
                image_bgr, max_objects=max_hotspots, allow_fallback=False
            )

            manual = [item for item in project.hotspots if item.source == "user_pin"]
            anchors = [(item.point.x, item.point.y) for item in manual]
            spacing = min_pin_spacing(width, height)
            used_labels: dict[str, int] = {}
            created: list[Hotspot] = []
            for index, seg in enumerate(results, start=1):
                if int(np.count_nonzero(seg.mask > 127)) < MIN_MASK_PIXELS:
                    continue
                anchor = pole_of_inaccessibility(seg.mask)
                if not keep_apart(anchor, anchors, spacing):
                    continue
                label = label_for_mask(image_bgr, seg.mask, index, used_labels)
                created.append(
                    await self._make_hotspot(
                        project, seg.mask, label, "auto_scan", seg.confidence, anchor
                    )
                )
                anchors.append(anchor)
                if len(created) >= max_hotspots:
                    break

            project.hotspots = [*manual, *created]
            await self._save_project(project)
            return HotspotScanResponse(hotspots=project.hotspots, note=HOTSPOT_NOTE)

    async def add_hotspot(
        self, project_id: str, req: HotspotPointRequest
    ) -> HotspotScanResponse:
        """Add one manual pin where the scan missed an object."""
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            if len(project.hotspots) >= 12:
                raise ValueError("A scene holds at most 12 pins. Dismiss one first.")
            image_bgr = await self._load_source_bgr(project)
            seg = await self.segmentation.segment_prompt(image_bgr, point=req.point)
            mask = np.where(seg.mask > 127, 255, 0).astype(np.uint8)
            if int(np.count_nonzero(mask)) < MIN_MASK_PIXELS:
                raise ValueError("Nothing usable was found at that point.")
            label = (req.label or "").strip()
            if not label:
                label = label_for_mask(image_bgr, mask, len(project.hotspots) + 1)
            hotspot = await self._make_hotspot(
                project, mask, label[:48], "user_pin", seg.confidence
            )
            project.hotspots.append(hotspot)
            await self._save_project(project)
            return HotspotScanResponse(hotspots=project.hotspots, note=HOTSPOT_NOTE)

    async def remove_hotspot(self, project_id: str, hotspot_id: str) -> ProjectDocument:
        """Dismiss one pin. The stored mask asset stays for existing edit records."""
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            remaining = [item for item in project.hotspots if item.id != hotspot_id]
            if len(remaining) == len(project.hotspots):
                raise FileNotFoundError(f"Hotspot '{hotspot_id}' not found.")
            project.hotspots = remaining
            await self._save_project(project)
            return project

    async def start_scoped_edit(
        self, project_id: str, req: ScopedEditRequest
    ) -> JobStatusResponse:
        """Cut only the pinned regions into layers and rebuild only those pixels."""
        project = await self.get_project(project_id)
        wanted = list(dict.fromkeys(req.hotspot_ids))
        selected = [item for item in project.hotspots if item.id in set(wanted)]
        if not selected:
            raise ValueError("Select at least one hotspot that still exists.")

        async def work(job_id: str, proj: ProjectDocument) -> None:
            self._update_job(job_id, proj, PipelineStage.SEGMENTING, 20, "Reading pin masks...")
            image_bgr = await self._load_source_bgr(proj)
            height, width = image_bgr.shape[:2]
            targets = [item for item in proj.hotspots if item.id in set(wanted)]
            if not targets:
                raise ValueError("The selected pins are no longer in this project.")

            masks: list[np.ndarray] = []
            for item in targets:
                mask_bytes = await self.storage.get_bytes(self._asset_key(item.mask_url))
                masks.append(await asyncio.to_thread(decode_mask_bytes, mask_bytes, (height, width)))

            radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
            scoped_mask = await asyncio.to_thread(dilate_union, masks, (height, width), radius)
            scoped_url = await self.storage.put_bytes(
                f"projects/{proj.id}/scoped_masks/{uuid.uuid4().hex[:8]}.png",
                await asyncio.to_thread(encode_mask_png, scoped_mask),
                content_type="image/png",
            )

            self._update_job(
                job_id,
                proj,
                PipelineStage.SEGMENTING,
                45,
                "Separating the pinned objects...",
            )
            created: list[str] = []
            for item, mask in zip(targets, masks, strict=True):
                seg = SegmentationResult(
                    mask=mask,
                    confidence=item.confidence,
                    prompt_summary=f"hotspot({item.source})",
                    label=item.label,
                )
                layer = await self._build_object_layer(
                    proj.id,
                    image_bgr,
                    seg,
                    custom_name=item.label,
                    index_hint=len(proj.objects) + 1,
                    source_layer_id="background",
                    extraction_prompt=req.instruction.strip() or None,
                    quality_mode=proj.quality_mode,
                )
                proj.objects.append(layer)
                proj.layer_order.append(layer.id)
                created.append(layer.id)

            previous = proj.scoped_edits[-1].id if proj.scoped_edits else None
            proj.scoped_edits.append(
                ScopedEdit(
                    id=f"edit_{uuid.uuid4().hex[:8]}",
                    instruction=req.instruction.strip(),
                    hotspotIds=[item.id for item in targets],
                    maskUrl=scoped_url,
                    layerIds=created,
                    previousEditId=previous,
                    note=SCOPED_EDIT_NOTE,
                )
            )
            applied = {item.id for item in targets}
            proj.hotspots = [item for item in proj.hotspots if item.id not in applied]

            self._update_job(
                job_id, proj, PipelineStage.INPAINTING, 75, "Rebuilding only the pinned area..."
            )
            mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
            await self._rebuild_clean_plate(
                proj, radius, mode, fill_only=not req.auto_inpaint
            )

        return self._spawn_job(
            project_id,
            PipelineStage.SEGMENTING,
            "Queued scoped hotspot edit...",
            work,
            step_tool="scoped_edit",
            step_label="Scoped Hotspot Edit",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def preview_auto_detect(
        self, project_id: str, max_objects: int = 8
    ) -> DetectPreviewResponse:
        """Detect candidate objects without creating layers — powers the hover preview."""
        project = await self.get_project(project_id)
        image_bgr = await self._load_source_bgr(project)
        results = await self.segmentation.auto_detect_objects(
            image_bgr, max_objects=max_objects, allow_fallback=False
        )
        boxes: list[DetectedObjectPreview] = []
        for seg in results:
            ys, xs = np.where(seg.mask > 0)
            if len(xs) == 0:
                continue
            boxes.append(
                DetectedObjectPreview(
                    x=float(int(xs.min())),
                    y=float(int(ys.min())),
                    width=float(max(1, int(xs.max()) + 1 - int(xs.min()))),
                    height=float(max(1, int(ys.max()) + 1 - int(ys.min()))),
                    confidence=round(float(seg.confidence), 3),
                    label=seg.label,
                )
            )
        return DetectPreviewResponse(boxes=boxes)

    async def preview_selection(
        self, project_id: str, req: SelectionPreviewRequest
    ) -> SelectionPreviewResponse:
        """Return the object area a grab would use, without changing the project.

        The user checks the painted area first, can add or remove pixels, and only then
        commits. The commit sends this mask back as a hard lock.
        """
        project = await self.get_project(project_id)
        if (
            req.point is None
            and not req.points
            and req.box is None
            and req.polygon is None
            and req.stroke is None
        ):
            raise ValueError(
                "A `point`, `points`, `box`, `polygon`, or `stroke` prompt is required."
            )

        image_bgr = await self._load_source_bgr(project)
        if req.polygon is not None:
            seg = await self.segmentation.segment_polygon(image_bgr, req.polygon)
        elif req.points:
            seg = await self.segmentation.segment_points(image_bgr, req.points)
        elif req.stroke is not None:
            seg = await self.segmentation.segment_stroke(image_bgr, req.stroke)
        else:
            seg = await self.segmentation.segment_prompt(
                image_bgr, point=req.point, box=req.box
            )

        source_id = req.source_layer_id or "background"
        source_mask = await self._load_layer_mask(project, source_id, image_bgr.shape[:2])
        if source_mask is not None:
            seg.mask = cv2.bitwise_and(seg.mask, source_mask)
            if int(np.count_nonzero(seg.mask)) < 25:
                raise ValueError("The selection does not overlap the selected source layer.")

        if req.mask_png:
            try:
                lock = decode_mask_data_url(req.mask_png, (project.height, project.width))
            except ImageValidationError as exc:
                raise ValueError(str(exc)) from exc
            seg.mask = cv2.bitwise_and(seg.mask, lock)

        if int(np.count_nonzero(seg.mask)) < 25:
            raise ValueError("Nothing was selected. Draw over the object again.")

        mask = await asyncio.to_thread(refine_object_mask, seg.mask)
        # Show what the grab will cut: the matte trims background pixels that sit inside
        # the found region, so the painted area equals the object, not its bounding area.
        alpha, _, note = await asyncio.to_thread(build_object_matte, image_bgr, mask, None)
        if note == MATTE_NOTE_COLOUR:
            tight = np.where(alpha > 8, 255, 0).astype(np.uint8)
            if int(np.count_nonzero(tight)) >= 25:
                mask = tight

        ys, xs = np.where(mask > 0)
        if len(xs) == 0:
            raise ValueError("Nothing was selected. Draw over the object again.")
        x_min = int(xs.min())
        y_min = int(ys.min())
        width = max(1, int(xs.max()) + 1 - x_min)
        height = max(1, int(ys.max()) + 1 - y_min)

        mask_png = await asyncio.to_thread(encode_mask_png, mask)
        data_url = "data:image/png;base64," + base64.b64encode(mask_png).decode("ascii")
        candidates = await self._selection_candidates(image_bgr, req, mask, seg)
        return SelectionPreviewResponse(
            mask_png=data_url,
            label=seg.label,
            confidence=round(float(seg.confidence), 3),
            area=int(np.count_nonzero(mask)),
            bbox=BoundingBox(x=float(x_min), y=float(y_min), width=float(width), height=float(height)),
            note="Check the painted area. Paint to add or remove pixels, then grab.",
            candidates=candidates,
            selectedIndex=0,
        )

    async def _selection_candidates(
        self,
        image_bgr: np.ndarray,
        req: SelectionPreviewRequest,
        primary_mask: np.ndarray,
        seg: SegmentationResult,
    ) -> list[SelectionCandidate]:
        """Rank alternative interpretations of the same prompt (report §12.5).

        A click on a person's jacket may legitimately mean the jacket, the whole
        person, or a clothing group. Region proposals that overlap the primary mask
        are scored with the weighted candidate score and returned ranked, so the UI
        can cycle (Tab) instead of forcing one guess. Failures degrade to the single
        primary proposal — the preview must never fail because of this enrichment.
        """
        try:
            point: tuple[float, float] | None = None
            if req.point is not None:
                point = (req.point.x, req.point.y)
            elif req.points:
                point = (req.points[0].x, req.points[0].y)
            elif req.box is not None:
                point = (req.box.x + req.box.width / 2.0, req.box.y + req.box.height / 2.0)

            depth_map = await asyncio.to_thread(estimate_relative_depth_map, image_bgr)
            region_masks = await asyncio.to_thread(detect_region_candidates, image_bgr, 20)

            primary_area = max(1, int(np.count_nonzero(primary_mask)))
            primary_sum = primary_mask.astype(np.float32) / 255.0
            results: list[SegmentationResult] = [
                SegmentationResult(
                    mask=primary_mask,
                    confidence=float(seg.confidence),
                    prompt_summary=seg.prompt_summary,
                    label=seg.label,
                )
            ]
            seen_boxes: list[tuple[int, int, int, int]] = []
            for candidate_mask in region_masks:
                binary = np.where(candidate_mask > 127, 255, 0).astype(np.uint8)
                area = int(np.count_nonzero(binary))
                if area < 200 or area < 0.2 * primary_area:
                    continue
                inter = float((binary.astype(np.float32) / 255.0 * primary_sum).sum())
                union = float(area + primary_area - inter)
                iou = inter / max(1.0, union)
                if iou < 0.12 or iou > 0.985:
                    continue
                ys, xs = np.where(binary > 0)
                box = (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max()))
                if any(
                    abs(box[0] - b[0]) <= 4
                    and abs(box[1] - b[1]) <= 4
                    and abs(box[2] - b[2]) <= 4
                    and abs(box[3] - b[3]) <= 4
                    for b in seen_boxes
                ):
                    continue
                seen_boxes.append(box)
                results.append(
                    SegmentationResult(
                        mask=binary,
                        confidence=0.5,
                        prompt_summary=seg.prompt_summary,
                        label="Alternative region",
                    )
                )
                if len(results) >= 4:
                    break

            ranked = await asyncio.to_thread(
                rank_candidates,
                image_bgr,
                results,
                seg.prompt_summary or "",
                point,
                depth_map,
            )
            candidates: list[SelectionCandidate] = []
            for rank_index, item in enumerate(ranked[:3]):
                binary = np.where(item.result.mask > 127, 255, 0).astype(np.uint8)
                ys, xs = np.where(binary > 0)
                if len(xs) == 0:
                    continue
                cand_png = await asyncio.to_thread(encode_mask_png, binary)
                cand_url = "data:image/png;base64," + base64.b64encode(cand_png).decode("ascii")
                candidates.append(
                    SelectionCandidate(
                        maskPng=cand_url,
                        score=round(float(item.score), 4),
                        factors={name: round(float(value), 4) for name, value in item.factors.items()},
                        area=int(np.count_nonzero(binary)),
                        bbox=BoundingBox(
                            x=float(xs.min()),
                            y=float(ys.min()),
                            width=float(int(xs.max()) + 1 - int(xs.min())),
                            height=float(int(ys.max()) + 1 - int(ys.min())),
                        ),
                        label=seg.label if rank_index == 0 else f"Alternative {rank_index}",
                        note=(
                            "Best match for your click."
                            if rank_index == 0
                            else "Press Tab to cycle alternative selections."
                        ),
                    )
                )
            return candidates
        except Exception:
            return []

    async def apply_shadow_layer(
        self, project_id: str, req: ShadowLayerRequest
    ) -> ProjectDocument:
        """Create, restyle or remove the synthetic shadow of one object layer.

        The shadow is regenerated from the layer's mask with the requested direction,
        softness and strength (report §16.4: the user can always correct it). The
        object's own pixels are never modified — the shadow is a separate asset.
        """
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            layer = next(
                (item for item in project.objects if item.id == req.layer_id), None
            )
            if layer is None:
                raise FileNotFoundError(f"Object layer '{req.layer_id}' not found.")

            if req.remove:
                layer.shadow_url = None
                layer.shadow = None
                await self._save_project(project)
                return project

            image_bgr = await self._load_original_bgr(project.id)
            mask_bytes = await self.storage.get_bytes(self._asset_key(layer.mask_url))
            mask = await asyncio.to_thread(
                decode_mask_bytes, mask_bytes, (project.height, project.width)
            )
            if int(np.count_nonzero(mask)) < 25:
                raise ValueError("That layer has no usable mask to cast a shadow from.")

            kwargs: dict[str, Any] = {}
            if req.direction_deg is not None:
                kwargs["direction_deg"] = req.direction_deg
            if req.softness_px is not None:
                kwargs["softness_px"] = req.softness_px
            if req.strength is not None:
                kwargs["strength"] = req.strength
            try:
                result = await asyncio.to_thread(synthesize_shadow, image_bgr, mask, **kwargs)
            except Exception as exc:
                raise ValueError(f"Shadow synthesis failed: {exc}") from exc
            alpha = result.rgba[:, :, 3]
            if int(np.count_nonzero(alpha)) < 200:
                raise ValueError("No shadow could be synthesized for this layer.")

            png = await asyncio.to_thread(encode_png, result.rgba)
            shadow_id = f"shd_{uuid.uuid4().hex[:8]}"
            url = await self.storage.put_bytes(
                f"projects/{project_id}/shadows/{shadow_id}.png",
                png,
                content_type="image/png",
            )
            layer.shadow_url = _versioned_url(url)
            layer.shadow = LayerShadowParams(
                directionDeg=round(float(result.params.direction_deg), 2),
                softnessPx=round(float(result.params.softness_px), 2),
                strength=round(float(result.params.strength), 3),
                supportY=(
                    round(float(result.params.support_y), 2)
                    if result.params.support_y is not None
                    else None
                ),
                source=result.params.source,
            )
            await self._save_project(project)
            return project

    async def harmonize_layer(
        self, project_id: str, req: HarmonizeLayerRequest
    ) -> ProjectDocument:
        """Apply, update or revert a reversible scene tone match (report §16.5).

        The LAB mean/std of the cutout is blended toward the current background
        under its original crop box. The pristine cutout stays stored in
        ``originalImageUrl`` so Revert (or strength 0) restores it exactly and a
        second match never stacks on the first. Alpha is never touched.
        """
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            layer = next(
                (item for item in project.objects if item.id == req.layer_id), None
            )
            if layer is None:
                raise FileNotFoundError(f"Object layer '{req.layer_id}' not found.")

            if req.remove or req.strength <= 0.0:
                if layer.original_image_url:
                    layer.image_url = layer.original_image_url
                layer.original_image_url = None
                layer.harmonization = None
                await self._save_project(project)
                return project

            if not layer.image_url:
                raise ValueError("That layer has no raster cutout to tone-match.")

            pristine_url = layer.original_image_url or layer.image_url
            raw = await self.storage.get_bytes(self._asset_key(pristine_url))
            cutout = await asyncio.to_thread(
                cv2.imdecode, np.frombuffer(raw, np.uint8), cv2.IMREAD_UNCHANGED
            )
            if cutout is None:
                raise ValueError("The layer cutout could not be decoded.")
            if cutout.ndim == 2:
                cutout = await asyncio.to_thread(cv2.cvtColor, cutout, cv2.COLOR_GRAY2BGRA)
            elif cutout.shape[2] == 3:
                cutout = await asyncio.to_thread(cv2.cvtColor, cutout, cv2.COLOR_BGR2BGRA)
            elif cutout.shape[2] >= 4:
                cutout = np.ascontiguousarray(cutout[:, :, :4])
            else:
                raise ValueError("The layer cutout has an unsupported channel count.")

            bg_url = (
                project.background.clean_plate_url
                or project.background.image_url
                or project.original_image_url
            )
            try:
                background_bgr = await self._load_image_url(bg_url)
            except Exception:
                background_bgr = await self._load_original_bgr(project.id)

            bbox = layer.original_bbox
            bbox_xyxy = (
                int(round(bbox.x)),
                int(round(bbox.y)),
                int(round(bbox.x + bbox.width)),
                int(round(bbox.y + bbox.height)),
            )
            matched = await asyncio.to_thread(
                harmonize_lighting,
                cutout,
                background_bgr,
                bbox_xyxy,
                float(req.strength),
            )
            png = await asyncio.to_thread(encode_png, matched)
            url = await self.storage.put_bytes(
                f"projects/{project_id}/objects/{layer.id}_harmonized_{uuid.uuid4().hex[:6]}.png",
                png,
                content_type="image/png",
            )
            if layer.original_image_url is None:
                layer.original_image_url = layer.image_url
            layer.image_url = _versioned_url(url)
            layer.harmonization = LayerHarmonizationParams(
                strength=round(float(req.strength), 3),
                note="Reversible LAB tone match toward the current background (report §16.5).",
            )
            await self._save_project(project)
            return project

    async def perspective_scale(
        self, project_id: str, req: PerspectiveScaleRequest
    ) -> PerspectiveScaleResponse:
        """Depth-aware scale suggestion between two scene points (report §15.5).

        Relative tonal depth is uncalibrated, so the ratio is clamped and the note
        says it is a suggestion — honest terminology, never a measured distance.
        """
        project = await self.get_project(project_id)
        image_bgr = await self._load_original_bgr(project.id)
        suggested, source_depth, dest_depth = await asyncio.to_thread(
            suggest_perspective_scale,
            image_bgr,
            (req.source_point.x, req.source_point.y),
            (req.dest_point.x, req.dest_point.y),
        )
        return PerspectiveScaleResponse(
            suggestedScale=round(float(suggested), 4),
            sourceDepth=round(float(source_depth), 4),
            destDepth=round(float(dest_depth), 4),
            note=(
                "Estimated from tonal relative depth (not a calibrated measurement). "
                "Apply as a starting point and adjust to taste."
            ),
        )

    async def apply_background_variation(
        self, project_id: str, variation_id: str
    ) -> ProjectDocument:
        """Switch the plate to one of the ranked alternative reconstructions."""
        async with self._lock_for(project_id):
            project = await self.get_project(project_id)
            variation = next(
                (item for item in project.background.variations if item.id == variation_id),
                None,
            )
            if variation is None:
                raise FileNotFoundError(f"Background variation '{variation_id}' not found.")
            previous = project.background.clean_plate_url or project.background.image_url
            # The canvas and exports prefer `cleanPlateUrl`, so both fields must move.
            project.background.image_url = variation.image_url
            project.background.clean_plate_url = variation.image_url
            # The applied candidate leaves the variations strip; the plate it replaced
            # becomes the alternative, so the user can always switch back.
            project.background.variations = [
                BackgroundVariation(
                    id=f"var_{uuid.uuid4().hex[:8]}",
                    imageUrl=previous,
                    engine="previous plate",
                    score=0.0,
                    note="The plate that was shown before this switch.",
                )
            ] + [
                item for item in project.background.variations if item.id != variation_id
            ]
            project.background.plate_revision += 1
            await self._save_project(project)
            return project

    async def start_remove_background(
        self, project_id: str, req: RemoveBackgroundRequest
    ) -> JobStatusResponse:
        await self.get_project(project_id)

        async def work(job_id: str, proj: ProjectDocument) -> None:
            self._update_job(
                job_id, proj, PipelineStage.SEGMENTING, 25, "Detecting the foreground subject..."
            )
            image_bgr = await self._load_source_bgr(proj)
            results = await self.segmentation.auto_detect_objects(
                image_bgr, max_objects=req.max_objects, allow_fallback=False
            )
            if not results:
                raise ValueError("No foreground objects were detected to keep.")

            if not req.keep_existing_layers:
                old_ids = {layer.id for layer in [*proj.objects, *proj.texts]}
                proj.layer_order = [lid for lid in proj.layer_order if lid not in old_ids]
                proj.objects = []
                proj.texts = []

            start_index = len(proj.objects) + 1
            for idx, seg in enumerate(results, start=1):
                layer = await self._build_object_layer(
                    proj.id,
                    image_bgr,
                    seg,
                    custom_name=seg.label,
                    index_hint=start_index + idx - 1,
                    quality_mode=proj.quality_mode,
                )
                proj.objects.append(layer)
                proj.layer_order.append(layer.id)

            self._update_job(
                job_id, proj, PipelineStage.INPAINTING, 70, "Building the replacement background..."
            )
            h, w = image_bgr.shape[:2]
            if req.replacement == "transparent":
                plate = np.zeros((h, w, 4), dtype=np.uint8)
            else:
                plate = np.full((h, w, 4), 255, dtype=np.uint8)
                plate[:, :, :3] = (255, 255, 255)
            plate_url = await self.storage.put_bytes(
                f"projects/{proj.id}/replacement_plate.png",
                await asyncio.to_thread(encode_png, plate),
                content_type="image/png",
            )
            proj.background.clean_plate_url = None
            proj.background.combined_mask_url = None
            proj.background.image_url = plate_url

        return self._spawn_job(
            project_id,
            PipelineStage.SEGMENTING,
            "Queued background removal...",
            work,
            step_tool="remove_background",
            step_label="Remove Background",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def start_auto_detect_objects(
        self, project_id: str, req: AutoDetectObjectsRequest
    ) -> JobStatusResponse:
        await self.get_project(project_id)

        async def work(job_id: str, proj: ProjectDocument) -> None:
            self._update_job(
                job_id, proj, PipelineStage.SEGMENTING, 25, "Detecting prominent objects with SAM 2..."
            )
            image_bgr = await self._load_source_bgr(proj)
            results = await self.segmentation.auto_detect_objects(image_bgr, max_objects=req.max_objects)

            for idx, seg in enumerate(results, start=1):
                layer = await self._build_object_layer(
                    proj.id,
                    image_bgr,
                    seg,
                    custom_name=seg.label,
                    index_hint=len(proj.objects) + idx,
                    quality_mode=proj.quality_mode,
                )
                proj.objects.append(layer)
                proj.layer_order.append(layer.id)

            if req.auto_inpaint and results:
                self._update_job(job_id, proj, PipelineStage.INPAINTING, 75, "Reconstructing background...")
                radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
                mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
                await self._rebuild_clean_plate(proj, radius, mode)

        return self._spawn_job(
            project_id,
            PipelineStage.SEGMENTING,
            "Queued auto object detection...",
            work,
            step_tool="auto_detect_objects",
            step_label="Auto-Detect Objects",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def start_text_select(
        self, project_id: str, req: TextSelectRequest
    ) -> JobStatusResponse:
        await self.get_project(project_id)

        async def work(job_id: str, proj: ProjectDocument) -> None:
            self._update_job(
                job_id, proj, PipelineStage.SEGMENTING, 28, "Locating the described object..."
            )
            image_bgr = await self._load_source_bgr(proj)
            prompt = req.prompt.strip()

            # Semantic detection first (Grounding DINO) when configured: it resolves free-form
            # descriptions instead of a fixed colour/noun lexicon, then SAM segments the box.
            grounded: SegmentationResult | None = None
            detector = self.text_detector
            if detector is not None:
                try:
                    boxes = await detector.detect_text_boxes(image_bgr, prompt)
                    if not boxes:
                        self._update_job(
                            job_id,
                            proj,
                            PipelineStage.SEGMENTING,
                            30,
                            "No semantic match; trying heuristic matching...",
                        )
                except Exception as exc:  # noqa: BLE001 - degrade gracefully to heuristics
                    boxes = None
                    self._update_job(
                        job_id,
                        proj,
                        PipelineStage.SEGMENTING,
                        30,
                        f"Semantic detector unavailable ({exc}); using heuristic matching...",
                    )
                if boxes:
                    best = boxes[0]
                    grounded = await self.segmentation.segment_prompt(
                        image_bgr,
                        box=BoxPrompt(
                            x=max(0.0, best.x),
                            y=max(0.0, best.y),
                            width=max(1.0, min(float(image_bgr.shape[1]) - best.x, best.width)),
                            height=max(1.0, min(float(image_bgr.shape[0]) - best.y, best.height)),
                        ),
                    )
                    grounded.prompt_summary = f"grounded:{best.score:.2f}"

            if grounded is not None:
                seg = grounded
            else:
                candidates = await self.segmentation.select_by_text(
                    image_bgr, prompt, max_candidates=8
                )
                if not candidates:
                    raise ValueError("No object matched that description.")
                # Dominance-ranked first candidate is the one the user sees selected.
                seg = candidates[0]

            layer = await self._build_object_layer(
                proj.id,
                image_bgr,
                seg,
                custom_name=prompt[:48],
                index_hint=len(proj.objects) + 1,
                source_layer_id="background",
                extraction_prompt=prompt,
                quality_mode=proj.quality_mode,
            )
            proj.objects.append(layer)
            proj.layer_order.append(layer.id)

            self._update_job(
                job_id, proj, PipelineStage.INPAINTING, 72, "Separating the selected object..."
            )
            radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
            mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
            await self._rebuild_clean_plate(
                proj, radius, mode, fill_only=not req.auto_inpaint
            )

        return self._spawn_job(
            project_id,
            PipelineStage.SEGMENTING,
            "Queued AI text selection...",
            work,
            step_tool="text_select",
            step_label="AI Text Selection",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def _run_text_and_fonts(
        self,
        job_id: str,
        proj: ProjectDocument,
        image_bgr: np.ndarray,
    ) -> list[TextLayer]:
        self._update_job(job_id, proj, PipelineStage.OCR, 45, "Reading text with the local OCR engine...")
        # An explicit OCR_PROVIDER=opencv keeps the legacy typography-region labels
        # for Grab All Text / Extract All. A missing real engine raises a clear
        # error from UnavailableOCRService instead of inventing placeholder words.
        detections = await self.ocr.detect_text(image_bgr)
        if not detections:
            return []

        self._update_job(job_id, proj, PipelineStage.MATCHING_FONTS, 62, "Matching detected text fonts...")
        created: list[TextLayer] = []
        for idx, det in enumerate(detections, start=1):
            created.append(await self._build_text_layer(proj.id, image_bgr, det, idx))

        # Replace existing extracted text layers on fresh Grab All Text to avoid duplicates
        old_text_ids = {t.id for t in proj.texts}
        proj.layer_order = [lid for lid in proj.layer_order if lid not in old_text_ids]
        proj.texts = created
        proj.layer_order.extend([t.id for t in created])
        return created

    @staticmethod
    def _detection_in_scope(
        det: OCRDetection,
        point: PointPrompt | None,
        box: BoxPrompt | None,
    ) -> bool:
        """Return True when an OCR detection lies inside the clicked point or drag box.

        For a box, a detection counts only when its center is inside the box or
        at least half of its area is inside the box. A small overlap does not
        count, so text outside the selection is never grabbed.
        """
        x1, y1 = det.bbox.x, det.bbox.y
        x2, y2 = det.bbox.x + det.bbox.width, det.bbox.y + det.bbox.height
        if point is not None:
            return x1 <= point.x <= x2 and y1 <= point.y <= y2
        if box is not None:
            bx1, by1 = box.x, box.y
            bx2, by2 = box.x + box.width, box.y + box.height
            cx, cy = (x1 + x2) / 2.0, (y1 + y2) / 2.0
            if bx1 <= cx <= bx2 and by1 <= cy <= by2:
                return True
            inter_w = max(0.0, min(x2, bx2) - max(x1, bx1))
            inter_h = max(0.0, min(y2, by2) - max(y1, by1))
            inter = inter_w * inter_h
            return inter >= 0.5 * max(1.0, det.bbox.width * det.bbox.height)
        return True

    @staticmethod
    def _client_detections(
        image_bgr: np.ndarray, req: GrabTextRequest
    ) -> list[OCRDetection]:
        """Turn client OCR text boxes into server OCRDetections."""
        h, w = image_bgr.shape[:2]
        detections: list[OCRDetection] = []
        for item in req.detections or []:
            text = item.text.strip()
            if not text:
                continue
            x1 = max(0.0, min(float(w), item.bbox.x))
            y1 = max(0.0, min(float(h), item.bbox.y))
            x2 = max(x1, min(float(w), item.bbox.x + item.bbox.width))
            y2 = max(y1, min(float(h), item.bbox.y + item.bbox.height))
            if x2 - x1 < 1 or y2 - y1 < 1:
                continue
            polygon = [
                PolygonPoint(x=x1, y=y1),
                PolygonPoint(x=x2, y=y1),
                PolygonPoint(x=x2, y=y2),
                PolygonPoint(x=x1, y=y2),
            ]
            bbox, rotation, font_size, fill_hex = estimate_text_attributes(
                image_bgr, polygon, text=text
            )
            mask = build_text_mask(image_bgr, polygon)
            detections.append(
                OCRDetection(
                    text=text,
                    polygon=polygon,
                    bbox=bbox,
                    rotation=rotation,
                    font_size=font_size,
                    fill_hex=fill_hex,
                    confidence=float(item.confidence),
                    mask=mask,
                )
            )
        return detections

    async def _build_text_layer(
        self,
        project_id: str,
        image_bgr: np.ndarray,
        det: OCRDetection,
        index_hint: int,
    ) -> TextLayer:
        """Create a single editable text layer from one OCR detection."""
        h, w = image_bgr.shape[:2]
        layer_id = f"txt_{uuid.uuid4().hex[:8]}"
        x1 = max(0, int(det.bbox.x))
        y1 = max(0, int(det.bbox.y))
        x2 = min(w, int(det.bbox.x + det.bbox.width))
        y2 = min(h, int(det.bbox.y + det.bbox.height))
        crop = image_bgr[y1:y2, x1:x2]

        candidates = await self.font_matcher.match_font(crop, det.text, det.font_size)
        top_font = candidates[0] if candidates else None

        mask_png = await asyncio.to_thread(encode_mask_png, det.mask)
        mask_url = await self.storage.put_bytes(
            f"projects/{project_id}/masks/{layer_id}.png",
            mask_png,
            content_type="image/png",
        )
        # Konva, the canvas exporter and SVG all draw a text line with a middle
        # baseline centred in a line box of lineHeight * fontSize. OCR reports the
        # ink box, so centre the line box on the ink box to keep the editable text
        # sitting exactly where the original words were.
        line_height = 1.15
        font_size = round(max(4.0, det.font_size), 2)
        line_px = line_height * font_size
        layer_y = round(det.bbox.y + det.bbox.height / 2.0 - line_px / 2.0, 2)
        layer_height = round(max(det.bbox.height, line_px), 2)
        # A little width slack keeps a matched font that is slightly wider than the
        # original from wrapping the grabbed line onto a second line.
        layer_width = round(det.bbox.width + max(8.0, det.bbox.width * 0.05), 2)
        return TextLayer(
            id=layer_id,
            name=f"Text: {det.text[:22]}",
            text=det.text,
            x=det.bbox.x,
            y=layer_y,
            width=layer_width,
            height=layer_height,
            polygon=det.polygon,
            rotation=det.rotation,
            fontSize=font_size,
            fontFamily=top_font.family if top_font else "Inter",
            fontWeight=top_font.weight if top_font else 600,
            fontStyle=top_font.style if top_font else "normal",
            fill=det.fill_hex,
            align="left",
            lineHeight=line_height,
            letterSpacing=0.0,
            opacity=1.0,
            visible=True,
            locked=False,
            maskUrl=mask_url,
            confidence=round(det.confidence, 3),
            matchedFonts=candidates,
        )

    async def start_grab_text(self, project_id: str, req: GrabTextRequest) -> JobStatusResponse:
        await self.get_project(project_id)

        async def work(job_id: str, proj: ProjectDocument) -> None:
            image_bgr = await self._load_source_bgr(proj)

            if req.point is None and req.box is None:
                # Grab All Text replaces every text layer, so it reads the original for
                # the same reason as full extract. A scoped grab reads the plate.
                created = await self._run_text_and_fonts(
                    job_id, proj, await self._load_original_bgr(proj.id)
                )
                if req.auto_inpaint and (created or proj.objects):
                    self._update_job(job_id, proj, PipelineStage.INPAINTING, 82, "Inpainting text regions...")
                    radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
                    mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
                    await self._rebuild_clean_plate(proj, radius, mode)
                return

            # Region-scoped Grab Text: run the full detector, then keep only the words under
            # the click/box. Existing text layers are preserved (additive semantics).
            self._update_job(job_id, proj, PipelineStage.OCR, 45, "Reading text in the selected area...")
            if req.detections is not None:
                # The client already read the area with local Tesseract OCR and
                # sent text lines in image pixels. Trust its word filter, then
                # apply the same box/point scope check as the server OCR path.
                detections = self._client_detections(image_bgr, req)
            else:
                if not self.ocr.produces_text:
                    raise ValueError(
                        "Text recognition is unavailable in this backend build. Local OCR in the "
                        "app could not read the selection and no backend OCR engine is ready."
                    )
                detections = await self.ocr.detect_text(image_bgr)
            scoped = [
                det
                for det in detections
                if self._detection_in_scope(det, req.point, req.box)
            ]
            if not scoped:
                raise ValueError("No text found in the selected area. Draw the box around the words.")

            self._update_job(job_id, proj, PipelineStage.MATCHING_FONTS, 62, "Matching the grabbed text...")
            created: list[TextLayer] = []
            for idx, det in enumerate(scoped, start=1):
                layer = await self._build_text_layer(
                    proj.id, image_bgr, det, len(proj.texts) + idx
                )
                created.append(layer)
                proj.texts.append(layer)
                proj.layer_order.append(layer.id)

            if req.auto_inpaint:
                self._update_job(job_id, proj, PipelineStage.INPAINTING, 82, "Inpainting text regions...")
                radius = req.dilation_radius if req.dilation_radius is not None else proj.dilation_radius
                mode = req.inpaint_mode if req.inpaint_mode is not None else proj.inpaint_mode
                await self._rebuild_clean_plate(proj, radius, mode)

        return self._spawn_job(
            project_id,
            PipelineStage.OCR,
            "Queued OCR & font matching...",
            work,
            step_tool="grab_text",
            step_label="Grab Text",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def _run_full_extract(
        self, job_id: str, proj: ProjectDocument, req: FullExtractRequest
    ) -> None:
        """Shared full-extraction body used by the single-project and batch entry points.

        Full extract replaces every object and text layer, so it reads the pristine
        original: the old layers are discarded and their masks no longer hold the plate
        together. A partial grab reads the plate instead.
        """
        image_bgr = await self._load_original_bgr(proj.id)
        if req.detect_objects:
            self._update_job(job_id, proj, PipelineStage.SEGMENTING, 22, "Detecting objects via SAM 2...")
            results = await self.segmentation.auto_detect_objects(image_bgr, max_objects=req.max_objects)
            old_obj_ids = {o.id for o in proj.objects}
            proj.layer_order = [lid for lid in proj.layer_order if lid not in old_obj_ids]
            proj.objects = []
            for idx, seg in enumerate(results, start=1):
                layer = await self._build_object_layer(
                    proj.id,
                    image_bgr,
                    seg,
                    custom_name=seg.label,
                    index_hint=idx,
                    quality_mode=proj.quality_mode,
                )
                proj.objects.append(layer)
                proj.layer_order.append(layer.id)

        if req.detect_text:
            await self._run_text_and_fonts(job_id, proj, image_bgr)

        if proj.objects or proj.texts:
            self._update_job(job_id, proj, PipelineStage.INPAINTING, 82, "Inpainting clean plate...")
            await self._rebuild_clean_plate(
                proj, req.dilation_radius, req.inpaint_mode
            )

    async def start_full_extract(self, project_id: str, req: FullExtractRequest) -> JobStatusResponse:
        await self.get_project(project_id)

        async def work(job_id: str, proj: ProjectDocument) -> None:
            await self._run_full_extract(job_id, proj, req)

        return self._spawn_job(
            project_id,
            PipelineStage.SEGMENTING,
            "Queued full layer extraction...",
            work,
            step_tool="extract_all",
            step_label="Extract All",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def preview_depth(self, project_id: str) -> DepthPreviewResponse:
        """Local depth + normal preview. Labelled as an estimate on every response."""
        await self.get_project(project_id)
        image_bgr = await self._load_original_bgr(project_id)
        depth_png, normal_png, width, height = await asyncio.to_thread(
            estimate_depth_and_normals, image_bgr
        )
        depth_url = await self.storage.put_bytes(
            f"projects/{project_id}/depth_estimate.png", depth_png, content_type="image/png"
        )
        normal_url = await self.storage.put_bytes(
            f"projects/{project_id}/normals_estimate.png", normal_png, content_type="image/png"
        )
        return DepthPreviewResponse(
            depthUrl=_versioned_url(depth_url),
            normalUrl=_versioned_url(normal_url),
            width=width,
            height=height,
            note=DEPTH_NOTE,
        )

    async def _mirror_job_progress(self, job_id: str, item: BatchItemStatus) -> None:
        """Copy live job stage/progress into one batch item so the UI updates per file."""
        while True:
            job = self._jobs.get(job_id)
            if job is not None:
                item.stage = job.stage
                item.progress = job.progress
                item.message = job.message
                item.error = job.error
            await asyncio.sleep(0.2)

    async def start_batch_extract(
        self, files: list[tuple[str, bytes]], req: FullExtractRequest
    ) -> BatchStatusResponse:
        """Run full extraction on several uploads, unattended, with per-file status."""
        if not files:
            raise ValueError("Add at least one image for a batch run.")
        if len(files) > 20:
            raise ValueError("A batch run accepts at most 20 images.")

        batch_id = f"batch_{uuid.uuid4().hex[:10]}"
        status = BatchStatusResponse(
            batchId=batch_id,
            stage="running",
            total=len(files),
            items=[BatchItemStatus(filename=name or f"image-{idx + 1}") for idx, (name, _) in enumerate(files)],
        )
        self._batches[batch_id] = status

        async def runner() -> None:
            for idx, (filename, data) in enumerate(files):
                item = status.items[idx]
                item.message = "Uploading image..."
                try:
                    proj = await self.create_project_from_upload(filename or f"image-{idx + 1}", data)
                    item.project_id = proj.id
                    job_id = f"job_{uuid.uuid4().hex[:10]}"
                    self._update_job(
                        job_id,
                        proj,
                        PipelineStage.QUEUED,
                        5,
                        "Queued full layer extraction...",
                    )
                    monitor = asyncio.create_task(self._mirror_job_progress(job_id, item))
                    try:
                        await self._run_full_extract(job_id, proj, req)
                    finally:
                        monitor.cancel()
                        with contextlib.suppress(asyncio.CancelledError):
                            await monitor
                    await self._save_project(proj)
                    self._update_job(job_id, proj, PipelineStage.READY, 100, "Complete")
                    item.stage = PipelineStage.READY
                    item.progress = 100
                    item.message = "Complete"
                    item.error = None
                    item.object_count = len(proj.objects)
                    item.text_count = len(proj.texts)
                except asyncio.CancelledError:
                    raise
                except Exception as exc:  # noqa: BLE001 - one bad file must not stop the batch
                    item.stage = PipelineStage.ERROR
                    item.progress = 100
                    item.message = "Failed"
                    item.error = str(exc)
                status.completed = idx + 1
            status.stage = "ready"

        task = asyncio.create_task(runner())
        self._batch_tasks[batch_id] = task

        def _forget(done: asyncio.Task[None]) -> None:
            self._batch_tasks.pop(batch_id, None)

        task.add_done_callback(_forget)
        return status

    def get_batch(self, batch_id: str) -> BatchStatusResponse:
        batch = self._batches.get(batch_id)
        if batch is None:
            raise FileNotFoundError(f"Batch '{batch_id}' not found.")
        return batch

    async def start_re_inpaint(self, project_id: str, req: ReInpaintRequest) -> JobStatusResponse:
        await self.get_project(project_id)

        async def work(job_id: str, proj: ProjectDocument) -> None:
            self._update_job(job_id, proj, PipelineStage.INPAINTING, 50, "Reconstructing clean plate...")
            await self._rebuild_clean_plate(
                proj,
                req.dilation_radius,
                req.inpaint_mode,
                excluded_layer_ids=set(req.excluded_layer_ids),
            )

        return self._spawn_job(
            project_id,
            PipelineStage.INPAINTING,
            "Queued background reconstruction...",
            work,
            step_tool="re_inpaint",
            step_label="Rebuild Background",
            step_params=req.model_dump(mode="json", by_alias=True, exclude_none=True),
        )

    async def merge_layers(self, project_id: str, layer_ids: list[str]) -> ProjectDocument:
        """Rasterize and merge selected editable layers into one object layer."""
        unique_ids = list(dict.fromkeys(layer_ids))
        if len(unique_ids) < 2:
            raise ValueError("Select at least two layers to merge.")

        async with self._lock_for(project_id):
            proj = await self.get_project(project_id)
            object_map = {obj.id: obj for obj in proj.objects}
            text_map = {txt.id: txt for txt in proj.texts}
            selected = [
                lid for lid in unique_ids if lid in object_map or lid in text_map
            ]
            if len(selected) < 2:
                raise ValueError("Only editable object and text layers can be merged.")

            image_bgr = await self._load_original_bgr(proj.id)
            h, w = image_bgr.shape[:2]
            canvas = np.zeros((h, w, 4), dtype=np.uint8)
            union_mask = np.zeros((h, w), dtype=np.uint8)
            confidences: list[float] = []
            insert_at = min(
                (proj.layer_order.index(lid) for lid in selected if lid in proj.layer_order),
                default=len(proj.layer_order),
            )

            for layer_id in selected:
                obj = object_map.get(layer_id)
                if obj is not None:
                    confidences.append(obj.confidence)
                    cutout_bytes = await self.storage.get_bytes(self._asset_key(obj.image_url))
                    cutout = np.frombuffer(cutout_bytes, dtype=np.uint8)
                    cutout = cv2.imdecode(cutout, cv2.IMREAD_UNCHANGED)
                    if cutout is None:
                        raise ValueError(f"Could not decode cutout for layer '{obj.name}'.")
                    if cutout.ndim == 2:
                        cutout = cv2.cvtColor(cutout, cv2.COLOR_GRAY2BGRA)
                    elif cutout.shape[2] == 3:
                        cutout = cv2.cvtColor(cutout, cv2.COLOR_BGR2BGRA)
                    if cutout.shape[0] != int(round(obj.height)) or cutout.shape[1] != int(round(obj.width)):
                        cutout = cv2.resize(
                            cutout,
                            (max(1, int(round(obj.width))), max(1, int(round(obj.height)))),
                            interpolation=cv2.INTER_LINEAR,
                        )

                    angle = float(obj.rotation) * math.pi / 180.0
                    cos_a, sin_a = math.cos(angle), math.sin(angle)
                    matrix = np.array(
                        [
                            [cos_a * obj.scale_x, -sin_a * obj.scale_y, obj.x],
                            [sin_a * obj.scale_x, cos_a * obj.scale_y, obj.y],
                        ],
                        dtype=np.float32,
                    )
                    transformed = cv2.warpAffine(
                        cutout,
                        matrix,
                        (w, h),
                        flags=cv2.INTER_LINEAR,
                        borderMode=cv2.BORDER_CONSTANT,
                        borderValue=(0, 0, 0, 0),
                    )
                    alpha = transformed[:, :, 3:4].astype(np.float32) / 255.0 * obj.opacity
                    src_rgb = transformed[:, :, :3].astype(np.float32) * alpha
                    dst_alpha = canvas[:, :, 3:4].astype(np.float32) / 255.0
                    dst_rgb = canvas[:, :, :3].astype(np.float32) * dst_alpha
                    out_alpha = np.clip(alpha + dst_alpha * (1.0 - alpha), 0.0, 1.0)
                    out_rgb = np.divide(
                        src_rgb + dst_rgb * (1.0 - alpha),
                        np.maximum(out_alpha, 1e-6),
                    )
                    canvas[:, :, :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
                    canvas[:, :, 3] = (out_alpha[:, :, 0] * 255).astype(np.uint8)
                    union_mask = cv2.bitwise_or(
                        union_mask, np.where(transformed[:, :, 3] > 40, 255, 0).astype(np.uint8)
                    )
                    continue

                txt = text_map[layer_id]
                confidences.append(txt.confidence)
                mask_bytes = await self.storage.get_bytes(self._asset_key(txt.mask_url))
                text_mask = await asyncio.to_thread(decode_mask_bytes, mask_bytes, (h, w))
                if not txt.visible:
                    continue
                text_layer = np.dstack([image_bgr, text_mask])
                text_layer[:, :, 3] = (text_layer[:, :, 3].astype(np.float32) * txt.opacity).astype(np.uint8)
                alpha = text_layer[:, :, 3:4].astype(np.float32) / 255.0
                src_rgb = text_layer[:, :, :3].astype(np.float32) * alpha
                dst_alpha = canvas[:, :, 3:4].astype(np.float32) / 255.0
                dst_rgb = canvas[:, :, :3].astype(np.float32) * dst_alpha
                out_alpha = np.clip(alpha + dst_alpha * (1.0 - alpha), 0.0, 1.0)
                out_rgb = np.divide(
                    src_rgb + dst_rgb * (1.0 - alpha),
                    np.maximum(out_alpha, 1e-6),
                )
                canvas[:, :, :3] = np.clip(out_rgb, 0, 255).astype(np.uint8)
                canvas[:, :, 3] = (out_alpha[:, :, 0] * 255).astype(np.uint8)
                union_mask = cv2.bitwise_or(union_mask, text_mask)

            if int(np.count_nonzero(union_mask)) == 0:
                raise ValueError("The selected layers have no visible pixels to merge.")

            binary = np.where(union_mask > 127, 255, 0).astype(np.uint8)
            ys, xs = np.where(binary > 0)
            x_min, y_min = int(xs.min()), int(ys.min())
            x_max, y_max = int(xs.max()) + 1, int(ys.max()) + 1
            bbox = BoundingBox(
                x=float(x_min),
                y=float(y_min),
                width=float(max(1, x_max - x_min)),
                height=float(max(1, y_max - y_min)),
            )
            crop = canvas[y_min:y_max, x_min:x_max].copy()
            crop[:, :, 3] = binary[y_min:y_max, x_min:x_max]

            layer_id = f"obj_{uuid.uuid4().hex[:8]}"
            cutout_url = await self.storage.put_bytes(
                f"projects/{proj.id}/objects/{layer_id}.png",
                encode_png(crop),
                content_type="image/png",
            )
            mask_url = await self.storage.put_bytes(
                f"projects/{proj.id}/masks/{layer_id}.png",
                encode_mask_png(binary),
                content_type="image/png",
            )
            merged = ObjectLayer(
                id=layer_id,
                name="Merged Layers",
                imageUrl=cutout_url,
                maskUrl=mask_url,
                x=bbox.x,
                y=bbox.y,
                width=bbox.width,
                height=bbox.height,
                originalBbox=bbox,
                confidence=round(min(confidences, default=0.9), 3),
                sourcePrompt="merged",
                sourceLayerId=None,
                extractionPrompt=None,
                mergedLayerIds=selected,
            )

            proj.objects = [obj for obj in proj.objects if obj.id not in selected]
            proj.texts = [txt for txt in proj.texts if txt.id not in selected]
            remaining_order = [lid for lid in proj.layer_order if lid not in selected]
            remaining_order.insert(min(insert_at, len(remaining_order)), layer_id)
            proj.layer_order = remaining_order
            proj.objects.append(merged)
            await self._save_project(proj)
            return proj

    async def remove_object_background(
        self, project_id: str, req: ObjectBackgroundRequest
    ) -> ProjectDocument:
        """Remove the background from one selected object layer without touching the plate."""
        proj = await self.get_project(project_id)
        layer = next((item for item in proj.objects if item.id == req.layer_id), None)
        if layer is None:
            raise FileNotFoundError(f"Object layer {req.layer_id} not found.")

        async with self._lock_for(project_id):
            source = await self.storage.get_bytes(self._asset_key(layer.image_url))
            cutout = await asyncio.to_thread(remove_background_from_png, source)
            url = await self.storage.put_bytes(
                f"projects/{project_id}/objects/{layer.id}_nobg.png",
                cutout,
                content_type="image/png",
            )
            layer.image_url = _versioned_url(url)
            layer.name = f"{layer.name} (background removed)"
            await self._save_project(proj)
            return proj
