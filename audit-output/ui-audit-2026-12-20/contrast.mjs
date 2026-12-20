// OKLCH -> sRGB and WCAG 2.2 contrast (exact, no rounding up)
function oklchToSrgb(L, C, H) {
  const h = (H * Math.PI) / 180;
  const a = C * Math.cos(h), b = C * Math.sin(h);
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.2914855480 * b;
  const l = l_ ** 3, m = m_ ** 3, s = s_ ** 3;
  let r = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  let g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  let bl = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;
  const enc = (x) => { x = Math.min(1, Math.max(0, x)); return x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055; };
  return [enc(r), enc(g), enc(bl)].map((v) => Math.round(v * 255));
}
const lin = (c) => { const s = c / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const lum = ([r, g, b]) => 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
const ratio = (a, b) => { const la = lum(a), lb = lum(b); const hi = Math.max(la, lb), lo = Math.min(la, lb); return (hi + 0.05) / (lo + 0.05); };
const hex = (c) => "#" + c.map((v) => v.toString(16).padStart(2, "0")).join("");
const mix = (fg, bg, alpha) => fg.map((v, i) => Math.round(v * alpha + bg[i] * (1 - alpha)));

const T = {
  "neutral-50": [0.992, 0.004, 250], "neutral-100": [0.97, 0.006, 250], "neutral-200": [0.91, 0.008, 250],
  "neutral-300": [0.84, 0.01, 250], "neutral-400": [0.72, 0.011, 250], "neutral-500": [0.62, 0.012, 250],
  "neutral-700": [0.45, 0.012, 250], "neutral-900": [0.22, 0.01, 250], "neutral-950": [0.15, 0.008, 250],
  "primary-400": [0.70, 0.13, 250], "primary-600": [0.55, 0.15, 250], "primary-700": [0.48, 0.15, 250],
  "success": [0.52, 0.12, 150], "warning": [0.55, 0.11, 75], "danger": [0.52, 0.17, 25],
  "white": [1, 0, 0],
};
const S = {}; for (const [k, v] of Object.entries(T)) { S[k] = k === "white" ? [255, 255, 255] : oklchToSrgb(...v); }
const bg = { canvas: S["neutral-100"], panel: S["neutral-50"], elevated: S["neutral-100"], input: S["neutral-50"] };
const pairs = [
  ["text-primary on canvas", S["neutral-950"], bg.canvas, 4.5],
  ["text-primary on panel", S["neutral-950"], bg.panel, 4.5],
  ["text-secondary (700) on canvas", S["neutral-700"], bg.canvas, 4.5],
  ["text-secondary (700) on panel", S["neutral-700"], bg.panel, 4.5],
  ["text-muted (700) on panel", S["neutral-700"], bg.panel, 4.5],
  ["text-muted (700) on elevated", S["neutral-700"], bg.elevated, 4.5],
  ["white on accent (950)", S["white"], S["neutral-950"], 4.5],
  ["accent-text primary-600 on panel", S["primary-600"], bg.panel, 4.5],
  ["accent-text primary-600 on canvas", S["primary-600"], bg.canvas, 4.5],
  ["focus ring primary-600 vs panel", S["primary-600"], bg.panel, 3.0],
  ["border-strong (500) vs panel", S["neutral-500"], bg.panel, 3.0],
  ["border-strong (500) vs canvas", S["neutral-500"], bg.canvas, 3.0],
  ["border-subtle (200) vs panel", S["neutral-200"], bg.panel, 1.0],
  ["neutral-400 (72%) vs panel", S["neutral-400"], bg.panel, 3.0],
  ["success icon vs panel", S["success"], bg.panel, 3.0],
  ["success text vs panel", S["success"], bg.panel, 4.5],
  ["warning icon vs panel", S["warning"], bg.panel, 3.0],
  ["danger icon vs panel", S["danger"], bg.panel, 3.0],
  ["danger text vs panel", S["danger"], bg.panel, 4.5],
  ["danger text vs canvas", S["danger"], bg.canvas, 4.5],
  ["primary-400 (accent-border) vs panel", S["primary-400"], bg.panel, 3.0],
  ["neutral-300 vs panel", S["neutral-300"], bg.panel, 3.0],
];
for (const [name, fg, back, min] of pairs) {
  const r = ratio(fg, back);
  console.log(`${r >= min ? "PASS" : "FAIL"} ${r.toFixed(2).padStart(5)}:1 (min ${min}) ${name}  ${hex(fg)} on ${hex(back)}`);
}
// alpha-composited cases
const panel = bg.panel;
const dangerBorder = mix(S["danger"], panel, 0.6);
const successBorder = mix(S["success"], panel, 0.6);
console.log("danger/60 border vs panel", ratio(dangerBorder, panel).toFixed(2), hex(dangerBorder));
console.log("success/60 border vs panel", ratio(successBorder, panel).toFixed(2), hex(successBorder));
const scrim = oklchToSrgb(0.25, 0.03, 250); console.log("scrim color", hex(scrim));
const sel = mix(oklchToSrgb(0.55, 0.15, 250), panel, 0.14); console.log("selection bg on panel", hex(sel), "text-primary on it", ratio(S["neutral-950"], sel).toFixed(2));
// key hexes for the report
console.log("--- hex map ---");
for (const k of ["neutral-50","neutral-100","neutral-200","neutral-500","neutral-700","neutral-950","primary-600","primary-400","success","warning","danger"]) console.log(k, hex(S[k]));
