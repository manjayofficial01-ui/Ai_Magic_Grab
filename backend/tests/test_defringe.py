import numpy as np

from app.utils.image_ops import defringe_cutout_edges


def test_defringe_removes_pale_edge_and_never_grows_alpha():
    rgba = np.zeros((40, 40, 4), dtype=np.uint8)
    # Solid red object.
    rgba[10:30, 10:30] = [0, 0, 200, 255]
    # One-pixel pale fringe left by the background around the object.
    rgba[9, 10:30] = [190, 190, 255, 200]
    rgba[10:30, 9] = [190, 190, 255, 160]

    out = defringe_cutout_edges(rgba)

    assert out.shape == rgba.shape
    # The solid core is untouched.
    assert out[20, 20, 3] == 255
    assert tuple(out[20, 20, :3]) == (0, 0, 200)
    # No pixel gained alpha, and the halo row is gone.
    assert np.all(out[:, :, 3] <= rgba[:, :, 3])
    assert out[9, 20, 3] == 0
    # Surviving edge colours come from the object, not from the pale background.
    assert int(out[9, 20, 2]) > int(out[9, 20, 0]) + 40


def test_defringe_keeps_a_fully_transparent_cutout_unchanged():
    rgba = np.zeros((12, 12, 4), dtype=np.uint8)
    out = defringe_cutout_edges(rgba)
    assert np.array_equal(out, rgba)
