# Configuration Parity Report — LayerCraft

## Baseline 6 — 2026-12-11 (v1.5.2, tool-rail release) — **PASS with 3 standing deviations**

A short pass over the same scope as baselines 4 and 5, run alongside the v1.5.2 UI release. No setting was added, removed or re-scoped; the pass verified that the rebuilt tool rail did not introduce an inert surface, an unnamed control, a duplicated action or a new value that nothing consumes.

### What this pass found

| Finding | Resolution | Evidence |
|---|---|---|
| The shape family was split between the rail and an overflow menu — Rectangle and Ellipse were visible, Triangle and Star were hidden behind "More tools" | **Resolved by restructuring**: one Shape control holds Rectangle · Circle · Triangle · Star, with a flyout opened by a press-and-hold or a right-click | TC-RAIL-GROUP-01 (live browser, DOM-measured) |
| The lasso family shared the overflow menu with the shapes, so no affordance told the user which tools belonged together | **Resolved by restructuring**: one Lasso tools control holds Polygon lasso · AI select · Hotspots, placed at the end of the main toolbar | TC-RAIL-ORDER-01, TC-RAIL-GROUP-01 |
| The rail's "More tools" menu was the second overflow control in the app | **Fixed**: the menu is deleted; the inspector's "More layer properties" is now the only overflow affordance — closes GD-05 in full | TC-RAIL-ORDER-01 |
| The rail's buttons carried no state for a grouped tool — the slot did not say which member was live | **Fixed**: each grouped control names its current member (`Shape tool, currently Rectangle`) and carries `aria-haspopup="menu"`, `aria-expanded` and `aria-pressed` | TC-RAIL-GROUP-01 |
| Nothing could copy one layer's look onto another | **Added and fixed**: a Style copy eyedropper samples a layer's colour, stroke and opacity and applies them to another layer; for a cutout the colour is sampled from the layer's own pixels and applied as a tint | TC-STYLE-COPY-01 |

### G1 — Discovery and contract completeness — **PASS**

- Settings: **26** (unchanged since baseline 4). The rail restructure is a *surface* change, and the Style copy tool introduces no configurable value — its behaviour is fixed, not preference-driven.
- Surfaces: 41 → **44** (`SURF-TOOL-RAIL`, `SURF-SHAPE-FLYOUT`, `SURF-STYLE-COPY`).
- The catalogue, the surface inventory and the matrix are re-synced: 26 settings / 44 surfaces / 60 matrix rows, and the catalogue's reference version tracks 1.5.2.

### G2 — Every advertised control has a real consumer — **PASS**

Every rail button is wired to a real handler or to a real flyout. The two grouped controls hold no decorative member: picking a member calls the same handler the old individual buttons did, and the members are the app's real tools — the four `ShapeKind` values that `ShapeDescriptor.kind` can carry. Style copy is wired to a real sampler and a real apply step; its `C` shortcut is registered in `DEFAULT_TOOL_SHORTCUTS` and is listed in the Preferences shortcut table, so it is not a hidden binding.

### G3 — Behavioural verification matrix — **PASS**

- Matrix: 56 → **60 rows** (4 added this pass). All executed; 0 failed, 0 blocked.
- Backend: **87/87 pytest**.
- Frontend: `tsc --noEmit` clean; `eslint` 0 errors / 8 warnings.
- Live checks at 1280 × 720 in Chromium: the rail order read from the DOM; the Shape and Lasso flyouts opened by a right-click and by a 700 ms press and closed with Escape; the current member marked at 17.26 : 1 against 6.58 : 1 for the others; the Style copy round trip measured on the canvas; `scrollHeight − clientHeight = 0` on the rail; zero horizontal document overflow; zero console warnings or errors.
- Packaged: `app.asar` carries 1.5.2 (and neither 1.5.1 nor 1.5.0); the bundled backend answers `/api/health` with `"version":"1.5.2"`; the v1.5.0 security probes were re-run against the packaged binary and still hold.

### Deviations (standing from baseline 4, unchanged)

`DEV-MCP-STDIO-01`, `DEV-CRED-DIR-01`, `DEV-BASEURL-HTTPS-01` all still stand; none of them was touched by this release.

---

## Baseline 5 — 2026-12-11 (v1.5.1, command-bar release) — **PASS with 3 standing deviations**

A short pass over the same scope as baseline 4, run alongside the v1.5.1 UI release. No setting was added, removed or re-scoped; the pass verified that the new command bar did not introduce an inert surface, an unnamed control or a duplicate action.

### What this pass found

| Finding | Resolution | Evidence |
|---|---|---|
| The top bar's overflow menu held thirteen commands in one vertical list, under three section headings | **Resolved by restructuring**: the commands are now a horizontal icon-only command bar in the top bar, in usage order, with hover/focus labels; only Guides and Zoom keep a dropdown | TC-COMMAND-BAR-01..03, TC-ACTION-DEDUP-01 (live browser, DOM-measured) |
| Two differently named commands ran the same handler (`Reset view` and the zoom strip's "Fit to view" both called `onFitView`) | **Fixed**: zoom steps now change scale only; `Reset view` is the single command that sets 100 % and re-centres | TC-COMMAND-BAR-03 (live browser) |
| The extraction actions were offered in two places under two vocabularies | **Fixed**: one home (the canvas header) under one vocabulary (`Auto grab` / `Grab text` / `Extract all`) — closes GD-04 | TC-ACTION-DEDUP-01 |
| Two overflow controls still used the bare word "More" | **Fixed**: they now name their region — `More tools` (tool rail) and `More layer properties` (properties panel) — closes GD-05 | TC-COMMAND-BAR-01 |

### G1 — Discovery and contract completeness — **PASS**

- Settings: **26** (unchanged from baseline 4). No new setting was needed: the command bar is a *surface*, not a setting, and it introduces no configurable value.
- Surfaces: 39 → **41** (`SURF-COMMAND-BAR`, `SURF-ZOOM-MENU`).
- The catalogue, the surface inventory and the matrix are re-synced: 26 settings / 41 surfaces / 56 matrix rows, and the catalogue's reference version tracks 1.5.1.

### G2 — Every advertised control has a real consumer — **PASS**

Every command in the bar is wired to a real handler, and every command carries an `aria-label` so the name is never hover-only. The tooltip is the label, not the only copy of it.

### G3 — Behavioural verification matrix — **PASS**

- Matrix: 52 → **56 rows** (4 added this pass). All executed; 0 failed, 0 blocked.
- Backend: **87/87 pytest**.
- Frontend: `tsc --noEmit` clean; `eslint` 0 errors / 8 warnings.
- Live checks at 1280 × 720 in Chromium: command order and 32 × 32 target sizes measured from the DOM; tooltip `opacity` 0 at rest and 1 on hover, hidden again on leave; Guides and Zoom menus opened and verified entry by entry; a guide selection applied to the canvas and updated the button label; zero horizontal overflow; the canvas header contains each extraction action exactly once and the properties panel none; zero console warnings or errors.

### Deviations (standing from baseline 4, unchanged)

`DEV-MCP-STDIO-01`, `DEV-CRED-DIR-01`, `DEV-BASEURL-HTTPS-01` all still stand; none of them was touched by this release.

---

## Baseline 4 — 2026-12-11 (v1.5.0, security-hardening release) — **PASS with 3 registered deviations**

A configuration-first pass over the same scope as baseline 3 (`docs/configuration/scope.md`), run alongside the 2026-12-11 bug hunt. Three settings were added, the asset-serving contract was closed, and the catalogue's drift was repaired.

### What this pass found

| Finding | Resolution | Evidence |
|---|---|---|
| The asset endpoint served the stored AI provider API key in cleartext | **Fixed**: the served subtree is now `projects/` only, and the credential files live in a sibling `config/` directory outside the served root | TC-ASSET-SCOPE-01..03, TC-CRED-MOVE-01..03 (pytest + live HTTP) |
| The shipped desktop launcher set `CORS_ORIGINS="*"`, so any web page could read the local backend with credentials | **Fixed**: the wildcard assignment is deleted, and `cors_origin_list` drops a `*` even if one is set | TC-CORS-NO-WILDCARD, TC-CORS-FOREIGN-ORIGIN, TC-CORS-NO-WILDCARD-LAUNCHER, TC-CORS-APP-ORIGIN |
| A stdio MCP server ran an arbitrary user-supplied command, unauthenticated | **Fixed**: stdio spawning is opt-in via `ALLOW_STDIO_MCP=true` (new setting `CFG-MCP-STDOIO`) | TC-MCP-STDIO-01..03 |
| An unvalidated provider `baseUrl` received the `Authorization` header, and the Google key was echoed back inside upstream error text | **Fixed**: an https-only allow-list with a loopback exception for local providers, the key moved to a header, and upstream error bodies are sanitised | TC-BASEURL-01..04, TC-KEY-NO-LEAK-01..02 |
| Image dimensions were checked after a full decode, and a decompression bomb returned 500 | **Fixed**: dimensions are read from the header before any decode; the bomb maps to 400 | TC-IMAGE-BOUNDS-01..02 |
| 14 advertised toolbar controls (orientation, X/Y, docked, collapsed for every toolbar) had no consumer in the minimal workspace | **Fixed**: the Preferences dialog now advertises only the Layers visibility toggle; the stored keys still load without error | TC-PREF-TOOLBARS (source-derived) |
| The catalogue referenced two setting IDs that did not exist, listed seven test IDs that matched no test name, and was pinned to 1.4.0 while the code said 1.4.1 | **Fixed**: catalogue now carries 25 settings, the reference version tracks the release, and the matrix rows are the ones actually executed | `configuration-catalog.json`, `test-matrix.csv` |
| The build version was fetched but never displayed: `/api/health` returns it into a typed-but-unused field, and `APP_VERSION` / `APP_BUILD` / `APP_VERSION_LABEL` had no consumer at all | **Fixed**: the Preferences diagnostics panel now renders both the backend version and the app version, and the app line stays visible when the backend is unreachable | BH-25, `SURF-VERSION-DISPLAY`, `TC-VERSION-DISPLAY-01` |

### G1 — Discovery and contract completeness — **PASS**

- Settings: 22 → **25** (`CFG-STORAGE-ROOT`, `CFG-CREDENTIAL-DIR`, `CFG-MCP-STDOIO`), each with a typed domain, an explicit default, a scope, a resolution model, a failure behaviour, a compatibility note, evidence and test IDs.
- Surfaces: 32 → **39** (`SURF-ASSET-SERVE`, `SURF-CRED-FILES`, `SURF-MCP-STDIO`, `SURF-PROVIDER-URL`, `SURF-VERSION-DISPLAY`, `SURF-PACKAGED-BACKEND`, `SURF-PACKAGED-APP`).
- Dependencies: `CFG-STORAGE-ROOT` → `CFG-CREDENTIAL-DIR` → `CFG-AI-SETTINGS` / `CFG-MCP-SETTINGS`, and `CFG-MCP-STDOIO` → `CFG-MCP-SETTINGS`. No cycles.
- Unknowns carried forward unchanged and not counted as passes: Grounding DINO weights; real SAM 2 / LaMa / FLUX provider behaviour.

### G2 — Every advertised control has a real consumer — **PASS (1 defect found → 1 fixed)**

The 14 toolbar-layout controls that had no consumer were **removed from the dialog** rather than left inert — the same disposition the v1.4.0 pass applied to the theme select and the transparency-grid checkbox. Stored values still load, so no existing preference file breaks.

### G3 — Behavioural verification matrix — **PASS**

- Matrix: 27 → **52 rows** (25 added this pass). All executed; 0 failed, 0 blocked.
- Backend: **87/87 pytest** (53 baseline + 34 new regression tests in `backend/tests/test_security_regressions.py`).
- Frontend: `tsc --noEmit` clean; `eslint` 0 errors / 10 warnings.
- Live checks against an isolated backend instance: credential files 404, foreign origin not echoed, app origin echoed, stdio MCP refused with 502, unsafe base URL rejected with 400, oversized image 400.
- **Release build checks (added at packaging time).** The same hardening was re-verified against the *shipped* artefacts, not only the source tree:
  - The PyInstaller backend, rebuilt from the fixed source and launched on an isolated port, returns 404 for both credential paths, does not echo a foreign `Origin`, refuses a non-loopback `http://` provider base URL with `400 invalid_base_url` before any request, refuses a stdio MCP server with 502 **without ever creating the `calc.exe` process**, and writes its credential file to `<storage-parent>/config/`.
  - The packaged desktop app boots its own bundled backend and answers `/api/health` with `"version":"1.5.0"`; its window title reads *Ai Magic Grab v1.5.0 · build 2026.12.11*; and `%APPDATA%\ai-magic-grab-desktop\config\` is created beside `storage\`, confirming the fixed credential layout survives packaging.
  - The build version is now rendered in the app (BH-25): the Preferences diagnostics panel shows `Backend: <version>` and `App: v<version> · build <build>`. The backend already returned the version and the frontend already held the constants, but nothing displayed either, so the web build had no version anywhere.

### Deviations registered this pass (revertible)

| ID | Change | Risk | Approval status |
|---|---|---|---|
| DEV-MCP-STDIO-01 | stdio MCP spawning is opt-in | An existing stdio server stops connecting until `ALLOW_STDIO_MCP=true` is set and the app restarts | Assumed under incremental scope — the refusal message names the flag |
| DEV-CRED-DIR-01 | Credential files moved to a sibling `config/` directory | The old path no longer exists | Assumed under incremental scope — a legacy file is moved automatically on first start |
| DEV-BASEURL-HTTPS-01 | Provider base URLs must be `https://` (loopback `http://` excepted) | A saved `http://` LAN base URL for a remote provider is rejected with 400 | Assumed under incremental scope — the rejection states the rule |

### Residual risks / follow-ups (baseline 4 list)

1. **No authentication on the API at all** — `main.py` installs only `CORSMiddleware`; loopback binding is the sole control. Adding auth is a product decision beyond this pass.
2. **`.env.example` drift** — `WHATFONTIS_API_URL`, `MIXFONT_API_URL`, `FAL_FLUX_FILL_MODEL`, `REPLICATE_FLUX_FILL_MODEL`, `CORS_ORIGIN_REGEX` and `APP_VERSION` exist in `Settings` but are not in `.env.example`; `docker-compose.yml` sets `USE_MOCK_AI`, which no code reads.
3. **`max_upload_bytes` and `max_image_dimension` have no range validation** in `Settings`, unlike six other numeric fields.
4. **The catalogue's `testIds` still use the old `TC-…` naming style**, while the executed tests carry their function names — the mapping is recorded in the matrix but the two vocabularies are not unified.
5. **Other upstream adapters still surface raw error text** into job errors (`font_match.py`, `inpainting.py`, `grounding.py`, `segmentation.py`); those carry their tokens in headers rather than query strings, so the risk is materially lower than the Google case that was fixed.

---

## Baseline 3 — 2026-12-10 (v1.4.1, defect-closure release) — **PASS with 1 standing deviation**

Closes every open item from baseline 2's follow-up list:

| Follow-up | Resolution | Evidence |
|---|---|---|
| Grid toggle product decision (DEV-GRID-01) | **Wired**: checkbox restored, CanvasStage `showCheckerboard` prop, v1→v2 prefs migration materializes the old always-on value so no user loses their grid | TC-GRID-TOGGLE + TC-PREFS-LEGACY-KEYS (runtime browser) |
| YOLO threshold vary-tests | **Added**: env→detector attribute flow, `_nms` keep-set varies with IoU, confidence gate at >max, 6/6 range violations rejected | TC-YOLO-PARAMS, TC-SETTINGS-RANGE (pytest) |
| BH-08 broken lint script | **Fixed**: ESLint 9 + flat config + pinned plugins installed; `npm run lint` exits 0 (0 errors / 16 style warnings) | TC-LINT-SCRIPT |
| Electron API-base packaged observation | **Performed**: packaged 1.4.1 exe launched with CDP; renderer config + health + window title observed (see evidence EV-CFG-13) | packaged smoke |
| Rulers source-derived only | **Promoted to observed**: Ctrl+R toggle verified in browser | TC-RULERS-TOGGLE |
| Grounding DINO weights | **Blocked** (unchanged): needs a validated ONNX export + tokenizer; adapter decode remains unit-tested only | catalog `unknowns` |

- Backend: **53/53 pytest**; frontend: tsc clean, lint clean, `next build` clean.
- Matrix: **27/27 rows passed** (0 failed / 0 blocked).
- Standing deviations: **DEV-THEME-01** (theme select removed — intentional, single-light-theme design); DEV-GRID-01 superseded (history retained); DEV-QUICK-01 shipped.

---

## Baseline 2 revalidation — 2026-12-10 (v1.4.0) — **PASS with 2 registered deviations**

- **Scope:** `docs/configuration/scope.md` (32 inventoried surfaces) · `configuration-catalog.json` (22 modeled settings)
- **Method:** CFRE gates G1 → G2 → G3; evidence in `evidence-index.json`, tests in `test-matrix.csv`.
- **Previous baseline:** the v0.9.1 report is preserved verbatim below; nothing in it was overwritten.

### G1 — Discovery & contract completeness — **PASS**

- Reference re-pinned to **v1.4.0**; both baselines retained in `reference.baselines`.
- Surfaces: 25 → **32**; traversal = 32/32 reached (19 visited, 10 source-derived with reason, 2 removed-this-pass with reason, 1 blocked with reason; 0 unvisited).
- Catalog: 12 → **22** settings; **22/22 structurally complete** (domain, default, scope, resolution, behavior, failure behavior, evidence, test IDs). 3 entries carry explicit `unknowns` (Grounding DINO weights, YOLO threshold vary-tests) — unknowns are not counted as passes.
- New dependencies mapped: offline-engine gates (2), detection-provider builder selection (3), shadow enable/exclude (2), AI/MCP storage (3). No cycles.

### G2 — Every advertised control has a real consumer — **PASS (2 defects found → 2 fixed)**

Consumer-trace audit across all preferences and backend settings found **two inert controls**, both in Preferences:

1. **Workspace Theme select** — persisted, never applied (app hardcodes light; single shared CSS palette). → removed, **DEV-THEME-01**.
2. **Show transparency grid backdrop checkbox** — persisted, claimed EditorShell consumer absent since the rebuild (0 references). → removed, **DEV-GRID-01**; checkerboard is always-on.

All other settings trace to real consumers (backend: 6-module offline gate, detection builders, shadow pipeline, health report; frontend: rulers ×5, toolbars ×9, quick export, guides, etc.). Denominator: 2 advertised-but-inert found → 2 fixed → **0 open**.

### G3 — Behavioral verification matrix — **PASS**

- Matrix: 10 → **22 rows; 22 passed, 0 failed, 0 blocked, 0 skipped** (denominator = planned rows).
- New executions this pass (all 2026-12-10): `TC-ENV-DOCS-MATCH` (43 documented keys = code defaults, 0 drift), `TC-SETTINGS-ENUM` (7/7 invalid enums rejected), `TC-OFFLINE-GATES`, `TC-HEALTH-PROVIDERS`, `TC-SHADOW-DEFAULT`, `TC-SHADOW-OFF`, `TC-CONTROLS-REMOVED` (runtime browser + screenshot evidence), `TC-PREFS-LEGACY-KEYS`, plus re-execution of the full suite (**44/44 pytest**) which carries `TC-PIPELINE-OFFLINE`, `TC-GDINO-DECODER`, `TC-AI-SETTINGS`, `TC-MCP-CRUD`, `TC-CORS-NO-WILDCARD`, `TC-ENV-DEFAULTS`.
- Live observation: `/api/health` at v1.4.0 reports the configured provider set (EV-CFG-11).
- Frontend: `tsc --noEmit` clean, `next build` clean (EV-CFG-11).

### Settings with behavioral evidence vs source-only

| Class | Count | Notes |
|---|---|---|
| observed (test or runtime) | 18 / 22 | includes both removed controls |
| source-derived only | 4 / 22 | CFG-SHORTCUTS-ENABLED, CFG-TOOL-SHORTCUTS, CFG-DILATION/INPAINT/PRINT/BOOK/CALIPER (browser prefs normalized but not individually matrix-tested), CFG-ELECTRON-API-BASE |
| with direct test IDs | 12 / 22 | |
| risk high | 2 / 22 | CFG-BACKEND-CORS, CFG-AI-SETTINGS — both tested (TC-CORS-NO-WILDCARD, TC-AI-SETTINGS) |

### Failure-mode coverage

Missing key → default ✅ (TC-ENV-DOCS-MATCH, TC-QUICK-DEFAULT) · unknown enum → rejected at startup ✅ (TC-SETTINGS-ENUM) or normalized in browser prefs ✅ (TC-QUICK-INVALID) · missing dependency → heuristic fallback ✅ (TC-OFFLINE-GATES) · corrupt settings file → defaults ✅ (source: AISettingsStore/MCPManager) · toggle-off path ✅ (TC-SHADOW-OFF) · legacy stored keys → retained, no crash ✅ (TC-PREFS-LEGACY-KEYS).

### Deviations (registered, revertible)

| ID | Change | Risk | Approval status |
|---|---|---|---|
| DEV-QUICK-01 (baseline 1) | Export split button performs quick format | low | shipped & verified |
| DEV-THEME-01 | Workspace Theme select removed | low | assumed under incremental scope — **parent may ratify or revert** (restore select block) |
| DEV-GRID-01 | Transparency-grid checkbox removed | low | assumed under incremental scope — **parent may ratify or revert**; wiring the toggle (default-on) is an open product decision |

### Residual risks / follow-ups (baseline 2 list — status at baseline 3)

1. **CFG-ELECTRON-API-BASE** — closed by packaged CDP smoke (baseline 3).
2. **Grounding DINO weights** — still blocked (no validated ONNX export bundled); adapter decode unit-tested only.
3. **CFG-DETECTION-YOLO-PARAMS** thresholds — closed by TC-YOLO-PARAMS (baseline 3).
4. Browser prefs without matrix rows — rulers promoted (TC-RULERS-TOGGLE); remaining low-risk prefs (shortcuts, dilation, inpaint, print/book) stay source-derived.
5. **CFG-CANVAS-GRID wiring** — closed at baseline 3 (TC-GRID-TOGGLE).

---

## Baseline 1 — 2026-12-09 (v0.9.1) — historical record

### Gate Results

#### G1 — Contract completeness & resolution modeling — **PASS**

- 12/12 settings have a typed domain, an explicit default, a declared scope, and a resolution/precedence model (`configuration-catalog.json`).
- Cross-setting dependencies are declared (e.g. `CFG-BOOK-PAGES` × `CFG-PAPER-CALIPER` compute `spineMm`; `CFG-SHORTCUTS-ENABLED` gates `CFG-TOOL-SHORTCUTS`; `CFG-EXPORT-QUICK-FORMAT` requires-for-effect `SURF-EXPORT-GATE`).
- Denominator: 12 settings modeled / 25 surfaces inventoried (non-setting surfaces are runtime plumbing, not user-facing configuration).

#### G2 — Every advertised control has a real consumer — **PASS**

- The one inert control found (`defaultExportFormat`, DEV-QUICK-01) was closed by shipping the quick-export consumer: the main Export split button now performs the configured format directly (`TopToolbar.tsx`, `EditorShell.handleExport`).
- No remaining advertised-but-inert configuration surface was found across the 12 settings.
- Denominator: 1 inert control found → 1 fixed → 0 open.

#### G3 — Behavioral verification matrix — **PASS**

- 10/10 matrix rows executed and recorded in `test-matrix.csv` (8 quick-export + 2 backend):
  - **TC-QUICK-DEFAULT** — absent localStorage key resolves to PNG; toolbar shows "Quick export PNG".
  - **TC-QUICK-ALL-ENUMS** — all six domain values produce a matching download (`.png`, `.jpg`, `.webp`, `.psd`, `.svg`, `@2x.png`).
  - **TC-QUICK-PERSIST** — `defaultExportFormat: "webp"` survives reload from `layercraft.prefs.v1`.
  - **TC-QUICK-IMPORT** — fixture JSON with `defaultExportFormat: "svg"` imports, normalizes, drives "Quick export SVG"; unknown keys ignored.
  - **TC-QUICK-INVALID** — stored `"bogus-format"` falls back to PNG with no crash.
  - **TC-QUICK-RESET** — Reset restores built-in PNG default after PSD was active.
  - **TC-QUICK-GATE** — with a preflight fail issue (2.16× scale, ≈139 DPI), quick export shows "Pre-flight found issues · 1 blocking"; Cancel produces no download; "Export anyway" downloads.
  - **TC-QUICK-EMPTY** — with zero layers the quick export button is disabled.
  - **TC-CORS-NO-WILDCARD** — asset endpoint no longer overrides configured CORS; pytest 22/22.
  - **TC-ENV-DEFAULTS** — backend defaults (15 MiB / 4096 px) match documented limits; pytest baseline.
- Denominator: 10 planned rows → 10 passed → 0 failed / 0 skipped.

#### Failure-mode coverage (G3 extension)

- Missing key → default (DEFAULT) ✅
- Unknown enum → default + no crash (INVALID) ✅
- Untrusted import → normalized + unknown fields dropped (IMPORT) ✅
- Safety gate interaction honored (GATE) ✅
- Empty-state guard honored (EMPTY) ✅

#### Residual risks / follow-ups

- `CFG-ELECTRON-API-BASE` remains **source-derived only** (no packaged-app runtime observation); risk medium, next natural verification is a packaged smoke test.
- TC-QUICK-GATE exercised the fail path with a DPI issue; warn-only paths (safe zone, contrast) use the same gate branch by construction (`preflightReport.issues.length > 0`).

#### Artifact status

- Configuration work shipped under v0.9.1; static export and Electron installer were rebuilt after the quick-export consumer landed (see README changelog).
