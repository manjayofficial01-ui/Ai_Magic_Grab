"""Whole-object refinement for interactive selection and object-level cutouts.

The segmentation backends return a mask for the prompted region. A single click on a
mango can therefore land on a colour patch and produce only a few pixels. This module
snaps the prompt result to the enclosing object region, using pre-computed silhouette
candidates when available and GrabCut seeded from the prompt otherwise.

All functions are synchronous OpenCV work; callers run them in a worker thread.
"""
from __future__ import annotations

import io

import cv2
import numpy as np
from PIL import Image


def _kernel(size: int = 5) -> np.ndarray:
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))


def clean_mask(mask: np.ndarray) -> np.ndarray:
    """Fill enclosed holes, drop speckles and smooth the boundary of a binary mask."""
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    if not int(np.count_nonzero(binary)):
        return binary
    k = _kernel(5)
    closed = cv2.morphologyEx(binary, cv2.MORPH_CLOSE, k, iterations=2)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if contours:
        largest = max(contours, key=cv2.contourArea)
        filled = np.zeros_like(binary)
        cv2.drawContours(filled, [largest], -1, 255, -1)
        # Keep genuine internal holes (e.g. a doughnut) only when they are small.
        for cnt in contours[1:]:
            if cv2.contourArea(cnt) < 0.02 * cv2.contourArea(largest):
                cv2.drawContours(filled, [cnt], -1, 0, -1)
        return filled
    return closed


def background_residual(image_bgr: np.ndarray) -> np.ndarray:
    """Per-pixel colour distance from a smooth background fitted to the image border.

    A single median colour treats a gradient or lit backdrop as foreground and
    swallows the object into one giant region. A per-channel plane fit follows linear
    background gradients, so the object still stands out.
    """
    h, w = image_bgr.shape[:2]
    ys, xs = np.mgrid[0:h, 0:w]
    border = np.zeros((h, w), dtype=bool)
    border[0, :] = True
    border[-1, :] = True
    border[:, 0] = True
    border[:, -1] = True
    bx = xs[border].astype(np.float32) / max(1, w - 1)
    by = ys[border].astype(np.float32) / max(1, h - 1)
    design = np.stack([np.ones_like(bx), bx, by], axis=1)
    sample = image_bgr[border].astype(np.float32)
    coeffs, *_ = np.linalg.lstsq(design, sample, rcond=None)
    gx = (xs.astype(np.float32) / max(1, w - 1))[..., None]
    gy = (ys.astype(np.float32) / max(1, h - 1))[..., None]
    fitted = coeffs[0] + coeffs[1] * gx + coeffs[2] * gy
    residual = image_bgr.astype(np.float32) - fitted
    # A uniform backdrop always fits; fall back to the median when the plane does not.
    fit_error = float(np.median(np.linalg.norm(residual[border], axis=1)))
    if fit_error > 24.0:
        bg = np.median(image_bgr[border].astype(np.float32), axis=0)
        residual = image_bgr.astype(np.float32) - bg[None, None, :]
    return np.linalg.norm(residual, axis=2)


def detect_region_candidates(image_bgr: np.ndarray, limit: int = 24) -> list[np.ndarray]:
    """Cheap silhouette candidates computed once per image, before the user clicks.

    This is the OpenCV equivalent of an automatic mask generator: background is
    estimated from the image border, foreground silhouettes come from colour
    difference plus edges. Every returned mask is a complete object candidate, not
    a colour patch, so a click can be snapped to a whole object without a decoder.
    """
    h, w = image_bgr.shape[:2]
    if h < 8 or w < 8:
        return []
    diff = background_residual(image_bgr)
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(cv2.GaussianBlur(gray, (5, 5), 0), 40, 130)
    combined = cv2.bitwise_or((diff > 22.0).astype(np.uint8) * 255, edges)
    closed = cv2.morphologyEx(combined, cv2.MORPH_CLOSE, _kernel(9), iterations=2)
    contours, _ = cv2.findContours(closed, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)

    candidates: list[tuple[float, np.ndarray]] = []
    for cnt in contours:
        area = cv2.contourArea(cnt)
        x, y, bw, bh = cv2.boundingRect(cnt)
        if area < max(300.0, 0.004 * h * w) or bw * bh > 0.85 * h * w:
            continue
        aspect = bw / max(1.0, float(bh))
        if aspect > 10.0 or aspect < 0.1:
            continue
        mask = np.zeros((h, w), dtype=np.uint8)
        cv2.drawContours(mask, [cnt], -1, 255, -1)
        candidates.append((area, clean_mask(mask)))
    candidates.sort(key=lambda item: item[0], reverse=True)
    return [mask for _, mask in candidates[:limit]]


def _grow_from_seed(
    image_bgr: np.ndarray,
    seed: np.ndarray,
    click: tuple[int, int] | None = None,
    iterations: int = 5,
) -> np.ndarray:
    """Grow a prompt patch to the whole object with GrabCut inside a padded region.

    The GrabCut work area is the seed bounding box with a wide margin. Its inside is
    probable foreground and its border ring is definite background, so the object can
    grow far past the seed (a small click patch) without the cost or the leaks of a
    whole-image GrabCut. The result is mapped back into the full-size mask.
    """
    h, w = seed.shape[:2]
    binary = np.where(seed > 127, 255, 0).astype(np.uint8)
    core = cv2.erode(binary, _kernel(5), iterations=2)
    if not int(np.count_nonzero(core)):
        core = binary.copy()

    ys, xs = np.where(binary > 0)
    bx1, by1, bx2, by2 = int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1
    bw, bh = bx2 - bx1, by2 - by1
    margin = max(24, int(0.75 * max(bw, bh)))
    rx1, ry1 = max(0, bx1 - margin), max(0, by1 - margin)
    rx2, ry2 = min(w, bx2 + margin), min(h, by2 + margin)
    crop = image_bgr[ry1:ry2, rx1:rx2]
    crop_binary = binary[ry1:ry2, rx1:rx2]
    crop_core = core[ry1:ry2, rx1:rx2]
    ch, cw = crop.shape[:2]

    gc = np.full((ch, cw), cv2.GC_PR_FGD, dtype=np.uint8)
    ring = max(2, int(0.02 * max(ch, cw)))
    gc[:ring, :] = cv2.GC_BGD
    gc[-ring:, :] = cv2.GC_BGD
    gc[:, :ring] = cv2.GC_BGD
    gc[:, -ring:] = cv2.GC_BGD
    gc[crop_binary > 0] = cv2.GC_PR_FGD
    gc[crop_core > 0] = cv2.GC_FGD
    bg_model = np.zeros((1, 65), dtype=np.float64)
    fg_model = np.zeros((1, 65), dtype=np.float64)
    try:
        cv2.grabCut(crop, gc, None, bg_model, fg_model, iterations, cv2.GC_INIT_WITH_MASK)
    except cv2.error:
        return binary
    result = np.zeros((h, w), dtype=np.uint8)
    result[ry1:ry2, rx1:rx2] = np.where(
        (gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD), 255, 0
    ).astype(np.uint8)

    anchor_label = None
    if click is not None:
        cx = max(0, min(w - 1, click[0]))
        cy = max(0, min(h - 1, click[1]))
        anchor_label = int(cv2.connectedComponents(result)[1][cy, cx])
    labels = cv2.connectedComponents(result)[1]
    kept = np.zeros_like(result)
    for label in np.unique(labels[result > 0]):
        if label == 0:
            continue
        component = labels == label
        overlaps = int(np.count_nonzero(component & (binary > 0)))
        if overlaps == 0:
            continue
        if anchor_label is not None and label != anchor_label:
            continue
        kept[component] = 255
    seed_area = int(np.count_nonzero(binary))
    grown_area = int(np.count_nonzero(kept))
    if grown_area < seed_area or grown_area > 0.85 * h * w:
        return binary
    return clean_mask(kept)


def snap_to_whole_object(
    image_bgr: np.ndarray,
    prompt_mask: np.ndarray,
    point: tuple[float, float] | None = None,
    candidates: list[np.ndarray] | None = None,
) -> tuple[np.ndarray, float, str]:
    """Expand a prompted patch to the complete object that contains the prompt.

    Returns the refined mask, a confidence value and a short provenance string.
    """
    seed = clean_mask(prompt_mask)
    if not int(np.count_nonzero(seed)):
        return seed, 0.0, "empty_prompt"
    h, w = seed.shape[:2]
    click = None
    if point is not None:
        click = (int(round(point[0])), int(round(point[1])))
        click = (max(0, min(w - 1, click[0])), max(0, min(h - 1, click[1])))

    if candidates is None:
        candidates = detect_region_candidates(image_bgr)

    best: np.ndarray | None = None
    best_overlap = 0.0
    for candidate in candidates:
        if candidate.shape != seed.shape:
            continue
        overlap = int(np.count_nonzero(candidate & (seed > 0)))
        area = int(np.count_nonzero(candidate))
        if area == 0 or area > 0.85 * h * w:
            continue
        fraction = overlap / max(1, area)
        contains_click = bool(
            click and candidate[click[1], click[0]] > 0
        )
        if (contains_click or fraction > 0.3) and fraction > best_overlap:
            best = candidate
            best_overlap = fraction
    if best is not None:
        merged = cv2.bitwise_or(best, seed)
        merged = clean_mask(merged)
        if 0.5 * int(np.count_nonzero(best)) <= int(np.count_nonzero(merged)) <= 0.85 * h * w:
            return merged, 0.95, "whole_object_candidate"

    grown = _grow_from_seed(image_bgr, seed, click)
    confidence = 0.92 if not np.array_equal(grown, seed) else 0.86
    return grown, confidence, "whole_object_grabcut"


def remove_background_from_png(data: bytes) -> bytes:
    """Cut the dominant subject out of a PNG object layer and return transparent PNG bytes.

    Works for both already-cut cutouts with a weak alpha edge and rectangular user
    images. The result keeps only the subject and feathers its boundary.
    """
    with Image.open(io.BytesIO(data)) as image:
        rgba = image.convert("RGBA")
    arr = np.array(rgba)
    h, w = arr.shape[:2]
    if h < 4 or w < 4:
        return data
    alpha = arr[:, :, 3]
    opaque_ratio = float(np.count_nonzero(alpha > 250)) / (h * w)
    bg = np.full((h, w, 3), 255, dtype=np.uint8)
    if opaque_ratio > 0.0:
        bg = arr[:, :, :3]

    rgb = (arr[:, :, :3].astype(np.float32) * (alpha[:, :, None].astype(np.float32) / 255.0)
           + bg.astype(np.float32) * (1.0 - alpha[:, :, None].astype(np.float32) / 255.0))
    bgr = cv2.cvtColor(rgb.astype(np.uint8), cv2.COLOR_RGB2BGR)

    seed = np.where(alpha > 200, 255, 0).astype(np.uint8)
    if opaque_ratio > 0.98 or int(np.count_nonzero(seed)) < 40:
        candidates = detect_region_candidates(bgr, limit=6)
        if candidates:
            seed = candidates[0]
        else:
            gc = np.zeros((h, w), dtype=np.uint8)
            rect = (max(2, w // 10), max(2, h // 10), max(4, w - w // 5), max(4, h - h // 5))
            try:
                cv2.grabCut(bgr, gc, rect, np.zeros((1, 65), np.float64),
                            np.zeros((1, 65), np.float64), 5, cv2.GC_INIT_WITH_RECT)
                seed = np.where((gc == cv2.GC_FGD) | (gc == cv2.GC_PR_FGD), 255, 0).astype(np.uint8)
            except cv2.error:
                seed = np.full((h, w), 255, dtype=np.uint8)
    mask = _grow_from_seed(bgr, seed, None, iterations=4)
    soft = cv2.GaussianBlur(mask, (3, 3), 0)
    out = arr.copy()
    out[:, :, 3] = np.minimum(alpha, soft).astype(np.uint8)
    buffer = io.BytesIO()
    Image.fromarray(out, "RGBA").save(buffer, format="PNG")
    return buffer.getvalue()
