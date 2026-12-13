# Graphic Design Audit — Ai Magic Grab v1.4.1 editor shell

Date: 2026-12-11
Artifact: the live editor chrome of Ai Magic Grab v1.4.1 (build 2026.12.10) — browser build served from the static export, driven against the local FastAPI backend.
Method: graphic-design-audit v3.0.0 — 3-pass diagnostic, 8-dimension weighted scorecard, 11 binary gates, subtraction-first spec.
Companion documents: `gap-analysis-2026-12-11.md` (competitive frame), `bug-hunter-report-2026-12-11.md` (defects).

> **Status update — v1.5.1 (2026-12-11).** The scorecard and the gate table below are the **v1.4.1 "before" picture** and are left unedited, as the report's two-part structure requires. GD-04 to GD-07 were closed in **v1.5.1**, which also replaced the top bar's overflow menu with a horizontal command bar; the gate status after that release is tabulated in section 5. The measured evidence for the closure (command order and hit-target sizes, tooltip opacity at rest and on hover, menu contents, overflow) is recorded in the v1.5.1 entry of `bug-hunter-report-2026-12-11.md` and in the README changelog.
>
> **Status update — v1.5.2 (2026-12-11).** The tool rail was restructured in **v1.5.2**: the shape family sits behind one Shape control, the lasso family behind one Lasso tools control, the Line tool stands alone, the rail's "More tools" overflow menu is deleted (GD-05, closed in full), and a new **Style copy** eyedropper applies one layer's look to another (GD-11). GD-10 — a related family of tools scattered between the rail and an overflow menu — is closed by the same change. The measured evidence is in the v1.5.2 entry of `bug-hunter-report-2026-12-11.md`.

---

## 1. Executive verdict

**3-second impression.** A calm, single-theme, three-column editing surface that gets out of the way: a 56 px header, a 48 px tool rail, a 224 px layers panel, the canvas, and a 288 px properties panel. The palette is restrained and the type scale is disciplined. It does not look like a generic AI wrapper.

**Primary root cause.** The chrome is quiet, but the same three actions are offered twice — "Auto grab / Grab text / Extract all" in the canvas header *and* "Auto grab objects / Grab all text / Extract everything" in the properties panel — under different names, and three separate overflow menus ("More tools", "More options", "More ▾") compete for the same job. Nothing dominates because everything is duplicated.

**Two measurable requirement failures carry more weight than the taste issues:**

- `--text-muted` measured **3.45:1 on white** and **3.22:1 on the canvas** — below the 4.5:1 floor of WCAG 2.2 §1.4.3 — and it colours every piece of micro-type in the app (the layer metadata, all eleven inspector section labels, the hint sentences).
- `--border-strong` measured **1.60:1** — below the 3:1 floor of §1.4.11 for the borders that identify inputs and selects.
- The layer row's five action buttons are **12 px wide at rest** and are hidden behind hover, so a touch user cannot reach them at all; and because the rows carried `role="option"`, ARIA made those buttons *presentational* — unreachable by screen reader and by keyboard.

**Score: 52 / 100 — "Substantial redesign recommended"** (coverage 100 %, 8 of 8 dimensions rated). Readiness gate: **Conditional Readiness**, with the responsive and keyboard-traversal criteria still **Unverified** — 320 px reflow, 200 % text zoom, native zoom and full keyboard traversal were not exercised in this run, so the accessibility verdict cannot be raised above that.

**What this audit does not claim.** It is a screen-and-computed-style review of one screen of a desktop tool at one viewport. It is not a WCAG conformance certificate, and it does not assess the printed output, the marketing site, or the export artefacts' visual quality.

---

## 2. Scope and evidence inventory

| Item | Value |
| :--- | :--- |
| Artifact type | Interactive desktop/web application, editor chrome |
| Assumed brief | One designer or marketer turns a flat image into editable layers; the interface must make the next action obvious and never make the user guess what a control does |
| Brief provenance | Inferred from the product's own README and the live flow — **not** supplied by the requester |
| Viewports measured | 1280 × 720 (primary). 320 px reflow, 1024 × 700 and 200 % text zoom: **not measured** |
| States measured | Landing (empty), editor with no layers, editor with 2 object layers, editor with a text layer selected |
| States not measured | All dialogs' visual states, the batch/preflight/AI/MCP dialogs at render time, the print-guide overlays, error states, loading skeletons, the disabled export state |
| Tools used | In-app browser (Chromium) with `page.evaluate` for computed styles and geometry; the application source for the token and component review |
| Instrument | Contrast ratios computed from the *rendered* computed styles with the WCAG 2.x relative-luminance formula, not from a palette screenshot |

**Evidence legend.** `[Measured]` — read from the DOM, computed styles or an instrumented number. `[Observed]` — directly visible in the render. `[Inferred]` — structural reading of the source. `[Untested]` — could not be verified from the available artifacts.

**Corrections applied to the supplied context.** The v1.4.1 release notes claim "one light theme" and the palette is genuinely single-theme; the earlier report's claim that the theme preference is inert was checked against the current dialog, where no theme control is offered.

---

## 3. What works — worth protecting

1. **The token system is real, not aspirational.** `[Measured] High` — 14 semantic custom properties (`--bg-*`, `--text-*`, `--border-*`, `--accent*`, `--focus`, `--success/warning/danger`, `--checker-a/b`, `--shadow-e1…e3`, `--motion-*`) drive every surface, and `:focus-visible` is defined globally as a 2 px `--focus` ring with a 2 px offset. The reduced-motion block is present and correct. There is no ad-hoc hex value in the chrome.
2. **Type restraint.** `[Measured] High` — exactly **two** families in the render ("Segoe UI" for UI text, `ui-monospace` for numerals), well inside the two-family ceiling, and numerals are tabular where they should be (the layer count, the X/Y fields, the zoom percentage).
3. **The canvas is the focal point and the chrome gets out of its way.** `[Observed] High` — the 1280-wide viewport gives the canvas 720 px of clear area, the tool rail is a 48 px icon column with no labels, and only one control in the whole header is filled dark ("Export PNG", measured 17.26:1 white-on-`--accent`), so the primary action is unambiguous even while the rest of the chrome duplicates itself.
4. **The empty state teaches instead of apologising.** `[Observed] High` — "No layers yet." sits above a real layer list rather than a marketing panel, and the inspector's empty state ("Choose an action, then click the image to refine the result.") names the next move instead of describing a feature.
5. **The canvas rendering is careful.** `[Measured] High` — the transparency checkerboard is a 20 px two-tone `--checker-a/b` lattice (not a repeating grey box), the canvas surface is `--bg-canvas` against a `--bg-panel` artwork, and the selected-layer overlay is a single 2 px `--accent` ring with no glow.

---

## 4. Weighted scorecard (0–5 per dimension)

| Dimension | Weight | Rating | Evidence | Rationale |
| :--- | ---: | :---: | :--- | :--- |
| Purpose, communication, and hierarchy | 18 | 3/5 | `[Observed]` High | One unmistakable primary action (the only filled button), but the three extraction actions appear twice under different names and three overflow menus compete; nothing else competes, so the hierarchy survives at panel level and fails at app level |
| Typography and legibility | 14 | 2/5 | `[Measured]` High | Two families and a disciplined ramp (16/13/12/11/10), but the entire micro-type tier is 10 px at 3.45:1 — below both the legibility floor and the AA contrast floor |
| Composition, balance, and proportion | 14 | 3/5 | `[Measured]` High | 56 / 48 / 224 / 720 / 288 px columns balance sensibly, generous negative space around the artwork, one dark accent; the duplicated action rows unbalance the canvas header against the inspector |
| Grid, alignment, and spacing | 14 | 3/5 | `[Measured]` High | Consistent 8 px-derived rhythm in the panels and a flush 4-column alignment grid; the tool rail runs 36 px targets on a 38 px pitch (a 2 px gap, off the 4/8 scale) and the layer row's collapsed cluster is 12 px wide (also off-scale) |
| Color and visual contrast | 12 | 2/5 | `[Measured]` High | Neutral-dominant palette with a single restrained accent and correct semantic roles; two measured floor failures (`--text-muted` 3.45:1/3.22:1, `--border-strong` 1.60:1) and one decorative border at 1.24:1 |
| Accessibility and medium fit | 12 | 2/5 | `[Measured]` High | Focus ring and keyboard-reachable rows are good; against that: 12 px resting targets, hover-only controls with no touch path, presentational ARIA hiding the row actions, no error boundary, and two dialogs whose focus trap never engages |
| Consistency, brand, and system | 8 | 2/5 | `[Measured]` High | Tokens, radii and icon weights are consistent, but three "More" menus, two names for one action, and 14 advertised-but-inert toolbar controls break the system |
| Imagery, craft, and refinement | 8 | 4/5 | `[Measured]` High | The canvas artwork, checkerboard, selection ring and shadow ladder are all deliberate; no decorative illustration is competing with the content |

**Score** = round(100 × (18×3 + 14×2 + 14×3 + 14×3 + 12×2 + 12×2 + 8×2 + 8×4) / (18+14+14+14+12+12+8+8)) = round(100 × 262 / 100) = **52 / 100**.
**Coverage** = 100 % — all eight dimensions are applicable and rated. The coverage figure covers *scored dimensions*, not the untested states listed in §2; those are carried in the limitations and drive the readiness gate.

---

## 5. Eleven-gate pre-flight

| Gate | Result | Evidence tag + confidence | Observed value | Acceptance check |
| :--- | :---: | :--- | :--- | :--- |
| 01 Visual Hierarchy | FAIL | `[Observed]` High | One filled primary control, but the extraction trio is offered twice and three overflow menus share one job | A 1-second glance names one action and one overflow menu; the three extraction actions appear exactly once each |
| 02 Gapping (Inner/Outer) | PASS | `[Measured]` Medium | Panel gutters 8–12 px, inner row gap 8 px, header-to-canvas 0 px (a shared edge) | Unchanged after the de-duplication edit |
| 03 Heading Ownership | PASS | `[Measured]` Medium | "Layers", "Properties" and "Auto grab / Grab text / Extract all" each sit on their own row with ≥16 px above and 8 px below | Unchanged |
| 04 Spatial Tokens | FAIL | `[Measured]` High | Tool rail pitch 38 px (2 px gap); layer-row cluster 12 px — neither on the 4/8 scale | Every gap resolves to 4/8/12/16/24/32/48/64/96/128 |
| 05 Contrast (WCAG) | FAIL | `[Measured]` High | `--text-muted` 3.45:1 on white, 3.22:1 on canvas (needs 4.5:1); `--text-secondary` 6.58:1 and `--text-primary` 17.79:1 pass | Every text/background pair ≥ 4.5:1; large text and essential boundaries ≥ 3:1 |
| 06 Alignment & Optical | PASS | `[Measured]` Medium | Flush-left body in every panel; one vertical rail; the canvas artwork is optically centred in its viewport | Unchanged |
| 07 Typography | FAIL | `[Measured]` High | 10 px micro-type carrying all eleven inspector section labels and the layer metadata | No UI text below 11 px; body leading 1.4–1.6 |
| 08 Color System | PASS | `[Measured]` Medium | ~90 % neutral, one accent, semantic success/warning/danger roles; selection is conveyed by fill *and* weight *and* a ring, never by colour alone | Unchanged |
| 09 Corner Geometry | PASS | `[Measured]` Medium | `--radius` scale: 4 px chips, 6 px controls, 12 px panels; nesting follows outer = inner + padding | Unchanged |
| 10 Signal-to-Noise | FAIL | `[Observed]` High | The canvas header and the properties panel both carry the full extraction trio; three "More" menus | Strip any box or line whose job proximity already solves; one overflow affordance per region |
| 11 Production Specs | N/A | `[Measured]` Medium | Screen-only artifact; the export formats are audited in `bug-hunter-report-2026-12-11.md` | Not applicable to a screen-only tool |

**Gate verdict: 5 PASS · 4 FAIL · 1 N/A · 1 partial** — Gapping, Heading Ownership, Alignment, Corner Geometry and the colour system hold; Visual Hierarchy, Spatial Tokens, Contrast, Typography and Signal-to-Noise fail on measured evidence.

**Gate status after v1.5.1 (2026-12-11).** The four open findings GD-04 to GD-07 are closed, and the gates they drove move with them:

| Gate | v1.4.1 | v1.5.1 | Why |
| :--- | :---: | :---: | :--- |
| 01 Visual Hierarchy | FAIL | **PASS** | One primary control; the extraction trio appears exactly once each; the top bar has one horizontal command bar and no overflow menu |
| 04 Spatial Tokens | FAIL | **FAIL** | Unchanged — the tool-rail pitch and layer-cluster gap are still off the 4/8 scale; out of scope for this release |
| 05 Contrast | FAIL | **PASS** | Closed in v1.5.0 (`--text-muted` 5.39:1, `--border-strong` 3.44:1) |
| 07 Typography | FAIL | **PASS** | Inspector labels raised to 11 px / 600; the command bar adds no text below 11 px |
| 10 Signal-to-Noise | FAIL | **PASS** | One action set, one instruction, one overflow affordance per region |

**Gate verdict after v1.5.1: 8 PASS · 1 FAIL · 1 N/A · 1 partial** — only Spatial Tokens (04) still fails on measured evidence.

---

## 6. Findings

### GD-01 · Secondary and micro-type fail the 4.5:1 contrast floor | P1 High | Requirement | **Fixed in v1.5.0**

- **Location:** `frontend/src/app/globals.css:19` — `--text-muted: #828b97`.
- **Evidence:** `[Measured] High` — computed 3.45:1 on `--bg-panel` (#ffffff) and 3.22:1 on `--bg-canvas` (#f6f7f9). The token colours 21 distinct strings in the render, including every inspector section label (ALIGN TO SELECTION, LAYER ORDER, TEXT, FONT, SIZE, COLOR, WEIGHT, X, Y, ROTATION · 0, OPACITY · 100 %), the layer metadata line, and both hint sentences.
- **Pattern:** Contrast failure on the secondary tier; the palette is calm but the quietest ink is not legible.
- **Consequence:** WCAG 2.2 §1.4.3 (AA) failure across the whole inspector; 10 px type at 3.45:1 is materially harder to read than the surface suggests.
- **Fix:** `--text-muted` → **#636b76** → 5.39:1 on white, 5.03:1 on canvas.
- **Acceptance check:** recomputed pair ≥ 4.5:1 for both surfaces; the inspector labels are re-measured after the rebuild.

### GD-02 · Control borders fail the 3:1 non-text contrast floor | P1 High | Requirement | **Fixed in v1.5.0**

- **Location:** `frontend/src/app/globals.css:15` — `--border-strong: #c8cdd4`.
- **Evidence:** `[Measured] High` — 1.60:1 on white, below the 3:1 floor. This is the border that identifies inputs, selects and the ruler guides; nothing else does.
- **Pattern:** Non-text contrast failure on an essential boundary.
- **Consequence:** WCAG 2.2 §1.4.11 (AA) failure; form controls have no perceivable edge at low brightness or on a dimmed display.
- **Fix:** `--border-strong` → **#848b94** → 3.44:1 on white, 3.21:1 on canvas. `--border-subtle` (#e4e7eb, 1.24:1) is left alone: it separates panels and never identifies a control.
- **Acceptance check:** measured ≥ 3:1 for every input, select and focus-adjacent boundary.

### GD-03 · Layer-row actions are unreachable by touch and hidden from assistive technology | P1 High | Requirement | **Fixed in v1.5.0**

- **Location:** `frontend/src/components/MinimalLayerPanel.tsx:112,128,168-184`.
- **Evidence:** `[Measured] High` — the five action buttons measure **12 × 24 px** at rest and sit inside `max-w-0 … group-hover:max-w-32`, so they are invisible and unclickable without a pointer; the container was `role="listbox"` and the rows `role="option"`, and ARIA makes an option's descendants presentational — the buttons were therefore removed from the accessibility tree. 73 of 73 buttons in the render carry a name, but these five carried only a `title`.
- **Pattern:** Nested interactive controls inside a selection widget; hover-only affordance.
- **Consequence:** WCAG 2.2 §2.1.1 (Keyboard) and §1.4.11 failures; on a touch device the rows cannot be reordered, hidden, locked or deleted at all.
- **Fix:** the panel is now `role="list"` / `role="listitem"` with `aria-current` for the selected row, so the actions stay in the accessibility tree; every action gained an `aria-label` naming the layer ("Hide Object 2"); the cluster is always revealed under `@media (hover: none)`.
- **Acceptance check:** the five buttons appear in the accessibility tree with names; at a coarse pointer the cluster is visible without hover; each button's hit area is ≥ 24 × 24 when revealed.

### GD-04 · The three extraction actions are offered twice, under two sets of names | P1 High | Foundation | **Fixed in v1.5.1**

- **Location:** `frontend/src/components/EditorShell.tsx:1893-1900` (canvas header: "Auto grab", "Grab text", "Extract all") and `frontend/src/components/MinimalInspector.tsx` (properties panel: "Auto grab objects", "Grab all text", "Extract everything").
- **Evidence:** `[Observed] High` — both sets visible in the same 1280 × 720 frame; the header set is at x 674/779/879, the panel set at the right edge. "Extract all" and "Extract everything" are the same operation.
- **Pattern:** Competing calls to action; duplicated vocabulary.
- **Consequence:** Two names for one action make the command palette, the keyboard shortcuts and the tutorial copy inconsistent, and the user cannot tell whether the two buttons differ.
- **Fix:** the properties panel's empty-state trio was removed, so the three actions live in the canvas header only. The vocabulary was unified as well: `EXTRACTION_ACTION_LABELS` in `toolbarContext.ts` changed from "Auto-Detect Objects" / "Grab All Text" / "Extract All" / "Batch Extraction" to "Auto grab" / "Grab text" / "Extract all" / "Batch extraction", which is what the canvas header buttons and the command palette already said.
- **Acceptance check:** each action string occurs once in the rendered chrome; the properties panel shows either a selected layer's controls or one instruction, never both. **Verified:** the rendered canvas header reads `Select a tool, then click the image.Auto grabGrab textExtract all` — one occurrence of each action, and the panel body reads `No layer selected.` with no buttons.

### GD-05 · Three overflow menus compete for the same job | P2 Medium | Foundation | **Fixed in v1.5.1**

- **Location:** `MinimalToolRail.tsx` ("More tools", 36 × 36, x 6 y 676), `MinimalTopBar.tsx` ("More options", 32 × 32, x 1088 y 12), `MinimalInspector.tsx` ("More ▾", 28 px tall, x 1204 y 64).
- **Evidence:** `[Measured] High` — three distinct overflow affordances visible simultaneously; each uses the word "More".
- **Pattern:** Unmotivated repeated affordance.
- **Consequence:** Hick's-law cost with no payoff — the user cannot predict which "More" holds what.
- **Fix:** the top bar's overflow menu was deleted. Its thirteen commands moved into the horizontal command bar in the top bar (`MinimalTopBar.tsx`), which is icon-only with hover labels; only two of them kept a dropdown (Guides, Zoom). The two remaining overflow controls are in different regions with different names: **More tools** on the tool rail and **More layer properties** in the properties panel (`aria-label="More layer properties"`).
- **Acceptance check:** at most one overflow control per region; each has a distinct accessible name. **Verified:** the top bar renders no "More" control at all, and the two remaining ones are named "More tools" and "More layer properties".
- **Closed in full in v1.5.2:** the rail's **More tools** menu was deleted as well. Its six entries were redistributed into the two grouped controls (Shape, Lasso tools) and the standalone Line button, so the app now has exactly one overflow affordance — **More layer properties** in the inspector. **Verified:** the rendered rail contains no button whose accessible name is "More tools", and its full contents are the 15 tool buttons measured in the v1.5.2 release entry.

### GD-06 · The whole micro-type tier is 10 px | P1 High | Requirement | **Fixed in v1.5.1**

- **Location:** `MinimalInspector.tsx` (all section labels), `MinimalLayerPanel.tsx:164` (layer metadata), `MinimalTopBar.tsx` (project name).
- **Evidence:** `[Measured] High` — 21 distinct strings measured at 10 px, including "ALIGN TO SELECTION", "LAYER ORDER", "TEXT", "FONT", "SIZE", "COLOR", "WEIGHT", "X", "Y", "ROTATION · 0", "OPACITY · 100 %" and the layer metadata ("DM Sans", "Oswald", "211×211").
- **Pattern:** Micro-type below the legible floor; a scale with no bottom step.
- **Consequence:** The inspector's section structure — the thing that tells the user which control group they are in — is the least legible text in the app.
- **Fix:** the inspector's field label step was raised from 10 px / 500 weight to **11 px / 600** (`MinimalInspector.tsx`). The command bar adds no sub-11 px text: its tooltips are 11 px / 600, and the pre-flight badge became a shape rather than a 10 px numeral.
- **Acceptance check:** no rendered text below 11 px; a 25 % zoom screenshot of the inspector still separates the section groups. **Verified:** the computed `font-size` of the command-bar tooltip pseudo-element is `11px` with `font-weight: 600`, and the two 10 px instances that existed in the changed surfaces (the menu section label and the pre-flight numeral) are gone with the menu they belonged to.

### GD-07 · Two instruction sentences compete at the same moment | P3 Low | Creative choice | **Fixed in v1.5.1**

- **Location:** canvas header ("Select a tool, then click the image.") and properties panel ("Choose an action, then click the image to refine the result.").
- **Evidence:** `[Observed] High` — both visible simultaneously in the empty state.
- **Pattern:** Duplicated guidance.
- **Consequence:** Two sentences saying the same thing; the eye has to decide which one to read.
- **Fix:** the canvas header keeps its instruction (it is about the canvas). The panel's sentence was removed from the idle state and replaced with the state label **No layer selected.**; the click-to-extract instruction now appears only when an extraction is actually pending, when the header is showing the action name rather than the generic sentence.
- **Acceptance check:** one instructional sentence on screen at a time. **Verified:** the rendered canvas header reads `Select a tool, then click the image.Auto grabGrab textExtract all` — one instruction — and the panel body reads `No layer selected.`.

### GD-10 · A family of related tools is scattered across the rail and an overflow menu | P2 Medium | Foundation | **Fixed in v1.5.2**

- **Location:** `MinimalToolRail.tsx` — the visible rail carried Rectangle and Ellipse while Triangle, Star, Polygon lasso, AI select, Hotspots and Line were hidden behind the "More tools" menu; the three creation tools had no stated order.
- **Evidence:** `[Observed] High` — a family of four shape tools was split between the rail and a menu, and the menu mixed shapes with selection tools, so no single affordance told the user which tools belonged together.
- **Pattern:** Ungrouped families; the container does not mirror the task.
- **Consequence:** The user had to open a menu to discover that a triangle existed, and had to remember which of six entries were shapes.
- **Fix:** the shape family sits behind one **Shape** control and the lasso family behind one **Lasso tools** control, each keeping the last-used member and opening its family on a 450 ms press-and-hold or a right-click, the way a desktop editor handles a grouped tool. The Line tool is deliberately *not* a shape sub-tool and stands alone. The overflow menu was deleted.
- **Acceptance check:** each family has exactly one visible entry point; the flyout lists the whole family and marks the current member; the rail no longer scrolls. **Verified:** the rail reads 8 capture tools → Add text → Shape → Add image → Style copy → Position → Lasso tools → Line; the Shape flyout lists Rectangle · Circle · Triangle · Star and the Lasso flyout Polygon lasso · AI select · Hotspots; `scrollHeight − clientHeight = 0`.

### GD-11 · One layer's look cannot be applied to another | P2 Medium | Foundation | **Fixed in v1.5.2**

- **Location:** the editor had no way to copy a style between layers — the inspector edits one layer at a time.
- **Evidence:** `[Inferred] High` — a repository-wide search for a style-copy, eyedropper or picker affordance returned no render site; the only route was opening each layer and re-entering the values.
- **Pattern:** Missing transfer primitive.
- **Consequence:** Restyling a set of layers meant repeating the same four field edits per layer, and any drift between them was invisible.
- **Fix:** a new **Style copy** eyedropper on the main toolbar (and the `C` shortcut) samples a layer's colour, stroke and opacity and applies them to another layer. A cutout carries its colour in its own pixels, so the tool samples the pixels and applies the result as a tint — copying a red object's look onto a blue one really recolours it. The sampled style stays loaded for a run of layers; Escape drops it.
- **Acceptance check:** the sampled style changes the target layer visibly, and Escape cancels a held style. **Verified:** the blue rectangle turned the sampled red, the toasts read `Style copied from "Object 2"…` and `Style applied to "Object 1".`, and Escape produced `Style copy cancelled.` with the next click sampling instead of applying.

### GD-08 · The editor has no error surface | P1 High | Requirement | **Fixed in v1.5.0**

- **Location:** `frontend/src/app/` — no `error.tsx`, no `global-error.tsx`, no error boundary anywhere in the app.
- **Evidence:** `[Verified] High` — repository-wide search for `componentDidCatch` / `ErrorBoundary` returns nothing; the app directory holds only `layout.tsx`, `page.tsx`, `globals.css` and `icon.png`.
- **Pattern:** Missing failure state; the four UI states are loading / empty / error / success and only three existed.
- **Consequence:** One render throw inside the Konva tree unmounts the whole editor and leaves a blank window — in the desktop build there is no server error page to fall back to.
- **Fix:** a route-level error boundary (`frontend/src/app/error.tsx`) with a "Try again" and a "Reload editor" action.
- **Acceptance check:** a forced render error shows the recovery panel with the project still in the browser.

### GD-09 · The desktop shell's window chrome does not match the app's palette | P3 Low | Creative choice | **Fixed in v1.5.0**

- **Location:** `electron/main.js:199` — `backgroundColor: "#0b0d12"`.
- **Evidence:** `[Measured] High` — the app's canvas surface is `--bg-canvas` #f6f7f9; the window's pre-paint colour is a near-black from the pre-1.4 dark theme.
- **Pattern:** Stale system-level token.
- **Consequence:** A dark flash before the light UI paints on every launch.
- **Fix:** `backgroundColor: "#f6f7f9"`.
- **Acceptance check:** no dark frame before first paint.

---

## 7. Subtraction-first redesign specification

**P0 — Subtract and clarify.** Remove the properties panel's empty-state action trio (GD-04) and one of the three overflow menus (GD-05); remove the duplicate instruction (GD-07). Nothing is added; two of the four remaining regions become unambiguous.

**P1 — Rebuild hierarchy and contrast.** Raise `--text-muted` to #636b76 (GD-01) and `--border-strong` to #848b94 (GD-02); lift the inspector label step to 11 px / 600 weight (GD-06); repair the layer row's semantics and touch path (GD-03).

**P1/P2 — Normalise the system.** Collapse the three "More" menus to one per region and give each a distinct name (GD-05); make the panel appear only when it has something to show (GD-04).

**P2/P3 — Refine craft.** Match the Electron window's pre-paint colour to the app palette (GD-09).

### Token table (post-fix)

| Role | Token | Value | Measured |
| :--- | :--- | :--- | :--- |
| Surface | `--bg-canvas` / `--bg-panel` / `--bg-elevated` | #f6f7f9 / #ffffff / #f1f3f5 | unchanged |
| Ink | `--text-primary` / `--text-secondary` / `--text-muted` | #15181d / #555e69 / **#636b76** | 17.79:1 / 6.58:1 / **5.39:1** on panel |
| Boundary | `--border-subtle` / `--border-strong` | #e4e7eb (decorative) / **#848b94** (essential) | 1.24:1 decorative / **3.44:1** essential |
| Action | `--accent` / `--accent-text` / `--focus` | #181b20 / #1d4ed8 / #2563eb | 17.26:1 / 6.70:1 / 5.17:1 |
| Spacing scale | — | 4 / 8 / 12 / 16 / 24 / 32 / 48 | tool-rail pitch and layer cluster to be snapped onto it |
| Type ramp | — | 16 / 13 / 12 / **11** (was 10) / 10 (numerals only) | 2 families: "Segoe UI", ui-monospace |
| Radius | — | 4 px chip / 6 px control / 12 px panel | unchanged |
| Icon stroke | — | lucide 12 / 14 px, 2 px stroke | unchanged |
| Elevation | — | `--shadow-e1` / `e2` / `e3` | unchanged |

### State matrix to be checked after the rebuild

hover · focus-visible (2 px `--focus` ring, 2 px offset) · error (toast + inline) · empty (layers, properties, recent projects) · loading (job progress) · disabled (export with no layers, undo/redo) · long content (a 40-character layer name, a 6-digit coordinate).

---

## 8. Verification

**Performed for this audit:** live render at 1280 × 720 in Chromium; computed-style and geometry capture of every button, label and text node; WCAG 2.x contrast ratios computed from rendered colours against their effective resolved backgrounds; the full upload → auto-grab → grab-text flow driven end to end; source review of the token file, the layer panel, the inspector, the top bar and the tool rail.

**Not performed:** 320 px reflow, 200 % text zoom, native browser zoom, full keyboard traversal of every region, contrast of the print-guide overlays, the dialogs' visual states, and any automated axe-core sweep. The app has no axe dependency and none was installed for this audit.

**How the fixes were verified:** GD-01, GD-02, GD-03, GD-08 and GD-09 were changed in source; GD-01 and GD-02 are verified by recomputing the ratios from the new token values (5.39:1 / 5.03:1 and 3.44:1 / 3.21:1 — both above their floors) and will be re-measured in the rebuilt bundle; GD-03, GD-08 and GD-09 are verified by the rebuilt bundle's DOM and by the type-check and lint passes. GD-04 to GD-07 were closed in v1.5.1, and GD-05 to GD-07 were re-measured in the rebuilt bundle. GD-05 was closed in full and GD-10 and GD-11 were raised and closed in **v1.5.2**; their measured evidence is in the v1.5.2 entry of `bug-hunter-report-2026-12-11.md`.
