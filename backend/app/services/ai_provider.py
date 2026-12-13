"""AI provider registry, model discovery, chat and smart-context assembly.

All network calls use httpx and the OpenAI-compatible wire format wherever the
provider offers it. Anthropic uses its native messages endpoint. Secrets are stored
in a local JSON file next to the backend storage and are never returned in clear.
"""
from __future__ import annotations

import asyncio
import ipaddress
import json
import socket
from dataclasses import dataclass
from typing import Any, Callable
from urllib.parse import urlsplit

import httpx

from app.config import Settings, migrate_legacy_credential_file


@dataclass(frozen=True, slots=True)
class ProviderSpec:
    id: str
    label: str
    base_url: str
    models_path: str
    chat_style: str = "openai"  # openai | anthropic | azure
    key_required: bool = True
    note: str = ""


PROVIDERS: tuple[ProviderSpec, ...] = (
    ProviderSpec("openai", "OpenAI", "https://api.openai.com/v1", "/models", note="GPT models"),
    ProviderSpec("anthropic", "Anthropic", "https://api.anthropic.com/v1", "/models", "anthropic", note="Claude models"),
    ProviderSpec("google", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "/models", note="OpenAI-compatible endpoint"),
    ProviderSpec("mistral", "Mistral AI", "https://api.mistral.ai/v1", "/models", note="Mistral models"),
    ProviderSpec("groq", "Groq", "https://api.groq.com/openai/v1", "/models", note="Fast inference"),
    ProviderSpec("together", "Together AI", "https://api.together.xyz/v1", "/models", note="Open models"),
    ProviderSpec("deepseek", "DeepSeek", "https://api.deepseek.com", "/models", note="DeepSeek models"),
    ProviderSpec("xai", "xAI", "https://api.x.ai/v1", "/models", note="Grok models"),
    ProviderSpec("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "/models", note="Model router"),
    ProviderSpec("ollama", "Ollama (local)", "http://localhost:11434/v1", "/models", key_required=False, note="Local models"),
    ProviderSpec("lm_studio", "LM Studio (local)", "http://localhost:1234/v1", "/models", key_required=False, note="Local models"),
    ProviderSpec("azure_openai", "Azure OpenAI", "", "", "azure", note="Set the full resource URL in Base URL"),
    ProviderSpec("custom", "OpenAI-compatible custom", "", "/models", note="Any base URL with /chat/completions"),
)

PROVIDER_MAP = {provider.id: provider for provider in PROVIDERS}


def provider_list() -> list[dict[str, Any]]:
    return [
        {
            "id": p.id,
            "label": p.label,
            "defaultBaseUrl": p.base_url,
            "chatStyle": p.chat_style,
            "keyRequired": p.key_required,
            "note": p.note,
        }
        for p in PROVIDERS
    ]


def _mask(secret: str) -> str:
    """Never expose any part of a stored credential in the UI."""
    return "••••••••" if secret else ""


class ProviderError(ValueError):
    """A provider request was rejected or failed.

    The message is always sanitised: upstream bodies and request URLs can contain
    the API key, so they never reach the client. `code` is a stable machine
    readable identifier for the failure.
    """

    def __init__(self, message: str, code: str = "provider_error", status_code: int = 502) -> None:
        super().__init__(message)
        self.message = message
        self.code = code
        self.status_code = status_code


LOCAL_PROVIDER_IDS = frozenset({"ollama", "lm_studio"})
"""Providers that are expected to run on the user's own machine."""

LOOPBACK_HOSTNAMES = frozenset({"localhost", "::1"})
"""Host names that always denote the local machine."""


def _parse_address(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    """Parse an IP address, ignoring an IPv6 zone suffix."""
    try:
        return ipaddress.ip_address(value.split("%", 1)[0])
    except ValueError:
        return None


def _resolve_host_addresses(host: str) -> list[str]:
    """Resolve a host name to its IP addresses (empty when resolution fails)."""
    try:
        infos = socket.getaddrinfo(host, None, proto=socket.IPPROTO_TCP)
    except (OSError, UnicodeError):
        return []
    addresses: list[str] = []
    for info in infos:
        sockaddr = info[4]
        if sockaddr and isinstance(sockaddr[0], str):
            addresses.append(sockaddr[0])
    return addresses


def _is_internal_address(address: ipaddress.IPv4Address | ipaddress.IPv6Address, allow_private_lan: bool) -> bool:
    """True when the address points at infrastructure that must never receive a key."""
    if address.is_link_local or address.is_multicast or address.is_reserved or address.is_unspecified:
        # Link-local covers the cloud metadata endpoint (169.254.169.254).
        return True
    if address.is_private:
        # A local provider may live on the LAN; every other provider may not.
        return not allow_private_lan
    return False


def validate_provider_base_url(
    url: str,
    provider_id: str,
    resolver: Callable[[str], list[str]] | None = None,
) -> str:
    """Validate a provider base URL before any request is sent to it.

    Only `https://` is allowed, except `http://` on a loopback host for the local
    providers (Ollama, LM Studio). Hosts that point at private, loopback or
    link-local address space are rejected so the provider API key can never be
    forwarded to an internal service such as the cloud metadata endpoint.

    `resolver` is injectable so the rule can be unit tested without DNS.
    """
    raw = (url or "").strip()
    if not raw:
        raise ProviderError(
            "A base URL is required for this provider.",
            code="invalid_base_url",
            status_code=400,
        )
    try:
        parts = urlsplit(raw)
        host = (parts.hostname or "").strip().lower()
    except ValueError as exc:
        raise ProviderError(
            "The provider base URL is not a valid URL.",
            code="invalid_base_url",
            status_code=400,
        ) from exc

    scheme = parts.scheme.lower()
    if scheme not in ("http", "https"):
        raise ProviderError(
            "The provider base URL must use https://.",
            code="invalid_base_url",
            status_code=400,
        )
    if not host:
        raise ProviderError(
            "The provider base URL must include a host name.",
            code="invalid_base_url",
            status_code=400,
        )
    if parts.username or parts.password:
        raise ProviderError(
            "The provider base URL must not contain credentials.",
            code="invalid_base_url",
            status_code=400,
        )

    literal = _parse_address(host)
    is_loopback_literal = host in LOOPBACK_HOSTNAMES or (literal is not None and literal.is_loopback)
    is_local_provider = provider_id in LOCAL_PROVIDER_IDS

    if scheme == "http" and not is_loopback_literal:
        raise ProviderError(
            "The provider base URL must use https://. http:// is only allowed for a local "
            "provider on localhost, 127.0.0.1 or ::1.",
            code="invalid_base_url",
            status_code=400,
        )

    if literal is not None:
        addresses = [str(literal)]
    else:
        resolve = resolver or _resolve_host_addresses
        addresses = list(resolve(host))

    for value in addresses:
        address = _parse_address(value)
        if address is None:
            continue
        if address.is_loopback:
            if not (is_loopback_literal or is_local_provider):
                raise ProviderError(
                    "The provider base URL resolves to a loopback address. Use a remote "
                    "provider, or the local provider for local models.",
                    code="invalid_base_url",
                    status_code=400,
                )
            continue
        if _is_internal_address(address, allow_private_lan=is_local_provider):
            raise ProviderError(
                "The provider base URL points at an internal network address, so the API "
                "key would be sent to an internal service.",
                code="invalid_base_url",
                status_code=400,
            )

    return raw.rstrip("/")


class AISettingsStore:
    def __init__(self, settings: Settings) -> None:
        # The settings file holds the API keys, so it lives outside the storage tree
        # that the asset endpoint serves.
        migrate_legacy_credential_file(settings, "ai-settings.json")
        path = settings.credential_config_dir / "ai-settings.json"
        self.path = path
        self.path.parent.mkdir(parents=True, exist_ok=True)

    def load(self) -> dict[str, Any]:
        if not self.path.is_file():
            return {"activeProvider": "openai", "providers": {}}
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {"activeProvider": "openai", "providers": {}}
        if not isinstance(data, dict):
            return {"activeProvider": "openai", "providers": {}}
        providers = data.get("providers")
        if not isinstance(providers, dict):
            providers = {}
        active = data.get("activeProvider")
        if active not in PROVIDER_MAP:
            active = "openai"
        return {"activeProvider": active, "providers": providers}

    def save(self, data: dict[str, Any]) -> dict[str, Any]:
        active = data.get("activeProvider", "openai")
        if active not in PROVIDER_MAP:
            raise ValueError("Unknown AI provider.")
        raw = data.get("providers", {})
        if not isinstance(raw, dict):
            raise ValueError("providers must be an object.")
        clean: dict[str, dict[str, Any]] = {}
        for key, value in raw.items():
            if key not in PROVIDER_MAP or not isinstance(value, dict):
                continue
            entry: dict[str, Any] = {}
            if "apiKey" in value:
                entry["apiKey"] = str(value.get("apiKey") or "").strip()
            if "baseUrl" in value:
                entry["baseUrl"] = str(value.get("baseUrl") or "").strip().rstrip("/")
            if "model" in value:
                entry["model"] = str(value.get("model") or "").strip()
            if "enabled" in value:
                entry["enabled"] = bool(value.get("enabled"))
            clean[key] = entry
        payload = {"activeProvider": active, "providers": clean}
        self.path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return payload

    def public(self) -> dict[str, Any]:
        data = self.load()
        providers: dict[str, Any] = {}
        for key, value in data["providers"].items():
            providers[key] = {
                **value,
                "apiKey": _mask(str(value.get("apiKey") or "")),
                "configured": bool(value.get("apiKey")) or not PROVIDER_MAP[key].key_required,
            }
        return {"activeProvider": data["activeProvider"], "providers": providers}

    def credentials(self, provider_id: str, override: dict[str, Any] | None = None) -> dict[str, Any]:
        if provider_id not in PROVIDER_MAP:
            raise ValueError("Unknown AI provider.")
        spec = PROVIDER_MAP[provider_id]
        saved = self.load()["providers"].get(provider_id, {})
        override = override or {}
        api_key = str(override.get("apiKey") or saved.get("apiKey") or "").strip()
        base_url = str(override.get("baseUrl") or saved.get("baseUrl") or spec.base_url).strip().rstrip("/")
        model = str(override.get("model") or saved.get("model") or "").strip()
        if spec.key_required and not api_key and "apiKey" not in override:
            raise ValueError(f"An API key is required for {spec.label}.")
        if not base_url:
            raise ValueError("A base URL is required for this provider.")
        return {"apiKey": api_key, "baseUrl": base_url, "model": model, "spec": spec}


def _extract_models(data: Any) -> list[str]:
    items = data.get("data") if isinstance(data, dict) else data
    if not isinstance(items, list):
        return []
    models: list[str] = []
    for item in items:
        name = item.get("id") or item.get("name") if isinstance(item, dict) else item
        if isinstance(name, str) and name and name not in models:
            models.append(name)
    return sorted(models)


async def fetch_models(store: AISettingsStore, provider_id: str, override: dict[str, Any] | None = None) -> dict[str, Any]:
    credentials = store.credentials(provider_id, override)
    spec: ProviderSpec = credentials["spec"]
    base_url: str = credentials["baseUrl"]
    api_key: str = credentials["apiKey"]
    if spec.id == "azure_openai" or not spec.models_path:
        return {
            "provider": provider_id,
            "models": [credentials["model"]] if credentials["model"] else [],
            "note": "This provider does not expose a public model listing. Enter a deployment/model name manually.",
        }
    base_url = await asyncio.to_thread(validate_provider_base_url, base_url, provider_id)
    headers = {"Accept": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"
    if spec.id == "google" and api_key:
        # The key travels in a header: a query string would end up in error messages.
        headers["x-goog-api-key"] = api_key
    url = f"{base_url}{spec.models_path}"
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.get(url, headers=headers)
    except httpx.HTTPError as exc:
        raise ProviderError(
            f"Could not reach {spec.label}. Check the base URL and your network connection.",
            code="provider_unreachable",
            status_code=502,
        ) from exc
    if resp.status_code == 401:
        raise ProviderError(
            "The API key was rejected by the provider.",
            code="provider_unauthorized",
            status_code=400,
        )
    if resp.status_code >= 400:
        raise ProviderError(
            f"{spec.label} request failed ({resp.status_code}).",
            code="provider_error",
            status_code=502,
        )
    models = _extract_models(resp.json())
    return {"provider": provider_id, "models": models, "note": ""}


def build_smart_context(project: dict[str, Any], options: dict[str, Any] | None = None) -> dict[str, Any]:
    """Turn the current editor document into a compact, provider-agnostic context block."""
    options = options or {}
    sections: list[str] = []
    if options.get("includeProject", True):
        sections.append(
            f"Project: {project.get('name', 'untitled')} ({project.get('width')}x{project.get('height')} px). "
            f"Status: {project.get('status', 'unknown')}."
        )
    if options.get("includeLayers", True):
        objects = project.get("objects") or []
        texts = project.get("texts") or []
        lines = [f"Editable objects ({len(objects)}):"]
        for obj in objects[:12]:
            lines.append(
                f"- {obj.get('name', 'object')} at ({round(obj.get('x', 0))}, {round(obj.get('y', 0))}), "
                f"{round(obj.get('width', 0))}x{round(obj.get('height', 0))} px"
                f"{', prompt: ' + str(obj.get('sourcePrompt')) if obj.get('sourcePrompt') else ''}"
            )
        lines.append(f"Editable text ({len(texts)}):")
        for text in texts[:12]:
            lines.append(f"- {str(text.get('text', ''))[:80]!r} ({text.get('fontFamily', 'unknown')})")
        sections.append("\n".join(lines))
    if options.get("includeSelection", True):
        selected = options.get("selectedLayerIds") or []
        if selected:
            sections.append("Selected layer IDs: " + ", ".join(str(item) for item in selected))
    if options.get("includeDetection", True):
        hotspots = project.get("hotspots") or []
        if hotspots:
            labels = [str(item.get("label", "object")) for item in hotspots[:12]]
            sections.append("Detected object pins: " + ", ".join(labels))
        edits = project.get("scopedEdits") or []
        if edits:
            sections.append("Recent scoped edit instruction: " + str(edits[-1].get("instruction", "")))
    if options.get("includeSettings", False):
        sections.append(
            f"Inpainting: {project.get('inpaintMode', 'telea')}, dilation {project.get('dilationRadius', 0)} px."
        )
    custom = str(options.get("customNotes") or "").strip()
    if custom:
        sections.append("User notes: " + custom[:2000])
    summary = "\n".join(section for section in sections if section)
    return {"summary": summary, "sections": sections, "approxTokens": max(1, len(summary) // 4)}


async def chat(
    store: AISettingsStore,
    messages: list[dict[str, str]],
    provider_id: str | None = None,
    override: dict[str, Any] | None = None,
    temperature: float = 0.4,
) -> dict[str, Any]:
    data = store.load()
    provider_id = provider_id or data["activeProvider"]
    credentials = store.credentials(provider_id, override)
    spec: ProviderSpec = credentials["spec"]
    base_url: str = credentials["baseUrl"]
    api_key: str = credentials["apiKey"]
    model = credentials["model"] or (override or {}).get("model") or ""
    if not model:
        raise ValueError("Choose a model before sending a request.")
    base_url = await asyncio.to_thread(validate_provider_base_url, base_url, provider_id)
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    if spec.chat_style == "anthropic":
        system = "\n\n".join(m["content"] for m in messages if m.get("role") == "system")
        conversation = [m for m in messages if m.get("role") != "system"]
        headers["x-api-key"] = api_key
        headers["anthropic-version"] = "2023-06-01"
        payload: dict[str, Any] = {
            "model": model,
            "messages": conversation,
            "max_tokens": 2048,
            "temperature": temperature,
        }
        if system:
            payload["system"] = system
        url = f"{base_url}/messages"
    elif spec.chat_style == "azure":
        deployment = model
        query = "?api-version=2024-10-21"
        url = f"{base_url}/openai/deployments/{deployment}/chat/completions{query}"
        headers["api-key"] = api_key
        payload = {"messages": messages, "temperature": temperature}
    else:
        if spec.id == "google" and api_key:
            # The key travels in a header: a query string would end up in error messages.
            headers["x-goog-api-key"] = api_key
        url = f"{base_url}/chat/completions"
        payload = {"model": model, "messages": messages, "temperature": temperature}

    try:
        async with httpx.AsyncClient(timeout=120.0) as client:
            resp = await client.post(url, headers=headers, json=payload)
    except httpx.HTTPError as exc:
        raise ProviderError(
            f"Could not reach {spec.label}. Check the base URL and your network connection.",
            code="provider_unreachable",
            status_code=502,
        ) from exc
    if resp.status_code >= 400:
        raise ProviderError(
            f"{spec.label} request failed ({resp.status_code}).",
            code="provider_error",
            status_code=400,
        )
    body = resp.json()
    if spec.chat_style == "anthropic":
        text = "".join(
            block.get("text", "")
            for block in body.get("content", [])
            if isinstance(block, dict) and block.get("type") == "text"
        )
    else:
        text = body.get("choices", [{}])[0].get("message", {}).get("content", "")
    return {"provider": provider_id, "model": model, "reply": str(text), "rawUsage": body.get("usage")}
