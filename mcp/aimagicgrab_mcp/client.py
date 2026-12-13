"""Async HTTP client for the Ai Magic Grab FastAPI backend.

All MCP tools go through this single client so config, error handling and
backend lifecycle (optional auto-start) live in one place.
"""

from __future__ import annotations

import asyncio
import os
import subprocess
import sys
from pathlib import Path
from typing import Any

import httpx

DEFAULT_API_URL = "http://127.0.0.1:8000"
HEALTH_TIMEOUT = 5.0
REQUEST_TIMEOUT = 900.0  # extraction jobs can take several minutes
MAX_RESPONSE_CHARS = 30_000


class BackendUnavailableError(RuntimeError):
    """Raised when the backend cannot be reached or returns a non-2xx status."""


class ApiClient:
    """Thin async wrapper around the backend's REST API.

    Environment configuration:
        AIMAGICGRAB_API_URL     Backend base URL (default http://127.0.0.1:8000)
        AIMAGICGRAB_AUTO_START  Start a local backend when unavailable ("true"/"false")
        AIMAGICGRAB_PYTHON      Python executable for the auto-started backend
        AIMAGICGRAB_BACKEND_DIR Backend source directory (contains run_server.py)
    """

    def __init__(self) -> None:
        self.base_url = os.getenv("AIMAGICGRAB_API_URL", DEFAULT_API_URL).rstrip("/")
        self.auto_start = os.getenv("AIMAGICGRAB_AUTO_START", "true").lower() in {
            "1", "true", "yes",
        }
        self._process: subprocess.Popen[bytes] | None = None
        self._client: httpx.AsyncClient | None = None

    async def _ensure_client(self) -> httpx.AsyncClient:
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                base_url=self.base_url,
                timeout=httpx.Timeout(REQUEST_TIMEOUT, connect=HEALTH_TIMEOUT),
                follow_redirects=True,
                headers={"User-Agent": "aimagicgrab-mcp/1.0.0"},
            )
        return self._client

    async def close(self) -> None:
        if self._client is not None and not self._client.is_closed:
            await self._client.aclose()
        if self._process is not None and self._process.poll() is None:
            self._process.terminate()

    async def health(self) -> dict[str, Any] | None:
        try:
            client = await self._ensure_client()
            response = await client.get("/api/health", timeout=HEALTH_TIMEOUT)
            response.raise_for_status()
            return response.json()
        except (httpx.HTTPError, OSError):
            return None

    async def ensure_backend(self) -> None:
        """Return when the backend answers, optionally starting it locally."""
        if await self.health() is not None:
            return
        if not self.auto_start:
            raise BackendUnavailableError(
                f"Cannot reach Ai Magic Grab backend at {self.base_url}. "
                "Start it with: cd backend && uvicorn app.main:app --port 8000 "
                "— or set AIMAGICGRAB_AUTO_START=true to launch it automatically."
            )
        self._start_local_backend()
        deadline = asyncio.get_running_loop().time() + 60
        last_error = "backend did not become ready"
        while asyncio.get_running_loop().time() < deadline:
            result = await self.health()
            if result is not None:
                return
            if self._process is not None and self._process.poll() is not None:
                last_error = f"backend process exited with code {self._process.returncode}"
                break
            await asyncio.sleep(0.7)
        raise BackendUnavailableError(
            f"Could not start the Ai Magic Grab backend at {self.base_url}: {last_error}. "
            "Install backend dependencies (uv pip install -r backend/requirements.txt) "
            "and verify `uvicorn app.main:app --port 8000` runs manually."
        )

    def _start_local_backend(self) -> None:
        backend_dir = Path(
            os.getenv(
                "AIMAGICGRAB_BACKEND_DIR",
                str(Path(__file__).resolve().parents[2] / "backend"),
            )
        ).expanduser()
        entry = backend_dir / "run_server.py"
        if not entry.is_file():
            raise BackendUnavailableError(
                f"No backend found at {backend_dir}. Set AIMAGICGRAB_BACKEND_DIR to the "
                "directory containing run_server.py, or start the backend yourself."
            )
        python = os.getenv("AIMAGICGRAB_PYTHON", sys.executable)
        from urllib.parse import urlparse

        parsed = urlparse(self.base_url)
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 8000
        env = os.environ.copy()
        env.setdefault("OFFLINE_ENGINE", "true")
        # stdio MCP: the child must never write to our stdout.
        self._process = subprocess.Popen(
            [python, str(entry), "--host", host, "--port", str(port)],
            cwd=str(backend_dir),
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )

    async def request(
        self,
        method: str,
        path: str,
        *,
        json_body: dict[str, Any] | None = None,
        params: dict[str, Any] | None = None,
        files: Any = None,
        data: dict[str, Any] | None = None,
        timeout: float | None = None,
    ) -> Any:
        await self.ensure_backend()
        client = await self._ensure_client()
        try:
            response = await client.request(
                method,
                path,
                json=json_body,
                params=params,
                files=files,
                data=data,
                timeout=timeout,
            )
        except httpx.TimeoutException as exc:
            raise BackendUnavailableError(
                f"Request to {path} timed out. The extraction may still be running; "
                "check its job with amg_get_job using the returned jobId."
            ) from exc
        except httpx.HTTPError as exc:
            raise BackendUnavailableError(f"Request to {path} failed: {exc}") from exc

        if response.status_code >= 400:
            detail: Any = response.text[:1200]
            try:
                payload = response.json()
                detail = payload.get("detail", payload)
            except ValueError:
                pass
            if response.status_code == 404:
                raise BackendUnavailableError(
                    f"Not found: {path}. Check the project/job ID. Backend said: {detail}"
                )
            if response.status_code == 400:
                raise BackendUnavailableError(f"Invalid request to {path}: {detail}")
            raise BackendUnavailableError(
                f"Backend returned HTTP {response.status_code} for {path}: {detail}"
            )
        if response.status_code == 204 or not response.content:
            return {}
        try:
            return response.json()
        except ValueError:
            return {"text": response.text[:MAX_RESPONSE_CHARS]}

    # ---- job helpers -------------------------------------------------------
    async def wait_for_job(
        self,
        job_id: str,
        *,
        timeout: float = 600,
        poll_interval: float = 1.5,
        progress_callback: Any = None,
    ) -> dict[str, Any]:
        """Poll a job until it reaches a terminal stage or the timeout expires."""
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        last: dict[str, Any] = {"jobId": job_id, "stage": "queued", "progress": 0}
        while loop.time() < deadline:
            last = await self.request("GET", f"/api/jobs/{job_id}")
            stage = str(last.get("stage", "")).lower()
            if progress_callback is not None:
                try:
                    await progress_callback(last)
                except Exception:  # progress reporting must never break the tool
                    pass
            if stage in {"ready", "error"}:
                return last
            await asyncio.sleep(poll_interval)
        return {
            **last,
            "timedOut": True,
            "note": (
                f"Job {job_id} is still running after {timeout:.0f}s. "
                f"Call amg_get_job with jobId '{job_id}' to check again."
            ),
        }

    async def wait_for_batch(
        self,
        batch_id: str,
        *,
        timeout: float = 900,
        poll_interval: float = 2.0,
    ) -> dict[str, Any]:
        loop = asyncio.get_running_loop()
        deadline = loop.time() + timeout
        last: dict[str, Any] = {"batchId": batch_id, "stage": "running"}
        while loop.time() < deadline:
            last = await self.request("GET", f"/api/batch/{batch_id}")
            if str(last.get("stage", "")).lower() in {"ready", "error"}:
                return last
            await asyncio.sleep(poll_interval)
        return {**last, "timedOut": True, "note": "Batch still running; call amg_get_batch."}
