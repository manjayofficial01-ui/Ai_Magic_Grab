"""Minimal Model Context Protocol (MCP) client for the editor backend.

Supports stdio servers and streamable-HTTP servers using JSON-RPC 2.0. The client
implements the small part of MCP this app needs: initialize, tools/list, tools/call.
Server definitions live in a local JSON file; secrets in headers are masked in the UI.
"""
from __future__ import annotations

import asyncio
import json
import os
import uuid
from dataclasses import asdict, dataclass, field
from typing import Any

import httpx

from app.config import Settings, migrate_legacy_credential_file


class MCPStdioDisabledError(ValueError):
    """Raised when a stdio MCP server is used while stdio servers are disabled.

    The message is safe to show to the user: it never contains the backend's
    environment.
    """


@dataclass(slots=True)
class MCPServer:
    id: str
    name: str
    transport: str
    command: str = ""
    args: list[str] = field(default_factory=list)
    env: dict[str, str] = field(default_factory=dict)
    url: str = ""
    headers: dict[str, str] = field(default_factory=dict)
    enabled: bool = True

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "MCPServer":
        return cls(
            id=str(data.get("id") or uuid.uuid4().hex[:12]),
            name=str(data.get("name") or "MCP server"),
            transport=str(data.get("transport") or "stdio"),
            command=str(data.get("command") or ""),
            args=[str(item) for item in data.get("args", []) if isinstance(item, (str, int))],
            env={str(k): str(v) for k, v in (data.get("env") or {}).items()},
            url=str(data.get("url") or ""),
            headers={str(k): str(v) for k, v in (data.get("headers") or {}).items()},
            enabled=bool(data.get("enabled", True)),
        )

    def public(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "name": self.name,
            "transport": self.transport,
            "command": self.command,
            "args": self.args,
            "envKeys": list(self.env.keys()),
            "url": self.url,
            "headerKeys": list(self.headers.keys()),
            "enabled": self.enabled,
        }


class MCPSession:
    def __init__(self, server: MCPServer, allow_stdio: bool = False) -> None:
        self.server = server
        self.allow_stdio = allow_stdio
        self.process: asyncio.subprocess.Process | None = None
        self.client: httpx.AsyncClient | None = None
        self.session_id = ""
        self._pending: dict[str, asyncio.Future[dict[str, Any]]] = {}
        self._reader: asyncio.Task[None] | None = None
        self._lock = asyncio.Lock()

    async def start(self) -> None:
        if self.server.transport == "stdio":
            if not self.server.command:
                raise ValueError("A command is required for a stdio MCP server.")
            if not self.allow_stdio:
                # A stdio server runs an arbitrary local command, so it stays opt-in.
                raise MCPStdioDisabledError(
                    "Stdio MCP servers are disabled because they run a local command. "
                    "Set ALLOW_STDIO_MCP=true in the backend environment and restart "
                    "Ai Magic Grab to enable them."
                )
            env = os.environ.copy()
            env.update(self.server.env)
            self.process = await asyncio.create_subprocess_exec(
                self.server.command,
                *self.server.args,
                stdin=asyncio.subprocess.PIPE,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.DEVNULL,
                env=env,
            )
            self._reader = asyncio.create_task(self._read_stdio())
        elif self.server.transport == "http":
            if not self.server.url.startswith(("http://", "https://")):
                raise ValueError("MCP server URL must start with http:// or https://.")
            self.client = httpx.AsyncClient(timeout=60.0, headers=self.server.headers)
        else:
            raise ValueError("MCP transport must be stdio or http.")
        await self.request("initialize", {
            "protocolVersion": "2025-06-18",
            "capabilities": {},
            "clientInfo": {"name": "ai-magic-grab", "version": "1.0.0"},
        })
        await self.notify("notifications/initialized", {})

    async def _read_stdio(self) -> None:
        process = self.process
        if not process or not process.stdout:
            return
        while True:
            line = await process.stdout.readline()
            if not line:
                break
            try:
                message = json.loads(line.decode("utf-8"))
            except (UnicodeDecodeError, json.JSONDecodeError):
                continue
            request_id = str(message.get("id")) if message.get("id") is not None else None
            if request_id and request_id in self._pending:
                future = self._pending.pop(request_id)
                if not future.done():
                    future.set_result(message)

    def _next_id(self) -> str:
        return str(uuid.uuid4())

    async def request(self, method: str, params: dict[str, Any]) -> dict[str, Any]:
        request_id = self._next_id()
        payload = {"jsonrpc": "2.0", "id": request_id, "method": method, "params": params}
        future: asyncio.Future[dict[str, Any]] = asyncio.get_running_loop().create_future()
        self._pending[request_id] = future
        try:
            if self.server.transport == "stdio":
                if not self.process or not self.process.stdin:
                    raise RuntimeError("MCP stdio process is not running.")
                self.process.stdin.write((json.dumps(payload) + "\n").encode("utf-8"))
                await self.process.stdin.drain()
            else:
                if not self.client:
                    raise RuntimeError("MCP HTTP client is not running.")
                headers = {"Accept": "application/json, text/event-stream"}
                if self.session_id:
                    headers["Mcp-Session-Id"] = self.session_id
                resp = await self.client.post(self.server.url, json=payload, headers=headers)
                if resp.status_code >= 400:
                    raise RuntimeError(f"MCP {method} failed ({resp.status_code}): {resp.text[:300]}")
                if resp.headers.get("Mcp-Session-Id"):
                    self.session_id = resp.headers["Mcp-Session-Id"]
                message = self._parse_http_response(resp.text, request_id)
                if message:
                    if not message.get("error"):
                        return message
                    raise RuntimeError(str(message["error"].get("message", "MCP request failed")))
            return await asyncio.wait_for(future, timeout=60.0)
        finally:
            self._pending.pop(request_id, None)

    @staticmethod
    def _parse_http_response(body: str, request_id: str) -> dict[str, Any] | None:
        body = body.strip()
        if not body:
            return None
        if body.startswith("{"):
            try:
                return json.loads(body)
            except json.JSONDecodeError:
                return None
        for line in body.splitlines():
            if not line.startswith("data:"):
                continue
            try:
                message = json.loads(line[5:].strip())
            except json.JSONDecodeError:
                continue
            if str(message.get("id")) == request_id:
                return message
        return None

    async def notify(self, method: str, params: dict[str, Any]) -> None:
        payload = {"jsonrpc": "2.0", "method": method, "params": params}
        if self.server.transport == "stdio":
            if self.process and self.process.stdin:
                self.process.stdin.write((json.dumps(payload) + "\n").encode("utf-8"))
                await self.process.stdin.drain()
            return
        if self.client:
            headers = {"Accept": "application/json, text/event-stream"}
            if self.session_id:
                headers["Mcp-Session-Id"] = self.session_id
            await self.client.post(self.server.url, json=payload, headers=headers)

    async def close(self) -> None:
        if self.client:
            await self.client.aclose()
            self.client = None
        if self._reader:
            self._reader.cancel()
            self._reader = None
        if self.process:
            self.process.terminate()
            try:
                await asyncio.wait_for(self.process.wait(), timeout=3.0)
            except asyncio.TimeoutError:
                self.process.kill()
            self.process = None


class MCPManager:
    def __init__(self, settings: Settings) -> None:
        self.settings = settings
        # The server definitions hold commands and header secrets, so they live
        # outside the storage tree that the asset endpoint serves.
        migrate_legacy_credential_file(settings, "mcp-settings.json")
        self.path = settings.credential_config_dir / "mcp-settings.json"
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._servers: dict[str, MCPServer] = {}
        self._sessions: dict[str, MCPSession] = {}
        self._lock = asyncio.Lock()
        self._load()

    def _load(self) -> None:
        if not self.path.is_file():
            return
        try:
            data = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        for raw in data.get("servers", []) if isinstance(data, dict) else []:
            if isinstance(raw, dict):
                server = MCPServer.from_dict(raw)
                self._servers[server.id] = server

    def _persist(self) -> None:
        payload = {"servers": [asdict(server) for server in self._servers.values()]}
        self.path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    def list_servers(self) -> list[dict[str, Any]]:
        return [server.public() for server in self._servers.values()]

    async def save_server(self, data: dict[str, Any]) -> dict[str, Any]:
        server = MCPServer.from_dict(data)
        if server.transport not in ("stdio", "http"):
            raise ValueError("MCP transport must be stdio or http.")
        async with self._lock:
            old = self._servers.get(server.id)
            self._servers[server.id] = server
            self._persist()
            if old:
                await self._close_session(server.id)
        return server.public()

    async def remove_server(self, server_id: str) -> bool:
        async with self._lock:
            if server_id not in self._servers:
                return False
            del self._servers[server_id]
            self._persist()
            await self._close_session(server_id)
            return True

    async def _close_session(self, server_id: str) -> None:
        session = self._sessions.pop(server_id, None)
        if session:
            await session.close()

    async def _session(self, server_id: str) -> MCPSession:
        server = self._servers.get(server_id)
        if not server:
            raise FileNotFoundError(f"MCP server {server_id} not found.")
        if not server.enabled:
            raise ValueError("This MCP server is disabled.")
        async with self._lock:
            session = self._sessions.get(server_id)
            if session is None:
                session = MCPSession(server, allow_stdio=self.settings.allow_stdio_mcp)
                self._sessions[server_id] = session
                try:
                    await session.start()
                except Exception:
                    self._sessions.pop(server_id, None)
                    await session.close()
                    raise
            return session

    async def tools(self, server_id: str) -> list[dict[str, Any]]:
        session = await self._session(server_id)
        response = await session.request("tools/list", {})
        result = response.get("result") or {}
        tools = result.get("tools", [])
        return [tool for tool in tools if isinstance(tool, dict)]

    async def all_tools(self) -> list[dict[str, Any]]:
        items: list[dict[str, Any]] = []
        for server in self._servers.values():
            if not server.enabled:
                continue
            try:
                for tool in await self.tools(server.id):
                    items.append({"serverId": server.id, "serverName": server.name, **tool})
            except Exception as exc:  # A broken server must not block the rest.
                items.append({"serverId": server.id, "serverName": server.name,
                              "name": "(unavailable)", "description": str(exc)[:200]})
        return items

    async def call_tool(self, server_id: str, name: str, arguments: dict[str, Any] | None = None) -> dict[str, Any]:
        session = await self._session(server_id)
        response = await session.request("tools/call", {"name": name, "arguments": arguments or {}})
        if response.get("error"):
            raise RuntimeError(str(response["error"].get("message", "MCP tool call failed")))
        return response.get("result") or {}

    async def test_server(self, server_id: str) -> dict[str, Any]:
        tools = await self.tools(server_id)
        return {"status": "connected", "toolCount": len(tools), "tools": [t.get("name") for t in tools]}

    async def close_all(self) -> None:
        async with self._lock:
            for session in list(self._sessions.values()):
                await session.close()
            self._sessions.clear()
