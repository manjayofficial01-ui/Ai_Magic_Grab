"""White-circle object hotspots.

The image API takes a binary mask (white = edit, black = protect). It does not
return UI pins. This module builds the pins: one interior anchor per detected
object, pushed apart so the circles stay readable on the canvas.
"""

from __future__ import annotations

import math

import cv2
import numpy as np

from app.services.selection import COLOR_LEXICON

MIN_MASK_PIXELS = 25
# Smallest gap between two pins, as a share of the shorter image side.
SPACING_RATIO = 0.06
# Mean-colour distance under which a pin gets a colour name.
COLOUR_MATCH_LIMIT = 105.0

HOTSPOT_NOTE = (
    "Pins are placed at the interior point of each detected object. "
    "They are scan candidates, not measured object labels."
)

SCOPED_EDIT_NOTE = (
    "Local pipeline: only the pinned masks are cut into layers and rebuilt. "
    "No generative pixels are added in this mode."
)


def min_pin_spacing(width: int, height: int) -> float:
    """Return the smallest allowed gap between two pin anchors, in image pixels."""
    return max(24.0, float(min(width, height)) * SPACING_RATIO)


def mask_bbox(mask: np.ndarray) -> tuple[float, float, float, float]:
    """Return (x, y, width, height) of the white area of a binary mask."""
    ys, xs = np.where(mask > 127)
    if len(xs) == 0:
        return 0.0, 0.0, 1.0, 1.0
    x1, y1 = int(xs.min()), int(ys.min())
    return (
        float(x1),
        float(y1),
        float(max(1, int(xs.max()) + 1 - x1)),
        float(max(1, int(ys.max()) + 1 - y1)),
    )


def pole_of_inaccessibility(mask: np.ndarray) -> tuple[float, float]:
    """Return the point furthest from the mask edge.

    A box centre can sit outside an L-shaped or curved object. The distance
    transform keeps the pin on solid pixels.
    """
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    if int(np.count_nonzero(binary)) == 0:
        return 0.0, 0.0
    distance = cv2.distanceTransform(binary, cv2.DIST_L2, 5)
    y, x = np.unravel_index(int(np.argmax(distance)), distance.shape)
    return float(x), float(y)


def label_for_mask(
    image_bgr: np.ndarray,
    mask: np.ndarray,
    index: int,
    used: dict[str, int] | None = None,
) -> str:
    """Give a pin a short readable name from the object's mean colour."""
    used = used if used is not None else {}
    pixels = image_bgr[mask > 127]
    base = f"Object {index}"
    if pixels.size:
        mean = pixels.reshape(-1, 3).mean(axis=0)
        best_name: str | None = None
        best_distance = float("inf")
        for name, bgr in COLOR_LEXICON.items():
            distance = float(np.linalg.norm(mean - np.asarray(bgr, dtype=np.float32)))
            if distance < best_distance:
                best_distance, best_name = distance, name
        if best_name is not None and best_distance <= COLOUR_MATCH_LIMIT:
            base = f"{best_name.capitalize()} object"
    count = used.get(base, 0) + 1
    used[base] = count
    return base if count == 1 else f"{base} {count}"


def keep_apart(
    point: tuple[float, float],
    anchors: list[tuple[float, float]],
    min_spacing: float,
) -> bool:
    """Return True when the point is far enough from every existing anchor."""
    return all(
        math.hypot(point[0] - ax, point[1] - ay) >= min_spacing for ax, ay in anchors
    )


def dilate_union(masks: list[np.ndarray], shape: tuple[int, int], radius: int) -> np.ndarray:
    """Union binary masks, then grow them to cover contact shadows and edges."""
    height, width = shape
    combined = np.zeros((height, width), dtype=np.uint8)
    for mask in masks:
        combined = np.maximum(combined, np.where(mask > 127, 255, 0).astype(np.uint8))
    if radius <= 0 or int(np.count_nonzero(combined)) == 0:
        return combined
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (radius * 2 + 1, radius * 2 + 1))
    return cv2.dilate(combined, kernel, iterations=1)
