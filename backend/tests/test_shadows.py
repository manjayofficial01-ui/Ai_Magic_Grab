"""Tests for the synthetic shadow + lighting harmonization service (report §16).

All scenes are synthetic numpy/cv2 images; nothing touches the network.
"""

import cv2
import numpy as np

from app.services.shadows import (
    detect_support_surface,
    estimate_light_direction,
    harmonize_lighting,
    synthesize_shadow,
)


def _floor_scene() -> tuple[np.ndarray, np.ndarray]:
    """Light plate, a white box standing on a dark floor whose edge is y=140."""
    image = np.full((160, 160, 3), 200, np.uint8)
    image[140:, :] = 90  # floor with a strong horizontal edge at y=140
    image[60:140, 60:110] = 220  # the object, resting on the floor
    mask = np.zeros((160, 160), np.uint8)
    mask[60:140, 60:110] = 255
    return image, mask


def _gradient_scene() -> tuple[np.ndarray, np.ndarray]:
    """Smooth vertical gradient with the same box pasted in — no floor edge."""
    column = np.linspace(30, 230, 160).astype(np.uint8)
    image = np.repeat(column[:, None], 160, axis=1)
    image = np.repeat(image[:, :, None], 3, axis=2).astype(np.uint8)
    image[60:140, 60:110] = 220  # paste the object; its own edges don't count
    mask = np.zeros((160, 160), np.uint8)
    mask[60:140, 60:110] = 255
    return image, mask


def _l_mean(bgr: np.ndarray, visible: np.ndarray | None = None) -> float:
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    channel = lab[..., 0].astype(np.float32)
    if visible is None:
        return float(channel.mean())
    return float(channel[visible].mean())


def test_estimate_light_direction_uses_dark_region_to_the_right():
    image = np.full((160, 160, 3), 200, np.uint8)
    image[60:120, 50:101] = 255  # bright object
    image[70:111, 105:146] = 60  # clearly darker patch just to its right
    mask = np.zeros((160, 160), np.uint8)
    mask[60:120, 50:101] = 255

    direction, confidence = estimate_light_direction(image, mask)

    assert np.isfinite(direction)
    assert -90.0 < direction < 90.0  # points right-ish, away from the left
    assert 0.0 < confidence <= 1.0


def test_estimate_light_direction_falls_back_on_blank_background():
    image = np.full((120, 120, 3), 180, np.uint8)
    mask = np.zeros((120, 120), np.uint8)
    mask[40:80, 40:80] = 255

    direction, confidence = estimate_light_direction(image, mask)  # must not raise

    assert np.isfinite(direction)
    assert 0.0 <= confidence <= 1.0


def test_detect_support_surface_finds_floor_line():
    image, mask = _floor_scene()

    support_y = detect_support_surface(image, mask)

    assert support_y is not None
    assert abs(support_y - 140.0) <= 8.0


def test_detect_support_surface_rejects_floating_object_on_gradient():
    image, mask = _gradient_scene()

    support_y = detect_support_surface(image, mask)

    assert support_y is None


def test_synthesize_shadow_default_params_on_floor():
    image, mask = _floor_scene()

    result = synthesize_shadow(image, mask)

    assert result.rgba.shape == (160, 160, 4)
    assert result.rgba.dtype == np.uint8
    assert result.rgba[:, :, :3].max() == 0  # shadow pixels are pure black
    assert result.params.source == "synthetic_contact"
    assert result.params.support_y is not None
    assert result.note
    alpha = result.rgba[:, :, 3]
    # Alpha is zero inside the eroded object silhouette.
    eroded = cv2.erode(mask, np.ones((5, 5), np.uint8))
    assert int(alpha[eroded > 0].max(initial=0)) == 0
    # Peak opacity lands near 0.55 * 0.8 of full scale.
    peak = int(alpha.max())
    assert 12 < peak <= 153


def test_synthesize_shadow_direction_zero_casts_right():
    image, mask = _floor_scene()

    result = synthesize_shadow(image, mask, direction_deg=0.0)

    ys, xs = np.nonzero(mask > 127)
    object_cx = float(xs.mean())
    sy, sx = np.nonzero(result.rgba[:, :, 3] > 16)
    assert sx.size > 0
    assert float(sx.mean()) > object_cx  # shadow displaced to the right


def test_synthesize_shadow_strength_zero_has_no_alpha():
    image, mask = _floor_scene()

    result = synthesize_shadow(image, mask, strength=0.0)

    assert result.rgba.shape == (160, 160, 4)
    assert int(result.rgba[:, :, 3].max()) == 0


def test_synthesize_shadow_softness_controls_spread():
    image, mask = _floor_scene()

    tight = synthesize_shadow(image, mask, direction_deg=0.0, softness_px=2.0)
    soft = synthesize_shadow(image, mask, direction_deg=0.0, softness_px=30.0)

    tight_alpha = tight.rgba[:, :, 3]
    soft_alpha = soft.rgba[:, :, 3]
    tight_mid = int(np.count_nonzero((tight_alpha > 0) & (tight_alpha < 241)))
    soft_mid = int(np.count_nonzero((soft_alpha > 0) & (soft_alpha < 241)))
    assert soft_mid > tight_mid > 0


def test_synthesize_shadow_on_gradient_is_estimated_cast():
    image, mask = _gradient_scene()

    result = synthesize_shadow(image, mask)  # must not raise

    assert result.params.source == "estimated_cast"
    assert result.params.support_y is None


def test_harmonize_lighting_moves_luma_toward_background():
    cutout = np.zeros((60, 50, 4), np.uint8)
    cutout[:, :, :3] = 255  # white object: L* ≈ 100
    cutout[:, :, 3] = 255
    background = np.full((160, 160, 3), 60, np.uint8)  # dark plate: L* ≈ 25
    bbox = (40, 50, 130, 130)

    out = harmonize_lighting(cutout, background, bbox, strength=0.5)

    visible = cutout[:, :, 3] > 0
    l_cut = _l_mean(cutout[:, :, :3], visible)
    l_bg = _l_mean(background[50:130, 40:130])
    l_out = _l_mean(out[:, :, :3], visible)
    assert abs(l_bg - l_cut) >= 25  # scenario premise: a big luminance gap
    moved = abs(l_out - l_cut) / abs(l_bg - l_cut)
    assert moved >= 0.3
    assert (l_out - l_cut) * (l_bg - l_cut) > 0  # moved toward the background
    assert np.array_equal(out[:, :, 3], cutout[:, :, 3])  # alpha bit-identical


def test_harmonize_lighting_strength_zero_is_identity():
    cutout = np.zeros((40, 30, 4), np.uint8)
    cutout[5:35, 5:25, :3] = 180
    cutout[5:35, 5:25, 3] = 255
    background = np.full((100, 100, 3), 40, np.uint8)

    out = harmonize_lighting(cutout, background, (10, 10, 90, 90), strength=0.0)

    assert np.array_equal(out, cutout)


def test_harmonize_lighting_degenerate_bbox_returns_copy():
    cutout = np.zeros((40, 30, 4), np.uint8)
    cutout[5:35, 5:25, :3] = 180
    cutout[5:35, 5:25, 3] = 255
    background = np.full((100, 100, 3), 40, np.uint8)

    out = harmonize_lighting(cutout, background, (500, 500, 620, 620))

    assert np.array_equal(out, cutout)


def test_functions_tolerate_degenerate_inputs():
    tiny = np.full((1, 1, 3), 128, np.uint8)
    tiny_mask = np.full((1, 1), 255, np.uint8)
    empty_mask = np.zeros((32, 32), np.uint8)
    plain = np.full((32, 32, 3), 100, np.uint8)

    direction, confidence = estimate_light_direction(tiny, tiny_mask)
    assert np.isfinite(direction) and 0.0 <= confidence <= 1.0
    direction, confidence = estimate_light_direction(plain, empty_mask)
    assert np.isfinite(direction) and confidence == 0.0

    assert detect_support_surface(tiny, tiny_mask) is None
    assert detect_support_surface(plain, empty_mask) is None

    result = synthesize_shadow(plain, empty_mask)
    assert result.rgba.shape == (32, 32, 4)
    assert int(result.rgba[:, :, 3].max()) == 0
    result = synthesize_shadow(tiny, tiny_mask)
    assert result.rgba.shape == (1, 1, 4)
    result = synthesize_shadow(plain, np.zeros((8, 8), np.uint8))  # shape mismatch
    assert result.rgba.shape == (32, 32, 4)

    cutout = np.zeros((1, 1, 4), np.uint8)
    cutout[:, :, :3] = 200
    cutout[:, :, 3] = 255
    out = harmonize_lighting(cutout, tiny, (0, 0, 1, 1), strength=0.5)
    assert out.shape == (1, 1, 4)
    out = harmonize_lighting(cutout, tiny, (5, 5, 2, 2))
    assert np.array_equal(out, cutout)
