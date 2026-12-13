"""Tests for the Ai Magic Grab MCP server.

These tests validate tool registration, schemas and pure formatting helpers
without requiring a running backend. Live end-to-end checks are documented in
mcp/README.md.
"""

from __future__ import annotations

import asyncio
import json
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from aimagicgrab_mcp.client import ApiClient
from aimagicgrab_mcp.formatting import ResponseFormat, render
from aimagicgrab_mcp.models import GrabObjectInput, Point
from aimagicgrab_mcp.server import mcp


def test_tools_registered():
    tools = asyncio.run(mcp.list_tools())
    names = {tool.name for tool in tools}
    assert len(tools) >= 26
    expected = {
        "amg_health", "amg_upload_image", "amg_get_project", "amg_extract_all",
        "amg_grab_object", "amg_auto_detect_objects", "amg_grab_text",
        "amg_select_by_text", "amg_remove_background", "amg_reinpaint_background",
        "amg_scan_hotspots", "amg_add_hotspot", "amg_remove_hotspot",
        "amg_apply_hotspots", "amg_surface_text", "amg_merge_layers",
        "amg_remove_object_background", "amg_depth_preview", "amg_get_job",
        "amg_cancel_job", "amg_batch_extract", "amg_get_batch",
        "amg_preview_detect", "amg_preview_selection",
        "amg_list_ai_providers", "amg_list_mcp_servers",
    }
    assert expected <= names


def test_all_tools_have_object_schemas():
    tools = asyncio.run(mcp.list_tools())
    for tool in tools:
        assert tool.inputSchema.get("type") == "object", tool.name
        assert "description" in tool.inputSchema or tool.description


def test_all_tools_have_annotations():
    tools = asyncio.run(mcp.list_tools())
    for tool in tools:
        assert tool.annotations is not None, tool.name
        assert isinstance(tool.annotations.readOnlyHint, bool), tool.name


def test_grab_schema_uses_nested_models():
    tools = asyncio.run(mcp.list_tools())
    grab = next(tool for tool in tools if tool.name == "amg_grab_object")
    defs = grab.inputSchema.get("$defs", {})
    assert "GrabObjectInput" in defs
    assert "Point" in defs
    assert "InpaintMode" in defs


def test_input_validation_rejects_bad_point():
    with pytest.raises(ValueError):
        GrabObjectInput(projectId="p", point={"x": -1, "y": 0})


def test_input_aliases_forward_to_backend():
    params = GrabObjectInput(
        projectId="p1", point=Point(x=10, y=20), discardLayer=True, wait=False
    )
    dumped = params.model_dump(by_alias=True, exclude_none=True)
    assert dumped["projectId"] == "p1"
    assert dumped["point"] == {"x": 10.0, "y": 20.0, "label": 1}
    assert dumped["discardLayer"] is True
    assert "wait" in dumped  # popped by the tool before forwarding


def test_render_json_and_markdown_project():
    project = {
        "id": "p1", "name": "Demo", "width": 800, "height": 600, "status": "ready",
        "objects": [{"id": "o1", "name": "Bottle", "x": 10, "y": 20, "width": 100, "height": 200, "confidence": 0.9}],
        "texts": [{"id": "t1", "text": "Hello", "fontFamily": "Inter", "fontSize": 24}],
        "hotspots": [],
    }
    md = render(project, ResponseFormat.MARKDOWN)
    assert "Bottle" in md and "Hello" in md
    js = render(project, ResponseFormat.JSON)
    assert json.loads(js)["id"] == "p1"


def test_render_truncates_long_output():
    payload = {"blob": "x" * 100_000}
    result = render(payload, ResponseFormat.JSON)
    assert "truncated" in result
    assert len(result) < 30_000


def test_render_job_markdown():
    job = {"jobId": "j1", "stage": "ready", "progress": 100, "message": "Done"}
    md = render(job)
    assert "Job j1" in md and "100%" in md


def test_client_default_url(monkeypatch):
    monkeypatch.delenv("AIMAGICGRAB_API_URL", raising=False)
    client = ApiClient()
    assert client.base_url == "http://127.0.0.1:8000"


def test_client_custom_url(monkeypatch):
    monkeypatch.setenv("AIMAGICGRAB_API_URL", "http://example.local:9999/")
    client = ApiClient()
    assert client.base_url == "http://example.local:9999"


@pytest.mark.asyncio
async def test_wait_for_job_returns_terminal_state():
    client = ApiClient()
    calls = {"n": 0}

    async def fake_request(method, path, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            return {"jobId": "j1", "stage": "segmenting", "progress": 40, "message": "Working"}
        return {"jobId": "j1", "stage": "ready", "progress": 100, "message": "Done"}

    client.request = fake_request  # type: ignore[method-assign]
    result = await client.wait_for_job("j1", poll_interval=0.001, timeout=5)
    assert result["stage"] == "ready"
    assert calls["n"] == 2
