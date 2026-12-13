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
