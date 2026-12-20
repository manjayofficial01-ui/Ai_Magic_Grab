// Ai Magic Grab — Anna App bundle.
// Every AI decision uses Anna's built-in Host APIs (anna.llm / anna.image).
// No API keys, no OpenAI-compatible providers, no local ML models.
import { AnnaAppRuntime } from "/static/anna-apps/_sdk/latest/index.js";

const STORE_KEY = "amg/state/v1";
const SCOPE = "app"; // explicit on EVERY storage call
const MAX_SOURCE_SIDE = 1600;
const MAX_AI_SIDE = 1024;

const TOOLS = [
  ["select", "↖", "Select / move (V)"],
  ["grab-object", "◎", "Grab object with AI (G)"],
  ["box-grab", "▢", "Grab inside a box (B)"],
  ["brush-grab", "✎", "Brush-grab an object (R)"],
  ["grab-text", "T", "Grab text with AI (T)"],
  ["erase", "⌫", "Magic eraser (E)"],
  ["add-text", "A", "Add text layer (N)"],
  ["shape", "◇", "Add shape (S)"],
  ["hotspot", "◉", "Object hotspots (H)"],
  ["pan", "✥", "Pan (Space)"],
];

const SHAPES = ["rectangle", "ellipse", "triangle", "star", "line"];
const BANNED_PROVIDERS = /openai|anthropic|gemini|groq|mistral|ollama|lm-studio|api[_-]?key|sk-[a-z0-9]{20}/i;

let anna = null;
let saveTimer = null;
let toastTimer = null;
let renderQueued = false;
let drag = null;
let imageCache = new Map();
let customFonts = [];

const state = {
  project: null,
  tool: "select",
  shapeType: "rectangle",
  zoom: 1,
  pan: { x: 0, y: 0 },
  selectedId: null,
  hoverId: null,
  brushSize: 28,
  brushPoints: [],
  includePoints: [],
  marquee: null,
  hotspots: [],
  history: [],
  future: [],
  log: [],
  chat: [],
  prefs: { hint: "", fontFamily: "Inter", color: "#4f46e5", blend: "source-over", guide: "none", compare: false, showDepth: false },
  batch: [],
  tab: "ai",
  dialog: null,
  saveStatus: "Not saved yet",
  busy: null,
  status: "Connecting to Anna…",
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const $ = (id) => document.getElementById(id);
const uid = (prefix) => prefix + "_" + Math.random().toString(36).slice(2, 10);
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number(n) || 0));
const msg = (e) => (e && e.message) || String(e || "Error");
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const now = () => new Date().toISOString();

async function canvasOf(w, h) {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  return c;
}

function status(text, busy = false) {
  state.status = text;
  if (busy) state.busy = text;
  const el = $("status");
  if (el) el.textContent = text;
  const dot = $("status-dot");
  if (dot) dot.classList.toggle("busy", busy);
}

function toast(text) {
  const t = $("toast");
  if (!t) return;
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 4200);
}

function log(text) {
  state.log.unshift({ at: now(), text: String(text) });
  state.log = state.log.slice(0, 40);
  const el = $("log");
  if (el) el.innerHTML = renderLogLines();
  queueSave();
}

function renderLogLines() {
  return state.log.slice(0, 12).map((e) =>
    `<div><span>${esc(new Date(e.at).toLocaleTimeString())}</span> · ${esc(e.text)}</div>`
  ).join("");
}

function queueSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void persist(), 600);
}

async function persist() {
  if (!anna) {
    state.saveStatus = "Session only — no Anna host";
    updateMeta();
    return;
  }
  try {
    const value = {
      project: state.project,
      prefs: state.prefs,
      log: state.log.slice(0, 20),
      chat: state.chat.slice(-20),
      hotspots: state.hotspots,
      shapeType: state.shapeType,
      brushSize: state.brushSize,
      savedAt: now(),
    };
    const res = await anna.storage.set({ key: STORE_KEY, value, scope: SCOPE });
    state.saveStatus = res?.durable === false
      ? "Session only — Anna reported non-durable storage"
      : "Saved to Anna app storage";
  } catch (e) {
    state.saveStatus = "Session only — storage failed: " + msg(e).slice(0, 64);
  }
  updateMeta();
}

function updateMeta() {
  const el = $("quota");
  if (el) el.textContent = state.saveStatus;
}

function download(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
}

function pickUrl(obj, depth = 0) {
  if (!obj || depth > 4) return null;
  if (typeof obj === "string") return /^https?:\/\//i.test(obj) ? obj : null;
  if (Array.isArray(obj)) {
    for (const v of obj) {
      const u = pickUrl(v, depth + 1);
      if (u) return u;
    }
    return null;
  }
  if (typeof obj === "object") {
    const preferred = ["url", "image_url", "public_url", "upload_url", "file_url", "signed_url", "download_url"];
    for (const k of preferred) {
      const u = pickUrl(obj[k], depth + 1);
      if (u) return u;
    }
    for (const k of Object.keys(obj)) {
      if (/url/i.test(k)) {
        const u = pickUrl(obj[k], depth + 1);
        if (u) return u;
      }
    }
    for (const k of Object.keys(obj)) {
      const u = pickUrl(obj[k], depth + 1);
      if (u) return u;
    }
  }
  return null;
}

function parseJsonLoose(raw) {
  if (!raw) return null;
  let s = String(raw).trim();
  s = s.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const first = s.search(/[[{]/);
  if (first < 0) return null;
  const open = s[first];
  const close = open === "[" ? "]" : "}";
  const last = s.lastIndexOf(close);
  if (last > first) s = s.slice(first, last + 1);
  try { return JSON.parse(s); } catch { return null; }
}

function dataToBlob(dataUrl) {
  const [head, body] = String(dataUrl).split(",");
  const mime = (head.match(/data:([^;]+)/) || [])[1] || "image/png";
  const bin = atob(body || "");
  const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: mime });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

async function drawImageToCanvas(img, w, h, mime = "image/png", quality = 0.9) {
  const c = await canvasOf(w, h);
  c.getContext("2d").drawImage(img, 0, 0, w, h);
  return c.toDataURL(mime, quality);
}

async function normalizedImage(file) {
  if (!file || !file.type.startsWith("image/")) throw new Error("Choose a PNG, JPG or WebP image.");
  if (file.size > 20 * 1024 * 1024) throw new Error("Images are limited to 20 MB.");
  const url = await fileToDataUrl(file);
  const img = await loadImage(url);
  const side = Math.max(img.naturalWidth, img.naturalHeight);
  if (side > MAX_SOURCE_SIDE) {
    const scale = MAX_SOURCE_SIDE / side;
    return {
      dataUrl: await drawImageToCanvas(img, Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale), "image/jpeg", 0.86),
      width: Math.round(img.naturalWidth * scale),
      height: Math.round(img.naturalHeight * scale),
      name: file.name.replace(/\.[^.]+$/, ""),
    };
  }
  return { dataUrl: url, width: img.naturalWidth, height: img.naturalHeight, name: file.name.replace(/\.[^.]+$/, "") };
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not load image"));
    img.src = src;
  });
}

function cachedImage(src) {
  if (!src) return null;
  if (!imageCache.has(src)) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = requestDraw;
    img.onerror = () => imageCache.delete(src);
    img.src = src;
    imageCache.set(src, img);
  }
  return imageCache.get(src);
}

async function scaledDataUrl(url, maxSide = MAX_AI_SIDE) {
  if (!url) return url;
  if (!String(url).startsWith("data:")) return url;
  const img = await loadImage(url);
  const side = Math.max(img.naturalWidth, img.naturalHeight);
  if (side <= maxSide) return url;
  const scale = maxSide / side;
  return drawImageToCanvas(img, Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale), "image/jpeg", 0.84);
}

async function assetToDataUrl(url) {
  if (!url) throw new Error("No image URL returned");
  if (String(url).startsWith("data:")) return url;
  try {
    const res = await fetch(url, { mode: "cors" });
    if (!res.ok) throw new Error("fetch " + res.status);
    const blob = await res.blob();
    const raw = await new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error("Could not read generated image"));
      fr.readAsDataURL(blob);
    });
    const img = await loadImage(raw);
    const side = Math.max(img.naturalWidth, img.naturalHeight);
    if (side <= MAX_SOURCE_SIDE) return raw;
    const scale = MAX_SOURCE_SIDE / side;
    return drawImageToCanvas(img, Math.round(img.naturalWidth * scale), Math.round(img.naturalHeight * scale), "image/jpeg", 0.86);
  } catch {
    const img = await loadImage(url);
    return drawImageToCanvas(img, img.naturalWidth, img.naturalHeight, "image/jpeg", 0.86);
  }
}

/* ------------------------------------------------------------------ */
/* Anna Host API bridge — the ONLY AI provider in this app             */
/* ------------------------------------------------------------------ */

function assertAnna() {
  if (!anna) throw new Error("Anna host is not connected yet.");
}

/** Terminal failures must never be retried: they would drain the user's Energy. */
function annaErrorClass(err) {
  const code = String(err?.code || err?.name || err?.message || "").toLowerCase();
  if (/timeout|deadline|abort/.test(code)) return "final";
  if (/quota|credit|energy|permission|denied|forbidden|invalid|not implemented|notimplemented/.test(code)) return "final";
  if (/system.?role|system prompt/.test(code)) return "system";
  return "retryable";
}

function foldSystemIntoUser(systemPrompt, messages) {
  const first = messages.find((m) => m?.role === "user");
  if (!first) return [{ role: "user", content: [{ type: "text", text: systemPrompt }] }];
  return messages.map((m) => {
    if (m !== first) return m;
    const parts = Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content ?? "") }];
    return { ...m, content: [{ type: "text", text: systemPrompt + "\n\n" }, ...parts] };
  });
}

async function aiComplete({ system, prompt, imageUrl, maxTokens = 1600, temperature = 0.15, messages = null }) {
  assertAnna();
  if (BANNED_PROVIDERS.test(system + prompt)) throw new Error("External provider references are not allowed in this Anna app.");
  const content = [{ type: "text", text: prompt }];
  if (imageUrl) {
    const small = await scaledDataUrl(imageUrl);
    content.push({ type: "image", data: small, mimeType: String(small).startsWith("data:image/jpeg") ? "image/jpeg" : "image/png" });
  }
  const request = {
    systemPrompt: system,
    messages: messages || [{ role: "user", content }],
    temperature,
    maxTokens: Math.min(Math.ceil(maxTokens), 8192),
    thinking: false,
  };
  let reply;
  let folded = false;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      reply = await anna.llm.complete(request);
      break;
    } catch (err) {
      const cls = annaErrorClass(err);
      if (cls === "final" || attempt === 2) throw err;
      if (cls === "system" && !folded) {
        request.messages = foldSystemIntoUser(system, request.messages);
        request.systemPrompt = "";
        folded = true;
      } else {
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
    }
  }
  const text = reply?.content?.text ?? reply?.content ?? "";
  return {
    raw: String(text),
    data: parseJsonLoose(text),
    model: reply?.model || "Anna AI",
    truncated: reply?.stopReason === "maxTokens",
    meta: reply?._meta || null,
  };
}

async function aiJSON(opts) {
  const r = await aiComplete(opts);
  if (!r.data) throw new Error("Anna AI did not return valid JSON. " + r.raw.slice(0, 100));
  return r;
}

async function aiText(opts) {
  return (await aiComplete(opts)).raw.trim();
}

async function hostImageUrl(dataUrl) {
  assertAnna();
  if (!String(dataUrl).startsWith("data:")) return dataUrl;
  try {
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    const res = await anna.upload.inline({
      filename: "amg-image.png",
      mime_type: "image/png",
      content_b64: base64,
      purpose: "image_edit",
    });
    return pickUrl(res);
  } catch (e) {
    log("Image upload failed: " + msg(e).slice(0, 90));
    return null;
  }
}

async function annaImageEdit({ dataUrl, prompt, maskDataUrl = null }) {
  assertAnna();
  if (!anna.image?.edit) throw new Error("Anna image editing is not available in this host.");
  const imageUrl = await hostImageUrl(dataUrl);
  if (!imageUrl) throw new Error("Could not host the image for Anna image.edit.");
  const args = { image_url: imageUrl, prompt };
  if (maskDataUrl) {
    const maskUrl = await hostImageUrl(maskDataUrl);
    if (maskUrl) args.mask_url = maskUrl;
  }
  const res = await anna.image.edit(args);
  const out = pickUrl(res) || res?.images?.[0]?.b64_data || res?.images?.[0]?.base64;
  if (!out) throw new Error("Anna image.edit returned no image.");
  return String(out).startsWith("data:") ? out : await assetToDataUrl(out);
}

async function appendArtifact(summary, data) {
  if (!anna?.chat?.append_artifact) return;
  try {
    await anna.chat.append_artifact({ artifact: { kind: "text", summary, data } });
  } catch (e) {
    log("Artifact not sent: " + msg(e).slice(0, 70));
  }
}

/* ------------------------------------------------------------------ */
/* Project and layer model                                             */
/* ------------------------------------------------------------------ */

function backgroundLayer() {
  return state.project?.layers.find((l) => l.kind === "background") || null;
}

function selectedLayer() {
  return state.project?.layers.find((l) => l.id === state.selectedId) || null;
}

function layerIndex(id) {
  return state.project ? state.project.layers.findIndex((l) => l.id === id) : -1;
}

function pushHistory() {
  if (!state.project) return;
  state.history.push(JSON.stringify(state.project.layers));
  if (state.history.length > 40) state.history.shift();
  state.future = [];
}

function commit(layers, message, artifact = null) {
  if (!state.project) return;
  pushHistory();
  state.project = { ...state.project, layers };
  if (message) { log(message); toast(message); }
  if (artifact) void appendArtifact(artifact.summary, artifact.data);
  queueSave();
  render();
}

function undo() {
  if (!state.history.length || !state.project) return;
  state.future.push(JSON.stringify(state.project.layers));
  const layers = JSON.parse(state.history.pop());
  state.project = { ...state.project, layers };
  if (!layers.some((l) => l.id === state.selectedId)) state.selectedId = null;
  toast("Undo");
  queueSave();
  render();
}

function redo() {
  if (!state.future.length || !state.project) return;
  state.history.push(JSON.stringify(state.project.layers));
  const layers = JSON.parse(state.future.pop());
  state.project = { ...state.project, layers };
  toast("Redo");
  queueSave();
  render();
}

async function loadFiles(files) {
  const list = Array.from(files || []).filter((f) => f.type.startsWith("image/"));
  if (!list.length) { toast("Choose one or more image files."); return; }
  status("Preparing image…", true);
  try {
    const info = await normalizedImage(list[0]);
    state.project = {
      id: uid("p"), name: info.name || "Untitled", width: info.width, height: info.height,
      createdAt: now(),
      layers: [{
        id: "background", kind: "background", name: "Background", dataUrl: info.dataUrl,
        originalUrl: info.dataUrl, visible: true, locked: false, opacity: 1,
      }],
    };
    state.selectedId = null;
    state.history = [];
    state.future = [];
    state.hotspots = [];
    state.brushPoints = [];
    state.zoom = 1;
    state.pan = { x: 0, y: 0 };
    log(`Loaded ${info.width} × ${info.height} image: ${info.name}`);
    toast(`${info.width} × ${info.height} image loaded`);
    queueSave();
  } catch (e) {
    toast(msg(e));
    log("Load failed: " + msg(e));
  } finally {
    status("Ready");
    render();
  }
}

function openArchive(text) {
  try {
    const data = JSON.parse(text);
    if (!data || !Array.isArray(data.layers)) throw new Error("Not an Ai Magic Grab project");
    state.project = data;
    state.selectedId = null;
    state.history = [];
    state.future = [];
    state.hotspots = data.hotspots || [];
    toast("Project restored");
    queueSave();
    render();
  } catch (e) { toast("Could not open archive: " + msg(e)); }
}

function newProject() {
  state.project = null;
  state.selectedId = null;
  state.history = [];
  state.future = [];
  state.hotspots = [];
  render();
}

/* ------------------------------------------------------------------ */
/* Anna-powered vision operations                                      */
/* ------------------------------------------------------------------ */

const VISION_SYSTEM = "You are a precise computer-vision assistant inside an image-editing app. Return ONLY compact JSON, never prose or Markdown. Coordinates are integers on a 0-1000 normalized grid where 0,0 is top-left and 1000,1000 is bottom-right. Report only clearly visible content. Never invent objects or text.";

function normPoint(x, y) {
  const p = state.project;
  return { x: clamp(x / (p?.width || 1) * 1000, 0, 1000), y: clamp(y / (p?.height || 1) * 1000, 0, 1000) };
}

function toPixels(box) {
  const p = state.project;
  return {
    x: clamp(Number(box.x || 0) / 1000 * p.width, 0, p.width - 1),
    y: clamp(Number(box.y || 0) / 1000 * p.height, 0, p.height - 1),
    width: clamp(Number(box.w ?? box.width ?? 0) / 1000 * p.width, 2, p.width),
    height: clamp(Number(box.h ?? box.height ?? 0) / 1000 * p.height, 2, p.height),
  };
}

async function detectObjects({ hint = "", point = null, region = null } = {}) {
  const bg = backgroundLayer();
  if (!bg) return [];
  const p = state.project;
  let prompt = "List every distinct physical object clearly visible in this image. ";
  if (hint) prompt += "Prioritize objects matching: " + hint + ". ";
  if (point) {
    const n = normPoint(point.x, point.y);
    prompt += "The user clicked near normalized point (" + Math.round(n.x) + "," + Math.round(n.y) + "). Put the intended object first. ";
  }
  if (region) {
    const a = normPoint(region.x, region.y);
    const b = normPoint(region.x + region.width, region.y + region.height);
    prompt += "Only consider objects whose centre lies in the box x=" + Math.round(a.x) + ", y=" + Math.round(a.y) + ", w=" + Math.round(b.x - a.x) + ", h=" + Math.round(b.y - a.y) + ". ";
  }
  prompt += 'Return JSON: {"objects":[{"label":"short noun","box":{"x":0,"y":0,"w":0,"h":0},"confidence":0.9}]}.';
  const r = await aiJSON({ system: VISION_SYSTEM, prompt, imageUrl: bg.dataUrl, maxTokens: 2200 });
  const objects = Array.isArray(r.data?.objects) ? r.data.objects : [];
  let result = objects.map((o, i) => {
    const q = o.box || {};
    const box = toPixels(q);
    return {
      label: String(o.label || ("Object " + (i + 1))).slice(0, 48),
      confidence: clamp(o.confidence ?? 0.85, 0, 1),
      x: box.x, y: box.y, width: box.width, height: box.height,
      cx: box.x + box.width / 2, cy: box.y + box.height / 2,
    };
  }).filter((o) => o.width >= 3 && o.height >= 3);
  if (point) {
    result.sort((a, b) => Math.hypot(a.cx - point.x, a.cy - point.y) - Math.hypot(b.cx - point.x, b.cy - point.y));
  }
  if (region) {
    result = result.filter((o) => o.cx >= region.x && o.cx <= region.x + region.width && o.cy >= region.y && o.cy <= region.y + region.height);
  }
  return result.slice(0, 20);
}

async function detectText({ region = null } = {}) {
  const bg = backgroundLayer();
  if (!bg) return [];
  let prompt = "Read ALL legible text in this image with OCR. For every separate text line return its exact string, a tight box in the 0-1000 grid, an estimated font size in source pixels, a hex colour sampled from the glyphs, and a short list of likely Google Font family names. ";
  if (region) {
    const a = normPoint(region.x, region.y);
    const b = normPoint(region.x + region.width, region.y + region.height);
    prompt += "Only report text whose centre lies in the box x=" + Math.round(a.x) + ", y=" + Math.round(a.y) + ", w=" + Math.round(b.x - a.x) + ", h=" + Math.round(b.y - a.y) + ". ";
  }
  prompt += 'Return JSON: {"regions":[{"text":"...","box":{"x":0,"y":0,"w":0,"h":0},"fontSize":24,"color":"#111827","fonts":["Arial"]}]}. If a glyph is not legible, write "Text region N" rather than guessing.';
  const r = await aiJSON({ system: VISION_SYSTEM, prompt, imageUrl: bg.dataUrl, maxTokens: 3200 });
  const regions = Array.isArray(r.data?.regions) ? r.data.regions : [];
  return regions.map((t, i) => {
    const box = toPixels(t.box || {});
    return {
      text: String(t.text || ("Text region " + (i + 1))).slice(0, 300),
      x: box.x, y: box.y, width: box.width, height: box.height,
      fontSize: clamp(t.fontSize || Math.min(box.height * 0.8, 72), 7, 400),
      color: /^#[0-9a-f]{6}$/i.test(t.color || "") ? t.color : "#111827",
      fonts: Array.isArray(t.fonts) ? t.fonts.map((f) => String(f).slice(0, 40)) : [],
    };
  });
}

async function cropCutout(box, name, confidence = 0.9) {
  const bg = backgroundLayer();
  const p = state.project;
  const img = await loadImage(bg.dataUrl);
  const x = clamp(Math.floor(box.x), 0, p.width - 1);
  const y = clamp(Math.floor(box.y), 0, p.height - 1);
  const w = clamp(Math.ceil(box.width), 1, p.width - x);
  const h = clamp(Math.ceil(box.height), 1, p.height - y);
  const c = await canvasOf(w, h);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
  const im = ctx.getImageData(0, 0, w, h);
  for (let yy = 0; yy < h; yy++) {
    for (let xx = 0; xx < w; xx++) {
      const edge = Math.min(xx, yy, w - 1 - xx, h - 1 - yy);
      const idx = (yy * w + xx) * 4 + 3;
      if (edge === 0) im.data[idx] = Math.min(im.data[idx], 150);
      else if (edge === 1) im.data[idx] = Math.min(im.data[idx], 225);
    }
  }
  ctx.putImageData(im, 0, 0);
  return {
    id: uid("obj"), kind: "object", name, dataUrl: c.toDataURL("image/png"),
    x, y, width: w, height: h, confidence,
    visible: true, locked: false, opacity: 1, tint: null, tintStrength: 0.75,
    blend: "source-over", brightness: 100, contrast: 100, saturation: 100,
  };
}

async function reconstructPlate(description, box = null) {
  const bg = backgroundLayer();
  if (!bg) return { url: null, engine: "none" };
  try {
    const args = {
      dataUrl: bg.dataUrl,
      prompt: "Remove the " + (description || "selected object") + " from this image and reconstruct the background underneath with a plausible continuation of the surrounding texture, perspective and colour. Keep every other part of the image unchanged. No borders, no added text.",
    };
    if (box) {
      const n1 = normPoint(box.x, box.y);
      const n2 = normPoint(box.x + (box.width || box.w || 0), box.y + (box.height || box.h || 0));
      args.prompt += " The area to remove is approximately x=" + Math.round(n1.x) + ", y=" + Math.round(n1.y) + ", width=" + Math.round(n2.x - n1.x) + ", height=" + Math.round(n2.y - n1.y) + " on a 0-1000 grid.";
    }
    const url = await annaImageEdit(args);
    return { url, engine: "Anna image.edit" };
  } catch (e) {
    log("Background reconstruction unavailable: " + msg(e).slice(0, 90));
    toast("Background reconstruction failed — plate left unchanged");
    return { url: null, engine: "unchanged" };
  }
}

async function grabObject({ hint = state.prefs.hint, point = null, region = null, discard = false } = {}) {
  if (!state.project) return;
  status("Anna AI is locating objects…", true);
  try {
    const objects = await detectObjects({ hint, point, region });
    if (!objects.length) {
      toast("Anna found no clear object here. Try a more specific hint.");
      return;
    }
    const target = objects[0];
    const layer = await cropCutout(target, target.label, target.confidence);
    const plate = await reconstructPlate(target.label, target);
    const layers = state.project.layers.map((l) => l.kind === "background" && plate.url ? { ...l, dataUrl: plate.url } : l);
    if (!discard) layers.push(layer);
    commit(
      layers,
      (discard ? "Erased " : "Grabbed ") + target.label + " · " + Math.round(target.confidence * 100) + "% · plate by " + plate.engine,
      { summary: "Ai Magic Grab — " + (discard ? "erased" : "grabbed") + " " + target.label, data: { label: target.label, confidence: target.confidence, box: target } }
    );
    if (!discard) state.selectedId = layer.id;
  } catch (e) {
    toast("Object grab failed: " + msg(e));
    log("Error: " + msg(e));
  } finally {
    status("Ready");
  }
}

async function grabText(region = null) {
  if (!state.project) return;
  status("Anna AI is reading text…", true);
  try {
    const regions = await detectText({ region });
    const existing = state.project.layers.filter((l) => l.kind === "text").length;
    const layers = [...state.project.layers];
    regions.forEach((t, i) => layers.push({
      id: uid("txt"), kind: "text", name: t.text.startsWith("Text region") ? t.text : t.text.slice(0, 34),
      text: t.text, x: t.x, y: t.y, width: t.width, height: t.height,
      fontSize: t.fontSize, fontFamily: state.prefs.fontFamily || "Arial", fontWeight: 600,
      fill: t.color, rotation: 0, visible: true, locked: false, opacity: 1,
      suggestedFonts: t.fonts,
    }));
    commit(layers, regions.length + " editable text layer(s) created by Anna AI", {
      summary: "Ai Magic Grab — text layers", data: { count: regions.length, texts: regions.map((r) => r.text) },
    });
  } catch (e) { toast("Text recognition failed: " + msg(e)); log("Error: " + msg(e)); }
  finally { status("Ready"); }
}

async function extractAll() {
  if (!state.project) return;
  status("Anna AI is extracting objects…", true);
  try {
    const objects = await detectObjects({ hint: state.prefs.hint });
    status("Anna AI is reading text…", true);
    const texts = await detectText();
    const layers = [];
    for (const o of objects.slice(0, 12)) {
      layers.push(await cropCutout(o, o.label, o.confidence));
    }
    texts.slice(0, 16).forEach((t, i) => layers.push({
      id: uid("txt"), kind: "text", name: t.text.startsWith("Text region") ? t.text : t.text.slice(0, 34),
      text: t.text, x: t.x, y: t.y, width: t.width, height: t.height,
      fontSize: t.fontSize, fontFamily: state.prefs.fontFamily || "Arial", fontWeight: 600,
      fill: t.color, rotation: 0, visible: true, locked: false, opacity: 1, suggestedFonts: t.fonts,
    }));
    const layersOut = [...state.project.layers, ...layers];
    commit(layersOut, "Full extraction: " + objects.length + " objects + " + texts.length + " text regions", {
      summary: "Ai Magic Grab — full extraction", data: { objects: objects.length, texts: texts.length },
    });
  } catch (e) { toast("Extraction failed: " + msg(e)); log("Error: " + msg(e)); }
  finally { status("Ready"); }
}

async function scanHotspots() {
  if (!state.project) return;
  status("Anna AI is scanning hotspots…", true);
  try {
    const objects = await detectObjects({ hint: state.prefs.hint || "distinct objects" });
    state.hotspots = objects.map((o, i) => ({ id: uid("hs"), index: i + 1, x: o.cx, y: o.cy, object: o, used: false }));
    toast(state.hotspots.length + " object hotspots found");
    log("Hotspot scan: " + state.hotspots.length + " candidates");
  } catch (e) { toast("Hotspot scan failed: " + msg(e)); }
  finally { status("Ready"); render(); }
}

async function eraseAt(point, region = null) {
  if (!state.project) return;
  status("Anna AI is erasing…", true);
  try {
    const objects = await detectObjects({ hint: state.prefs.hint, point, region });
    const target = objects[0] || { label: "selected region", x: (region?.x ?? point.x) - 30, y: (region?.y ?? point.y) - 30, width: region?.width ?? 60, height: region?.height ?? 60 };
    const plate = await reconstructPlate(target.label, target);
    if (plate.url) {
      const layers = state.project.layers.map((l) => l.kind === "background" ? { ...l, dataUrl: plate.url } : l);
      commit(layers, "Erased " + target.label + " with " + plate.engine);
    }
  } catch (e) { toast("Erase failed: " + msg(e)); }
  finally { status("Ready"); }
}

async function removeBackground(mode = "white") {
  if (!state.project) return;
  status("Anna AI is removing the background…", true);
  try {
    const objects = await detectObjects({ hint: state.prefs.hint || "main subject" });
    const layers = [];
    for (const o of objects.slice(0, 10)) layers.push(await cropCutout(o, o.label, o.confidence));
    const p = state.project;
    const c = await canvasOf(p.width, p.height);
    const ctx = c.getContext("2d");
    if (mode === "white") { ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, p.width, p.height); }
    const plate = {
      id: "background", kind: "background", name: mode === "white" ? "White plate" : "Transparent plate",
      dataUrl: c.toDataURL("image/png"), originalUrl: backgroundLayer()?.originalUrl || c.toDataURL("image/png"),
      visible: true, locked: false, opacity: 1,
    };
    commit([plate, ...layers], "Background removed (" + mode + ") — " + layers.length + " subject layers", {
      summary: "Ai Magic Grab — background removed", data: { mode, layers: layers.length },
    });
  } catch (e) { toast("Background remove failed: " + msg(e)); }
  finally { status("Ready"); }
}

async function surfaceText() {
  const layer = selectedLayer();
  if (!layer || layer.kind !== "object") { toast("Select an object layer first."); return; }
  const text = state.prefs.surfaceText || "YOUR TEXT";
  status("Anna AI is placing surface text…", true);
  try {
    const url = await annaImageEdit({
      dataUrl: layer.dataUrl,
      prompt: 'Place the exact text "' + text + '" onto this object so it follows the object surface, perspective and curvature. Keep the object unchanged otherwise. No extra objects, no border, transparent background retained if present.',
    });
    const newLayer = {
      ...layer, id: uid("surf"), name: "Surface text: " + text.slice(0, 24), dataUrl: url,
      x: layer.x, y: layer.y, width: layer.width, height: layer.height,
    };
    commit([...state.project.layers, newLayer], "Surface text added with Anna image.edit");
  } catch (e) { toast("Surface text failed: " + msg(e)); }
  finally { status("Ready"); }
}

async function aiRecolor(hex) {
  const layer = selectedLayer();
  if (!layer || layer.kind !== "object") { toast("Select an object layer first."); return; }
  status("Anna AI is recolouring…", true);
  try {
    const url = await annaImageEdit({
      dataUrl: layer.dataUrl,
      prompt: "Recolor only the main object in this image to " + hex + ". Preserve its exact silhouette, texture, lighting and transparency. No background, no text.",
    });
    const layers = state.project.layers.map((l) => l.id === layer.id ? { ...l, dataUrl: url, tint: null } : l);
    commit(layers, "Object recoloured to " + hex + " by Anna AI");
  } catch (e) { toast("AI recolor failed: " + msg(e)); }
  finally { status("Ready"); }
}

async function matchFont() {
  const layer = selectedLayer();
  if (!layer || layer.kind !== "text") { toast("Select a text layer first."); return; }
  status("Anna AI is matching the font…", true);
  try {
    const image = await drawTextLayerToDataUrl(layer);
    const r = await aiJSON({
      system: "You are a typography expert. Return ONLY compact JSON.",
      prompt: 'Identify the 3 closest Google Fonts families for the lettering in this crop. Return JSON: {"fonts":["Font One","Font Two","Font Three"]}.',
      imageUrl: image,
      maxTokens: 300,
    });
    const fonts = (r.data?.fonts || []).map((f) => String(f).slice(0, 50)).filter(Boolean);
    if (fonts.length) {
      const layers = state.project.layers.map((l) => l.id === layer.id ? { ...l, fontFamily: fonts[0], suggestedFonts: fonts } : l);
      commit(layers, "Font matched to " + fonts[0]);
    }
  } catch (e) { toast("Font match failed: " + msg(e)); }
  finally { status("Ready"); }
}

async function askAssistant(question) {
  if (!question || !anna) return;
  status("Asking Anna AI…", true);
  try {
    const p = state.project;
    const ctx = p ? {
      size: p.width + "x" + p.height,
      layers: p.layers.map((l) => ({ kind: l.kind, name: l.name, text: l.kind === "text" ? l.text : undefined })),
      selection: selectedLayer()?.name || null,
      hotspots: state.hotspots.length,
    } : null;
    const answer = await aiText({
      system: "You are the concise in-app assistant for Ai Magic Grab, an Anna-native image layer studio. Explain which action to use next. Never claim you edited the image yourself. Keep answers under 120 words.",
      prompt: "Project: " + JSON.stringify(ctx) + "\nQuestion: " + question,
      maxTokens: 700,
    });
    state.chat.push({ role: "user", text: question, at: now() });
    state.chat.push({ role: "assistant", text: answer, at: now() });
    state.chat = state.chat.slice(-30);
    log("Assistant answered");
    await appendArtifact("Ai Magic Grab — assistant answer", { question, answer: answer.slice(0, 4000) });
  } catch (e) { toast("Assistant failed: " + msg(e)); }
  finally { status("Ready"); render(); }
}

/* ------------------------------------------------------------------ */
/* Batch                                                               */
/* ------------------------------------------------------------------ */

async function runBatch(files) {
  const list = Array.from(files || []).filter((f) => f.type.startsWith("image/"));
  if (!list.length) { toast("Choose one or more images for batch extraction."); return; }
  state.batch = list.map((f) => ({ name: f.name, state: "queued", objects: 0, texts: 0, error: null }));
  render();
  for (let i = 0; i < list.length; i++) {
    state.batch[i].state = "running";
    render();
    try {
      const info = await normalizedImage(list[i]);
      const restored = state.project;
      state.project = {
        id: uid("batch"), name: info.name, width: info.width, height: info.height, createdAt: now(),
        layers: [{ id: "background", kind: "background", name: "Background", dataUrl: info.dataUrl, originalUrl: info.dataUrl, visible: true, locked: false, opacity: 1 }],
      };
      const objects = await detectObjects({ hint: state.prefs.hint });
      const texts = await detectText();
      const layers = [];
      for (const o of objects.slice(0, 8)) layers.push(await cropCutout(o, o.label, o.confidence));
      texts.slice(0, 10).forEach((t) => layers.push({
        id: uid("txt"), kind: "text", name: t.text.slice(0, 30), text: t.text, x: t.x, y: t.y,
        width: t.width, height: t.height, fontSize: t.fontSize, fontFamily: "Arial", fontWeight: 600,
        fill: t.color, rotation: 0, visible: true, locked: false, opacity: 1,
      }));
      state.batch[i].archive = { ...state.project, layers: [state.project.layers[0], ...layers] };
      state.batch[i].objects = layers.filter((l) => l.kind === "object").length;
      state.batch[i].texts = layers.filter((l) => l.kind === "text").length;
      state.batch[i].state = "done";
      state.project = restored;
    } catch (e) {
      state.batch[i].state = "error";
      state.batch[i].error = msg(e).slice(0, 120);
    }
    render();
  }
  toast("Batch complete");
  await appendArtifact("Ai Magic Grab — batch extraction", {
    summary: "Ai Magic Grab — batch extraction",
    data: state.batch.map((b) => ({ name: b.name, state: b.state, objects: b.objects, texts: b.texts })),
  });
}

/* ------------------------------------------------------------------ */
/* Canvas rendering                                                    */
/* ------------------------------------------------------------------ */

function requestDraw() {
  if (renderQueued) return;
  renderQueued = true;
  requestAnimationFrame(() => { renderQueued = false; draw(); });
}

function stagePoint(e) {
  const c = $("stage-canvas");
  const r = c.getBoundingClientRect();
  const scale = state.zoom;
  return {
    x: (e.clientX - r.left) / scale + state.pan.x,
    y: (e.clientY - r.top) / scale + state.pan.y,
  };
}

function layerBounds(layer) {
  if (!layer) return null;
  if (layer.kind === "background") return { x: 0, y: 0, width: state.project.width, height: state.project.height };
  return { x: layer.x || 0, y: layer.y || 0, width: layer.width || 0, height: layer.height || 0 };
}

function hitTest(pt) {
  const p = state.project;
  if (!p) return null;
  for (let i = p.layers.length - 1; i >= 0; i--) {
    const l = p.layers[i];
    if (!l.visible || l.kind === "background") continue;
    const b = layerBounds(l);
    if (pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height) return l;
  }
  return null;
}

function handleAt(pt, layer) {
  if (!layer) return null;
  const b = layerBounds(layer);
  const s = 8 / state.zoom;
  const points = {
    nw: [b.x, b.y], n: [b.x + b.width / 2, b.y], ne: [b.x + b.width, b.y],
    e: [b.x + b.width, b.y + b.height / 2], se: [b.x + b.width, b.y + b.height],
    s: [b.x + b.width / 2, b.y + b.height], sw: [b.x, b.y + b.height],
    w: [b.x, b.y + b.height / 2], rot: [b.x + b.width / 2, b.y - 26 / state.zoom],
  };
  for (const [name, [x, y]] of Object.entries(points)) {
    if (Math.abs(pt.x - x) <= s && Math.abs(pt.y - y) <= s) return name;
  }
  return null;
}

function drawChecker(ctx, w, h) {
  const size = 16;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = "#e8ebf2";
  for (let y = 0; y < h; y += size) {
    for (let x = 0; x < w; x += size) {
      if ((x / size + y / size) % 2 === 0) ctx.fillRect(x, y, size, size);
    }
  }
}

function applyFilters(ctx, layer) {
  const b = clamp(layer.brightness ?? 100, 0, 200);
  const c = clamp(layer.contrast ?? 100, 0, 200);
  const s = clamp(layer.saturation ?? 100, 0, 200);
  ctx.filter = "brightness(" + b + "%) contrast(" + c + "%) saturate(" + s + "%)";
}

async function tintedCanvas(layer) {
  const img = cachedImage(layer.dataUrl);
  if (!img || !img.complete || !img.naturalWidth) return null;
  const c = await canvasOf(layer.width || img.naturalWidth, layer.height || img.naturalHeight);
  const ctx = c.getContext("2d");
  ctx.drawImage(img, 0, 0, c.width, c.height);
  if (layer.tint) {
    ctx.save();
    ctx.globalCompositeOperation = "source-atop";
    ctx.globalAlpha = clamp(layer.tintStrength ?? 0.75, 0, 1);
    ctx.fillStyle = layer.tint;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.restore();
  }
  return c;
}

async function drawTextLayerToDataUrl(layer) {
  const b = layerBounds(layer);
  const c = await canvasOf(Math.max(40, b.width), Math.max(30, b.height));
  const ctx = c.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.font = (layer.fontWeight || 600) + " " + (layer.fontSize || 24) + "px " + (layer.fontFamily || "Arial");
  ctx.fillStyle = layer.fill || "#111827";
  ctx.textBaseline = "top";
  ctx.fillText(String(layer.text || ""), 2, 2);
  return c.toDataURL("image/png");
}

function drawShape(ctx, layer) {
  const { x, y, width: w, height: h } = layer;
  ctx.beginPath();
  if (layer.shape === "rectangle") ctx.rect(x, y, w, h);
  else if (layer.shape === "ellipse") ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (layer.shape === "line") { ctx.moveTo(x, y); ctx.lineTo(x + w, y + h); }
  else if (layer.shape === "triangle") { ctx.moveTo(x + w / 2, y); ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath(); }
  else {
    const cx = x + w / 2, cy = y + h / 2;
    for (let i = 0; i < 10; i++) {
      const r = i % 2 ? 0.23 : 0.5;
      const a = Math.PI / 5 * i - Math.PI / 2;
      const px = cx + Math.cos(a) * w * r, py = cy + Math.sin(a) * h * r;
      i ? ctx.lineTo(px, py) : ctx.moveTo(px, py);
    }
    ctx.closePath();
  }
  ctx.fillStyle = layer.fill || "#6366f1";
  ctx.strokeStyle = layer.stroke || "#4338ca";
  ctx.lineWidth = layer.strokeWidth || 2;
  if (layer.shape !== "line") ctx.fill();
  ctx.stroke();
}

async function draw() {
  const canvas = $("stage-canvas");
  if (!canvas || !state.project) return;
  const p = state.project;
  canvas.width = Math.round(p.width * state.zoom);
  canvas.height = Math.round(p.height * state.zoom);
  canvas.style.width = canvas.width + "px";
  canvas.style.height = canvas.height + "px";
  const ctx = canvas.getContext("2d");
  ctx.setTransform(state.zoom, 0, 0, state.zoom, -state.pan.x * state.zoom, -state.pan.y * state.zoom);
  ctx.clearRect(0, 0, p.width, p.height);
  drawChecker(ctx, p.width, p.height);

  const bg = backgroundLayer();
  if (bg && bg.visible) {
    const src = state.prefs.compare ? bg.originalUrl : bg.dataUrl;
    const img = cachedImage(src);
    if (img && img.complete && img.naturalWidth) {
      ctx.globalAlpha = clamp(bg.opacity ?? 1, 0, 1);
      ctx.drawImage(img, 0, 0, p.width, p.height);
      ctx.globalAlpha = 1;
    }
  }

  for (const layer of p.layers) {
    if (!layer.visible || layer.kind === "background") continue;
    ctx.save();
    ctx.globalAlpha = clamp(layer.opacity ?? 1, 0, 1);
    ctx.globalCompositeOperation = layer.blend || "source-over";
    applyFilters(ctx, layer);
    if (layer.kind === "object") {
      const cache = await tintedCanvas(layer);
      if (cache) ctx.drawImage(cache, layer.x || 0, layer.y || 0, layer.width || cache.width, layer.height || cache.height);
    } else if (layer.kind === "text") {
      ctx.translate(layer.x || 0, layer.y || 0);
      ctx.rotate((layer.rotation || 0) * Math.PI / 180);
      ctx.font = (layer.fontWeight || 600) + " " + (layer.fontSize || 24) + "px " + (layer.fontFamily || "Arial");
      ctx.fillStyle = layer.fill || "#111827";
      ctx.textBaseline = "top";
      ctx.fillText(String(layer.text || ""), 0, 0);
    } else if (layer.kind === "shape") drawShape(ctx, layer);
    ctx.restore();
  }

  if (state.prefs.guide !== "none") drawGuides(ctx);
  if (state.prefs.showDepth) drawDepth(ctx);

  if (state.marquee) {
    ctx.save();
    ctx.strokeStyle = "#4f46e5";
    ctx.setLineDash([6, 4]);
    ctx.lineWidth = 1.5 / state.zoom;
    ctx.strokeRect(state.marquee.x, state.marquee.y, state.marquee.width, state.marquee.height);
    ctx.restore();
  }

  if (state.brushPoints.length) {
    ctx.save();
    ctx.fillStyle = "rgba(79,70,229,.55)";
    for (const pt of state.brushPoints) {
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, state.brushSize / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  for (const hs of state.hotspots) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(hs.x, hs.y, 13 / state.zoom, 0, Math.PI * 2);
    ctx.fillStyle = hs.used ? "rgba(34,197,94,.85)" : "rgba(255,255,255,.92)";
    ctx.fill();
    ctx.lineWidth = 2 / state.zoom;
    ctx.strokeStyle = "#4f46e5";
    ctx.stroke();
    ctx.fillStyle = "#111827";
    ctx.font = (11 / state.zoom) + "px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(String(hs.index), hs.x, hs.y);
    ctx.restore();
  }

  const sel = selectedLayer();
  if (sel) {
    const b = layerBounds(sel);
    ctx.save();
    ctx.strokeStyle = "#4f46e5";
    ctx.lineWidth = 1.5 / state.zoom;
    ctx.setLineDash([5, 4]);
    ctx.strokeRect(b.x - 3 / state.zoom, b.y - 3 / state.zoom, b.width + 6 / state.zoom, b.height + 6 / state.zoom);
    ctx.setLineDash([]);
    for (const [x, y] of [
      [b.x, b.y], [b.x + b.width / 2, b.y], [b.x + b.width, b.y],
      [b.x + b.width, b.y + b.height / 2], [b.x + b.width, b.y + b.height],
      [b.x + b.width / 2, b.y + b.height], [b.x, b.y + b.height], [b.x, b.y + b.height / 2],
    ]) {
      ctx.fillStyle = "#fff";
      ctx.strokeStyle = "#4f46e5";
      ctx.fillRect(x - 4 / state.zoom, y - 4 / state.zoom, 8 / state.zoom, 8 / state.zoom);
      ctx.strokeRect(x - 4 / state.zoom, y - 4 / state.zoom, 8 / state.zoom, 8 / state.zoom);
    }
    ctx.beginPath();
    ctx.moveTo(b.x + b.width / 2, b.y);
    ctx.lineTo(b.x + b.width / 2, b.y - 24 / state.zoom);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(b.x + b.width / 2, b.y - 28 / state.zoom, 5 / state.zoom, 0, Math.PI * 2);
    ctx.fillStyle = "#4f46e5";
    ctx.fill();
    ctx.restore();
  }
}

function drawGuides(ctx) {
  const p = state.project;
  const w = p.width, h = p.height;
  ctx.save();
  ctx.strokeStyle = "rgba(79,70,229,.45)";
  ctx.lineWidth = 1 / state.zoom;
  if (state.prefs.guide === "thirds") {
    for (let i = 1; i < 3; i++) {
      ctx.beginPath(); ctx.moveTo(w * i / 3, 0); ctx.lineTo(w * i / 3, h); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, h * i / 3); ctx.lineTo(w, h * i / 3); ctx.stroke();
    }
  } else if (state.prefs.guide === "columns") {
    for (let i = 1; i < 12; i++) { ctx.beginPath(); ctx.moveTo(w * i / 12, 0); ctx.lineTo(w * i / 12, h); ctx.stroke(); }
  } else if (state.prefs.guide === "safe") {
    ctx.setLineDash([8, 5]);
    ctx.strokeRect(w * .05, h * .05, w * .9, h * .9);
  } else if (state.prefs.guide === "bleed") {
    ctx.strokeStyle = "rgba(220,38,38,.6)";
    ctx.strokeRect(-12, -12, w + 24, h + 24);
  }
  ctx.restore();
}

function drawDepth(ctx) {
  const bg = backgroundLayer();
  const img = bg && cachedImage(bg.originalUrl);
  if (!img || !img.complete || !img.naturalWidth) return;
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(state.project.width / 8));
  c.height = Math.max(1, Math.round(state.project.height / 8));
  const x = c.getContext("2d");
  x.drawImage(img, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < d.data.length; i += 4) {
    const lum = (d.data[i] * .299 + d.data[i + 1] * .587 + d.data[i + 2] * .114);
    const v = clamp(255 - lum, 0, 255);
    d.data[i] = v; d.data[i + 1] = v; d.data[i + 2] = 255 - v / 2; d.data[i + 3] = 120;
  }
  x.putImageData(d, 0, 0);
  ctx.save();
  ctx.globalAlpha = .55;
  ctx.drawImage(c, 0, 0, state.project.width, state.project.height);
  ctx.restore();
}

/* ------------------------------------------------------------------ */
/* Canvas pointer interactions                                         */
/* ------------------------------------------------------------------ */

function bindCanvas() {
  const canvas = $("stage-canvas");
  if (!canvas) return;
  canvas.addEventListener("pointerdown", (e) => {
    const pt = stagePoint(e);
    canvas.setPointerCapture(e.pointerId);
    if (state.tool === "pan" || e.button === 1 || e.code === "Space") {
      drag = { mode: "pan", start: { x: e.clientX, y: e.clientY }, pan: { ...state.pan } };
      return;
    }
    if (state.tool === "brush-grab") {
      state.brushPoints.push({ ...pt, label: 1 });
      requestDraw();
      return;
    }
    if (state.tool === "hotspot") {
      const hs = state.hotspots.find((h) => Math.hypot(h.x - pt.x, h.y - pt.y) < 18 / state.zoom);
      if (hs) {
        hs.used = true;
        void grabObject({ hint: hs.object.label, point: { x: hs.x, y: hs.y } });
      } else {
        void scanHotspots();
      }
      return;
    }
    if (state.tool === "box-grab" || state.tool === "grab-text" || state.tool === "erase") {
      state.marquee = { x: pt.x, y: pt.y, width: 0, height: 0, startX: pt.x, startY: pt.y };
      drag = { mode: "marquee" };
      return;
    }
    if (state.tool === "grab-object") {
      void grabObject({ point: pt });
      return;
    }
    if (state.tool === "add-text") {
      const layer = {
        id: uid("txt"), kind: "text", name: "New text", text: "Double-click to edit",
        x: pt.x, y: pt.y, width: 260, height: 56, fontSize: 32, fontFamily: state.prefs.fontFamily || "Arial",
        fontWeight: 600, fill: state.prefs.color, rotation: 0, visible: true, locked: false, opacity: 1,
      };
      commit([...state.project.layers, layer], "Text layer added");
      state.selectedId = layer.id;
      state.tool = "select";
      render();
      return;
    }
    if (state.tool === "shape") {
      const layer = {
        id: uid("shp"), kind: "shape", shape: state.shapeType,
        name: state.shapeType[0].toUpperCase() + state.shapeType.slice(1),
        x: pt.x, y: pt.y, width: 160, height: 120,
        fill: state.prefs.color, stroke: "#312e81", strokeWidth: 2,
        visible: true, locked: false, opacity: 1,
      };
      commit([...state.project.layers, layer], "Shape layer added");
      state.selectedId = layer.id;
      state.tool = "select";
      render();
      return;
    }
    const hit = hitTest(pt);
    state.selectedId = hit?.id || null;
    if (hit && !hit.locked) {
      const handle = handleAt(pt, hit);
      pushHistory();
      drag = { mode: handle === "rot" ? "rotate" : handle ? "resize" : "move", id: hit.id, handle, start: pt, original: JSON.parse(JSON.stringify(hit)) };
    } else if (hit && hit.locked) {
      toast("Layer is locked");
    }
    render();
  });

  canvas.addEventListener("pointermove", (e) => {
    const pt = stagePoint(e);
    if (!drag) {
      const hit = hitTest(pt);
      const id = hit?.id || null;
      if (id !== state.hoverId) { state.hoverId = id; requestDraw(); }
      return;
    }
    if (drag.mode === "pan") {
      state.pan = { x: drag.pan.x - (e.clientX - drag.start.x) / state.zoom, y: drag.pan.y - (e.clientY - drag.start.y) / state.zoom };
      requestDraw();
      return;
    }
    if (drag.mode === "marquee" && state.marquee) {
      state.marquee.width = pt.x - state.marquee.startX;
      state.marquee.height = pt.y - state.marquee.startY;
      state.marquee.x = Math.min(state.marquee.startX, pt.x);
      state.marquee.y = Math.min(state.marquee.startY, pt.y);
      requestDraw();
      return;
    }
    const layer = state.project?.layers.find((l) => l.id === drag.id);
    if (!layer) return;
    const dx = pt.x - drag.start.x;
    const dy = pt.y - drag.start.y;
    if (drag.mode === "move") {
      layer.x = drag.original.x + dx;
      layer.y = drag.original.y + dy;
    } else if (drag.mode === "rotate") {
      const cx = drag.original.x + drag.original.width / 2;
      const cy = drag.original.y + drag.original.height / 2;
      const a0 = Math.atan2(drag.start.y - cy, drag.start.x - cx);
      const a1 = Math.atan2(pt.y - cy, pt.x - cx);
      layer.rotation = ((drag.original.rotation || 0) + (a1 - a0) * 180 / Math.PI) % 360;
    } else if (drag.mode === "resize") {
      const b = drag.original;
      const h = drag.handle;
      if (h.includes("w")) { layer.x = b.x + dx; layer.width = Math.max(10, b.width - dx); }
      if (h.includes("e")) { layer.width = Math.max(10, b.width + dx); }
      if (h.includes("n")) { layer.y = b.y + dy; layer.height = Math.max(10, b.height - dy); }
      if (h.includes("s")) { layer.height = Math.max(10, b.height + dy); }
      if (layer.kind === "text" && (h.includes("n") || h.includes("s"))) {
        layer.fontSize = clamp(layer.height * .72, 8, 400);
      }
    }
    requestDraw();
  });

  const endPointer = (e) => {
    if (!drag) return;
    if (drag.mode === "marquee" && state.marquee) {
      const r = { ...state.marquee };
      if (Math.abs(r.width) > 4 && Math.abs(r.height) > 4) {
        if (state.tool === "box-grab") void grabObject({ region: r });
        else if (state.tool === "grab-text") void grabText(r);
        else if (state.tool === "erase") void eraseAt({ x: r.x + r.width / 2, y: r.y + r.height / 2 }, r);
      } else {
        const pt = stagePoint(e);
        if (state.tool === "grab-text") void grabText(null);
        else if (state.tool === "erase") void eraseAt(pt);
      }
      state.marquee = null;
    } else if (drag.mode !== "pan") {
      queueSave();
    }
    drag = null;
    requestDraw();
  };
  canvas.addEventListener("pointerup", endPointer);
  canvas.addEventListener("pointercancel", endPointer);
  canvas.addEventListener("dblclick", (e) => {
    const pt = stagePoint(e);
    const hit = hitTest(pt);
    if (hit?.kind === "text") {
      // Anna iframes have no allow-modals: window.prompt is a silent no-op.
      state.editingTextId = hit.id;
      state.editingTextValue = hit.text;
      showDialog("edit-text");
    }
  });
  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    state.zoom = clamp(state.zoom * (e.deltaY > 0 ? .9 : 1.1), .2, 6);
    requestDraw();
    updateZoomLabel();
  }, { passive: false });
}

function updateZoomLabel() {
  const el = $("zoom-label");
  if (el) el.textContent = Math.round(state.zoom * 100) + "%";
}

/* ------------------------------------------------------------------ */
/* Composite and exports                                               */
/* ------------------------------------------------------------------ */

async function compositeCanvas() {
  const p = state.project;
  const c = await canvasOf(p.width, p.height);
  const ctx = c.getContext("2d");
  drawChecker(ctx, p.width, p.height);
  const bg = backgroundLayer();
  if (bg?.visible) {
    const img = cachedImage(bg.dataUrl);
    if (img?.complete && img.naturalWidth) {
      ctx.globalAlpha = clamp(bg.opacity ?? 1, 0, 1);
      ctx.drawImage(img, 0, 0, p.width, p.height);
      ctx.globalAlpha = 1;
    }
  }
  for (const layer of p.layers) {
    if (!layer.visible || layer.kind === "background") continue;
    ctx.save();
    ctx.globalAlpha = clamp(layer.opacity ?? 1, 0, 1);
    ctx.globalCompositeOperation = layer.blend || "source-over";
    applyFilters(ctx, layer);
    if (layer.kind === "object") {
      const cache = await tintedCanvas(layer);
      if (cache) ctx.drawImage(cache, layer.x || 0, layer.y || 0, layer.width || cache.width, layer.height || cache.height);
    } else if (layer.kind === "text") {
      ctx.translate(layer.x || 0, layer.y || 0);
      ctx.rotate((layer.rotation || 0) * Math.PI / 180);
      ctx.font = (layer.fontWeight || 600) + " " + (layer.fontSize || 24) + "px " + (layer.fontFamily || "Arial");
      ctx.fillStyle = layer.fill || "#111827";
      ctx.textBaseline = "top";
      ctx.fillText(String(layer.text || ""), 0, 0);
    } else if (layer.kind === "shape") drawShape(ctx, layer);
    ctx.restore();
  }
  return c;
}

async function exportImage(fmt, scale = 1) {
  if (!state.project) return;
  status("Rendering " + fmt.toUpperCase() + "…", true);
  try {
    const base = await compositeCanvas();
    let c = base;
    if (scale !== 1) {
      c = await canvasOf(base.width * scale, base.height * scale);
      c.getContext("2d").drawImage(base, 0, 0, c.width, c.height);
    }
    const mime = fmt === "jpeg" ? "image/jpeg" : fmt === "webp" ? "image/webp" : "image/png";
    const blob = await new Promise((r) => c.toBlob(r, mime, .94));
    download(blob, state.project.name + (scale === 2 ? "@2x" : "") + "." + (fmt === "jpeg" ? "jpg" : fmt));
    toast(fmt.toUpperCase() + " exported");
  } catch (e) { toast("Export failed: " + msg(e)); }
  finally { status("Ready"); }
}

function exportSvg() {
  const p = state.project;
  if (!p) return;
  const parts = ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + p.width + '" height="' + p.height + '" viewBox="0 0 ' + p.width + ' ' + p.height + '">'];
  parts.push('<desc>Ai Magic Grab — Anna AI export. Cutouts are raster; text remains live SVG text.</desc>');
  for (const l of p.layers) {
    if (!l.visible) continue;
    const op = ' opacity="' + (l.opacity ?? 1) + '"';
    if (l.kind === "background" || l.kind === "object") {
      const x = l.kind === "background" ? 0 : l.x || 0;
      const y = l.kind === "background" ? 0 : l.y || 0;
      const w = l.kind === "background" ? p.width : l.width || 0;
      const h = l.kind === "background" ? p.height : l.height || 0;
      parts.push('<image href="' + esc(l.dataUrl) + '" xlink:href="' + esc(l.dataUrl) + '" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '"' + op + '/>');
    } else if (l.kind === "text") {
      parts.push('<text x="' + (l.x || 0) + '" y="' + ((l.y || 0) + (l.fontSize || 24)) + '" font-family="' + esc(l.fontFamily) + '" font-size="' + (l.fontSize || 24) + '" font-weight="' + (l.fontWeight || 600) + '" fill="' + esc(l.fill) + '"' + op + '>' + esc(l.text) + '</text>');
    } else if (l.kind === "shape") {
      const common = 'fill="' + esc(l.fill) + '" stroke="' + esc(l.stroke) + '" stroke-width="' + (l.strokeWidth || 2) + '"' + op;
      if (l.shape === "rectangle") parts.push('<rect x="' + l.x + '" y="' + l.y + '" width="' + l.width + '" height="' + l.height + '" ' + common + '/>');
      else if (l.shape === "ellipse") parts.push('<ellipse cx="' + (l.x + l.width / 2) + '" cy="' + (l.y + l.height / 2) + '" rx="' + l.width / 2 + '" ry="' + l.height / 2 + '" ' + common + '/>');
      else if (l.shape === "line") parts.push('<line x1="' + l.x + '" y1="' + l.y + '" x2="' + (l.x + l.width) + '" y2="' + (l.y + l.height) + '" ' + common + '/>');
      else if (l.shape === "triangle") parts.push('<polygon points="' + (l.x + l.width / 2) + ',' + l.y + ' ' + (l.x + l.width) + ',' + (l.y + l.height) + ' ' + l.x + ',' + (l.y + l.height) + '" ' + common + '/>');
    }
  }
  parts.push('</svg>');
  download(new Blob(parts, { type: "image/svg+xml" }), p.name + ".svg");
  toast("SVG exported");
}

function exportArchive(project = state.project) {
  if (!project) return;
  download(new Blob([JSON.stringify(project, null, 2)], { type: "application/json" }), project.name + ".amgw.json");
  toast("Project archive exported");
}

async function exportPsd() {
  if (!state.project) return;
  if (!window.agPsd?.writePsdBuffer) { toast("PSD writer is unavailable in this bundle."); return; }
  status("Building layered PSD…", true);
  try {
    const p = state.project;
    const psd = { width: p.width, height: p.height, children: [] };
    const bg = backgroundLayer();
    if (bg?.visible) {
      const img = await loadImage(bg.dataUrl);
      const c = await canvasOf(p.width, p.height);
      c.getContext("2d").drawImage(img, 0, 0, p.width, p.height);
      psd.children.push({ name: "Background", canvas: c });
    }
    for (const l of p.layers) {
      if (!l.visible || l.kind === "background") continue;
      if (l.kind === "object") {
        const c = await tintedCanvas(l);
        if (c) psd.children.push({ name: l.name, canvas: c, left: Math.round(l.x || 0), top: Math.round(l.y || 0), opacity: Math.round((l.opacity ?? 1) * 255) });
      } else if (l.kind === "text") {
        psd.children.push({
          name: l.name, left: Math.round(l.x || 0), top: Math.round(l.y || 0),
          text: {
            value: String(l.text || ""),
            font: { name: l.fontFamily || "Arial", sizes: [l.fontSize || 24] },
            fillColor: { r: parseInt((l.fill || "#111827").slice(1, 3), 16), g: parseInt((l.fill || "#111827").slice(3, 5), 16), b: parseInt((l.fill || "#111827").slice(5, 7), 16) },
          },
        });
      } else if (l.kind === "shape") {
        const c = await canvasOf(Math.max(1, l.width), Math.max(1, l.height));
        const ctx = c.getContext("2d");
        const saved = { ...l, x: 0, y: 0 };
        drawShape(ctx, saved);
        psd.children.push({ name: l.name, canvas: c, left: Math.round(l.x), top: Math.round(l.y) });
      }
    }
    const buf = window.agPsd.writePsdBuffer(psd);
    download(new Blob([buf], { type: "image/vnd.adobe.photoshop" }), p.name + ".psd");
    toast("Layered PSD exported");
  } catch (e) { toast("PSD export failed: " + msg(e)); }
  finally { status("Ready"); }
}

function preflight() {
  const p = state.project;
  if (!p) return [];
  const out = [];
  const shortSide = Math.min(p.width, p.height);
  out.push({ level: shortSide >= 1200 ? "ok" : "warn", title: "Effective DPI", detail: shortSide + " px short side — " + (shortSide >= 1200 ? "good for 300 dpi print at 4 in." : "may be soft at 300 dpi.") });
  const bg = backgroundLayer();
  const contrast = bg ? contrastRatio("#111827", "#ffffff") : 1;
  out.push({ level: contrast >= 4.5 ? "ok" : "warn", title: "WCAG 2.2 AA", detail: "Default text ink on white plate is " + contrast.toFixed(1) + ":1." });
  out.push({ level: p.layers.length > 1 ? "ok" : "warn", title: "Editable layers", detail: p.layers.length + " layer(s) in the document." });
  return out;
}

function contrastRatio(a, b) {
  const lum = (hex) => {
    const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
    return v[0] * .2126 + v[1] * .7152 + v[2] * .0722;
  };
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + .05) / (Math.min(l1, l2) + .05);
}

/* ------------------------------------------------------------------ */
/* UI                                                                  */
/* ------------------------------------------------------------------ */

function render() {
  renderShell();
  renderSide();
  draw();
  updateMeta();
}

function renderShell() {
  const body = $("body");
  if (!body) return;
  if (!state.project) {
    body.innerHTML = `
      <div class="landing">
        <div class="hero">
          <div class="pill">✦ Powered by Anna's built-in AI</div>
          <h1>Turn flat images into <span>editable layers.</span></h1>
          <p>Grab objects, read text into live layers, reconstruct clean backgrounds and export a structured project — all inside Anna, with no API key to configure.</p>
        </div>
        <div class="drop" id="drop">
          <h2>Drop an image to begin</h2>
          <p>PNG, JPG or WebP · up to 20 MB · processed privately in this app window</p>
          <button class="btn" data-action="upload">Choose image</button>
          <button class="btn ghost" data-action="open-archive">Open project archive</button>
          <div class="chips"><span>◎ AI object grab</span><span>T OCR → text layers</span><span>▤ background rebuild</span><span>⬇ PNG · SVG · PSD</span></div>
        </div>
        <div class="card-row">
          <div class="mini-card"><b>01</b><span>Upload a flat image</span></div>
          <div class="mini-card"><b>02</b><span>Ask Anna to find objects and text</span></div>
          <div class="mini-card"><b>03</b><span>Edit, compare and export layers</span></div>
        </div>
        <input id="hidden-file" type="file" accept="image/*" hidden>
        <input id="hidden-archive" type="file" accept=".json,.amgw.json,application/json" hidden>`;
    bindDrop($("drop"));
    return;
  }
  const tools = TOOLS.map(([id, icon, title]) =>
    `<button class="tool ${state.tool === id ? "active" : ""}" data-action="tool" data-tool="${id}" title="${esc(title)}">${icon}</button>`
  ).join("");
  body.innerHTML = `
    <div class="editor">
      <div class="workspace">
        <div class="rail">${tools}<div class="rail-spacer"></div>
          <button data-action="undo" title="Undo (Ctrl+Z)">↶</button>
          <button data-action="redo" title="Redo (Ctrl+Shift+Z)">↷</button>
        </div>
        <div class="stage-wrap">
          <div class="stage-bar">
            <span class="crumb">${esc(state.project.name)} · ${state.project.width}×${state.project.height}</span>
            <span class="spacer"></span>
            <button class="chip" data-action="compare">${state.prefs.compare ? "Original" : "Edited"}</button>
            <button class="chip" data-action="zoom" data-delta="-0.25">−</button>
            <span id="zoom-label">${Math.round(state.zoom * 100)}%</span>
            <button class="chip" data-action="zoom" data-delta="0.25">+</button>
            <button class="chip" data-action="fit">Fit</button>
          </div>
          <div class="stage" id="stage"><div class="frame"><canvas id="stage-canvas"></canvas></div></div>
          <div class="stage-foot">
            <span id="status-inline">${esc(state.status)}</span>
            <span class="spacer"></span>
            <span>${state.project.layers.length} layers</span>
            <span>·</span>
            <span>${state.hotspots.length} hotspots</span>
          </div>
        </div>
        ${renderSideHtml()}
      </div>
    </div>`;
  bindCanvas();
  bindDrop($("stage"));
}

function renderSide() {
  const side = $("side");
  if (!side || !state.project) return;
  const body = side.querySelector(".side-body");
  if (body) body.innerHTML = sideBody();
  const tabs = side.querySelector(".tabs");
  if (tabs) {
    const items = [["ai", "AI"], ["layers", "Layers"], ["design", "Design"], ["batch", "Batch"], ["export", "Export"]];
    tabs.innerHTML = items.map(([id, label]) => `<button class="${state.tab === id ? "active" : ""}" data-action="tab" data-tab="${id}">${label}</button>`).join("");
  }
  const log = side.querySelector("#log");
  if (log) log.innerHTML = renderLogLines();
}

function renderSideHtml() {
  const tabs = [["ai", "AI"], ["layers", "Layers"], ["design", "Design"], ["batch", "Batch"], ["export", "Export"]];
  return `
    <aside class="side" id="side">
      <div class="tabs">${tabs.map(([id, label]) => `<button class="${state.tab === id ? "active" : ""}" data-action="tab" data-tab="${id}">${label}</button>`).join("")}</div>
      <div class="side-body">${sideBody()}</div>
      <div class="log-wrap"><h4>Activity</h4><div class="log" id="log">${renderLogLines()}</div></div>
    </aside>`;
}

function sideBody() {
  switch (state.tab) {
    case "layers": return layersPanel();
    case "design": return designPanel();
    case "batch": return batchPanel();
    case "export": return exportPanel();
    default: return aiPanel();
  }
}

function field(label, control) {
  return `<div class="field"><label>${esc(label)}</label>${control}</div>`;
}

function aiPanel() {
  const selected = selectedLayer();
  return `
    <div class="sec">
      <h3>Anna AI</h3>
      ${field("Object hint (optional)", `<input id="hint" value="${esc(state.prefs.hint)}" placeholder="e.g. the red bicycle" />`)}
      <div class="actions">
        <button class="btn" data-action="extract-all" title="Estimated cost: 1–5 Energy">Extract all</button>
        <button class="btn ghost" data-action="grab-object" title="Estimated cost: 1–5 Energy">Grab one</button>
        <button class="btn ghost" data-action="grab-text" title="Estimated cost: 1–5 Energy">Grab text</button>
        <button class="btn ghost" data-action="hotspots" title="Estimated cost: 1–5 Energy">Scan hotspots</button>
        <button class="btn ghost" data-action="remove-bg" title="Estimated cost: 1–5 Energy">Remove bg</button>
        <button class="btn ghost" data-action="rebuild" title="Estimated cost: up to 20 Energy">Rebuild plate</button>
      </div>
      <p class="hint">Estimated cost: 1–5 Energy per AI task; complex image edits up to 20 Energy. Anna bills your own quota. Click-grab, box-grab and brush-grab are on the left rail.</p>
    </div>
    <div class="sec">
      <h3>Surface & assistant</h3>
      ${field("Surface text", `<input id="surface-text" value="${esc(state.prefs.surfaceText || "")}" placeholder="TEXT TO PLACE" />`)}
      <div class="actions">
        <button class="btn ghost" data-action="surface-text" ${selected?.kind === "object" ? "" : "disabled"} title="Estimated cost: up to 20 Energy">Place on selected object</button>
        <button class="btn ghost" data-action="ai-recolor" ${selected?.kind === "object" ? "" : "disabled"} title="Estimated cost: 1–5 Energy">AI recolour</button>
        <button class="btn ghost" data-action="match-font" ${selected?.kind === "text" ? "" : "disabled"} title="Estimated cost: 1–5 Energy">Match font</button>
      </div>
      <p class="hint">Estimated cost: 1–5 Energy per task; image edits up to 20 Energy.</p>
      ${field("Ask Anna", `<textarea id="assistant-q" rows="3" placeholder="What should I try next?"></textarea>`)}
      <button class="btn" data-action="assistant" title="Estimated cost: 1–5 Energy">Ask</button>
      <div class="chat">${state.chat.slice(-6).map((m) => `<div class="msg ${m.role}"><b>${m.role === "user" ? "You" : "Anna"}</b>${esc(m.text.slice(0, 500))}</div>`).join("")}</div>
    </div>`;
}

function layersPanel() {
  const p = state.project;
  const rows = [...p.layers].reverse().map((l) => `
    <div class="layer ${state.selectedId === l.id ? "sel" : ""}" data-action="select-layer" data-id="${esc(l.id)}">
      <span class="tag">${l.kind === "background" ? "BG" : l.kind === "object" ? "OBJ" : l.kind === "text" ? "TXT" : "SHP"}</span>
      <span class="name">${esc(l.name)}</span>
      <button class="mini" data-action="toggle-visible" data-id="${esc(l.id)}" title="Visible">${l.visible ? "◉" : "○"}</button>
      <button class="mini" data-action="toggle-lock" data-id="${esc(l.id)}" title="Lock">${l.locked ? "🔒" : "🔓"}</button>
    </div>`).join("");
  const l = selectedLayer();
  let inspector = `<p class="hint">Select a layer to edit its properties.</p>`;
  if (l) {
    const common = field("Name", `<input data-prop="name" value="${esc(l.name)}" />`) +
      field("Opacity", `<input type="range" data-prop="opacity" min="0" max="1" step="0.01" value="${l.opacity ?? 1}" />`) +
      field("Blend", `<select data-prop="blend">${["source-over", "multiply", "screen", "overlay", "darken", "lighten"].map((b) => `<option ${l.blend === b ? "selected" : ""}>${b}</option>`).join("")}</select>`);
    let specific = "";
    if (l.kind === "object") {
      specific = field("Tint", `<input type="color" data-prop="tint" value="${l.tint || "#4f46e5"}" />`) +
        field("Tint strength", `<input type="number" data-prop="tintStrength" min="0" max="1" step="0.05" value="${l.tintStrength ?? .75}" />`) +
        `<div class="row">${field("Brightness", `<input type="number" data-prop="brightness" value="${l.brightness ?? 100}" />`)}${field("Contrast", `<input type="number" data-prop="contrast" value="${l.contrast ?? 100}" />`)}</div>` +
        field("Saturation", `<input type="number" data-prop="saturation" value="${l.saturation ?? 100}" />`);
    } else if (l.kind === "text") {
      specific = field("Text", `<textarea data-prop="text" rows="3">${esc(l.text)}</textarea>`) +
        field("Font", `<input data-prop="fontFamily" value="${esc(l.fontFamily)}" list="font-list" /><datalist id="font-list">${[...new Set([l.fontFamily, ...(l.suggestedFonts || []), "Arial", "Georgia", "Verdana", "Inter"])].map((f) => `<option value="${esc(f)}"></option>`).join("")}</datalist>`) +
        `<div class="row">${field("Size", `<input type="number" data-prop="fontSize" value="${l.fontSize}" />`)}${field("Rotation", `<input type="number" data-prop="rotation" value="${l.rotation || 0}" />`)}</div>` +
        field("Colour", `<input type="color" data-prop="fill" value="${esc(l.fill)}" />`);
    } else if (l.kind === "shape") {
      specific = field("Shape", `<select data-prop="shape">${SHAPES.map((s) => `<option ${l.shape === s ? "selected" : ""}>${s}</option>`).join("")}</select>`) +
        `<div class="row">${field("Fill", `<input type="color" data-prop="fill" value="${esc(l.fill)}" />`)}${field("Stroke", `<input type="color" data-prop="stroke" value="${esc(l.stroke)}" />`)}</div>`;
    }
    inspector = common + specific + `
      <div class="row">${field("X", `<input type="number" data-prop="x" value="${Math.round(l.x || 0)}" />`)}${field("Y", `<input type="number" data-prop="y" value="${Math.round(l.y || 0)}" />`)}</div>
      <div class="row">${field("W", `<input type="number" data-prop="width" value="${Math.round(l.width || 0)}" />`)}${field("H", `<input type="number" data-prop="height" value="${Math.round(l.height || 0)}" />`)}</div>
      <div class="actions">
        <button class="btn ghost small" data-action="duplicate">Duplicate</button>
        <button class="btn ghost small" data-action="layer-up">Up</button>
        <button class="btn ghost small" data-action="layer-down">Down</button>
        <button class="btn ghost small" data-action="remove-layer">Delete</button>
      </div>`;
  }
  return `<div class="sec"><h3>Layers</h3>${rows}</div><div class="sec"><h3>Inspector</h3>${inspector}</div>`;
}

function designPanel() {
  const audits = preflight();
  return `
    <div class="sec"><h3>Guides & view</h3>
      ${field("Guides", `<select id="guide">${["none", "thirds", "columns", "safe", "bleed"].map((g) => `<option ${state.prefs.guide === g ? "selected" : ""}>${g}</option>`).join("")}</select>`)}
      ${field("Brush size", `<input id="brush-size" type="range" min="8" max="80" value="${state.brushSize}" />`)}
      ${field("Shape", `<select id="shape-type">${SHAPES.map((s) => `<option ${state.shapeType === s ? "selected" : ""}>${s}</option>`).join("")}</select>`)}
      <label class="check"><input id="show-depth" type="checkbox" ${state.prefs.showDepth ? "checked" : ""}> Depth estimate overlay</label>
    </div>
    <div class="sec"><h3>Colour toolkit</h3>
      <div class="color-row"><input id="color-pick" type="color" value="${esc(state.prefs.color)}"><input id="color-hex" value="${esc(state.prefs.color)}"></div>
      <div class="swatches">${harmonies(state.prefs.color).map((c) => `<button class="swatch" data-action="use-color" data-color="${c}" style="background:${c}" title="${c}"></button>`).join("")}</div>
      <p class="hint">Contrast on white: ${contrastRatio(state.prefs.color, "#ffffff").toFixed(2)}:1 · ${contrastRatio(state.prefs.color, "#ffffff") >= 4.5 ? "AA" : "Below AA"}</p>
      <button class="btn ghost small" data-action="apply-color">Apply to selection</button>
      <label class="check"><input id="custom-font" type="file" accept=".ttf,.otf,.woff,.woff2"></label>
      <p class="hint">Local font files stay in this session and can be used in text layers.</p>
    </div>
    <div class="sec"><h3>Pre-flight</h3>${audits.map((a) => `<div class="audit ${a.level}"><b>${esc(a.title)}</b><span>${esc(a.detail)}</span></div>`).join("")}</div>`;
}

function harmonies(hex) {
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const out = [];
  [-30, -15, 0, 15, 30, 60, 120, 180, 240].forEach((d) => {
    const [r, g, b] = hslToRgb((hsl[0] + d + 360) % 360, hsl[1], hsl[2]);
    out.push("#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join(""));
  });
  return [...new Set(out)];
}

function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  const l = (mx + mn) / 2;
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0;
  return [h, s, l];
}

function hslToRgb(h, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs((h / 60) % 2 - 1));
  const m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (h < 60) [r, g, b] = [c, x, 0];
  else if (h < 120) [r, g, b] = [x, c, 0];
  else if (h < 180) [r, g, b] = [0, c, x];
  else if (h < 240) [r, g, b] = [0, x, c];
  else if (h < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  return [r, g, b].map((v) => Math.round((v + m) * 255));
}

function batchPanel() {
  return `
    <div class="sec"><h3>Batch extraction</h3>
      <input id="batch-files" type="file" accept="image/*" multiple hidden>
      <button class="btn" data-action="batch">Choose images</button>
      <p class="hint">Runs Anna vision on each image independently. Individual failures do not stop the batch.</p>
    </div>
    <div class="sec"><h3>Results</h3>
      ${state.batch.length ? state.batch.map((b, i) => `
        <div class="batch-row">
          <span class="badge ${b.state}">${esc(b.state)}</span>
          <span class="name">${esc(b.name)}</span>
          ${b.state === "done" ? `<button class="mini" data-action="batch-download" data-index="${i}">⬇</button>` : ""}
          ${b.error ? `<span class="hint">${esc(b.error)}</span>` : `<span class="hint">${b.objects} obj · ${b.texts} txt</span>`}
        </div>`).join("") : `<p class="hint">No batch run yet.</p>`}
    </div>`;
}

function exportPanel() {
  return `
    <div class="sec"><h3>Flattened images</h3>
      <div class="actions">
        <button class="btn" data-action="export" data-fmt="png">PNG</button>
        <button class="btn ghost" data-action="export" data-fmt="jpeg">JPG</button>
        <button class="btn ghost" data-action="export" data-fmt="webp">WebP</button>
        <button class="btn ghost" data-action="export2x">PNG 2×</button>
      </div>
    </div>
    <div class="sec"><h3>Layered & editable</h3>
      <div class="actions">
        <button class="btn" data-action="export-psd">Layered PSD</button>
        <button class="btn ghost" data-action="export-svg">SVG with live text</button>
        <button class="btn ghost" data-action="export-archive">Project archive</button>
      </div>
      <p class="hint">Archives can be reopened from the landing screen. Data stays in Anna app storage unless you download it.</p>
    </div>
    <div class="sec"><h3>Project</h3>
      <button class="btn ghost" data-action="new">New project</button>
      <button class="btn ghost" data-action="about">About</button>
      <button class="btn ghost" data-action="shortcuts">Shortcuts</button>
    </div>`;
}

function dialogHtml() {
  if (!state.dialog) return "";
  if (state.dialog === "edit-text") {
    return `<div class="scrim" data-action="close-dialog"><div class="dialog" data-stop><button class="close" data-action="close-dialog">×</button><h3>Edit text layer</h3>
      <textarea id="text-edit-input" rows="4" aria-label="Text layer content">${esc(state.editingTextValue || "")}</textarea>
      <div class="actions"><button class="btn" data-action="commit-text">Save text</button><button class="btn ghost" data-action="close-dialog">Cancel</button></div>
      <p class="hint">Saved to Anna app-scoped storage.</p></div></div>`;
  }
  if (state.dialog === "shortcuts") {
    return `<div class="scrim" data-action="close-dialog"><div class="dialog" data-stop><button class="close" data-action="close-dialog">×</button><h3>Keyboard shortcuts</h3>
      <div class="shortcut-grid">
        <span><b class="kbd">V</b> Select</span><span><b class="kbd">G</b> Grab object</span>
        <span><b class="kbd">B</b> Box grab</span><span><b class="kbd">R</b> Brush grab</span>
        <span><b class="kbd">T</b> Grab text</span><span><b class="kbd">E</b> Eraser</span>
        <span><b class="kbd">N</b> Add text</span><span><b class="kbd">S</b> Shape</span>
        <span><b class="kbd">H</b> Hotspots</span><span><b class="kbd">Space</b> Pan</span>
        <span><b class="kbd">Ctrl Z</b> Undo</span><span><b class="kbd">Ctrl ⇧ Z</b> Redo</span>
        <span><b class="kbd">Ctrl D</b> Duplicate</span><span><b class="kbd">Del</b> Delete layer</span>
        <span><b class="kbd">+/−</b> Zoom</span><span><b class="kbd">Esc</b> Deselect</span>
      </div></div></div>`;
  }
  return `<div class="scrim" data-action="close-dialog"><div class="dialog" data-stop><button class="close" data-action="close-dialog">×</button><h3>Ai Magic Grab for Anna</h3>
    <p>A browser-only image-to-layers studio. Object detection, OCR, font matching, surface text, background reconstruction and the in-app assistant all run through Anna's own AI. No API key, no external model provider, no local install.</p>
    <p>Cutouts, compositing, layer editing and exports run locally in this iframe. Durable state is saved to Anna app-scoped storage.</p>
    <p class="hint">Created by Manjay Dongol · Nepal · MIT License</p></div></div>`;
}

function showDialog(name) {
  state.dialog = name;
  let host = $("dialog-host");
  if (!host) {
    host = document.createElement("div");
    host.id = "dialog-host";
    document.body.appendChild(host);
  }
  host.innerHTML = dialogHtml();
}

function closeDialog() {
  state.dialog = null;
  const host = $("dialog-host");
  if (host) host.innerHTML = "";
}

/* ------------------------------------------------------------------ */
/* Event wiring                                                        */
/* ------------------------------------------------------------------ */

function bindDrop(el) {
  if (!el) return;
  el.addEventListener("dragover", (e) => { e.preventDefault(); el.classList.add("drag"); });
  el.addEventListener("dragleave", () => el.classList.remove("drag"));
  el.addEventListener("drop", (e) => {
    e.preventDefault();
    el.classList.remove("drag");
    if (e.dataTransfer?.files?.length) void loadFiles(e.dataTransfer.files);
  });
}

function syncInputs() {
  const hint = $("hint");
  if (hint) state.prefs.hint = hint.value;
  const surface = $("surface-text");
  if (surface) state.prefs.surfaceText = surface.value;
}

function updateLayerProps(prop, value) {
  const layer = selectedLayer();
  if (!layer || layer.kind === "background") return;
  const numeric = ["opacity", "x", "y", "width", "height", "fontSize", "rotation", "tintStrength", "brightness", "contrast", "saturation", "strokeWidth"];
  let v = value;
  if (numeric.includes(prop)) v = Number(value);
  if (prop === "tint" && !value) v = null;
  const layers = state.project.layers.map((l) => l.id === layer.id ? { ...l, [prop]: v } : l);
  commit(layers, null);
}

function bindBody() {
  $("body").addEventListener("click", async (e) => {
    const t = e.target.closest("[data-action]");
    if (!t) return;
    const a = t.dataset.action;
    syncInputs();
    if (a === "upload") return $("hidden-file")?.click();
    if (a === "open-archive") return $("hidden-archive")?.click();
    if (a === "tool") { state.tool = t.dataset.tool; state.brushPoints = []; state.marquee = null; return render(); }
    if (a === "undo") return undo();
    if (a === "redo") return redo();
    if (a === "tab") { state.tab = t.dataset.tab; return render(); }
    if (a === "compare") { state.prefs.compare = !state.prefs.compare; return render(); }
    if (a === "zoom") { state.zoom = clamp(state.zoom + Number(t.dataset.delta), .2, 6); return render(); }
    if (a === "fit") { state.zoom = 1; state.pan = { x: 0, y: 0 }; return render(); }
    if (a === "extract-all") return void extractAll();
    if (a === "grab-object") return void grabObject({});
    if (a === "grab-text") return void grabText();
    if (a === "hotspots") return void scanHotspots();
    if (a === "remove-bg") return void removeBackground("white");
    if (a === "rebuild") {
      const r = await reconstructPlate(state.prefs.hint || "all foreground objects");
      if (r.url) commit(state.project.layers.map((l) => l.kind === "background" ? { ...l, dataUrl: r.url } : l), "Background rebuilt with " + r.engine);
      return;
    }
    if (a === "surface-text") return void surfaceText();
    if (a === "ai-recolor") return void aiRecolor(state.prefs.color);
    if (a === "match-font") return void matchFont();
    if (a === "assistant") {
      const q = $("assistant-q")?.value?.trim();
      if (q) return void askAssistant(q);
      return toast("Type a question first.");
    }
    if (a === "select-layer") { state.selectedId = t.dataset.id; return render(); }
    if (a === "toggle-visible") {
      const layers = state.project.layers.map((l) => l.id === t.dataset.id ? { ...l, visible: !l.visible } : l);
      return commit(layers, null);
    }
    if (a === "toggle-lock") {
      const layers = state.project.layers.map((l) => l.id === t.dataset.id ? { ...l, locked: !l.locked } : l);
      return commit(layers, null);
    }
    if (a === "duplicate") {
      const l = selectedLayer();
      if (l && l.kind !== "background") commit([...state.project.layers, { ...l, id: uid("dup"), name: l.name + " copy" }], "Layer duplicated");
      return;
    }
    if (a === "remove-layer") {
      const id = state.selectedId;
      if (id && id !== "background") {
        commit(state.project.layers.filter((l) => l.id !== id), "Layer removed");
        state.selectedId = null;
        render();
      }
      return;
    }
    if (a === "layer-up" || a === "layer-down") {
      const layers = [...state.project.layers];
      const i = layers.findIndex((l) => l.id === state.selectedId);
      const j = a === "layer-up" ? i + 1 : i - 1;
      if (i >= 0 && j >= 1 && j < layers.length) {
        [layers[i], layers[j]] = [layers[j], layers[i]];
        commit(layers, null);
      }
      return;
    }
    if (a === "use-color") { state.prefs.color = t.dataset.color; return render(); }
    if (a === "apply-color") {
      const l = selectedLayer();
      if (!l) return toast("Select a layer first.");
      if (l.kind === "text" || l.kind === "shape") updateLayerProps("fill", state.prefs.color);
      else if (l.kind === "object") updateLayerProps("tint", state.prefs.color);
      return;
    }
    if (a === "batch") return $("batch-files")?.click();
    if (a === "batch-download") {
      const b = state.batch[Number(t.dataset.index)];
      if (b?.archive) exportArchive(b.archive);
      return;
    }
    if (a === "export") return void exportImage(t.dataset.fmt);
    if (a === "export2x") return void exportImage("png", 2);
    if (a === "export-svg") return exportSvg();
    if (a === "export-archive") return exportArchive();
    if (a === "export-psd") return void exportPsd();
    if (a === "new") return newProject();
    if (a === "shortcuts") return showDialog("shortcuts");
    if (a === "about") return showDialog("about");
    if (a === "help") return showDialog("shortcuts");
    if (a === "title") return showDialog("about");
    if (a === "commit-text") {
      const value = $("text-edit-input")?.value ?? "";
      const id = state.editingTextId;
      if (id && state.project) {
        const layers = state.project.layers.map((l) => l.id === id ? { ...l, text: value } : l);
        state.editingTextId = null;
        closeDialog();
        commit(layers, "Text edited");
      } else closeDialog();
      return;
    }
    if (a === "close-dialog") { if (t.dataset.stop === undefined || e.target === t) closeDialog(); return; }
  });

  $("body").addEventListener("change", async (e) => {
    const el = e.target;
    if (el.id === "guide") { state.prefs.guide = el.value; render(); return; }
    if (el.id === "shape-type") { state.shapeType = el.value; return; }
    if (el.id === "show-depth") { state.prefs.showDepth = el.checked; requestDraw(); return; }
    if (el.id === "custom-font") {
      const file = el.files?.[0];
      if (!file) return;
      if (file.size > 8 * 1024 * 1024) return toast("Font files are limited to 8 MB.");
      try {
        const url = URL.createObjectURL(file);
        const family = "AMG_" + file.name.replace(/\.[^.]+$/, "").replace(/[^a-z0-9]/gi, "_");
        const face = new FontFace(family, "url(" + url + ")");
        await face.load();
        document.fonts.add(face);
        customFonts.push(family);
        state.prefs.fontFamily = family;
        toast("Font loaded for this session: " + family);
        render();
      } catch (err) { toast("Could not load font: " + msg(err)); }
      return;
    }
    if (el.id === "batch-files") { void runBatch(el.files); return; }
    if (el.id === "hidden-file") { void loadFiles(el.files); el.value = ""; return; }
    if (el.id === "hidden-archive") {
      const f = el.files?.[0];
      if (f) openArchive(await f.text());
      el.value = "";
      return;
    }
    if (el.dataset?.prop) { updateLayerProps(el.dataset.prop, el.value); return; }
  });

  $("body").addEventListener("input", (e) => {
    const el = e.target;
    syncInputs();
    if (el.id === "brush-size") { state.brushSize = Number(el.value); return; }
    if (el.id === "color-hex") {
      if (/^#[0-9a-f]{6}$/i.test(el.value)) {
        state.prefs.color = el.value;
        const pick = $("color-pick");
        if (pick) pick.value = el.value;
      }
      return;
    }
    if (el.id === "color-pick") {
      state.prefs.color = el.value;
      const hex = $("color-hex");
      if (hex) hex.value = el.value;
      return;
    }
  });
}

function bindKeys() {
  window.addEventListener("keydown", (e) => {
    if (state.dialog && e.key === "Escape") { closeDialog(); return; }
    const tag = (e.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select") return;
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
    if (mod && e.key.toLowerCase() === "d") {
      e.preventDefault();
      const l = selectedLayer();
      if (l && l.kind !== "background") commit([...state.project.layers, { ...l, id: uid("dup"), name: l.name + " copy" }], "Layer duplicated");
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      const id = state.selectedId;
      if (id && id !== "background") { commit(state.project.layers.filter((l) => l.id !== id), "Layer removed"); state.selectedId = null; render(); }
      return;
    }
    if (e.key === "Escape") { state.selectedId = null; state.tool = "select"; render(); return; }
    if (e.key === "+" || e.key === "=") { state.zoom = clamp(state.zoom + .25, .2, 6); render(); return; }
    if (e.key === "-") { state.zoom = clamp(state.zoom - .25, .2, 6); render(); return; }
    const map = { v: "select", g: "grab-object", b: "box-grab", r: "brush-grab", t: "grab-text", e: "erase", n: "add-text", s: "shape", h: "hotspot" };
    const tool = map[e.key.toLowerCase()];
    if (tool && state.project) { state.tool = tool; render(); }
  });
}

function applyPayload(payload) {
  if (!payload || typeof payload !== "object") return;
  state.log.unshift({ at: now(), text: "Chat payload: " + JSON.stringify(payload).slice(0, 180) });
  if (payload.note) log(String(payload.note).slice(0, 300));
  const action = String(payload.action || "open");
  if (action === "assistant" && payload.prompt) void askAssistant(String(payload.prompt));
  else if (action === "extract") void extractAll();
  else if (action === "grab_text") void grabText();
  else if (action === "upload") toast("Use the upload button to choose an image.");
  render();
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function hydrate() {
  if (!anna) return;
  try {
    const res = await anna.storage.get({ key: STORE_KEY, scope: SCOPE });
    const saved = res?.value ?? res;
    if (saved && saved.project) {
      state.project = saved.project;
      state.prefs = { ...state.prefs, ...(saved.prefs || {}) };
      state.chat = Array.isArray(saved.chat) ? saved.chat : [];
      state.log = Array.isArray(saved.log) ? saved.log : [];
      state.hotspots = Array.isArray(saved.hotspots) ? saved.hotspots : [];
      state.shapeType = saved.shapeType || state.shapeType;
      state.brushSize = saved.brushSize || state.brushSize;
      state.saveStatus = "Restored from Anna app storage";
    }
  } catch (e) {
    state.saveStatus = "No saved project yet";
  }
}

async function boot() {
  const root = $("app");
  root.innerHTML = `
    <header class="top">
      <div class="brand"><span class="mark">✦</span> Ai Magic Grab <small>Anna AI</small></div>
      <div class="top-actions">
        <button id="btn-title" data-action="title" title="About">ⓘ</button>
        <button id="btn-help" data-action="help" title="Shortcuts">?</button>
      </div>
    </header>
    <div id="body"></div>
    <footer class="status"><span id="status-dot" class="dot"></span><span id="status">Connecting…</span><span id="quota"></span></footer>
    <div id="toast" class="toast" hidden></div>
    <input id="hidden-file" type="file" accept="image/*" hidden>
    <input id="hidden-archive" type="file" accept=".json,.amgw.json,application/json" hidden>`;
  bindBody();
  bindKeys();

  $("hidden-file").addEventListener("change", (e) => { void loadFiles(e.target.files); e.target.value = ""; });
  $("hidden-archive").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    if (f) openArchive(await f.text());
    e.target.value = "";
  });

  try {
    anna = await AnnaAppRuntime.connect();
    document.documentElement.dataset.theme = anna.theme || "light";
    anna.onThemeChange?.(({ theme }) => { document.documentElement.dataset.theme = theme; });
    anna.onLocaleChange?.(({ lang }) => { document.documentElement.lang = lang || "en"; });
    anna.on("entry_payload", applyPayload);
    anna.on("runtime_state_synced", hydrate);
    await hydrate();
    if (anna.entryPayload) applyPayload(anna.entryPayload);
    status("Ready — Anna AI connected");
    log("Connected to Anna AI");
  } catch (e) {
    status("Anna host unavailable — session only");
    state.saveStatus = "Session only — no Anna host";
    toast("Anna host unavailable: " + msg(e));
  }
  render();
}

void boot();
