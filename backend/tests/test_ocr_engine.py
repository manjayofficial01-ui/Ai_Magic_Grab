"""OCR engine tests: bundled PP-OCR ONNX pipeline, text attributes, placeholder guard."""

from __future__ import annotations

import asyncio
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
from app.schemas.project import PolygonPoint
from app.services.ocr import (
    OCRDetection,
    OpenCVTextRegionService,
    PPOCROnnxService,
    UnavailableOCRService,
    _pick_recognition,
    build_ocr_service,
    estimate_text_attributes,
    font_size_ratio,
    tighten_text_polygon,
)


def _font(size: int):
    try:
        return ImageFont.truetype("arialbd.ttf", size)
    except OSError:
        return ImageFont.load_default(size=size)


def _card_bgr(
    bg: tuple[int, int, int] = (255, 255, 255),
    fg: tuple[int, int, int] = (15, 20, 25),
    muted: tuple[int, int, int] = (83, 100, 113),
) -> np.ndarray:
    """A clean quote-card image with three known lines and known colours."""
    img = Image.new("RGB", (780, 310), bg)
    draw = ImageDraw.Draw(img)
    draw.text((40, 40), '"Not one word, not one gesture."', font=_font(36), fill=fg)
    draw.text((40, 130), "— Leo Tolstoy.", font=_font(28), fill=muted)
    draw.text((40, 212), "QUOTE CARD", font=_font(22), fill=(29, 155, 240))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return cv2.imdecode(np.frombuffer(buf.getvalue(), np.uint8), cv2.IMREAD_COLOR)


def _poll_job(client: TestClient, job_id: str, timeout_s: float = 90.0) -> dict:
    deadline = time.monotonic() + timeout_s
    while time.monotonic() < deadline:
        resp = client.get(f"/api/jobs/{job_id}")
        assert resp.status_code == 200
        payload = resp.json()
        if payload["stage"] in ("ready", "error"):
            return payload
        time.sleep(0.05)
    raise AssertionError(f"Job {job_id} did not finish within {timeout_s}s")


def _client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, **env: str) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    for key, value in env.items():
        monkeypatch.setenv(key, value)
    from app.config import get_settings

    get_settings.cache_clear()
    app = create_app()
    return TestClient(app)


def _upload(client: TestClient, image_bgr: np.ndarray) -> str:
    ok, encoded = cv2.imencode(".png", image_bgr)
    assert ok
    resp = client.post(
        "/api/projects/upload",
        files={"file": ("card.png", encoded.tobytes(), "image/png")},
    )
    assert resp.status_code == 201
    return resp.json()["id"]


def test_default_provider_is_bundled_onnx_engine() -> None:
    service = build_ocr_service(Settings())
    assert isinstance(service, PPOCROnnxService)
    assert service.produces_text is True


def test_opencv_region_detector_is_marked_as_placeholder() -> None:
    service = build_ocr_service(Settings(ocr_provider="opencv"))
    assert isinstance(service, OpenCVTextRegionService)
    assert service.produces_text is False


def test_unavailable_engine_raises_instead_of_inventing_words() -> None:
    service = UnavailableOCRService("models missing")
    assert service.produces_text is False
    with pytest.raises(RuntimeError, match="unavailable"):
        asyncio.run(service.detect_text(np.zeros((32, 32, 3), np.uint8)))


def test_font_size_ratio_tracks_glyph_classes() -> None:
    assert font_size_ratio("LAYER") == pytest.approx(0.74)  # caps only
    assert font_size_ratio("hello world") == pytest.approx(0.74)  # ascenders, no descenders
    assert font_size_ratio("gym") == pytest.approx(0.74)  # descender, no ascenders
    assert font_size_ratio("Not one word, not one gesture.") == pytest.approx(0.96)
    assert font_size_ratio("one") == pytest.approx(0.52)  # x-height only
    assert font_size_ratio("你好世界") == pytest.approx(0.88)


def test_onnx_engine_reads_text_colour_and_font_size() -> None:
    image = _card_bgr()
    detections = asyncio.run(PPOCROnnxService(Settings()).detect_text(image))
    joined = " ".join(d.text for d in detections)
    assert "Not one word" in joined and "gesture" in joined
    assert "Leo Tolstoy" in joined
    assert "QUOTE CARD" in joined

    quote = next(d for d in detections if "Not one word" in d.text)
    assert quote.fill_hex == "#0F1419"  # sampled glyph colour, not the background
    assert 32.0 <= quote.font_size <= 41.0  # 36 px font: ink height / glyph ratio
    # The tightened box hugs the first line (drawn at x=40, y≈45..80).
    assert 34 <= quote.bbox.x <= 46
    assert 38 <= quote.bbox.y <= 54
    assert quote.bbox.width > 500

    attribution = next(d for d in detections if "Leo Tolstoy" in d.text)
    assert attribution.fill_hex == "#536471"
    assert 25.0 <= attribution.font_size <= 33.0
    assert 124 <= attribution.bbox.y <= 138

    tag = next(d for d in detections if "QUOTE CARD" in d.text)
    assert tag.fill_hex == "#1D9BF0"  # blue tag text sampled from the pixels


def test_onnx_engine_reads_light_text_on_dark_background() -> None:
    image = _card_bgr(bg=(21, 32, 43), fg=(247, 249, 249), muted=(139, 152, 165))
    detections = asyncio.run(PPOCROnnxService(Settings()).detect_text(image))
    quote = next(d for d in detections if "Not one word" in d.text)
    assert quote.fill_hex == "#F7F9F9"
    assert 32.0 <= quote.font_size <= 41.0


def _cjk_font(size: int):
    for name in ("msyhbd.ttc", "msyh.ttc", "simhei.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    pytest.skip("no CJK font installed on this machine")


def test_onnx_engine_reads_chinese_text_with_default_settings() -> None:
    """The default engine reads CJK: the Chinese recognizer beats English noise."""
    img = Image.new("RGB", (640, 180), (255, 255, 255))
    draw = ImageDraw.Draw(img)
    draw.text((40, 46), "你好，世界！", font=_cjk_font(44), fill=(15, 20, 25))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    image = cv2.imdecode(np.frombuffer(buf.getvalue(), np.uint8), cv2.IMREAD_COLOR)

    detections = asyncio.run(PPOCROnnxService(Settings()).detect_text(image))
    joined = " ".join(d.text for d in detections)
    assert "你好" in joined and "世界" in joined
    quote = next(d for d in detections if "你好" in d.text)
    assert quote.fill_hex == "#0F1419"


def test_pick_recognition_prefers_cjk_reading_over_latin_hallucination() -> None:
    # The English-only model hallucinates Latin over Chinese glyphs at decent confidence.
    assert _pick_recognition([("13tF, tu!", 0.64), ("你好，世界！", 0.99)]) == ("你好，世界！", 0.99)
    # Clean English: the English reading keeps its small confidence edge.
    assert _pick_recognition(
        [('"Not one word, not one', 1.0), ('"Not one word, not one', 0.986)]
    ) == ('"Not one word, not one', 1.0)
    # A low-confidence CJK guess does not beat a confident Latin reading.
    assert _pick_recognition([("Hello world", 0.95), ("你", 0.51)]) == ("Hello world", 0.95)


def test_tighten_text_polygon_shrinks_loose_detection_box_to_ink() -> None:
    image = _card_bgr()
    loose = [
        PolygonPoint(x=20, y=24),
        PolygonPoint(x=760, y=24),
        PolygonPoint(x=760, y=100),
        PolygonPoint(x=20, y=100),
    ]
    tight = tighten_text_polygon(image, loose)
    xs = [p.x for p in tight]
    ys = [p.y for p in tight]
    assert min(xs) >= 30 and max(xs) <= 700
    assert min(ys) >= 36 and max(ys) <= 88
    bbox, rotation, font_size, fill = estimate_text_attributes(
        image, tight, text='"Not one word, not one gesture."'
    )
    assert rotation == 0.0
    assert fill == "#0F1419"
    assert 32.0 <= font_size <= 41.0
    assert bbox.height <= 45.0


def test_scoped_grab_text_rejects_placeholder_provider(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """OCR_PROVIDER=opencv must never turn 'Text region N' into grabbed text layers."""
    with _client(tmp_path, monkeypatch, OCR_PROVIDER="opencv") as client:
        project_id = _upload(client, _card_bgr())
        resp = client.post(
            f"/api/projects/{project_id}/grab-text",
            json={
                "box": {"x": 30, "y": 120, "width": 420, "height": 60},
                "autoInpaint": False,
            },
        )
        assert resp.status_code == 202
        job = _poll_job(client, resp.json()["jobId"])
        assert job["stage"] == "error"
        assert "Text recognition is unavailable" in (job.get("error") or "")
        assert job["project"]["texts"] == []
    from app.config import get_settings

    get_settings.cache_clear()


def test_backend_ocr_grab_text_creates_accurate_layer(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Backend fallback OCR reads the boxed line and places the text layer on it."""
    with _client(tmp_path, monkeypatch) as client:
        project_id = _upload(client, _card_bgr())
        resp = client.post(
            f"/api/projects/{project_id}/grab-text",
            json={
                "box": {"x": 30, "y": 118, "width": 420, "height": 64},
                "autoInpaint": False,
            },
        )
        assert resp.status_code == 202
        job = _poll_job(client, resp.json()["jobId"])
        assert job["stage"] == "ready", job.get("error")
        texts = job["project"]["texts"]
        assert len(texts) == 1
        layer = texts[0]
        assert "Leo Tolstoy" in layer["text"]
        assert "Not one word" not in layer["text"]  # outside the box: never grabbed
        assert layer["fill"] == "#536471"
        assert 25.0 <= layer["fontSize"] <= 33.0
        assert 34 <= layer["x"] <= 48
        # The line box is centred on the ink (drawn around y=130..160).
        centre = layer["y"] + layer["lineHeight"] * layer["fontSize"] / 2.0
        assert 140.0 <= centre <= 152.0
    from app.config import get_settings

    get_settings.cache_clear()
