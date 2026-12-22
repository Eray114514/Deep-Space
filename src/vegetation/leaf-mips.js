// Mip levels for the sprig pictures (tools/bake-leaf-sprigs.mjs).
//
// Each level keeps the share of a picture that passes the alpha test, and most
// of the contrast between its leaves. Plain averages do neither: a spray that
// is half gaps averages to one grey, and past a few dozen metres its card
// turns into a solid leaf-green square.
import { LEAF_CELL, LEAF_SPRIGS } from './leaf-catalog.js';

const linear = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; linear[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const srgb = new Uint8Array(4097);
for (let i = 0; i <= 4096; i++) { const c = i / 4096; srgb[i] = Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); }

// The cut the tree material makes at the distance a level is seen from.
const CUT = [0.4, 0.4, 0.4, 0.4, 0.4, 0.38, 0.33].map((v) => v * 255);

// How much of the full picture's contrast a level still shows.
const CONTRAST = [1, 0.96, 0.92, 0.86, 0.8, 0.7, 0.6];

function halve(from, n) {
  const m = n >> 1, out = new Uint8Array(m * m * 4), cover = new Float32Array(m * m);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let k = 0; k < 4; k++) {
      const at = (y * 2 + (k >> 1)) * n + x * 2 + (k & 1), w = from.cover[at] + 1e-3, i = at * 4;
      r += linear[from.data[i]] * w; g += linear[from.data[i + 1]] * w; b += linear[from.data[i + 2]] * w; a += w;
    }
    const o = (y * m + x) * 4, inv = 4096 / a;
    out[o] = srgb[Math.round(r * inv)]; out[o + 1] = srgb[Math.round(g * inv)]; out[o + 2] = srgb[Math.round(b * inv)];
    cover[y * m + x] = a / 4;
  }
  return { data: out, cover };
}

// Mean and spread of the brightness of what is covered.
function brightness({ data, cover }) {
  let sum = 0, square = 0, count = 0;
  for (let k = 0; k < cover.length; k++) {
    if (cover[k] < 100) continue;
    const i = k * 4, v = 0.2126 * linear[data[i]] + 0.7152 * linear[data[i + 1]] + 0.0722 * linear[data[i + 2]];
    sum += v; square += v * v; count++;
  }
  const mean = sum / Math.max(1, count);
  return { mean, spread: Math.sqrt(Math.max(0, square / Math.max(1, count) - mean * mean)) };
}

// Pull a level's brightness away from its mean until it is spread as wide as
// `wanted`; hue and mean stay.
function keepContrast(level, wanted) {
  const { mean, spread } = brightness(level), gain = Math.min(1.8, wanted / Math.max(1e-4, spread)) - 1, { data } = level;
  if (gain <= 0) return;
  for (let i = 0; i < data.length; i += 4) {
    const r = linear[data[i]], g = linear[data[i + 1]], b = linear[data[i + 2]], v = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const k = 4096 * Math.max(0.25, 1 + gain * (1 - mean / Math.max(1e-4, v)));
    data[i] = srgb[Math.min(4096, Math.round(r * k))]; data[i + 1] = srgb[Math.min(4096, Math.round(g * k))]; data[i + 2] = srgb[Math.min(4096, Math.round(b * k))];
  }
}

// Scale a level's cover until as much of it passes as did at full size.
// The test sees filtered samples, so count those.
function keepShare(level, n, share, cut) {
  const { cover, data } = level, histogram = new Uint32Array(256);
  for (let y = 0; y + 1 < n; y++) for (let x = 0; x + 1 < n; x++) {
    const k = y * n + x, a = cover[k], b = cover[k + 1], c = cover[k + n], d = cover[k + n + 1];
    histogram[(9 * a + 3 * b + 3 * c + d) >> 4]++; histogram[(3 * a + 9 * b + c + 3 * d) >> 4]++;
    histogram[(3 * a + b + 9 * c + 3 * d) >> 4]++; histogram[(a + 3 * b + 3 * c + 9 * d) >> 4]++;
  }
  const target = share * 4 * (n - 1) ** 2;
  let at = 255, above = 0;
  while (at > 1 && above + histogram[at] < target) above += histogram[at--];
  const gain = cut / Math.max(24, at);
  for (let k = 0; k < n * n; k++) data[k * 4 + 3] = Math.min(255, Math.round(cover[k] * gain));
}

// Leaves lie over each other, and what lies under is darker: the sheet's
// occlusion goes into the colour, which keeps its mean brightness.
function shadeLeaves({ data, cover }, occlusion) {
  const shade = (k) => 0.42 + 0.58 * occlusion(k) / 255;
  let open = 0, shaded = 0;
  for (let k = 0; k < cover.length; k++) {
    if (cover[k] <= CUT[0]) continue;
    const v = linear[data[k * 4 + 1]];
    open += v; shaded += v * shade(k);
  }
  const gain = 4096 * open / Math.max(1e-3, shaded);
  for (let k = 0; k < cover.length; k++) {
    if (!cover[k]) continue;
    const s = shade(k) * gain;
    for (let i = k * 4; i < k * 4 + 3; i++) data[i] = srgb[Math.min(4096, Math.round(linear[data[i]] * s))];
  }
}

// One picture of a decoded sheet: its colour with cover at every level, and
// for a sprig the close-up map.
export function leafPicture(sheet, width, column, levels) {
  const n = LEAF_CELL, texel = (row, x, y) => ((row * n + y) * width + column * n + x) * 4;
  const data = new Uint8Array(n * n * 4), cover = new Float32Array(n * n);
  let share = 0;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const s = texel(0, x, y), k = y * n + x, a = sheet[texel(1, x, y)];
    data[k * 4] = sheet[s]; data[k * 4 + 1] = sheet[s + 1]; data[k * 4 + 2] = sheet[s + 2]; data[k * 4 + 3] = a;
    cover[k] = a;
    if (a > CUT[0]) share++;
  }
  share /= n * n;
  shadeLeaves({ data, cover }, (k) => sheet[texel(3, k % n, Math.floor(k / n))]);
  const mips = [{ data, cover }], { spread } = brightness(mips[0]);
  for (let level = 1; level < levels; level++) {
    mips.push(halve(mips[level - 1], n >> (level - 1)));
    keepContrast(mips[level], spread * CONTRAST[Math.min(level, CONTRAST.length - 1)]);
    keepShare(mips[level], n >> level, share, CUT[Math.min(level, CUT.length - 1)]);
  }
  const made = { levels: mips.map((mip) => mip.data), detail: null };
  if (column >= LEAF_SPRIGS) return made;
  // Slopes and transmission at half the size, weighted by cover: empty texels
  // then add nothing however far the map is filtered.
  const m = n >> 1, detail = made.detail = new Uint8Array(m * m * 4);
  for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let k = 0; k < 4; k++) {
      const px = x * 2 + (k & 1), py = y * 2 + (k >> 1), s = texel(2, px, py), w = cover[py * n + px] / 255;
      r += sheet[s] * w; g += sheet[s + 1] * w; b += sheet[s + 2] * w; a += w;
    }
    const o = (y * m + x) * 4;
    detail[o] = r / 4; detail[o + 1] = g / 4; detail[o + 2] = b / 4; detail[o + 3] = a * 63.75;
  }
  return made;
}
