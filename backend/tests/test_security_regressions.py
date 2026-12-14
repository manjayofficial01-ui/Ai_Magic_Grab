"""Security regression tests for the fixed backend defects.

Each test pins one confirmed defect:
- the asset route served credential files in cleartext
- the desktop entry point enabled CORS for every origin
- unauthenticated stdio MCP servers could run arbitrary commands
- the AI provider base URL allowed SSRF and credential forwarding
- the provider API key was echoed back in error responses
- oversized images were decoded before the size check
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import struct
import zlib
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from app.config import Settings, get_settings
from app.main import create_app
from app.services import ai_provider
from app.services.ai_provider import (
    AISettingsStore,
    ProviderError,
    validate_provider_base_url,
)
from app.services.mcp import MCPManager, MCPStdioDisabledError
from app.services.storage import LocalStorageService, normalize_asset_key
from app.utils import image_ops

SECRET = "sk-super-secret-value-1234"
REPO_ROOT = Path(__file__).resolve().parents[2]
BACKEND_ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    monkeypatch.setenv("OFFLINE_ENGINE", "true")
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("PUBLIC_BACKEND_URL", "http://testserver")
    get_settings.cache_clear()
    app = create_app()
    with TestClient(app) as tc:
        yield tc
    get_settings.cache_clear()


@pytest.fixture()
def offline_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    """Resolve every host to a public address so the tests never need DNS."""
    monkeypatch.setattr(ai_provider, "_resolve_host_addresses", lambda host: ["93.184.216.34"])


# --------------------------------------------------------------------------- #
# 1. The asset route must only serve the projects/ subtree
# --------------------------------------------------------------------------- #


def test_asset_route_refuses_credential_files(client: TestClient, tmp_path: Path) -> None:
    storage = tmp_path / "storage"
    storage.mkdir(parents=True, exist_ok=True)
    (storage / "ai-settings.json").write_text(json.dumps({"apiKey": SECRET}), encoding="utf-8")
    (storage / "mcp-settings.json").write_text(json.dumps({"servers": []}), encoding="utf-8")

    for key in (
        "ai-settings.json",
        "mcp-settings.json",
        "config/ai-settings.json",
        "AI-SETTINGS.JSON",
    ):
        resp = client.get(f"/api/assets/{key}")
        assert resp.status_code == 404, f"{key} was not refused"
        assert SECRET not in resp.text


def test_asset_route_refuses_keys_outside_projects(client: TestClient, tmp_path: Path) -> None:
    storage = tmp_path / "storage"
    storage.mkdir(parents=True, exist_ok=True)
    (storage / "secret.txt").write_text(SECRET, encoding="utf-8")
    project = storage / "projects" / "abc123"
    project.mkdir(parents=True, exist_ok=True)
    (project / "secret.txt").write_text(SECRET, encoding="utf-8")

    for key in (
        "secret.txt",
        "projects/../secret.txt",
        "..%2Fsecret.txt",
        "projects",
        "projects/",
    ):
        resp = client.get(f"/api/assets/{key}")
        assert resp.status_code == 404, f"{key} was not refused"
        assert SECRET not in resp.text


def test_asset_route_still_serves_project_assets(client: TestClient, tmp_path: Path) -> None:
    project = tmp_path / "storage" / "projects" / "abc123"
    project.mkdir(parents=True, exist_ok=True)
    (project / "original.png").write_bytes(b"\x89PNG\r\n\x1a\n-not-a-real-png")

    resp = client.get("/api/assets/projects/abc123/original.png")
    assert resp.status_code == 200
    assert resp.content == b"\x89PNG\r\n\x1a\n-not-a-real-png"


def test_normalize_asset_key_rejects_non_project_keys() -> None:
    assert normalize_asset_key("projects/abc/original.png") == "projects/abc/original.png"
    for bad in ("", "   ", "ai-settings.json", "mcp-settings.json", "../ai-settings.json",
                "projects/../ai-settings.json", "projects", "projects/"):
        with pytest.raises(ValueError):
            normalize_asset_key(bad)


async def test_storage_read_asset_refuses_non_project_keys(tmp_path: Path) -> None:
    storage = LocalStorageService(str(tmp_path / "storage"), "http://testserver")
    (tmp_path / "storage").mkdir(parents=True, exist_ok=True)
    (tmp_path / "storage" / "ai-settings.json").write_text(SECRET, encoding="utf-8")

    with pytest.raises(ValueError):
        await storage.read_asset("ai-settings.json")


# --------------------------------------------------------------------------- #
# 2. AI / MCP settings live outside the served root and stay readable
# --------------------------------------------------------------------------- #


def test_ai_settings_persist_outside_the_served_root(client: TestClient, tmp_path: Path) -> None:
    resp = client.put(
        "/api/ai/settings",
        json={
            "activeProvider": "openai",
            "providers": {
                "openai": {
                    "apiKey": SECRET,
                    "baseUrl": "https://api.openai.com/v1",
                    "model": "gpt-4o-mini",
                }
            },
        },
    )
    assert resp.status_code == 200
    assert SECRET not in resp.text

    stored = tmp_path / "config" / "ai-settings.json"
    assert stored.is_file(), "the settings file was not written to the credential directory"
    assert not (tmp_path / "storage" / "ai-settings.json").exists()
    # S5: at-rest keys are encrypted with a machine-local salt, never plaintext.
    stored_key = json.loads(stored.read_text(encoding="utf-8"))["providers"]["openai"]["apiKey"]
    assert stored_key != SECRET
    assert stored_key.startswith("enc:")
    reloaded = AISettingsStore(get_settings()).load()
    assert reloaded["providers"]["openai"]["apiKey"] == SECRET

    # Still readable through its own API - and still masked.
    again = client.get("/api/ai/settings")
    assert again.status_code == 200
    assert again.json()["providers"]["openai"]["apiKey"] == "••••••••"
    assert SECRET not in again.text


def test_mcp_settings_persist_outside_the_served_root(client: TestClient, tmp_path: Path) -> None:
    resp = client.put(
        "/api/mcp/servers",
        json={
            "name": "Remote MCP",
            "transport": "http",
            "url": "https://mcp.example.com/sse",
            "headers": {"Authorization": f"Bearer {SECRET}"},
        },
    )
    assert resp.status_code == 200

    stored = tmp_path / "config" / "mcp-settings.json"
    assert stored.is_file()
    assert not (tmp_path / "storage" / "mcp-settings.json").exists()

    listing = client.get("/api/mcp/servers")
    assert listing.status_code == 200
    servers = listing.json()["servers"]
    assert [item["name"] for item in servers] == ["Remote MCP"]
    assert SECRET not in listing.text


def test_legacy_credential_file_is_moved_out_of_the_served_root(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A settings file written by an older build must not stay in the served tree."""
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    (tmp_path / "storage").mkdir(parents=True, exist_ok=True)
    legacy = tmp_path / "storage" / "ai-settings.json"
    legacy.write_text(
        json.dumps({"activeProvider": "openai", "providers": {"openai": {"apiKey": SECRET}}}),
        encoding="utf-8",
    )

    store = AISettingsStore(Settings())
    assert not legacy.exists(), "the publicly served copy was left behind"
    assert store.path == tmp_path / "config" / "ai-settings.json"
    assert store.load()["providers"]["openai"]["apiKey"] == SECRET


# --------------------------------------------------------------------------- #
# 3. CORS is never a wildcard
# --------------------------------------------------------------------------- #


def test_cors_never_echoes_a_foreign_origin(client: TestClient) -> None:
    resp = client.get("/api/health", headers={"Origin": "https://evil.example.com"})
    assert resp.status_code == 200
    # No matching `Access-Control-Allow-Origin` means the browser blocks the read.
    assert resp.headers.get("access-control-allow-origin") is None
    assert resp.headers.get("access-control-allow-origin") != "*"

    # A preflight from the same origin is refused outright.
    preflight = client.options(
        "/api/health",
        headers={
            "Origin": "https://evil.example.com",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert preflight.status_code == 400
    assert preflight.headers.get("access-control-allow-origin") is None


def test_cors_origin_list_drops_the_wildcard() -> None:
    assert Settings(cors_origins="*").cors_origin_list == []
    assert Settings(cors_origins="http://localhost:3000, *").cors_origin_list == [
        "http://localhost:3000"
    ]


def test_run_server_never_sets_a_wildcard_cors_origin() -> None:
    source = (BACKEND_ROOT / "run_server.py").read_text(encoding="utf-8")
    assert "CORS_ORIGINS" not in source
    assert '"*"' not in source


# --------------------------------------------------------------------------- #
# 4. stdio MCP servers are opt-in
# --------------------------------------------------------------------------- #


async def test_mcp_stdio_spawn_is_refused_by_default(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.delenv("ALLOW_STDIO_MCP", raising=False)
    attempts: list[tuple] = []

    async def fake_exec(*args, **kwargs):
        attempts.append(args)
        raise RuntimeError("spawn-attempted")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)

    manager = MCPManager(Settings())
    await manager.save_server(
        {"id": "s1", "name": "Local", "transport": "stdio", "command": "calc.exe"}
    )
    with pytest.raises(MCPStdioDisabledError) as excinfo:
        await manager.test_server("s1")

    assert not attempts, "a command was spawned even though stdio servers are disabled"
    assert "ALLOW_STDIO_MCP" in str(excinfo.value)
    for name in ("PATH", "USERPROFILE", "COMSPEC", "SYSTEMROOT"):
        value = os.environ.get(name)
        if value:
            assert value not in str(excinfo.value)


async def test_mcp_stdio_spawn_is_permitted_when_the_flag_is_on(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("LOCAL_STORAGE_DIR", str(tmp_path / "storage"))
    monkeypatch.setenv("ALLOW_STDIO_MCP", "true")
    attempts: list[tuple] = []

    async def fake_exec(*args, **kwargs):
        attempts.append(args)
        raise RuntimeError("spawn-attempted")

    monkeypatch.setattr(asyncio, "create_subprocess_exec", fake_exec)

    settings = Settings()
    assert settings.allow_stdio_mcp is True
    manager = MCPManager(settings)
    await manager.save_server(
        {"id": "s1", "name": "Local", "transport": "stdio", "command": "calc.exe"}
    )
    with pytest.raises(RuntimeError):
        await manager.test_server("s1")

    assert attempts, "the stdio server was never spawned"


def test_mcp_stdio_test_endpoint_is_refused_over_http(client: TestClient) -> None:
    saved = client.put(
        "/api/mcp/servers",
        json={"name": "Local", "transport": "stdio", "command": "calc.exe"},
    )
    assert saved.status_code == 200
    server_id = saved.json()["server"]["id"]

    resp = client.post(f"/api/mcp/servers/{server_id}/test")
    assert resp.status_code != 200
    assert "ALLOW_STDIO_MCP" in resp.text
    for name in ("PATH", "USERPROFILE", "COMSPEC", "SYSTEMROOT"):
        value = os.environ.get(name)
        if value:
            assert value not in resp.text


def test_allow_stdio_mcp_is_documented_in_env_example() -> None:
    text = (REPO_ROOT / ".env.example").read_text(encoding="utf-8")
    assert "ALLOW_STDIO_MCP=false" in text
    assert "ALLOW_STDIO_MCP" in text


# --------------------------------------------------------------------------- #
# 5. The provider base URL is validated (SSRF / credential forwarding)
# --------------------------------------------------------------------------- #


@pytest.mark.parametrize(
    "url",
    [
        "http://169.254.169.254/latest/meta-data/",
        "http://10.0.0.5/v1",
        "file:///etc/passwd",
        "https://169.254.169.254/latest/meta-data/",
        "https://10.0.0.5/v1",
        "https://192.168.1.10/v1",
        "http://localhost.evil.example.com/v1",
        "http://example.com/v1",
    ],
)
def test_validate_provider_base_url_rejects_unsafe_urls(url: str) -> None:
    with pytest.raises(ProviderError) as excinfo:
        validate_provider_base_url(url, "openai", resolver=lambda host: ["93.184.216.34"])
    assert excinfo.value.status_code == 400
    assert excinfo.value.code == "invalid_base_url"


@pytest.mark.parametrize(
    "url",
    ["https://api.openai.com/v1", "http://localhost:11434/v1", "http://127.0.0.1:1234/v1"],
)
def test_validate_provider_base_url_accepts_safe_urls(url: str) -> None:
    assert validate_provider_base_url(url, "openai", resolver=lambda host: ["93.184.216.34"]) == url


def test_validate_provider_base_url_rejects_a_host_that_resolves_internally() -> None:
    with pytest.raises(ProviderError):
        validate_provider_base_url(
            "https://sneaky.example.com/v1",
            "openai",
            resolver=lambda host: ["169.254.169.254"],
        )


def test_validate_provider_base_url_allows_a_local_provider_on_a_lan_address() -> None:
    assert (
        validate_provider_base_url(
            "https://192.168.1.10:11434/v1",
            "ollama",
            resolver=lambda host: ["192.168.1.10"],
        )
        == "https://192.168.1.10:11434/v1"
    )


def test_provider_base_url_rejection_is_a_400(client: TestClient, offline_dns: None) -> None:
    resp = client.post(
        "/api/ai/models",
        json={
            "provider": "openai",
            "apiKey": SECRET,
            "baseUrl": "http://169.254.169.254/latest/meta-data/",
            "model": "gpt-4o-mini",
        },
    )
    assert resp.status_code == 400
    assert resp.json()["code"] == "invalid_base_url"
    assert SECRET not in resp.text


# --------------------------------------------------------------------------- #
# 6. An upstream failure never leaks the API key
# --------------------------------------------------------------------------- #


class _FakeResponse:
    def __init__(self, status_code: int, text: str) -> None:
        self.status_code = status_code
        self.text = text

    def json(self) -> dict:
        return {"data": []}


class _FakeAsyncClient:
    """Stands in for httpx.AsyncClient and records the outgoing request."""

    calls: list[tuple[str, str, dict]] = []

    def __init__(self, *args, **kwargs) -> None:
        pass

    async def __aenter__(self) -> "_FakeAsyncClient":
        return self

    async def __aexit__(self, *exc_info: object) -> bool:
        return False

    async def get(self, url: str, headers: dict | None = None, **kwargs: object) -> _FakeResponse:
        _FakeAsyncClient.calls.append(("GET", url, dict(headers or {})))
        return _FakeResponse(500, f"upstream rejected key {SECRET}")

    async def post(self, url: str, headers: dict | None = None, **kwargs: object) -> _FakeResponse:
        _FakeAsyncClient.calls.append(("POST", url, dict(headers or {})))
        return _FakeResponse(500, f"upstream rejected key {SECRET}")


def test_provider_error_never_leaks_the_api_key(
    client: TestClient, offline_dns: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ai_provider.httpx, "AsyncClient", _FakeAsyncClient)
    _FakeAsyncClient.calls.clear()

    resp = client.post(
        "/api/ai/models",
        json={
            "provider": "google",
            "apiKey": SECRET,
            "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai",
            "model": "gemini-2.0-flash",
        },
    )
    assert resp.status_code == 502
    assert SECRET not in resp.text
    assert resp.json()["code"] == "provider_error"

    # The key travels in a header, never in the query string.
    method, url, headers = _FakeAsyncClient.calls[0]
    assert method == "GET"
    assert SECRET not in url
    assert headers.get("x-goog-api-key") == SECRET


def test_provider_chat_error_never_leaks_the_api_key(
    client: TestClient, offline_dns: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(ai_provider.httpx, "AsyncClient", _FakeAsyncClient)
    _FakeAsyncClient.calls.clear()

    resp = client.post(
        "/api/ai/chat",
        json={
            "provider": "google",
            "apiKey": SECRET,
            "baseUrl": "https://generativelanguage.googleapis.com/v1beta/openai",
            "model": "gemini-2.0-flash",
            "messages": [{"role": "user", "content": "hello"}],
        },
    )
    assert resp.status_code == 400
    assert SECRET not in resp.text
    assert resp.json()["code"] == "provider_error"

    method, url, headers = _FakeAsyncClient.calls[0]
    assert method == "POST"
    assert SECRET not in url
    assert headers.get("x-goog-api-key") == SECRET


def test_ai_settings_endpoint_never_returns_the_raw_key(client: TestClient) -> None:
    client.put(
        "/api/ai/settings",
        json={"activeProvider": "openai", "providers": {"openai": {"apiKey": SECRET}}},
    )
    resp = client.get("/api/ai/settings")
    assert resp.status_code == 200
    assert SECRET not in resp.text
    assert resp.json()["providers"]["openai"]["apiKey"] == "••••••••"


# --------------------------------------------------------------------------- #
# 7. Oversized images are rejected before they are decoded
# --------------------------------------------------------------------------- #


def _png_bytes(width: int, height: int) -> bytes:
    img = Image.new("RGB", (width, height), (255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _png_with_declared_size(width: int, height: int) -> bytes:
    """A PNG whose header declares a huge size (Pillow refuses it on open)."""

    def chunk(tag: bytes, payload: bytes) -> bytes:
        return (
            struct.pack(">I", len(payload))
            + tag
            + payload
            + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
        )

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(b""))
        + chunk(b"IEND", b"")
    )


def test_oversized_image_is_rejected_before_any_decode(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def _no_decode(*args: object, **kwargs: object) -> None:
        raise AssertionError("the image was decoded before the size check")

    monkeypatch.setattr(image_ops.ImageOps, "exif_transpose", _no_decode)

    resp = client.post(
        "/api/projects/upload",
        files={"file": ("wide.png", _png_bytes(5000, 100), "image/png")},
    )
    assert resp.status_code == 400
    assert "4096" in resp.json()["detail"]


def test_decompression_bomb_returns_400_not_500(client: TestClient) -> None:
    resp = client.post(
        "/api/projects/upload",
        files={"file": ("bomb.png", _png_with_declared_size(20000, 20000), "image/png")},
    )
    assert resp.status_code == 400
    assert "detail" in resp.json()
