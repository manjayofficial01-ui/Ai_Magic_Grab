# Ai Magic Grab MCP Server

Use [Ai Magic Grab](../README.md) from **any MCP-capable IDE** — Claude Desktop, Claude Code, VS Code (Copilot / Continue / Roo Code), Cursor, Windsurf, Cline, Zed, WorkBuddy, and others.

The server exposes the app's FastAPI image pipeline as 26 MCP tools: upload an image, extract objects and text into editable layers, scan hotspots, rebuild backgrounds, place warped surface text, run batches, and inspect jobs — all from a conversation with your assistant.

```
You: "Upload C:\photos\product.png, grab the bottle, then grab the text and export-ready clean plate."
IDE: [calls amg_upload_image → amg_grab_object → amg_grab_text → amg_get_project]
```

---

## How it works

```
┌─────────────────┐   stdio / streamable HTTP   ┌──────────────────┐   REST   ┌─────────────────┐
│  Your IDE /     │  ────────────────────────▶  │  aimagicgrab_mcp │  ─────▶  │  FastAPI backend│
│  AI assistant   │  ◀────────────────────────  │  (this package)  │  ◀─────  │  (:8000)        │
└─────────────────┘                             └──────────────────┘          └─────────────────┘
```

The MCP server is a thin, validated client. It can **auto-start the backend** from this repository on first use (offline engine by default), or connect to an existing backend at `AIMAGICGRAB_API_URL`.

---

## Install

Requires Python 3.11+ (3.12 recommended).

```bash
# From a clone of this repository (editable install)
cd Ai_Magic_Grab/mcp
python -m venv .venv
# Windows:
.venv\Scripts\python.exe -m pip install -e .
# macOS / Linux:
source .venv/bin/activate && pip install -e .

# Or directly from GitHub (no clone needed)
pip install "git+https://github.com/manjayofficial01-ui/Ai_Magic_Grab.git#subdirectory=mcp"
```

Then install the **backend dependencies** (needed if you let the MCP server auto-start it):

```bash
cd ../backend
uv venv --python 3.12 .venv
uv pip install -r requirements.txt
```

Verify the install:

```bash
aimagicgrab-mcp --help        # starts the stdio server; Ctrl+C to exit
python -m aimagicgrab_mcp.server
```

A first connection may take a few seconds while the backend boots. Call `amg_health` to confirm.

---

## Configure your IDE

### Universal stdio configuration (most IDEs)

Use this command shape with an absolute path to the Python interpreter that has the package installed:

```json
{
  "mcpServers": {
    "aimagicgrab": {
      "command": "D:/000000 Lab/Ai_Magic_Grab/mcp/.venv/Scripts/python.exe",
      "args": ["-m", "aimagicgrab_mcp.server"],
      "env": {
        "AIMAGICGRAB_API_URL": "http://127.0.0.1:8000",
        "AIMAGICGRAB_AUTO_START": "true",
        "AIMAGICGRAB_BACKEND_DIR": "D:/000000 Lab/Ai_Magic_Grab/backend"
      }
    }
  }
}
```

> Use forward slashes or escaped backslashes on Windows. `AUTO_START` and `BACKEND_DIR` are optional when the backend is already running — but including them makes the server work without manual setup.

If you installed from GitHub into an existing Python, `command` can simply be `python` (or `python3`) and `args` `["-m", "aimagicgrab_mcp.server"]`.

### Where to put that JSON

| IDE | Location / UI |
|---|---|
| **Claude Desktop** | Settings → Developer → Edit Config (`claude_desktop_config.json`); restart app |
| **Claude Code** | `claude mcp add aimagicgrab -- <python> -m aimagicgrab_mcp.server` |
| **Cursor** | Settings → MCP → Add new global MCP server (`~/.cursor/mcp.json`) |
| **VS Code (Copilot)** | `.vscode/mcp.json` in your workspace, or Command Palette → “MCP: Add Server” |
| **Windsurf** | `~/.codeium/windsurf/mcp_config.json` |
| **Cline** | Cline panel → MCP Servers → Add Server |
| **Continue** | `~/.continue/config.json` under `mcpServers` |
| **Zed** | `~/.config/zed/settings.json` under `context_servers` |
| **WorkBuddy** | Connector / MCP settings → add a custom stdio connector |

### Streamable HTTP (remote or multi-client)

For a shared server (one backend, several IDEs), run over HTTP instead:

```bash
AIMAGICGRAB_TRANSPORT=streamable-http AIMAGICGRAB_MCP_PORT=8765 aimagicgrab-mcp
```

Then point the client at `http://127.0.0.1:8765/mcp`:

```json
{
  "mcpServers": {
    "aimagicgrab": { "url": "http://127.0.0.1:8765/mcp" }
  }
}
```

DNS-rebinding protection is on and only loopback hosts/origins are accepted. Do not expose this port to the public internet without adding authentication and TLS.

---

## Environment variables

| Variable | Default | Purpose |
|---|---|---|
| `AIMAGICGRAB_API_URL` | `http://127.0.0.1:8000` | Backend REST base URL |
| `AIMAGICGRAB_AUTO_START` | `true` | Boot a local backend when the URL is unreachable |
| `AIMAGICGRAB_BACKEND_DIR` | `<repo>/backend` | Directory containing `run_server.py` |
| `AIMAGICGRAB_PYTHON` | current interpreter | Python used to launch the backend |
| `AIMAGICGRAB_TRANSPORT` | `stdio` | `stdio` or `streamable-http` |
| `AIMAGICGRAB_MCP_PORT` | `8765` | HTTP transport port |

The auto-started backend runs with `OFFLINE_ENGINE=true`, so it is deterministic and makes no cloud API calls. For hosted providers, start the backend yourself with your `.env` and set `AUTO_START=false`.

---

## Tools

All tools return Markdown by default; pass `response_format: "json"` for machine-readable output. Coordinates are in **source-image pixels**. Extraction tools accept `wait` (default `true`) and `timeout` seconds; with `wait: false` they return a `jobId` immediately — poll it with `amg_get_job`.

| Tool | Read-only | Purpose |
|---|---|---|
| `amg_health` | ✓ | Backend status, version, available inpainting engines |
| `amg_upload_image` | | Upload a local PNG/JPG/WebP (≤15 MB, ≤4096 px) → `projectId` |
| `amg_get_project` | ✓ | Project size, status, object/text layers, hotspots |
| `amg_preview_detect` | ✓ | Detect object boxes without modifying the project |
| `amg_preview_selection` | ✓ | Preview the mask a point/box/polygon/stroke would grab |
| `amg_extract_all` | | One-click objects + text + clean background |
| `amg_grab_object` | | Grab one object by point, points, box, polygon or brush stroke |
| `amg_auto_detect_objects` | | Auto-grab all detected objects |
| `amg_select_by_text` | | Select “the red hat” by free-form description |
| `amg_grab_text` | | OCR → editable text layers (all, or one region) |
| `amg_remove_background` | | White / transparent one-click background swap |
| `amg_reinpaint_background` | | Rebuild the plate with a different engine or dilation |
| `amg_scan_hotspots` | | Place a pin on each detected object |
| `amg_add_hotspot` / `amg_remove_hotspot` | | Manual pin add / dismiss |
| `amg_apply_hotspots` | | Scoped edit: cut only selected pins into layers |
| `amg_surface_text` | | Bend text onto a hotspot's surface |
| `amg_merge_layers` | | Merge two or more layers |
| `amg_remove_object_background` | | Remove one cutout's crop background |
| `amg_depth_preview` | ✓ | Local depth + normal estimate |
| `amg_get_job` / `amg_cancel_job` | ✓ / | Poll or cancel an async job |
| `amg_batch_extract` | | Extract up to 20 local images unattended |
| `amg_get_batch` | ✓ | Per-file batch progress and errors |
| `amg_list_ai_providers` | ✓ | Supported AI providers (keys never returned) |
| `amg_list_mcp_servers` | ✓ | MCP servers configured inside the desktop app |

### Example tool calls

```jsonc
// 1. Upload
{ "path": "C:/photos/product.png" }

// 2. Grab one object with a click
{
  "params": {
    "projectId": "<id from step 1>",
    "point": { "x": 320, "y": 180 },
    "name": "Bottle"
  }
}

// 3. Grab all text
{ "params": { "projectId": "<id>" } }

// 4. Inspect the result
{ "project_id": "<id>", "response_format": "markdown" }
```

---

## Development & tests

```bash
cd mcp
../backend/.venv/Scripts/python.exe -m pip install -e ".[test]"   # or uv pip install -e ".[test]"
../backend/.venv/Scripts/python.exe -m pytest tests -v
```

Inspect interactively with the official tool:

```bash
npx @modelcontextprotocol/inspector python -m aimagicgrab_mcp.server
```

---

## Troubleshooting

- **`Cannot reach Ai Magic Grab backend`** — install backend dependencies, or point `AIMAGICGRAB_API_URL` at a running backend, or check `AIMAGICGRAB_BACKEND_DIR`.
- **The IDE shows no tools** — use an absolute interpreter path in the command, restart the IDE fully, and check its MCP log. On Windows, forward slashes avoid JSON escaping problems.
- **`No file at '<path>'`** — upload tools require a local, absolute path visible to the MCP process (not a URL or a path inside a container).
- **Extraction is slow** — the first run downloads the SHA-pinned LaMa model (~209 MB). Later runs reuse it. Set `AIMAGICGRAB_API_URL` to a backend started with cloud providers for faster cloud inpainting.
- **Nothing on stdout from the server** — by design: stdio MCP reserves stdout for protocol messages. Logs go to stderr.

---

MIT License · Author/VibeCoder: Manjay Dongol · Nepal · <https://github.com/manjayofficial01-ui/Ai_Magic_Grab>
