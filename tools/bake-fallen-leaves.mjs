// Bakes the fallen leaves of the woodland floor (src/vegetation/forest-details.js)
// out of the scans the living ones were cut from:
//   node tools/bake-fallen-leaves.mjs assets-src/leaf
// Eight single leaves, stalk down, a cell each, in one picture with cover in its
// alpha. Colour is a pattern about white: every leaf on the ground brings its own.
import sharp from 'sharp';
import { mkdirSync } from 'node:fs';

const [source = 'assets-src/leaf'] = process.argv.slice(2);
const CELL = 256, COLUMNS = 4, PAD = 7, OUT = 'assets/surfaces/leaf/fallen.webp';
// scan, which of its leaves (row by row), how far gone it is (0 just fallen, 1 last year's)
const LEAVES = [
  ['LeafSet016', 0, 0.55], ['LeafSet016', 2, 0.9], ['LeafSet016', 3, 0.35], ['LeafSet016', 5, 0.7],
  ['LeafSet024', 7, 0.75], ['LeafSet014', 1, 0.5], ['LeafSet024', 3, 0.3], ['LeafSet022', 0, 0.8],
];

const hash = (x, y, s) => { const v = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return v - Math.floor(v); };
const noise = (x, y, s) => {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  return (hash(ix, iy, s) * (1 - u) + hash(ix + 1, iy, s) * u) * (1 - v) + (hash(ix, iy + 1, s) * (1 - u) + hash(ix + 1, iy + 1, s) * u) * v;
};
// octaves turned against each other, and bent by one another: no lattice is left to see
const cloud = (x, y, s) => {
  const bx = x + 1.3 * noise(x * 1.7 + 5, y * 1.7, s + 20), by = y + 1.3 * noise(x * 1.7, y * 1.7 + 9, s + 21);
  return 0.5 * noise(0.8 * bx - 0.6 * by, 0.6 * bx + 0.8 * by, s) + 0.28 * noise(1.1 * bx + 1.9 * by, 1.1 * by - 1.9 * bx, s + 1)
    + 0.14 * noise(4.3 * bx - 1.9 * by, 1.9 * bx + 4.3 * by, s + 2) + 0.08 * noise(9.1 * by, 9.1 * bx, s + 3);
};
// round flecks of mould, each its own size, one to a cell of a jittered grid at most
const flecks = (x, y, s) => {
  let near = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = Math.floor(x) + i, cy = Math.floor(y) + j, r = 0.34 * hash(cx, cy, s + 2) ** 2.4;
    const d = Math.hypot(cx + hash(cx, cy, s) - x, cy + hash(cx, cy, s + 1) - y) * (0.8 + 0.4 * noise(x * 5, y * 5, s + 4));
    near = Math.max(near, 1 - step(r * 0.55, r + 0.05, d));
  }
  return near;
};
const step = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// bounding boxes of the leaves of a scan, row by row
async function boxes(cover, width, height) {
  const n = 512, small = await sharp(cover, { raw: { width, height, channels: 1 } }).resize(n, n).greyscale().raw().toBuffer(), seen = new Uint8Array(n * n), found = [];
  for (let k = 0; k < n * n; k++) {
    if (seen[k] || small[k] < 128) continue;
    const box = { x0: n, x1: 0, y0: n, y1: 0, area: 0 }, stack = [k];
    seen[k] = 1;
    while (stack.length) {
      const at = stack.pop(), x = at % n, y = (at - x) / n;
      box.area++; box.x0 = Math.min(box.x0, x); box.x1 = Math.max(box.x1, x); box.y0 = Math.min(box.y0, y); box.y1 = Math.max(box.y1, y);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const i = x + dx, j = y + dy;
        if (i < 0 || j < 0 || i >= n || j >= n || seen[j * n + i] || small[j * n + i] < 128) continue;
        seen[j * n + i] = 1; stack.push(j * n + i);
      }
    }
    if (box.area > 700) found.push(box);
  }
  const tall = found.reduce((m, b) => Math.max(m, b.y1 - b.y0), 0);
  found.sort((a, b) => Math.round((a.y0 - b.y0) / (tall * 0.6)) || a.x0 - b.x0);
  return found.map((b) => {
    const left = Math.max(0, Math.floor((b.x0 - 1) * width / n)), top = Math.max(0, Math.floor((b.y0 - 1) * height / n));
    return { left, top, width: Math.min(width, Math.ceil((b.x1 + 2) * width / n)) - left, height: Math.min(height, Math.ceil((b.y1 + 2) * height / n)) - top };
  });
}

const rows = Math.ceil(LEAVES.length / COLUMNS), W = CELL * COLUMNS, H = CELL * rows, sheet = Buffer.alloc(W * H * 4), rects = [];
for (const [k, [name, index, gone]] of LEAVES.entries()) {
  const file = (what) => `${source}/${name}/${name}_2K-JPG_${what}.jpg`;
  const { width, height } = await sharp(file('Color')).metadata();
  const cover = await sharp(file('Opacity')).greyscale().raw().toBuffer(), all = await boxes(cover, width, height), box = all[index];
  if (!box) throw new Error(`${name} has ${all.length} leaves, not ${index + 1}`);
  const room = CELL - 2 * PAD, size = { width: Math.min(room, Math.round(room * box.width / box.height)), height: room };
  const grey = await sharp(file('Color')).extract(box).resize({ ...size, fit: 'fill' }).greyscale().raw().toBuffer();
  const mask = await sharp(cover, { raw: { width, height, channels: 1 } }).extract(box).resize({ ...size, fit: 'fill' }).greyscale().raw().toBuffer();
  // the relief of the veins: how the scan leans, lit from one side
  const lean = await sharp(file('NormalGL')).extract(box).resize({ ...size, fit: 'fill' }).removeAlpha().raw().toBuffer();
  let mean = 0, count = 0;
  for (let i = 0; i < grey.length; i++) if (mask[i] > 200) { mean += grey[i]; count++; }
  mean /= count;
  const x0 = (k % COLUMNS) * CELL + Math.round((CELL - size.width) / 2), y0 = Math.floor(k / COLUMNS) * CELL + PAD;
  // how deep inside its outline a place is, by a blurred cover: rot and curl start at the rim
  const inner = await sharp(mask, { raw: { width: size.width, height: size.height, channels: 1 } }).blur(9).greyscale().raw().toBuffer();
  const texel = (x, y) => {
    const cx = Math.min(size.width - 1, Math.max(0, x)), cy = Math.min(size.height - 1, Math.max(0, y)), i = cy * size.width + cx;
    const s = k * 13.7, u = x / CELL, v = y / CELL;
    const vein = Math.pow(grey[i] / mean, 1.5), side = 1 + 1.5 * (lean[i * 3] / 255 - 0.5) + 0.8 * (lean[i * 3 + 1] / 255 - 0.5);
    const rim = 1 - step(0.55, 0.98, inner[i] / 255);
    const rot = step(0.56 - 0.2 * gone, 0.72, cloud(u * 4.6, v * 4.6, s) + 0.2 * rim * gone), pale = step(0.5, 0.72, cloud(u * 3.3 + 7, v * 3.3, s + 5));
    const spots = flecks(u * 21, v * 21, s + 9) * step(0.36, 0.6, cloud(u * 5, v * 5, s + 11)) * gone;
    const k0 = vein * side * (0.94 + 0.12 * noise(u * 60, v * 60, s + 3));
    const dark = (1 - 0.66 * rot * (0.45 + 0.55 * gone)) * (1 - 0.62 * spots) * (1 + 0.34 * pale) * (1 - 0.22 * rim);
    return [k0 * dark * (1 - 0.05 * rot), k0 * dark * (1 - 0.13 * rot + 0.06 * pale), k0 * dark * (1 - 0.2 * rot + 0.10 * pale)];
  };
  let sum = 0;
  const lit = [];
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) { const c = texel(x, y); lit.push(c); if (mask[y * size.width + x] > 200) sum += 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; }
  const gain = 0.5 / (sum / count);   // mean of the pattern, linear; the shader's tint is over it
  const srgb = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)));
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    const px = x + (k % COLUMNS) * CELL - x0, py = y + Math.floor(k / COLUMNS) * CELL - y0, o = ((Math.floor(k / COLUMNS) * CELL + y) * W + (k % COLUMNS) * CELL + x) * 4;
    const c = lit[Math.min(size.height - 1, Math.max(0, py)) * size.width + Math.min(size.width - 1, Math.max(0, px))];
    for (let e = 0; e < 3; e++) sheet[o + e] = srgb(c[e] * gain);
    sheet[o + 3] = px >= 0 && py >= 0 && px < size.width && py < size.height ? mask[py * size.width + px] : 0;
  }
  rects.push([x0 / W, y0 / H, (x0 + size.width) / W, (y0 + size.height) / H].map((v) => +v.toFixed(4)));
}
mkdirSync('assets/surfaces/leaf', { recursive: true });
const { size } = await sharp(sheet, { raw: { width: W, height: H, channels: 4 } }).webp({ quality: 84, alphaQuality: 88, effort: 6, exact: true }).toFile(OUT);
console.log(OUT, W + 'x' + H, size, 'bytes');
console.log(`export const FALLEN = ${JSON.stringify(rects)};`);
