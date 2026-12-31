// The leaf atlas of one planet's trees: the sprig pictures of the kinds of leaf
// it grows (scanned leaves, ./leaf-library.js), the tree silhouettes of the
// horizon level, and the bark of the shrub's stems. Also the painted bark
// that stands in where the scanned bark (./bark-library.js) cannot be fetched.
//
//   u 0–1/16               a strip of plain bark for the shrub's stems, tiling along v
//   u 1/8–1/2, 3×11 cells  whole boughs, two to a kind of leaf, for the cards of
//                          the distant levels
//   under them             6×8 small cells: 0–23 hold two side views of a tree
//                          each, 24–47 the view from overhead
//   u 1/2–1, 4×16 cells    sprigs, a row of four to a kind of leaf; alpha-tested
//
// Leaves are near-white patterns of brightness. Vertex colours carry the
// species' actual colours, so one picture serves every tint. Each cell brings
// its own mip levels: none bleeds into its neighbour and none closes the gaps
// between its leaves.
//
// The bark structures (oak fissures, pine plates, birch lenticels, fir
// blisters) follow Solstice (https://github.com/SamG-Coder/solstice,
// crates/solstice-procgen/src/foliage/bark.rs), MIT License, Copyright (c)
// Sam G; they are re-derived here as luminance maps.

import * as THREE from '../../vendor/three.core.js';
import { materialBudget } from '../webgpu/world/material-budget.js';
import { hash3 } from './procgen/noise.js';
import { LEAVES, LEAF_BLOCK, LEAF_BOUGHS, LEAF_CELL, LEAF_INSET, LEAF_SPRIGS } from './leaf-catalog.js';
import { leafPictures } from './leaf-library.js';
import { dropTexture, finishTexture, sendTexture, texturesFed } from './texture-feed.js';
import { webgpuPort } from '../webgpu/registry.js';

export const ATLAS_SIZE = 4096, ATLAS_TALL = 8192;   // texels across and down
const CELL = LEAF_CELL;               // 512 px sprig and bough cells
const SMALL = ATLAS_SIZE / 16;        // 256 px silhouette cells
const STRIP = ATLAS_SIZE / 16;        // the shrub's bark
const LEVELS = 7;                     // mips, down to eight texels a sprig
export const STAND_IN_LEVEL = Math.log2(LEAF_BLOCK);   // the level whose texels are the blocks of a stand-in

export const LEAF_SLOTS = ATLAS_TALL / CELL;   // kinds of leaf an atlas holds
export const SLOT_SHRUB = LEAF_SLOTS - 1;
export const IMPOSTORS = 24;          // whole-tree silhouettes in the atlas

// metres of stem the shrub's strip covers around and along
export const BARK_TILE_AROUND = 0.5;
export const BARK_TILE_ALONG = 2.0;

// corners of the cells, in texels
const sprigCorner = (slot, k) => [ATLAS_SIZE / 2 + k * CELL, slot * CELL];
const boughCorner = (slot, k) => { const cell = slot * LEAF_BOUGHS + k; return [CELL + (cell % 3) * CELL, Math.floor(cell / 3) * CELL]; };
const smallCorner = (cell) => [CELL + (cell % 6) * SMALL, Math.ceil(LEAF_SLOTS * LEAF_BOUGHS / 3) * CELL + Math.floor(cell / 6) * SMALL];
const rectOf = ([x, y], size, inset) => ({
  u0: (x + inset) / ATLAS_SIZE, u1: (x + size - inset) / ATLAS_SIZE,
  v0: (y + inset) / ATLAS_TALL, v1: (y + size - inset) / ATLAS_TALL,
});
// uv rectangle of a tree's two side views (each takes half its width)
export const impostorRect = (index) => rectOf(smallCorner(index % IMPOSTORS), SMALL, 3);
// and of its view from overhead
export const crownTopRect = (index) => rectOf(smallCorner(IMPOSTORS + index % IMPOSTORS), SMALL, 3);

// The cells a card of one kind of leaf can wear: { rect, wings }, the wings
// being the outline of the picture either side of its rib.
const cellsOf = (slot, style, from, count, corner) => Array.from({ length: count }, (_, k) => ({
  rect: rectOf(corner(slot, k), CELL, LEAF_INSET),
  wings: LEAVES[style].cells[from + k].wings.map(([width, start, end]) => ({ width, start, end })),
}));
export const sprigCells = (slot, style) => cellsOf(slot, style, 0, LEAF_SPRIGS, sprigCorner);
export const boughCells = (slot, style) => cellsOf(slot, style, LEAF_SPRIGS, LEAF_BOUGHS, boughCorner);

// u range of the shrub's bark strip (v tiles freely)
export const BARK_RECT = { u0: 4 / ATLAS_SIZE, u1: STRIP / ATLAS_SIZE - 4 / ATLAS_SIZE };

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
function paintShrubBark(atlas, seed) {
  const { data, width, height: tall } = atlas.mipmaps[0];
  const strip = width / 16, height = tall / 16;
  const { data: tile, mean } = paintBark('beech', seed, strip, height);
  for (let i = 3; i < tile.length; i += 4) tile[i] = 255;
  for (let y = 0; y < tall; y++) {
    data.set(tile.subarray((y % height) * strip * 4, (y % height + 1) * strip * 4), y * width * 4);
  }
  shrink(atlas, 0, 0, strip, tall);
  // (whole shrubs are pictured with it: ./tree-picture.js)
  const { data: small, n, m } = atlas.userData.small;
  for (let y = 0; y < m; y++) for (let x = 0; x < STRIP / LEAF_BLOCK; x++) small.set([...mean, 1], (y * n + x) * 4);
}

// ---- silhouettes ----

// Bleed opaque RGB outward into the transparent gutter, one ring of pixels a
// pass, so bilinear filtering and mips never darken the edge of a shape.
function dilate(data, stride, x0, y0, width, height, passes) {
  const filled = new Uint8Array(width * height);
  let rim = [];
  const at = (px, py) => ((y0 + py) * stride + x0 + px) * 4;
  const inside = (px, py) => px >= 0 && py >= 0 && px < width && py < height;
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) if (data[at(px, py) + 3] > 0) filled[py * width + px] = 1;
  const sides = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    if (!filled[py * width + px] && sides.some(([ox, oy]) => inside(px + ox, py + oy) && filled[(py + oy) * width + px + ox])) rim.push(py * width + px);
  }
  for (let pass = 0; pass < passes && rim.length; pass++) {
    const colours = new Uint8Array(rim.length * 3);
    rim.forEach((idx, k) => {
      const px = idx % width, py = (idx - px) / width;
      let sr = 0, sg = 0, sb = 0, count = 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        if (!inside(px + ox, py + oy) || filled[(py + oy) * width + px + ox] !== 1) continue;
        const di = at(px + ox, py + oy);
        sr += data[di]; sg += data[di + 1]; sb += data[di + 2]; count++;
      }
      colours[k * 3] = Math.round(sr / count); colours[k * 3 + 1] = Math.round(sg / count); colours[k * 3 + 2] = Math.round(sb / count);
    });
    rim.forEach((idx, k) => {
      const px = idx % width, di = at(px, (idx - px) / width);
      data[di] = colours[k * 3]; data[di + 1] = colours[k * 3 + 1]; data[di + 2] = colours[k * 3 + 2];
      filled[idx] = 1;
    });
    const next = new Set();
    for (const idx of rim) {
      const px = idx % width, py = (idx - px) / width;
      for (const [ox, oy] of sides) if (inside(px + ox, py + oy) && !filled[(py + oy) * width + px + ox]) next.add((py + oy) * width + px + ox);
    }
    rim = [...next];
  }
}

// Shapes drawn into a rectangle of the atlas, in units of it (0..1 across and up).
function silhouettePainter(data, stride, x0, y0, width, height) {
  const put = (px, py, r, g, b) => {
    if (px < 0 || py < 0 || px >= width || py >= height) return;
    const i = ((y0 + py) * stride + x0 + px) * 4;
    data[i] = Math.min(255, r); data[i + 1] = Math.min(255, g); data[i + 2] = Math.min(255, b); data[i + 3] = 255;
  };
  return {
    fill(r, g, b) {
      for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
        const i = ((y0 + py) * stride + x0 + px) * 4;
        data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 0;
      }
    },
    // the bole: upright, tapering from w0 to w1 half-width
    stem(top, w0, w1, lum) {
      for (let py = 0; py < top * height; py++) {
        const w = Math.max(0.6, (w0 + (w1 - w0) * py / (top * height)) * width), shade = lum * (0.8 + 0.2 * hash3(0, py >> 1, 7, 3));
        for (let px = Math.floor(width / 2 - w); px <= Math.ceil(width / 2 + w); px++) put(px, py, shade * 236, shade * 226, shade * 196);
      }
    },
    blob(cx, cy, radius, lum, seed, radiusY = radius) {
      const rx = Math.max(1.5, radius * width), ry = Math.max(1.5, radiusY * height), pcx = cx * width, pcy = cy * height;
      for (let dy = -Math.ceil(ry * 1.28); dy <= Math.ceil(ry * 1.28); dy++) for (let dx = -Math.ceil(rx * 1.28); dx <= Math.ceil(rx * 1.28); dx++) {
        const gx = Math.round(pcx + dx), gy = Math.round(pcy + dy);
        if (Math.hypot(dx / rx, dy / ry) >= 0.70 + 0.54 * hash3(gx >> 2, gy >> 2, seed, 5)) continue;
        const shade = lum * (0.78 + 0.28 * (dy / ry) + 0.18 * (hash3(gx, gy, seed, 6) - 0.45));
        put(gx, gy, shade * 238, shade * 255, shade * 210);
      }
    },
  };
}

// ---- the atlas ----

const toLinear = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; toLinear[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }

// The mips of one rectangle, each texel the mean of four weighted by their cover.
function shrink(atlas, x0, y0, width, height) {
  for (let level = 1; level < atlas.mipmaps.length; level++) {
    const from = atlas.mipmaps[level - 1], to = atlas.mipmaps[level];
    for (let y = y0 >> level; y < (y0 + height) >> level; y++) for (let x = x0 >> level; x < (x0 + width) >> level; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < 4; k++) {
        const i = ((y * 2 + (k >> 1)) * from.width + x * 2 + (k & 1)) * 4, w = from.data[i + 3] + 0.01;
        r += toLinear[from.data[i]] * w; g += toLinear[from.data[i + 1]] * w; b += toLinear[from.data[i + 2]] * w; a += w;
      }
      const o = (y * to.width + x) * 4;
      to.data[o] = toByte(r / a); to.data[o + 1] = toByte(g / a); to.data[o + 2] = toByte(b / a); to.data[o + 3] = Math.round(a / 4);
    }
  }
}

// The coarse blocks of a picture, from the catalog: cover, and linear colour.
function blocksOf(cell) {
  const bytes = Uint8Array.from(atob(cell.blocks), (c) => c.charCodeAt(0));
  return Array.from(bytes, (byte) => { const k = (byte & 15) / 8; return [cell.mean[0] * k, cell.mean[1] * k, cell.mean[2] * k, (byte >> 4) / 15]; });
}

// What a cell shows until its picture is here: its blocks, as they are. A
// renderer that takes textures in parts gets the levels that have a texel to
// the block and no finer, and reads only those (uLeafWait in farflora-wgsl.js).
function standIn(atlas, [x0, y0], blocks) {
  const across = CELL / LEAF_BLOCK;
  const first = atlas.userData.firstMip;
  for (let level = texturesFed() ? STAND_IN_LEVEL : first; level < LEVELS; level++) {
    const { data, width } = atlas.mipmaps[level - first], n = CELL >> level, size = LEAF_BLOCK / (1 << level), rows = Math.max(1, size);
    const left = x0 >> level, top = y0 >> level;
    for (let y = 0; y < n; y += rows) {
      const start = ((top + y) * width + left) * 4;
      for (let x = 0; x < n; x++) {
        const [r, g, b, cover] = blocks[Math.floor(y / size) * across + Math.floor(x / size)], o = start + x * 4;
        data[o] = toByte(r); data[o + 1] = toByte(g); data[o + 2] = toByte(b); data[o + 3] = cover > 0.2 ? Math.round(255 * Math.min(1, 0.35 + cover)) : 0;
      }
      for (let k = 1; k < rows; k++) data.copyWithin(start + k * width * 4, start, start + n * 4);
    }
  }
}

function putPicture(atlas, [x0, y0], levels) {
  const first = atlas.userData.firstMip;
  levels.forEach((from, level) => {
    if (level < first) return;
    const { data, width } = atlas.mipmaps[level - first], n = CELL >> level;
    for (let y = 0; y < n; y++) data.set(from.subarray(y * n * 4, (y + 1) * n * 4), (((y0 >> level) + y) * width + (x0 >> level)) * 4);
  });
}

// Atlases of planets that were left, for the way back: decoding their pictures
// again takes the better part of a minute while a world is being built. Only the
// graphics card still has their pixels: whoever clears away what a planet leaves
// behind must let go of none that is marked `parked`.
const parked = [];
export function releaseTreeAtlas(atlas) {
  if (atlas.userData.gone || atlas.userData.parked) return;
  if (atlas.userData.firstMip > 0) { atlas.dispose(); return; }
  atlas.userData.parked = true; parked.push(atlas);
}

// On approach, put the next planet's leaves in the spare return slot
// while the nursery grows the crowns. Never evict a return trip for this,
// and never start a second atlas on tiers that discard it on departure.
export function prepareTreeAtlas(seed, { styles, weights }) {
  if (parked.length || materialBudget.leafMip || !texturesFed() || !webgpuPort('world-renderer')) return;
  releaseTreeAtlas(createTreeAtlas(seed, styles, weights));
}

// An atlas for the leaf styles of a planet's trees, by slot; `weights` say how
// much there is of each, and the commonest is asked for first. It can be used
// at once: cells hold a stand-in until their pictures arrive.
//
// userData: leafDetail   slopes (rg) and transmission (b) of the sprigs, weighted by
//                        their cover (a), over the right half at half the resolution
//           cellMean     per slot, mean linear colour of its opaque texels and the share opaque
//           small        the atlas in blocks of 32 texels: linear colour and cover
//           waiting      per slot, 1 until its picture is on the graphics card
//           ready        resolves when every picture that will come has
//           whole        whether they are all in
export function createTreeAtlas(seed, styles, weights = []) {
  const first = materialBudget.leafMip;
  const key = seed + ':' + first + ':' + styles.join(), at = parked.findIndex((atlas) => atlas.userData.key === key);
  const kept = at >= 0 ? parked.splice(at, 1)[0] : null;
  // (one is kept beside the one in use)
  while (parked.length > 1) parked.shift().dispose();
  if (kept) { kept.userData.parked = false; return kept; }
  const mipmaps = Array.from({ length: LEVELS - first }, (_, level) => {
    const width = ATLAS_SIZE >> (level + first), height = ATLAS_TALL >> (level + first);
    return { data: new Uint8Array(width * height * 4), width, height };
  });
  const atlas = new THREE.DataTexture(mipmaps[0].data, mipmaps[0].width, mipmaps[0].height, THREE.RGBAFormat);
  atlas.mipmaps = mipmaps;
  atlas.generateMipmaps = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.wrapS = THREE.ClampToEdgeWrapping;
  atlas.wrapT = THREE.RepeatWrapping;
  atlas.magFilter = THREE.LinearFilter;
  atlas.minFilter = THREE.LinearMipmapLinearFilter;
  atlas.anisotropy = 4;
  const half = CELL / 2, detail = new THREE.DataTexture(new Uint8Array(half * half * 4 * LEAF_SPRIGS * LEAF_SLOTS), half * LEAF_SPRIGS, half * LEAF_SLOTS);
  // flat, and letting through what the shader takes for ordinary, wherever nothing has been drawn
  const neutral = new Uint32Array(Uint8Array.of(128, 128, 168, 255).buffer)[0];
  new Uint32Array(detail.image.data.buffer).fill(neutral);
  detail.minFilter = THREE.LinearMipmapLinearFilter;
  detail.magFilter = THREE.LinearFilter;
  detail.generateMipmaps = true;
  sendTexture(detail, { keep: true });
  const sheets = new AbortController();
  const visible = () => !atlas.userData.parked;
  let disposed = false;
  atlas.addEventListener('dispose', () => { sheets.abort(); disposed = atlas.userData.gone = true; if (parked.includes(atlas)) parked.splice(parked.indexOf(atlas), 1); dropTexture(atlas); dropTexture(detail); detail.dispose(); });
  const n = ATLAS_SIZE / LEAF_BLOCK, m = ATLAS_TALL / LEAF_BLOCK, small = new Float32Array(n * m * 4);
  Object.assign(atlas.userData, { key, seed, firstMip: first, leafDetail: detail, cellMean: [], waiting: [], small: { data: small, n, m } });

  paintShrubBark(atlas, seed);
  const corners = (slot) => LEAVES[styles[slot]].cells.map((_, k) => (k < LEAF_SPRIGS ? sprigCorner(slot, k) : boughCorner(slot, k - LEAF_SPRIGS)));
  const slots = [...styles.keys()].filter((slot) => styles[slot]).sort((a, b) => (weights[b] || 0) - (weights[a] || 0));
  for (const slot of slots) {
    const { cells } = LEAVES[styles[slot]], at = corners(slot), mean = [0, 0, 0, 0];
    cells.forEach((cell, k) => {
      const blocks = blocksOf(cell), across = CELL / LEAF_BLOCK;
      standIn(atlas, at[k], blocks);
      blocks.forEach((block, i) => small.set(block, ((at[k][1] / LEAF_BLOCK + Math.floor(i / across)) * n + at[k][0] / LEAF_BLOCK + i % across) * 4));
      if (k >= LEAF_SPRIGS) return;
      for (let c = 0; c < 3; c++) mean[c] += cell.mean[c] * cell.mean[3];
      mean[3] += cell.mean[3];
    });
    atlas.userData.cellMean[slot] = [mean[0] / mean[3], mean[1] / mean[3], mean[2] / mean[3], mean[3] / LEAF_SPRIGS];
    atlas.userData.waiting[slot] = 1;
  }
  if (texturesFed()) {
    sendTexture(atlas, { keep: true, from: STAND_IN_LEVEL - first });
    sendTexture(atlas, { keep: true, parts: [[0, 0, STRIP >> first, ATLAS_TALL >> first]] });
  } else sendTexture(atlas);

  // Each kind goes up as it comes, where that can be done; elsewhere all go
  // together, once.
  let left = slots.length;
  const wear = (slot, here) => {
    const keep = --left > 0;
    atlas.userData.whole = !keep;
    if (texturesFed()) {
      if (!here) return; // it keeps its stand-in
      sendTexture(detail, { keep, parts: [[0, slot * half, half * LEAF_SPRIGS, half]] });
      sendTexture(atlas, { keep, parts: corners(slot).map(([x, y]) => [x >> first, y >> first, CELL >> first, CELL >> first]), arrived: () => { atlas.userData.waiting[slot] = 0; } });
    } else if (!keep) {
      sendTexture(detail);
      sendTexture(atlas, { arrived: () => atlas.userData.waiting.fill(0) });
    }
  };
  atlas.userData.ready = Promise.all(slots.map((slot) => leafPictures(styles[slot], LEVELS, sheets.signal, visible).then((pictures) => {
    if (disposed) return;
    const at = corners(slot);
    pictures?.forEach(({ levels, detail: slopes }, k) => {
      putPicture(atlas, at[k], levels);
      if (slopes) for (let y = 0; y < half; y++) detail.image.data.set(slopes.subarray(y * half * 4, (y + 1) * half * 4), ((slot * half + y) * half * LEAF_SPRIGS + k * half) * 4);
    });
    wear(slot, Boolean(pictures));
  }))).then(() => {
    if (disposed || !webgpuPort('world-renderer')) return;
    finishTexture(atlas);
    finishTexture(detail);
  });
  return atlas;
}

// Paint a grown tree's two side views and its view from overhead: the
// species' own crown clumps (normalised x across, y up, r radius) over a trunk.
// entry: { width, height, impostor: { clumps, footprint, trunk } }
export function paintImpostors(atlas, index, entry) {
  const data = atlas.mipmaps[0].data, cell = index % IMPOSTORS, seed = (atlas.userData.seed | 0) + index;
  if (!data || atlas.userData.gone) { entry.impostor.baked = null; return; } // sent off for good, by a renderer that has pictures of the trees instead; or its planet was left while the tree grew
  const first = atlas.userData.firstMip, size = SMALL >> first;
  const corner = (i) => smallCorner(i).map((v) => v >> first);
  const [x0, y0] = corner(cell), [x1, y1] = corner(IMPOSTORS + cell);
  const baked = entry.impostor.baked;
  if (baked && baked.first === first && baked.seed === seed) {
    // The two views travel stacked together but have separate cells on the card.
    for (let level = 0; level < baked.levels.length; level++) {
      const target = atlas.mipmaps[level], pixels = baked.levels[level], n = size >> level;
      for (let y = 0; y < n; y++) {
        const row = y * n * 4, below = row + n * n * 4;
        target.data.set(pixels.subarray(row, row + n * 4), (((y0 >> level) + y) * target.width + (x0 >> level)) * 4);
        target.data.set(pixels.subarray(below, below + n * 4), (((y1 >> level) + y) * target.width + (x1 >> level)) * 4);
      }
    }
  } else {
    drawImpostors(atlas, entry, seed, size, x0, y0, x1, y1);
  }
  entry.impostor.baked = null;
  sendTexture(atlas, { keep: !atlas.userData.whole, parts: [[x0, y0, size, size], [x1, y1, size, size]] });
}

// Growing the crown already needs a worker. Rasterise its silhouettes there too,
// so crossing the approach threshold only copies finished rows into the atlas.
export function bakeImpostors(entry, planetSeed, first) {
  const size = SMALL >> first, seed = (planetSeed | 0) + entry.impostor.index;
  const mipmaps = Array.from({ length: LEVELS - first }, (_, level) => {
    const width = size >> level;
    return { width, data: new Uint8Array(width * width * 8) };
  });
  drawImpostors({ mipmaps }, entry, seed, size, 0, 0, 0, size);
  return { first, seed, levels: mipmaps.map(mip => mip.data) };
}

function drawImpostors(atlas, entry, seed, size, x0, y0, x1, y1) {
  const { data, width: stride } = atlas.mipmaps[0];
  const { clumps, trunk, footprint: { x, z, span } } = entry.impostor;
  for (let side = 0; side < 2; side++) {
    const left = x0 + side * size / 2, painter = silhouettePainter(data, stride, left, y0, size / 2, size);
    painter.fill(120, 140, 105);
    painter.stem(trunk.top, trunk.halfWidth * 0.55, trunk.halfWidth * 0.4, 0.44);
    for (const clump of [...clumps].sort((a, b) => side ? b.x - a.x : a.z - b.z)) {
      painter.blob(side ? 0.5 + clump.z / entry.width : clump.x, clump.y, clump.r, 0.56 + 0.44 * clump.light,
        seed + Math.round(clump.x * 977), clump.r * entry.width / entry.height);
    }
    dilate(data, stride, left, y0, size / 2, size, 5);
  }
  const overhead = silhouettePainter(data, stride, x1, y1, size, size);
  overhead.fill(120, 140, 105);
  for (const clump of [...clumps].sort((a, b) => a.y - b.y)) {
    overhead.blob(0.5 + (clump.x - x) / span, 0.5 + (clump.z / entry.width - z) / span, clump.r / span, 0.52 + clump.y * 0.47, seed);
  }
  dilate(data, stride, x1, y1, size, size, 5);
  shrink(atlas, x0, y0, size, size);
  shrink(atlas, x1, y1, size, size);
}
