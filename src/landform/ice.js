// Frozen ground. Double ridges, bands and sets of grooves are strips of every
// size laid over one another in order of age, with rafts of broken shell among
// them. Craters survive where the shell was not renewed, rock stands through
// where the ice is thin, and soft ice lies level in the lowest country.
import { hash3, locate } from './lattice.js';
import { Bed, Nearby, REACH, turned } from './bed.js';
import { createCraters } from './craters.js';
import { grain } from './grain.js';
import { Pile } from './pile.js';
import { admit, around, clamp, mix, smooth, unit, upper } from './shape.js';
import { ACROSS, AGE, ALONG, BEND, EDGE, HALF, KEY, LONG, OWN, PX, PY, PZ, Q, RANK, SEE, SHARE, U, V, meets, passes } from './strip.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

// What a ridge or a raft of broken shell adds to a strip's record.
const CUTS = OWN, HIGH = OWN + 1, STAIN = OWN + 2, REACHED = OWN + 3, CELL = OWN + 4, STRIDE = OWN + 5;
const TOP = 9, FALL = 10, MARK = 11, HORN = 12;    // and what a summit's record holds after its frame
const DEEP = 300, SPUR = 0.33, DRAWN = 0.72;      // how far rock is followed below the ice, metres; how much gentler spurs are than gullies; how drawn out summits are
const BRIGHT = 1.35;                              // of ice thrown out by a young crater, against what lies round it
const _g = {};
const PILE = 64;                                  // the most strips at one point
const touches = (a, w, c, far) => passes(a, w, c.x, c.y, c.z, far);

export function createIce(options) { return new Ice(options); }

export class Ice {
  constructor({ seed, R, gravity = 0.2, activity = 0.6, cover = 1, age = 0.3, ...options }) {
    const o = this.options = {
      renewed: clamp(1.2 - 1.15 * age),           // share of the globe whose shell has been made over
      lines: 0.15 + 0.55 * activity,              // how closely ridges and grooves cross
      arcs: 170 * activity,                       // the youngest lines, which run a good part of the way round
      cracks: 0.12 + 0.6 * (1 - cover),           // share of lines that gape instead of standing up in pairs
      order: cover < 1 ? 0.8 : 0.25,              // 0: grooves run every way, 1: all of them downhill, as flowing ice draws them
      chaos: 0.25 * activity * activity,          // share of country broken into rafts
      plains: 0.1 * (1 - activity),               // share of the globe under level, slowly turning ice
      since: 0.003 + 0.1 * age * age,             // age of the renewed shell, as a share of the world's
      lanes: false,                               // renewed along lanes between old blocks, not in provinces
      relief: 1,                                  // height of ridges
      swell: 1,                                   // long undulation of the shell
      peaks: cover < 1 ? 2100 : 0,                // height of the ranges that stand in the ice, metres
      ranges: 1 - cover,                          // how much of the globe they hold, 0 to 1
      craters: 0.05 + 0.95 * age,                 // density where the shell is old
      stain: 0.2 + 0.8 * activity,                // salts and tars that well up along the lines
      dirt: 0.55 * age,                           // darkening of ground left to lie
      laid: 0,                                    // how much deeper than elsewhere that dust lies
      dusk: 0,                                    // how dark whole provinces are with what the lines let out
      ...options,
    };
    this.R = R; this.cover = cover; this.block = 0.5;                // how dark the old block just asked about is
    const rng = makeRng(seed + ':ice:1'), salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':ice:A')); this.nB = new TerrainSimplex(makeRng(seed + ':ice:B'));
    this.tall = clamp(60 / gravity, 120, 420) * o.relief; this.swellHeight = 900 * Math.sqrt(R / 1e6) * o.swell;
    this.joints = new Float64Array(108); this.salt = salt;
    this.edge = this.quantile((x, y, z) => this.renewal(x, y, z), 1 - o.renewed);
    this.scars = o.craters > 0 ?
      createCraters({ seed: seed + ':ice', R, gravity, keen: o.keen ?? 1, density: Math.min(1, o.craters), basins: o.craters > 0.6 ? 0.5 : 0, mare: 0, depth: 0.55, swell: 0, hills: 0,
        heroes: 1 + 5 * o.craters, rayed: o.rayed ?? o.craters, bright: BRIGHT, complexD: clamp(620 / gravity, 2000, 9000) }) :
      null;
    this.pile = new Pile(this.scars ? this.scars.sum.length : 18, PILE); if (this.scars) this.scars.under = this.pile.top;
    this.beds = [];
    for (let k = 0, n = 5; Math.PI / 2 / n * R > 260; k++, n = Math.round(n * 2.2)) {
      this.beds.push(new Bed({ n, per: 4, stride: STRIDE, most: 30, salt: salt + 7919 * k, touches,
        make: (a, w, p, h, h2, h3) => this.strip(a, w, p, h, h2, h3, Math.PI / 2 / n, false) }));
    }
    this.lines = [];
    for (let k = 0, size = 330000; size > 1500; k++, size /= 2.1) {
      const n = Math.max(4, Math.round(Math.PI / 2 * R / size));
      this.lines.push(new Bed({ n, per: 18, stride: STRIDE, most: 40, split: 8, salt: salt + 6151 * (k + 1), touches,
        make: (a, w, p, h, h2, h3) => this.strip(a, w, p, h, h2, h3, Math.PI / 2 / n, true) }));
    }
    this.arcs = new Float64Array(Math.round(o.arcs) * STRIDE);
    for (let w = 0, i = 0; w < this.arcs.length; w += STRIDE, i++) {
      const z = 2 * rng() - 1, t = rng() * Math.PI * 2, r = Math.sqrt(1 - z * z), h = hash3(i, 7, salt), h2 = hash3(i, h, salt + 1);
      this.strip(this.arcs, w, { x: r * Math.cos(t), y: z, z: r * Math.sin(t) }, h, h2, hash3(h2, i, salt + 2), 0, true);
    }
    this.near = new Nearby({ n: 24, count: this.arcs.length / STRIDE, touches: (i, c, far) => passes(this.arcs, i * STRIDE, c.x, c.y, c.z, far) });
    this.rafts = o.chaos > 0 ? [340000, 90000].map((size, k) => {
      const n = Math.max(4, Math.round(Math.PI / 2 * R / size));
      return new Bed({ n, per: o.chaos > 0.6 ? 2 : 1, stride: STRIDE, most: 14, salt: salt + 104729 * (k + 1), make: (a, w, p, h, h2, h3) => this.raft(a, w, p, h, h2, h3, Math.PI / 2 / n) });
    }) : [];
    const wide = Math.round(Math.PI / 2 * R / 17000);
    if (o.peaks > 0) this.horns = new Bed({ n: wide, per: 7, stride: HORN, most: 34, salt: salt + 5,
      make: (a, w, p, h, h2, h3) => this.summit(a, w, p, h, h2, h3, Math.PI / 2 / wide) });
    this.level = -1e9; if (o.plains > 0) this.level = this.quantile((x, y, z) => this.swellAt(x, y, z), o.plains);
    this.tint = new Float64Array(PILE); this.glass = new Float64Array(PILE);
    this.at = {}; this.mark = {}; this.ring = new Float64Array(27); this.bare = 0;
  }

  quantile(f, share) {
    if (share <= 0) return -1e9; if (share >= 1) return 1e9;
    const n = 4000, turn = Math.PI * (3 - Math.sqrt(5)), v = new Float64Array(n);
    for (let i = 0; i < n; i++) { const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y); v[i] = f(r * Math.cos(turn * i), y, r * Math.sin(turn * i)); }
    return v.sort()[Math.floor(share * n)];
  }

  swellAt(x, y, z) { return this.swellHeight * (0.75 * this.nA.noise(x * 1.4, y * 1.4, z * 1.4) + 0.4 * this.nA.noise(x * 3.7, y * 3.7 + 7, z * 3.7)); }

  // 1 where the shell was made over, 0 where it is as old as the craters say.
  youngAt(x, y, z) {
    const edge = this.edge; if (edge <= -1e9) return 1; if (edge >= 1e9) return 0;
    const off = this.renewal(x, y, z) - edge, k = this.options.lanes ? 0.018 : 0.17; if (Math.abs(off) > 2 * k) return off > 0 ? 1 : 0;
    // and the line between them is frayed at every size
    const { nA, nB } = this;
    return smooth(-0.012, 0.012, off + k * (nA.noise(x * 13, y * 13, z * 13) + 0.6 * nB.noise(x * 31, y * 31, z * 31) + 0.35 * nA.noise(x * 74, y * 74, z * 74) + 0.2 * nB.noise(x * 170, y * 170, z * 170)));
  }

  // How early the shell gave way: first along the joints between blocks, or in
  // the middle of wandering provinces.
  renewal(x, y, z) {
    return this.options.lanes ? -this.jointAt(x, y, z) : this.nB.noise(x * 1.7 + 9, y * 1.7, z * 1.7) + 0.4 * this.nB.noise(x * 5, y * 5 + 4, z * 5);
  }

  // Distance to the nearest joint between blocks, shorter where the joint is
  // wide. Some blocks gave way whole, or the rest would tile the globe.
  jointAt(x, y, z) {
    const n = 2.7, a = this.joints, { nA, nB } = this; x = n * (x + 0.05 * nA.noise(x * 3, y * 3, z * 3)); y = n * (y + 0.05 * nB.noise(x * 3, y * 3, z * 3)); z *= n;
    const i0 = Math.floor(x), j0 = Math.floor(y), k0 = Math.floor(z); let own = 0, best = 1e9, m = 0, gap = 1e9;
    for (let k = k0 - 1; k <= k0 + 1; k++) for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++, m += 4) {
      const h = hash3(i, j, hash3(k, this.salt, 83)), p = a[m] = i + 0.1 + 0.8 * unit(h) - x, q = a[m + 1] = j + 0.1 + 0.8 * unit(h, 10) - y, r = a[m + 2] = k + 0.1 + 0.8 * unit(h, 20) - z, d = p * p + q * q + r * r; a[m + 3] = h;
      if (d < best) { best = d; own = m; }
    }
    this.block = unit(a[own + 3], 12); if (unit(a[own + 3], 3) < 0.34) return 0;
    for (let w = 0; w < m; w += 4) if (w !== own) {
      const p = a[w] - a[own], q = a[w + 1] - a[own + 1], r = a[w + 2] - a[own + 2], l = Math.sqrt(p * p + q * q + r * r);
      const d = ((a[w] + a[own]) * p + (a[w + 1] + a[own + 1]) * q + (a[w + 2] + a[own + 2]) * r) / (2 * l * (0.25 + 1.5 * unit((a[w + 3] ^ a[own + 3]) >>> 0, 5) ** 2)); if (d < gap) gap = d;
    }
    return gap / n;
  }

  // A ridge, a band or a set of grooves: which, how wide and how old.
  // `thin` asks for a line; else it is a band or a set of grooves.
  strip(a, w, p, h, h2, h3, cell, thin) {
    const o = this.options, R = this.R; if (cell && unit(h, 18) >= o.lines * (0.04 + 0.96 * this.youngAt(p.x, p.y, p.z))) return 0;
    const m = hash3(h2, h3, 71), kind = unit(h2), long = cell ? cell * (thin ? 0.46 + 0.2 * unit(h2, 10) : 0.40 + 0.25 * unit(h2, 10)) : 0.25 + 0.65 * unit(h2, 10) ** 2, r = unit(m, 0);
    this.lie(a, w, p, unit(h2, 20), thin ? 0.4 * o.order : o.order);
    let half, cuts, high;
    if (thin && (cell || kind < 0.94)) { // a pair of crests
      half = cell ? Math.min(long * (0.005 + 0.016 * r * r), (500 + 700 * r) / R) : (1200 + 2600 * r * r) / R; cuts = unit(m, 6) < o.cracks ? 0 : 1; high = 0.2 * half * R;
    } else if (thin || kind < 0.25) { // a band, pulled open and filled
      half = cell ? long * (0.03 + 0.07 * r * r) : (3500 + 4500 * r) / R; cuts = 5 + Math.floor(5 * unit(m, 10)); high = 0.02 * half * R;
    } else { // grooves side by side
      half = long * (0.10 + 0.24 * r); cuts = Math.max(7 + Math.floor(8 * unit(m, 10)), Math.round(half * R / (900 + 900 * unit(m, 3)))); high = 0.24 * half / cuts * R;
    }
    // small ones do not last: those there are came late
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = long; a[w + HALF] = half; a[w + BEND] = (unit(m, 20) - 0.5) * 0.55 / long; a[w + KEY] = m >>> 1;
    a[w + AGE] = 0.02 + (cell ? 0.98 * clamp((cell * R / 150000) ** 0.3, 0.12, 1) : 0.35) * unit(h3); a[w + CUTS] = cuts; a[w + HIGH] = this.tall * (1 - Math.exp(-high / this.tall));
    a[w + CELL] = cell; a[w + STAIN] = o.stain * (cuts < 2 ? 0.9 : thin || kind < 0.25 ? 0.42 : unit(m, 12) < 0.3 ? 0.55 : 0.12) * (1 - 0.65 * a[w + AGE]) * smooth(25, 600, half * R);
    if (!cell) a[w + STAIN] = o.stain * (0.75 + 0.25 * unit(m, 12)) * (cuts < 2 ? 1 : 0.55);
    a[w + REACHED] = cuts > 1 ? 1.35 : cell ? 3.4 : 4 + 4 * unit(m, 14) ** 2; a[w + RANK] = this.pile.rankOf(half); a[w + EDGE] = Math.max(cell ? 0 : 0.028, half * (a[w + REACHED] + 1.2));
    return Math.min(REACH * cell, long + 0.3 * half);
  }

  // Direction of a strip: at random, bent towards the grain of the region.
  lie(a, w, p, turn, order) {
    turned(a, w + ALONG, p, turn); if (order <= 0) return;
    const e = 0.02, f = (x, y, z) => this.swellAt(x, y, z), v = f(p.x, p.y, p.z);
    let gx = f(p.x + e, p.y, p.z) - v, gy = f(p.x, p.y + e, p.z) - v, gz = f(p.x, p.y, p.z + e) - v; const d = gx * p.x + gy * p.y + gz * p.z; gx -= d * p.x;
    gy -= d * p.y; gz -= d * p.z;
    const g = 1 / (Math.sqrt(gx * gx + gy * gy + gz * gz) + 1e-9), side = gx * a[w + ALONG] + gy * a[w + ALONG + 1] + gz * a[w + ALONG + 2] < 0 ? -order * g : order * g, i = w + ALONG;
    let x = a[i] * (1 - order) + gx * side, y = a[i + 1] * (1 - order) + gy * side, z = a[i + 2] * (1 - order) + gz * side;
    const q = 1 / Math.sqrt(x * x + y * y + z * z); x *= q; y *= q; z *= q;
    a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = p.y * z - p.z * y; a[i + 4] = p.z * x - p.x * z; a[i + 5] = p.x * y - p.y * x;
  }

  raft(a, w, p, h, h2, h3, cell) {
    // it gathers in regions
    const o = this.options;
    if (unit(h, 18) >= 2.4 * o.chaos * this.youngAt(p.x, p.y, p.z) * smooth(-0.1 - 0.5 * o.chaos, 0.5 - 0.5 * o.chaos, this.nA.noise(p.x * 2.3, p.y * 2.3 + 6, p.z * 2.3))) return 0;
    const m = hash3(h2, h3, 73), radius = cell * (0.28 + 0.36 * unit(h2));
    turned(a, w + ALONG, p, unit(h2, 10)); a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = radius; a[w + KEY] = m >>> 1;
    a[w + HALF] = Math.min(radius / (5 + 6 * unit(m, 10)), (4000 + 6000 * unit(m, 10)) / this.R); a[w + AGE] = o.chaos > 0.6 ? 0.02 + 0.16 * unit(h3) : 0.08 + 0.4 * unit(h3); a[w + CUTS] = 0.45 + 0.4 * unit(m, 0);
    a[w + HIGH] = this.tall * (0.45 + 0.5 * unit(m, 20)) * smooth(0, 5000, a[w + HALF] * this.R); a[w + STAIN] = o.stain; a[w + RANK] = this.pile.rankOf(a[w + HALF]); return radius;
  }

  gather(a, w, count, colour) { for (; count > 0; count--, w += STRIDE) if (meets(a, w)) this.cross(a, w, colour); }

  cross(a, w, colour) {
    // a stain shows from farther off than its ridge, and the longest from
    // farther still: drawn as wide as can be seen, and as much fainter
    const half = a[w + HALF], cuts = a[w + CUTS], see = Q[SEE], seen = Q[SHARE] * admit(0.8 / half, see), reach = half * a[w + REACHED], far = !a[w + CELL] && cuts < 2 ? Math.min(1, reach * see / 1.3) : 1,
      dyed = colour && cuts < 2 ? Q[SHARE] * (a[w + CELL] ? admit(2.4 / reach, see) : far) : seen;
    if (!seen && !dyed) return;
    const u = Q[U], s = u / a[w + LONG]; let v = Q[V];
    const key = a[w + KEY], run = u / half; v += half * (cuts < 2 ? 0.9 * grain(run * 0.11, 0.5, key) + 0.25 * grain(run * 0.45, 2.5, key) : 0.3 * grain(run * 0.35, 0.5, key));
    const q = v / (half * (a[w + CELL] ? cuts < 2 ? 0.35 + 0.65 * (1 - s * s * s * s) : 0.12 + 0.88 * (1 - Math.abs(s) ** 2.4) : 0.1 + 0.9 * (1 - s * s)));
    let b = Math.abs(q); if (b * far >= a[w + REACHED] + (cuts < 2 ? 0 : 0.5)) return;
    // the sides of a band are ragged where older cracks turned it
    const torn = cuts < 2 ? 0 : smooth(0.45, 0.75, b); if (torn > 0) { b += torn * 0.5 * grain(run * 1.6, q * 0.9, key + 7); if (b >= a[w + REACHED]) return; }
    const end = 1 - smooth(a[w + CELL] ? 0.72 : 0.5, 1, Math.abs(s)); let high, cut, tint = 0, glass = 0;
    if (cuts < 2) {
      const tall = 0.72 + 0.5 * grain(run * 0.21, 4.5, key), fine = admit(5 / half, see);
      if (cuts) high = b >= 1 ? 0 : b < 0.4 ? mix(0.3, 1, smooth(0, 0.4, b)) : Math.pow((1 - b) / 0.6, 1.2);
      else high = b < 0.5 ? 0.25 - 1.25 * Math.pow(1 - b / 0.5, 0.75) : b < 1.2 ? 0.25 * (1 - smooth(0.5, 1.2, b)) : 0;
      high *= tall;
      if (fine > 0 && b < 1) high += fine * 0.2 * (1 - b) * grain(run * 2.1, q * 1.6, key + 1);
      if (b > 0.9 && b < 1.9) high -= 0.10 * smooth(0.9, 1.25, b) * (1 - smooth(1.25, 1.9, b)); // the shell sags beside the load
      cut = 1 - smooth(0.9, 1.3, b);
      if (colour) {
        tint = a[w + STAIN] * (1 - smooth(0.7, a[w + REACHED], b * far)) ** 1.5 * (0.3 + 0.7 * smooth(0.35, 1.1, b)) *
          clamp(0.8 + 0.9 * grain(run * 0.05, 8.5, key + 2), a[w + CELL] ? 0.15 : 0.45, 1);
        glass = 0.8 * (1 - smooth(0.05, 0.3, b));
      }
    } else {
      cut = 1 - smooth(0.93, 1.02, b); high = 0; const fine = admit(cuts / (1.7 * half), see);
      if (fine > 0 && b < 1.02) high = fine * this.grooves(q, run, cuts, key) * cut;
      if (colour) { tint = a[w + STAIN] * (1 - smooth(0.85, 1.35, b)); glass = 0.25 * cut * (1 - a[w + AGE]); }
    }
    this.put(a[w + RANK], a[w + AGE], cut * end * seen, high * a[w + HIGH] * end * seen, tint * end * dyed, glass * end * seen);
  }

  // Crests of uneven height and spacing with narrow valleys between them.
  grooves(q, run, cuts, key) {
    const p = (q * 0.5 + 0.5) * cuts + 0.7 * grain(q * cuts * 0.21, run * 0.4, key + 3) + 0.2 * grain(q * cuts * 0.6, run * 1.6, key + 4), i = Math.floor(p), t = p - i,
      c = t < 0.5 ? 2 * t : 2 - 2 * t;
    return c * Math.sqrt(c) * (0.35 + 0.65 * unit(hash3(i, key, 3))) * (0.8 + 0.5 * grain(run * 1.3, p * 0.9, key + 5)) - 0.3;
  }

  // Shell that broke, drifted and froze in again: plates that keep their old
  // face, tilted, in a low matrix of rubble.
  founder(a, w, colour) {
    const x = Q[PX], y = Q[PY], z = Q[PZ], see = Q[SEE], dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], radius = a[w + LONG], d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= radius * radius) return;
    const size = a[w + HALF], key = a[w + KEY], seen = admit(1 / size, see); if (!seen && !colour) return;
    const u = (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) / size, v = (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) / size;
    const rim = Math.sqrt(d2) / radius + 0.30 * grain(u * 0.3, v * 0.3, key) + 0.10 * grain(u * 1.1, v * 1.1, key + 1), on = 1 - smooth(0.68, 0.72, rim); if (on <= 0) return;
    if (!seen) { this.put(a[w + RANK], a[w + AGE], 0, 0, a[w + STAIN] * 0.46 * on, 0); return; }
    const i0 = Math.floor(u), j0 = Math.floor(v); let first = 1e9, second = 1e9, id = 0, cu = 0, cv = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i, j, key), pu = i + 0.1 + 0.8 * unit(n), pv = j + 0.1 + 0.8 * unit(n, 10), d = (u - pu) * (u - pu) + (v - pv) * (v - pv);
      if (d < first) { second = first; first = d; id = n; cu = pu; cv = pv; } else if (d < second) second = d;
    }
    const n = hash3(id, key, 5), away = Math.sqrt(cu * cu + cv * cv) * size / radius, stands = unit(n) < a[w + CUTS] * (0.35 + 1.1 * away);
    const plate = stands ? smooth(0.10, 0.20, Math.sqrt(second) - Math.sqrt(first)) : 0, fine = admit(5 / size, see);
    let lump = grain(u * 2.3, v * 2.3, key + 7); if (fine > 0) lump += fine * (0.6 * grain(u * 5.7, v * 5.7, key + 8) + 0.35 * grain(u * 13, v * 13, key + 9));
    const lift = (unit(n, 10) * 0.9 - 0.15) + 0.5 * ((u - cu) * (unit(n, 20) - 0.5) + (v - cv) * (unit(n, 4) - 0.5));
    const tint = colour ? a[w + STAIN] * mix(0.46, 0.75 * (1 - plate) + 0.1, admit(3 / size, see)) * on : 0;    // plates a dot across would only speckle it
    this.put(a[w + RANK], a[w + AGE], on * (1 - plate) * seen, on * seen * a[w + HIGH] * (plate * lift + (1 - plate) * (0.42 * lump - 0.4)), tint,
      0.3 * on * plate * (1 - plate) * 4 * seen);
  }

  put(rank, when, cut, high, tint, glass) { const m = this.pile.put(rank, when, cut, high); this.tint[m] = tint; this.glass[m] = glass; }

  // One summit of the ranges that stand in the ice. They follow lines across
  // the country, each drawn out along its own, and drop away to either side.
  summit(a, w, p, h, h2, h3, cell) {
    const o = this.options, from = 0.45 - 1.2 * o.ranges, f = this.R / 52000, g = _g, n = this.nB.noiseD(p.x * f, p.y * f + 8, p.z * f, g), i = w + ALONG,
      k = 1 / Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z + 1e-12);
    const lift = smooth(from, from + 0.7, this.nB.noise(p.x * 2.2, p.y * 2.2, p.z * 2.2 + 5) + 0.45 * this.nA.noise(p.x * 8, p.y * 8 + 3, p.z * 8)),
      foot = (0.42 + 0.16 * unit(h2, 10)) * (1 - SPUR) * DRAWN * this.R,
      tall = Math.min(o.peaks * (lift * (0.5 + 0.5 * unit(h2)) * (1.15 - 2.1 * Math.abs(n)) - 0.12), (REACH * cell - 1000 / this.R) * foot - DEEP);
    let vx = g.x * k, vy = g.y * k, vz = g.z * k; const d = vx * p.x + vy * p.y + vz * p.z; vx -= d * p.x; vy -= d * p.y; vz -= d * p.z;
    const q = 1 / Math.sqrt(vx * vx + vy * vy + vz * vz + 1e-12); vx *= q; vy *= q; vz *= q;
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[i] = vy * p.z - vz * p.y; a[i + 1] = vz * p.x - vx * p.z; a[i + 2] = vx * p.y - vy * p.x; a[i + 3] = vx; a[i + 4] = vy; a[i + 5] = vz;
    a[w + TOP] = tall; a[w + FALL] = foot / ((1 - SPUR) * DRAWN * this.R); a[w + MARK] = h3 >>> 1; return tall > -DEEP ? (tall + DEEP) / foot + 1000 / this.R : 0;
  }

  // Share of the ground that ranges hold, for views that cannot tell their summits apart.
  rangeAt(x, y, z) {
    const f = this.R / 52000, from = 0.45 - 1.2 * this.options.ranges, lift = smooth(from, from + 0.7, this.nB.noise(x * 2.2, y * 2.2, z * 2.2 + 5) + 0.45 * this.nA.noise(x * 8, y * 8 + 3, z * 8));
    // the crests wander, with lesser ones between them
    const bx = x * f + 0.4 * this.nA.noise(x * f * 1.3, y * f * 1.3 + 4, z * f * 1.3), crest = 1 - 2.1 * Math.abs(this.nB.noise(bx, y * f + 8, z * f)), spurs = 1 - 2.1 * Math.abs(this.nA.noise(bx * 2.9, y * f * 2.9, z * f * 2.9)), ribs = this.nB.noise(x * f * 7.5, y * f * 7.5, z * f * 7.5);
    return clamp(0.5 * lift - 0.36 + 0.7 * crest + 0.45 * spurs + 0.25 * ribs) * lift;
  }

  // Rock above the level of the ice round it: summits with spurs between
  // gullies, joined where their sides meet. Leaves in `bare` how much of it
  // is too steep to hold snow.
  rockAt(x, y, z, see) {
    const R = this.R, bed = this.horns, lod = admit(R / 7000, see); this.bare = 0; if (!lod) return -DEEP;
    bed.find(this.at); if (!bed.count) return -DEEP;
    // the ground is pushed about first, so that no spur runs straight
    const f = R / 2900, g = R / 760, nA = this.nA, nB = this.nB, wide = 330 * admit(f, see), less = 80 * admit(g, see); let pu = 0, pv = 0;
    if (wide > 0) { pu = wide * nA.noise(x * f, y * f, z * f); pv = wide * nB.noise(x * f, y * f + 5, z * f); }
    if (less > 0) { pu += less * nB.noise(x * g, y * g, z * g); pv += less * nA.noise(x * g, y * g + 5, z * g); }
    let best = -DEEP, bare = 0;
    for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += HORN) {
      const dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], u = DRAWN * R * (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) + pu,
        v = R * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) + pv, d = Math.sqrt(u * u + v * v + 6400) - 79.9, fall = a[w + FALL] * d;
      if (a[w + TOP] - (1 - SPUR) * fall < best - 40) continue;
      const key = a[w + MARK], turn = around(u / d, v / d), side = 1 - 2.4 * Math.abs(grain(turn * 8, d / 4600, key, 7)), rib = admit(R / 700, see),
        spur = clamp(0.8 * side + (rib > 0 ? 0.2 * rib * (1 - 2.4 * Math.abs(grain(turn * 32, d / 1700, key + 1, 31))) : 0), -1, 1);
      const r = a[w + TOP] - fall * (1 - SPUR * spur); if (r > best) bare = mix(bare, spur, smooth(0, 60, r - best)); best = upper(best, r, 40);
    }
    if (best > 40 - DEEP) {
      const f = R / 420, rough = admit(f, see);
      if (rough > 0) best += rough * smooth(40 - DEEP, 300 - DEEP, best) *
        (38 * nA.noise(x * f, y * f, z * f) + 15 * admit(f * 3.1, see) * nB.noise(x * f * 3.1, y * f * 3.1, z * f * 3.1) +
          5 * admit(f * 10, see) * nA.noise(x * f * 10, y * f * 10, z * f * 10));
      this.bare = smooth(0.0, 0.5, bare + 0.35 * nB.noise(x * f * 0.6, y * f * 0.6, z * f * 0.6));    // ribs stand clear, gullies hold snow
    }
    return mix(-DEEP, best, lod);
  }

  // Level ice that turns over slowly in cells some tens of kilometres wide.
  slab(x, y, z, see) {
    const f = this.R / 33000, lod = admit(f * 6, see); if (!lod) return 0;
    const bx = x * f + 0.12 * this.nA.noise(x * f * 1.7, y * f * 1.7, z * f * 1.7), by = y * f, bz = z * f, i0 = Math.floor(bx), j0 = Math.floor(by), k0 = Math.floor(bz),
      ring = this.ring;
    let first = 1e9, own = 0, m = 0, near = 0;
    for (let k = k0 - 1; k <= k0 + 1; k++) for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i, j, k), a = bx - i - 0.15 - 0.7 * unit(n), b = by - j - 0.15 - 0.7 * unit(n, 10), c = bz - k - 0.15 - 0.7 * unit(n, 20),
        d = Math.sqrt(a * a + b * b + c * c);
      if (d < first) { first = d; own = m; } ring[m++] = d;
    }
    // every neighbour counts, or a crease would run on from each corner
    for (let i = 0; i < m; i++) if (i !== own) { const d = ring[i] - first; near += 1 / (d * d + 1e-12); }
    const gap = 1 / Math.sqrt(near), g = this.R / 420, pit = admit(g, see);
    return lod *
      (45 * smooth(0, 0.5, gap) - 95 * (1 - smooth(0, 0.07, gap)) - (pit > 0 ? pit * 11 * smooth(0.1, 0.7, this.nB.noise(x * g, y * g, z * g)) *
        smooth(-0.3, 0.3, this.nA.noise(bx * 0.7, by * 0.7, bz * 0.7)) * smooth(0.04, 0.2, gap) : 0));
  }

  // Height in metres; `see` is the finest angular frequency wanted.
  sample(x, y, z, see = 1e12, out = null) {
    const o = this.options, at = locate(x, y, z, this.at), near = this.near, pile = this.pile, top = pile.top, young = this.youngAt(x, y, z); pile.count = 0; top.fill(0);
    Q[PX] = x; Q[PY] = y; Q[PZ] = z; Q[SEE] = see;
    if (young > 0) { Q[SHARE] = young; near.find(at); for (let i = 0; i < near.count; i++) this.gather(this.arcs, near.list[near.from + i] * STRIDE, 1, out); }
    Q[SHARE] = 1;
    for (let l = 0; l < this.beds.length; l++) {
      const bed = this.beds[l]; if (see < 0.8 / (0.24 * bed.cell)) break;
      bed.find(at); this.gather(bed.data, bed.from, bed.count, out);
    }
    for (let l = 0; l < this.lines.length; l++) {
      const bed = this.lines[l]; if (see < (out ? 0.24 : 0.8) / Math.min(0.0139 * bed.cell, 1200 / this.R)) break; bed.find(at); this.gather(bed.data, bed.from, bed.count, out);
    }
    for (let l = 0; l < this.rafts.length; l++) {
      const bed = this.rafts[l]; bed.find(at); for (let i = bed.count, w = bed.from; i > 0; i--, w += STRIDE) this.founder(bed.data, w, out);
    }
    let stain = 0, blue = 0, wide = 0;                                // a stain is only buried by what is about as wide
    for (let i = 0; i < pile.count; i++) {
      const e = pile.order[i]; pile.lay(e);
      if (out) { stain *= 1 - (pile.rank[e] > wide + 1 ? 0.06 : 0.6) * pile.cut[e]; if (this.tint[e] > stain) { stain = this.tint[e]; wide = pile.rank[e]; } blue = blue * (1 - pile.cut[e]) + this.glass[e]; }
    }
    if (out && o.dusk > 0 && young > 0) {
      const { nA, nB } = this, f = 6.5 * nA.noise(x * 1.2 + 3, y * 1.2, z * 1.2) + 1.6 * nB.noise(x * 5, y * 5, z * 5) + 1.1 * nA.noise(x * 17, y * 17, z * 17) + 0.8 * nB.noise(x * 47, y * 47, z * 47);
      stain = Math.max(stain, o.dusk * young * smooth(0, 3.2, f) * (0.75 + 0.25 * nA.noise(x * 90, y * 90, z * 90)));
    }
    const frost = this.R / 150, fine = admit(frost, see);
    if (fine > 0) top[top.length - 1] += fine *
      (1.8 * this.nA.noise(x * frost, y * frost, z * frost) + 1.1 * admit(frost * 4, see) * this.nB.noise(x * frost * 4, y * frost * 4, z * frost * 4));
    const broad = this.swellAt(x, y, z); let h = broad, white = 1;
    if (this.scars) {
      const mark = this.mark; h += this.scars.sample(x, y, z, see, mark, (1 - o.since) * young); white = mark.albedo; stain *= 1 - mark.fresh;
      blue = blue * (1 - mark.fresh) + 0.35 * mark.rock;
    } else for (let k = 0; k < top.length; k++) h += top[k];
    // soft ice finds its level in the lowest country, not in every hole
    const low = smooth(-0.1, 0.9, -broad / this.swellHeight); let rock = 0, wet = 0;
    if (o.plains > 0) {
      let over = this.level - broad - 0.25 * (h - broad);             // its shore is as ragged as the land it laps at
      if (Math.abs(over) < 220) over += 70 * this.nB.noise(x * 19, y * 19, z * 19) + 38 * admit(58, see) * this.nA.noise(x * 58, y * 58, z * 58) + 20 * admit(190, see) * this.nB.noise(x * 190, y * 190, z * 190) + 9 * admit(620, see) * this.nA.noise(x * 620, y * 620, z * 620);
      wet = smooth(-25, 25, over); if (wet > 0) h = mix(h, this.level - 60 + this.slab(x, y, z, see), wet);
    }
    if (o.peaks > 0) {
      const r = broad + this.rockAt(x, y, z, see), told = admit(this.R / 7000, see), apart = admit(this.R / 2600, see); rock = smooth(-4, 25, r - h) * this.bare; h = upper(h, r, 30);
      // summits a dot across would only speckle the ice: from afar whole ranges are dark
      if (apart < 1) { const share = this.rangeAt(x, y, z); rock = mix(0.7 * share, rock, apart); h += 0.55 * o.peaks * share * (1 - told); }
    }
    if (out) {
      const old = o.dirt * (1 - young) * (1 - wet); out.old = 0; out.level = wet;
      // no two places are quite as bright, at any size, and the dust of ages lies thick and thin
      let mottle = 0; for (let f = 6, a = 0.085; f < 400 && see > f; f *= 2.7, a *= 0.8) mottle += a * admit(f, see) * this.nB.noise(x * f + 3, y * f, z * f);
      if (young < 1) {
        let thick = 0.62 + 0.3 * this.block + o.laid; for (let f = 8, a = 0.3; f < 2000 && see > f; f *= 3.1, a *= 0.78) thick += a * admit(f, see) * this.nA.noise(x * f, y * f + 5, z * f);
        out.old = (1 - young) * (1 - wet) * clamp(thick, 0.1, 1);
      }
      out.shade = mix(1.04 - 0.16 * low, 1.1, wet) * (1 + mottle);
      out.fresh = (white - 1) / (BRIGHT - 1) * (1 - wet);
      out.albedo = mix((1 - old) * white * (1.04 - 0.16 * low), 1.12, wet); out.stain = clamp(stain * (1 - wet) + 0.35 * old);
      out.blue = clamp((blue + 0.3 * low) * (1 - wet)); out.rock = rock;
    }
    return h;
  }
}
