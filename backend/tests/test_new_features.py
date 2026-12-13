from __future__ import annotations

import io
from pathlib import Path

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.config import Settings
from app.main import create_app
from app.services.segmentation import OpenCVSegmentationService
from app.schemas.project import PointPrompt


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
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
    draw.ellipse((155, 80, 175, 100), fill=(120, 180, 60))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def test_click_selects_whole_object_not_patch() -> None:
    import asyncio

    image = cv2.imdecode(np.frombuffer(_mango_image(), dtype=np.uint8), cv2.IMREAD_COLOR)
    service = OpenCVSegmentationService()
    result = asyncio.run(service.segment_prompt(image, point=PointPrompt(x=140, y=150, label=1)))
    area = int(np.count_nonzero(result.mask))
    expected = np.pi * 90 * 90
    assert 0.55 * expected <= area <= 1.35 * expected
    cy, cx = 155, 140
    assert int(result.mask[cy, cx]) == 255
    assert int(result.mask[5, 5]) == 0


def test_grab_box_keeps_background_transparent(client: TestClient) -> None:
    """A box grab that contains background must cut out the object only."""
    upload = client.post(
        "/api/projects/upload", files={"file": ("mango.png", _mango_image(), "image/png")}
    )
    project_id = upload.json()["id"]
    job = client.post(
        f"/api/projects/{project_id}/grab-object",
        json={
            "box": {"x": 100, "y": 45, "width": 200, "height": 215},
            "autoInpaint": False,
        },
    )
    assert job.status_code == 202

    import time

    deadline = 20.0
    started = time.monotonic()
    status = client.get(f"/api/jobs/{job.json()['jobId']}").json()
    while time.monotonic() - started < deadline:
        status = client.get(f"/api/jobs/{job.json()['jobId']}").json()
        if status["stage"] in ("ready", "error"):
            break
        time.sleep(0.05)
    assert status["stage"] == "ready", status

    project = client.get(f"/api/projects/{project_id}").json()
    layer = project["objects"][0]

    cutout = client.get(layer["imageUrl"].replace("http://testserver", ""))
    assert cutout.status_code == 200
    rgba = cv2.imdecode(np.frombuffer(cutout.content, np.uint8), cv2.IMREAD_UNCHANGED)
    assert rgba.shape[2] == 4
    # The four corners of the cutout box were background: they must be transparent.
    for cy, cx in ((0, 0), (0, -1), (-1, 0), (-1, -1)):
        assert int(rgba[cy, cx, 3]) == 0
    assert int(rgba[rgba.shape[0] // 2, rgba.shape[1] // 2, 3]) >= 250

    # The removal mask follows the object, not the requested box.
    mask = client.get(layer["maskUrl"].replace("http://testserver", ""))
    binary = cv2.imdecode(np.frombuffer(mask.content, np.uint8), cv2.IMREAD_GRAYSCALE)
    kept = int(np.count_nonzero(binary > 127))
    ellipse_area = np.pi * 90 * 95
    assert 0.55 * ellipse_area <= kept <= 1.5 * ellipse_area
    assert int(binary[5, 5]) == 0


def test_ai_provider_registry_and_settings(client: TestClient) -> None:
    providers = client.get("/api/ai/providers").json()["providers"]
    ids = {item["id"] for item in providers}
    assert {"openai", "anthropic", "google", "custom", "ollama", "azure_openai"}.issubset(ids)

    resp = client.put("/api/ai/settings", json={
        "activeProvider": "custom",
        "providers": {
            "custom": {"apiKey": "secret-key-123456", "baseUrl": "https://llm.example.com/v1", "model": "local-model"}
        },
    })
    assert resp.status_code == 200
    settings = client.get("/api/ai/settings").json()
    assert settings["activeProvider"] == "custom"
    assert settings["providers"]["custom"]["apiKey"] == "••••••••"
    assert settings["providers"]["custom"]["apiKey"] != "secret-key-123456"
    assert settings["providers"]["custom"]["baseUrl"] == "https://llm.example.com/v1"


def test_smart_context_summarizes_document(client: TestClient) -> None:
    upload = client.post("/api/projects/upload", files={"file": ("mango.png", _mango_image(), "image/png")})
    assert upload.status_code == 201
    project_id = upload.json()["id"]
    resp = client.post("/api/ai/smart-context", json={
        "projectId": project_id,
        "includeLayers": True,
        "customNotes": "Focus on the mango",
    })
    assert resp.status_code == 200
    body = resp.json()
    assert "mango" in body["summary"]
    assert "Focus on the mango" in body["summary"]
    assert body["approxTokens"] > 0


def test_mcp_server_crud(client: TestClient) -> None:
    saved = client.put("/api/mcp/servers", json={
        "name": "Test stdio server",
        "transport": "stdio",
        "command": "python",
        "args": ["-c", "pass"],
        "enabled": False,
    })
    assert saved.status_code == 200
    server_id = saved.json()["server"]["id"]
    servers = client.get("/api/mcp/servers").json()["servers"]
    assert any(item["id"] == server_id for item in servers)
    removed = client.delete(f"/api/mcp/servers/{server_id}")
    assert removed.json()["removed"] is True
    assert client.get("/api/mcp/servers").json()["servers"] == []


def test_remove_background_from_selected_object(client: TestClient) -> None:
    upload = client.post("/api/projects/upload", files={"file": ("mango.png", _mango_image(), "image/png")})
    project_id = upload.json()["id"]
    job = client.post(f"/api/projects/{project_id}/grab-object", json={
        "point": {"x": 150, "y": 150, "label": 1},
        "autoInpaint": False,
    })
    assert job.status_code == 202
    deadline = 10.0
    import time

    started = time.monotonic()
    while time.monotonic() - started < deadline:
        status = client.get(f"/api/jobs/{job.json()['jobId']}").json()
        if status["stage"] in ("ready", "error"):
            break
        time.sleep(0.05)
    assert status["stage"] == "ready"
    project = client.get(f"/api/projects/{project_id}").json()
    assert len(project["objects"]) == 1
    layer_id = project["objects"][0]["id"]
    before = project["objects"][0]["imageUrl"]
    result = client.post(f"/api/projects/{project_id}/objects/{layer_id}/remove-background")
    assert result.status_code == 200
    after = result.json()["objects"][0]["imageUrl"]
    assert after != before
