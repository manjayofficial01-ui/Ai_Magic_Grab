"""Open-vocabulary text-to-box detection.

Two integration paths so `select-by-text` finds the object the user describes by
*semantic detection* instead of only heuristics:

- `GroundingDINOService` — HuggingFace Inference API (cloud, token-gated).
- `LocalGroundingDINOService` — a locally exported Grounding DINO ONNX model
  (`onnxruntime` + tokenizer files on disk, zero cloud calls).

Configuration-driven: when a provider is unavailable, detect_text_boxes returns None and
callers keep their deterministic fallback path.
"""

from __future__ import annotations

import base64
from abc import ABC, abstractmethod
from dataclasses import dataclass
from pathlib import Path

import cv2
import httpx
import numpy as np

from app.config import Settings
from app.utils.image_ops import encode_png


@dataclass(slots=True)
class DetectedBox:
    x: float
    y: float
    width: float
    height: float
    score: float
    label: str


class TextDetectionService(ABC):
    @abstractmethod
    async def detect_text_boxes(
        self, image_bgr: np.ndarray, prompt: str, max_boxes: int = 3
    ) -> list[DetectedBox] | None:
        """Return ranked boxes matching the prompt, or None when unavailable."""


class GroundingDINOService(TextDetectionService):
    """Grounding DINO via the HuggingFace Inference API (open-vocabulary detection)."""

    def __init__(self, settings: Settings) -> None:
        self.token = settings.huggingface_api_token
        self.model = settings.grounding_dino_model
        self.score_threshold = settings.grounding_dino_threshold
        if not self.token:
            raise ValueError("HUGGINGFACE_API_TOKEN is required for DETECTION_PROVIDER=groundingdino.")

    async def detect_text_boxes(
        self, image_bgr: np.ndarray, prompt: str, max_boxes: int = 3
    ) -> list[DetectedBox] | None:
        cleaned = prompt.strip().rstrip(".")
        if not cleaned:
            return None
        b64 = base64.b64encode(encode_png(image_bgr)).decode("ascii")
        headers = {"Authorization": f"Bearer {self.token}"}
        url = f"https://api-inference.huggingface.co/models/{self.model}"

        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(
                url,
                headers=headers,
                json={
                    "inputs": b64,
                    "parameters": {
                        "text": f"{cleaned}.",
                        "threshold": self.score_threshold,
                    },
                },
            )
            resp.raise_for_status()
            data = resp.json()
            if isinstance(data, dict) and "error" in data:
                raise RuntimeError(f"Grounding DINO error: {data['error']}")

        if not isinstance(data, list):
            return None
        boxes: list[DetectedBox] = []
        for item in data[: max_boxes * 2]:
            box = item.get("box") or {}
            score = float(item.get("score", 0.0))
            if score < self.score_threshold:
                continue
            w = float(box.get("xmax", 0)) - float(box.get("xmin", 0))
            h = float(box.get("ymax", 0)) - float(box.get("ymin", 0))
            if w <= 1 or h <= 1:
                continue
            boxes.append(
                DetectedBox(
                    x=float(box.get("xmin", 0)),
                    y=float(box.get("ymin", 0)),
                    width=w,
                    height=h,
                    score=score,
                    label=str(item.get("label", cleaned)),
                )
            )
        boxes.sort(key=lambda b: b.score, reverse=True)
        return boxes[:max_boxes]


class LocalGroundingDINOService(TextDetectionService):
    """Grounding DINO running locally through `onnxruntime` (no cloud calls).

    Expects GROUNDING_DINO_LOCAL_MODEL_DIR to contain:
    - `model.onnx` — an exported Grounding DINO ONNX graph taking `pixel_values`,
      `input_ids`, `attention_mask`, `token_type_ids` and emitting `logits`
      ([num_queries, num_tokens]) plus `boxes` ([num_queries, 4] in cxcywh, normalized).
    - tokenizer files loadable by `transformers.AutoTokenizer` (e.g. bert-base-uncased
      vocab for GD 1.x).
    """

    IMAGE_SIZE = (800, 1333)  # (shortest side target, longest side cap)
    MEAN = np.array([0.485, 0.456, 0.406], dtype=np.float32)
    STD = np.array([0.229, 0.224, 0.225], dtype=np.float32)

    def __init__(self, settings: Settings) -> None:
        model_dir = Path(settings.grounding_dino_local_model_dir)
        if not model_dir.is_dir():
            raise RuntimeError(
                "GROUNDING_DINO_LOCAL_MODEL_DIR must point to a directory containing "
                "model.onnx and tokenizer files."
            )
        self.score_threshold = settings.grounding_dino_threshold
        try:
            import onnxruntime as ort  # noqa: F401
            from transformers import AutoTokenizer
        except ImportError as exc:
            raise RuntimeError(
                "Local Grounding DINO requires `onnxruntime` and `transformers` installed."
            ) from exc

        self.session = ort.InferenceSession(
            str(model_dir / "model.onnx"), providers=["CPUExecutionProvider"]
        )
        self.tokenizer = AutoTokenizer.from_pretrained(str(model_dir))

    def _preprocess_sync(self, image_bgr: np.ndarray) -> np.ndarray:
        """Resize (short side 800, capped 1333), pad to /32, normalize to RGB CHW."""
        rgb = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2RGB)
        h, w = rgb.shape[:2]
        short_target, long_cap = self.IMAGE_SIZE
        scale = min(short_target / min(h, w), long_cap / max(h, w))
        nh, nw = int(round(h * scale)), int(round(w * scale))
        nh -= nh % 32
        nw -= nw % 32
        resized = cv2.resize(rgb, (max(32, nw), max(32, nh)), interpolation=cv2.INTER_LINEAR)
        tensor = resized.astype(np.float32) / 255.0
        tensor = (tensor - self.MEAN) / self.STD
        return np.transpose(tensor, (2, 0, 1))

    async def detect_text_boxes(
        self, image_bgr: np.ndarray, prompt: str, max_boxes: int = 3
    ) -> list[DetectedBox] | None:
        cleaned = prompt.strip().rstrip(".")
        if not cleaned:
            return None

        h, w = image_bgr.shape[:2]
        pixel_values = self._preprocess_sync(image_bgr)[None]
        text_input = f"a photo of {cleaned.lower()}."
        encoded = self.tokenizer([text_input], return_tensors="np", padding="max_length")
        inputs = {
            "pixel_values": pixel_values.astype(np.float32),
            "input_ids": encoded["input_ids"].astype(np.int64),
            "attention_mask": encoded["attention_mask"].astype(np.int64),
            "token_type_ids": encoded["token_type_ids"].astype(np.int64),
        }
        outputs = self.session.run(None, inputs)
        # Grounding DINO ONNX exports emit (logits, boxes) in that order.
        logits, boxes = outputs[0], outputs[1]
        decoded = decode_grounding_outputs(
            np.asarray(logits[0]), np.asarray(boxes[0]), w, h, self.score_threshold
        )
        return decoded[:max_boxes]


def decode_grounding_outputs(
    logits: np.ndarray,
    boxes_norm: np.ndarray,
    image_width: int,
    image_height: int,
    score_threshold: float,
) -> list[DetectedBox]:
    """Decode Grounding DINO (logits [Q, tokens], boxes [Q, 4] cxcywh) into pixel boxes.

    Pure function so the decode/NMS math is unit-testable without model weights.
    """
    if logits.ndim != 2 or boxes_norm.shape[0] != logits.shape[0]:
        raise ValueError("Unexpected Grounding DINO ONNX output shapes.")

    # Score per query = max token similarity (the phrase must match *some* token).
    scores = logits.max(axis=1)
    raw: list[DetectedBox] = []
    for q in range(logits.shape[0]):
        score = float(scores[q])
        if score < score_threshold:
            continue
        cx, cy, bw, bh = [float(v) for v in boxes_norm[q]]
        x = (cx - bw / 2.0) * image_width
        y = (cy - bh / 2.0) * image_height
        px_w, px_h = bw * image_width, bh * image_height
        if px_w < 2 or px_h < 2:
            continue
        raw.append(DetectedBox(x=x, y=y, width=px_w, height=px_h, score=score, label="grounded"))

    if not raw:
        return []

    # NMS so stacked queries for the same object collapse to the best one.
    rects = [[int(b.x), int(b.y), int(b.width), int(b.height)] for b in raw]
    confs = [b.score for b in raw]
    indices = cv2.dnn.NMSBoxes(rects, confs, score_threshold=score_threshold, nms_threshold=0.5)
    keep = [int(i) for i in np.asarray(indices).flatten()] if len(indices) else []
    return [raw[i] for i in keep]


def build_text_detection_service(settings: Settings) -> TextDetectionService | None:
    """Return the configured semantic detector, or None when running without one."""
    if settings.use_offline_engine:
        return None
    if settings.detection_provider == "groundingdino":
        if not settings.huggingface_api_token:
            return None
        try:
            return GroundingDINOService(settings)
        except (ImportError, ValueError, RuntimeError):
            return None
    if settings.detection_provider == "groundingdino_local":
        try:
            return LocalGroundingDINOService(settings)
        except (ImportError, ValueError, RuntimeError, OSError):
            return None
    return None
