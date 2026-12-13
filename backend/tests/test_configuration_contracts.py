"""Configuration contract tests (CFRE): documented values, typed boundaries, gates.

Stable test IDs (registered in docs/configuration/test-matrix.csv):
- TC-ENV-DOCS-MATCH  .env.example documented values equal Settings field defaults
- TC-SETTINGS-ENUM   unsupported provider enums are rejected at the trusted boundary
- TC-OFFLINE-GATES   offline engine gates semantic detection regardless of provider
"""

from __future__ import annotations

from pathlib import Path

import pytest
from pydantic import ValidationError

from app.config import Settings
from app.services.grounding import build_text_detection_service

ENV_EXAMPLE = Path(__file__).resolve().parents[2] / ".env.example"

# ENVIRONMENT is a registered intentional example override: .env.example ships
# production while the code default stays development. Every other documented key
# must equal the code default or the docs have drifted.
INTENTIONAL_EXAMPLE_OVERRIDES = {"ENVIRONMENT"}


def _parse_env_example() -> dict[str, str]:
    values: dict[str, str] = {}
    for line in ENV_EXAMPLE.read_text(encoding="utf-8").splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#") or "=" not in stripped:
            continue
        key, _, value = stripped.partition("=")
        values[key.strip()] = value.strip()
    return values


def _coerce(raw: str, default: object) -> object:
    if isinstance(default, bool):
        return raw.lower() in {"1", "true", "yes", "on"}
    if isinstance(default, int):
        return int(raw)
    if isinstance(default, float):
        return float(raw)
    return raw


def test_env_example_matches_documented_defaults() -> None:
    """TC-ENV-DOCS-MATCH: documented example values equal the code defaults."""
    documented = _parse_env_example()
    mismatches: list[str] = []
    checked = 0
    for field_name, field in Settings.model_fields.items():
        env_key = field_name.upper()
        if env_key not in documented or env_key in INTENTIONAL_EXAMPLE_OVERRIDES:
            continue
        checked += 1
        expected = field.default
        actual = _coerce(documented[env_key], expected)
        if actual != expected:
            mismatches.append(f"{env_key}: documented={actual!r} default={expected!r}")
    assert not mismatches, "env.example drifted from Settings defaults:\n" + "\n".join(
        mismatches
    )
    # Guard against a vacuous pass if env keys or field names are renamed.
    assert checked >= 30, f"only {checked} documented keys matched Settings fields"


def test_env_example_registers_intentional_override() -> None:
    """TC-ENV-DOCS-MATCH (override register): the one intentional drift stays pinned."""
    documented = _parse_env_example()
    assert documented["ENVIRONMENT"] == "production"
    assert Settings.model_fields["environment"].default == "development"


@pytest.mark.parametrize(
    "field_name",
    [
        "detection_provider",
        "sam2_provider",
        "ocr_provider",
        "inpaint_provider",
        "flux_fill_provider",
        "font_match_provider",
        "storage_backend",
    ],
)
def test_unsupported_provider_enum_is_rejected(field_name: str) -> None:
    """TC-SETTINGS-ENUM: unknown provider values fail validation (no silent coercion)."""
    with pytest.raises(ValidationError):
        Settings(**{field_name: "not-a-real-provider"})


def test_offline_engine_gates_semantic_detection() -> None:
    """TC-OFFLINE-GATES: offline mode wins over detection_provider (no remote calls)."""
    offline = Settings(
        offline_engine=True,
        detection_provider="groundingdino",
        huggingface_api_token="hf_test_token",
    )
    assert build_text_detection_service(offline) is None

    # yolo/none never build a text-prompt detector: heuristic matching stays the path.
    assert build_text_detection_service(Settings(detection_provider="yolo")) is None
    assert build_text_detection_service(Settings(detection_provider="none")) is None


@pytest.mark.parametrize(
    ("field_name", "bad_value"),
    [
        ("yolo_confidence", 1.5),
        ("yolo_confidence", -0.1),
        ("yolo_iou", 2.0),
        ("grounding_dino_threshold", 1.2),
        ("shadow_max_offset", 9999),
        ("default_dilation_radius", 64),
        ("lama_threads", 65),
        ("lama_threads", -1),
        ("flux_erase_dilate_pixels", 26),
        ("flux_erase_timeout", 0.0),
        ("flux_erase_timeout", 1800.1),
    ],
)
def test_numeric_ranges_are_enforced(field_name: str, bad_value: float) -> None:
    """TC-SETTINGS-RANGE: documented numeric domains are rejected outside bounds."""
    with pytest.raises(ValidationError):
        Settings(**{field_name: bad_value})


def test_yolo_params_flow_to_detector() -> None:
    """TC-YOLO-PARAMS: env-configured confidence/IoU reach the constructed detector."""
    from app.services.segmentation import OpenCVSegmentationService

    settings = Settings(detection_provider="yolo", yolo_confidence=0.9, yolo_iou=0.1)
    service = OpenCVSegmentationService(settings)
    assert service.detector is not None, "bundled model expected in this repo"
    assert service.detector.confidence == pytest.approx(0.9)
    assert service.detector.iou == pytest.approx(0.1)
    # Default construction keeps the documented defaults.
    default_service = OpenCVSegmentationService(Settings(detection_provider="yolo"))
    assert default_service.detector is not None
    assert default_service.detector.confidence == pytest.approx(0.4)
    assert default_service.detector.iou == pytest.approx(0.45)


def test_nms_iou_threshold_varies() -> None:
    """TC-YOLO-PARAMS: the IoU parameter changes which overlapping boxes survive."""
    import numpy as np

    from app.services.detector import _nms

    boxes = np.array(
        [
            [0.0, 0.0, 100.0, 100.0],
            [10.0, 10.0, 110.0, 110.0],  # IoU ≈ 0.68 with box 0
        ],
        dtype=np.float32,
    )
    scores = np.array([0.9, 0.8], dtype=np.float32)
    # Strict threshold (overlap 0.68 > 0.3): the second box is suppressed.
    assert _nms(boxes, scores, iou=0.3) == [0]
    # Loose threshold (overlap 0.68 <= 0.68): both boxes survive.
    assert _nms(boxes, scores, iou=0.7) == [0, 1]


def test_confidence_gate_rejects_above_max() -> None:
    """TC-YOLO-PARAMS: a threshold above the score range yields no detections."""
    import numpy as np

    from app.services.detector import OnnxObjectDetector

    detector = OnnxObjectDetector(confidence=1.01, iou=0.45)
    if not detector.available:
        pytest.skip("detector model unavailable in this environment")
    image = np.full((64, 64, 3), 200, dtype=np.uint8)
    assert detector.detect(image) == []
