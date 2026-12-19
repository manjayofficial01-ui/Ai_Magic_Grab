"""Synthetic shadow generation and reversible lighting harmonization.

Report blueprint §16 ("Lighting, Shadows and Realistic Compositing") needs two
things the pipeline historically lacked: the generative side of shadows — the
existing ``app.utils.image_ops.detect_soft_shadow`` can only CARRY a shadow
that was already in the photo — and a reversible tone match between a cutout
and its new background. Conventions follow image_ops: full-size masks, uint8,
BGR images, alpha planes in [0, 255]. Everything here is numpy + OpenCV
heuristics — honest local estimates, not measured 3D lighting — and every
function degrades gracefully (falls back or skips) instead of raising.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Literal

import cv2
import numpy as np

__all__ = [
    "ShadowParams",
    "ShadowResult",
    "estimate_light_direction",
    "detect_support_surface",
    "synthesize_shadow",
    "harmonize_lighting",
]

# Contact shadows squash the silhouette toward the support line (§16.3).
CONTACT_SQUASH = 0.45
# Peak opacity of a full-strength shadow, before the strength multiplier (§16.4).
SHADOW_PEAK_ALPHA = 0.55
DEFAULT_STRENGTH = 0.8
# Evidence windows for the shadow scan, mirroring detect_soft_shadow.
_SHADOW_LUMA_MARGIN = 18.0
_SHADOW_SATURATION_MAX = 96.0
# A flattened bottom profile must hold for at least this share of the object's
# columns before it counts as a support line.
_SUPPORT_FLAT_SHARE = 0.60


@dataclass(slots=True)
class ShadowParams:
    """Choices behind one synthesized shadow; the editor can adjust every one."""

    direction_deg: float  # shadow offset direction in image coords (x right, y down); 0° = right, 90° = down
    softness_px: float
    strength: float  # 0..1 peak opacity multiplier
    support_y: float | None  # y of the support line under the object; None = free-floating
    source: Literal["synthetic_contact", "estimated_cast"]


@dataclass(slots=True)
class ShadowResult:
    """Full-size BGRA shadow layer: black BGR pixels, alpha only where the shadow is."""

    rgba: np.ndarray
    params: ShadowParams
    note: str


def _clamp(value: float, low: float, high: float) -> float:
    return max(low, min(high, value))


def _binary(mask: np.ndarray) -> np.ndarray:
    return np.where(np.asarray(mask) > 127, 255, 0).astype(np.uint8)


def _ellipse(size: int) -> np.ndarray:
    side = max(1, int(size)) | 1  # keep the kernel odd
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (side, side))


def _mask_bbox(binary: np.ndarray) -> tuple[int, int, int, int] | None:
    ys, xs = np.nonzero(binary)
    if ys.size == 0:
        return None
    return int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1


def _border_background_luma(image_bgr: np.ndarray) -> float:
    """Plate luminance from the image border, exactly as detect_soft_shadow does."""
    border = np.concatenate(
        [image_bgr[0, :, :], image_bgr[-1, :, :], image_bgr[:, 0, :], image_bgr[:, -1, :]],
        axis=0,
    )
    bgr = np.median(border, axis=0).astype(np.float32)
    return float(0.114 * bgr[0] + 0.587 * bgr[1] + 0.299 * bgr[2])


def _shadow_candidate(
    image_bgr: np.ndarray,
    binary: np.ndarray,
    max_offset: int = 48,
) -> tuple[int, float, float, float] | None:
    """Simplified detect_soft_shadow scan.

    Returns (area, cx, cy, contrast01) of the strongest darker, low-saturation
    component adjacent to the object, or None when nothing shadow-like exists.
    """
    h, w = image_bgr.shape[:2]
    if int(np.count_nonzero(binary)) < 64:
        return None
    bg_luma = _border_background_luma(image_bgr)
    luma = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
    saturation = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2HSV)[:, :, 1].astype(np.float32)
    candidates = (
        (luma < bg_luma - _SHADOW_LUMA_MARGIN) & (saturation < _SHADOW_SATURATION_MAX)
    ).astype(np.uint8) * 255
    candidates[binary > 0] = 0

    reach = cv2.dilate(binary, np.ones((2 * max_offset + 1, 2 * max_offset + 1), np.uint8))
    touch_ring = cv2.dilate(binary, np.ones((31, 31), np.uint8))
    num_labels, labels, stats, centroids = cv2.connectedComponentsWithStats(candidates, connectivity=8)
    obj_area = float(max(1, int(np.count_nonzero(binary))))

    best: tuple[int, float, float, float] | None = None
    for idx in range(1, num_labels):
        area = int(stats[idx, cv2.CC_STAT_AREA])
        if area < max(120, int(0.0004 * h * w)):
            continue
        component = (labels == idx).astype(np.uint8)
        if int(np.count_nonzero(cv2.bitwise_and(component, touch_ring))) == 0:
            continue
        if int(np.count_nonzero(cv2.bitwise_and(component, reach))) == 0:
            continue
        if best is not None and area <= best[0]:
            continue
        contrast = _clamp((bg_luma - float(luma[component > 0].mean())) / 60.0, 0.0, 1.0)
        best = (area, float(centroids[idx][0]), float(centroids[idx][1]), contrast)
    return best


def estimate_light_direction(image_bgr: np.ndarray, mask: np.ndarray) -> tuple[float, float]:
    """Return (direction_deg, confidence 0..1) of the shadow offset direction.

    Evidence order:
    1. Existing darker low-saturation regions adjacent to the object (a simplified
       detect_soft_shadow-style candidate scan): their centroid relative to the
       object centroid gives the shadow direction.
    2. Fallback: global luminance gradient of the ring around the object
       (brighter side = light side, so the shadow points away from it).
    3. Last resort: (90.0, 0.0) straight down with zero confidence.

    Directions use image coordinates (x right, y down): 0° casts right, 90° down.
    Never raises.
    """
    try:
        binary = _binary(mask)
        h, w = image_bgr.shape[:2]
        if binary.shape != (h, w):
            return (90.0, 0.0)

        candidate = _shadow_candidate(image_bgr, binary)
        if candidate is not None:
            area, cx, cy, contrast = candidate
            ys, xs = np.nonzero(binary)
            dx, dy = cx - float(xs.mean()), cy - float(ys.mean())
            if math.hypot(dx, dy) >= 2.0:
                area_ratio = _clamp(float(area) / max(1.0, float(np.count_nonzero(binary))), 0.0, 1.0)
                confidence = _clamp(0.35 + 0.35 * area_ratio + 0.25 * contrast, 0.0, 0.92)
                return (float(math.degrees(math.atan2(dy, dx))), float(confidence))

        # Fallback: how much brighter is one side of the ring around the object?
        ring = cv2.dilate(binary, np.ones((25, 25), np.uint8))
        ring = cv2.subtract(ring, cv2.dilate(binary, np.ones((9, 9), np.uint8)))
        ring[binary > 0] = 0
        ys, xs = np.nonzero(ring)
        if ys.size >= 16:
            luma = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY).astype(np.float32)
            vals = luma[ys, xs]
            cx, cy = float(xs.mean()), float(ys.mean())
            overall = float(vals.mean())
            left = float(vals[xs < cx].mean()) if bool((xs < cx).any()) else overall
            right = float(vals[xs >= cx].mean()) if bool((xs >= cx).any()) else overall
            top = float(vals[ys < cy].mean()) if bool((ys < cy).any()) else overall
            bottom = float(vals[ys >= cy].mean()) if bool((ys >= cy).any()) else overall
            dx_lum, dy_lum = right - left, bottom - top
            if math.hypot(dx_lum, dy_lum) >= 1.5:
                # Brighter side = light side, so the shadow points the other way.
                angle = math.degrees(math.atan2(-dy_lum, -dx_lum))
                confidence = _clamp(0.4 * math.hypot(dx_lum, dy_lum) / 30.0, 0.0, 0.45)
                return (float(angle), float(confidence))
    except Exception:  # noqa: BLE001 — light estimation must never break a grab
        return (90.0, 0.0)
    return (90.0, 0.0)


def detect_support_surface(image_bgr: np.ndarray, mask: np.ndarray) -> float | None:
    """y coordinate (float, image coords) of the support line under the object.

    The mask's bottom profile is flattened (robust mode of the lowest mask row
    over >=60% of the object's columns) and confirmed with a horizontal image
    edge near that y (Canny + Hough, horizontal lines, object outline excluded).
    Returns None when the object clearly floats: no horizontal edge within
    ~15% of the image height below the object bottom. Never raises.
    """
    try:
        binary = _binary(mask)
        h, w = binary.shape[:2]
        if image_bgr.shape[:2] != (h, w) or min(h, w) < 24 or int(np.count_nonzero(binary)) < 64:
            return None
        cols = np.flatnonzero(binary.any(axis=0))
        if cols.size < 8:
            return None
        # Lowest mask row per column = bottom profile of the silhouette.
        flipped = binary[::-1, :] > 0
        bottoms = (h - 1 - np.argmax(flipped, axis=0)).astype(np.int32)[cols]
        values, counts = np.unique(bottoms, return_counts=True)
        mode_idx = int(np.argmax(counts))
        mode_y = int(values[mode_idx])
        if float(counts[mode_idx]) / float(cols.size) < _SUPPORT_FLAT_SHARE:
            return None
        obj_bottom = int(bottoms.max())

        # Confirm with a horizontal scene edge near the flattened profile,
        # ignoring the object's own outline (erased under the dilated mask).
        gray = cv2.GaussianBlur(cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY), (5, 5), 1.2)
        edges = cv2.Canny(gray, 40, 120)
        edges[cv2.dilate(binary, _ellipse(13)) > 0] = 0
        lines = cv2.HoughLinesP(
            edges,
            rho=1,
            theta=math.pi / 180.0,
            threshold=max(30, int(0.25 * cols.size)),
            minLineLength=max(24, int(0.35 * cols.size)),
            maxLineGap=3,
        )
        tolerance = max(8.0, 0.05 * h)
        confirmed = False
        if lines is not None:
            # OpenCV builds differ: HoughLinesP yields (N,1,4) or (N,4).
            for x1, y1, x2, y2 in np.asarray(lines).reshape(-1, 4).tolist():
                if abs(int(y1) - int(y2)) > 2:
                    continue  # not horizontal
                line_y = 0.5 * (float(y1) + float(y2))
                if abs(line_y - float(mode_y)) <= tolerance and line_y <= obj_bottom + 0.15 * h + tolerance:
                    confirmed = True
                    break
        if not confirmed:
            return None
        return float(mode_y)
    except Exception:  # noqa: BLE001 — support detection must never break a grab
        return None


def _empty_shadow_result(h: int, w: int, strength: float, reason: str) -> ShadowResult:
    h = max(1, int(h))
    w = max(1, int(w))
    rgba = np.zeros((h, w, 4), np.uint8)
    params = ShadowParams(
        direction_deg=90.0,
        softness_px=2.0,
        strength=float(strength),
        support_y=None,
        source="estimated_cast",
    )
    return ShadowResult(rgba=rgba, params=params, note=f"Synthetic shadow skipped: {reason}.")


def synthesize_shadow(
    image_bgr: np.ndarray,
    object_mask: np.ndarray,
    *,
    direction_deg: float | None = None,
    softness_px: float | None = None,
    strength: float | None = None,
) -> ShadowResult:
    """Contact + cast shadow approximation (report §16.3/§16.4).

    Pipeline: estimate light direction & support when params are None → squash
    the silhouette vertically (contact shadow: ~0.45x height toward the support
    line) → offset along direction_deg proportional to (support_y − object
    bottom) when supported, else a small fixed offset → distance-dependent
    Gaussian blur (softness_px default clamp(0.06*max object dimension, 2, 40))
    → alpha peak ≈ 0.55*strength (strength default 0.8) → ZERO alpha inside the
    object's own eroded silhouette → clamp to image bounds. Shadow pixels are
    pure black (0,0,0); alpha is 0 everywhere else. Never raises.
    """
    resolved_strength = DEFAULT_STRENGTH if strength is None else _clamp(float(strength), 0.0, 1.0)
    try:
        h, w = image_bgr.shape[:2]
        binary = _binary(object_mask)
        if binary.shape != (h, w) or h < 3 or w < 3:
            return _empty_shadow_result(h, w, resolved_strength, "empty or mismatched mask/image")
        bbox = _mask_bbox(binary)
        if bbox is None:
            return _empty_shadow_result(h, w, resolved_strength, "empty object mask")
        x0, y0, x1, y1 = bbox
        obj_w, obj_h = x1 - x0, y1 - y0

        if direction_deg is None:
            direction, confidence = estimate_light_direction(image_bgr, binary)
            direction_note = (
                "no usable lighting evidence; defaulted straight down"
                if confidence <= 0.0
                else f"estimated from the scene (confidence {confidence:.2f})"
            )
        else:
            direction = float(direction_deg)
            direction_note = "forced by the caller"

        support_y = detect_support_surface(image_bgr, binary)
        supported = support_y is not None

        if softness_px is None:
            softness = _clamp(0.06 * float(max(obj_w, obj_h)), 2.0, 40.0)
            softness_note = f"default from object size ({obj_w}x{obj_h})"
        else:
            softness = max(0.5, float(softness_px))
            softness_note = "forced by the caller"
        strength_note = "default" if strength is None else "forced by the caller"

        obj_bottom = y1 - 1  # last object row
        if supported:
            gap = max(0.0, float(support_y) - float(obj_bottom))
            # Offset grows with the drop to the support line, with a small base
            # so a resting object still gets a visible contact shadow.
            offset = 0.35 * gap + _clamp(0.03 * float(max(obj_w, obj_h)), 3.0, 14.0)
            anchor = float(support_y)  # shadow bottom sits on the support line
        else:
            offset = _clamp(0.02 * float(max(obj_w, obj_h)), 3.0, 18.0)
            anchor = float(y1)  # just under the silhouette: loose projection

        # Squash the silhouette vertically toward the support line.
        blob_h = max(2, int(round(CONTACT_SQUASH * obj_h)))
        blob = cv2.resize(binary[y0:y1, x0:x1], (obj_w, blob_h), interpolation=cv2.INTER_NEAREST)
        blob = blob.astype(np.float32) / 255.0

        # Offset along the direction, pasted onto a full-size canvas (clamped).
        rad = math.radians(direction)
        left = x0 + int(round(offset * math.cos(rad)))
        top = int(round(anchor)) - blob_h + int(round(offset * math.sin(rad)))
        alpha_f = np.zeros((h, w), np.float32)
        dst_x0, dst_x1 = max(0, left), min(w, left + obj_w)
        dst_y0, dst_y1 = max(0, top), min(h, top + blob_h)
        if dst_x1 > dst_x0 and dst_y1 > dst_y0:
            alpha_f[dst_y0:dst_y1, dst_x0:dst_x1] = blob[
                dst_y0 - top : dst_y1 - top, dst_x0 - left : dst_x1 - left
            ]

        # Distance-dependent blur: sharp near the contact, softer further out.
        sigma_near = max(0.4, 0.6 * softness)
        sigma_far = max(0.8, 2.2 * softness)
        near = cv2.GaussianBlur(alpha_f, (0, 0), sigma_near)
        far = cv2.GaussianBlur(alpha_f, (0, 0), sigma_far)
        near_object = cv2.dilate(binary, _ellipse(9))
        dist = cv2.distanceTransform((near_object == 0).astype(np.uint8), cv2.DIST_L2, 3)
        blend = np.clip(dist / max(1.0, 4.0 * softness + 1.0), 0.0, 1.0)
        alpha_f = near * (1.0 - blend) + far * blend

        alpha_u8 = np.clip(alpha_f * 255.0, 0.0, 255.0).astype(np.uint8)
        # The shadow never tints the object: zero alpha inside its eroded core.
        eroded = cv2.erode(binary, _ellipse(int(_clamp(round(0.02 * max(obj_w, obj_h)), 3, 9))))
        if int(np.count_nonzero(eroded)) == 0:
            eroded = binary
        alpha_u8[eroded > 0] = 0

        peak = int(alpha_u8.max())
        if resolved_strength <= 0.0 or peak == 0:
            alpha_u8 = np.zeros_like(alpha_u8)
        else:
            target = SHADOW_PEAK_ALPHA * resolved_strength * 255.0
            alpha_u8 = np.clip(alpha_u8.astype(np.float32) * (target / float(peak)), 0.0, 255.0).astype(np.uint8)

        rgba = np.zeros((h, w, 4), np.uint8)
        rgba[:, :, 3] = alpha_u8  # BGR stays 0: pure black shadow pixels

        params = ShadowParams(
            direction_deg=float(direction),
            softness_px=float(softness),
            strength=float(resolved_strength),
            support_y=float(support_y) if supported else None,
            source="synthetic_contact" if supported else "estimated_cast",
        )
        support_note = (
            f"support line at y={support_y:.1f}" if supported else "free-floating; loose projection"
        )
        note = (
            f"Synthetic {'contact' if supported else 'cast'} shadow: direction {direction:.1f} deg "
            f"({direction_note}); softness {softness:.1f}px ({softness_note}); strength "
            f"{resolved_strength:.2f} ({strength_note}); {support_note}; silhouette squashed to "
            f"{CONTACT_SQUASH:.2f}x height, offset {offset:.1f}px along the direction; alpha zeroed "
            f"inside the object silhouette; peak alpha ~{SHADOW_PEAK_ALPHA * resolved_strength:.2f}."
        )
        return ShadowResult(rgba=rgba, params=params, note=note)
    except Exception as exc:  # noqa: BLE001 — shadow synthesis must never break a grab
        try:
            fh, fw = image_bgr.shape[:2]
        except Exception:  # noqa: BLE001 — even reading the shape failed
            fh, fw = 1, 1
        return _empty_shadow_result(fh, fw, resolved_strength, f"synthesis failed ({type(exc).__name__})")


def harmonize_lighting(
    cutout_bgra: np.ndarray,
    background_bgr: np.ndarray,
    bbox_xyxy: tuple[int, int, int, int],
    strength: float = 0.35,
) -> np.ndarray:
    """Reversible tone matching (report §16.5).

    In LAB, the cutout's L/a/b mean (and std, conservatively clamped) is moved
    toward the local background stats sampled in bbox_xyxy (clamped to the
    image). `strength` bounds the match: 0..1 linear blend between the original
    and the fully-matched version, so the mean travels exactly that share of
    the gap and can be blended back. Returns an adjusted COPY; the alpha
    channel is untouched; degenerate bboxes return the input copy; never raises.
    """
    try:
        out = np.array(cutout_bgra, copy=True)
        if (
            out.ndim != 3
            or out.shape[2] != 4
            or background_bgr.ndim != 3
            or background_bgr.shape[2] < 3
        ):
            return out
        blended_share = _clamp(float(strength), 0.0, 1.0)
        if blended_share <= 0.0:
            return out  # strength<=0 → identical copy

        bh, bw = background_bgr.shape[:2]
        x0, y0, x1, y1 = (int(v) for v in bbox_xyxy)
        x0, x1 = max(0, min(x0, bw)), max(0, min(x1, bw))
        y0, y1 = max(0, min(y0, bh)), max(0, min(y1, bh))
        if x1 - x0 < 2 or y1 - y0 < 2:
            return out  # degenerate bbox
        patch = background_bgr[y0:y1, x0:x1, :3]

        visible = out[:, :, 3] > 0
        if not bool(visible.any()):
            return out  # nothing visible to harmonize

        lab_cut = cv2.cvtColor(out[:, :, :3], cv2.COLOR_BGR2LAB).astype(np.float32)
        lab_bg = cv2.cvtColor(patch, cv2.COLOR_BGR2LAB).astype(np.float32)
        cut_mean = lab_cut[visible].mean(axis=0)
        cut_std = lab_cut[visible].std(axis=0)
        bg_mean = lab_bg.reshape(-1, 3).mean(axis=0)
        bg_std = lab_bg.reshape(-1, 3).std(axis=0)

        # Optional std transfer, clamped so quiet channels are never amplified.
        ratio = np.ones(3, np.float32)
        usable = cut_std > 1e-3
        ratio[usable] = np.clip(bg_std[usable] / cut_std[usable], 0.6, 1.6)

        matched = (lab_cut - cut_mean) * ratio + bg_mean
        blended = lab_cut * (1.0 - blended_share) + matched * blended_share
        blended = np.clip(blended, 0.0, 255.0).astype(np.uint8)
        out[:, :, :3] = cv2.cvtColor(blended, cv2.COLOR_LAB2BGR)
        return out  # alpha channel never touched
    except Exception:  # noqa: BLE001 — harmonization must never break compositing
        try:
            return np.array(cutout_bgra, copy=True)
        except Exception:  # noqa: BLE001 — not even a copy is possible
            return cutout_bgra
