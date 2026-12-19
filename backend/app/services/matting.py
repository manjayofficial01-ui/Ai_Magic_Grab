"""§13 "Precision Segmentation and Alpha Matting" — pure OpenCV/NumPy refinement.

Adds a report-recommended alpha-matting stage on top of the existing matte
pipeline in :mod:`app.utils.image_ops`:

- an edge-blur estimator that classifies the mask boundary as sharp,
  ordinary or blurred,
- an adaptive trimap whose unknown band follows the local blur width, with
  thin-structure protection so narrow parts of the object are never eroded
  away by the trimap,
- a from-scratch O(N) gray-guided filter (He et al.) alpha estimator built on
  ``cv2.boxFilter`` (``cv2.ximgproc`` is not available),
- regularized foreground colour recovery ``F ≈ (I − (1−α)B)/α``,
- a :func:`refine_cutout` entry point with ``instant`` / ``balanced`` /
  ``ultra`` quality levels and a :class:`MattingReport` describing what the
  stage decided.

No new dependencies: only cv2/numpy plus the existing matte helpers.
"""

from __future__ import annotations

from dataclasses import dataclass

import cv2
import numpy as np

from app.utils.image_ops import (
    MATTE_NOTE_COLOUR,
    MATTE_NOTE_GEOMETRY,
    _ellipse,
    _smoothstep,
    build_object_matte,
)

MATTE_NOTE_REFINED = "refined_matte"

#: Blur-width estimate (px) below which the boundary counts as a sharp,
#: manufactured edge. A discrete step edge measures ~2.0 with
#: :func:`estimate_local_blur`; light anti-aliasing stays under 3.
_SHARP_BLUR_LIMIT = 3.0
#: Above this the boundary is blurred/hairy and the unknown band widens.
_BLURRED_BLUR_LIMIT = 11.0

#: The guided-filter alpha only ever *adds* softness at this weight inside the
#: unknown band; the colour matte keeps the final say wherever it is stronger.
_GF_FUSION_WEIGHT = 0.55

_ULTRA_SECOND_RADIUS = 4
_ULTRA_BLEND = 0.5


@dataclass(slots=True)
class MattingReport:
    """Diagnostics of one alpha-matting refinement run (informational)."""

    note: str
    trimap_fg_radius: int
    trimap_bg_radius: int
    unknown_fraction: float  # fraction of the image inside the unknown band
    thin_structures_kept: bool
    halo_detected: bool


def _binary(mask: np.ndarray) -> np.ndarray:
    """Normalize any mask-like array into a 0/255 uint8 plane."""
    return np.where(np.asarray(mask) > 127, 255, 0).astype(np.uint8)


def _as_gray(image: np.ndarray) -> np.ndarray:
    """Accept a gray plane or a BGR image; return a 2-D uint8 gray plane."""
    arr = np.asarray(image)
    if arr.ndim == 2:
        return arr.astype(np.uint8, copy=False)
    if arr.ndim == 3 and arr.shape[2] >= 3:
        return cv2.cvtColor(arr[:, :, :3], cv2.COLOR_BGR2GRAY)
    raise ValueError("image must be a 2-D gray plane or a BGR image")


def _box(values: np.ndarray, radius: int) -> np.ndarray:
    """Normalized box filter — one building block of the guided filter."""
    k = 2 * int(radius) + 1
    return cv2.boxFilter(
        values, ddepth=-1, ksize=(k, k), normalize=True, borderType=cv2.BORDER_REFLECT
    )


def estimate_local_blur(image_gray: np.ndarray, mask: np.ndarray) -> float:
    """Estimate the typical edge blur width in px along the mask boundary.

    For a set of boundary pixels the local intensity profile is sampled along
    the image-gradient normal with ``cv2.remap``; the profile height divided
    by its peak per-pixel slope gives the transition width (a hard step
    measures ~1-2 px, a Gaussian blur of sigma ``s`` measures ~2.3 ``s``).
    The median over the sampled pixels is returned, clamped to 1..40.

    The function is pure OpenCV/NumPy, vectorized, and never raises: on any
    unusable input it falls back to a sharp-ish default of 3.0 px.
    """
    try:
        if image_gray is None or mask is None:
            return 3.0
        gray = _as_gray(image_gray)
        binary = _binary(mask)
        h, w = gray.shape[:2]
        if binary.shape[:2] != (h, w) or int(np.count_nonzero(binary)) < 25:
            return 3.0

        # 1-px ring of mask boundary pixels.
        ring = cv2.bitwise_and(binary, cv2.bitwise_not(cv2.erode(binary, np.ones((3, 3), np.uint8))))
        ys, xs = np.nonzero(ring)
        if len(xs) == 0:
            return 3.0

        # Evenly sample at most 320 boundary pixels.
        count = len(xs)
        if count > 320:
            idx = np.linspace(0, count - 1, 320).astype(np.intp)
            ys, xs = ys[idx], xs[idx]

        # Boundary normals from the (stabilized) image gradient direction.
        smooth = cv2.GaussianBlur(gray, (5, 5), 1.5).astype(np.float32)
        gx = cv2.Sobel(smooth, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(smooth, cv2.CV_32F, 0, 1, ksize=3)
        mag = np.sqrt(gx * gx + gy * gy)
        m = mag[ys, xs]
        safe = np.maximum(m, 1e-3)
        nx = (gx[ys, xs] / safe).astype(np.float32)
        ny = (gy[ys, xs] / safe).astype(np.float32)

        # Sample ±10 px along each normal: profile of the edge transition.
        offsets = np.arange(-10, 11, dtype=np.float32)
        map_x = xs.astype(np.float32)[:, None] + offsets[None, :] * nx[:, None]
        map_y = ys.astype(np.float32)[:, None] + offsets[None, :] * ny[:, None]
        profiles = cv2.remap(
            gray.astype(np.float32),
            map_x,
            map_y,
            interpolation=cv2.INTER_LINEAR,
            borderMode=cv2.BORDER_REPLICATE,
        )

        height = profiles.max(axis=1) - profiles.min(axis=1)
        slope = np.abs(np.diff(profiles, axis=1)).max(axis=1)
        valid = (height > 12.0) & (slope > 1e-3)
        if int(np.count_nonzero(valid)) < 8:
            return 3.0
        width = height[valid] / slope[valid]
        estimate = float(np.median(width))
        if not np.isfinite(estimate):
            return 3.0
        return float(min(40.0, max(1.0, estimate)))
    except Exception:
        return 3.0


def _trimap_radii(blur: float) -> tuple[int, int]:
    """Map a blur-width estimate to (erode radius r1, dilate radius r2).

    sharp manufactured edges -> 2-5 px, ordinary subject -> 5-12 px,
    blurred/hairy -> 12-40 px.
    """
    blur = float(min(40.0, max(1.0, blur)))
    if blur < _SHARP_BLUR_LIMIT:
        r2 = 3.0
    elif blur < _BLURRED_BLUR_LIMIT:
        r2 = 5.0 + (blur - _SHARP_BLUR_LIMIT) * (10.0 - 5.0) / (
            _BLURRED_BLUR_LIMIT - _SHARP_BLUR_LIMIT
        )
    else:
        r2 = 12.0 + min(28.0, (blur - _BLURRED_BLUR_LIMIT) * 1.4)
    r2 = int(round(min(40.0, max(2.0, r2))))
    r1 = int(max(2, r2 - 3))
    return r1, r2


def build_adaptive_trimap(mask: np.ndarray, image_bgr: np.ndarray | None = None) -> np.ndarray:
    """Build a trimap: 255 known fg / 0 known bg / 128 unknown band (uint8).

    Known FG = Erode(M, r1); Known BG = 1 - Dilate(M, r2); Unknown =
    Dilate(M, r2) - Erode(M, r1). When ``image_bgr`` is supplied the radii
    adapt to the local blur width (:func:`estimate_local_blur`).

    Thin-structure protection: any connected component whose max
    distance-transform value (half its thickness) is <= r1 gets its own,
    smaller erosion radius so it is never completely eroded away.
    """
    binary = _binary(mask)
    h, w = binary.shape[:2]
    trimap = np.zeros((h, w), dtype=np.uint8)
    if int(np.count_nonzero(binary)) == 0:
        return trimap

    blur = 3.0
    if image_bgr is not None:
        try:
            blur = estimate_local_blur(_as_gray(image_bgr), binary)
        except Exception:
            blur = 3.0
    r1, r2 = _trimap_radii(blur)

    dilated = cv2.dilate(binary, _ellipse(2 * r2 + 1), iterations=1)

    # Per-component erosion so thin parts are not wiped out by a global radius.
    num_labels, labels = cv2.connectedComponents(binary, connectivity=8)
    dist = cv2.distanceTransform(binary, cv2.DIST_L2, 5)
    known_fg = np.zeros((h, w), dtype=np.uint8)
    for idx in range(1, num_labels):
        comp = (labels == idx).astype(np.uint8) * 255
        comp_dist = dist[labels == idx]
        max_dist = float(comp_dist.max()) if comp_dist.size else 0.0
        radius = r1
        if max_dist <= r1:
            # Thin structure: shrink r1 so it is never fully eroded.
            radius = max(0, int(max_dist) - 1)
        core = comp if radius <= 0 else cv2.erode(comp, _ellipse(2 * radius + 1), iterations=1)
        if int(np.count_nonzero(core)) == 0:
            core = comp
        known_fg[comp > 0] = core[comp > 0]

    trimap[cv2.bitwise_and(dilated, cv2.bitwise_not(known_fg)) > 0] = 128
    trimap[known_fg > 0] = 255
    return trimap


def guided_filter_alpha(
    image_bgr: np.ndarray,
    trimap: np.ndarray,
    radius: int = 8,
    eps: float = 1e-3,
) -> np.ndarray:
    """Fast self-guided (gray-guided) filter alpha estimation.

    Standard O(N) guided filter (He et al.) implemented from scratch with
    ``cv2.boxFilter``; the gray image guides the trimap so the alpha follows
    image edges instead of the trimap's blocky band. Returns float32 alpha in
    [0, 1] at full size, hard-constrained to 1 where the trimap is 255 and 0
    where it is 0 (smooth response only inside the unknown band).
    """
    gray = cv2.cvtColor(np.asarray(image_bgr)[:, :, :3], cv2.COLOR_BGR2GRAY)
    guide = gray.astype(np.float32) / 255.0
    prior = np.asarray(trimap).astype(np.float32) / 255.0

    mean_i = _box(guide, radius)
    mean_p = _box(prior, radius)
    cov_ip = _box(guide * prior, radius) - mean_i * mean_p
    var_i = _box(guide * guide, radius) - mean_i * mean_i

    a = cov_ip / np.maximum(var_i + float(eps), 1e-8)
    b = mean_p - a * mean_i
    q = _box(a, radius) * guide + _box(b, radius)

    alpha = np.clip(q, 0.0, 1.0).astype(np.float32)
    tri = np.asarray(trimap)
    alpha[tri >= 255] = 1.0
    alpha[tri == 0] = 0.0
    return alpha


def _estimate_background(image_bgr: np.ndarray, support: np.ndarray) -> np.ndarray:
    """Estimate the backdrop by inpainting the dilated support on a small copy."""
    h, w = image_bgr.shape[:2]
    hole = cv2.dilate(support, _ellipse(5), iterations=1)
    scale = min(1.0, 256.0 / max(h, w))
    if scale < 1.0:
        size = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
        small = cv2.resize(image_bgr, size, interpolation=cv2.INTER_AREA)
        small_hole = cv2.resize(hole, size, interpolation=cv2.INTER_NEAREST)
        small_hole[small_hole > 0] = 255
        plate = cv2.inpaint(small, small_hole, 5, cv2.INPAINT_TELEA)
        return cv2.resize(plate, (w, h), interpolation=cv2.INTER_LINEAR)
    return cv2.inpaint(image_bgr, hole, 5, cv2.INPAINT_TELEA)


def recover_foreground_color(
    image_bgr: np.ndarray,
    alpha01: np.ndarray,
    background_bgr: np.ndarray | None = None,
) -> np.ndarray:
    """Regularized foreground colour recovery ``F ≈ (I − (1−α)B)/α``.

    Applied only where 0.02 < α < 0.98; α==0 or α==1 pixels keep the original
    colour. Without ``background_bgr`` the backdrop is estimated by TELEA
    inpainting of the dilated alpha support on a downscaled copy (fast).
    Division uses max(α, 0.12) for stability; result is clamped 0..255 and
    returned as BGR uint8.
    """
    image = np.asarray(image_bgr)[:, :, :3]
    alpha = np.clip(np.asarray(alpha01, dtype=np.float32), 0.0, 1.0)
    if background_bgr is None:
        support = np.where(alpha > 0.02, 255, 0).astype(np.uint8)
        background = _estimate_background(image, support)
    else:
        background = np.asarray(background_bgr)[:, :, :3].astype(np.float32)

    soft = (alpha > 0.02) & (alpha < 0.98)
    denom = np.maximum(alpha, 0.12)[:, :, None]
    recovered = (image.astype(np.float32) - (1.0 - alpha)[:, :, None] * background) / denom
    out = image.copy()
    out[soft] = np.clip(recovered[soft], 0, 255).astype(np.uint8)
    return out


def _geometry_alpha_full(binary: np.ndarray) -> np.ndarray:
    """Cheap feathered fallback matte: solid core + 2px feather."""
    core = cv2.erode(binary, _ellipse(3), iterations=1)
    if int(np.count_nonzero(core)) == 0:
        core = binary
    feather = cv2.GaussianBlur(binary, (5, 5), 1.0)
    alpha = np.where(core > 0, 255.0, feather.astype(np.float32))
    alpha[alpha < 10.0] = 0.0
    alpha[alpha > 245.0] = 255.0
    return alpha


def _instant_alpha(binary: np.ndarray) -> np.ndarray:
    """Quality 'instant': erode core solid + a deterministic 2px feather."""
    core = cv2.erode(binary, _ellipse(3), iterations=1)
    if int(np.count_nonzero(core)) == 0:
        core = binary
    alpha = np.zeros(binary.shape, dtype=np.float32)
    alpha[core > 0] = 255.0
    ring1 = cv2.dilate(core, np.ones((3, 3), np.uint8), iterations=1)
    ring2 = cv2.dilate(core, np.ones((5, 5), np.uint8), iterations=1)
    alpha[ring1 > 0] = np.where(alpha[ring1 > 0] > 0, alpha[ring1 > 0], 170.0)
    alpha[ring2 > 0] = np.where(alpha[ring2 > 0] > 0, alpha[ring2 > 0], 85.0)
    return alpha


def _nearest_core_colors(colour: np.ndarray, core: np.ndarray) -> np.ndarray:
    """Colour of the nearest solid-core pixel for every pixel of `colour`."""
    from app.utils.image_ops import _nearest_core_colour

    return _nearest_core_colour(np.asarray(colour)[:, :, :3], core)


def _detect_halo(alpha_u8: np.ndarray, colour: np.ndarray) -> bool:
    """True when soft-edge colours stray far from the nearest solid-core colour."""
    try:
        soft = (alpha_u8 > 8) & (alpha_u8 < 248)
        soft_count = int(np.count_nonzero(soft))
        if soft_count == 0:
            return False
        core = np.where(alpha_u8 >= 248, 255, 0).astype(np.uint8)
        if int(np.count_nonzero(core)) < 25:
            return False
        bgr = np.asarray(colour)[:, :, :3]
        nearest = _nearest_core_colors(bgr, core).astype(np.float32)
        diff = bgr.astype(np.float32) - nearest
        distance = np.linalg.norm(diff, axis=2)
        far = int(np.count_nonzero((distance > 60.0) & soft))
        return (far / soft_count) >= 0.02
    except Exception:
        return False


def refine_cutout(
    image_bgr: np.ndarray,
    mask: np.ndarray,
    *,
    quality: str = "balanced",
) -> tuple[np.ndarray, np.ndarray, str, MattingReport]:
    """Main entry: refined alpha matting on top of the existing matte pipeline.

    ``mask``: binary uint8 (0/255) full size; ``image_bgr``: BGR uint8 full
    size. Returns ``(alpha uint8 0..255, colour BGR uint8 decontaminated,
    note, MattingReport)``.

    - ``instant``: cheap geometry feather (solid core + 2px feather), no
      guided filter and no colour matte.
    - ``balanced``: fuses the colour matte (:func:`build_object_matte`) with
      the guided-filter alpha from the adaptive trimap; inside the unknown
      band ``final = max(colour_alpha, 0.55 * gf_alpha)``, the colour matte
      wins elsewhere. ``note`` is :data:`MATTE_NOTE_REFINED` when refinement
      changed more than 1% of the mask-boundary pixels, else the matte's note.
    - ``ultra``: balanced plus foreground colour recovery on the soft-edge
      pixels and a second guided pass (radius 4) blended 50/50 into the
      unknown band.

    Hard invariants (checked by the tests): alpha support stays inside
    ``dilate(mask, 3px)``; alpha is solid (>250) inside ``erode(mask, 3)``;
    the result is never empty for a mask with >= 25 px; degenerate masks take
    the geometry path and never raise.
    """
    image = np.asarray(image_bgr)[:, :, :3]
    binary = _binary(mask)
    h, w = image.shape[:2]
    if binary.shape[:2] != (h, w):
        raise ValueError("mask and image must have the same height/width")

    dil3 = cv2.dilate(binary, _ellipse(7), iterations=1)
    er3 = cv2.erode(binary, np.ones((3, 3), np.uint8), iterations=1)
    has_object = int(np.count_nonzero(binary)) >= 25

    blur = estimate_local_blur(image, binary) if has_object else 3.0
    r1, r2 = _trimap_radii(blur)

    report_unknown = 0.0
    thin_kept = False

    def _finish(
        alpha_f: np.ndarray, colour: np.ndarray, note: str, *, report: bool
    ) -> tuple[np.ndarray, np.ndarray, str, MattingReport]:
        alpha_f = np.clip(alpha_f, 0.0, 1.0)
        alpha_f[dil3 == 0] = 0.0
        alpha_f[er3 > 0] = 1.0
        alpha_u8 = np.clip(alpha_f * 255.0 + 0.5, 0, 255).astype(np.uint8)
        if int(np.count_nonzero(alpha_u8)) < 25:
            # Never empty when the mask has enough pixels: geometry fallback.
            alpha_u8 = np.clip(_instant_alpha(binary), 0, 255).astype(np.uint8)
            colour = image.copy()
        if report:
            halo = _detect_halo(alpha_u8, colour)
        else:
            halo = False
        return alpha_u8, colour, note, MattingReport(
            note=note,
            trimap_fg_radius=r1,
            trimap_bg_radius=r2,
            unknown_fraction=report_unknown,
            thin_structures_kept=thin_kept,
            halo_detected=halo,
        )

    if quality == "instant" or not has_object:
        if has_object:
            trimap = build_adaptive_trimap(binary, image)
            report_unknown = float(np.count_nonzero(trimap == 128)) / float(h * w)
        alpha_f = _instant_alpha(binary) if has_object else _instant_alpha(binary)
        return _finish(alpha_f, image.copy(), MATTE_NOTE_GEOMETRY, report=False)

    if quality not in ("balanced", "ultra"):
        raise ValueError("quality must be 'instant', 'balanced' or 'ultra'")

    trimap = build_adaptive_trimap(binary, image)
    report_unknown = float(np.count_nonzero(trimap == 128)) / float(h * w)

    matte_alpha, matte_colour, matte_note = build_object_matte(image, binary)
    gf = guided_filter_alpha(image, trimap, radius=8, eps=1e-3)

    unknown = trimap == 128
    alpha_f = matte_alpha.astype(np.float32) / 255.0
    fused_band = np.maximum(alpha_f, _GF_FUSION_WEIGHT * gf)
    alpha_f[unknown] = fused_band[unknown]

    # Thin-structure bookkeeping: did every protected component survive?
    num_labels, labels = cv2.connectedComponents(binary, connectivity=8)
    dist = cv2.distanceTransform(binary, cv2.DIST_L2, 5)
    thin_kept = True
    protected_any = False
    for idx in range(1, num_labels):
        comp = labels == idx
        comp_dist = dist[comp]
        max_dist = float(comp_dist.max()) if comp_dist.size else 0.0
        if max_dist <= r1:
            protected_any = True
            survived = int(np.count_nonzero((alpha_f > 8.0 / 255.0) & comp))
            if survived < 0.6 * int(np.count_nonzero(comp)):
                thin_kept = False
    if not protected_any:
        thin_kept = False

    if quality == "ultra":
        gf2 = guided_filter_alpha(image, trimap, radius=_ULTRA_SECOND_RADIUS, eps=1e-3)
        band = trimap == 128
        alpha_f[band] = (1.0 - _ULTRA_BLEND) * alpha_f[band] + _ULTRA_BLEND * gf2[band]

    if blur < _SHARP_BLUR_LIMIT:
        # Sharp manufactured edge: the alpha must be near-binary.
        alpha_f = np.where(alpha_f >= 0.5, 1.0, 0.0)

    alpha_u8, colour, note, rep = _finish(alpha_f, matte_colour, matte_note, report=True)

    if quality == "ultra":
        colour = recover_foreground_color(image, alpha_u8.astype(np.float32) / 255.0)
        rep.halo_detected = _detect_halo(alpha_u8, colour)

    # Refinement changed >1% of the mask-boundary pixels -> refined note.
    boundary = cv2.bitwise_and(dil3, cv2.bitwise_not(er3))
    band_count = int(np.count_nonzero(boundary))
    changed = int(np.count_nonzero(np.abs(alpha_u8.astype(np.int16) - matte_alpha.astype(np.int16)) > 8))
    if band_count > 0 and (changed / band_count) > 0.01 and note == MATTE_NOTE_COLOUR:
        note = MATTE_NOTE_REFINED
        rep.note = note

    return alpha_u8, colour, note, rep
