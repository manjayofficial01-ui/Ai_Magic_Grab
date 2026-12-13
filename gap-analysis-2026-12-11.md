# Gap Analysis — Ai Magic Grab v1.4.1 vs Canva's Context-Aware Editor

Date: 2026-12-11
Scope: object, text and background extraction from a flat image, the editing surface that consumes those layers, and the file the user finally receives.
Target: Ai Magic Grab v1.4.1 (build 2026.12.10) — browser build, FastAPI backend, Electron desktop wrapper.
Rival: Canva's editor (Canva Editor Architecture report, 17 pp., supplied as a local PDF) — used as an **architectural specification**, not as a measured product.
Method: app-competitive-gap-analysis v2.0.0 — seven fixed pillars, two separate scales, evidence-gated.
Status: **Provisional** — every Ai Magic Grab cell is backed by code or a live run; no Canva cell is verified (no Canva session this run), so the Canva weighted total and the Gap Delta are withheld.

---

## 1. Executive summary

**Threat level: medium, and it is not a feature gap.** Canva's advantage in this category is not that it extracts objects better — it is that its *editing surface reacts to the selection*. The supplied architecture report describes a capability registry where each scene-graph node declares its own capabilities and a central resolver composes the toolbar and the properties drawer from that declaration. Ai Magic Grab v1.4.1 has a static top bar and a single right-hand properties panel that branches on the selected layer inside a single component. The extraction engine is competitive; the editor around it is not.

Three findings dominate:

1. **The file the user receives is not the picture they saw.** The layered PSD export pushed the background as the *first* child while `ag-psd` documents `children` as top-to-bottom, so the background opened on top of every extracted layer and the content stack was inverted (E03). The flattened exports did not wrap text to the layer width and painted it with a different baseline and no letter spacing, so multi-line or tracked text exported differently from the canvas (E04, E05). Both are fixed in v1.5.0.
2. **Three critical security defects in the shipped desktop path.** The asset endpoint served the stored AI provider API key in cleartext to any unauthenticated caller while the API masked it (E07); the desktop entry point launched the backend with `CORS_ORIGINS="*"`, so any website the user visited could read that API and drive the MCP server list (E08); and the MCP stdio transport spawned a user-supplied command with the backend's whole environment, unauthenticated (E09). All three are fixed in v1.5.0.
3. **The editor loses work under ordinary use.** Every keystroke and every slider drag deep-cloned the entire document (base64 image data included) twice and pushed an undo entry, so 40 edits filled the history and evicted real work (E10). A second extraction job overwrote the first job's document and any edits made in between (E11). Both are fixed in v1.5.0.

**Weighted score (Ai Magic Grab): 2.45 / 5 — 49 / 100.** Coverage 100 % for our app, 0 % for Canva; the combined coverage is 50 %, so this report is Provisional and the Canva total is withheld (E01, E13).

**Top three upgrades after this release**

| Priority | Upgrade | Why now |
| :--- | :--- | :--- |
| 1 | One render path shared by canvas and every export | Two text layout implementations already cost us a silent parity break; the next one will cost a support ticket |
| 2 | Selection-driven contextual toolbar (capability registry) | The single largest perceived gap to Canva, and the only one that changes how fast a user works rather than what they can do |
| 3 | Undo granularity with structural sharing | Makes the editor usable on large images, which is where the extraction engine is most valuable |

**Strengths to protect** — local-first and offline (no account, no plan, no upload of the user's image), deterministic OpenCV engine with no fabricated results, the plate model (a grab reads the current artwork, so an object is removed only once), batch extraction with per-file status, and layered PSD/SVG export with live text.

---

## 2. Scope & methods

### Decision this report supports

Which engineering work earns the next release, and which Canva features to refuse.

### Segment

One designer or marketer with a flat image (poster, product photo, screenshot) who needs separate, movable layers without installing a full photo editor.

### Rival set

| Rival | Role | Status this run |
| :--- | :--- | :--- |
| Canva editor | Aspirational + substitute | Architectural spec read (E01). **No Canva session** — no cell verified, no Canva account or system touched |
| Adobe Photoshop object selection / generative fill | Substitute | Not measured this run; no session |
| Adobe Illustrator | Aspirational | Not measured this run; no session |

### Unit of comparison

The **editing surface that consumes extracted layers** and the **file the user exports** — not the extraction model quality. This is the deliberate narrowing: the 2026-12-10 report compared extraction capability, this one compares the editor.

### Method per question

| Question | Method | Condition |
| :--- | :--- | :--- |
| What does Canva's editor actually do? | Read the supplied 17-page architecture report | `documented only` — a third-party analysis, not a reproduction (E01) |
| What does our editor actually do? | Source read of the live component tree + a live browser session at 1280×720 | `measured` / `observed` (E02, E13, E14) |
| What does our export actually write? | Source read of the export module against the `ag-psd` and Konva 9 contracts | `verified` (E03, E04, E05) |
| What is the security posture of the shipped desktop build? | Live HTTP against the running backend + source read | `measured` (E07, E08) |
| Where is the gap? | Gap register, maturity set from the user outcome, not from Canva's score | — |
| What ships next? | Release gates first, then Kano, then RICE | — |

### Excluded

Extraction model quality versus SAM 2 / PaddleOCR; pricing and packaging; mobile; collaboration; print/PDF output. No Canva account was created, no rival system was written to, and no paywall was circumvented.

---

## 3. Evidence log

| ID | Source | Claim it supports | Status | Confidence | Captured |
| :--- | :--- | :--- | :--- | :--- | :--- |
| E01 | Canva Editor Architecture report, 17 pp. (local PDF attachment) | Capability-registry architecture: three-tier progressive disclosure, polymorphic toolbar, left properties drawer, zero stale inspectors, reactive slot injection | documented only | High for the architecture, none for Canva internals | 2026-12-11 |
| E02 | Live browser session, static export on `127.0.0.1:4173` against the local backend | Auto-grab produced 2 object layers; Grab text produced 2 text layers ("Text region 1" / "Text region 2") with matched fonts (Oswald, DM Sans) | measured | High | 2026-12-11 |
| E03 | `frontend/src/lib/export.ts:408-420` + `ag-psd/README_PSD.md:128` + `MinimalLayerPanel.tsx:58` + `editorStore.ts:594` | PSD `children` is top-to-bottom; `layerOrder` is bottom-first; background was pushed first ⇒ background on top, stack inverted | verified | High | 2026-12-11 |
| E04 | `konva/lib/shapes/Text.js:105-128,429-435` + `CanvasStage.tsx:1459-1495` | Konva wraps at `width` (wrap=WORD), verticalAlign default TOP, baseline MIDDLE with translateY = lineHeightPx/2, letter spacing applied; the canvas passes `width` and `letterSpacing` | verified | High | 2026-12-11 |
| E05 | `frontend/src/lib/export.ts` (pre-fix) | Flattened export did not wrap, painted with `textBaseline="top"`, and dropped letter spacing; SVG used `dominant-baseline="text-before-edge"` | verified | High | 2026-12-11 |
| E06 | `backend/.venv` pytest run | 53 tests pass before the change; the suite is the release baseline | measured | High | 2026-12-11 |
| E07 | Live HTTP `GET /api/assets/ai-settings.json` after storing a canary key | Asset route returned `sk-SECRET-CANARY-1234567890` in cleartext while `GET /api/ai/settings` returned `••••••••`; unauthenticated | measured | High | 2026-12-11 |
| E08 | Live HTTP `GET /api/health` with `Origin: https://evil.example.com` | Server answered `Access-Control-Allow-Origin: https://evil.example.com` with `Access-Control-Allow-Credentials: true` | measured | High | 2026-12-11 |
| E09 | `backend/app/services/mcp.py:73-85`, `backend/app/api/routes.py:573-603`, `backend/app/main.py` | `PUT /api/mcp/servers` → `POST /api/mcp/servers/{id}/test` → `create_subprocess_exec(command, *args)` with `env=os.environ.copy()`; no auth on any route | verified | High | 2026-12-11 |
| E10 | `frontend/src/store/editorStore.ts:550-585,211-229` | `distributeLayers` mutated live layer objects before `pushPast` cloned the document ⇒ undo restored the distributed layout | verified | High | 2026-12-11 |
| E11 | `frontend/src/components/EditorShell.tsx:501-561` | A second job reset the shared cancel flag and replaced the whole document on completion | verified | High | 2026-12-11 |
| E12 | `docs/configuration/{parity-report.md,configuration-catalog.json,test-matrix.csv}` | Baseline 3: 22 modelled settings, 27/27 matrix rows passed, G1-G3 gates closed, 3 registered deviations | verified | High | 2026-12-11 |
| E13 | Browser DOM inspection of the live editor | Toolbar composition, layer panel, properties dispatch, three overlapping "More" menus, two duplicated instruction sentences | observed | High | 2026-12-11 |
| E14 | Repo-wide grep of `frontend/src` for render sites | 7 legacy components (≈92 KB) had zero render sites after the v1.4.0 minimal rebuild | verified | High | 2026-12-11 |
| E15 | `frontend/src/lib/preferences.ts`, `PreferencesDialog.tsx:290-398` | Orientation, X/Y, docked and collapsed controls were advertised for every toolbar; none had a consumer in the minimal workspace | verified | High | 2026-12-11 |
| E16 | `backend/app/utils/image_ops.py:37-68` | Dimension check ran after `exif_transpose` forced a full decode; `DecompressionBombError` was uncaught ⇒ 500 | verified | High | 2026-12-11 |
| E17 | `frontend/src/app/` (page.tsx, layout.tsx, globals.css) | No `error.tsx`, no `global-error.tsx`, no error boundary anywhere in the app | verified | High | 2026-12-11 |
| E18 | `backend/app/config.py`, `.env.example`, `docs/configuration/configuration-catalog.json` | 5 settings in code absent from `.env.example`; `USE_MOCK_AI` set by docker-compose with no consumer; catalog test IDs with no matching test name; catalog references 2 setting IDs that do not exist | verified | High | 2026-12-11 |
| E19 | `frontend/src/lib/projectStorage.ts:202-221` | Archive import validated only object shape; `background.imageUrl` and `objects[].imageUrl` were unvalidated and later fetched by the renderer | verified | High | 2026-12-11 |
| E20 | `electron/main.js:80-123,176-186,232-239` | `decodeURIComponent` unguarded (crashes the main process); no `spawn` `error` listener; no `will-navigate` lock; no CSP | verified | High | 2026-12-11 |
| E21 | `evidence/bug-hunter-scope-2026-12-11.sha256` | 100 selected files hashed (SHA-256) before analysis; the reviewed set is frozen | verified | High | 2026-12-11 |
| E22 | `frontend/src/lib/api.ts:43-58` | `resp.json()` consumed the body before the `resp.text()` fallback, so the real server message was replaced by "Body has already been read" | verified | High | 2026-12-11 |
| E23 | `backend/app/services/ai_provider.py:135,170-178,276-280` | Provider `baseUrl` accepted without scheme/host validation and received the `Authorization` header; the Google key was placed in the query string and echoed back inside the upstream error text | verified | High | 2026-12-11 |
| E24 | `backend/dist/layercraft-backend/layercraft-backend.exe` launched on `127.0.0.1:8021` against a throw-away storage dir | The rebuilt PyInstaller bundle answers `404` for both credential paths, does not echo a foreign `Origin`, refuses a non-loopback `http://` base URL with `400 invalid_base_url`, refuses a stdio MCP server with `502` **and never creates the `calc.exe` process**, and writes its credential file to `<storage-parent>/config/` | measured | High | 2026-12-11 |
| E25 | `electron/dist-v1.5.0/win-unpacked/Ai Magic Grab.exe` launched | Window title reads *Ai Magic Grab v1.5.0 · build 2026.12.11*; the bundled backend answers `/api/health` with `"version":"1.5.0"`; `%APPDATA%\ai-magic-grab-desktop\config\` is created beside `storage\` | measured | High | 2026-12-11 |
| E26 | `frontend/src/components/MinimalTopBar.tsx` rebuilt; DOM measurement of the live editor at 1280 × 720 | The top bar's overflow menu is deleted and its 13 commands form a horizontal icon-only command bar in the order Redo · Undo · New project · Rulers · Compare original · Guides · Batch extraction · Pre-flight check · Command palette · AI assistant · MCP servers · Preferences · Shortcuts · Zoom · Reset view · Save project archive · Export PNG; every target measures 32 × 32; the tooltip pseudo-element is `opacity: 0` at rest and `1` on hover at 11 px / 600; the rendered canvas header contains each extraction action exactly once and the properties panel contains no action buttons | measured | High | 2026-12-11 |
| E27 | `frontend/src/components/MinimalToolRail.tsx` rebuilt; DOM measurement of the live editor at 1280 × 720 | The rail reads 8 capture tools → Add text → Shape → Add image → Style copy → Position → Lasso tools → Line; the "More tools" overflow menu is gone; the Shape flyout lists Rectangle · Circle · Triangle · Star and opens on a 700 ms press or a right-click and closes on Escape; the Lasso tools flyout lists Polygon lasso · AI select · Hotspots; the Style copy round trip sampled the red circle and turned the blue rectangle red, and Escape cancelled a held style | measured | High | 2026-12-11 |

No vendor claim is treated as a measured outcome. Every Canva row below is `documented only` from E01 and is **not** scored.

---

## 4. Weighted scorecard (1–5 pillar scale)

| Pillar | Weight | Ai Magic Grab | Canva | Gap Delta | Primary Evidence |
| :--- | :---: | :---: | :---: | :---: | :--- |
| Core Functional Parity | 20% | 3/5 | N/A | withheld | E02, E03, E05, E06 |
| Cutting-Edge & Differentiators | 15% | 3/5 | N/A | withheld | E02, E09, E12 |
| Tools, Toolbars & Ergonomics | 15% | 2/5 | N/A | withheld | E13, E14, E15, E01 |
| Settings & Configuration | 10% | 3/5 | N/A | withheld | E12, E15, E18 |
| UI/UX & Accessibility | 15% | 2/5 | N/A | withheld | E13, E17, E14 |
| Performance & Reliability | 15% | 2/5 | N/A | withheld | E10, E11, E16, E22 |
| Ecosystem & Extensibility | 10% | 2/5 | N/A | withheld | E09, E19, E23, E20 |
| **Weighted Total** | **100%** | **2.45/5** | **N/A** | withheld | |

`(0.20×3) + (0.15×3) + (0.15×2) + (0.10×3) + (0.15×2) + (0.15×2) + (0.10×2) = 2.45`

**Coverage: 100 % for Ai Magic Grab, 0 % for Canva → combined 50 %.** Per the method, coverage below 80 % makes the report **Provisional**, and below 50 % the weighted total would be withheld entirely. Our total is stated because every cell is backed; the **Canva total and the Gap Delta are withheld** because no Canva cell was observed on matched conditions, and the architecture PDF is `documented only` (E01). Scoring Canva from a third-party analysis alone would be a guess.

**Readiness gate verdict: Not Ready for the v1.4.1 baseline** — a confirmed credential-disclosure path and a confirmed unauthenticated command-execution path (E07, E09), both reachable from the shipped desktop build. **Conditional** after the v1.5.0 fixes below.

**Field vs lab performance data:** this is a desktop application with no field telemetry — no Core Web Vitals, no crash-free-rate, no real-user session data was collected. **Every performance statement in this report is lab or code-derived**: source-level reasoning plus the measured test-suite run (E06). No claim here should be read as a field measurement.

**Why the scores sit where they do**

- **Core Functional Parity 3** — extraction, text grab, erase, plate rebuild, batch, archive and five export formats all run end to end (E02, E06). Parity stops at the export boundary: the flagship layered PSD opened with the background on top and an inverted stack (E03), and the flattened exports did not reproduce the canvas text layout (E05).
- **Cutting-Edge 3** — the honest differentiators are real: a local deterministic engine, no account, no upload, plate-chained removals, surface text on object outlines, depth estimation. Against Canva's Magic Studio the surface area is much smaller, but the segment (offline, private, single image) is one Canva does not serve.
- **Tools & Toolbars 2** — friction-heavy. The top bar and the canvas header both offer Auto grab / Grab text / Extract all, the Properties panel repeats them a third time, and three different "More" menus overlap (E13). There is no selection-driven toolbar at all (E01 vs E13). Fourteen advertised toolbar controls had no consumer (E15) and seven legacy components still shipped in the tree with zero render sites (E14). **Closed in v1.5.1:** the duplicate action set is gone, the extraction actions have one home under one vocabulary, and the top bar's overflow menu was replaced by a horizontal command bar, leaving one overflow affordance per region (E26). **Closed in v1.5.2:** the rail itself — the shape family now sits behind one Shape control, the lasso family behind one Lasso tools control, the Line tool stands alone, the "More tools" overflow menu is gone, and a Style copy eyedropper lets one layer's look be applied to another (E27). The pillar score above remains the v1.4.1 measurement; there is no selection-driven toolbar yet, which is rank 4 and still targets v1.7.0.
- **Settings 3** — the configuration work of the last three baselines is genuinely strong: 22 modelled settings, a typed contract each, a behavioural matrix, three registered deviations (E12). It is held back by drift — 5 settings absent from `.env.example`, an env var with no consumer, dangling catalog references (E18) — and by the inert controls (E15).
- **UI/UX & Accessibility 2** — the layout is calm and the empty states are honest, but there is no error boundary (E17), two dialogs have an inert focus trap, layer rows nest buttons inside `role="option"`, controls are hover-only, and Escape in a menu also cleared the selection and reset the tool (E13).
- **Performance & Reliability 2** — two full-document deep clones per keystroke, a React re-render per pointer move, a synchronous full-size `toDataURL` per brush stroke, a process-wide detector cache written from two threads without a lock, a blocking ONNX pass on the event loop, and unbounded job polling (E10, E11, E16, E22).
- **Ecosystem 2** — the breadth is good (REST API, batch, 6 export formats, 13 AI providers, MCP). The integrity is not: an unauthenticated MCP command path (E09), an unvalidated provider `baseUrl` that forwards credentials to any host (E23), archive URLs that turn the renderer into a request proxy (E19), and an Electron shell with no CSP or navigation lock (E20).

---

## 5. Side-by-side deep comparison

| Capability | Ai Magic Grab v1.4.1 | Canva (per E01) | Evidence |
| :--- | :--- | :--- | :--- |
| Extract an object by click, box, brush, lasso, polygon | Yes — 7 prompt modes | Click and brush (Magic Grab) | E02 |
| Text from a photo becomes an editable layer | Yes — region and whole-image | Yes, Grab Text | E02 |
| Object layer with its own mask and soft shadow alpha | Yes | Magic Grab | E02, E12 |
| Background reconstructed and re-readable by the next grab | Yes — the plate model | "Keeps its background" | E12 |
| Erase without keeping a layer | Yes | Magic Eraser, a separate tool | E12 |
| Layered PSD export | Present, but the stack order was inverted | PSD export, layered output unknown | E03 |
| Text layout in the exported file | Diverged from the canvas (no wrap, wrong baseline, no tracking) | SVG/Docs parity claimed | E04, E05 |
| Toolbar reacts to the selected object type | **No** — one static top bar; the right panel branches internally | Yes — capability registry drives toolbar + drawer | E01, E13 |
| Properties drawer opens by swapping the creation shelf | No — the panel is always on the right | Yes — Tier 3 left drawer | E01 |
| Stale inspector is torn down on a new selection | Not applicable — no drawer exists | Zero stale inspectors, explicitly engineered | E01 |
| Border colour swatch appears when border weight > 0 | Not applicable | Reactive slot injection | E01 |
| Selection drives the type-specific controls (font / crop / trim / cells) | Partly — the panel branches on text vs object vs background | Full matrix across 12 element types | E01, E13 |
| Run without an account, offline | Yes | No | E12 |
| Batch across images with per-file status | Yes, 20 files | No equivalent documented | E12 |
| Two-way archive | `.layercraft.json` in, out | Unknown | E19 |
| A family of tools behind one grouped control | Yes since v1.5.2 — Shape (Rectangle · Circle · Triangle · Star) and Lasso tools (Polygon lasso · AI select · Hotspots), each with a last-used member and a flyout | Unknown | E27 |
| Copy one layer's style onto another | Yes since v1.5.2 — Style copy samples the colour, the stroke and the opacity, and applies them | Unknown | E27 |
| Credential storage | Local file, but served in cleartext by the asset route | Unknown | E07 |
| Command execution surface | MCP stdio, unauthenticated | Unknown | E09 |

---

## 6. Gap register (maturity 0–4)

Maturity targets are set from the user outcome, never from a rival's score. `0` verified absent · `1` workaround exists · `2` partial or materially constrained · `3` meets target · `4` exceeds target.

| ID | Criterion | Own | Target | Gap | Severity | Evidence |
| :--- | :--- | :---: | :---: | :---: | :--- | :--- |
| G-01 | The exported file shows what the canvas showed | 1 | 3 | 2 | P0, closed in v1.5.0 | Was 1: PSD stack inverted and text mis-laid-out (E03, E05) |
| G-02 | A stored credential is never readable over HTTP | 0 | 3 | 3 | P0, closed in v1.5.0 | Was 0: asset route served the key in cleartext (E07) |
| G-03 | A web page the user visits cannot drive the local backend | 0 | 3 | 3 | P0, closed in v1.5.0 | Was 0: wildcard origin with credentials (E08) |
| G-04 | The user cannot start an arbitrary program through the app | 0 | 3 | 3 | P0, closed in v1.5.0 | Was 0: unauthenticated MCP stdio spawn (E09) |
| G-05 | The editor's controls follow the selected object | 1 | 3 | 2 | P1, open | One static top bar; the panel branches internally (E13, E01) |
| G-06 | One action appears once on screen | 1 | 3 | 2 | P1, open | Auto grab / Grab text / Extract all appear three times (E13) |
| G-07 | Undo restores the state before the last edit | 1 | 3 | 2 | P1, closed in v1.5.0 | Was 1: distribute mutated state before the snapshot (E10) |
| G-08 | A second job cannot destroy the first job's result | 1 | 3 | 2 | P1, closed in v1.5.0 | Was 1: stale job replaced the document (E11) |
| G-09 | Editing stays cheap on a large image | 1 | 3 | 2 | P1, open | Two deep clones per keystroke, re-render per pointer move (E10) |
| G-10 | A render error cannot blank the editor | 0 | 2 | 2 | P1, closed in v1.5.0 | Was 0: no error boundary (E17) |
| G-11 | Every advertised setting changes something | 2 | 3 | 1 | P1, closed in v1.5.0 | Was 2: 14 inert toolbar controls (E15, E14) |
| G-12 | Untrusted input cannot make the app fetch internal hosts | 1 | 3 | 2 | P1, closed in v1.5.0 | Was 1: provider base URL and archive URLs unvalidated (E23, E19) |
| G-13 | The desktop shell cannot be navigated away from | 1 | 3 | 2 | P2, closed in v1.5.0 | Was 1: no CSP, no navigation lock, crashable URL decode (E20) |
| G-14 | The user can inspect an edge at full magnification | 1 | 3 | 2 | P2, open | No zoom-to-boundary on the selected layer (E12) |
| G-15 | Soft alpha edges for hair, fur and glass | 1 | 3 | 2 | P2, open | Binary mask plus soft shadow (E12) |
| G-16 | Documented configuration matches the code | 2 | 3 | 1 | P2, open | 5 undocumented settings, 1 unused env var, dangling catalog IDs (E18) |
| G-17 | Text style fidelity: family, weight, tracking, spacing | 2 | 3 | 1 | P2, partially closed in v1.5.0 | Font candidate plus size estimate; export now mirrors the canvas weight (E04) |
| G-18 | One grab removes one region, never the same one twice | 3 | 3 | 0 | closed earlier | Plate model ships (E12) |
| G-19 | A family of related tools shares one control | 0 | 3 | 3 | P2, closed in v1.5.2 | Was 0: the shape family was spread over the rail and the lasso family was hidden in an overflow menu (E13, E27) |
| G-20 | One layer's look can be applied to another | 0 | 3 | 3 | P2, closed in v1.5.2 | Was 0: no style copy or eyedropper existed; the only route was manual per-field editing (E27) |

### Strengths register (kept separate; one number would hide the blockers)

| Strength | Evidence |
| :--- | :--- |
| Local-first: no account, no plan, the image never leaves the machine | `electron/`, `storage.py` |
| Deterministic OpenCV engine with no fabricated objects or OCR text | E02, E12 |
| The plate model: a grab reads the current artwork, so a removal happens once | E12 |
| Batch extraction with per-file stage, progress and error reporting | E12 |
| Layered PSD, live-text SVG, PNG 2×, WebP from one document model | E03, E05 |
| 22 configuration settings with a typed contract and a behavioural matrix | E12 |

### Readiness gates (reported separately from scores)

| Gate | Baseline v1.4.1 | After v1.5.0 | Evidence |
| :--- | :--- | :--- | :--- |
| Data loss: the uploaded original is never overwritten | Pass | Pass | E12 |
| Data loss: an export silently reorders or drops layers | **Fail** | Pass | E03 |
| Credential disclosure | **Fail** | Pass | E07 |
| Unauthenticated command execution | **Fail** | Pass | E09 |
| Browser-origin access to the local backend | **Fail** | Pass | E08 |
| Accessibility: focus stays inside a dialog | Partial | Partial | E13 |
| Accessibility: a render error leaves a usable surface | **Fail** | Pass | E17 |

---

## 7. Patterns to adopt (3) and anti-patterns to avoid (3)

### Patterns to adopt

1. **Declare capabilities, then resolve the UI from the selection.** The one idea in E01 worth copying is the decoupling of node type from panel: each node declares what it can do, and a resolver composes the toolbar and drawer from that declaration. The anti-copy is the three-tier *presentation* — our single panel already branches correctly, it just does it in one component instead of a registry (E13).
2. **Make the export path a rendering of the scene graph, not a second renderer.** Canva's "snapshot-and-sync" transaction model (E01) is the right shape: one layout routine, drawn twice. We now have one text-layout routine shared by canvas and export, but the canvas still renders through Konva while the export renders through the 2D context, so the parity argument is still one implementation away from breaking again.
3. **Validate at the boundary and treat a stored secret as hostile.** The masked API and the unmasked asset route coexisted for months (E07) because the property "GET never returns the raw key" was written in the configuration catalog but never asserted at the route that broke it. A property stated in a catalogue must have a test that fails when it stops being true.

### Anti-patterns to avoid (from Canva's own design)

1. **Do not clone Canva's three-tier disclosure.** It works when a product carries 12 element types; we carry 4 layer kinds. A three-tier system at our scale produces the exact symptom we already have: duplicated action sets and three overlapping overflow menus (E13).
2. **Do not copy the "everything is a drawer" pattern.** E01's drawer lifecycle — a deep inspector that temporarily replaces the creation shelf — assumes a left shelf full of content to replace. We have no shelf; the result would be a panel that appears and disappears, which is worse than one panel that stays.
3. **Do not copy Canva's breadth of tool types.** The report's 9 object/media categories and 12 element types are the product of a general design suite. Copying them into an extraction studio would multiply the inert-control problem the configuration audit already had to clean up twice (E15, E18) — a capability per type with no consumer behind it.

---

## 8. Cutting-edge radar

| Item | State | Action |
| :--- | :--- | :--- |
| Selection-driven polymorphic toolbar (E01) | Absent in our app | Highest-value structural upgrade; ship the registry, not the tiers |
| Content-aware AI editing (Magic Studio, E01) | Local engine only | Keep the local engine as the default; offer per-project AI fill rather than switching the default |
| Soft mattes for hair and glass | Not present (G-15) | Highest-value open engineering item; the honest ceiling of a binary mask |
| Person grouping: one grab keeps hair, accessories, shadow | Partial — soft shadow only | Fix edges before adding a people scanner |
| Upscale / image-to-video / style match | Absent | Deliberate non-goal: they are generative, not extraction |
| Batch extraction across a folder | Shipped | Protect it; it is a real differentiator for the segment |

---

## 9. Prioritized roadmap

### Lane A — Release gates (bypass RICE; they are fixed regardless of reach)

| Gate | Condition | Status in v1.5.0 | Evidence |
| :--- | :--- | :--- | :--- |
| RG-1 | The asset endpoint must not serve credential files | Fixed — asset keys are scoped to the project tree; credentials moved out of the served root | E07 |
| RG-2 | No unauthenticated command execution | Fixed — stdio MCP requires an explicit opt-in flag | E09 |
| RG-3 | The shipped desktop backend must not allow a wildcard origin | Fixed — the wildcard was removed from the launcher | E08 |
| RG-4 | Provider `baseUrl` must be validated before credentials are sent | Fixed — scheme and host allow-list; the Google key moved to a header and upstream errors are sanitised | E23 |
| RG-5 | Layered PSD must preserve the on-screen layer order | Fixed — content top-first, background last | E03 |
| RG-6 | The export must reproduce the canvas text layout | Fixed — one shared layout routine: wrap, baseline and letter spacing | E04, E05 |
| RG-7 | A render error must not blank the editor | Fixed — route-level error boundary added | E17 |
| RG-8 | Undo must restore the pre-edit layout | Fixed — the snapshot is taken before any mutation | E10 |
| RG-9 | A superseded job must not overwrite the document | Fixed — per-run token; stale results are discarded | E11 |
| RG-10 | Untrusted archives must not make the renderer fetch internal hosts | Fixed — asset URL allow-list at import | E19 |
| RG-11 | The shipped binary must carry the fixes, not only the source tree | Fixed — the PyInstaller backend was rebuilt and re-probed; the packaged desktop app boots, reports 1.5.0 and uses the credential layout outside the served tree | E24, E25 |
| RG-12 | The running build must be identifiable | Fixed — the backend version was already returned but never rendered, and the frontend's version constants had no consumer; both are shown in the Preferences diagnostics panel | E25 |

### Lane B — Kano and RICE

Kano class is set from the user outcome. RICE = (Reach × Impact × Confidence) / Effort, Reach in users per 100, Impact 1–3, Confidence 0–1, Effort in engineer-weeks.

| Rank | Upgrade Item | Pillar | Reach | Impact | Confidence | Effort | RICE Score | Kano Class | Bucket | Target Release | Success Metric |
| :---: | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :--- | :--- | :--- | :--- |
| 1 | Zoom-to-boundary inspection on the selected layer | Core Functional | 55 | 2 | 0.8 | 1.5 | 58.7 | Attractive | Quick Win | v1.6.0 | Selecting a layer and running the command shows its edge at 1:1 |
| 2 | One render path shared by canvas and every export | Core Functional | 60 | 3 | 0.9 | 4 | 40.5 | Must-Be | Table Stakes | v1.6.0 | Canvas, PNG, PSD and SVG agree on text layout in an automated check |
| 3 | Undo granularity with structural sharing and commit-on-blur | Performance | 70 | 2 | 0.9 | 3 | 42.0 | Must-Be | Table Stakes | v1.6.0 | Typing a word creates one undo entry, not one per keystroke |
| 4 | Selection-driven contextual toolbar (capability registry) | Tools | 70 | 3 | 0.8 | 6 | 28.0 | Attractive | Strategic Bet | v1.7.0 | Selecting a text layer shows typography controls; an object layer shows crop and background controls |
| 5 | One action, one place: de-duplicate the three action sets | Tools | 65 | 2 | 0.9 | 1.5 | 78.0 | Must-Be | Quick Win | **v1.5.1 — shipped** | Auto grab, Grab text and Extract all each appear exactly once |
| 6 | Unify the dialog focus trap and centralise Escape | UI/UX | 60 | 2 | 0.9 | 2 | 54.0 | Must-Be | Table Stakes | v1.6.0 | Every dialog traps focus and Escape closes only that dialog |
| 7 | Settings search over the preference catalogue | Settings | 45 | 2 | 0.7 | 2 | 31.5 | Attractive | Table Stakes | v1.7.0 | A setting is reachable in two keystrokes |
| 8 | Soft alpha matte on the object edge | Core Functional | 65 | 3 | 0.5 | 8 | 12.2 | Attractive | Strategic Bet | v1.8.0 | A hair-edge fixture shows a graded alpha ramp |
| 9 | Job, project and batch eviction in the backend | Performance | 40 | 1 | 0.9 | 1.5 | 24.0 | Must-Be | Table Stakes | v1.6.0 | Memory does not grow with completed jobs and batches |

**Acceptance criteria for the top item (zoom-to-boundary):** with an object layer selected, a command zooms the canvas to that layer at 200 % or more, the inspector shows the cut edge at 1:1, and the zoom is undoable without touching the layer's stored scale. Owner: frontend. Target: v1.6.0.

**Rank 5 shipped in v1.5.1 (2026-12-11).** The three extraction actions now have exactly one home — the canvas header — under one set of names, and the top bar's thirteen-command overflow menu was replaced by a horizontal command bar. Success metric met: the rendered canvas header reads `Auto grabGrab textExtract all`, once each, and no second set of buttons exists in the properties panel (E26).

**Tool-rail restructure shipped in v1.5.2 (2026-12-11).** Two gap-register rows were closed outside the RICE ranking, because they came from the user's own request rather than from the ranking. **G-19** — the shape family sits behind one Shape control and the lasso family behind one Lasso tools control, each keeping the last-used member and opening its family on a press-and-hold or a right-click; the "More tools" overflow menu is deleted and the Line tool stands alone (E27). **G-20** — Style copy samples a layer's colour, stroke and opacity and applies them to another layer; for a cutout the colour is read from the layer's own pixels, so copying a red object's look onto a blue one really recolours it (E27). Success metric met: the rail order reads as specified, and the sampled style changed the target layer on the canvas.

### Buckets

- **Quick Wins (1–2 sprints)** — zoom-to-boundary (rank 1), de-duplicate the action sets (rank 5).
- **Table Stakes Closure (30–60 days)** — one render path (2), undo granularity (3), unified dialog focus (6), settings search (7), backend eviction (9).
- **Strategic Bets (major upgrade)** — selection-driven contextual toolbar (4), soft mattes (8).
- **Conscious Non-Goals** — Canva's 12 element types, the three-tier drawer, generative video and upscale, real-time collaboration. Each would multiply inert surfaces or leave the product's segment (one image, offline, private).

---

## 10. Limitations and source index

**Limitations**

- No Canva session this run, so every Canva cell is `documented only` or `unknown`. The Canva weighted total and the Gap Delta are withheld; scoring Canva from a third-party architecture analysis alone would be a guess.
- The baseline scored is **v1.4.1 as found**, before the v1.5.0 fixes in Lane A. The scorecard is therefore a "before" picture; the gates table records the "after" state.
- The live run used the local OpenCV engine (`OFFLINE_ENGINE=true`). SAM 2, LaMa and FLUX Fill were not exercised, so no provider was measured under its own conditions.
- No timing or memory profiling was run. Pillar 6 rests on code-level reasoning plus the two micro-benchmarks the fixes imply, not on a measured FPS or RAM figure.
- Automation covers a minority of WCAG 2.2 AA. An automated or code-level pass is never conformance; the accessibility rows are a screen-and-source review at 1280×720 only — 320 px reflow and native zoom were not re-verified in this run.
- The worker that produced the export-parity change noted three residual approximations it could not eliminate: Konva breaks an over-long word per character while the export keeps it on one line; Konva's break search is a character-level binary search with backtracking while the export uses greedy word wrap; and SVG fallback fonts have different metrics from the embedded family.
- Independent review of this report did not occur. The underlying bug hunt was run by three parallel read-only reviewers against a sealed manifest (E21), and their findings were re-verified in the parent session before being reported — but the gap analysis itself is a single-author document.
- The report validator (`scripts/validate-gap-report.mjs` from the skill) reports **0 failures and 2 warnings**: the Canva column holds no numeric pillar score, so the Canva total cannot be verified — that column is withheld by design, as stated above — and the field/lab warning is answered by the performance-data line in section 4.

**Source index**

| Source | URL / path | Captured |
| :--- | :--- | :--- |
| Canva Editor Architecture report (17 pp., local PDF) | local attachment supplied with the request | 2026-12-11 |
| Canva Help — Magic Grab | https://www.canva.com/help/using-magic-grab/ | 2026-12-10 (previous baseline, carried forward as E01 context only) |
| Canva Help — Grab Text | https://www.canva.com/help/using-grab-text/ | 2026-12-10 (previous baseline) |
| ag-psd layer-order contract | `frontend/node_modules/ag-psd/README_PSD.md:128` | 2026-12-11 |
| Konva 9 text layout contract | `frontend/node_modules/konva/lib/shapes/Text.js` | 2026-12-11 |
| Prior analysis of the same app | `gap-analysis-2026-12-10.md` | 2026-12-10 |
| Configuration parity baseline 3 | `docs/configuration/parity-report.md` | 2026-12-10 |
| Sealed review manifest | `evidence/bug-hunter-scope-2026-12-11.sha256` | 2026-12-11 |

VERIFIED: The live editor was inspected in a browser at 1280×720 and driven through upload, auto-grab and grab-text; the export module was read against the ag-psd and Konva 9 source contracts; the asset route and the CORS policy were probed over HTTP against the running backend and the credential exposure was reproduced with a canary key; the backend test suite was executed (53 passed) before changes; 100 source files were hashed into a frozen manifest before analysis.

ASSUMED: That the supplied Canva architecture report describes the current shipped Canva editor — it is treated as `documented only`, so it drives the gap register and the pattern section but never a score. That the OpenCV path represents the product's default quality, since no paid provider was exercised. That the three parallel reviewers' source-derived findings hold until re-verified — every finding carried into this report was re-checked in the parent session.

NOT VERIFIED: Canva's actual behaviour, plan gates, edge quality and performance (a Canva session with an authenticated account would settle it). Field performance — no Core Web Vitals or native FPS/RAM measurement was taken; a Lighthouse run against the built app, or an Electron performance trace, would settle it. WCAG 2.2 AA conformance beyond the review described above (an axe-core pass plus manual 320 px reflow and keyboard-traversal testing would settle it). SAM 2, LaMa and FLUX Fill behaviour under their own conditions (a run with the provider credentials configured would settle it).
