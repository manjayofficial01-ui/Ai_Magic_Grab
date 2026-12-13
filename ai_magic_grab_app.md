You are a senior full-stack and computer-vision engineer. Build a production-ready web application called "LayerCraft" that lets users upload any flat image (PNG, JPG, WebP) and automatically or interactively extract objects and text into editable layers while inpainting the background—similar to Canva Magic Grab and Grab Text.

### Core Capabilities Required
1. **Interactive & Auto Object Extraction:**
   - Users can click or drag a box on any object (or click "Auto-Detect All Objects") to generate a pixel-accurate mask via SAM 2.
   - Extract each object as a transparent RGBA PNG placed at its exact original (x, y, width, height) coordinates on the canvas.
2. **Text Recognition & Editable Text Layers:**
   - Run OCR (PaddleOCR) to extract text strings, bounding polygons, rotation angles, estimated font sizes, and sampled foreground text colors.
   - Convert every detected text region into a live, editable canvas text layer.
3. **Font Matching:**
   - Crop each detected text region and query a pluggable FontMatcher service (implement WhatFontIs API 2.2 and/or Mixfont API adapter, plus a graceful fallback mapper to Google Fonts).
   - Dynamically load the matched webfont via the browser FontFace API / Google Fonts stylesheet and apply it to the editable text node.
4. **Background Reconstruction (Inpainting):**
   - Dilate extracted object and text masks by a configurable pixel radius (default 10px) to capture shadows and edge halos.
   - Inpaint the masked holes into a clean-plate background layer using a pluggable Inpainter service (support Replicate/Fal FLUX.1 Fill API for high quality and local LaMa for fast/low-cost mode).
5. **Interactive Layer Editor & Export:**
   - Interactive HTML5 canvas using React + Konva.js (react-konva) with drag, resize, rotate, double-click inline text editing, font family/size/color controls, layer stack reordering, hide/show toggles, and undo/redo history.
   - Export options: flattened PNG/JPG and layered PSD (via `ag-psd`).

### Architecture & Tech Stack
- **Frontend:** Next.js (App Router, TypeScript), Tailwind CSS, `react-konva`, Zustand for canvas/layer state and undo-redo stacks, `ag-psd` for PSD export.
- **Backend:** Python FastAPI microservice with clean service abstractions:
  - `SegmentationService` (SAM 2 via Replicate/HuggingFace Inference or local PyTorch)
  - `OCRService` (PaddleOCR + OpenCV color/font-size estimator)
  - `FontMatchService` (WhatFontIs API 2.2 adapter + Google Fonts resolver)
  - `InpaintingService` (FLUX.1 Fill API + LaMa fallback + OpenCV mask dilation)
- **Storage:** Local temp storage with clean S3/R2 storage interface for uploaded assets, masks, cutouts, and clean plates.

### Strict Engineering Requirements
- Define strict Pydantic schemas (backend) and TypeScript interfaces (frontend) for `ProjectDocument`, `BackgroundLayer`, `ObjectLayer`, and `TextLayer`.
- Include a "Mock / Local Dev Mode" toggle via environment variable (`USE_MOCK_AI=true`) that returns deterministic test masks, OCR boxes, and OpenCV Telea inpainting so the entire UI and API pipeline can be run and tested locally without paid API keys or a GPU.
- Never block the main event loop during inference; use background tasks or async job polling with clear progress states (`segmenting` -> `ocr` -> `matching_fonts` -> `inpainting` -> `ready`).
- Validate image size/format (max 15MB, max 4096px) and handle coordinate scaling cleanly between original image resolution and responsive canvas viewport zoom/pan.

### Delivery Plan (Execute Phase by Phase)
1. **Phase 1:** Output the repository folder structure, shared JSON schema contract between FastAPI and Next.js, and `.env.example`.
2. **Phase 2:** Implement the complete FastAPI backend including OpenCV mask dilation, color/size sampling, `USE_MOCK_AI` OpenCV fallback, and real API adapters for SAM 2, PaddleOCR, WhatFontIs, and FLUX.1 Fill.
3. **Phase 3:** Implement the Next.js + `react-konva` editor UI with upload, click-to-grab object selection, "Grab All Text" button, layer panel, typography inspector, undo/redo, and PNG/PSD export.
4. **Phase 4:** Provide `docker-compose.yml`, setup commands, and a smoke-test script verifying the full pipeline end-to-end.

Start with Phase 1 now, and write clean, complete, runnable code with zero placeholders or TODO stubs.