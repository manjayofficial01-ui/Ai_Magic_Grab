from __future__ import annotations

import asyncio
import base64
import io
import time
from pathlib import Path

import numpy as np
import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

from app.schemas.project import BoundingBox, PolygonPoint
from app.services.ocr import OCRDetection
from app.services.unflatten import DecompositionOutput, UnflattenService
from app.config import Settings
from app.main import create_app


def _poster_png() -> bytes:
    img = Image.new("RGB", (320, 240), (244, 245, 248))
    draw = ImageDraw.Draw(img)
    draw.ellipse((20, 140, 120, 230), fill=(224, 62, 54))
    draw.rectangle((180, 130, 290, 220), fill=(20, 160, 152))
    # Text-like dark bars in the top band.
    for i in range(6):
        x0 = 40 + i * 34
        draw.rectangle((x0, 36, x0 + 22, 70), fill=(25, 32, 48))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _make_detection() -> OCRDetection:
    poly = [
        PolygonPoint(x=40, y=36),
        PolygonPoint(x=240, y=36),
        PolygonPoint(x=240, y=70),
        PolygonPoint(x=40, y=70),
    ]
    mask = np.zeros((240, 320), dtype=np.uint8)
    mask[36:70, 40:240] = 255
    return OCRDetection(
        text="HELLO SALE",
        polygon=poly,
        bbox=BoundingBox(x=40, y=36, width=200, height=34),
        rotation=0.0,
        font_size=24.0,
        fill_hex="#192030",
        confidence=0.62,
        mask=mask,
    )


class FakeOCR:
    def __init__(self, detections: list[OCRDetection]) -> None:
        self._detections = detections
        self.calls = 0

    async def detect_text(self, image_bgr: np.ndarray) -> list[OCRDetection]:
        self.calls += 1
        return list(self._detections)


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    monkeypatch.setenv("WAVESPEED_API_KEY", "")
    monkeypatch.setenv("FAL_KEY", "")
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    get_settings.cache_clear()


@pytest.fixture()
def cloud_client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "false")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    monkeypatch.setenv("WAVESPEED_API_KEY", "test-wavespeed-key")
    monkeypatch.setenv("FAL_KEY", "")
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    get_settings.cache_clear()


def _upload(client: TestClient) -> str:
    resp = client.post(
        "/api/projects/upload",
        files={"file": ("poster.png", _poster_png(), "image/png")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def _fake_design_output(image_png: bytes) -> DecompositionOutput:
    """Build a provider-like result from the uploaded image so recomposite matches."""
    src = np.array(Image.open(io.BytesIO(image_png)).convert("RGB"))
    h, w = src.shape[:2]
    base = np.full((h, w, 4), 244, dtype=np.uint8)
    base[:, :, 3] = 255
    # Two rectangular regions are lifted out as RGBA layers and filled in the base.
    boxes = [(140, 230, 20, 120), (130, 220, 180, 290)]
    layers: list[np.ndarray] = []
    for y1, y2, x1, x2 in boxes:
        layer = np.zeros((h, w, 4), dtype=np.uint8)
        layer[y1:y2, x1:x2, :3] = src[y1:y2, x1:x2]
        layer[y1:y2, x1:x2, 3] = 255
        layers.append(layer)
        base[y1:y2, x1:x2, :3] = 244

    def png(arr: np.ndarray) -> bytes:
        buf = io.BytesIO()
        Image.fromarray(arr, mode="RGBA").save(buf, format="PNG")
        return buf.getvalue()

    return DecompositionOutput(
        engine="wavespeed_seedream",
        label="Seedream 5.5 layer decomposition",
        provider="WaveSpeedAI",
        images=[png(base), *(png(layer) for layer in layers)],
        cost_estimate_usd=0.14,
    )


def test_capabilities_list_local_text_and_hosted_engines(client: TestClient) -> None:
    resp = client.get("/api/unflatten/capabilities")
    assert resp.status_code == 200
    data = resp.json()
    assert data["offlineEngine"] is True
    assert "textAvailable" in data
    engines = {item["id"]: item for item in data["engines"]}
    assert set(engines) == {"wavespeed_seedream", "fal_qwen"}
    assert all(item["available"] is False for item in engines.values())


def test_text_stage_preview_does_not_touch_project_and_apply_commits_once(
    client: TestClient,
) -> None:
    project_id = _upload(client)
    unflatten: UnflattenService = client.app.state.unflatten
    unflatten._ocr = FakeOCR([_make_detection()])

    before = client.get(f"/api/projects/{project_id}").json()
    resp = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 4},
    )
    assert resp.status_code == 200, resp.text
    stage = resp.json()
    assert stage["mode"] == "text"
    assert stage["provider"] == "local"
    assert stage["costEstimateUsd"] == 0
    assert stage["imageLeftDevice"] is False
    assert len(stage["preview"]["texts"]) == 1
    text = stage["preview"]["texts"][0]
    assert text["text"] == "HELLO SALE"
    assert text["backupImageUrl"]
    assert any(item["kind"] == "filled" for item in stage["provenance"])
    assert any("low OCR confidence" in warning for warning in stage["warnings"])
    assert stage["preview"]["background"]["cleanPlateUrl"].startswith("http://testserver/api/assets/")

    # Cancel/fail path: live project is unchanged while staged.
    live = client.get(f"/api/projects/{project_id}").json()
    assert live["texts"] == before["texts"]
    assert live["background"] == before["background"]
    assert live["steps"] == before["steps"]

    # Apply: one history step, text layer added, backup asset still served.
    applied = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    assert applied.status_code == 200, applied.text
    doc = applied.json()
    assert len(doc["texts"]) == 1
    assert doc["texts"][0]["text"] == "HELLO SALE"
    assert doc["steps"][-1]["tool"] == "unflatten_text"
    assert doc["layerOrder"][-1] == doc["texts"][0]["id"]
    backup_key = text["backupImageUrl"].split("/api/assets/", 1)[1]
    assert client.get(f"/api/assets/{backup_key}").status_code == 200

    # The same stage cannot be applied twice.
    again = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    assert again.status_code == 410


def test_text_stage_discard_and_no_text(client: TestClient) -> None:
    project_id = _upload(client)
    unflatten: UnflattenService = client.app.state.unflatten
    unflatten._ocr = FakeOCR([])
    empty = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea"},
    )
    assert empty.status_code == 400
    assert "No readable text" in empty.json()["detail"]
    assert client.get(f"/api/projects/{project_id}").json()["texts"] == []

    unflatten._ocr = FakeOCR([_make_detection()])
    staged = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 2},
    ).json()
    discard = client.delete(f"/api/projects/{project_id}/unflatten/{staged['stageId']}")
    assert discard.status_code == 204
    apply_after = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": staged["stageId"]}
    )
    assert apply_after.status_code == 410
    assert client.get(f"/api/projects/{project_id}").json()["texts"] == []


def test_design_requires_consent_and_key_and_offline_blocks(client: TestClient) -> None:
    project_id = _upload(client)
    resp = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "design", "engine": "wavespeed_seedream", "consent": True},
    )
    assert resp.status_code == 400
    assert "Offline engine" in resp.json()["detail"]


def test_design_requires_consent_and_configured_key(cloud_client: TestClient) -> None:
    project_id = _upload(cloud_client)
    caps = cloud_client.get("/api/unflatten/capabilities").json()
    engines = {item["id"]: item for item in caps["engines"]}
    assert engines["wavespeed_seedream"]["available"] is True
    assert engines["fal_qwen"]["available"] is False

    no_consent = cloud_client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "design", "engine": "wavespeed_seedream", "consent": False},
    )
    assert no_consent.status_code == 400
    assert "Consent" in no_consent.json()["detail"]

    no_key = cloud_client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "design", "engine": "fal_qwen", "consent": True},
    )
    assert no_key.status_code == 400
    assert "FAL_KEY" in no_key.json()["detail"]


def test_design_stage_validation_and_apply(cloud_client: TestClient) -> None:
    project_id = _upload(cloud_client)
    unflatten: UnflattenService = cloud_client.app.state.unflatten
    calls: list[tuple[str, str | None, int]] = []

    async def fake_runner(engine_id: str, image_png: bytes, prompt: str | None, max_layers: int):
        calls.append((engine_id, prompt, max_layers))
        return _fake_design_output(image_png)

    unflatten._provider_runner = fake_runner
    before = cloud_client.get(f"/api/projects/{project_id}").json()
    resp = cloud_client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={
            "mode": "design",
            "engine": "wavespeed_seedream",
            "consent": True,
            "prompt": "split the poster",
            "maxLayers": 5,
        },
    )
    assert resp.status_code == 200, resp.text
    stage = resp.json()
    assert calls == [("wavespeed_seedream", "split the poster", 5)]
    assert stage["imageLeftDevice"] is True
    assert stage["costEstimateUsd"] == 0.14
    assert stage["metrics"]["layerCount"] == 2
    assert stage["metrics"]["recompositeMae"] is not None
    assert len(stage["preview"]["objects"]) == 2
    obj = stage["preview"]["objects"][0]
    assert obj["imageUrl"] and obj["maskUrl"]
    assert stage["preview"]["background"]["imageUrl"].startswith("http://testserver/api/assets/")

    # Still unchanged before apply.
    assert cloud_client.get(f"/api/projects/{project_id}").json()["objects"] == before["objects"]

    applied = cloud_client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    assert applied.status_code == 200, applied.text
    doc = applied.json()
    assert len(doc["objects"]) == 2
    assert doc["steps"][-1]["tool"] == "unflatten_design"
    assert doc["steps"][-1]["params"]["costEstimateUsd"] == 0.14
    assert doc["background"]["plateRevision"] == before["background"]["plateRevision"] + 1


def test_design_rejects_malformed_provider_output_without_changing_project(
    cloud_client: TestClient,
) -> None:
    project_id = _upload(cloud_client)
    unflatten: UnflattenService = cloud_client.app.state.unflatten
    before = cloud_client.get(f"/api/projects/{project_id}").json()

    async def only_one_image(engine_id: str, image_png: bytes, prompt: str | None, max_layers: int):
        return DecompositionOutput(
            engine="wavespeed_seedream",
            label="Seedream 5.5 layer decomposition",
            provider="WaveSpeedAI",
            images=[b"not-a-png", b"also-bad"],
            cost_estimate_usd=0.1,
        )

    unflatten._provider_runner = only_one_image
    resp = cloud_client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "design", "engine": "wavespeed_seedream", "consent": True},
    )
    assert resp.status_code == 400
    assert "Nothing was changed" in resp.json()["detail"]

    async def no_layers(engine_id: str, image_png: bytes, prompt: str | None, max_layers: int):
        base = Image.new("RGBA", (320, 240), (240, 240, 240, 255))
        empty = Image.new("RGBA", (320, 240), (0, 0, 0, 0))
        bufs = []
        for img in (base, empty):
            buf = io.BytesIO()
            img.save(buf, format="PNG")
            bufs.append(buf.getvalue())
        return DecompositionOutput(
            engine="wavespeed_seedream",
            label="Seedream",
            provider="WaveSpeedAI",
            images=bufs,
            cost_estimate_usd=0.1,
        )

    unflatten._provider_runner = no_layers
    empty_resp = cloud_client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "design", "engine": "wavespeed_seedream", "consent": True},
    )
    assert empty_resp.status_code == 400
    assert "no usable layers" in empty_resp.json()["detail"]
    after = cloud_client.get(f"/api/projects/{project_id}").json()
    assert after["objects"] == before["objects"]
    assert after["background"] == before["background"]


def test_expired_stage_is_rejected(client: TestClient) -> None:
    project_id = _upload(client)
    unflatten: UnflattenService = client.app.state.unflatten
    unflatten._ocr = FakeOCR([_make_detection()])
    staged = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 2},
    ).json()
    # Force the stored stage record to look expired.
    stage_key = f"projects/{project_id}/staging/{staged['stageId']}/stage.json"
    storage = unflatten.storage
    raw = asyncio.run(storage.get_bytes(stage_key)).decode("utf-8")
    import json

    payload = json.loads(raw)
    payload["expiresAt"] = time.time() - 5
    asyncio.run(storage.put_bytes(stage_key, json.dumps(payload).encode("utf-8"), "application/json"))
    resp = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": staged["stageId"]}
    )
    assert resp.status_code == 410
    assert client.get(f"/api/projects/{project_id}").json()["texts"] == []


def _put_user_text_layer(client: TestClient, project_id: str, staged_layer: dict) -> None:
    """Simulate the user adding their own text layer while a preview is open."""
    doc = client.get(f"/api/projects/{project_id}").json()
    user_layer = dict(staged_layer)
    user_layer.update(
        {"id": "txt_user_own", "name": "My own text", "text": "MY OWN TEXT", "backupImageUrl": None}
    )
    doc["texts"] = [user_layer]
    doc["layerOrder"] = ["txt_user_own"]
    put = client.put(f"/api/projects/{project_id}", json=doc)
    assert put.status_code == 200, put.text


def test_apply_refuses_when_project_changed_after_staging(client: TestClient) -> None:
    """AC-01: Apply must never silently discard work done after the preview was staged.

    The staged layers were computed from a snapshot, so applying them over newer
    edits would lose them with no undo path. Apply must refuse (409) and keep the
    user's layer.
    """
    project_id = _upload(client)
    unflatten: UnflattenService = client.app.state.unflatten
    unflatten._ocr = FakeOCR([_make_detection()])

    stage = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 4},
    ).json()

    _put_user_text_layer(client, project_id, stage["preview"]["texts"][0])
    assert [t["text"] for t in client.get(f"/api/projects/{project_id}").json()["texts"]] == [
        "MY OWN TEXT"
    ]

    applied = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    assert applied.status_code == 409, applied.text
    assert "changed since this preview" in applied.json()["detail"]

    # The user's layer survives and nothing from the preview was committed.
    after = client.get(f"/api/projects/{project_id}").json()
    assert [t["text"] for t in after["texts"]] == ["MY OWN TEXT"]
    assert not any(step["tool"] == "unflatten_text" for step in after["steps"])


def test_apply_succeeds_when_project_unchanged_since_staging(client: TestClient) -> None:
    """The guard must not misfire: an untouched project still applies normally."""
    project_id = _upload(client)
    unflatten: UnflattenService = client.app.state.unflatten
    unflatten._ocr = FakeOCR([_make_detection()])

    stage = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 4},
    ).json()

    applied = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    assert applied.status_code == 200, applied.text
    assert [t["text"] for t in applied.json()["texts"]] == ["HELLO SALE"]


def test_apply_refuses_when_only_the_plate_changed_after_staging(client: TestClient) -> None:
    """Design mode replaces the plate too, so a plate change must also block Apply."""
    project_id = _upload(client)
    unflatten: UnflattenService = client.app.state.unflatten
    unflatten._ocr = FakeOCR([_make_detection()])

    stage = client.post(
        f"/api/projects/{project_id}/unflatten/stage",
        json={"mode": "text", "inpaintMode": "telea", "dilationRadius": 4},
    ).json()

    # The user rebuilds the plate elsewhere while the preview is open.
    doc = client.get(f"/api/projects/{project_id}").json()
    doc["background"]["plateRevision"] = int(doc["background"]["plateRevision"]) + 1
    assert client.put(f"/api/projects/{project_id}", json=doc).status_code == 200

    applied = client.post(
        f"/api/projects/{project_id}/unflatten/apply", json={"stageId": stage["stageId"]}
    )
    assert applied.status_code == 409, applied.text
