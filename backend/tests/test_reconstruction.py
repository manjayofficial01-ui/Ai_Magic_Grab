"""Tests for the report §14 intelligent background reconstruction evidence layer.

Synthetic numpy/cv2 scenes only: fast, deterministic, no network, no models.
"""

from __future__ import annotations

import math

import cv2
import numpy as np
import pytest

from app.services.reconstruction import (
    ReconstructionScore,
    analyze_context_ring,
    enforce_protected_pixels,
    plan_reconstruction,
    rank_reconstructions,
    score_reconstruction,
)


# ---------------------------------------------------------------------------
# synthetic scene builders
# ---------------------------------------------------------------------------
def _circle_mask(h: int, w: int, radius: int) -> np.ndarray:
    mask = np.zeros((h, w), np.uint8)
    cv2.circle(mask, (w // 2, h // 2), radius, 255, -1)
    return mask


def _gradient_scene(w: int = 320, h: int = 240, hole_radius: int = 30) -> tuple[np.ndarray, np.ndarray]:
    """Smooth diagonal gradient background, no texture, no edges."""
    xx, yy = np.mgrid[0:h, 0:w]
    bg = 170 + 30 * xx / w + 20 * yy / h
    img = np.clip(bg, 0, 255).astype(np.uint8)
    img = np.stack([img] * 3, axis=2)
    return img, _circle_mask(h, w, hole_radius)


def _checkerboard_scene(cell: int = 16, w: int = 320, h: int = 240, hole_radius: int = 25) -> tuple[np.ndarray, np.ndarray]:
    """High-contrast grid: long straight edges at 0 and 90 degrees."""
    xx, yy = np.indices((h, w))
    img = np.zeros((h, w, 3), np.uint8)
    img[(xx // cell + yy // cell) % 2 == 0] = (235, 235, 235)
    return img, _circle_mask(h, w, hole_radius)


def _blob_texture_scene(w: int = 320, h: int = 240, hole_radius: int = 30) -> tuple[np.ndarray, np.ndarray]:
    """Texture from small round blobs: high high-frequency energy, no long lines."""
    rng = np.random.default_rng(7)
    img = np.full((h, w, 3), 110, np.uint8)
    for _ in range(320):
        cx, cy = int(rng.integers(0, w)), int(rng.integers(0, h))
        radius = int(rng.integers(2, 6))  # chords stay below the Hough min-line length
        shade = int(rng.integers(20, 236))
        cv2.circle(img, (cx, cy), radius, (shade, shade, shade), -1)
    return img, _circle_mask(h, w, hole_radius)


def _stripe_scene(w: int = 320, h: int = 240, period: int = 24, hole_radius: int = 30) -> tuple[np.ndarray, np.ndarray]:
    """Vertical grey stripes: long straight edges running into the hole."""
    cols = np.where((np.arange(w) // (period // 2)) % 2 == 0, 60, 200).astype(np.uint8)
    img = cv2.repeat(cols[None, :], h, 1)  # (h, w) rows of the same stripe pattern
    img = cv2.cvtColor(img, cv2.COLOR_GRAY2BGR)
    return img, _circle_mask(h, w, hole_radius)


# ---------------------------------------------------------------------------
# analyze_context_ring (§14.3)
# ---------------------------------------------------------------------------
def test_analyze_context_ring_on_smooth_gradient_is_calm():
    img, hole = _gradient_scene()
    stats = analyze_context_ring(img, hole)

    expected = math.pi * 30 * 30 / (240 * 320)
    assert stats.hole_area_ratio == pytest.approx(expected, rel=0.1)
    assert 0.0 <= stats.ring_color_std < 0.2
    assert 0.0 <= stats.texture_energy < 0.3
    assert stats.line_density < 0.05
    assert len(stats.line_angle_histogram) == 8


def test_analyze_context_ring_empty_mask_returns_neutral_stats():
    img = np.full((120, 160, 3), 128, np.uint8)
    stats = analyze_context_ring(img, np.zeros((120, 160), np.uint8))

    assert stats.hole_area_ratio == 0.0
    assert stats.ring_color_std == pytest.approx(0.3)
    assert stats.texture_energy == pytest.approx(0.2)
    assert stats.line_density == 0.0
    assert stats.dominant_gradient_angle is None
    assert len(stats.line_angle_histogram) == 8
    assert sum(stats.line_angle_histogram) == pytest.approx(1.0)


def test_analyze_context_ring_one_pixel_hole_never_raises():
    img = np.full((120, 160, 3), 128, np.uint8)
    hole = np.zeros((120, 160), np.uint8)
    hole[60, 80] = 255

    stats = analyze_context_ring(img, hole)

    for value in (stats.ring_color_std, stats.texture_energy, stats.line_density):
        assert 0.0 <= value <= 1.0
    assert stats.dominant_gradient_angle is None or 0.0 <= stats.dominant_gradient_angle < math.pi
    assert len(stats.line_angle_histogram) == 8


# ---------------------------------------------------------------------------
# structured scenes (checkerboard -> §14.5 routing)
# ---------------------------------------------------------------------------
def test_checkerboard_ring_shows_two_dominant_line_bins():
    img, hole = _checkerboard_scene()
    stats = analyze_context_ring(img, hole)

    assert stats.line_density > 0.05
    hist = np.asarray(stats.line_angle_histogram)
    assert hist.sum() == pytest.approx(1.0, abs=1e-6)
    order = np.argsort(hist)[::-1]
    # The two strongest orientation bins are the 0-degree and 90-degree ones.
    assert abs(int(order[0]) - int(order[1])) == 4
    assert hist[order[0]] > 0.3


def test_checkerboard_big_hole_is_not_routed_to_telea():
    img, hole = _checkerboard_scene()
    stats = analyze_context_ring(img, hole)
    plan = plan_reconstruction(stats, int(cv2.countNonZero(hole)), img.shape[0] * img.shape[1])

    assert plan.recommended_engine != "telea"
    assert plan.recommended_engine in {"lama", "auto_lama_multi", "hosted"}
    assert plan.reason.strip()


# ---------------------------------------------------------------------------
# plan_reconstruction routing table (§14.5)
# ---------------------------------------------------------------------------
def test_routing_tiny_hole_prefers_fast_telea():
    img, hole = _gradient_scene(hole_radius=12)  # ~452 px < 900
    stats = analyze_context_ring(img, hole)
    plan = plan_reconstruction(stats, int(cv2.countNonZero(hole)), img.shape[0] * img.shape[1])

    assert plan.category == "small_defect"
    assert plan.recommended_engine == "telea"
    assert plan.reason.strip()


def test_routing_medium_smooth_hole_still_takes_telea():
    img, hole = _gradient_scene(hole_radius=20)  # ~1257 px, ~1.6% of the image
    stats = analyze_context_ring(img, hole)
    plan = plan_reconstruction(stats, int(cv2.countNonZero(hole)), img.shape[0] * img.shape[1])

    assert plan.category == "smooth"
    assert plan.recommended_engine == "telea"
    assert plan.reason.strip()


def test_routing_large_smooth_hole_upgrades_to_lama():
    img, hole = _gradient_scene(w=160, h=160, hole_radius=35)  # ~15% of the image
    stats = analyze_context_ring(img, hole)
    plan = plan_reconstruction(stats, int(cv2.countNonZero(hole)), img.shape[0] * img.shape[1])

    assert plan.category == "smooth"
    assert plan.recommended_engine == "lama"
    assert plan.reason.strip()


def test_routing_blob_texture_prefers_lama():
    img, hole = _blob_texture_scene()
    stats = analyze_context_ring(img, hole)
    plan = plan_reconstruction(stats, int(cv2.countNonZero(hole)), img.shape[0] * img.shape[1])

    assert plan.category == "textured"
    assert plan.recommended_engine == "lama"
    assert "LaMa" in plan.reason
    # The texture evidence itself must back the decision.
    assert stats.texture_energy > 0.4
    assert stats.line_density < 0.12


# ---------------------------------------------------------------------------
# enforce_protected_pixels (§14.10)
# ---------------------------------------------------------------------------
def test_enforce_protected_pixels_outside_is_bit_identical():
    rng = np.random.default_rng(11)
    original = rng.integers(0, 256, (60, 80, 3), dtype=np.uint8)
    generated = rng.integers(0, 256, (60, 80, 3), dtype=np.uint8)
    hole = np.zeros((60, 80), np.uint8)
    hole[:, :40] = 255

    out = enforce_protected_pixels(original, generated, hole)

    # Everything right of the feather column is untouched original.
    assert np.array_equal(out[:, 40:], original[:, 40:])
    # Deep inside the hole is pure generated.
    assert np.array_equal(out[:, :38], generated[:, :38])
    # The feather column blends between the two.
    col = out[:, 39].astype(np.int64)
    lo = np.minimum(original[:, 39].astype(np.int64), generated[:, 39].astype(np.int64))
    hi = np.maximum(original[:, 39].astype(np.int64), generated[:, 39].astype(np.int64))
    assert np.all(col >= lo) and np.all(col <= hi)


def test_enforce_protected_pixels_feather_removes_the_hard_step():
    original = np.zeros((40, 60, 3), np.uint8)  # background: black everywhere
    generated = np.full((40, 60, 3), 255, np.uint8)  # fill is white
    hole = np.zeros((40, 60), np.uint8)
    hole[:, :40] = 255

    feathered = enforce_protected_pixels(original, generated, hole)
    hard = np.where(hole[:, :, None] > 0, generated, original)  # naive 1px cliff

    def max_step(image: np.ndarray) -> float:
        col_means = image.reshape(40, 60, 3).mean(axis=(0, 2))
        return float(np.abs(np.diff(col_means[35:46])).max())

    hard_step = max_step(hard)
    feathered_step = max_step(feathered)
    assert hard_step > 200.0  # sanity: the naive composite has a full-range step
    assert feathered_step < 0.75 * hard_step

    # Degenerate masks pass everything through unchanged.
    empty = np.zeros((40, 60), np.uint8)
    assert np.array_equal(enforce_protected_pixels(original, generated, empty), original)
    full = np.full((40, 60), 255, np.uint8)
    assert np.array_equal(enforce_protected_pixels(original, generated, full), generated)


def test_enforce_protected_pixels_rejects_mismatched_shapes():
    original = np.zeros((40, 60, 3), np.uint8)
    generated = np.zeros((40, 60, 3), np.uint8)
    with pytest.raises(ValueError):
        enforce_protected_pixels(original, np.zeros((30, 60, 3), np.uint8), np.zeros((40, 60), np.uint8))
    with pytest.raises(ValueError):
        enforce_protected_pixels(original, generated, np.zeros((30, 60), np.uint8))


# ---------------------------------------------------------------------------
# score_reconstruction / rank_reconstructions (§14.9)
# ---------------------------------------------------------------------------
def test_score_reconstruction_prefers_continued_stripes_over_flat_patch():
    img, hole = _stripe_scene()
    candidate_good = img.copy()  # stripes continue across the hole
    candidate_bad = img.copy()
    candidate_bad[hole > 0] = 130  # flat grey patch

    stats = analyze_context_ring(img, hole)
    good = score_reconstruction(img, candidate_good, hole, stats)
    bad = score_reconstruction(img, candidate_bad, hole, stats)

    for value in (good.seam, good.geometry, good.texture, good.context, good.artifacts, good.score,
                  bad.seam, bad.geometry, bad.texture, bad.context, bad.artifacts, bad.score):
        assert 0.0 <= value <= 1.0
    assert good.geometry > bad.geometry
    assert good.texture > bad.texture
    assert good.score > bad.score


def test_score_reconstruction_degenerate_hole_returns_neutral_scores():
    img, _hole = _stripe_scene()
    stats = analyze_context_ring(img, _hole)

    score = score_reconstruction(img, img, np.zeros(img.shape[:2], np.uint8), stats)

    assert isinstance(score, ReconstructionScore)
    for field in ("seam", "geometry", "texture", "context", "artifacts", "score"):
        assert getattr(score, field) == pytest.approx(0.5)


def test_rank_reconstructions_sorts_by_score_and_keeps_all_names():
    img, hole = _stripe_scene()
    stats = analyze_context_ring(img, hole)
    continued = img.copy()
    flat = img.copy()
    flat[hole > 0] = 130
    dark = img.copy()
    dark[hole > 0] = 20

    ranked = rank_reconstructions(
        img, [("telea", flat), ("lama", continued), ("hosted", dark)], hole, stats
    )

    names = [entry.engine for entry in ranked]
    assert names == ["lama", "telea", "hosted"] or set(names) == {"telea", "lama", "hosted"}
    scores = [entry.score for entry in ranked]
    assert scores == sorted(scores, reverse=True)
    assert names[0] == "lama"

    # Stability: equal candidates keep their input order.
    tied = rank_reconstructions(img, [("x", flat), ("y", flat)], hole, stats)
    assert [entry.engine for entry in tied] == ["x", "y"]
    assert tied[0].score == tied[1].score
