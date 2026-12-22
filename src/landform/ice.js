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
const CUTS = OWN, HIGH = OWN + 1, STAIN = OWN + 2, REACHED = OWN + 3, STRIDE = OWN + 4;
const TOP = 9, FALL = 10, MARK = 11, HORN = 12;    // and what a summit's record holds after its frame
const DEEP = 300, SPUR = 0.33, DRAWN = 0.72;      // how far rock is followed below the ice, metres; how much gentler spurs are than gullies; how drawn out summits are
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
      relief: 1,                                  // height of ridges
      swell: 1,                                   // long undulation of the shell
      peaks: cover < 1 ? 2100 : 0,                // height of the ranges that stand in the ice, metres
      ranges: 1 - cover,                          // how much of the globe they hold, 0 to 1
      craters: 0.05 + 0.95 * age,                 // density where the shell is old
      stain: 0.2 + 0.8 * activity,                // salts and tars that well up along the lines
      dirt: 0.55 * age,                           // darkening of ground left to lie
      ...options,
    };
    this.R = R; this.cover = cover;
    const rng = makeRng(seed + ':ice:1'), salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':ice:A')); this.nB = new TerrainSimplex(makeRng(seed + ':ice:B'));
    this.tall = clamp(60 / gravity, 120, 420) * o.relief; this.swellHeight = 900 * Math.sqrt(R / 1e6) * o.swell;
    this.edge = this.quantile((x, y, z) => this.nB.noise(x * 1.7 + 9, y * 1.7, z * 1.7) + 0.35 * this.nB.noise(x * 5, y * 5 + 4, z * 5), 1 - o.renewed);
    this.scars = o.craters > 0 ?
      createCraters({ seed: seed + ':ice', R, gravity, density: Math.min(1, o.craters), basins: o.craters > 0.6 ? 0.5 : 0, mare: 0, depth: 0.55, swell: 0, hills: 0,
        heroes: 1 + 5 * o.craters, rayed: o.craters, bright: 1.35, complexD: clamp(620 / gravity, 2000, 9000) }) :
      null;
    this.pile = new Pile(this.scars ? this.scars.sum.length : 18, PILE); if (this.scars) this.scars.under = this.pile.top;
    this.beds = [];
    for (let k = 0, n = 5; Math.PI / 2 / n * R > 260; k++, n = Math.round(n * 2.6)) {
      this.beds.push(new Bed({ n, per: 3, stride: STRIDE, most: 24, salt: salt + 7919 * k, touches,
        make: (a, w, p, h, h2, h3) => this.strip(a, w, p, h, h2, h3, Math.PI / 2 / n, false) }));
    }
    this.lines = [];
    for (let k = 0, size = 330000; size > 1800; k++, size /= 2.6) {
      const n = Math.max(4, Math.round(Math.PI / 2 * R / size));
      this.lines.push(new Bed({ n, per: 13, stride: STRIDE, most: 32, split: 8, salt: salt + 6151 * (k + 1), touches,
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
      return new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: salt + 104729 * (k + 1), make: (a, w, p, h, h2, h3) => this.raft(a, w, p, h, h2, h3, Math.PI / 2 / n) });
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
    if (this.edge <= -1e9) return 1; if (this.edge >= 1e9) return 0;
    return smooth(this.edge - 0.03, this.edge + 0.03, this.nB.noise(x * 1.7 + 9, y * 1.7, z * 1.7) + 0.35 * this.nB.noise(x * 5, y * 5 + 4, z * 5));
  }

  // A ridge, a band or a set of grooves: which, how wide and how old.
  // `thin` asks for a line; else it is a band or a set of grooves.
  strip(a, w, p, h, h2, h3, cell, thin) {
    const o = this.options, R = this.R; if (cell && unit(h, 18) >= o.lines * (0.04 + 0.96 * this.youngAt(p.x, p.y, p.z))) return 0;
    const m = hash3(h2, h3, 71), kind = unit(h2), long = cell ? cell * (thin ? 0.46 + 0.2 * unit(h2, 10) : 0.40 + 0.25 * unit(h2, 10)) : 0.25 + 0.65 * unit(h2, 10) ** 2, r = unit(m, 0);
    this.lie(a, w, p, unit(h2, 20), thin ? 0.4 * o.order : o.order);
    let half, cuts, high;
    if (thin && (cell || kind < 0.85)) { // a pair of crests
      half = cell ? Math.min(long * (0.005 + 0.016 * r * r), (500 + 700 * r) / R) : (1000 + 1600 * r) / R; cuts = unit(m, 6) < o.cracks ? 0 : 1; high = 0.2 * half * R;
    } else if (thin || kind < 0.25) { // a band, pulled open and filled
      half = cell ? long * (0.03 + 0.07 * r * r) : (4000 + 7000 * r) / R; cuts = 5 + Math.floor(5 * unit(m, 10)); high = 0.02 * half * R;
    } else { // grooves side by side
      half = long * (0.08 + 0.18 * r); cuts = 7 + Math.floor(8 * unit(m, 10)); high = 0.24 * half / cuts * R;
    }
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = long; a[w + HALF] = half; a[w + BEND] = (unit(m, 20) - 0.5) * 0.55 / long; a[w + KEY] = m >>> 1;
    a[w + AGE] = 0.02 + (cell ? 0.98 : 0.35) * unit(h3); a[w + CUTS] = cuts; a[w + HIGH] = this.tall * (1 - Math.exp(-high / this.tall));
    a[w + STAIN] = o.stain * (cuts < 2 ? 0.9 : thin || kind < 0.25 ? 0.8 : 0.22) * (1 - 0.65 * a[w + AGE]) * smooth(25, 600, half * R);
    a[w + REACHED] = cuts > 1 ? 1.35 : cell ? 3.4 : 9; a[w + RANK] = this.pile.rankOf(half); a[w + EDGE] = half * (a[w + REACHED] + 1.2);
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
    if (unit(h, 18) >= 2.4 * o.chaos * this.youngAt(p.x, p.y, p.z) * smooth(-0.1, 0.5, this.nA.noise(p.x * 2.3, p.y * 2.3 + 6, p.z * 2.3))) return 0;
    const m = hash3(h2, h3, 73), radius = cell * (0.28 + 0.36 * unit(h2));
    turned(a, w + ALONG, p, unit(h2, 10)); a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = radius; a[w + KEY] = m >>> 1;
    a[w + HALF] = Math.min(radius / (5 + 6 * unit(m, 10)), (4000 + 6000 * unit(m, 10)) / this.R); a[w + AGE] = 0.08 + 0.4 * unit(h3); a[w + CUTS] = 0.45 + 0.4 * unit(m, 0);
    a[w + HIGH] = this.tall * (0.45 + 0.5 * unit(m, 20)) * smooth(0, 5000, a[w + HALF] * this.R); a[w + STAIN] = o.stain; a[w + RANK] = this.pile.rankOf(a[w + HALF]); return radius;
  }

  gather(a, w, count, colour) { for (; count > 0; count--, w += STRIDE) if (meets(a, w)) this.cross(a, w, colour); }

  cross(a, w, colour) {
    // a stain shows from farther off than its ridge
    const half = a[w + HALF], cuts = a[w + CUTS], see = Q[SEE], seen = Q[SHARE] * admit(0.8 / half, see),
      dyed = colour && cuts < 2 ? Q[SHARE] * admit(2.4 / (half * a[w + REACHED]), see) : seen;
    if (!seen && !dyed) return;
    const u = Q[U], s = u / a[w + LONG]; let v = Q[V];
    const key = a[w + KEY], run = u / half; v += half * (cuts < 2 ? 0.9 * grain(run * 0.11, 0.5, key) + 0.25 * grain(run * 0.45, 2.5, key) : 0.3 * grain(run * 0.35, 0.5, key));
    const q = v / (half * (0.35 + 0.65 * (1 - s * s * s * s))), b = Math.abs(q); if (b >= a[w + REACHED]) return;
    const end = 1 - smooth(0.72, 1, Math.abs(s)); let high, cut, tint = 0, glass = 0;
    if (cuts < 2) {
      const tall = 0.72 + 0.5 * grain(run * 0.21, 4.5, key), fine = admit(5 / half, see);
      if (cuts) high = b >= 1 ? 0 : b < 0.4 ? mix(0.3, 1, smooth(0, 0.4, b)) : Math.pow((1 - b) / 0.6, 1.2);
      else high = b < 0.5 ? 0.25 - 1.25 * Math.pow(1 - b / 0.5, 0.75) : b < 1.2 ? 0.25 * (1 - smooth(0.5, 1.2, b)) : 0;
      high *= tall;
      if (fine > 0 && b < 1) high += fine * 0.2 * (1 - b) * grain(run * 2.1, q * 1.6, key + 1);
      if (b > 0.9 && b < 1.9) high -= 0.10 * smooth(0.9, 1.25, b) * (1 - smooth(1.25, 1.9, b)); // the shell sags beside the load
      cut = 1 - smooth(0.9, 1.3, b);
      if (colour) {
        tint = a[w + STAIN] * (1 - smooth(0.7, a[w + REACHED], b)) ** 1.5 * (0.3 + 0.7 * smooth(0.35, 1.1, b)) *
          clamp(0.75 + 0.9 * grain(run * 0.05, 8.5, key + 2), 0.15, 1);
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
    const size = a[w + HALF], key = a[w + KEY], seen = admit(1 / size, see); if (!seen) return;
    const u = (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) / size, v = (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) / size;
    const rim = Math.sqrt(d2) / radius + 0.30 * grain(u * 0.3, v * 0.3, key) + 0.10 * grain(u * 1.1, v * 1.1, key + 1), on = 1 - smooth(0.68, 0.72, rim); if (on <= 0) return;
    const i0 = Math.floor(u), j0 = Math.floor(v); let first = 1e9, second = 1e9, id = 0, cu = 0, cv = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i, j, key), pu = i + 0.1 + 0.8 * unit(n), pv = j + 0.1 + 0.8 * unit(n, 10), d = (u - pu) * (u - pu) + (v - pv) * (v - pv);
      if (d < first) { second = first; first = d; id = n; cu = pu; cv = pv; } else if (d < second) second = d;
    }
    const n = hash3(id, key, 5), away = Math.sqrt(cu * cu + cv * cv) * size / radius, stands = unit(n) < a[w + CUTS] * (0.35 + 1.1 * away);
    const plate = stands ? smooth(0.10, 0.20, Math.sqrt(second) - Math.sqrt(first)) : 0, fine = admit(5 / size, see);
    let lump = grain(u * 2.3, v * 2.3, key + 7); if (fine > 0) lump += fine * (0.6 * grain(u * 5.7, v * 5.7, key + 8) + 0.35 * grain(u * 13, v * 13, key + 9));
    const lift = (unit(n, 10) * 0.9 - 0.15) + 0.5 * ((u - cu) * (unit(n, 20) - 0.5) + (v - cv) * (unit(n, 4) - 0.5));
    const tint = colour ? a[w + STAIN] * (0.75 * (1 - plate) + 0.1) * on : 0;
    this.put(a[w + RANK], a[w + AGE], on * (1 - plate) * seen, on * seen * a[w + HIGH] * (plate * lift + (1 - plate) * (0.42 * lump - 0.4)), tint * seen,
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
      this.bare = smooth(-0.35, 0.3, bare);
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
      const bed = this.lines[l]; if (see < 0.8 / Math.min(0.0139 * bed.cell, 1200 / this.R)) break; bed.find(at); this.gather(bed.data, bed.from, bed.count, out);
    }
    for (let l = 0; l < this.rafts.length; l++) {
      const bed = this.rafts[l]; bed.find(at); for (let i = bed.count, w = bed.from; i > 0; i--, w += STRIDE) this.founder(bed.data, w, out);
    }
    let stain = 0, blue = 0;
    for (let i = 0; i < pile.count; i++) {
      const e = pile.order[i]; pile.lay(e);
      if (out) { stain = Math.max(stain * (1 - 0.6 * pile.cut[e]), this.tint[e]); blue = blue * (1 - pile.cut[e]) + this.glass[e]; }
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
      const over = this.level - broad - 0.25 * (h - broad); wet = smooth(-25, 25, over); if (wet > 0) h = mix(h, this.level - 60 + this.slab(x, y, z, see), wet);
    }
    if (o.peaks > 0) { const r = broad + this.rockAt(x, y, z, see); rock = smooth(-4, 25, r - h) * this.bare; h = upper(h, r, 30); }
    if (out) {
      const old = o.dirt * (1 - young) * (1 - wet);
      out.albedo = mix((1 - old) * white * (1.04 - 0.16 * low), 1.12, wet); out.stain = clamp(stain * (1 - wet) + 0.35 * old);
      out.blue = clamp((blue + 0.3 * low) * (1 - wet)); out.rock = rock;
    }
    return h;
  }
}
