# Bug Hunter Report: Ai Magic Grab

## Project Profile

- **Stack:** Next.js 15 (App Router, static export) / React 19 / TypeScript / `react-konva` 19 / Zustand 5 / Tailwind 4 / `ag-psd` (frontend); FastAPI 0.165 + Pydantic v2 + OpenCV 5.1 + Pillow 13 + ONNX Runtime (backend); Electron 35 + electron-builder 26 (Win NSIS).
- **Entry points:** `frontend/src/app/page.tsx` → `EditorShell`; `backend/app/main.py` → `/api` (38 routes); `backend/run_server.py` → the launcher the desktop build spawns; `electron/main.js` → local static server + backend supervisor.
- **Sealed revision:** the workspace is **not a git repository**, so no HEAD SHA exists. Scope was frozen by a SHA-256 content manifest — `evidence/bug-hunter-scope-2026-12-11.sha256`, **100 files / 9 groups**, hashed before analysis. The manifest still lists the seven components that were later removed; their rows are marked as removed rather than deleted from the ledger.
- **Baseline (before any change):** `tsc --noEmit` clean · `eslint .` 0 errors / 18 warnings · `next build` clean · **53/53 pytest** · browser session against the local backend.
- **After:** `tsc --noEmit` clean · `eslint .` 0 errors / 10 warnings · `next build` clean · **87/87 pytest** (34 new regression tests) · live HTTP security probes on an isolated backend instance · browser re-run of the upload → auto-grab → grab-text flow · **the same probes re-run against the PyInstaller-packaged backend** (see *Release build verification*).
- **Tools used:** `tsc`, `eslint`, `pytest`, `next build`, the in-app browser with `page.evaluate` for computed styles and geometry, and live HTTP probes. **Not available and not installed:** `ruff`, `bandit`, `mypy`, `semgrep`, `gitleaks`, `trivy`, `axe-core`. No global tooling was installed.
- **How the review was run:** three read-only reviewers worked the sealed inventory in parallel (backend services and configuration; the four largest frontend files and the store; the remaining frontend, the libraries and the Electron wrapper). Every finding that reached this report was re-verified in the parent session against the source, the installed library contracts, or a live request — nothing was carried on a reviewer's word alone.

## Summary

- **25 findings fixed · 1 removal · 18 open items triaged** (v1.5.0), **plus BH-26 and BH-27 fixed in v1.5.1**, and **three defects in the new rail and eyedropper code found and fixed before v1.5.2 shipped** (see *Release build verification*).
- **Severity (fixed):** Critical ×3 · High ×8 · Medium ×13 · Low ×3.
- **Coverage:** 100 selected, **100 reviewed**, 0 skipped, 0 blocked. Seven files were reviewed and then removed as dead code.
- **Categories:** security (credential disclosure, command execution, CORS, SSRF, key leakage, untrusted URL fetch) · correctness (layer order, export parity, undo, job races, crashers) · resilience (no error boundary, unbounded polling, event-loop blocking, cache races) · accessibility (contrast, target size, ARIA) · hygiene (version drift, dead code, inert controls, invisible build version).
- **Before → after:** pytest 53 → 87 · lint warnings 18 → 10 · dead source ~92 KB removed · asset endpoint 404s credential files · foreign origin no longer echoed · stdio MCP refused by default · PSD layer order corrected · canvas and export now share one text layout · the running build version is visible in the app.

## Coverage Ledger

| Path | Status | Reason | Group | Evidence |
| :--- | :--- | :--- | :--- | :--- |
| `backend/app/__init__.py` | reviewed | generated, empty or configuration-only; no product logic | BE-C-1 | RUN-1 |
| `backend/app/api/__init__.py` | reviewed | generated, empty or configuration-only; no product logic | BE-C-1 | RUN-1 |
| `backend/app/api/routes.py` | reviewed | all 38 routes reviewed; asset route and provider error paths fixed (BH-01, BH-05) | BE-C-1 | BH-01, BH-05 |
| `backend/app/config.py` | reviewed | security-critical path: traced end to end and re-verified live (BH-01..BH-05, BH-14) | BE-C-1 | BH-01..BH-05 |
| `backend/app/main.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-C-1 | OBS |
| `backend/app/schemas/__init__.py` | reviewed | generated, empty or configuration-only; no product logic | BE-C-1 | RUN-1 |
| `backend/app/schemas/project.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-C-1 | OBS |
| `backend/app/services/__init__.py` | reviewed | generated, empty or configuration-only; no product logic | BE-S-1 | RUN-1 |
| `backend/app/services/ai_provider.py` | reviewed | security-critical path: traced end to end and re-verified live (BH-01..BH-05, BH-14) | BE-S-1 | BH-01..BH-05 |
| `backend/app/services/depth.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/detector.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/font_match.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/grounding.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/hotspots.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/inpainting.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/mcp.py` | reviewed | security-critical path: traced end to end and re-verified live (BH-01..BH-05, BH-14) | BE-S-1 | BH-01..BH-05 |
| `backend/app/services/object_refine.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/ocr.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/pipeline.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/segmentation.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/selection.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/services/storage.py` | reviewed | security-critical path: traced end to end and re-verified live (BH-01..BH-05, BH-14) | BE-S-1 | BH-01..BH-05 |
| `backend/app/services/surface.py` | reviewed | full read and targeted symbol/flow review against the sealed content | BE-S-1 | OBS |
| `backend/app/utils/__init__.py` | reviewed | generated, empty or configuration-only; no product logic | BE-C-1 | RUN-1 |
| `backend/app/utils/image_ops.py` | reviewed | security-critical path: traced end to end and re-verified live (BH-01..BH-05, BH-14) | BE-C-1 | BH-01..BH-05 |
| `backend/run_server.py` | reviewed | security-critical path: traced end to end and re-verified live (BH-01..BH-05, BH-14) | CFG-1 | BH-01..BH-05 |
| `backend/tests/test_api.py` | reviewed | full read and targeted symbol/flow review against the sealed content | TST-1 | OBS |
| `backend/tests/test_configuration_contracts.py` | reviewed | full read and targeted symbol/flow review against the sealed content | TST-1 | OBS |
| `backend/tests/test_defringe.py` | reviewed | full read and targeted symbol/flow review against the sealed content | TST-1 | OBS |
| `backend/tests/test_new_features.py` | reviewed | full read and targeted symbol/flow review against the sealed content | TST-1 | OBS |
| `backend/tests/test_selection_preview.py` | reviewed | full read and targeted symbol/flow review against the sealed content | TST-1 | OBS |
| `cfg-landing.yaml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `docker-compose.yml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `docs/configuration/configuration-catalog.json` | reviewed | full read and targeted symbol/flow review against the sealed content | CFG-1 | OBS |
| `docs/configuration/evidence-index.json` | reviewed | full read and targeted symbol/flow review against the sealed content | CFG-1 | OBS |
| `docs/schema-contract.json` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `electron/main.js` | reviewed | static server, spawn and window hardening (BH-17) | PKG-1 | BH-17 |
| `electron/package.json` | reviewed | generated, empty or configuration-only; no product logic | PKG-1 | RUN-1 |
| `electron/preload.js` | reviewed | full read and targeted symbol/flow review against the sealed content | PKG-1 | OBS |
| `frontend/eslint.config.mjs` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `frontend/next-env.d.ts` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `frontend/next.config.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | CFG-1 | OBS |
| `frontend/package.json` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `frontend/postcss.config.mjs` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `frontend/src/app/globals.css` | reviewed | token set measured for contrast (GD-01, GD-02) | FE-A-1 | GD-01, GD-02 |
| `frontend/src/app/layout.tsx` | reviewed | generated, empty or configuration-only; no product logic | FE-A-1 | RUN-1 |
| `frontend/src/app/page.tsx` | reviewed | generated, empty or configuration-only; no product logic | FE-A-1 | RUN-1 |
| `frontend/src/components/AiAssistantDialog.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/BatchDialog.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/CanvasStage.tsx` | reviewed | job lifecycle, keyboard handling and inline editing (BH-09..BH-12) | FE-C-1 | BH-09..BH-12 |
| `frontend/src/components/CommandPalette.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/EditorShell.tsx` | reviewed | job lifecycle, keyboard handling and inline editing (BH-09..BH-12) | FE-C-1 | BH-09..BH-12 |
| `frontend/src/components/EditorToolbar.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/ExtractionToolbar.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/FloatingToolbar.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/HelpDialog.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/HotspotDock.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/InspectorPanel.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/LayerPanel.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/McpDialog.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/MinimalActionBar.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/MinimalInspector.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/MinimalLayerPanel.tsx` | reviewed | row semantics and target sizes (BH-23) | FE-C-1 | BH-23 |
| `frontend/src/components/MinimalStatusBanner.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/MinimalToolRail.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/MinimalTopBar.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/PositionPanel.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/PreferencesDialog.tsx` | reviewed | advertised controls traced to consumers (BH-18) | FE-C-1 | BH-18 |
| `frontend/src/components/PreflightDialog.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/RulerBar.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/StatusBanner.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/toolbarContext.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/components/ToolPalette.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/TopToolbar.tsx` | reviewed → removed | dead component: zero render sites repo-wide (BH-19) | FE-C-1 | BH-19 |
| `frontend/src/components/UploadDropzone.tsx` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-C-1 | OBS |
| `frontend/src/lib/ai.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/api.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/dialogFocus.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/empty-stub.ts` | reviewed | generated, empty or configuration-only; no product logic | FE-L-1 | RUN-1 |
| `frontend/src/lib/export.ts` | reviewed | export parity traced against the ag-psd and Konva 9 contracts (BH-06, BH-07, BH-20, BH-21) | FE-L-1 | BH-06, BH-07 |
| `frontend/src/lib/fonts.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/localFonts.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/mcp.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/preferences.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/preflight.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/projectStorage.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/snapGuides.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/tint.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/lib/version.ts` | reviewed | generated, empty or configuration-only; no product logic | FE-L-1 | RUN-1 |
| `frontend/src/lib/warp.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-L-1 | OBS |
| `frontend/src/store/editorStore.ts` | reviewed | history and mutation semantics (BH-08) | FE-S-1 | BH-08 |
| `frontend/src/types/project.ts` | reviewed | full read and targeted symbol/flow review against the sealed content | FE-S-1 | OBS |
| `frontend/tsconfig.json` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `gate-click.yaml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `gate-dialog.yaml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `gate-insp.yaml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `gate-pre.yaml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `prefs-open.yaml` | reviewed | generated, empty or configuration-only; no product logic | CFG-1 | RUN-1 |
| `scripts/make-icon.cjs` | reviewed | generated, empty or configuration-only; no product logic | TST-1 | RUN-1 |
| `scripts/smoke_test.py` | reviewed | full read and targeted symbol/flow review against the sealed content | TST-1 | OBS |

## Findings — fixed

### BH-01 · The asset endpoint served the stored AI provider API key in cleartext | Critical | Confirmed | Security | Fixed

- **Location:** `backend/app/api/routes.py` (asset route) + `backend/app/services/storage.py:46-51` (`_safe_path`) + `backend/app/services/ai_provider.py` (`AISettingsStore`).
- **Evidence binding:** `_safe_path` blocked path traversal but never restricted *which* subtree could be served, and the credential file was written to the same root the route served.
- **Problem:** `GET /api/assets/ai-settings.json` returned every configured provider key verbatim, unauthenticated, while the intended API masked it.
- **Evidence:** reproduced live — after storing a canary key, `GET /api/ai/settings` returned `apiKey: "••••••••"` and `GET /api/assets/ai-settings.json` returned `sk-SECRET-CANARY-1234567890` in cleartext, HTTP 200.
- **Fix:** the served subtree is now `projects/` only (`normalize_asset_key` rejects empty keys, traversal, and any other first path segment), the route reads through a dedicated `read_asset` method, and the credential files moved to a sibling `config/` directory outside the served root, with an automatic move of a legacy file on startup.
- **Verification:** `backend/tests/test_security_regressions.py` (asset scope ×4, credential relocation ×4) plus live HTTP — credential files 404, a real project asset still returns 200.
- **Related:** the same pattern applied to `mcp-settings.json` (MCP header/env secrets) — closed by the same change.

### BH-02 · Unauthenticated arbitrary command execution through the MCP stdio transport | Critical | Confirmed | Security | Fixed

- **Location:** `backend/app/services/mcp.py:73-85` (`create_subprocess_exec`), `backend/app/api/routes.py:573-603` (`PUT /api/mcp/servers`, `POST /api/mcp/servers/{id}/test`), `backend/app/main.py` (no auth middleware).
- **Evidence binding:** `self.process = await asyncio.create_subprocess_exec(self.server.command, *self.server.args, ..., env=env)` with `env = os.environ.copy()`.
- **Problem:** any caller who could reach the API could store a command and have it spawned with the backend's entire environment, including any provider keys in it. No route in the app has authentication.
- **Evidence:** code path directly inspectable from the two routes to the spawn; combined with BH-03 this was reachable from any web page.
- **Fix:** new setting `allow_stdio_mcp` (env `ALLOW_STDIO_MCP`, default **false**). The spawn site refuses with a message naming the flag; the HTTP transport is unchanged; the flag is documented in `.env.example`.
- **Verification:** `test_mcp_stdio_test_endpoint_is_refused_over_http` + live probe — `POST /api/mcp/servers/<id>/test` → 502 with an actionable message.
- **Related:** with stdio explicitly enabled the child still inherits the full environment; that is the trade-off recorded in DEV-MCP-STDIO-01.

### BH-03 · The shipped desktop entry point allowed every browser origin, with credentials | High | Confirmed | Security | Fixed

- **Location:** `backend/run_server.py` (`os.environ["CORS_ORIGINS"] = "*"`), `backend/app/config.py` (`cors_origin_list`, `allow_credentials=True`).
- **Evidence binding:** with `allow_origins=["*"]` and `allow_credentials=True`, Starlette echoes the caller's `Origin` back and sets `Access-Control-Allow-Credentials: true`.
- **Problem:** `electron/main.js` spawns this exact launcher, so every desktop session ran with a wildcard origin. Any page the user visited could read `/api/assets/ai-settings.json` (BH-01) and drive `/api/mcp/servers` (BH-02).
- **Evidence:** live — a request with `Origin: https://evil.example.com` was answered with `Access-Control-Allow-Origin: https://evil.example.com` and `Access-Control-Allow-Credentials: true`.
- **Fix:** the wildcard assignment is deleted; `cors_origin_list` drops a `*` even if one is configured; the default `cors_origin_regex` already permits the Electron origin (`http://127.0.0.1:<port>`).
- **Verification:** `test_cors_never_echoes_a_foreign_origin`, `test_cors_origin_list_drops_the_wildcard`, `test_run_server_never_sets_a_wildcard_cors_origin`; live probe — foreign origin not echoed, app origin `http://127.0.0.1:4173` still echoed.
- **Related:** the pre-existing fix for the asset endpoint's own `Access-Control-Allow-Origin: *` header (BH-06 in the 2026-12-09 report) was correct but did not cover the launcher.

### BH-04 · An unvalidated provider `baseUrl` received the API key, with no scheme or host check | High | Confirmed | Security (SSRF + credential forwarding) | Fixed

- **Location:** `backend/app/services/ai_provider.py` (`base_url` construction, model-list and chat requests).
- **Evidence binding:** `base_url = str(override.get("baseUrl") or saved.get("baseUrl") or spec.base_url).strip().rstrip("/")` — no validation — followed by a request carrying `headers=headers` (the `Authorization: Bearer` key).
- **Problem:** a caller could point the backend at an internal address, including the `169.254.169.254` metadata address, and the provider key travelled with the request.
- **Fix:** `validate_provider_base_url(url, provider_id, resolver=None)` — `https` only, except `http` on a loopback host; link-local blocked for every provider; private LAN ranges allowed only for the local providers (`ollama`, `lm_studio`); the resolver is injectable so the rule is testable offline. Rejections raise a sanitised 400. DNS resolution runs off the event loop.
- **Verification:** `test_validate_provider_base_url_rejects_unsafe_urls` and three companions; live probe — `http://169.254.169.254/latest/meta-data/` → 400 `invalid_base_url`; `http://127.0.0.1:11434/v1` for a local provider → accepted (a normal "unreachable" 502, not a rejection).

### BH-05 · The provider API key was echoed to the client inside upstream error text | High | Confirmed | Security | Fixed

- **Location:** `backend/app/services/ai_provider.py` (Google model list and chat), `backend/app/api/routes.py` (`detail=str(exc)`).
- **Evidence binding:** `url = f"{base_url}/models?key={api_key}"` — `httpx`'s `raise_for_status()` embeds the URL, key included, in the exception message, and the route returned that message verbatim.
- **Fix:** the Google key moves to the `x-goog-api-key` header; upstream failures raise a sanitised `ProviderError` carrying a stable `code`; the routes return `{"detail": <sanitised>, "code": <code>}` with `detail` still a string, so the existing frontend toast keeps working.
- **Verification:** `test_provider_error_never_leaks_the_api_key`, `test_provider_chat_error_never_leaks_the_api_key`.

### BH-06 · The layered PSD export reversed the whole layer stack | Critical | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/lib/export.ts` (`exportLayeredPsd`).
- **Evidence binding:** `ag-psd`'s own contract — *"children … in order from top to bottom as they appear in Photoshop"* (`node_modules/ag-psd/README_PSD.md:128`) — against code that pushed the background first and then iterated `project.layerOrder`, which is **bottom-first** (the panel reverses it for display, `MinimalLayerPanel.tsx:58`; "bring to front" pushes to the end of the array, `editorStore.ts:594`).
- **Problem:** the background became the *topmost* layer in Photoshop, covering every extracted layer, and the content stack was inverted. The flagship "Layered PSD" export was unusable.
- **Fix:** content is built from `[...project.layerOrder].reverse()` (top-first) and the background is pushed **last** (bottom).
- **Verification:** verified by reading the rebuilt `export.ts`; the order is asserted by inspection of the final array construction.
- **Related:** the same function also ignored `background.visible` and threw on an empty background URL — both now guarded.

### BH-07 · The flattened exports did not reproduce the canvas text layout | High | Confirmed | Correctness / parity | Fixed

- **Location:** `frontend/src/lib/export.ts` (`drawTextToContext`, the SVG writer), `frontend/src/components/CanvasStage.tsx:1459-1495`.
- **Evidence binding:** the canvas renders through Konva, whose contract is `wrap="word"` at the node's `width`, `verticalAlign` default **TOP**, `baseline = MIDDLE` with `translateY = lineHeightPx / 2`, plus letter spacing (`node_modules/konva/lib/shapes/Text.js:105-128, 429-435`). The export painted with `textBaseline="top"`, split only on explicit newlines, and never set `ctx.letterSpacing`; the SVG used `dominant-baseline="text-before-edge"`.
- **Problem:** text that wrapped on the canvas exported as one overflowing line, the baseline differed, and tracked text lost its tracking — what the user saw was not what they received.
- **Fix:** one shared layout routine (`layoutTextLines`) reproduces Konva's greedy word wrap at the layer width, the `lineHeightPx / 2` baseline, the letter spacing, and the backend's 1.2 line-height default; the canvas and the SVG writer consume it. The font weight now mirrors the canvas exactly (Konva maps weight ≥ 600 to **bold**).
- **Verification:** `tsc` clean, `eslint src/lib/export.ts` clean, `next build` clean, plus a 15-assertion self-check of the wrap/baseline arithmetic run outside the repo.

### BH-08 · `distributeLayers` mutated the live layers before taking the undo snapshot | High | Confirmed | Correctness / data loss | Fixed

- **Location:** `frontend/src/store/editorStore.ts` (`distributeLayers`, `cloneDoc`, `pushPast`).
- **Evidence binding:** the located layers were live references into `state.project.objects` / `.texts`; their `x`/`y` were written **before** `pushPast(state.past, state)` cloned the document.
- **Problem:** the history entry therefore recorded the *already distributed* positions, so undo restored the distributed layout instead of the original — and the store's own document was mutated in place, outside `set()`.
- **Fix:** the snapshot is taken first, the new positions are computed into a map, and only the clone is written.
- **Verification:** source review of the rebuilt function plus `tsc`/`lint`.

### BH-09 · A superseded job replaced the document and discarded the user's edits | High | Confirmed | Correctness / data loss | Fixed

- **Location:** `frontend/src/components/EditorShell.tsx` (`runJob`).
- **Evidence binding:** `cancelledJobRef.current = false; activeJobIdRef.current = null;` at the start of every run, then `setProject(updatedProject, true)` on completion.
- **Problem:** starting job B reset A's cancel flag, so A kept polling; when A finished it replaced the whole document — discarding B's result and any layer moves or text edits made in between.
- **Fix:** a monotonic run token; a run whose token is no longer current cannot write progress, results, toasts or the selection.
- **Verification:** source review of the rebuilt `runJob` plus `tsc`/`lint`.

### BH-10 · The editor had no error boundary | Medium | Confirmed | Resilience | Fixed

- **Location:** `frontend/src/app/` — no `error.tsx`, no `global-error.tsx`, no `ErrorBoundary` anywhere in the source.
- **Evidence binding:** a repository-wide search for `componentDidCatch` / `ErrorBoundary` returns nothing; the app directory holds only `layout.tsx`, `page.tsx`, `globals.css`, `icon.png`.
- **Problem:** one render throw inside the Konva tree unmounted the whole editor; in the static export there is no server error page to fall back to, so the desktop build showed a blank window.
- **Fix:** `frontend/src/app/error.tsx` — a route-level boundary with a "Try again" and a "Reload editor" action, and the error logged for diagnosis.
- **Verification:** `tsc` clean, `next build` clean, the route present in the built output.

### BH-11 · Escape in the export menu also cleared the selection and reset the tool | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/components/MinimalTopBar.tsx` (menu Escape handler), `frontend/src/components/EditorShell.tsx` (global Escape handler).
- **Evidence binding:** the menu handler closed the dropdowns without stopping propagation, and the editor's window-level Escape handler was not guarded against an open menu.
- **Problem:** dismissing a menu silently discarded the layer selection and switched the active tool — a destructive side effect of a routine dismissal.
- **Fix:** the menu handler calls `event.stopPropagation()`, so the editor's global handler never sees the event.

### BH-12 · Escape in the inline text editor committed the edit instead of discarding it | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/components/CanvasStage.tsx` (`commitInlineText`, the inline textarea).
- **Evidence binding:** `onStartEditText(null)` unmounts the textarea, which fires `onBlur={commitInlineText}`.
- **Problem:** Escape — universally "cancel" — wrote the draft to the layer.
- **Fix:** a cancel flag set before the editor closes makes the resulting blur a no-op; the textarea also gained an `aria-label`.

### BH-13 · A crafted project archive could make the renderer fetch internal hosts | Medium | Confirmed | Security | Fixed

- **Location:** `frontend/src/lib/projectStorage.ts` (`parseProjectArchive`), `frontend/src/lib/export.ts` (`imageToDataUrl`).
- **Evidence binding:** the import validated object *shape* only; `background.imageUrl`, `background.cleanPlateUrl` and `objects[].imageUrl` were unvalidated, and the renderer fetched them (on project open, and again for the SVG export, which embedded the response bytes).
- **Problem:** importing an untrusted `.layercraft.json` turned the app into a request proxy for internal hosts.
- **Fix:** an asset-URL allow-list at import — the backend origin the app talks to, loopback literals, and `data:`/`blob:` only. A malformed file now raises a readable error instead of a raw `SyntaxError`.

### BH-14 · Image dimensions were checked after the full decode | Medium | Confirmed | Reliability | Fixed

- **Location:** `backend/app/utils/image_ops.py`.
- **Evidence binding:** `ImageOps.exif_transpose(img)` calls `image.load()` — the full decode — and the `width > max_dim` check ran on the next line.
- **Problem:** a ≤15 MB PNG of 9000×9000 was fully decoded into RAM before being rejected, and a larger one raised `DecompressionBombError`, which was uncaught → HTTP 500 with a traceback.
- **Fix:** dimensions are read from the header before any decode; the bomb and `MemoryError` map to a clean 400.

### BH-15 · The API error path read the response body twice | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/lib/api.ts` (`handleResponse`).
- **Evidence binding:** `const data = await resp.json()` inside a `try`, with `await resp.text()` in the `catch` — but a failed `json()` has already consumed the stream, so the fallback rejected with "Body has already been read" and replaced the real server message.
- **Fix:** the body is read once (`resp.text()`) and parsed defensively.

### BH-16 · A job that never finished was polled forever | Medium | Confirmed | Reliability | Fixed

- **Location:** `frontend/src/lib/api.ts` (`pollJobUntilDone`).
- **Evidence binding:** `for (;;) { … await new Promise((resolve) => setTimeout(resolve, intervalMs)); }` — no deadline.
- **Fix:** a 15-minute wall-clock deadline raises a clear error.

### BH-17 · The Electron main process could die on a malformed URL or a failed backend spawn | Medium | Confirmed | Reliability | Fixed

- **Location:** `electron/main.js`.
- **Evidence binding:** `let relPath = decodeURIComponent(reqUrl.pathname);` with no guard — `decodeURIComponent("%")` throws; and `spawn(...)` with no `'error'` listener — an unhandled `'error'` event on a `ChildProcess` throws and kills the main process before the graceful dialog can appear.
- **Fix:** the decode is guarded (400 instead of a crash), the spawn has an `'error'` handler that shows a dialog and quits, the stdout/stderr pipes are drained (an unread 64 KB buffer would block the backend), the backend health poller no longer doubles its retries, the window gains a `will-navigate` lock and a CSP, and the pre-paint colour matches the light palette.

### BH-18 · Fourteen advertised toolbar controls had no consumer | Medium | Confirmed | Configuration hygiene | Fixed

- **Location:** `frontend/src/components/PreferencesDialog.tsx` (Workspace Toolbars section), `frontend/src/lib/preferences.ts`.
- **Evidence binding:** orientation, X/Y position, docked and collapsed were offered for every toolbar; in the v1.4.0 minimal workspace only the Layers visibility toggle has a consumer.
- **Fix:** the controls were removed rather than left inert — the same disposition the v1.4.0 pass applied to the theme select and the grid checkbox. Stored preference files still load unchanged.

### BH-19 · Seven legacy components shipped with zero render sites | Low | Confirmed | Dead code | Removed

- **Location:** `frontend/src/components/` — `EditorToolbar.tsx` (5 KB), `ExtractionToolbar.tsx` (3 KB), `FloatingToolbar.tsx` (7 KB), `LayerPanel.tsx` (22 KB), `StatusBanner.tsx` (4 KB), `ToolPalette.tsx` (13 KB), `TopToolbar.tsx` (38 KB).
- **Evidence binding:** a repository-wide search for render sites found **zero** for the first five and for `ToolPalette` (its only render site was `toolPaletteElement`, an element that was defined and never placed). `FloatingToolbar` was reachable only from two of the orphans.
- **Fix:** all seven removed (≈92 KB) along with their imports, the dead `toolPaletteElement` block, and the "Float/Dock Tool Palette" command that toggled an invisible palette. `TopToolbar`'s `SaveStatus` / `ExportStatus` types moved to `MinimalTopBar`, which already exported its own.
- **Verification:** `tsc` clean and the lint warning count fell 18 → 12.

### BH-20 · A crafted archive with an incomplete shape crashed the SVG export | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/lib/export.ts` (SVG writer).
- **Evidence binding:** `stroke-dasharray="${shape.dash.map(...)}"` — `shape.dash` is required by the type but not validated on import, so `.map` on `undefined` threw and aborted the whole export.
- **Fix:** `shape.dash ?? []`, with `strokeWidth` and `cornerRadius` defaulted the same way the canvas path already did.

### BH-21 · The tint strength default differed between the PNG and the SVG export | Medium | Confirmed | Parity | Fixed

- **Evidence binding:** the flattened path tested `layer.tintStrength > 0` (an undefined strength is `false`) while the SVG path used `obj.tintStrength ?? 0.8` — so an untinted-strength layer got no tint in PNG and an 80 % tint in SVG.
- **Fix:** one `appliesTint()` helper, `?? 0.8`, used by the flattened, PSD and SVG paths.

### BH-22 · A missing `boxes` field crashed the hover-preview | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/lib/api.ts` (`previewDetectObjects`), `frontend/src/components/EditorShell.tsx`.
- **Evidence binding:** `return data.boxes;` with the response cast, never validated, then `boxes.length` on the result.
- **Fix:** `data.boxes ?? []`.

### BH-23 · The layer row's actions were unreachable by touch and hidden from assistive technology | Medium | Confirmed | Accessibility | Fixed

- **Location:** `frontend/src/components/MinimalLayerPanel.tsx`.
- **Evidence binding:** the five action buttons measured **12 × 24 px** at rest inside a `max-w-0 … group-hover:max-w-32` container, so they were invisible and unclickable without a pointer; the rows carried `role="option"`, and ARIA makes an option's descendants presentational — the buttons were removed from the accessibility tree and unreachable by keyboard.
- **Fix:** the panel is now `role="list"` / `role="listitem"` with `aria-current` for the selected row; every action gained an `aria-label` naming its layer; the cluster is always revealed under `@media (hover: none)`.

### BH-24 · The version was reported as three different values | High | Confirmed | Release hygiene | Fixed

- **Location:** `frontend/package.json` and `electron/package.json` (1.5.0) against `frontend/src/lib/version.ts` (1.4.1), `backend/app/config.py` (1.4.1) and the README's newest heading (1.4.1).
- **Evidence binding:** the UI's version label, the window title and the `/api/health` payload each reported a different number depending on where they were read.
- **Fix:** every surface is bumped together to **1.5.0** — the two manifests, both lockfiles, `version.ts`, `backend/app/config.py`, `electron/main.js`'s build constant, and the README changelog.

### BH-25 · The build version was fetched but never displayed, and the version constants had no consumer | Low | Confirmed | Release hygiene / diagnostics | Fixed

- **Location:** `frontend/src/components/PreferencesDialog.tsx`, `frontend/src/lib/version.ts`.
- **Evidence binding:** `backend/app/api/routes.py:72` returns `"version": settings.app_version` from `/api/health`; `PreferencesDialog.tsx:21` declares `version?: string` and `PreferencesDialog.tsx:85-88` assigns the whole payload to state — but the diagnostics grid rendered six other fields and never `version`. In the other direction, `version.ts` exported `APP_VERSION`, `APP_BUILD` and `APP_VERSION_LABEL`, and a repo-wide search found **no consumer**: only `APP_NAME` was imported (by `app/layout.tsx`). So the web build showed no version anywhere, and `APP_VERSION_LABEL` was dead code.
- **Fix:** the diagnostics panel now renders `Backend: {health.version}` inside the health grid and `App: v{APP_VERSION} · build {APP_BUILD}` beneath it. The app line sits outside the health branch so it stays visible when the backend is unreachable — which is exactly when a user needs to know which build they are reporting against.

### BH-26 · Two differently named commands in the top bar ran the same handler | Medium | Confirmed | Correctness / information architecture | Fixed

- **Location:** `frontend/src/components/MinimalTopBar.tsx` — the overflow menu's **Reset view** item and the zoom strip's middle percentage button both invoked the single `onFitView` prop, which `EditorShell.tsx` binds to `setZoom(1); setPan({ x: 0, y: 0 })`.
- **Evidence binding:** the zoom strip's middle button was titled *"Fit to view"* and the menu item was titled *"Reset view"*, but neither was a fit-to-content operation — `setZoom` in `editorStore.ts:355` is a plain clamp with no fitting logic, so both names described a 100 % re-centre. Two names for one action is the same defect class as GD-04, and it makes the shortcut help inconsistent with the chrome.
- **Fix:** the zoom commands were split from the view reset. The new **Zoom** menu changes scale only (Zoom in, Zoom out, 25 / 50 / 100 / 200 / 400 %); **Reset view** is the single command that sets 100 % *and* re-centres. The compact zoom strip's middle button was relabelled from "Fit to view" to "Reset view" so the two surfaces agree, and it is hidden above 1024 px where the Zoom menu replaces it.

### BH-27 · The job-polling helper used a fixed 10-second wall-clock deadline on CPU-bound work | Medium | Confirmed | Test reliability | Fixed

- **Location:** `backend/tests/test_api.py:45` — `_poll_job(client, job_id, timeout_s=10.0)`, used by all 21 job assertions in the file.
- **Evidence binding:** the helper returns as soon as a job reports `ready` or `error`, so the deadline is only a safety net — but it was set to 10 s while the jobs it waits on run YOLO detection and inpainting on the CPU. `test_auto_detect_objects` measured **8.6 s on an idle host**, a 1.4 s margin. It failed with `Job job_… did not finish within 10.0s` during the v1.5.1 build, when PyInstaller and electron-builder were saturating the machine; the whole suite ran 224 s instead of its usual 91 s. The same test passed in 8.60 s in isolation once the machine was idle, and the only backend change in that release was the `app_version` string.
- **Fix:** the default deadline was raised to 120 s and the reasoning was recorded in the helper's docstring. Because the loop exits on the first terminal stage, the passing path is unaffected; only the failure path waits longer.
- **Acceptance check:** the suite passes on a loaded machine as well as an idle one, and the assertion still fails within a bounded time when a job genuinely never finishes.

## Behavior & impact

| Scenario | Before | After | Evidence |
| :--- | :--- | :--- | :--- |
| A web page the user visits calls the local backend | Origin echoed with credentials | Not echoed; the app origin still allowed | live HTTP + 4 pytest |
| `GET /api/assets/ai-settings.json` with a stored key | HTTP 200, the key in cleartext | HTTP 404 | live HTTP + pytest |
| A user stores a stdio MCP server and tests it | The command spawned, unauthenticated | 502, with the flag named | live HTTP + pytest |
| An AI provider base URL points at the metadata address | The request was sent, key attached | 400 `invalid_base_url`, nothing sent | live HTTP + pytest |
| The upstream provider rejects the key | The key was returned in the response body | Sanitised message + stable code | pytest |
| Open a layered PSD | Background on top, stack inverted | Content top-first, background last | source + rebuilt bundle |
| Export a text layer that wraps on canvas | One overflowing line, different baseline, tracking lost | Same wrap, baseline and tracking | self-check + rebuilt bundle |
| Distribute three layers, then undo | The distributed layout came back | The original layout comes back | source review |
| Run a second extraction while the first is running | The first result overwrote the second | The stale result is discarded | source review |
| Press Escape to dismiss the export menu | The selection was cleared and the tool reset | Only the menu closes | source review |
| Press Escape while editing a text layer | The edit was committed | The edit is discarded | source review |
| Import an archive with an internal URL | The renderer fetched it | The import is refused | source review |
| The layer panel's per-row actions | Unreachable by touch, hidden from AT | Named buttons, reachable | rebuilt bundle |

## Release build verification

### v1.5.2 — tool rail release (2026-12-11)

The tool rail was rebuilt into three groups and a **Style copy** eyedropper was added. Verified in the live browser build at 1280 × 720, with every value measured from the DOM or read off the canvas rather than taken from the source:

| Check | Expected | Measured |
| :--- | :--- | :--- |
| Rail order | 8 capture tools → Add text → Shape → Add image → Style copy → Position → Lasso tools → Line | 18 children read in order: Select, Grab object, Box grab, Brush grab, Lasso, Grab text, Erase, Pan, *separator*, Add text, Shape, Add image, Style copy, Position, Lasso tools, *separator*, Line, file input |
| Grouped controls | the two families carry `aria-haspopup="menu"` | `Shape tool, currently Rectangle` and `Lasso tools, currently Polygon lasso`, both `aria-haspopup="menu"` with `aria-expanded="false"` and a corner-triangle marker |
| Shape family | Rectangle · Circle · Triangle · Star | the Shape flyout lists exactly those four, at 108 × 148 px, opening at x 50 y 417 |
| Lasso family | Polygon lasso · AI select · Hotspots | the Lasso tools flyout lists exactly those three, at 130 × 114 px, opening at x 50 y 569 |
| Open the family | a press-and-hold or a right-click | a right-click opened the Shape flyout; a 700 ms press opened it too; `Escape` closed it (menu count 0 afterwards) |
| Current member marked | the active member is filled, the rest are not | `Rectangle` measured `rgb(24, 27, 32)` background with white text (17.26 : 1); the other three measured `rgba(0, 0, 0, 0)` with `#555e69` text (6.58 : 1 on white) |
| The slot follows the last tool | the button shows the member you used | after choosing Star the button read `Shape tool, currently Star` / `Shape — Star`; after choosing AI select the Lasso group read `Lasso tools, currently AI select` |
| Tool activation reaches the inspector | the panel shows that tool | the inspector read `Star` after the Star member was picked and `AI Select` after the AI select member was picked |
| Rail overflow | the column must not scroll | `scrollHeight − clientHeight = 0` (664 = 664); document `scrollWidth − clientWidth = 0` |
| Style copy — sample | the toast names the source layer | `Style copied from "Object 2". Click another layer to apply it — Esc cancels.` |
| Style copy — apply | the target layer changes | `Style applied to "Object 1".` and **the blue rectangle turned the sampled red on the canvas** |
| Style copy — cancel | Escape drops a held style | `Style copy cancelled.`, and the next click sampled (`Style copied from "Object 1"…`) instead of applying |
| Console | no warnings or errors | 0 entries at `warn` and `error` |
| Packaged artifacts carry the release | 1.5.2 in the asar, the bundled backend and the frontend chunk | `app.asar` contains `1.5.2` (and neither `1.5.1` nor `1.5.0`); the bundled `layercraft-backend.exe` answers `/api/health` with `"version":"1.5.2"`; the shipped page chunk contains `1.5.2`, `Style copy` and `Lasso tools` |
| Security probes on the packaged binary | the v1.5.0 fixes still hold | `GET /api/assets/ai-settings.json` → 404; `GET /api/assets/config/ai-settings.json` → 404; a foreign `Origin` → no `Access-Control-Allow-Origin`; a loopback `Origin` → allowed; `baseUrl=http://evil.example.com/v1` → 400 `invalid_base_url`; `baseUrl=http://127.0.0.1:9/v1` → 502 `provider_unreachable` with no key in the body; a stdio MCP server → 502 refused and **no `calc.exe` process was ever created** |
| Backend suite | 87/87 | 87 passed in 106.88 s |

**Defects found and fixed while this release was being built.** These were caught in the new code before it shipped, not carried over from the codebase, and they are listed here because each one would have shipped silently:

- **The eyedropper would have picked the bottom-most layer.** `pickLayerAt` walked `project.layerOrder` from the start, but that array is bottom-first — the canvas paints it in order and the PSD exporter reverses it for exactly this reason (`frontend/src/lib/export.ts:555`). The walk was corrected to `[...project.layerOrder].reverse()` (`frontend/src/components/CanvasStage.tsx:975`).
- **The eyedropper had nothing to copy.** A cutout layer carries its colour in its own pixels, and the first implementation read only `object.tint`, which is `null` for an untinted cutout — so the tool reported success while changing nothing. `frontend/src/lib/styleCopy.ts` now samples the average of the layer's opaque pixels (alpha-weighted, at a reduced size) and applies the result as a tint.
- **A React hook sat after an early return.** The style-copy callback was defined below the `if (!hydrated)` / `if (!project)` returns in `EditorShell.tsx`, which `eslint`'s `react-hooks/rules-of-hooks` rejects. The callback and its two helpers were moved above the returns, and the `project` reads were made null-safe.

### v1.5.1 — command bar release (2026-12-11)

A follow-up release that replaces the top bar's overflow menu with a horizontal command bar and closes GD-04 to GD-07. Verified in the live browser build at 1280 × 720, with every value measured from the DOM rather than read from the source:

| Check | Expected | Measured |
| :--- | :--- | :--- |
| Command order left to right | Redo · Undo · New project · Rulers · Compare original · Guides · Batch extraction · Pre-flight check · Command palette · AI assistant · MCP servers · Preferences · Shortcuts · Zoom · Reset view · Save project archive · Export PNG | x = 135, 169, 214, 248, 282, 316, 350, 384, 418, 463, 497, 531, 565, then 1012, 1050, 1088, 1126, 1236 — exact match |
| Hit target size | ≥ 32 × 32 | every command measured 32 × 32 |
| Label hidden at rest | the tooltip pseudo-element is transparent | `opacity: 0`, `content: "Redo (Ctrl+Shift+Z)"` etc. |
| Label appears on hover | `opacity: 1` | `opacity: 1` on the hovered command, and the element was no longer hovered after the pointer left |
| Tooltip legibility | 11 px / 600 on the app surface | `font-size: 11px`, `font-weight: 600`, `#15181d` on `#ffffff` |
| Accessible name for every command | present | every command carries an `aria-label`; the two toggles carry `aria-pressed` |
| Guides menu | opens, six presets, active one checked | `None ✔, Thirds, 12-column, Bleed / safe, Tri-fold, Book spine`; selecting *Thirds* applied the guide to the canvas and updated the button to `Guides, currently Thirds` |
| Zoom menu | opens, scale steps, active one checked | `Zoom in, Zoom out, 25 %, 50 %, 100 % ✔, 200 %, 400 %` |
| Menus stay on screen | inside the viewport | Guides at x 316 w 240, Zoom at x 868 w 176 — both fully inside 1280 × 720 |
| Horizontal overflow | none | `scrollWidth − clientWidth = 0` on both the document and the header |
| Duplicated action set (GD-04) | one occurrence of each extraction action | rendered canvas header = `Select a tool, then click the image.Auto grabGrab textExtract all`; properties panel body = `No layer selected.` with no buttons |
| Competing instructions (GD-07) | one instructional sentence | the canvas header's sentence is the only one |
| Console | no warnings or errors | 0 entries at `warn` and `error` |
| Packaged artifacts carry the release | 1.5.1 in the asar, the bundled backend and the frontend chunk | `app.asar` contains `1.5.1` (and no `1.5.0`); the bundled `layercraft-backend.exe` answers `/api/health` with `"version":"1.5.1"`; the shipped chunk contains both `1.5.1` and the command-bar code |
| Backend suite | 87/87 | 87 passed in 156.27 s. The first run of this release failed `test_auto_detect_objects` on the 10 s job deadline (BH-27) — the machine was running PyInstaller and electron-builder at the time; the deadline was fixed and the suite re-run clean |

### v1.5.0 — security release (2026-12-11)

The fixes were re-verified against the **packaged** backend, not only against the source tree. `backend/dist/layercraft-backend/layercraft-backend.exe` was rebuilt from the fixed source with PyInstaller 6.22.3 and launched on `127.0.0.1:8021` against a throw-away storage directory.

| Probe | Expected | Measured on the packaged binary |
| :--- | :--- | :--- |
| `GET /api/health` | reports 1.5.0 | `{"status":"ok","version":"1.5.0",…}` |
| `PUT /api/ai/settings` with a key | key masked | `200`, `"apiKey":"••••••••"` |
| `GET /api/ai/settings` | key masked | `"apiKey":"••••••••"` |
| `GET /api/assets/ai-settings.json` | 404, no secret | `404` — *Invalid asset key: only 'projects/' assets are served.* |
| `GET /api/assets/config/ai-settings.json` | 404, no secret | `404` — same message |
| `GET /api/health` with `Origin: https://evil.example.com` | origin not echoed | `Access-Control-Allow-Origin` **absent** |
| `GET /api/health` with `Origin: http://127.0.0.1:4173` | app origin allowed | `Access-Control-Allow-Origin: http://127.0.0.1:4173` |
| `POST /api/ai/chat`, `baseUrl=http://evil.example.com/v1` | 400, nothing sent | `400` — *must use https:// … localhost, 127.0.0.1 or ::1*, `code: invalid_base_url` |
| `POST /api/ai/chat`, `baseUrl=http://127.0.0.1:9/v1` | proceeds, sanitised error | `502` — *Could not reach OpenAI…*, `code: provider_unreachable`, **no key in the body** |
| `POST /api/mcp/servers/evil/test` (stdio `calc.exe`) | refused, no spawn | `502` — *Stdio MCP servers are disabled because they run a local command…* |
| `GET /api/mcp/tools` with the stdio server present | no spawn | `200`, the tool listed as *(unavailable)* with the same explanation |
| `Get-Process calc` after the stdio probes | no process | **no `calc` process existed** |
| Stored credential file location | outside the served tree | `<storage-parent>/config/ai-settings.json`; nothing in `<storage>/` |

The canary keys used in the probes (`sk-PACKAGED-CANARY-9999999999`, `sk-CANARY-LEAK-CHECK-7777777777`) were written only into the throw-away probe directory. The workspace's own `backend/config/ai-settings.json` was reset to an empty key and `backend/config/mcp-settings.json` to an empty server list, clearing the canary left by the earlier source-tree reproduction.

## Needs your decision

1. **The API has no authentication.** `main.py` installs only `CORSMiddleware`; loopback binding is the entire access control. After BH-03 a foreign web page can no longer read it, but any *local* process can. Options: (a) a per-launch token passed to the renderer through the existing preload bridge — the cheapest and most complete; (b) a Unix-socket / named-pipe transport; (c) accept loopback as the trust boundary. Recommendation: **(a)**, because the preload already carries `--api-base-url` and could carry a second argument, and it closes BH-02's residual risk even when stdio MCP is deliberately enabled.
2. **Undo granularity.** Every keystroke and every slider drag deep-clones the whole document twice — including base64 image data — and pushes a history entry, so 40 edits evict real work and the editor gets slower as the document grows. This is the largest remaining performance item and it changes the feel of the editor. Two options: (a) commit-on-blur for continuous controls plus a structural-sharing history; (b) leave it and accept the cost on large images. Recommendation: **(a)**, scoped to the text field and the sliders first.
3. **MCP stdio and the inherited environment.** With `ALLOW_STDIO_MCP=true` the child still inherits the backend's whole environment, including provider keys. Scrubbing it would break real MCP servers that need `PATH`/`SYSTEMROOT`; the alternative is an explicit allow-list of environment names. Recommendation: keep the inheritance, and document that enabling stdio MCP means the child can read the backend's environment.
4. **Whether `docker-compose.yml`'s `USE_MOCK_AI` should exist.** No code reads it, so it is a dead setting in a shipped file. Deleting it is a one-line change; keeping it invites the belief that a mock mode exists.

## Removed / cleaned code

| Item | Proof it was unused |
| :--- | :--- |
| `EditorToolbar.tsx` | Zero render sites repo-wide; only its own definition and an import |
| `ExtractionToolbar.tsx` | Zero render sites repo-wide |
| `FloatingToolbar.tsx` | Rendered only by `EditorToolbar` and `ExtractionToolbar`, both orphaned |
| `LayerPanel.tsx` | Zero render sites repo-wide |
| `StatusBanner.tsx` | Zero render sites repo-wide |
| `ToolPalette.tsx` | Its only render site was `toolPaletteElement`, defined once and never placed |
| `TopToolbar.tsx` | Zero render sites repo-wide (its types moved to `MinimalTopBar`) |
| `toolPaletteElement` block and the "Float/Dock Tool Palette" command | Toggled a palette that was never rendered |
| 14 toolbar-layout preference controls | Persisted values with no consumer; removed from the dialog, retained in storage |

## Not covered / limitations

- **No git history** — this is not a repository, so hotspot analysis by commit frequency was impossible, and the "recently changed" priority weighting could not be applied. The seal is a content hash instead.
- **`ruff`, `bandit`, `mypy`, `semgrep`, `gitleaks`, `trivy`, `axe-core` are not installed** and were not installed for this run; those checks were substituted by source review, `tsc`, `eslint`, `pytest` and the live probes. A secret scanner would be the right next addition — no secrets were found by reading, but no scanner confirmed it.
- **The PSD output was not opened in Photoshop.** The layer order was established from ag-psd's documented convention plus three independent in-repo proofs of the `layerOrder` direction; the ag-psd file was produced by the rebuilt code but not parsed back.
- **No performance measurement** — no FPS, no memory profile, no bundle analysis. The performance findings are code-level, not instrumented.
- **The blocking ONNX path, the detector cache race, the shared project document read without a lock, and the unbounded in-memory job and project maps were identified but not fixed** — each is a separate change with its own risk, and none is a security defect.
- **`font_match.py`, `inpainting.py`, `grounding.py` and `segmentation.py` still surface raw upstream error text** into job errors. Those carry their tokens in headers rather than query strings, so the exposure is materially smaller than the Google case that was fixed, but the pattern remains.
- **The export's SVG font metrics can differ from the PNG** when a family is not embedded and the renderer falls back to a generic font; the wrap points then differ.
- **The web build was verified in Chromium only.** No Safari, Firefox or WebKit run.

## Recommended follow-ups

1. Add a per-launch API token through the existing preload bridge, and close the loop on "no authentication" (see Needs your decision #1).
2. Add `ruff`, `bandit` and `mypy` to the backend toolchain, and `axe-core` to the frontend, wired into one `verify` script that runs typecheck, lint, tests and the live probes.
3. Introduce commit-on-blur and a structural-sharing history so undo is cheap (Needs your decision #2).
4. Fix the remaining event-loop and concurrency defects: the blocking ONNX pass in `grounding.py`, the detector cache written from two threads, the project document read without the lock, and the unbounded `_projects` / `_jobs` / `_batches` maps.
5. Repair the configuration drift: document `WHATFONTIS_API_URL`, `MIXFONT_API_URL`, `FAL_FLUX_FILL_MODEL`, `REPLICATE_FLUX_FILL_MODEL`, `CORS_ORIGIN_REGEX` and `APP_VERSION` in `.env.example`; remove `USE_MOCK_AI` from `docker-compose.yml`; add range validation to `max_upload_bytes` and `max_image_dimension`.
6. Give the three remaining dialogs (`McpDialog`, `AiAssistantDialog`, and the shared `dialogFocus` helper) one shared focus trap and one shared Escape handler, and move focus into the dialog on open.
7. Ship the canvas/export single-render-path work and the capability-registry contextual toolbar from the roadmap of `gap-analysis-2026-12-11.md`.
