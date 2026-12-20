# Ai Magic Grab — Anna App

An Anna-native build of Ai Magic Grab. It is a **schema 4 bundle-only Anna App** in
`anna-app/`, completely separate from the local FastAPI/Electron and browser-only
WebApp editions in the repository root.

Every AI operation in this edition uses **Anna's built-in AI** through the Anna
Host API. There are no API keys, no OpenAI-compatible endpoints and no local model
downloads.

## What is included

- Upload PNG/JPG/WebP images by picker, drag-and-drop, or paste-compatible file input.
- Anna AI object detection: click grab, box grab, brush grab, hinted grab, auto extract all.
- Anna AI OCR: grab text in a region or across the whole image; editable live text layers.
- Anna `image.edit`: background reconstruction, magic eraser, AI recolour and surface text.
- Layer editor: select, move, resize, rotate, hide, lock, reorder, duplicate, undo/redo.
- Object controls: opacity, blend mode, tint, tint strength, brightness, contrast, saturation.
- Typography controls: text, font family, size, rotation, colour, AI font matching.
- Shape tools: rectangle, ellipse, triangle, star and line.
- Object hotspots with Anna AI scanning and one-click chip creation.
- Batch extraction across multiple images with per-file results and archives.
- Guides, depth estimate preview, colour toolkit, WCAG contrast and pre-flight audit.
- Anna app-scoped durable state with explicit `scope: "app"` and honest save status.
- Exports: PNG, JPG, WebP, PNG 2×, layered PSD, SVG with live text, and `.amgw.json` project archive.
- Chat artifacts via `anna.chat.append_artifact` and `#mention` entry-payload handling.

## AI boundary

Allowed in this bundle:

```js
anna.llm.complete(...)
anna.image.edit(...)
anna.upload.inline(...)
anna.storage.get/set(...)
anna.chat.append_artifact(...)
```

Not present: local inference, external provider SDKs, API-key fields, OpenAI-compatible
base URLs, and `localStorage` as a source of truth.

## Layout

```text
anna-app/
├── app.json                 # Anna App Store listing
├── manifest.json            # schema 4, bundle-only
├── bundle/
│   ├── index.html           # static SPA entry
│   ├── app.js               # editor, Anna AI bridge, exports
│   ├── style.css            # light/dark responsive UI
│   ├── icon.svg             # Anna window icon
│   └── vendor/ag-psd.js     # local PSD writer (no network script)
├── screenshots/            # six viewport-only store-listing screenshots
├── fixtures/replies.jsonl  # offline mock LLM replies for `anna-app dev`
└── README.md
```

## Local development

```bash
cd anna-app
anna-app validate --strict
anna-app dev --mock-llm fixtures/replies.jsonl
anna-app dev                       # real Anna AI, spends CU quota
```

The dev harness serves the bundle at `http://localhost:5180/`. The same Host API
dispatcher and permission model are used in production.

## Publish

```bash
anna-app apps push
anna-app apps sync-meta
anna-app apps cut 1.0.1 --changelog "Store-compliance update"
# human approval checkpoint
anna-app apps submit-review
anna-app apps release 1.0.1
```

`apps sync-meta` uploads the logo and the six files listed under `app.json → screenshots` to the Anna CDN, then patches the ordered `screenshots` array on the app row. Listing metadata is mutable, so refreshing screenshots does not require a new version cut.

`submit-review` is a server-side action; confirm the version and listing before running it.

**Current state (2026-12-20):** v1.0.1 (version id 3653) was cut from the store-compliance bundle, the listing was synced, and the app was submitted for review with explicit user approval. Status is `pending_review` with v1.0.1 pinned. `apps release 1.0.1` is blocked until Anna approves; release is the final deployment step. The v1.0.1 bundle removes the native `window.prompt` (a silent no-op in Anna iframes) in favour of a custom text-edit modal, shows upfront Energy estimates on AI controls, sets `thinking: false`, and adds a bounded retry circuit breaker on LLM calls.

## Entry payload contract

When the app is `#mention`ed in chat, the manifest declares this all-optional payload:

```json
{ "action": "open|upload|extract|grab_text|assistant", "prompt": "string", "note": "string" }
```

`prompt` becomes the assistant question for `action: "assistant"`. `note` is appended to
the in-app activity log.

## Credits

Author/VibeCoder: **Manjay Dongol** · Country: **Nepal** · License: **MIT**
