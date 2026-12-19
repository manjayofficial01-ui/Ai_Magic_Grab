"""Local depth and normal previews.

This is a tonal estimate, not a measured depth map. It exists so the editor can show a
perception preview without a paid model. The note travels with every response.
"""

from __future__ import annotations

import cv2
import numpy as np

from app.utils.image_ops import encode_png

MAX_PREVIEW_SIDE = 768
DEPTH_NOTE = (
    "Tonal estimate from one image. This is not a measured depth map and must not be "
    "used as a production normal or relighting source."
)


def _tonal_depth_norm(image_bgr: np.ndarray) -> np.ndarray:
    """Normalized tonal relative-depth map, float32 0..1 (higher = reads closer)."""
    h, w = image_bgr.shape[:2]
    scale = min(1.0, MAX_PREVIEW_SIDE / max(1, h, w))
    if scale < 1.0:
        small = cv2.resize(
            image_bgr,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        small = image_bgr

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    saturation = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)[:, :, 1].astype(np.float32) / 255.0

    # Tonal prior: darker, more saturated pixels usually read as closer. The heavy blur
    # keeps the preview smooth instead of pretending to resolve real geometry.
    prior = 0.7 * (1.0 - gray) + 0.3 * saturation
    sigma = max(2.0, min(small.shape[:2]) * 0.02)
    depth = cv2.GaussianBlur(prior, (0, 0), sigmaX=sigma)

    lo, hi = float(depth.min()), float(depth.max())
    norm = (depth - lo) / max(1e-6, hi - lo)
    if norm.shape != (h, w):
        norm = cv2.resize(norm, (w, h), interpolation=cv2.INTER_LINEAR)
    return norm.astype(np.float32)


def estimate_relative_depth_map(image_bgr: np.ndarray) -> np.ndarray:
    """Full-size tonal relative-depth estimate, float32 0..1 (higher = closer).

    This is an estimate for ordering and scale hints, never a measured distance
    (the report's §10.8 caveat applies verbatim).
    """
    return _tonal_depth_norm(image_bgr)


def suggest_perspective_scale(
    image_bgr: np.ndarray,
    source_point: tuple[float, float],
    dest_point: tuple[float, float],
) -> tuple[float, float, float]:
    """Depth-aware scale suggestion between two scene points (report §15.5).

    NewScale ≈ OriginalScale × OriginalDepth / DestinationDepth. Monocular tonal
    depth is uncalibrated, so the ratio is clamped to a conservative 0.4..2.5
    range and the caller must present it as a suggestion, not a measurement.
    Returns (suggested_scale, source_depth, dest_depth).
    """
    depth = _tonal_depth_norm(image_bgr)
    h, w = depth.shape[:2]

    def sample(pt: tuple[float, float]) -> float:
        px = int(round(min(max(float(pt[0]), 0.0), w - 1)))
        py = int(round(min(max(float(pt[1]), 0.0), h - 1)))
        # Average a small window so a single noisy pixel cannot drive the ratio.
        x0, x1 = max(0, px - 4), min(w, px + 5)
        y0, y1 = max(0, py - 4), min(h, py + 5)
        return float(depth[y0:y1, x0:x1].mean())

    source_depth = sample(source_point)
    dest_depth = sample(dest_point)
    if dest_depth <= 1e-3:
        return 1.0, source_depth, dest_depth
    ratio = source_depth / dest_depth
    suggested = float(min(2.5, max(0.4, ratio)))
    return suggested, source_depth, dest_depth


def estimate_depth_and_normals(image_bgr: np.ndarray) -> tuple[bytes, bytes, int, int]:
    """Return (depth PNG, normal PNG, width, height) for a preview-sized estimate."""
    h, w = image_bgr.shape[:2]
    scale = min(1.0, MAX_PREVIEW_SIDE / max(1, h, w))
    if scale < 1.0:
        small = cv2.resize(
            image_bgr,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    else:
        small = image_bgr

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    saturation = cv2.cvtColor(small, cv2.COLOR_BGR2HSV)[:, :, 1].astype(np.float32) / 255.0

    # Tonal prior: darker, more saturated pixels usually read as closer. The heavy blur
    # keeps the preview smooth instead of pretending to resolve real geometry.
    prior = 0.7 * (1.0 - gray) + 0.3 * saturation
    sigma = max(2.0, min(small.shape[:2]) * 0.02)
    depth = cv2.GaussianBlur(prior, (0, 0), sigmaX=sigma)

    lo, hi = float(depth.min()), float(depth.max())
    norm = (depth - lo) / max(1e-6, hi - lo)
    depth_u8 = np.clip(norm * 255.0, 0, 255).astype(np.uint8)

    gy, gx = np.gradient(norm.astype(np.float32))
    strength = 8.0
    nx = -gx * strength
    ny = -gy * strength
    nz = np.ones_like(nx)
    length = np.maximum(1e-6, np.sqrt(nx * nx + ny * ny + nz * nz))
    nx, ny, nz = nx / length, ny / length, nz / length

    rgb = np.dstack(
        [
            np.clip((nx * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((ny * 0.5 + 0.5) * 255.0, 0, 255),
            np.clip((nz * 0.5 + 0.5) * 255.0, 0, 255),
        ]
    ).astype(np.uint8)
    normal_bgr = cv2.cvtColor(rgb, cv2.COLOR_RGB2BGR)

    return (
        encode_png(depth_u8),
        encode_png(normal_bgr),
        int(depth_u8.shape[1]),
        int(depth_u8.shape[0]),
    )
