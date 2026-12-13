"""Local object detector: YOLO11n (COCO) on ONNX Runtime, CPU only.

The OpenCV engine finds silhouettes by colour difference. That misses objects whose
colour is close to the background and cannot name what it found. This detector adds a
learned model in front of the segmenter:

- it finds object boxes and class names (80 COCO classes),
- the exact cutout still comes from the colour segmenter inside each box, so the
  object edge stays pixel accurate.

The model ships with the backend. When the ONNX file or ONNX Runtime is missing the
detector reports itself as unavailable and the engine falls back to silhouettes.
"""
from __future__ import annotations

import sys
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

MODEL_FILENAME = "yolo11n.onnx"
MODEL_INPUT = 640

COCO_CLASSES = (
    "person", "bicycle", "car", "motorcycle", "airplane", "bus", "train", "truck",
    "boat", "traffic light", "fire hydrant", "stop sign", "parking meter", "bench",
    "bird", "cat", "dog", "horse", "sheep", "cow", "elephant", "bear", "zebra",
    "giraffe", "backpack", "umbrella", "handbag", "tie", "suitcase", "frisbee",
    "skis", "snowboard", "sports ball", "kite", "baseball bat", "baseball glove",
    "skateboard", "surfboard", "tennis racket", "bottle", "wine glass", "cup",
    "fork", "knife", "spoon", "bowl", "banana", "apple", "sandwich", "orange",
    "broccoli", "carrot", "hot dog", "pizza", "donut", "cake", "chair", "couch",
    "potted plant", "bed", "dining table", "toilet", "tv", "laptop", "mouse",
    "remote", "keyboard", "cell phone", "microwave", "oven", "toaster", "sink",
    "refrigerator", "book", "clock", "vase", "scissors", "teddy bear", "hair drier",
    "toothbrush",
)


@dataclass(slots=True)
class Detection:
    """One detected object box in image pixels (x, y, width, height)."""

    x: float
    y: float
    width: float
    height: float
    label: str
    confidence: float


def resolve_model_path(explicit: str = "") -> Path | None:
    """Find the ONNX model next to the app, in a bundle, or at an explicit path."""
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit).expanduser())
    package_root = Path(__file__).resolve().parent.parent
    candidates.append(package_root / "models" / MODEL_FILENAME)
    bundle_root = getattr(sys, "_MEIPASS", None)
    if bundle_root:
        candidates.append(Path(bundle_root) / "app" / "models" / MODEL_FILENAME)
    candidates.append(Path.cwd() / "app" / "models" / MODEL_FILENAME)
    for path in candidates:
        if path.is_file():
            return path
    return None


def _letterbox(image_bgr: np.ndarray, size: int) -> tuple[np.ndarray, float, int, int]:
    """Resize with padding to a square, keeping the aspect ratio."""
    h, w = image_bgr.shape[:2]
    scale = min(size / max(1, w), size / max(1, h))
    new_w = max(1, int(round(w * scale)))
    new_h = max(1, int(round(h * scale)))
    resized = cv2.resize(image_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
    canvas = np.full((size, size, 3), 114, dtype=np.uint8)
    pad_x = (size - new_w) // 2
    pad_y = (size - new_h) // 2
    canvas[pad_y : pad_y + new_h, pad_x : pad_x + new_w] = resized
    return canvas, scale, pad_x, pad_y


def _nms(boxes: np.ndarray, scores: np.ndarray, iou: float) -> list[int]:
    """Class-aware greedy non-maximum suppression."""
    order = np.argsort(scores)[::-1]
    keep: list[int] = []
    while order.size > 0:
        best = int(order[0])
        keep.append(best)
        if order.size == 1:
            break
        rest = order[1:]
        xx1 = np.maximum(boxes[best, 0], boxes[rest, 0])
        yy1 = np.maximum(boxes[best, 1], boxes[rest, 1])
        xx2 = np.minimum(boxes[best, 2], boxes[rest, 2])
        yy2 = np.minimum(boxes[best, 3], boxes[rest, 3])
        inter = np.clip(xx2 - xx1, 0, None) * np.clip(yy2 - yy1, 0, None)
        area_best = (boxes[best, 2] - boxes[best, 0]) * (boxes[best, 3] - boxes[best, 1])
        area_rest = (boxes[rest, 2] - boxes[rest, 0]) * (boxes[rest, 3] - boxes[rest, 1])
        union = area_best + area_rest - inter
        overlap = inter / np.clip(union, 1e-6, None)
        order = rest[overlap <= iou]
    return keep


class OnnxObjectDetector:
    """YOLO11n COCO detector on ONNX Runtime. One 640 px pass on the CPU."""

    def __init__(
        self,
        model_path: str = "",
        confidence: float = 0.4,
        iou: float = 0.45,
        input_size: int = MODEL_INPUT,
    ) -> None:
        self.confidence = float(confidence)
        self.iou = float(iou)
        self.input_size = int(input_size)
        self.session = None
        self.model_name = ""
        self.error = ""

        path = resolve_model_path(model_path)
        if path is None:
            self.error = "detector model not found"
            return
        try:
            import onnxruntime as ort
        except ImportError:
            self.error = "onnxruntime is not installed"
            return
        try:
            options = ort.SessionOptions()
            options.intra_op_num_threads = 0
            options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            self.session = ort.InferenceSession(
                str(path), options, providers=["CPUExecutionProvider"]
            )
        except Exception as exc:  # noqa: BLE001 - a broken model must not stop the app
            self.error = f"could not load the detector: {exc}"
            return
        self.model_name = path.name

    @property
    def available(self) -> bool:
        return self.session is not None

    def detect(self, image_bgr: np.ndarray, max_objects: int = 20) -> list[Detection]:
        """Return object boxes with class names, largest first."""
        if self.session is None:
            return []
        h, w = image_bgr.shape[:2]
        if h < 8 or w < 8:
            return []

        canvas, scale, pad_x, pad_y = _letterbox(image_bgr, self.input_size)
        blob = cv2.cvtColor(canvas, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
        blob = np.transpose(blob, (2, 0, 1))[None]

        input_name = self.session.get_inputs()[0].name
        output = self.session.run(None, {input_name: blob})[0]
        if output.ndim != 3:
            return []
        # Ultralytics export: (1, 4 + classes, anchors) with boxes in xywh.
        if output.shape[1] < output.shape[2]:
            predictions = output[0].T
        else:
            predictions = output[0]
        if predictions.shape[1] < 6:
            return []

        boxes_xywh = predictions[:, :4]
        class_scores = predictions[:, 4:]
        class_ids = class_scores.argmax(axis=1)
        scores = class_scores[np.arange(class_scores.shape[0]), class_ids]
        mask = scores >= self.confidence
        if not np.any(mask):
            return []

        boxes_xywh = boxes_xywh[mask]
        scores = scores[mask]
        class_ids = class_ids[mask]

        cx, cy, bw, bh = boxes_xywh.T
        boxes = np.stack(
            [
                (cx - bw / 2 - pad_x) / scale,
                (cy - bh / 2 - pad_y) / scale,
                (cx + bw / 2 - pad_x) / scale,
                (cy + bh / 2 - pad_y) / scale,
            ],
            axis=1,
        )

        detections: list[Detection] = []
        for class_id in np.unique(class_ids):
            class_mask = class_ids == class_id
            local = boxes[class_mask]
            local_scores = scores[class_mask]
            for index in _nms(local, local_scores, self.iou):
                box = local[index]
                x1 = float(np.clip(box[0], 0, w))
                y1 = float(np.clip(box[1], 0, h))
                x2 = float(np.clip(box[2], 0, w))
                y2 = float(np.clip(box[3], 0, h))
                if x2 - x1 < 4 or y2 - y1 < 4:
                    continue
                label = COCO_CLASSES[int(class_id)] if int(class_id) < len(COCO_CLASSES) else "object"
                detections.append(
                    Detection(
                        x=x1,
                        y=y1,
                        width=x2 - x1,
                        height=y2 - y1,
                        label=label,
                        confidence=float(local_scores[index]),
                    )
                )

        detections.sort(key=lambda item: item.width * item.height, reverse=True)
        return detections[:max_objects]


def build_object_detector(
    model_path: str = "",
    confidence: float = 0.4,
    iou: float = 0.45,
) -> OnnxObjectDetector | None:
    """Return a usable detector, or None when the local model cannot run."""
    detector = OnnxObjectDetector(model_path, confidence, iou)
    return detector if detector.available else None
