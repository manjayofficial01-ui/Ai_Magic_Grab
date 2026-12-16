"""Grab Text clean-plate isolation and additive-grab regressions.

On tightly spaced lines (a 9 px gap between glyph ink, like a quote card) the
inpainting radius used to expand a grabbed line's mask into the unselected
neighbouring line, chopping and smearing its glyphs in the clean plate. These
tests pin down that the unselected line stays pixel-identical while the grabbed
line is fully erased, for both the client-OCR detections path and the backend
PP-OCR fallback path.
"""
from __future__ import annotations

import io
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont


def _font(size: int):
    for name in ("arialbd.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size=size)


def _png(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _ink_bbox(image: np.ndarray, y0: int, y1: int) -> tuple[int, int, int, int]:
    gray = cv2.cvtColor(image[y0:y1], cv2.COLOR_BGR2GRAY)
    ys, xs = np.where(gray < 140)
    return int(xs.min()), int(y0 + ys.min()), int(xs.max()) + 1, int(y0 + ys.max()) + 1


def _render_line(text: str, f) -> tuple[int, int, int, int]:
    img = Image.new("RGB", (700, 90), (255, 255, 255))
    ImageDraw.Draw(img).text((30, 20), text, font=f, fill=(15, 20, 25))
    arr = cv2.imdecode(np.frombuffer(_png(img), np.uint8), cv2.IMREAD_COLOR)
    return _ink_bbox(arr, 0, 90)


def _tight_card(gap: int = 9):
    """Quote card whose first two lines have ink boxes exactly `gap` px apart."""
    f = _font(36)
    l1 = _render_line('"Not one word, not one', f)
    l2 = _render_line('gesture of kindness."', f)
    h1, h2 = l1[3] - l1[1], l2[3] - l2[1]
    top1 = 118
    top2 = top1 + h1 + gap
    img = Image.new("RGB", (900, 420), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((150, top1 - l1[1] + 20), '"Not one word, not one', font=f, fill=(15, 20, 25))
    draw.text((150, top2 - l2[1] + 20), 'gesture of kindness."', font=f, fill=(15, 20, 25))
    draw.text((150, 300), "— Leo Tolstoy.", font=_font(28), fill=(83, 100, 113))
    card = cv2.imdecode(np.frombuffer(_png(img), np.uint8), cv2.IMREAD_COLOR)
    band = (top1 + h1 + top2) // 2
    box1 = _ink_bbox(card, top1 - 15, band)
    box2 = _ink_bbox(card, band, top2 + h2 + 15)
    assert abs(box2[1] - box1[3] - gap) <= 1, (box1, box2, gap)
    return card, {"line1": box1, "line2": box2, "attribution": _ink_bbox(card, 280, 360)}


def _client_detection(text: str, box: tuple[int, int, int, int], slack: int = 1) -> dict:
    x0, y0, x1, y1 = box
    return {
        "text": text,
        "bbox": {
            "x": x0 - slack,
            "y": y0 - slack,
            "width": x1 - x0 + 2 * slack,
            "height": y1 - y0 + 2 * slack,
        },
        "confidence": 0.95,
    }


def _prompt_box(box: tuple[int, int, int, int]) -> dict:
    x0, y0, x1, y1 = box
    return {"x": x0 - 8, "y": y0 - 6, "width": x1 - x0 + 16, "height": y1 - y0 + 12}


def _client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    from app.config import get_settings

    get_settings.cache_clear()
    from app.main import create_app

    return TestClient(create_app())


def _upload(client: TestClient, image: np.ndarray) -> str:
    ok, encoded = cv2.imencode(".png", image)
    assert ok
    resp = client.post(
        "/api/projects/upload",
        files={"file": ("tight-card.png", encoded.tobytes(), "image/png")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def _poll_job(client: TestClient, job_id: str, timeout_s: float = 120.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        payload = client.get(f"/api/jobs/{job_id}").json()
        if payload["stage"] in ("ready", "error"):
            return payload
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not finish within {timeout_s}s")


def _grab(client: TestClient, project_id: str, box: dict, detections: list[dict] | None) -> dict:
    payload: dict = {"box": box, "autoInpaint": True, "dilationRadius": 10}
    if detections is not None:
        payload["detections"] = detections
    resp = client.post(f"/api/projects/{project_id}/grab-text", json=payload)
    assert resp.status_code == 202, resp.text
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready", job.get("error")
    return job


def _plate_and_mask(tmp_path: Path, project_id: str) -> tuple[np.ndarray, np.ndarray]:
    folder = tmp_path / "storage" / "projects" / project_id
    plate = cv2.imread(str(folder / "clean_plate.png"), cv2.IMREAD_COLOR)
    mask = cv2.imread(str(folder / "combined_mask.png"), cv2.IMREAD_GRAYSCALE)
    assert plate is not None and mask is not None
    return plate, mask


def _assert_untouched(original: np.ndarray, plate: np.ndarray, box: tuple[int, int, int, int]) -> None:
    """Every pixel in the unselected line's area (plus 4 px slack) is unchanged."""
    h, w = original.shape[:2]
    x0, y0, x1, y1 = box
    sl = (slice(max(0, y0 - 4), min(h, y1 + 4)), slice(max(0, x0 - 4), min(w, x1 + 4)))
    assert np.array_equal(original[sl], plate[sl]), "unselected text was altered by the clean plate"


def _assert_erased(plate: np.ndarray, box: tuple[int, int, int, int]) -> None:
    x0, y0, x1, y1 = box
    region = plate[y0:y1, x0:x1]
    assert int(region.min()) >= 235, "the grabbed line still shows on the clean plate"


@pytest.mark.parametrize("which", ["line1", "line2"])
def test_grab_text_plate_leaves_unselected_line_pixel_identical(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, which: str
) -> None:
    card, boxes = _tight_card(gap=9)
    other = "line2" if which == "line1" else "line1"
    text = '"Not one word, not one' if which == "line1" else 'gesture of kindness."'
    with _client(tmp_path, monkeypatch) as client:
        project_id = _upload(client, card)
        job = _grab(
            client,
            project_id,
            _prompt_box(boxes[which]),
            [_client_detection(text, boxes[which])],
        )
        assert len(job["project"]["texts"]) == 1
        plate, mask = _plate_and_mask(tmp_path, project_id)
        _assert_untouched(card, plate, boxes[other])
        _assert_untouched(card, plate, boxes["attribution"])
        _assert_erased(plate, boxes[which])
        x0, y0, x1, y1 = boxes[other]
        assert int(np.count_nonzero(mask[y0:y1, x0:x1] > 127)) == 0
    from app.config import get_settings

    get_settings.cache_clear()


@pytest.mark.parametrize("which", ["line1", "line2"])
def test_backend_ocr_grab_text_isolates_tight_lines(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, which: str
) -> None:
    """Backend PP-OCR fallback: layer sits on the boxed line and the neighbour stays intact."""
    card, boxes = _tight_card(gap=9)
    other = "line2" if which == "line1" else "line1"
    with _client(tmp_path, monkeypatch) as client:
        project_id = _upload(client, card)
        job = _grab(client, project_id, _prompt_box(boxes[which]), None)
        texts = job["project"]["texts"]
        assert len(texts) == 1
        layer = texts[0]
        assert ("Not one word" in layer["text"]) == (which == "line1")
        x0, y0, x1, y1 = boxes[which]
        # Font size follows the boxed line (36 px font), not both lines merged.
        assert 30.0 <= layer["fontSize"] <= 40.0
        centre = layer["y"] + layer["lineHeight"] * layer["fontSize"] / 2.0
        assert abs(centre - (y0 + y1) / 2.0) <= 5.0
        plate, mask = _plate_and_mask(tmp_path, project_id)
        _assert_untouched(card, plate, boxes[other])
        _assert_untouched(card, plate, boxes["attribution"])
        _assert_erased(plate, boxes[which])
        ox0, oy0, ox1, oy1 = boxes[other]
        assert int(np.count_nonzero(mask[oy0:oy1, ox0:ox1] > 127)) == 0
    from app.config import get_settings

    get_settings.cache_clear()


def test_second_grab_erases_both_lines_and_keeps_first_layer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Additive grabs: the second plate removes both grabbed lines, the third line stays."""
    card, boxes = _tight_card(gap=9)
    det1 = [_client_detection('"Not one word, not one', boxes["line1"])]
    det2 = [_client_detection('gesture of kindness."', boxes["line2"])]
    with _client(tmp_path, monkeypatch) as client:
        project_id = _upload(client, card)
        first = _grab(client, project_id, _prompt_box(boxes["line1"]), det1)
        layer1 = first["project"]["texts"][0]
        second = _grab(client, project_id, _prompt_box(boxes["line2"]), det2)
        texts = second["project"]["texts"]
        assert len(texts) == 2
        kept = next(t for t in texts if t["id"] == layer1["id"])
        assert (kept["x"], kept["y"]) == (layer1["x"], layer1["y"])
        plate, _ = _plate_and_mask(tmp_path, project_id)
        _assert_erased(plate, boxes["line1"])
        _assert_erased(plate, boxes["line2"])
        _assert_untouched(card, plate, boxes["attribution"])
    from app.config import get_settings

    get_settings.cache_clear()


def test_saved_layer_move_survives_next_grab(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A moved layer stays where the client saved it when a later grab returns the document."""
    card, boxes = _tight_card(gap=9)
    det1 = [_client_detection('"Not one word, not one', boxes["line1"])]
    det2 = [_client_detection('gesture of kindness."', boxes["line2"])]
    with _client(tmp_path, monkeypatch) as client:
        project_id = _upload(client, card)
        first = _grab(client, project_id, _prompt_box(boxes["line1"]), det1)
        project = first["project"]
        moved = dict(project["texts"][0])
        moved["x"] = float(moved["x"]) + 140.0
        moved["y"] = float(moved["y"]) + 90.0
        project["texts"] = [moved]
        saved = client.put(f"/api/projects/{project_id}", json=project)
        assert saved.status_code == 200, saved.text
        second = _grab(client, project_id, _prompt_box(boxes["line2"]), det2)
        kept = next(t for t in second["project"]["texts"] if t["id"] == moved["id"])
        assert kept["x"] == pytest.approx(moved["x"])
        assert kept["y"] == pytest.approx(moved["y"])
    from app.config import get_settings

    get_settings.cache_clear()
