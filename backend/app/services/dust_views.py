"""Dust/Qwen3.5 view preprocessor ported from `comfyui-dust/generate/views.py`.

Composites transparent object cutouts over clean white and applies factor-32
smart resizing capped at `512x512` pixels (`PHOTO_MAX_PIXELS`), ready for
multi-view 3D prompts or VLM inspection.
"""
from __future__ import annotations

import io
import math

from PIL import Image

PHOTO_MAX_PIXELS = 512 * 512
FACTOR = 32


def photo_size(width: int, height: int) -> tuple[int, int]:
    """Return `(width, height)` aligned to Qwen's factor-32 patch grid <= 512^2 px."""
    if min(width, height) <= 0 or max(width, height) / min(width, height) > 200:
        raise ValueError("unsupported photo aspect ratio")
    w = max(FACTOR, round(width / FACTOR) * FACTOR)
    h = max(FACTOR, round(height / FACTOR) * FACTOR)
    if w * h > PHOTO_MAX_PIXELS:
        beta = math.sqrt((width * height) / PHOTO_MAX_PIXELS)
        w = max(FACTOR, math.floor(width / beta / FACTOR) * FACTOR)
        h = max(FACTOR, math.floor(height / beta / FACTOR) * FACTOR)
    return int(w), int(h)


def white_background(image: Image.Image) -> Image.Image:
    """Composite any alpha channel onto pure white RGB."""
    rgba = image.convert("RGBA")
    rgb = Image.new("RGB", rgba.size, "white")
    rgb.paste(rgba, mask=rgba.getchannel("A"))
    return rgb


def prepare_dust_view_png(
    image_bytes: bytes,
    *,
    preserve_resolution: bool = False,
) -> tuple[bytes, int, int]:
    """Convert raw cutout/image bytes to a Dust-ready white-background PNG."""
    with Image.open(io.BytesIO(image_bytes)) as src:
        white = white_background(src)
        if not preserve_resolution:
            target = photo_size(*white.size)
            if target != white.size:
                white = white.resize(target, Image.Resampling.LANCZOS)
        out = io.BytesIO()
        white.save(out, format="PNG")
        return out.getvalue(), white.width, white.height
