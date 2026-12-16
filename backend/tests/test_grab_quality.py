"""Regression tests for Grab Object mask and matte quality."""
from __future__ import annotations

import cv2
import numpy as np
import pytest

from app.schemas.project import BoxPrompt, PointPrompt
from app.services.segmentation import OpenCVSegmentationService
from app.utils.image_ops import build_object_matte, refine_object_mask


def _gradient_scene(w: int = 400, h: int = 300) -> tuple[np.ndarray, np.ndarray]:
    """Textured ellipse on a soft gradient background with sensor noise."""
    rng = np.random.default_rng(3)
    yy, xx = np.mgrid[0:h, 0:w]
    bg = np.stack([180 + 30 * xx / w, 200 + 20 * yy / h, 220 + 0 * xx], axis=2)
    bg = bg + rng.normal(0, 5, bg.shape)
    img = np.clip(bg, 0, 255).astype(np.uint8)
    gt = np.zeros((h, w), np.uint8)
    cv2.ellipse(gt, (w // 2, h // 2), (int(w * 0.22), int(h * 0.3)), 0, 0, 360, 255, -1)
    obj = np.zeros((h, w, 3), np.float32)
    obj[..., 0] = 40 + 80 * (xx / w) + 40 * np.sin(xx / 4.0)
    obj[..., 1] = 60 + 60 * (yy / h) + 30 * np.sin(yy / 5.0)
    obj[..., 2] = 200
    obj += rng.normal(0, 4, obj.shape)
    img[gt > 0] = np.clip(obj, 0, 255).astype(np.uint8)[gt > 0]
    return img, gt


def _iou(a: np.ndarray, b: np.ndarray) -> float:
    a, b = a > 127, b > 127
    return float((a & b).sum()) / max(1, int((a | b).sum()))


def test_point_grab_snaps_to_whole_object_on_gradient_background() -> None:
    img, gt = _gradient_scene()
    seg = OpenCVSegmentationService(None)
    result = seg._segment_point_sync(img, PointPrompt(x=200, y=150, label=1))
    assert _iou(result.mask, gt) >= 0.85


def test_box_grab_snaps_to_whole_object_on_gradient_background() -> None:
    img, gt = _gradient_scene()
    seg = OpenCVSegmentationService(None)
    result = seg._segment_box_sync(img, BoxPrompt(x=120, y=60, width=170, height=180))
    assert _iou(result.mask, gt) >= 0.85


def test_matte_keeps_object_interior_opaque_on_gradient_background() -> None:
    img, gt = _gradient_scene()
    mask = refine_object_mask(gt)
    alpha, colour, note = build_object_matte(img, mask, None)
    assert note == "colour_matte"
    core = cv2.erode(gt, np.ones((15, 15), np.uint8)) > 0
    # Interior stays opaque: no see-through smudges from a bad backdrop estimate.
    assert float(alpha[core].mean()) >= 250.0
    assert np.array_equal(colour[core], img[core])
