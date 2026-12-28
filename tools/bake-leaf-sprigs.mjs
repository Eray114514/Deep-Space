// Bakes the sprig cards of the trees, from scanned leaves or from grown ones.
//   node tools/bake-leaf-sprigs.mjs <directory of scans> [--only oak,birch]
//   node tools/bake-leaf-sprigs.mjs - --only hazel,robur      (these need no scans)
//
// Grown leaves (styles with `grown`): the sprigs of src/vegetation/procgen/leaf-sprig.js,
// the very ones that stand in the place of their cards close by, seen straight
// on.
//
// Real leaves (CC0 scans from ambientCG and Poly Haven, listed in
// assets/surfaces/leaf/SOURCES.md) are set on twigs grown in three
// dimensions the way each species sets them, bent, turned to the light and
// drawn straight on. Each style becomes one WebP: a column to a picture, and
// from top to bottom its colour, its cover, its normals with the light it
// lets through, and its own occlusion with its roughness. What the trees
// need to know before the pictures arrive (outline, mean colour, a coarse
// map of cover) goes into src/vegetation/leaf-catalog.js.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { makeRng } from '../src/rng.js';
import { EDGE_REACH, LEAF_PX, LEAF_SHAPES, SLOPE_REACH, TINT_REACH, drawLeafForm } from '../src/vegetation/procgen/leaf-form.js';
import { LEAF_SPRIGS, formOf, growLeafSprig, sprigMesh } from '../src/vegetation/procgen/leaf-sprig.js';

const sharp = createRequire(import.meta.url)('sharp');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const OUT = join(ROOT, 'assets/surfaces/leaf/');
const CELL = 512, INSET = 6, SS = 3, BLOCK = 32;
const NEAR = 4, BOUGH = 2;                      // pictures of a sprig, and of a whole bough for the distant levels
const args = process.argv.slice(2);
const scans = args[0];
const option = (name) => { const i = args.indexOf(name); return i > 0 ? args[i + 1] : null; };

const toLinear = (b) => { const c = b / 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
const toByte = (v) => { const c = Math.min(1, Math.max(0, v)); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)); };
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const add = (a, b, s = 1) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const turn = (v, k, angle) => {
  const c = Math.cos(angle), s = Math.sin(angle), kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
};

// ---- the scans ----
// `area` is the least share of the picture that counts as a leaf, `region` the
// part of it that is looked at, and `hub` where in its frame the stalk meets a
// leaf of many fingers (the others are held by their lowest point).
const acg = (id) => ({ colour: `${id}/${id}_2K-JPG_Color.jpg`, alpha: `${id}/${id}_2K-JPG_Opacity.jpg`,
  normal: `${id}/${id}_2K-JPG_NormalGL.jpg`, rough: `${id}/${id}_2K-JPG_Roughness.jpg` });
const poly = (id, part) => ({ colour: `ph/${id}__${part}_diff.jpg`, alpha: `ph/${id}__${part}_alpha.png`,
  normal: `ph/${id}__${part}_nor_gl.jpg`, rough: `ph/${id}__${part}_rough.jpg` });
const SCANS = {
  oak: { ...acg('LeafSet016') },
  hornbeam: { ...acg('LeafSet014') },
  beech: { ...acg('LeafSet024') },
  lilac: { ...acg('LeafSet004') },
  serrate: { ...acg('LeafSet001') },
  narrow: { ...acg('LeafSet013') },
  laurel: { ...acg('LeafSet022') },
  island: { ...poly('island_tree_02', 'leaves') },
  palmate: { ...poly('pachira_aquatica_01', 'leaves'), hub: [0.61, 0.66] },
  fir: { ...poly('fir_tree_01', 'twig'), area: 0.002, region: [0.16, 0, 1, 0.85] },
};

async function raw(file, channels) {
  let image = sharp(join(scans, file));
  image = channels === 1 ? image.greyscale() : image.removeAlpha().toColourspace('srgb');
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  if (info.channels !== channels) {
    const out = new Uint8Array(info.width * info.height * channels);
    for (let i = 0; i < info.width * info.height; i++) for (let c = 0; c < channels; c++) out[i * channels + c] = data[i * info.channels + Math.min(c, info.channels - 1)];
    return { data: out, w: info.width, h: info.height };
  }
  return { data, w: info.width, h: info.height };
}

const loaded = new Map();
async function loadScan(name) {
  if (loaded.has(name)) return loaded.get(name);
  const spec = SCANS[name];
  const [colour, alpha, normal, rough] = await Promise.all([raw(spec.colour, 3), raw(spec.alpha, 1), raw(spec.normal, 3), raw(spec.rough, 1)]);
  const { w, h } = colour;
  // connected pieces of the cover, found at a quarter of the size
  const Q = 4, qw = Math.floor(w / Q), qh = Math.floor(h / Q), label = new Int32Array(qw * qh), pieces = [];
  const region = spec.region || [0, 0, 1, 1];
  const solid = (x, y) => x >= region[0] * qw && x < region[2] * qw && y >= region[1] * qh && y < region[3] * qh
    && alpha.data[(y * Q + 1) * w + x * Q + 1] > 110;
  for (let y = 0; y < qh; y++) for (let x = 0; x < qw; x++) {
    if (label[y * qw + x] || !solid(x, y)) continue;
    const id = pieces.length + 1, stack = [y * qw + x], piece = { x0: x, x1: x, y0: y, y1: y, n: 0 };
    label[y * qw + x] = id;
    while (stack.length) {
      const k = stack.pop(), cx = k % qw, cy = (k - cx) / qw;
      piece.n++; piece.x0 = Math.min(piece.x0, cx); piece.x1 = Math.max(piece.x1, cx); piece.y0 = Math.min(piece.y0, cy); piece.y1 = Math.max(piece.y1, cy);
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const nx = cx + i, ny = cy + j;
        if (nx < 0 || ny < 0 || nx >= qw || ny >= qh || label[ny * qw + nx] || !solid(nx, ny)) continue;
        label[ny * qw + nx] = id; stack.push(ny * qw + nx);
      }
    }
    pieces.push({ ...piece, id });
  }
  const big = pieces.filter((p) => p.n > (spec.area || 0.008) * qw * qh);
  big.sort((a, b) => Math.round((a.y0 - b.y0) / (qh * 0.12)) || a.x0 - b.x0);
  // the mean colour of the set: every leaf is stored as its ratio to it
  const mean = [0, 0, 0]; let count = 0;
  const leaves = big.map((p) => {
    const x0 = Math.max(0, p.x0 * Q - 6), y0 = Math.max(0, p.y0 * Q - 6), x1 = Math.min(w, p.x1 * Q + 10), y1 = Math.min(h, p.y1 * Q + 10);
    const lw = x1 - x0, lh = y1 - y0;
    const px = new Float32Array(lw * lh * 8); // r g b a nx ny rough lum
    for (let y = 0; y < lh; y++) for (let x = 0; x < lw; x++) {
      const s = (y0 + y) * w + x0 + x, o = (y * lw + x) * 8;
      const near = label[Math.min(qh - 1, Math.floor((y0 + y) / Q)) * qw + Math.min(qw - 1, Math.floor((x0 + x) / Q))];
      let own = near === p.id;
      if (!own) for (let j = -1; j <= 1 && !own; j++) for (let i = -1; i <= 1 && !own; i++) {
        const ly = Math.floor((y0 + y) / Q) + j, lx = Math.floor((x0 + x) / Q) + i;
        if (lx >= 0 && ly >= 0 && lx < qw && ly < qh && label[ly * qw + lx] === p.id) own = true;
      }
      const a = own ? alpha.data[s] / 255 : 0;
      const r = toLinear(colour.data[s * 3]), g = toLinear(colour.data[s * 3 + 1]), b = toLinear(colour.data[s * 3 + 2]);
      px[o] = r; px[o + 1] = g; px[o + 2] = b; px[o + 3] = a;
      px[o + 4] = normal.data[s * 3] / 127.5 - 1; px[o + 5] = normal.data[s * 3 + 1] / 127.5 - 1; px[o + 6] = rough.data[s] / 255;
      if (a > 0.9) { mean[0] += r; mean[1] += g; mean[2] += b; count++; }
    }
    // ends of the leaf: where its stalk leaves the picture and where its tip is
    const row = (from, to) => { let sx = 0, n = 0; for (let y = from; y !== to; y += Math.sign(to - from)) { for (let x = 0; x < lw; x++) if (px[(y * lw + x) * 8 + 3] > 0.5) { sx += x; n++; } if (n > lw * 0.01 + 2) return [sx / n, y]; } return [lw / 2, from]; };
    const tip = row(0, lh - 1), base = spec.hub ? [lw * spec.hub[0], lh * spec.hub[1]] : row(lh - 1, 0);
    // how far the blade reaches back past its stalk, in lengths
    const back = spec.hub ? (lh - base[1]) / Math.hypot(tip[0] - base[0], tip[1] - base[1]) : 0.02;
    return { px, w: lw, h: lh, base, tip, back };
  });
  for (let c = 0; c < 3; c++) mean[c] /= Math.max(1, count);
  for (const leaf of leaves) {
    // box mips, colours weighted by cover, so a small leaf is not sampled at random
    for (let i = 0; i < leaf.px.length; i += 8) {
      for (let c = 0; c < 3; c++) leaf.px[i + c] = Math.min(2.6, leaf.px[i + c] / Math.max(1e-4, mean[c]));
      leaf.px[i + 7] = (leaf.px[i] * 0.2126 + leaf.px[i + 1] * 0.7152 + leaf.px[i + 2] * 0.0722);
    }
    leaf.mips = [leaf];
    for (let level = leaf; Math.min(level.w, level.h) > 24;) {
      const mw = level.w >> 1, mh = level.h >> 1, px = new Float32Array(mw * mh * 8);
      for (let y = 0; y < mh; y++) for (let x = 0; x < mw; x++) {
        const o = (y * mw + x) * 8; let a = 0;
        for (let k = 0; k < 4; k++) {
          const s = ((y * 2 + (k >> 1)) * level.w + x * 2 + (k & 1)) * 8, wgt = level.px[s + 3] + 1e-4;
          for (let c = 0; c < 8; c++) if (c !== 3) px[o + c] += level.px[s + c] * wgt;
          a += wgt;
        }
        for (let c = 0; c < 8; c++) if (c !== 3) px[o + c] /= a;
        px[o + 3] = a / 4;
      }
      level = { px, w: mw, h: mh };
      leaf.mips.push(level);
    }
  }
  const scan = { leaves, mean };
  loaded.set(name, scan);
  return scan;
}

// ---- drawing ----
class Canvas {
  constructor(spanX, spanY) {
    this.n = CELL * SS;
    const n2 = this.n * this.n;
    this.sx = (CELL - 2 * INSET) * SS / spanX; this.sy = (CELL - 2 * INSET) * SS / spanY;
    this.z = new Float32Array(n2).fill(-1e9);
    this.data = new Float32Array(n2 * 8);     // r g b trans nx ny rough kind
    this.layers = new Uint8Array(n2);
  }
  x(v) { return this.n / 2 + v * this.sx; }
  y(v) { return INSET * SS + v * this.sy; }
  // corners: [x, y, z, ...attributes]; shade(attributes, out) returns false where there is nothing
  triangle(a, b, c, shade) {
    const ax = this.x(a[0]), ay = this.y(a[1]), bx = this.x(b[0]), by = this.y(b[1]), cx = this.x(c[0]), cy = this.y(c[1]);
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-6) return;
    const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(this.n - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
    const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(this.n - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
    const at = new Float64Array(a.length - 3), out = new Float32Array(8);
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const x = px + 0.5, y = py + 0.5;
      const u = ((bx - x) * (cy - y) - (by - y) * (cx - x)) / area, v = ((cx - x) * (ay - y) - (cy - y) * (ax - x)) / area, w = 1 - u - v;
      if (u < 0 || v < 0 || w < 0) continue;
      const z = a[2] * u + b[2] * v + c[2] * w, k = py * this.n + px;
      for (let i = 0; i < at.length; i++) at[i] = a[i + 3] * u + b[i + 3] * v + c[i + 3] * w;
      if (!shade(at, out)) continue;
      if (this.layers[k] < 255) this.layers[k]++;
      if (z <= this.z[k]) continue;
      this.z[k] = z;
      this.data.set(out, k * 8);
    }
  }
}

// One scanned leaf as a bent sheet. dir: from stalk to tip; up: the way its
// face looks; droop bends the blade down along its length, fold lifts its
// halves, cup curls its edges.
const SA = 9, SC = 6;
function drawLeaf(canvas, scan, leaf) {
  const { base, dir, up, length, tint, droop, fold, wave, squash = 1, shift = 0 } = leaf;
  const Lpx = Math.hypot(scan.tip[0] - scan.base[0], scan.tip[1] - scan.base[1]);
  const ax = (scan.tip[0] - scan.base[0]) / Lpx, ay = (scan.tip[1] - scan.base[1]) / Lpx; // pixels, y down
  let left = 0, right = 0;
  for (const [x, y] of [[0, 0], [scan.w, 0], [0, scan.h], [scan.w, scan.h]]) {
    const t = ((x - scan.base[0]) * -ay + (y - scan.base[1]) * ax) / Lpx;
    left = Math.min(left, t); right = Math.max(right, t);
  }
  const scale = length / Lpx * canvas.sy;       // canvas texels to a scan texel
  const level = scan.mips[Math.min(scan.mips.length - 1, Math.max(0, Math.floor(Math.log2(1 / Math.max(1e-3, scale)))))];
  const factor = scan.w / level.w;
  const side0 = norm(cross(dir, up)), face0 = cross(side0, dir);
  const at = (s, t) => {
    // the midrib is an arc: `droop` radians from end to end
    const angle = -droop * s, along = droop ? Math.sin(-angle) / droop : s, sink = droop ? (Math.cos(angle) - 1) / droop : 0;
    const across = t * squash, lift = Math.abs(across) * Math.sin(fold) + wave * Math.sin(s * 9 + shift) * across;
    const local = add(add(add(base, dir, along * length), face0, (sink + lift) * length), side0, across * Math.cos(fold) * length);
    return local;
  };
  const grid = [];
  for (let i = 0; i <= SA; i++) for (let j = 0; j <= SC; j++) {
    const s = -scan.back + (1.02 + scan.back) * i / SA, t = left + (right - left) * j / SC;
    const p = at(s, t), e = 0.02;
    const T = norm(add(at(s + e, t), at(s - e, t), -1)), B = norm(add(at(s, t + e), at(s, t - e), -1));
    let N = norm(cross(B, T)); if (dot(N, face0) < 0) N = [-N[0], -N[1], -N[2]];
    grid.push([...p, scan.base[0] + (ax * s - ay * t) * Lpx, scan.base[1] + (ay * s + ax * t) * Lpx, ...N, ...T, ...B, s]);
  }
  const px = level.px, W = level.w, H = level.h;
  const shade = (a, out) => {
    const u = a[0] / factor - 0.5, v = a[1] / factor - 0.5;
    const x = Math.floor(u), y = Math.floor(v), fx = u - x, fy = v - y;
    if (x < 0 || y < 0 || x + 1 >= W || y + 1 >= H) return false;
    const o = (y * W + x) * 8, o2 = o + W * 8;
    const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
    const get = (c) => px[o + c] * w00 + px[o + 8 + c] * w10 + px[o2 + c] * w01 + px[o2 + 8 + c] * w11;
    if (get(3) < 0.5) return false;
    let nx = a[2], ny = a[3], nz = a[4];
    // the scan's normals are along the picture's own x and up; B runs across it and T up it
    const mx = get(4), my = get(5), tx = -mx * ay - my * ax, ta = mx * ax - my * ay;
    const k = 1.25;
    nx += k * (a[8] * tx + a[5] * ta); ny += k * (a[9] * tx + a[6] * ta); nz += k * (a[10] * tx + a[7] * ta);
    const back = nz < 0 ? -1 : 1, inv = back / Math.hypot(nx, ny, nz);
    const lum = get(7);
    out[0] = get(0) * tint[0]; out[1] = get(1) * tint[1]; out[2] = get(2) * tint[2];
    if (back < 0) for (let c = 0; c < 3; c++) out[c] = out[c] * 0.55 + 0.62 * tint[c]; // the paler, duller underside
    out[3] = clamp(0.3 + 0.5 * lum); // pale tissue between the veins lets the light through
    out[4] = nx * inv; out[5] = ny * inv; out[6] = clamp(get(6) + (back < 0 ? 0.15 : 0)); out[7] = 1;
    return true;
  };
  for (let i = 0; i < SA; i++) for (let j = 0; j < SC; j++) {
    const a = grid[i * (SC + 1) + j], b = grid[i * (SC + 1) + j + 1], c = grid[(i + 1) * (SC + 1) + j + 1], d = grid[(i + 1) * (SC + 1) + j];
    canvas.triangle(a, b, c, shade); canvas.triangle(a, c, d, shade);
  }
}

// A twig as a rounded ribbon. Its colour is that of bark once the tint of the
// leaves has been taken off, for the card is multiplied by that.
const TWIG = [1.42, 0.74, 1.9], STALK = [1.12, 1.02, 1.05];
function drawTwig(canvas, points, r0, r1, colour) {
  const A = 5, rows = points.map((p, i) => {
    const d = norm(add(points[Math.min(points.length - 1, i + 1)], points[Math.max(0, i - 1)], -1));
    const flat = norm([-d[1], d[0], 0]), r = r0 + (r1 - r0) * i / (points.length - 1);
    return Array.from({ length: A }, (_, j) => {
      const c = j / (A - 1) * 2 - 1, up = Math.sqrt(1 - c * c);
      return [p[0] + flat[0] * c * r, p[1] + flat[1] * c * r, p[2] + up * r, flat[0] * c, flat[1] * c, i * 3.1 + c];
    });
  });
  const shade = (a, out) => {
    const grain = 0.9 + 0.16 * Math.sin(a[2] * 23.7) * Math.sin(a[2] * 7.1);
    out[0] = colour[0] * grain; out[1] = colour[1] * grain; out[2] = colour[2] * grain;
    out[3] = 0.05; out[4] = a[0] * 0.9; out[5] = a[1] * 0.9; out[6] = 0.85; out[7] = 2;
    return true;
  };
  for (let i = 0; i + 1 < rows.length; i++) for (let j = 0; j + 1 < A; j++) {
    canvas.triangle(rows[i][j], rows[i][j + 1], rows[i + 1][j + 1], shade);
    canvas.triangle(rows[i][j], rows[i + 1][j + 1], rows[i + 1][j], shade);
  }
}

// ---- leaves that are grown ----
// The maps of a kind of leaf, unpacked, with their mips.
const forms = new Map();
function formsOf(kind) {
  if (forms.has(kind)) return forms.get(kind);
  const all = Array.from({ length: LEAF_SHAPES }, (_, individual) => {
    const { relief, tint } = drawLeafForm(kind, individual), px = new Float32Array(LEAF_PX * LEAF_PX * 8);
    for (let k = 0; k < LEAF_PX * LEAF_PX; k++) {
      const r = (c) => relief[k * 4 + c] / 255, t = (c) => tint[k * 4 + c] / 255;
      px.set([(r(0) - 0.5) * 2 * SLOPE_REACH, (r(1) - 0.5) * 2 * SLOPE_REACH, r(2), (r(3) - 0.5) * 2 * EDGE_REACH,
        ...[0, 1, 2].map((c) => t(c) ** 2 * TINT_REACH), t(3)], k * 8);
    }
    const mips = [{ px, n: LEAF_PX }];
    while (mips.at(-1).n > 32) {
      const from = mips.at(-1), n = from.n >> 1, out = new Float32Array(n * n * 8);
      for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) for (let c = 0; c < 8; c++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) sum += from.px[((y * 2 + (k >> 1)) * from.n + x * 2 + (k & 1)) * 8 + c];
        out[(y * n + x) * 8 + c] = sum / 4;
      }
      mips.push({ px: out, n });
    }
    return { mips };
  });
  forms.set(kind, all);
  return all;
}
const mixed = (a, b, t) => a + (b - a) * t;
const smoothstep = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
// A usual leaf in the sun, against which the picture's colours are ratios. The
// faces, ages and woods are those of the leaf shader (leaf-wgsl.js).
const USUAL = [0.05, 0.087, 0.013], GREY = 0.2126 * USUAL[0] + 0.7152 * USUAL[1] + 0.0722 * USUAL[2];
const UNDER = USUAL.map((v) => (mixed(GREY, v, 0.72) * 1.42 + 0.01) / v);
const BARK = [1.05, 0.74, 0.5].map((v, i) => v * (0.45 * GREY + 0.045) / USUAL[i]), GROWN_STALK = [1.5, 1.12, 0.8];
// A sprig set down in the picture: `put` takes its points to metres on the
// card, `lay` its directions; `light` is how far forward it hangs.
function drawGrown(canvas, kind, variant, level, metres, put, lay, light) {
  const mesh = sprigMesh(growLeafSprig(kind, variant), level), all = formsOf(formOf(kind));
  const texels = (LEAF_SPRIGS[kind].blade[1] * metres / LEAF_SPRIGS[kind].span) * canvas.sy;
  const mip = clamp(Math.round(Math.log2(LEAF_PX * 0.9 / Math.max(1, texels))), 0, 4);
  let map = null, tint = null, wooden = 0;
  const got = new Float32Array(8);
  const shade = (a, out) => {
    let nx = a[2], ny = a[3], nz = a[4];
    const back = nz < 0 ? -1 : 1;
    if (wooden) {
      const inv = back / Math.hypot(nx, ny, nz), grain = 0.94 + 0.12 * Math.sin(a[1] * 190 + a[0] * 6);
      for (let c = 0; c < 3; c++) out[c] = tint[c] * grain;
      out[3] = 0.05; out[4] = nx * inv; out[5] = ny * inv; out[6] = 0.85; out[7] = 2;
      return true;
    }
    const u = clamp(a[0] * map.n - 0.5, 0, map.n - 1.001), v = clamp(a[1] * map.n - 0.5, 0, map.n - 1.001);
    const x = Math.floor(u), y = Math.floor(v), fx = u - x, fy = v - y, o = (y * map.n + x) * 8, q = o + map.n * 8;
    for (let c = 0; c < 8; c++) got[c] = (map.px[o + c] * (1 - fx) + map.px[o + 8 + c] * fx) * (1 - fy) + (map.px[q + c] * (1 - fx) + map.px[q + 8 + c] * fx) * fy;
    if (got[3] < 0) return false;
    // bladeNormal of the shader: along the midrib, and across it
    const g = norm([nx, ny, nz]), t = [a[5], a[6], a[7]], along = norm(add(t, g, -dot(t, g))), across = cross(along, g);
    [nx, ny, nz] = add(add(g, across, -got[0]), along, -got[1]);
    const inv = back / Math.hypot(nx, ny, nz);
    for (let c = 0; c < 3; c++) out[c] = tint[c] * (back > 0 ? got[4 + c] : UNDER[c] * mixed(1, got[4 + c], 0.8)) * light;
    out[3] = clamp(got[2] * got[2] * 1.02); out[4] = nx * inv; out[5] = ny * inv; out[6] = clamp(back > 0 ? got[7] : Math.max(got[7], 0.78)); out[7] = 1;
    return true;
  };
  const corner = (i) => {
    const at = (list, n) => list.slice(i * n, i * n + n);
    return [...put(at(mesh.position, 3)), ...at(mesh.uv, 2), ...lay(at(mesh.normal, 3)), ...lay(at(mesh.along, 3))];
  };
  const corners = Array.from({ length: mesh.position.length / 3 }, (_, i) => corner(i));
  for (let k = 0; k < mesh.index.length; k += 3) {
    const i = mesh.index[k], shape = mesh.kind[i * 4], age = mesh.kind[i * 4 + 1] / 255;
    wooden = shape > 200;
    // (leaves that clasp their shoot hide the wood of it: what shows between them is the pale foot of a leaf)
    if (shape === 255) tint = LEAF_SPRIGS[kind].clasped ? [1.25, 1.1, 1.05] : BARK;
    else {
      const seed = mesh.hinge[i * 4 + 3], hue = (seed + 0.31) % 1 - 0.5, old = smoothstep(0.1, 0.75, age);
      tint = [1.75, 1.35, 1.05].map((v, c) => mixed(v, 1, old) * (1 + 0.34 * [0.7, 0.4, -0.6][c] * hue) * (wooden ? GROWN_STALK[c] : 1));
      if (!wooden) map = all[shape % LEAF_SHAPES].mips[mip];
    }
    canvas.triangle(corners[i], corners[mesh.index[k + 1]], corners[mesh.index[k + 2]], shade);
  }
  return mesh.leaves;
}
// A bough: sprigs along a crooked branch and its arms, turned about their own
// wood and hung before and behind each other, small ones toward its end.
function drawBough(canvas, S, rng) {
  const signed = () => rng() * 2 - 1, half = S.span * S.wide, tall = S.span * 2, r = LEAF_SPRIGS[S.grown].radius[0] * 1.7;
  const wood = [], hung = [];
  let at = [0, 0, 0], way = norm([signed() * 0.1, 1, 0]), side = rng() < 0.5 ? 1 : -1;
  const steps = 14, points = [at], bow = signed() * 0.03;
  for (let i = 0; i < steps; i++) {
    way = norm(add(turn(way, [0, 0, 1], bow + signed() * 0.11), [-at[0] * 0.5, 0.1, signed() * 0.04]));
    at = add(at, way, tall * 0.66 / steps); points.push(at);
  }
  wood.push({ points, r0: r, r1: r * 0.4 });
  hung.push({ base: at, way, size: 0.68 + 0.1 * rng(), z: 0 });
  for (let k = 0; k < S.boughs; k++) {
    const t = 0.1 + 0.84 * (k + 0.7 * rng()) / S.boughs, i = Math.min(steps - 1, Math.floor(t * steps)), from = points[i], axis = norm(add(points[i + 1], from, -1));
    if (rng() > 0.16) side = -side;
    const out = norm(add(turn(axis, [0, 0, 1], -side * (0.62 + 0.5 * rng())), [0, 0, signed() * 0.3])), z = signed() * 0.09;
    const arm = S.span * (0.46 - 0.36 * t) * (0.4 + 0.8 * rng()), size = (1.06 - 0.3 * t) * (0.76 + 0.3 * rng());
    const elbow = add(add(from, out, arm * 0.5), [0, arm * 0.03, z * 0.5]), end = add(add(from, out, arm), [0, arm * 0.1, z]);
    wood.push({ points: [from, elbow, end], r0: r * 0.55, r1: r * 0.4 });
    hung.push({ base: end, way: norm(add(end, elbow, -1)), size, z });
    if (arm > S.span * 0.24) hung.push({ base: elbow, way: turn(out, [0, 0, 1], (rng() < 0.5 ? 1 : -1) * 0.8), size: size * 0.74, z: z * 0.5 });
    // short shoots near the stem, behind the rest: a bough is not bare inside
    if (rng() < 0.8) hung.push({ base: add(from, out, arm * 0.16), way: norm(add(out, axis, 0.2 + 0.9 * rng())), size: 0.5 + 0.2 * rng(), z: -0.12 - 0.05 * rng() });
  }
  for (const { points: p, r0, r1 } of wood) drawTwig(canvas, smooth(p), r0, r1, BARK);
  let leaves = 0;
  hung.forEach(({ base, way: along, size, z }, k) => {
    const up = norm([along[0], along[1], 0]), across = [up[1], -up[0], 0], variant = Math.floor(rng() * NEAR), flip = rng() < 0.5 ? -1 : 1, roll = signed() * 0.6, tip = signed() * 0.35;
    const lay = (v) => {
      let [x, y, d] = [v[0] * flip, v[1], v[2]];
      [x, d] = [x * Math.cos(roll) - d * Math.sin(roll), x * Math.sin(roll) + d * Math.cos(roll)];
      [y, d] = [y * Math.cos(tip) - d * Math.sin(tip), y * Math.sin(tip) + d * Math.cos(tip)];
      return [across[0] * x + up[0] * y, across[1] * x + up[1] * y, d];
    };
    const metres = S.span * size;
    let fit = 1;
    // what would hang over the edge of the card is drawn in
    const reach = [[0, 1, 0], [0.44, 0.6, 0], [-0.44, 0.6, 0], [0.4, 0.3, 0], [-0.4, 0.3, 0]].map((p) => lay(p).map((v) => v * metres));
    for (const p of reach) {
      const x = base[0] + p[0], y = base[1] + p[1];
      if (Math.abs(x) > half - 0.01) fit = Math.min(fit, (half - 0.01 - Math.abs(base[0])) / Math.max(1e-3, Math.abs(p[0])));
      if (y > tall - 0.01) fit = Math.min(fit, (tall - 0.01 - base[1]) / Math.max(1e-3, p[1]));
      if (y < 0.004) fit = Math.min(fit, (base[1] - 0.004) / Math.max(1e-3, -p[1]));
    }
    if (fit < 0.42) return;
    leaves += drawGrown(canvas, S.grown, variant, 1, metres * fit, (p) => add(base, lay(p), metres * fit), lay, 1 + 1.3 * z + 0.12 * signed());
  });
  return leaves;
}

// ---- how each species sets its leaves ----
// Lengths in metres. `span` is what the card covers along its twig (the
// habit's leaves.size), `wide` its width as a share of that (leaves.width).
//   leaf     length of the blade; `petiole` that of its stalk
//   gap      metres between leaves along a shoot
//   set      'alternate' (two ranks), 'spiral', 'opposite', 'pinnate' (a
//            stalk of paired leaflets), 'spray' (each scan is a whole twig)
//   bunch    how far the leaves crowd to the end of their shoot
//   shoots   side shoots of the sprig, their length as a share of the span,
//            and their angle to it
//   open     angle of a leaf to its shoot
//   tilt     how far leaves turn out of the plane of the sprig
//   bright   mean brightness of the pictures
//   boughs   branches of a bough (none: a palm's frond stays as it is); `frond`
//            for the flat ones of a conifer
//   grown    a kind of src/vegetation/procgen/leaf-sprig.js, which has all the rest
const STYLES = {
  hazel: { grown: 'hazel', span: LEAF_SPRIGS.hazel.span, wide: 0.94, bright: 0.348, boughs: 12 },
  robur: { grown: 'oak', span: LEAF_SPRIGS.oak.span, wide: 0.94, bright: 0.405, boughs: 9 },
  fagus: { grown: 'beech', span: LEAF_SPRIGS.beech.span, wide: 0.94, bright: 0.348, boughs: 10 },
  betula: { grown: 'birch', span: LEAF_SPRIGS.birch.span, wide: 0.9, bright: 0.374, boughs: 8 },
  hopea: { grown: 'hopea', span: LEAF_SPRIGS.hopea.span, wide: 0.96, bright: 0.413, boughs: 8 },
  schefflera: { grown: 'schefflera', span: LEAF_SPRIGS.schefflera.span, wide: 0.96, bright: 0.371, boughs: 8 },
  dracaena: { grown: 'dracaena', span: LEAF_SPRIGS.dracaena.span, wide: 0.96, bright: 0.42, boughs: 0 },
  aloe: { grown: 'aloe', span: LEAF_SPRIGS.aloe.span, wide: 0.96, bright: 0.42, boughs: 0 },
  groundsel: { grown: 'groundsel', span: LEAF_SPRIGS.groundsel.span, wide: 0.96, bright: 0.42, boughs: 0 },
  oak: { scans: ['oak'], span: 0.68, wide: 0.94, leaf: 0.115, petiole: 0.008, gap: 0.018, set: 'spiral', bunch: 0.45, shoots: 8, reach: 0.44, angle: 0.85, open: 0.95, tilt: 0.5, droop: 0.5, fold: 0.16, r: 0.0032, bright: 0.405, boughs: 9 },
  ash: { scans: ['serrate'], span: 0.7, wide: 0.94, leaf: 0.092, petiole: 0.05, gap: 0.08, set: 'pinnate', leaflets: 4, bunch: 0.2, shoots: 5, reach: 0.4, angle: 0.8, open: 0.85, tilt: 0.36, droop: 0.4, fold: 0.2, squash: 0.74, r: 0.0036, bright: 0.369, boughs: 8 },
  beech: { scans: ['beech'], span: 0.7, wide: 0.94, leaf: 0.086, petiole: 0.008, gap: 0.026, set: 'alternate', bunch: 0.08, shoots: 11, reach: 0.48, angle: 0.88, open: 0.82, tilt: 0.3, droop: 0.35, fold: 0.18, r: 0.0026, bright: 0.348, boughs: 10 },
  birch: { scans: ['hornbeam'], span: 0.56, wide: 0.9, leaf: 0.063, petiole: 0.014, gap: 0.0165, set: 'spiral', bunch: 0.1, shoots: 11, reach: 0.48, angle: 0.62, open: 0.8, tilt: 0.75, droop: 0.4, fold: 0.22, squash: 1.12, r: 0.0017, bright: 0.374, boughs: 11 },
  aspen: { scans: ['lilac'], span: 0.56, wide: 0.92, leaf: 0.075, petiole: 0.016, gap: 0.0185, set: 'spiral', bunch: 0.2, shoots: 9, reach: 0.46, angle: 0.75, open: 0.95, tilt: 0.85, droop: 0.3, fold: 0.14, squash: 1.16, r: 0.0022, bright: 0.370, boughs: 11 },
  spruce: { scans: ['fir'], pick: [0, 1, 4, 5], span: 0.8, wide: 0.92, leaf: 0.24, petiole: 0, gap: 0.0225, set: 'spray', bunch: 0, shoots: 0, reach: 0, angle: 0, open: 0.92, tilt: 0.25, droop: 0.35, fold: 0, r: 0.004, bright: 0.396, boughs: 13, frond: true },
  willow: { scans: ['narrow'], pick: [0, 1, 3], span: 1, wide: 0.55, leaf: 0.12, petiole: 0.006, gap: 0.014, set: 'spiral', bunch: 0, shoots: 6, reach: 0.5, angle: 0.42, open: 0.55, tilt: 0.7, droop: 0.5, fold: 0.2, squash: 0.8, r: 0.0022, bright: 0.416, boughs: 10, frond: true },
  palm: { scans: ['narrow'], pick: [0, 3], span: 1.1, wide: 1.3, leaf: 0.62, petiole: 0, gap: 0.036, set: 'opposite', bunch: 0, shoots: 0, reach: 0, angle: 0, open: 0.98, tilt: 0.3, droop: 0.75, fold: 0.42, squash: 0.36, r: 0.009, bright: 0.432, boughs: 0 },
  fig: { scans: ['laurel', 'island'], pick: [1, 2, 4, 5, 7, 9], span: 0.88, wide: 0.96, leaf: 0.19, petiole: 0.03, gap: 0.0235, set: 'spiral', bunch: 0.45, shoots: 7, reach: 0.42, angle: 0.8, open: 0.95, tilt: 0.45, droop: 0.55, fold: 0.18, r: 0.005, bright: 0.413, boughs: 9 },
  kapok: { scans: ['palmate'], pick: [0, 1, 2, 3], span: 1.08, wide: 0.96, leaf: 0.165, petiole: 0.1, gap: 0.036, set: 'spiral', bunch: 0.35, shoots: 6, reach: 0.4, angle: 0.8, open: 0.9, tilt: 0.45, droop: 0.4, fold: 0.05, r: 0.006, bright: 0.371, boughs: 8 },
};
const GOLDEN = 2.399963;

// Leaves and twigs of one picture, stalk at the origin, growing along +y and
// lit from +z. A bough branches unevenly and carries its leaves in tufts at the
// ends, some in front of others and some in their shade, with the sky between
// them: from a distance those gaps are what tells it from one large leaf. A
// conifer's is a flat frond, its side shoots dressed all along.
function growSprig(style, rng, scanOf, scale) {
  const S = STYLES[style], leaves = [], twigs = [];
  const signed = () => rng() * 2 - 1;
  const halfWidth = S.span * scale * S.wide / 2, tall = S.span * scale;
  const inside = (p, r) => Math.abs(p[0]) < halfWidth - r && p[1] > r * 0.3 && p[1] < tall - r;
  const addLeaf = (at, along, k, side, reach = 1) => {
    // up is the light; the blade leaves its shoot at `open` and turns its face up
    const spin = S.set === 'spiral' ? k * GOLDEN + signed() * 0.5 : side > 0 ? 0 : Math.PI;
    const flat = norm([along[1], -along[0], 0]);
    const rank = [flat[0] * Math.cos(spin), flat[1] * Math.cos(spin), Math.sin(spin) * 0.55];
    const open = S.open * (0.8 + 0.4 * rng());
    let dir = norm(add([along[0] * Math.cos(open), along[1] * Math.cos(open), along[2] * Math.cos(open) + 0.06 * signed()], rank, Math.sin(open)));
    dir = norm([dir[0], dir[1], dir[2] * 0.5 - 0.06]);
    const lift = norm([signed() * S.tilt, signed() * S.tilt, 1]);
    const up = norm(add(lift, dir, -dot(lift, dir)));
    const length = S.leaf * (0.74 + 0.42 * rng()) * reach;
    const stalk = add(at, dir, S.petiole * (0.7 + 0.6 * rng()));
    if (!inside(add(stalk, dir, length), 0.004) || !inside(stalk, 0.002)) return;
    if (S.petiole > 0.004) twigs.push({ points: [at, add(add(at, stalk, 1), [0, 0, 0.0015]).map((v, i) => (i < 2 ? v / 2 : v / 2)), stalk], r0: S.r * 0.32, r1: S.r * 0.26, colour: STALK });
    const light = 0.66 + 0.68 * rng(), warm = signed() * 0.09;
    leaves.push({ scan: scanOf(rng), base: stalk, dir, up, length, tint: [light * (1 + warm), light, light * (1 - warm)],
      droop: S.droop * (0.5 + rng()), fold: S.fold * (0.4 + 1.2 * rng()), wave: 0.05 * rng(), squash: S.squash ?? 1, shift: rng() * 6 });
  };
  const shoot = (from, heading, length, r, order, depth) => {
    const steps = Math.max(4, Math.round(length / 0.045)), points = [from];
    let d = heading, p = from;
    const bow = signed() * 0.42 / steps;
    for (let i = 0; i < steps; i++) {
      d = norm(add(turn(d, [0, 0, 1], bow + signed() * 0.05), [0, 0, (order ? -0.02 : 0) + signed() * 0.02]));
      p = add(p, d, length / steps);
      points.push(p);
    }
    twigs.push({ points, r0: r, r1: r * 0.42, colour: TWIG });
    const place = (t) => { const f = clamp(t) * steps, i = Math.min(steps - 1, Math.floor(f)); return { p: points[i].map((v, c) => v + (points[i + 1][c] - v) * (f - i)), d: norm(add(points[i + 1], points[i], -1)) }; };
    return { place, length, depth };
  };
  const dress = (s, bare) => {
    const n = Math.max(2, Math.round(s.length * (1 - bare) / S.gap));
    for (let k = 0; k < n; k++) {
      let t = (k + 0.3 + 0.4 * rng()) / n;
      if (S.bunch) t = 1 - Math.pow(1 - t, 1 + S.bunch * 1.6);
      const { p, d } = s.place(bare + (1 - bare) * t);
      if (S.set === 'pinnate') { for (const side of [-1, 1]) compound(p, d, side, 0.8 + 0.4 * rng()); continue; }
      const reach = S.set === 'opposite' || S.set === 'spray' ? 0.35 + 0.75 * Math.sin(Math.PI * (0.16 + 0.8 * t)) : 1 - 0.2 * t;
      if (S.set === 'opposite') { addLeaf(p, d, k, -1, reach); addLeaf(p, d, k, 1, reach); } else addLeaf(p, d, k, k % 2 ? 1 : -1, reach);
    }
    const end = s.place(1);
    if (S.set === 'pinnate') compound(end.p, end.d, 0, 1);
    else { const open = S.open; S.open = 0.12; addLeaf(end.p, end.d, 0, rng() < 0.5 ? 1 : -1, S.set === 'opposite' ? 0.4 : 1); S.open = open; }
  };
  // an ash leaf: a stalk with pairs of leaflets and one at the end
  const compound = (at, along, side, size) => {
    const flat = norm([along[1], -along[0], 0]), open = side ? S.open * (0.8 + 0.4 * rng()) : 0.1 * signed();
    const d = norm(add([along[0] * Math.cos(open), along[1] * Math.cos(open), 0.12 * signed()], flat, side * Math.sin(open)));
    const length = S.leaf * (S.leaflets * 0.62 + 0.5) * size;
    if (!inside(add(at, d, length + S.leaf * 0.6), 0.004)) return;
    const s = shoot(at, d, length, S.r * 0.36, 1, 9);
    twigs[twigs.length - 1].colour = STALK;
    const petiole = S.petiole; S.petiole = 0.002;
    const set = S.set; S.set = 'opposite';
    for (let k = 0; k < S.leaflets; k++) { const { p, d: dd } = s.place(0.3 + 0.62 * k / (S.leaflets - 1)); addLeaf(p, dd, k, -1, 0.95); addLeaf(p, dd, k, 1, 0.95); }
    const end = s.place(1), wide = S.open; S.open = 0.06; addLeaf(end.p, end.d, 0, 1, 1.05); S.open = wide;
    S.petiole = petiole; S.set = set;
  };
  const sprig = (from, heading, length, r, depth) => {
    const main = shoot(from, heading, length, r, 0, depth);
    let side = rng() < 0.5 ? 1 : -1;
    const n = Math.round(S.shoots * (depth ? 0.8 : 1));
    for (let k = 0; k < n; k++) {
      const t = 0.05 + 0.78 * (k + 0.5 * rng()) / n, { p, d } = main.place(t);
      side = -side;
      const angle = S.angle * (0.8 + 0.4 * rng()) * side;
      const l = length * S.reach * (1 - 0.52 * t) * (0.78 + 0.44 * rng());
      const next = norm(add(turn(d, [0, 0, 1], -angle), [0, 0, signed() * 0.3]));
      if (!inside(add(p, next, l * 0.72), 0.01)) continue;
      dress(shoot(p, next, l, r * 0.6, 1, depth), 0.12);
    }
    dress(main, S.shoots ? 0.14 : 0.03);
  };
  if (scale === 1) sprig([signed() * 0.01, 0, 0], norm([signed() * 0.06, 1, 0]), S.span * 0.86, S.r, 0);
  else {
    const main = shoot([0, 0, 0], norm([signed() * 0.09, 1, 0]), tall * (S.frond ? 0.84 : 0.6), S.r * 1.8, 0, 1);
    const tuft = (at, heading, size) => {
      const first = leaves.length, depth = 0.12 * signed(), light = 1 + 1.4 * depth + 0.13 * signed();
      sprig(add(at, [0, 0, depth]), heading, S.span * size, S.r, 1);
      for (const leaf of leaves.slice(first)) leaf.tint = leaf.tint.map((v) => v * light);
    };
    const n = S.boughs, { leaf, gap, shoots } = S;
    let side = rng() < 0.5 ? 1 : -1;
    if (S.frond) { S.leaf *= 0.66; S.gap *= 0.8; }
    if (S.set === 'pinnate') { S.shoots = 0; S.gap *= 1.5; }   // a tuft is a few whole leaves
    for (let k = 0; k < n; k++) {
      const t = 0.1 + 0.86 * (k + 0.7 * rng()) / n, { p, d } = main.place(t);
      if (S.frond || rng() > 0.18) side = -side;
      const angle = side * (S.angle || 0.95) * (0.62 + 0.62 * rng());
      const next = norm(add(turn(d, [0, 0, 1], -angle), [0, 0, 0.14 * signed()]));
      if (S.frond) { tuft(p, next, (1.02 - 0.72 * t) * (0.72 + 0.4 * rng())); continue; }
      const arm = shoot(p, next, S.span * (0.92 - 0.5 * t) * (0.55 + 0.6 * rng()), S.r * 1.15, 0, 1), end = arm.place(1);
      tuft(end.p, end.d, 0.34 + 0.2 * rng());
      if (arm.length > S.span * 0.46) { const mid = arm.place(0.4 + 0.25 * rng()); tuft(mid.p, turn(mid.d, [0, 0, 1], (rng() < 0.5 ? 1 : -1) * 0.9), 0.24 + 0.14 * rng()); }
    }
    const end = main.place(1);
    tuft(end.p, end.d, S.frond ? 0.2 : 0.4 + 0.14 * rng());
    Object.assign(S, { leaf, gap, shoots });
  }
  return { leaves, twigs };
}

function smooth(points) {
  // twice the points, on a curve through them
  const out = [points[0]];
  for (let i = 0; i + 1 < points.length; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    for (const t of [0.5, 1]) out.push(p1.map((v, c) => 0.5 * (2 * v + (p2[c] - p0[c]) * t + (2 * p0[c] - 5 * v + 4 * p2[c] - p3[c]) * t * t + (3 * v - p0[c] - 3 * p2[c] + p3[c]) * t * t * t)));
  }
  return out;
}

// Light that reaches each texel past its neighbours: the horizon of the
// height field in sixteen directions. A sprig is drawn flatter than it grows,
// so its heights count for more here.
const DEEPEN = 2.3;
function occlusion(height, n, texel, deepen = DEEPEN) {
  const out = new Float32Array(n * n).fill(1);
  const steps = [1.5, 3, 5, 8, 13, 20, 30, 44, 64];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const h = height[y * n + x];
    if (h < -1e8) continue;
    let sum = 0;
    for (let k = 0; k < 16; k++) {
      const a = k * Math.PI / 8 + ((x * 7 + y * 13) % 5) * 0.08, cx = Math.cos(a), cy = Math.sin(a);
      let horizon = 0;
      for (const s of steps) {
        const px = Math.round(x + cx * s), py = Math.round(y + cy * s);
        if (px < 0 || py < 0 || px >= n || py >= n) break;
        const d = (height[py * n + px] - h) * deepen;
        if (d > 0) horizon = Math.max(horizon, d / Math.hypot(d, s * texel));
      }
      sum += horizon;
    }
    out[y * n + x] = 1 - sum / 16;
  }
  return out;
}

// Fill what the leaves leave open with the colours around it, level by level.
function fill(planes, cover, n, channels) {
  let level = { n, planes, cover };
  const levels = [level];
  while (level.n > 1) {
    const m = level.n >> 1, p = new Float32Array(m * m * channels), c = new Float32Array(m * m);
    for (let y = 0; y < m; y++) for (let x = 0; x < m; x++) {
      let w = 0;
      for (let k = 0; k < 4; k++) {
        const s = (y * 2 + (k >> 1)) * level.n + x * 2 + (k & 1), a = level.cover[s];
        for (let ch = 0; ch < channels; ch++) p[(y * m + x) * channels + ch] += level.planes[s * channels + ch] * a;
        w += a;
      }
      if (w > 0) for (let ch = 0; ch < channels; ch++) p[(y * m + x) * channels + ch] /= w;
      c[y * m + x] = Math.min(1, w);
    }
    level = { n: m, planes: p, cover: c };
    levels.push(level);
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const { n: size, planes: p, cover: c } = levels[l], up = levels[l + 1];
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = y * size + x, a = c[k];
      if (a >= 1) continue;
      const fx = clamp((x - 0.5) / 2, 0, up.n - 1), fy = clamp((y - 0.5) / 2, 0, up.n - 1);
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(up.n - 1, x0 + 1), y1 = Math.min(up.n - 1, y0 + 1), u = fx - x0, v = fy - y0;
      for (let ch = 0; ch < channels; ch++) {
        const q = (yy, xx) => up.planes[(yy * up.n + xx) * channels + ch];
        const under = (q(y0, x0) * (1 - u) + q(y0, x1) * u) * (1 - v) + (q(y1, x0) * (1 - u) + q(y1, x1) * u) * v;
        p[k * channels + ch] = p[k * channels + ch] * a + under * (1 - a);
      }
      c[k] = 1;
    }
  }
}

// ---- one picture ----
// mean linear colour of a picture, times the style's `bright`: the tree's own tint makes the colour
const PATTERN = [0.94, 1, 0.55];
async function bakeCell(style, index) {
  const S = STYLES[style], bough = index >= NEAR && S.boughs > 0, scale = bough ? 2 : 1;
  const rng = makeRng(`leaf-sprig-v1:${style}:${index}`);
  const canvas = new Canvas(S.span * scale * S.wide, S.span * scale);
  let count = 0;
  if (S.grown) {
    const lay = (v) => v, put = (p) => p.map((v) => v * S.span);
    count = bough ? drawBough(canvas, S, rng) : drawGrown(canvas, S.grown, index, 0, S.span, put, lay, 1);
  } else {
    let pool = [];
    for (const name of S.scans) pool.push(...(await loadScan(name)).leaves);
    if (S.pick) pool = S.pick.map((i) => pool[i]).filter(Boolean);
    const { leaves, twigs } = growSprig(style, rng, (r) => pool[Math.floor(r() * pool.length)], scale);
    for (const t of twigs) drawTwig(canvas, smooth(t.points), t.r0, t.r1, t.colour);
    for (const leaf of leaves) drawLeaf(canvas, leaf.scan, leaf);
    count = leaves.length;
  }

  const n = canvas.n, texel = S.span * scale / (CELL - 2 * INSET);
  const height = new Float32Array(CELL * CELL), planes = new Float32Array(CELL * CELL * 7), cover = new Float32Array(CELL * CELL);
  for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
    let a = 0, z = 0;
    const o = (y * CELL + x) * 7;
    for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
      const k = (y * SS + j) * n + x * SS + i;
      if (canvas.z[k] < -1e8) continue;
      a++; z += canvas.z[k];
      const d = k * 8;
      for (let c = 0; c < 3; c++) planes[o + c] += canvas.data[d + c];
      planes[o + 3] += canvas.data[d + 3] * Math.pow(0.55, canvas.layers[k] - 1);
      planes[o + 4] += canvas.data[d + 4]; planes[o + 5] += canvas.data[d + 5]; planes[o + 6] += canvas.data[d + 6];
    }
    cover[y * CELL + x] = a / (SS * SS);
    height[y * CELL + x] = a ? z / a : -1e9;
    if (a) for (let c = 0; c < 7; c++) planes[o + c] /= a;
  }
  const ao = occlusion(height, CELL, texel, S.grown ? 1.15 : DEEPEN);
  // The picture carries its own shade, for the material knows only the tree's:
  // between leaves, and on each leaf by how far it turns from the light. From
  // a distance that is what shows a card to be many leaves and not a large one.
  const mean = [0, 0, 0]; let weight = 0;
  for (let k = 0; k < CELL * CELL; k++) {
    if (!cover[k]) continue;
    const turned = 1 - planes[k * 7 + 4] ** 2 - planes[k * 7 + 5] ** 2;
    const shade = (0.14 + 0.86 * Math.pow(ao[k], 1.7)) * (0.45 + 0.55 * clamp(turned));
    for (let c = 0; c < 3; c++) { planes[k * 7 + c] *= shade; mean[c] += planes[k * 7 + c] * cover[k]; }
    weight += cover[k];
  }
  const packed = new Float32Array(CELL * CELL * 8);
  for (let k = 0; k < CELL * CELL; k++) {
    for (let c = 0; c < 3; c++) packed[k * 8 + c] = planes[k * 7 + c] * PATTERN[c] * S.bright / Math.max(1e-6, mean[c] / Math.max(1, weight));
    for (let c = 3; c < 7; c++) packed[k * 8 + c] = planes[k * 7 + c];
    packed[k * 8 + 7] = ao[k];
  }
  const solid = Float32Array.from(cover);
  fill(packed, solid, CELL, 8);
  return { packed, cover, leaves: count };
}

// Fit two wings to the picture. Each runs from the base to the tip of the
// central rib and has a straight outer edge. Bound the slope of both cuts by
// the nearest covered texel, with a gutter for the mips.
function fitWings(cover) {
  const wings = [], span = CELL - 2 * INSET;
  for (const sign of [-1, 1]) {
    let width = 0, bottom = 1, top = 1;
    for (let y = 0; y < span; y++) {
      const row = (y + INSET) * CELL + CELL / 2;
      for (let x = span / 2; x > 0; x--) {
        const col = sign < 0 ? -x : x - 1;
        if (cover[row + col] < 0.25) continue;
        const far = x + 8;
        width = Math.max(width, far);
        bottom = Math.min(bottom, Math.max(0, y - 8) / far);
        top = Math.min(top, Math.max(0, span - y - 9) / far);
        break;
      }
    }
    width = Math.min(span / 2, width);
    wings.push([2 * width / span, bottom * width / span, 1 - top * width / span].map((v) => +v.toFixed(4)));
  }
  return wings;
}

// ---- all of it ----
mkdirSync(OUT, { recursive: true });
const only = option('--only')?.split(',');
const catalogFile = join(ROOT, 'src/vegetation/leaf-catalog.js');
let catalog = {};
try { catalog = structuredClone((await import(new URL('../src/vegetation/leaf-catalog.js', import.meta.url).href)).LEAVES); } catch { /* the first bake */ }
for (const style of Object.keys(STYLES)) {
  if (only && !only.includes(style)) continue;
  const cells = [];
  for (let i = 0; i < NEAR + BOUGH; i++) cells.push(await bakeCell(style, i));
  const width = CELL * cells.length, sheet = Buffer.alloc(width * CELL * 4 * 3);
  const entry = { file: `${style}.webp`, cells: [] };
  cells.forEach(({ packed, cover, leaves }, index) => {
    const blocks = CELL / BLOCK, coarse = Buffer.alloc(blocks * blocks);
    const sums = Array.from({ length: blocks * blocks }, () => [0, 0]), mean = [0, 0, 0]; let opaque = 0;
    for (let y = 0; y < CELL; y++) for (let x = 0; x < CELL; x++) {
      const k = y * CELL + x, at = (row) => ((row * CELL + y) * width + index * CELL + x) * 3, p = k * 8;
      const rgb = [0, 1, 2].map((c) => toByte(packed[p + c]));
      sheet.set(rgb, at(0));
      sheet.fill(Math.round(cover[k] * 255), at(1), at(1) + 3);
      sheet.set([packed[p + 4], packed[p + 5]].map((v) => Math.round(127.5 + 127.5 * clamp(v, -1, 1))).concat(Math.round(255 * clamp(packed[p + 3]))), at(2));
      sheet.set([packed[p + 7], packed[p + 6], 0].map((v) => Math.round(255 * clamp(v))), at(3));
      if (cover[k] < 0.4) continue;
      const lum = packed[p] * 0.2126 + packed[p + 1] * 0.7152 + packed[p + 2] * 0.0722, s = sums[Math.floor(y / BLOCK) * blocks + Math.floor(x / BLOCK)];
      s[0]++; s[1] += lum;
      for (let c = 0; c < 3; c++) mean[c] += packed[p + c];
      opaque++;
    }
    for (let c = 0; c < 3; c++) mean[c] /= Math.max(1, opaque);
    const bright = mean[0] * 0.2126 + mean[1] * 0.7152 + mean[2] * 0.0722;
    // high nibble: cover of the block; low nibble: its brightness beside the picture's mean (8 is one)
    sums.forEach(([n, lum], i) => { coarse[i] = Math.round(n / (BLOCK * BLOCK) * 15) << 4 | (n ? clamp(Math.round(lum / n / bright * 8), 0, 15) : 8); });
    entry.cells.push({ wings: fitWings(cover), mean: [...mean, opaque / (CELL * CELL)].map((v) => +v.toFixed(4)), blocks: coarse.toString('base64') });
    console.log(style, index, 'leaves', leaves, 'cover', (opaque / (CELL * CELL)).toFixed(3), 'wings', JSON.stringify(entry.cells.at(-1).wings));
  });
  const image = sharp(sheet, { raw: { width, height: CELL * 4, channels: 3 } });
  const info = await image.clone().webp({ quality: 86, effort: 5, smartSubsample: true }).toFile(join(OUT, entry.file));
  entry.bytes = info.size;
  catalog[style] = entry;
  console.log(style, (info.size / 1e6).toFixed(2), 'MB');
}
const order = Object.keys(STYLES).filter((name) => catalog[name]);
const text = `// Written by tools/bake-leaf-sprigs.mjs. Do not edit.
//
// The pictures of each kind of leaf: assets/surfaces/leaf/<file>, one column
// to a cell, the first ${NEAR} a sprig and the rest a bough of the same tree.
//   wings    outline of the card: width, start and end of its left and right half
//   mean     linear colour of its opaque texels, and the share that is opaque
//   blocks   ${CELL / BLOCK} x ${CELL / BLOCK} blocks, one byte each: cover in the high
//            nibble, brightness beside the mean (8 is one) in the low one
export const LEAF_CELL = ${CELL}, LEAF_INSET = ${INSET}, LEAF_BLOCK = ${BLOCK};
export const LEAF_SPRIGS = ${NEAR}, LEAF_BOUGHS = ${BOUGH};
export const LEAVES = {
${order.map((name) => `  ${name}: { file: '${catalog[name].file}', bytes: ${catalog[name].bytes}, cells: [
${catalog[name].cells.map((c) => `    { wings: ${JSON.stringify(c.wings).replaceAll(',', ', ')}, mean: ${JSON.stringify(c.mean).replaceAll(',', ', ')},\n      blocks: '${c.blocks}' },`).join('\n')}
  ] },`).join('\n')}
};
`;
writeFileSync(catalogFile, text);
