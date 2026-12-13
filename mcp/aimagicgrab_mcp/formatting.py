"""Shared response formatting for the MCP tools.

Agents benefit from concise, focused output. Every data-returning tool supports
both Markdown (default, human readable) and JSON (machine readable) formats.
"""

from __future__ import annotations

import json
from enum import Enum
from typing import Any

MAX_RESPONSE_CHARS = 25_000


class ResponseFormat(str, Enum):
    MARKDOWN = "markdown"
    JSON = "json"


def render(payload: Any, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Render a payload in the requested format, truncated for context safety."""
    if response_format == ResponseFormat.JSON:
        text = json.dumps(payload, indent=2, ensure_ascii=False, default=str)
    elif isinstance(payload, str):
        text = payload
    else:
        text = _to_markdown(payload)
    if len(text) > MAX_RESPONSE_CHARS:
        text = text[:MAX_RESPONSE_CHARS] + "\n\n… [truncated — use response_format='json' or a narrower tool]"
    return text


def _yamlish(value: Any, indent: int = 0) -> str:
    pad = "  " * indent
    lines: list[str] = []
    if isinstance(value, dict):
        for key, item in value.items():
            if isinstance(item, (dict, list)) and item:
                lines.append(f"{pad}{key}:")
                lines.append(_yamlish(item, indent + 1))
            else:
                lines.append(f"{pad}{key}: {_scalar(item)}")
    elif isinstance(value, list):
        for item in value:
            if isinstance(item, (dict, list)) and item:
                lines.append(f"{pad}-")
                lines.append(_yamlish(item, indent + 1))
            else:
                lines.append(f"{pad}- {_scalar(item)}")
    return "\n".join(lines)


def _scalar(value: Any) -> str:
    if value is None:
        return "—"
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, (dict, list)):
        return f"({len(value)} items)"
    if isinstance(value, str) and len(value) > 180:
        return value[:177] + "…"
    return str(value)


def _to_markdown(payload: Any) -> str:
    if not isinstance(payload, dict):
        return _yamlish(payload)
    # Special-cases produce compact, high-signal summaries.
    if "boxes" in payload and isinstance(payload["boxes"], list):
        return _detections(payload)
    if "jobId" in payload and "stage" in payload:
        return _job(payload)
    if "batchId" in payload and "items" in payload:
        return _batch(payload)
    if "id" in payload and "objects" in payload and "texts" in payload:
        return _project(payload)
    if "status" in payload and "version" in payload:
        return "# Ai Magic Grab backend\n\n" + _yamlish(payload)
    return _yamlish(payload)


def _detections(payload: dict[str, Any]) -> str:
    boxes = payload.get("boxes", [])
    lines = [f"# Detected objects ({len(boxes)})", ""]
    for i, box in enumerate(boxes, 1):
        lines.append(
            f"{i}. **{box.get('label', 'Object')}** — confidence {box.get('confidence', 0):.2f}, "
            f"bbox ({box.get('x', 0):.0f}, {box.get('y', 0):.0f}) "
            f"{box.get('width', 0):.0f}×{box.get('height', 0):.0f}"
        )
    if not boxes:
        lines.append("No objects detected. Try a different image or adjust detection settings.")
    return "\n".join(lines)


def _job(payload: dict[str, Any]) -> str:
    lines = [
        f"# Job {payload.get('jobId')}",
        "",
        f"- **Stage:** {payload.get('stage')}",
        f"- **Progress:** {payload.get('progress', 0)}%",
        f"- **Message:** {payload.get('message', '')}",
    ]
    if payload.get("error"):
        lines.append(f"- **Error:** {payload['error']}")
    if payload.get("timedOut"):
        lines.append(f"- **Note:** {payload.get('note', '')}")
    project = payload.get("project")
    if isinstance(project, dict):
        lines += ["", "## Resulting project", "", _project(project)]
    return "\n".join(lines)


def _batch(payload: dict[str, Any]) -> str:
    lines = [
        f"# Batch {payload.get('batchId')}",
        "",
        f"- **Stage:** {payload.get('stage')}",
        f"- **Completed:** {payload.get('completed', 0)}/{payload.get('total', 0)}",
    ]
    for item in payload.get("items", []):
        lines.append(
            f"- {item.get('filename', '?')}: {item.get('stage', '?')} "
            f"({item.get('progress', 0)}%) — {item.get('objectCount', 0)} objects, "
            f"{item.get('textCount', 0)} text" + (f" — {item['error']}" if item.get("error") else "")
        )
    return "\n".join(lines)


def _project(payload: dict[str, Any]) -> str:
    lines = [
        f"# Project {payload.get('name', '')} ({payload.get('id', '')})",
        "",
        f"- **Size:** {payload.get('width', '?')}×{payload.get('height', '?')} px",
        f"- **Status:** {payload.get('status', '?')}",
        f"- **Objects:** {len(payload.get('objects', []))}  |  **Text layers:** {len(payload.get('texts', []))}",
    ]
    if payload.get("errorMessage"):
        lines.append(f"- **Error:** {payload['errorMessage']}")
    objects = payload.get("objects", [])
    if objects:
        lines += ["", "## Objects"]
        for obj in objects:
            lines.append(
                f"- `{obj.get('id')}` **{obj.get('name', 'Object')}** — "
                f"({obj.get('x', 0):.0f}, {obj.get('y', 0):.0f}) "
                f"{obj.get('width', 0):.0f}×{obj.get('height', 0):.0f}, "
                f"confidence {obj.get('confidence', 0):.2f}"
            )
    texts = payload.get("texts", [])
    if texts:
        lines += ["", "## Text layers"]
        for text in texts:
            preview = str(text.get("text", ""))[:60]
            lines.append(
                f"- `{text.get('id')}` “{preview}” — font {text.get('fontFamily', '?')} "
                f"{text.get('fontSize', '?')}px"
            )
    hotspots = payload.get("hotspots", [])
    if hotspots:
        lines += ["", "## Hotspots"]
        for spot in hotspots:
            lines.append(f"- `{spot.get('id')}` {spot.get('label', '?')} at ({spot.get('x', 0):.0f}, {spot.get('y', 0):.0f})")
    return "\n".join(lines)
