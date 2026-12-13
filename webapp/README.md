# Ai Magic Grab Web

**A complete, browser-only version of Ai Magic Grab.** No Python backend, no server, no account — every pixel stays on your device.

**Live demo:** <https://manjayofficial01-ui.github.io/Ai_Magic_Grab/> · **GitHub source:** <https://github.com/manjayofficial01-ui/Ai_Magic_Grab/tree/main/webapp>

Upload an image, grab objects and text into editable layers, rebuild clean backgrounds, and export flattened or layered files. Built with React 19, TypeScript and Vite; deployable to any static host.

---

## Features

- **Click / box / brush object grab** — deterministic seeded region growing with gradient barriers and soft alpha feathering. Each grab creates a transparent cutout layer and inpaints the background underneath.
- **Auto text detection** — connected-component analysis groups glyphs into text lines, samples ink colour and estimates font size, creating live editable text layers labelled "Text region N".
- **Magic eraser** — remove an object without creating a layer; the region is inpainted on the clean plate.
- **Layer editor** — reorder, hide, duplicate, rename, set opacity; edit object position/size/tint, text content/font/colour and shape fill/stroke.
- **Undo / redo** with a 30-step history; zoom; compare-with-original.
- **Pre-flight check** — a local audit of document size, layer content and privacy.
- **Exports** — flattened PNG / JPG / WebP, layered SVG with live text, and a portable `.amgw.json` project archive that can be reopened.
- **Shortcuts** — full keyboard map via the "?" button or `Shortcuts & help`.
- **100% local** — no network requests after the page loads; works offline once cached.

---

## Run locally

```bash
cd webapp
npm install
npm run dev          # http://localhost:3000
```

Production build and preview:

```bash
npm run build        # writes webapp/dist
npm run preview      # serves the production build
```

The Vite config uses a relative base path (`./`), so the build works from a subpath as well as a domain root.

---

## Deploy anywhere static

`webapp/dist` is a plain static site — no runtime, no environment variables, no API keys.

| Platform | Steps |
|---|---|
| **GitHub Pages** | Already live: `.github/workflows/deploy-webapp.yml` builds `webapp/dist` on every `main` push and deploys via `actions/deploy-pages`. URL: <https://manjayofficial01-ui.github.io/Ai_Magic_Grab/> |
| **Netlify** | New site → connect repo → base dir `webapp`, build `npm run build`, publish `webapp/dist` |
| **Vercel** | Import repo → root directory `webapp` → framework Vite → deploy |
| **Cloudflare Pages** | Build command `npm run build`, output `webapp/dist` |
| **Any web server** | Copy the contents of `webapp/dist` into your document root |

Because assets are referenced relatively, no SPA rewrite rules are needed.

---

## Screenshots

| Screen | Image |
|---|---|
| Landing / upload | ![Landing](screenshots/01-landing.png) |
| Editor with loaded image | ![Editor](screenshots/02-editor.png) |
| Object grabbed into a layer | ![Object](screenshots/03-object-grabbed.png) |
| Text layers created | ![Text](screenshots/04-text-layers.png) |
| Shortcuts & help | ![Shortcuts](screenshots/05-shortcuts.png) |
| Pre-flight check | ![Pre-flight](screenshots/06-preflight.png) |
| Export menu | ![Export](screenshots/07-export-menu.png) |

All screenshots are viewport-only captures (no browser chrome), at 2880×1800.

---

## How it works

The browser engine (`src/lib/engine.ts`) implements three deterministic algorithms:

1. **Object grab** — a seed pixel's neighbourhood colour becomes the target; a queue-based flood fill grows the region while comparing against both that target and a running region mean, and Sobel gradient magnitude stops growth at edges. The mask gets a two-band feathered alpha, is cropped to its bounding box, and the plate is inpainted.
2. **Text detection** — components brighter/darker than the border-estimated background are found with connected-component labelling, then grouped by shared baseline into text lines.
3. **Inpainting** — masked pixels converge to the average of known neighbours over several diffusion passes (Telea-style), with no model downloads.

Everything runs on `ImageData`, so images are never uploaded.

---

## Keyboard shortcuts

| Key | Action |
|---|---|
| `V` / `G` / `B` / `R` | Select / Grab object / Box grab / Brush grab |
| `T` / `E` / `N` / `S` | Grab text / Erase / Add text / Add shape |
| `Ctrl/⌘+Z` / `Ctrl/⌘+Shift+Z` | Undo / Redo |
| `Ctrl/⌘+D` | Duplicate selected layer |
| `Delete` | Remove selected layer |
| `+` / `-` | Zoom in / out |
| `Esc` | Deselect / close dialogs |
| Shift+click | Add include point to a grab |
| Alt+drag | Brush remove (with brush tool) |

---

## Project structure

```
webapp/
├── src/
│   ├── App.tsx                 # Shell, shortcuts, toast timer
│   ├── components/             # StartScreen, TopBar, ToolRail, CanvasStage, SidePanel, Dialogs
│   ├── lib/
│   │   ├── engine.ts           # Object grab, text detection, inpainting, compositing
│   │   └── export.ts           # PNG/JPG/WebP/SVG/archive downloads
│   ├── store/useEditor.ts      # Zustand editor state + undo/redo
│   └── types.ts                # Layer and project models
├── screenshots/                # Viewport-only captures for this README
├── index.html
├── vite.config.ts              # relative base for static hosting
└── package.json
```

---

## Related

The repository also ships a desktop Electron app, a Python FastAPI backend with SAM 2 / LaMa engines, and an MCP server for IDEs. See the [main README](../README.md) and the [MCP server README](../mcp/README.md).

MIT License · Author/VibeCoder: Manjay Dongol · Nepal · <https://github.com/manjayofficial01-ui/Ai_Magic_Grab>
