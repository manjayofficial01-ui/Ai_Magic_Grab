"""Surface geometry for text placed on an object.

The shape class comes from the object outline: a polygon is a flat plate, a
rounded mask reads as curved. This is a local silhouette estimate, not a
measured 3D surface. The editor says so and the user can adjust every arc.
"""

from __future__ import annotations

import math

import cv2
import numpy as np

from app.schemas.project import SurfaceTopology

SURFACE_NOTE = (
    "Surface shape is an outline estimate, not a measured 3D surface. "
    "Adjust the curve handles to match the real object."
)

# Arc amount per shape, as a share of the text box size.
TOPOLOGY_ARCS: dict[str, dict[str, float]] = {
    "planar_angled": {"top": 0.0, "bottom": 0.0, "left": 0.0, "right": 0.0},
    "cylindrical": {"top": 0.10, "bottom": 0.10, "left": 0.0, "right": 0.0},
    "spherical": {"top": 0.12, "bottom": -0.12, "left": 0.09, "right": -0.09},
    "draped_fabric": {"top": 0.06, "bottom": -0.04, "left": 0.05, "right": -0.02},
}


def _largest_contour(mask: np.ndarray) -> np.ndarray | None:
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    contours, _ = cv2.findContours(binary, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not contours:
        return None
    return max(contours, key=cv2.contourArea)


def _clockwise_from_tl(points: np.ndarray) -> list[tuple[float, float]]:
    """Order four points as TL, TR, BR, BL for a convex quad."""
    pts = [(float(x), float(y)) for x, y in points]
    top_left = min(pts, key=lambda p: p[0] + p[1])
    bottom_right = max(pts, key=lambda p: p[0] + p[1])
    top_right = max(pts, key=lambda p: p[0] - p[1])
    bottom_left = min(pts, key=lambda p: p[0] - p[1])
    return [top_left, top_right, bottom_right, bottom_left]


def oriented_quad(mask: np.ndarray) -> list[tuple[float, float]]:
    """Return the minimum-area rectangle around the mask as TL, TR, BR, BL."""
    contour = _largest_contour(mask)
    if contour is None or cv2.contourArea(contour) < 8:
        ys, xs = np.where(mask > 127)
        if len(xs) == 0:
            return [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
        x1, y1 = float(xs.min()), float(ys.min())
        x2, y2 = float(xs.max()) + 1.0, float(ys.max()) + 1.0
        return [(x1, y1), (x2, y1), (x2, y2), (x1, y2)]

    (_, _), (rect_w, rect_h), _ = cv2.minAreaRect(contour)
    if rect_w < 4 or rect_h < 4:
        (cx, cy), _, _ = cv2.minAreaRect(contour)
        return [
            (cx - 2.0, cy - 2.0),
            (cx + 2.0, cy - 2.0),
            (cx + 2.0, cy + 2.0),
            (cx - 2.0, cy + 2.0),
        ]
    box = cv2.boxPoints(cv2.minAreaRect(contour))
    # A rotated rectangle around a ragged outline can stick out past the object. Clamp
    # every corner to the mask box so text is never placed off the surface.
    ys, xs = np.where(mask > 127)
    if len(xs) > 0:
        x1, y1 = float(xs.min()), float(ys.min())
        x2, y2 = float(xs.max()) + 1.0, float(ys.max()) + 1.0
        box = np.array(
            [[min(max(float(px), x1), x2), min(max(float(py), y1), y2)] for px, py in box]
        )
    return _clockwise_from_tl(box)


def estimate_topology(mask: np.ndarray) -> SurfaceTopology:
    """Classify the outline as a plate, a tube, a ball or cloth."""
    contour = _largest_contour(mask)
    ys, xs = np.where(mask > 127)
    if contour is None or len(xs) == 0:
        return "planar_angled"

    x1, y1 = float(xs.min()), float(ys.min())
    x2, y2 = float(xs.max()) + 1.0, float(ys.max()) + 1.0
    width, height = max(1.0, x2 - x1), max(1.0, y2 - y1)
    aspect = max(width, height) / min(width, height)

    area = float(cv2.contourArea(contour))
    perimeter = float(cv2.arcLength(contour, True))
    circularity = 0.0 if perimeter <= 0 else min(1.0, 4.0 * math.pi * area / (perimeter**2))

    approx = cv2.approxPolyDP(contour, 0.02 * perimeter, True)
    if len(approx) <= 4:
        return "planar_angled"
    if circularity >= 0.85 and aspect <= 1.35:
        return "spherical"
    if aspect >= 1.6:
        return "cylindrical"
    if circularity >= 0.6:
        return "cylindrical"
    return "draped_fabric"


def surface_arcs(topology: SurfaceTopology) -> dict[str, float]:
    return dict(TOPOLOGY_ARCS.get(topology, TOPOLOGY_ARCS["planar_angled"]))


def fit_text_size(
    quad: list[tuple[float, float]],
) -> tuple[float, float, float, float, float]:
    """Return (x, y, width, height, fontSize) for the quad's bounding box."""
    xs = [point[0] for point in quad]
    ys = [point[1] for point in quad]
    x1, y1 = min(xs), min(ys)
    x2, y2 = max(xs), max(ys)
    width = max(8.0, x2 - x1)
    height = max(8.0, y2 - y1)
    shortest = min(width, height)
    font_size = round(min(240.0, max(10.0, shortest * 0.26)), 1)
    return x1, y1, width, height, font_size
