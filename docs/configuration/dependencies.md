# Configuration resolution and dependencies

## Resolution model

```text
resolved(setting, context) =
  normalize(source_value(setting, context) ?? default(setting), setting.domain)
```

Sources are consulted in this order for browser preferences: `localStorage["layercraft.prefs.v1"]` → imported JSON (only when the user imports) → `DEFAULT_PREFERENCES`. For backend settings: process environment → `.env` → `Settings` literal default. For Electron API base: injected `window.layercraftConfig` / `additionalArguments` → `NEXT_PUBLIC_API_BASE_URL` → hardcoded loopback URL.

`normalize` is a trusted-boundary function: unknown enums and malformed values fall back to the documented default, numeric values are clamped, and unknown keys are ignored (v1 compatibility). A resolved value is not the same as an applied value: browser prefs apply on next relevant user action, backend settings require restart, Electron settings apply at launch.

## Dependency edges

| From | Edge | To | Predicate / effect |
| :--- | :--- | :--- | :--- |
| CFG-SHORTCUTS-ENABLED | gates | CFG-TOOL-SHORTCUTS | Single-key remaps are disabled when false; modifier shortcuts unaffected. |
| CFG-EXPORT-QUICK-FORMAT | affects | CFG-EXPORT-FORMAT | Main Export button resolves quick format; menu remains independent for one-off choice. |
| SURF-EXPORT-GATE | blocks-until-confirmed | CFG-EXPORT-QUICK-FORMAT | Pre-flight issues require explicit "Export anyway" confirmation for both quick and menu exports. |
| CFG-INPAINT-DEFAULT | initializes | project.inpaintMode | Applied on new upload only; existing project keeps its own value. |
| CFG-DILATION-DEFAULT | initializes | project.dilationRadius | Applied on new upload only. |
| CFG-PRINT-GUIDE | visible-if | CFG-BOOK-PAGES, CFG-PAPER-CALIPER | Book parameters are shown only for `book_spine`. |
| CFG-BOOK-PAGES × CFG-PAPER-CALIPER | computes | spine width | `spineMm = pages × caliper`, clamped to 35% of canvas width in CanvasStage. |
| CFG-BACKEND-CORS | enforced-by | asset endpoint | v0.9.1 removed hardcoded `*` so CORSMiddleware is authoritative. |
| CFG-ELECTRON-API-BASE | overrides | NEXT_PUBLIC_API_BASE_URL | Injected Electron argument wins in renderer. |
| CFG-OFFLINE-ENGINE | gates | CFG-DETECTION-PROVIDER | `offline_engine=true` → semantic text detector never built, regardless of provider (TC-OFFLINE-GATES). |
| CFG-OFFLINE-ENGINE | gates | SURF-BACKEND-PROVIDERS | Offline forces SAM2→opencv, OCR→opencv, font→google_fallback, inpaint→telea (6 consumer modules). |
| CFG-DETECTION-PROVIDER | selects-builder | CFG-DETECTION-YOLO-PARAMS | `yolo` → OnnxObjectDetector; params only read when provider == yolo. |
| CFG-DETECTION-PROVIDER | selects-builder | CFG-DETECTION-GROUNDING-PARAMS | `groundingdino`/`groundingdino_local` → text-prompt detector; params only read for those values. |
| CFG-DETECTION-PROVIDER | missing-dependency-fallback | heuristic matching | No token (cloud) or no model dir (local) → service None → deterministic heuristic, never a fabricated box. |
| CFG-SHADOW-DETECTION | enables-with | CFG-SHADOW-MAX-OFFSET | Shadow path runs only when `shadow_detection=true`; offset defines the attachment reach (TC-SHADOW-DEFAULT/OFF). |
| hard mask constraint (project) | excludes | CFG-SHADOW-DETECTION | `mask_constraint` present → shadow detection skipped for that grab. |
| CFG-BACKEND-STORAGE | contains | CFG-AI-SETTINGS, CFG-MCP-SETTINGS | Both JSON stores live under `local_storage_dir`. |
| CFG-AI-SETTINGS | read-protected-by | API key redaction | GET /api/ai/settings returns a bullet mask; raw key never leaves the server (TC-AI-SETTINGS). |
| CFG-CANVAS-GRID | affects | CanvasStage checkerboard | `showCheckerboard` prop drives the `checkerboard-bg` class; v1 documents materialize true on load, v2 honors stored value (TC-GRID-TOGGLE). |
| prefs `version` 1 → 2 | migrates | CFG-CANVAS-GRID | One-time normalization: legacy documents get `showCanvasGrid=true` (the old effective behavior), then persist as v2. |

### Removed controls (no live edges)

- **CFG-THEME** had no runtime consumer (proven by reference search). The stored key remains in the v1/v2 schema and is ignored; see DEV-THEME-01. Wiring it would require designing dark/canva palettes (product decision).
- CFG-CANVAS-GRID was removed at baseline 2 (DEV-GRID-01) but **restored with a live consumer at baseline 3** — see the edge table above.

## Cycles and conflicts

No cycles found. The only precedence conflict observed in prior audit was two simultaneous CORS sources (middleware allowlist vs. hardcoded wildcard on `/api/assets`); resolved by removing the endpoint override.

## G1 gate decision — **Pass (revalidation, 2026-12-10)**

- Reference re-pinned: LayerCraft **v1.4.0** (was 0.9.1); both baselines retained in `configuration-catalog.json` → `reference.baselines`.
- Surfaces re-inventoried: **32** entries in `surface-inventory.csv` (25 → 32); 30 visited/source-derived, 1 blocked (Electron userData), 2 removed-this-pass with reasons.
- Catalog extended: **12 → 22** settings; all critical semantics for the new detection/shadow/offline contracts resolved with evidence; AI/MCP stores carry explicit unknowns where untested.
- Dependencies mapped above; 12 new test cases registered in `test-matrix.csv` before execution.
- Unresolved risks carried forward: deployed backend values, Electron userData path, real Grounding DINO weights (unknowns recorded in catalog entries).
- Approval: DEV-THEME-01 and DEV-GRID-01 recorded as intentional G2 fixes under incremental scope (revert paths documented); wiring CFG-CANVAS-GRID is an open product decision.
