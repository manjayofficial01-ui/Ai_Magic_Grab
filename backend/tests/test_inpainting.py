"""Background reconstruction engine: quality, invariants, fallbacks and contracts.

Stable test IDs:
- TC-INPAINT-INVARIANT  only the hole is rewritten, whatever the engine
- TC-INPAINT-QUALITY    LaMa continues the background where Telea smears it
- TC-INPAINT-WINDOWS    every hole gets a window shaped like it
- TC-INPAINT-CACHE      an unchanged hole is solved once, and only for its own picture
- TC-INPAINT-FALLBACK   a missing or broken model never fails a grab
- TC-INPAINT-PINNED     model threads are pinned to performance cores
- TC-INPAINT-DOWNLOAD   a model is only ever used after its SHA-256 matches
- TC-INPAINT-FLUX-ERASE FLUX Erase is called as documented and polled on its own host
"""

from __future__ import annotations

import asyncio
import base64
import json
from pathlib import Path

import cv2
import httpx
import numpy as np
import pytest
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from app.schemas.project import InpaintMode
from app.services import inpainting, lama_runtime
from app.services.inpainting import (
    FluxEraseInpaintingService,
    FluxFillInpaintingService,
    InpaintingError,
    LamaInpaintingService,
    LamaUnavailableError,
    TeleaInpaintingService,
    build_inpainting_service,
    inpainting_status,
    reset_lama_runtime,
)
from app.services.lama_runtime import LamaEngine, LamaRuntime, blend_hole
from app.utils.image_ops import encode_mask_png, encode_png

TEAL = (20, 160, 152)
INK = (30, 30, 30)


def _run(coro: object) -> object:
    return asyncio.run(coro)  # type: ignore[arg-type]


def _poster(radius: int = 10) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """A poster, its true background, the mask of what was grabbed, and the gap.

    The background is a soft gradient under a dot grid, which is where a
    diffusion fill smears and a learned one continues the pattern. The gap is
    the mask dilated by the app's own radius, as in a real grab.
    """
    height, width = 300, 400
    ramp = np.linspace(232, 246, width, dtype=np.float32)
    background = np.zeros((height, width, 3), np.uint8)
    background[..., 0] = (ramp + 10).astype(np.uint8)
    background[..., 1] = (ramp + 4).astype(np.uint8)
    background[..., 2] = ramp.astype(np.uint8)
    for y in range(12, height, 24):
        for x in range(12, width, 24):
            background[y : y + 3, x : x + 3] = 214
    image = background.copy()
    cv2.rectangle(image, (150, 110), (250, 190), TEAL, -1)
    mask = np.zeros((height, width), np.uint8)
    cv2.rectangle(mask, (150, 110), (250, 190), 255, -1)
    return image, background, mask, inpainting.OpenCVMaskDilator.dilate(mask, radius)


def _backdrop(height: int, width: int, colour: tuple[int, int, int]) -> np.ndarray:
    """A plain colour under the same dot grid."""
    image = np.empty((height, width, 3), np.uint8)
    image[:] = colour
    for y in range(12, height, 24):
        for x in range(12, width, 24):
            image[y : y + 3, x : x + 3] = tuple(max(0, c - 18) for c in colour)
    return image


def _miss(image: np.ndarray, truth: np.ndarray, region: np.ndarray) -> float:
    """Mean error against the true background, in grey levels."""
    return float(np.abs(image[region].astype(np.float32) - truth[region].astype(np.float32)).mean())


def _telea(image: np.ndarray, mask: np.ndarray, radius: int = 10) -> np.ndarray:
    return TeleaInpaintingService()._inpaint_sync(image, mask, radius)[0]


@pytest.fixture(scope="module")
def engine() -> LamaEngine:
    path = lama_runtime.resolve_model_path()
    if path is None:
        pytest.skip("the bundled LaMa model is not present")
    return LamaEngine(LamaRuntime(lama_runtime.read_verified_model(path)))


@pytest.fixture(autouse=True)
def _empty_cache():
    """The hole cache is global to the process; no test inherits another's answer."""
    yield
    lama_runtime.clear_cache()


@pytest.fixture()
def fresh_runtime():
    """A per-test model state, so one test's failure is never another's answer."""
    reset_lama_runtime()
    yield
    reset_lama_runtime()


# --------------------------------------------------------------------------- quality


def test_lama_rebuilds_the_background_and_touches_nothing_else(engine: LamaEngine) -> None:
    """TC-INPAINT-INVARIANT, TC-INPAINT-QUALITY: the gap is filled; the rest is bit-identical."""
    poster, truth, mask, gap = _poster()
    hole = gap > 0

    result = engine.inpaint(poster, gap)

    assert result.shape == poster.shape
    assert np.array_equal(result[~hole], poster[~hole]), "a pixel outside the gap was rewritten"
    assert _miss(result, truth, hole) < _miss(poster, truth, hole) / 8


def test_lama_beats_telea_on_a_textured_background(engine: LamaEngine) -> None:
    """TC-INPAINT-QUALITY: the learned fill is closer to the real background than the diffusion fill."""
    poster, truth, mask, gap = _poster()
    hole = gap > 0
    lama = _miss(engine.inpaint(poster, gap), truth, hole)
    telea = _miss(_telea(poster, mask), truth, hole)
    assert lama < telea * 0.6, f"LaMa {lama:.2f} vs Telea {telea:.2f}"


@pytest.mark.parametrize("radius", [0, 10])
def test_a_gap_fills_as_well_without_dilation(engine: LamaEngine, radius: int) -> None:
    """TC-INPAINT-QUALITY: at radius 0 the removed object's own edge borders the gap.

    Resampling the window smeared that edge into a thin ring the model took for
    the surroundings, and the fill came out a patch of the object's colour.
    """
    poster, truth, mask, _ = _poster(radius)
    gap = mask if radius == 0 else inpainting.OpenCVMaskDilator.dilate(mask, radius)
    result = engine.inpaint(poster, gap)
    assert _miss(result, truth, gap > 0) < 5, f"radius {radius}"


def test_a_flat_background_comes_back_flat_at_radius_zero(engine: LamaEngine) -> None:
    """TC-INPAINT-QUALITY: a fill on one colour must not drift into a patch of another."""
    light = (242, 246, 252)
    poster = np.full((300, 400, 3), light, np.uint8)
    mask = np.zeros(poster.shape[:2], np.uint8)
    cv2.rectangle(mask, (150, 110), (250, 190), 255, -1)
    poster[mask > 0] = TEAL

    result = engine.inpaint(poster, mask)

    worst = int(np.abs(result[mask > 0].astype(int) - np.array(light, int)).max())
    assert worst <= 12, f"a pixel of the fill is {worst} levels off the background"


def test_a_gap_on_the_image_corner_is_filled_like_any_other(engine: LamaEngine) -> None:
    """TC-INPAINT-QUALITY: the window is not slid into the image, so the gap keeps
    picture on every side and the model does not invent a patch in the corner."""
    truth = _backdrop(300, 400, (236, 240, 246))
    mask = np.zeros(truth.shape[:2], np.uint8)
    cv2.rectangle(mask, (0, 0), (80, 60), 255, -1)
    gap = inpainting.OpenCVMaskDilator.dilate(mask, 10)
    poster = truth.copy()
    poster[mask > 0] = (30, 30, 140)

    result = engine.inpaint(poster, gap)

    assert np.array_equal(result[gap == 0], poster[gap == 0])
    assert _miss(result, truth, gap > 0) < 5


def test_an_object_inside_another_holes_box_stays_removed(engine: LamaEngine) -> None:
    """TC-INPAINT-INVARIANT: two hole groups whose boxes overlap are both filled.

    A U-shaped object and a separate one inside it are solved by two windows
    whose boxes overlap. The later fill used to lay the original pixels back
    over the earlier one, and the inner object reappeared in the plate.
    """
    truth = _backdrop(500, 500, (236, 240, 246))
    mask = np.zeros(truth.shape[:2], np.uint8)
    for (x0, y0), (x1, y1) in (((100, 100), (124, 380)), ((376, 100), (400, 380)), ((100, 376), (400, 400))):
        cv2.rectangle(mask, (x0, y0), (x1, y1), 255, -1)
    cv2.rectangle(mask, (205, 102), (225, 122), 255, -1)
    gap = inpainting.OpenCVMaskDilator.dilate(mask, 10)
    poster = truth.copy()
    poster[mask > 0] = INK
    windows, labels = lama_runtime.plan_windows(gap)
    assert len(windows) == 2, "the inner object must be solved by a window of its own"

    result = engine.inpaint(poster, gap)

    for window in windows:
        group = labels == window.cluster
        assert not (result[group] == INK).all(axis=1).any(), "part of a removed object is still in the plate"
        assert _miss(result, truth, group) < 6


@pytest.mark.parametrize("width", [1, 3, 8])
def test_a_thin_line_is_replaced_not_tinted(engine: LamaEngine, width: int) -> None:
    """TC-INPAINT-QUALITY: a hairline is thinner than any seam fade could be."""
    light = (242, 246, 252)
    poster = np.full((300, 500, 3), light, np.uint8)
    mask = np.zeros(poster.shape[:2], np.uint8)
    cv2.line(mask, (60, 150), (440, 140), 255, width)
    poster[mask > 0] = INK

    result = engine.inpaint(poster, mask)

    filled = result[mask > 0].astype(int)
    assert filled.min() >= light[0] - 12, f"a {width}px line left as dark as {filled.min()}"
    assert np.array_equal(result[mask == 0], poster[mask == 0])


def test_a_single_pixel_of_hole_is_filled(engine: LamaEngine) -> None:
    """TC-INPAINT-WINDOWS: a lone pixel is a hole too, not rounding noise."""
    light = (242, 246, 252)
    poster = np.full((200, 200, 3), light, np.uint8)
    mask = np.zeros(poster.shape[:2], np.uint8)
    mask[37, 41] = 255
    poster[37, 41] = INK

    result = engine.inpaint(poster, mask)

    assert abs(int(result[37, 41, 0]) - light[0]) <= 12
    assert np.count_nonzero(result != poster) == 3


def test_a_window_that_runs_past_the_image_fills_the_far_corner(engine: LamaEngine) -> None:
    """TC-INPAINT-INVARIANT: a picture smaller than its window is mirrored around it."""
    truth = _backdrop(120, 150, (236, 240, 246))
    mask = np.zeros(truth.shape[:2], np.uint8)
    cv2.rectangle(mask, (0, 0), (50, 40), 255, -1)
    gap = inpainting.OpenCVMaskDilator.dilate(mask, 10)
    poster = truth.copy()
    poster[mask > 0] = (30, 30, 140)

    result = engine.inpaint(poster, gap)

    assert np.array_equal(result[gap == 0], poster[gap == 0])
    assert _miss(result, truth, gap > 0) < 5


# --------------------------------------------------------------------------- cache


def test_an_unchanged_gap_is_solved_once(engine: LamaEngine, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-CACHE: the plate is rebuilt after every grab; solved holes are not solved again."""
    truth = _backdrop(900, 1200, (236, 240, 246))
    first_mask = np.zeros(truth.shape[:2], np.uint8)
    cv2.rectangle(first_mask, (300, 300), (420, 400), 255, -1)
    second_mask = np.zeros(truth.shape[:2], np.uint8)
    cv2.rectangle(second_mask, (900, 650), (980, 730), 255, -1)
    poster = truth.copy()
    poster[first_mask > 0] = INK
    poster[second_mask > 0] = TEAL
    passes: list[int] = []
    real = LamaRuntime.infer

    def counting(self: LamaRuntime, *args: object, **kwargs: object) -> np.ndarray:
        passes.append(1)
        return real(self, *args, **kwargs)

    monkeypatch.setattr(LamaRuntime, "infer", counting)
    first = engine.inpaint(poster, first_mask)
    assert len(passes) == 1

    # The new hole is far from the first one's window, so that one is reused.
    both = engine.inpaint(poster, first_mask | second_mask)
    assert len(passes) == 2
    assert np.array_equal(both[280:420, 280:440], first[280:420, 280:440])

    again = engine.inpaint(poster, first_mask | second_mask)
    assert len(passes) == 2 and np.array_equal(again, both)


def test_a_solved_gap_is_never_reused_for_another_picture(engine: LamaEngine) -> None:
    """TC-INPAINT-CACHE: two posters from one template hold the same hole at the same place."""
    mask = np.zeros((300, 400), np.uint8)
    cv2.rectangle(mask, (150, 110), (250, 190), 255, -1)
    light, pink = _backdrop(300, 400, (236, 240, 246)), _backdrop(300, 400, (235, 150, 210))
    first, second = light.copy(), pink.copy()
    first[mask > 0] = TEAL
    second[mask > 0] = TEAL
    hole = mask > 0

    engine.inpaint(first, mask)
    result = engine.inpaint(second, mask)

    assert _miss(result, pink, hole) < 8, "the fill is the first picture's, not this one's"
    assert _miss(result, light, hole) > 40


# --------------------------------------------------------------------------- windows


def _rectangles(shape: tuple[int, int], boxes: list[tuple[int, int, int, int]]) -> np.ndarray:
    mask = np.zeros(shape, np.uint8)
    for x0, y0, x1, y1 in boxes:
        cv2.rectangle(mask, (x0, y0), (x1, y1), 255, -1)
    return mask


def test_far_apart_holes_get_a_window_each() -> None:
    """TC-INPAINT-WINDOWS: distant holes are solved separately, each near full detail."""
    mask = _rectangles((1000, 1600), [(100, 100, 200, 200), (1300, 700, 1450, 900)])
    windows, labels = lama_runtime.plan_windows(mask)
    assert len(windows) == 2
    assert set(np.unique(labels)) == {0, 1, 2}
    for window in windows:
        ys, xs = np.nonzero(labels == window.cluster)
        assert window.x <= xs.min() and xs.max() < window.x + window.width
        assert window.y <= ys.min() and ys.max() < window.y + window.height


def test_a_window_is_shaped_like_its_hole_and_keeps_it_centred() -> None:
    """TC-INPAINT-WINDOWS: a line of text gets a thin window near the picture's own resolution.

    A square window around a wide thin hole has to be shrunk hard for the model,
    and the fill came out blurred: under half the true texture energy.
    """
    mask = _rectangles((640, 960), [(71, 45, 509, 112)])  # a title, dilated
    (window,), labels = lama_runtime.plan_windows(mask)

    assert window.width % 8 == 0 and window.height % 8 == 0
    assert window.width >= 439 + 2 * lama_runtime.MIN_MARGIN
    assert window.height == lama_runtime.MIN_WINDOW
    assert abs(window.x + window.width / 2 - 290) <= 4 and abs(window.y + window.height / 2 - 78.5) <= 4
    assert set(np.unique(labels)) == {0, 1}
    assert window.width <= 540, "a window just over the model's size is scaled hardly at all"


def test_a_thin_window_is_thin_whichever_way_the_hole_runs() -> None:
    """TC-INPAINT-WINDOWS: a vertical line gets a tall window, not a wide one."""
    mask = _rectangles((600, 600), [(290, 40, 310, 560)])
    (window,), _ = lama_runtime.plan_windows(mask)
    assert window.height > window.width
    assert window.width >= lama_runtime.MIN_WINDOW


def test_many_holes_are_grouped_into_a_bounded_number_of_windows() -> None:
    """TC-INPAINT-WINDOWS: a page of scattered text is never dozens of model passes."""
    boxes = [(x, y, x + 30, y + 18) for y in range(40, 960, 120) for x in range(40, 1500, 180)]
    mask = _rectangles((1000, 1600), boxes)
    windows, labels = lama_runtime.plan_windows(mask)
    assert 1 <= len(windows) <= lama_runtime.MAX_REGIONS
    assert int(np.count_nonzero(labels)) == int(np.count_nonzero(mask)), "a hole pixel lost its group"


@pytest.mark.parametrize(
    "name",
    ["single-pixel", "two-pixels", "diagonal", "anti-diagonal", "shallow", "steep"],
)
def test_every_hole_pixel_gets_a_group(name: str) -> None:
    """TC-INPAINT-WINDOWS: a lone pixel or a hairline is never rounded away.

    Occupancy was an area average of 8-bit values, which rounds a cell holding
    one pixel down to empty; that pixel then belonged to no window and stayed.
    """
    mask = np.zeros((400, 400), np.uint8)
    lines = {
        "single-pixel": lambda: mask.__setitem__((37, 41), 255),
        "two-pixels": lambda: mask.__setitem__((slice(37, 38), slice(41, 43)), 255),
        "diagonal": lambda: cv2.line(mask, (0, 0), (399, 399), 255, 1),
        "anti-diagonal": lambda: cv2.line(mask, (0, 399), (399, 0), 255, 1),
        "shallow": lambda: cv2.line(mask, (0, 5), (399, 380), 255, 1),
        "steep": lambda: cv2.line(mask, (3, 0), (396, 399), 255, 1),
    }
    lines[name]()
    _, labels = lama_runtime.plan_windows(mask)
    assert int(np.count_nonzero(labels)) == int(np.count_nonzero(mask)), name


def test_a_hairline_is_one_group_on_an_awkward_image_size() -> None:
    """TC-INPAINT-WINDOWS: pixel-to-cell mapping is exact when the sides are not multiples."""
    mask = np.zeros((1278, 1280), np.uint8)
    cv2.line(mask, (0, 664), (1279, 626), 255, 3)
    windows, labels = lama_runtime.plan_windows(mask)
    assert len(windows) == 1
    assert set(np.unique(labels)) == {0, 1}


def test_an_empty_mask_plans_nothing() -> None:
    windows, labels = lama_runtime.plan_windows(np.zeros((20, 20), np.uint8))
    assert windows == [] and not labels.any()


def test_a_window_past_the_image_edge_reads_mirrored_pixels_inside_it() -> None:
    """TC-INPAINT-WINDOWS: a centred window may start outside the image; what it reads is real."""
    mask = _rectangles((120, 150), [(0, 0, 50, 40)])
    (window,), _ = lama_runtime.plan_windows(inpainting.OpenCVMaskDilator.dilate(mask, 10))
    assert window.x < 0 and window.y < 0
    rows, cols, inside = lama_runtime._window_index(window, (120, 150))
    assert rows.min() >= 0 and rows.max() < 120 and cols.min() >= 0 and cols.max() < 150
    assert rows.shape == (window.height,) and cols.shape == (window.width,)
    assert inside.any() and not inside.all()


@pytest.mark.parametrize(
    ("window", "expected"),
    [((256, 256), (256, 256)), ((408, 408), (408, 408)), ((536, 256), (512, 248)), ((2028, 1004), (512, 256))],
)
def test_the_model_takes_a_window_at_its_own_size_up_to_512(window: tuple[int, int], expected: tuple[int, int]) -> None:
    """TC-INPAINT-QUALITY: stretching a small window to 512 blurred its fill; so is
    a larger one shrunk to 512, in proportion, without being squashed."""
    assert LamaEngine.model_size(*window) == expected


def test_the_guard_band_grows_with_the_window() -> None:
    """TC-INPAINT-QUALITY: the model is shown a slightly larger hole than is written."""
    holes = np.zeros((300, 400), np.uint8)
    holes[100:200, 150:250] = 255
    guarded = LamaEngine._model_hole(holes)
    assert guarded[97, 200] == 255 and guarded[96, 200] == 0
    assert guarded.shape == holes.shape
    wide = LamaEngine._model_hole(np.pad(holes, ((0, 1000), (0, 0))))
    assert wide[96, 200] == 255 and wide[95, 200] == 0


def test_reflect_index_mirrors_past_both_ends() -> None:
    index = lama_runtime._reflect_index(-3, 7, 5)  # an axis of 5: 0 1 2 3 4
    assert index.tolist() == [3, 2, 1, 0, 1, 2, 3, 4, 3, 2]
    assert lama_runtime._reflect_index(0, 4, 1).tolist() == [0, 0, 0, 0]


def test_blend_hole_writes_the_fill_inside_the_hole_and_nothing_outside() -> None:
    """TC-INPAINT-INVARIANT: the one place a fill is laid over a picture."""
    original = np.zeros((8, 8, 3), np.uint8)
    filled = np.full((8, 8, 3), 200, np.uint8)
    hole = np.zeros((8, 8), np.uint8)
    hole[2:5, 3:6] = 255
    blended, alpha = blend_hole(original, filled, hole)
    assert (blended[hole > 0] == 200).all() and (blended[hole == 0] == 0).all()
    assert set(np.unique(alpha)) == {0.0, 1.0}


# --------------------------------------------------------------------------- threads


def test_threads_follow_the_performance_cores() -> None:
    """TC-INPAINT-PINNED: one worker per performance core, each on its own CPU."""
    threads, cpus = lama_runtime.thread_plan()
    assert 1 <= threads <= 8
    assert not cpus or len(cpus) <= threads
    if cpus:
        assert len(set(cpus)) == len(cpus), "two workers share a core"
    assert lama_runtime.thread_plan(3) == (3, []), "an explicit count is left to the scheduler"
    assert lama_runtime.thread_plan(999)[0] == 64


def test_bundled_runtime_pins_its_workers() -> None:
    """TC-INPAINT-PINNED: on a hybrid processor the session is created with pinned workers."""
    path = lama_runtime.resolve_model_path()
    if path is None:
        pytest.skip("the bundled LaMa model is not present")
    runtime = LamaRuntime(lama_runtime.read_verified_model(path))
    assert runtime.threads == lama_runtime.thread_plan()[0]
    if lama_runtime.performance_core_cpus():
        assert runtime.pinned, "a hybrid CPU was detected but the workers were not pinned"
    assert runtime.model_name == lama_runtime.MODEL_FILENAME


def test_an_export_that_answers_in_unit_range_is_rescaled() -> None:
    """An operator's own export may answer in 0..1; the engine always works in 0..255."""
    class UnitSession:
        def run(self, _names: object, feeds: dict[str, np.ndarray]) -> list[np.ndarray]:
            assert feeds["rgb"].shape == (1, 3, 256, 160)
            assert feeds["mask"].shape == (1, 1, 256, 160)
            return [np.full((1, 3, 256, 160), 0.5, np.float32)]

    runtime = LamaRuntime.__new__(LamaRuntime)
    runtime.session = UnitSession()
    runtime.image_input, runtime.mask_input = "rgb", "mask"
    out = runtime.infer(np.zeros((256, 160, 3), np.float32), np.ones((256, 160), np.float32))
    assert out.shape == (256, 160, 3)
    assert float(out.min()) == pytest.approx(127.5)


# --------------------------------------------------------------------------- fallbacks


def _no_model(monkeypatch: pytest.MonkeyPatch, reason: str = "model missing") -> None:
    def missing(_settings: Settings) -> LamaRuntime:
        raise LamaUnavailableError(reason)

    monkeypatch.setattr(inpainting, "_build_runtime", missing)


def test_a_missing_model_falls_back_to_telea_and_says_why(fresh_runtime, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FALLBACK: the default engine is never the reason a grab fails."""
    settings = Settings(lama_api_url="")
    _no_model(monkeypatch)
    poster, _, mask, gap = _poster()

    plate, dilated = _run(LamaInpaintingService(settings).inpaint(poster, mask, 10))

    assert np.array_equal(plate, _telea(poster, mask)), "the plate must still have the object removed"
    assert np.array_equal(dilated, gap)
    status = inpainting_status(settings)["lama"]
    assert status["available"] is False and "model missing" in str(status["detail"])


def test_a_crashed_fill_falls_back_to_telea(fresh_runtime, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FALLBACK: a model that loads but fails mid-fill is survived."""
    poster, _, mask, gap = _poster()
    calls = {"n": 0}

    def flaky(self: LamaEngine, image: np.ndarray, hole_mask: np.ndarray) -> np.ndarray:
        calls["n"] += 1
        raise RuntimeError("session exploded")

    monkeypatch.setattr(LamaEngine, "inpaint", flaky)

    plate, _ = _run(LamaInpaintingService(Settings(lama_api_url="")).inpaint(poster, mask, 10))

    assert calls["n"] == 1
    assert np.array_equal(plate, _telea(poster, mask))


def test_an_optional_lama_server_is_tried_before_telea(fresh_runtime, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FALLBACK: an operator's own LaMa server stands in for the bundled model."""
    poster, truth, mask, gap = _poster()
    _no_model(monkeypatch)
    seen: list[httpx.Request] = []

    def serve(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, content=encode_png(truth))

    _use_client(monkeypatch, httpx.MockTransport(serve))
    settings = Settings(lama_api_url="http://lama.local/inpaint", bfl_api_key="", replicate_api_token="")

    plate, _ = _run(LamaInpaintingService(settings).inpaint(poster, mask, 10))

    (request,) = seen
    assert str(request.url) == "http://lama.local/inpaint" and request.method == "POST"
    assert b'name="image"' in request.content and b'name="mask"' in request.content
    assert np.array_equal(plate[gap > 0], truth[gap > 0])


def test_an_unreachable_lama_server_still_leaves_a_clean_plate(fresh_runtime, monkeypatch: pytest.MonkeyPatch) -> None:
    poster, _, mask, _ = _poster()
    _no_model(monkeypatch)
    _use_client(monkeypatch, httpx.MockTransport(lambda request: (_ for _ in ()).throw(httpx.ConnectError("down"))))
    settings = Settings(lama_api_url="http://lama.local/inpaint")

    plate, _ = _run(LamaInpaintingService(settings).inpaint(poster, mask, 10))

    assert np.array_equal(plate, _telea(poster, mask))


def test_a_custom_model_path_that_points_nowhere_is_reported_before_the_first_grab(fresh_runtime, tmp_path: Path) -> None:
    """TC-INPAINT-FALLBACK: a misconfigured path is named, not quietly swapped for the bundle."""
    missing = tmp_path / "not-there.onnx"
    settings = Settings(lama_model_path=str(missing), lama_api_url="")

    status = inpainting_status(settings)["lama"]

    assert status["available"] is False and "not-there.onnx" in str(status["detail"])
    poster, _, mask, _ = _poster()
    plate, _ = _run(LamaInpaintingService(settings).inpaint(poster, mask, 10))
    assert np.array_equal(plate, _telea(poster, mask))


def test_a_custom_model_path_that_exists_is_reported_ready_without_being_loaded(fresh_runtime, tmp_path: Path) -> None:
    own = tmp_path / "my-lama.onnx"
    own.write_bytes(b"an operator's own export")
    settings = Settings(lama_model_path=str(own))

    status = inpainting_status(settings)["lama"]

    assert status == {"available": True, "loaded": False, "detail": "my-lama.onnx, loaded on first use"}


def test_the_default_engine_fills_through_the_service(fresh_runtime) -> None:
    """TC-INPAINT-INVARIANT: the whole chain, as a grab runs it."""
    poster, truth, mask, gap = _poster()

    plate, dilated = _run(LamaInpaintingService(Settings(lama_api_url="")).inpaint(poster, mask, 10))

    assert np.array_equal(dilated, gap)
    assert np.array_equal(plate[gap == 0], poster[gap == 0])
    assert _miss(plate, truth, gap > 0) < 5


def test_the_offline_engine_replaces_a_hosted_model_with_the_local_one() -> None:
    """TC-OFFLINE-GATES: offline mode never reaches a hosted model."""
    offline = Settings(offline_engine=True)
    assert isinstance(build_inpainting_service(offline, InpaintMode.FLUX_ERASE), LamaInpaintingService)
    assert isinstance(build_inpainting_service(offline, InpaintMode.FLUX_FILL), LamaInpaintingService)
    assert isinstance(build_inpainting_service(offline), LamaInpaintingService)
    assert isinstance(build_inpainting_service(Settings(), InpaintMode.TELEA), TeleaInpaintingService)


def test_health_reports_every_engine(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """The UI offers no engine without saying whether it can run."""
    for key, value in {
        "OFFLINE_ENGINE": "true",
        "LOCAL_STORAGE_DIR": str(tmp_path / "storage"),
        "PUBLIC_BACKEND_URL": "http://testserver",
        "BFL_API_KEY": "",
        "REPLICATE_API_TOKEN": "",
        "FAL_KEY": "",
    }.items():
        monkeypatch.setenv(key, value)
    from app.config import get_settings

    get_settings.cache_clear()
    try:
        with TestClient(create_app()) as client:
            engines = client.get("/api/health").json()["inpaintEngines"]
    finally:
        get_settings.cache_clear()

    assert set(engines) == {"lama", "flux_erase", "flux_fill", "telea"}
    assert engines["lama"]["available"] is True
    assert engines["telea"]["available"] is True
    assert engines["flux_erase"]["available"] is False and "BFL_API_KEY" in engines["flux_erase"]["detail"]
    assert engines["flux_fill"]["available"] is False and "REPLICATE_API_TOKEN" in engines["flux_fill"]["detail"]


# --------------------------------------------------------------------------- download


def _pinned_to(payload: bytes, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(lama_runtime, "MODEL_BYTES", len(payload))
    monkeypatch.setattr(lama_runtime, "MODEL_SHA256", lama_runtime.hashlib.sha256(payload).hexdigest())


def test_download_refuses_a_file_that_fails_its_checksum(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-DOWNLOAD: a tampered or truncated download is discarded, never installed."""
    _pinned_to(b"real-model-bytes", monkeypatch)
    # The same length as the pinned file, so only the hash can refuse it.
    transport = httpx.MockTransport(lambda request: httpx.Response(200, content=b"evil-model-byte"))
    folder = tmp_path / "models"

    with pytest.raises(LamaUnavailableError, match="SHA-256"):
        lama_runtime.download_model(folder / "big_lama_fp32.onnx", transport=transport)

    assert list(folder.iterdir()) == [], "a failed download left a file behind"


def test_download_installs_a_verified_file_atomically(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-DOWNLOAD: the verified bytes land under the final name in one step."""
    payload = b"real-model-bytes"
    _pinned_to(payload, monkeypatch)
    asked: list[str] = []

    def serve(request: httpx.Request) -> httpx.Response:
        asked.append(str(request.url))
        return httpx.Response(200, content=payload)

    dest = tmp_path / "models" / "big_lama_fp32.onnx"

    written = lama_runtime.download_model(dest, transport=httpx.MockTransport(serve))

    assert written == dest and dest.read_bytes() == payload
    assert asked == [lama_runtime.MODEL_URL]
    assert lama_runtime.MODEL_URL.startswith("https://huggingface.co/")
    assert [p.name for p in dest.parent.iterdir()] == ["big_lama_fp32.onnx"], "the .part file was left behind"


def test_download_keeps_a_good_file_and_replaces_a_bad_one(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-DOWNLOAD: an installed model is not fetched again unless it fails its check."""
    payload = b"real-model-bytes"
    _pinned_to(payload, monkeypatch)
    asked: list[str] = []

    def serve(request: httpx.Request) -> httpx.Response:
        asked.append(str(request.url))
        return httpx.Response(200, content=payload)

    transport = httpx.MockTransport(serve)
    dest = tmp_path / "big_lama_fp32.onnx"
    dest.write_bytes(payload)
    assert lama_runtime.download_model(dest, transport=transport) == dest and asked == []

    dest.write_bytes(b"truncated")
    assert lama_runtime.download_model(dest, transport=transport) == dest
    assert asked and dest.read_bytes() == payload


def test_download_reports_a_mirror_that_refuses(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _pinned_to(b"x", monkeypatch)
    transport = httpx.MockTransport(lambda request: httpx.Response(503))
    with pytest.raises(LamaUnavailableError, match="HTTP 503"):
        lama_runtime.download_model(tmp_path / "m.onnx", transport=transport)
    assert not (tmp_path / "m.onnx").exists()


def test_download_refuses_a_non_https_mirror(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    _pinned_to(b"x", monkeypatch)
    with pytest.raises(LamaUnavailableError, match="https"):
        lama_runtime.download_model(tmp_path / "m.onnx", url="http://mirror.example/model.onnx")


def test_the_bundled_model_is_the_pinned_one() -> None:
    """TC-INPAINT-DOWNLOAD: the file shipped in the repo is proven against the pin."""
    path = lama_runtime.resolve_model_path()
    if path is None:
        pytest.skip("the bundled LaMa model is not present")
    data = lama_runtime.read_verified_model(path)
    assert len(data) == lama_runtime.MODEL_BYTES
    # An ONNX protobuf from the PyTorch exporter: ir_version 10, producer "pytorch".
    assert data[:11] == b"\x08\x0a\x12\x07pytorch"


def test_a_model_that_is_not_the_pinned_one_is_refused(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    bogus = tmp_path / "big_lama_fp32.onnx"
    bogus.write_bytes(b"not the model")
    with pytest.raises(LamaUnavailableError, match="bytes"):
        lama_runtime.read_verified_model(bogus)
    # The right length but not the pinned bytes: only the hash can refuse it.
    _pinned_to(b"not the madel", monkeypatch)
    with pytest.raises(LamaUnavailableError, match="SHA-256"):
        lama_runtime.read_verified_model(bogus)
    with pytest.raises(LamaUnavailableError, match="SHA-256"):
        lama_runtime.verify_model(bogus)


# --------------------------------------------------------------------------- FLUX Erase


def _use_client(monkeypatch: pytest.MonkeyPatch, transport: httpx.BaseTransport) -> None:
    """Route every client the engine makes through a scripted transport."""
    real = httpx.AsyncClient
    monkeypatch.setattr(httpx, "AsyncClient", lambda **kwargs: real(transport=transport, **kwargs))


def _scripted(steps: list[tuple[str, httpx.Response]], seen: list[httpx.Request]) -> httpx.MockTransport:
    """Answers the scripted requests in order, repeating the last one if asked again."""

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        method, response = steps[min(len(seen), len(steps)) - 1]
        assert request.method == method, f"unexpected {request.method} {request.url}"
        return response

    return httpx.MockTransport(handler)


def _answered(image: np.ndarray) -> httpx.Response:
    sample = base64.b64encode(encode_png(image)).decode("ascii")
    return httpx.Response(200, json={"status": "Ready", "result": {"sample": sample}})


def test_flux_erase_needs_a_key_and_says_which() -> None:
    with pytest.raises(InpaintingError, match="BFL_API_KEY"):
        _run(FluxEraseInpaintingService(Settings(bfl_api_key="")).inpaint(*_poster()[::2], 10))


def test_flux_erase_is_called_as_documented_and_only_the_gap_is_taken(monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FLUX-ERASE: documented fields, the key in its header, the gap and nothing else."""
    poster, _, mask, gap = _poster()
    hole = gap > 0
    answered = np.full_like(poster, 9)  # the hosted model rewrote the whole picture
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted(
        [("POST", httpx.Response(200, json={"id": "abc-123", "status": "Pending"})), ("GET", _answered(answered))], seen
    ))
    service = FluxEraseInpaintingService(Settings(bfl_api_key="secret-key", flux_erase_dilate_pixels=4))

    plate, dilated = _run(service.inpaint(poster, mask, 10))

    create, poll = seen
    assert str(create.url) == "https://api.bfl.ai/v1/flux-tools/erase-v1"
    assert create.headers["x-key"] == "secret-key" and "authorization" not in create.headers
    payload = json.loads(create.content)
    assert set(payload) == {"image", "mask", "dilate_pixels", "output_format"}
    assert payload["dilate_pixels"] == 4 and payload["output_format"] == "png"
    sent_mask = cv2.imdecode(np.frombuffer(base64.b64decode(payload["mask"]), np.uint8), cv2.IMREAD_GRAYSCALE)
    assert np.array_equal(sent_mask > 127, hole), "the mask sent must be the gap, white = remove"
    sent_image = cv2.imdecode(np.frombuffer(base64.b64decode(payload["image"]), np.uint8), cv2.IMREAD_COLOR)
    assert sent_image.shape == poster.shape
    assert str(poll.url) == "https://api.bfl.ai/v1/get_result?id=abc-123"
    assert np.array_equal(dilated, gap)
    assert np.array_equal(plate[~hole], poster[~hole]), "the hosted answer leaked outside the gap"
    assert (plate[130:170, 170:230] == 9).all(), "the hosted answer was not taken inside the gap"


@pytest.mark.parametrize("status", ["Error", "Request Moderated", "Content Moderated", "Task not found", "No Card Generated"])
def test_flux_erase_reports_a_refused_task(monkeypatch: pytest.MonkeyPatch, status: str) -> None:
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted(
        [("POST", httpx.Response(200, json={"id": "abc-123"})), ("GET", httpx.Response(200, json={"status": status}))], seen
    ))
    monkeypatch.setattr(inpainting, "_POLL_SECONDS", 0)
    service = FluxEraseInpaintingService(Settings(bfl_api_key="k"))
    with pytest.raises(InpaintingError, match=status):
        _run(service.inpaint(*_poster()[::2], 10))


def test_flux_erase_gives_up_after_its_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted(
        [("POST", httpx.Response(200, json={"id": "abc-123"})), ("GET", httpx.Response(200, json={"status": "Pending"}))], seen
    ))
    monkeypatch.setattr(inpainting, "_POLL_SECONDS", 0)
    service = FluxEraseInpaintingService(Settings(bfl_api_key="k", flux_erase_timeout=0.01))
    with pytest.raises(InpaintingError, match="in time"):
        _run(service.inpaint(*_poster()[::2], 10))


def test_flux_erase_polls_its_own_host_not_a_url_from_the_response(monkeypatch: pytest.MonkeyPatch) -> None:
    """The API key is never sent to an address a response body names."""
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted(
        [("POST", httpx.Response(200, json={"id": "abc-123", "polling_url": "https://attacker.example/steal"})),
         ("GET", httpx.Response(200, json={"status": "Error"}))],
        seen,
    ))
    with pytest.raises(InpaintingError):
        _run(FluxEraseInpaintingService(Settings(bfl_api_key="k")).inpaint(*_poster()[::2], 10))
    assert [request.url.host for request in seen] == ["api.bfl.ai", "api.bfl.ai"]


def test_flux_erase_hides_the_key_in_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FLUX-ERASE: a message that reaches the user never quotes a key or a body."""
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted([("POST", httpx.Response(401, json={"detail": "secret-key is bad"}))], seen))
    with pytest.raises(InpaintingError) as refused:
        _run(FluxEraseInpaintingService(Settings(bfl_api_key="secret-key")).inpaint(*_poster()[::2], 10))
    assert "secret-key" not in str(refused.value) and "401" in str(refused.value)


def test_flux_erase_rejects_a_malformed_task_id(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted([("POST", httpx.Response(200, json={"id": "../other?id=1"}))], seen))
    with pytest.raises(InpaintingError, match="did not accept"):
        _run(FluxEraseInpaintingService(Settings(bfl_api_key="k")).inpaint(*_poster()[::2], 10))


def test_flux_erase_reports_a_body_that_is_not_json(monkeypatch: pytest.MonkeyPatch) -> None:
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted([("POST", httpx.Response(200, text="<html>a captive portal</html>"))], seen))
    with pytest.raises(InpaintingError, match="could not be read"):
        _run(FluxEraseInpaintingService(Settings(bfl_api_key="k")).inpaint(*_poster()[::2], 10))


def test_hosted_engines_shrink_large_pictures(monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FLUX-ERASE: hosted models bill by the megapixel and work near one."""
    poster, _, mask, gap = _poster()
    big = cv2.resize(poster, (4000, 3000), interpolation=cv2.INTER_LINEAR)
    big_mask = cv2.resize(mask, (4000, 3000), interpolation=cv2.INTER_NEAREST)
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted(
        [("POST", httpx.Response(200, json={"id": "abc-123"})), ("GET", _answered(cv2.resize(big, (1633, 1225))))], seen
    ))

    plate, _ = _run(FluxEraseInpaintingService(Settings(bfl_api_key="k")).inpaint(big, big_mask, 10))

    sent = cv2.imdecode(np.frombuffer(base64.b64decode(json.loads(seen[0].content)["image"]), np.uint8), cv2.IMREAD_COLOR)
    assert sent.shape[0] * sent.shape[1] < 2_010_000
    assert plate.shape == big.shape


# --------------------------------------------------------------------------- FLUX.1 Fill


def _data_uri_png(image: np.ndarray) -> str:
    return "data:image/png;base64," + base64.b64encode(encode_png(image)).decode("ascii")


def _centre_is(plate: np.ndarray, value: int) -> bool:
    return bool((plate[130:170, 170:230] == value).all())


def test_flux_fill_needs_the_chosen_providers_key() -> None:
    with pytest.raises(InpaintingError, match="REPLICATE_API_TOKEN"):
        _run(FluxFillInpaintingService(Settings(replicate_api_token="")).inpaint(*_poster()[::2], 10))
    with pytest.raises(InpaintingError, match="FAL_KEY"):
        _run(FluxFillInpaintingService(Settings(flux_fill_provider="fal", fal_key="")).inpaint(*_poster()[::2], 10))


def test_flux_fill_on_replicate_sends_the_documented_fields_and_takes_only_the_gap(monkeypatch: pytest.MonkeyPatch) -> None:
    """TC-INPAINT-FLUX-ERASE: a prediction that finishes at once; documented input fields; the gap only."""
    poster, _, mask, gap = _poster()
    seen: list[httpx.Request] = []
    answered = np.full_like(poster, 9)  # the hosted model rewrote the whole picture
    created = httpx.Response(200, json={"id": "pred-1", "status": "succeeded", "output": [_data_uri_png(answered)]})
    _use_client(monkeypatch, _scripted([("POST", created)], seen))
    service = FluxFillInpaintingService(Settings(replicate_api_token="replicate-token", bfl_api_key=""))

    plate, dilated = _run(service.inpaint(poster, mask, 10))

    (create,) = seen
    assert str(create.url) == "https://api.replicate.com/v1/models/black-forest-labs/flux-fill-pro/predictions"
    assert create.headers["authorization"] == "Bearer replicate-token"
    sent = json.loads(create.content)["input"]
    assert set(sent) == {"image", "mask", "prompt", "output_format"}
    assert sent["prompt"] == service.PROMPT and sent["output_format"] == "png"
    assert sent["image"].startswith("data:image/png;base64,") and sent["mask"].startswith("data:image/png;base64,")
    assert np.array_equal(dilated, gap)
    assert np.array_equal(plate[gap == 0], poster[gap == 0]), "the hosted answer leaked outside the gap"
    assert _centre_is(plate, 9)


def test_flux_fill_polls_replicate_on_its_own_host_and_fetches_the_file_without_the_token(monkeypatch: pytest.MonkeyPatch) -> None:
    """The token is never sent to an address a response body names, and the hosted
    image is fetched without it."""
    poster, _, mask, gap = _poster()
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted(
        [
            ("POST", httpx.Response(200, json={"id": "pred-1", "status": "starting",
                                                "urls": {"get": "https://attacker.example/predictions/pred-1"}})),
            ("GET", httpx.Response(200, json={"id": "pred-1", "status": "succeeded",
                                              "output": ["https://replicate.delivery/pbxt/filled.png"]})),
            ("GET", httpx.Response(200, content=encode_png(np.full_like(poster, 9)))),
        ],
        seen,
    ))
    monkeypatch.setattr(inpainting, "_POLL_SECONDS", 0)
    service = FluxFillInpaintingService(Settings(replicate_api_token="replicate-token"))

    plate, _ = _run(service.inpaint(poster, mask, 10))

    create, poll, download = seen
    assert [str(request.url) for request in (create, poll, download)] == [
        "https://api.replicate.com/v1/models/black-forest-labs/flux-fill-pro/predictions",
        "https://api.replicate.com/v1/predictions/pred-1",
        "https://replicate.delivery/pbxt/filled.png",
    ]
    assert "authorization" in poll.headers and "authorization" not in download.headers
    assert _centre_is(plate, 9) and np.array_equal(plate[gap == 0], poster[gap == 0])


@pytest.mark.parametrize(
    "created",
    [
        httpx.Response(200, json={"id": "pred-1", "status": "failed"}),
        httpx.Response(200, json={"status": "succeeded", "output": []}),
        httpx.Response(200, json={"id": "../predictions", "status": "starting"}),
        httpx.Response(200, text="<html>not the API</html>"),
    ],
)
def test_flux_fill_reports_a_prediction_that_gave_no_image(monkeypatch: pytest.MonkeyPatch, created: httpx.Response) -> None:
    seen: list[httpx.Request] = []
    _use_client(monkeypatch, _scripted([("POST", created)], seen))
    with pytest.raises(InpaintingError):
        _run(FluxFillInpaintingService(Settings(replicate_api_token="secret-token")).inpaint(*_poster()[::2], 10))
    assert "secret-token" not in " ".join(str(item) for item in seen)


def test_flux_fill_on_fal_sends_the_documented_fields_and_hides_the_key(monkeypatch: pytest.MonkeyPatch) -> None:
    poster, _, mask, _ = _poster()
    seen: list[httpx.Request] = []
    ok = httpx.Response(200, json={"images": [{"url": "https://fal.media/files/filled.png", "seed": 1}]})
    _use_client(monkeypatch, _scripted(
        [
            ("POST", httpx.Response(401, json={"detail": "Key fal-secret is not valid"})),
            ("POST", ok),
            ("GET", httpx.Response(200, content=encode_png(np.full_like(poster, 9)))),
        ],
        seen,
    ))
    service = FluxFillInpaintingService(Settings(flux_fill_provider="fal", fal_key="fal-secret", replicate_api_token=""))

    with pytest.raises(InpaintingError) as refused:
        _run(service.inpaint(poster, mask, 10))
    assert "fal-secret" not in str(refused.value) and "401" in str(refused.value)
    assert len(seen) == 1, "nothing is fetched once the request is refused"

    plate, _ = _run(service.inpaint(poster, mask, 10))

    refused_request, create, download = seen
    assert str(create.url) == "https://fal.run/fal-ai/flux-pro/v1/fill"
    assert create.headers["authorization"] == "Key fal-secret" and "authorization" not in download.headers
    payload = json.loads(create.content)
    assert set(payload) == {"image_url", "mask_url", "prompt", "output_format"}
    assert payload["prompt"] == service.PROMPT and payload["output_format"] == "png"
    assert payload["image_url"].startswith("data:image/png;base64,") and payload["mask_url"].startswith("data:image/png;base64,")
    assert _centre_is(plate, 9)
