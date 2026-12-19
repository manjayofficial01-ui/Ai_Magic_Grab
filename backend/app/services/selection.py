from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

import cv2
import numpy as np

from app.services.segmentation import SegmentationResult

# BGR targets for the colour words users are most likely to type.
COLOR_LEXICON: dict[str, tuple[float, float, float]] = {
    "red": (45.0, 45.0, 195.0),
    "blue": (180.0, 95.0, 40.0),
    "black": (14.0, 14.0, 14.0),
    "white": (240.0, 240.0, 240.0),
    "green": (55.0, 155.0, 65.0),
    "yellow": (35.0, 215.0, 220.0),
    "brown": (45.0, 85.0, 145.0),
    "grey": (128.0, 128.0, 128.0),
    "gray": (128.0, 128.0, 128.0),
    "orange": (40.0, 150.0, 235.0),
    "purple": (130.0, 60.0, 160.0),
}

WORD_RE = re.compile(r"[a-z]+")


@dataclass(slots=True)
class RankedCandidate:
    result: SegmentationResult
    score: float
    dominance: float
    prompt_match: float
    # Per-factor breakdown of the weighted candidate score (report §12.4). Empty when
    # the legacy two-term score was used.
    factors: dict[str, float] = field(default_factory=dict)


def _mask_geometry(mask: np.ndarray) -> tuple[float, float, float, float]:
    """Return (area_ratio, center_x, center_y, compactness) for a binary mask."""
    h, w = mask.shape[:2]
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return 0.0, 0.5, 0.5, 0.0
    area = float(len(xs))
    cx = float(xs.mean()) / max(1, w)
    cy = float(ys.mean()) / max(1, h)
    x1, x2 = int(xs.min()), int(xs.max()) + 1
    y1, y2 = int(ys.min()), int(ys.max()) + 1
    bbox_area = max(1.0, float((x2 - x1) * (y2 - y1)))
    compactness = min(1.0, area / bbox_area)
    return area / max(1.0, float(h * w)), cx, cy, compactness


def _dominance_score(mask: np.ndarray, image_bgr: np.ndarray, confidence: float) -> float:
    """Score how visually dominant a candidate is, independent of the text prompt."""
    h, w = mask.shape[:2]
    area_ratio, cx, cy, compactness = _mask_geometry(mask)

    # Large connected regions win, but a full-bleed background is capped.
    area_score = min(1.0, area_ratio / 0.22)

    # Slight upper-centre bias: subjects and hats usually sit there, while noise hugs edges.
    distance = math.hypot(cx - 0.5, cy - 0.43)
    centrality = max(0.0, 1.0 - distance / 0.72)

    # Contrast against a thin ring around the mask distinguishes objects from flat regions.
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    ring = cv2.dilate(binary, np.ones((9, 9), dtype=np.uint8)) - binary
    inside_pixels = image_bgr[binary > 0]
    ring_pixels = image_bgr[ring > 0]
    if inside_pixels.size and ring_pixels.size:
        inside_mean = inside_pixels.mean(axis=0)
        ring_mean = ring_pixels.mean(axis=0)
        contrast = min(1.0, float(np.linalg.norm(inside_mean - ring_mean)) / 90.0)
    else:
        contrast = 0.0

    return (
        0.52 * area_score
        + 0.18 * centrality
        + 0.15 * contrast
        + 0.09 * compactness
        + 0.06 * min(1.0, max(0.0, confidence))
    )


def _colour_fraction(mask: np.ndarray, image_bgr: np.ndarray, target: tuple[float, float, float]) -> float:
    pixels = image_bgr[mask > 0].astype(np.float32)
    if pixels.size == 0:
        return 0.0
    dist = np.linalg.norm(pixels - np.asarray(target, dtype=np.float32), axis=1)
    tolerance = 42.0 if target[0] < 40 and target[1] < 40 and target[2] < 40 else 72.0
    if target[0] > 230 and target[1] > 230 and target[2] > 230:
        tolerance = 46.0
    return float(np.count_nonzero(dist <= tolerance)) / float(len(pixels))


def _noun_score(mask: np.ndarray, prompt: str) -> float:
    words = set(WORD_RE.findall(prompt.lower()))
    if not words:
        return 0.0

    _, cx, cy, compactness = _mask_geometry(mask)
    h, w = mask.shape[:2]
    ys, xs = np.where(mask > 0)
    height_ratio = (float(ys.max() - ys.min() + 1) / h) if len(ys) else 0.0
    area_ratio, _, _, _ = _mask_geometry(mask)

    scores: list[float] = []
    if "hat" in words or "cap" in words:
        scores.append(max(0.0, 1.0 - cy / 0.45))
    if "glass" in words or "glasses" in words or "goggle" in words:
        size_fit = 1.0 - min(1.0, abs(area_ratio - 0.05) / 0.09)
        scores.append(max(0.0, size_fit) * max(0.0, 1.0 - cy / 0.62))
    if "shirt" in words or "jacket" in words or "dress" in words:
        size_fit = 1.0 - min(1.0, abs(area_ratio - 0.20) / 0.22)
        scores.append(max(0.0, size_fit) * max(0.0, 1.0 - abs(cx - 0.5) / 0.6))
    if "cup" in words or "mug" in words or "bottle" in words:
        size_fit = 1.0 - min(1.0, abs(area_ratio - 0.08) / 0.12)
        scores.append(max(0.0, size_fit) * (0.4 + 0.6 * compactness))
    if {"man", "woman", "person", "boy", "girl"} & words:
        scores.append(min(1.0, height_ratio / 0.55) * min(1.0, area_ratio / 0.18))
    if "shoe" in words or "boot" in words:
        scores.append(max(0.0, 1.0 - abs(cy - 0.82) / 0.3))

    return sum(scores) / len(scores) if scores else 0.0


def _prompt_match_score(mask: np.ndarray, image_bgr: np.ndarray, prompt: str) -> float:
    words = set(WORD_RE.findall(prompt.lower()))
    colour_scores = [
        _colour_fraction(mask, image_bgr, target)
        for name, target in COLOR_LEXICON.items()
        if name in words
    ]
    noun_score = _noun_score(mask, prompt)

    if not colour_scores and noun_score == 0.0:
        # No usable hint: stay neutral so dominance decides the winner.
        return 0.5
    if not colour_scores:
        return noun_score
    colour_score = sum(colour_scores) / len(colour_scores)
    return 0.6 * colour_score + 0.4 * noun_score


def _point_consistency(mask: np.ndarray, point: tuple[float, float]) -> float:
    """P factor: how well the mask explains the user's click position (report §12.3).

    Containing the click is the strongest evidence; a click near the mask centre is
    better than one at its fringe, and a distant mask is a likely wrong-instance pick.
    """
    h, w = mask.shape[:2]
    px, py = float(point[0]), float(point[1])
    ix, iy = int(round(px)), int(round(py))
    if 0 <= iy < h and 0 <= ix < w and mask[iy, ix] > 0:
        ys, xs = np.where(mask > 0)
        cx = float(xs.mean())
        cy = float(ys.mean())
        dist = math.hypot(px - cx, py - cy)
        radius = math.hypot(w, h) * 0.5
        return 0.85 + 0.15 * max(0.0, 1.0 - dist / max(1.0, radius))
    ys, xs = np.where(mask > 0)
    if len(xs) == 0:
        return 0.0
    cx = float(xs.mean())
    cy = float(ys.mean())
    dist = math.hypot(px - cx, py - cy)
    radius = math.hypot(w, h) * 0.25
    return 0.5 * math.exp(-dist / max(1.0, radius))


def _boundary_evidence(mask: np.ndarray, image_bgr: np.ndarray) -> float:
    """B factor: share of the mask boundary that sits on a real image edge (report §12.4).

    A trustworthy object boundary aligns with strong image gradients; a mask that
    cuts through flat background pixels is suspicious.
    """
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    ring = cv2.dilate(binary, np.ones((5, 5), dtype=np.uint8)) - binary
    inner = binary - cv2.erode(binary, np.ones((5, 5), dtype=np.uint8))
    boundary = cv2.bitwise_or(ring, inner)
    count = int(np.count_nonzero(boundary))
    if count < 16:
        return 0.5
    gray = cv2.cvtColor(image_bgr, cv2.COLOR_BGR2GRAY)
    gx = cv2.Sobel(gray, cv2.CV_32F, 1, 0, ksize=3)
    gy = cv2.Sobel(gray, cv2.CV_32F, 0, 1, ksize=3)
    magnitude = cv2.magnitude(gx, gy)
    edge_pixels = magnitude[boundary > 0]
    return float(np.count_nonzero(edge_pixels > 60.0)) / float(count)


def _depth_coherence(
    mask: np.ndarray,
    image_bgr: np.ndarray,
    depth_map: np.ndarray | None,
    point: tuple[float, float] | None,
) -> float:
    """D factor: does the candidate's tonal depth read consistently? (report §12.4)

    Relative-depth evidence only: the mask's mean tonal depth should be close to the
    depth at the prompt point (or the scene median when no point is given) and the
    mask should not straddle a strong depth discontinuity. `depth_map` is a 0..1
    float map (closer = higher); when absent the caller drops this term.
    """
    del image_bgr  # kept in the signature for symmetry with the other factors
    if depth_map is None:
        return 0.5
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    if int(np.count_nonzero(binary)) < 25:
        return 0.5
    h, w = depth_map.shape[:2]
    if depth_map.shape[0] != h or depth_map.shape[1] != w:
        depth_map = cv2.resize(depth_map, (w, h), interpolation=cv2.INTER_LINEAR)
    inside = depth_map[binary > 0]
    mean_inside = float(inside.mean())
    reference: float | None = None
    if point is not None:
        px, py = int(round(float(point[0]))), int(round(float(point[1])))
        if 0 <= py < h and 0 <= px < w:
            reference = float(depth_map[py, px])
    if reference is None:
        reference = float(np.median(depth_map))
    closeness = max(0.0, 1.0 - abs(mean_inside - reference) / 0.45)
    # Straddling check: a good instance does not mix "in front of" and "far behind".
    ring = cv2.dilate(binary, np.ones((9, 9), dtype=np.uint8)) - binary
    if int(np.count_nonzero(ring)) >= 25:
        outside = float(depth_map[ring > 0].mean())
        contrast = abs(mean_inside - outside)
        straddle = 1.0 if contrast < 0.03 else max(0.0, 1.0 - contrast * 2.2)
    else:
        straddle = 0.7
    return 0.65 * closeness + 0.35 * straddle


def _context_consistency(mask: np.ndarray, prior_masks: list[np.ndarray]) -> float:
    """C factor: consistency with previous selections (report §12.3/§12.4).

    Refining (or re-selecting) something the user already worked with is positive;
    a new mask that half-overlaps a previous selection is ambiguous and penalised.
    """
    binary = np.where(mask > 127, 255, 0).astype(np.uint8)
    area = float(np.count_nonzero(binary))
    if area <= 0:
        return 0.0
    best_iou = 0.0
    for prior in prior_masks:
        if prior is None or prior.shape != binary.shape:
            continue
        prior_binary = np.where(prior > 127, 255, 0).astype(np.uint8)
        prior_area = float(np.count_nonzero(prior_binary))
        if prior_area <= 0:
            continue
        inter = float(np.count_nonzero(cv2.bitwise_and(binary, prior_binary)))
        union = area + prior_area - inter
        if union > 0:
            best_iou = max(best_iou, inter / union)
    if best_iou >= 0.8:
        return 0.9 + 0.1 * (best_iou - 0.8) / 0.2
    return max(0.0, 0.75 - 0.45 * best_iou)


def rank_candidates(
    image_bgr: np.ndarray,
    candidates: list[SegmentationResult],
    prompt: str,
    point: tuple[float, float] | None = None,
    depth_map: np.ndarray | None = None,
    prior_masks: list[np.ndarray] | None = None,
) -> list[RankedCandidate]:
    """Rank candidate masks with the report's weighted multi-evidence score (§12.4):

    Score = 0.30·P + 0.20·Q + 0.18·T + 0.12·B + 0.10·D + 0.10·C

    P point/prompt consistency, Q estimated mask quality, T text matching,
    B boundary evidence, D depth coherence, C context consistency. Unavailable
    terms are removed and the remaining weights renormalised, as the report
    prescribes. Without any optional evidence the score degrades to the legacy
    dominance/prompt blend, so existing callers keep their behaviour.
    """
    priors = prior_masks or []
    ranked: list[RankedCandidate] = []
    for candidate in candidates:
        binary = np.where(candidate.mask > 127, 255, 0).astype(np.uint8)
        dominance = _dominance_score(binary, image_bgr, candidate.confidence)
        prompt_match = _prompt_match_score(binary, image_bgr, prompt)

        factors: dict[str, float] = {}
        weights: dict[str, float] = {}
        # P — point evidence dominates; the text prompt backs it up.
        if point is not None:
            p_point = _point_consistency(binary, point)
            factors["P"] = 0.75 * p_point + 0.25 * prompt_match
        else:
            factors["P"] = prompt_match
        weights["P"] = 0.30
        # Q — estimated mask quality (the dominance evidence).
        factors["Q"] = dominance
        weights["Q"] = 0.20
        # T — text/semantic matching.
        factors["T"] = prompt_match
        weights["T"] = 0.18
        # B — boundary evidence consistency.
        factors["B"] = _boundary_evidence(binary, image_bgr)
        weights["B"] = 0.12
        # D — depth coherence (only when a depth map is available).
        if depth_map is not None:
            factors["D"] = _depth_coherence(binary, image_bgr, depth_map, point)
            weights["D"] = 0.10
        # C — context/previous-interaction consistency (only when priors exist).
        if priors:
            factors["C"] = _context_consistency(binary, priors)
            weights["C"] = 0.10

        total_weight = sum(weights.values())
        score = sum(weights[name] * value for name, value in factors.items()) / max(
            1e-6, total_weight
        )
        ranked.append(
            RankedCandidate(
                result=candidate,
                score=round(score, 5),
                dominance=round(dominance, 5),
                prompt_match=round(prompt_match, 5),
                factors={name: round(value, 5) for name, value in factors.items()},
            )
        )
    ranked.sort(key=lambda item: item.score, reverse=True)
    return ranked
