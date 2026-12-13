"""Live end-to-end smoke test over the real MCP stdio protocol.

Spawns aimagicgrab_mcp.server as a subprocess, connects with the official MCP
client SDK, and runs a full upload → extract → inspect workflow. The MCP server
auto-starts the FastAPI backend on :8000 using OFFLINE_ENGINE=true.

Run: python mcp/tests/live_smoke.py
"""

from __future__ import annotations

import asyncio
import os
import sys
from pathlib import Path

from mcp import ClientSession, StdioServerParameters
from mcp.client.stdio import stdio_client

ROOT = Path(__file__).resolve().parents[2]
MCP_DIR = ROOT / "mcp"
SAMPLE = ROOT / "scripts" / "capture-sample.png"


async def main() -> None:
    env = os.environ.copy()
    env["AIMAGICGRAB_API_URL"] = "http://127.0.0.1:8000"
    env["AIMAGICGRAB_AUTO_START"] = "true"
    env["AIMAGICGRAB_BACKEND_DIR"] = str(ROOT / "backend")
    env["PYTHONPATH"] = str(MCP_DIR)

    params = StdioServerParameters(
        command=sys.executable,
        args=["-m", "aimagicgrab_mcp.server"],
        cwd=str(MCP_DIR),
        env=env,
    )

    async with stdio_client(params) as (read, write):
        async with ClientSession(read, write) as session:
            await session.initialize()
            tools = await session.list_tools()
            names = {t.name for t in tools.tools}
            print(f"[1] tools listed: {len(names)}")
            assert "amg_health" in names and "amg_extract_all" in names

            async def call(name: str, arguments: dict) -> str:
                result = await session.call_tool(name, arguments)
                text = "\n".join(
                    block.text for block in result.content if getattr(block, "type", "") == "text"
                )
                if result.isError:
                    raise AssertionError(f"{name} failed: {text}")
                return text

            health = await call("amg_health", {"response_format": "json"})
            print(f"[2] health: {health[:160]}")
            assert '"status": "ok"' in health or '"status":"ok"' in health

            upload = await call("amg_upload_image", {"path": str(SAMPLE), "response_format": "json"})
            import json

            project_id = json.loads(upload)["id"]
            print(f"[3] uploaded project: {project_id}")

            extracted = await call(
                "amg_extract_all",
                {"params": {"projectId": project_id, "maxObjects": 3}, "response_format": "markdown"},
            )
            print(f"[4] extraction result (first 400 chars):\n{extracted[:400]}")
            assert "Objects:" in extracted or "objects" in extracted.lower()

            details = await call("amg_get_project", {"project_id": project_id})
            print(f"[5] project summary:\n{details[:400]}")
            assert project_id in details

            # error path: nonexistent project
            bad = await session.call_tool("amg_get_project", {"project_id": "does-not-exist"})
            bad_text = "\n".join(
                block.text for block in bad.content if getattr(block, "type", "") == "text"
            )
            print(f"[6] error path: {bad_text[:160]}")
            assert "Error" in bad_text or "error" in bad_text.lower()

            print("\nLIVE SMOKE PASSED")


if __name__ == "__main__":
    asyncio.run(main())
