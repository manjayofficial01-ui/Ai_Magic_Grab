# LayerCraft v0.7.0 — Competitive Gap Analysis Report

**Date:** 2026-12-09 · **Method:** `app-competitive-gap-analysis-manjay` v2.0.0 (7 fixed pillars `20/15/15/10/15/15/10`; two separate scales: pillar scorecard `1–5`, gap-register maturity `0–4`).  
**Coverage:** `33%` (`7/21` scored cells backed by `verified` / `measured` / `observed` evidence; LayerCraft own-app cells `7/7 = 100%` directly measured/verified; Canva and Adobe Photoshop cells `0/14` direct — `14/14` `documented only`).  
**Cross-Product Weighted Totals:** **Withheld for rivals** (per rule: coverage `< 50%` and rivals not directly operated). LayerCraft own-app verified weighted score: **3.15 / 5.0**.

---

## 1. Executive Summary

**Threat Level: High for consumer quick-edits (Canva Magic Grab / Grab Text); Moderate-High for pro compositing (Adobe Photoshop / Firefly).**  
LayerCraft `v0.7.0` (`build 2026.12.09`) has closed the major v0.3–v0.4 feature parity gaps—shipping Object Recolor (`v0.4.0`), Hard-Mask Lock (`v0.4.0`), Editable SVG (`v0.4.0`), PNG 2× (`v0.4.0`), Depth Estimate (`v0.4.0`), Batch Extraction (`v0.4.0`), Local Fonts (`v0.4.1`), Object Hotspots + Scoped Edits (`v0.5.0`), and Coons-patch Surface Text (`v0.6.0`). All 21 backend tests (`E01`), the 7-step end-to-end HTTP smoke test (`E02`), and live Playwright workflows (`E04`) pass with zero console or network errors.

However, live Playwright instrumentation (`E04`, `E08`) exposed **three release-gating defects** and several structural gaps that separate LayerCraft from a `4.0+` production workspace:

| Metric / Verdict | Result | Evidence |
| :--- | :--- | :--- |
| **LayerCraft v0.7.0 Own-App Weighted Score** | **3.15 / 5.0** (`100%` own-app cells verified/measured) | `E01`–`E10` |
| **Canva & Adobe Photoshop Totals** | **Withheld** (`documented only`, `33%` cross-app coverage) | `E11`–`E18` |
| **Readiness Gate Verdict** | **Conditional** (Desktop `≥1024 px`) / **Not Ready** (Web WCAG 2.2 AA reflow) | `E04`, `E05`, `E08` |

### Top 3 Upgrade Priorities
1. **Lane A Release Gates (Ship before v0.8.0):** Fix **WCAG 2.2 1.4.10 Reflow** failure at `320 CSS px` (`E04`, `E08`), add toggle/remap for single-key shortcuts (`WCAG 2.1.4`, `E05`), eliminate **Editor mount CLS (`0.4186` Poor)** (`E04`), and preserve active layer selection across `Undo`/`Redo` (`E04`, `E06`).
2. **LayerPanel & Multi-Project Ergonomics (Quick Wins + Table Stakes):** Fix severe layer-name truncation (`N..`, `O...` in `E03`) caused by 5 inline action buttons, and replace single-key `localStorage` (`5 MB` cap) with `.layercraft.json` export/import + IndexedDB multi-project recents (`E05`).
3. **Settings Panel, Command Palette (`Cmd/Ctrl+K`), & Keyboard Canvas Nudging:** Add an in-app Preferences drawer (`E05`, `E10`), `Cmd/Ctrl+K` command discovery, `<main>`/`<h1>` landmarks (`E04`), and arrow-key/numeric X/Y layer positioning (`E05`).

### Strengths to Protect (Lane A)
- **Zero-key deterministic offline pipeline** (`USE_MOCK_AI=true`, `1.52 s` sample extract, `17.67 s` on 4096×4096 stress test) (`E01`, `E02`, `E04`).
- **Unified PSD + Editable SVG export** with embedded local IndexedDB fonts—neither Canva (no `.psd`) nor modern Photoshop (removed direct `Export As > SVG`) matches both natively (`E07`, `E17`, `E18`).
- **Additive, click-scoped `Grab Text Here`** and **cast-shadow preservation** (`E01`, `E05`).
- **Pole-of-inaccessibility Object Hotspots + live Coons-patch Surface Text** (`E03`, `E06`).

---

## 2. Scope & Methods

- **Decision & Horizon:** Prioritize the **v0.8.0** upgrade roadmap (next 1–2 release cycles) and establish release validation gates for LayerCraft Web + Electron Desktop.
- **Baseline:** **LayerCraft `v0.7.0`** (`build 2026.12.09`, `d:\000000 Lab\Ai_Magic_Grab`), Next.js `15.3.2` + React `19.1.0` + `react-konva` `19.2.7` + Electron `main.js` + FastAPI backend (`USE_MOCK_AI=true`, OpenCV Telea inpainting, local mock SAM/OCR).
- **Target Segment:** Designers, marketers, and creators (novice quick-edit users and power users needing layered PSD/SVG handoff).
- **Unit of Comparison:** End-to-end software application capability for decomposing flat raster images into editable object/text layers, editing them in-place, and exporting reusable assets.
- **Rival Set & Classification:**
  1. **Canva Magic Grab / Grab Text (`Primary Direct Substitute`):** Same "flat image to editable object/text layers" job for creators/marketers; Pro-gated (`~$18/mo`), `documented only` (`E11`, `E13`, `E15`, `E17`).
  2. **Adobe Photoshop / Firefly (`Aspirational Reference & Pro Direct Substitute`):** Desktop + Web (`~$22.99/mo` single-app), industry benchmark for selections, Harmonize, Generative Fill, and UXP extensibility; `documented only` (`E12`, `E14`, `E16`, `E18`).
  3. **Status Quo:** Manual polygon/pen-tool masking and clone stamping in traditional editors.
- **5 Matched Core Tasks:**
  1. *First value (TTFV):* Load an image and extract objects + clean-plate background.
  2. *Core text job:* Grab/edit text in-place with font matching or curved surface wrapping.
  3. *Power-user precision:* Multi-object selection, scoped hotspot edits, hard-mask lock, or batch extraction.
  4. *Failure recovery:* Undo/redo, destructive-action guards, mask dilation/re-inpaint.
  5. *Migration & export:* Export layered PSD, editable SVG, or high-resolution PNG.
- **Methods per Question:**
  - *Own-app functionality, ergonomics, settings, and exports:* Source audit + `pytest` (`E01`) + `smoke_test.py` (`E02`) + live Playwright walkthrough (`E04`) + TypeScript check (`E01`).
  - *Own-app accessibility & lab performance:* Live Playwright DOM/target-size/reflow/landmark/tab-order probes + PerformanceObserver CWV (`FCP`, `LCP`, `CLS`) + `4096×4096` stress test (`E04`, `E08`).
  - *Rival capabilities, pricing, limits, and sentiment:* Official Canva/Adobe documentation, 2025–2026 release notes, and public review theme mining (`E11`–`E18`, all `documented only`).
  - *Field performance:* CrUX API probe (`E19`) — returned `403 PERMISSION_DENIED` without an API key for rivals and `N/A` for local `localhost:3000`.
- **Exclusions & Access Boundaries:** No paid Canva Pro or Adobe Creative Cloud accounts were logged into or bypassed (`02` access boundaries). No real cloud AI keys (Replicate/Fal/HuggingFace) were executed. Competitive human usability testing was not run (noted in §10).
- **Prior-Version Benchmark:** Compared against LayerCraft `v0.3` (`2.90/5` in `gap-analysis-2026-12-09-nano-banana-3.md`) and `2026-12-08` UI/UX baseline (`docs/ui-ux-deep-research-layercraft.md`).

---

## 3. Evidence Log

**Run Context (Own-App Live Captures):** Windows 11 · `http://localhost:3000` (Next.js `15.3.2`) + `http://127.0.0.1:8000` (`FastAPI`, `USE_MOCK_AI=true`, `sam2Provider=mock`, `ocrProvider=mock`, `inpaintProvider=telea`, `storageBackend=local`) · Chromium headless (Playwright `1.62.1`) at `1440×900`, `1024×768`, and `320×720` · `2026-12-09` · Synthetic sample poster (`960×640`) + `4096×4096` stress PNG.  
**Freshness:** All evidence captured or verified `2026-12-09` (age `0 days`, within `≤90 days` fast-moving ceiling). Recheck date for all rows: **`2027-03-09`**.

| Evidence ID | Product / Build | Plan / Role / Region | Date | Workflow / Step | Source Type | Artifact or Official URL | Observation | Reproduction Conditions | Status | Confidence | Contradictions |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **E01** | LayerCraft `v0.7.0` | Local Dev / `USE_MOCK_AI=true` | 2026-12-09 | Backend API + Typecheck | Automated test suite | `backend/tests/test_api.py`, `tsc --noEmit` | `21/21` pytest passed in `13.29 s` (grab, stroke, eraser, scoped text, shadow, hard mask, depth, tint, batch, hotspots, surface text, local Grounding DINO math); `tsc --noEmit` exit `0` | Windows 11, Python `3.12.14`, Node `v25.8.1` | `measured` | `high` | None |
| **E02** | LayerCraft `v0.7.0` | Local Dev / `USE_MOCK_AI=true` | 2026-12-09 | 7-step E2E pipeline | Smoke test script | `scripts/smoke_test.py --spawn` | Passed all 7 steps: health `v0.7.0`, `800×560` upload, click grab, box grab, Grab All Text (`2` layers, `Syne`), 12px re-inpaint, downloadable cutout + clean plate | Spawned backend on `127.0.0.1:8019`, synthetic poster | `measured` | `high` | None |
| **E03** | LayerCraft `v0.7.0` | Local Web / `1440×900` | 2026-12-09 | Sample Extract All + Hotspots + Surface Text | Live screenshot capture | `evidence/2026-12-09_layercraft_editor_extract-all_1.png`, `evidence/2026-12-09_layercraft_hotspots_surface-text_1.png` | Sample extracted `6` layers + clean plate; LayerPanel titles truncated (`N..`, `S...`, `O...`) due to 5 row icons; Hotspots placed `2` interior pins; Surface Text placed `YOUR TEXT` with Coons warp handles & Inspector controls | `localhost:3000`, Chromium `1440×900`, `localStorage` cleared | `verified` | `high` | None |
| **E04** | LayerCraft `v0.7.0` | Local Web / Desktop + `320px` | 2026-12-09 | Live Playwright perf, tasks, stress, a11y | Instrumented browser run | `scratch/audit_results.json` (Playwright `1.62.1`) | Landing `FCP 288ms`, `LCP 976ms`, `CLS 0`; Editor transition **`CLS 0.4186`**; TTFV (`Sample` + `Extract All`) `2,568ms`; `4096×4096` stress upload `593ms` + extract `17,672ms`; `0` console/network errors; `0` small targets `<24px`; `0` unnamed controls; `main: 0`, `h1: 0` in editor; `redoWorked: false` for Inspector restore; SVG export `706,520 B` with `<text>`, `<image>`, `<desc>` | Headless Chromium, `1440×900`, `1024×768`, `320×720` | `measured` | `high` | `scrollWidth` reported `320` only because `overflow: hidden` clipped panels |
| **E05** | LayerCraft `v0.7.0` | Frontend Source | 2026-12-09 | Toolbar, Store, Shortcuts, Confirmations | Source audit | `frontend/src/components/{TopToolbar,EditorShell,InspectorPanel,LayerPanel,UploadDropzone,BatchDialog,HotspotDock}.tsx` | `11` tools in ARIA toolbar; `11` global single-char shortcuts (`V,G,B,W,L,P,A,O,T,E,H`) with no disable/remap; no Settings panel; no `Cmd/Ctrl+K`; no Help/`?`; read-only layer X/Y in Inspector; single `localStorage` key `layercraft.project.v1`; `New` + `Grab All` + `Extract All` have confirm dialogs | Static inspection of `frontend/src/` | `verified` | `high` | None |
| **E06** | LayerCraft `v0.7.0` | Store & CV Services | 2026-12-09 | Undo/Redo & Surface/Hotspots math | Source audit | `frontend/src/store/editorStore.ts`, `backend/app/services/{hotspots,surface}.py` | `MAX_HISTORY=40`; `undo()`/`redo()` prune `selectedLayerIds` via `pruneSelection`, losing selection of newly added layers on `undo` -> `redo`; hotspots use `cv2.distanceTransform` pole of inaccessibility + `6%` spacing; surface text fits `cv2.minAreaRect` + contour circularity heuristic | Static inspection of store & backend services | `verified` | `high` | None |
| **E07** | LayerCraft `v0.7.0` | Export Engine | 2026-12-09 | PNG / JPG / PSD / SVG / PNG 2× | Source audit | `frontend/src/lib/export.ts` | `ag-psd` exports full-canvas raster object/warp layers + `text` descriptors for flat text; SVG embeds uploaded local fonts via `@font-face` data URLs + live `<text>` for flat text + PNG `<image>` for objects/warped text; PNG 2× scales canvas `2×` | Static inspection + verified SVG download in `E04` | `verified` | `high` | None |
| **E08** | LayerCraft `v0.7.0` | Local Web / `320×720` | 2026-12-09 | WCAG 2.2 1.4.10 Reflow check | Live screenshot capture | `evidence/2026-12-09_layercraft_landing_reflow-320_1.png`, `evidence/2026-12-09_layercraft_editor_reflow-320_1.png` | Landing clips H1 header and bottom feature cards (`h-screen` + `overflow: hidden`); Editor sidebars (`256px + 304px = 560px`) crush canvas to `0px` and clip right Inspector & TopToolbar buttons off-screen | Chromium `320×720` CSS px | `verified` | `high` | None |
| **E09** | LayerCraft `v0.7.0` | Desktop & CSS & API | 2026-12-09 | Electron shell, CSS tokens, Routes | Source audit | `electron/main.js`, `frontend/src/app/globals.css`, `backend/app/api/routes.py`, `docs/schema-contract.json` | Electron `minWidth: 1024`, `minHeight: 700`, spawns backend & static frontend with `taskkill` cleanup; `globals.css` enforces `:focus-visible`, `prefers-reduced-motion`, `4.5:1+` text contrast tokens, `overflow: hidden`; `19` FastAPI `/api/*` routes | Static inspection | `verified` | `high` | None |
| **E10** | LayerCraft `v0.7.0` | Backend Configuration | 2026-12-09 | Provider & Quota Limits | Source audit | `backend/app/config.py`, `backend/pyproject.toml` | `15 MB` upload cap, `4096 px` max dim, `default_dilation_radius=10`; providers (`sam2`, `groundingdino`, `paddleocr`, `whatfontis/mixfont`, `lama/flux_fill`, `s3`) configured via `.env` only — no in-app UI settings | Static inspection | `verified` | `high` | None |
| **E11** | Canva Magic Studio | Free vs Pro / Global | 2026-12-09 | Magic Grab, Grab Text, Pricing | Official docs + web search | `canva.com` (via search grounding, captured `2026-12-09`) | Magic Grab & Grab Text Pro-gated (`~$18/mo` Pro, `$25/user/mo` Business); fair-use policy; cross-platform (web/desktop/mobile); excludes Canva Docs & raw video; straight/horizontal text recommended for Grab Text | Search synthesis across official & pricing sources | `documented only` | `medium` | Exact fair-use cap undocumented |
| **E12** | Adobe Photoshop | Single-App / Creative Cloud | 2026-12-09 | Firefly Fill, Remove Tool, Harmonize, Pricing | Official docs + web search | `adobe.com`, `photoshopessentials.com` (captured `2026-12-09`) | Single-app `~$22.99/mo`; Photography `~$19.99/mo`; Gen Fill 2K; Remove Tool 3; **Harmonize** (auto lighting/shadow/color match); **Dynamic Text (Beta)**; **Selection Brush**; **Generative Upscale** (Firefly + Topaz Gigapixel/Bloom); credit metered (`25` credits on base single-app) | Search synthesis across official Adobe docs | `documented only` | `medium` | Credit pools vary by plan & model |
| **E13** | Canva Magic Grab / Grab Text | Users (Reddit/G2/Trustpilot) | 2026-12-09 | User pain-point mining | Community reviews (lead) | `reddit.com/r/canva`, `trustpilot.com`, `canva.com` (captured `2026-12-09`) | Recurring themes: blurry/distorted background fill patches; misses fine hair/complex edges; Grab Text loses bold/italic/custom styling & struggles on curved/angled text; Pro paywall frustration; frequent UI layout shifts | Web search across community threads (heuristic sample) | `documented only` | `low` | Anecdotal review themes; uncorroborated by live test |
| **E14** | Adobe Photoshop / Web | Users (Reddit/Trustpilot) | 2026-12-09 | User pain-point mining | Community reviews (lead) | `reddit.com/r/photoshop`, `trustpilot.com`, `adobe.com` (captured `2026-12-09`) | Recurring themes: credit/token exhaustion backlash; aggressive content moderation false positives; `5–7 s` server latency on tiny Firefly micro-edits; Photoshop on the Web stripped-down vs desktop & sluggish; heavy desktop RAM/crashes | Web search across community threads (heuristic sample) | `documented only` | `low` | Anecdotal review themes |
| **E15** | Canva Platform | Apps SDK & Accessibility | 2026-12-09 | Accessibility, Settings, Connect API | Official dev & help docs | `canva.com`, `canva.dev` (captured `2026-12-09`) | User `Settings > Accessibility` (contrast, auto-play, message duration, screen reader); built-in contrast/alt-text/reading-order checkers; `Cmd/Ctrl+K` links & single-key shortcuts; Apps SDK iframe plugins + Connect REST API | Official documentation search | `documented only` | `medium` | None |
| **E16** | Adobe Photoshop + Affinity/Canva | Ecosystem & Shortcuts | 2026-12-09 | UXP, Firefly Services, MCP, Shortcuts | Official docs + web search | `adobe.com`, `canva.com` (captured `2026-12-09`) | Photoshop: UXP plugins, Firefly Services v2 API, customizable shortcuts (`Alt+Shift+Ctrl+K`), Spectrum a11y (known Windows WebView focus trap). Canva/Affinity: Affinity studio integration supports PSD/AI/PDF/SVG + local MCP AI connector | Official docs + technical reports | `documented only` | `medium` | Affinity features separate from Canva web |
| **E17** | Canva Export & Batch | Pro / Teams | 2026-12-09 | SVG, PSD, Bulk Create limits | Official docs + guides | `canva.com` (captured `2026-12-09`) | **No native `.psd` export** (PDF/PPTX workaround); SVG export Pro-gated (complex filters may rasterize); Bulk Create Pro-gated, capped at `300 rows` × `150 columns` per CSV/XLSX batch | Official docs + workflow guides | `documented only` | `medium` | Affinity opens/saves PSD separately |
| **E18** | Adobe Photoshop Export & Batch | Desktop | 2026-12-09 | SVG, PSD, Batch Actions, Local AI | Official docs + guides | `adobe.com`, `creativepro.com` (captured `2026-12-09`) | Native `.psd`; **direct `Export As > SVG` phased out** (workaround: layer right-click `Copy SVG` or UXP scripts; cannot record native SVG export in Actions); Actions/Image Processor batch unlimited; Select Subject runs locally on GPU/NPU | Official docs + practitioner guides | `documented only` | `medium` | None |
| **E19** | Standards & Field Telemetry | Web / Global | 2026-12-09 | Live Horizon Check + CrUX API probe | Standards & live HTTP probe | `w3.org/TR/WCAG22`, `w3.org/TR/wcag-3.0`, `web.dev`, `chromeuxreport.googleapis.com` | WCAG 2.2 Recommendation (`2024-12-12`); WCAG 3.0 Working Draft (`2026-09-10`, not a conformance target); CWV p75 (`LCP ≤ 2500ms`, `INP ≤ 200ms`, `CLS ≤ 0.1`); CrUX API returned `403 PERMISSION_DENIED` without API key | Direct Node `fetch` probe + web search | `verified` / `unknown` | `high` | Field data `unknown` without CrUX API key |

---

## 4. Weighted 7-Pillar Scorecard

**Pillar Scale (1–5):** `5` Benchmark · `4` Strong · `3` Parity · `2` Friction-heavy · `1` Missing or broken · `N/A` Unverified.  
**`⚠️` Marker:** Rival cells carry `⚠️` (`documented only` ceilings inferred from docs/reviews, never directly operated). **Gap Delta** = LayerCraft − Best Documented Rival (negative = LayerCraft trails).

| Pillar | Weight | LayerCraft v0.7.0 | Canva (Doc) | Adobe Photoshop (Doc) | Gap Delta | Primary Evidence |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| Core Functional Parity | 20% | 4/5 | ⚠️ 4/5 | ⚠️ 5/5 | ⚠️ -1 | `E01`, `E02`, `E05`, `E07`, `E09` vs `E11`, `E12`, `E17`, `E18` |
| Cutting-Edge & Differentiators | 15% | 4/5 | ⚠️ 4/5 | ⚠️ 5/5 | ⚠️ -1 | `E01`, `E03`, `E06` vs `E12`, `E14`, `E16` |
| Tools, Toolbars & Ergonomics | 15% | 3/5 | ⚠️ 4/5 | ⚠️ 5/5 | ⚠️ -2 | `E03`, `E04`, `E05`, `E06` vs `E15`, `E16`, `E18` |
| Settings & Configuration | 10% | 2/5 | ⚠️ 3/5 | ⚠️ 5/5 | ⚠️ -3 | `E05`, `E10` vs `E15`, `E16` |
| UI/UX, Onboarding & Accessibility | 15% | 3/5 | ⚠️ 4/5 | ⚠️ 4/5 | ⚠️ -1 | `E04`, `E05`, `E08`, `E09` vs `E15`, `E16` |
| Performance & Reliability | 15% | 3/5 | ⚠️ 4/5 | ⚠️ 4/5 | ⚠️ -1 | `E01`, `E02`, `E04`, `E19` vs `E13`, `E14` |
| Ecosystem & Extensibility | 10% | 2/5 | ⚠️ 5/5 | ⚠️ 4/5 | ⚠️ -3 | `E09`, `E10` vs `E15`, `E16` |
| **Weighted Total** | **100%** | **3.15/5** | **withheld** | **withheld** | | |

**Coverage: 33% — Cross-product totals withheld; Provisional comparison (`7/21` cells `verified`/`measured`; LayerCraft own-app `7/7 = 100%` verified/measured, rival totals withheld because rivals were `documented only`).**  
**Readiness Gate Verdict:** **Conditional** for Desktop (`≥1024 px`) · **Not Ready** for Web WCAG 2.2 AA release (failed `1.4.10 Reflow` at `320 px`, `2.1.4` shortcut control, and Editor transition `CLS 0.4186`).

---

## 5. Side-by-Side Deep Comparison

### 5.1 Feature Taxonomy & Surface Comparison

| Surface / Sub-Capability | LayerCraft v0.7.0 (`verified` / `measured`) | Canva Magic Grab / Grab Text (`documented only`) | Adobe Photoshop / Firefly (`documented only`) |
| :--- | :--- | :--- | :--- |
| **Object Selection** | 7 modes: Click (hover preview), Multi-point +/−, Box, Brush, Free Lasso, Polygon, AI Text Prompt (`Grounding DINO`), Auto-Detect (`max 6`), Hotspots (`GA`, local) (`E05`, `E06`) | Click, drag-box, brush, Foreground mode, multi-select (`GA`, Pro tier `$18/mo`, `E11`) | Hover object preview, Selection Brush, Object Selection, on-device Select Subject, Shift/Alt (`GA`, `$22.99/mo`, `E12`, `E18`) |
| **Text Extraction & Warp** | Grab All Text, additive `Grab Text Here`, OCR + Font Match, Local Font Upload (IndexedDB), Coons-patch Surface Text (`v0.6.0`, `GA`, `E03`, `E06`) | Grab Text converts flat raster text to editable boxes; struggles on curved/angled text & styling (`GA`, Pro, `E11`, `E13`) | Dynamic Text (`Beta`, curved/arched/bowed paths); no raster-to-editable-text OCR equivalent (`E12`) |
| **Post-Extract & Generative Edits** | Object Recolor tint, Cast-shadow preservation, Erase Object, Scoped Hotspot Edit, Dilation `0–64 px`, Telea/LaMa/FLUX.1 Fill (`GA`, `E05`, `E10`) | Magic Eraser, Magic Edit, background remover (`GA`, Pro, `E11`) | Remove Tool 3, Generative Fill (2K), **Harmonize** (auto lighting/shadow/color blend) (`GA`, credit-metered, `E12`) |
| **Upscaling & Depth** | PNG 2× bilinear (`"No new detail"`), local tonal Depth & Normal estimate preview (`GA`, `E05`, `E09`) | Basic export scaling (`documented only`, `E11`) | **Generative Upscale** 2×/4× via Firefly + Topaz Gigapixel/Bloom (`GA`, credit-heavy, `E12`) |
| **Exports** | PNG, JPG, PNG 2×, **Layered PSD** (with type descriptors), **Editable SVG** (live flat `<text>` + embedded local fonts; objects raster) (`E07`) | PNG, JPG, PDF, PPTX, SVG (Pro-gated); **no native `.psd` export** (`E17`) | Native **PSD**, PNG, JPG, TIFF, PDF; **direct `Export As > SVG` phased out** (`Copy SVG` workaround, `E18`) |
| **Batch Processing** | Up to `20` images or folder; unattended per-file progress; failed file does not halt batch (`GA`, `E05`, `E09`) | Bulk Create CSV/XLSX up to `300 rows` × `150 cols` (Pro-gated, `E17`) | Unlimited folder/action batch (`File > Automate > Batch` & `Image Processor`, `E18`) |
| **Toolbar & Ergonomics** | 11-tool ARIA toolbar, `40`-step undo/redo (`redo` drops layer selection, `E06`), 5-button layer rows truncate labels (`E03`), no `Cmd+K` (`E05`) | Contextual floating bar, `Cmd/Ctrl+K` quick actions (`E15`) | Customizable shortcuts (`Alt+Shift+Ctrl+K`), contextual bar, precision X/Y/W/H, arrow-key nudge (`E16`) |
| **Settings & Persistence** | Per-project Inspector knobs + `.env`-only AI keys (`E10`); **no UI Preferences panel**; single `5 MB` `localStorage` project (`E05`) | Account/Accessibility settings (`E15`), cloud autosave & version history (`E11`) | Full Preferences UI, workspace presets, local + Creative Cloud sync (`E16`) |
| **Accessibility (WCAG 2.2 AA)** | `0` unnamed controls, `0` targets `<24px`, `:focus-visible`, modal traps; **FAIL** `1.4.10 Reflow` at `320px` & `2.1.4` shortcuts; `main: 0` (`E04`, `E08`) | WCAG 2.1/2.2 alignment, Accessibility Settings, contrast/reading-order checkers (`E15`) | Spectrum a11y + shortcut editor; known Windows UXP WebView focus-trap bug (`E16`) |
| **Ecosystem & API** | 19 internal FastAPI routes + `schema-contract.json`; **no public API/SDK, plugins, webhooks, or MCP** (`E09`) | Apps Marketplace + Apps SDK + Connect API + Affinity MCP connector (`E15`, `E16`) | UXP Plugins + Adobe Exchange + Firefly Services v2 enterprise API (`E16`) |

### 5.2 Performance Telemetry (Field vs. Lab Kept Strictly Separate)

| Metric | LayerCraft v0.7.0 — **Field** | LayerCraft v0.7.0 — **Lab** (`E04`) | Canva — **Field** | Canva — **Lab** | Photoshop Web — **Field** | Photoshop — **Lab** | Target (`S4` / `04`) |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: | :---: |
| **LCP (p75 / lab)** | `unknown` (local origin, no CrUX) | **`976 ms`** (Landing `1440×900`, `measured`) | `unknown` (`403` CrUX no key, `E19`) | `unknown` | `unknown` (`403` CrUX no key, `E19`) | `unknown` | `≤ 2500 ms` |
| **FCP** | `unknown` | **`288 ms`** (Landing `1440×900`, `measured`) | `unknown` | `unknown` | `unknown` | `unknown` | — |
| **INP / Responsiveness** | `unknown` | `unknown` (no INP trace run; DOM load `290 ms`) | `unknown` | `unknown` | `unknown` | `unknown` | `≤ 200 ms` |
| **CLS** | `unknown` | **`0`** (Landing) / **`0.4186`** (Editor transition, **Poor**, `measured`) | `unknown` | `unknown` | `unknown` | `unknown` | `≤ 0.10` |
| **Task / 10× Stress Latency** | N/A | `1,516 ms` (`960×640` Extract All); **`17,672 ms`** (`4096×4096` 16× stress, `0` errors, `measured`) | N/A | `unknown` | N/A | `5–7 s` Firefly micro-edit (`documented only`, `E14`) | `< 10 s` interactive |

---

## 6. Gap Register & Strengths Register

**Gap Register Maturity Scale (0–4):** `0` Verified absent · `1` Workaround exists · `2` Partial or materially constrained · `3` Meets target · `4` Exceeds target.  
Targets are set from **user outcomes**, not best-rival ceilings. Gap = `max(0, Target − Own)` when both are known. **Recheck Date:** `2027-03-09` for all rows.

### 6.1 Gap Register

| ID | User / Job | Target | Own Baseline | Rival Observations (`doc only`) | Gap | Gap Type | Severity | Affected Segment | Options | Decision | Owner | Dependencies | Success Metric | Rollout / Rollback | Evidence IDs |
| :--- | :--- | :---: | :--- | :--- | :---: | :--- | :---: | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **G01** | Use editor & landing cleanly at 320 CSS px / 400% zoom | 3 | 1: clips H1/cards on landing & squishes canvas to 0 px in editor | Canva responsive web/mobile (`E11`) | 2 | accessibility barrier | **P1** | Web, mobile, low-vision zoom users | Allow vertical scroll; responsive drawer panels `<1024 px` | **Fix (Lane A Gate)** | Frontend Lead | `globals.css`, `EditorShell.tsx` | `0` clipped controls & horizontal overflow at `320×720` | Feature CSS media query; revert CSS commit | `E04`, `E08`, `E09` |
| **G02** | Disable or remap single-key shortcuts (`V,G,B...`) | 3 | 1: hardcoded global key listener, no toggle | Photoshop `Alt+Shift+Ctrl+K` (`E16`); Canva settings (`E15`) | 2 | accessibility barrier | **P1** | Speech-input & keyboard users | Add shortcut toggle + custom bindings in Preferences | **Fix (Lane A Gate)** | Frontend Lead | Settings store + `EditorShell.tsx` | Shortcut toggle persists; `0` unintended fires when off | Store flag default-on; toggle off if regression | `E05` |
| **G03** | Smooth editor mount without layout jump (CWV CLS) | 3 | 1: `CLS 0.4186` (>0.25 Poor) on Dropzone→Editor switch | Web target `≤ 0.10` (`E19`) | 2 | performance / reliability | **P1** | All web users | Reserve canvas skeleton height; stabilize `StatusBanner` slot | **Fix (Lane A Gate)** | Frontend Lead | `EditorShell.tsx`, `CanvasStage` dynamic import | Lab `CLS ≤ 0.10` across upload→editor transition | Measure via Playwright script pre-merge | `E04` |
| **G04** | Preserve active layer selection on Undo → Redo | 3 | 2: state restores, `selectedLayerId` lost (`redoWorked: false`) | Standard editor history (`E16`) | 1 | workflow friction | **P1** | All editor users | Store `selectedLayerIds` snapshot in `past`/`future` stack | **Fix (Lane A Gate)** | Frontend Lead | `editorStore.ts` | Redo restores layer AND Inspector selection (`100%`) | Unit test on `editorStore`; revert store patch | `E04`, `E06` |
| **G05** | Read layer names & manage stack without truncation | 3 | 2: 5 row icons truncate names to `N..` at `1440 px` | Photoshop clean rows + right-click/hover actions | 1 | workflow friction | **P2** | All editor users | Show lock/eye always; reveal ↑/↓/🗑 on hover/focus or menu; widen panel `272 px` | **Match** | UI/UX + Frontend | `LayerPanel.tsx` | ≥16 chars visible per layer name at `1280 px` | CSS/component change; A/B screenshot check | `E03`, `E05` |
| **G06** | Save, reopen & switch between multiple projects safely | 3 | 1: single `5 MB` `localStorage` key overwritten on `New` | Canva cloud history (`E11`); PS local `.psd` (`E18`) | 2 | performance / reliability | **P1** | Repeat & multi-asset users | Export/import `.layercraft.json` + IndexedDB multi-project gallery | **Match** | Frontend + Backend | `localStorage` → IndexedDB + file schema | Save/load `≥10` projects without `5 MB` quota failure | Keep `localStorage` read migration fallback | `E05`, `E09` |
| **G07** | Discover & run tools via `Cmd/Ctrl+K` & Help (`?`) | 3 | 0: absent; no command search or shortcut modal | Canva `Cmd/Ctrl+K` (`E15`); PS search (`E16`) | 3 | workflow friction | **P2** | Novice & keyboard power users | Add `Cmd/Ctrl+K` palette + `?` shortcut modal + `<main>`/`<h1>` | **Match** | Frontend Lead | `TopToolbar.tsx`, `EditorShell.tsx` | Any tool/export reachable in ≤2 keystrokes | Additive dialog; zero impact on canvas path | `E04`, `E05` |
| **G08** | Configure app preferences & AI provider keys in-app | 3 | 1: `.env`-only backend keys; no UI Preferences panel | Canva Accessibility settings (`E15`); PS Preferences (`E16`) | 2 | configuration limitation | **P2** | Self-hosted & pro users | Preferences modal (shortcuts, grid, export preset, provider status) | **Match** | Full-Stack Lead | `config.py` health/settings route | Change & persist ≥5 settings without editing `.env` | Gate provider write behind local-only check | `E05`, `E10` |
| **G09** | Position & resize layers by keyboard / exact numeric X/Y | 3 | 1: canvas drag works; Inspector X/Y/W/H read-only; no arrow nudge | Photoshop numeric transform + arrow nudge (`E16`) | 2 | accessibility barrier | **P2** | Keyboard-only & precision layout users | Editable X/Y/W/H inputs + `Arrow`/`Shift+Arrow` 1/10 px nudge | **Match** | Frontend Lead | `InspectorPanel.tsx`, `EditorShell.tsx` | Full layer placement achievable without pointer (`2.1.1`/`2.5.7`) | Disable nudge while editing text (`editingTextId`) | `E05`, `E09` |
| **G10** | Export extracted objects as true scalable vector paths | 2 | 1: SVG embeds objects as raster PNGs (`data-raster="true"`) | Canva Pro vector SVG (`E17`); PS `Copy SVG` (`E18`) | 1 | strategic opportunity | **P3** | Brand/icon/print designers | Optional `vtracer` / Potrace path tracing toggle in SVG export | **Differentiate** | Backend + Export | `export.ts` + Python vectorizer | Valid `<path>` SVG toggle for high-contrast cutouts | Opt-in checkbox in Export; keep PNG fallback | `E07`, `E09` |
| **G11** | Generative object replacement & scene lighting Harmonize | 2 | 0: local pipeline strictly non-generative | Photoshop Harmonize + Gen Fill 2K (`E12`) | 2 | strategic opportunity | **P3** | Compositors & marketers | Optional cloud FLUX Fill prompt + lighting/color match pass | **Investigate** | AI/Backend Lead | Paid FLUX/Replicate key | Pass blind pairwise lighting match on 10 composites | Feature-flagged opt-in cloud mode | `E06`, `E12` |
| **G12** | Matting-grade hair/fur cutouts & detail-adding 2×/4× upscale | 3 | 2: 2-band OpenCV feather + bilinear PNG 2× (`no new detail`) | Photoshop Gen Upscale + Topaz (`E12`); BiRefNet (`E12`) | 1 | strategic opportunity | **P2** | Portrait/ecommerce editors | Local ONNX `BiRefNet`/RMBG option + optional ESRGAN/Topaz upscale | **Differentiate** | AI/Backend Lead | ONNX runtime (`backend`) | Cutout IoU + edge quality gain on hair benchmark | Provider enum option; keep Telea/SAM default | `E05`, `E12` |
| **G13** | Public API docs, webhooks, or MCP/agent automation bridge | 2 | 1: 19 internal routes + `schema-contract.json`; no SDK/MCP | Canva Connect API & Affinity MCP (`E15`, `E16`); PS UXP (`E16`) | 1 | strategic opportunity | **P3** | Technical creators & pipelines | Publish OpenAPI SDK guide + local MCP tool wrapper | **Differentiate** | Backend Lead | `routes.py`, `docs/schema-contract.json` | 3-step headless extract runnable from CLI/MCP | Standalone `mcp/` or CLI adapter; low risk | `E09`, `E10` |

### 6.2 Strengths Register (Protect in Lane A)

| S-ID | Capability | Our Evidence | Why It Wins | Regression Test That Must Stay Green | Owner |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **S01** | Zero-key deterministic `USE_MOCK_AI` full pipeline | `E01`, `E02`, `E04` | Instant offline extraction (`1.52 s`), zero credit burn or paywall | `pytest` (`21/21`) + `scripts/smoke_test.py --spawn` | Backend Lead |
| **S02** | Unified Layered PSD + Editable SVG + Local Font embedding | `E04`, `E07` | Canva lacks `.psd`; Photoshop dropped native `Export As > SVG` | Playwright SVG `<text>`/`<desc>` check + PSD export test | Export Lead |
| **S03** | Additive, click-scoped `Grab Text Here` + cast-shadow carry | `E01`, `E05` | Preserves existing text layers & natural ground shadows | `test_grab_text_scoped_to_click_is_additive`, `test_grab_object_attaches_soft_shadow` | CV Lead |
| **S04** | Pole-of-inaccessibility Object Hotspots + Coons Surface Text | `E03`, `E06` | Concave-safe pin placement + live curved mesh warp on objects | `test_hotspot_scan_pins_and_scoped_edit`, `test_surface_text_fits_warp_to_hotspot` | CV + Frontend |
| **S05** | Non-destructive confirm guards + Hard-Mask Lock + honest estimates | `E01`, `E05` | Protects work on `New`/`Extract All`; explicit black-pixel mask protection | `test_grab_object_honours_hard_mask_lock` | Frontend + QA |

---

## 7. Patterns to Adopt & Competitor Anti-Patterns to Avoid

### Patterns to Adopt (3)
1. **Contextual Quick Actions & `Cmd/Ctrl+K` Search (Canva & Photoshop, `E15`, `E16`):** Instead of packing 11 tools into the header and 5 permanently visible icons onto every 256 px layer row (`E03`), surface secondary row actions on hover/focus and expose every tool/export via `Cmd/Ctrl+K`.
2. **Dedicated Accessibility & Shortcut Preferences Panel (Canva `Settings > Accessibility` & Photoshop `Edit > Keyboard Shortcuts`, `E15`, `E16`):** Centralizing shortcut disabling/remapping (`WCAG 2.1.4`), contrast/motion toggles, and provider health in one dialog solves multiple P1/P2 gaps simultaneously.
3. **Local-Accelerated Matting & Scene Lighting Harmonization (Photoshop `Select Subject` on-device & `Harmonize`, `E12`, `E18`):** Pair local ONNX matting (`BiRefNet`-class) with optional color/shadow harmonization so repositioned cutouts blend naturally without mandatory cloud credits.

### Competitor Anti-Patterns to Avoid (3)
1. **Punitive Credit Metering on Routine Edits (Adobe Photoshop Generative Credits, `E12`, `E14`):** Metering or throttling simple localized cleanups (`25` credits on single-app base plan, `5–7 s` server waits) frustrates working designers. Keep LayerCraft's local extraction, masking, and Telea/LaMa inpainting 100% unmetered.
2. **Format Lock-In & Silent Removal of Core Exports (Canva omitting `.psd` `E17`; Photoshop phasing out `Export As > SVG` `E18`):** Forcing users into third-party converters breaks handoff trust. Protect LayerCraft's single-menu PNG / JPG / PSD / SVG / 2× export pipeline (`S02`).
3. **Opaque Background Smudging & Forced Cloud-Only Lock-In (Canva Magic Grab / Grab Text complaints `E13`):** Community reviews repeatedly cite blurry patches and loss of font styling with no knob to adjust mask expansion or fallback engines. Keep LayerCraft's explicit `dilationRadius`, `Hard-Mask Lock`, font candidates, and honest `"estimate, not measured"` labels (`E05`, `E09`).

---

## 8. Cutting-Edge Radar (Last 6 Months & Horizon Leads)

*Note: External items below are `documented only` horizon leads (last 6 months through `2026-12-09`), not verified product capabilities.*

- **Scene-Aware Compositing (`Harmonize` / Project Perfect Blend, Adobe Photoshop 2025–2026, `E12`):** Automatically adapts subject lighting, shadows, and color cast to a new background—sets the new expectation beyond raw cutout alpha.
- **Hybrid Partner Upscaling (Photoshop `Generative Upscale` with Firefly + Topaz Gigapixel/Bloom, `E12`):** Signals that bilinear `2×` upscaling (`LayerCraft PNG 2×`) is now strictly a stopgap; users expect detail-restoring 2×/4× exports.
- **Native AI Agent / MCP Connectors (Canva-Affinity MCP Connector, `E16`):** Local Model Context Protocol bridges allow external AI assistants to inspect and script open document layers—directly aligned with LayerCraft's existing `schema-contract.json` (`E09`).
- **On-Device Neural Matting & Local Vision Models (`E12`, `E18`):** Photoshop moving `Select Subject` onto local NPUs/GPUs validates LayerCraft's local ONNX strategy (`Grounding DINO` local adapter already unit-tested in `E01`).
- **WCAG 3.0 Working Draft (`2026-09-10`, `E19`):** Introduces Core vs. Supplemental requirements and extends scope to desktop/web tools; remains a Working Draft—meet **WCAG 2.2 AA** (`2024-12-12`) today.

---

## 9. Prioritized Roadmap (Release Gates → Kano + RICE)

### 9.1 Lane A — Release Gates (Bypass RICE Entirely)
*Confirmed accessibility obligations, CWV reliability defects, core workflow bugs, and strength-preservation checks ship first regardless of reach. Decision authority: Engineering + Product Lead.*

| Gate ID | Item | Why It Bypasses RICE | Acceptance Criteria (`Baseline → Target · Fixture · Verification · Owner · Rollback`) |
| :--- | :--- | :--- | :--- |
| **GATE-01** | **Preserve Verified Strengths (`S01`–`S05`)** | Regression gate for any v0.8.0 UI/store refactor | `21/21` pytest + `smoke_test.py --spawn` + PSD/SVG download checks pass after every PR; **Owner:** QA/Backend Lead; **Rollback:** revert PR if any `S01`–`S05` check fails |
| **GATE-02** | **Fix WCAG 2.2 `1.4.10` Reflow (`320 px`) & `2.1.4` Single-Key Shortcuts (`G01`, `G02`)** | Accessibility obligation for web release | **Baseline:** Landing/Editor clip at `320×720`; 11 single-key shortcuts always active → **Target:** `0` clipped controls/overflow at `320×720`; toggle in header/settings disables single-key shortcuts (`V..H`); **Fixture:** Playwright `320×720` + keyboard probe; **Owner:** Frontend Lead; **Rollback:** feature-toggle responsive drawer CSS |
| **GATE-03** | **Fix Editor Mount `CLS` & Undo/Redo Selection Restore (`G03`, `G04`)** | CWV Poor (`0.4186 > 0.25`) + core undo/redo workflow defect | **Baseline:** `CLS 0.4186`, `redoWorked: false` for Inspector restore → **Target:** Lab `CLS ≤ 0.10` on sample upload→editor mount; `Ctrl+Z` then `Ctrl+Shift+Z` restores both layer AND `selectedLayerId`; **Fixture:** Playwright vitals + undo/redo script; **Owner:** Frontend Lead; **Rollback:** revert store/layout commit |

### 9.2 Lane B — Conscious Non-Goals (Kano `Indifferent` / `Reverse`)

| Item | Kano Class | Anti-Feature-Envy Reason |
| :--- | :---: | :--- |
| **Real-Time Multi-User Canvas Collaboration** | `Indifferent` | Target segment edits owned files locally; CRDT sync adds high infrastructure debt before local multi-project storage (`G06`) exists. |
| **Stock Template Marketplace (Canva-style)** | `Indifferent` | LayerCraft's value is decomposing user-owned flat artwork, not curating social templates. |
| **Mandatory Cloud Credit Metering** | `Reverse` | Directly harms LayerCraft's primary differentiator (`S01`: zero-key, offline, unmetered local studio). |

### 9.3 Lane C — Discretionary Roadmap (Kano + RICE)

*Note: Reach values are `⚠️ estimate` (active user telemetry absent in local build); Confidence uses `1.0` high, `0.8` medium, `0.5` low; Effort is cross-functional person-months (floor `0.5`).*

| Item | Pillar | Kano Class | Reach | Impact | Confidence | Effort | RICE | Bucket | Target Release |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :--- | :--- |
| **LayerPanel Hover Actions + Wider Label Track (`G05`)** | Tools & Ergonomics | `Must-Be` | 900 ⚠️ estimate | 1 | 0.8 | 0.5 | **1440** | Quick Win (1–2 sprints) | v0.8.0 |
| **`.layercraft.json` Archive + IndexedDB Multi-Project Recents (`G06`)** | Performance & Reliability | `Must-Be` | 800 ⚠️ estimate | 2 | 0.8 | 1 | **1280** | Table Stakes (30–60d) | v0.8.0 |
| **`Cmd/Ctrl+K` Command Palette + `?` Help + `<main>`/`<h1>` (`G07`)** | UI/UX & Accessibility | `Performance` | 700 ⚠️ estimate | 1 | 0.8 | 0.5 | **1120** | Quick Win (1–2 sprints) | v0.8.0 |
| **In-App Preferences & Provider Status Modal (`G08`)** | Settings & Config | `Must-Be` | 600 ⚠️ estimate | 2 | 0.8 | 1 | **960** | Table Stakes (30–60d) | v0.8.0 |
| **Keyboard Layer Nudging + Editable X/Y/W/H Inputs (`G09`)** | Tools & Accessibility | `Must-Be` | 500 ⚠️ estimate | 1 | 0.8 | 0.5 | **800** | Table Stakes (30–60d) | v0.8.0 |
| **Optional Vector Path Tracing in SVG Export (`G10`)** | Core Parity | `Attractive` | 400 ⚠️ estimate | 2 | 0.5 | 2 | **200** | Strategic Bet | v0.9.0 |
| **Optional Cloud Generative Replace + Lighting Harmonize (`G11`)** | Cutting-Edge | `Attractive` | 500 ⚠️ estimate | 2 | 0.5 | 3 | **167** | Strategic Bet | v0.9.0 |
| **Local ONNX `BiRefNet` Matting + AI 2×/4× Upscaler (`G12`)** | Cutting-Edge | `Performance` | 450 ⚠️ estimate | 2 | 0.5 | 3 | **150** | Strategic Bet | v0.9.0 |
| **Local MCP Server / CLI + Public OpenAPI Docs (`G13`)** | Ecosystem | `Attractive` | 200 ⚠️ estimate | 2 | 0.5 | 2 | **100** | Strategic Bet | v0.9.0 |

### 9.4 Backlog & Acceptance Criteria (Surviving Lane C Items)

| Upgrade Item | Pillar | Kano Class | Gap Evidence | Bucket | Target Release | Acceptance Criteria (`Baseline → Target · Fixture · Verification · Owner · Rollback`) |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **LayerPanel Hover Actions (`G05`)** | Tools | `Must-Be` | `E03` shows `N..`/`O...` truncation at `1440 px` | Quick Win | v0.8.0 | Baseline: ~3 visible chars → Target: ≥16 chars visible at `1280 px`; focus-within reveals all 5 buttons for keyboard users · Fixture: `sample-poster` 6-layer stack · Method: Playwright DOM bbox + screenshot · Owner: Frontend Lead · Rollback: revert `LayerPanel.tsx` |
| **Multi-Project Archive & Recents (`G06`)** | Reliability | `Must-Be` | `E05` single `5 MB` `localStorage` key | Table Stakes | v0.8.0 | Baseline: 1 project in `localStorage` → Target: save/open 10 projects ≥5 MB each in IndexedDB + valid `.layercraft.json` round-trip with 0 layer loss · Fixture: 10-image project suite · Method: Playwright E2E · Owner: Full-Stack Lead · Rollback: keep `localStorage` reader |
| **`Cmd/Ctrl+K` Palette + Help + Landmarks (`G07`)** | UI/UX | `Performance` | `E04`, `E05` (`main: 0`, no search/help) | Quick Win | v0.8.0 | Baseline: 0 `<main>`, no palette → Target: `1` `<main>`, `1` `<h1>`, `Cmd/Ctrl+K` executes any of 11 tools + 5 exports in ≤2 keystrokes · Fixture: Playwright keyboard audit · Owner: Frontend Lead · Rollback: toggle shortcut handler |
| **Preferences & Provider Modal (`G08`)** | Settings | `Must-Be` | `E05`, `E10` (`.env`-only config) | Table Stakes | v0.8.0 | Baseline: 0 UI settings → Target: change shortcut toggle, default export, dilation default & inspect provider health; persists across reload · Fixture: Playwright reload persistence test · Owner: Full-Stack Lead · Rollback: read-only defaults |
| **Keyboard Canvas Nudge & Numeric X/Y/W/H (`G09`)** | Tools / A11y | `Must-Be` | `E05` (read-only X/Y, no nudge) | Table Stakes | v0.8.0 | Baseline: pointer-only layer move → Target: arrow keys move 1 px (`Shift` 10 px); numeric X/Y/W/H edits update Konva + export · Fixture: Playwright keyboard move + SVG coordinate check · Owner: Frontend Lead · Rollback: guard behind `toolMode === "select"` |
| **Vector SVG Path Option (`G10`)** | Core Parity | `Attractive` | `E07` (`data-raster="true"` objects) | Strategic Bet | v0.9.0 | Baseline: raster-only objects in SVG → Target: opt-in vector trace produces `<path>` elements under `<500 KB` on geometric test logo · Fixture: sample poster shapes · Method: SVG XML check · Owner: Backend Lead · Rollback: default raster toggle off |
| **Generative Harmonize & Replace (`G11`)** | Cutting-Edge | `Attractive` | `E06` vs `E12` (Photoshop Harmonize) | Strategic Bet | v0.9.0 | Baseline: none → Target: blind pairwise test on 10 composites beats raw paste on ≥7/10 lighting checks with explicit credit/cost readout · Fixture: 10-image composite benchmark · Method: blind rubric · Owner: AI Lead · Rollback: feature flag off |
| **Local `BiRefNet` Matting + AI Upscale (`G12`)** | Cutting-Edge | `Performance` | `E05`, `E12` (2-band OpenCV feather) | Strategic Bet | v0.9.0 | Baseline: OpenCV GrabCut mock + bilinear 2× → Target: ≥15% IoU improvement on 10-image hair/transparent dataset, `<10 s` on GPU · Fixture: 10-image matting set · Method: pytest + benchmark · Owner: AI Lead · Rollback: `sam2Provider` fallback |
| **Local MCP Server + OpenAPI SDK (`G13`)** | Ecosystem | `Attractive` | `E09` (no external SDK/MCP) | Strategic Bet | v0.9.0 | Baseline: internal routes only → Target: MCP/CLI extracts layers from a PNG in 1 command matching `schema-contract.json` · Fixture: sample poster · Method: CLI integration test · Owner: Backend Lead · Rollback: separate package |

---

## 10. Limitations & Source Index

### Limitations, Confounds, and Review Disclosure
- **Independent Review:** **No independent second reviewer** verified high-risk accessibility or contractual rows in this single-agent session; treat `G01`–`G04` accessibility findings as primary single-analyst findings until reviewed by a second engineer/accessibility specialist (`02` §Independent review).
- **Rival Observation Boundary:** Canva (`E11`, `E13`, `E15`, `E17`) and Adobe Photoshop (`E12`, `E14`, `E16`, `E18`) were **not operated directly** (paid plans/accounts not bypassed). All rival scores carry `⚠️` (`documented only`), lowering cross-product coverage to **`33%`** and requiring rival totals to be **withheld**.
- **AI Mode Confound:** LayerCraft was measured in `USE_MOCK_AI=true` (`telea` inpainting, mock SAM 2/OCR) (`E01`, `E02`, `E04`). Real cloud/GPU provider quality, latency, and API cost under `sam2_provider=replicate/local` and `inpaint_provider=flux_fill` were **not** benchmarked.
- **Telemetry & Sample Size Confounds:** CrUX field data is `unknown` across all three products (`E19`: `403 PERMISSION_DENIED` without API key for rivals; local origin for LayerCraft). Community review themes (`E13`, `E14`) are qualitative web-search leads, not a formal 20–50-review coded sample (note: `20–50 reviews` is a heuristic, not a standard). No moderated human usability test was run (`01`).
- **Validator Check (`scripts/validate-gap-report.mjs`):** `0 fail · 2 warn · 14 pass` (100% row-citation coverage; all 19 `E`-IDs resolve; 9 RICE calculations recomputed; LayerCraft `3.15/5` recomputed). The 2 warnings (`totals` on columns 4 and 5) are expected because Canva and Photoshop cells carry `⚠️` (`documented only`) and their weighted totals are intentionally withheld per the `< 50%` cross-app direct coverage rule.

### Source Index (All Verified / Captured `2026-12-09`)

| Ref | Source | Captured / Verified | Tier |
| :--- | :--- | :---: | :--- |
| `S1`–`S7` | NN/G Competitive Usability & UX Benchmarks; W3C WCAG 2.2 (12 Dec 2024); Google CWV Thresholds; Intercom RICE; Agent Skills Spec | 2026-12-08 (ref `08`) | `primary` / `practitioner` |
| `S8` | W3C WCAG 3.0 Working Draft (10 Sep 2026) — https://www.w3.org/TR/wcag-3.0/ | 2026-12-09 (`E19`) | `primary` |
| `S9`–`S11` | Chrome CrUX API & PSI API docs — https://developer.chrome.com/docs/crux/guides/crux-api | 2026-12-09 (`E19`) | `primary` |
| `S12`–`S14` | Deque Accessibility Coverage Report (57.38% issues, 16/50 criteria); axe-core 4.14.0 corpus (29/87 criteria); ACM comparison (<40% problem types) | 2026-12-08 (ref `08`) | `study` |
| Canva Docs | Canva Help Center (Magic Grab, Grab Text, Bulk Create limits, Accessibility Settings) & `canva.dev` (Apps SDK, Connect API) | 2026-12-09 (`E11`, `E15`, `E17`) | `primary` (`documented only`) |
| Adobe Docs | Adobe Photoshop Help & Blog (Firefly Fill 2K, Remove Tool, Harmonize, Dynamic Text, Selection Brush, Generative Upscale, UXP, SVG removal) | 2026-12-09 (`E12`, `E16`, `E18`) | `primary` (`documented only`) |
| Community | Reddit (`r/canva`, `r/photoshop`) & Trustpilot user threads on Magic Grab, Grab Text, Generative Credits, Photoshop Web | 2026-12-09 (`E13`, `E14`) | `practitioner` / lead |

---

VERIFIED: LayerCraft v0.7.0 backend (`pytest` 21/21 pass in 13.29 s), `tsc --noEmit` (0 errors), `scripts/smoke_test.py --spawn` (7/7 steps pass), live Playwright walkthrough on `http://localhost:3000` (Sample + Extract All 2,568 ms, Hotspots + Surface Text, Undo/Redo behavior, Export SVG 706,520 B with `<text>`/`<desc>`), lab CWV (`FCP 288 ms`, `LCP 976 ms`, Landing `CLS 0`, Editor transition `CLS 0.4186`), `4096×4096` stress test (upload 593 ms, Extract All 17,672 ms, 0 errors), WCAG 2.2 AA DOM/reflow probes (`1440×900`, `1024×768`, `320×720`), CrUX API no-key probe (`403 PERMISSION_DENIED`), and source audits across `frontend/`, `backend/`, and `electron/`.
ASSUMED: RICE `Reach` figures (`⚠️ estimate` due to zero production user telemetry); rival feature availability and limits based on official documentation and community threads (`documented only`); LayerCraft `USE_MOCK_AI=true` behavior used as local functional baseline.
NOT VERIFIED: Paid Canva Pro and Adobe Photoshop/Firefly builds were not operated directly (no login/paywall bypass); CrUX real-user field data for all three products (requires CrUX API key for rivals; no public origin traffic for local LayerCraft); real cloud SAM 2 / PaddleOCR / FLUX.1 Fill provider latency and accuracy; Electron packaged `.exe` cold-start/RAM profiling; moderated human competitive usability testing; independent second-reviewer audit of high-risk accessibility rows.
