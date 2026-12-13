"""Background reconstruction engines behind the clean plate.

A grabbed object leaves a hole in the source image, and whatever fills it
becomes the background every later grab reads. The fill has to continue the real
surroundings, not smear the edge colours into the hole. Three engine families
are offered, best first:

- `lama`: a big-lama network on ONNX Runtime, bundled and on-device. It rebuilds
  structure and texture, and it is the default.
- `flux_erase` / `flux_fill`: Black Forest Labs' hosted models, for holes too
  large or too structured for a local model. Opt-in, needs an API key.
- `telea`: OpenCV's diffusion fill. Instant, and the guaranteed fallback.
"""
from __future__ import annotations

import asyncio
import base64
import binascii
import math
import re
import threading
import time
from abc import ABC, abstractmethod
from pathlib import Path

import cv2
import httpx
import numpy as np

from app.config import Settings
from app.schemas.project import InpaintMode
from app.services import lama_runtime
from app.services.lama_runtime import (
    LamaEngine,
    LamaRuntime,
    LamaUnavailableError,
    blend_hole,
)
from app.utils.image_ops import decode_image_bytes, encode_mask_png, encode_png


class InpaintingError(RuntimeError):
    """An engine failed. The message reaches the user, so it never quotes a key or an upstream body."""


class OpenCVMaskDilator:
    """Dilates extracted object and text masks to capture shadows and edge halos."""

    @staticmethod
    def dilate(mask: np.ndarray, radius: int = 10) -> np.ndarray:
        binary = np.where(mask > 127, 255, 0).astype(np.uint8)
        if radius <= 0:
            return binary
        ksize = radius * 2 + 1
        kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ksize, ksize))
        return cv2.dilate(binary, kernel, iterations=1)


class InpaintingService(ABC):
    """Abstract background reconstruction (inpainting) service."""

    @abstractmethod
    async def inpaint(
        self,
        image_bgr: np.ndarray,
        mask: np.ndarray,
        dilation_radius: int = 10,
    ) -> tuple[np.ndarray, np.ndarray]:
        """Return `(clean_plate_bgr, dilated_mask)`."""


class TeleaInpaintingService(InpaintingService):
    """Fast local OpenCV Telea inpainting: the offline guarantee and the last resort."""

    def _inpaint_sync(
        self,
        image_bgr: np.ndarray,
        mask: np.ndarray,
        dilation_radius: int,
    ) -> tuple[np.ndarray, np.ndarray]:
        dilated = OpenCVMaskDilator.dilate(mask, dilation_radius)
        if int(np.count_nonzero(dilated)) == 0:
            return image_bgr.copy(), dilated

        telea_radius = max(3, min(7, (dilation_radius // 2) if dilation_radius > 0 else 4))
        clean = cv2.inpaint(image_bgr, dilated, telea_radius, cv2.INPAINT_TELEA)

        # Gentle blend along the outer 2px seam for smoother halo transitions
        blurred = cv2.GaussianBlur(clean, (3, 3), 0)
        edge = cv2.dilate(dilated, np.ones((3, 3), np.uint8)) - cv2.erode(
            dilated, np.ones((3, 3), np.uint8)
        )
        seam_mask = edge > 0
        clean[seam_mask] = blurred[seam_mask]
        return clean, dilated

    async def inpaint(
        self,
        image_bgr: np.ndarray,
        mask: np.ndarray,
        dilation_radius: int = 10,
    ) -> tuple[np.ndarray, np.ndarray]:
        return await asyncio.to_thread(self._inpaint_sync, image_bgr, mask, dilation_radius)


# --------------------------------------------------------------------------- local LaMa

_RUNTIME_LOCK = threading.Lock()
_runtime: LamaRuntime | None = None
_runtime_error = ""


def model_cache_dir(settings: Settings) -> Path:
    """Where a downloaded model lives: beside the config directory, outside the served tree."""
    return settings.credential_config_dir.parent / "models"


def _custom_model_problem(settings: Settings) -> str:
    """Why the configured LAMA_MODEL_PATH cannot be used; empty when it can be, or is unset."""
    custom = settings.lama_model_path.strip()
    if custom and not Path(custom).expanduser().is_file():
        # Reported rather than quietly swapped for the bundle.
        return f"LAMA_MODEL_PATH points to a missing file: '{custom}'."
    return ""


def _build_runtime(settings: Settings) -> LamaRuntime:
    problem = _custom_model_problem(settings)
    if problem:
        raise LamaUnavailableError(problem)
    custom = settings.lama_model_path.strip()
    if custom:
        # The operator's own export is trusted as configured.
        return lama_runtime.LamaRuntime(Path(custom).expanduser(), settings.lama_threads)

    cache_dir = model_cache_dir(settings)
    path = lama_runtime.resolve_model_path(cache_dir)
    if path is None:
        if not settings.lama_model_download:
            raise LamaUnavailableError("The LaMa model is not installed and LAMA_MODEL_DOWNLOAD is off.")
        path = lama_runtime.download_model(
            cache_dir / lama_runtime.MODEL_FILENAME, settings.lama_model_url or lama_runtime.MODEL_URL
        )
    # The bundled or downloaded file is proven by its hash before anything runs
    # it, and the bytes that were hashed are the bytes that are loaded.
    return lama_runtime.LamaRuntime(lama_runtime.read_verified_model(path), settings.lama_threads)


def _load_runtime(settings: Settings) -> tuple[LamaRuntime | None, str]:
    """Load the model once per process. A failure is remembered, not retried on every grab."""
    global _runtime, _runtime_error
    with _RUNTIME_LOCK:
        if _runtime is None and not _runtime_error:
            try:
                _runtime = _build_runtime(settings)
            except LamaUnavailableError as exc:
                _runtime_error = str(exc)
        return _runtime, _runtime_error


def preload_lama_runtime(settings: Settings) -> None:
    """Load the model ahead of the first grab, which otherwise waits for it."""
    try:
        _load_runtime(settings)
    except Exception:  # noqa: BLE001 - warming up must never stop the app from starting
        pass


def reset_lama_runtime() -> None:
    """Forget the loaded model. Used by tests and after the model file is replaced."""
    global _runtime, _runtime_error
    with _RUNTIME_LOCK:
        _runtime = None
        _runtime_error = ""
    lama_runtime.clear_cache()


class LamaInpaintingService(InpaintingService):
    """LaMa clean plate on the bundled model, with a local LaMa server and Telea behind it.

    LaMa is the default engine, so it must never be the reason a grab fails. When
    the model cannot run, an optional `LAMA_API_URL` server is tried, and failing
    that Telea still removes the object from the plate while the health endpoint
    says why.
    """

    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        self._telea = TeleaInpaintingService()

    async def inpaint(
        self,
        image_bgr: np.ndarray,
        mask: np.ndarray,
        dilation_radius: int = 10,
    ) -> tuple[np.ndarray, np.ndarray]:
        dilated = OpenCVMaskDilator.dilate(mask, dilation_radius)
        if int(np.count_nonzero(dilated)) == 0:
            return image_bgr.copy(), dilated

        runtime, _ = await asyncio.to_thread(_load_runtime, self.settings)
        if runtime is not None:
            try:
                clean = await asyncio.to_thread(LamaEngine(runtime).inpaint, image_bgr, dilated)
                return clean, dilated
            except Exception:  # noqa: BLE001 - a failed fill falls through to the fallbacks
                pass

        if self.settings.lama_api_url:
            served = await self._via_server(image_bgr, dilated)
            if served is not None:
                return served, dilated
        return await self._telea.inpaint(image_bgr, mask, dilation_radius)

    async def _via_server(self, image_bgr: np.ndarray, dilated: np.ndarray) -> np.ndarray | None:
        """Ask a LaMa HTTP server the operator runs (iopaint, lama-cleaner, ComfyUI)."""
        try:
            async with httpx.AsyncClient(timeout=120.0) as client:
                resp = await client.post(
                    self.settings.lama_api_url,
                    files={
                        "image": ("image.png", encode_png(image_bgr), "image/png"),
                        "mask": ("mask.png", encode_mask_png(dilated), "image/png"),
                    },
                )
                resp.raise_for_status()
                decoded = cv2.imdecode(np.frombuffer(resp.content, dtype=np.uint8), cv2.IMREAD_COLOR)
        except (httpx.HTTPError, cv2.error, ValueError):
            return None
        if decoded is None:
            return None
        if decoded.shape[:2] != image_bgr.shape[:2]:
            decoded = cv2.resize(decoded, (image_bgr.shape[1], image_bgr.shape[0]), interpolation=cv2.INTER_LANCZOS4)
        return decoded


# --------------------------------------------------------------------------- hosted models

HOSTED_MAX_PIXELS = 2_000_000
"""Hosted models are trained near one megapixel and bill per megapixel."""

_POLL_SECONDS = 1.5
# Every terminal status of GET /get_result except Ready.
_ERASE_FAILED_STATES = ("Error", "Request Moderated", "Content Moderated", "Task not found", "No Card Generated")
_TASK_ID = re.compile(r"[A-Za-z0-9_-]{1,128}")


def _shrink(image_bgr: np.ndarray) -> np.ndarray:
    height, width = image_bgr.shape[:2]
    scale = math.sqrt(HOSTED_MAX_PIXELS / (width * height))
    if scale >= 1.0:
        return image_bgr
    size = (max(1, round(width * scale)), max(1, round(height * scale)))
    return cv2.resize(image_bgr, size, interpolation=cv2.INTER_AREA)


def _fit(image: np.ndarray, shape: tuple[int, ...], nearest: bool = False) -> np.ndarray:
    if image.shape[:2] != shape[:2]:
        interpolation = cv2.INTER_NEAREST if nearest else cv2.INTER_LANCZOS4
        return cv2.resize(image, (shape[1], shape[0]), interpolation=interpolation)
    return image


def _data_uri(png_bytes: bytes) -> str:
    return "data:image/png;base64," + base64.b64encode(png_bytes).decode("ascii")


def _decode_image(data: bytes) -> np.ndarray:
    try:
        decoded = decode_image_bytes(data)
    except RuntimeError as exc:
        raise InpaintingError("The inpainting service returned something that is not an image.") from exc
    return decoded


class HostedInpaintingService(InpaintingService):
    """A model behind an HTTP API. Only the hole is ever taken from its answer."""

    label = "The inpainting service"

    def __init__(self, settings: Settings) -> None:
        self.settings = settings

    @abstractmethod
    def _require_credentials(self) -> None: ...

    @abstractmethod
    async def _request(self, client: httpx.AsyncClient, image_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray: ...

    async def inpaint(
        self,
        image_bgr: np.ndarray,
        mask: np.ndarray,
        dilation_radius: int = 10,
    ) -> tuple[np.ndarray, np.ndarray]:
        dilated = OpenCVMaskDilator.dilate(mask, dilation_radius)
        if int(np.count_nonzero(dilated)) == 0:
            return image_bgr.copy(), dilated
        self._require_credentials()
        small = _shrink(image_bgr)
        async with httpx.AsyncClient(timeout=120.0) as client:
            answered = await self._request(client, small, _fit(dilated, small.shape, nearest=True))
        # The hosted answer may differ outside the mask, or in size. The plate is
        # the original image with the hole filled in, nothing more.
        return blend_hole(image_bgr, _fit(answered, image_bgr.shape), dilated)[0], dilated

    async def _send(self, client: httpx.AsyncClient, method: str, url: str, **kwargs: object) -> httpx.Response:
        try:
            return await client.request(method, url, **kwargs)  # type: ignore[arg-type]
        except httpx.HTTPError as exc:
            raise InpaintingError(f"Could not reach {self.label} ({type(exc).__name__}).") from exc

    @staticmethod
    def _json(response: httpx.Response) -> dict:
        """A JSON object from a response. Anything else is an error; the body is never quoted."""
        try:
            body = response.json()
        except ValueError as exc:
            raise InpaintingError("The service returned something that could not be read.") from exc
        return body if isinstance(body, dict) else {}

    async def _download(self, client: httpx.AsyncClient, url: str) -> np.ndarray:
        response = await self._send(client, "GET", url)
        if response.status_code >= 400:
            raise InpaintingError(f"{self.label} returned an image that could not be fetched (HTTP {response.status_code}).")
        return _decode_image(response.content)


class FluxEraseInpaintingService(HostedInpaintingService):
    """FLUX Erase: Black Forest Labs' prompt-free object remover.

    It takes a picture and a same-size mask and rebuilds the scene behind the
    mask in one call, which suits a hole too large or too structured for the
    local model.
    """

    label = "FLUX Erase"

    def _require_credentials(self) -> None:
        if not self.settings.bfl_api_key:
            raise InpaintingError("BFL_API_KEY is required for FLUX Erase.")

    async def _request(self, client: httpx.AsyncClient, image_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray:
        base = self.settings.bfl_api_base_url.rstrip("/")
        headers = {"x-key": self.settings.bfl_api_key, "Content-Type": "application/json"}
        payload = {
            "image": base64.b64encode(encode_png(image_bgr)).decode("ascii"),
            "mask": base64.b64encode(encode_mask_png(mask)).decode("ascii"),
            # The mask is already dilated by the app's own radius, so the
            # service's default dilation for raw segmentation masks is not added.
            "dilate_pixels": self.settings.flux_erase_dilate_pixels,
            "output_format": "png",
        }
        created = await self._send(client, "POST", f"{base}/flux-tools/erase-v1", headers=headers, json=payload)
        if created.status_code >= 400:
            raise InpaintingError(f"FLUX Erase rejected the request (HTTP {created.status_code}). Check BFL_API_KEY.")
        task_id = str(self._json(created).get("id") or "")
        if not _TASK_ID.fullmatch(task_id):
            raise InpaintingError("FLUX Erase did not accept the image.")

        deadline = time.monotonic() + self.settings.flux_erase_timeout
        while time.monotonic() < deadline:
            await asyncio.sleep(_POLL_SECONDS)
            # Polled on the configured host, with the id checked above: the
            # API key is never sent to a URL taken from a response body.
            poll = await self._send(client, "GET", f"{base}/get_result", params={"id": task_id}, headers=headers)
            if poll.status_code >= 400:
                raise InpaintingError(f"FLUX Erase could not be polled (HTTP {poll.status_code}).")
            result = self._json(poll)
            status = result.get("status")
            if status == "Ready":
                sample = (result.get("result") or {}).get("sample")
                try:
                    return _decode_image(base64.b64decode(str(sample or ""), validate=True))
                except (binascii.Error, ValueError) as exc:
                    raise InpaintingError("FLUX Erase returned an image that could not be read.") from exc
            if status in _ERASE_FAILED_STATES:
                raise InpaintingError(f"FLUX Erase could not fill the area ({status}).")
        raise InpaintingError("FLUX Erase did not finish in time.")


class FluxFillInpaintingService(HostedInpaintingService):
    """FLUX.1 Fill: a prompt-guided inpainting model on Replicate or Fal.ai."""

    label = "FLUX.1 Fill"
    PROMPT = (
        "clean natural background texture matching surrounding environment, "
        "seamless, no text, no foreground objects"
    )

    @property
    def provider(self) -> str:
        return self.settings.flux_fill_provider

    def _require_credentials(self) -> None:
        if self.provider == "fal":
            if not self.settings.fal_key:
                raise InpaintingError("FAL_KEY is required for FLUX.1 Fill via Fal.ai.")
        elif not self.settings.replicate_api_token:
            raise InpaintingError("REPLICATE_API_TOKEN is required for FLUX.1 Fill via Replicate.")

    async def _request(self, client: httpx.AsyncClient, image_bgr: np.ndarray, mask: np.ndarray) -> np.ndarray:
        image_uri = _data_uri(encode_png(image_bgr))
        mask_uri = _data_uri(encode_mask_png(mask))
        if self.provider == "fal":
            return await self._via_fal(client, image_uri, mask_uri)
        return await self._via_replicate(client, image_uri, mask_uri)

    async def _via_fal(
        self, client: httpx.AsyncClient, image_uri: str, mask_uri: str
    ) -> np.ndarray:
        response = await self._send(
            client,
            "POST",
            f"https://fal.run/{self.settings.fal_flux_fill_model.strip('/')}",
            headers={"Authorization": f"Key {self.settings.fal_key}", "Content-Type": "application/json"},
            json={"image_url": image_uri, "mask_url": mask_uri, "prompt": self.PROMPT, "output_format": "png"},
        )
        if response.status_code >= 400:
            raise InpaintingError(f"FLUX.1 Fill failed on Fal.ai (HTTP {response.status_code}). Check FAL_KEY.")
        images = self._json(response).get("images")
        first = images[0] if isinstance(images, list) and images and isinstance(images[0], dict) else {}
        url = str(first.get("url") or "")
        if not url.startswith("https://"):
            raise InpaintingError("FLUX.1 Fill returned no image.")
        # Fetched without the key: the hosted file is not Fal.ai's API.
        return await self._download(client, url)

    async def _via_replicate(
        self, client: httpx.AsyncClient, image_uri: str, mask_uri: str
    ) -> np.ndarray:
        headers = {"Authorization": f"Bearer {self.settings.replicate_api_token}"}
        payload = {
            "input": {"image": image_uri, "mask": mask_uri, "prompt": self.PROMPT, "output_format": "png"}
        }
        model = self.settings.replicate_flux_fill_model.strip("/")
        created = await self._send(
            client, "POST", f"https://api.replicate.com/v1/models/{model}/predictions", headers=headers, json=payload
        )
        if created.status_code >= 400:
            raise InpaintingError(
                f"FLUX.1 Fill failed on Replicate (HTTP {created.status_code}). Check REPLICATE_API_TOKEN."
            )
        prediction = self._json(created)
        prediction_id = str(prediction.get("id") or "")
        if not _TASK_ID.fullmatch(prediction_id):
            raise InpaintingError("FLUX.1 Fill did not accept the image.")
        for _ in range(160):
            status = prediction.get("status")
            if status == "succeeded":
                return await self._replicate_output(client, prediction.get("output"))
            if status in ("failed", "canceled"):
                raise InpaintingError("FLUX.1 Fill could not fill the area.")
            await asyncio.sleep(_POLL_SECONDS)
            # Polled on Replicate's own host with the id checked above: the
            # token is never sent to a URL taken from a response body.
            poll = await self._send(
                client, "GET", f"https://api.replicate.com/v1/predictions/{prediction_id}", headers=headers
            )
            if poll.status_code >= 400:
                raise InpaintingError(f"FLUX.1 Fill could not be polled (HTTP {poll.status_code}).")
            prediction = self._json(poll)
        raise InpaintingError("FLUX.1 Fill did not finish in time.")

    async def _replicate_output(self, client: httpx.AsyncClient, output: object) -> np.ndarray:
        """A finished prediction's image: inline data, or a hosted file fetched without the token."""
        if isinstance(output, list):
            output = output[0] if output else None
        value = str(output or "")
        if value.startswith("data:image"):
            try:
                return _decode_image(base64.b64decode(value.split(",", 1)[1], validate=True))
            except (binascii.Error, ValueError, IndexError) as exc:
                raise InpaintingError("FLUX.1 Fill returned an image that could not be read.") from exc
        if not value.startswith("https://"):
            raise InpaintingError("FLUX.1 Fill returned no image.")
        return await self._download(client, value)


# --------------------------------------------------------------------------- registry

CLOUD_MODES = frozenset({InpaintMode.FLUX_ERASE, InpaintMode.FLUX_FILL})


def build_inpainting_service(settings: Settings, mode: InpaintMode | None = None) -> InpaintingService:
    chosen = mode if mode is not None else InpaintMode(settings.inpaint_provider)
    # The offline engine stays offline: a hosted model is replaced by the local one.
    if settings.use_offline_engine and chosen in CLOUD_MODES:
        chosen = InpaintMode.LAMA
    if chosen == InpaintMode.LAMA:
        return LamaInpaintingService(settings)
    if chosen == InpaintMode.FLUX_ERASE:
        return FluxEraseInpaintingService(settings)
    if chosen == InpaintMode.FLUX_FILL:
        return FluxFillInpaintingService(settings)
    return TeleaInpaintingService()


def inpainting_status(settings: Settings) -> dict[str, dict[str, object]]:
    """What each engine can do right now, for the health endpoint."""
    with _RUNTIME_LOCK:
        runtime, error = _runtime, _runtime_error

    path = lama_runtime.resolve_model_path(model_cache_dir(settings))
    custom = settings.lama_model_path.strip()
    problem = _custom_model_problem(settings)
    if runtime is not None:
        detail = f"{runtime.model_name}, {runtime.threads} threads, loaded"
        if runtime.pinned:
            detail += ", pinned to performance cores"
        usable = True
    elif error:
        detail = f"{error} Falls back to OpenCV Telea."
        usable = False
    elif problem:
        detail = f"{problem} Falls back to OpenCV Telea."
        usable = False
    elif custom:
        detail = f"{Path(custom).expanduser().name}, loaded on first use"
        usable = True
    elif path is not None:
        detail = f"{path.name}, loaded on first use"
        usable = True
    else:
        detail = "downloaded on first use" if settings.lama_model_download else "model not found"
        usable = settings.lama_model_download

    erase_key = bool(settings.bfl_api_key)
    if settings.flux_fill_provider == "fal":
        fill_ready, fill_detail = bool(settings.fal_key), "Needs FAL_KEY."
    else:
        fill_ready, fill_detail = bool(settings.replicate_api_token), "Needs REPLICATE_API_TOKEN."
    return {
        "lama": {"available": usable, "loaded": runtime is not None, "detail": detail},
        "flux_erase": {"available": erase_key, "detail": "Ready." if erase_key else "Needs BFL_API_KEY."},
        "flux_fill": {"available": fill_ready, "detail": "Ready." if fill_ready else fill_detail},
        "telea": {"available": True, "detail": "OpenCV diffusion fill, instant."},
    }
