# LayerCraft UI/UX Deep Research Report

Date: 2026-12-08  
Product: LayerCraft — AI Object & Text Layer Studio  
Scope: Web/Electron editor UI, task flow, visual system, accessibility, and theme direction.  
Research mode: Evidence-based heuristic audit. No user testing was performed. No product code was changed.

---

## 1. Executive verdict

LayerCraft has a credible professional-tool foundation: a clear three-column workspace, a direct manipulation canvas, explicit extraction stages, undo/redo, and a focused dark UI. The current direction is close to a Photoshop-like tool shell, but it is not yet release-ready for a precision editor.

The highest-impact problems are not aesthetic. They are task and trust problems:

1. **New Project can destroy work without confirmation or persistence** (P0).
2. **Export is clipped at the Electron minimum window width** (P1).
3. **Keyboard focus is visually absent on controls** (P1).
4. **Several small text/control states fail WCAG 2.2 AA contrast or target-size floors** (P1).
5. **Bulk AI actions overwrite existing layers without preview or warning** (P1).
6. **The visual language is coherent but too colorful and too small-scale for a Photoshop-like precision tool** (P2).

The user-stated preference — **Adobe Photoshop dark grey** — is a good fit for the product family. The recommended move is not a redesign from scratch: keep the workspace model, subtract competing accents, replace the blue-tinted near-black palette with neutral tinted greys, reserve one blue accent, and enlarge the control typography and hit areas.

**Readiness gate:** Not ready. Evidence: confirmed P0/P1 issues. A clean visual pass at 1440 px does not offset a destructive flow and an inaccessible minimum-width layout.

---

## 2. Method and evidence standard

### 2.1 Evidence labels

- **[Measured]** — read from source values, computed styles, DOM geometry, or a calculated ratio.
- **[Observed]** — directly visible in a rendered screenshot or source file.
- **[Inferred]** — plausible consequence; not confirmed by user research.
- **[Untested]** — could not be verified in this session.

Every finding below carries a label and confidence. Heuristic findings are reviewer predictions, not observed user failures.

### 2.2 Evidence inventory

| Source | What it provided | Confidence |
| :--- | :--- | :--- |
| `README.md`, `ai_magic_grab_app.md` | Intended product promise and tech stack | High |
| `frontend/src/app/globals.css` | Global tokens, canvas/panel colors, scrollbar styling | High |
| `frontend/src/components/*.tsx` | Toolbar, layer panel, inspector, canvas, status, upload states | High |
| `frontend/src/store/editorStore.ts` | Undo/redo, reset, selection, project mutation behavior | High |
| `frontend/src/lib/api.ts`, `export.ts` | Job polling, upload validation, export implementation | High |
| `backend/app/api/routes.py`, `backend/app/services/pipeline.py` | Job stages, overwrite semantics, mock-mode behavior | High |
| `electron/main.js`, `preload.js` | Window size/minimum, API injection, app shell | High |
| Live static export served locally at `127.0.0.1:4173` | Rendered DOM, computed styles, 1024/1280/1440 layouts | High |
| `backend` health at `127.0.0.1:8000/api/health` | Confirmed mock mode, mock OCR/SAM/Telea providers | High |
| `token-check.mjs` static audit | Token drift and CSS smell candidates | Medium — heuristic |
| WCAG ratio calculations from declared and computed colors | Contrast evidence; not full conformance | High for pairs, not for overall compliance |
| Adobe Spectrum color system | Adobe guidance on purpose, hierarchy, and contrast | High for guidance; no exact Photoshop hex values claimed |

### 2.3 What was actually verified

- Uploaded the generated sample poster through the real UI.
- Ran mock **Grab All Text** and inspected the populated layer panel and typography inspector.
- Opened the **Export** dropdown and measured its panel, item text, hover fill, and hit areas.
- Rendered at **1440×920** (Electron default), **1280×720**, and **1024×700** (Electron minimum).
- Focused the text area and primary Export button to inspect computed focus styles.
- Confirmed no browser console errors during the tested flow.
- Ran a static token/CSS smell check.

### 2.4 What was not verified

- No moderated user task testing, so no production success-rate claims.
- No screen-reader pass.
- No forced-colors, high-contrast OS mode, or reduced-motion emulation.
- No slow-network, backend-down, or export-failure simulation.
- No real SAM/OCR/FLUX providers; backend was in mock mode.
- No light theme exists, so "both themes" overlay checks are not applicable.
- WCAG conformance is not claimed. Only specific criteria were measured.

---

## 3. Product and task model

### 3.1 Primary user outcome

**When** I have a flat poster or design image, **I need to** extract objects and editable text into layers while reconstructing the background, **so I can** adjust the composition and export a usable PNG/JPG or layered PSD.

### 3.2 Observed task path

1. Land on upload screen.
2. Choose a file or use **Try Sample Poster**.
3. Enter three-column editor.
4. Choose a grab tool or run an AI action.
5. Wait through segmented progress states.
6. Select layers, edit typography/object properties, adjust inpainting.
7. Export flattened or layered output.
8. Optionally start a new project.

### 3.3 Where the model breaks

- Step 8 has no persistence or confirmation, so an accidental click discards the session. **[Measured]** `resetProject` clears `project`, `past`, and `future`; `onNewProject={resetProject}` is wired directly.
- Step 7 does not tell the user whether export succeeded or failed. **[Measured]** `runExport` uses `try/finally` without `catch`; no success or error state is rendered.
- Steps 4–5 do not offer cancel, preview, or explicit scope confirmation for bulk actions. **[Measured]** `busy` disables buttons, but no cancel control exists.
- Step 6 depends on small controls and icon-only actions that are not all keyboard-accessible. **[Measured / Observed]**

---

## 4. Genuine strengths

1. **The workspace architecture is right for the task.** [Observed / High]  
   Left layers, center canvas, right inspector matches the mental model of Photoshop, Figma, and other precision tools. The 1440 px render reads as one product, not a collection of cards.

2. **The empty state reduces friction.** [Observed / High]  
   The upload screen explains the three capabilities and gives a one-click sample poster. This is an effective way to let a new user reach the real editor without sourcing an asset.

3. **Async work is visible.** [Observed / High]  
   `StatusBanner` shows stage labels, progress percentage, and a distinct error treatment. This is a strong foundation for trustworthy AI UX.

4. **Undo/redo and keyboard shortcuts exist.** [Measured / High]  
   `Ctrl/Cmd+Z`, `Ctrl/Cmd+Shift+Z`, `Ctrl/Cmd+Y`, `V/G/B/H`, and Delete/Backspace are implemented, with text-entry fields excluded from global shortcuts.

5. **Inpainting parameters are exposed rather than hidden.** [Observed / High]  
   Mask dilation radius and inpainter engine are visible in the inspector, which suits an expert tool.

---

## 5. Ranked findings

Severity uses the skill's P0–P3 scale. A finding is a defect hypothesis until verified with users where appropriate.

### P0 — must fix before release

| ID | Location | Evidence + confidence | Pattern / consequence | Fix | Acceptance check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| P0-01 | `TopToolbar` New button → `resetProject`; `editorStore.ts` | **[Measured / High]** `onNewProject={resetProject}`; `resetProject` clears `project`, `past`, `future`, selection, zoom, and job state. `saveProject` exists in `api.ts` but is not called anywhere in `src`. **[Inferred / High]** One click loses all local edits and history; refresh also loses unsaved work. | User control and freedom / data loss. A precision editor must not silently discard work. | Add a confirmation dialog with explicit consequence: "Discard current layers?" Offer Cancel, Download PSD, and New. Add autosave to backend or `localStorage` with visible "Saved / Unsaved" status. | Click New with edited layers: dialog appears, Cancel preserves state, New only proceeds after explicit confirmation. Reload restores last session or clearly explains why it cannot. |

### P1 — serious blockers

| ID | Location | Evidence + confidence | Pattern / consequence | Fix | Acceptance check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| P1-01 | Toolbar at 1024×700 | **[Measured / High]** Export button bounding box `x=1032, w=76.8`, outside a 1024 px viewport. Zoom-in also reaches `x=999, w=26`, partially clipped. **[Observed / High]** Screenshot confirms Export is not visible. | Core task unusable at the declared Electron minimum (`minWidth: 1024`). | Make the toolbar an adaptive cluster: collapse tool labels to icons earlier, move rare actions into an overflow menu, and keep Export pinned in a right-hand fixed slot. | At 1024×700, all primary actions are visible and ≥24×24; no horizontal clipping. |
| P1-02 | All interactive controls | **[Measured / High]** Focused Export button computed `outline-style: none`, `box-shadow: none`, border width 0. Focused textarea computed `outline-style: none`; only border color changes. No `focus-visible` rule exists in source. | SC 2.4.7 focus visibility. Keyboard users cannot reliably see where they are. | Add a global `:focus-visible` ring: `2px solid var(--focus); 2px offset`. Replace `focus:outline-none` usages with a visible ring plus border change. | Tab through toolbar, panels, inputs, and export menu; ring is visible on every control and not clipped. |
| P1-03 | Export button | **[Measured / High]** White text on `emerald-600` computed to **3.77:1** for 11 px semibold text. AA normal-text threshold is 4.5:1. | Contrast failure on the most task-critical action. | Use a darker accessible green or switch Export to the single blue primary. Proposed `#0d66d0` with white is 5.49:1. | Recompute final composited pair; label reaches ≥4.5:1 in rest, hover, and disabled-exempt states. |
| P1-04 | Inspector helper text | **[Measured / High]** `slate-500` `#64748b` on panel `#13161f` = **3.80:1** at 10 px. **[Observed / High]** Used for "Expands object & text masks...", "Base Layer", and similar secondary text. | Small tertiary text is below AA. | Promote to `slate-400` `#94a3b8` (7.05:1 on panel) or a semantic `--text-muted` verified per surface. | All helper text ≥4.5:1. No sub-12 px text below AA. |
| P1-05 | Layer panel rows and icon controls | **[Measured / High]** Layer rows are `<div onClick>` with no `tabIndex`/role. Hide-background button is 22×22; bring-forward/send-backward are 12 px icons with `p-1`. **[Observed / High]** Snapshot marks rows as generic clickable. | Keyboard users cannot select layers directly; several targets are below the 24×24 AA floor. Buttons rely on `title` for names. | Make rows native buttons or add `role="option"` inside a listbox with roving focus. Give every icon button a real accessible name and ≥24×24 hit area. | Keyboard-only user can select, reorder, hide, lock, and delete a layer without a mouse. All active targets ≥24×24. |
| P1-06 | Bulk AI actions | **[Measured / High]** Backend `start_full_extract` replaces all object layers; `_run_text_and_fonts` replaces all text layers. UI labels do not communicate overwrite. **[Inferred / High]** Re-running "Magic Extract All" or "Grab All Text" can silently destroy manual edits. | Error prevention / user control. | Add a scoped confirmation when existing layers would be replaced: "Replace 3 text layers?" Include count and mention undo. Or change semantics to additive with explicit "Replace existing" option. | Re-run each bulk action with edits present; user sees scope and can cancel. Undo restores prior state. |
| P1-07 | Export flow | **[Measured / High]** `TopToolbar.runExport` has `try/finally` with no `catch`; `EditorShell.handleExport` has no error state. No success message or download confirmation is rendered. | Feedback / "Can I tell what happened?" Export may fail silently or complete without confirmation. | Add `exporting | success | error | retry` state. Announce result in an `aria-live` region. Keep menu open with inline error on failure; show a brief "PSD downloaded" confirmation on success. | Simulate failure and success; both are visible and announced. User can retry without losing work. |

### P2 — meaningful usability and consistency defects

| ID | Location | Evidence + confidence | Pattern / consequence | Fix | Acceptance check |
| :--- | :--- | :--- | :--- | :--- | :--- |
| P2-01 | Toolbar at 1280×720 | **[Observed / High]** Button labels wrap: "Click Grab" becomes two lines; "Auto-Detect Objects" and "Grab All Text" wrap into stacked text. **[Measured / High]** Some buttons become 41–43 px tall inside a 52 px header. | Cramped, inconsistent rhythm; reads as accidental rather than dense-tool intentional. | Use icon-only controls below 1440 px, retain tooltips and shortcuts; reserve text labels for wide viewports. | No wrapped labels at 1024/1280/1440. Header height stable. |
| P2-02 | Toolbar action hierarchy | **[Observed / High]** Auto-Detect (indigo tint), Grab All Text (emerald tint), Magic Extract All (filled indigo), and Export (filled emerald) all compete. **[Inferred / Medium]** Users must decide which "primary" action to use. | Equal-weight syndrome. In a professional tool, one dominant action per state is enough. | Contextual priority: empty project → Magic Extract All primary, Export disabled; layers exist → Export primary, extraction actions outline/ghost. Use one accent family. | Squint test at 1440 px reveals one dominant action. |
| P2-03 | Color/token architecture | **[Measured / High]** `token-check.mjs`: 7 defined tokens, 2 used, 14–26 hardcoded hexes per component; `--accent: #6366f1` is defined but components use Tailwind `indigo-*`/`emerald-*`. **[Observed / High]** Current palette is blue-tinted near-black, not neutral Photoshop grey. | Theme drift; a future theme change requires editing many components. | Introduce semantic tokens for canvas, panel, elevated, overlay, border, text tiers, focus, action, success/warning/danger. Map components to tokens only. | Token-check shows no undefined vars or heavy hardcoded drift in UI components. |
| P2-04 | Mock text extraction | **[Observed / High]** Sample poster contains "SUMMER STUDIO / LIMITED DROP 2026 / DRAG OBJECTS & EDIT TYPE"; mock OCR produced "LAYER CRAFT / STUDIO EDITION / NEW COLLECTION". **[Inferred / Medium]** Demo mode teaches an inaccurate mental model. | Demo credibility. | Keep mock OCR strings aligned with the sample poster, or label results clearly as mock detections. | Sample flow produces plausible text layers matching the sample artwork. |
| P2-05 | Progress and async controls | **[Measured / High]** No cancel control. `StatusBanner` stage array omits `queued`, so initial queued state shows all stages pending. No `aria-live` on status. **[Inferred / High]** Long AI jobs trap users in waiting without recovery or announcement. | Add Cancel job, include queued in stage model, and wrap status in `aria-live="polite"` / `role="status"`. Errors use `role="alert"`. | Cancel stops polling and job; screen reader announces stage changes and failures. |
| P2-06 | Hidden constraints | **[Measured / High]** `maxObjects: 6` is hard-coded in `EditorShell`; upload limits are only in helper text and client validation. **[Inferred / Medium]** Users cannot anticipate scope or plan around the cap. | Show cap in the action tooltip or inspector; explain why an action is unavailable; surface validation errors adjacent to the dropzone. | Cap is visible before the user runs the action. |
| P2-07 | Internal state persistence | **[Measured / High]** `saveProject` API is unused. **[Inferred / High]** Refresh loses all manual edits. | Add explicit Save state and autosave. Distinct "saving / saved / failed / unsaved" labels. | Reload restores the project or clearly offers recovery. |

### P3 — craft polish

| ID | Location | Evidence + confidence | Fix |
| :--- | :--- | :--- | :--- |
| P3-01 | Numeric UI | **[Measured / High]** Coordinates, dimensions, percentages, and progress use normal `font-variant-numeric` (computed `normal`). | Apply `font-variant-numeric: tabular-nums` to all numeric readouts. |
| P3-02 | Motion | **[Measured / High]** No `prefers-reduced-motion` rule; loader uses `animate-spin`, several controls use `transition-colors`. | Add reduced-motion fallback; keep GPU-only transforms/opacity. |
| P3-03 | Focus visual language | **[Measured / High]** Inputs use a 1px border color change as the only focus cue. | Add a 2px ring with 2px offset; keep border change as secondary. |
| P3-04 | Overlay polish | **[Measured / High]** Export panel fill `#181c28`; item text `#e2e8f0` = 13.79:1; hover fill ≈`#262757` = 11.28:1. Contrast is good, but focus ring inside the panel is absent. | Add focus ring measured against the panel fill; this overlay is otherwise a relative strength. |

---

## 6. Photoshop dark-grey theme direction

### 6.1 What to preserve

- Three-column shell and canvas-centered work model.
- Neutral separation between chrome and artwork.
- Compact tool grouping.
- Explicit layer names, stage progress, and expert controls.

### 6.2 What to subtract first

1. Remove the emerald/amber/indigo competition from primary actions.
2. Remove wrapped toolbar labels and redundant borders around every small group.
3. Replace 10–11 px helper text with 12–13 px text and stronger semantic tiers.
4. Reduce the checkerboard pattern's contrast; it currently competes with the artwork at 1440 px.
5. Remove `transition-all` from the dropzone and replace `focus:outline-none` with a visible ring.

### 6.3 Proposed token ramp — [Proposed], not official Adobe values

Adobe Spectrum guidance favors accessible, purposeful color, background-layer grays for hierarchy, and never encoding meaning by color alone. Exact Photoshop UI hex values were not verified from an official source, so the following is an adapted target ramp:

```css
:root {
  --bg-canvas: #1e1e1e;      /* 60% workspace */
  --bg-panel: #252525;       /* side panels */
  --bg-elevated: #2d2d2d;    /* controls/cards */
  --bg-overlay: #323232;     /* menus/popovers */
  --border-subtle: #3a3a3a;
  --text-primary: #e8e8e8;   /* 13.61:1 on canvas */
  --text-secondary: #b8b8b8; /* 7.73:1 on panel */
  --text-muted: #a0a0a0;     /* 5.86:1 on panel */
  --accent: #0d66d0;         /* 5.49:1 with white */
  --accent-hover: #1473e6;   /* 4.54:1 with white */
  --focus: #7ab7ff;
  --success: #4bb78a;
  --warning: #e5b567;
  --danger: #e06c6c;
}
```

Ratios above are calculated from the proposed values, not measured in the product. Verify composited states after implementation.

### 6.4 Action hierarchy in the new theme

| State | Primary action | Secondary treatment |
| :--- | :--- | :--- |
| No project | Try Sample Poster | Choose Image as outline; capability cards as text, not boxes |
| Project loaded, no layers | Magic Extract All | Click Grab / Box Grab / Grab All Text as outline icons |
| Layers exist | Export | Extraction actions as ghost icons; Re-Inpaint as outline |
| Error | Retry the failed operation | Dismiss / details as text button |

### 6.5 Typography and geometry

- Keep one UI family; the current Inter stack is acceptable as a working tool face. Do not add a display serif to the editor chrome.
- Use 12 px minimum for helper text, 13 px for body UI, 16 px for panel headings.
- Apply tabular numerals to dimensions, coordinates, percentages, and progress.
- Lock one radius ladder: 4 px controls, 8 px panels/layers, 12 px overlays.
- Keep icon stroke consistent across Lucide icons; do not mix filled and outline icons.
- Use 4 px/8 px spacing tokens. Current values such as `gap-2.5`, `py-1.5`, and `px-3.5` are mostly on a 2 px subgrid; accept a 4 px primary grid with 2 px optical half-steps only where dense tool rows require them.

---

## 7. Verification plan for the next iteration

Run these checks after the fixes are implemented:

1. **Layout:** 1024×700, 1280×720, 1440×920. No clipped controls; no wrapped toolbar labels; canvas remains dominant.
2. **Targets:** all active controls ≥24×24 CSS px; icon buttons have accessible names.
3. **Keyboard:** complete upload → extract → edit → export without a mouse; visible focus at every step; no traps.
4. **Contrast:** measure final composited pairs for normal text, large text, UI boundaries, focus rings, hover/selected/focused menu items, and disabled states. Disabled states are exempt but should still be legible.
5. **Overlay:** open Export menu in rest, hover, focus, and selected states; measure item text against the panel's own `#323232` fill after theming.
6. **States:** sample upload, queued, each pipeline stage, success, error, empty results, network failure, slow job, export success, export failure.
7. **Destructive flows:** New Project and bulk re-extraction require confirmation; cancel preserves state.
8. **Persistence:** refresh restores work or presents a clear recovery path.
9. **Reduced motion:** animate only opacity/transform; stop the spinner or replace with a static indicator.
10. **Regression:** re-run the sample poster flow and confirm extracted text matches the source artwork in mock mode.

Do not claim WCAG conformance from automated checks alone. Manual keyboard and screen-reader testing on a representative setup is still required.

---

## 8. Handoff summary

**DESIGNED / CHANGED**  
No product code was changed. This report proposes a Photoshop-like dark-grey direction and a prioritized defect list.

**VERIFIED**  
Rendered UI at three desktop sizes; sample upload and mock text extraction; export menu geometry and contrast; computed focus styles; token/CSS smell scan; source-level task and state review; backend mock-mode health.

**NOT VERIFIED**  
User task performance, screen-reader behavior, forced colors, reduced motion, real AI providers, export failure/success behavior, persistence after refresh, and production accessibility conformance.

**REMAINING**  
Fix P0-01 and P1-01 through P1-07 before release. Then implement the neutral token ramp, re-run the verification plan, and compare the rendered result against this baseline.

---

## 9. External reference

- Adobe Spectrum, "Colors": https://spectrum.adobe.com/page/color-system/ (accessed 2026-12-08). Used only for color-system principles: accessible contrast, purposeful color, background-layer hierarchy, and avoiding color-only meaning. No exact Photoshop hex values are attributed to Adobe.
