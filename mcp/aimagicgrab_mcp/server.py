"""Ai Magic Grab MCP server.

Exposes the image-to-layers studio to any MCP-capable IDE (Claude Desktop,
VS Code, Cursor, Windsurf, Cline, Claude Code, WorkBuddy, …) over stdio or
streamable HTTP.

Run directly:  python -m aimagicgrab_mcp.server
Installed:     aimagicgrab-mcp
"""

from __future__ import annotations

import asyncio
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from mcp.server.fastmcp import Context, FastMCP
from mcp.server.transport_security import TransportSecuritySettings

from .client import ApiClient, BackendUnavailableError
from .formatting import ResponseFormat, render
from .models import (
    AddHotspotInput,
    ApplyHotspotsInput,
    AutoDetectInput,
    BatchExtractInput,
    Box,
    ExtractAllInput,
    GrabObjectInput,
    GrabTextInput,
    HotspotScanInput,
    MergeLayersInput,
    Point,
    PreviewSelectionInput,
    ReInpaintInput,
    RemoveBackgroundInput,
    SelectByTextInput,
    SurfaceTextInput,
)


@asynccontextmanager
async def _lifespan(server: FastMCP) -> Any:
    """Close HTTP connections and stop an auto-started backend on shutdown."""
    yield
    await _shutdown()


mcp = FastMCP(
    "aimagicgrab_mcp",
    instructions=(
        "Control the Ai Magic Grab image-to-layers studio. Upload an image, extract objects "
        "and text into editable layers, scan hotspots, rebuild backgrounds, run batches and "
        "inspect jobs. Start with amg_health to verify the backend, then amg_upload_image, "
        "then an extraction tool. Positions are in source-image pixels."
    ),
    dependencies=["httpx>=0.27", "pydantic>=2.9"],
    lifespan=_lifespan,
)

_client: ApiClient | None = None


def get_client() -> ApiClient:
    global _client
    if _client is None:
        _client = ApiClient()
    return _client


def _ok(payload: Any, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    return render(payload, response_format)


def _error(exc: Exception) -> str:
    if isinstance(exc, BackendUnavailableError):
        return f"Error: {exc}"
    return f"Error: {type(exc).__name__}: {exc}"


def _strip_none(model: Any) -> dict[str, Any]:
    return model.model_dump(by_alias=True, exclude_none=True)


async def _job_or_wait(payload: dict[str, Any], wait: bool, timeout: float, ctx: Context | None = None) -> dict[str, Any]:
    """Return a job response verbatim, or poll to completion when requested."""
    if not wait:
        return payload
    job_id = str(payload.get("jobId") or "")
    if not job_id:
        return payload

    async def on_progress(job: dict[str, Any]) -> None:
        if ctx is None:
            return
        try:
            await ctx.report_progress(float(job.get("progress", 0)), 100)
        except Exception:
            pass

    return await get_client().wait_for_job(job_id, timeout=timeout, progress_callback=on_progress)


# ---------------------------------------------------------------------------
# Discovery + project setup
# ---------------------------------------------------------------------------
@mcp.tool(
    name="amg_health",
    annotations={
        "title": "Check Ai Magic Grab backend health",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_health(response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Check whether the backend is running and which AI engines are available.

    Returns the app version, segmentation/OCR/inpainting providers and, for each
    inpainting engine, whether it can run and why not. Call this before other tools.
    """
    try:
        health = await get_client().health()
        if health is None:
            await get_client().ensure_backend()
            health = await get_client().health()
        return _ok(health or {"status": "unreachable"}, response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_upload_image",
    annotations={
        "title": "Upload a local image into a project",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_upload_image(path: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Upload a local image file and create a new project.

    Accepts PNG, JPG/JPEG or WebP up to 15 MB and 4096 px on the long side.
    Returns the projectId used by every extraction tool.
    """
    try:
        image = Path(path).expanduser()
        if not image.is_file():
            return f"Error: No file at '{path}'. Provide an absolute path to a PNG, JPG or WebP image."
        if image.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
            return "Error: Unsupported format. Use PNG, JPG or WebP."
        if image.stat().st_size > 15 * 1024 * 1024:
            return "Error: Image exceeds the 15 MB limit."
        data = image.read_bytes()
        files = {"file": (image.name, data, "application/octet-stream")}
        project = await get_client().request("POST", "/api/projects/upload", files=files)
        return _ok(project, response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_get_project",
    annotations={
        "title": "Get a project and its layers",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_get_project(project_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Read a project document: size, status, object layers, text layers and hotspots.

    Markdown returns a compact layer summary; JSON returns the full document.
    """
    try:
        return _ok(await get_client().request("GET", f"/api/projects/{project_id}"), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_preview_detect",
    annotations={
        "title": "Preview auto-detected objects",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_preview_detect(project_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Detect object boxes without modifying the project. Use before amg_auto_detect_objects."""
    try:
        return _ok(await get_client().request("POST", f"/api/projects/{project_id}/preview-detect"), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_preview_selection",
    annotations={
        "title": "Preview a grab selection",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_preview_selection(params: PreviewSelectionInput, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Preview the object mask a point/box/polygon/stroke selection would produce.

    Supply projectId plus one of point, box, polygon or stroke. Returns the proposed
    bbox, area, confidence and label without changing the project.
    """
    try:
        payload = _strip_none(params)
        result = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/preview-selection", json_body=payload
        )
        return _ok(result, response_format)
    except Exception as exc:
        return _error(exc)


# ---------------------------------------------------------------------------
# Extraction
# ---------------------------------------------------------------------------
@mcp.tool(
    name="amg_extract_all",
    annotations={
        "title": "Extract all objects and text",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_extract_all(params: ExtractAllInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """One-click full extraction: detect objects, grab text, rebuild the clean background.

    Waits for the job by default and returns the finished project layer summary.
    """
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/extract-all", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_grab_object",
    annotations={
        "title": "Grab one object into an editable layer",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_grab_object(params: GrabObjectInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Extract an object using a point, multiple points, box, polygon or brush stroke.

    By default a transparent cutout layer is created and the background is inpainted.
    Set discardLayer=true to erase the object without creating a layer.
    """
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/grab-object", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_auto_detect_objects",
    annotations={
        "title": "Auto-grab all detected objects",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_auto_detect_objects(params: AutoDetectInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Automatically detect and extract up to maxObjects objects, then rebuild the background."""
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/auto-detect-objects", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_select_by_text",
    annotations={
        "title": "Select an object by text description",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_select_by_text(params: SelectByTextInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Use open-vocabulary detection to select a described object, e.g. 'the red hat'.

    Requires a grounding-DINO provider configured in the backend; otherwise the
    zero-config colour/noun heuristic is used.
    """
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/select-by-text", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_grab_text",
    annotations={
        "title": "Grab text into editable layers",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_grab_text(params: GrabTextInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Detect typography and convert it into live, editable text layers.

    With no point or box, grabs all text. With one, grabs only the region under it
    (additive — existing text layers are preserved).
    """
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/grab-text", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_remove_background",
    annotations={
        "title": "Remove or replace the background",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_remove_background(params: RemoveBackgroundInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """One-click foreground extraction with a white or transparent replacement background."""
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/remove-background", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_reinpaint_background",
    annotations={
        "title": "Rebuild the background plate",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_reinpaint_background(params: ReInpaintInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Re-run inpainting on the project with a different engine or dilation radius.

    Use this to change inpaintMode without grabbing objects again.
    """
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/inpaint", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


# ---------------------------------------------------------------------------
# Hotspots + surface text
# ---------------------------------------------------------------------------
@mcp.tool(
    name="amg_scan_hotspots",
    annotations={
        "title": "Scan objects into hotspots",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_scan_hotspots(params: HotspotScanInput, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Detect objects and place one white-circle hotspot pin on each, labelled by mean colour."""
    try:
        payload = _strip_none(params)
        return _ok(
            await get_client().request(
                "POST", f"/api/projects/{payload.pop('projectId')}/hotspots/scan", json_body=payload
            ),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_add_hotspot",
    annotations={
        "title": "Add a hotspot pin",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_add_hotspot(params: AddHotspotInput, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Add a manual hotspot pin at a point the automatic scan missed."""
    try:
        payload = _strip_none(params)
        return _ok(
            await get_client().request(
                "POST", f"/api/projects/{payload.pop('projectId')}/hotspots", json_body=payload
            ),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_remove_hotspot",
    annotations={
        "title": "Dismiss a hotspot pin",
        "readOnlyHint": False,
        "destructiveHint": True,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_remove_hotspot(project_id: str, hotspot_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Dismiss a hotspot pin from the project (does not change extracted layers)."""
    try:
        return _ok(
            await get_client().request("DELETE", f"/api/projects/{project_id}/hotspots/{hotspot_id}"),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_apply_hotspots",
    annotations={
        "title": "Apply scoped edits to selected hotspots",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_apply_hotspots(params: ApplyHotspotsInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Cut only the selected hotspot objects into layers and rebuild only those background pixels."""
    try:
        payload = _strip_none(params)
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        job = await get_client().request(
            "POST", f"/api/projects/{payload.pop('projectId')}/hotspots/apply", json_body=payload
        )
        return _ok(await _job_or_wait(job, wait, timeout, ctx), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_surface_text",
    annotations={
        "title": "Place warped text on an object",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_surface_text(params: SurfaceTextInput, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Fit text to a hotspot object's outline and bend it to the surface (Coons patch)."""
    try:
        payload = _strip_none(params)
        return _ok(
            await get_client().request(
                "POST", f"/api/projects/{payload.pop('projectId')}/surface-text", json_body=payload
            ),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


# ---------------------------------------------------------------------------
# Layer + preview operations
# ---------------------------------------------------------------------------
@mcp.tool(
    name="amg_merge_layers",
    annotations={
        "title": "Merge layers",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_merge_layers(params: MergeLayersInput, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Merge two or more layers into one. Provide their layerIds from amg_get_project."""
    try:
        payload = _strip_none(params)
        return _ok(
            await get_client().request(
                "POST", f"/api/projects/{payload.pop('projectId')}/merge-layers", json_body=payload
            ),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_remove_object_background",
    annotations={
        "title": "Remove a layer's own background",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_remove_object_background(project_id: str, layer_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Remove the crop background of one object layer without changing the clean plate."""
    try:
        return _ok(
            await get_client().request(
                "POST", f"/api/projects/{project_id}/objects/{layer_id}/remove-background"
            ),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_depth_preview",
    annotations={
        "title": "Estimate depth and surface normals",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_depth_preview(project_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Generate a local tonal depth and surface-normal preview (an estimate, not a depth map)."""
    try:
        return _ok(
            await get_client().request("POST", f"/api/projects/{project_id}/depth-preview"),
            response_format,
        )
    except Exception as exc:
        return _error(exc)


# ---------------------------------------------------------------------------
# Jobs + batch
# ---------------------------------------------------------------------------
@mcp.tool(
    name="amg_get_job",
    annotations={
        "title": "Check an extraction job",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_get_job(job_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Poll an asynchronous job by jobId. Terminal stages are 'ready' and 'error'."""
    try:
        return _ok(await get_client().request("GET", f"/api/jobs/{job_id}"), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_cancel_job",
    annotations={
        "title": "Cancel an extraction job",
        "readOnlyHint": False,
        "destructiveHint": True,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_cancel_job(job_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Cancel a running job. The project keeps its state up to the last completed stage."""
    try:
        return _ok(await get_client().request("POST", f"/api/jobs/{job_id}/cancel"), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_batch_extract",
    annotations={
        "title": "Batch-extract several images",
        "readOnlyHint": False,
        "destructiveHint": False,
        "idempotentHint": False,
        "openWorldHint": False,
    },
)
async def amg_batch_extract(params: BatchExtractInput, ctx: Context, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Extract objects and text from up to 20 local image files unattended.

    Returns a batchId and per-file progress. A failed file does not stop the batch;
    finished items can be opened with amg_get_project(projectId).
    """
    try:
        payload = params.model_dump(by_alias=True)
        paths = payload.pop("paths")
        wait = payload.pop("wait")
        timeout = payload.pop("timeout")
        files = []
        resolved: list[Path] = []
        for raw in paths:
            path = Path(raw).expanduser()
            if not path.is_file():
                return f"Error: No file at '{raw}'. Check every path and retry."
            if path.suffix.lower() not in {".png", ".jpg", ".jpeg", ".webp"}:
                return f"Error: '{raw}' is not a PNG, JPG or WebP image."
            resolved.append(path)
        for path in resolved:
            files.append(("files", (path.name, path.read_bytes(), "application/octet-stream")))
        form = {"maxObjects": str(payload["maxObjects"]), "detectText": str(payload["detectText"]).lower()}
        batch = await get_client().request("POST", "/api/batch/extract", files=files, data=form)
        if wait:
            async def on_progress(status: dict[str, Any]) -> None:
                if ctx is not None:
                    try:
                        await ctx.report_progress(float(status.get("completed", 0)), float(status.get("total", 1)))
                    except Exception:
                        pass

            loop = asyncio.get_running_loop()
            deadline = loop.time() + timeout
            while loop.time() < deadline:
                batch = await get_client().request("GET", f"/api/batch/{batch['batchId']}")
                await on_progress(batch)
                if str(batch.get("stage", "")).lower() in {"ready", "error"}:
                    break
                await asyncio.sleep(2)
            else:
                batch = {**batch, "timedOut": True, "note": "Batch still running; call amg_get_batch."}
        return _ok(batch, response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_get_batch",
    annotations={
        "title": "Check a batch extraction",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_get_batch(batch_id: str, response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """Poll a batch by batchId for per-file stage, progress, layer counts and errors."""
    try:
        return _ok(await get_client().request("GET", f"/api/batch/{batch_id}"), response_format)
    except Exception as exc:
        return _error(exc)


# ---------------------------------------------------------------------------
# Built-in MCP client configuration (the app's own MCP feature)
# ---------------------------------------------------------------------------
@mcp.tool(
    name="amg_list_ai_providers",
    annotations={
        "title": "List configured AI providers",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_list_ai_providers(response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """List the AI providers supported by the app's assistant (keys are never returned)."""
    try:
        return _ok(await get_client().request("GET", "/api/ai/providers"), response_format)
    except Exception as exc:
        return _error(exc)


@mcp.tool(
    name="amg_list_mcp_servers",
    annotations={
        "title": "List the app's MCP servers",
        "readOnlyHint": True,
        "destructiveHint": False,
        "idempotentHint": True,
        "openWorldHint": False,
    },
)
async def amg_list_mcp_servers(response_format: ResponseFormat = ResponseFormat.MARKDOWN) -> str:
    """List MCP servers configured inside the Ai Magic Grab desktop application."""
    try:
        return _ok(await get_client().request("GET", "/api/mcp/servers"), response_format)
    except Exception as exc:
        return _error(exc)


# ---------------------------------------------------------------------------
# Lifecycle + entry point
# ---------------------------------------------------------------------------
async def _shutdown() -> None:
    client = get_client()
    await client.close()


def main() -> None:
    """Entry point. Choose transport with AIMAGICGRAB_TRANSPORT=stdio|streamable-http."""
    transport = os.getenv("AIMAGICGRAB_TRANSPORT", "stdio").lower()
    if transport == "streamable-http":
        port = int(os.getenv("AIMAGICGRAB_MCP_PORT", "8765"))
        security = TransportSecuritySettings(
            enable_dns_rebinding_protection=True,
            allowed_hosts=["127.0.0.1", "localhost", f"127.0.0.1:{port}", f"localhost:{port}"],
            allowed_origins=[
                "http://127.0.0.1", "http://localhost",
                f"http://127.0.0.1:{port}", f"http://localhost:{port}",
            ],
        )
        mcp.settings.port = port
        mcp.settings.transport_security = security
        print(f"Ai Magic Grab MCP server listening on http://127.0.0.1:{port}/mcp", file=sys.stderr)
        mcp.run(transport="streamable-http")
        return
    mcp.run(transport="stdio")


if __name__ == "__main__":
    main()
