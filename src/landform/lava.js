// Volcanic ground. Broad shields with nested collapse pits, tongues of lava of
// every size laid over one another down the slope, cinder cones and gaping
// cracks along the vents. The youngest tongues glow through their crust.
import { hash3, locate } from './lattice.js';
import { Bed, Nearby, REACH, turned } from './bed.js';
import { createCraters } from './craters.js';
import { grain } from './grain.js';
import { Pile } from './pile.js';
import { admit, around, clamp, lower, mix, smooth, unit } from './shape.js';
import { ACROSS, AGE, ALONG, BEND, EDGE, HALF, KEY, LONG, OWN, PX, PY, PZ, Q, RANK, SEE, U, V, meets, passes } from './strip.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

// What a tongue of lava, a crack or a cone adds to a strip's record.
const KIND = OWN, THICK = OWN + 1, ROUGH = OWN + 2, HEAT = OWN + 3, STRIDE = OWN + 4;
const TONGUE = 0, CRACK = 1, CONE = 2;
// A shield's record; its pits follow, each with a place, a radius and a floor.
const WIDE = 9, TALL = 10, MARK = 11, FIRE = 12, PITS = 13, PIT = 14, SHIELD = 30;
const PILE = 64;                                  // the most events at one point
const _n = {};
// Distance from the seams of a crust broken into plates, 0 on a seam.
const plate = (x, y, key) => {
  const i0 = Math.floor(x), j0 = Math.floor(y); let first = 9, second = 9;
  for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    const n = hash3(i, j, key), a = x - i - 0.1 - 0.8 * unit(n), b = y - j - 0.1 - 0.8 * unit(n, 10), d = a * a + b * b;
    if (d < first) { second = first; first = d; } else if (d < second) second = d;
  }
  return Math.sqrt(second) - Math.sqrt(first);
};
// Light from the seams: thin, some of them closed, blurred where they are too fine to see.
const seams = (x, y, key, f, see) => {
  const lod = admit(f * 4, see); if (!lod) return 0.05;
  const bx = x + 0.35 * grain(x * 1.7, y * 1.7, key + 3), by = y + 0.35 * grain(x * 1.7, y * 1.7, key + 4), heat = smooth(-0.35, 0.5, grain(x * 0.6, y * 0.6, key + 5)),
    g = plate(bx, by, key), small = plate(bx * 3.1, by * 3.1, key + 1);
  return mix(0.05, clamp(heat * (1 - smooth(0.02, 0.10, g)) + 0.55 * heat * heat * (1 - smooth(0.02, 0.09, small)) + 0.03), lod);
};

// Height of a shield against distance from its middle, both from 0 to 1.
const flank = (t) => t >= 1 ? 0 : Math.pow(1 - t, 1.35) * (1 + t);
const fallOff = (t) => t >= 1 ? 0 : 1.35 * Math.pow(1 - t, 0.35) * (1 + t) - Math.pow(1 - t, 1.35);

export function createLava(options) { return new Lava(options); }

export class Lava {
  constructor({ seed, R, gravity = 0.6, activity = 0.5, ...options }) {
    const o = this.options = {
      shields: 14,                                // great volcanoes on the globe
      tall: clamp(3600 / gravity, 2500, 14000),   // height of the greatest, metres
      flows: 0.8,                                 // how closely tongues of lava overlap
      hot: 0.045 * activity,                      // share of them that still glow, three times this where eruptions gather
      cones: 0.5, cracks: 0.35,                   // how common they are near the vents
      blocky: 0.5,                                // share of tongues with a rubble crust, the rest is ropy
      swell: 1,                                   // long undulation of the plains
      craters: 0.04, finest: 300,                 // impacts since the last resurfacing, and the least that air lets through, metres
      ...options,
    };
    this.R = R; this.activity = activity; const rng = makeRng(seed + ':lava:1'), salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':lava:A')); this.nB = new TerrainSimplex(makeRng(seed + ':lava:B'));
    this.swellHeight = 1100 * Math.sqrt(R / 1e6) * o.swell; this.shields = this.layShields(rng, salt);
    this.scars = o.craters > 0 ?
      createCraters({ seed: seed + ':lava', R, gravity, density: o.craters, finest: o.finest, basins: 0, mare: 0, swell: 0, hills: 0, heroes: 0, rayed: 0.1 }) : null;
    this.pile = new Pile(this.scars ? this.scars.sum.length : 18, PILE); if (this.scars) this.scars.under = this.pile.top;
    this.glow = new Float64Array(PILE); this.crust = new Float64Array(PILE); this.rubble = new Float64Array(PILE); this.over = new Float64Array(PILE);
    this.sealed = new Float64Array(this.pile.top.length);
    this.near = new Nearby({ n: 16, count: this.shields.length / SHIELD,
      touches: (i, c, far) => { const a = this.shields, w = i * SHIELD; return Math.hypot(a[w] - c.x, a[w + 1] - c.y, a[w + 2] - c.z) < 1.35 * a[w + WIDE] + far; } });
    const bed = (n, per, k, make) => new Bed({ n, per, stride: STRIDE, most: 30, salt: salt + 7919 * k,
      make: (a, w, p, h, h2, h3) => make.call(this, a, w, p, h, h2, h3, Math.PI / 2 / n), touches: (a, w, c, far) => passes(a, w, c.x, c.y, c.z, far) }),
      across = (size) => Math.max(5, Math.round(Math.PI / 2 * R / size));
    // each with the coarsest view in which its largest members show
    this.beds = []; const add = (size, per, k, make, widest) => { const b = bed(across(size), per, k, make); b.least = 1 / (widest ? widest / R : 0.27 * b.cell); this.beds.push(b); };
    if (o.flows > 0) for (let k = 0, size = 230000; size > 200; k++, size /= 3) add(size, 3, k, this.tongue);
    if (o.cracks > 0) for (const size of [60000, 17000]) add(size, 2, size, this.crack, 56);
    if (o.cones > 0) for (const size of [16000, 5000]) add(size, 2, size, this.cone, 790);
    this.at = {}; this.mark = {}; this.slope = new Float64Array(3);
  }

  layShields(rng, salt) {
    const o = this.options, count = Math.round(o.shields), list = new Float64Array(count * SHIELD);
    for (let i = 0, w = 0; i < count; i++, w += SHIELD) {
      const z = 2 * rng() - 1, t = rng() * Math.PI * 2, r = Math.sqrt(1 - z * z), size = i === 0 ? 1 : 0.25 + 0.75 * rng() ** 1.6,
        tall = o.tall * size * (0.8 + 0.2 * rng()), p = { x: r * Math.cos(t), y: z, z: r * Math.sin(t) };
      list[w] = p.x; list[w + 1] = p.y; list[w + 2] = p.z; turned(list, w + ALONG, p, rng());
      list[w + WIDE] = Math.min(0.42, tall * (15 + 9 * rng()) / this.R); list[w + TALL] = tall; list[w + MARK] = hash3(i, 3, salt) >>> 1;
      list[w + FIRE] = rng() < 0.9 * this.activity ? 0.4 + 0.6 * rng() : 0;
      // the summit fell in more than once, each time at another level
      const pits = list[w + PITS] = 1 + Math.floor(3.99 * rng()), wide = 0.055 + 0.06 * rng(); let floor = tall * (0.10 + 0.10 * rng());
      for (let k = 0; k < pits; k++) {
        const b = w + PIT + 4 * k, away = k ? wide * (0.5 + 0.8 * rng()) : 0, turn = rng() * Math.PI * 2;
        list[b] = away * Math.cos(turn); list[b + 1] = away * Math.sin(turn); list[b + 2] = wide * (k ? 0.35 + 0.45 * rng() : 1);
        list[b + 3] = tall * flank(wide * 0.9) - floor; floor += tall * 0.045 * (0.4 + rng());
      }
    }
    return list;
  }

  swellAt(x, y, z) { return this.swellHeight * (0.8 * this.nA.noise(x * 1.6, y * 1.6, z * 1.6) + 0.3 * this.nA.noise(x * 4.3, y * 4.3 + 7, z * 4.3)); }

  // The slope of the country at p, rise over run, as a tangent vector.
  slopeAt(p) {
    const g = this.slope, a = this.shields, k = this.swellHeight / this.R; this.nA.noiseD(p.x * 1.6, p.y * 1.6, p.z * 1.6, _n);
    let gx = 1.28 * k * _n.x, gy = 1.28 * k * _n.y, gz = 1.28 * k * _n.z;
    for (let w = 0; w < a.length; w += SHIELD) {
      const dx = a[w] - p.x, dy = a[w + 1] - p.y, dz = a[w + 2] - p.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz), t = d / a[w + WIDE]; if (t >= 1 || d < 1e-6) continue;
      const s = a[w + TALL] * fallOff(t) / (a[w + WIDE] * this.R * d); gx += dx * s; gy += dy * s; gz += dz * s;
    }
    const d = gx * p.x + gy * p.y + gz * p.z; g[0] = gx - d * p.x; g[1] = gy - d * p.y; g[2] = gz - d * p.z; return Math.sqrt(g[0] * g[0] + g[1] * g[1] + g[2] * g[2]);
  }

  // Lays a record's axis down the slope, turned aside a little.
  downhill(a, w, p, aside) {
    const steep = this.slopeAt(p), g = this.slope, k = -1 / (steep + 1e-12), c = Math.cos(aside), s = Math.sin(aside), i = w + ALONG, ux = g[0] * k, uy = g[1] * k,
      uz = g[2] * k, vx = p.y * uz - p.z * uy, vy = p.z * ux - p.x * uz, vz = p.x * uy - p.y * ux;
    a[i] = ux * c + vx * s; a[i + 1] = uy * c + vy * s; a[i + 2] = uz * c + vz * s; a[i + 3] = vx * c - ux * s; a[i + 4] = vy * c - uy * s; a[i + 5] = vz * c - uz * s; return steep;
  }

  // Eruptions keep to a few regions.
  livelyAt(x, y, z) { return 3 * smooth(0.1, 0.7, this.nB.noise(x * 2.1 + 4, y * 2.1, z * 2.1)); }

  // Distance to the nearest summit above p.
  summitAt(p) {
    const a = this.shields; let far = 9;
    for (let w = 0; w < a.length; w += SHIELD) {
      const dx = p.x - a[w], dy = p.y - a[w + 1], dz = p.z - a[w + 2], d = Math.sqrt(dx * dx + dy * dy + dz * dz); if (d < a[w + WIDE] && d < far) far = d;
    }
    return far;
  }

  // How near the vents a place is: on a shield, or along the seams of the crust.
  ventsAt(p) {
    let near = 0;
    for (let w = 0; w < this.shields.length; w += SHIELD) {
      const a = this.shields, dx = p.x - a[w], dy = p.y - a[w + 1], dz = p.z - a[w + 2];
      near = Math.max(near, 1 - smooth(0.5, 1.2, Math.sqrt(dx * dx + dy * dy + dz * dz) / a[w + WIDE]));
    }
    return clamp(0.6 * near + smooth(0.75, 0.95, 1 - Math.abs(this.nB.noise(p.x * 2.6, p.y * 2.6, p.z * 2.6))));
  }

  tongue(a, w, p, h, h2, h3, cell) {
    const o = this.options, small = 1 - smooth(1500, 9000, cell * this.R), field = small > 0 ? this.nB.noise(p.x * 0.09 / cell, p.y * 0.09 / cell, p.z * 0.09 / cell) : 0;
    if (unit(h, 18) >= o.flows * mix(1, clamp(0.55 + 1.3 * field, 0.12, 1.25), small)) return 0;
    // broad lobes on level ground, narrow streams on steep slopes
    const m = hash3(h2, h3, 71), steep = this.downhill(a, w, p, (unit(h2, 10) - 0.5) * 1.1),
      slim = Math.min(0.42, mix(0.34, 0.08, smooth(0.002, 0.04, steep)) * (0.6 + 0.8 * unit(m)) * (1 + 1.4 * small)), bend = (unit(m, 10) - 0.5) * 0.7;
    // how far its farthest point lies from its middle, in lengths
    const b = Math.abs(bend), front = 1 - 1.6 * slim, span = Math.max(Math.hypot(front, b * front * front) + 1.95 * slim, Math.hypot(1, b + 1.3 * slim));
    const long = Math.min(cell * (0.42 + 0.24 * unit(h2)), REACH * cell / span, Math.max(0.08 * cell, 0.92 * this.summitAt(p))), half = long * slim, born = unit(h3),
      lively = this.livelyAt(p.x, p.y, p.z), hot = o.hot * lively * mix(1, 2.5 * smooth(0.4, 0.8, field), small);
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = long; a[w + HALF] = half; a[w + BEND] = bend / long; a[w + KEY] = m >>> 1;
    a[w + AGE] = mix(0.4 + 0.6 * born, 0.004 + 0.99 * born * born * born, smooth(0, 2.2, lively)); a[w + RANK] = this.pile.rankOf(half) + 1; a[w + EDGE] = half * 2.1;
    a[w + KIND] = TONGUE; a[w + THICK] = 1.15 * Math.pow(half * this.R, 0.41) * (0.7 + 0.6 * unit(m, 20)); a[w + ROUGH] = unit(h2, 20) < o.blocky ? 1 : 0;
    a[w + HEAT] = born < hot ? smooth(1, 0.2, born / hot) : 0;
    return Math.min(REACH * cell, long * span);
  }

  crack(a, w, p, h, h2, h3, cell) {
    if (unit(h, 18) >= 1.6 * this.options.cracks * this.ventsAt(p)) return 0;
    const m = hash3(h2, h3, 73), long = cell * (0.25 + 0.4 * unit(h2)), half = (14 + 42 * unit(m) ** 2) / this.R; this.downhill(a, w, p, (unit(h2, 10) - 0.5) * 0.9);
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = long; a[w + HALF] = half; a[w + BEND] = (unit(m, 10) - 0.5) * 0.3 / long; a[w + KEY] = m >>> 1;
    a[w + AGE] = 0.02 + 0.5 * unit(h3); a[w + RANK] = this.pile.rankOf(half); a[w + EDGE] = half * 11.5;
    a[w + KIND] = CRACK; a[w + THICK] = half * this.R * 1.5; a[w + ROUGH] = 1; a[w + HEAT] = unit(m, 20) < 0.2 * this.activity * this.livelyAt(p.x, p.y, p.z) ? 1 : 0; return long;
  }

  cone(a, w, p, h, h2, h3, cell) {
    if (unit(h, 18) >= 1.1 * this.options.cones * this.ventsAt(p)) return 0;
    const m = hash3(h2, h3, 79), wide = Math.min(cell * 0.3, (170 + 620 * unit(h2) ** 1.6) / this.R); turned(a, w + ALONG, p, unit(h2, 10));
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = a[w + EDGE] = 1.22 * wide; a[w + HALF] = wide; a[w + BEND] = 0; a[w + KEY] = m >>> 1;
    a[w + AGE] = 0.03 + 0.6 * unit(h3); a[w + RANK] = this.pile.rankOf(wide) + 1;
    a[w + KIND] = CONE; a[w + THICK] = wide * this.R * (0.27 + 0.09 * unit(m)) * (1 - 0.35 * a[w + AGE]); a[w + ROUGH] = unit(m, 10);
    a[w + HEAT] = unit(m, 20) < 0.05 * this.activity * this.livelyAt(p.x, p.y, p.z) ? 1 : 0; return 1.22 * wide;
  }

  // What a later and no smaller flow has buried here is not worked out at all.
  gather(a, w, count, colour) {
    const sealed = this.sealed;
    for (; count > 0; count--, w += STRIDE) if (a[w + AGE] < sealed[a[w + RANK]] && meets(a, w)) {
      const kind = a[w + KIND]; if (kind === TONGUE) this.lick(a, w, colour); else if (kind === CRACK) this.gape(a, w, colour); else this.heap(a, w, colour);
    }
  }

  // most lava has long since weathered to one tone
  put(a, w, cut, high, cover, glow,
    rubble) { const m = this.pile.put(a[w + RANK], a[w + AGE], cut, high); this.over[m] = cover; this.glow[m] = glow; this.crust[m] = 1 - (1 - a[w + AGE]) ** 2.2;
    this.rubble[m] = rubble; }

  // A tongue: a steep lobed margin, banks along a sunken channel, and folds
  // bowed downstream where the front was slowed.
  lick(a, w, colour) {
    const R = this.R, half = a[w + HALF], see = Q[SEE], seen = admit(1.1 / half, see); if (!seen) return;
    const u = Q[U], s = u / a[w + LONG], from = s < -0.4 ? smooth(-1, -0.66, s - 0.17 * (1 + grain(Q[V] / half * 2.1, 3.5, a[w + KEY] + 11))) : 1,
      wide = 0.55 + 0.45 * smooth(-0.9, 0.5, s), nose = Math.max(0, (u - a[w + LONG]) / half + 1.6 * wide);
    if (Math.abs(Q[V]) > half * (1.6 * wide + 0.5)) return;
    const key = a[w + KEY], run = u / half, thick = a[w + THICK], fine = admit(4 / half, see), v = Q[V] + half * 0.45 * grain(run * 0.33, 0.5, key), q = v / half;
    let edge = wide * (1 + 0.32 * grain(run * 0.9, q * 1.4, key + 1)) - (nose > 0 ? Math.sqrt(q * q + nose * nose) : Math.abs(q));
    if (fine > 0 && edge < 0.15 * wide + 2.4 * thick / (half * R)) edge += fine * wide *
      (0.12 * grain(run * 3.1, q * 2.7, key + 2) + 0.03 * grain(run * 8.3, q * 7.9, key + 3));
    if (edge <= 0) return;
    const x = edge * half * R / (1.9 * thick), rise = (x >= 1 ? 1 : x * (2 - x)) * from, ran = (1 - smooth(0.1, 0.62, s)) * from, hot = colour && a[w + HEAT] > 0,
      lean = Math.max(1, half * R / 2200);
    const open = ran > 0 || hot ? Math.abs(q + 0.12 * grain(run * 0.7, 5.5, key + 4) + (lean > 1 ? 0.5 / lean * grain(run * 0.35 * lean, 7.5, key + 12) : 0)) / wide * lean : 1;
    let h = rise;
    if (ran > 0 && fine > 0 && open < 0.62) h += fine * ran * rise *
      (0.22 * smooth(0.24, 0.36, open) * (1 - smooth(0.38, 0.62, open)) - 0.38 * (1 - smooth(0.2, 0.3, open)));
    const fold = 3.4 * thick / R, folds = admit(1.4 / fold, see);
    if (folds > 0) {
      const where = smooth(-0.05, 0.45, grain(run * 0.7, q * 0.7, key + 6)) * smooth(-0.4, 0.5, s);
      if (where > 0) {
        const p = u / fold - 0.6 * q * q * Math.min(9, half / fold) + 1.7 * grain(run * 2.2, q * 2.2, key + 5) + 0.8 * grain(u / fold * 0.31, v / fold * 0.31, key + 9),
          c = p - Math.floor(p), b = c < 0.5 ? 2 * c : 2 - 2 * c;
        h += folds * where * rise * 0.12 * (b * b * (3 - 2 * b) - 0.5);
      }
    }
    let glow = 0;
    if (hot) {
      const f = Math.max(0.22 / fold, R / 240), bright = seams(u * f, v * f, key + 7, f, see), lip = 1 - smooth(0, 1.2, x), crusted = smooth(40, 500, Math.min(660, half * R * 0.3));
      const river = from * (1 - smooth(0.12, 0.26, open)) * smooth(-0.12, 0.12, 0.25 - 0.8 * s + 0.55 * grain(run * 2.3, q * 1.7, key + 10));
      glow = a[w + HEAT] * clamp(0.5 * bright + river * mix(0.35 + 0.5 * bright, 0.08 + 1.1 * bright, crusted) + 0.5 * lip * bright);
    }
    this.put(a, w, rise * seen, thick * h * seen, smooth(0, 0.25, x) * from * seen, glow * from * seen, a[w + ROUGH]);
    if (rise * seen >= 1) for (let k = a[w + RANK]; k < this.sealed.length && this.sealed[k] > a[w + AGE]; k++) this.sealed[k] = a[w + AGE];
  }

  // A crack that gapes, with spatter heaped on its lips.
  gape(a, w, colour) {
    const half = a[w + HALF], see = Q[SEE], seen = admit(1 / half, see); if (!seen) return;
    const key = a[w + KEY], u = Q[U], run = u / half, end = 1 - smooth(0.6, 1, Math.abs(u / a[w + LONG])),
      v = Q[V] + half * (3.5 * grain(run * 0.02, 0.5, key) + 0.8 * grain(run * 0.13, 2.5, key));
    const wide = end * clamp(0.75 + 0.8 * grain(run * 0.05, 4.5, key + 1), 0, 1.4); if (wide <= 0) return; const b = Math.abs(v) / (half * (0.25 + 0.75 * wide)); if (b >= 5) return;
    const drop = -(1 - smooth(0.45, 1.1, b)) * 1.6, lips = 0.42 * smooth(0.8, 1.2, b) * (1 - smooth(1.2, 5, b)) ** 2 * clamp(0.6 + grain(run * 0.21, b, key + 2), 0, 1.4),
      k = Math.min(1, wide * 2.5) * seen;
    this.put(a, w, 0.6 * (1 - smooth(1, 2, b)) * k, a[w + THICK] * (drop + lips) * k, (1 - smooth(2, 5, b)) * k, a[w + HEAT] * (1 - smooth(0.2, 0.75, b)) * k * (colour ? 1 : 0), 1);
  }

  // A cone of cinders with a crater in its top, some of them breached.
  heap(a, w) {
    const wide = a[w + HALF], see = Q[SEE], seen = admit(1.3 / wide, see); if (!seen) return;
    const key = a[w + KEY], x = Q[U] / wide, y = Q[V] / wide, d = Math.sqrt(x * x + y * y); if (d >= 1.2) return; const t = d * (1 + 0.10 * grain(x * 1.6, y * 1.6, key));
    const gap = a[w + ROUGH] > 0.55 && x > 0 ? smooth(0.45, 0.95, x / (d + 1e-9)) * smooth(0.05, 0.35, d) : 0, lip = 0.36, side = t >= 1 ? 0 : Math.pow((1 - t) / (1 - lip), 1.2);
    let h = t < lip ? 0.45 + 0.55 * (t / lip) ** 2 : side; h = Math.min(h, side); h *= 1 - 0.62 * gap * (1 - smooth(lip, 0.95, t)); const rill = admit(12 / wide, see);
    if (rill > 0 && d > 0.2) h += rill * 0.05 * grain(around(x / d, y / d) * 32, d * 2, key + 1, 31) * smooth(lip, 0.55, t) * (1 - smooth(0.8, 1, t));
    this.put(a, w, 0.95 * (1 - smooth(0.92, 1.05, t)) * seen, a[w + THICK] * h * seen, (1 - smooth(0.85, 1.05, t)) * seen, a[w + HEAT] * (1 - smooth(0.08, 0.2, t)) * seen, 0.5);
  }

  // Lowers the summit into its pits: walls that came down in benches round
  // level floors, with cracks in rings outside them.
  collapse(a, w, u, v, dome) {
    const R = this.R, wide = a[w + WIDE], key = a[w + MARK], see = Q[SEE]; let low = 1e9, inside = 0, ring = 0;
    for (let k = 0, b = w + PIT; k < a[w + PITS]; k++, b += 4) {
      const x = u - a[b], y = v - a[b + 1], d = Math.sqrt(x * x + y * y) + 1e-12, r = a[b + 2], q = d / r; if (q > 2.6) continue;
      const turn = around(x / d, y / d), out = (d - r * (1 + 0.09 * grain(turn * 8, 1.5, key + k, 7) + 0.035 * grain(turn * 32, 3.5, key + k, 31))) * wide * R, floor = a[b + 3];
      let wall = 0;
      if (out > 0) {
        const step = 420, n = out / step + 0.45 * grain(turn * 16, 5.5, key + k, 15), i = Math.floor(n), c = n - i;
        wall = Math.max(0, out + step * 0.8 * (smooth(0.5, 0.95, c) - c)) * 0.78;
      }
      if (floor + wall < low) low = floor + wall; inside = Math.max(inside, 1 - smooth(-120, 0, out));
      if (q > 1.05) {
        const rings = (q - 1) * 6 + 0.8 * grain(turn * 8, 7.5, key + k, 7), c = Math.abs(rings - Math.floor(rings) - 0.5);
        ring = Math.max(ring,
          (1 - smooth(0.05, 0.16, c)) * smooth(1.05, 1.15, q) * (1 - smooth(1.7, 2.6, q)) * smooth(-0.1, 0.35, grain(turn * 16, Math.floor(rings) * 3.7 + 0.5, key + k + 9, 15)));
      }
    }
    this.inside = inside; const seen = admit(30 / wide, see), open = lower(dome, low, 120); return (open < dome ? open - dome : 0) - 85 * ring * seen * (1 - inside);
  }

  // Height in metres; `see` is the finest angular frequency wanted.
  sample(x, y, z, see = 1e12, out = null) {
    const R = this.R, at = locate(x, y, z, this.at), pile = this.pile, top = pile.top, a = this.shields, near = this.near; pile.count = 0; top.fill(0);
    this.sealed.fill(9); Q[PX] = x; Q[PY] = y; Q[PZ] = z; Q[SEE] = see;
    for (let l = 0; l < this.beds.length; l++) { const bed = this.beds[l]; if (see <= bed.least) continue; bed.find(at); this.gather(bed.data, bed.from, bed.count, out); }
    let glow = 0, age = 1, rough = 0.5;
    for (let i = 0; i < pile.count; i++) {
      const e = pile.order[i], c = this.over[e]; pile.lay(e); glow = glow * (1 - c) + this.glow[e]; age = mix(age, this.crust[e], c);
      rough = mix(rough, this.rubble[e], c);
    }
    // the shields, and what fell in at their tops
    let base = this.swellAt(x, y, z), floor = 0, lake = 0, pu = 0, pv = 0, fume = 0; near.find(at);
    for (let n = 0; n < near.count; n++) {
      const w = near.list[near.from + n] * SHIELD, dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], wide = a[w + WIDE],
        u = (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) / wide, v = (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) / wide,
        d = Math.sqrt(u * u + v * v);
      if (d >= 1.3) continue;
      const key = a[w + MARK], t = d * (1 + (0.16 * grain(u * 1.7, v * 1.7, key) + 0.05 * grain(u * 5, v * 5, key + 1)) * smooth(0.25, 0.7, d)),
        dome = a[w + TALL] * flank(t);
      base += dome;
      if (out && a[w + FIRE] > 0) fume = Math.max(fume,
        a[w + FIRE] * (1 - smooth(0.05, 0.75, t * (1 + 0.8 * grain(u * 3, v * 3, key + 2)))) * clamp(0.7 + 0.5 * grain(u * 9, v * 9, key + 3) + 0.4 * grain(u * 31, v * 31, key + 4)));
      if (d < 0.6) { base += this.collapse(a, w, u, v, dome); if (this.inside > floor) { floor = this.inside; lake = a[w + FIRE]; pu = u * wide * R; pv = v * wide * R; } }
    }
    if (floor > 0) { for (let k = 0; k < top.length; k++) top[k] *= 1 - 0.9 * floor; age = mix(age, lake > 0 ? 0.01 : 0.3, floor); }
    // rubble on blocky crust, low swells and ropes on the rest
    const stones = admit(R / 14, see);
    if (stones > 0) {
      const f = R / 14, r = (1 - floor) * clamp(0.55 + 1.1 * this.nB.noise(x * f / 17, y * f / 17, z * f / 17), 0.12, 1.3);
      top[top.length - 1] += stones * mix(0.3, 1.1, rough * r) *
        (this.nA.noise(x * f, y * f, z * f) + 0.5 * admit(f * 2.7, see) * this.nB.noise(x * f * 2.7, y * f * 2.7, z * f * 2.7));
    }
    let h = base, fresh = 0;
    if (this.scars) {
      h += this.scars.sample(x, y, z, see, this.mark, 0.9 + 0.03 * this.livelyAt(x, y, z)); fresh = this.mark.fresh;
    } else for (let k = 0; k < top.length; k++) h += top[k];
    if (out) {
      if (floor > 0) { if (lake > 0 && floor > 0.02) glow = mix(glow, lake * seams(pu / 190, pv / 190, 5, R / 190, see), floor); else glow *= 1 - floor; rough = mix(rough, 0, floor); }
      // what the vents breathed out settles on cold ground
      out.glow = clamp(glow * (1 - fresh)); out.age = clamp(mix(age, 1, fresh)); out.rough = rough; out.sulfur = clamp(fume * (1 - 0.6 * floor)) * mix(0.35, 1, age);
    }
    return h;
  }
}
