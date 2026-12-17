"""Unflatten: turn a flat image into an editable layered project, safely.

Two modes share one staging contract:

- ``text`` (local): the bundled PP-OCR engine reads real words, builds live text layers with a
  hidden raster backup for every line, and rebuilds the plate with the existing
  inpainting engine. No network call is made.
- ``design`` (hosted, opt-in): a decomposition provider returns a base plate and
  RGBA element layers. The user must consent per image, and the offline engine
  disables hosted calls. Nothing is written to the live project until Apply.

Both modes write staged assets and a ``stage.json`` record to the project tree,
return a preview ``ProjectDocument``, and only then let the user Apply. Apply is
one history entry, recorded in the extraction step timeline.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import io
import json
import time
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from typing import Any, Awaitable, Callable

import cv2
import httpx
import numpy as np
from PIL import Image

from app.config import Settings
from app.schemas.project import (
    BackgroundLayer,
    BoundingBox,
    ObjectLayer,
    PipelineStage,
    ProjectDocument,
    TextLayer,
    UnflattenApplyRequest,
    UnflattenCapabilitiesResponse,
    UnflattenEngineInfo,
    UnflattenMetrics,
    UnflattenProvenanceItem,
    UnflattenRequest,
    UnflattenStageResponse,
)
from app.services.ocr import OCRDetection, build_real_ocr_service
from app.utils.image_ops import encode_mask_png, encode_png

SEEDREAM_ENDPOINT = "https://api.wavespeed.ai/api/v3/bytedance/seedream-v5.5/layer-decomposition"
WAVESPEED_RESULT_URL = "https://api.wavespeed.ai/api/v3/predictions/{task_id}/result"
FAL_QWEN_URL = "https://fal.run/fal-ai/qwen-image-layered"

# Listed prices, checked 2026-12-16. Estimates only; shown before a billed call.
SEEDREAM_PER_IMAGE_1K_USD = 0.02052
FAL_QWEN_PER_IMAGE_USD = 0.05
MAX_PROVIDER_IMAGE_BYTES = 30 * 1024 * 1024
PROVIDER_POLL_SECONDS = 2.0
PROVIDER_TIMEOUT_SECONDS = 300.0
RECOMPOSITE_HARD_MAE = 40.0
RECOMPOSITE_WARN_MAE = 6.0
LOW_TEXT_CONFIDENCE = 0.75
STAGE_PREFIX = "staging"


class UnflattenError(ValueError):
    """A clear, user-facing Unflatten failure. Never contains provider keys."""


class StageExpiredError(UnflattenError):
    """The staged preview expired or was already applied."""


class StageStaleError(UnflattenError):
    """The project changed after the preview was staged.

    Applying now would overwrite work the user did while the preview was open, so
    Apply refuses instead of silently discarding it (AC-01).
    """


def overwrite_fingerprint(doc: ProjectDocument) -> str:
    """Hash exactly the document fields that :meth:`UnflattenService.apply` overwrites.

    A staged preview is computed from a snapshot of the project. Text mode replaces
    ``texts`` and the plate; design mode replaces ``objects``, appends ``texts`` and
    replaces the plate. If any of those fields changed after staging, applying would
    silently discard that work. Comparing this fingerprint detects it precisely,
    without refusing for unrelated edits the chosen mode never touches.
    """
    payload = {
        "texts": [t.model_dump(mode="json", by_alias=True) for t in doc.texts],
        "objects": [o.model_dump(mode="json", by_alias=True) for o in doc.objects],
        "layerOrder": list(doc.layer_order),
        "background": {
            "imageUrl": doc.background.image_url,
            "cleanPlateUrl": doc.background.clean_plate_url,
            "combinedMaskUrl": doc.background.combined_mask_url,
            "plateRevision": doc.background.plate_revision,
        },
    }
    blob = json.dumps(payload, sort_keys=True, default=str).encode("utf-8")
    return hashlib.sha256(blob).hexdigest()


@dataclass(slots=True)
class DecompositionOutput:
    engine: str
    label: str
    provider: str
    images: list[bytes]
    cost_estimate_usd: float | None = None


class UnflattenService:
    def __init__(self, orchestrator: Any) -> None:
        self.orch = orchestrator
        self.settings: Settings = orchestrator.settings
        self.storage = orchestrator.storage
        self._ocr: Any | None = None
        self._ocr_error: str | None = None
        self._ocr_ok: bool | None = None
        self._ocr_detail = ""
        # Test seam: returns a DecompositionOutput for (engine_id, image_png, prompt, max_layers).
        self._provider_runner: (
            Callable[[str, bytes, str | None, int], Awaitable[DecompositionOutput]] | None
        ) = None

    # ------------------------------------------------------------------ capabilities
    def _ocr_service(self) -> Any:
        """Local word-reading OCR for Unflatten, regardless of the OCR_PROVIDER default."""
        if self._ocr is not None:
            return self._ocr
        if self._ocr_error:
            raise UnflattenError(self._ocr_error)
        try:
            self._ocr = build_real_ocr_service(self.settings)
            return self._ocr
        except Exception as exc:  # noqa: BLE001 - missing model / runtime
            self._ocr_error = (
                "Local text Unflatten needs the backend OCR engine, but it could not start "
                f"({exc}). Rebuild the backend with the bundled OCR models, or use the hosted design split."
            )
            raise UnflattenError(self._ocr_error) from exc

    async def _check_ocr(self) -> tuple[bool, str]:
        """Probe the OCR engine once so a broken install is reported, not offered."""
        if self._ocr_ok is not None:
            return self._ocr_ok, self._ocr_detail
        try:
            ocr = self._ocr_service()
            probe = np.full((96, 256, 3), 240, dtype=np.uint8)
            await ocr.detect_text(probe)
        except UnflattenError as exc:
            self._ocr_ok = False
            self._ocr_detail = str(exc)
            return False, self._ocr_detail
        except Exception:  # noqa: BLE001 - broken local ML runtime
            self._ocr_ok = False
            self._ocr_detail = (
                "The local OCR engine failed to run on this machine. The local text mode is off; "
                "repair the backend OCR runtime, or use the hosted design split."
            )
            return False, self._ocr_detail
        self._ocr_ok = True
        self._ocr_detail = "Local OCR is ready. Runs on this device."
        return True, self._ocr_detail

    async def capabilities(self) -> UnflattenCapabilitiesResponse:
        offline = self.settings.use_offline_engine
        text_available, text_detail = await self._check_ocr()

        def engine(
            engine_id: str, label: str, provider: str, key: str, price_note: str,
            estimated: float, max_layers: int,
        ) -> UnflattenEngineInfo:
            has_key = bool(key)
            if offline:
                available = False
                detail = "Offline engine is on. Turn OFFLINE_ENGINE=false to allow a hosted split."
            elif not has_key:
                available = False
                detail = "Add WAVESPEED_API_KEY to the backend .env to enable this engine."
                if engine_id == "fal_qwen":
                    detail = "Add FAL_KEY to the backend .env to enable this engine."
            else:
                available = True
                detail = "Key is configured. The image is sent only after you tick consent."
            return UnflattenEngineInfo(
                id=engine_id,
                label=label,
                provider=provider,
                available=available,
                detail=detail,
                needsKey=("FAL_KEY" if engine_id == "fal_qwen" else "WAVESPEED_API_KEY"),
                priceNote=price_note,
                estimatedUsd=round(estimated, 4),
                maxLayers=max_layers,
            )

        engines = [
            engine(
                "wavespeed_seedream",
                "Seedream 5.5 layer decomposition",
                "WaveSpeedAI",
                self.settings.wavespeed_api_key.strip(),
                "About USD 0.02 per returned image, billed on the requested maximum. "
                "Estimated for this run at the price listed on 2026-12-16.",
                SEEDREAM_PER_IMAGE_1K_USD * 7,
                6,
            ),
            engine(
                "fal_qwen",
                "Qwen-Image-Layered",
                "fal.ai",
                self.settings.fal_key.strip(),
                "USD 0.05 per image at the price listed on 2026-12-16. Output layers are raster only.",
                FAL_QWEN_PER_IMAGE_USD,
                8,
            ),
        ]
        return UnflattenCapabilitiesResponse(
            textAvailable=text_available,
            textDetail=text_detail,
            offlineEngine=offline,
            engines=engines,
            note=(
                "Previews are staged. Nothing changes in your project until you choose Apply. "
                "Hosted engines send the image to the named provider; local text mode never does. "
                "Hosted whole-design quality has not yet been measured on held-out designs: "
                "treat its layers as a starting point and check them before relying on them."
            ),
        )

    # ------------------------------------------------------------------ stage helpers
    def _stage_key(self, project_id: str, stage_id: str, name: str) -> str:
        return f"projects/{project_id}/{STAGE_PREFIX}/{stage_id}/{name}"

    async def _write_stage(self, project_id: str, stage_id: str, payload: dict[str, Any]) -> None:
        await self.storage.put_bytes(
            self._stage_key(project_id, stage_id, "stage.json"),
            json.dumps(payload, default=str).encode("utf-8"),
            content_type="application/json",
        )

    async def _read_stage(self, project_id: str, stage_id: str) -> dict[str, Any]:
        if not stage_id.replace("-", "").replace("_", "").isalnum():
            raise UnflattenError("Invalid stage id.")
        key = self._stage_key(project_id, stage_id, "stage.json")
        try:
            raw = await self.storage.get_bytes(key)
        except FileNotFoundError as exc:
            raise StageExpiredError(
                "That preview expired or was already applied. Create a new preview."
            ) from exc
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeDecodeError) as exc:
            raise StageExpiredError("That preview could not be read. Create a new preview.") from exc
        if float(payload.get("expiresAt", 0)) < time.time():
            await self.storage.delete(key)
            raise StageExpiredError(
                "That preview expired. Create a new preview; your project was not changed."
            )
        return payload

    @staticmethod
    def _assert_unchanged_since_stage(payload: dict[str, Any], live: ProjectDocument) -> None:
        """Refuse to apply a preview whose source project has since changed (AC-01).

        Refusing is the safe choice: the staged layers were computed from a snapshot,
        so applying them over newer work would discard it with no undo path. The user
        keeps their edits and can create a fresh preview.
        """
        stale = (
            "Your project changed since this preview was created, so applying it could "
            "overwrite your newer edits. Nothing was changed. Create a new preview."
        )
        base_fingerprint = payload.get("baseFingerprint")
        if isinstance(base_fingerprint, str) and base_fingerprint:
            if overwrite_fingerprint(live) != base_fingerprint:
                raise StageStaleError(stale)
            return
        # Stages written before the fingerprint existed fall back to the save timestamp.
        base_updated_at = payload.get("baseUpdatedAt")
        if isinstance(base_updated_at, str) and base_updated_at:
            if live.updated_at.isoformat() != base_updated_at:
                raise StageStaleError(stale)
            return
        # Neither guard is available, so safety cannot be established.
        raise StageStaleError(stale)

    # ------------------------------------------------------------------ staging entry
    async def stage(self, project_id: str, req: UnflattenRequest) -> UnflattenStageResponse:
        live = await self.orch.get_project(project_id)
        stage_id = f"stg_{uuid.uuid4().hex[:12]}"
        started = time.perf_counter()
        if req.mode == "text":
            return await self._stage_text(live, req, stage_id, started)
        return await self._stage_design(live, req, stage_id, started)

    async def _stage_text(
        self, live: ProjectDocument, req: UnflattenRequest, stage_id: str, started: float
    ) -> UnflattenStageResponse:
        if not live.width or not live.height:
            raise UnflattenError("Open an image before running Unflatten.")
        ok, detail = await self._check_ocr()
        if not ok:
            raise UnflattenError(detail)
        ocr = self._ocr_service()
        image_bgr = await self.orch._load_original_bgr(live.id)
        try:
            detections: list[OCRDetection] = await ocr.detect_text(image_bgr)
        except Exception as exc:  # noqa: BLE001 - model runtime failure
            raise UnflattenError(
                "The local OCR engine could not read this image on this machine. Nothing was changed."
            ) from exc
        if not detections:
            raise UnflattenError(
                "No readable text was found. Nothing was changed. Try the hosted design split for objects."
            )

        staged: ProjectDocument = live.model_copy(deep=True)
        created: list[TextLayer] = []
        provenance: list[UnflattenProvenanceItem] = []
        warnings: list[str] = []
        h, w = image_bgr.shape[:2]

        for idx, det in enumerate(detections, start=1):
            layer = await self.orch._build_text_layer(live.id, image_bgr, det, idx)
            # Hidden raster backup: original pixels for this line survive even if the
            # text string or font is wrong. Stored under staging so Apply keeps it.
            x1 = max(0, int(det.bbox.x))
            y1 = max(0, int(det.bbox.y))
            x2 = min(w, int(det.bbox.x + det.bbox.width))
            y2 = min(h, int(det.bbox.y + det.bbox.height))
            crop = image_bgr[y1:y2, x1:x2]
            if crop.size:
                backup_url = await self.storage.put_bytes(
                    self._stage_key(live.id, stage_id, f"text_backups/{layer.id}.png"),
                    await asyncio.to_thread(encode_png, crop),
                    content_type="image/png",
                )
                layer.backup_image_url = backup_url
            created.append(layer)
            low = layer.confidence < LOW_TEXT_CONFIDENCE
            if low:
                warnings.append(
                    f'Check text: "{layer.text}" has low OCR confidence ({layer.confidence:.0%}).'
                )
            provenance.append(
                UnflattenProvenanceItem(
                    layerId=layer.id,
                    name=layer.name,
                    kind="live_text",
                    badge="Live text" + (" · check" if low else ""),
                    note="Editable text layer. Original pixels are kept in a backup asset.",
                )
            )

        old_text_ids = {t.id for t in staged.texts}
        staged.texts = created
        staged.layer_order = [lid for lid in staged.layer_order if lid not in old_text_ids]
        staged.layer_order.extend(t.id for t in created)

        mode = req.inpaint_mode
        await self.orch._rebuild_clean_plate(
            staged,
            req.dilation_radius,
            mode,
            plate_suffix=f".stage-{stage_id}",
        )
        provenance.append(
            UnflattenProvenanceItem(
                layerId="background",
                name="Rebuilt background",
                kind="filled",
                badge="Filled",
                note="Pixels behind the text were rebuilt by the local inpainting engine.",
            )
        )

        preview = self._staged_preview_doc(staged, status=PipelineStage.READY)
        duration = round(time.perf_counter() - started, 2)
        expires_at = datetime.now(timezone.utc) + timedelta(
            seconds=self.settings.unflatten_stage_ttl_seconds
        )
        # Report the engine that actually ran. PaddleOCR is only used when
        # OCR_PROVIDER=paddle; the default is the bundled PP-OCRv4 ONNX service.
        used_paddle = type(ocr).__name__ == "PaddleOCRService"
        response = UnflattenStageResponse(
            stageId=stage_id,
            projectId=live.id,
            mode="text",
            engine="local_paddle_text" if used_paddle else "local_onnx_text",
            engineLabel=(
                "Local text (PaddleOCR + LaMa)"
                if used_paddle
                else "Local text (PP-OCRv4 ONNX + LaMa)"
            ),
            provider="local",
            createdAt=datetime.now(timezone.utc),
            expiresAt=expires_at,
            preview=preview,
            provenance=provenance,
            metrics=UnflattenMetrics(
                width=w,
                height=h,
                layerCount=len(created),
                textCount=len(created),
                durationSeconds=duration,
            ),
            warnings=warnings,
            costEstimateUsd=0.0,
            costNote="Runs locally. No cost and no upload.",
            imageLeftDevice=False,
            note="Nothing was changed yet. Apply to add these text layers and keep the originals as backup assets.",
        )
        await self._write_stage(
            live.id,
            stage_id,
            {
                "expiresAt": time.time() + self.settings.unflatten_stage_ttl_seconds,
                "baseUpdatedAt": live.updated_at.isoformat(),
                "baseFingerprint": overwrite_fingerprint(live),
                "response": response.model_dump(mode="json", by_alias=True),
            },
        )
        self._prune_preview_urls(response)
        return response

    async def _stage_design(
        self, live: ProjectDocument, req: UnflattenRequest, stage_id: str, started: float
    ) -> UnflattenStageResponse:
        caps = await self.capabilities()
        engine_id = req.engine or "wavespeed_seedream"
        info = next((item for item in caps.engines if item.id == engine_id), None)
        if info is None:
            raise UnflattenError("Unknown decomposition engine.")
        if self.settings.use_offline_engine:
            raise UnflattenError(
                "Offline engine is on, so hosted Unflatten is disabled. "
                "Use local text Unflatten, or turn OFFLINE_ENGINE=false and configure a provider."
            )
        if not info.available:
            raise UnflattenError(info.detail)
        if not req.consent:
            raise UnflattenError(
                "Consent is required before sending the image to a hosted provider. "
                "Tick the consent box to continue."
            )
        if req.include_live_text:
            # Fail before any billed call if OCR is requested but unavailable.
            ok, detail = await self._check_ocr()
            if not ok:
                raise UnflattenError(detail)

        original_png = await self.storage.get_bytes(f"projects/{live.id}/original.png")
        image_bgr = await self.orch._load_original_bgr(live.id)
        h, w = image_bgr.shape[:2]
        max_layers = min(req.max_layers, info.max_layers)

        try:
            output = await self._run_provider(engine_id, original_png, req.prompt, max_layers)
        except UnflattenError:
            raise
        except httpx.TimeoutException as exc:
            raise UnflattenError(
                "The hosted engine did not answer in time. Nothing was changed; check job status before trying again."
            ) from exc
        except httpx.HTTPError as exc:
            raise UnflattenError(
                f"Could not reach the hosted engine ({type(exc).__name__}). Nothing was changed."
            ) from exc
        if not output.images or len(output.images) < 2:
            raise UnflattenError(
                "The hosted engine returned an incomplete result. Nothing was changed."
            )
        if len(output.images) > max_layers + 1:
            raise UnflattenError(
                "The hosted engine returned more layers than requested. Nothing was changed."
            )

        warnings: list[str] = []
        provenance: list[UnflattenProvenanceItem] = []
        base_png, layer_entries, combined_alpha, composite_arrays = await self._validate_layers(
            output.images, live.id, stage_id, (h, w)
        )
        base_url = await self.storage.put_bytes(
            self._stage_key(live.id, stage_id, "base.png"),
            base_png,
            content_type="image/png",
        )
        combined_mask_url = await self.storage.put_bytes(
            self._stage_key(live.id, stage_id, "combined_mask.png"),
            await asyncio.to_thread(encode_mask_png, combined_alpha),
            content_type="image/png",
        )

        # Recomposite fidelity: base then layers in returned order.
        base_rgb = composite_arrays[0]
        composed = base_rgb.astype(np.float32)
        for rgba in composite_arrays[1:]:
            alpha = rgba[:, :, 3:4].astype(np.float32) / 255.0
            composed = rgba[:, :, :3].astype(np.float32) * alpha + composed * (1.0 - alpha)
        diff = np.abs(composed - image_bgr.astype(np.float32))
        mae = float(diff.mean())
        p99 = float(np.percentile(diff, 99))
        if mae > RECOMPOSITE_HARD_MAE:
            raise UnflattenError(
                "The hosted result does not match the source image closely enough. Nothing was changed."
            )
        if mae > RECOMPOSITE_WARN_MAE:
            warnings.append(
                "Rebuilt pixels differ visibly from the source; check the proof sheet before applying."
            )

        staged: ProjectDocument = live.model_copy(deep=True)
        old_object_ids = {o.id for o in staged.objects}
        staged.objects = layer_entries
        staged.layer_order = [lid for lid in staged.layer_order if lid not in old_object_ids]
        staged.layer_order = [o.id for o in layer_entries] + staged.layer_order
        for obj in layer_entries:
            provenance.append(
                UnflattenProvenanceItem(
                    layerId=obj.id,
                    name=obj.name,
                    kind="raster",
                    badge="Raster · filled where hidden",
                    note="Filled pixels are AI estimates, not recovered originals.",
                )
            )

        new_text_ids: list[str] = []
        if req.include_live_text and await self._check_ocr():
            ocr = self._ocr_service()
            try:
                detections = await ocr.detect_text(image_bgr)
            except Exception as exc:  # noqa: BLE001 - model runtime failure
                raise UnflattenError(
                    "The local OCR engine could not read this image on this machine. Nothing was changed."
                ) from exc
            for idx, det in enumerate(detections, start=1):
                layer = await self.orch._build_text_layer(live.id, image_bgr, det, idx)
                staged.texts.append(layer)
                staged.layer_order.append(layer.id)
                new_text_ids.append(layer.id)
                low = layer.confidence < LOW_TEXT_CONFIDENCE
                if low:
                    warnings.append(f'Check text: "{layer.text}" has low OCR confidence.')
                provenance.append(
                    UnflattenProvenanceItem(
                        layerId=layer.id,
                        name=layer.name,
                        kind="live_text",
                        badge="Live text" + (" · check" if low else ""),
                        note="Editable OCR layer added beside the raster layers.",
                    )
                )
            if detections:
                warnings.append(
                    "Raster text from the engine is kept too. Hide the raster layer to keep the live text."
                )

        versioned = self._versioned(base_url)
        staged.background.image_url = versioned
        staged.background.clean_plate_url = versioned
        staged.background.combined_mask_url = self._versioned(combined_mask_url)
        staged.background.plate_revision = live.background.plate_revision + 1
        provenance.append(
            UnflattenProvenanceItem(
                layerId="background",
                name="Rebuilt background",
                kind="filled",
                badge="Filled",
                note="Background behind removed elements is generated by the engine.",
            )
        )

        preview = self._staged_preview_doc(staged, status=PipelineStage.READY)
        duration = round(time.perf_counter() - started, 2)
        expires_at = datetime.now(timezone.utc) + timedelta(
            seconds=self.settings.unflatten_stage_ttl_seconds
        )
        cost = output.cost_estimate_usd if output.cost_estimate_usd is not None else info.estimated_usd
        response = UnflattenStageResponse(
            stageId=stage_id,
            projectId=live.id,
            mode="design",
            engine=engine_id,
            engineLabel=output.label or info.label,
            provider=output.provider or info.provider,
            createdAt=datetime.now(timezone.utc),
            expiresAt=expires_at,
            preview=preview,
            provenance=provenance,
            metrics=UnflattenMetrics(
                width=w,
                height=h,
                layerCount=len(layer_entries),
                textCount=len(new_text_ids),
                recompositeMae=round(mae, 2),
                recompositeP99=round(p99, 2),
                durationSeconds=duration,
            ),
            warnings=warnings,
            costEstimateUsd=round(cost, 4),
            costNote="Estimated from the provider's listed price on 2026-12-16. Check your provider bill.",
            imageLeftDevice=True,
            note=(
                "The image was sent to the named provider for this run only. "
                "Nothing in your project changed yet."
            ),
        )
        await self._write_stage(
            live.id,
            stage_id,
            {
                "expiresAt": time.time() + self.settings.unflatten_stage_ttl_seconds,
                "baseUpdatedAt": live.updated_at.isoformat(),
                "baseFingerprint": overwrite_fingerprint(live),
                "response": response.model_dump(mode="json", by_alias=True),
            },
        )
        self._prune_preview_urls(response)
        return response

    # ------------------------------------------------------------------ providers
    async def _run_provider(
        self, engine_id: str, image_png: bytes, prompt: str | None, max_layers: int
    ) -> DecompositionOutput:
        if self._provider_runner is not None:
            return await self._provider_runner(engine_id, image_png, prompt, max_layers)
        if engine_id == "wavespeed_seedream":
            return await self._run_wavespeed_seedream(image_png, prompt, max_layers)
        if engine_id == "fal_qwen":
            return await self._run_fal_qwen(image_png, max_layers)
        raise UnflattenError("Unknown decomposition engine.")

    @staticmethod
    def _image_data_uri(image_png: bytes) -> str:
        return "data:image/png;base64," + base64.b64encode(image_png).decode("ascii")

    async def _download(self, client: httpx.AsyncClient, url: Any) -> bytes:
        if not isinstance(url, str) or not url.startswith("https://"):
            raise UnflattenError("The hosted engine returned an invalid file link. Nothing was changed.")
        chunks: list[bytes] = []
        total = 0
        async with client.stream("GET", url) as resp:
            if resp.status_code >= 400:
                raise UnflattenError(
                    f"The hosted engine result could not be downloaded (HTTP {resp.status_code})."
                )
            async for chunk in resp.aiter_bytes():
                total += len(chunk)
                if total > MAX_PROVIDER_IMAGE_BYTES:
                    raise UnflattenError("A hosted result file is too large to accept safely.")
                chunks.append(chunk)
        return b"".join(chunks)

    async def _run_wavespeed_seedream(
        self, image_png: bytes, prompt: str | None, max_layers: int
    ) -> DecompositionOutput:
        key = self.settings.wavespeed_api_key.strip()
        if not key:
            raise UnflattenError("WAVESPEED_API_KEY is not configured.")
        max_images = max(2, min(max_layers + 1, 12))
        payload: dict[str, Any] = {
            "image": self._image_data_uri(image_png),
            "resolution": "1k",
            "max_images": max_images,
            "output_format": "png",
        }
        if prompt and prompt.strip():
            payload["prompt"] = prompt.strip()[:300]
        headers = {"Authorization": f"Bearer {key}", "Content-Type": "application/json"}
        async with httpx.AsyncClient(timeout=httpx.Timeout(300.0, connect=20.0)) as client:
            # Submit exactly once. A retried submit can create a second billed task.
            submitted = await client.post(SEEDREAM_ENDPOINT, headers=headers, json=payload)
            if submitted.status_code >= 300:
                raise UnflattenError(
                    f"The hosted engine did not accept the request (HTTP {submitted.status_code}). Nothing was changed."
                )
            try:
                body = submitted.json()
            except ValueError as exc:
                raise UnflattenError(
                    "The hosted engine returned an unclear answer. Check its history before trying again."
                ) from exc
            data = body.get("data", body) if isinstance(body, dict) else {}
            task_id = str(data.get("id") or "")
            if not task_id or not all(c.isalnum() or c in "-_" for c in task_id):
                raise UnflattenError("The hosted engine did not return a task id. Nothing was changed.")

            deadline = time.monotonic() + PROVIDER_TIMEOUT_SECONDS
            outputs: list[Any] = []
            while time.monotonic() < deadline:
                await asyncio.sleep(PROVIDER_POLL_SECONDS)
                try:
                    polled = await client.get(
                        WAVESPEED_RESULT_URL.format(task_id=task_id), headers=headers
                    )
                except httpx.HTTPError:
                    continue
                if polled.status_code == 429 or polled.status_code >= 500:
                    continue
                if polled.status_code >= 400:
                    raise UnflattenError(
                        f"The hosted engine status check failed (HTTP {polled.status_code}). Nothing was changed."
                    )
                try:
                    result = polled.json()
                except ValueError:
                    continue
                inner = result.get("data", result) if isinstance(result, dict) else {}
                status = str(inner.get("status") or "")
                if status == "completed":
                    outputs = list(inner.get("outputs") or [])
                    break
                if status in ("failed", "cancelled", "timeout", "deleted"):
                    raise UnflattenError(
                        "The hosted engine could not split this image. Nothing was changed."
                    )
            if not outputs:
                raise UnflattenError(
                    "The hosted engine did not finish in time. Check its history before trying again; "
                    "nothing was changed in your project."
                )
            urls: list[Any] = []
            for item in outputs:
                if isinstance(item, dict):
                    urls.append(item.get("url") or item.get("image") or item.get("imageUrl"))
                else:
                    urls.append(item)
            images = [await self._download(client, url) for url in urls]
        return DecompositionOutput(
            engine="wavespeed_seedream",
            label="Seedream 5.5 layer decomposition",
            provider="WaveSpeedAI",
            images=images,
            cost_estimate_usd=round(max_images * SEEDREAM_PER_IMAGE_1K_USD, 4),
        )

    async def _run_fal_qwen(self, image_png: bytes, max_layers: int) -> DecompositionOutput:
        key = self.settings.fal_key.strip()
        if not key:
            raise UnflattenError("FAL_KEY is not configured.")
        payload = {
            "image_url": self._image_data_uri(image_png),
            "num_layers": max(1, min(max_layers, 10)),
            "output_format": "png",
        }
        headers = {"Authorization": f"Key {key}", "Content-Type": "application/json"}
        async with httpx.AsyncClient(timeout=httpx.Timeout(320.0, connect=20.0)) as client:
            resp = await client.post(FAL_QWEN_URL, headers=headers, json=payload)
            if resp.status_code >= 300:
                raise UnflattenError(
                    f"The hosted engine did not accept the request (HTTP {resp.status_code}). Nothing was changed."
                )
            try:
                body = resp.json()
            except ValueError as exc:
                raise UnflattenError("The hosted engine returned an unclear answer.") from exc
            items = body.get("images") if isinstance(body, dict) else None
            urls: list[Any] = []
            if isinstance(items, list):
                for item in items:
                    urls.append(item.get("url") if isinstance(item, dict) else item)
            images = [await self._download(client, url) for url in urls]
        if len(images) < 2:
            raise UnflattenError("The hosted engine returned an incomplete result. Nothing was changed.")
        return DecompositionOutput(
            engine="fal_qwen",
            label="Qwen-Image-Layered",
            provider="fal.ai",
            images=images,
            cost_estimate_usd=FAL_QWEN_PER_IMAGE_USD,
        )

    # ------------------------------------------------------------------ validation
    async def _validate_layers(
        self, images: list[bytes], project_id: str, stage_id: str, shape: tuple[int, int]
    ) -> tuple[bytes, list[ObjectLayer], np.ndarray, list[np.ndarray]]:
        h, w = shape

        def decode_all() -> list[np.ndarray]:
            out: list[np.ndarray] = []
            for raw in images:
                try:
                    with Image.open(io.BytesIO(raw)) as img:
                        img.load()
                        rgba = np.array(img.convert("RGBA"))
                except Exception as exc:  # noqa: BLE001 - malformed provider output
                    raise UnflattenError(
                        "The hosted engine returned an image that could not be read. Nothing was changed."
                    ) from exc
                if rgba.ndim != 3 or rgba.shape[2] != 4 or rgba.shape[0] < 2 or rgba.shape[1] < 2:
                    raise UnflattenError("A hosted layer has an invalid shape. Nothing was changed.")
                if rgba.shape[0] != h or rgba.shape[1] != w:
                    rgba = cv2.resize(rgba, (w, h), interpolation=cv2.INTER_LANCZOS4)
                out.append(rgba)
            return out

        arrays = await asyncio.to_thread(decode_all)
        base_rgba = arrays[0]
        base_rgb = base_rgba[:, :, :3].astype(np.float32)
        if base_rgba.shape[2] == 4 and int(base_rgba[:, :, 3].min()) < 250:
            alpha = base_rgba[:, :, 3:4].astype(np.float32) / 255.0
            base_rgb = base_rgb * alpha + 255.0 * (1.0 - alpha)
        base_color = base_rgb.astype(np.uint8)
        base_bgr = cv2.cvtColor(base_color, cv2.COLOR_RGB2BGR)
        base_png = await asyncio.to_thread(encode_png, base_bgr)

        entries: list[ObjectLayer] = []
        arrays_for_composite: list[np.ndarray] = [base_color]
        combined_alpha = np.zeros((h, w), dtype=np.uint8)
        total_pixels = max(1, w * h)
        for idx, rgba in enumerate(arrays[1:], start=1):
            alpha = rgba[:, :, 3]
            ys, xs = np.where(alpha > 8)
            if ys.size < max(16, int(total_pixels * 0.0005)):
                continue
            x1, x2 = int(xs.min()), int(xs.max()) + 1
            y1, y2 = int(ys.min()), int(ys.max()) + 1
            layer_id = f"obj_{uuid.uuid4().hex[:8]}"
            crop = rgba[y1:y2, x1:x2]
            cutout_png = await asyncio.to_thread(self._encode_rgba_png, crop)
            mask_png = await asyncio.to_thread(encode_mask_png, alpha)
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
            bbox = BoundingBox(x=float(x1), y=float(y1), width=float(x2 - x1), height=float(y2 - y1))
            entries.append(
                ObjectLayer(
                    id=layer_id,
                    name=f"Element {len(entries) + 1}",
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
                    confidence=0.8,
                    sourcePrompt="unflatten",
                    sourceLayerId="background",
                    extractionPrompt=None,
                    mergedLayerIds=[],
                )
            )
            combined_alpha = np.maximum(combined_alpha, alpha)
            arrays_for_composite.append(rgba)
        if not entries:
            raise UnflattenError(
                "The hosted engine returned no usable layers. Nothing was changed."
            )
        return base_png, entries, combined_alpha, arrays_for_composite

    @staticmethod
    def _encode_rgba_png(rgba: np.ndarray) -> bytes:
        buf = io.BytesIO()
        Image.fromarray(rgba, mode="RGBA").save(buf, format="PNG")
        return buf.getvalue()

    # ------------------------------------------------------------------ apply / discard
    async def apply(self, project_id: str, req: UnflattenApplyRequest) -> ProjectDocument:
        from app.services.pipeline import _step_baseline

        payload = await self._read_stage(project_id, req.stage_id)
        response = UnflattenStageResponse.model_validate(payload["response"])
        preview = response.preview
        async with self.orch._lock_for(project_id):
            live = await self.orch.get_project(project_id)
            self._assert_unchanged_since_stage(payload, live)
            baseline = _step_baseline(live)
            if response.mode == "text":
                old_text_ids = {t.id for t in live.texts}
                live.texts = [t.model_copy(deep=True) for t in preview.texts]
                live.layer_order = [lid for lid in live.layer_order if lid not in old_text_ids]
                live.layer_order.extend(t.id for t in live.texts)
                live.background.clean_plate_url = preview.background.clean_plate_url
                live.background.combined_mask_url = preview.background.combined_mask_url
                live.background.image_url = preview.background.image_url
                live.background.plate_revision = max(
                    live.background.plate_revision, preview.background.plate_revision
                )
            else:
                old_object_ids = {o.id for o in live.objects}
                existing_text_ids = {t.id for t in live.texts}
                new_texts = [t.model_copy(deep=True) for t in preview.texts if t.id not in existing_text_ids]
                live.objects = [o.model_copy(deep=True) for o in preview.objects]
                live.texts = [*live.texts, *new_texts]
                kept_order = [lid for lid in live.layer_order if lid not in old_object_ids]
                live.layer_order = [o.id for o in live.objects] + kept_order + [t.id for t in new_texts]
                live.background.image_url = preview.background.image_url
                live.background.clean_plate_url = preview.background.clean_plate_url
                live.background.combined_mask_url = preview.background.combined_mask_url
                live.background.plate_revision = max(
                    live.background.plate_revision, preview.background.plate_revision
                )
            live.status = PipelineStage.READY
            live.error_message = None
            job_id = f"unflatten_{response.stage_id}"
            await self.orch._record_extraction_step(
                live,
                job_id,
                "unflatten_text" if response.mode == "text" else "unflatten_design",
                "Unflatten — text" if response.mode == "text" else "Unflatten — design",
                {
                    "mode": response.mode,
                    "engine": response.engine,
                    "provider": response.provider,
                    "costEstimateUsd": response.cost_estimate_usd,
                    "warnings": response.warnings,
                    "filledPixels": "generated" if response.mode == "design" else "inpainted_plate",
                },
                baseline,
            )
            await self.orch._save_project(live)
        await self.storage.delete(self._stage_key(project_id, req.stage_id, "stage.json"))
        return live

    async def discard(self, project_id: str, stage_id: str) -> None:
        try:
            await self.storage.delete(self._stage_key(project_id, stage_id, "stage.json"))
        except (FileNotFoundError, ValueError):
            return

    # ------------------------------------------------------------------ small helpers
    @staticmethod
    def _staged_preview_doc(staged: ProjectDocument, status: PipelineStage) -> ProjectDocument:
        preview = staged.model_copy(deep=True)
        preview.status = status
        preview.active_job_id = None
        preview.error_message = None
        return preview

    @staticmethod
    def _versioned(url: str) -> str:
        sep = "&" if "?" in url else "?"
        return f"{url}{sep}v={int(time.time() * 1000)}"

    @staticmethod
    def _prune_preview_urls(response: UnflattenStageResponse) -> None:
        """Keep the staged document free of huge lists the proof sheet does not need."""
        response.preview.hotspots = []
        response.preview.scoped_edits = []
        response.preview.steps = []


def build_unflatten_service(orchestrator: Any) -> UnflattenService:
    return UnflattenService(orchestrator)
