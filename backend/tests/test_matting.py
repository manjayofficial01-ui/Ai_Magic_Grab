"""Tests for the §13 alpha-matting refinement stage (app.services.matting)."""

import cv2
import numpy as np
import pytest

from app.services.matting import (
    MATTE_NOTE_REFINED,
    MattingReport,
    build_adaptive_trimap,
    estimate_local_blur,
    guided_filter_alpha,
    recover_foreground_color,
    refine_cutout,
)
from app.utils.image_ops import MATTE_NOTE_GEOMETRY


def _solid_square_image(size: int = 220, lo: int = 30, hi: int = 180) -> tuple[np.ndarray, np.ndarray]:
    """A sharp manufactured edge: bright square on a flat background."""
    image = np.full((size, size, 3), lo, dtype=np.uint8)
    mask = np.zeros((size, size), dtype=np.uint8)
    mask[40:180, 30:190] = 255
    image[mask > 0] = hi
    return image, mask


def _envelope(mask: np.ndarray) -> np.ndarray:
    return cv2.dilate(np.where(mask > 127, 255, 0).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7)))


def _solid_core(mask: np.ndarray) -> np.ndarray:
    return cv2.erode(np.where(mask > 127, 255, 0).astype(np.uint8), np.ones((3, 3), np.uint8))


def test_estimate_local_blur_sharp_vs_blurred():
    image, mask = _solid_square_image()
    sharp = estimate_local_blur(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), mask)
    assert 1.0 <= sharp < 3.0

    blob = np.zeros((220, 220), dtype=np.uint8)
    cv2.circle(blob, (110, 110), 45, 255, -1)
    soft_image = cv2.GaussianBlur(blob, (0, 0), 6)
    blurred = estimate_local_blur(soft_image, blob)
    assert blurred > 11.0


def test_estimate_local_blur_degenerate_never_raises():
    assert estimate_local_blur(np.zeros((40, 40), dtype=np.uint8), np.zeros((40, 40), dtype=np.uint8)) == 3.0
    assert estimate_local_blur(np.full((30, 30, 3), 128, dtype=np.uint8), np.zeros((30, 30), dtype=np.uint8)) == 3.0
    assert 1.0 <= estimate_local_blur(np.full((60, 60), 100, dtype=np.uint8), np.ones((60, 60), dtype=np.uint8) * 255) <= 40.0


def test_build_adaptive_trimap_values_and_thin_protection():
    image, mask = _solid_square_image()
    trimap = build_adaptive_trimap(mask, image)
    assert trimap.shape == mask.shape and trimap.dtype == np.uint8
    assert set(np.unique(trimap)).issubset({0, 128, 255})
    assert np.count_nonzero(trimap == 128) > 0
    assert np.all(trimap[trimap == 255] <= mask[trimap == 255])
    assert np.all(trimap[mask > 127] > 0)

    # A 3px isolated stroke is a thin structure: it must stay known-FG.
    stroke = np.zeros((160, 160), dtype=np.uint8)
    cv2.line(stroke, (20, 140), (140, 25), 255, 3)
    stroke_trimap = build_adaptive_trimap(stroke, np.full((160, 160, 3), 90, dtype=np.uint8))
    assert np.all(stroke_trimap[stroke > 0] == 255)


def test_guided_filter_alpha_constraints():
    image, mask = _solid_square_image(size=140)
    trimap = build_adaptive_trimap(mask, image)
    alpha = guided_filter_alpha(image, trimap, radius=8, eps=1e-3)
    assert alpha.dtype == np.float32
    assert float(alpha.min()) >= 0.0 and float(alpha.max()) <= 1.0
    assert np.all(alpha[trimap == 255] == 1.0)
    assert np.all(alpha[trimap == 0] == 0.0)


def test_recover_foreground_color_unmixes_known_background():
    fg = np.array([30.0, 40.0, 200.0])
    bg = np.array([160.0, 170.0, 180.0])
    image = np.zeros((8, 8, 3), dtype=np.uint8)
    image[:] = bg.astype(np.uint8)
    image[2:6, 2:6] = fg.astype(np.uint8)
    alpha = np.zeros((8, 8), dtype=np.float32)
    alpha[2:6, 2:6] = 1.0
    alpha[2:6, 2:6] = 1.0
    # One genuinely mixed pixel at 50%.
    mixed = (0.5 * fg + 0.5 * bg).astype(np.uint8)
    image[4, 4] = mixed
    alpha[4, 4] = 0.5

    out = recover_foreground_color(image, alpha, background_bgr=bg[None, None, :].repeat(8, axis=0).repeat(8, axis=1))
    assert out.dtype == np.uint8 and out.shape == image.shape
    # Solid pixels keep the original colour, the mixed pixel is unmixed to fg.
    assert np.allclose(out[2, 2].astype(np.float32), fg, atol=1.0)
    assert np.allclose(out[4, 4].astype(np.float32), fg, atol=12.0)


def test_sharp_square_is_near_binary_without_halo():
    image, mask = _solid_square_image()
    boundary = int(np.count_nonzero(mask & ~_solid_core(mask)))
    assert boundary > 100

    for quality in ("balanced", "ultra"):
        alpha, colour, note, report = refine_cutout(image, mask, quality=quality)
        assert alpha.dtype == np.uint8 and colour.dtype == np.uint8
        assert alpha.shape == mask.shape and colour.shape == image.shape
        mid = int(np.count_nonzero((alpha > 8) & (alpha < 247)))
        assert mid < 0.04 * boundary
        # Support stays inside the dilate(mask, 3px) envelope; core stays solid.
        assert int(np.count_nonzero((alpha > 0) & (_envelope(mask) == 0))) == 0
        assert np.all(alpha[_solid_core(mask) > 0] > 250)
        assert int(np.count_nonzero(alpha)) >= 25
        assert report.halo_detected is False
        assert isinstance(report, MattingReport)


def test_blurred_blob_ramp_and_band_growth():
    h, w = 220, 220
    xs = np.linspace(0, 1, w, dtype=np.float32)
    base = (90 + 60 * xs)[None, :, None]
    image = np.repeat(base, h, axis=0).repeat(3, axis=2).astype(np.uint8)
    image[:, :, 0] = np.clip(image[:, :, 0].astype(np.int32) + 25, 0, 255).astype(np.uint8)
    cv2.circle(image, (110, 110), 45, (30, 40, 190), -1)
    image = cv2.GaussianBlur(image, (0, 0), 6)

    mask = np.zeros((h, w), dtype=np.uint8)
    cv2.circle(mask, (110, 110), 45, 255, -1)

    sharp_image, sharp_mask = _solid_square_image()
    _, _, _, sharp_report = refine_cutout(sharp_image, sharp_mask, quality="balanced")

    alpha, colour, note, report = refine_cutout(image, mask, quality="balanced")
    assert note == MATTE_NOTE_REFINED
    assert int(np.count_nonzero((alpha > 8) & (alpha < 247))) > 100

    # Ordered ramp: mean alpha per boundary-distance ring never grows outward.
    dist_in = cv2.distanceTransform(mask, cv2.DIST_L2, 5)
    dist_out = cv2.distanceTransform(cv2.bitwise_not(mask), cv2.DIST_L2, 5)
    d = np.rint(dist_out - dist_in).astype(np.int32)
    means = []
    for k in range(-3, 4):
        ring = d == k
        if k == 0:
            # Boundary pixels have equal inside/outside distance, so the
            # rounded difference lands on 0 for none of them; there is no
            # "zero ring" to average.
            assert int(np.count_nonzero(ring)) == 0
            continue
        assert int(np.count_nonzero(ring)) > 0
        means.append(float(alpha[ring].mean()))
    for prev, cur in zip(means, means[1:]):
        assert cur <= prev + 2.0
    assert means[0] > means[-1] + 40.0

    assert report.trimap_bg_radius > sharp_report.trimap_bg_radius
    assert report.trimap_fg_radius > sharp_report.trimap_fg_radius
    assert report.unknown_fraction > sharp_report.unknown_fraction


def test_thin_stroke_survives_refinement():
    image = np.full((200, 200, 3), (185, 180, 175), dtype=np.uint8)
    mask = np.zeros((200, 200), dtype=np.uint8)
    cv2.circle(mask, (60, 120), 30, 255, -1)
    cv2.line(mask, (75, 110), (175, 30), 255, 3)
    image[mask > 0] = (20, 25, 190)

    stroke_only = np.zeros((200, 200), dtype=np.uint8)
    cv2.line(stroke_only, (75, 110), (175, 30), 255, 3)
    stroke_px = stroke_only > 0
    total = int(np.count_nonzero(stroke_px))

    alpha, _colour, _note, _report = refine_cutout(image, mask, quality="balanced")
    kept = int(np.count_nonzero(stroke_px & (alpha > 8)))
    assert kept >= 0.6 * total

    # The same stroke on its own (no blob) must also survive the matte.
    stroke_image = np.full((200, 200, 3), (185, 180, 175), dtype=np.uint8)
    stroke_image[stroke_px] = (20, 25, 190)
    alpha2, _c2, _n2, _r2 = refine_cutout(stroke_image, stroke_only, quality="balanced")
    assert int(np.count_nonzero(stroke_px & (alpha2 > 8))) >= 0.6 * total


def test_green_screen_recovery_reduces_fringe():
    image = np.full((200, 200, 3), (40, 255, 40), dtype=np.uint8)
    cv2.circle(image, (100, 100), 40, (30, 30, 200), -1)
    image = cv2.GaussianBlur(image, (0, 0), 3)
    mask = np.zeros((200, 200), dtype=np.uint8)
    cv2.circle(mask, (100, 100), 40, 255, -1)

    alpha, colour, _note, report = refine_cutout(image, mask, quality="ultra")
    soft = (alpha > 25) & (alpha < 230)
    assert int(np.count_nonzero(soft)) >= 50

    def green_excess(plane: np.ndarray) -> float:
        f = plane.astype(np.float32)
        return float((f[:, :, 1] - 0.5 * (f[:, :, 0] + f[:, :, 2]))[soft].mean())

    raw = green_excess(image)
    recovered = green_excess(colour)
    assert raw > 40.0
    assert recovered < 0.7 * raw
    assert isinstance(report.halo_detected, bool)


def test_noise_mask_invariants_and_degenerate_masks():
    rng = np.random.default_rng(12)
    image = rng.integers(0, 256, size=(170, 190, 3), dtype=np.uint8)
    mask = np.zeros((170, 190), dtype=np.uint8)
    for centre, axes in (((40, 35), (18, 14)), ((45, 120), (22, 16)), ((130, 50), (15, 20)), ((145, 135), (20, 12))):
        cv2.ellipse(mask, centre, axes, 0, 0, 360, 255, -1)
    cv2.line(mask, (80, 165), (150, 100), 255, 2)
    num_labels, _labels, stats, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    assert num_labels - 1 == 5

    alpha, colour, _note, report = refine_cutout(image, mask, quality="balanced")
    assert alpha.dtype == np.uint8 and colour.dtype == np.uint8
    assert alpha.shape == mask.shape and colour.shape == image.shape
    assert int(np.count_nonzero((alpha > 0) & (_envelope(mask) == 0))) == 0
    assert np.all(alpha[_solid_core(mask) > 0] > 250)
    assert int(np.count_nonzero(alpha)) >= 25
    assert isinstance(report, MattingReport)

    # Degenerate masks never raise and take the geometry path.
    empty = np.zeros_like(mask)
    a0, c0, note0, rep0 = refine_cutout(image, empty, quality="balanced")
    assert int(np.count_nonzero(a0)) == 0 and note0 == MATTE_NOTE_GEOMETRY
    assert rep0.unknown_fraction == 0.0

    tiny = np.zeros((60, 60), dtype=np.uint8)
    tiny[20:24, 20:25] = 255  # 20 px < 25 px threshold
    a1, _c1, note1, _r1 = refine_cutout(image[0:60, 0:60], tiny, quality="balanced")
    assert note1 == MATTE_NOTE_GEOMETRY
    assert int(np.count_nonzero(a1)) >= 25

    with pytest.raises(ValueError):
        refine_cutout(image, mask, quality="nope")
    with pytest.raises(ValueError):
        refine_cutout(image, mask[0:80, :])


def test_instant_quality_is_binary_dominated():
    image, mask = _solid_square_image(size=260)
    mask = np.zeros((260, 260), dtype=np.uint8)
    mask[25:235, 25:235] = 255
    image[mask > 0] = 180

    alpha, colour, note, report = refine_cutout(image, mask, quality="instant")
    assert note == MATTE_NOTE_GEOMETRY
    assert alpha.dtype == np.uint8 and colour.dtype == np.uint8
    zone = _envelope(mask) > 0
    binary = int(np.count_nonzero(((alpha == 0) | (alpha == 255))[zone]))
    total = int(np.count_nonzero(zone))
    assert binary / total >= 0.95
    assert int(np.count_nonzero((alpha > 0) & (zone == 0))) == 0
    assert np.all(alpha[_solid_core(mask) > 0] > 250)
