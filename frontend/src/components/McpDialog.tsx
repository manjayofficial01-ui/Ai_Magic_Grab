"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Plug, RefreshCw, Trash2, X } from "lucide-react";
import { trapDialogFocus } from "@/lib/dialogFocus";
import {
  callMCPTool,
  deleteMCPServer,
  listMCPServers,
  listMCPTools,
  saveMCPServer,
  testMCPServer,
  type MCPServerInfo,
  type MCPToolInfo,
} from "@/lib/mcp";

interface McpDialogProps {
  onClose: () => void;
}

interface ServerForm {
  id?: string;
  name: string;
  transport: "stdio" | "http";
  command: string;
  args: string;
  url: string;
  envJson: string;
  headersJson: string;
  enabled: boolean;
}

const EMPTY_FORM: ServerForm = {
  name: "",
  transport: "stdio",
  command: "",
  args: "",
  url: "",
  envJson: "{}",
  headersJson: "{}",
  enabled: true,
};

function parseObject(value: string): Record<string, string> {
  const parsed: unknown = JSON.parse(value || "{}");
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Use a JSON object.");
  return Object.fromEntries(Object.entries(parsed).map(([key, item]) => [key, String(item)]));
}

export function McpDialog({ onClose }: McpDialogProps) {
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const [servers, setServers] = useState<MCPServerInfo[]>([]);
  const [tools, setTools] = useState<MCPToolInfo[]>([]);
  const [form, setForm] = useState<ServerForm>(EMPTY_FORM);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [toolArgs, setToolArgs] = useState("{}");
  const [toolResult, setToolResult] = useState("");
  const [selectedTool, setSelectedTool] = useState<MCPToolInfo | null>(null);

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const [serverData, toolData] = await Promise.all([listMCPServers(), listMCPTools()]);
      setServers(serverData.servers);
      setTools(toolData.tools);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load MCP servers.");
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    const release = dialogRef.current ? trapDialogFocus(dialogRef.current) : undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    void refresh();
    return () => {
      window.removeEventListener("keydown", onKey);
      release?.();
    };
  }, [onClose, refresh]);

  const save = async () => {
    setError(null);
    setNotice(null);
    try {
      await saveMCPServer({
        id: form.id,
        name: form.name.trim() || (form.transport === "http" ? form.url : form.command),
        transport: form.transport,
        command: form.command.trim(),
        args: form.args.split(/\s+/).filter(Boolean),
        env: parseObject(form.envJson),
        url: form.url.trim(),
        headers: parseObject(form.headersJson),
        enabled: form.enabled,
      });
      setForm(EMPTY_FORM);
      setNotice("MCP server saved.");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save MCP server.");
    }
  };

  const remove = async (id: string) => {
    try {
      await deleteMCPServer(id);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove server.");
    }
  };

  const test = async (id: string) => {
    setBusy(true);
    setError(null);
    try {
      const result = await testMCPServer(id);
      setNotice(`${result.toolCount} tool(s) available on this server.`);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not connect to server.");
    } finally {
      setBusy(false);
    }
  };

  const runTool = async (tool: MCPToolInfo) => {
    if (!tool.serverId) return;
    setBusy(true);
    setError(null);
    try {
      const result = await callMCPTool(tool.serverId, tool.name, JSON.parse(toolArgs || "{}"));
      setToolResult(JSON.stringify(result, null, 2).slice(0, 4000));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Tool call failed.");
    } finally {
      setBusy(false);
    }
  };

  const fieldClass =
    "w-full min-h-9 rounded-md border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-xs";
  const labelClass = "mb-1 block text-[11px] font-medium uppercase tracking-wide text-[var(--text-secondary)]";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim)] p-4" onMouseDown={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mcp-title"
        onMouseDown={(event) => event.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-overlay)] shadow-[var(--shadow-e3)]"
      >
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3">
          <div className="flex items-center gap-2">
            <Plug className="h-5 w-5 text-[var(--accent-text)]" />
            <h2 id="mcp-title" className="text-sm font-semibold">Model Context Protocol</h2>
          </div>
          <button type="button" onClick={onClose} aria-label="Close MCP settings" className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-2">
          <div className="space-y-3 border-b border-[var(--border-subtle)] p-4 md:border-b-0 md:border-r">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Servers ({servers.length})</h3>
              <button type="button" onClick={() => void refresh()} aria-label="Refresh MCP servers" className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--text-primary)]">
                <RefreshCw className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="space-y-2">
              {servers.length === 0 ? (
                <p className="rounded-lg border border-dashed border-[var(--border-subtle)] p-4 text-center text-[11px] text-[var(--text-muted)]">No MCP servers configured yet.</p>
              ) : null}
              {servers.map((server) => (
                <div key={server.id} className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-xs font-semibold">{server.name}</div>
                    <div className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {server.transport === "http" ? server.url : `${server.command} ${server.args.join(" ")}`}
                    </div>
                  </div>
                  <button type="button" onClick={() => void test(server.id)} disabled={busy} title="Test connection" className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--success)] disabled:opacity-40">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" onClick={() => setForm({
                    id: server.id,
                    name: server.name,
                    transport: server.transport,
                    command: server.command,
                    args: server.args.join(" "),
                    url: server.url,
                    envJson: JSON.stringify(Object.fromEntries(server.envKeys.map((key) => [key, ""]))),
                    headersJson: JSON.stringify(Object.fromEntries(server.headerKeys.map((key) => [key, ""]))),
                    enabled: server.enabled,
                  })} title="Edit server" className="text-[11px] text-[var(--accent-text)]">Edit</button>
                  <button type="button" onClick={() => void remove(server.id)} aria-label={`Remove ${server.name}`} className="inline-flex h-7 w-7 items-center justify-center rounded text-[var(--text-muted)] hover:text-[var(--danger)]">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
              <h3 className="text-xs font-semibold">{form.id ? "Edit server" : "Add server"}</h3>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={labelClass} htmlFor="mcp-name">Name</label>
                  <input id="mcp-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={fieldClass} />
                </div>
                <div>
                  <label className={labelClass} htmlFor="mcp-transport">Transport</label>
                  <select id="mcp-transport" value={form.transport} onChange={(e) => setForm({ ...form, transport: e.target.value as "stdio" | "http" })} className={fieldClass}>
                    <option value="stdio">stdio</option>
                    <option value="http">Streamable HTTP</option>
                  </select>
                </div>
              </div>
              {form.transport === "stdio" ? (
                <>
                  <div>
                    <label className={labelClass} htmlFor="mcp-command">Command</label>
                    <input id="mcp-command" value={form.command} onChange={(e) => setForm({ ...form, command: e.target.value })} placeholder="npx" className={fieldClass} />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="mcp-args">Arguments</label>
                    <input id="mcp-args" value={form.args} onChange={(e) => setForm({ ...form, args: e.target.value })} placeholder="-y @modelcontextprotocol/server-filesystem /data" className={fieldClass} />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="mcp-env">Environment (JSON)</label>
                    <textarea id="mcp-env" rows={2} value={form.envJson} onChange={(e) => setForm({ ...form, envJson: e.target.value })} className={fieldClass} />
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <label className={labelClass} htmlFor="mcp-url">URL</label>
                    <input id="mcp-url" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} placeholder="https://mcp.example.com/mcp" className={fieldClass} />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="mcp-headers">Headers (JSON)</label>
                    <textarea id="mcp-headers" rows={2} value={form.headersJson} onChange={(e) => setForm({ ...form, headersJson: e.target.value })} className={fieldClass} />
                  </div>
                </>
              )}
              <button type="button" onClick={() => void save()} disabled={busy} className="min-h-9 w-full rounded-md bg-[var(--accent)] text-xs font-semibold text-white disabled:opacity-45">
                {form.id ? "Update server" : "Add server"}
              </button>
            </div>
          </div>

          <div className="space-y-3 p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--text-secondary)]">Tools ({tools.length})</h3>
            <div className="max-h-72 space-y-1 overflow-y-auto">
              {tools.map((tool, index) => (
                <button
                  key={`${tool.serverId}-${tool.name}-${index}`}
                  type="button"
                  onClick={() => {
                    setSelectedTool(tool);
                    setToolArgs("{}");
                    setToolResult(`Selected: ${tool.serverName} · ${tool.name}`);
                  }}
                  className="w-full rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-left hover:border-[var(--accent-border)]"
                >
                  <div className="text-xs font-medium">{tool.name}</div>
                  <div className="text-[10px] text-[var(--text-muted)]">{tool.serverName} · {(tool.description || "").slice(0, 120)}</div>
                </button>
              ))}
            </div>
            <div>
              <label className={labelClass} htmlFor="mcp-tool-args">Tool arguments (JSON)</label>
              <textarea id="mcp-tool-args" rows={3} value={toolArgs} onChange={(e) => setToolArgs(e.target.value)} className={fieldClass} />
            </div>
            <div className="flex flex-wrap gap-2 text-[11px] text-[var(--text-muted)]">
              <button type="button" onClick={() => selectedTool && void runTool(selectedTool)} disabled={busy || !selectedTool} className="min-h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 font-semibold disabled:opacity-45">
                Call selected tool
              </button>
              <span>Select a tool above, then call it with JSON arguments.</span>
            </div>
            {toolResult ? <pre className="max-h-52 overflow-auto rounded bg-[var(--bg-canvas)] p-2 text-[10px] whitespace-pre-wrap">{toolResult}</pre> : null}
            {error ? <p role="alert" className="text-[11px] text-[var(--danger)]">{error}</p> : null}
            {notice ? <p role="status" className="text-[11px] text-[var(--success)]">{notice}</p> : null}
          </div>
        </div>
      </div>
    </div>
  );
}
