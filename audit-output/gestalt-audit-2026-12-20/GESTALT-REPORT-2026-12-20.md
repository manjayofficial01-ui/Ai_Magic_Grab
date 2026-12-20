# Advanced Gestalt Composition Audit — Ai Magic Grab

**Date:** 2026-12-20 · **Skill:** `advanced-gestalt-composition-manjay` · **Mode:** B — CORRECT (audit + targeted corrections as one workflow)

Evidence screenshots: `shots/` (before-* / after-*). Source: `frontend/src`.

---

## 1. Executive Summary

- **Product:** Ai Magic Grab v1.15.0 — local-first image/design editor (Next.js 15, React 19, Konva, Electron shell)
- **Application type:** Professional editing / creative application (not a marketing or admin surface)
- **User group:** Designers and content creators doing repeated extraction, layout and export work; occasional users on first run
- **Primary task:** Open an image, extract or draw editable layers, refine them, export
- **Reviewed routes:** `/` (single-page editor shell)
- **Reviewed states:** blank canvas, image loaded, single layer selected (object / text), multi-selection, layer-row hover/focus, row actions menu, shape flyout, guides menu, command palette, advanced inspector, Position panel, 375 px command sheet
- **Reviewed viewports:** 1440×900, 1440×600, 1280×800, 1024×768, 768×900, 375×812, 320×640 (overflow check)
- **Evidence available:** live rendered app (Playwright/Chromium), DOM geometry, computed styles, hit-testing, source inspection
- **Evidence limitations:** Chromium only; no Firefox/Safari, no screen-reader pass, no real touch hardware (`hover:none` behaviour inferred from CSS); backend-dependent AI flows not exercised (local mode used)
- **Assessment coverage:** 100 % (14/14 categories assessed)
- **Overall score:** **66.6 → 80.0** (baseline → after corrections)
- **Assessment status:** baseline **NEEDS CORRECTION**; after corrections all confirmed P1/P2 findings are resolved, score is below the 90 target → **NEEDS CORRECTION (target not yet met; no unresolved P0/P1)**

**Most consequential findings**

1. **AGC-001 (P1):** the per-layer hover/focus action cluster (4 buttons, 112 px) was painted over the layer name (117 px) inside a 207 px row. Hovering or focusing a row made its centre activate *Send backward* (or *Lock* / *Delete*) instead of selecting the layer; on touch the cluster was always live.
2. **AGC-002 (P2):** the tool rail clipped its bottom tools (Line, Edit history) below ~660 px viewport height with no scroll — confirmed unreachable at 1440×600.
3. **AGC-003 (P2):** the inspector's **More** button was a one-way door into the legacy advanced inspector; its close button promised to "restore the Inspector" but only cleared the context.
4. **AGC-004 (P2):** below 1024 px the entire top command bar was hidden with no overflow — Undo/Redo, preferences, help, guides and plugins were unreachable on tablets and phones.
5. **AGC-005 (P2):** at 375 px the action bar's *Auto grab* used a stacked-layers icon directly beneath the top bar's stacked-layers *Toggle layers* button — two different functions, one glyph, same column.

---

## 2. Overall Assessment

| ID | Category | Weight | Baseline rating | Baseline pts | After rating | After pts | Evidence |
|---|---|---:|---:|---:|---:|---:|---|
| C01 | Semantic and functional grouping | 12 | 3 | 7.2 | 4 | 9.6 | Row actions vs row selection; Grab text mode vs action; top-bar families |
| C02 | Proximity and spacing relationships | 9 | 4 | 7.2 | 4 | 7.2 | Top bar 2 px within / 13 px between groups; inspector `space-y-4`; row `space-y-1` |
| C03 | Similarity and visual consistency | 7 | 3 | 4.2 | 4 | 5.6 | Duplicate Layers glyph at 375 px (fixed); advanced inspector visual language (open) |
| C04 | Common region and containment | 6 | 3 | 3.6 | 4 | 4.8 | Row region broken by overlay (fixed); advanced inspector cards vs flat sections (open) |
| C05 | Alignment, continuity, connectedness | 7 | 4 | 5.6 | 4 | 5.6 | Shared leading edges; rail cut-off (fixed) |
| C06 | Figure–ground and negative space | 7 | 3 | 4.2 | 4 | 5.6 | Icons over layer name (fixed); canvas remains clearly primary |
| C07 | Visual hierarchy and attention | 10 | 4 | 8.0 | 4 | 8.0 | Single accent CTA Export; active tool fill; disabled align row noise (fixed) |
| C08 | Typography, color, readability | 7 | 4 | 5.6 | 4 | 5.6 | Prior audit tokens hold; 12 px floor; contrast unchanged |
| C09 | Application architecture and command scope | 9 | 3 | 5.4 | 4 | 7.2 | Object-scope row commands; hidden command bar (fixed); group-2 scope mix (open) |
| C10 | Interaction states, motion, feedback | 6 | 3 | 3.6 | 4 | 4.8 | Persistent focus-within overlay (fixed); menu focus/Escape; pressed mode state |
| C11 | Information density and cognitive efficiency | 5 | 4 | 4.0 | 4 | 4.0 | Dense but organized; three rail separators |
| C12 | Responsive and adaptive composition | 5 | 2 | 2.0 | 4 | 4.0 | Rail clipping + missing commands (fixed); unlabeled action icons <sm (open) |
| C13 | Accessibility and inclusive relationships | 7 | 3 | 4.2 | 4 | 5.6 | Touch row interception (fixed); keyboard menu access; aria-pressed; aria-labels present |
| C14 | Design-system consistency and maintainability | 3 | 3 | 1.8 | 4 | 2.4 | Tokens reused; two inspector visual languages (open) |
| | **Total** | **100** | | **66.6** | | **80.0** | Score = 100 × Σpts / 100; coverage 100 % |

Bands: 66.6 = *significant redesign opportunities*; 80.0 = *good, with identifiable improvements*. Scores are internal design-review heuristics, not usability predictions.

---

## 3. Severity Summary

| Priority | Baseline count | Resolved | Remaining | Main consequence |
|---|---:|---:|---:|---|
| P0 Critical | 0 | 0 | 0 | — |
| P1 Major | 1 | 1 | 0 | Row clicks triggered wrong commands (Lock/Delete/Reorder) instead of selecting |
| P2 Moderate | 4 | 4 | 0 | Unreachable tools/commands; trapped inspector mode; icon collision |
| P3 Minor | 3 | 2 | 1 | Disabled align row noise; mode/action styling; group-2 scope mix |
| Opportunities | 2 | 0 | 2 | Blank-state copy mismatch; advanced inspector visual unification |

---

## 4. Existing Composition Architecture

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Top bar 56px  [Identity: M · product · project · save]  [Undo Redo | New Rulers │
│               Compare Guides Batch Preflight Palette | AI MCP Prefs Wheel Help]│
│               … [Zoom Reset Fullscreen Save] [Export ▾]                      │
├────┬──────────┬────────────────────────────────────────────────┬─────────────┤
│Tool│ Layers   │ Action bar 44px:  [tool hint]   [Auto grab Grab │ Inspector   │
│rail│ 224px    │                                 text Unflatten │ 288px       │
│48px│ header:  │                                 Extract all]   │ header:     │
│    │ Layers N │ ┌────────────────────────────────────────────┐ │ title + More│
│ 9  │ history+ │ │ Canvas host: artboard, rulers, guides,     │ │ sections:   │
│capt│ new col- │ │ overlays (status banner, shape defaults,   │ │ Character/  │
│ure │ lapse    │ │ Position panel, hotspot dock, blank card,  │ │ Paragraph/  │
│ 7  │ rows:    │ │ toast bottom-centre)                       │ │ Transform/  │
│crea│ [thumb]  │ │                                            │ │ Arrange/    │
│te  │ name/sub │ └────────────────────────────────────────────┘ │ Appearance/ │
│ 1  │ [actions]│                                                │ Layer       │
│line│ [eye]    │                                                │             │
│ 1  │ [Bg]     │                                                │             │
└────┴──────────┴────────────────────────────────────────────────┴─────────────┘
```

- **Command scope:** history (Undo/Redo) · document/view (New project, Rulers, Compare, Guides, Zoom, Reset, Fullscreen, Save, Export) · extraction/QA (Batch, Pre-flight) · application (Command palette, AI, MCP, Preferences, Color Wheel plugin, Help) · selection (Align, Distribute, Order) · object (layer row actions, layer fields) · local control (field resets, fill None).
- **Spacing system:** Tailwind 4 px base; 2 px gaps within top-bar groups, 13 px across separators; 8 px row gaps; 12 px panel padding; 16 px inspector section spacing.
- **Tokens:** `--bg-panel`, `--bg-canvas`, `--bg-elevated`, `--bg-hover`, `--bg-active`, `--border-subtle`, `--border-strong`, `--accent`, `--accent-text`, `--text-primary/secondary/muted`, `--danger`, `--shadow-e1..e3`; 12 px minimum type; `tracking-[0.08em]` caps.
- **Constraints:** desktop-editor conventions (48 px rail, icon-only top bar with tooltips), touch targets ≥ 44 px below `sm`, responsive drawers below `lg`, Electron packaging.

---

## 5. Detailed Findings

### AGC-001 — Layer row action cluster covers the layer name and hijacks row clicks

- **Location:** Layers panel, every object/text row
- **Component:** `frontend/src/components/MinimalLayerPanel.tsx` (row markup, previously `div.absolute.right-9 … group-hover:pointer-events-auto`)
- **Viewport / state:** all widths; hover, focus-within, and `hover:none` (always live)
- **Severity:** P1 · **Evidence:** VERIFIED (DOM geometry + hit-testing + interaction) and OBSERVED (screenshots)
- **Principles:** G01 Proximity, G02 Similarity, G03 Common Region, G06 Figure–Ground, G10 Common Fate; command scope §14.1 (object commands must not own the row's selection action)
- **Observed:** row `[56..263]` (207 px); name block `x 101..218`; overlay `[114..226]` with buttons *Bring forward* `[114..142]`, *Send backward* `[142..170]`, *Lock* `[170..198]`, *Delete* `[198..226]`. Hover at 55 % width → `elementFromPoint` = **Send backward**. Clicking there left selection unchanged (inspector header stayed "Select"); clicking at 20 % (thumbnail) selected. Focus-within kept the cluster painted over the name after a normal click (shot `before-02`).
- **Intended:** row click (anywhere on the label or thumbnail) selects the layer; object commands are available but subordinate.
- **Perceived:** the row is a label with action buttons drawn on top of it; the centre of the label behaves like the second action button.
- **Consequence:** mis-activation of reorder, Lock, or Delete when intending to select; on touch devices the cluster is always interactive, so tapping the name area never selects; layer names are unreadable while hovered/focused.
- **Root cause:** four 28 px buttons positioned absolutely inside a 207 px row with no reserved space.
- **Correction implemented:** replaced the overlay with an in-flow 28 px overflow trigger (`MoreHorizontal`, `aria-label="Actions for <layer>"`) that opens a fixed-position `role="menu"` (Bring forward, Send backward, Lock/Unlock, Delete) anchored to the row's trailing edge, flipping above near the viewport bottom. Eye toggle stays in place.
- **Acceptance / result:** hover at 50 % hits text `Inter`; click selects (`header: "Text"`, row `[SEL]`); menu items and disabled states correct; *Bring forward* reorders; *Lock* → *Unlock*; ArrowDown opens and focuses first enabled item; Escape closes and returns focus to the trigger; menu box `[87,199,176,151]` stays inside the 224 px panel. **RESOLVED**

### AGC-002 — Tool rail clips lower tools at short viewport heights

- **Location:** left tool rail (`nav[aria-label="Tools"]`)
- **Component:** `MinimalToolRail.tsx`, `globals.css`
- **Viewport / state:** 1440×600 (and any height below ~660 px)
- **Severity:** P2 · **Evidence:** VERIFIED
- **Principles:** G05 Good Continuation, G07 Closure, G13 Familiarity; C12 responsive
- **Observed:** at 600 px height rail bottom = 600, *Edit history* top 606 / bottom 622, `overflow-y: visible`, `scrollHeight 566 > clientHeight 544`, hit-test at the last button returned `NAV` — unreachable. Line tool and history were cut off with no scrollbar.
- **Consequence:** two tools are inaccessible in common laptop browser viewports.
- **Root cause:** flex column with fixed content height and no overflow handling.
- **Correction:** `overflow-y-auto overflow-x-hidden` + slim `.amg-rail-scroll` scrollbar (5 px, track-free so 32 px icons stay on the rail axis); `shrink-0` on separators, group wrappers and standalone buttons.
- **Result:** at 600 px `overflowY: auto`, scrollable; after scroll last button `[560..592]` inside rail, hit-test returns *Edit history*. **RESOLVED**

### AGC-003 — Advanced inspector is a one-way mode

- **Location:** right panel, **More** button in the Properties header
- **Component:** `MinimalInspector.tsx` (`advanced` state), `InspectorPanel.tsx` header close button
- **Severity:** P2 · **Evidence:** VERIFIED
- **Principles:** G02 Similarity (same panel, two visual languages), G13 Familiarity (close restores), state/ownership
- **Observed:** More → header "Properties · Select" (uppercase, accent icon, cards with accent-tinted borders, `X (px)` labels). Clicking the header X (title "Close properties and restore the Inspector") → header "Inspector", still the advanced panel, `hasMoreBtn: false`, no control to return to the compact Properties inspector. With no active context the X is not even rendered.
- **Consequence:** users who click More lose the compact inspector and its section structure with no way back; the tooltip's promise is false.
- **Root cause:** `advanced` is local state set to `true` and never reset; `onCloseProperties` only clears `propertiesContext`.
- **Correction:** the advanced branch now passes `onCloseProperties={() => { setAdvanced(false); props.onCloseProperties?.(); }}` — the X always exists in advanced mode and restores the compact inspector.
- **Result:** More → "Properties · Select" → X → minimal header "Text" + **More** button, advanced panel gone. **RESOLVED** (visual unification of the two inspector languages remains open, see §9)

### AGC-004 — Command bar disappears below 1024 px with no overflow

- **Location:** top bar, `hidden … lg:flex` command group
- **Component:** `MinimalTopBar.tsx`
- **Viewport / state:** < 1024 px (tablet/phone), any state
- **Severity:** P2 · **Evidence:** VERIFIED
- **Principles:** G13 Familiarity, G15 Negative Space used as loss; toolbar overflow §15.6; C12
- **Observed:** at 768 px header buttons = layers toggle, inspector toggle, zoom strip, reset, fullscreen, save, export; at 375 px only logo, layers, inspector, Export. Undo/Redo, New project, Rulers, Compare, Guides, Batch, Pre-flight, Command palette, AI, MCP, Preferences, Color Wheel, Help are all absent. No keyboard on touch devices.
- **Consequence:** touch users cannot undo/redo or reach preferences, plugins, guides or help.
- **Root cause:** a single `lg:flex` container with no overflow alternative.
- **Correction:** added a `lg:hidden` **More commands** button in the right group opening a fixed right-aligned sheet (`role="menu"`, `aria-label="All commands"`, max-h with internal scroll) with labelled rows grouped **History** (Undo, Redo), **Document & view** (New project, rulers toggle, compare toggle, zoom in/out, reset view, full screen, save archive), **Guides** (7 radio options with checks), **Tools** (Batch extraction, Pre-flight check, Command palette), **Application** (AI assistant, MCP servers, Preferences, Color Wheel plugin, Shortcuts & help). Same handlers, same disabled logic, same checkmarks as the desktop bar; desktop ≥ 1024 unchanged.
- **Result:** at 375 px header shows `More commands, Toggle layers, Toggle properties, Export`; sheet box `[75,64,288,732]` (content 862 → scrolls), 25 items, 5 headings; tapping *Show rulers* toggled rulers and closed the sheet; Escape closes; More button hidden at 1440. **RESOLVED**

### AGC-005 — *Auto grab* icon duplicates *Toggle layers* on phones

- **Location:** action bar (leftmost command) vs top bar right group
- **Component:** `MinimalActionBar.tsx`
- **Viewport / state:** < 640 px where action labels are hidden (`hidden sm:inline`)
- **Severity:** P2 · **Evidence:** VERIFIED (icon classes, rendered positions)
- **Principles:** G02 Similarity, G13 Familiarity, G14 Contrast
- **Observed:** top bar *Toggle layers* uses `lucide-layers`; action bar *Auto grab* used `lucide-layers-3`; at 375 px both are icon-only and sit in the same column (x ≈ 211), 20 px apart, while the four action buttons render no visible text.
- **Consequence:** users confuse "open Layers panel" with "auto-detect objects"; the four unlabeled commands at phone width are guesswork.
- **Root cause:** icon choice + label breakpoint.
- **Correction:** *Auto grab* now uses `Boxes` (distinct glyph family from Layers and from Scan/Sparkles/Type). Icon-only labels at < 640 px remain (space-constrained; `aria-label` and `title` present) — documented as an open limitation.
- **Result:** action bar icons = `boxes, type, scan, sparkles`; top bar = `layers`. **RESOLVED (partially — labels still hidden < 640 px)**

### AGC-006 — Disabled "Align to selection" row duplicates "Align to canvas"

- **Location:** inspector → Arrange (single selection)
- **Component:** `MinimalInspector.tsx` `ArrangeRow`
- **Severity:** P3 · **Evidence:** VERIFIED
- **Principles:** G09 Prägnanz, G14 Focal Points, G02 Similarity
- **Observed:** for one selected layer the Arrange section showed two stacked rows of six identical alignment icons; the first was entirely disabled under the caption "ALIGN TO SELECTION · SELECT 2+ LAYERS".
- **Consequence:** 12 icon buttons where 6 apply; two visually identical rows with different targets.
- **Correction:** the selection-align block renders only when `selectionCount >= 2`.
- **Result:** single selection → `["ALIGN TO CANVAS"]`; Ctrl-click second layer → `["ALIGN TO SELECTION","ALIGN TO CANVAS"]`. **RESOLVED**

### AGC-007 — *Grab text* looks like a momentary action but switches a persistent mode

- **Location:** action bar, second command
- **Component:** `MinimalActionBar.tsx`, `EditorShell.tsx`
- **Severity:** P3 · **Evidence:** VERIFIED
- **Principles:** G02 Similarity; tool types §15.4 (momentary vs exclusive mode); mode awareness §21.3
- **Observed:** Auto grab / Unflatten / Extract all run once; Grab text activates `text_grab` and stays active, yet all four buttons were styled identically with no pressed state. Only the rail indicated the mode.
- **Correction:** action bar receives `grabTextActive={editorTool === "select" && toolMode === "text_grab"}`; the button gets `aria-pressed` and an active treatment (`border-(--accent) bg-(--bg-active) text-(--text-primary)`).
- **Result:** after clicking *Grab text* → `aria-pressed="true"`, active classes applied. **RESOLVED**

### AGC-008 — Top-bar group 2 mixes document, view, extraction and application scopes (P3 / Opportunity)

- **Location:** top bar, second group between separators
- **Component:** `MinimalTopBar.tsx`
- **Severity:** Opportunity · **Evidence:** VERIFIED (order and gaps measured)
- **Observed:** `New project | Rulers | Compare | Guides | Batch extraction | Pre-flight | Command palette` share a 2 px-gap group separated by 13 px from neighbours; Command palette is application-scope.
- **Decision:** **not changed** — the existing order is explicitly frequency-ordered (documented in the source comment), the separator already differentiates families, and moving the palette would trade a minor scope inconsistency for a spatial-memory regression. Recorded as an opportunity.

### AGC-009 — Blank state gives two different first-step instructions (Opportunity)

- **Location:** Layers panel empty copy ("No editable layers yet. Grab an object or text to add one.") + Background row count "1" vs canvas card ("Drop an image to start").
- **Decision:** **not changed** — both statements are true of the document model (Background exists as a base layer); wording alignment is a product-copy decision, not a confirmed composition defect.

---

## 6. Proposed Composition Architecture

No shell-level re-architecture was required; the existing regions already match the professional-editor convention. The corrected relationship model:

```
Top bar:      [Identity] │ History │ Document · View │ Tools │ Application │ … View controls · Export
Tool rail:    Capture modes ‖ Creation tools ‖ Line ‖ History        (scrolls; slim scrollbar)
Layers:       row = [thumb] [name + meta] [⋯ actions] [visibility]    (actions never overlap the label)
Action bar:   [current tool hint]                          [extraction commands + Grab text mode]
Canvas:       primary figure; floating Position panel is selection-scope and suppresses the inspector's Arrange
Inspector:    Properties (compact) ⇄ More → Advanced; X always returns to compact
< 1024 px:    Top bar gains ⋯ More commands sheet containing the hidden command bar
```

Command ownership rules confirmed after correction:

| Scope | Owner | Not |
|---|---|---|
| Layer selection | Row body click / Enter / Space | row action buttons (now behind ⋯) |
| Object commands (order, lock, delete) | Row ⋯ menu, inspector Layer section | row body |
| Tool mode | Rail (filled accent) + action bar pressed state for Grab text | — |
| Selection commands | Inspector Arrange, Position panel | Layers header (except Merge/Clear for multi-selection) |
| Document/view/application commands | Top bar (≥ lg), More sheet (< lg) | — |

---

## 7. Correction Roadmap

**Immediate (done in this pass)**
1. AGC-001 row overflow menu (P1)
2. AGC-002 rail scroll (P2)
3. AGC-003 inspector round trip (P2)
4. AGC-004 small-screen command sheet (P2)
5. AGC-005 Auto grab icon (P2)
6. AGC-006 hide disabled selection-align row (P3)
7. AGC-007 Grab text pressed state (P3)

**Deferred / open (documented, not implemented)**
- Unify the advanced inspector's visual language with the compact inspector (cards + accent-tinted borders + `X (px)` labels vs flat sections + `X`), or retire the legacy panel.
- Visible labels for the four action-bar commands below 640 px (needs a two-row action bar or a shorter label set).
- Blank-state copy alignment (AGC-009).
- Top-bar group-2 scope ordering (AGC-008, intentional frequency order).

---

## 8. Verification Plan (executed)

| Check | Command / method | Result |
|---|---|---|
| Type check | `npx tsc --noEmit` | exit 0 |
| Lint (6 changed files) | `npx eslint …` | 0 errors, 2 warnings (both pre-existing: `EditorShell` hook deps, unused `selectedLayerId` prop) |
| Static export | `NEXT_EXPORT=true npm run build` | exit 0; route 209 kB, first load 311 kB |
| Layer row hit-test & selection | Playwright hover/click at 50 % width | hover hits text; click selects |
| Row menu | open, reorder, lock, Escape, ArrowDown | all pass, focus restored |
| Rail at 600 px | scroll + hit-test last button | reachable |
| Inspector round trip | More → X | compact inspector restored |
| Arrange rows | single vs Ctrl-click multi | 1 label vs 2 labels |
| Grab text mode | click, read `aria-pressed` | `true` + active classes |
| Mobile sheet | open, toggle rulers, Escape | pass; 25 items, scrollable |
| Horizontal overflow | 320 / 375 / 768 / 1024 / 1280 / 1440 | none |
| Page errors | all runs | `[]` |

Regression status: AGC-001 RESOLVED · AGC-002 RESOLVED · AGC-003 RESOLVED · AGC-004 RESOLVED · AGC-005 PARTIALLY RESOLVED (icon fixed; labels still hidden < 640 px) · AGC-006 RESOLVED · AGC-007 RESOLVED · AGC-008 DEFERRED (opportunity) · AGC-009 DEFERRED (opportunity).

---

## 9. Limitations

- Rendered checks were Chromium-only; Firefox/Safari scrollbar behaviour for `.amg-rail-scroll` and `position: fixed` menus inside the Electron shell were not exercised.
- Touch behaviour (`hover:none`) was inferred from CSS and the removal of the overlay; no physical touch device was tested.
- Screen-reader announcement of the new menus (roles `menu`/`menuitem`, focus move) was verified through DOM focus only, not with assistive technology.
- AI/extraction backend flows were not run (local mode); the action-bar commands were checked for state and layout, not job execution.
- The advanced `InspectorPanel` was inspected for header/exit behaviour only; its full property coverage was not re-audited.
- Scores are internal review heuristics with 100 % category coverage but a single reviewer.

---

## 10. Implementation Results

**Files modified**

| File | Change |
|---|---|
| `frontend/src/components/MinimalLayerPanel.tsx` | New `LayerActionsMenu` (overflow trigger + fixed `role="menu"`, viewport flip, outside-click/Escape/scroll dismissal, focus return); removed the hover overlay cluster; row layout `[thumb][name][⋯][eye]`. |
| `frontend/src/components/MinimalToolRail.tsx` | Rail `overflow-y-auto overflow-x-hidden amg-rail-scroll`; `shrink-0` on separators, group wrappers, standalone buttons. |
| `frontend/src/app/globals.css` | `.amg-rail-scroll` slim 5 px scrollbar, transparent track. |
| `frontend/src/components/MinimalInspector.tsx` | Advanced branch closes back to compact (`setAdvanced(false)` + context clear); `ArrangeRow` renders selection-align block only for 2+ layers. |
| `frontend/src/components/MinimalActionBar.tsx` | `Layers3` → `Boxes` for Auto grab; new `grabTextActive` prop with `aria-pressed` and pressed styling. |
| `frontend/src/components/EditorShell.tsx` | Passes `grabTextActive` to the action bar. |
| `frontend/src/components/MinimalTopBar.tsx` | `moreOpen` state; **More commands** button (`lg:hidden`) + grouped command sheet with 25 items; existing menus close it. |

**Design-system improvements:** the row overflow menu reuses existing tokens (`--bg-panel`, `--border-subtle`, `--shadow-e3`, `--danger` on hover), the same 28 px row-control size as the eye button, and the same focus/Escape conventions as the tool-rail flyouts. The new sheet uses the same heading typography (`text-xs font-medium uppercase tracking-[0.08em]`) as the Guides menu.

**Final assessment:** the editor shell's perceived structure now matches its command ownership in the three places where it did not (layer rows, short viewports, small screens). No P0/P1 remains; the score rises from 66.6 to 80.0 on identical coverage. The next highest-value work is unifying the advanced inspector's visual language and giving the phone action bar visible labels.
