import { getApiBaseUrl } from "@/lib/api";

export interface MCPServerInfo {
  id: string;
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string[];
  envKeys: string[];
  url: string;
  headerKeys: string[];
  enabled: boolean;
}

export interface MCPToolInfo {
  serverId?: string;
  serverName?: string;
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(`${getApiBaseUrl()}${path}`, init);
  if (!resp.ok) {
    let message = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (typeof data?.detail === "string") message = data.detail;
    } catch {
      // Keep the status message.
    }
    throw new Error(message);
  }
  return (await resp.json()) as T;
}

export function listMCPServers(): Promise<{ servers: MCPServerInfo[] }> {
  return json("/api/mcp/servers");
}

export function saveMCPServer(server: {
  id?: string;
  name: string;
  transport: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  enabled?: boolean;
}): Promise<{ server: MCPServerInfo }> {
  return json("/api/mcp/servers", {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(server),
  });
}

export function deleteMCPServer(id: string): Promise<{ removed: boolean }> {
  return json(`/api/mcp/servers/${encodeURIComponent(id)}`, { method: "DELETE" });
}

export function listMCPTools(): Promise<{ tools: MCPToolInfo[] }> {
  return json("/api/mcp/tools");
}

export function testMCPServer(id: string): Promise<{ status: string; toolCount: number; tools: string[] }> {
  return json(`/api/mcp/servers/${encodeURIComponent(id)}/test`, { method: "POST" });
}

export function callMCPTool(
  serverId: string,
  name: string,
  arguments_: Record<string, unknown> = {}
): Promise<Record<string, unknown>> {
  return json(`/api/mcp/servers/${encodeURIComponent(serverId)}/tools/${encodeURIComponent(name)}/call`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverId, name, arguments: arguments_ }),
  });
}
