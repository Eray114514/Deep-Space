// Foliage and impostor maps for the tree field, painted on the CPU into one
// RGBA atlas per planet, and the painted bark that stands in where the scanned
// bark (./bark-library.js) cannot be fetched. No image files: every texel is a
// function of a seed.
//
//   u 0–1/16               a strip of plain bark for the shrub's stems, tiling along v
//   u 1/8–1/2, 3×8 cells   whole-tree impostors for the horizon level: cells
//                          0–11 hold two side views each, 12–23 the view from overhead
//   u 1/2–1, 2×4 cells     foliage sprig cards, one to a species (the shrub's
//                          is the last of them); alpha-tested with RGB edge dilation
//
// Maps are near-white luminance patterns. Vertex colours carry the species'
// actual bark and canopy colours, so one atlas serves every tint.
//
// The bark structures (oak fissures, pine plates, birch lenticels, fir
// blisters) and the leaf outlines and vein pattern follow Solstice
// (https://github.com/SamG-Coder/solstice, crates/solstice-procgen/src/foliage/
// bark.rs and leaf.rs), MIT License, Copyright (c) Sam G; they are re-derived
// here as luminance maps for a vertex-tinted alpha-card renderer.

import * as THREE from 'three';
import { hash3 } from './procgen/noise.js';
import { makeRng } from '../rng.js';

export const ATLAS_SIZE = 2048;
const HALF = ATLAS_SIZE / 2;
const CELL = ATLAS_SIZE / 4;          // 512 px sprig cells
const SMALL = ATLAS_SIZE / 8;         // 256 px impostor cells
const STRIP = ATLAS_SIZE / 16;        // the shrub's bark

export const SPRIG_CELLS = 8;         // sprig cells in the atlas
export const CELL_SHRUB = SPRIG_CELLS - 1;
export const IMPOSTORS = 12;          // whole-tree impostors in the atlas

// metres of stem the shrub's strip covers around and along
export const BARK_TILE_AROUND = 0.5;
export const BARK_TILE_ALONG = 2.0;

const smallRect = (cell, inset) => {
  const col = cell % 3, row = Math.floor(cell / 3);
  return {
    u0: 0.125 + col * 0.125 + inset, u1: 0.125 + (col + 1) * 0.125 - inset,
    v0: row * 0.125 + inset, v1: (row + 1) * 0.125 - inset,
  };
};
// uv rectangle of a tree's two side views (each takes half its width)
export const impostorRect = (index) => smallRect(index % IMPOSTORS, 3 / ATLAS_SIZE);
// and of its view from overhead
export const crownTopRect = (index) => smallRect(IMPOSTORS + index % IMPOSTORS, 3 / ATLAS_SIZE);

const SPRIG_INSET = 6;
// uv rectangle of a sprig cell, inset so mip levels do not bleed across cells
export function cellRect(cell) {
  const col = cell % 2, row = Math.floor(cell / 2);
  const inset = SPRIG_INSET / ATLAS_SIZE;
  return {
    u0: 0.5 + col * 0.25 + inset, u1: 0.5 + (col + 1) * 0.25 - inset,
    v0: row * 0.25 + inset, v1: (row + 1) * 0.25 - inset,
  };
}
// u range of the shrub's bark strip (v tiles freely)
export function barkRect() {
  return { u0: 4 / ATLAS_SIZE, u1: STRIP / ATLAS_SIZE - 4 / ATLAS_SIZE };
}
export const BARK_RECT = barkRect();

// ---- periodic lattice noise, precomputed (fast enough to paint per texel) ----
class Lattice {
  constructor(px, py, seed) {
    this.px = px; this.py = py;
    this.v = new Float32Array(px * py);
    for (let y = 0; y < py; y++) for (let x = 0; x < px; x++) this.v[y * px + x] = hash3(x, y, 7, seed) * 2 - 1;
  }
  // u, v in tile units (0..1 covers the lattice once), periodic
  at(u, v) {
    const { px, py } = this;
    let x = u * px, y = v * py;
    x -= Math.floor(x / px) * px; y -= Math.floor(y / py) * py;
    const xi = Math.floor(x), yi = Math.floor(y);
    let fx = x - xi, fy = y - yi;
    fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy);
    const x1 = xi + 1 === px ? 0 : xi + 1, y1 = yi + 1 === py ? 0 : yi + 1;
    const a = this.v[yi * px + xi], b = this.v[yi * px + x1], c = this.v[y1 * px + xi], d = this.v[y1 * px + x1];
    return a + (b - a) * fx + (c - a + (a - b + d - c) * fx) * fy;
  }
}
// periodic fbm, roughly -1..1
function field(px, py, octaves, seed) {
  const layers = [];
  for (let o = 0; o < octaves; o++) layers.push(new Lattice(px << o, py << o, seed + o * 1013));
  const norm = 1 / (2 - Math.pow(0.5, octaves - 1));
  return (u, v) => {
    let s = 0, amp = 1;
    for (let o = 0; o < layers.length; o++) { s += layers[o].at(u, v) * amp; amp *= 0.5; }
    return s * norm;
  };
}
// periodic Worley borders on the unit square, cells px × py
function cells(px, py, seed) {
  const jx = new Float32Array(px * py), jy = new Float32Array(px * py), id = new Float32Array(px * py);
  for (let y = 0; y < py; y++) for (let x = 0; x < px; x++) {
    jx[y * px + x] = hash3(x, y, 1, seed); jy[y * px + x] = hash3(x, y, 2, seed); id[y * px + x] = hash3(x, y, 3, seed);
  }
  return (u, v) => {
    const x = (u - Math.floor(u)) * px, y = (v - Math.floor(v)) * py;
    const xi = Math.floor(x), yi = Math.floor(y);
    let f1 = 9, f2 = 9, best = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = xi + i, cy = yi + j;
      const wx = ((cx % px) + px) % px, wy = ((cy % py) + py) % py, k = wy * px + wx;
      const d = Math.hypot(cx + jx[k] - x, cy + jy[k] - y);
      if (d < f1) { f2 = f1; f1 = d; best = id[k]; } else if (d < f2) f2 = d;
    }
    return { border: f2 - f1, f1, id: best };
  };
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const toByte = (linear) => {
  const c = Math.min(1, Math.max(0, linear));
  return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055));
};

// ---- bark ----
// Each style returns linear [r, g, b] around 0.46 mean luminance (the level the
// E7 lighting pass calibrated the bark gain against); u around, v along.
const BARK_STYLES = {
  oak(seed) { return furrowed(seed, { ridge: [1.0, 0.95, 0.88], fissure: 0.07, lichen: 0.35, moss: 0.15 }); },
  willow(seed) { return furrowed(seed + 400, { ridge: [1.0, 0.97, 0.88], fissure: 0.2, lichen: 0.3, moss: 0.6 }); },
  pine(seed) {
    const plates = cells(6, 8, seed);
    const warp = field(4, 6, 2, seed + 1), flakes = field(12, 24, 3, seed + 2), grain = field(48, 160, 2, seed + 3);
    return (u, v) => {
      const w = warp(u, v) * 0.03;
      const c = plates(u + w, v + w * 0.5);
      const furrow = 1 - sstep(0.02, 0.22, c.border);
      const flake = sstep(0.1, 0.55, flakes(u, v)) * (1 - furrow);
      let l = mix(0.58, 0.76, c.id) * (1 + 0.12 * grain(u, v));
      l = mix(l, 0.1, sstep(0.2, 0.9, furrow));
      // fresh flakes where the outer layers fell away: warm and pale
      return [l * (1 + 0.28 * flake), l * (0.95 + 0.06 * flake), l * (0.86 - 0.12 * flake)];
    };
  },
  birch(seed) {
    const rows = field(1, 120, 2, seed + 1), dashes = cells(5, 140, seed + 10);
    const patches = cells(3, 44, seed + 2), patchEdge = field(8, 40, 3, seed + 3);
    const peel = field(2, 60, 3, seed + 5), tint = field(3, 6, 3, seed + 6);
    return (u, v) => {
      const cell = dashes(u + rows(0.37, v) * 0.08, v);
      const dash = cell.id < 0.42 ? (1 - sstep(0.14, 0.3, cell.f1)) * (0.55 + cell.id) : 0;
      const p = patches(u, v);
      const dark = p.id < 0.12 ? (1 - sstep(0.2, 0.42, p.f1 + patchEdge(u, v) * 0.25)) * 0.8 : 0;
      const peeling = sstep(0.2, 0.45, peel(u, v));
      let l = mix(0.95, 0.82, tint(u, v) * 0.5 + 0.5);
      l = mix(l, 0.08, dash * 0.85);
      l = mix(l, 0.07, dark * 0.9);
      return [l * (1 + 0.05 * peeling), l * (1 - 0.03 * peeling), l * (0.95 - 0.08 * peeling)];
    };
  },
  beech(seed) {
    const wrinkles = field(2, 90, 2, seed), mottle = field(2, 6, 4, seed + 2), lichen = field(3, 12, 4, seed + 3);
    return (u, v) => {
      const w = sstep(0.35, 0.8, Math.abs(wrinkles(u, v)));
      const crust = sstep(0.15, 0.45, lichen(u, v));
      const l = 0.7 * (1 + 0.15 * mottle(u, v)) * (1 - 0.18 * w);
      return [mix(l, 0.78, crust * 0.6), mix(l, 0.86, crust * 0.6), mix(l * 0.95, 0.62, crust * 0.6)];
    };
  },
  fir(seed) {
    const plates = cells(8, 26, seed), aged = field(1, 3, 3, seed + 1), blist = cells(5, 40, seed + 2);
    const mottle = field(2, 24, 4, seed + 3);
    return (u, v) => {
      const crack = (1 - sstep(0, 0.12, plates(u, v).border)) * sstep(-0.25, 0.15, aged(0.3, v));
      const b = blist(u, v);
      const bump = b.id < 0.12 ? 1 - sstep(0, 0.3, b.f1) : 0;
      let l = 0.62 * (1 + 0.25 * mottle(u, v));
      l = mix(l, 0.3, crack); l = mix(l, 0.85, bump * 0.4);
      return [l, l, l * 0.96];
    };
  },
  // a palm's stem: rings of old leaf scars a hand apart, fibres between them
  ringed(seed) {
    const ringJitter = field(4, 20, 3, seed), fibre = field(40, 30, 2, seed + 1), mottle = field(2, 8, 3, seed + 2);
    return (u, v) => {
      const y = v * 26 + ringJitter(u, v) * 0.35;
      const scar = 1 - sstep(0.0, 0.16, Math.abs(y - Math.round(y)));
      let l = 0.66 * (1 + 0.18 * fibre(u, v)) * (1 + 0.15 * mottle(u, v));
      l = mix(l, 0.18, scar * 0.85);
      return [l * 1.02, l, l * 0.9];
    };
  },
};
BARK_STYLES.furrowed = BARK_STYLES.oak;
BARK_STYLES.smooth = BARK_STYLES.beech;

// Oak-like bark after Solstice's oak_shape: fissures are the zero lines of
// noise about three times longer than wide, broken by finer octaves and fading
// out in places; finer cracks between; plates crumble at three scales; pale
// lichen crusts on the plates and moss filling the fissures.
function furrowed(seed, tone) {
  // column = 0.5 m around, 2 m along: Solstice's 5 per 0.25 m across, 6 per metre down
  const lines = field(9, 7, 3, seed), cracks = field(20, 10, 3, seed + 11);
  const warp = field(4, 8, 2, seed + 1), presence = field(4, 6, 3, seed + 2);
  const lumps = field(24, 100, 2, seed + 3), crumbs = field(96, 300, 1, seed + 4);
  const crust = field(12, 48, 4, seed + 6), moss = field(6, 8, 3, seed + 7);
  const streaks = field(20, 8, 3, seed + 8), broad = field(2, 4, 3, seed + 14);
  return (u, v) => {
    const w = warp(u, v) * 0.016;
    const wu = u + w, wv = v + w * 0.5;
    // furrows: wide soft-walled troughs along the zero lines, ridges rounded between
    const n = Math.abs(lines(wu, wv));
    const line = 1 - sstep(0.02, 0.24, n);
    const crack = 1 - Math.min(1, Math.abs(cracks(wu, wv)) / 0.06);
    const fissure = Math.max(line * sstep(-0.45, 0.0, presence(u, v)), crack * crack * 0.45);
    const crest = sstep(0.3, 0.7, n);
    const crumb = crumbs(u, v), lump = lumps(u, v);
    const lichen = sstep(0.1, 0.24, crust(u, v) + 0.5 * crumb * 0.5 + 0.2 * lump) * (1 - fissure) * tone.lichen;
    const cushion = sstep(0.3, 0.5, moss(u, v) + 0.2 * fissure + 0.4 * lump) * tone.moss;
    let l = (0.58 + 0.12 * streaks(u, v) + 0.12 * crest) * (1 + 0.16 * broad(u, v)) * (1 + 0.3 * lump + 0.14 * crumb);
    l = mix(l, tone.fissure, Math.pow(fissure, 0.8));
    let r = l * tone.ridge[0], g = l * tone.ridge[1], b = l * tone.ridge[2];
    // lichen pale grey-cream to grey-green
    r = mix(r, 0.8, lichen * 0.45); g = mix(g, 0.82, lichen * 0.45); b = mix(b, 0.66, lichen * 0.45);
    // moss: dark olive
    const m = Math.min(0.85, cushion) * 0.8;
    r = mix(r, 0.16, m); g = mix(g, 0.22, m); b = mix(b, 0.06, m);
    return [r, g, b];
  };
}

// One bark style as a tile `width` x `height` texels, a metre around by two
// along (the styles are written for half a metre around, so two periods):
// RGBA bytes, sRGB colour with its mean luminance at 0.46 and, in alpha, how
// far each texel stands out (the dark of a fissure is its depth). Also the
// tile's mean linear colour. This is what a tree wears where the scanned bark
// cannot be fetched.
export function paintBark(style, seed, width, height) {
  const fn = (BARK_STYLES[style] || BARK_STYLES.oak)(seed);
  const buf = new Float32Array(width * height * 3);
  let lum = 0;
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const c = fn(2 * x / width, v);
      const k = (y * width + x) * 3;
      buf[k] = c[0]; buf[k + 1] = c[1]; buf[k + 2] = c[2];
      lum += 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    }
  }
  const gain = 0.46 / Math.max(1e-3, lum / (width * height));
  const data = new Uint8Array(width * height * 4);
  const mean = [0, 0, 0];
  for (let k = 0, i = 0; k < buf.length; k += 3, i += 4) {
    const r = buf[k] * gain, g = buf[k + 1] * gain, b = buf[k + 2] * gain;
    data[i] = toByte(r); data[i + 1] = toByte(g); data[i + 2] = toByte(b);
    data[i + 3] = Math.round(255 * Math.min(1, Math.max(0, (0.2126 * r + 0.7152 * g + 0.0722 * b) / 0.92)));
    mean[0] += r; mean[1] += g; mean[2] += b;
  }
  return { data, mean: mean.map((v) => v / (width * height)) };
}

// The shrub's stems are a finger thick: its strip is smooth bark, painted
// small and repeated down the atlas.
function paintShrubBark(data, seed) {
  const tileH = ATLAS_SIZE / 8;
  const tile = paintBark('beech', seed, STRIP, tileH).data;
  for (let y = 0; y < ATLAS_SIZE; y++) {
    data.set(tile.subarray((y % tileH) * STRIP * 4, (y % tileH + 1) * STRIP * 4), y * ATLAS_SIZE * 4);
  }
  for (let y = 0; y < ATLAS_SIZE; y++) for (let x = 0; x < STRIP; x++) data[(y * ATLAS_SIZE + x) * 4 + 3] = 255;
}

// ---- cell painting ----

// Bleed opaque leaf RGB outward into adjacent transparent gutter pixels so
// bilinear filtering and mipmap generation never darken or grey out leaf edges.
// Only the rim of the painted shapes is visited, one ring of pixels a pass.
function dilateCellRGB(data, x0, y0, width, height, passes = 5, stride = ATLAS_SIZE) {
  const filled = new Uint8Array(width * height);
  let rim = [];
  const at = (px, py) => ((y0 + py) * stride + x0 + px) * 4;
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    if (data[at(px, py) + 3] > 0) filled[py * width + px] = 1;
  }
  const open = (px, py) => px >= 0 && py >= 0 && px < width && py < height && !filled[py * width + px];
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    if (filled[py * width + px]) continue;
    if ((px > 0 && filled[py * width + px - 1]) || (px < width - 1 && filled[py * width + px + 1])
      || (py > 0 && filled[(py - 1) * width + px]) || (py < height - 1 && filled[(py + 1) * width + px])) rim.push(py * width + px);
  }
  for (let pass = 0; pass < passes && rim.length; pass++) {
    const colours = new Uint8Array(rim.length * 3);
    rim.forEach((idx, k) => {
      const px = idx % width, py = (idx - px) / width;
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const nx = px + ox, ny = py + oy;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !filled[ny * width + nx]) continue;
        const di = at(nx, ny);
        sr += data[di]; sg += data[di + 1]; sb += data[di + 2]; count++;
      }
      colours[k * 3] = Math.round(sr / count); colours[k * 3 + 1] = Math.round(sg / count); colours[k * 3 + 2] = Math.round(sb / count);
    });
    const next = [];
    rim.forEach((idx, k) => {
      const px = idx % width, py = (idx - px) / width, di = at(px, py);
      data[di] = colours[k * 3]; data[di + 1] = colours[k * 3 + 1]; data[di + 2] = colours[k * 3 + 2];
      filled[idx] = 1;
    });
    for (const idx of rim) {
      const px = idx % width, py = (idx - px) / width;
      for (const [ox, oy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        if (!open(px + ox, py + oy)) continue;
        const n = (py + oy) * width + px + ox;
        if (filled[n] === 0) { filled[n] = 2; next.push(n); }
      }
    }
    for (const n of next) filled[n] = 0;
    rim = next;
  }
}

const STALK_TINT = [236, 226, 196];
const NEEDLE_TINT = [[226, 250, 200], [240, 250, 178]];

// rasterise shapes into a pixel rectangle of the atlas; later shapes overwrite
// earlier. Shapes are given in units of the rectangle (0..1 across and up).
function cellPainter(data, x0, y0, width, CELL, stride = ATLAS_SIZE, relief = null) {
  const put = (px, py, r, g, b, alpha = 255) => {
    if (px < 0 || py < 0 || px >= width || py >= CELL) return;
    const i = ((y0 + py) * stride + x0 + px) * 4;
    if (relief && alpha >= 128) relief[i + 3] = 0; // a stalk may cover an earlier leaf
    if (alpha >= 255 || data[i + 3] === 0) {
      data[i] = r; data[i + 1] = g; data[i + 2] = b;
      if (alpha > data[i + 3]) data[i + 3] = alpha;
    } else {
      const a = alpha / 255;
      data[i] = Math.round(data[i] * (1 - a) + r * a);
      data[i + 1] = Math.round(data[i + 1] * (1 - a) + g * a);
      data[i + 2] = Math.round(data[i + 2] * (1 - a) + b * a);
      data[i + 3] = Math.min(255, Math.max(data[i + 3], alpha));
    }
  };
  // mottle and ragged edges keep their size in the picture whatever its resolution
  const grain = Math.max(0, Math.round(Math.log2(CELL / 256)));
  return {
    width,
    put,
    dilate(passes = 6) { dilateCellRGB(data, x0, y0, width, CELL, passes, stride); },
    fill(r, g, b) {
      for (let py = 0; py < CELL; py++) for (let px = 0; px < width; px++) {
        const i = ((y0 + py) * stride + x0 + px) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 0;
      }
    },
    // A stalk from a to b (cell units), tapering from w0 to w1 half-width.
    stalk(ax, ay, bx, by, w0, w1, lum, tint = STALK_TINT) {
      const length = Math.hypot(bx - ax, by - ay);
      const steps = Math.ceil(length * CELL * 2) + 1;
      const needle = tint !== STALK_TINT && relief;
      const ca = (bx - ax) / Math.max(length, 1e-6);
      const sa = (by - ay) / Math.max(length, 1e-6);
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const px = (ax + (bx - ax) * t) * width, py = (ay + (by - ay) * t) * CELL;
        const w = Math.max(0.45, (w0 + (w1 - w0) * t) * CELL);
        const reach = Math.ceil(w + 1);
        for (let oy = -reach; oy <= reach; oy++) for (let ox = -reach; ox <= reach; ox++) {
          const d = Math.hypot(ox + (px - Math.round(px)), oy + (py - Math.round(py)));
          if (d > w + 0.5) continue;
          const a = d <= w - 0.5 ? 255 : Math.round(255 * (w + 0.5 - d));
          const shade = lum * (0.85 + 0.15 * (1 - d / (w + 0.5))) * (needle ? 0.71 + 0.48 * t : 1);
          const x = Math.round(px) + ox, y = Math.round(py) + oy;
          put(x, y, Math.min(255, shade * tint[0]), Math.min(255, shade * tint[1]), Math.min(255, shade * tint[2]), a);
          if (needle && a >= 128 && x >= 0 && y >= 0 && x < width && y < CELL) {
            const i = (y * stride + x) * 4;
            const v = ((y - py) * ca - (x - px) * sa) / (w + 0.5);
            relief[i] = 128 + (t * 74 - 14) * ca - v * sa * 83;
            relief[i + 1] = 128 + (t * 74 - 14) * sa + v * ca * 83;
            relief[i + 2] = 75 + 116 * t;
            relief[i + 3] = a;
          }
        }
      }
    },
    // One leaf after Solstice's outline: half width s^a (1-s)^b, a midrib and side
    // veins leaving it towards the tip, mottled, darker at the edge.
    // (bx, by) petiole, angle of the midrib, length & width in cell units.
    // `gloss` lays the sky's sheen along one half of a waxy leaf.
    leaf(bx, by, angle, length, lwidth, shape, lum, warm, seed, lobes = 0, gloss = 0) {
      const ca = Math.cos(angle), sa = Math.sin(angle);
      const [pa, pb] = shape;
      const peak = pa / (pa + pb), max = Math.pow(peak, pa) * Math.pow(1 - peak, pb);
      const L = length * CELL, Wd = lwidth * CELL;
      const cx = bx * width, cy = by * CELL;
      const ex = cx + ca * L, ey = cy + sa * L;
      const pad = Wd * 0.6 + 2;
      const xmin = Math.floor(Math.min(cx, ex) - pad), xmax = Math.ceil(Math.max(cx, ex) + pad);
      const ymin = Math.floor(Math.min(cy, ey) - pad), ymax = Math.ceil(Math.max(cy, ey) + pad);
      const veins = 6 + (seed % 4);
      // The midrib bows, the two halves fold in different directions,
      // and the paired lobes emerge at slightly different heights.
      // The albedo and the close-up slopes use exactly the same fold.
      const arc = ((seed % 29) / 28 - 0.5) * 0.19;
      const fold = ((seed % 17) / 16 - 0.5) * 0.33;
      const stagger = (seed % 13) * 0.043;
      for (let py = Math.max(0, ymin); py <= Math.min(CELL - 1, ymax); py++) {
        for (let px = Math.max(0, xmin); px <= Math.min(width - 1, xmax); px++) {
          const dx = px - cx, dy = py - cy;
          const s = (dx * ca + dy * sa) / L;
          if (s <= 0 || s >= 1) continue;
          let half = 0.5 * Math.pow(s, pa) * Math.pow(1 - s, pb) / max;
          const across = (-dx * sa + dy * ca) / Wd - arc * (4 * s * (1 - s));
          const sign = across < 0 ? -1 : 1;
          if (lobes) half *= 1 - lobes * Math.pow(Math.abs(Math.sin(s * Math.PI * 4.5 + sign * stagger)), 1.5);
          const d = Math.abs(across) / Math.max(1e-4, half);  // 0 midrib, 1 edge
          const edgePx = (half - Math.abs(across)) * Wd;
          if (edgePx < -0.5) continue;
          const a = edgePx >= 0.5 ? 255 : Math.round(255 * (edgePx + 0.5));
          if (a < 12) continue;
          const phase = s * veins - d * (0.82 + 0.37 * s) + sign * stagger;
          const side = Math.exp(-Math.pow((phase - Math.round(phase)) * 7, 2)) * (1 - d);
          const midrib = Math.exp(-Math.pow(across * Wd / 1.1, 2));
          const vein = Math.max(side * 0.6, midrib);
          const mottle = hash3(px >> (1 + grain), py >> (1 + grain), seed, 911) - 0.5;
          let l = lum * (1 + 0.1 * mottle) * (1 - 0.16 * sstep(0.72, 1, d));
          l *= (1 - 0.09 * d) * (1 + sign * fold * sstep(0, 0.33, d) * (1 - s * 0.55));
          l *= 0.91 + 0.15 * s + 0.04 * warm;
          l = l * (1 + 0.32 * vein);                            // veins paler
          let sheen = 0;
          if (gloss) {
            const q = across / Math.max(1e-4, half) * (seed & 1 ? 1 : -1);
            sheen = gloss * Math.exp(-Math.pow((q - 0.42) * 3.6, 2)) * sstep(0.08, 0.3, s) * (1 - sstep(0.62, 0.92, s));
            l *= 1 + sheen;
          }
          put(px, py, Math.min(255, l * (220 + warm * 44)), Math.min(255, l * 250), Math.min(255, l * (219 - warm * 64 + 70 * sheen)), a);
          if (relief && a >= 128) {
            // A rolled blade with a raised rib, a drooping tip and shallow
            // ridges along the secondary veins. Rotate into atlas coordinates.
            const u = (s - 0.39) * 0.74 + 1.5 * arc + 0.11 * side;
            const v = sign * (0.23 + 0.19 * d - 0.16 * midrib) + fold + 0.23 * (s - 0.5);
            const i = (py * stride + px) * 4;
            relief[i] = 128 + 121 * (u * ca - v * sa);
            relief[i + 1] = 128 + 121 * (u * sa + v * ca);
            relief[i + 2] = 185 + 42 * d - 128 * vein - 90 * gloss;
            relief[i + 3] = a;
          }
        }
      }
    },
    blob(cx, cy, radius, lum, seed, radiusY = radius) {
      const rx = Math.max(1.5, radius * width), ry = Math.max(1.5, radiusY * CELL);
      const pcx = cx * width, pcy = cy * CELL;
      for (let dy = -Math.ceil(ry * 1.28); dy <= Math.ceil(ry * 1.28); dy++) {
        for (let dx = -Math.ceil(rx * 1.28); dx <= Math.ceil(rx * 1.28); dx++) {
          const d = Math.hypot(dx / rx, dy / ry);
          const gx = Math.round(pcx + dx), gy = Math.round(pcy + dy);
          const ragged = 0.70 + 0.54 * hash3(gx >> (2 + grain), gy >> (2 + grain), seed, 5);
          if (d >= ragged) continue;
          const micro = hash3(gx >> grain, gy >> grain, seed, 6);
          const shade = lum * (0.78 + 0.28 * (dy / ry) + 0.18 * (micro - 0.45));
          put(gx, gy, Math.min(255, shade * 238), Math.min(255, shade * 255), Math.min(255, shade * 210), 255);
        }
      }
    },
  };
}

// ---- sprig cards ----
// A sprig is a spray: a shoot up the cell from (0.5, 0), side twiglets leaving
// it alternately and forking once, leaves along all of them on short stalks,
// turned at random about their midribs (so some read narrow), the ones behind
// darker. Two depth passes.
//
// One style per kind of leaf. `shape` is Solstice's outline (half width
// s^a (1-s)^b); `leaf` is a leaf's length in cell units and `aspect` its
// width, so a style meant for a large card is drawn with many small leaves;
// `twigs` side twiglets of length `reach` fan the spray out, each with `sub`
// twiglets of its own; `gap` is the spacing of leaves in leaf lengths.
const SPRIG_STYLES = {
  // ash: pinnate leaves, read as many narrow leaflets in pairs
  ash: { shape: [0.7, 1.0], lobes: 0, leaf: 0.105, aspect: 0.42, twigs: 9, reach: 0.44, sub: 1, gap: 0.4, shoot: 0.0055, pairs: true },
  // oak: lobed leaves bunched towards the ends of the twigs
  oak: { shape: [0.95, 0.75], lobes: 0.34, leaf: 0.12, aspect: 0.64, twigs: 8, reach: 0.42, sub: 1, gap: 0.42, shoot: 0.006, bunch: 0.45 },
  // aspen: small round leaves on long stalks
  aspen: { shape: [0.45, 1.1], lobes: 0, leaf: 0.082, aspect: 0.98, twigs: 9, reach: 0.4, sub: 1, gap: 0.55, shoot: 0.004, stalk: 0.3 },
  // birch: small pointed leaves, widest near the stalk, on fine hanging twigs
  birch: { shape: [0.42, 1.25], lobes: 0, leaf: 0.074, aspect: 0.8, twigs: 10, reach: 0.42, sub: 1, gap: 0.6, shoot: 0.0038, stalk: 0.26 },
  // the shrub's sprig is a small card seen from a step away: few, larger leaves,
  // widest near the stalk and drawn to a point (Solstice Birch)
  round: { shape: [0.45, 1.2], lobes: 0, leaf: 0.115, aspect: 0.92, twigs: 5, reach: 0.38, sub: 0, gap: 0.5, shoot: 0.0045 },
  // the plain broad leaf, widest a third along (Solstice Broadleaf)
  broadleaf: { shape: [0.6, 0.9], lobes: 0.06, leaf: 0.11, aspect: 0.6, twigs: 8, reach: 0.42, sub: 1, gap: 0.5, shoot: 0.006 },
  // a rainforest canopy's leaf: a hand and a half long, waxy, drawn out to a
  // drip tip, few to a twig and overlapping
  tropical: { shape: [0.62, 1.3], lobes: 0, leaf: 0.2, aspect: 0.44, twigs: 6, reach: 0.42, sub: 1, gap: 0.36, shoot: 0.0075, stalk: 0.1, bunch: 0.25, gloss: 0.34 },
  // the kapok's: five to seven leaflets spread like fingers from the end of a long stalk
  palmate: { shape: [0.8, 1.0], lobes: 0, leaf: 0.1, aspect: 0.3, twigs: 8, reach: 0.42, sub: 1, gap: 1.0, shoot: 0.0058, stalk: 0.55, palmate: 6 },
};

function paintLeafySprig(p, rng, kind) {
  p.fill(150, 168, 120);
  const style = SPRIG_STYLES[kind] || SPRIG_STYLES.broadleaf;
  const twigs = [];
  // a twig from (ax, ay) at `angle`, bowed a little to one side
  const addTwig = (ax, ay, angle, length, w) => {
    const bow = (rng() - 0.5) * 0.16 * length;
    const ca = Math.cos(angle), sa = Math.sin(angle);
    const twig = {
      at: (u) => { const b = bow * Math.sin(u * Math.PI); return [ax + ca * length * u - sa * b, ay + sa * length * u + ca * b]; },
      length, w, angle,
    };
    twigs.push(twig);
    return twig;
  };
  const main = addTwig(0.5, 0.02, Math.PI / 2 + (rng() - 0.5) * 0.08, 0.88, style.shoot);
  for (let k = 0; k < style.twigs; k++) {
    const t = 0.06 + 0.78 * (k + rng() * 0.5) / style.twigs;
    const [sx, sy] = main.at(t);
    const side = k % 2 ? 1 : -1;
    const angle = Math.PI / 2 - side * (0.6 + rng() * 0.35);
    // the fan is widest low down and stays inside the cell
    let length = style.reach * (1 - t * 0.55) * (0.85 + rng() * 0.3);
    length = Math.min(length, (side > 0 ? 0.95 - sx : sx - 0.05) / Math.max(0.2, Math.abs(Math.cos(angle))));
    const twig = addTwig(sx, sy, angle, length, style.shoot * 0.67);
    for (let j = 0; j < style.sub && length > 0.16; j++) {
      const u = 0.3 + 0.4 * rng(), [bx, by] = twig.at(u);
      // a twiglet's own fork turns back towards the light, up the cell
      const turn = (rng() < 0.7 ? side : -side) * (0.55 + rng() * 0.3);
      addTwig(bx, by, angle + turn, length * (0.4 + 0.2 * rng()), style.shoot * 0.5);
    }
  }
  const leaves = [];
  const stalk = style.stalk || 0.12;
  // (a hand of leaflets needs room for all its fingers)
  const room = style.palmate ? style.leaf * 0.55 : 0;
  const fits = (x, y) => x > 0.025 + room && x < 0.975 - room && y > 0.01 + room && y < 0.985 - room;
  for (const [ti, tw] of twigs.entries()) {
    const n = Math.max(2, Math.round(tw.length / (style.leaf * style.gap)));
    for (let k = 0; k < n; k++) {
      // leaflets in pairs sit opposite each other; bunched leaves crowd the twig's end
      const slot = style.pairs ? Math.floor(k / 2) * 2 + 0.5 : k + rng() * 0.6;
      let t = (ti ? 0.14 : 0.1) + 0.84 * slot / n;
      if (style.bunch) t = 1 - (1 - t) * (1 - style.bunch * rng());
      const [x, y] = tw.at(t);
      const [x2, y2] = tw.at(Math.min(1, t + 0.02));
      const dirA = Math.atan2(y2 - y, x2 - x);
      const sideSign = k % 2 ? 1 : -1;
      const angle = dirA + sideSign * (0.7 + rng() * 0.45);
      const turn = rng();                            // rotation about its midrib
      const narrow = 0.5 + 0.5 * Math.abs(Math.cos(turn * Math.PI));
      const len = style.leaf * (0.75 + rng() * 0.45) * (1 - 0.2 * t);
      const leaf = { x, y, angle, len, w: len * style.aspect * narrow, back: rng() < 0.45,
        lum: 0.62 + rng() * 0.34, warm: rng(), stalk: len * stalk };
      if (fits(x + Math.cos(angle) * len * (1 + stalk), y + Math.sin(angle) * len * (1 + stalk))) leaves.push(leaf);
    }
    // a terminal leaf at the end of each twig
    const [x, y] = tw.at(1), [xp, yp] = tw.at(0.96);
    const a = Math.atan2(y - yp, x - xp) + (rng() - 0.5) * 0.3;
    const len = style.leaf * 0.92 * (0.85 + rng() * 0.3);
    if (fits(x + Math.cos(a) * len * 1.1, y + Math.sin(a) * len * 1.1)) {
      leaves.push({ x, y, angle: a, len, w: len * style.aspect * 0.9, back: false, lum: 0.8 + rng() * 0.18, warm: rng(), stalk: len * 0.08 });
    }
  }
  // shaded leaves behind, then the shoots, then the lit leaves in front
  const drawLeaf = (l, dim) => {
    const bx = l.x + Math.cos(l.angle) * l.stalk, by = l.y + Math.sin(l.angle) * l.stalk;
    p.stalk(l.x, l.y, bx, by, 0.0022, 0.0016, 0.5 * dim);
    if (style.palmate) {
      const seed = Math.floor(l.lum * 1e4), fingers = style.palmate - 1 + seed % 3;
      for (let j = 0; j < fingers; j++) {
        const k = j / (fingers - 1) * 2 - 1;
        const len = l.len * (1 - 0.3 * k * k);
        p.leaf(bx, by, l.angle + k * 1.25, len, len * style.aspect, style.shape, l.lum * dim * (1 - 0.08 * Math.abs(k)), l.warm, seed + j);
      }
      return;
    }
    p.leaf(bx, by, l.angle, l.len, l.w, style.shape, l.lum * dim, l.warm, Math.floor(l.lum * 1e4), style.lobes, style.gloss || 0);
  };
  for (const l of leaves) if (l.back) drawLeaf(l, 0.78);
  for (const tw of twigs) {
    const a = tw.at(0), m = tw.at(0.5), b = tw.at(1);
    p.stalk(a[0], a[1], m[0], m[1], tw.w, tw.w * 0.75, 0.42);
    p.stalk(m[0], m[1], b[0], b[1], tw.w * 0.75, tw.w * 0.4, 0.42);
  }
  for (const l of leaves) if (!l.back) drawLeaf(l, 1);
  p.dilate(10);
}

// A fir shoot after Solstice's needle spray: needles splayed either side of each
// shoot at about 55 degrees, shortening towards the tip, darker where they
// leave the shoot; side shoots leave the main one alternately.
function paintNeedleSprig(p, rng) {
  p.fill(120, 142, 110);
  const NEEDLE_ANGLE = 0.95;
  const shoots = [{ ax: 0.5, ay: 0.02, bx: 0.5 + (rng() - 0.5) * 0.06, by: 0.95, w: 0.006, main: true }];
  for (let k = 0; k < 9; k++) {
    const t = 0.1 + 0.78 * (k + rng() * 0.4) / 9;
    const sx = 0.5 + (shoots[0].bx - 0.5) * t, sy = 0.02 + 0.93 * t;
    const dir = (k % 2 ? 1 : -1);
    // Older shoots splay sideways. Newer ones crowd the growing tip.
    const ang = Math.PI / 2 - dir * (1.14 - 0.53 * t + (rng() - 0.5) * 0.39);
    const l = 0.4 * (1 - t * 0.55) * (0.67 + rng() * 0.55);
    shoots.push({ ax: sx, ay: sy, bx: sx + Math.cos(ang) * l, by: sy + Math.sin(ang) * l, w: 0.0035, main: false });
  }
  const drawNeedles = (pass) => {
    for (const s of shoots) {
      const len = Math.hypot(s.bx - s.ax, s.by - s.ay);
      const axis = Math.atan2(s.by - s.ay, s.bx - s.ax);
      const n = Math.floor(len * CELL / 0.9);
      for (let i = 0; i < n; i++) {
        const u = (i + rng()) / n;
        const sign = i % 2 ? 1 : -1;
        if ((pass === 0) !== (rng() < 0.45)) continue;
        // Needles gather in alternating sprays. Preserve their number,
        // but break up the straight, solid edges of an evenly combed shoot.
        const phase = u * len * 125 + sign * 1.5 + axis;
        const t = u + Math.sin(phase) * Math.min(0.008 / len, u, 1 - u);
        const x = s.ax + (s.bx - s.ax) * t, y = s.ay + (s.by - s.ay) * t;
        const a = axis + sign * (NEEDLE_ANGLE + (rng() - 0.5) * 0.35 + 0.21 * Math.sin(phase));
        const nl = (s.main ? 0.069 : 0.063) * (1 - 0.4 * t) * (0.76 + rng() * 0.48) * (1 - 0.33 * Math.cos(phase));
        const lum = pass === 0 ? 0.56 + rng() * 0.18 : 0.78 + rng() * 0.24;
        p.stalk(x, y, x + Math.cos(a) * nl, y + Math.sin(a) * nl, 0.0031, 0.0007, lum, NEEDLE_TINT[rng() < 0.7 ? 0 : 1]);
      }
    }
  };
  drawNeedles(0);
  for (const s of shoots) p.stalk(s.ax, s.ay, s.bx, s.by, s.w, s.w * 0.5, 0.38);
  drawNeedles(1);
  p.dilate(10);
}

const FROND_SHAPE = [0.6, 0.95];   // lance (Solstice Willow)

// A frond: an arching rachis with narrow leaflets either side, longest a third
// of the way up and shortening to the tip (fern / palm / willow withe).
function paintFrondSprig(p, rng) {
  p.fill(140, 160, 118);
  const bend = (rng() - 0.5) * 0.1;
  const at = (t) => [0.5 + bend * t * t, 0.02 + 0.94 * t];
  const pinnae = [];
  const n = 26;
  for (let i = 0; i < n; i++) {
    const t = 0.06 + 0.92 * (i + rng() * 0.3) / n;
    const [x, y] = at(t);
    for (const sign of [-1, 1]) {
      const a = Math.PI / 2 - sign * (0.95 + (rng() - 0.5) * 0.2);
      const len = 0.27 * Math.sin(Math.min(1, t * 1.25 + 0.15) * Math.PI * 0.85) * (0.85 + rng() * 0.25);
      pinnae.push({ x, y, a, len, w: len * 0.2, lum: 0.65 + rng() * 0.32, warm: rng(), back: rng() < 0.3 });
    }
  }
  for (const q of pinnae) if (q.back) p.leaf(q.x, q.y, q.a, q.len, q.w, FROND_SHAPE, q.lum * 0.8, q.warm, Math.floor(q.lum * 1e4));
  const [ax, ay] = at(0), [bx, by] = at(1);
  p.stalk(ax, ay, bx, by, 0.006, 0.002, 0.46);
  for (const q of pinnae) if (!q.back) p.leaf(q.x, q.y, q.a, q.len, q.w, FROND_SHAPE, q.lum, q.warm, Math.floor(q.lum * 1e4));
  p.dilate(10);
}

// Whole-tree silhouette for the horizon tier: the species' own crown clumps
// (normalised x across, y up, r radius) splatted over a trunk.
function paintImpostor(painter, entry, seed, side) {
  const { clumps, trunk } = entry.impostor;
  painter.fill(120, 140, 105);
  painter.stalk(0.5, 0.0, 0.5, trunk.top, trunk.halfWidth * 0.55, trunk.halfWidth * 0.4, 0.44);
  const ordered = [...clumps].sort((a, b) => side ? b.x - a.x : a.z - b.z);
  for (const clump of ordered) {
    const x = side ? 0.5 + clump.z / entry.width : clump.x;
    painter.blob(x, clump.y, clump.r, 0.56 + 0.44 * clump.light, seed + Math.round(clump.x * 977),
      clump.r * entry.width / entry.height);
  }
  painter.dilate(5);
}

// A sprig is the picture of a kind of leaf, not of a planet: each style is
// painted once a session and copied into every atlas that wants it.
const sprigs = new Map();
// Store premultiplied slopes and transmission. Empty pixels contribute
// zero even after filtering into coarse mips. Only the right half of the
// colour atlas contains sprigs, and folds need half its linear resolution.
function leafDetail(source) {
  const result = new Uint8Array(CELL * CELL);
  for (let y = 0; y < CELL; y += 2) for (let x = 0; x < CELL; x += 2) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let k = 0; k < 4; k++) {
      const i = ((y + (k >> 1)) * CELL + x + (k & 1)) * 4;
      const w = source[i + 3];
      r += source[i] * w; g += source[i + 1] * w; b += source[i + 2] * w; a += w;
    }
    const j = y * CELL + 2 * x;
    result[j] = Math.round(r / 1020);
    result[j + 1] = Math.round(g / 1020);
    result[j + 2] = Math.round(b / 1020);
    result[j + 3] = Math.round(a / 4);
  }
  return result;
}

// Fit two wings to the painted shoot. Each runs from the base to the
// tip of the central rib and has a straight outer edge. Bound the slope
// of both cuts by the nearest nonempty texel, including a mip gutter.
function fitWings(data) {
  const wings = [];
  const span = CELL - 2 * SPRIG_INSET;
  for (const sign of [-1, 1]) {
    let width = 0, bottom = 1, top = 1;
    for (let y = 0; y < span; y++) {
      const row = (y + SPRIG_INSET) * CELL + CELL / 2;
      for (let x = span / 2; x > 0; x--) {
        const col = sign < 0 ? -x : x - 1;
        if (!data[4 * (row + col) + 3]) continue;
        const far = x + 8;
        width = Math.max(width, far);
        bottom = Math.min(bottom, Math.max(0, y - 8) / far);
        top = Math.min(top, Math.max(0, span - y - 9) / far);
        break;
      }
    }
    width = Math.min(span / 2, width);
    wings.push({ width: 2 * width / span, start: bottom * width / span, end: 1 - top * width / span });
  }
  return wings;
}

export function sprigWings(style) {
  return sprigPicture(style).wings;
}

function sprigPicture(style) {
  let picture = sprigs.get(style);
  if (!picture) {
    const data = new Uint8Array(CELL * CELL * 4);
    const relief = new Uint8ClampedArray(data.length);
    const painter = cellPainter(data, 0, 0, CELL, CELL, CELL, relief);
    const rng = makeRng('sprig-v2:' + style);
    if (style === 'needle') paintNeedleSprig(painter, rng);
    else if (style === 'frond') paintFrondSprig(painter, rng);
    else paintLeafySprig(painter, rng, style);
    // mean linear colour of the texels that pass the alpha test, and the share that do:
    // a card's vertex tint times this is the albedo a crown shows
    const toLinear = (b) => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
    const sum = [0, 0, 0];
    let n = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 102) continue;
      sum[0] += toLinear(data[i]); sum[1] += toLinear(data[i + 1]); sum[2] += toLinear(data[i + 2]); n++;
    }
    picture = { data, wings: fitWings(data), detail: leafDetail(relief), mean: [...sum.map((v) => v / Math.max(1, n)), n / (CELL * CELL)] };
    sprigs.set(style, picture);
  }
  return picture;
}

// An empty atlas with the shrub's bark in place. Sprigs and impostors are
// painted into it as the species that need them are grown.
export function createTreeAtlas(seedInt) {
  const data = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4);
  paintShrubBark(data, seedInt);
  const texture = new THREE.DataTexture(data, ATLAS_SIZE, ATLAS_SIZE, THREE.RGBAFormat);
  const detail = new THREE.DataTexture(new Uint8Array(HALF * ATLAS_SIZE), HALF / 2, ATLAS_SIZE / 2);
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.magFilter = THREE.LinearFilter;
  detail.generateMipmaps = true;
  texture.userData.leafDetail = detail;
  texture.addEventListener('dispose', () => detail.dispose());
  // per sprig cell: mean linear colour of its opaque texels, and the share that is opaque
  texture.userData.cellMean = [];
  texture.userData.seed = seedInt;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// Put the sprig of a leaf style ('needle', 'frond' or a leafy style) in a cell.
export function paintSprig(atlas, cell, style) {
  const picture = sprigPicture(style);
  const data = atlas.image.data;
  const x0 = HALF + (cell % 2) * CELL, y0 = Math.floor(cell / 2) * CELL;
  for (let y = 0; y < CELL; y++) data.set(picture.data.subarray(y * CELL * 4, (y + 1) * CELL * 4), ((y0 + y) * ATLAS_SIZE + x0) * 4);
  const detail = atlas.userData.leafDetail;
  const size = CELL / 2;
  const left = (cell % 2) * size, top = Math.floor(cell / 2) * size;
  for (let y = 0; y < size; y++) {
    const row = picture.detail.subarray(y * size * 4, (y + 1) * size * 4);
    detail.image.data.set(row, ((top + y) * detail.image.width + left) * 4);
  }
  detail.needsUpdate = true;
  atlas.userData.cellMean[cell] = picture.mean;
  atlas.needsUpdate = true;
}

// Paint a grown tree's two side views and its view from overhead.
// entry: { width, height, impostor: { clumps, footprint, trunk } }
export function paintImpostors(atlas, index, entry) {
  const data = atlas.image.data, seed = (atlas.userData.seed | 0) + index;
  const cell = index % IMPOSTORS;
  const x0 = SMALL + (cell % 3) * SMALL, y0 = Math.floor(cell / 3) * SMALL;
  for (let side = 0; side < 2; side++) {
    paintImpostor(cellPainter(data, x0 + side * SMALL / 2, y0, SMALL / 2, SMALL), entry, seed, side);
  }
  const top = IMPOSTORS + cell;
  const overhead = cellPainter(data, SMALL + (top % 3) * SMALL, Math.floor(top / 3) * SMALL, SMALL, SMALL);
  overhead.fill(120, 140, 105);
  const { x, z, span } = entry.impostor.footprint;
  for (const clump of [...entry.impostor.clumps].sort((a, b) => a.y - b.y)) {
    overhead.blob(0.5 + (clump.x - x) / span, 0.5 + (clump.z / entry.width - z) / span, clump.r / span,
      0.52 + clump.y * 0.47, seed);
  }
  overhead.dilate(5);
  atlas.needsUpdate = true;
}
