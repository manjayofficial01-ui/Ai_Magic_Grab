from __future__ import annotations

import base64
import binascii
import io
from typing import Callable, Iterable

import cv2
import numpy as np
from PIL import Image, ImageOps, UnidentifiedImageError

from app.schemas.project import BoundingBox, PolygonPoint

ALLOWED_PIL_FORMATS = {"PNG", "JPEG", "WEBP"}


class ImageValidationError(ValueError):
    """Raised when an uploaded image fails format, size, or dimension validation."""


def validate_and_decode_image(
    data: bytes,
    filename: str,
    max_bytes: int,
    max_dim: int,
) -> tuple[np.ndarray, bytes, str, int, int]:
    """Validate uploaded image bytes and return BGR array + normalized PNG bytes + format + (w, h)."""
    if not data:
        raise ImageValidationError("Uploaded file is empty.")
    if len(data) > max_bytes:
        max_mb = max_bytes / (1024 * 1024)
        raise ImageValidationError(
            f"Image '{filename}' exceeds maximum allowed size of {max_mb:.1f} MB."
        )

    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt = (img.format or "").upper()
            if fmt not in ALLOWED_PIL_FORMATS:
                raise ImageValidationError(
                    f"Unsupported image format '{fmt or 'unknown'}'. Allowed: PNG, JPG, WebP."
                )
            # Read the size from the header before anything decodes the pixels:
            # `ImageOps.exif_transpose` loads the whole image, so a large upload
            # would otherwise be fully decoded into RAM before being rejected.
            header_width, header_height = img.size
            if header_width < 1 or header_height < 1:
                raise ImageValidationError("Image has invalid zero dimensions.")
            if max(header_width, header_height) > max_dim:
                raise ImageValidationError(
                    f"Image dimensions {header_width}x{header_height} exceed maximum {max_dim}px limit."
                )

            img = ImageOps.exif_transpose(img)
            width, height = img.size
            if width < 1 or height < 1:
                raise ImageValidationError("Image has invalid zero dimensions.")
            if width > max_dim or height > max_dim:
                raise ImageValidationError(
                    f"Image dimensions {width}x{height} exceed maximum {max_dim}px limit."
                )

            if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
                rgba = img.convert("RGBA")
                background = Image.new("RGBA", rgba.size, (255, 255, 255, 255))
                rgb = Image.alpha_composite(background, rgba).convert("RGB")
            else:
                rgb = img.convert("RGB")

            rgb_np = np.array(rgb, dtype=np.uint8)
            bgr = cv2.cvtColor(rgb_np, cv2.COLOR_RGB2BGR)

            out_buf = io.BytesIO()
            rgb.save(out_buf, format="PNG")
            normalized_png = out_buf.getvalue()
            return bgr, normalized_png, fmt.lower(), width, height
    except ImageValidationError:
        raise
    except Image.DecompressionBombError as exc:
        raise ImageValidationError(
            f"Image '{filename}' is too large to process safely."
        ) from exc
    except MemoryError as exc:
        raise ImageValidationError(
            f"Image '{filename}' is too large to process safely."
        ) from exc
    except (UnidentifiedImageError, OSError) as exc:
        raise ImageValidationError(f"Could not decode image '{filename}': {exc}") from exc


def encode_png(image_bgr_or_bgra: np.ndarray) -> bytes:
    """Encode an OpenCV BGR or BGRA numpy array into PNG bytes."""
    ok, buf = cv2.imencode(".png", image_bgr_or_bgra)
    if not ok:
        raise RuntimeError("Failed to encode image to PNG.")
    return buf.tobytes()


def encode_mask_png(mask: np.ndarray) -> bytes:
    """Encode a single-channel uint8 mask (0..255) into grayscale PNG bytes."""
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    ok, buf = cv2.imencode(".png", binary)
    if not ok:
        raise RuntimeError("Failed to encode mask to PNG.")
    return buf.tobytes()


def decode_image_bytes(data: bytes) -> np.ndarray:
    """Decode PNG/JPG/WebP bytes into a BGR uint8 OpenCV image."""
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise RuntimeError("Failed to decode image bytes.")
    return img


def decode_mask_data_url(value: str, shape: tuple[int, int]) -> np.ndarray:
    """Decode a PNG mask supplied as a data URL or raw base64 and validate its size.

    The hard-mask contract needs a lossless, pixel-aligned mask, so a size mismatch is
    rejected instead of resized.
    """
    payload = value.split(",", 1)[1] if "," in value else value
    try:
        data = base64.b64decode(payload, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise ImageValidationError("The mask is not valid base64 PNG data.") from exc
    if not data:
        raise ImageValidationError("The mask is empty.")
    try:
        mask = decode_mask_bytes(data)
    except RuntimeError as exc:
        raise ImageValidationError("The mask is not a decodable PNG image.") from exc

    h, w = shape
    if mask.shape[0] != h or mask.shape[1] != w:
        raise ImageValidationError(
            f"The mask is {mask.shape[1]}x{mask.shape[0]} px; it must match the image "
            f"size of {w}x{h} px."
        )
    if int(np.count_nonzero(mask)) < 25:
        raise ImageValidationError("The mask has no white (editable) pixels.")
    return mask


def decode_mask_bytes(data: bytes, target_shape: tuple[int, int] | None = None) -> np.ndarray:
    """Decode mask PNG bytes into a uint8 binary mask (0 or 255)."""
    arr = np.frombuffer(data, dtype=np.uint8)
    mask = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
    if mask is None:
        raise RuntimeError("Failed to decode mask bytes.")
    if target_shape is not None:
        h, w = target_shape
        if mask.shape[0] != h or mask.shape[1] != w:
            mask = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
    return np.where(mask > 127, 255, 0).astype(np.uint8)


def refine_object_mask(mask: np.ndarray) -> np.ndarray:
    """Despeckle and despeckle-fill a segmentation mask before cutout extraction.

    - Drops connected components smaller than 0.25% of the mask area (detection speckle).
    - Fills interior holes smaller than 1.5% of the mask area (openwork gaps in detected
      objects), without flooding genuinely hollow objects larger than that.
    """
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    area = int(np.count_nonzero(binary))
    if area == 0:
        return binary

    # Drop tiny isolated islands (e.g. stray SAM auto-mask fragments).
    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    min_component = max(24, int(area * 0.0025))
    keep = np.zeros_like(binary)
    for idx in range(1, num_labels):
        if int(stats[idx, cv2.CC_STAT_AREA]) >= min_component:
            keep[labels == idx] = 255
    binary = keep

    # Fill significant interior holes so cutouts are not perforated.
    inv = cv2.bitwise_not(binary)
    num_inv, labels_inv, stats_inv, _ = cv2.connectedComponentsWithStats(inv, connectivity=4)
    h, w = binary.shape[:2]
    for idx in range(1, num_inv):
        cx = int(stats_inv[idx, cv2.CC_STAT_LEFT] + stats_inv[idx, cv2.CC_STAT_WIDTH] / 2)
        cy = int(stats_inv[idx, cv2.CC_STAT_TOP] + stats_inv[idx, cv2.CC_STAT_HEIGHT] / 2)
        touches_border = (
            stats_inv[idx, cv2.CC_STAT_LEFT] == 0
            or stats_inv[idx, cv2.CC_STAT_TOP] == 0
            or stats_inv[idx, cv2.CC_STAT_LEFT] + stats_inv[idx, cv2.CC_STAT_WIDTH] >= w
            or stats_inv[idx, cv2.CC_STAT_TOP] + stats_inv[idx, cv2.CC_STAT_HEIGHT] >= h
        )
        if touches_border:
            continue
        if int(stats_inv[idx, cv2.CC_STAT_AREA]) <= int(area * 0.015):
            binary[labels_inv == idx] = 255

    return binary


def detect_soft_shadow(
    image_bgr: np.ndarray,
    mask: np.ndarray,
    max_offset: int = 48,
) -> tuple[np.ndarray, np.ndarray] | None:
    """Detect a soft cast shadow adjacent to the segmented object.

    A shadow is a darker, low-saturation region attached to the object's silhouette that
    is not part of the object itself. Returns (binary_shadow_mask, soft_alpha) at full
    image size, or None when nothing shadow-like is found. The soft alpha peaks around
    62% opacity so the shadow composites naturally when the object moves.
    """
    h, w = image_bgr.shape[:2]
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    if int(np.count_nonzero(binary)) < 64 or max_offset < 4:
        return None

    border_pixels = np.concatenate(
        [image_bgr[0, :, :], image_bgr[-1, :, :], image_bgr[:, 0, :], image_bgr[:, -1, :]],
        axis=0,
    )
    bg_bgr = np.median(border_pixels, axis=0).astype(np.float32)
    bg_luma = float(0.114 * bg_bgr[0] + 0.587 * bg_bgr[1] + 0.299 * bg_bgr[2])

    luma = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    hsv = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)
    saturation = hsv[:, :, 1].astype(np.float32)

    # Shadow candidates: darker than the plate, weakly saturated, outside the object.
    candidates = ((luma < bg_luma - 18.0) & (saturation < 96)).astype(np.uint8) * 255
    candidates[binary > 0] = 0

    # Proximity seeds: only shadow pixels within `max_offset` of the object can start a
    # cast-shadow component, but once one qualifies its FULL extent attaches — a shadow
    # clipped mid-way would leave a ghost in the reconstructed background.
    reach = cv2.dilate(binary, np.ones((2 * max_offset + 1, 2 * max_offset + 1), np.uint8))
    seeds = cv2.bitwise_and(candidates, reach)
    touch_ring = cv2.dilate(binary, np.ones((61, 61), np.uint8))

    num_labels, labels, stats, _ = cv2.connectedComponentsWithStats(candidates, connectivity=8)
    keep = np.zeros((h, w), dtype=np.uint8)
    for idx in range(1, num_labels):
        area = int(stats[idx, cv2.CC_STAT_AREA])
        if area < max(120, int(0.0004 * h * w)):
            continue
        component = (labels == idx).astype(np.uint8)
        # The component must both touch the object's neighbourhood (~30px) and have at
        # least one pixel inside the object's reach; otherwise it is separate scene content.
        if (
            int(np.count_nonzero(cv2.bitwise_and(component, touch_ring))) == 0
            or int(np.count_nonzero(cv2.bitwise_and(component, reach))) == 0
        ):
            continue
        keep[labels == idx] = 255

    if int(np.count_nonzero(keep)) == 0:
        return None

    alpha = cv2.GaussianBlur((keep * 0.62 * 255).astype(np.uint8), (15, 15), 4)
    alpha = np.clip(alpha, 0, 170).astype(np.uint8)
    alpha[binary > 0] = 0
    return keep, alpha


MATTE_NOTE_COLOUR = "colour_matte"
MATTE_NOTE_GEOMETRY = "geometry_matte"


def _ellipse(size: int) -> np.ndarray:
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(1, size), max(1, size)))


def _smoothstep(values: np.ndarray, low: float, high: float) -> np.ndarray:
    t = np.clip((values - low) / max(1e-6, high - low), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _nearest_core_colour(work: np.ndarray, core: np.ndarray) -> np.ndarray:
    """Return the colour of the nearest solid-core pixel for every pixel in `work`."""
    if int(np.count_nonzero(core)) == 0:
        mean = work.reshape(-1, work.shape[2]).astype(np.float32).mean(axis=0)
        return np.broadcast_to(mean, work.shape).astype(np.float32).copy()

    inv = np.where(core > 0, 0, 1).astype(np.uint8)
    _, labels = cv2.distanceTransformWithLabels(
        inv, cv2.DIST_L2, 5, labelType=cv2.DIST_LABEL_PIXEL
    )
    flat_labels = labels.ravel()
    core_positions = np.flatnonzero(inv.ravel() == 0)
    labels_at_core = flat_labels[core_positions]
    order = np.argsort(labels_at_core, kind="stable")
    sorted_labels = labels_at_core[order]

    # The label ids must be a permutation of 1..N for the lookup table to be valid.
    if len(sorted_labels) and np.array_equal(sorted_labels, np.arange(1, len(sorted_labels) + 1)):
        lookup = core_positions[order]
        flat_work = work.reshape(-1, work.shape[2]).astype(np.float32)
        nearest = flat_work[lookup[np.clip(flat_labels - 1, 0, len(lookup) - 1)]]
        return nearest.reshape(work.shape)

    mean = work[core > 0].astype(np.float32).mean(axis=0)
    out = np.empty(work.shape, dtype=np.float32)
    out[:] = mean
    return out


def _geometry_alpha(binary: np.ndarray) -> np.ndarray:
    """Fallback matte: the requested region with a 2px feathered edge."""
    core = cv2.erode(binary, _ellipse(3), iterations=1)
    soft = cv2.GaussianBlur(binary, (5, 5), 1.1).astype(np.float32) / 255.0
    return np.where(core > 0, 1.0, soft).astype(np.float32)


def _despeckle_matte(matte: np.ndarray) -> np.ndarray:
    """Drop tiny matte islands that no object part could produce."""
    binary = np.where(matte >= 96, 255, 0).astype(np.uint8)
    area = int(np.count_nonzero(binary))
    if area == 0:
        return matte
    num, labels, stats, _ = cv2.connectedComponentsWithStats(binary, connectivity=8)
    min_area = max(12, int(0.0004 * area))
    for idx in range(1, num):
        if int(stats[idx, cv2.CC_STAT_AREA]) < min_area:
            matte[labels == idx] = 0
    return matte


def build_object_matte(
    image_bgr: np.ndarray,
    mask: np.ndarray,
    extra_alpha: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, str]:
    """Cut the object out of its background with a pixel-accurate alpha matte.

    A requested grab region is often larger than the object (a box, a lasso or a grown
    region). Painting that whole region opaque also grabs a patch of the background.
    This function estimates the local background colour around the region, then keeps
    only the pixels whose colour differs from that background:

    - background-coloured pixels inside the region become fully transparent,
    - the object keeps alpha 255,
    - mixed edge pixels get a partial alpha,
    - edge colours are unmixed so no background halo stays in the cutout.

    Returns `(alpha uint8 full size, decontaminated BGR image, note)`. When the object
    and the background share one colour the matte is not trustworthy, so the original
    region geometry is returned instead and the note says so.
    """
    h, w = image_bgr.shape[:2]
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    alpha = np.zeros((h, w), dtype=np.uint8)
    colour = image_bgr.copy()
    if int(np.count_nonzero(binary)) < 25:
        if extra_alpha is not None:
            alpha = np.maximum(alpha, extra_alpha).astype(np.uint8)
        return alpha, colour, MATTE_NOTE_GEOMETRY

    xs = np.flatnonzero(binary.any(axis=0))
    ys = np.flatnonzero(binary.any(axis=1))
    pad = max(6, int(0.02 * max(h, w)))
    x0 = max(0, int(xs[0]) - pad)
    x1 = min(w, int(xs[-1]) + 1 + pad)
    y0 = max(0, int(ys[0]) - pad)
    y1 = min(h, int(ys[-1]) + 1 + pad)
    roi = image_bgr[y0:y1, x0:x1]
    roi_mask = binary[y0:y1, x0:x1]

    # Work on a bounded copy: precision stays sub-pixel, the cost stays predictable.
    scale = min(1.0, 768.0 / max(roi.shape[:2]))
    if scale < 1.0:
        size = (max(1, int(round(roi.shape[1] * scale))), max(1, int(round(roi.shape[0] * scale))))
        work = cv2.resize(roi, size, interpolation=cv2.INTER_AREA)
        work_mask = cv2.resize(roi_mask, size, interpolation=cv2.INTER_NEAREST)
    else:
        work = roi
        work_mask = roi_mask

    core = cv2.erode(work_mask, _ellipse(7), iterations=1)
    if int(np.count_nonzero(core)) < 25:
        core = work_mask

    # Local background: the region filled in from the colours that surround it. The
    # fill runs on a small copy so a large hole (hundreds of pixels) is bridged by the
    # real backdrop instead of smearing the object colour inward.
    hole = cv2.dilate(work_mask, _ellipse(5), iterations=1)
    plate_scale = min(1.0, 192.0 / max(work.shape[:2]))
    if plate_scale < 1.0:
        small_size = (
            max(1, int(round(work.shape[1] * plate_scale))),
            max(1, int(round(work.shape[0] * plate_scale))),
        )
        small_work = cv2.resize(work, small_size, interpolation=cv2.INTER_AREA)
        small_hole = cv2.resize(hole, small_size, interpolation=cv2.INTER_NEAREST)
        small_plate = cv2.inpaint(small_work, small_hole, 5, cv2.INPAINT_TELEA)
        plate = cv2.resize(small_plate, (work.shape[1], work.shape[0]), interpolation=cv2.INTER_LINEAR)
    else:
        plate = cv2.inpaint(work, hole, 7, cv2.INPAINT_TELEA)
    foreground = _nearest_core_colour(work, core)

    lab_image = cv2.cvtColor(work, cv2.COLOR_BGR2LAB).astype(np.float32)
    lab_plate = cv2.cvtColor(plate, cv2.COLOR_BGR2LAB).astype(np.float32)
    lab_fg = cv2.cvtColor(np.clip(foreground, 0, 255).astype(np.uint8), cv2.COLOR_BGR2LAB).astype(np.float32)
    d_plate = np.linalg.norm(lab_image - lab_plate, axis=2)
    d_fg = np.linalg.norm(lab_image - lab_fg, axis=2)

    # Share of the pixel colour that does not belong to the local background.
    ratio = d_plate / (d_plate + d_fg + 1e-3)
    # Hard suppression of background-coloured pixels, including soft cast shadows.
    gate = _smoothstep(d_plate, 9.0, 24.0)
    soft = np.clip(ratio * gate, 0.0, 1.0)

    limit = cv2.dilate(work_mask, np.ones((3, 3), np.uint8), iterations=1)
    soft[limit == 0] = 0.0
    # A faint residual alpha reads as a grey smudge, so drop what cannot be seen.
    soft[soft < 0.08] = 0.0

    confident = int(np.count_nonzero(soft > 0.35))
    if confident < max(25, int(0.01 * np.count_nonzero(work_mask))):
        # The object colour matches the background colour: keep the requested region.
        soft = _geometry_alpha(work_mask)
        note = MATTE_NOTE_GEOMETRY
    else:
        note = MATTE_NOTE_COLOUR

    matte = np.clip(soft * 255.0, 0, 255).astype(np.uint8)
    matte[limit == 0] = 0
    matte = _despeckle_matte(matte)

    roi_size = (roi.shape[1], roi.shape[0])
    alpha_roi = cv2.resize(matte, roi_size, interpolation=cv2.INTER_LINEAR)
    plate_full = cv2.resize(plate, roi_size, interpolation=cv2.INTER_LINEAR).astype(np.float32)
    if note == MATTE_NOTE_COLOUR:
        # Unmix the background out of edge colours at full resolution so the cutout
        # has no fringe. Solid interior pixels keep the original sharp pixels: they
        # must not come from the reduced work copy.
        a_full = alpha_roi.astype(np.float32) / 255.0
        roi_f = roi.astype(np.float32)
        unmixed = (roi_f - (1.0 - a_full[:, :, None]) * plate_full) / np.clip(a_full[:, :, None], 0.12, 1.0)
        edge_full = np.clip(unmixed, 0, 255).astype(np.uint8)
        colour_roi = np.where(
            ((alpha_roi > 0) & (alpha_roi < 250))[:, :, None], edge_full, roi
        )
    else:
        colour_roi = roi
    alpha[y0:y1, x0:x1] = alpha_roi
    colour[y0:y1, x0:x1] = colour_roi

    if extra_alpha is not None:
        alpha = np.maximum(alpha, extra_alpha).astype(np.uint8)
    return alpha, colour, note


def defringe_cutout_edges(rgba: np.ndarray) -> np.ndarray:
    """Clean the 1-pixel background halo a matte leaves on a cutout edge.

    Two passes, both inside the existing alpha:
    1. Semi-transparent edge pixels take the colour of the nearest solid object
       pixel, so no background tint is baked into the soft edge.
    2. Alpha is shaved by one pixel and feathered, and can never grow outside the
       original alpha, so no new pixels appear.
    """
    if rgba.ndim != 3 or rgba.shape[2] != 4:
        return rgba
    alpha = rgba[:, :, 3].astype(np.uint8)
    if not bool(alpha.any()):
        return rgba
    bgr = rgba[:, :, :3].astype(np.uint8)

    core = np.where(alpha >= 200, 255, 0).astype(np.uint8)
    if int(np.count_nonzero(core)) >= 25:
        solid_colour = np.clip(_nearest_core_colour(bgr, core), 0, 255).astype(np.uint8)
        edge = (alpha > 0) & (alpha < 200)
        if bool(edge.any()):
            bgr = np.where(edge[:, :, None], solid_colour, bgr)

    eroded = cv2.erode(alpha, _ellipse(3), iterations=1)
    feathered = cv2.GaussianBlur(eroded, (0, 0), 0.7)
    cleaned = np.minimum(alpha, np.clip(feathered, 0, 255)).astype(np.uint8)
    # The feather must not leak back into the shaved ring, or the halo returns.
    cleaned[eroded == 0] = 0
    cleaned[cleaned < 4] = 0
    if int(np.count_nonzero(cleaned)) < 25:
        return rgba
    return np.dstack([bgr, cleaned])


def extract_rgba_cutout(
    image_bgr: np.ndarray,
    mask: np.ndarray,
    refine: bool = True,
    extra_alpha: np.ndarray | None = None,
    matte: bool = True,
    return_mask: bool = False,
    matte_pipeline: Callable[
        [np.ndarray, np.ndarray, np.ndarray | None], tuple[np.ndarray, np.ndarray, str]
    ]
    | None = None,
) -> tuple[bytes, BoundingBox] | tuple[bytes, BoundingBox, np.ndarray]:
    """Extract a tight RGBA PNG cutout at exact original coordinates from a binary mask.

    `matte` runs `build_object_matte`, so a region that is bigger than the object (a
    box, a lasso, a grown click region) yields a cutout of the object only: its
    background stays transparent.

    `matte_pipeline` replaces the default matte builder when supplied — it receives
    `(image_bgr, binary_mask, extra_alpha)` and must return `(alpha uint8, colour BGR,
    note)`. The research integration uses it to run the adaptive-trimap guided-filter
    refinement (app.services.matting) without changing this function's contract.

    `extra_alpha` is a full-size soft-alpha plane (e.g. an attached cast shadow) composited
    into the cutout so the exported layer keeps shadows with soft edges.

    With `return_mask` the tight alpha mask (full image size) is returned as a third item;
    use it for background reconstruction instead of the loose requested region.
    """
    h, w = image_bgr.shape[:2]
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    if refine:
        binary = refine_object_mask(binary)

    alpha_full: np.ndarray | None = None
    colour_bgr = image_bgr
    if matte:
        if matte_pipeline is not None:
            alpha_full, colour_bgr, _note = matte_pipeline(image_bgr, binary, extra_alpha)
        else:
            alpha_full, colour_bgr, _note = build_object_matte(image_bgr, binary, extra_alpha)
        support = np.where(alpha_full > 3, 255, 0).astype(np.uint8)
        if int(np.count_nonzero(support)) < 25:
            support = binary
    else:
        support = binary.copy()
        if extra_alpha is not None:
            support = cv2.bitwise_or(support, np.where(extra_alpha > 0, 255, 0).astype(np.uint8))

    ys, xs = np.where(support > 0)
    if len(xs) == 0 or len(ys) == 0:
        cx, cy = max(0, w // 4), max(0, h // 4)
        cw, ch = max(1, w // 2), max(1, h // 2)
        support[cy : cy + ch, cx : cx + cw] = 255
        ys, xs = np.where(support > 0)

    x_min = int(xs.min())
    y_min = int(ys.min())
    x_max = int(xs.max()) + 1
    y_max = int(ys.max()) + 1

    crop_bgr = colour_bgr[y_min:y_max, x_min:x_max]
    if alpha_full is not None:
        crop_alpha = alpha_full[y_min:y_max, x_min:x_max].copy()
    else:
        # Alpha = solid object mask ∪ the extra soft-alpha plane (shadow) as its own values.
        crop_alpha = binary[y_min:y_max, x_min:x_max].copy()
        if extra_alpha is not None:
            crop_alpha = np.maximum(
                crop_alpha, extra_alpha[y_min:y_max, x_min:x_max]
            ).astype(np.uint8)
        # Two-band soft edge: the solid core keeps the mask decision, a 2px outer ramp
        # gives the cutout a feathered edge instead of a binary stair-step. The shadow's
        # own soft alpha is not flattened, because only the object core is binarised.
        core = cv2.erode(
            binary[y_min:y_max, x_min:x_max], np.ones((3, 3), dtype=np.uint8), iterations=1
        )
        soft_edge = cv2.GaussianBlur(crop_alpha, (5, 5), 1.1)
        crop_alpha = np.clip(np.where(core > 0, 255, soft_edge), 0, 255).astype(np.uint8)

    bgra = cv2.cvtColor(crop_bgr, cv2.COLOR_BGR2BGRA)
    bgra[:, :, 3] = crop_alpha
    if refine:
        # Post-grab refinement: no pale fringe from the background along the edge.
        bgra = defringe_cutout_edges(bgra)

    bbox = BoundingBox(
        x=float(x_min),
        y=float(y_min),
        width=float(max(1, x_max - x_min)),
        height=float(max(1, y_max - y_min)),
    )
    png = encode_png(bgra)
    if not return_mask:
        return png, bbox

    if alpha_full is not None:
        tight_mask = np.where(alpha_full > 8, 255, 0).astype(np.uint8)
    else:
        tight_mask = support
    if int(np.count_nonzero(tight_mask)) < 25:
        tight_mask = binary
    return png, bbox, tight_mask


def polygon_to_mask(polygon: Iterable[PolygonPoint], shape: tuple[int, int]) -> np.ndarray:
    """Rasterize a polygon into a binary uint8 mask of shape (height, width)."""
    h, w = shape
    mask = np.zeros((h, w), dtype=np.uint8)
    pts = np.array([[int(round(p.x)), int(round(p.y))] for p in polygon], dtype=np.int32)
    if len(pts) >= 3:
        cv2.fillPoly(mask, [pts], 255)
    return mask


def combine_masks(masks: list[np.ndarray], shape: tuple[int, int]) -> np.ndarray:
    """Combine multiple binary masks via bitwise OR."""
    h, w = shape
    combined = np.zeros((h, w), dtype=np.uint8)
    for mask in masks:
        if mask.shape[0] != h or mask.shape[1] != w:
            resized = cv2.resize(mask, (w, h), interpolation=cv2.INTER_NEAREST)
        else:
            resized = mask
        combined = cv2.bitwise_or(combined, np.where(resized > 127, 255, 0).astype(np.uint8))
    return combined
