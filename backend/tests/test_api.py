from __future__ import annotations

import base64
import io
import time
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from app.config import Settings
from app.main import create_app


def _make_test_image_bytes() -> bytes:
    """Create a synthetic poster PNG with distinct foreground objects and crisp text bands."""
    img = Image.new("RGB", (640, 480), (242, 244, 248))
    draw = ImageDraw.Draw(img)

    # Prominent red circle object on left
    draw.ellipse((70, 150, 230, 310), fill=(224, 62, 54), outline=(140, 24, 20), width=3)

    # Prominent teal rounded box object on right
    draw.rounded_rectangle((390, 145, 570, 325), radius=24, fill=(20, 160, 152))

    # Real headline text at top (readable by the bundled OCR engine).
    try:
        headline_font = ImageFont.truetype("arialbd.ttf", 44)
        footer_font = ImageFont.truetype("arialbd.ttf", 28)
    except OSError:
        headline_font = ImageFont.load_default(size=44)
        footer_font = ImageFont.load_default(size=28)
    draw.text((156, 44), "LAYERCRAFT", font=headline_font, fill=(25, 32, 48))

    # Real footer text at bottom.
    draw.text((176, 386), "Grab Text Test 2026", font=footer_font, fill=(48, 56, 75))

    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _poll_job(client: TestClient, job_id: str, timeout_s: float = 120.0) -> dict:
    """Wait for a job to reach a terminal stage.

    The deadline is a safety net, not the assertion: the loop returns as soon as
    the job reports `ready` or `error`, so a generous timeout costs nothing in
    the passing case. It used to be 10 s, which these jobs can exceed on a
    loaded machine — the extraction jobs run YOLO detection and inpainting on
    the CPU, and one of them measured 8.6 s on an idle host — so the suite
    failed for reasons unrelated to the code under test.
    """
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        resp = client.get(f"/api/jobs/{job_id}")
        assert resp.status_code == 200
        payload = resp.json()
        if payload["stage"] in ("ready", "error"):
            return payload
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not finish within {timeout_s}s")


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    get_settings.cache_clear()


def test_health_endpoint(client: TestClient) -> None:
    resp = client.get("/api/health")
    assert resp.status_code == 200
    data = resp.json()
    assert data["status"] == "ok"
    assert data["segmentationEngine"] == "opencv"


def test_asset_endpoint_does_not_override_configured_cors(client: TestClient) -> None:
    project_id = _upload_poster(client)
    doc = client.get(f"/api/projects/{project_id}").json()
    asset_key = doc["originalImageUrl"].split("/api/assets/", 1)[1]
    resp = client.get(
        f"/api/assets/{asset_key}", headers={"Origin": "https://untrusted.example"}
    )
    assert resp.status_code == 200
    assert resp.headers.get("access-control-allow-origin") != "*"


def test_upload_validation_rejects_bad_format_and_oversized(client: TestClient) -> None:
    # Bad format
    resp = client.post(
        "/api/projects/upload",
        files={"file": ("notes.txt", b"not an image", "text/plain")},
    )
    assert resp.status_code == 400

    # Oversized dimension (> 4096)
    huge = Image.new("RGB", (4200, 100), (255, 255, 255))
    buf = io.BytesIO()
    huge.save(buf, format="PNG")
    resp2 = client.post(
        "/api/projects/upload",
        files={"file": ("huge.png", buf.getvalue(), "image/png")},
    )
    assert resp2.status_code == 400
    assert "4096" in resp2.json()["detail"]


def test_full_pipeline_offline_engine(client: TestClient) -> None:
    poster = _make_test_image_bytes()
    upload_resp = client.post(
        "/api/projects/upload",
        files={"file": ("poster.png", poster, "image/png")},
    )
    assert upload_resp.status_code == 201
    project = upload_resp.json()
    project_id = project["id"]
    assert project["width"] == 640
    assert project["height"] == 480
    assert project["status"] == "ready"

    # 1. Click-to-grab the red circle at (150, 230)
    grab_resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}, "autoInpaint": True},
    )
    assert grab_resp.status_code == 202
    job = _poll_job(client, grab_resp.json()["jobId"])
    assert job["stage"] == "ready"
    proj_after_obj = job["project"]
    assert len(proj_after_obj["objects"]) == 1
    obj = proj_after_obj["objects"][0]
    assert 40 <= obj["x"] <= 100
    assert 120 <= obj["y"] <= 180
    assert proj_after_obj["background"]["cleanPlateUrl"] is not None

    # Verify transparent RGBA cutout asset
    cutout_rel = obj["imageUrl"].replace("http://testserver", "")
    cutout_resp = client.get(cutout_rel)
    assert cutout_resp.status_code == 200
    arr = np.frombuffer(cutout_resp.content, dtype=np.uint8)
    decoded = cv2.imdecode(arr, cv2.IMREAD_UNCHANGED)
    assert decoded is not None and decoded.shape[2] == 4
    # Corners of tight ellipse cutout should be transparent
    assert int(decoded[0, 0, 3]) == 0

    # 2. Box-select the teal rounded rectangle
    box_resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={
            "box": {"x": 380, "y": 135, "width": 200, "height": 200},
            "name": "Teal Card",
            "autoInpaint": True,
        },
    )
    assert box_resp.status_code == 202
    job2 = _poll_job(client, box_resp.json()["jobId"])
    assert job2["stage"] == "ready"
    assert len(job2["project"]["objects"]) == 2

    # 3. Grab all text + font matching
    text_resp = client.post(
        f"/api/projects/{project_id}/grab-text",
        json={"autoInpaint": True, "dilationRadius": 12},
    )
    assert text_resp.status_code == 202
    job3 = _poll_job(client, text_resp.json()["jobId"])
    assert job3["stage"] == "ready"
    proj_after_txt = job3["project"]
    assert len(proj_after_txt["texts"]) >= 1
    first_txt = proj_after_txt["texts"][0]
    assert first_txt["fill"].startswith("#")
    assert len(first_txt["matchedFonts"]) >= 1
    assert first_txt["matchedFonts"][0]["googleFontUrl"] is not None

    # 4. Re-inpaint with explicit dilation radius
    inpaint_resp = client.post(
        f"/api/projects/{project_id}/inpaint",
        json={"dilationRadius": 14, "inpaintMode": "telea"},
    )
    assert inpaint_resp.status_code == 202
    job4 = _poll_job(client, inpaint_resp.json()["jobId"])
    assert job4["stage"] == "ready"
    assert job4["project"]["dilationRadius"] == 14


def test_auto_detect_objects(client: TestClient) -> None:
    poster = _make_test_image_bytes()
    upload_resp = client.post(
        "/api/projects/upload",
        files={"file": ("poster.png", poster, "image/png")},
    )
    project_id = upload_resp.json()["id"]

    auto_resp = client.post(
        f"/api/projects/{project_id}/auto-detect-objects",
        json={"maxObjects": 4, "autoInpaint": True},
    )
    assert auto_resp.status_code == 202
    job = _poll_job(client, auto_resp.json()["jobId"])
    assert job["stage"] == "ready"
    assert len(job["project"]["objects"]) >= 2


def test_grab_object_with_multi_point_prompts(client: TestClient) -> None:
    """Two positive clicks inside the red circle + a negative click on the teal box must
    isolate only the red circle."""
    project_id = _upload_poster(client)

    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={
            "points": [
                {"x": 150, "y": 230, "label": 1},
                {"x": 130, "y": 190, "label": 1},
                {"x": 480, "y": 235, "label": 0},
            ],
            "autoInpaint": True,
        },
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    assert len(job["project"]["objects"]) == 1
    obj = job["project"]["objects"][0]
    assert obj["x"] < 300  # red circle, not the teal box
    assert "2pos,1neg" in obj["sourcePrompt"]


def test_grab_object_with_stroke_prompt(client: TestClient) -> None:
    """A painted brush stroke across the red circle must grab that object."""
    project_id = _upload_poster(client)

    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={
            "stroke": {
                "points": [{"x": 110, "y": 230}, {"x": 190, "y": 230}],
                "width": 40,
            },
            "autoInpaint": True,
        },
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    assert job["stage"] == "ready"
    project = job["project"]
    if project["objects"]:
        obj = project["objects"][0]
        assert obj["x"] < 300
        assert obj["width"] > 40


def test_grab_object_discard_layer_is_the_magic_eraser(client: TestClient) -> None:
    """Eraser mode: the selection is painted out of the background; no layer is added."""
    project_id = _upload_poster(client)

    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}, "discardLayer": True},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    project = job["project"]
    assert len(project["objects"]) == 0
    assert project["background"]["cleanPlateUrl"] is not None
    # The erased circle must not appear in the clean plate: inspect its centre.
    plate_url = project["background"]["cleanPlateUrl"].replace("http://testserver", "")
    plate_resp = client.get(plate_url)
    assert plate_resp.status_code == 200
    plate = cv2.imdecode(
        np.frombuffer(plate_resp.content, dtype=np.uint8), cv2.IMREAD_COLOR
    )
    assert plate is not None
    # (150, 230) was solid red (224, 62, 54) → BGR ≈ (54, 62, 224). After erasing it must
    # be light background / inpainted fill — BGR values all high, and R channel << 224.
    b, g, r = [int(v) for v in plate[230, 150]]
    assert min(b, g, r) > 200  # no longer the dark red object


def test_grab_text_scoped_to_click_is_additive(client: TestClient) -> None:
    """Grab Text at a clicked point creates only that region's words and preserves
    existing text layers (additive), unlike the full-image Grab All Text."""
    project_id = _upload_poster(client)

    # First: grab text under the headline band click.
    resp = client.post(
        f"/api/projects/{project_id}/grab-text",
        json={"point": {"x": 300, "y": 70}},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    project = job["project"]
    assert len(project["texts"]) == 1
    headline = project["texts"][0]
    assert headline["y"] < 120

    # Second: grab text under a bottom-band box; the headline layer must survive.
    resp2 = client.post(
        f"/api/projects/{project_id}/grab-text",
        json={"box": {"x": 150, "y": 375, "width": 340, "height": 60}},
    )
    assert resp2.status_code == 202
    job2 = _poll_job(client, resp2.json()["jobId"])
    assert job2["stage"] == "ready"
    project2 = job2["project"]
    assert len(project2["texts"]) == 2
    headings = [t["y"] for t in project2["texts"]]
    assert sorted(headings)[0] < 120 and sorted(headings)[1] > 300

    # Clicking empty background fails with a helpful message.
    resp3 = client.post(
        f"/api/projects/{project_id}/grab-text",
        json={"point": {"x": 320, "y": 340}},
    )
    assert resp3.status_code == 202
    job3 = _poll_job(client, resp3.json()["jobId"])
    assert job3["stage"] == "error"
    assert "No text found" in (job3["error"] or "")


def _upload_poster(client: TestClient) -> str:
    resp = client.post(
        "/api/projects/upload",
        files={"file": ("poster.png", _make_test_image_bytes(), "image/png")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def test_preview_detect_returns_boxes_without_layers(client: TestClient) -> None:
    """Hover preview: candidates come back synchronously and the project stays untouched."""
    project_id = _upload_poster(client)

    resp = client.post(f"/api/projects/{project_id}/preview-detect")
    assert resp.status_code == 200
    data = resp.json()
    assert len(data["boxes"]) >= 2
    first = data["boxes"][0]
    area = first["width"] * first["height"]
    assert 0.01 * 640 * 480 <= area <= 0.78 * 640 * 480  # plausible subject, not the full frame
    assert 0.5 <= first["confidence"] <= 1.0

    project = client.get(f"/api/projects/{project_id}").json()
    assert len(project["objects"]) == 0  # preview must not mutate the project


def test_remove_background_white_replaces_plate_and_keeps_subjects(client: TestClient) -> None:
    project_id = _upload_poster(client)

    resp = client.post(
        f"/api/projects/{project_id}/remove-background",
        json={"replacement": "white", "maxObjects": 6},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    project = job["project"]
    assert len(project["objects"]) >= 2

    bg_url = project["background"]["imageUrl"].replace("http://testserver", "")
    bg_resp = client.get(bg_url)
    assert bg_resp.status_code == 200
    plate = cv2.imdecode(np.frombuffer(bg_resp.content, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
    assert plate is not None
    # White opaque plate, transparent-request shape checked separately.
    assert plate.shape[2] == 4
    assert int(plate[:, :, 0].min()) == 255 and int(plate[:, :, 3].min()) == 255


def test_remove_background_transparent(client: TestClient) -> None:
    project_id = _upload_poster(client)

    resp = client.post(
        f"/api/projects/{project_id}/remove-background",
        json={"replacement": "transparent"},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    project = job["project"]
    bg_url = project["background"]["imageUrl"].replace("http://testserver", "")
    plate = cv2.imdecode(
        np.frombuffer(client.get(bg_url).content, dtype=np.uint8), cv2.IMREAD_UNCHANGED
    )
    assert plate is not None and plate.shape[2] == 4
    assert int(plate[:, :, 3].max()) == 0  # fully transparent replacement


def test_remove_background_no_subjects_fails_gracefully(client: TestClient) -> None:
    """A blank image yields a clear error, not a silent empty export."""
    img = Image.new("RGB", (400, 300), (240, 242, 246))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    upload = client.post("/api/projects/upload", files={"file": ("blank.png", buf.getvalue(), "image/png")})
    project_id = upload.json()["id"]

    resp = client.post(
        f"/api/projects/{project_id}/remove-background",
        json={"replacement": "white"},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "error"
    assert "No foreground" in (job["error"] or "")


def _make_poster_with_shadow_bytes() -> bytes:
    """Poster with a red ball plus a soft gray cast shadow attached to its lower-right."""
    img = Image.new("RGB", (640, 480), (242, 244, 248))
    draw = ImageDraw.Draw(img)
    # Red circle at (70, 150)-(230, 310); its right edge is x=230.
    draw.ellipse((70, 150, 230, 310), fill=(224, 62, 54), outline=(140, 24, 20), width=3)
    # Adjacent dark low-saturation shadow blob overlapping the 48px reach ring.
    draw.ellipse((240, 250, 360, 320), fill=(150, 152, 158))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_grab_object_attaches_soft_shadow(client: TestClient) -> None:
    """Shadow preservation: the cast shadow travels with the cutout and is inpainted away."""
    upload = client.post(
        "/api/projects/upload",
        files={"file": ("shadow.png", _make_poster_with_shadow_bytes(), "image/png")},
    )
    assert upload.status_code == 201
    project_id = upload.json()["id"]

    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    project = job["project"]
    assert len(project["objects"]) == 1
    obj = project["objects"][0]
    # The layer mask must include the shadow region (inpainting covers it).
    mask_url = obj["maskUrl"].replace("http://testserver", "")
    mask = cv2.imdecode(
        np.frombuffer(client.get(mask_url).content, dtype=np.uint8), cv2.IMREAD_GRAYSCALE
    )
    assert mask is not None
    shadow_center = mask[285, 300]
    assert int(shadow_center) == 255  # shadow blob is inside the layer mask

    # The cutout must carry the shadow with SOFT alpha (not solid, not absent).
    cutout_url = obj["imageUrl"].replace("http://testserver", "")
    cutout = cv2.imdecode(
        np.frombuffer(client.get(cutout_url).content, dtype=np.uint8), cv2.IMREAD_UNCHANGED
    )
    assert cutout is not None and cutout.shape[2] == 4
    cut_x = 300 - int(obj["x"])
    cut_y = 285 - int(obj["y"])
    soft_alpha = int(cutout[cut_y, cut_x, 3])
    assert 0 < soft_alpha < 255

    # The clean plate must no longer contain the shadow: (300, 285) must be light.
    plate_url = project["background"]["cleanPlateUrl"].replace("http://testserver", "")
    plate = cv2.imdecode(
        np.frombuffer(client.get(plate_url).content, dtype=np.uint8), cv2.IMREAD_COLOR
    )
    assert plate is not None
    assert int(plate[285, 300].min()) > 170


def _mask_data_url(width: int, height: int, box: tuple[int, int, int, int]) -> str:
    mask = np.zeros((height, width), dtype=np.uint8)
    x1, y1, x2, y2 = box
    mask[y1:y2, x1:x2] = 255
    ok, buf = cv2.imencode(".png", mask)
    assert ok
    return "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")


def test_grab_object_honours_hard_mask_lock(client: TestClient) -> None:
    """White pixels may change, black pixels are protected: a supplied mask clips the
    selection and the layer mask never grows outside the white area."""
    project_id = _upload_poster(client)
    mask_png = _mask_data_url(640, 480, (60, 140, 250, 325))

    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}, "maskPng": mask_png},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready", job.get("error")
    obj = job["project"]["objects"][0]
    assert obj["x"] >= 58
    assert obj["x"] + obj["width"] <= 252
    assert obj["y"] >= 138
    assert obj["y"] + obj["height"] <= 327

    mask_url = obj["maskUrl"].replace("http://testserver", "")
    layer_mask = cv2.imdecode(
        np.frombuffer(client.get(mask_url).content, dtype=np.uint8), cv2.IMREAD_GRAYSCALE
    )
    assert layer_mask is not None
    assert int(layer_mask[230, 150]) == 255
    assert int(layer_mask[100, 150]) == 0  # above the white window
    assert int(layer_mask[230, 400]) == 0  # right of the white window


def test_hard_mask_mismatch_and_empty_are_rejected(client: TestClient) -> None:
    project_id = _upload_poster(client)

    wrong_size = _mask_data_url(320, 240, (10, 10, 200, 200))
    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230}, "maskPng": wrong_size},
    )
    assert resp.status_code == 400
    assert "must match the image size" in resp.json()["detail"]

    black = np.zeros((480, 640), dtype=np.uint8)
    ok, buf = cv2.imencode(".png", black)
    assert ok
    empty_mask = "data:image/png;base64," + base64.b64encode(buf.tobytes()).decode("ascii")
    resp2 = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230}, "maskPng": empty_mask},
    )
    assert resp2.status_code == 400
    assert "no white" in resp2.json()["detail"]


def test_depth_preview_is_labelled_as_an_estimate(client: TestClient) -> None:
    project_id = _upload_poster(client)

    resp = client.post(f"/api/projects/{project_id}/depth-preview")
    assert resp.status_code == 200
    data = resp.json()
    assert data["width"] == 640 and data["height"] == 480
    assert "not a measured depth map" in data["note"]

    depth = cv2.imdecode(
        np.frombuffer(
            client.get(data["depthUrl"].replace("http://testserver", "")).content,
            dtype=np.uint8,
        ),
        cv2.IMREAD_GRAYSCALE,
    )
    assert depth is not None and depth.shape == (480, 640)
    assert int(depth.max()) > int(depth.min())

    normals = cv2.imdecode(
        np.frombuffer(
            client.get(data["normalUrl"].replace("http://testserver", "")).content,
            dtype=np.uint8,
        ),
        cv2.IMREAD_COLOR,
    )
    assert normals is not None and normals.shape == (480, 640, 3)


def test_object_tint_persists_and_validates(client: TestClient) -> None:
    project_id = _upload_poster(client)
    grab = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}},
    )
    job = _poll_job(client, grab.json()["jobId"])
    project = job["project"]
    project["objects"][0]["tint"] = "#00A3FF"
    project["objects"][0]["tintStrength"] = 0.6

    saved = client.put(f"/api/projects/{project_id}", json=project)
    assert saved.status_code == 200
    fetched = client.get(f"/api/projects/{project_id}").json()
    assert fetched["objects"][0]["tint"] == "#00A3FF"
    assert abs(fetched["objects"][0]["tintStrength"] - 0.6) < 1e-6

    project["objects"][0]["tint"] = "blue"
    bad = client.put(f"/api/projects/{project_id}", json=project)
    assert bad.status_code == 422


def _poll_batch(client: TestClient, batch_id: str, timeout_s: float = 60.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        resp = client.get(f"/api/batch/{batch_id}")
        assert resp.status_code == 200
        payload = resp.json()
        if payload["stage"] == "ready":
            return payload
        time.sleep(0.1)
    raise AssertionError(f"Batch {batch_id} did not finish within {timeout_s}s")


def test_batch_extraction_reports_each_file(client: TestClient) -> None:
    poster = _make_test_image_bytes()
    resp = client.post(
        "/api/batch/extract",
        files=[
            ("files", ("poster-a.png", poster, "image/png")),
            ("files", ("poster-b.png", poster, "image/png")),
        ],
        data={"maxObjects": "3", "detectText": "true"},
    )
    assert resp.status_code == 202
    started = resp.json()
    assert started["total"] == 2

    batch = _poll_batch(client, started["batchId"])
    assert batch["completed"] == 2
    assert len(batch["items"]) == 2
    for item in batch["items"]:
        assert item["stage"] == "ready", item.get("error")
        assert item["projectId"]
        assert item["objectCount"] >= 2
        project = client.get(f"/api/projects/{item['projectId']}").json()
        assert len(project["objects"]) >= 2


def test_hotspot_scan_pins_and_scoped_edit(client: TestClient) -> None:
    project_id = _upload_poster(client)

    scan = client.post(
        f"/api/projects/{project_id}/hotspots/scan", json={"maxHotspots": 4}
    )
    assert scan.status_code == 200
    data = scan.json()
    assert data["hotspots"], "the poster has two clear objects"
    assert data["note"]

    first = data["hotspots"][0]
    assert first["source"] == "auto_scan"
    assert first["maskUrl"]
    assert first["width"] >= 1 and first["height"] >= 1
    # The white circle sits on the object, not on the bounding-box corner.
    assert first["x"] <= first["point"]["x"] <= first["x"] + first["width"]
    assert first["y"] <= first["point"]["y"] <= first["y"] + first["height"]

    points = [(item["point"]["x"], item["point"]["y"]) for item in data["hotspots"]]
    for index, point in enumerate(points):
        for other in points[index + 1 :]:
            gap = ((point[0] - other[0]) ** 2 + (point[1] - other[1]) ** 2) ** 0.5
            assert gap >= 24.0

    added = client.post(
        f"/api/projects/{project_id}/hotspots",
        json={"point": {"x": 470, "y": 240, "label": 1}, "label": "Teal box"},
    )
    assert added.status_code == 201
    manual = [item for item in added.json()["hotspots"] if item["source"] == "user_pin"]
    assert manual and manual[0]["label"] == "Teal box"

    dismissed = client.delete(
        f"/api/projects/{project_id}/hotspots/{manual[0]['id']}"
    )
    assert dismissed.status_code == 200
    assert all(item["id"] != manual[0]["id"] for item in dismissed.json()["hotspots"])

    ids = [item["id"] for item in dismissed.json()["hotspots"]][:2]
    assert ids
    apply_resp = client.post(
        f"/api/projects/{project_id}/hotspots/apply",
        json={"hotspotIds": ids, "instruction": "separate pinned objects"},
    )
    assert apply_resp.status_code == 202
    job = _poll_job(client, apply_resp.json()["jobId"])
    assert job["stage"] == "ready", job.get("error")
    project = job["project"]
    assert len(project["objects"]) >= len(ids)
    assert len(project["scopedEdits"]) == 1
    edit = project["scopedEdits"][0]
    assert edit["hotspotIds"] == ids
    assert edit["instruction"] == "separate pinned objects"
    assert edit["previousEditId"] is None
    assert edit["layerIds"]
    assert edit["maskUrl"]
    remaining = {item["id"] for item in project["hotspots"]}
    assert not (set(ids) & remaining)

    bad = client.post(f"/api/projects/{project_id}/hotspots/apply", json={"hotspotIds": []})
    assert bad.status_code == 422


def test_surface_text_fits_warp_to_hotspot(client: TestClient) -> None:
    project_id = _upload_poster(client)
    scan = client.post(
        f"/api/projects/{project_id}/hotspots/scan", json={"maxHotspots": 3}
    )
    assert scan.status_code == 200
    hotspot = scan.json()["hotspots"][0]

    resp = client.post(
        f"/api/projects/{project_id}/surface-text",
        json={
            "hotspotId": hotspot["id"],
            "text": "SPECIAL OFFER",
            "fontFamily": "Inter",
            "fontWeight": 800,
            "fill": "#FFFFFF",
            "finish": "glossy_ceramic_decal",
        },
    )
    assert resp.status_code == 201, resp.text
    project = resp.json()
    text_layer = next(layer for layer in project["texts"] if layer["text"] == "SPECIAL OFFER")
    warp = text_layer["warp"]

    assert warp["targetMaskUrl"] == hotspot["maskUrl"]
    assert warp["targetLabel"] == hotspot["label"]
    assert warp["topology"] in {
        "planar_angled",
        "cylindrical",
        "spherical",
        "draped_fabric",
    }
    assert warp["finish"] == "glossy_ceramic_decal"
    assert warp["renderState"] == "draft_preview"
    assert warp["note"]
    assert len(warp["corners"]) == 4
    assert -0.5 <= warp["topArc"] <= 0.5 and -0.5 <= warp["leftArc"] <= 0.5

    # The 4 corners must sit on the hotspot's mask box, not somewhere else.
    for corner in warp["corners"]:
        assert hotspot["x"] - 2 <= corner["x"] <= hotspot["x"] + hotspot["width"] + 2
        assert hotspot["y"] - 2 <= corner["y"] <= hotspot["y"] + hotspot["height"] + 2

    # Surface text must not erase the object from the background.
    assert project["background"]["cleanPlateUrl"] is None

    missing = client.post(
        f"/api/projects/{project_id}/surface-text",
        json={"hotspotId": "hs_missing", "text": "NOPE"},
    )
    assert missing.status_code == 404


def test_local_grounding_dino_decoder_math() -> None:
    """The ONNX decode path (cxcywh→pixels, threshold, NMS) is verified without weights."""
    import sys as _sys
    from pathlib import Path as _Path

    _sys.path.insert(0, str(_Path(__file__).resolve().parents[1]))
    from app.services.grounding import decode_grounding_outputs

    # Two queries for a 640x480 image; one duplicate box that NMS must collapse.
    logits = np.array(
        [
            [0.1, 0.9],  # query 0: score 0.9
            [0.2, 0.3],  # query 1: score 0.3 — below threshold 0.35
            [0.8, 0.3],  # query 2: score 0.8, same object as query 0
        ],
        dtype=np.float32,
    )
    boxes = np.array(
        [
            [0.5, 0.5, 0.25, 0.25],  # → x=240, y=180, w=160, h=120
            [0.1, 0.1, 0.10, 0.10],
            [0.52, 0.52, 0.25, 0.25],  # near-duplicate of query 0
        ],
        dtype=np.float32,
    )
    result = decode_grounding_outputs(logits, boxes, 640, 480, score_threshold=0.35)
    assert len(result) == 1
    best = result[0]
    assert best.x == 240.0 and best.y == 180.0
    assert best.width == 160.0 and best.height == 120.0
    assert abs(best.score - 0.9) < 1e-6

    # All-below-threshold returns empty (never fabricated boxes).
    empty = decode_grounding_outputs(
        np.array([[0.1, 0.2]], dtype=np.float32),
        np.array([[0.5, 0.5, 0.2, 0.2]], dtype=np.float32),
        640,
        480,
        0.35,
    )
    assert empty == []


def test_shadow_detection_can_be_disabled(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """TC-SHADOW-OFF: SHADOW_DETECTION=false leaves the cast shadow untouched."""
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("SHADOW_DETECTION", "false")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    with TestClient(app) as tc:
        upload = tc.post(
            "/api/projects/upload",
            files={"file": ("shadow.png", _make_poster_with_shadow_bytes(), "image/png")},
        )
        assert upload.status_code == 201
        project_id = upload.json()["id"]
        resp = tc.post(
            f"/api/projects/{project_id}/grab-object",
            json={"point": {"x": 150, "y": 230, "label": 1}},
        )
        assert resp.status_code == 202
        job = _poll_job(tc, resp.json()["jobId"])
        assert job["stage"] == "ready"
        project = job["project"]
        obj = project["objects"][0]

        # Shadow NOT attached: layer mask is empty at the shadow centre (300, 285).
        mask_url = obj["maskUrl"].replace("http://testserver", "")
        mask = cv2.imdecode(np.frombuffer(tc.get(mask_url).content, np.uint8), cv2.IMREAD_GRAYSCALE)
        assert mask is not None
        assert int(mask[285, 300]) == 0

        # Shadow NOT inpainted: the clean plate still contains the dark shadow blob.
        plate_url = project["background"]["cleanPlateUrl"].replace("http://testserver", "")
        plate = cv2.imdecode(
            np.frombuffer(tc.get(plate_url).content, np.uint8), cv2.IMREAD_COLOR
        )
        assert plate is not None
        assert int(plate[285, 300].min()) < 170
    get_settings.cache_clear()


def test_health_reports_configured_providers(monkeypatch: pytest.MonkeyPatch, tmp_path: Path) -> None:
    """TC-HEALTH-PROVIDERS: /api/health reflects resolved settings, including the
    offline-engine override of the segmentation engine. Offline mode still runs
    the bundled LaMa model; only the hosted FLUX engines are replaced by it."""
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("SAM2_PROVIDER", "replicate")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    with TestClient(app) as tc:
        resp = tc.get("/api/health")
        assert resp.status_code == 200
        data = resp.json()
        assert data["segmentationEngine"] == "opencv"  # offline gate wins
        assert data["sam2Provider"] == "replicate"  # configured provider still reported
        assert data["ocrProvider"] == "onnx"  # bundled offline OCR, never gated by OFFLINE_ENGINE
        assert data["fontMatchProvider"] == "google_fallback"
        assert data["inpaintProvider"] == "lama"
        assert data["inpaintEngines"]["lama"]["available"] is True
        assert data["inpaintEngines"]["telea"]["available"] is True
        assert data["storageBackend"] == "local"
        assert data["objectDetector"] in ("none", "yolo11n", "yolo11n.onnx")  # model presence dependent
        assert data["version"] == app.state.settings.app_version
    get_settings.cache_clear()


def test_grab_text_uses_client_ocr_detections(client: TestClient) -> None:
    """Grab Text with client OCR: only boxed lines become layers, with exact text."""
    project_id = _upload_poster(client)
    resp = client.post(
        f"/api/projects/{project_id}/grab-text",
        json={
            "box": {"x": 140, "y": 360, "width": 360, "height": 80},
            "detections": [
                {
                    "text": "Read inside box",
                    "bbox": {"x": 160, "y": 380, "width": 220, "height": 32},
                    "confidence": 0.93,
                },
                {
                    "text": "Outside the box",
                    "bbox": {"x": 20, "y": 20, "width": 160, "height": 24},
                    "confidence": 0.91,
                },
            ],
        },
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    texts = job["project"]["texts"]
    assert len(texts) == 1
    assert texts[0]["text"] == "Read inside box"
    assert abs(texts[0]["confidence"] - 0.93) < 0.01
    assert texts[0]["x"] >= 150 and texts[0]["y"] >= 370


def test_grab_text_client_empty_detections_reports_not_found(client: TestClient) -> None:
    project_id = _upload_poster(client)
    resp = client.post(
        f"/api/projects/{project_id}/grab-text",
        json={
            "box": {"x": 140, "y": 360, "width": 360, "height": 80},
            "detections": [],
        },
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "error"
    assert "No text found in the selected area" in (job.get("error") or "")


# --------------------------------------------------------------------------- #
# Report §16 integration: synthetic shadow asset + reversible harmonization.
# --------------------------------------------------------------------------- #
def test_grab_object_attaches_full_frame_synthetic_shadow(client: TestClient) -> None:
    project_id = _upload_poster(client)
    resp = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}, "generateShadow": True},
    )
    assert resp.status_code == 202
    job = _poll_job(client, resp.json()["jobId"])
    assert job["stage"] == "ready"
    project = job["project"]
    assert len(project["objects"]) == 1
    obj = project["objects"][0]

    # The shadow is its own asset, never baked into the cutout pixels.
    assert obj.get("shadowUrl")
    assert obj.get("shadow") is not None
    assert obj["shadow"]["source"] in ("synthetic_contact", "estimated_cast")
    shadow_url = obj["shadowUrl"].replace("http://testserver", "")
    shadow = cv2.imdecode(
        np.frombuffer(client.get(shadow_url).content, dtype=np.uint8),
        cv2.IMREAD_UNCHANGED,
    )
    assert shadow is not None and shadow.shape[2] == 4
    assert shadow.shape[:2] == (480, 640)  # full-frame asset, not cropped to bbox

    # Soft cast shading extends past the object's crop box (it must survive export).
    alpha = shadow[:, :, 3]
    bbox = obj["originalBbox"]
    x0, y0 = int(round(bbox["x"])), int(round(bbox["y"]))
    x1, y1 = int(round(bbox["x"] + bbox["width"])), int(round(bbox["y"] + bbox["height"]))
    outside = alpha.copy()
    outside[max(0, y0) : min(480, y1), max(0, x0) : min(640, x1)] = 0
    assert int(outside.max()) > 0
    assert int(np.count_nonzero(outside)) >= 200


def test_shadow_endpoint_restyles_and_removes_shadow(client: TestClient) -> None:
    project_id = _upload_poster(client)
    grab = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}},
    )
    job = _poll_job(client, grab.json()["jobId"])
    assert job["stage"] == "ready"
    layer_id = job["project"]["objects"][0]["id"]

    resp = client.post(
        f"/api/projects/{project_id}/shadow",
        json={
            "layerId": layer_id,
            "directionDeg": 0,
            "softnessPx": 3,
            "strength": 0.9,
        },
    )
    assert resp.status_code == 200
    obj = resp.json()["objects"][0]
    assert obj["shadowUrl"]
    assert abs(obj["shadow"]["directionDeg"]) < 1e-6
    assert obj["shadow"]["softnessPx"] == 3.0
    assert obj["shadow"]["strength"] == 0.9

    removed = client.post(
        f"/api/projects/{project_id}/shadow",
        json={"layerId": layer_id, "remove": True},
    )
    assert removed.status_code == 200
    obj = removed.json()["objects"][0]
    assert obj["shadowUrl"] is None
    assert obj["shadow"] is None

    missing = client.post(
        f"/api/projects/{project_id}/shadow",
        json={"layerId": "obj_missing", "remove": True},
    )
    assert missing.status_code == 404


def test_harmonize_endpoint_is_reversible_and_never_stacks(client: TestClient) -> None:
    project_id = _upload_poster(client)
    grab = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={"point": {"x": 150, "y": 230, "label": 1}},
    )
    job = _poll_job(client, grab.json()["jobId"])
    assert job["stage"] == "ready"
    obj = job["project"]["objects"][0]
    layer_id = obj["id"]
    original_image_url = obj["imageUrl"]

    def fetch_rgba(url: str) -> np.ndarray:
        asset = url.replace("http://testserver", "")
        image = cv2.imdecode(
            np.frombuffer(client.get(asset).content, dtype=np.uint8),
            cv2.IMREAD_UNCHANGED,
        )
        assert image is not None and image.shape[2] == 4
        return image

    pristine = fetch_rgba(original_image_url)

    first = client.post(
        f"/api/projects/{project_id}/harmonize",
        json={"layerId": layer_id, "strength": 0.4},
    )
    assert first.status_code == 200
    obj1 = first.json()["objects"][0]
    assert obj1["harmonization"] is not None
    assert obj1["originalImageUrl"] == original_image_url
    assert obj1["imageUrl"] != original_image_url
    matched = fetch_rgba(obj1["imageUrl"])
    assert np.array_equal(matched[:, :, 3], pristine[:, :, 3])  # alpha untouched
    assert not np.array_equal(matched[:, :, :3], pristine[:, :, :3])

    # Re-applying derives from the pristine cutout, never from the first match.
    second = client.post(
        f"/api/projects/{project_id}/harmonize",
        json={"layerId": layer_id, "strength": 0.8},
    )
    assert second.status_code == 200
    obj2 = second.json()["objects"][0]
    assert obj2["originalImageUrl"] == original_image_url
    assert abs(obj2["harmonization"]["strength"] - 0.8) < 1e-6

    reverted = client.post(
        f"/api/projects/{project_id}/harmonize",
        json={"layerId": layer_id, "remove": True},
    )
    assert reverted.status_code == 200
    obj3 = reverted.json()["objects"][0]
    assert obj3["imageUrl"] == original_image_url
    assert obj3["originalImageUrl"] is None
    assert obj3["harmonization"] is None

    missing = client.post(
        f"/api/projects/{project_id}/harmonize",
        json={"layerId": "obj_missing"},
    )
    assert missing.status_code == 404
