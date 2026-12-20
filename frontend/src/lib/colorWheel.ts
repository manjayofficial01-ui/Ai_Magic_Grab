/**
 * Color science for the Color Wheel plugin.
 *
 * Ported from the ColorWheel project (Chrome extension + anna.partners app):
 *   - app.js       — HSL/CMYK conversions, WCAG contrast, CVD simulation,
 *                    harmony geometry, Tailwind-style shade scale
 *   - color-core.js — OKLab/OKLCH, Display P3, perceptual CSS-name matching
 *
 * Kept dependency-free so it can be unit-tested and used by both the wheel
 * canvas and the palette/export panels.
 */

export type HarmonyMode =
  | "golden"
  | "analogous"
  | "monochromatic"
  | "triad"
  | "complementary"
  | "split"
  | "square"
  | "tetradic"
  | "compound"
  | "shades"
  | "custom";

export type CvdMode = "none" | "protanopia" | "deuteranopia" | "tritanopia";
export type ExportFormat = "css" | "modern" | "scss" | "tailwind" | "json";

/**
 * The golden angle, 360°/φ² ≈ 137.5078°. Advancing a hue by this step gives a
 * low-discrepancy sequence: any prefix of it spreads around the wheel without
 * needing to know how many colours will be taken. HSL hue is the space the
 * other harmonies in this plugin step in, so it is used here too; lightness
 * and chroma are untouched, so contrast still has to be checked per swatch.
 */
export const GOLDEN_ANGLE_DEG = 360 / (((1 + Math.sqrt(5)) / 2) ** 2);

export const HARMONY_MODES: { id: HarmonyMode; label: string; hint: string }[] = [
  { id: "golden", label: "Golden angle", hint: "0° · 137.5° · 275° · 52.5° · 190°" },
  { id: "analogous", label: "Analogous", hint: "Base ±30°" },
  { id: "monochromatic", label: "Monochromatic", hint: "Shade · base · tint" },
  { id: "triad", label: "Triad", hint: "0° · 120° · 240°" },
  { id: "complementary", label: "Complementary", hint: "0° · 180°" },
  { id: "split", label: "Split complement", hint: "0° · 150° · 210°" },
  { id: "square", label: "Square", hint: "0° · 90° · 180° · 270°" },
  { id: "tetradic", label: "Tetradic", hint: "0° · 60° · 180° · 240°" },
  { id: "compound", label: "Compound", hint: "0° · 30° · 180° · 210°" },
  { id: "shades", label: "Shades", hint: "5-step lightness" },
  { id: "custom", label: "Custom angle", hint: "Repeats at your angle" },
];

export const CVD_MODES: { id: CvdMode; label: string }[] = [
  { id: "none", label: "Normal vision" },
  { id: "protanopia", label: "Protanopia" },
  { id: "deuteranopia", label: "Deuteranopia" },
  { id: "tritanopia", label: "Tritanopia" },
];

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const clean = (value: number, digits = 4) => {
  const result = Number(value.toFixed(digits));
  return Object.is(result, -0) ? 0 : result;
};

export function isValidHex(value: string): boolean {
  return /^#[0-9a-f]{6}$/i.test(value);
}

export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: parseInt(hex.slice(1, 3), 16),
    g: parseInt(hex.slice(3, 5), 16),
    b: parseInt(hex.slice(5, 7), 16),
  };
}

export function rgbToHex(r: number, g: number, b: number): string {
  const channel = (value: number) =>
    Math.round(clamp(value, 0, 255)).toString(16).padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

export function hexToHsl(hex: string): { h: number; s: number; l: number } {
  let { r, g, b } = hexToRgb(hex);
  r /= 255;
  g /= 255;
  b /= 255;
  const cmin = Math.min(r, g, b);
  const cmax = Math.max(r, g, b);
  const d = cmax - cmin;
  let h = 0;
  let s = 0;
  const l = (cmax + cmin) / 2;
  if (d !== 0) {
    if (cmax === r) h = ((g - b) / d) % 6;
    else if (cmax === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = Math.round(h * 60);
    if (h < 0) h += 360;
    s = d / (1 - Math.abs(2 * l - 1));
  }
  return { h, s: +(s * 100).toFixed(1), l: +(l * 100).toFixed(1) };
}

export function hslToHex(h: number, s: number, l: number): string {
  s /= 100;
  l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  let r = 0;
  let g = 0;
  let b = 0;
  if (h < 60) { r = c; g = x; }
  else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; }
  else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; }
  else { r = c; b = x; }
  const toHex = (value: number) => Math.round((value + m) * 255).toString(16).padStart(2, "0");
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

export function rgbToCmyk(r: number, g: number, b: number) {
  r /= 255;
  g /= 255;
  b /= 255;
  const k = 1 - Math.max(r, g, b);
  if (k === 1) return { c: 0, m: 0, y: 0, k: 100 };
  return {
    c: Math.round(((1 - r - k) / (1 - k)) * 100),
    m: Math.round(((1 - g - k) / (1 - k)) * 100),
    y: Math.round(((1 - b - k) / (1 - k)) * 100),
    k: Math.round(k * 100),
  };
}

function srgbToLinear(value: number): number {
  const c = value / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(value: number): number {
  return 255 * (value <= 0.0031308 ? value * 12.92 : 1.055 * Math.pow(value, 1 / 2.4) - 0.055);
}

export function luminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  return 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
}

export function contrastRatio(hex1: string, hex2: string): number {
  const l1 = luminance(hex1);
  const l2 = luminance(hex2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

export function wcagBadge(hex: string): { grade: string; ratio: string; on: string } {
  const onWhite = contrastRatio(hex, "#ffffff");
  const onBlack = contrastRatio(hex, "#000000");
  const best = onWhite >= onBlack ? { on: "white", ratio: onWhite } : { on: "black", ratio: onBlack };
  let grade = "FAIL";
  if (best.ratio >= 7) grade = "AAA";
  else if (best.ratio >= 4.5) grade = "AA";
  else if (best.ratio >= 3) grade = "AA18";
  return { grade, ratio: best.ratio.toFixed(1), on: best.on };
}

export function bestTextColor(hex: string): string {
  return contrastRatio(hex, "#ffffff") >= contrastRatio(hex, "#000000") ? "#ffffff" : "#000000";
}

// Machado et al. 2009, severity 1.0, linear RGB — same matrices as the source app.
const CVD_MATRICES: Record<Exclude<CvdMode, "none">, number[]> = {
  protanopia: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deuteranopia: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  tritanopia: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};

export function simulateCvd(hex: string, type: CvdMode): string {
  if (type === "none") return hex;
  const matrix = CVD_MATRICES[type];
  const { r, g, b } = hexToRgb(hex);
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  return rgbToHex(
    linearToSrgb(clamp(matrix[0] * lr + matrix[1] * lg + matrix[2] * lb, 0, 1)),
    linearToSrgb(clamp(matrix[3] * lr + matrix[4] * lg + matrix[5] * lb, 0, 1)),
    linearToSrgb(clamp(matrix[6] * lr + matrix[7] * lg + matrix[8] * lb, 0, 1))
  );
}

const addHue = (hue: number, delta: number) => (hue + delta + 360) % 360;

export function harmonies(hex: string, mode: HarmonyMode, customAngle = 30): string[] {
  const { h, s, l } = hexToHsl(hex);
  switch (mode) {
    case "golden":
      return [0, 1, 2, 3, 4].map((step) => hslToHex(addHue(h, GOLDEN_ANGLE_DEG * step), s, l));
    case "analogous":
      return [hslToHex(addHue(h, -30), s, l), hex, hslToHex(addHue(h, 30), s, l)];
    case "monochromatic":
      return [hslToHex(h, s, clamp(l - 24, 5, 95)), hex, hslToHex(h, s, clamp(l + 24, 5, 95))];
    case "triad":
      return [hex, hslToHex(addHue(h, 120), s, l), hslToHex(addHue(h, 240), s, l)];
    case "complementary":
      return [hex, hslToHex(addHue(h, 180), s, l)];
    case "split":
      return [hex, hslToHex(addHue(h, 150), s, l), hslToHex(addHue(h, 210), s, l)];
    case "square":
      return [hex, hslToHex(addHue(h, 90), s, l), hslToHex(addHue(h, 180), s, l), hslToHex(addHue(h, 270), s, l)];
    case "tetradic":
      return [hex, hslToHex(addHue(h, 60), s, l), hslToHex(addHue(h, 180), s, l), hslToHex(addHue(h, 240), s, l)];
    case "compound":
      return [hex, hslToHex(addHue(h, 30), s, l), hslToHex(addHue(h, 180), s, l), hslToHex(addHue(h, 210), s, l)];
    case "shades":
      return [15, 32, 50, 68, 85].map((lightness) => hslToHex(h, s, lightness));
    case "custom": {
      const angle = customAngle || 30;
      return [0, 1, 2, 3, 4].map((step) => hslToHex(addHue(h, angle * step), s, l));
    }
  }
}

const SCALE_STEPS = [
  { name: "50", l: 97 }, { name: "100", l: 93 }, { name: "200", l: 86 },
  { name: "300", l: 77 }, { name: "400", l: 66 }, { name: "500", l: 56 },
  { name: "600", l: 47 }, { name: "700", l: 39 }, { name: "800", l: 31 },
  { name: "900", l: 23 }, { name: "950", l: 15 },
];

export function shadeScale(hex: string): { name: string; hex: string }[] {
  const { h, s } = hexToHsl(hex);
  return SCALE_STEPS.map((step) => ({ name: step.name, hex: hslToHex(h, clamp(s, 0, 100), step.l) }));
}

// ── OKLab / OKLCH / Display P3 (from color-core.js) ──────────────────────────

function encodedToLinear(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  return abs <= 0.04045 ? value / 12.92 : sign * Math.pow((abs + 0.055) / 1.055, 2.4);
}

function linearToEncoded(value: number): number {
  const sign = value < 0 ? -1 : 1;
  const abs = Math.abs(value);
  return abs > 0.0031308 ? sign * (1.055 * Math.pow(abs, 1 / 2.4) - 0.055) : 12.92 * value;
}

function multiplyMatrix(matrix: number[][], vector: number[]): number[] {
  return matrix.map((row) => row[0] * vector[0] + row[1] * vector[1] + row[2] * vector[2]);
}

const LIN_SRGB_TO_LIN_P3 = [
  [0.8224621517574243, 0.1775378482427462, 0],
  [0.0331941988943055, 0.9668058011056946, 0],
  [0.0170826300745104, 0.0723974406711682, 0.9105199301182766],
];
const LIN_SRGB_TO_XYZ = [
  [0.4123907992659595, 0.35758433938387796, 0.1804807884018343],
  [0.21263900587151036, 0.7151686787677559, 0.07219231536073371],
  [0.01933081871559185, 0.11919477979462599, 0.9505321522496606],
];
const XYZ_TO_LMS = [
  [0.819022437996703, 0.3619062600528904, -0.1288737815209879],
  [0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
  [0.0481771893596242, 0.2642395317527308, 0.6335478284694309],
];
const LMS_TO_OKLAB = [
  [0.210454268309314, 0.7936177747023054, -0.0040720430116193],
  [1.9779985324311684, -2.42859224204858, 0.450593709617411],
  [0.0259040424655478, 0.7827717124575296, -0.8086757549230774],
];

function rgbToDisplayP3(r: number, g: number, b: number): number[] {
  const linear = [r, g, b].map((channel) => encodedToLinear(channel / 255));
  return multiplyMatrix(LIN_SRGB_TO_LIN_P3, linear).map((channel) =>
    clean(clamp(linearToEncoded(channel), 0, 1), 4)
  );
}

function rgbToOklab(r: number, g: number, b: number): number[] {
  const linear = [r, g, b].map((channel) => encodedToLinear(channel / 255));
  const lms = multiplyMatrix(XYZ_TO_LMS, multiplyMatrix(LIN_SRGB_TO_XYZ, linear));
  return multiplyMatrix(LMS_TO_OKLAB, lms.map((value) => Math.cbrt(value)));
}

export function formatDisplayP3(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  return `color(display-p3 ${rgbToDisplayP3(r, g, b).join(" ")})`;
}

export function formatOklch(hex: string): string {
  const { r, g, b } = hexToRgb(hex);
  const lab = rgbToOklab(r, g, b);
  const chroma = Math.hypot(lab[1], lab[2]);
  let hue = (Math.atan2(lab[2], lab[1]) * 180) / Math.PI;
  if (hue < 0) hue += 360;
  if (chroma < 0.0001) hue = 0;
  return `oklch(${clean(lab[0] * 100, 3)}% ${clean(chroma, 4)} ${clean(hue, 2)})`;
}

const CSS_COLOR_NAMES: Record<string, string> = {
  aliceblue: "#f0f8ff", antiquewhite: "#faebd7", aqua: "#00ffff", aquamarine: "#7fffd4",
  azure: "#f0ffff", beige: "#f5f5dc", bisque: "#ffe4c4", black: "#000000",
  blanchedalmond: "#ffebcd", blue: "#0000ff", blueviolet: "#8a2be2", brown: "#a52a2a",
  burlywood: "#deb887", cadetblue: "#5f9ea0", chartreuse: "#7fff00", chocolate: "#d2691e",
  coral: "#ff7f50", cornflowerblue: "#6495ed", cornsilk: "#fff8dc", crimson: "#dc143c",
  cyan: "#00ffff", darkblue: "#00008b", darkcyan: "#008b8b", darkgoldenrod: "#b8860b",
  darkgray: "#a9a9a9", darkgreen: "#006400", darkgrey: "#a9a9a9", darkkhaki: "#bdb76b",
  darkmagenta: "#8b008b", darkolivegreen: "#556b2f", darkorange: "#ff8c00", darkorchid: "#9932cc",
  darkred: "#8b0000", darksalmon: "#e9967a", darkseagreen: "#8fbc8f", darkslateblue: "#483d8b",
  darkslategray: "#2f4f4f", darkslategrey: "#2f4f4f", darkturquoise: "#00ced1", darkviolet: "#9400d3",
  deeppink: "#ff1493", deepskyblue: "#00bfff", dimgray: "#696969", dimgrey: "#696969",
  dodgerblue: "#1e90ff", firebrick: "#b22222", floralwhite: "#fffaf0", forestgreen: "#228b22",
  fuchsia: "#ff00ff", gainsboro: "#dcdcdc", ghostwhite: "#f8f8ff", gold: "#ffd700",
  goldenrod: "#daa520", gray: "#808080", green: "#008000", greenyellow: "#adff2f",
  grey: "#808080", honeydew: "#f0fff0", hotpink: "#ff69b4", indianred: "#cd5c5c",
  indigo: "#4b0082", ivory: "#fffff0", khaki: "#f0e68c", lavender: "#e6e6fa",
  lavenderblush: "#fff0f5", lawngreen: "#7cfc00", lemonchiffon: "#fffacd", lightblue: "#add8e6",
  lightcoral: "#f08080", lightcyan: "#e0ffff", lightgoldenrodyellow: "#fafad2", lightgray: "#d3d3d3",
  lightgreen: "#90ee90", lightgrey: "#d3d3d3", lightpink: "#ffb6c1", lightsalmon: "#ffa07a",
  lightseagreen: "#20b2aa", lightskyblue: "#87cefa", lightslategray: "#778899", lightslategrey: "#778899",
  lightsteelblue: "#b0c4de", lightyellow: "#ffffe0", lime: "#00ff00", limegreen: "#32cd32",
  linen: "#faf0e6", magenta: "#ff00ff", maroon: "#800000", mediumaquamarine: "#66cdaa",
  mediumblue: "#0000cd", mediumorchid: "#ba55d3", mediumpurple: "#9370db", mediumseagreen: "#3cb371",
  mediumslateblue: "#7b68ee", mediumspringgreen: "#00fa9a", mediumturquoise: "#48d1cc",
  mediumvioletred: "#c71585", midnightblue: "#191970", mintcream: "#f5fffa", mistyrose: "#ffe4e1",
  moccasin: "#ffe4b5", navajowhite: "#ffdead", navy: "#000080", oldlace: "#fdf5e6",
  olive: "#808000", olivedrab: "#6b8e23", orange: "#ffa500", orangered: "#ff4500",
  orchid: "#da70d6", palegoldenrod: "#eee8aa", palegreen: "#98fb98", paleturquoise: "#afeeee",
  palevioletred: "#db7093", papayawhip: "#ffefd5", peachpuff: "#ffdab9", peru: "#cd853f",
  pink: "#ffc0cb", plum: "#dda0dd", powderblue: "#b0e0e6", purple: "#800080",
  rebeccapurple: "#663399", red: "#ff0000", rosybrown: "#bc8f8f", royalblue: "#4169e1",
  saddlebrown: "#8b4513", salmon: "#fa8072", sandybrown: "#f4a460", seagreen: "#2e8b57",
  seashell: "#fff5ee", sienna: "#a0522d", silver: "#c0c0c0", skyblue: "#87ceeb",
  slateblue: "#6a5acd", slategray: "#708090", slategrey: "#708090", snow: "#fffafa",
  springgreen: "#00ff7f", steelblue: "#4682b4", tan: "#d2b48c", teal: "#008080",
  thistle: "#d8bfd8", tomato: "#ff6347", turquoise: "#40e0d0", violet: "#ee82ee",
  wheat: "#f5deb3", white: "#ffffff", whitesmoke: "#f5f5f5", yellow: "#ffff00",
  yellowgreen: "#9acd32",
};

const COLOR_NAME_ENTRIES = Object.entries(CSS_COLOR_NAMES).map(([name, hex]) => {
  const { r, g, b } = hexToRgb(hex);
  return { name, hex, lab: rgbToOklab(r, g, b) };
});

export function nearestColorName(hex: string): { name: string; hex: string; exact: boolean } {
  const { r, g, b } = hexToRgb(hex);
  const target = rgbToOklab(r, g, b);
  let best = COLOR_NAME_ENTRIES[0];
  let bestDistance = Infinity;
  for (const entry of COLOR_NAME_ENTRIES) {
    const distance =
      (entry.lab[0] - target[0]) ** 2 +
      (entry.lab[1] - target[1]) ** 2 +
      (entry.lab[2] - target[2]) ** 2;
    if (distance < bestDistance) {
      best = entry;
      bestDistance = distance;
    }
  }
  return {
    name: best.name,
    hex: best.hex,
    exact: best.hex.toLowerCase() === hex.toLowerCase(),
  };
}

export function formatStrings(hex: string): { label: string; value: string }[] {
  const { r, g, b } = hexToRgb(hex);
  const { h, s, l } = hexToHsl(hex);
  const cmyk = rgbToCmyk(r, g, b);
  const name = nearestColorName(hex);
  return [
    { label: "HEX", value: hex.toUpperCase() },
    { label: "RGB", value: `rgb(${r}, ${g}, ${b})` },
    { label: "HSL", value: `hsl(${h}, ${s}%, ${l}%)` },
    { label: "OKLCH", value: formatOklch(hex) },
    { label: "P3", value: formatDisplayP3(hex) },
    { label: "CMYK", value: `cmyk(${cmyk.c}%, ${cmyk.m}%, ${cmyk.y}%, ${cmyk.k}%)` },
    { label: "NAME", value: name.exact ? name.name : `~${name.name}` },
  ];
}

export function exportPalette(
  format: ExportFormat,
  hex: string,
  mode: HarmonyMode,
  customAngle: number
): string {
  const palette = harmonies(hex, mode, customAngle).map((color) => color.toLowerCase());
  if (format === "css") {
    return `:root {\n${palette.map((color, i) => `  --color-${i + 1}: ${color};`).join("\n")}\n}`;
  }
  if (format === "modern") {
    return (
      `:root {\n${palette.map((color, i) => `  --color-${i + 1}: ${color};`).join("\n")}\n}\n` +
      `@supports (color: oklch(50% 0 0)) {\n  :root {\n` +
      `${palette
        .map((color, i) => `    --color-${i + 1}: ${formatOklch(color)};\n    --color-${i + 1}-p3: ${formatDisplayP3(color)};`)
        .join("\n")}\n  }\n}`
    );
  }
  if (format === "scss") {
    return palette.map((color, i) => `$color-${i + 1}: ${color};`).join("\n");
  }
  if (format === "tailwind") {
    return `@theme {\n${palette.map((color, i) => `  --color-brand-${(i + 1) * 100}: ${color};`).join("\n")}\n}`;
  }
  const payload = {
    name: `${mode} palette`,
    base: { hex, name: nearestColorName(hex).name },
    colors: Object.fromEntries(
      palette.map((color, i) => [
        `color-${i + 1}`,
        {
          value: color,
          type: "color",
          name: nearestColorName(color).name,
          oklch: formatOklch(color),
          displayP3: formatDisplayP3(color),
        },
      ])
    ),
  };
  return JSON.stringify(payload, null, 2);
}

export interface SavedPalette {
  id: string;
  name: string;
  base: string;
  colors: string[];
  mode: HarmonyMode;
  createdAt: number;
}
