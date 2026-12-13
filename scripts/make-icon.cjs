// One-off icon generator: draws the LayerCraft mark and writes a 512px PNG.
// Uses only Node builtins (zlib) so it needs no image library.
const fs = require("fs");
const zlib = require("zlib");
const path = require("path");

const SIZE = 512;
const SS = 4; // supersample factor for smooth edges
const W = SIZE * SS;

const hex = (value) => [
  parseInt(value.slice(1, 3), 16),
  parseInt(value.slice(3, 5), 16),
  parseInt(value.slice(5, 7), 16),
];

const bg = hex("#1c1d22");
const layers = [hex("#5aa2ff"), hex("#3f8ce8"), hex("#0d66d0")];

function inRoundedRect(x, y, size, radius) {
  const r = radius;
  const cx = Math.min(Math.max(x, r), size - r);
  const cy = Math.min(Math.max(y, r), size - r);
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= r * r && x >= 0 && y >= 0 && x <= size && y <= size;
}

function inRhombus(x, y, cx, cy, hw, hh) {
  return Math.abs(x - cx) / hw + Math.abs(y - cy) / hh <= 1;
}

// Render at W x W, then box-filter down to SIZE for anti-aliasing.
const big = Buffer.alloc(W * W * 3, 0);
const center = W / 2;
const scale = W / 512;
const radius = 112 * scale;
const hw = 150 * scale;
const hh = 78 * scale;
const centers = [188, 256, 324].map((y) => y * scale);

for (let y = 0; y < W; y += 1) {
  for (let x = 0; x < W; x += 1) {
    const index = (y * W + x) * 3;
    let color = null;
    if (inRoundedRect(x, y, W, radius)) color = bg;
    for (let i = 0; i < layers.length; i += 1) {
      if (inRhombus(x, y, center, centers[i], hw, hh)) color = layers[i];
    }
    if (color) {
      big[index] = color[0];
      big[index + 1] = color[1];
      big[index + 2] = color[2];
    }
  }
}

const out = Buffer.alloc(SIZE * SIZE * 3, 0);
for (let y = 0; y < SIZE; y += 1) {
  for (let x = 0; x < SIZE; x += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let sy = 0; sy < SS; sy += 1) {
      for (let sx = 0; sx < SS; sx += 1) {
        const i = ((y * SS + sy) * W + (x * SS + sx)) * 3;
        r += big[i];
        g += big[i + 1];
        b += big[i + 2];
      }
    }
    const n = SS * SS;
    const o = (y * SIZE + x) * 3;
    out[o] = Math.round(r / n);
    out[o + 1] = Math.round(g / n);
    out[o + 2] = Math.round(b / n);
  }
}

// PNG: RGBA rows, filter byte 0.
const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1), 0);
for (let y = 0; y < SIZE; y += 1) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0;
  for (let x = 0; x < SIZE; x += 1) {
    const src = (y * SIZE + x) * 3;
    const dst = rowStart + 1 + x * 4;
    raw[dst] = out[src];
    raw[dst + 1] = out[src + 1];
    raw[dst + 2] = out[src + 2];
    raw[dst + 3] = 255;
  }
}

const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body) >>> 0, 0);
  return Buffer.concat([length, body, crc]);
};

let table = null;
function crc32(buffer) {
  if (!table) {
    table = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) {
      let c = n;
      for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      table[n] = c;
    }
  }
  let crc = -1;
  for (let i = 0; i < buffer.length; i += 1) crc = (crc >>> 8) ^ table[(crc ^ buffer[i]) & 0xff];
  return crc ^ -1;
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

for (const target of process.argv.slice(2)) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, png);
  console.log(`wrote ${target} (${png.length} bytes)`);
}
