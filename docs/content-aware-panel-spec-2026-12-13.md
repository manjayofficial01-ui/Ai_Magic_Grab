# Content-Aware Panel Spec — Text & Object tools

**Date:** 2026-12-13
**Skill:** graphic-design-astra-manjay (inventory → hierarchy → build → audit)
**Sources:** Adobe Photoshop (Properties / Character / Paragraph panels, contextual task bar), Adobe InDesign (Character, Paragraph, Transform), Canva (Format text toolbar, Position panel), verified via web research on 2026-12-13.
**Rule applied:** only controls wired to a real schema field and a real store mutation. No decorative or inert properties.

---

## 1. Research summary — what a designer expects

### Text (core / expected)

| Control | PS | ID | CV | Status in LayerCraft before this change |
| :--- | :---: | :---: | :---: | :--- |
| Font family | ✓ | ✓ | ✓ | present (now incl. local fonts) |
| Font size (+/− stepper) | ✓ | ✓ | ✓ | numeric only, no stepper |
| Bold / Italic toggles | ✓ | ✓ | ✓ | weight dropdown only; `fontStyle` field unused in panel |
| Font colour | ✓ | ✓ | ✓ | present |
| Alignment L/C/R | ✓ | ✓ | ✓ | present |
| Justify | ✓ | ✓ | ✓ | **not implemented** — `align` union is left/center/right |
| Tracking (letter spacing) | ✓ | ✓ | ✓ | present |
| Leading (line spacing) | ✓ | ✓ | ✓ | present |
| Case (aA) | ✓ | ✓ | ✓ | **not implemented** — would mutate the text string; no non-destructive `textTransform` field |
| X / Y / W | ✓ | ✓ | ✓ | X/Y present, W only in advanced panel |
| Rotation / opacity | ✓ | ✓ | ✓ | present |
| Align / arrange / duplicate / lock / hide | ✓ | ✓ | ✓ | only in separate Position tool and Layers panel |

### Object (core / expected)

| Control | PS | ID | CV | Status before |
| :--- | :---: | :---: | :---: | :--- |
| X / Y / W / H | ✓ | ✓ | ✓ | present |
| Lock aspect ratio | ✓ | ✓ | ✓ | advanced only |
| Rotation / opacity | ✓ | ✓ | ✓ | present |
| Flip H / V | ✓ | ✓ | ✓ | **not implemented** — `scaleX/scaleY` exist and renderer/export honour negative values |
| Blend mode | ✓ | ✓ | limited | advanced only |
| Fill / stroke / corner radius (shapes) | ✓ | ✓ | ✓ | floating toolbar only |
| Tint / tone | ✓ | ✓ | ✓ | tint present, tone advanced only |
| Align / arrange / duplicate / lock / hide | ✓ | ✓ | ✓ | separate Position tool / Layers panel |

---

## 2. Integrated spec

### Text panel — order and grouping

1. **Character** — Font family; Size with −/+ stepper; Bold and Italic toggles (`aria-pressed`); Weight; Colour.
2. **Paragraph** — Alignment L/C/R; Letter spacing; Line spacing. (Justify/case withheld — see §3.)
3. **Transform** — X, Y, W; Rotation; Opacity.
4. **Arrange** — align left/centre/right/top/middle/bottom **to canvas**; bring to front / send to back.
5. **Layer** — duplicate, lock, hide, delete.
6. **Local fonts** — import / apply / remove (already present).

### Object panel — order and grouping

1. **Transform** — X, Y, W, H; link/unlink aspect ratio; Flip horizontal / vertical; Rotation; Opacity.
2. **Appearance** — Blend mode; Tint + strength; Remove object background.
3. **Shape** (only when the layer is a vector shape) — Fill, Stroke, Stroke width, Corner radius.
4. **Arrange** — same six canvas alignments + front/back.
5. **Layer** — same four actions.

### Interaction rules

- Toggle buttons use `aria-pressed` and a filled state; never colour alone.
- Numeric fields keep `font-variant-numeric: tabular-nums` and commit on change via the store (one history entry per edit).
- Align scope is **canvas** for these buttons; the Position panel keeps selection-relative alignment, so the two surfaces do not disagree.
- Flip uses negative `scaleX`/`scaleY`; PNG/JPG (ctx.scale), SVG (`scale()`), PSD and Konva all honour it.
- Every button has an accessible name; hit targets ≥ 28 px.

---

## 3. Deliberately not added

| Control | Reason |
| :--- | :--- |
| Justify alignment | `TextLayer.align` is typed left/center/right; widening it changes the shared schema and export layout. |
| Case transform (aA) | No `textTransform` field; applying case would overwrite the user's actual string. |
| Baseline shift, kerning pairs, H/V scale, slant, underline, lists, drop caps | No schema/render/export support; adding them would be inert placeholders. |
| Shadow / glow / outline effects | Not in the document schema. |
| Underline / strikethrough | Not in the document schema. |

---

## 4. Verification plan

1. `tsc --noEmit`, ESLint on changed files.
2. Live harness: seed a project with one text and one shape/object layer; for each new control, assert the store/document value changes.
3. Confirm flip renders mirrored on canvas and exports (PNG + SVG) without error.
4. Confirm focus rings, `aria-pressed`, and no sub-11 px text regress.
5. Screenshot the two panels at 1280.

---

## 5. Verification result — 2026-12-13

**Implemented in** `frontend/src/components/MinimalInspector.tsx` (grouped sections + controls) and `EditorShell.tsx` (new action callbacks).

| Check | Status | Evidence |
| :--- | :--- | :--- |
| TypeScript `tsc --noEmit` | verified | clean |
| ESLint changed files | verified | 0 errors (1 pre-existing EditorShell hook warning) |
| Text Character/Paragraph/Transform sections | verified | rendered headings; font + size stepper + B/I toggles + colour |
| Bold / Italic toggles | verified | document `fontWeight` 400→700, `fontStyle` normal→italic |
| Size stepper | verified | 32 → 33 px |
| Paragraph alignment | verified | `align` left→right |
| Text width | verified | `width` 300→360 |
| Canvas align | verified | `x` 40→0 with "Align left to canvas" |
| Lock / hide actions | verified | `locked`/`visible` toggled in document |
| Object link aspect / flip H / flip V | verified | `scaleX`/`scaleY` = −1; link toggle pressed state |
| Blend mode | verified | `blendMode` → multiply |
| Bring to front | verified | `layerOrder` ended with the object id |
| No text below 11 px | verified | live tree-walk returned [] |
| No page errors | verified | 0 |
| Flip renders on canvas | verified | before/after screenshots; no runtime error |
| SVG/PSD export of flipped layer | **not re-tested this run** | code paths use `scaleX/scaleY`; needs a dedicated export check |
| Case/justify/underline/lists | not implemented | see §3 |

Harness: `scripts/content-panel-regression.mjs` — 17/17 checks PASS.
Screenshots: `audit-output/content-panel-text.png`, `audit-output/content-panel-object.png`, `audit-output/panel-before-flip.png`, `audit-output/panel-after-flip.png`.

---

## 6. Slider + Fill: None pass — 2026-12-13

### 6.1 Spacing sliders

The Letter/Line spacing pair shared a `grid-cols-2` row inside a 288 px panel. Each
column was ~128 px, and once the 56 px number box and its gap were subtracted, the
rail was ~66 px long — about 1.2 px per step on a −5…80 range. The number box also
could not be typed into safely: it was a controlled input bound to the store, so a
lone `-` re-rendered as `0` before the `3` arrived.

| Before | After |
| :--- | :--- |
| Two rails side by side, ~66 px each | One full-width rail (264 px) per row |
| Value hidden in the label (`Letter spacing · 12`) | Value box at the end of the label row, unit beside it |
| Typing `-` reset to 0 | Uncommitted draft while focused; commits on blur/Enter |
| No way back to the default | Reset button appears only when the value differs |
| Native grey track, no filled portion | 4 px track, accent fill up to the thumb, 14 px handle |

`SliderField` (MinimalInspector) also drives Rotation and Opacity, so the object and
text panels now share one slider pattern. Opacity renders 0–1 as 0–100 % through the
`scale` prop; the store still receives 0–1.

CSS lives in `globals.css` (`.ui-range`): the native input stays for keyboard
stepping and screen-reader semantics, only the skin is replaced. `--range-fill` is
written inline per slider. The unfilled track uses `--border-strong` (3.44:1) to keep
the WCAG 2.2 §1.4.11 boundary; focus rings the thumb rather than the 16 px rail.

### 6.2 Fill: None

`TextLayer.fill` is now `string | null` (frontend type + Pydantic `str | None`; the
hex pattern still applies to every non-null value). `null` is Fill: None: the layer
keeps its box, spacing and mask and paints nothing — the InDesign behaviour, not a
deletion.

| Surface | Behaviour |
| :--- | :--- |
| Colour row (both panels) | Swatch + editable hex + no-fill button (red diagonal over checker) |
| None active | Swatch shows checker + slash, hex box is empty with a "None" placeholder |
| Typing a hex while None | Re-enables the fill (Illustrator behaviour, not a disabled field) |
| Canvas / inline editor | Paints `transparent` |
| SVG export | `fill="none"` |
| PSD export | `fillColor` omitted; the rasterised layer carries the empty paint |
| Preflight | Contrast check skipped (no ink to score) |
| Style copy/paste | Copies and applies None like any other fill |
| Reload | Survives (IndexedDB) |

Tint reuses the same swatch primitive (`FillSwatch`), and picking a tint colour now
raises strength from 0 to 1 — previously the picker appeared to do nothing.

### 6.3 Verification

| Check | Status | Evidence |
| :--- | :--- | :--- |
| Rail is full width, stacked | verified | 264 px rail; rails 40 px apart vertically |
| Drag sets letter spacing | verified | 0 → 64.5 |
| Typing `-3` sticks | verified | `letterSpacing = -3` |
| Typing `2.4` line spacing | verified | `lineHeight = 2.4` |
| Drag line spacing | verified | 2.4 → 1.44 |
| Reset appears when dirty / restores default | verified | button only at ≠0; back to 0 |
| None stores null | verified | `fill = null` |
| None removes ink from canvas | verified | white pixels 1376 → 0 after deselect |
| Hex typing restores fill | verified | `fill = #ff3366` |
| None survives reload | verified | `fill = null` after reload |
| No text below 11 px | verified | audit tree-walk returns 0 |
| No page errors | verified | 0 |

Harness: `scripts/slider-color-regression.mjs` — 22/22 PASS.
Also re-ran: `content-panel-regression.mjs` (all pass), `text-tool-regression.mjs`,
`local-font-regression.mjs` — no errors.
Screenshots: `evidence/slider-zoom-2026-12-13.png`, `evidence/color-none-zoom-2026-12-13.png`,
`evidence/panel-text-final-2026-12-13.png`, `evidence/panel-object-final-2026-12-13.png`.

---

## 7. One home per control — 2026-12-13

A live audit (`scripts/duplicate-controls-audit.mjs`) walked every visible
`[aria-label]` on screen and grouped them by name. Three overlaps were real, and
one of them was large:

| State | Duplicated controls | Where |
| :--- | :--- | :--- |
| Text tool + text layer | font size ×2, Bold ×2, Italic ×2 (+ font, colour, align, spacing under different labels) | floating bar vs inspector |
| Shape tool + shape layer | Opacity ×2, fill/stroke/width ×2 | floating bar vs inspector |
| Position panel open | Bring to front ×2, Send to back ×2, canvas align ×6 | Position panel vs inspector Arrange |
| Advanced panel + shape tool | next-shape fill/stroke/width | advanced panel vs floating bar |
| Advanced panel, action context | Auto grab / Grab text / Extract all | advanced panel vs action bar |

### 7.1 Decision

The **inspector owns layer properties**. Nothing else may render a control that
writes the same layer field. Floating surfaces are limited to what the inspector
structurally cannot show:

- **`FloatingShapeDefaults`** (replaces the 444-line `FloatingToolToolbar`) — the
  style of the *next* shape while a shape tool is armed and nothing is selected:
  fill, stroke, width, plus corners (rectangle) or points (star). It carries no
  layer controls and disappears the moment a shape is selected, because from
  then on the inspector describes that layer.
- **Position panel** — align/distribute/order, the one thing the inspector has no
  room for. While it is open the inspector withdraws its Arrange row
  (`onAlign`/`onOrder` become undefined) instead of repeating six align buttons
  and two order buttons underneath it.

Everything that used to live only in the floating bar moved into the inspector
rather than being dropped: shape fill, stroke and stroke width now sit at the top
of the object panel's Appearance section; corner radius and star points moved
into the shape-defaults bar; the "Click the canvas to add text" hint became the
inspector's empty state for the text tool.

Also removed: the advanced panel's duplicate next-shape style block, its
"Choose image" duplicate of the rail's Add image action, and its re-run buttons
for the three commands the action bar already carries (Batch, which the bar does
not have, stays). The Position dialog is now announced as "Position panel" so it
no longer shares an accessible name with the rail's Position button.

### 7.2 Verification

| Check | Status | Evidence |
| :--- | :--- | :--- |
| No duplicate labels, select tool + text layer | verified | 0 |
| No duplicate labels, text tool + text layer | verified | 0 (was 6) |
| No floating text bar | verified | 0 matching toolbars |
| Text-tool hint lives in the inspector | verified | empty project + Add text → hint |
| Shape defaults bar visible only while drawing | verified | 1 bar; hidden once a shape is selected |
| Bar holds no layer properties | verified | no Opacity / Font size / Bold inside it |
| Shape fill edits document from inspector | verified | `#22c55e` |
| Shape stroke edits document from inspector | verified | `#f97316` |
| Stroke width edits document | verified | 9 |
| No duplicates, Position panel open | verified | 0 (was 4) |
| Arrange withdrawn while Position open | verified | 0 Arrange headings |
| No duplicates, advanced panel | verified | 0 |
| No duplicates, advanced panel + shape bar | verified | 0 |
| No page errors | verified | 0 |

Harness: `scripts/duplicate-controls-audit.mjs` — 18/18 PASS. Re-ran
`slider-color-regression` (22/22), `content-panel-regression`, `text-tool`,
`local-font`, `ui-audit` (0 sub-11px text, 0 console errors).
Screenshots: `evidence/app-text-tool-2026-12-13.png`,
`evidence/shape-defaults-rect-2026-12-13.png`,
`evidence/panel-object-shape-2026-12-13.png`.

---

## 8. Workspace-first start — 2026-12-13

The app used to open on `UploadDropzone`: a full-page hero with a drop area and a
Recent Local Projects list. Nothing else rendered until an image arrived, so the
first thing a returning user saw was a start screen instead of their work.

### 8.1 What changed

| Before | After |
| :--- | :--- |
| Boot with no stored project → upload screen | Boot → editor on a blank canvas |
| `project === null` meant "show the start screen" | A document always exists; `null` is only the pre-hydration frame |
| Image only via the start screen | Drop anywhere, or **Import image** on the artboard |
| `New` returned to the start screen | `New` clears to a blank canvas |
| Recents lived only on the start screen | `Ctrl+K` → Open Project Archive / Open Recent: `<name>` |

`createBlankProject()` (`lib/blankProject.ts`) builds the document the editor
opens on: 1280×800, no background image, no layers. `isBlankProject()` is the one
predicate the rest of the shell uses, and it gates four behaviours:

- **Drop**: an image on a blank canvas becomes the document (upload); on existing
  work it is placed as a layer, the way Photoshop treats a drop on an open file.
  A `.layercraft.json` archive opens that project.
- **Save**: a blank canvas is never written to IndexedDB, so Recent projects does
  not fill up with empty entries every launch.
- **Extraction**: Auto grab / Grab text / Extract all are disabled until an image
  exists.
- **Copy**: the artboard and the inspector both say "Drop an image to start" /
  "Drop an image on the canvas to begin".

The upload screen and its `recentProjects` UI were deleted; `uploadError` became a
toast. The native font-file input (which rendered as a broken control at panel
width) is now a styled button over an `sr-only` input.

### 8.2 Verification

`scripts/start-flow-regression.mjs` — 28/28 PASS, with `POST /api/projects/upload`
mocked so the check needs no backend:

| Check | Status | Evidence |
| :--- | :--- | :--- |
| No start screen on boot | verified | hero + recents copy absent |
| Editor chrome, rail, blank hint present | verified | 1 each |
| Blank canvas not persisted | verified | IndexedDB empty |
| Extraction disabled while blank | verified | Auto grab + Extract all disabled |
| Drop overlay appears / clears | verified | "Drop to open" 1 → 0 |
| Dropping an image starts the document | verified | upload called, name "photo", 640×420 saved |
| Dropped project survives reload | verified | name restored, hint gone |
| Second drop lands as a layer | verified | `objects.length` 0 → 1, same project id, no second upload |
| Import image button | verified | file chooser opens, upload called, document starts |
| New → blank canvas, survives reload | verified | hint back, "Untitled" |
| Palette has Open Project Archive | verified | `Ctrl+K` list |
| No page errors | verified | 0 |

Re-ran the other suites unchanged: duplicate-controls 18/18, slider-color 22/22,
content-panel all pass, text-tool, local-font, ui-audit (0 sub-11px, 0 console errors).
Screenshots: `evidence/start-flow-blank-2026-12-13.png`,
`evidence/start-flow-drop-overlay-2026-12-13.png`.
