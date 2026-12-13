from __future__ import annotations

import base64
import io
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.main import create_app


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


def _mango_image() -> bytes:
    img = Image.new("RGB", (400, 300), (245, 245, 245))
    draw = ImageDraw.Draw(img)
    draw.ellipse((110, 60, 290, 250), fill=(230, 150, 20), outline=(150, 90, 10), width=3)
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _mask_from_data_url(value: str) -> np.ndarray:
    payload = value.split(",", 1)[1]
    raw = base64.b64decode(payload)
    return cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_GRAYSCALE)


def test_preview_selection_returns_area_without_changing_project(
    client: TestClient,
) -> None:
    upload = client.post(
        "/api/projects/upload", files={"file": ("mango.png", _mango_image(), "image/png")}
    )
    project_id = upload.json()["id"]

    resp = client.post(
        f"/api/projects/{project_id}/preview-selection",
        json={"box": {"x": 100, "y": 45, "width": 200, "height": 215}},
    )
    assert resp.status_code == 200, resp.text
    payload = resp.json()
    mask = _mask_from_data_url(payload["maskPng"])
    assert mask.shape == (300, 400)
    assert payload["area"] > 5000
    ellipse_area = np.pi * 90 * 95
    assert 0.5 * ellipse_area <= payload["area"] <= 1.5 * ellipse_area
    assert int(mask[5, 5]) == 0
    assert int(mask[150, 200]) == 255
    assert payload["bbox"]["x"] >= 90
    assert payload["bbox"]["width"] <= 220

    # The preview must not create a layer or touch the plate.
    project = client.get(f"/api/projects/{project_id}").json()
    assert project["objects"] == []
    assert project["background"]["plateRevision"] == 0


def test_commit_with_preview_mask_cuts_only_the_marked_area(client: TestClient) -> None:
    upload = client.post(
        "/api/projects/upload", files={"file": ("mango.png", _mango_image(), "image/png")}
    )
    project_id = upload.json()["id"]
    preview = client.post(
        f"/api/projects/{project_id}/preview-selection",
        json={"point": {"x": 200, "y": 150, "label": 1}},
    ).json()

    job = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={
            "point": {"x": 200, "y": 150, "label": 1},
            "maskPng": preview["maskPng"],
            "autoInpaint": False,
        },
    )
    assert job.status_code == 202, job.text

    import time

    status = client.get(f"/api/jobs/{job.json()['jobId']}").json()
    deadline = time.monotonic() + 20.0
    while status["stage"] not in ("ready", "error") and time.monotonic() < deadline:
        time.sleep(0.05)
        status = client.get(f"/api/jobs/{job.json()['jobId']}").json()
    assert status["stage"] == "ready", status

    project = client.get(f"/api/projects/{project_id}").json()
    layer = project["objects"][0]
    mask_resp = client.get(layer["maskUrl"].replace("http://testserver", ""))
    mask = cv2.imdecode(np.frombuffer(mask_resp.content, np.uint8), cv2.IMREAD_GRAYSCALE)
    preview_mask = _mask_from_data_url(preview["maskPng"])
    # The removal follows the confirmed preview, not a bigger guessed area.
    assert int(np.count_nonzero(mask > 127)) <= int(
        np.count_nonzero(preview_mask > 127) * 1.05
    )
    assert int(mask[5, 5]) == 0
