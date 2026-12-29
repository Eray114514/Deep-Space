// Ground made by impacts. Every octave of size owns a welded lattice of sites;
// at any point the craters that reach it are put in order of age and applied
// one after another, so a later one cuts, buries and re-lights what was there.
// Great old basins and the lava that drowned them are events in the same row.
import { cellIndex, hash3, locate, position } from './lattice.js';
import { F as CUT, bitten, flank } from './flank.js';
import { grain } from './grain.js';
import { admit, around, clamp, lower, mix, smooth, unit, upper } from './shape.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

const QUARTER = Math.PI / 2, TAU = Math.PI * 2;

// One crater's record.
const REACH2 = 3, INVERSE = 4, ACROSS = 5, ALONG = 8, AGE = 11, WORN = 12, RADIUS = 13, KEY = 14, OUTLINE = 15,
  FORM = 21, FOOT = 22, DEEP = 23, RIM = 24, PEAK = 25, LIT = 26, RANK = 27, EXTENT = 28, PLAIN = 29, STRIDE = 30;
const SPLIT = 2, MOST = 14, SLOTS = 64, STREAK = 7;
const REACH = 0.70;                               // cells a site may reach and still be found in the ring around its own
const WALLED = 200, SCALLOPED = 900;               // radius in metres from which its wall is drawn in full, and its brink too
const PILE = 96;                                  // the most events at one point
// The point being worked on. Numbers cross between the functions below in
// here because a double passed as an argument costs an allocation.
const Q = new Float64Array(20);
const PX = 0, PY = 1, PZ = 2, SEE = 3, DX = 4, DY = 5, DZ = 6, D2 = 7, COS = 8, SIN = 9, TURN = 10, R = 11, LOBE = 12, FINE = 13, FINER = 14, ROCK = 15, WALL = 16;

export function createCraters(options) { return new Craters(options); }

export class Craters {
  constructor({ seed, R: size, gravity = 0.165, ...options }) {
    const o = this.options = {
      density: 1,          // share of saturation; 1 is a surface as old as the lunar highlands
      finest: 3,           // smallest crater radius in metres
      basins: 1,           // how many great basins, relative to the Moon
      mare: 0.17,          // share of the globe drowned by lava
      mareAge: 0.76,       // when that was: 1 is the oldest ground, 0 is now
      tide: null,          // level of the lava, if another copy of this world already found it
      old: 0.9,            // share of the large craters that came before the lava
      steady: 650,         // diameter whose craters last as long as the world has
      rayed: 1,            // young craters with rays, relative to the Moon
      heroes: 7,           // the few whose rays are seen from space
      depth: 1,            // relief of craters; ice relaxes to about a third
      swell: 1,            // long undulation of the crust
      hills: 1,            // broken ground between the craters
      wear: 1,             // how fast craters soften
      keen: 1,             // 2 lets in craters half as many samples wide, for pictures
      dark: 0.5, bright: 1.75, // brightness of lava and of fresh ejecta
      lunar: false,        // no air at all: nothing but impacts has worn the ground, or darkened it
      complexD: clamp(2600 / gravity, 3200, 17000), // diameter where bowls give way to terraces
      ...options,
    };
    this.R = size; this.seed = seed;
    const rng = makeRng(seed + ':craters:1');
    this.salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':craters:A'));
    this.nB = new TerrainSimplex(makeRng(seed + ':craters:B'));
    // sites by size, each octave half the radius of the one before
    this.layers = [];
    for (let k = 0, n = 5; k < 20; k++, n *= 2) {
      const most = REACH / 2.5 * QUARTER / n; if (k && most * size < o.finest) break;
      this.layers.push(this.bed(k, n, most, 2.5, this.salt + 7919 * k, false));
    }
    this.widest = this.layers[0].most;
    // young ones reach much further, so they sit in wider cells
    this.rays = [];
    for (let k = 0, most = Math.min(0.055, 34000 / size); k < 6 && most * size > 160; k++, most /= 2) {
      this.rays.push(this.bed(this.rankOf(most), Math.max(4, Math.floor(REACH * QUARTER / (7 * most))), most, 7, this.salt + 104729 * (k + 1), true));
    }
    this.swellHeight = 1500 * Math.sqrt(size / 1737400) * o.swell; this.crustal = 1.6 * this.swellHeight;
    // the side that faces up, thin in crust and low, where lava rose
    const z = rng() * 1.2 - 0.6, a = rng() * TAU, q = Math.sqrt(1 - z * z);
    this.near = [q * Math.cos(a), z, q * Math.sin(a)];
    this.basins = this.layBasins(rng);
    this.heroes = this.layHeroes(rng);
    this.streaks = o.lunar ? this.heroes.map((b) => this.layStreaks(b)) : null;
    const list = () => new Float64Array(PILE);
    this.sum = new Float64Array(this.layers.length + 3); this.order = new Int32Array(PILE); this.rank = new Int32Array(PILE);
    this.when = list(); this.high = list(); this.wipe = list(); this.veil = list(); this.tint = list(); this.stain = list(); this.bare = list();
    this.late = new Float64Array(this.sum.length); this.early = new Float64Array(this.sum.length); this.whole = true; this.sure = 9;
    this.under = null;                            // relief already there, by scale as rankOf() counts it, for craters to cut
    this.deep = Math.floor(Math.log2(this.widest * size / 7000));   // rank of craters that go through the lava
    this.at = {}; this.low = 0; this.tide = -1e9; this.dry = !(o.mare > 0);
    if (!this.dry) this.tide = o.tide ?? this.findTide();
  }

  // Place in the row of scales of something `size` radians across the middle.
  rankOf(size) { return Math.max(0, Math.round(Math.log2(this.widest / size))); }

  bed(k, n, most, reach, salt, young) {
    return { k, n, most, reach, salt, young, f: 1 / (0.8 * this.options.keen * most), keys: new Float64Array(SLOTS).fill(-1), counts: new Uint8Array(SLOTS), data: null };
  }

  // How worn a crater is where only later impacts wear it. Small ones pass
  // through every state on their way out, and few are caught sharp. Of the large
  // a tenth came after the lava and stand as they fell; the rest are the older
  // the softer, down to rings one hardly makes out.
  wornBy(v, big, h2) {
    const small = clamp(1.04 * Math.sqrt(v) - 0.02), young = 1 - this.options.old, q = (v - young) / (1 - young);
    return clamp(mix(small, v < young ? 0.05 + 0.22 * v / young : 0.34 + 0.58 * Math.pow(q, 0.8) + 0.24 * (unit(h2, 20) - 0.5), big), 0, 0.97);
  }

  // The age, size and make of one crater; `v` places it within its span of life.
  fill(a, w, x, y, z, rad, reach, k, v, h, h2, young) {
    const o = this.options, D = 2 * rad * this.R, big = smooth(0.5 * o.steady, 5 * o.steady, D);
    const life = Math.min(1, Math.pow(D / o.steady, 1.5));
    const lean = mix(1, Math.log(o.mareAge) / Math.log(Math.max(0.01, 1 - o.old)), big);
    const age = young ? 0.09 * v * life : life * Math.pow(v, lean);
    const worn = young ? 0.05 * v : o.lunar ? this.wornBy(v, big, h2) : clamp(o.wear * mix(1 - (1 - v) ** 2, 0.28 * age + age ** 7 * (0.22 + 0.42 * unit(h2, 20)), big), 0, 1);
    // its frame, turned at random
    let ex = unit(h2) - 0.5, ey = unit(h2, 10) - 0.5, ez = unit(h2, 20) - 0.5, d = ex * x + ey * y + ez * z;
    ex -= d * x; ey -= d * y; ez -= d * z; let q = Math.sqrt(ex * ex + ey * ey + ez * ez);
    if (q < 0.02) { const px = Math.abs(x) < 0.6 ? 1 : 0; d = px ? x : y; ex = px - d * x; ey = 1 - px - d * y; ez = -d * z; q = Math.sqrt(ex * ex + ey * ey + ez * ez); }
    ex /= q; ey /= q; ez /= q;
    const C = o.complexD, form = smooth(0.85 * C, 1.7 * C, D), grow = Math.max(D, 1) / C;
    const total = mix(mix(0.095, 0.2, smooth(8, 420, D)) * D, 0.17 * C * Math.pow(grow, 0.3), form) * o.depth;
    const rim = mix(0.036 * D, 0.037 * C * Math.pow(grow, 0.42), form) * o.depth;
    const far = young ? reach : 1.55 + 0.95 * smooth(0.75, 0.3, worn);
    a[w] = x; a[w + 1] = y; a[w + 2] = z; a[w + REACH2] = (far * rad) ** 2; a[w + INVERSE] = 1 / rad;
    a[w + ACROSS] = ex; a[w + ACROSS + 1] = ey; a[w + ACROSS + 2] = ez;
    a[w + ALONG] = y * ez - z * ey; a[w + ALONG + 1] = z * ex - x * ez; a[w + ALONG + 2] = x * ey - y * ex;
    a[w + AGE] = age; a[w + WORN] = worn; a[w + RADIUS] = rad * this.R; a[w + KEY] = h2 >>> 1;
    // outline: a little oval, a little three-sided, cornered along the joints
    const oval = unit(h, 3) < 0.05 ? 0.13 : 0.03, turn = unit(h, 13) * TAU, corner = mix(0.008, 0.015, form) * (0.3 + 1.2 * unit(h, 17));
    a[w + OUTLINE] = oval * Math.cos(turn); a[w + OUTLINE + 1] = oval * Math.sin(turn);
    a[w + OUTLINE + 2] = 0.022 * Math.cos(turn * 7.3); a[w + OUTLINE + 3] = 0.022 * Math.sin(turn * 7.3);
    a[w + OUTLINE + 4] = corner * Math.cos(turn * 3.1); a[w + OUTLINE + 5] = corner * Math.sin(turn * 3.1);
    a[w + FORM] = form; a[w + FOOT] = clamp(0.1 + 0.40 * Math.pow(grow, 0.22), 0.3, 0.74);
    a[w + DEEP] = (total - rim) * (1 - mix(0.82, o.lunar ? 0.62 : 0.4, big) * worn); a[w + RIM] = rim * (1 - mix(0.85, o.lunar ? 0.82 : 0.5, big) * worn);
    a[w + PEAK] = form * total * 0.42 * smooth(1.1, 2.8, grow) * (0.7 + 0.5 * unit(h, 8)) * (1 - (o.lunar ? 0.75 : 0.4) * worn);
    a[w + LIT] = young ? 1 - 0.6 * v : o.lunar ? 0.62 * smooth(0.10, 0, v) * smooth(9000, 2500, D) : D < 400 ? smooth(0.04, 0, v) * 0.35 : 0; a[w + RANK] = k;
    a[w + EXTENT] = Math.min(2.5, far); a[w + PLAIN] = Math.min(far, form > 0 && worn < 0.7 ? 2.3 : 1.5);
  }

  // Craters that touch one half-cell block of an octave.
  load(bed, slot, f, I, J) {
    bed.data ??= new Float64Array(SLOTS * MOST * STRIDE);
    const { n, most, reach, salt, young, data } = bed, i = I >> 1, j = J >> 1, o = this.options;
    const c = position(f, (I + 0.5) / (n * SPLIT), (J + 0.5) / (n * SPLIT), _c), half = 0.42 * QUARTER / n;
    const tries = young ? 1 : 2, chance = young ? 0.075 * o.rayed : 0.62 * o.density;
    let m = 0, w = slot * MOST * STRIDE;
    for (let y = j - 1; y <= j + 1; y++) for (let x = i - 1; x <= i + 1; x++) {
      const cell = cellIndex(n, f, x, y); if (cell < 0) continue;
      for (let q = 0; q < tries; q++) {
        const h = hash3(cell, n * 2 + q, salt); if (unit(h, 21) >= chance) continue;
        const h2 = hash3(cell, h, salt + 31 + q), h3 = hash3(h2, cell, salt - 17), rad = most * 0.5 / Math.sqrt(1 - 0.75 * unit(h2, 11));
        const g = Math.floor(cell / (n * n)), rest = cell - g * n * n, b = Math.floor(rest / n);
        position(g, (rest - b * n + (h & 65535) / 65536) / n, (b + (h3 >>> 16) / 65536) / n, _p);
        const dx = _p.x - c.x, dy = _p.y - c.y, dz = _p.z - c.z, far = reach * rad + half;
        if (dx * dx + dy * dy + dz * dz > far * far || m === MOST) continue;
        this.fill(data, w, _p.x, _p.y, _p.z, rad, reach, bed.k, (h3 & 65535) / 65536, h, h2, young); w += STRIDE; m++;
      }
    }
    bed.counts[slot] = m;
  }

  // Craters big enough to be listed one by one.
  layBasins(rng) {
    const o = this.options, list = [], near = this.near;
    for (let i = 0, count = Math.round((11 + 9 * rng()) * o.basins); i < count; i++) {
      let z = rng() * 2 - 1, a = rng() * TAU, r = Math.sqrt(1 - z * z), x = r * Math.cos(a), y = z; z = r * Math.sin(a);
      const early = i > 0 && i < 6;               // most of the largest lie where the crust was thin
      if (early) { x += 1.5 * near[0]; y += 1.5 * near[1]; z += 1.5 * near[2]; const q = 1 / Math.sqrt(x * x + y * y + z * z); x *= q; y *= q; z *= q; }
      const size = Math.min(0.55, this.widest * (i < 6 ? 2.2 + 3 * rng() : Math.pow(1 - rng() * 0.96, -0.5))), b = new Float64Array(STRIDE);
      this.fill(b, 0, x, y, z, size, 2.6, 0, 0.5, hash3(i, 5, this.salt), hash3(i, 9, this.salt + 1), false);
      b[REACH2] = (2.6 * size) ** 2; b[AGE] = i === 0 ? o.mareAge + 0.02 : mix(o.mareAge + 0.02, 1, rng()); b[WORN] = clamp((b[AGE] - o.mareAge) * 2.4 + 0.12);
      const tall = Math.min(1, 9000 / (b[DEEP] + b[RIM])); b[DEEP] *= 0.95 * tall * (1 - 0.3 * b[WORN]); b[RIM] *= 0.62 * tall * (1 - 0.3 * b[WORN]);
      list.push(b);
    }
    return list;
  }

  layHeroes(rng) {
    const list = [];
    for (let i = 0, count = Math.round(this.options.heroes * (0.7 + 0.6 * rng())); i < count; i++) {
      // (one in the very middle of a basin would make an eye of the two)
      let z, a, r; const eye = (c) => (r * Math.cos(a) - c[0]) ** 2 + (z - c[1]) ** 2 + (r * Math.sin(a) - c[2]) ** 2 < (0.6 * c[RADIUS] / this.R) ** 2;
      for (let tries = 0; tries < 9; tries++) { z = rng() * 2 - 1; a = rng() * TAU; r = Math.sqrt(1 - z * z); if (!this.basins?.some(eye)) break; }
      const size = Math.min(0.055, 46000 / this.R) * (i === 0 ? 1 : 0.3 + 0.5 * rng()), b = new Float64Array(STRIDE);
      this.fill(b, 0, r * Math.cos(a), z, r * Math.sin(a), size, i === 0 ? 24 : 12, this.rankOf(size), 0.1 + 0.8 * i / count, hash3(i, 3, this.salt + 5),
        hash3(i, 11, this.salt + 6), true);
      b[REACH2] = Math.min(1.2, b[REACH2]); list.push(b);
    }
    return list;
  }

  // The rays of a great young crater: a handful of jets, each off the middle, of
  // its own length and width. It came in at a slant, so one side has none.
  layStreaks(b) {
    const key = b[KEY], count = 22 + (key >>> 3) % 8, far = Math.sqrt(b[REACH2]) * b[INVERSE], from = unit(key, 9) * TAU, list = new Float64Array(count * STREAK);
    for (let i = 0; i < count; i++) {
      const h = hash3(key, i, 131), h2 = hash3(h, i, 17), q = unit(h2), w = i * STREAK, dir = from + 0.42 + (TAU - 0.84) * ((i + 0.9 * (unit(h) - 0.5)) / count + 0.03 * (unit(h2, 10) - 0.5));
      list[w] = Math.cos(dir); list[w + 1] = Math.sin(dir); list[w + 2] = 1.1 * (unit(h, 10) - 0.5) * 2;      // tangent to the rim as often as not
      list[w + 3] = far * (0.20 + 0.80 * q * q); list[w + 4] = 0.20 + 0.45 * unit(h2, 20) ** 2;            // length, half width
      list[w + 5] = 0.5 + 0.5 * unit(h, 20); list[w + 6] = (h >>> 7) & 65535;
    }
    return list;
  }

  jets(list, r) {
    const x = Q[COS] * r, y = Q[SIN] * r; let sum = 0;
    for (let w = 0; w < list.length; w += STREAK) {
      const c = list[w], s = list[w + 1], along = x * c + y * s, long = list[w + 3]; if (along < 0.7 || along > long) continue;
      const key = list[w + 6], wide = list[w + 4] * (0.55 + 0.55 * Math.sqrt(along)), bend = 0.30 * wide * grain(along * 0.45, 1.3, key + 3), off = Math.abs(y * c - x * s - list[w + 2] + bend) / wide; if (off > 2.4) continue;
      // flung out in volleys: each fell as a splash with a sharp near end and a frayed far one
      const l = Math.log2(along) * 3.1, volley = clamp(0.40 + 1.5 * grain(l, 0.5, key + 5) + 0.55 * grain(l * 3.1, off * 0.8, key + 7)), fray = clamp(0.62 + 0.9 * grain((y * c - x * s) / wide * 2.6, along / wide * 0.32, key + 9) + 0.5 * grain((y * c - x * s) / wide * 7, along / wide * 0.8, key + 11));
      const run = along / long, near = 1 - smooth(2.2, 6, along);
      sum += 1.5 * list[w + 5] * Math.exp(-off * off * 1.25) * (1 - run) ** 0.5 * mix(volley, 0.8, 0.6 * near) * fray * Math.min(1, 0.42 + 1.5 / along);
    }
    // nearer in they run together to an apron, torn at its edge
    const split = grain(Q[TURN] * 64, r * 0.7, 977, 63), torn = grain(Q[TURN] * 16, r * 0.25, 971, 15);
    return Math.min(1, sum + 0.62 * (1 - smooth(1.5, 4.4 * clamp(0.72 + 0.75 * torn + 0.4 * split, 0.4, 1.3), r)) * clamp(0.62 + 0.8 * split + 0.35 * torn));
  }

  // Where the point lies in a crater's own frame: direction, place round the
  // rim, and distance in units of a rim that is not a circle.
  frame(a, w) {
    const dx = Q[DX], dy = Q[DY], dz = Q[DZ];
    const u = dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2], v = dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2];
    const q = 1 / (Math.sqrt(u * u + v * v) + 1e-30), c = u * q, s = v * q;
    Q[COS] = c; Q[SIN] = s; Q[TURN] = around(c, s);
    const see = Q[SEE] * a[w + RADIUS] / this.R;  // cycles this view can show across one radius
    Q[FINE] = admit(4, see); Q[FINER] = admit(14, see);
  }

  outline(a, w, t) {
    const c = Q[COS], s = Q[SIN], plain = a[w + PLAIN], form = a[w + FORM], key = a[w + KEY], round = t > 0.8 * plain ? 1 - smooth(0.8 * plain, plain, t) : 1;
    const c2 = c * c - s * s, s2 = 2 * c * s, c3 = c2 * c - s2 * s, s3 = s2 * c + c2 * s, w0 = w + OUTLINE;
    let edge = a[w0] * c2 + a[w0 + 1] * s2 + a[w0 + 2] * c3 + a[w0 + 3] * s3 + a[w0 + 4] * (c3 * c3 - s3 * s3) + a[w0 + 5] * 2 * c3 * s3;
    const lobe = Q[LOBE] = grain(Q[TURN] * 8, 3.3, key, 7) * round;
    const crisp = Q[FINE] * (0.75 - a[w + WORN]); if (crisp > 0) edge += crisp * (0.022 + 0.026 * form) * grain(Q[TURN] * 32, 7.7, key + 5, 31);
    if (crisp > 0.2 && a[w + RADIUS] > SCALLOPED && t < 1.6) { const from = this.footOf(a, w), long = 1 - from; edge += Math.min(1, 2.4 * (crisp - 0.2)) * (1 - 0.35 * form) * (1 - smooth(1.15, 1.6, t)) * long * bitten(Q[TURN] * TAU * 0.85 / long, key + 51, Q[SEE] * a[w + RADIUS] / this.R * long, TAU * 0.85 / long); }
    Q[R] = t / (1 + round * edge + (0.02 + 0.045 * form) * lobe);
  }

  // Where the wall of a crater begins, in its own radii.
  footOf(a, w) { return mix(0.40, a[w + FOOT], a[w + FORM]); }

  // Lumps close in; round the large ones, furrows that run away from the rim.
  hummocks(a, w) {
    const r = Q[R], x = Q[COS] * r, y = Q[SIN] * r, key = a[w + KEY], form = a[w + FORM], finer = Q[FINER];
    let lump = grain(x * 6.5, y * 6.5, key + 37); if (finer > 0) lump += 0.6 * finer * grain(x * 18, y * 18, key + 43);
    if (form <= 0) return lump;
    const run = form * smooth(1.02, 1.45, r), patch = 0.75 + 0.9 * grain(x * 1.7, y * 1.7, key + 47);
    return patch * (run > 0 ? lump * (1 - 0.72 * run) + run * this.furrows(r, key, finer) : lump);
  }

  furrows(r, key, finer) {
    const l = Math.log2(r) * 1.7, coarse = 0.8 * grain(Q[TURN] * 64, l, key + 41, 63);
    return finer > 0 ? coarse + 0.55 * finer * grain(Q[TURN] * 128, l * 2, key + 45, 127) : coarse;
  }

  // The wall of a large crater came down in slices, scalloped and out of step;
  // here and there they broke up on the way and left a plain slope of rubble.
  slices(g, cuts, key, hold) {
    const r = Q[R], x = Q[COS] * r, y = Q[SIN] * r; hold *= 0.12 + 0.88 * smooth(-0.34, 0.14, grain(Q[TURN] * 16, g * 1.1, key + 37, 15));
    let slip = 1.5 * grain(Q[TURN] * 8, g * 0.6, key + 11, 7) + 0.75 * grain(Q[TURN] * 32, g * 1.4, key + 39, 31) + 0.42 * grain(x * 4.7, y * 4.7, key + 13);
    if (Q[FINER] > 0) slip += Q[FINER] * 0.17 * grain(x * 17, y * 17, key + 15);
    // (no two steps are of a height or as broad, nor any whole from end to end)
    cuts *= 1 + 0.42 * grain(Q[TURN] * 8, 5.5, key + 57, 7); const n = g * cuts + slip + 0.5, i = Math.floor(n), b = n - i, h = hash3(i, key, 59), edge = 0.30 + 0.34 * unit(h), stair = (i + smooth(edge, mix(edge + 0.18, 0.98, unit(h, 10)), b) - 0.56 * b * (1 - b) - slip - 0.5) / cuts;
    return g + (stair - g) * hold * smooth(-0.55, 0.05, grain(Q[TURN] * 16, i * 3.7 + 0.5, key + 58, 15));
  }

  floorOf(a, w) {
    const r = Q[R], x = Q[COS] * r, y = Q[SIN] * r, key = a[w + KEY], F = a[w + DEEP]; let floor = -F;
    if (Q[FINE] > 0) {
      let rough = 0.034 * grain(x * 7, y * 7, key + 17); if (Q[FINER] > 0) rough += Q[FINER] * 0.016 * (1 - a[w + WORN]) * grain(x * 23, y * 23, key + 19);
      const broad = grain(x * 2.1, y * 2.1, key + 23);
      // the melt froze over what had fallen into it: knobs stand out of one part of the floor, and the rest lies smooth
      if (this.options.lunar) rough = rough * 0.6 + (1 - a[w + WORN]) * smooth(-0.12, 0.22, broad) * (0.17 * Math.max(0, grain(x * 15, y * 15, key + 101) - 0.06) + (Q[FINER] > 0 ? Q[FINER] * 0.12 * Math.max(0, grain(x * 37, y * 37, key + 103) - 0.10) : 0));
      floor += Q[FINE] * F * rough * smooth(-0.35, 0.15, broad) * (1 - smooth(a[w + FOOT], 1.25 * a[w + FOOT], r));
    }
    if (a[w + PEAK] > 0 && r < 0.52) {
      const top = this.summits(x, y, key, clamp((this.options.lunar ? 0.40 : 0.55) * a[w + RADIUS] / a[w + PEAK], 4, 13));
      if (top > 0) { floor += a[w + PEAK] * top; Q[ROCK] = Math.min(1, top * 3) * (1 - a[w + WORN]); }
    }
    return floor;
  }

  // The highest of several cones, as steep as loose rock will stand, ribbed.
  summits(x, y, key, steep) {
    let top = 0; const rib = 0.03 * grain(x * 14, y * 14, key + 61) + 0.014 * Q[FINER] * grain(x * 40, y * 40, key + 67);
    for (let i = 0; i < 7; i++) {
      const h = hash3(key, i, 77), away = i === 0 ? 0.02 : 0.05 + 0.15 * unit(h, 0), dir = unit(h, 10) * TAU;
      const dx = x - away * Math.cos(dir), dy = y - away * Math.sin(dir), tall = i === 0 ? 1 : 0.25 + 0.6 * unit(h, 20);
      const v = tall - (Math.sqrt(dx * dx + dy * dy + 0.00008) + rib) * steep; if (v > top) top = v;
    }
    return top;
  }

  // The cavity: a bowl with some fill in it, or terraces round a flat floor.
  bowl(a, w) {
    const r = Q[R], F = a[w + DEEP], H = a[w + RIM] * (1 + 0.45 * Q[LOBE]), worn = a[w + WORN], form = a[w + FORM], fine = Q[FINE], foot = a[w + FOOT];
    let h = -F + (F + H) * r * r;
    if (form < 1) h = upper(h, -F * (0.94 - 0.42 * worn), F * (0.10 + 0.55 * worn));
    if (form > 0) {
      let g = r > foot ? (r - foot) / (1 - foot) : 0; Q[WALL] = form * smooth(0.02, 0.2, g);
      const hold = g > 0 && g < 0.95 ? fine * (this.options.lunar ? clamp(1.05 - 1.3 * worn) : 1 - 0.7 * worn) * smooth(0, 0.14, g) * (1 - smooth(0.76, 0.95, g)) : 0;
      if (hold > 0) g = this.slices(g, 1.6 + 1.2 * form, a[w + KEY], hold);
      const floor = r < foot * 1.25 ? this.floorOf(a, w) : -F;
      h = mix(h, floor + (F + H) * (0.60 * g + (g < 0.5 ? 0 : 1.6 * (g - 0.5) * (g - 0.5))), form);
      // what slid lies in heaps on every step
      if (this.options.lunar && Q[WALL] > 0 && Q[FINER] > 0 && r < 1) h += Q[WALL] * Q[FINER] * (1 - worn) * (1 - smooth(0.9, 1, r)) * (F + H) * this.rubble(Q[COS] * r, Q[SIN] * r, a[w + KEY], Q[SEE] * a[w + RADIUS] / this.R);
    }
    const chute = (1 - worn) * fine - 0.1, from = mix(0.5, foot + 0.35 * (1 - foot), form);
    if (chute > 0.3 && a[w + RADIUS] > WALLED) {
      const base = this.footOf(a, w), long = 1 - base, t = (r - base) / long, much = Math.min(1, 2.6 * (chute - 0.3)); if (t <= 0 || t >= 1) return h;
      flank(Q[TURN] * TAU * 0.85 / long, t, a[w + KEY] + 51, Q[SEE] * a[w + RADIUS] / this.R * long, TAU * 0.85 / long); return h + much * CUT.rise * Math.min(long * a[w + RADIUS], mix(0.42, 0.7, form) * (F + H));
    }
    return chute > 0 && r > from &&
      r < 1.05 ? h + chute * (F + H) * mix(0.012, 0.028, form) * this.chutes(r, a[w + KEY]) * smooth(from, from + 0.3, r) * (1 - smooth(0.97, 1.05, r)) : h;
  }

  rubble(x, y, key, see) { const much = admit(60, see); return 0.020 * grain(x * 21, y * 21, key + 95) + (much > 0 ? much * 0.013 * grain(x * 53, y * 53, key + 97) : 0); }

  // Runnels and buttresses under the crest.
  chutes(r, key) {
    const coarse = grain(Q[TURN] * 64, r * 3, key + 29, 63);
    return Q[FINER] > 0 ? coarse + 0.5 * Q[FINER] * grain(Q[TURN] * 128, r * 5, key + 31, 127) : coarse;
  }

  // One crater at one point: its relief and how much of the older ground it
  // removes, added to the pile of events.
  strike(a, w, m, colour) {
    const t = Math.sqrt(Q[D2]) * a[w + INVERSE], worn = a[w + WORN], fresh = 1 - worn, reach = a[w + EXTENT], plain = a[w + PLAIN], H = a[w + RIM];
    const taper = t > 0.6 * reach ? 1 - smooth(0.6 * reach, reach, t) : 1; let r = t, h; Q[ROCK] = 0; Q[WALL] = 0;
    if (t >= plain) h = H / (t * t * t) * taper;
    else {
      this.frame(a, w); this.outline(a, w, t); r = Q[R];
      const near = r < 0.55 ? 0.55 : r, rough = Q[FINE] * fresh * fresh - 0.1, form = a[w + FORM];
      h = H * (1 + 0.45 * Q[LOBE]) / (near * near * near) * taper; // the blanket thins as the cube of distance
      if (rough > 0 && r > 0.9 && r < 0.98 * plain) h += rough * H * mix(0.34, 0.5, form) * this.hummocks(a, w) * smooth(0.9, 1.12, r) *
        (1 - smooth(0.6 * plain, 0.98 * plain, r)) / near;
      if (r < 1.3) h = lower(this.bowl(a, w), h, (a[w + DEEP] + H) * (0.035 + 0.5 * worn));
    }
    this.when[m] = a[w + AGE]; this.rank[m] = a[w + RANK]; this.high[m] = h;
    this.wipe[m] = r < 1.3 ? 1 - smooth(0.98, 1.3, r) : 0; this.veil[m] = r < 0.86 * reach ? (1 - smooth(1.05, 0.86 * reach, r)) * (0.35 + 0.65 * fresh) : 0;
    if (r <= 0.98 && this.whole) this.seal(a[w + AGE], a[w + RANK]);
    if (colour) { if (this.options.lunar) this.dust(a, w, r, fresh, reach, t < plain, m); else this.paint(a[w + LIT], r, fresh, reach, m); }
    return m + 1;
  }

  paint(lit, r, fresh, reach, m) {
    let cover = 0, value = 1;
    if (lit > 0) { cover = lit * (1 - smooth(0.8, 0.96 * reach, r)) ** 2; value = this.options.bright; }
    else if (r < 1.05) { cover = 0.3 * fresh * fresh * smooth(0.45, 0.8, r); value = 1.16; }
    this.tint[m] = value; this.stain[m] = cover;
    this.bare[m] = Math.max(Q[ROCK], r < 1.06 ? smooth(0.55, 0.92, r) * fresh * fresh * (0.5 + 0.5 * Q[WALL]) : 0, r < 1.9 ? lit * (1 - smooth(1, 1.9, r)) * 0.7 : 0);
  }

  // The same where the Sun and small impacts darken all that lies open: broken
  // rock is pale, and is laid bare anew wherever a wall is too steep to hold its
  // dust. It runs down in streaks. What melted lies dark on the floor of a great
  // young crater and in a collar round it.
  dust(a, w, r, fresh, reach, inside, m) {
    const o = this.options, lit = a[w + LIT], form = a[w + FORM], foot = a[w + FOOT], key = a[w + KEY]; let cover = 0, value = 1;
    const wall = r < 1.08 ? smooth(form > 0 ? mix(0.3, foot, form) : 0.3, form > 0 ? mix(0.75, foot + 0.2, form) : 0.75, r) * (1 - smooth(1.0, 1.08, r)) : 0;
    let streak = 0; if (wall > 0 && inside && Q[FINE] > 0) streak = Q[FINE] * (0.7 * grain(Q[TURN] * 64, r * 1.6, key + 91, 63) + 0.5 * Q[FINER] * grain(Q[TURN] * 256, r * 2.6, key + 93, 255));
    if (lit > 0) {
      const ragged = inside ? 0.55 * Q[LOBE] : 0, edge = reach * clamp(0.80 + ragged, 0.4, 0.98);
      cover = lit * (1 - smooth(0.42 * reach, edge, r)) ** 1.5; value = o.bright * mix(0.84, 1, smooth(1.4, 3.2, r));   // (all of it as pale as its rays, the ground about it was white)
      const molten = form > 0 ? form * smooth(9000, 22000, a[w + RADIUS]) : 0;
      if (molten > 0) { const pool = r < 1 ? 1 - smooth(0.8 * foot, 1.05 * foot, r) : smooth(1.02, 1.10, r) * (1 - smooth(1.25, 1.62, r)); value = mix(value, r < 1 ? 1.02 : 0.80, molten * pool * (1 - 0.6 * Q[ROCK])); }
      if (wall > 0) { value *= 1 + 0.30 * wall * streak; cover = Math.max(cover, wall * lit); }
    } else if (wall > 0) { cover = clamp(0.66 * fresh ** 2.3 * wall * (1 + 1.1 * streak)); value = 1.42; }
    this.tint[m] = value; this.stain[m] = cover;
    this.bare[m] = Math.max(Q[ROCK], r < 1.06 ? smooth(0.55, 0.92, r) * fresh * fresh * (0.35 + 0.65 * Q[WALL]) * clamp(0.75 + 0.9 * streak) : 0, r < 1.7 ? lit * (1 - smooth(1, 1.7, r)) * 0.45 : 0);
  }

  // A basin: a wide floor, rings that step up from it, and country combed
  // outwards for a radius beyond.
  basin(a, m, colour) {
    this.frame(a, 0);
    const c = Q[COS], s = Q[SIN], turn = Q[TURN], t = Math.sqrt(Q[D2]) * a[INVERSE], key = a[KEY], F = a[DEEP], H = a[RIM], fresh = 1 - a[WORN], fine = Q[FINER],
      finer = admit(30, Q[SEE] * a[RADIUS] / this.R);
    const wide = t / (1 + a[OUTLINE] * (c * c - s * s) + a[OUTLINE + 1] * 2 * c * s + 0.05 * grain(turn * 8, 1.7, key, 7));
    const r = Q[R] = wide < 1.5 ? wide + this.meander(c * wide, s * wide, key, fine) * (wide < 0.2 ? wide * 5 : 1 - smooth(1.2, 1.5, wide)) : wide;
    const knob = fine > 0 && r < 1.3 ? fine * this.massifs(c * r, s * r, key, finer) : 0;
    const step = r < 1 ? 0.10 * smooth(0.40, 0.47, r) + 0.22 * smooth(0.50, 0.56, r) + 0.26 * smooth(0.68, 0.76, r) + 0.42 * smooth(0.92, 1.0, r) : 1, over = smooth(1, 1.03, r);
    let h = (-F + (F + H) * step) * (1 - over) + H * over * (1 - smooth(1.0, 2.1, r)), rings = 0;
    if (r > 0.4 && r < 1.3) {
      rings = this.rings(r) * clamp(0.75 + 0.9 * grain(turn * 16, 3.1, key + 1, 15));
      h += (F + H) * 0.34 * rings * clamp(0.1 + 1.25 * knob, 0, 1.2) * (0.4 + 0.6 * fresh);
    }
    h += F * 0.045 * knob * smooth(0.36, 0.5, r) * (1 - smooth(0.95, 1.1, r));
    if (fine > 0 && r > 0.74 && r < 2.5) {
      const l = Math.log2(r) * 3; let comb = grain(turn * 64, l, key + 21, 63); if (finer > 0) comb += 0.6 * finer * grain(turn * 128, l * 2, key + 23, 127);
      h += fine * fresh * H * 0.34 * comb * smooth(0.74, 1.1, r) * (1 - smooth(1.4, 2.5, r));
    }
    this.when[m] = a[AGE]; this.rank[m] = 0; this.high[m] = h * (1 - smooth(2.1, 2.55, t));
    this.wipe[m] = 1 - smooth(0.95, 1.25, r); this.veil[m] = (1 - smooth(1.05, 2.3, r)) * (0.3 + 0.6 * fresh);
    if (r <= 0.95) this.seal(a[AGE], 0); if (colour) { this.tint[m] = 1; this.stain[m] = 0; this.bare[m] = clamp(rings * 1.4) * fresh * 0.6; }
    return m + 1;
  }

  meander(x, y, key, fine) { const b = 0.055 * grain(x * 5, y * 5, key + 5); return fine > 0 ? b + fine * 0.022 * grain(x * 14, y * 14, key + 6) : b; }
  massifs(x, y, key, finer) {
    const k = grain(x * 13, y * 13, key + 7) + 0.7 * grain(x * 29, y * 29, key + 8); return finer > 0 ? k + 0.45 * finer * grain(x * 63, y * 63, key + 9) : k;
  }
  rings(r) {
    const band = (z) => z < -1 || z > 1.7 ? 0 : z < 0 ? smooth(-1, 0, z) : 1 - smooth(0, 1.7, z);
    return 0.9 * band((r - 0.51) / 0.06) + band((r - 0.72) / 0.08) + 0.5 * band((r - 1) / 0.07);
  }

  // Chains and clusters thrown out by a young crater, and its rays.
  spray(a, w, m, colour, jets) {
    this.frame(a, w);
    const r = Math.sqrt(Q[D2]) * a[w + INVERSE], out = this.options.lunar ? smooth(0.95, 1.12, r) : 1, far = Math.sqrt(a[w + REACH2]) * a[w + INVERSE], key = a[w + KEY], l = Math.log2(r + 1e-9);
    const main = grain(Q[TURN] * 16, l * 0.3, key + 71, 15), fine = r > 1.5 && r < 7 ? admit(30, Q[SEE] * a[w + RADIUS] / this.R) : 0;
    this.when[m] = a[w + AGE] - 1e-5; this.rank[m] = Math.min(this.sum.length - 1, a[w + RANK] + 4); this.wipe[m] = 0; this.veil[m] = 0;
    this.high[m] = fine > 0 ? fine * smooth(1.5, 1.9, r) * (1 - smooth(5.5, 7, r)) * this.secondaries(r, l, key) * a[w + RADIUS] : 0;
    if (colour) { this.tint[m] = this.options.bright * (jets ? mix(0.80, 1, smooth(1.6, 3.8, r)) : 1); this.stain[m] = (jets ? 0.94 * this.jets(jets, r) : this.beam(r, l, far, key, main)) * (0.35 + 0.65 * a[w + LIT]) * mix(0.42, 1, smooth(4000, 17000, a[w + RADIUS])) * out; this.bare[m] = 0; }
    return m + 1;
  }

  // A ray is a direction that caught more: longer, brighter, frayed.
  beam(r, l, far, key, main) {
    const split = grain(Q[TURN] * 64, l * 0.6, key + 73, 63), run = r / (far * clamp(0.34 + 0.75 * main + 0.45 * split, 0.12, 1)); if (run >= 1) return 0;
    // in splashes along its way, not in one stroke
    const splash = clamp(0.62 + 0.9 * grain(Q[TURN] * 24 + 0.8 * l, l * 5, key + 83, 23) + 0.5 * split);
    return (1 - run) ** 1.35 * (0.25 + 0.75 * clamp(0.42 + 0.9 * split + 0.5 * main + 0.7 * grain(Q[TURN] * 256, l * 1.3, key + 79, 255))) * mix(1, splash, smooth(1.4, 3.5, r)) * Math.min(1, 0.55 + 0.9 / r);
  }

  // Pits on a lattice of direction and log distance, thickest along the rays.
  secondaries(r, l, key) {
    const N = 128, x = Q[TURN] * N, y = l * 13, i0 = Math.floor(x), j0 = Math.floor(y), wide = TAU * r / N; let h = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i & (N - 1), j, key), cx = i + 0.2 + 0.6 * unit(n), cy = j + 0.2 + 0.6 * unit(n, 10);
      const e = unit(n, 5), size = 0.13 + 0.36 * e * e * e, ax = x - cx, ay = (y - cy) * 1.05, d = (ax * ax + ay * ay) / (size * size); if (d >= 2.89) continue;
      if (unit(n, 20) > grain(cx / 8, cy * 0.06, key + 73, 15) * 1.3 + 0.08) continue;
      const z = Math.sqrt(d); h += (z < 1 ? -1 + 1.28 * d : 0.4 * (1.7 - z)) * size * wide * 0.2;
    }
    return h;
  }

  // Lava rises until the wanted share of the globe is under it.
  findTide() {
    const total = 1600, turn = Math.PI * (3 - Math.sqrt(5)), gap = new Float64Array(total), see = 14 / this.widest;
    this.dry = true;
    for (let i = 0; i < total; i++) {
      const y = 1 - 2 * (i + 0.5) / total, r = Math.sqrt(1 - y * y);
      gap[i] = this.sample(r * Math.cos(turn * i), y, r * Math.sin(turn * i), see) + this.crustal * (1 - this.low);
    }
    gap.sort(); this.dry = false; return gap[Math.min(total - 1, Math.floor(this.options.mare * total))];
  }

  // Height in metres. `see` is the finest angular frequency wanted. `youth`
  // erases craters older than 1 - youth, for ground renewed by something else.
  sample(x, y, z, see = 1e12, out = null, youth = 0) {
    Q[PX] = x; Q[PY] = y; Q[PZ] = z; Q[SEE] = see;
    const at = locate(x, y, z, this.at), basins = this.basins, heroes = this.heroes; let m = 0;
    this.late.fill(9); this.early.fill(9); this.whole = true; this.sure = youth > 0 ? 1.005 * (1 - youth) : 9;
    // the greatest first: they are few enough to test in turn
    for (let i = 0; i < basins.length; i++) if (this.within(basins[i], 0)) m = this.basin(basins[i], m, out);
    for (let i = 0; i < heroes.length; i++) if (!this.gone(heroes[i][AGE], heroes[i][RANK]) && this.within(heroes[i], 0)) m = this.young(heroes[i], 0, m, out, this.streaks && this.streaks[i]);
    m = this.gather(this.rays, at, m, out);
    m = this.gather(this.layers, at, m, out);
    this.crust(x, y, z, see);
    return this.settle(m, out, youth);
  }

  within(a, w) {
    const dx = Q[PX] - a[w], dy = Q[PY] - a[w + 1], dz = Q[PZ] - a[w + 2], d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= a[w + REACH2]) return false; Q[DX] = dx; Q[DY] = dy; Q[DZ] = dz; Q[D2] = d2; return true;
  }

  young(a, w, m, out, jets = null) { if (Q[D2] * a[w + INVERSE] * a[w + INVERSE] < 6.25) m = this.strike(a, w, m, out); return this.spray(a, w, m, out, jets); }

  // Inside its rim a crater leaves nothing of any older and smaller one, so
  // those are not worked out. The rising of the lava parts two eras: what came
  // after it says nothing about the ground it rose over.
  seal(age, rank) {
    if (age > this.sure) return; const { late, early } = this, n = late.length;
    for (let k = rank; k < n && late[k] > age; k++) late[k] = age;
    if (this.dry || age >= this.options.mareAge) for (let k = rank; k < n && early[k] > age; k++) early[k] = age;
  }

  gone(age, rank) { return rank > 0 && age > (this.dry || age < this.options.mareAge ? this.late : this.early)[rank - 1]; }

  gather(beds, at, m, out) {
    for (let l = 0; l < beds.length; l++) {
      const bed = beds[l], lod = admit(bed.f, Q[SEE]); if (!lod) break;
      const N = bed.n * SPLIT, I = Math.min(N - 1, Math.max(0, Math.floor(at.s * N))), J = Math.min(N - 1, Math.max(0, Math.floor(at.t * N)));
      const key = (at.f * N + J) * N + I, slot = (I + J * 17 + at.f * 131) & (SLOTS - 1);
      if (bed.keys[slot] !== key) { bed.keys[slot] = key; this.load(bed, slot, at.f, I, J); }
      const from = m; let w = slot * MOST * STRIDE; this.whole = lod === 1;
      for (let i = bed.counts[slot]; i > 0 && m < PILE - 2; i--, w += STRIDE) if (!this.gone(bed.data[w + AGE], bed.data[w + RANK]) && this.within(bed.data, w)) m = bed.young ?
        this.young(bed.data, w, m, out) : this.strike(bed.data, w, m, out);
      if (lod < 1) for (let k = from; k < m; k++) { this.high[k] *= lod; this.wipe[k] *= lod; this.veil[k] *= lod; this.stain[k] *= lod; this.bare[k] *= lod; }
    }
    return m;
  }

  // What they fell on: a lopsided crust and broken ground, kept by scale.
  crust(x, y, z, see) {
    const sum = this.sum, o = this.options, n = this.near; sum.fill(0); this.low = 0;
    if (this.swellHeight > 0) {
      const broad = this.nA.noise(x * 1.1, y * 1.1, z * 1.1), mid = this.nA.noise(x * 2.7 + 5, y * 2.7, z * 2.7);
      if (o.mare > 0) this.low = smooth(-0.15, 0.8, x * n[0] + y * n[1] + z * n[2] + 0.55 * broad + 0.3 * mid);
      sum[0] = this.swellHeight * (0.8 * broad + 0.42 * mid - 2.8 * this.low);
    }
    if (o.hills > 0) for (let k = 1, f = 1.15 / this.widest; k < 4 && k < sum.length; k++, f *= 2.4) {
      const lod = admit(f, see); if (!lod) break;
      sum[k] = o.hills * lod * 0.026 * this.R / f * (k & 1 ? this.nA : this.nB).noise(x * f, y * f + k, z * f);
    }
    if (this.under) for (let k = 0; k < sum.length; k++) sum[k] += this.under[k];
  }

  // The events in order, oldest first.
  settle(m, out, youth) {
    const o = this.options, sum = this.sum, count = sum.length, order = this.order, when = this.when, wipe = this.wipe, veil = this.veil, high = this.high;
    for (let i = 0; i < m; i++) { let k = i; const t = when[i]; while (k > 0 && when[order[k - 1]] < t) { order[k] = order[k - 1]; k--; } order[k] = i; }
    const left = 1.34 * (1 - youth);
    let floor = 1, base = 1, shade = 1, rock = 0, lava = 0, kept = 1, poured = this.dry, last = this.under ? count - 1 : Math.min(3, count - 1);
    for (let i = 0; i <= m; i++) {
      const e = i < m ? order[i] : -1;
      if (!poured && (e < 0 || when[e] < o.mareAge)) {
        poured = true; const wet = this.pour(count); lava = wet * this.dark;
        // near its shores the lava is thin, and ages of impacts have dug the pale ground up through it
        if (wet > 0) { const black = o.lunar ? mix(0.74, o.dark, smooth(-40, 420, this.sunk)) : mix(0.86, o.dark, smooth(-300, 1100, this.sunk)); floor = mix(1, black, lava); shade = mix(mix(shade, 1, wet), black, lava); base = mix(base, floor, wet); rock *= 1 - wet; kept *= 1 - wet; }
      }
      if (e < 0) break;
      const keep = left >= 1.34 ? 1 : left <= 0 ? 0 : smooth(1.25 * left, 0.75 * left, when[e]); if (keep <= 0) continue;
      const k = this.rank[e], w = wipe[e] * keep, v = Math.max(w, veil[e] * keep);
      if (v > 0) { if (k > 0) sum[k - 1] *= 1 - 0.5 * w; for (let q = k; q <= last; q++) sum[q] *= 1 - (q < k + 2 ? w : v); kept *= 1 - v; }
      sum[k] += high[e] * keep; if (k > last) last = k;
      // a crater wider than the lava is deep has dug the pale ground up from under it
      if (o.lunar && poured && lava > 0 && w > 0 && k <= this.deep) { lava *= 1 - w; floor = mix(floor, 1, w); base = mix(base, 1, w); }
      if (out) { // (what is dug out of a pale wall is as pale as the wall)
        shade = mix(mix(shade, base, w), this.tint[e], this.stain[e] * keep); base = mix(base, shade, 0.85 * smooth(0.4, 1, w)); rock = Math.max(rock * (1 - v), this.bare[e] * keep); }
    }
    let h = 0; for (let k = 0; k <= last; k++) h += sum[k];
    if (out) { out.albedo = shade * this.mottle(lava); out.rock = rock; out.mare = lava; out.dust = (1 - rock) * mix(9, 4, lava); out.fresh = 1 - kept; }
    return h;
  }

  // No two flows of lava are as dark, nor is old debris of one make: broad soft
  // patches, over which everything that struck later has drawn its own.
  mottle(lava) {
    const x = Q[PX], y = Q[PY], z = Q[PZ], see = Q[SEE], nA = this.nA, nB = this.nB; let n = 0.5 * nA.noise(x * 2.3 + 9, y * 2.3, z * 2.3) + 0.34 * nB.noise(x * 6.1, y * 6.1 + 9, z * 6.1);
    for (let k = 0, f = 15, a = 0.24; k < 5; k++, f *= 2.6, a *= 0.8) { const lod = admit(f, see); if (!lod) break; n += lod * a * (k & 1 ? nB : nA).noise(x * f, y * f, z * f + 9); }
    return this.options.lunar ? this.units(x, y, z, n, lava) : 1 + n * mix(0.17, 0.36, lava);
  }

  // From space the flows part along clear lines, each as dark as the iron and
  // titanium in it; the highlands differ less, and by degrees.
  units(x, y, z, n, lava) {
    const nA = this.nA, nB = this.nB, own = nA.noise(x * 3.7 + 21, y * 3.7, z * 3.7) + 0.30 * nB.noise(x * 11.3, y * 11.3, z * 11.3 + 4) + 0.12 * nA.noise(x * 37, y * 37 + 6, z * 37) + 0.06 * nB.noise(x * 118, y * 118 + 6, z * 118);
    const other = nB.noise(x * 5.9, y * 5.9 + 31, z * 5.9) + 0.26 * nA.noise(x * 19, y * 19, z * 19 + 8) + 0.10 * nB.noise(x * 61, y * 61, z * 61 + 2);
    const flows = 1.10 - 0.34 * smooth(0.02, 0.09, own) + 0.20 * smooth(0.22, 0.30, other), high = 1.02 + 0.09 * smooth(-0.35, 0.55, own) - 0.12 * smooth(-0.1, 0.7, other);
    return mix(high * (1 + 0.21 * n), flows * (1 + 0.20 * n), lava);
  }

  // The same lava at every resolution, so whatever a later crater uncovers is
  // the drowned ground as it looks at that crater's own scale. A small hollow
  // in country far above the lava is filled as level, but with pale debris:
  // `dark` is the share that is lava.
  pour(count) {
    const sum = this.sum, level = this.tide - this.crustal * (1 - this.low), soft = 60; let raw = 0, was = 0, wet = 0, reach = 1700; this.dark = 1;
    for (let k = 0; k < count; k++) {
      if (k > 0) { reach *= 0.6; if (was - level > 0.4 * reach) this.dark = Math.min(this.dark, 1 - smooth(0.4 * reach, reach, was - level)); }
      raw += sum[k]; const d = level - raw; if (k <= 2) this.sunk = d; wet = d > -soft ? smooth(-soft, soft, d) : 0; const top = raw + d * wet; sum[k] = top - was; was = top;
    }
    if (wet > 0) sum[Math.min(3, count - 1)] += wet * this.wrinkles(Q[PX], Q[PY], Q[PZ], Q[SEE]);
    return wet;
  }

  // Low, crooked swells where the lava sheet settled and buckled.
  wrinkles(x, y, z, see) {
    const f = this.R / 62000, lod = admit(f * 5, see); if (!lod) return 0;
    const bend = this.nB.noise(x * f * 0.6, y * f * 0.6 + 3, z * f * 0.6), n = this.nA.noise(x * f + 0.5 * bend, y * f, z * f - 0.5 * bend), b = Math.abs(n);
    const side = n > 0 ? 0.05 : 0.11, crest = b < side ? 1 - b / side : 0, broad = b < 0.3 ? 1 - b / 0.3 : 0;
    return lod * smooth(-0.1, 0.5, bend) * (70 * broad * broad + 90 * crest * crest * (3 - 2 * crest));
  }
}
const _c = {}, _p = {};
