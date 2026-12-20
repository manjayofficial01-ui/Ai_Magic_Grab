from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

# Credential files (AI provider keys, MCP server definitions) are kept outside the
# storage tree that the `/api/assets/{key}` endpoint serves.
CREDENTIAL_CONFIG_DIRNAME = "config"


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_version: str = "1.16.0"
    environment: str = "development"
    offline_engine: bool = False
    """Deterministic local OpenCV engine with no fabricated results."""
    log_level: str = "INFO"

    backend_host: str = "0.0.0.0"
    backend_port: int = 8000
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,https://manjayofficial01-ui.github.io"
    cors_origin_regex: str = r"https?://(localhost|127\.0\.0\.1):\d+"
    public_backend_url: str = "http://localhost:8000"

    allow_stdio_mcp: bool = False
    """Allow stdio MCP servers to be spawned.

    A stdio MCP server runs an arbitrary local command with the backend's own
    environment, so it stays disabled until the user opts in explicitly.
    """

    max_upload_bytes: int = 15 * 1024 * 1024  # 15 MB
    max_image_dimension: int = 4096
    # Documented domain 0-32 px (matches the frontend preference clamp).
    default_dilation_radius: int = Field(default=10, ge=0, le=32)

    # Cast-shadow preservation: detect a soft shadow attached to a grabbed object and
    # carry it into the cutout with soft alpha so the background can be reconstructed.
    shadow_detection: bool = True
    # Reach ring half-size in px; capped so the dilation kernel cannot exhaust memory.
    shadow_max_offset: int = Field(default=48, ge=0, le=256)

    # --- Research integration (2026-12-19): report-driven upgrades ---------------
    # Extraction quality ladder mapped to CPU tiers (report §20.2):
    # instant  = cheap geometry feather, no guided filtering;
    # balanced = colour matte + adaptive-trimap guided-filter refinement (default);
    # ultra    = + foreground colour recovery and a fine second refinement pass.
    default_quality_mode: Literal["instant", "balanced", "ultra"] = "balanced"
    # Guided-filter matting refinement (report §13): "off" keeps the legacy matte.
    segmentation_refinement: Literal["off", "guided"] = "guided"
    # Automatic reconstruction routing (report §14.5): classify the hole's
    # surroundings and pick the engine instead of always using the configured one.
    inpaint_auto_route: bool = True
    # Keep ranked alternative reconstructions on the background (report §14.9) so
    # the UI can switch between candidate plates with one click.
    inpaint_variations: bool = True
    # Synthetic contact/cast shadow generation for grabbed objects (§16.3/16.4).
    shadow_synthesis: bool = True

    storage_backend: Literal["local", "s3"] = "local"
    local_storage_dir: str = "./storage"

    s3_endpoint_url: str = ""
    s3_bucket_name: str = "layercraft-assets"
    s3_region: str = "auto"
    s3_access_key_id: str = ""
    s3_secret_access_key: str = ""
    s3_public_base_url: str = ""

    # Local learned detector in front of the colour segmenter. "yolo" runs the bundled
    # YOLO11n COCO model on ONNX Runtime; "none" uses silhouettes only.
    detection_provider: Literal["yolo", "none", "groundingdino", "groundingdino_local"] = "yolo"
    yolo_model_path: str = ""  # empty: bundled app/models/yolo11n.onnx
    yolo_confidence: float = Field(default=0.4, ge=0.0, le=1.0)
    yolo_iou: float = Field(default=0.45, ge=0.0, le=1.0)
    grounding_dino_model: str = "IDEA-Research/grounding-dino-base"
    grounding_dino_threshold: float = Field(default=0.35, ge=0.0, le=1.0)
    grounding_dino_local_model_dir: str = ""  # dir with model.onnx + tokenizer files

    sam2_provider: Literal["opencv", "replicate", "huggingface", "local"] = "opencv"
    replicate_api_token: str = ""
    replicate_sam2_version: str = (
        "meta/sam-2:fe97b453a6455861e3bac769b441ca1f1086145da74a36610cf500bae5cc32e3"
    )
    huggingface_api_token: str = ""
    huggingface_sam2_model: str = "facebook/sam2-hiera-large"
    local_sam2_checkpoint: str = ""
    local_sam2_config: str = "sam2_hiera_l.yaml"

    # "onnx" runs the bundled PP-OCRv4 models on ONNX Runtime (offline, reads real
    # words). "paddle" uses PaddleOCR when installed and falls back to the bundled
    # ONNX engine. "opencv" only finds typography bands and labels them
    # "Text region N" — it never reads words.
    ocr_provider: Literal["onnx", "opencv", "paddle"] = "onnx"
    paddle_ocr_lang: str = "en"
    paddle_ocr_use_gpu: bool = False

    font_match_provider: Literal["google_fallback", "whatfontis", "mixfont"] = "google_fallback"
    whatfontis_api_key: str = ""
    whatfontis_api_url: str = "https://www.whatfontis.com/api2/"
    mixfont_api_key: str = ""
    mixfont_api_url: str = "https://api.mixfont.com/v1/match"

    # Background reconstruction. LaMa is bundled and on-device; the FLUX engines
    # are hosted by Black Forest Labs and need a key; Telea is the fallback.
    inpaint_provider: Literal["telea", "lama", "flux_erase", "flux_fill"] = "lama"
    lama_model_path: str = ""  # empty: the bundled app/models/big_lama_fp32.onnx
    lama_model_url: str = ""  # mirror override for the first-use download; the SHA-256 pin still applies
    lama_model_download: bool = True  # fetch the pinned model once when it is not bundled
    lama_threads: int = Field(default=0, ge=0, le=64)  # 0: one thread per performance core
    lama_api_url: str = "http://localhost:8080/inpaint"  # optional local LaMa server
    bfl_api_base_url: str = "https://api.bfl.ai/v1"
    bfl_api_key: str = ""
    flux_erase_dilate_pixels: int = Field(default=0, ge=0, le=25)
    flux_erase_timeout: float = Field(default=240.0, gt=0.0, le=1800.0)
    flux_fill_provider: Literal["replicate", "fal"] = "replicate"
    fal_key: str = ""
    # Unflatten whole-design layer decomposition. Hosted engines are opt-in: an
    # unset key disables the engine, and OFFLINE_ENGINE=true always blocks them.
    wavespeed_api_key: str = ""
    unflatten_stage_ttl_seconds: int = 1800
    fal_flux_fill_model: str = "fal-ai/flux-pro/v1/fill"
    replicate_flux_fill_model: str = "black-forest-labs/flux-fill-pro"

    @property
    def use_offline_engine(self) -> bool:
        return self.offline_engine

    @property
    def cors_origin_list(self) -> list[str]:
        """Explicit browser origins.

        A wildcard is never allowed: combined with `allow_credentials=True` it lets
        any site read the backend's responses, so `*` is dropped instead of echoed.
        """
        return [
            origin.strip()
            for origin in self.cors_origins.split(",")
            if origin.strip() and origin.strip() != "*"
        ]

    @property
    def credential_config_dir(self) -> Path:
        """Directory for credential files, deliberately outside the served tree.

        The asset endpoint serves `LOCAL_STORAGE_DIR/projects/...` only; the AI and
        MCP settings files live next to the storage directory so that even a future
        routing mistake cannot expose them.
        """
        storage_dir = Path(self.local_storage_dir).expanduser()
        parent = storage_dir.parent if str(storage_dir.parent) else Path(".")
        return (parent / CREDENTIAL_CONFIG_DIRNAME).resolve()


def migrate_legacy_credential_file(settings: Settings, filename: str) -> None:
    """Move a credential file out of the served storage tree.

    Older builds stored `ai-settings.json` / `mcp-settings.json` inside
    `LOCAL_STORAGE_DIR`, which the asset endpoint served in cleartext. The file is
    moved (not copied) so the exposed copy disappears.
    """
    legacy = Path(settings.local_storage_dir).expanduser() / filename
    target = settings.credential_config_dir / filename
    if not legacy.is_file() or target.exists():
        return
    try:
        target.parent.mkdir(parents=True, exist_ok=True)
        legacy.replace(target)
    except OSError:
        # A locked file must not stop the backend from starting: the asset endpoint
        # already refuses to serve anything outside the project tree.
        pass


@lru_cache
def get_settings() -> Settings:
    return Settings()
