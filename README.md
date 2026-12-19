<div align="center">

# Ai Magic Grab

**AI Object & Text Layer Studio — turn any flat image into editable layers.**

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![Version](https://img.shields.io/badge/version-1.15.0-blue.svg)](frontend/package.json)
[![Platform](https://img.shields.io/badge/platform-Windows%20%7C%20Web%20%7C%20Docker-lightgrey.svg)](#installation)
[![WebApp v1.15.0](https://img.shields.io/badge/WebApp-v1.15.0%20live-4f46e5.svg)](https://manjayofficial01-ui.github.io/Ai_Magic_Grab/)
[![Latest edition](https://img.shields.io/badge/latest-Anna%20App%201.0.0-0ea5a4.svg)](#anna-app-latest-version)

</div>

---

## Description

Ai Magic Grab turns any image into editable layers: click, brush, box or auto-grab objects, OCR text into live layers, and rebuild clean backgrounds with on-device LaMa inpainting. Edit in a Konva canvas with shapes, recolor, surface text and batch extraction. Export PNG, JPG, WebP, layered PSD or SVG. Works offline or with 13+ AI providers.

> **Author / VibeCoder:** Manjay Dongol
> 
> **Country:** Nepal
> 
> **Link:** https://github.com/manjayofficial01-ui/Ai_Magic_Grab.git
> 
> **WebApp (v1.15.0, current deployment):** https://manjayofficial01-ui.github.io/Ai_Magic_Grab/
> 
> **License:** MIT

---

## Anna App (latest version)

The **newest application version** is the Anna-native edition in [`anna-app/`](anna-app/) — a separate platform edition from the desktop installer (`electron/`) and the earlier browser-only WebApp prototype. It is a schema-4 Anna App that uses **Anna's built-in AI for every AI task** (`anna.llm.complete` for vision/OCR/assistant, `anna.image.edit` for background reconstruction, eraser, recolour and surface text). No API keys, no OpenAI-compatible providers, no local model downloads.

- **Anna App Store:** `@manjaydongol/ai-magic-grab` (app id `1216`, currently `pending_review`) at <https://anna.partners>
- **Source:** [`anna-app/`](anna-app/) · <https://github.com/manjayofficial01-ui/Ai_Magic_Grab/tree/main/anna-app>
- **Details:** [anna-app/README.md](anna-app/README.md)

Its six newest viewport-only screenshots, from the current 1.0.0 bundle, are also uploaded to the Anna listing:

| | |
|---|---|
| **Landing** | **Editor** |
| ![Anna app landing](anna-app/screenshots/01-landing.png) | ![Anna app editor](anna-app/screenshots/02-editor.png) |

| | |
|---|---|
| **AI extraction + selected layer** | **Layer inspector** |
| ![Anna app extraction](anna-app/screenshots/03-extracted-layers.png) | ![Anna app layers](anna-app/screenshots/04-layer-inspector.png) |

| | |
|---|---|
| **Design / pre-flight** | **Export** |
| ![Anna app design](anna-app/screenshots/05-design-preflight.png) | ![Anna app export](anna-app/screenshots/06-export.png) |

---

## Table of contents

- [Anna App (latest version)](#anna-app-latest-version)
- [What it does](#what-it-does)
- [Screenshots](#screenshots)
- [Features](#features)
- [How it works](#how-it-works)
- [Tech stack](#tech-stack)
- [Installation](#installation)
  - [Option A — Windows desktop installer (easiest)](#option-a--windows-desktop-installer-easiest)
  - [Option B — Run from source](#option-b--run-from-source)
  - [Option C — Docker Compose](#option-c--docker-compose)
- [Configuration](#configuration)
- [Usage guide](#usage-guide)
- [Verification & tests](#verification--tests)
- [Repository layout](#repository-layout)
- [Use it from any IDE (MCP server)](#use-it-from-any-ide-mcp-server)
- [Web version (identical to Electron)](#web-version-identical-to-electron)
- [Release history](#release-history)
- [License](#license)

---

## What it does

Upload a flat image (PNG, JPG or WebP, up to 15 MB / 4096 px) and pull its contents apart into independently editable layers — much like Canva's Magic Grab and Grab Text, but local-first and open source.

- **Grab objects** — click, brush, box, lasso or auto-detect one object or all of them. Each becomes a transparent cutout placed at its exact original coordinates.
- **Grab text** — OCR turns typography into live, editable canvas text layers with sampled colour, estimated font size, rotation and a matched font.
- **Clean plate** — the hole left behind is rebuilt by an on-device LaMa inpainting model, with FLUX cloud and OpenCV Telea fallbacks.
- **Edit & export** — a full Konva canvas editor with shapes, blend modes, guides, recolor and warped surface text; export flattened PNG/JPG/WebP or layered PSD and editable SVG.

It runs **fully offline** with a bundled YOLO11n detector and deterministic OpenCV engine, or connects to 13+ hosted AI providers for higher-quality segmentation, OCR, detection and inpainting.

### 3D Smart Layers (procedural Three.js)

Select any extracted object and choose **Convert object to 3D** to give it the same 3D controls, or use **Add 3D Smart Layer** to drop a code-only procedural model onto the canvas. Each layer rebuilds from a spec, renders locally through one pooled WebGL renderer, and freezes into a bitmap so the rest of the document stays 2D. Orbit, relight, explode into named parts, recolour individual parts, click a part on the canvas to select it, and export tiled 2×/4× PNGs. Cutout-derived layers can also use the local tonal depth estimate or a supplied side view to vary relief and rim thickness — both are labelled estimates, not scans. Nothing is uploaded and no mesh file is fetched.

On top of that, the **Sand3D** engine layer adds 34 physical material presets (brushed steel, oak, ceramic, glass and more), 8 deterministic procedural textures, `sand3d`-style kinematic joints you can pose, a policy-checked Sand3D program editor that compiles short Python-style part scripts straight to Three.js, and real `.glb` / `.obj` / `.stl` / `trace.json` export of any 3D Smart Layer. Interactive orbit/light/pose drags lease the WebGL scene across frames and fall back to the frozen bitmap when idle, so GPU memory still returns to baseline. See the [Sand3D & Dust transfer dossier](docs/sand3d-comfyui-dust-research-2026-12-18/README.md) for what was ported and what stayed out of scope.

The runtime follows the **img2threejs v2.5.0** contract (`nodes`, `meshes`, `sockets`, `colliders`, `destructionGroups`), with fail-loud registry preflight, a governance policy that accepts real emitted factories, numeric provenance-aware confidence, a shadow catcher, non-destructive selection outlines and GPU-telemetry leak checks. The upstream pipeline itself is agent-driven and is **not** bundled — see the [verification dossier](docs/smart3d-img2threejs-2.5.0-research-2026-12-17/README.md) for exactly what does and does not transfer.

---

## Screenshots

All captures are from v1.10.1 and show the application viewport only — no browser title bar, tabs, toolbar, address bar or bookmarks. The same interface runs in the desktop app and the web app.

| | |
|---|---|
| **Blank workspace** | **Sample image loaded on the canvas** |
| ![Workspace](docs/screenshots/01-workspace.png) | ![Editor with image](docs/screenshots/02-editor.png) |

| | |
|---|---|
| **Grab Text — real recognised words** | **Text layer inspector** |
| ![Grab Text](docs/screenshots/03-grab-text.png) | ![Text layer](docs/screenshots/04-text-inspector.png) |

| | |
|---|---|
| **Extract all → editable layers** | **Grab Object preview** |
| ![Extracted layers](docs/screenshots/05-extract-all.png) | ![Grab object](docs/screenshots/06-grab-object.png) |

| | |
|---|---|
| **Command palette (Ctrl+K)** | **Pre-flight print inspector** |
| ![Command palette](docs/screenshots/07-command-palette.png) | ![Pre-flight](docs/screenshots/08-preflight.png) |

| | |
|---|---|
| **Export format menu** | **Shortcuts & help** |
| ![Export menu](docs/screenshots/09-export.png) | ![Shortcuts](docs/screenshots/10-shortcuts.png) |

> Screenshots can be regenerated with `node scripts/capture-current-shots.mjs` while the backend (`:8000`) and the static frontend export (`:3005`) are running.

---

## Features

### Object extraction

- **Interactive & auto object extraction (`SegmentationService`)** — click-to-grab, additive multi-point prompts (Shift-click to include, Alt-click to exclude), painted **brush-stroke grab**, bounding-box selection, polygon/freehand lasso, and one-click **Auto-Detect Objects** powered by SAM 2 (Replicate, HuggingFace Inference or local PyTorch) with a deterministic OpenCV GrabCut/flood-fill/contour fallback in `OFFLINE_ENGINE=true` mode. Cutouts are despeckled, hole-filled and feathered with a two-band soft alpha edge (`refine_object_mask`); **cast shadows are detected and carried into the cutout with translucent alpha** (`detect_soft_shadow`) while the background is reconstructed underneath.
- **Whole-object selection** — clicking a mango selects the whole mango silhouette, not a colour patch. A selected object can have its own crop background removed without changing the clean plate.
- **Object detection design** — the click path is `prompt seed → pre-computed silhouette candidates → GrabCut region growing → hole fill / NMS`. Candidates come from border-background difference and contours, so one click resolves against the complete object. For hair or transparent objects, use a SAM provider and a matting backend.
- **Hard-mask lock** — upload a PNG mask at the exact project size on grab-object. White pixels may change, black pixels are protected; a size mismatch or all-black mask is rejected with HTTP 400.
- **Hover detection preview** - in Click Grab mode, auto-detected candidates render as dashed overlays with a solid highlight under the pointer before you commit.
- **Extraction quality ladder** - choose **Instant**, **Balanced** (default) or **Ultra** as a default in Preferences or per project in the Inspector. Balanced and Ultra refine cutout edges with an adaptive trimap and guided filter; Ultra also recovers foreground edge colour, while Instant keeps the fast legacy matte. A hard-mask lock still clips refinement output so protected pixels never leak.
- **Ranked selection candidates** - an ambiguous click returns scored candidate masks with a dominance/prompt-match breakdown; press **Tab** to cycle candidates before committing the grab.
- **Object hotspots** — scan the image to get a white circle on each detected object, placed at the furthest interior point of its mask with a minimum gap to avoid clutter. Click a circle to add an object chip, dismiss a missed pin, or click with the Hotspot tool to add one. **Scoped edit** cuts only the selected pins into layers and rebuilds only those pixels; each edit records a mask, layer IDs, instruction and previous edit ID so turns can be chained.

### Text & fonts

- **Semantic text selection (`DETECTION_PROVIDER`)** — optional open-vocabulary detection resolves free-form descriptions like "the red hat" into boxes — `groundingdino` (HuggingFace Inference, cloud) or `groundingdino_local` (local ONNX, zero cloud calls); heuristic colour/noun matching is the zero-config fallback.
- **Text recognition & editable text layers (`OCRService`)** — bundled PP-OCRv4 ONNX models (DBNet detection + CRNN recognition, English and Chinese) read real words on-device with no cloud call; `paddle` and `opencv` remain selectable providers, and `opencv` only labels typography regions ("Text region N"). An ink-analysis colour sampler, rotation estimator and glyph-class font-size estimator turn detected text into live editable canvas layers. **Grab Text Here** grabs only the words under a click/box (additive — existing text layers are preserved); Grab All Text replaces all text layers.
- **Font matching (`FontMatchService`)** — pluggable WhatFontIs API 2.2 & Mixfont adapters with an OpenCV stroke/aspect Google Fonts resolver that dynamically loads matched webfonts via stylesheet + FontFace API.
- **Local font upload** — add TTF, OTF, WOFF or WOFF2 files (up to 8 MB) in the Inspector. Bytes stay in the browser (IndexedDB), the font appears in the font list and renders in canvas, PNG/JPG, PSD and SVG exports; SVG exports embed the font data. No server upload or account needed.
- **Surface text** — select one hotspot and press **Add text**. The app fits a text layer to the object's outline (minimum-area box), classifies the shape (flat, cylinder, ball, fabric) and bends the text with a Coons patch. Drag four corner and four edge handles, or use Shape, Ink finish and curve sliders. The preview is live and PNG/JPG/PSD/SVG use the same warped pixels.

### Background & compositing

- **Background reconstruction (`InpaintingService`)** - configurable mask dilation radius (default 10px) with pluggable FLUX.1 Fill (Replicate/Fal.ai), LaMa and OpenCV Telea clean-plate inpainting. LaMa is the default: the 209 MB `big_lama_fp32.onnx` model is loaded once at startup, runs on-device via ONNX Runtime and is auto-downloaded from a SHA-256-pinned URL on first use. An engine picker lists all four engines with an explanation and degrades to Telea instead of failing.
- **Reconstruction routing & ranked variations** - when automatic routing is on, the hole's surroundings pick the best available engine instead of always using the configured one, and ranked alternative clean plates stay on the background so the editor can switch candidates with one click. Pixels outside the repair region are preserved.
- **Synthetic shadows & reversible tone match** - grabbed objects get a separate, full-frame contact/cast shadow asset rendered beneath the cutout (and exported in PNG/WebP/JPG, SVG and PSD). Direction, softness and strength can be restyled or removed without touching the object's pixels. Tone matching blends a cutout's LAB statistics toward its current background and stays reversible because the pristine cutout is preserved.
- **LaMa is the default engine** - Auto grab, Grab text, Erase and Background reconstruction all use it. A custom model can be supplied with `LAMA_MODEL_PATH`.
- **One-click background remove/replace** — auto-detects foreground subjects into layers and swaps the background to white or transparent in a single action.
- **Magic eraser (`discardLayer`)** — click an object to erase it from the background and inpaint the region without creating a layer.
- **Non-destructive compositing** — six blend modes plus brightness/contrast/saturation sliders on object layers, with WebP export. Source cutout pixels and alpha are never modified.
- **Object recolor** — tint any extracted object to a brand HEX with adjustable strength. The tint is render-time only; source cutout pixels and alpha stay unchanged in the document, PSD and SVG.
- **Depth estimate** - a local tonal depth and surface-normal preview for each project, plus per-object relative depth and a depth-aware scale suggestion between two scene points. Every response notes it is a tonal estimate, not a measured depth map.

### Editor & export

- **Konva canvas editor** — `react-konva` + Zustand studio with drag, resize, rotate, double-click inline text editing, typography inspector, layer-stack reordering, hide/show/lock toggles and undo/redo history.
- **Edit History panel** — a Photoshop-style history list names every undoable edit ("Added Shape", "Moved 2 layers", "Edited text", "Adjusted 3D layer"…) with timestamps; click any earlier state to jump back to it, redo forward, or clear the trail.
- **Exports** — flattened PNG/JPG + layered PSD (`ag-psd`), editable SVG (live, selectable `<text>` elements), WebP, PNG 2× for print handoff, and a project archive (`.layercraft.json`).
- **Batch extraction** — pick up to 20 images or a folder. The backend runs full extraction on each file unattended and reports per-file stage, progress, layer counts and errors; one failure does not stop the run.
- **Pre-flight & print guides** — traffic-light audit for effective DPI, safe zones and WCAG 2.2 AA contrast with one-click fixes and an export gate; non-printing thirds, 12-column, bleed, tri-fold and parametric book-spine overlays.
- **Color Wheel plugin** — a modeless, draggable precision colour toolkit: retina wheel with keyboard support, H/S/L sliders, hex entry, native picker and screen eyedropper; ten harmony modes; HEX, RGB, HSL, OKLCH, Display P3, CMYK and nearest CSS-name chips; WCAG contrast grades and colour-vision simulation; tints & shades, 30-colour history, saved-palette library, and CSS/CSS Color 4 + P3/SCSS/Tailwind/JSON export. **Apply to selection** writes the picked colour to shapes as fill, cutouts as tint and text as ink.
- **Floating selection toolbar** — the "Object · 92% match · Is this the object you want?" bar has a drag handle, is clamped to the canvas edges, re-docks on double-click and starts docked on every new selection.
- **Command palette & shortcuts** — Ctrl+K palette and conventional editor bindings (copy/cut/paste/duplicate, select all, undo/redo, hold-space hand tool, zoom, nudge, Delete, save archive), ignored while typing.
- **Style copy** — an eyedropper that samples a layer's colour, stroke and opacity and applies them to another layer; colour travels between all layer kinds, stroke and geometry between vector shapes.
- **AI assistant & MCP** — 13+ providers (OpenAI, Anthropic, Google Gemini, Mistral, Groq, Together, DeepSeek, xAI, OpenRouter, Ollama, LM Studio, Azure OpenAI and any OpenAI-compatible endpoint). Smart context assembles the project's layers, selection, pins and notes. Add stdio or streamable-HTTP MCP servers, discover their tools and call them in-app (stdio is opt-in via `ALLOW_STDIO_MCP=true`).
- **One action, one place** — a horizontal, icon-only command bar ordered by usage with hover labels; a single set of extraction actions; quick-export split button driven by the default-export preference.

### Unflatten — flat image to layers

- **Unflatten** turns a flat image into editable layers through a proof sheet: preview first, then Apply as one undo step. Nothing changes in the project until Apply, and Apply refuses (HTTP 409) if the project changed after the preview was staged, so work done while a preview is open is never discarded.
- **Text to layers (local):** the bundled PP-OCRv4 ONNX engine reads the words, makes editable text layers, keeps an original-pixel backup for each line, and rebuilds the background with LaMa. No upload and no cost.
- **Whole design split (hosted, opt-in):** Seedream 5.5 layer decomposition (WaveSpeedAI, `WAVESPEED_API_KEY`) and Qwen-Image-Layered (fal.ai, `FAL_KEY`). Each image needs a consent tick, shows its estimated cost first, and is blocked while `OFFLINE_ENGINE=true`.
- **Quality of the hosted whole-design split is not yet verified.** Its output has not been measured on held-out designs. The safety steps around it (consent, cost estimate, preview before Apply, malformed-output rejection) are tested; the quality of the layers it returns is not. Treat its layers as a starting point and check them before relying on them.

---

## How it works

The backend exposes an asynchronous job pipeline with clear progress states:

```
upload → segmenting → ocr → matching_fonts → inpainting → ready
```

1. The image is validated (≤15 MB, ≤4096 px) and dimensions are read from the header before decode, so decompression bombs return HTTP 400 instead of a traceback.
2. Prompts (click / box / brush / auto) are resolved against silhouette candidates and GrabCut into a pixel-accurate RGBA mask.
3. Text regions are detected and, with an OCR provider, converted into editable text layers with sampled style.
4. Masks are dilated and inpainted to produce the clean background plate.
5. The resulting `ProjectDocument` is sent to the Konva studio for editing and export.

Coordinate scaling between the original image resolution and the responsive canvas viewport (zoom/pan) is handled cleanly; inference never blocks the main event loop.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js 15 (App Router), TypeScript, Tailwind CSS 4, React 19, `react-konva`/Konva, Zustand, `ag-psd`, lucide-react |
| Backend | Python 3.12, FastAPI, Pydantic v2, OpenCV (headless), ONNX Runtime, Pillow, httpx, boto3 |
| Models | YOLO11n detector (bundled, 11 MB), Big-LaMa inpainting (209 MB, SHA-pinned runtime download) |
| Desktop | Electron 35 + electron-builder (NSIS x64 installer) |
| Tests | pytest + pytest-asyncio, ESLint 9, TypeScript, Playwright |

Strict Pydantic schemas and TypeScript interfaces are shared through `docs/schema-contract.json`.

---

## Installation

### Requirements

- **Node.js 20+** (22 recommended) and npm
- **Python 3.12** with `uv` (recommended) or pip
- Windows 10/11 x64 for the desktop installer
- ~4 GB free disk space for models and build outputs

> ### Working from a fresh clone
> Dependencies, build outputs, runtime storage, logs and scratch state are intentionally excluded by `.gitignore`. After cloning, follow the steps below to install frontend and backend dependencies; run `npm run build` in `frontend` to regenerate `frontend/out` before packaging the desktop app. The 11 MB `yolo11n.onnx` detector and the PP-OCRv4 OCR models under `backend/app/models/ocr/` (~23 MB total) are tracked; the 209 MB `big_lama_fp32.onnx` model is downloaded automatically on first use from the SHA-256-pinned HuggingFace URL in `backend/app/services/lama_runtime.py`, keeping the repository below GitHub's 100 MB per-file limit.

### Option A — Windows desktop installer (easiest)

1. Download the latest `AiMagicGrab-Setup-<version>-x64.exe` from the [Releases](../../releases) page (or from `electron/dist-v1.15.0/` if building locally).
2. Double-click the installer and follow the NSIS wizard. It is a per-user install; desktop and Start-menu shortcuts are created.
3. Launch **Ai Magic Grab**. The app starts its own backend and serves the bundled frontend — no separate terminal commands are needed.
4. The installer is unsigned, so Windows SmartScreen may warn on first run; choose **More info → Run anyway** only if you trust the source.

To build the installer yourself:

```bash
# 1. Produce the static frontend export
cd frontend
npm install
NEXT_EXPORT=true npm run build          # writes frontend/out

# 2. Produce the bundled backend (PyInstaller)
cd ../backend
uv venv --python 3.12 .venv
.venv\Scripts\Activate.ps1               # PowerShell
uv pip install -r requirements.txt
pyinstaller layercraft-backend.spec     # writes backend/dist/layercraft-backend

# 3. Package the desktop app
cd ../electron
npm install
npm run dist:win                         # writes dist/AiMagicGrab-Setup-<version>-x64.exe
```

### Option B — Run from source

**1. Clone and configure the environment**

```bash
git clone https://github.com/manjayofficial01-ui/Ai_Magic_Grab.git
cd Ai_Magic_Grab
cp .env.example .env
```

**2. Start the FastAPI backend (terminal 1)**

```bash
cd backend
uv venv --python 3.12 .venv
# Windows PowerShell:
.venv\Scripts\Activate.ps1
# macOS / Linux:
source .venv/bin/activate
uv pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

For a zero-config, fully local run, set `OFFLINE_ENGINE=true` in `.env` before starting (deterministic OpenCV detection and LaMa/Telea filling, no API keys required).

**3. Start the Next.js frontend (terminal 2)**

```bash
cd frontend
npm install
npm run dev
```

Open http://localhost:3000 and upload an image.

### Option C — Docker Compose

```bash
cp .env.example .env
docker compose up --build
```

The frontend is served at http://localhost:3000 and the backend at http://localhost:8000. The backend container waits for `/api/health` before the frontend starts.

---

## Configuration

All settings are read from `.env` (see `.env.example` for the full, documented list).

| Variable | Default | Purpose |
|---|---|---|
| `OFFLINE_ENGINE` | `false` | Deterministic local OpenCV + LaMa fills; no cloud calls |
| `BACKEND_HOST` / `BACKEND_PORT` | `0.0.0.0` / `8000` | Backend bind address |
| `CORS_ORIGINS` | `localhost:3000,127.0.0.1:3000` | Explicit allowed origins (no wildcard) |
| `PUBLIC_BACKEND_URL` | `http://localhost:8000` | URL the frontend uses for assets |
| `MAX_UPLOAD_BYTES` | `15728640` | 15 MB upload cap |
| `MAX_IMAGE_DIMENSION` | `4096` | Longest-side pixel cap |
| `DEFAULT_DILATION_RADIUS` | `10` | Inpainting mask dilation in px |
| `DETECTION_PROVIDER` | `yolo` | `yolo`, `none`, `groundingdino`, `groundingdino_local` |
| `YOLO_CONFIDENCE` / `YOLO_IOU` | `0.4` / `0.45` | Detector thresholds |
| `SAM2_PROVIDER` | `opencv` | `opencv`, `replicate`, `huggingface`, `local` |
| `OCR_PROVIDER` | `onnx` | `onnx` (bundled PP-OCRv4, reads real text), `paddle` (PaddleOCR when installed) or `opencv` (region labels only) |
| `FONT_MATCH_PROVIDER` | `google_fallback` | `google_fallback`, `whatfontis`, `mixfont` |
| `SHADOW_DETECTION` | `true` | Preserve an existing soft cast shadow with the grabbed cutout |
| `SHADOW_MAX_OFFSET` | `48` | Max px reach of the attached-shadow scan |
| `DEFAULT_QUALITY_MODE` | `balanced` | Extraction ladder: `instant`, `balanced` (guided trimap/edge refinement) or `ultra` (+ foreground colour recovery) |
| `SEGMENTATION_REFINEMENT` | `guided` | `off` keeps the legacy matte; `guided` refines cutout edges (report §13) |
| `INPAINT_AUTO_ROUTE` | `true` | Classify the hole's surroundings and route to the best inpainting engine automatically |
| `INPAINT_VARIATIONS` | `true` | Keep ranked alternative reconstructions on the background for one-click switching |
| `SHADOW_SYNTHESIS` | `true` | Generate a separate synthetic contact/cast shadow asset for grabbed objects |
| `INPAINT_PROVIDER` | `lama` | `lama`, `flux_erase`, `flux_fill`, `telea` |
| `LAMA_MODEL_PATH` | _(auto)_ | Custom path to the LaMa ONNX model |
| `STORAGE_BACKEND` | `local` | `local` or `s3` (R2-compatible) |
| `ALLOW_STDIO_MCP` | `false` | Opt-in gate for stdio MCP servers |

Provider API keys (`REPLICATE_API_TOKEN`, `HUGGINGFACE_API_TOKEN`, `WHATFONTIS_API_KEY`, `MIXFONT_API_KEY`, etc.) are only needed for the corresponding cloud provider and are stored locally under `<userData>/config/`, never echoed back by the API.

---

## Usage guide

1. **Upload** — drop an image on the canvas or use **Import image**.
2. **Extract** — choose **Auto grab**, **Grab text** or **Extract all** above the canvas; an extraction may ask to confirm replacing existing layers.
3. **Refine a selection** — with Grab object active, click the object, then use the floating bar to add/remove brush strokes, pick a colour, cancel or **Grab object**.
4. **Edit** — select a layer on the left; the Properties panel on the right exposes transform, arrange, blend mode, tint and typography. Double-click text on the canvas to edit inline.
5. **Compose** — add shapes, text or images from the tool rail; use Style copy to transfer a look; open the Color Wheel to pick and apply colours.
6. **Print checks** — run **Pre-flight check** and choose a guide preset under **Guides**; rulers toggle with Ctrl+R.
7. **Export** — use the **Export PNG** split button for the configured format, or the caret for PNG, JPG, WebP, PSD, SVG, PNG 2× or a project archive.

Press **?** or open **Shortcuts and help** for the full key map; **Ctrl+K** opens the command palette.

---

## Verification & tests

```bash
# Backend unit/integration tests
cd backend
.venv/Scripts/python.exe -m pytest -v

# End-to-end HTTP pipeline smoke test (spawns its own backend)
cd ..
backend/.venv/Scripts/python.exe scripts/smoke_test.py --spawn

# Frontend
cd frontend
npm run typecheck
npm run lint
npm run build
```

The latest release passed 166/166 pytest tests, a clean `tsc --noEmit`, clean ESLint and `next build`, and live browser checks of upload → auto-grab → grab-text.

---

## Repository layout

```
.
├── .env.example                  # Documented configuration template
├── .github/workflows/            # GitHub Pages deployment for the exact Electron frontend
├── docker-compose.yml            # One-command web stack
├── README.md / LICENSE
├── backend/
│   ├── app/
│   │   ├── main.py               # FastAPI app
│   │   ├── config.py             # Typed settings
│   │   ├── api/routes.py         # Endpoints
│   │   ├── schemas/project.py    # Pydantic document models
│   │   └── services/             # segmentation, ocr, font_match, inpainting,
│   │                             # lama_runtime, detector, grounding, hotspots,
│   │                             # object_refine, surface, depth, pipeline, mcp, storage
│   ├── tests/                    # pytest suite
│   └── requirements.txt
├── frontend/
│   ├── src/app/                  # Next.js App Router entry + globals.css
│   ├── src/components/           # EditorShell, CanvasStage, toolbars, dialogs
│   ├── public/runtime-config.js  # Browser backend-URL injection (Electron uses preload.js)
│   ├── src/lib/                  # api, export, projectStorage, version, theme
│   ├── src/store/editorStore.ts  # Zustand state + undo/redo
│   └── src/types/project.ts      # TypeScript document interfaces
├── electron/                     # Desktop shell + NSIS packaging
├── docs/                         # Schema contract, research and screenshots/
├── mcp/                          # MCP server for any IDE (26 tools)
│   ├── aimagicgrab_mcp/          # FastMCP server, API client, schemas, formatting
│   ├── tests/                    # MCP tool tests
│   └── README.md                 # IDE install & configuration
├── webapp/                       # Legacy browser-only prototype (not the web version)
│   ├── src/                      # React UI, browser engine, Zustand store
│   ├── screenshots/              # WebApp captures
│   └── README.md                 # Run & deploy instructions
├── anna-app/                     # Latest version: Anna-native App (schema 4)
│   ├── bundle/                   # Static SPA + Anna Host API bridge
│   ├── screenshots/              # Newest app captures (also on anna.partners)
│   ├── fixtures/                 # Offline mock LLM replies
│   └── README.md                 # Anna build, test & publish workflow
├── evidence/                     # Verification artifacts
└── scripts/                      # smoke_test.py, capture + regression scripts
```

---

## Use it from any IDE (MCP server)

A standalone [Model Context Protocol](https://modelcontextprotocol.io) server lives in [`mcp/`](mcp/). It exposes the application's image pipeline as **26 tools** to any MCP-capable IDE — Claude Desktop, Claude Code, VS Code, Cursor, Windsurf, Cline, Zed and others.

```bash
pip install "git+https://github.com/manjayofficial01-ui/Ai_Magic_Grab.git#subdirectory=mcp"
```

Point your IDE at it with stdio:

```json
{
  "mcpServers": {
    "aimagicgrab": {
      "command": "python",
      "args": ["-m", "aimagicgrab_mcp.server"],
      "env": { "AIMAGICGRAB_API_URL": "http://127.0.0.1:8000", "AIMAGICGRAB_AUTO_START": "true" }
    }
  }
}
```

Then ask your assistant to *upload an image, grab the objects and text, and rebuild the background* — the tools do the rest. The server can auto-start the backend (offline engine) or connect to a running one; it also supports streamable HTTP for shared/remote use.

Full install, per-IDE configuration, environment variables, the tool reference and troubleshooting: **[mcp/README.md](mcp/README.md)**.

---

## Web version (identical to Electron)

> **Live v1.15.0:** <https://manjayofficial01-ui.github.io/Ai_Magic_Grab/>
>
> **Source:** [`frontend/`](frontend/) — the **exact same static export** bundled into the Electron installer.
>
> Auto-deployed by [`.github/workflows/deploy-webapp.yml`](.github/workflows/deploy-webapp.yml) whenever `frontend/` changes on `main`.

The web version is no longer a separate, rewritten application. GitHub Pages serves `frontend/out`, built by `npm run build` in `frontend/` — the same Next.js/Konva/Zustand editor that Electron loads from its local static server. It has the same minimal top bar, tool rail, canvas, layer and inspector panels, Color Wheel plugin, command palette, guides, pre-flight, AI assistant, MCP controls and export formats.

`frontend/next.config.ts` uses `assetPrefix: "./"` so the export works both at the Electron server root and under the GitHub Pages `/Ai_Magic_Grab/` subpath. `frontend/public/runtime-config.js` supplies `window.layercraftConfig.apiBaseUrl` in the browser; Electron's `preload.js` supplies the same value in the desktop app, so the editor code itself is unchanged.

### Importing and dropping images

**Import image and drag & drop work out of the box on the live link, with no setup.** `frontend/src/lib/localProject.ts` builds the exact same `ProjectDocument` that `POST /api/projects/upload` returns, using the browser's own image decoder: the file is normalised to PNG, capped at the backend's 4096 px limit, and stored once in a content-addressed IndexedDB asset store as `asset://<hash>`. Documents and undo entries hold only that compact reference. The canvas, drawing tools, layers, style editing, exports and IndexedDB autosave therefore all work with zero backend.

When a backend *is* reachable, the editor uses it first, exactly as Electron does — nothing changes for the desktop app or for `npm run dev`:

| Environment | Upload path |
| --- | --- |
| Electron (`preload.js` → `useBackend: true`) | FastAPI `/api/projects/upload` |
| Local static export / dev server on `localhost` | FastAPI if healthy, browser-local otherwise |
| GitHub Pages, `?api=` or saved `amg.apiBaseUrl` set | That backend if healthy, browser-local otherwise |
| GitHub Pages, default config | Browser-local (no blocked loopback request is attempted) |

To enable the AI tools (extract object, grab text, inpaint, OCR, font matching) in the browser, open **Preferences → Backend AI Providers (configured in .env)**, enter the backend URL and click **Connect**. It probes `/api/health`, saves the URL to `localStorage["amg.apiBaseUrl"]` and activates the backend for the running session. Equivalent manual options: `?api=https://your-backend.example` or `localStorage.setItem("amg.apiBaseUrl", "https://your-backend.example")` followed by a reload. The backend's default CORS origins include `https://manjayofficial01-ui.github.io`, and its CORS middleware enables Chrome Private Network Access preflights.

With no backend, the diagnostics panel explains **browser-local mode** instead of showing a raw `Failed to fetch`, and the AI Assistant says which setting is missing. `App: v<version> · build <build>` stays visible in both states for bug reports.

**Browser security note:** Chromium blocks a public HTTPS page from fetching a plain-HTTP loopback backend (Private Network Access / `loopback` address space). The web build no longer depends on that path for opening images; it only matters if you want the AI actions to reach a local backend, in which case serve `frontend/out` from a local static server alongside the backend.

### Web AI bridge contract

The hosted web edition is **editor-first by default**; AI tools activate only when you point it at a compatible HTTPS backend. A bridge is any stateless deployment of the existing FastAPI app that:

- serves the routes listed by `GET /api/bridge/manifest`;
- allows the GitHub Pages origin and `Authorization` headers via CORS;
- accepts `Authorization: Bearer <token>` at the gateway when metered access is enabled;
- keeps provider API keys server-side — the browser never receives or stores them.

Discovery is unchanged: `?api=https://your-bridge.example`, `localStorage["amg.apiBaseUrl"]`, or **Preferences → Connect**. The manifest is machine-readable, so a deployment can assert its own contract: `GET <backend>/api/bridge/manifest`. Local Electron continues to use the loopback backend and needs none of this.

### Bringing existing cutouts (no account, no credits)

**Batch → Import existing cutouts** converts a folder of prior exports into layered, editable projects in the browser. Name files like `product-bg.png` and `product-cutout.png` (also accepts `background`, `plate`, `foreground`, `product`, `object`, `subject`, `alpha`). Each pair becomes a `ProjectDocument` with its background and cutout stored as `asset://` references, saved to Recent projects and exported through the same PNG/PSD/SVG pipeline. No upload, login, credits or AI call is involved. Cutout-only images get a generated white background.

[`webapp/`](webapp/) is retained only as a **legacy prototype** and is not the web version.

### Web version screenshots (v1.10.1, same UI as Electron)

These are the shared viewport-only captures — the interface is identical in both editions.

| | |
|---|---|
| **Blank workspace** | **Image loaded on canvas** |
| ![Workspace](docs/screenshots/01-workspace.png) | ![Editor](docs/screenshots/02-editor.png) |

| | |
|---|---|
| **Extract all → editable layers** | **Text layer inspector** |
| ![Extracted layers](docs/screenshots/05-extract-all.png) | ![Text inspector](docs/screenshots/04-text-inspector.png) |

| | |
|---|---|
| **Grab Text reads real words** | **Export format menu** |
| ![Grab Text](docs/screenshots/03-grab-text.png) | ![Export menu](docs/screenshots/09-export.png) |

---

## Release history

### 1.15.0 — Extraction quality ladder, smart reconstruction, synthetic shadows and depth
- **Extraction quality ladder.** Choose **Instant**, **Balanced** (default) or **Ultra** in Preferences or per project in the Inspector. Balanced and Ultra refine cutout edges with an adaptive trimap and guided filter; Ultra also recovers foreground edge colour. A hard-mask lock clips refinement output so protected pixels never leak.
- **Ranked selection candidates.** Ambiguous clicks return scored alternative masks; press **Tab** to cycle candidates before committing the grab.
- **Automatic reconstruction routing and ranked variations.** The hole's surroundings pick the best available inpainting engine, and ranked alternative clean plates stay on the background so the editor can switch candidates with one click. Pixels outside the repair region are preserved.
- **Synthetic contact/cast shadows.** Grabbed objects get a separate, full-frame shadow asset rendered beneath the cutout and included in PNG/WebP/JPG, SVG and PSD exports. Direction, softness and strength can be restyled or removed without touching object pixels.
- **Reversible tone matching.** `POST /api/projects/{id}/harmonize` blends a cutout's LAB statistics toward its background while preserving the pristine cutout, so matches can be updated or reverted without stacking edits.
- **Depth and perspective scale.** Per-object tonal relative depth and a depth-aware scale suggestion between scene points, labelled as estimates rather than measurements.
- **New settings**: `DEFAULT_QUALITY_MODE`, `SEGMENTATION_REFINEMENT`, `INPAINT_AUTO_ROUTE`, `INPAINT_VARIATIONS` and `SHADOW_SYNTHESIS` (documented in `.env.example` and the configuration table).
- **Verified**: backend suite 254 passed; typecheck clean; ESLint on changed frontend files 0 errors; frontend static export, backend bundle and Windows installer rebuilt for this release.
- The Windows installer is in [`electron/dist-v1.15.0/`](electron/dist-v1.15.0/). The web app badge targets v1.15.0; the live Pages site reports the previous version until these changes are pushed.

### 1.14.0 — Sand3D engine, 3D export formats and live scene rendering
- **Sand3D program layer.** The 3D panel now includes a **Sand3D Program** editor with three built-in examples (Desk Lamp, Mounting Bracket, Turntable Assembly) and a Run button. Source is checked by a static policy before anything executes — both in the TypeScript compiler (`sand3dProgram.ts`) and the backend (`sand3d_policy.py`, `POST /api/smart3d/validate-program`) — rejecting `eval`, `os`, `open`, file writes, I/O, dynamic attribute access and sandbox-escape patterns with readable errors. Valid programs compile to editable runtime parts with `sculptRuntime` metadata. This is a pure-JS compiler for short parts scripts, not Blender/`bpy`: `bmesh` booleans and physics simulation are out of scope and labelled as such.
- **Materials, procedural textures and kinematic joints.** 34 calibrated material presets (brushed steel, oak, ceramic, glass, chrome, fabric…) with bounded RGB channels plus clearcoat and sheen controls; 8 seeded procedural patterns (`perlin`, `ridged`, cells, strands, creases, bubbles, stripes, waves) baked into cached tileable textures; and `sand3d`-style joints (`revolute`, `continuous`, `prismatic`, `free`, with `follows` + `ratio` and float-dust snapping) driven by pose sliders.
- **Export any 3D Smart Layer** as binary `.glb`, `.obj`, `.stl` or a structural `trace.json` report, with bounded material colours, a neutral fallback material and joint metadata.
- **Live scene rendering.** Interactive orbit, lighting, explode and pose drags lease the built scene across frames and draw through a zero-copy live canvas cache instead of rebuilding geometry every tick; after a short idle timeout (or on any final/hi-res render) the leased GPU graph is disposed so geometries and textures return to baseline.
- **Backend view prep.** `POST /api/smart3d/prepare-view` produces white-background, factor-32-resized (≤ 512×512) PNG views for the Dust view contract.
- **Tailwind v4 token syntax.** UI components migrated to the `bg-(--token)` shorthand; same design tokens, no intended visual change.
- **Verified**: typecheck clean; Sand3D engine tests 14/14 (policy, materials, patterns, joints, example programs); silhouette tests 15/15; validator 10/10; backend Sand3D/Dust tests 13/13; frontend static export, backend bundle and Windows installer rebuilt for this release.
- The Windows installer is in [`electron/dist-v1.14.0/`](electron/dist-v1.14.0/). The web app badge targets v1.14.0; the live Pages site reports the previous version until these changes are pushed.

### 1.13.0 — Edit History panel and 3D lighting controls
- **Edit History panel.** Undo/redo now records a labelled, timestamped state for every edit by diffing the document before and after it ("Added Shape", "Moved 2 layers", "Edited text", "Adjusted 3D layer"…). A new History button in the tool rail (and the "Open Edit History" command) opens a Photoshop-style list where clicking any earlier state undoes back to it, later edits discard the redo trail, and Clear history drops the trail.
- **Cool fill and back rim lights for 3D Smart Layers.** Alongside the key and ambient light, 3D layers now expose independent fill (cool) and rim (back) intensities in Lighting, persisted per layer with sensible defaults for older documents.
- The Windows installer is in [`electron/dist-v1.13.0/`](electron/dist-v1.13.0/).

### 1.12.0 — Depth-aware 3D Smart Layers from arbitrary objects
- **Cutout conversion now accepts extra evidence.** In Properties → Geometry evidence you can apply the app's existing **local depth estimate** or supply a **side-view cutout**. Both are sampled into the layer's diffable spec, so an object keeps its relief after reload with no mesh file and no upload.
- **Richer geometry, same controls.** The rim is now a variable-depth side wall instead of a uniform slab, and depth drives a shared linear bump texture on the front face. Orbit, relight, explode, pick, recolour and tiled 2×/4× export work unchanged.
- **Honest by design.** The depth endpoint is a tonal estimate, not a measurement; side-view alignment is manual; hidden surfaces and interior holes are still not reconstructed. The inspector labels which evidence is present and raises rim confidence without claiming a 3D scan. Findings are in the [research dossier](docs/smart3d-img2threejs-2.5.0-research-2026-12-17/README.md#6-depth-aware-25d-conversion-v120).
- **Verified**: typecheck clean; silhouette/evidence pure tests 15/15; validator 10/10; conversion E2E extended for the new controls; 3D smoke suite still passes.
- The Windows installer is in [`electron/dist-v1.12.0/`](electron/dist-v1.12.0/). The web app badge targets v1.12.0; the live Pages site still reports the previous version until pushed.

### 1.11.1 — Any object cutout can become a 3D Smart Layer
- **"Make 3D" works on arbitrary objects, not just the two built-in models.** Select an extracted object or cutout and use **Convert object to 3D** in the action bar (or the command palette). The app traces the object's own alpha silhouette, samples its real colour, and builds an editable three-part model (front / rim / back) at the same canvas position. The original cutout is kept but hidden.
- **The same 3D controls now work for those objects** — orbit, key light and shadow, coaxial explode, click-to-select parts, recolour, and tiled 2×/4× PNG export. The front face projects the original crop as a texture; the rim and back use sampled colours.
- **Honest by design.** This is a **2.5D silhouette proxy**, not a photo reconstruction: hidden sides are an extrusion of the visible outline, interior holes are not cut, and the Properties panel says so. Evidence and upstream limits are documented in the [research dossier](docs/smart3d-img2threejs-2.5.0-research-2026-12-17/README.md#5-extending-3d-smart-layers-to-arbitrary-objects-follow-up-research).
- **Verified end to end**: importing a cutout project → converting → inspecting provenance passed 8/8 browser checks; pure contour tests 10/10 (they caught and fixed two Moore-tracing bugs); existing 3D smoke 11/11 and governance tests 10/10 still pass.
- The Windows installer is in [`electron/dist-v1.11.1/`](electron/dist-v1.11.1/). The web app badge targets v1.11.1 and deploys on push; the live Pages site still reports the previous version until then.

### 1.11.0 — 3D Smart Layers upgraded to the real img2threejs contract
- **Verified the upstream spec instead of trusting it.** The supplied integration research was checked claim-by-claim against the actual img2threejs v2.5.0 emitter. Several central claims were wrong: emitted factories take `options`, not `(spec, options)`; `sculptRuntime` also carries `meshes` and `destructionGroups`; there are eight build passes, not seven; and the proposed import allowlist would have rejected every genuine factory. The corrected findings and their source evidence are in [`docs/smart3d-img2threejs-2.5.0-research-2026-12-17/`](docs/smart3d-img2threejs-2.5.0-research-2026-12-17/README.md).
- **Contract-correct runtime and governance.** New contract adapter accepts both factory shapes, the registry fails loud on duplicate model ids, and the factory validator now permits real emitted imports (`three/examples/jsm/*`, `document.createElement('canvas')`) while keeping eval/network/storage bans behind an explicit reference-texture opt-in.
- **Better 3D rendering and editing.** Stepped hollow lathe rims, real `Shape.holes` cutouts and `InstancedMesh` repeaters; socket-driven coaxial explode that cannot interpenetrate; an adjustable key light and ground shadow catcher; canvas click-to-select for named parts with a non-destructive outline; tiled 2×/4× PNG export; and GPU telemetry in the inspector.
- **Provenance is honest.** Catalog models are labelled as hand-authored demo geometry, confidence is derived from numeric evidence rather than asserted, and upstream's unknowns are shown. The agent-driven upstream pipeline is **not** bundled.
- **Leak fixed during verification.** Per-render shadow maps were accumulating GPU resources; disposal now releases them. Browser smoke: 9/9 checks with VRAM stable at 1 geometry / 1 texture across renders. Governance tests 10/10; backend API tests 26 passed.
- The Windows installer is in [`electron/dist-v1.11.0/`](electron/dist-v1.11.0/). The web app badge targets v1.11.0 and deploys when these changes are pushed; until then the live Pages site still reports the previous version.

### 1.10.2 — Unflatten never discards post-stage edits; hosted split marked unverified
- **Unflatten Apply no longer silently loses work done while a preview is open.** Apply used to replace every text layer with the layers computed when the preview was staged, so a text layer created or edited after staging was discarded with no warning and no undo path. Apply now compares a fingerprint of the fields it would overwrite (texts, objects, layer order, plate URLs and plate revision) against the staged snapshot and **refuses with HTTP 409** — "Your project changed since this preview was created… Nothing was changed. Create a new preview." — instead of overwriting newer edits. The guard runs inside the project lock, covers both text and design modes, and falls back to the stage timestamp for previews written before this change.
- **Hosted whole-design split is marked as quality-unverified.** Its output has never been measured on held-out designs. The dialog, the API capabilities note and this README now say so explicitly; the safety steps around it (consent, cost estimate, preview before Apply, malformed-output rejection) are unchanged and remain tested.
- **Correct engine provenance.** Local text Unflatten now reports the engine that actually ran — `local_onnx_text` ("Local text (PP-OCRv4 ONNX + LaMa)") by default — and reports `local_paddle_text` only when PaddleOCR was used.
- Regression coverage: 3 new tests in `backend/tests/test_unflatten.py` (11 total). Negative control: removing the guard makes 2 of the 3 fail.
- The Windows installer in [`electron/dist-v1.10.2/`](electron/dist-v1.10.2/) was rebuilt from the updated frontend and backend bundles.

### 1.10.1 — Grab Text keeps moved layers and untouched neighbours
- **Moved text layers stay where you put them.** Every Grab Text (and any other AI job) now pushes the editor's current document to the backend before the job starts, so the returned project carries the positions, edits and deletions you already made instead of snapping earlier grabbed layers back to where they were first read. Edits made while a job is still running are merged over the job result, so a layer moved mid-job keeps its new place too.
- **No more smudges on unselected text.** Grab Text layer masks are now built from the line's actual glyph ink instead of its full detection rectangle, and the inpainting radius is clamped to the line's own box plus a 2 px halo that is kept off neighbouring ink. On tightly spaced lines (about 9 px between glyph ink) grabbing one line leaves the adjacent line and attribution pixel-identical in the clean plate; the grabbed line itself is still fully erased. Backend PP-OCR boxes that spanned two lines are trimmed to the dominant ink band, so the layer lands on the right line with the right font size.
- Regression coverage: `backend/tests/test_grab_text_isolation.py` (both client-OCR and backend-OCR paths, additive grabs, saved-move survival) plus a browser end-to-end grab → drag layer → grab next line check.
- The Windows installer in [`electron/dist-v1.10.1/`](electron/dist-v1.10.1/) was rebuilt from the updated frontend and backend bundles.
- The web version was redeployed at <https://manjayofficial01-ui.github.io/Ai_Magic_Grab/>. Outdated screenshots were replaced with fresh viewport-only captures of v1.10.1 (no browser chrome and no old local-font panel); regenerate them with `scripts/capture-current-shots.mjs`.

### 1.10.0 — Verified Grab Text OCR and hardened engine
- **Grab Text OCR is verified end to end.** Dragging a text-grab box reads the words with the local Tesseract engine (no upload) and creates editable text layers with the recognised text, fill colour and font match. A box over one line grabs only that line — text outside the box never leaks in.
- **Fixed Grab Text doing "Text region 2" placeholders:** the desktop Content-Security-Policy blocked Tesseract's `blob:` worker, so local OCR silently failed and the request fell back to a backend whose default `OCR_PROVIDER=opencv` only produced placeholder labels. The worker now loads same-origin (`workerBlobURL: false`), the CSP allows `worker-src 'self' blob:` and `'wasm-unsafe-eval'`, and the backend defaults to a new bundled **PP-OCRv4 ONNX engine** (`OCR_PROVIDER=onnx`) that reads real words, colours and font sizes offline. The `opencv` placeholder provider is now refused for scoped Grab Text instead of emitting fake layers.
- **Local OCR robustness:** the Tesseract pass now runs at native scale on a grayscale, sharpened, contrast-stretched crop (upscaling blurred screenshots only magnified the blur), inverts light-on-dark cards, filters low-confidence noise words, scores several scale/PSM passes and keeps the best read, with a 30 s watchdog and a serialized worker queue. When the local English pass is unsure (for example on Chinese text) or cannot start, the box is handed to the backend, whose PP-OCRv4 engine runs both the English and Chinese recognizers on every line and keeps the better reading (`你好，世界！` reads with 0.998 confidence).
- **Text layers land on the words:** layer `y` accounts for Konva's vertically centred line box, and font size is estimated per glyph class (ascender/descender, x-height, CJK) from the ink box, so grabbed layers sit on the original line at the right size and colour.
- **Engine hardening ported from the AiPDF Editor Area Direct tool:** OCR asset URLs now resolve against the document base, so the web build under the GitHub Pages subpath finds the bundled engine; the WASM worker creation retries once on a transient load failure; and a missing language pack is reported with a clear message instead of an opaque worker network error.
- **Fixed a 500 on every page load:** `public/icon.png` conflicted with the Next.js metadata icon (`app/icon.png`); the duplicate file is removed and the app icon still serves as before.
- The Windows installer in [`electron/dist-v1.10.0/`](electron/dist-v1.10.0/) was rebuilt from the updated frontend and backend bundles.

### 1.9.1 — Grab text box and Grab Object quality
- **Grab text** no longer reads the whole image. It now starts a box tool: drag a box around the words, and only text inside the box is grabbed. Click the **Grab text** button in the top bar or the tool in the left rail.
- **Local Tesseract OCR for Grab Text:** the app bundles the Tesseract engine from AiPDF Editor (worker, WASM core and English language pack under `frontend/public/ocr/`). The boxed words are read on your machine, with no upload, and become editable text layers. The text shows in the text box of the inspector.
- **Local font import** now lives inside the font menu in the inspector. Pick **＋ Import font file…** from the list. A trash button removes the active local font.
- **Grab Object quality fixes:**
  - Click grab now works on gradient backgrounds. The object finder fits a smooth background plane to the image border.
  - The grow step now runs GrabCut inside a padded box around the seed, so a small click can grow to the whole object.
  - The cutout matte estimates the background on a small copy, so large objects stay solid instead of turning semi-transparent.
  - Edge colour unmixing runs at full resolution. Solid interior pixels keep the original sharp pixels.
- The Windows installer in [`electron/dist-v1.9.1/`](electron/dist-v1.9.1/) was rebuilt from the updated frontend and backend bundles.

### 1.9.0 — Unflatten release
- New **Unflatten** action in the canvas header. It turns a flat image into editable layers through a proof sheet: preview first, then Apply as one undo step.
- **Text to layers (local):** PaddleOCR reads the words, makes editable text layers, keeps an original-pixel backup for each line, and rebuilds the background. No upload and no cost.
- **Whole design split (hosted, opt-in):** Seedream 5.5 layer decomposition (WaveSpeedAI, `WAVESPEED_API_KEY`) and Qwen-Image-Layered (fal.ai, `FAL_KEY`). Each image needs a consent tick, shows its estimated cost first, and is blocked while `OFFLINE_ENGINE=true`. **Quality not yet verified** — its output has not been measured on held-out designs.
- Staged previews expire after 30 minutes (`UNFLATTEN_STAGE_TTL_SECONDS`) and never change the project until Apply. A recomposite check warns on drift and rejects a result that does not match the source.
- The Windows installer in [`electron/dist-v1.9.0/`](electron/dist-v1.9.0/) was rebuilt from the updated frontend and backend bundles.

### 1.8.4 — Ctrl-scaled text frames
- Hold **Ctrl / Cmd** while dragging a text-box handle: font size (and pixel letter spacing) scale with the frame. Without the modifier, resizing still changes only the box.
- Works in the desktop installer and the web version — both load the same `frontend/out` export. Discoverable from **Help & Shortcuts** and the font-size control hint.

### 2026-12-14 — Reliability, history and migration
- Binary assets now live once in a content-addressed IndexedDB store (`asset://` refs); undo history is byte-bounded (64 MB) instead of multiplying full-resolution data URLs, and export/canvas paths resolve the new refs.
- Saved projects are **archived, never silently deleted**. Recent projects supports open, download, archive/restore and explicit two-click delete.
- Extraction jobs have a persisted registry, one-hour TTL and `410 Gone` responses; the editor tells the user to re-run instead of polling a lost handle.
- Saved AI provider keys are encrypted at rest with a machine-local salt (`.gitignore` excludes the salt); the at-rest regression test now asserts ciphertext plus decryptability.
- **Extraction history** records typed AI steps (tool, params, masks as stored assets, result IDs and minimal removed-layer data). The Layers panel opens a timeline to restore a step baseline or replay with edited parameters.
- Web AI bridge contract is published at `GET /api/bridge/manifest`, documented in Preferences and above. Batch dialog adds a no-account cutout migration path.
- The Windows installer in [`electron/dist-v1.8.4/`](electron/dist-v1.8.4/) was rebuilt from the updated frontend and backend bundles.
- Released in commit `fe2ccdf`; GitHub Pages run `49274098456` deployed successfully, and the live bundle was verified to contain the new history, bridge and cutout-migration UI.

### 2026-12-14 — Web import / drop fix and backend diagnostics
- "Import image" and drag & drop now work on the hosted web version without a backend, by building the backend-equivalent project document in the browser.
- Runtime config skips the blocked public-HTTPS → loopback probe; `?api=` still switches AI tools to a reachable backend.
- Preferences diagnostics no longer shows a bare `Failed to fetch`: browser-local mode is explained, and a **Backend API URL → Connect** control probes and activates a backend in-session. The AI Assistant gives the same guidance instead of a network error.

### 2026-12-13 — New Anna App and WebApp editions
- **Anna App 1.0.0** is the latest application version: Anna-native AI, schema-4 bundle, app-scoped storage and six listing screenshots.
- **Web version** now serves the exact Electron frontend static export on GitHub Pages, with runtime backend-URL config and GitHub Pages CORS support; `webapp/` is a legacy prototype.

### 1.8.3 — Panel, text, error, colour and merge fixes
- Side panels show an always-present scrollbar; Properties shows both Align to selection and Align to canvas.
- Resizing a text frame no longer scales the glyphs in the preview.
- Job error banners auto-dismiss after six seconds and have a close button.
- Color Wheel Apply has a Photoshop-style Fill/Stroke swap toggle.
- Merging shape layers rasterizes them into one editable layer.

### 1.8.2 — Modeless Color Wheel
- The canvas stays live while the plugin is open; selection and return are preserved.
- Last colour, harmony mode and vision setting persist locally across reopen and reload.
- Escape closes the plugin only when focus is inside it.

### 1.8.1 — Color Wheel window and align icons
- The plugin is two wheel-columns wide (520 px) with Harmony under the H/S/L sliders.
- The window is draggable via its header grip; double-click re-centres it.
- All six align icons use one lucide family, matching the Position tool.

### 1.8.0 — Color Wheel plugin
- Retina wheel, keyboard support, H/S/L sliders, hex entry, native picker, screen eyedropper.
- Ten harmony modes; HEX/RGB/HSL/OKLCH/Display P3/CMYK/CSS-name chips; WCAG grades and CVD simulation.
- Tints & shades, 30-colour history, saved palettes, and CSS/P3/SCSS/Tailwind/JSON export.
- Apply to selection writes fill, tint or ink.

### 1.6.1 — Floating selection toolbar
- The selection confirmation bar has a 28 × 28 px drag handle, is clamped to the canvas, re-docks on double-click and starts docked.

### 1.6.0 — LaMa inpainting release
- Big-LaMa is the default engine for auto grab, grab text, erase and background reconstruction, on device and offline.
- An engine picker lists LaMa, FLUX Erase, FLUX.1 Fill and OpenCV Telea; a missing model falls back to Telea instead of failing.
- Downloads land as `.part` and are SHA-verified before replacing the model file.

### 1.5.2 — Tool rail release
- Three tool groups: Capture, Main (with a Shape family flyout and Lasso tools) and standalone Line.
- Style copy samples colour, stroke, geometry and opacity from one layer to another.

### 1.5.1 — Command bar release
- Icon-only top command bar with hover labels, ordered by usage; distinct Guides and Zoom menus.
- One home for each extraction action; legible micro-type.

### 1.5.0 — Security, export-parity and correctness release
- Asset endpoint no longer serves credential files; desktop CORS wildcard removed; stdio MCP opt-in; provider base URLs validated; oversized images rejected before decode.
- Layered PSD keeps on-screen order; text export matches canvas wrap/baseline/tracking; blend modes survive SVG and PSD.
- Undo, concurrent jobs, Escape handling and error boundaries fixed; accessibility contrast and target sizes corrected.

### 1.4.1 — Configuration integrity release
- Transparency-grid toggle works and persists; ESLint restored; config bounds validated; detector thresholds tested.

### 1.4.0 — Minimal workspace release
- Simplified start screen, single compact tool rail, three primary actions, quiet properties panel, one light theme.

### 1.1.0 — Floating workspace release
- Floating extraction/editing toolbars, dockable/floatable Layers panel, compact icon mode, dimension controls, standard shortcuts, persistent layout.

### 1.0.0 — Production release
- Deterministic production OpenCV engine (no fabricated objects or invented OCR text).
- 13+ AI providers, smart context, MCP support, Canva-style editor, whole-object selection.

### Earlier milestones
- **0.9.2** — Rebrand to Ai Magic Grab, Photoshop-style movable tool palette, rulers & draggable guides.
- **0.9.1** — Bug-hunter patch: dialog key guards, SVG escaping, blend parity, Electron traversal fix; configuration-first verification.
- **0.9.0** — Pre-flight traffic light, print guides, non-destructive compositing, WebP export.
- **0.7.0** — Version and build date in the title bar.
- **0.6.0** — Perspective-aware surface text via a Coons patch.
- **0.5.0** — Object hotspots and scoped edits.
- **0.4.1 / 0.4.0** — Local fonts; object recolor, hard-mask lock, editable SVG, PNG 2×, depth preview, batch extraction.

---

## License

MIT License

Copyright (c) 2026 Manjay Dongol

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
