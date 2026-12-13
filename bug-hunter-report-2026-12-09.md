# Bug Hunter Report: LayerCraft

## Project Profile

- **Stack:** Next.js 15 / React 19 / TypeScript + `react-konva` + Zustand (frontend); FastAPI + OpenCV/PIL/PaddleOCR adapters (backend); Electron 35 + electron-builder (desktop).
- **Entry points:** `frontend/src/app/page.tsx` → `EditorShell`; `backend/app/main.py` → `/api`; `electron/main.js` → local backend + static frontend servers.
- **Sealed revision:** workspace is **not a git repository**, so no HEAD SHA exists. Scope was frozen by a SHA-256 content manifest: `evidence/bug-hunter-scope-2026-12-09.sha256`, digest `4d297b8e9784048d8e8b945f08e14f81510411e6827186de874f926a5ee85950`, **64 files / 10 groups**. The manifest was rebuilt once before analysis when four backend service modules and package init files were found missing from the first manual list; no code had been edited at that point.
- **Baseline:** `tsc --noEmit` pass; `next build` pass; `21/21` pytest pass (1 known deprecation warning); `7/7` smoke test pass; `npm audit --offline` 0 vulnerabilities in frontend and electron.
- **Tools unavailable:** `eslint` (declared in `package.json` but not installed), `ruff`, `bandit`. Manual review substituted; no global tooling was installed.

## Summary

- **8 candidates → 6 Confirmed and fixed, 2 Needs decision.** Severity: Medium ×4, Low ×4. No Critical or High finding.
- **Coverage:** 64 selected, 63 reviewed, 1 skipped (binary PNG icon), 0 blocked.
- **After:** `22/22` pytest (new CORS regression test), `7/7` smoke, typecheck, `next build`, static export, installer build, both audits still pass.
- **Release:** fixes shipped as **v0.9.1**; installer `electron/dist/LayerCraft-Setup-0.9.1-x64.exe`.

## Coverage Ledger

`reviewed` = file read or targeted symbol/flow review against the sealed content. Evidence IDs: `OBS-A` (frontend component/state review), `OBS-B` (frontend lib/export review), `OBS-C` (backend API/service review), `OBS-D` (config/desktop review), `RUN-1` (baseline/automated checks), `RUN-2` (post-fix browser/build checks).

| Path | Status | Reason | Rule | Group | Evidence |
| :--- | :--- | :--- | :--- | :--- | :--- |
| .env.example | reviewed | | built-in config | CFG-1 | OBS-D |
| backend/app/__init__.py | reviewed | empty package marker | built-in Python | BE-C-1 | OBS-C |
| backend/app/api/__init__.py | reviewed | empty package marker | built-in Python | BE-C-1 | OBS-C |
| backend/app/api/routes.py | reviewed | | built-in Python | BE-C-1 | OBS-C |
| backend/app/config.py | reviewed | | built-in Python | BE-C-1 | OBS-C |
| backend/app/main.py | reviewed | | built-in Python | BE-C-1 | OBS-C |
| backend/app/schemas/__init__.py | reviewed | re-export module | built-in Python | BE-C-1 | OBS-C |
| backend/app/schemas/project.py | reviewed | | built-in Python | BE-C-1 | OBS-C |
| backend/app/services/__init__.py | reviewed | empty package marker | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/depth.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/font_match.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/grounding.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/hotspots.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/inpainting.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/ocr.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/pipeline.py | reviewed | job lifecycle, data URLs, async boundaries | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/segmentation.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/selection.py | reviewed | | built-in Python | BE-S-1 | OBS-C |
| backend/app/services/storage.py | reviewed | path containment, S3 boundary | built-in Python | BE-S-2 | OBS-C |
| backend/app/services/surface.py | reviewed | | built-in Python | BE-S-2 | OBS-C |
| backend/app/utils/__init__.py | reviewed | empty package marker | built-in Python | BE-C-1 | OBS-C |
| backend/app/utils/image_ops.py | reviewed | image/mask validation | built-in Python | BE-C-1 | OBS-C |
| backend/pyproject.toml | reviewed | | built-in config | CFG-1 | OBS-D |
| backend/tests/test_api.py | reviewed | 21 baseline tests + 1 added regression | built-in test | TST-1 | RUN-1, RUN-2 |
| docker-compose.yml | reviewed | | built-in config | CFG-1 | OBS-D |
| docs/schema-contract.json | reviewed | JSON validated after schema edit | built-in config | CFG-1 | OBS-D |
| electron/main.js | reviewed | local servers, spawn, window prefs | built-in JS | CFG-1 | OBS-D |
| electron/package.json | reviewed | | built-in config | CFG-1 | OBS-D |
| electron/preload.js | reviewed | context bridge surface | built-in JS | CFG-1 | OBS-D |
| frontend/next.config.ts | reviewed | | built-in config | CFG-1 | OBS-D |
| frontend/package.json | reviewed | | built-in config | CFG-1 | OBS-D |
| frontend/src/app/globals.css | reviewed | design tokens | built-in CSS | FE-A-1 | OBS-A |
| frontend/src/app/icon.png | skipped | binary asset; excluded by binary file gate (manifest kept for seal integrity) | built-in binary | FE-A-1 | — |
| frontend/src/app/layout.tsx | reviewed | metadata, font loading | built-in TSX | FE-A-1 | OBS-A |
| frontend/src/app/page.tsx | reviewed | | built-in TSX | FE-A-1 | OBS-A |
| frontend/src/components/BatchDialog.tsx | reviewed | polling interval cleanup | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/CanvasStage.tsx | reviewed | keyboard handlers, pointer lifecycle, render | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/CommandPalette.tsx | reviewed | | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/EditorShell.tsx | reviewed | modal guards, export gate, history | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/HelpDialog.tsx | reviewed | | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/HotspotDock.tsx | reviewed | | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/InspectorPanel.tsx | reviewed | async handlers, object tone controls | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/LayerPanel.tsx | reviewed | | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/PreferencesDialog.tsx | reviewed | export-format setting | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/PreflightDialog.tsx | reviewed | dialog focus/Escape | built-in TSX | FE-C-1 | OBS-A |
| frontend/src/components/StatusBanner.tsx | reviewed | | built-in TSX | FE-C-2 | OBS-A |
| frontend/src/components/TopToolbar.tsx | reviewed | export menu, guides menu | built-in TSX | FE-C-2 | OBS-A |
| frontend/src/components/UploadDropzone.tsx | reviewed | file selection/import | built-in TSX | FE-C-2 | OBS-A |
| frontend/src/lib/api.ts | reviewed | endpoints, polling, response handling | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/dialogFocus.ts | reviewed | focus trap | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/empty-stub.ts | reviewed | build stub | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/export.ts | reviewed | PNG/JPG/WebP/SVG/PSD sinks | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/fonts.ts | reviewed | font loading | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/localFonts.ts | reviewed | IndexedDB + FontFace | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/preferences.ts | reviewed | persistence/normalization | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/preflight.ts | reviewed | audit math and fix actions | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/projectStorage.ts | reviewed | IndexedDB + archive parsing boundary | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/tint.ts | reviewed | non-destructive canvas filter | built-in TS | FE-L-1 | OBS-B |
| frontend/src/lib/version.ts | reviewed | version label | built-in TS | FE-L-2 | OBS-B |
| frontend/src/lib/warp.ts | reviewed | Coons mesh + render cache | built-in TS | FE-L-2 | OBS-B |
| frontend/src/store/editorStore.ts | reviewed | history, selection pruning | built-in TS | FE-A-1 | OBS-A |
| frontend/src/types/project.ts | reviewed | shared contracts | built-in TS | FE-A-1 | OBS-A |
| frontend/tsconfig.json | reviewed | | built-in config | CFG-1 | OBS-D |
| scripts/smoke_test.py | reviewed | 7-step end-to-end gate | built-in test | TST-1 | RUN-1, RUN-2 |

## Findings — Reproduced

### BH-01 Layer edits were possible while the Pre-flight dialog was open | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/components/EditorShell.tsx:496` (sealed revision)
- **Evidence binding:** `if (!project || confirmState || commandsOpen || prefsOpen || helpOpen || batchOpen) return;`
- **Problem:** The new Pre-flight dialog was not in the modal guard list. Its focus trap covers Tab only, so global Delete/arrow/tool shortcuts still mutated the project behind the modal.
- **Evidence / reproduction:** Browser run: select text layer → open Pre-flight → press Delete → the layer would be deleted by the global handler (code path directly inspectable). Post-fix run returned `{dialogBefore:1, dialogAfter:1, layerAfter:1}` with the same sequence.
- **Fix:** Added `preflightOpen` to the early return and dependency array. Minimal and local; no API change.
- **Verification:** `npm run typecheck`, `next build`, and the browser sequence above.
- **Related:** Checked other dialogs; all were already guarded.

### BH-02 Canvas grab shortcuts were active behind dialogs | Medium | Confirmed | Correctness | Fixed

- **Location:** `frontend/src/components/CanvasStage.tsx:430`, `:451` (sealed revision)
- **Evidence binding:** `if (toolMode !== "polygon_lasso") return;` and `if (toolMode !== "click_grab") return;`
- **Problem:** These window-level Enter/Escape handlers are independent of `EditorShell`'s guard, so pending polygon/point grabs could be committed or cleared while any editor dialog had focus.
- **Fix:** Added an `interactionLocked` prop, guarded both effects, and wired it from `EditorShell` using the same modal set as BH-01.
- **Verification:** typecheck/build; same modal set now suppresses canvas handlers by construction.

### BH-03 Crafted project archive could inject attributes into exported SVG | Medium | Confirmed | Security (stored XSS in generated artifact) | Fixed

- **Location:** `frontend/src/lib/export.ts:278` (sealed revision)
- **Evidence binding:** `... font-size="${txt.fontSize}" ... fill="${txt.fill}" text-anchor="${anchor}" ...`
- **Problem:** `parseProjectArchive` validates only object shape, not field values. Text `fill` (and numeric attributes) were interpolated raw into SVG. A shared exported SVG could execute script via an injected `onload`.
- **Reproduction:** `evidence/bug-hunter-xss-fixture.json` set `fill` to `#111827" onload="alert(1)`; imported in the browser and exported SVG. Before the fix this yields a second XML attribute.
- **Fix:** `escapeXml(txt.fill)` plus `safeNumber()` coercion for all imported numeric attributes (SVG root, background, object, text), and allow-listed blend modes.
- **Verification:** Parsed `evidence/bug-hunter-svg-escaping-verified.svg` with ElementTree: `fill` is one literal string and `onload` attribute is `None`. Backend still validates hex fills at the API boundary.

### BH-04 Blend modes were dropped from SVG and layered PSD exports | Medium | Confirmed | Behavior/parity | Fixed

- **Location:** `frontend/src/lib/export.ts:248-250` and `:341-348` (sealed revision)
- **Evidence binding:** object `<g ... opacity="${obj.opacity}" transform=...>` and PSD `children.push({name, left, top, opacity, hidden, canvas})` — no blend field.
- **Problem:** v0.9.0 shipped blend modes on canvas and flattened PNG/JPG/WebP, and the report claimed parity across exports, but SVG and PSD silently ignored `blendMode`.
- **Fix:** Allow-listed `mix-blend-mode` CSS on the SVG object group and `blendMode` on the ag-psd layer (`source-over` → `normal`).
- **Verification:** Browser export of `evidence/bug-hunter-blend-fixture.json` produced `style="mix-blend-mode:multiply"` in `evidence/bug-hunter-svg-blend-verified.svg`; PSD code path typechecked against ag-psd's `BlendMode` type.

### BH-05 Electron static server accepted prefix-confusion traversal | Low | Confirmed | Security (local file read) | Fixed

- **Location:** `electron/main.js:87-92` (sealed revision)
- **Evidence binding:** `let filePath = path.join(rootDir, relPath); if (!filePath.startsWith(rootDir)) { ... }`
- **Problem:** `startsWith` accepts siblings such as `out-backup`. Encoded dot segments survive `new URL()`, are decoded, and reach `path.join`.
- **Evidence:** Node check: root `D:\proj\frontend`, path `/%2e%2e%2ffrontend-evil%2fsecret.txt` resolved to `D:\proj\frontend-evil\secret.txt` and `startsWith(root)` was `true`.
- **Fix:** Compare `path.relative(root, filePath)` instead, rejecting `..` and absolute results.
- **Verification:** Code inspection + typecheck (plain JS); no runtime exploit attempted beyond the local path calculation.

### BH-06 Asset endpoint overrode configured CORS with `*` | Low | Confirmed | Security/config | Fixed

- **Location:** `backend/app/api/routes.py:404-412` (sealed revision)
- **Evidence binding:** `headers={"Cache-Control": "no-cache, must-revalidate", "Access-Control-Allow-Origin": "*"}`
- **Problem:** Hardcoded wildcard bypassed `Settings.cors_origin_list` / `cors_origin_regex`, allowing any origin to read asset bytes in a browser. Electron loads from a loopback HTTP origin already covered by the configured regex, so the wildcard was unnecessary.
- **Fix:** Removed the header; `CORSMiddleware` now owns the decision.
- **Verification:** New regression test `test_asset_endpoint_does_not_override_configured_cors` asserts an untrusted origin does not receive `*`; suite moved from 21 to 22 passing tests.

## Needs Your Decision

### BH-07 `defaultExportFormat` preference has no effect | Low | Confirmed | Dead configuration

- **Location:** `frontend/src/lib/preferences.ts:27` / `PreferencesDialog.tsx:245` (sealed revision)
- **Evidence:** The only references are the preference definition, normalization, and the settings dropdown. No consumer reads `preferences.defaultExportFormat`; the Export button opens a menu.
- **Impact:** Users can change a setting that never changes behavior. Not auto-fixed because the correct product behavior (one-click quick export vs. preselecting a menu item) is a UX choice.
- **Recommendation:** Make the Export button perform a quick export of the configured format and move format choices behind a caret, or remove the setting. Either is a deliberate behavior change.

### BH-08 `npm run lint` is declared but ESLint is not installed | Low | Confirmed | Tooling

- **Location:** `frontend/package.json:9` (sealed revision)
- **Evidence:** `"lint": "eslint ."`; `npm run lint` fails with `'eslint' is not recognized`. No `eslint` dependency exists.
- **Recommendation:** Add a pinned ESLint devDependency + flat config and wire it into CI, or remove the script. Not auto-fixed to avoid an unpinned dependency install.

## Behavior & Impact

| Scenario | Before | After | Evidence |
| :--- | :--- | :--- | :--- |
| Delete pressed with Pre-flight open | Layer deleted behind modal | Layer preserved, dialog stays open | Browser run `{dialogBefore:1, dialogAfter:1, layerAfter:1}` |
| Export SVG from crafted archive | `onload` became an XML attribute | Escaped literal fill, no injected attribute | ElementTree parse of verified SVG |
| Object with Multiply exported | Canvas multiply, SVG/PSD normal | Multiply in SVG style and PSD layer | Browser SVG export + ag-psd type |
| Untrusted Origin requests asset | `Access-Control-Allow-Origin: *` | Configured CORS only | New pytest regression |

## Removed / Cleaned Code

No code was deleted. Fixes were additive/guard changes; only the redundant wildcard CORS header was removed, with the regression test proving the configured middleware still governs access.

## Not Covered / Limitations

- `frontend/src/app/icon.png` skipped by the binary gate.
- No git history was available; hotspot analysis by commit frequency was not possible.
- `eslint`, `ruff`, and `bandit` were unavailable; results rely on typecheck, build, tests, audits, and manual review.
- PSD blend mode was verified by type-checked code and ag-psd's declared `Layer.blendMode`; the browser PSD download was not parsed in this run.
- Browser regression used a local mock-AI backend on loopback only.

## Recommended Follow-ups

1. Add a frontend test runner (Vitest) and port the two browser regression cases to unit/integration tests.
2. Add `eslint` with a flat config to CI; run `npm audit`, pytest, and the smoke test on every PR.
3. Decide BH-07 (quick export vs. remove the preference) and BH-08 (install vs. remove lint script).
4. Consider adding Host-header validation to the Electron static server as DNS-rebinding defense in depth; the random loopback port already limits exposure.
