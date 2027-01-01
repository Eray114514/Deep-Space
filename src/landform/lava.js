// Volcanic ground. Broad shields with nested collapse pits, tongues of lava of
// every size laid over one another down the slope, cinder cones and gaping
// cracks along the vents. The youngest tongues glow through their crust.
import { hash3, locate, position } from './lattice.js';
import { Bed, Nearby, REACH, turned } from './bed.js';
import { createCraters } from './craters.js';
import { F as WALL, bitten, flank as worn } from './flank.js';
import { grain } from './grain.js';
import { Giants } from './giants.js';
import { Pile } from './pile.js';
import { Ranges } from './ranges.js';
import { Sheets } from './sheets.js';
import { admit, around, clamp, lower, mix, smooth, unit, upper } from './shape.js';
import { ACROSS, AGE, ALONG, BEND, EDGE, HALF, KEY, LONG, OWN, PX, PY, PZ, Q, RANK, SEE, U, V, meets, passes } from './strip.js';
import { Vents } from './vents.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

// What a tongue of lava, a crack or a cone adds to a strip's record.
const KIND = OWN, THICK = OWN + 1, ROUGH = OWN + 2, HEAT = OWN + 3, STRIDE = OWN + 4;
const TONGUE = 0, CRACK = 1, CONE = 2;
// A shield's record; its pits follow, each with a place, a radius and a floor.
const WIDE = 9, TALL = 10, MARK = 11, FIRE = 12, PITS = 13, PIT = 14, SHIELD = 30;
const PILE = 64;                                  // the most events at one point
const _n = {}, R_BENCH = 9;
// Distance from the seams of a crust broken into plates, 0 on a seam.
const plate = (x, y, key) => {
  const i0 = Math.floor(x), j0 = Math.floor(y); let first = 9, second = 9;
  for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    const n = hash3(i, j, key), a = x - i - 0.1 - 0.8 * unit(n), b = y - j - 0.1 - 0.8 * unit(n, 10), d = a * a + b * b;
    if (d < first) { second = first; first = d; } else if (d < second) second = d;
  }
  return Math.sqrt(second) - Math.sqrt(first);
};
// The same between bodies in space, which the ground cuts to plates; and in
// _plate the number of the one that p lies on.
let _plate = 0;
const plates = (x, y, z, key) => {
  const i0 = Math.floor(x), j0 = Math.floor(y), k0 = Math.floor(z), u = x - i0, v = y - j0, w = z - k0; let first = 9, second = 9;
  for (let k = -1; k <= 1; k++) {
    const dz = k < 0 ? w + 0.1 : k > 0 ? 1.1 - w : 0; if (dz * dz > second) continue; const i1 = i0 + 1619 * (k0 + k), j1 = j0 - 971 * (k0 + k);
    for (let j = -1; j <= 1; j++) {
      const dy = j < 0 ? v + 0.1 : j > 0 ? 1.1 - v : 0, dd = dz * dz + dy * dy; if (dd > second) continue;
      for (let i = -1; i <= 1; i++) {
        const dx = i < 0 ? u + 0.1 : i > 0 ? 1.1 - u : 0; if (dd + dx * dx > second) continue;
        const n = hash3(i1 + i, j1 + j, key), a = i + 0.15 + 0.7 * unit(n) - u, b = j + 0.15 + 0.7 * unit(n, 10) - v, c = k + 0.15 + 0.7 * unit(n, 20) - w, d = a * a + b * b + c * c;
        if (d < first) { second = first; first = d; _plate = n; } else if (d < second) second = d;
      }
    }
  }
  return Math.sqrt(second) - Math.sqrt(first);
};
// The ground about p in bodies of a unit each, one to every unit of ground: what `shape`
// makes of the distance along it to each (east and north) and of the body's number, at its highest.
const bodies = (x, y, z, f, key, shape) => {
  const a = x * f, b = y * f, c = z * f, i = Math.floor(a - 0.5), j = Math.floor(b - 0.5), k = Math.floor(c - 0.5); let top = 0;
  const g = Math.sqrt(x * x + z * z) + 1e-9;
  for (let n = 0; n < 8; n++) {
    const p = i + (n & 1), r = j + (n >> 1 & 1), t = k + (n >> 2), h = hash3(p + 1619 * t, r - 971 * t, key), px = p + 0.24 + 0.52 * unit(h), py = r + 0.24 + 0.52 * unit(h, 10), pz = t + 0.24 + 0.52 * unit(h, 20);
    if (Math.abs(Math.sqrt(px * px + py * py + pz * pz) - f) > 0.5) continue;    // (those within half a unit of the ground)
    const dx = a - px, dy = b - py, dz = c - pz, up = dx * x + dy * y + dz * z, off = dx * dx + dy * dy + dz * dz, d = off - up * up;
    if (off < 0.547) top = Math.max(top, Math.min(1, (0.547 - off) / 0.14) * shape(d, (dz * x - dx * z) / g, dy * g - (dx * x + dz * z) * y / g, hash3(h, 7, key)));
  }
  return top;
};
// The number of the block that a place is in, about 0, in rock parted along its joints, f blocks to its
// radius; or with `tilt` how high the block stands, which leans its own way. The parting is a scarp,
// steep but no break: what walks here must find ground everywhere.
const _far = new Float64Array(8), _body = new Int32Array(8);
const blocks = (x, y, z, f, key, tilt = 0) => {
  const a = x * f, b = y * f, c = z * f, i = Math.floor(a - 0.5), j = Math.floor(b - 0.5), k = Math.floor(c - 0.5); let near = 9, sum = 0, all = 0.02;
  for (let n = 0; n < 8; n++) {
    const p = i + (n & 1), q = j + (n >> 1 & 1), r = k + (n >> 2), h = hash3(p * 8191 + q, r, key), dx = p + 0.24 + 0.52 * unit(h) - a, dy = q + 0.24 + 0.52 * unit(h, 10) - b, dz = r + 0.24 + 0.52 * unit(h, 20) - c, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
    _far[n] = d; _body[n] = h; if (d < near) near = d;
  }
  const most = Math.min(0.74, near + 0.13);    // (0.74 is as far as the eight reach)
  for (let n = 0; n < 8; n++) {
    const d = _far[n]; if (d >= most) continue; const h = _body[n], own = hash3(h, 3, key), u = unit(own) - 0.5; let w = (1 - (d - near) / 0.13) * Math.min(1, (0.74 - d) / 0.06), high = u;
    if (tilt) { const v = unit(own, 10) - 0.5; high = 0.7 * (unit(own, 20) - 0.5) - tilt * (u * (i + (n & 1) + 0.24 + 0.52 * unit(h) - a) + v * (k + (n >> 2) + 0.24 + 0.52 * unit(h, 20) - c) + 0.5 * (u - v) * (j + (n >> 1 & 1) + 0.24 + 0.52 * unit(h, 10) - b)); }
    w *= w; sum += w * high; all += w;
  }
  return sum / all;
};
// A lobe that swelled and stopped: steep at its edge, though no wall, and flat on top.
const lobe = (d, u, v, n) => { const r = 0.42 + 0.31 * unit(n), t = d / (r * r), e = 1 - t; return e <= 0 ? 0 : (0.35 + 0.65 * unit(n, 10)) * (e < 0.12 ? 3.21 * e : Math.pow(e, 0.45)); };
// Light from the seams of a crust on moving lava: plates in plates, down to
// those of a few metres; blurred where they are too fine to see.
const seams = (u, v, key, f, finest, see) => {
  const heat = smooth(-0.35, 0.5, grain(u * f * 0.6, v * f * 0.6, key + 5)); let bright = 0.06 * heat * heat, open = 0;
  for (let k = 0; f < finest; f *= 5.3, k++) {
    const seen = admit(f * 2.6, see); if (!seen) break;
    const x = u * f, y = v * f, torn = Math.max(k ? smooth(0.12, 0.55, grain(x * 0.23, y * 0.23, key + 20 + k) + 0.5 * heat - 0.25) : 1, smooth(0.2, 0.7, open)); if (torn <= 0) continue;
    // pinched and gaping by turns along its way, and frozen over for as long again
    const slow = grain(x * 0.9, y * 0.9, key + 30 + k), fast = grain(x * 3.1, y * 3.1, key + 40 + k), pinch = 0.9 * slow + 0.6 * fast, thin = mix(0.010, 0.045, heat) * (0.35 + 1.5 * smooth(-0.3, 0.8, pinch)), wide = Math.max(thin, 0.36 * f / see), bend = 0.34 * slow + 0.12 * fast;
    const c = plate(x + bend, y - 0.8 * bend, key + k), gone = (1 - smooth(0.35 * wide, 2 * wide, c)) * smooth(-0.42 - 0.3 * heat, 0.02 - 0.3 * heat, pinch);
    open = Math.max(0.94 * open, torn * gone); bright = Math.max(bright * (1 - 0.86 * seen * torn * smooth(1.2 * wide, 3 * wide, c)), seen * torn * gone * mix(0.45, 0.95, heat) * mix(0.6, 1, smooth(-0.3, 0.5, pinch)) * (1 - 0.08 * k) * Math.pow(thin / wide, 0.3));
  }
  return bright;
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
      rifts: 1,                                   // how wide the great clefts are where the crust is pulled apart, 0 for none
      melt: 0.3 * activity,                       // share of the globe under seas of melt
      reach: 1, faded: 0, vented: 0,              // how wide the plains of one age are, how far most have paled, and how dark the country about a live vent is
      fields: 5, pits: 36,                        // great fields of flows on the globe, and lesser ones
      massifs: 2, high: 3600,                     // ranges of older rock that no lava has buried, and how high, metres
      craters: 0.04, finest: 300,                 // impacts since the last resurfacing, and the least that air lets through, metres
      ...options,
    };
    this.R = R; this.activity = activity; const rng = makeRng(seed + ':lava:1'), salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':lava:A')); this.nB = new TerrainSimplex(makeRng(seed + ':lava:B'));
    this.swellHeight = 1100 * Math.sqrt(R / 1e6) * o.swell; this.shields = this.layShields(rng, salt); this.level = this.levelFor(o.melt);
    this.sheets = new Sheets({ seed: seed + ':lava', R, often: 3.1 / o.reach, dark: 0.5 * Math.exp(-2.2 * o.faded) });
    this.vents = o.fields + o.pits > 0 ? new Vents({ seed: seed + ':lava', R, great: o.fields, small: o.pits, fire: 0.45 * activity, ashen: 0.45, sea: this.level, heightAt: (x, y, z) => this.countryHeight(x, y, z) }) : null;
    if (o.massifs > 0) {
      const own = makeRng(seed + ':lava:massifs'), wide = Math.min(1.1, Math.sqrt(480000 / R)), lead = { x: own() - 0.5, y: own() - 0.5, z: own() - 0.5 };
      this.giants = new Giants({ seed: seed + ':lava', R, count: Math.round(1 + 2 * own()), high: 1.25 * o.high, kinds: { worn: 2, massif: 2, horn: 1, teeth: 1 }, holds: 0.8, firm: 0.9, nA: this.nA, nB: this.nB, salt: salt + 401, lead, ranges: new Ranges({ seed: seed + ':lava', R, chains: o.massifs, small: 2 * o.massifs, high: o.high, most: 0.9, wide, bent: 1.6 }) });
    }
    this.scars = o.craters > 0 ?
      createCraters({ seed: seed + ':lava', R, gravity, keen: o.keen ?? 1, density: o.craters, finest: o.finest, basins: 0, mare: 0, swell: 0, hills: 0, heroes: 0, rayed: 0.1 }) : null;
    this.pile = new Pile(this.scars ? this.scars.sum.length : 18, PILE); if (this.scars) this.scars.under = this.pile.top;
    this.glow = new Float64Array(PILE); this.crust = new Float64Array(PILE); this.rubble = new Float64Array(PILE); this.over = new Float64Array(PILE); this.stain = new Float64Array(PILE);
    this.sealed = new Float64Array(this.pile.top.length);
    this.near = new Nearby({ n: 16, count: this.shields.length / SHIELD,
      touches: (i, c, far) => { const a = this.shields, w = i * SHIELD; return Math.hypot(a[w] - c.x, a[w + 1] - c.y, a[w + 2] - c.z) < 1.35 * a[w + WIDE] + far; } });
    const bed = (n, per, k, make) => new Bed({ n, per, stride: STRIDE, most: 54, salt: salt + 7919 * k,
      make: (a, w, p, h, h2, h3) => make.call(this, a, w, p, h, h2, h3, Math.PI / 2 / n), touches: (a, w, c, far) => passes(a, w, c.x, c.y, c.z, far) }),
      across = (size) => Math.max(5, Math.round(Math.PI / 2 * R / size));
    // each with the coarsest view in which its largest members show
    this.beds = []; const add = (size, per, k, make, widest) => { const b = bed(across(size), per, k, make); b.least = 1 / (widest ? widest / R : 0.27 * b.cell); this.beds.push(b); };
    if (o.flows > 0) for (let k = 0, size = 230000; size > 200; k++, size /= 3) add(size, size > 6000 ? 6 : 3, k, this.tongue);
    if (o.cracks > 0) for (const size of [60000, 17000]) add(size, 2, size, this.crack, 56);
    if (o.cones > 0) for (const size of [16000, 5000]) add(size, 2, size, this.cone, 790);
    this.riftWide = o.rifts * clamp(this.R * 0.0027, 800, 6200); this.cleft = { into: -1e9, wide: 0, deep: 0, side: 0, fire: 0, run: 0 };
    this.blocks = new Float64Array(64).fill(-1); this.cleaves = new Uint8Array(64);
    this.shed = {};                               // what lies fallen at the edges of the flows, as in strata.js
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

  countryHeight(x, y, z) { let h = this.swellAt(x, y, z); for (let a = this.shields, w = 0; w < a.length; w += SHIELD) h += a[w + TALL] * flank(Math.hypot(a[w] - x, a[w + 1] - y, a[w + 2] - z) / a[w + WIDE]); return h; }

  // Country with ragged borders: `least` and `most` bound the noise it lies between.
  countryAt(x, y, z, see, shift, least, most) {
    let n = this.nA.noise(x * 2.7 + shift, y * 2.7, z * 2.7);
    // (done as soon as what is left of the octaves can no longer bring it back between them)
    for (let f = 9, k = 0.42; k > 0.05; f *= 2.9, k *= 0.68) { const seen = admit(f, see), rest = 3.2 * k; if (!seen || n - rest > most || n + rest < least) break; n += k * seen * this.nB.noise(x * f, y * f + 2 * shift, z * f); }
    return smooth(least, most, n);
  }

  // The level that puts a given share of the globe under melt.
  levelFor(share) {
    if (!(share > 0)) return -1e9; const all = new Float64Array(2400);
    for (let i = 0; i < all.length; i++) {
      const y = 1 - 2 * (i + 0.5) / all.length, r = Math.sqrt(1 - y * y), t = i * 2.399963, x = Math.cos(t) * r, z = Math.sin(t) * r; all[i] = this.countryHeight(x, y, z);
    }
    return all.sort()[Math.floor(share * all.length)];
  }

  // The crust of a sea of melt: plates, and some of them broken into smaller
  // ones, with light in the gaps between. The gaps are wide where melt wells
  // up; along the shore the crust is thick and dark. No two are of an age.
  // `most` is the size of the greatest plates; `drawn` how far the crust is torn by its own flow.
  crustAt(x, y, z, see, depth, most = 230000, drawn = 0) {
    let well = smooth(0.05, 0.75, this.nB.noise(x * 4.1 + 2, y * 4.1, z * 4.1) + 0.35 * this.nA.noise(x * 13, y * 13 + 5, z * 13)) * smooth(10, 220, depth); if (drawn > well) well = drawn; let bright = 0.05 * well * well, gap = 0, open = 0, aged = 0.16, heap = 0;
    // (a gap is drawn no narrower than the view can tell, and fainter for it)
    for (let size = most, k = 0; size > 6; size /= 4.9, k++) {
      const f = this.R / size, seen = admit(f * 2.6, see); if (!seen) break;
      const stir = this.nB.noise(x * f * 0.23 + 3 * k, y * f * 0.23, z * f * 0.23); aged += 0.28 * seen * stir;
      const torn = Math.max(k ? smooth(0.05, 0.6, stir + 0.45 * well) : 1, smooth(0.03, 0.35, open)), stands = size < 2000 && size > 40; if (torn <= 0 && !stands) continue;
      const slow = this.nA.noise(x * f * 1.9, y * f * 1.9, z * f * 1.9 + k), fast = this.nB.noise(x * f * 5.3, y * f * 5.3, z * f * 5.3 - k), bend = 0.20 * slow + 0.10 * fast, c = plates(x * f + bend, y * f - bend, z * f + 0.7 * bend, 31 + k),
        // pinched and gaping by turns along its way, and frozen over here and there
        pinch = 0.8 * slow + fast, thin = mix(0.012, 0.055, well) * (0.4 + 1.15 * smooth(-0.5, 0.75, pinch)), wide = Math.max(thin, 0.36 * f / see), gone = 1 - smooth(0.35 * wide, 2 * wide, c), line = seen * torn * gone * Math.pow(thin / wide, 0.3) * mix(0.6, 1, well) * mix(0.2, 1, smooth(-0.85, -0.45, pinch)) * (1 - 0.05 * k);
      // plates pushed together over a shut seam stand up in a ridge
      if (stands) heap += admit(f * 16, see) * 0.13 * Math.sqrt(size) * (1 - smooth(0, size > 1000 ? 0.03 : 0.08, c)) * (1 - smooth(-0.35, 0.30, pinch)) * (1 - torn * gone);
      if (torn <= 0) continue;
      // what shone as one gap from afar is full of rafts of new crust
      open = Math.max(0.94 * open, torn * gone); bright = Math.max(bright * (1 - 0.86 * seen * torn * smooth(1.2 * wide, 3 * wide, c)), line); gap = Math.max(gap, line * Math.min(1, size / 40000 + 0.15));
      aged = mix(aged, unit(_plate, 4) ** 1.7, 0.62 * seen * torn);
    }
    this.gap = gap; this.raised = heap; this.aged = aged * (1 - smooth(0.08, 0.3, bright)); return bright;
  }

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

  // Eruptions keep to a few regions, and to the clefts between the plates of the crust.
  regionAt(x, y, z) { return smooth(0.1, 0.7, this.nB.noise(x * 2.1 + 4, y * 2.1, z * 2.1)); }
  livelyAt(x, y, z) { return 3 * Math.max(this.regionAt(x, y, z), 0.8 * this.nearCleft(x, y, z)); }

  // Where the crust is pulled apart: the lines on which a field of noise is nothing, bent
  // at every size, and of those a half. How far p lies from the nearest is told by how
  // steeply the field climbs there; leaves metres off it in `off`, to one side or the other,
  // and how far open it is in `open`.
  seamAt(x, y, z) {
    const s = this.seam ??= { off: 1e9, open: 0 }, a = this.nB.noise(x * 4.3 + 1, y * 4.3, z * 4.3), b = this.nA.noise(x * 4.3, y * 4.3 + 7, z * 4.3), F = 1.7;
    const c = this.nB.noise(x * 13, y * 13 + 3, z * 13), e = this.nA.noise(x * 13 - 2, y * 13, z * 13), u = 0.07 * a + 0.024 * c, v = 0.07 * b + 0.024 * e;
    const n = this.nA.noiseD((x + u) * F + 11, (y + v) * F, (z - 0.7 * (u + v)) * F, _n);
    const d = _n.x * x + _n.y * y + _n.z * z, gx = _n.x - d * x, gy = _n.y - d * y, gz = _n.z - d * z, g = Math.sqrt(gx * gx + gy * gy + gz * gz);
    s.off = n / (F * Math.max(g, 0.55)) * this.R; s.open = smooth(-0.22, 0.22, this.nB.noise(x * 1.9 - 5, y * 1.9, z * 1.9)); return s;
  }
  nearCleft(x, y, z) { if (!(this.riftWide > 0)) return 0; const s = this.seamAt(x, y, z); return s.open * (1 - smooth(4 * this.riftWide, 26 * this.riftWide, Math.abs(s.off))); }

  // Whether there is a cleft about the block of country that a point is in; found out once
  // for each, from its middle. (The distance grows by no more than three times the way.)
  cloven(at) {
    const n = 48, i = Math.min(n - 1, at.s * n | 0), j = Math.min(n - 1, at.t * n | 0), key = (at.f * n + j) * n + i, slot = (i + j * 13 + at.f * 29) & 63;
    if (this.blocks[slot] !== key) {
      this.blocks[slot] = key; const p = position(at.f, (i + 0.5) / n, (j + 0.5) / n, _n), s = this.seamAt(p.x, p.y, p.z);
      this.cleaves[slot] = Math.abs(s.off) < 7 * this.riftWide + 3 * 0.8 * Math.PI / 2 / n * this.R ? 1 : 0;
    }
    return this.cleaves[slot] === 1;
  }

  // The cleft itself: a valley with walls that came down in benches, each a cliff over its
  // own scree, and a floor of new lava with a river of it in the middle, or a lake from wall
  // to wall. Leaves in this.cleft how far p lies inside the rim, in metres, and the rest.
  cleftAt(x, y, z, see, dry = 1) {
    const c = this.cleft; c.into = -1e9; c.fire = 0; if (!(this.riftWide > 0) || dry <= 0) return c;
    const s = this.seamAt(x, y, z), W = this.riftWide; if (s.open <= 0 || Math.abs(s.off) > 7 * W) return c;
    const R = this.R, nA = this.nA, nB = this.nB, f = R / (9 * W), broad = nB.noise(x * f, y * f, z * f + 3);
    c.wide = W * (0.12 + 0.88 * s.open) * dry * (0.72 + 0.62 * broad); c.deep = Math.min(0.27 * c.wide, 1050) * (0.85 + 0.3 * nA.noise(x * f * 0.6, y * f * 0.6 + 5, z * f * 0.6));
    // (bays and spurs, down to the blocks that the walls broke along)
    let edge = 0; for (let size = 1.5 * W, k = 0; size > 60; size /= 2.9, k++) { const g = R / size, seen = admit(g, see); if (!seen) break; edge += seen * 0.30 * size * (k & 1 ? nA : nB).noise(x * g, y * g + 2 * k, z * g); }
    const near = admit(R / 45, see); if (near) edge += near * 10 * blocks(x, y, z, R / 42, 601);
    c.off = s.off + c.wide * (0.45 * nA.noise(x * f * 1.7, y * f * 1.7, z * f * 1.7 + 8) + 0.12 * nB.noise(x * f * 6, y * f * 6, z * f * 6)); c.into = c.wide - Math.abs(s.off + 0.3 * c.wide * broad) + edge;
    c.fire = smooth(-0.30, 0.10, nB.noise(x * 3.1, y * 3.1 + 6, z * 3.1)) * this.activity ** 0.5; return c;
  }
  // How far the wall has come down that far inside the rim, 0 to 1: `steps` cliffs, each over its
  // own scree. A cliff is the broken ends of the flows it was built from, one standing back
  // from the next, and no two of them broke along the same joints.
  wallAt(into, run, deep, x, y, z, see) {
    const R = this.R, u = clamp(into / run); if (u <= 0 || u >= 1) return u; const steps = 4, seen = admit(R_BENCH * R / run, see); if (!seen) return u;
    const f = R / 2600, held = smooth(0, 0.12, u) * (1 - smooth(0.88, 1, u)), n = clamp(u * steps + (0.42 * this.nA.noise(x * f, y * f, z * f + 4) + 0.20 * this.nB.noise(x * f * 5, y * f * 5, z * f * 5) * admit(f * 5, see)) * held, 0, steps - 1e-6), i = Math.floor(n), c = n - i, CLIFF = 0.36, DROP = 0.68;
    if (c >= CLIFF) return mix(u, (i + DROP + (1 - DROP) * (1 - (1 - (c - CLIFF) / (1 - CLIFF)) ** 1.35)) / steps, seen);
    const layers = Math.max(2, Math.round(1.1 * deep * DROP / steps / 38)), fine = seen * admit(R_BENCH * R * steps * layers / (run * CLIFF), see), m = c / CLIFF * layers, k = Math.min(layers - 1, Math.floor(m)); let v = m - k;
    if (fine) { const key = 620 + 16 * i + k, back = 0.6 * blocks(x, y, z, R / 33, key) + 0.35 * blocks(x, y, z, R / 11, key + 200) * admit(R / 11, see) + 0.4 * this.nB.noise(x * R / 90, y * R / 90, z * R / 90 + 1.7 * key); v = clamp(v + 2.4 * back * v * (1 - v)); v = mix(v, v < 0.52 ? 0.86 * v / 0.52 : 0.86 + 0.14 * (v - 0.52) / 0.48, fine); }
    return mix(u, (i + DROP * (k + v) / layers) / steps, seen);
  }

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
    return clamp(Math.max(0.6 * near, 0.9 * this.nearCleft(p.x, p.y, p.z)));
  }

  tongue(a, w, p, h, h2, h3, cell) {
    const o = this.options, small = 1 - smooth(1500, 9000, cell * this.R), size = mix(0.2, 0.09, small) / cell, field = this.nB.noise(p.x * size, p.y * size, p.z * size);
    // one vent feeds many: they lie together in fields, of much the same age
    if (unit(h, 18) >= o.flows * clamp(0.55 + 1.3 * field, 0.12, 1.25)) return 0;
    // broad lobes on level ground, narrow streams on steep slopes; the great ones need a volcano behind them
    const m = hash3(h2, h3, 71), steep = this.downhill(a, w, p, (unit(h2, 10) - 0.5) * 1.1); if (cell * this.R > 40000 && steep < 0.006) return 0; const
      slim = Math.min(0.42, mix(0.15, 0.055, smooth(0.002, 0.04, steep)) * (0.6 + 0.9 * unit(m)) * (1 + 0.45 * small)), bend = (unit(m, 10) - 0.5) * 1.1;
    // how far its farthest point lies from its middle, in lengths
    const b = Math.abs(bend), front = 1 - 1.6 * slim, span = Math.max(Math.hypot(front, b * front * front) + 1.95 * slim, Math.hypot(1, b + 1.3 * slim));
    const long = Math.min(cell * (0.42 + 0.24 * unit(h2)), REACH * cell / span, Math.max(0.08 * cell, 0.92 * this.summitAt(p))), half = long * slim, born = unit(h3),
      lively = this.livelyAt(p.x, p.y, p.z), hot = o.hot * lively * mix(1, 2.5 * smooth(0.4, 0.8, field), small);
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = long; a[w + HALF] = half; a[w + BEND] = bend / long; a[w + KEY] = m >>> 1;
    a[w + AGE] = mix(mix(0.5 + 0.5 * born, 0.004 + 0.99 * born * born * born, smooth(0, 2.2, lively)), 0.02 + 0.34 * born, 0.85 * smooth(0.1, 0.4, field));
    // a single great flow is lost among its neighbours, away from the volcanoes
    a[w + AGE] = mix(0.6 + 0.4 * born, a[w + AGE], Math.max(1 - smooth(4000, 14000, cell * this.R), smooth(0.004, 0.012, steep))); a[w + RANK] = this.pile.rankOf(half) + 1; a[w + EDGE] = half * 2.1;
    // (nor do small ones come singly: strewn young over old ground they would be the spots of a leopard)
    a[w + AGE] = mix(a[w + AGE], 0.5 + 0.5 * born, 0.85 * (1 - smooth(9000, 20000, cell * this.R)) * (1 - smooth(0.02, 0.26, field)));
    a[w + KIND] = TONGUE; a[w + THICK] = 1.15 * Math.pow(half * this.R, 0.41) * (0.7 + 0.6 * unit(m, 20)); a[w + ROUGH] = unit(h2, 20) < o.blocky ? 1 : 0;
    a[w + HEAT] = born < hot && a[w + AGE] < 0.25 ? smooth(1, 0.2, born / hot) : 0;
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
    rubble, stain = 0) { const m = this.pile.put(a[w + RANK], a[w + AGE], cut, high); this.over[m] = cover; this.glow[m] = glow; this.crust[m] = 1 - (1 - a[w + AGE]) ** 2.2;
    this.rubble[m] = rubble; this.stain[m] = stain; }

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
    const metres = half * R, blocky = a[w + ROUGH], shed = this.shed; let reach = edge * metres;
    if (reach < 4 * thick + 12 && reach > -4 * thick - 12) {
      for (let k = 0, size = 4.2 * thick; k < 2; k++, size /= 2.7) { const near = admit(R / size, see); if (!near) break; reach += near * 0.30 * size * grain(u * R / size, v * R / size, key + 14 + k); }
      // a torn crust stands in blocks along its joints, one further out than the next; the other in toes
      // (those too narrow for the cells of the mesh would fold it like a curtain)
      const near = admit(R / 11, see), slim = admit(R / 4.4, see), size = Math.min(1, thick / 9); if (near) reach += near * size * (blocky ? 6.5 * blocks(Q[PX], Q[PY], Q[PZ], R / 10, 401) + (slim && 4 * slim * blocks(Q[PX], Q[PY], Q[PZ], R / 4.4, 409)) : 7 * bodies(Q[PX], Q[PY], Q[PZ], R / 15, 419, lobe) - 2.5);
      if (thick > 3 && reach > -50) shed.near = true;
    }
    edge = reach / metres;
    if (edge <= 0) return;
    const x = reach / (mix(1.6, 2.3, blocky) * thick), rise = (x >= 1 ? 1 : mix(x * (2 - x), x * (1.35 - 0.35 * x * x * x), blocky)) * from, ran = (1 - smooth(0.1, 0.62, s)) * from, hot = colour && a[w + HEAT] > 0,
      lean = Math.max(1, half * R / 2200);
    const open = ran > 0 || hot ? Math.abs(q + 0.12 * grain(run * 0.7, 5.5, key + 4) + (lean > 1 ? 0.5 / lean * grain(run * 0.35 * lean, 7.5, key + 12) : 0)) / wide * lean : 1;
    if (x >= 1.15) shed.over = Math.min(shed.over, a[w + AGE]); else if (thick > 3 && a[w + AGE] < shed.age) { shed.age = a[w + AGE]; shed.fell = (0.45 + 0.4 * blocky) * smooth(1.15, 0.8, x) * from; shed.low = clamp(1 - x); shed.heap = thick; }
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
      const bright = seams(u, v, key + 7, Math.max(0.22 / fold, R / 520), R / 5, see), lip = 1 - smooth(0, 1.2, x), crusted = smooth(40, 500, Math.min(660, half * R * 0.3));
      // (an open river is brightest where it runs fast, and carries its skin along in streaks)
      const river = from * (1 - smooth(0.12, 0.26, open)) * smooth(-0.12, 0.12, 0.25 - 0.8 * s + 0.55 * grain(run * 2.3, q * 1.7, key + 10));
      glow = a[w + HEAT] * clamp(0.5 * bright + river * mix(clamp(0.60 + 0.45 * grain(run * 1.3, q * 7, key + 21) + 0.30 * grain(run * 5.1, q * 21, key + 22) + 0.2 * bright, 0.12, 1), 0.02 + 1.2 * bright, crusted) + 0.5 * lip * bright);
    }
    this.put(a, w, rise * seen, thick * h * seen, smooth(0, 0.25, x) * from * seen, glow * from * seen, a[w + ROUGH]);
    if (rise * seen >= 1) for (let k = a[w + RANK]; k < this.sealed.length && this.sealed[k] > a[w + AGE]; k++) this.sealed[k] = a[w + AGE];
  }

  // A crack that gapes, with spatter heaped on its lips.
  gape(a, w, colour) {
    const half = a[w + HALF], see = Q[SEE], seen = admit(1 / half, see); if (!seen) return;
    const key = a[w + KEY], u = Q[U], run = u / half, end = 1 - smooth(0.6, 1, Math.abs(u / a[w + LONG])),
      v = Q[V] + half * (3.5 * grain(run * 0.02, 0.5, key) + 0.8 * grain(run * 0.13, 2.5, key));
    const wide = end * clamp(0.62 + 1.1 * grain(run * 0.05, 4.5, key + 1) + 0.35 * grain(run * 0.21, 6.5, key + 4), 0, 1.4); if (wide <= 0) return; const b = Math.abs(v) / (half * (0.25 + 0.75 * wide)); if (b >= 5) return;
    const drop = -(b < 0.9 ? 1 - 0.62 * Math.max(0, (b - 0.15) / 0.75) : 0.38 * (1 - smooth(0.9, 1.12, b))) * 1.15 * Math.min(1, 0.35 + wide), lips = 0.42 * smooth(0.8, 1.2, b) * (1 - smooth(1.2, 5, b)) ** 2 * clamp(0.6 + grain(run * 0.21, b, key + 2), 0, 1.4),
      k = Math.min(1, wide * 2.5) * seen;
    this.put(a, w, 0.6 * (1 - smooth(1, 2, b)) * k, a[w + THICK] * (drop + lips) * k, (1 - smooth(2, 5, b)) * k, a[w + HEAT] * (1 - smooth(0.2, 0.75, b)) * k * (colour ? 1 : 0), 1, colour ? (0.16 + (a[w + HEAT] > 0 ? 0.5 : 0.12) * clamp(0.6 + grain(run * 0.3, b * 0.7, key + 3))) * (1 - smooth(1.4, 4.4, b)) : 0);
  }

  // A cone of cinders with a crater in its top, some of them breached.
  heap(a, w, colour) {
    const wide = a[w + HALF], see = Q[SEE], seen = admit(1.3 / wide, see); if (!seen) return;
    const key = a[w + KEY], x = Q[U] / wide, y = Q[V] / wide, d = Math.sqrt(x * x + y * y); if (d >= 1.25) return; const t = d * (1 + 0.14 * grain(x * 1.6, y * 1.6, key));
    const gap = a[w + ROUGH] > 0.55 && x > 0 ? smooth(0.45, 0.95, x / (d + 1e-9)) * smooth(0.05, 0.35, d) : 0, lip = 0.36, side = t >= 1 ? 0 : Math.pow((1 - t) / (1 - lip), 1.2);
    let h = t < lip ? 0.45 + 0.55 * (t / lip) ** 2 : side; h = Math.min(h, side); h *= 1 - 0.62 * gap * (1 - smooth(lip, 0.95, t)); const rill = admit(12 / wide, see), turn = d > 1e-9 ? around(x / d, y / d) : 0;
    // (the wind heaped it higher to one side, and here and there the rim has slumped)
    if (t < 0.85) h *= 1 - (1 - smooth(lip, 0.85, t)) * smooth(0.04, 0.3, d) * clamp(0.10 + 0.11 * Math.cos(6.2831853 * (turn - unit(key, 9))) + 0.25 * grain(turn * 4, 2.5, key + 2, 3) + 0.14 * grain(turn * 16, 4.5, key + 3, 15) + 0.05 * rill * grain(turn * 64, 6.5, key + 4, 63), 0, 0.55);
    if (rill > 0 && d > 0.2) h += rill * 0.05 * grain(turn * 32, d * 2, key + 1, 31) * smooth(lip, 0.55, t) * (1 - smooth(0.8, 1, t));
    this.put(a, w, 0.95 * (1 - smooth(0.92, 1.05, t)) * seen, a[w + THICK] * h * seen, (1 - smooth(0.85, 1.05, t)) * seen, a[w + HEAT] * (1 - smooth(0.08, 0.2, t)) * seen, 0.5,
      colour ? clamp(0.10 + 0.34 * unit(key, 3) + 0.10 * grain(x * 3.1, y * 3.1, key + 5) + (a[w + HEAT] > 0 || unit(key, 12) > 0.72 ? 0.52 * (1 - smooth(0.05, 0.24, Math.abs(t - lip) + 0.10 * grain(x * 5, y * 5, key + 6))) * clamp(0.45 + 0.9 * grain(x * 2.3, y * 2.3, key + 7)) : 0)) : 0);
  }

  // Lowers the summit into its pits: cliffs over their own scree round
  // level floors, with cracks in rings outside them.
  collapse(a, w, u, v, dome) {
    const R = this.R, wide = a[w + WIDE], key = a[w + MARK], see = Q[SEE]; let low = 1e9, inside = 0, ring = 0;
    for (let k = 0, b = w + PIT; k < a[w + PITS]; k++, b += 4) {
      const x = u - a[b], y = v - a[b + 1], d = Math.sqrt(x * x + y * y) + 1e-12, r = a[b + 2], q = d / r; if (q > 2.6) continue;
      const turn = around(x / d, y / d), out = (d - r * (1 + 0.09 * grain(turn * 8, 1.5, key + k, 7) + 0.035 * grain(turn * 32, 3.5, key + k, 31))) * wide * R, floor = a[b + 3];
      let wall = 0;
      if (out > 0) { // a cliff over its scree, with a bench left standing along a part of it
        const drop = Math.max(80, a[w + TALL] * flank(Math.hypot(a[b], a[b + 1]) + 0.6 * r) - floor), long = Math.min(drop / 0.62, 1.1 * r * wide * R), loop = 6.2831853 * r * wide * R / long, run = turn * loop, lens = see * long / R;
        let t = out / long; if (t < 1.6) t -= smooth(0, 0.35, t) * (1 - smooth(1.2, 1.6, t)) * bitten(run, key + 21 + k, lens, loop); if (t < 1) { worn(run, t, key + 21 + k, lens, loop, 1.5); wall = WALL.rise * drop; }
        const bench = smooth(0.05, 0.45, grain(turn * 8, 5.5, key + k, 7)) * 0.16, at = 0.42 + 0.3 * grain(turn * 4, 3.5, key + k + 4, 3); wall += drop * Math.max(0, (t < 0.5 ? 0.78 * t : 0.39 + 1.22 * (t - 0.5)) - bench * smooth(at, at + 0.06, t) * (1 - smooth(at + 0.12, at + 0.30, t)));
      }
      if (floor + wall < low) low = floor + wall; inside = Math.max(inside, 1 - smooth(-120, 0, out));
      if (q > 1.05) {
        const rings = (q - 1) * 6 + 0.8 * grain(turn * 8, 7.5, key + k, 7), c = Math.abs(rings - Math.floor(rings) - 0.5);
        ring = Math.max(ring,
          (1 - smooth(0.02, 0.07 + 0.05 * grain(turn * 16, 9.5, key + k, 15), c)) * smooth(1.05, 1.15, q) * (1 - smooth(1.7, 2.6, q)) * smooth(0.0, 0.4, grain(turn * 16, Math.floor(rings) * 3.7 + 0.5, key + k + 9, 15) + 0.4 * grain(turn * 64, 2.5, key + k + 3, 63)));
      }
    }
    this.inside = inside; const seen = admit(30 / wide, see), open = lower(dome, low, 120); this.sheer = smooth(5, 40, dome - open) * (1 - inside); return (open < dome ? open - dome : 0) - 85 * ring * seen * (1 - inside);
  }

  // What a walker sees of a flow: heaps of clinker where its crust was torn, and where it was
  // not, lobe upon lobe, humps that the lava under them pushed up until they split, and plates.
  crusted(x, y, z, see, rough) {
    const R = this.R, nA = this.nA, nB = this.nB, f = R / 14, seen = admit(R / 24, see); if (!seen) return 0;
    const land = nB.noise(x * f / 17, y * f / 17, z * f / 17), near = admit(R / 9, see), close = admit(R / 5, see); let torn = 0, whole = 0;
    if (rough > 0) {
      torn = clamp(0.5 + 1.5 * land, 0.12, 1.7) * (admit(f, see) * (0.75 - 2.2 * Math.abs(nA.noise(x * f * 0.8, y * f * 0.8, z * f * 0.8))) + 0.5 * admit(2.7 * f, see) * (0.6 - 2 * Math.abs(nB.noise(x * f * 2.3, y * f * 2.3, z * f * 2.3))));
      if (near) torn += near * 1.7 * blocks(x, y, z, R / 4.6, 211) * clamp(0.7 + land); if (close) torn += close * 1.0 * blocks(x, y, z, R / 2.5, 223);
    }
    if (rough < 1) {
      if (near) {
        // (drawn out here and pressed together there, high in one place and all but level in the next, or they lie like bubbles in foil)
        const way = 17 / R * nA.noise(x * R / 31, y * R / 31 + 3, z * R / 31), px = x + 0.6 * way, py = y + 0.5 * way, pz = z - 0.62 * way, stood = mix(0.22, 1.25, smooth(-0.32, 0.42, nB.noise(x * R / 71, y * R / 71, z * R / 71 + 7)));
        whole = near * stood * clamp(0.75 + 0.6 * land, 0.3, 1.2) * Math.max(1.25 * bodies(px, py, pz, R / 12, 307, lobe), close * 0.8 * bodies(px, py, pz, R / 6.3, 311, lobe));
      }
      const swollen = smooth(-0.1, 0.45, nA.noise(x * R / 420, y * R / 420, z * R / 420 + 5));
      if (swollen > 0) {
        const size = 52, hump = bodies(x, y, z, R / size, 317, (d, u, v, n) => {
          const risen = Math.min(1, (0.42 * swollen - unit(n, 20)) / 0.06); if (risen <= 0) return 0; const a = unit(n) * Math.PI, c = Math.cos(a), s = Math.sin(a), long = 0.34 + 0.36 * unit(n, 10), wide = long * (0.36 + 0.24 * unit(n, 5)), p = (u * c + v * s) / long, q = (v * c - u * s) / wide, t = (p * p + q * q) * (1 + 0.55 * grain(p * 2.3, q * 1.4, n >>> 2) + 0.3 * grain(p * 6.1, q * 3.7, n >>> 3)); if (t >= 1) return 0;
          // split along its crest, and across it here and there
          const cleft = (1 - smooth(0.4, 1.1, Math.abs(q * wide * size + 1.6 * grain(p * long * size / 7, 0.5, n >>> 1)))) * (1 - smooth(0.6, 0.95, Math.abs(p)));
          return risen * (1.4 + 3 * unit(n, 14) * swollen) * Math.pow(1 - t, 0.8) * (1 - 0.6 * cleft * near);
        });
        if (hump > 0) whole = mix(whole, Math.max(0.35 * whole, seen * hump + near * 0.8 * Math.min(1, hump) * blocks(x, y, z, R / 5.2, 331) + 0.2 * whole), smooth(0, 0.7, hump));
      }
      // where it was dragged on under its crust, that lies in plates, tilted and pushed over each other
      const raft = near * smooth(0.12, 0.42, nB.noise(x * R / 160, y * R / 160 + 9, z * R / 160));
      if (raft > 0) whole = mix(whole, 0.55 + blocks(x, y, z, R / 8.5, 337, 2.89), raft);
    }
    return mix(whole, torn, rough);
  }

  // Height in metres; `see` is the finest angular frequency wanted.
  sample(x, y, z, see = 1e12, out = null) {
    const R = this.R, o = this.options, at = locate(x, y, z, this.at), pile = this.pile, top = pile.top, a = this.shields, near = this.near; pile.count = 0; top.fill(0);
    const shed = this.shed; shed.near = false; shed.fell = shed.low = shed.heap = 0; shed.age = shed.over = 9;
    this.sealed.fill(9); Q[PX] = x; Q[PY] = y; Q[PZ] = z; Q[SEE] = see;
    for (let l = 0; l < this.beds.length; l++) { const bed = this.beds[l]; if (see <= bed.least) continue; bed.find(at); this.gather(bed.data, bed.from, bed.count, out); }
    let glow = 0, age = 1, rough = 0.5, stain = 0, cliff = 0;
    for (let i = 0; i < pile.count; i++) {
      const e = pile.order[i], c = this.over[e]; pile.lay(e); glow = glow * (1 - c) + this.glow[e]; age = mix(age, this.crust[e], c); stain = mix(stain, this.stain[e], c);
      rough = mix(rough, this.rubble[e], c);
    }
    // the shields, and what fell in at their tops
    let base = this.swellAt(x, y, z), about = 0, floor = 0, lake = 0, pu = 0, pv = 0, fume = 0; near.find(at);
    for (let n = 0; n < near.count; n++) {
      const w = near.list[near.from + n] * SHIELD, dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], wide = a[w + WIDE],
        u = (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) / wide, v = (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) / wide,
        d = Math.sqrt(u * u + v * v);
      if (d >= 1.3) continue;
      const key = a[w + MARK], t = d * (1 + (0.16 * grain(u * 1.7, v * 1.7, key) + 0.05 * grain(u * 5, v * 5, key + 1)) * smooth(0.25, 0.7, d)),
        dome = a[w + TALL] * flank(t);
      base += dome; if (out && o.vented > 0 && t < 1.3 && a[w + FIRE] > 0) about = Math.max(about, 1 - smooth(0.25, 1.25, t * (1 + 0.5 * grain(u * 2.3, v * 2.3, key + 5) + 0.35 * grain(u * 7, v * 7, key + 6) + 0.2 * grain(u * 23, v * 23, key + 7))));
      if (out && a[w + FIRE] > 0) fume = Math.max(fume,
        a[w + FIRE] * (1 - smooth(0.04, 0.42, t * (1 + 0.8 * grain(u * 3, v * 3, key + 2)))) * clamp(0.55 + 0.6 * grain(u * 9, v * 9, key + 3) + 0.5 * grain(u * 31, v * 31, key + 4)));
      if (d < 0.6) { base += this.collapse(a, w, u, v, dome); cliff = Math.max(cliff, this.sheer); if (this.inside > floor) { floor = this.inside; lake = a[w + FIRE]; pu = u * wide * R; pv = v * wide * R; } }
    }
    if (floor > 0) { for (let k = 0; k < top.length; k++) top[k] *= 1 - 0.9 * floor; age = mix(age, lake > 0 ? 0.01 : 0.3, floor); }
    if (floor < 1) top[top.length - 1] += (1 - floor) * this.crusted(x, y, z, see, rough) * mix(1, 0.6, smooth(0.6, 1, age));
    // the youngest plains are the darkest, and there are plains of every age
    this.sheets.find(x, y, z, see); const { young } = this.sheets; if (out) age = clamp(Math.min(age, 1 - 0.95 * young, 1 - 0.9 * o.vented * about) - 0.16 * this.sheets.soot);
    base += this.swellHeight * this.sheets.hills + this.sheets.high;
    const vents = this.vents; if (vents) {
      vents.find(x, y, z, at, see, !!out, base); if (out) { age = mix(age, vents.age, vents.cover); fume = Math.max(fume, vents.ash * (0.75 + 0.35 * vents.cover)); } base = vents.ground + vents.high * (1 - vents.down);
      if (vents.down > 0) { // what the lava fell back into is level, whatever stood there
        const d = vents.down; for (let k = 0; k < top.length; k++) top[k] *= 1 - 0.95 * d;
        const in_ = smooth(0.985, 1, d) * smooth(4, 30, base - this.level); if (in_ > floor) { floor = in_; lake = vents.fire * vents.half; pu = vents.u; pv = vents.v; } if (out) age = mix(age, mix(0.02, 0.30, 1 - vents.half), smooth(0.9, 1, d)); cliff = Math.max(cliff, vents.sheer * (1 - in_));
      }
    }
    // the cleft cuts through all of it, and new lava covers its floor
    let sunk = 0, stream = -1e9, bared = 0; const cleft = floor < 0.5 && this.riftWide > 0 && this.cloven(at) ? this.cleftAt(x, y, z, see, smooth(20, 420, base - this.level)) : null;   // (it opens into the seas)
    if (cleft && cleft.into > -2.4 * cleft.wide) {
      const { into, wide, fire } = cleft, swell = 0.10 * smooth(-2.4 * wide, 0, into), deep = lower(cleft.deep, Math.max(0, base - this.level - 14), 60), run = 1.15 * deep; base += swell * deep;   // (its floor lies above the seas)
      const real = smooth(5, 60, deep); if (into > 0 && real > 0) { // (near the seas it runs out to nothing, and its floor with it)
        const fall = this.wallAt(into, run, deep, x, y, z, see); base -= 1.1 * deep * fall; sunk = real * smooth(0.82, 1.02, into / run); bared = real * smooth(0, 0.05, into / run) * (1 - sunk);
        for (let k = 0; k < top.length; k++) top[k] *= 1 - 0.94 * real * smooth(0, 0.12, into / run);
        if (sunk > 0) {
          top[top.length - 1] += sunk * (this.crusted(x, y, z, see, 0.25) + 5 * this.nA.noise(x * R / 700, y * R / 700, z * R / 700 + 2) * admit(R / 700, see));
          const half = (wide - run) * mix(0.10, 1.25, smooth(0.45, 1, fire + 0.30 * this.nB.noise(x * R / (4 * this.riftWide), y * R / (4 * this.riftWide), z * R / (4 * this.riftWide) + 1) + 0.05 * this.nA.noise(x * R / 900, y * R / 900, z * R / 900) * admit(R / 900, see) + 0.025 * this.nB.noise(x * R / 240, y * R / 240, z * R / 240) * admit(R / 240, see))); stream = fire > 0.08 && half > 20 ? half - Math.abs(cleft.off) : -1e9;
          stream = Math.min(stream, into - run) - 2 * wide * (1 - real);   // (it laps against the scree)
        }
      }
    }
    let h = base, fresh = 0;
    if (this.scars) {
      h += this.scars.sample(x, y, z, see, this.mark, 0.9 + 0.09 * this.regionAt(x, y, z)); fresh = this.mark.fresh;
    } else for (let k = 0; k < top.length; k++) h += top[k];
    let crag = 0; if (this.giants && sunk < 0.5) { const r = this.giants.sample(x, y, z, at, see) + base - 9000 * sunk; if (r > h - 30) { crag = smooth(-4, 25, r - h); h = upper(h, r, 30); } }
    let sea = 0, bright = 0, lit = 0, aged = 0;
    if (stream > -60) {
      const bank = base - 4; sea = smooth(-14, 12, stream); lit = smooth(2, 14, stream);
      if (sea > 0) { bright = this.crustAt(x, y, z, see, 400, 2600, 0.35 + 0.5 * (1 - smooth(10, 160, stream))); aged = 0.5 * this.aged; h = mix(h, bank + 0.6 * this.raised - 3 * this.gap, sea); }
      h += 5 * (1 - sea) * smooth(-60, -8, stream);         // the banks it has built
    } else if (h < this.level && floor < 0.5 && sunk < 0.5) {
      const depth = this.level - h; sea = smooth(0, 9, depth); lit = smooth(4, 16, depth); bright = this.crustAt(x, y, z, see, depth); aged = this.aged;
      h = this.level + sea * (3 * this.nA.noise(x * R / 900, y * R / 900, z * R / 900) * admit(R / 900, see) + this.raised - 5 * this.gap);
    }
    if (out) {
      if (floor > 0) { if (lake > 0 && floor > 0.02) glow = mix(glow, lake * seams(pu / R, pv / R, 5, R / 700, R / 5, see), floor); else glow *= 1 - floor; rough = mix(rough, 0, floor); }
      const wall = Math.max(sunk, bared); glow *= 1 - wall; stain *= 1 - wall; age = mix(mix(age, 0.36 + 0.2 * this.nB.noise(x * R / 5000, y * R / 5000, z * R / 5000), bared), 0.05, sunk); rough = mix(rough, mix(1, 0.3, sunk), wall);
      if (crag > 0) { glow *= 1 - crag; stain *= 1 - crag; age = mix(age, 0.80, crag); rough = mix(rough, 0.55, crag); cliff = Math.max(cliff, crag * this.giants.bare); fume *= 1 - 0.7 * crag * this.giants.bare; }
      // what the vents breathed out settles on cold ground, and old plains rust in places
      if (fume > 0) fume *= 0.35 + 0.65 * this.countryAt(x * 3, y * 3, z * 3, see, 6, -0.25, 0.45); if (age > 0.4) fume = Math.max(fume, 0.22 * smooth(0.4, 0.8, age) * this.sheets.rust);
      if (cleft && cleft.into > -2.4 * cleft.wide) { const reek = this.nB.noise(x * R / 3100, y * R / 3100, z * R / 3100 + 6) + 0.5 * this.nA.noise(x * R / 640, y * R / 640, z * R / 640) * admit(R / 640, see); fume = Math.max(fume, cleft.fire * smooth(-1.6 * cleft.wide, 0, cleft.into) * (1 - sunk) * clamp(0.22 + 0.55 * reek, 0, 0.85), bared * clamp(0.16 + 0.4 * reek, 0, 0.42)); }
      out.near = shed.near ? 1 : 0; out.fell = shed.over < shed.age ? 0 : shed.fell * (1 - sea) * (1 - floor) * (1 - wall); out.low = shed.low; out.heap = shed.heap;
      out.glow = clamp(mix(glow * (1 - fresh) * (1 - sea), bright, lit)); out.age = clamp(mix(mix(age, 1, fresh), aged, sea)); out.rough = mix(rough, 0.2, sea); out.wall = Math.max(cliff, bared) * (1 - sea); out.sulfur = Math.max(clamp(fume * (1 - 0.6 * floor)) * mix(0.35, 1, age), stain) * (1 - sea);
    }
    return h;
  }
}
