# Ai Magic Grab — Five-Skill Interface Audit & Repair

**Date:** 2026-12-20
**Scope:** `frontend/` (Next.js editor shell loaded by Electron and the live web build) + the uncommitted 3D-removal change set in `frontend/` and `backend/`.
**Method:** Playwright on the running app (1440 / 1280 / 1024 / 768 / 375 / 320 px), computed-style and geometry extraction, exact OKLCH→sRGB WCAG 2.2 math, source inspection, `tsc --noEmit`, ESLint, `NEXT_EXPORT=true npm run build`, and `pytest` (backend).
**Evidence folder:** `audit-output/ui-audit-2026-12-20/` (screenshots, `metrics-*.json`, `contrast.mjs`).

Skills applied in order: creative-design-ui-ux → typography-master → graphic-design-color → graphic-design-grid-system → bug-hunter.

---

## 1. Creative Design UI/UX

**Verdict before:** functional, dense, and mostly disciplined; defects concentrated in narrow-width composition, layer-row interaction states, and keyboard operability of canvas-created text.
**Weighted score (heuristic, verified items only):** 74 → **88** / 100 after repairs.

| # | Sev | Component | Problem (observed) | Consequence | Fix applied | Status |
|---|-----|-----------|--------------------|-------------|-------------|--------|
| UI-1 | Critical | Top bar ≤375 px | At 320 px the Export control was clipped ("Ex…" cut by the viewport edge); layers toggle abutted the logo. | Primary action unreachable at 320 CSS px (WCAG 1.4.10 reflow). | Reset view / Fullscreen / Save archive now `max-sm:hidden`; Layers + Properties toggles + Export remain. Measured chevron right edge: 308 px on a 320 px viewport. | Fixed, verified |
| UI-2 | High | Add-text flow | "Add text → click canvas → type" never reached the textarea; keystrokes fired single-key tool shortcuts (e.g. `o` → Object Hotspots) and the editor closed. | Core text workflow silently failed. | See Bug B1. | Fixed, verified |
| UI-3 | High | Layer rows | On hover the 5 inline action buttons squeezed the name to "Y…" (`max-w-32` vs 128 px of icons). | Layer identity lost exactly when acting on it. | Eye is persistent (state visibility); Forward/Backward/Lock/Delete float over the row with a fade on hover/focus/touch. | Fixed, verified |
| UI-4 | High | Top bar | Undo and Redo rendered in reverse order (Redo left of Undo). | Violates editor convention and the Ctrl+Z / Ctrl+Shift+Z pairing. | Order swapped to Undo → Redo. | Fixed, verified |
| UI-5 | Medium | Contextual toolbar | At 1024 px with both panels open the hint truncated to a one-glyph sliver. | Reads as a rendering bug. | Bar is a container (`@container`); hint shows only at ≥34 rem of bar width (hidden at 1024, shown at 768/1440). | Fixed, verified |
| UI-6 | Medium | Layers panel | Header read "Layers 1" while the body said "No layers yet." | Contradictory state. | Empty copy → "No editable layers yet. / Grab an object or text to add one." | Fixed, verified |
| UI-7 | Medium | Toast | Fixed `bottom-4 right-4` covered the inspector's lower controls; success toasts never cleared. | Hid the fields being edited; stale notices. | Centred at bottom over the canvas, width capped to viewport; success auto-dismisses after 6 s; errors persist. | Fixed (code), verified visually |
| UI-8 | Medium | Layer rows / Background | Background row had no Enter/Space handler; its eye button had no accessible name. | Keyboard and screen-reader users could not select or name the control. | `onKeyDown` added; `aria-label` added. | Fixed |
| UI-9 | Medium | Tool rail | Add-image, Position and Edit-history buttons stayed 32 px on touch while neighbours were 44 px; rail did not scroll on short windows. | Inconsistent target sizes. | `max-sm:h-11 max-sm:w-11` applied to all three. Rail scrolling on very short viewports remains open. | Partially fixed |
| UI-10 | Low | Tool rail | "Position" used the 3D `Move3d` icon after 3D removal. | Misleading metaphor. | Replaced with `Move`. | Fixed |

Strengths kept: single primary CTA (Export), 3 button heights only (28/32/40), focus trap in dialogs, bottom-sheet drawers at <sm, reduced-motion rule, no horizontal overflow at 1280/1024/768/375/320.

---

## 2. Typography (typography-master)

| ID | Location / state | Evidence | Impact | Repair | Status |
|----|------------------|----------|--------|--------|--------|
| TYPO-09 / 24 | EditHistoryDialog, StepTimelineDialog, BackgroundVariationsStrip | 17 occurrences of `text-[10px]` / `text-[11px]` (10–11 px) despite `globals.css` declaring a 12 px floor. | Below the declared scale; hard to read at default zoom. | All → `text-xs` (12 px); `leading-3` → `leading-4`. 0 occurrences remain. | Fixed |
| TYPO-16 | 26 uppercase labels + `.amg-caps` + `.mcode-tip` | Uppercase 12 px metadata tracked at 0.05 em (or 0 when the class was misspelled). | Small caps fuse; inconsistent rhythm between dialogs. | Tracking → 0.08 em everywhere (`tracking-[0.08em]`); tooltip raised from 11 px/14 to 12 px/16, weight 600→500. | Fixed |
| TYPO-09 | 7 files (`ColorWheelDialog`, `HotspotDock`, `InspectorPanel`, `PreferencesDialog` ×4, `MinimalTopBar`) | Class name `tracking-widerr` — invalid utility, zero letter-spacing. | Silent no-op; inconsistent headers. | Corrected (count now 0). | Fixed |
| TYPO-05 | `globals.css` `@theme` | `--text-base: 14px` duplicated `--text-sm: 14px`; documented scale is 12/14/16/20/24. | Two names, one size; dialog titles had no step above body. | `--text-base: 16px`; 8 dialog titles now 16 px bold. | Fixed, verified in Preferences screenshot |
| — | Numerals, wrapping, language | `input[type=number]`, `.font-mono` use `tabular-nums`; no hard-coded prose breaks; UI is English-only (no Devanagari/Nepali copy in the shell). | — | PASS (inspection) | — |

Measured rendered sizes in the shell: 12 px (labels, metadata, controls) and 14 px (body/hints); weights 400/500 in the shell, 700 only on dialog titles.

---

## 3. Color (graphic-design-color)

Exact WCAG 2.2 ratios from `contrast.mjs` (OKLCH → sRGB, no rounding up).

| ID | Severity | Token / pair | Current | Result | Fix | New metric |
|----|----------|--------------|---------|--------|-----|------------|
| A09 / P01 | HIGH | `--accent-text` (primary-600 `#0f74c5`) on canvas `#f2f5f9` | 4.44:1 | Fails 4.5:1 for text (AiAssistant note box, Batch chips). | `--accent-text: var(--primary-700)` `#005fad` | 6.34:1 panel · 5.93:1 canvas · 5.36:1 hover |
| P03 | HIGH | Layer-row hover `bg-elevated` on `bg-canvas` | both `oklch(97% …)` — identical | Hover had no visible surface change. | New `--bg-hover: oklch(93.5% 0.01 250)` `#e5eaf0` used by layer rows | ΔL 0.035; text-muted 6.14:1, text-primary 16.29:1 on it |
| P03 | MEDIUM | `--accent-border` (primary-400) selected outlines | 2.61:1 vs panel | Below 3:1 for state indicators. | `--accent-border: var(--primary-600)` | 4.75:1 vs panel |
| P03 | MEDIUM | Toggle "on" state (`iconButtonActive`, rail Position, PositionPanel active) | `bg-elevated` on `bg-panel` ≈1.1:1, no distinct pressed surface | Active state faint. | New `--bg-active: oklch(92% 0.011 250)` | Distinct surface + text-primary |
| — | — | Text primary/secondary/muted on panel & canvas | 18.0–19.3 / 6.8–7.3 / 6.8–7.3 | PASS AA & AAA | — | — |
| — | — | `border-strong` on panel/canvas; white on accent; success/warning/danger | 3.55 / 3.32 / 19.7 / 5.07 / 4.82 / 5.92 | PASS | — | — |
| — | — | Toast `success/60`, `danger/60` borders | 2.43 / 2.82 | Decorative only — state carried by icon + text (1.4.1 satisfied). | Not changed | — |

Grayscale-first check: hierarchy is carried by value (18:1 headings vs 7:1 metadata); accent hue (250) is confined to ≤10% of the surface. No dark theme is implemented (boot script forces `data-theme="light"`) — dark-mode rules are **not applicable** in this build.

---

## 4. Grid System (graphic-design-grid-system)

**Inferred Grid Spec:** *Desktop workspace: 56 px header, 48 px tool rail, 224 px layers panel, fluid canvas, 288 px inspector; 44 px sub-toolbar and panel headers; 4 px spacing base with 8/12/16 px steps; content measure capped by truncation.*

### Diagnostic Pass Summary
- **Hierarchy & Squint (3 s):** PASS — canvas dominant (880 px of 1440), one dark CTA (Export).
- **Measure & Baseline Rhythm:** PASS — 44 px headers align across action bar, layers header, inspector header; 32/28 px controls.
- **Proximity & Spacing Scale:** PASS — only 2 px/6 px/10 px half-steps; no arbitrary px gaps in components.
- **Optical Craft & Anti-Rigidity:** WARN — 16 px icons in 32 px targets are optically balanced; the 1024 px hint sliver (UI-5) and hover squeeze (UI-3) were the visible failures, now fixed.
- **Content Stress & Reflow:** PASS — zero horizontal scroll at 320 px (shell, layers drawer, inspector drawer, export menu, command palette, help dialog); dialogs measure 288×540 and 288×612 inside 320 px.

### Findings
1. **[P1] AM-11 / PM-05 — Clipped hint at 1024 px** (fixed, see UI-5).
2. **[P1] AM-05/PM-03 — Hover actions collapsing the layer name** (fixed, see UI-3).
3. **[P2] Off-scale 10 px step** — `space-y-2.5` in inspector sections (open; low impact).
4. **[P2] Short-viewport rail** — rail content ≈585 px; below ~640 px window height the last buttons clip and the rail cannot scroll (open, not fixed).
5. **[P2] Two inspector languages** — `MinimalInspector` (neutral, 288 px) vs `InspectorPanel` behind "More" (blue-tinted cards, uppercase "PROPERTIES · SELECT"). Noted, not redesigned in this pass.

---

## 5. Bug Hunt (bug-hunter)

**Target:** working tree of `Ai_Magic_Grab` (uncommitted 3D-removal diff + the shell components touched above).
**Baseline:** `tsc --noEmit` exit 0; ESLint 0 errors / 2 pre-existing warnings; `pytest tests/test_api.py tests/test_configuration_contracts.py` 53 passed.

| ID | Severity | Evidence | Contract → actual | Root cause | Fix | Verification |
|----|----------|----------|-------------------|------------|-----|--------------|
| B1 | High | **Reproduced** | Add text → click canvas → type should replace "Your text". Actual: focus lands on `BODY`, typing fires tool shortcuts (rail switched to "Lasso tools, currently AI select"), editor closes, layer keeps "Your text". | `onEditorCreate` runs in Konva `onMouseDown`; the textarea mounts and focuses, then the browser's default mousedown focus move blurs it. The focus effect ran once and `commitInlineText` swallows that blur. | `e.evt.preventDefault()` on the text-create branch; rAF focus re-assert; placeholder selected after draft flush. | After: `activeElement = TEXTAREA`, typed value `Hello`, click-away commits `Studio Headline`. |
| B2 | High | **Reproduced** | Focus on a row's Eye button: Enter and Space both did nothing; Space selected the row instead. | Row `onKeyDown` handled Enter/Space from bubbled events and called `preventDefault()`. | `if (event.target !== event.currentTarget) return;` on both row types. | After: Space → "Show Text", Enter → "Hide Text". |
| B3 | High | **Reproduced** | Space on any focused button (e.g. "Show rulers") entered pan mode instead of activating the button. | Global Space-to-pan handler only ignored INPUT/TEXTAREA/SELECT/contentEditable. | Skip the pan shortcut when the target is inside `button, a, summary, [role=button|menuitem|menuitemradio|option|tab|checkbox|switch]`. | After: Space activates the rulers toggle; Space on body still pans and restores Select on keyup. |
| B4 | Medium | **Reproduced** (before fix: menu count 0) | Keyboard users could not open Shape / Lasso group flyouts; Rectangle, Circle, Triangle, Star, Line, Add text were absent from the command palette. | Flyout opened only by pointer hold or contextmenu; palette lacked editor tools. | ArrowDown/ArrowRight opens the menu and focuses the first item; Escape closes and restores focus; 6 palette entries added. | After: ArrowDown → menu open, "Rectangle" focused; Esc → trigger focused; ArrowDown+Enter selects Rectangle; palette finds "Tool: Rectangle". |
| B5 | Medium | **Reproduced** (screenshot `09-layer-hover.png`) | Row action cluster (`max-w-32` = 128 px) shrank the layer name to "Y…". | Five inline buttons inside a 192 px row. | Overlay cluster + persistent eye (see UI-3). | Screenshot `14-layer-hover-fixed.png`. |
| B6 | Medium | **Established by inspection** | `tracking-widerr` (7 files) and `tracking-wider` resolved to no/insufficient tracking; `--accent-text` on canvas 4.44:1; hover surface identical to row surface. | Class typos and token collisions. | See §2 and §3. | grep count 0; computed ratios. |

**3D-removal scope check:** no remaining `smart3d` / `sand3d` / `three` references in `frontend/src`, `frontend/package.json`, `electron/`, `backend/app`, `backend/tests`, `scripts`, `mcp` (only stale `.pyc` caches matched). Backend `ObjectLayer` ignores the removed `smart3d` key on old documents (Pydantic default). `tsc` clean, static build clean, 53 backend tests pass.

---

## 6. Files Changed

- `frontend/src/app/globals.css` — type scale (`--text-base: 16px`), caps tracking 0.08em, tooltip 12px, `--bg-hover`, `--bg-active`, `--accent-text: primary-700`, `--accent-border: primary-600`.
- `frontend/src/components/MinimalTopBar.tsx` — Undo/Redo order, narrow-width hiding, `tracking-wider` fix, active surface token.
- `frontend/src/components/MinimalActionBar.tsx` — container query for the hint, right-aligned button group.
- `frontend/src/components/MinimalLayerPanel.tsx` — empty copy, overlay actions + persistent eye, keyboard guards, background row keyboard + aria-label, hover token.
- `frontend/src/components/MinimalToolRail.tsx` — touch target sizes, Move icon, keyboard flyout.
- `frontend/src/components/EditorShell.tsx` — toast placement/auto-dismiss, Space-pan guard, palette entries.
- `frontend/src/components/CanvasStage.tsx` — text-edit focus fix + placeholder selection.
- `frontend/src/components/PositionPanel.tsx` — active surface token.
- 12 dialog/panel components — `tracking-wider[r]` → `tracking-[0.08em]`, sub-12px text → `text-xs`.

## 7. Verification Runs

| Check | Result |
|-------|--------|
| `npm run typecheck` | exit 0 |
| `npx eslint` on 11 changed files | 0 errors, 3 warnings (all pre-existing) |
| `NEXT_EXPORT=true npm run build` | exit 0, static export OK, first-load JS 310 kB |
| Playwright smoke on the built export | no page errors; no horizontal overflow at 1024/768/375/320 |
| `pytest tests/test_api.py tests/test_configuration_contracts.py` | 29 + 24 = 53 passed |
| Contrast script | all text/UI pairs ≥ 4.5:1 / ≥ 3:1 after token changes |

## 8. Open / Unverified

- Tool rail scrolling on windows shorter than ~640 px (not fixed).
- Advanced inspector (`InspectorPanel`) visual language differs from `MinimalInspector` (not redesigned).
- APCA was not computed (WCAG 2.2 only).
- Toast auto-dismiss timing was verified by code inspection, not timed in the browser.
- Hover/focus screenshots were captured in Chromium only; Firefox/Safari and screen-reader announcements were not exercised.

---

# Follow-up Pass — Golden Ratio Design (golden-ratio-design-manjay)

Method: φ = (1+√5)/2 ≈ 1.618034, φ² = φ+1 ≈ 2.618034, golden section at 1/φ² ≈ 38.1966% and 1/φ ≈ 61.8034% of an axis, golden angle 360°/φ² ≈ 137.507764°. Deviation is directed: `100 × (actual / target − 1)`. φ was applied only where the ratio does real work; no overlays were retrofitted.

## 9.1 Measured φ relationships in the existing layout

| Relationship | Actual | Target | Deviation | Verdict |
|---|---|---|---|---|
| Side panel : tool rail (widths) | 224 / 48 = 4.67 | φ² = 2.618 | +78% | Not φ — widths are content-fit; left unchanged |
| Inspector : side panel | 288 / 224 = 1.286 | φ = 1.618 | −20.5% | Content-fit; left unchanged |
| Type scale 16 → 24 | 1.5 | φ = 1.618 | −7.3% | Kept 4-step 12/14/16/20/24 scale; legibility wins |
| Type scale 14 → 20 | 1.43 | 1.5 | −4.8% | Fine as-is |
| Action-bar button : gap | 28 / 8 = 3.5 | φ² = 2.618 | +33.7% | Within comfortable range; left unchanged |
| Artboard-to-stage margin | ~100 px each side | — | — | Centred, not a φ relationship |

Intentional non-applications: panel widths, type scale, spacing scale, toast width (legibility), export aspect ratios (fixed formats: 1:1, 4:5, 16:9, 9:16…).

## 9.2 Applied where φ does useful work

| ID | Change | Where | Evidence |
|---|---|---|---|
| PHI-1 | **Golden ratio canvas guide**: new `"golden"` print-guide preset drawing warm amber dotted lines at 38.2% and 61.8% of both axes, amber dots at the four intersections, and label `φ 61.8 · 38.2`. Visually distinct from the blue dashed rule-of-thirds. | `CanvasStage.tsx`, `types/project.ts` (`PrintGuidePreset`), `lib/preferences.ts` (`PRINT_GUIDES`), `MinimalTopBar.tsx` (GUIDES menu) | Konva pixel sampling: vertical lines at x = 353, 526 and horizontal at y = 313, 486 on a 0–880 × 0–800 stage vs. expected 353.13 / 526.87 / 313.13 / 486.87 (deviation < 0.2 px). Guide menu shows "Golden ratio"; the value is accepted by the saved-preferences validator (`PRINT_GUIDES`). |
| PHI-2 | **Golden angle harmony**: new `"golden"` harmony mode in the Color Wheel plugin generating 5 swatches at 0°, 137.5°, 275°, 52.5°, 190° hue steps. | `lib/colorWheel.ts` (`GOLDEN_ANGLE_DEG`, `HarmonyMode`, `HARMONY_MODES`, `harmonies()`), `ColorWheelDialog.tsx` | Dialog shows "Golden angle" active; swatches `#7B3AED`, `#EDB03A`, `#3AEDE4`, `#ED3AC2`, `#8DED3A` — 137.5° apart (measured hue deltas 137–138°). |

## 9.3 Bug found under this pass

| ID | Defect | Cause | Fix | Evidence |
|---|---|---|---|---|
| PHI-BUG-1 | Konva stage height stayed fixed at its initial 640 px when the window grew taller; the artboard was not vertically re-centred, leaving a dead band below the stage. | `CanvasStage` root div used `flex-1` inside a non-flex parent and had no `h-full`, so the container height never tracked the shell. | Root div `className="relative flex h-full min-h-0 flex-1 flex-col select-none …"`. | Stage size at 1440×900 → `880×800`; at 1440×1200 → `880×1100`; artboard re-centred in both. |

## 9.4 Files changed (this pass)

- `frontend/src/components/CanvasStage.tsx` — golden guide drawing, `PHI`/`PHI_SQUARED` constants, root `h-full` stage-height fix.
- `frontend/src/lib/colorWheel.ts` — `GOLDEN_ANGLE_DEG`, `"golden"` harmony mode.
- `frontend/src/types/project.ts` — `PrintGuidePreset` includes `"golden"`.
- `frontend/src/lib/preferences.ts` — `PRINT_GUIDES` includes `"golden"`.
- `frontend/src/components/MinimalTopBar.tsx` — Guides menu entry "Golden ratio".

## 9.5 Verification (this pass)

| Check | Result |
|---|---|
| `npm run typecheck` | exit 0 |
| `npx eslint` on the 5 changed files | exit 0, 0 problems |
| `NEXT_EXPORT=true npm run build` | exit 0, static export OK, route 207 kB, first-load JS 310 kB |
| Playwright regression (text flow, layer row toggle, stage size at 900/1200, Space-pan) | all pass, 0 page errors |
| Golden guide pixel sampling | lines within 0.2 px of φ targets |
| Golden angle swatches | 5 swatches, hue steps 137–138° |

## 9.6 Notes / Limits

- The golden guide is a print/overlay guide only; it does not snap objects to φ lines (snapping was out of scope and would need a separate UX decision).
- Golden-angle hue rotation is applied in HSL, so perceived steps vary slightly with lightness; swatches are starting points, not perceptually uniform steps (OKLCH rotation would be the next refinement).
