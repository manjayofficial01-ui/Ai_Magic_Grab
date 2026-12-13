from __future__ import annotations

import math
import re
from dataclasses import dataclass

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


def rank_candidates(
    image_bgr: np.ndarray,
    candidates: list[SegmentationResult],
    prompt: str,
) -> list[RankedCandidate]:
    """Rank candidate masks by dominance first, then by how well they match the text prompt."""
    ranked: list[RankedCandidate] = []
    for candidate in candidates:
        binary = np.where(candidate.mask > 127, 255, 0).astype(np.uint8)
        dominance = _dominance_score(binary, image_bgr, candidate.confidence)
        prompt_match = _prompt_match_score(binary, image_bgr, prompt)
        score = 0.62 * dominance + 0.28 * prompt_match + 0.10 * min(1.0, max(0.0, candidate.confidence))
        ranked.append(
            RankedCandidate(
                result=candidate,
                score=round(score, 5),
                dominance=round(dominance, 5),
                prompt_match=round(prompt_match, 5),
            )
        )
    ranked.sort(key=lambda item: item.score, reverse=True)
    return ranked
