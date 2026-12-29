// Frozen ground. Double ridges, bands and sets of grooves are strips of every
// size laid over one another in order of age, with rafts of broken shell among
// them. Craters survive where the shell was not renewed, rock stands through
// where the ice is thin, and soft ice lies level in the lowest country.
import { hash3, locate } from './lattice.js';
import { Bed, Nearby, REACH, turned } from './bed.js';
import { createCraters } from './craters.js';
import { F, bitten, flank } from './flank.js';
import { grain } from './grain.js';
import { Pile } from './pile.js';
import { Ranges, UNDER } from './ranges.js';
import { Spurs } from './spurs.js';
import { admit, around, clamp, mix, smooth, unit, upper } from './shape.js';
import { ACROSS, AGE, ALONG, BEND, EDGE, HALF, KEY, LONG, OWN, PX, PY, PZ, Q, RANK, SEE, SHARE, U, V, meets, passes } from './strip.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

// What a ridge or a raft of broken shell adds to a strip's record.
const CUTS = OWN, HIGH = OWN + 1, STAIN = OWN + 2, REACHED = OWN + 3, CELL = OWN + 4, SWAY = OWN + 5, CUSP = OWN + 6, STRIDE = OWN + 7;
const TOP = 9, FALL = 10, MARK = 11, HORN = 12;    // and what a summit's record holds after its frame
const DEEP = 300, SPUR = 0.33, DRAWN = 0.72;      // how far rock is followed below the ice, metres; how much gentler spurs are than gullies; how drawn out summits are
const BRIGHT = 1.35;                              // of ice thrown out by a young crater, against what lies round it
const _g = {}, _at = {};
const R0 = (R, metres) => R / metres;
const PILE = 64;                                  // the most strips at one point
const touches = (a, w, c, far) => passes(a, w, c.x, c.y, c.z, far);

// A place on the globe, no nearer to the poles than the sine `most` says.
// So heavy a sheet of ice turns a world that keeps one face to its star until it lies towards it, if not in the middle of that face.
const facing = (rng) => { const t = 2 * Math.PI * rng(), a = 0.98 + 0.12 * rng(), y = 0.45 * Math.sin(a) * Math.sin(t), z = Math.sin(a) * Math.cos(t), r = Math.sqrt(1 - y * y - z * z); return { x: -r, y, z }; };
const place3 = (rng, most = 1) => { const z = (2 * rng() - 1) * most, t = rng() * Math.PI * 2, r = Math.sqrt(1 - z * z); return { x: r * Math.cos(t), y: z, z: r * Math.sin(t) }; };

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
      chains: 0,                                  // ranges stand in so many long arcs over the globe, not in patches
      tongues: 0,                                 // how thickly glaciers come down from them
      rifts: 0,                                   // great valleys where the shell was pulled apart,
      riftDeep: 3200,                             // so many metres deep
      caps: 0,                                    // how far from the poles, in radians, ice lies in layers with spiral troughs cut in it
      frost: 0,                                   // how white the high latitudes are with it
      stripes: 0,                                 // so many gaping cracks side by side at the south pole, in country of their own
      basin: 0,                                   // one great hollow, so many radians to its shore, that the soft ice has run into
      belt: 0,                                    // half the width, in sines of latitude, of a girdle of old dark ground
      sided: 0,                                   // how much paler one face of the world is than the other
      drifts: 0,                                  // height of the long drifts the wind has laid, metres
      ...options,
    };
    this.R = R; this.cover = cover; this.block = 0.5;                // how dark the old block just asked about is
    const rng = makeRng(seed + ':ice:1'), salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':ice:A')); this.nB = new TerrainSimplex(makeRng(seed + ':ice:B'));
    this.tall = clamp(60 / gravity, 120, 420) * o.relief; this.swellHeight = 900 * Math.sqrt(R / 1e6) * o.swell;
    this.joints = new Float64Array(108); this.salt = salt;
    this.lead = place3(rng); this.hollow = o.basin > 0 ? facing(rng) : place3(rng); this.vent = place3(rng, 0.62); this.lobes = [rng() * 6.2832, rng() * 6.2832, rng() * 6.2832];
    for (let i = 0; i < o.chains * 7; i++) rng();   // (the valleys below stay where they were)
    this.rifts = new Float64Array(o.rifts * STRIDE); for (let w = 0; w < this.rifts.length; w += STRIDE) this.rift(this.rifts, w, place3(rng, 0.7), rng);
    this.torn = new Float64Array(o.stripes * STRIDE); for (let w = 0, i = 0; w < this.torn.length; w += STRIDE, i++) this.stripe(this.torn, w, i, rng);
    this.wasX = this.wasY = this.wasZ = NaN; this.shore = 9; this.lift = 0; this.veil = 1; this.pale = 0; this.debris = 0; this.hue = 0;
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
    const far = Math.round(Math.PI / 2 * R / 64000);
    if (o.peaks > 0 && o.tongues > 0) this.tongues = new Bed({ n: far, per: 4, stride: STRIDE, most: 14, split: 3, salt: salt + 9, touches,
      make: (a, w, p, h, h2, h3) => this.tongue(a, w, p, h, h2, h3, Math.PI / 2 / far) });
    if (o.chains > 0) { // no two such worlds have the same number of them, nor the same share of small ones
      const own = makeRng(seed + ':ranges:0'), wide = Math.min(1.15, Math.sqrt(620000 / R)), chains = Math.round(o.chains * (0.5 + 0.8 * own()));
      this.ranges = new Ranges({ seed, R, chains, small: Math.round((14 + 34 * own() ** 1.5) / wide), high: o.peaks * (1.0 + 0.35 * own()), most: 0.45 + 0.5 * own(), wide, bent: 0.5 + 1.3 * own() });
      this.spurs = new Spurs({ R, salt: salt + 31337, first: clamp(0.021 * R, 9000, 21000), sizes: 7 });
    }
    if (o.peaks > 0 && !this.ranges) this.horns = new Bed({ n: wide, per: 7, stride: HORN, most: 34, salt: salt + 5,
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

  swellAt(x, y, z) {
    const s = 0.75 * this.nA.noise(x * 1.4, y * 1.4, z * 1.4) + 0.4 * this.nA.noise(x * 3.7, y * 3.7 + 7, z * 3.7);
    if (this.options.basin > 0) { const d = this.shoreAt(x, y, z); if (d < 1.5) return this.swellHeight * mix(-2.2 + 0.25 * s, 0.6 + 0.5 * s, smooth(0.80, 1.18, d)); return this.swellHeight * (0.6 + 0.5 * s); }
    return this.swellHeight * s;
  }

  // How far a place is from the middle of the great hollow, 1 at its shore. It
  // is no circle: it runs out to one side and is notched on another.
  shoreAt(x, y, z) {
    if (x === this.wasX && y === this.wasY && z === this.wasZ) return this.shore;    // (three ask, one after another)
    this.wasX = x; this.wasY = y; this.wasZ = z; return this.shore = this.shoreFrom(x, y, z);
  }

  shoreFrom(x, y, z) {
    const c = this.hollow, d = c.x * x + c.y * y + c.z * z; if (d < 0.2) return 9;
    const flat = Math.sqrt(Math.max(1e-9, 1 - c.y * c.y)), e = (y - c.y * d) / flat, n = (x * c.z - z * c.x) / flat, t = Math.atan2(n, e), [a, b, k] = this.lobes, wide = 1 + 0.20 * Math.cos(t - a) + 0.17 * Math.cos(2 * t - b) + 0.07 * Math.cos(3 * t - k) + 0.04 * Math.cos(5 * t - a - b);
    return Math.acos(Math.min(1, d)) / (this.options.basin * wide) + 0.10 * this.nB.noise(x * 6, y * 6 + 2, z * 6) + 0.05 * this.nA.noise(x * 17, y * 17, z * 17 + 4);
  }

  // 1 in the middle of a range, 0 out on the open ice.
  liftAt(x, y, z) {
    const o = this.options, { nA, nB } = this;
    if (o.basin > 0) { // they stand along part of its shore
      const d = this.shoreAt(x, y, z); if (d > 1.7 || d < 0.9) return 0;
      const side = this.lead, on = smooth(-0.1, 0.35, nB.noise(x * 2.1 + side.x, y * 2.1, z * 2.1)); return on * smooth(0.96, 1.05, d) * (1 - smooth(1.2, 1.6, d + 0.25 * nA.noise(x * 9, y * 9 + 3, z * 9)));
    }
    { const from = 0.45 - 1.2 * o.ranges; return smooth(from, from + 0.7, nB.noise(x * 2.2, y * 2.2, z * 2.2 + 5) + 0.45 * nA.noise(x * 8, y * 8 + 3, z * 8)); }
  }

  // A valley hundreds of kilometres long between walls that broke away in steps.
  rift(a, w, p, rng) {
    turned(a, w + ALONG, p, 0.5 * (rng() - 0.5) + (rng() < 0.5 ? 0 : 0.5)); a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = 0.28 + 0.34 * rng(); a[w + HALF] = (0.6 + 0.6 * rng()) * 30000 / this.R; a[w + BEND] = (rng() - 0.5) * 1.2; a[w + KEY] = Math.floor(rng() * 1e9);
    a[w + HIGH] = this.options.riftDeep * (0.7 + 0.5 * rng()); a[w + EDGE] = a[w + HALF] * 1.8;
  }

  // Metres down into such a valley; how much of its wall stands bare goes to `cliff`.
  riftAt(x, y, z, see) {
    let deep = 0; this.cliff = 0; const a = this.rifts;
    for (let w = 0; w < a.length; w += STRIDE) {
      Q[PX] = x; Q[PY] = y; Q[PZ] = z; if (!meets(a, w)) continue; if (x * a[w] + y * a[w + 1] + z * a[w + 2] < 0) continue;
      const half = a[w + HALF], u = Q[U], s = u / a[w + LONG], key = a[w + KEY], run = u / half, taper = Math.sqrt(Math.max(0, 1 - s * s)); if (taper < 0.05) continue;
      const v = Q[V] + half * 0.55 * grain(run * 0.32, 0.5, key), side = v < 0 ? 0 : 91, k1 = admit(2.4 / half, see);
      let q = Math.abs(v) / (half * (0.35 + 0.65 * taper)); if (q > 1.5) continue;
      const wall = smooth(0, 0.3, q); q += wall * (0.16 * grain(run * 0.9, side + 1.5, key) + 0.10 * k1 * grain(run * 2.7, side + 2.5, key + 1));
      // the whole wall has slumped and gullied, and the cliff at its head again in its own measure
      const foot = 0.42, head = 0.16, long = foot * half, wallKey = key + 2 + side, headKey = key + 5 + side; if (q < 1.4) q -= wall * foot * (bitten(run / foot, wallKey, see * long) + 2 * head * bitten(run / (foot * head), headKey, see * long * head));
      const t = (1 - q) / foot; if (t <= 0) continue; const D = a[w + HIGH] * Math.min(1, 1.5 * (taper - 0.05));
      // a scarp with a sharp brink, a bench, a second scarp and the long slope of what has fallen
      const fall = 0.40 * (1 - Math.max(0, 1 - t / 0.10) ** 1.9) + 0.06 * smooth(0.1, 0.34, t) + 0.24 * smooth(0.34, 0.45, t) + 0.30 * (1 - Math.exp(-4.2 * Math.max(0, t - 0.45)));
      let d = D * fall; if (t < 0.12) { const on = admit(this.R / 60, see); if (on > 0) { const l = d / 95 + 0.4 * grain(run * 3, 3.5, key + 6), i = Math.floor(l), hard = unit(hash3(i, key, 29)); d += on * smooth(0, 0.012, t) * (1 - smooth(0.09, 0.12, t)) * 95 * 0.6 * hard * (smooth(0.36, 0.64, l - i) - (l - i)); } }   // (in beds)
      if (t < 1) { flank(run / foot, 1 - t, wallKey, see * long); d -= F.rise * Math.min(long * this.R, 0.9 * D); }
      if (t < head) { flank(run / (foot * head), 1 - t / head, headKey, see * long * head, 0, 2.5); d -= F.rise * Math.min(long * head * this.R, 0.7 * D); }
      if (d > deep) { deep = d; this.cliff = Math.max(1 - smooth(0.10, 0.16, t), smooth(0.33, 0.35, t) * (1 - smooth(0.45, 0.5, t))) * smooth(0, 0.02, t); this.floor = smooth(0.8, 1.6, t); }
    }
    return deep;
  }

  // Cracks side by side at the pole, each gaping between two banks.
  stripe(a, w, i, rng) {
    const n = this.options.stripes, off = (i - (n - 1) / 2 + 0.35 * (rng() - 0.5)) * 0.115, c = this.vent, flat = Math.hypot(c.x, c.z), e = { x: c.z / flat, y: 0, z: -c.x / flat }, s = 0.22 * (rng() - 0.5), up = { x: -c.x * c.y / flat, y: flat, z: -c.z * c.y / flat }, p = { x: c.x + off * e.x + s * up.x, y: c.y + s * up.y, z: c.z + off * e.z + s * up.z }, q = 1 / Math.hypot(p.x, p.y, p.z); p.x *= q; p.y *= q; p.z *= q;
    turned(a, w + ALONG, p, 0); const at = w + ALONG, sway = 0.08 * (rng() - 0.5); let ax = up.x + sway * e.x, ay = up.y, az = up.z + sway * e.z; const d = ax * p.x + ay * p.y + az * p.z; ax -= d * p.x; ay -= d * p.y; az -= d * p.z; const l = 1 / Math.hypot(ax, ay, az); ax *= l; ay *= l; az *= l;
    a[at] = ax; a[at + 1] = ay; a[at + 2] = az; a[at + 3] = p.y * az - p.z * ay; a[at + 4] = p.z * ax - p.x * az; a[at + 5] = p.x * ay - p.y * ax;
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = 0.24 + 0.20 * rng() - 0.5 * Math.abs(off); a[w + HALF] = (1500 + 1100 * rng()) / this.R; a[w + BEND] = (rng() - 0.5) * 0.5; a[w + KEY] = Math.floor(rng() * 1e9); a[w + EDGE] = 0.03;
  }

  // What they leave of the ground, in metres; `hue` is how blue their banks are.
  stripeAt(x, y, z, see) {
    let high = 0; this.hue = 0; const a = this.torn; const c = this.vent; if (x * c.x + y * c.y + z * c.z < 0.85) return 0;
    for (let w = 0; w < a.length; w += STRIDE) {
      Q[PX] = x; Q[PY] = y; Q[PZ] = z; if (!meets(a, w)) continue; const half = a[w + HALF], u = Q[U], s = Math.abs(u / a[w + LONG]), key = a[w + KEY], run = u / half, end = 1 - smooth(0.75, 1, s); if (end <= 0) continue;
      const v = Q[V] + half * (3.0 * grain(run * 0.035, 0.5, key) + 1.1 * grain(run * 0.16, 2.5, key) + 0.35 * admit(0.8 / half, see) * grain(run * 0.7, 4.5, key)), b = Math.abs(v) / half, seen = admit(0.7 / half, see), fine = admit(5 / half, see);
      if (seen > 0 && b < 6) {
        let q = b * (1 + 0.25 * fine * grain(run * 1.9, v < 0 ? 1.5 : 7.5, key + 1)); const jag = fine > 0 ? fine * (1 - 2.2 * Math.abs(grain(run * 3.1, q * 1.3 + (v < 0 ? 0 : 9), key + 2))) : 0;
        high += seen * end * (-560 * (1 - smooth(0.20, 0.72, q + 0.05 * jag)) + 170 * smooth(0.62, 0.95, q) * Math.exp(-0.85 * Math.max(0, q - 0.95)) * (1 + 0.45 * jag));
      }
      // a halo as wide as can be seen, brightest along the crack
      const wide = Math.max(1.6 * half, 1.6 / see); const from = 1 - smooth(0, 1, Math.abs(v) / (3.4 * half + wide)), in_ = 1 - smooth(0.45 * half, 0.95 * half + 0.8 / see, Math.abs(v)); this.hue = Math.max(this.hue, end * Math.max(mix(0.42, 0.14, seen) * from, mix(0.85, 0.62, seen) * in_) * clamp(0.75 + 1.1 * grain(run * 0.045, 6.5, key + 4), 0.55, 1));
    }
    return high;
  }

  // Ice laid down year after year at the poles, thick in the middle, with
  // troughs wound out from there that show its layers. In `pale` how white it is.
  capAt(x, y, z, see) {
    const o = this.options; this.pale = 0; this.layer = 0; if (!o.caps) return 0; const r = Math.acos(Math.min(1, Math.abs(y))); if (r > 1.5 * o.caps) return 0;
    const { nA, nB } = this, south = y < 0 ? 0.72 : 1, turn = Math.atan2(z, x) / 6.2831853 * (y < 0 ? -1 : 1), edge = r / (o.caps * south) + 0.02 + 0.10 * nA.noise(x * 7, y * 7, z * 7) + 0.05 * nB.noise(x * 23, y * 23, z * 23), on = 1 - smooth(0.90, 1.0, edge); if (on <= 0) return 0;
    const dome = 1700 * Math.sqrt(Math.max(0, 1 - clamp(edge) ** 2)); let h = dome * on; this.pale = on;
    const p = 5 * Math.max(0, edge) ** 0.85 + 2 * turn + 0.22 * nA.noise(x * 5, y * 5 + 4, z * 5) + 0.02 * nB.noise(x * 41, y * 41, z * 41), i = Math.floor(p), t = p - i, here = smooth(0.10, 0.2, edge) * (1 - smooth(0.86, 0.95, edge)) * mix(0.35, 1, smooth(-0.35, 0.1, nB.noise(x * 5, y * 5 + 6, z * 5) + 0.15));
    // steep on the side the star warms, long and smooth on the other
    const cut = t < 0.62 ? smooth(0.18, 0.58, t) : 1 - smooth(0.62, 0.74, t); h -= 480 * here * cut * on; this.layer = here * on * smooth(0.52, 0.64, t) * (1 - smooth(0.74, 0.86, t)); return h;
  }

  // A glacier on its way down out of a range.
  tongue(a, w, p, h, h2, h3, cell) {
    const o = this.options, G = this.ranges; let gx, gy, gz, room = 9; if (unit(h, 18) > o.tongues) return 0;
    if (G) { if (!G.find(p.x, p.y, p.z, locate(p.x, p.y, p.z, _at)) || G.rise < -120 || G.rise > 900) return 0; room = 0.86 * (G.top - G.rise) / (this.R * Math.hypot(G.gx, G.gy, G.gz) + 1e-9); gx = -G.gx; gy = -G.gy; gz = -G.gz; const k = 0.35 / Math.sqrt(gx * gx + gy * gy + gz * gz + 1e-9); gx *= k; gy *= k; gz *= k; } else {
    const lift = this.liftAt(p.x, p.y, p.z); if (lift < 0.12 || lift > 0.9) return 0;
    const e = 0.004, f = (x, y, z) => { const q = 1 / Math.sqrt(x * x + y * y + z * z); return this.liftAt(x * q, y * q, z * q); }; gx = lift - f(p.x + e, p.y, p.z); gy = lift - f(p.x, p.y + e, p.z); gz = lift - f(p.x, p.y, p.z + e); }
    gx += 0.05 * (unit(h2, 0) - 0.5); gy += 0.05 * (unit(h2, 10) - 0.5); gz += 0.05 * (unit(h2, 20) - 0.5); const d = gx * p.x + gy * p.y + gz * p.z; gx -= d * p.x; gy -= d * p.y; gz -= d * p.z; const q = 1 / Math.sqrt(gx * gx + gy * gy + gz * gz + 1e-12); gx *= q; gy *= q; gz *= q;
    const i = w + ALONG, m = hash3(h2, h3, 79), r = unit(m); a[i] = gx; a[i + 1] = gy; a[i + 2] = gz; a[i + 3] = p.y * gz - p.z * gy; a[i + 4] = p.z * gx - p.x * gz; a[i + 5] = p.x * gy - p.y * gx;
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = Math.min(room, cell * (0.30 + 0.24 * unit(m, 10))); a[w + HALF] = Math.min((800 + 2400 * r * r) / this.R, 0.16 * a[w + LONG]); if (a[w + HALF] * this.R < 600) return 0; a[w + BEND] = (unit(m, 20) - 0.5) * 0.5 / a[w + LONG]; a[w + KEY] = m >>> 1; a[w + EDGE] = a[w + HALF] * 4.4; a[w + AGE] = unit(h3); return Math.min(REACH * cell, a[w + LONG] * 1.02 + a[w + HALF] * 2);
  }

  // The trough it lies in, 0 to 1, in `trough`, and the ice itself in `lies`; how high its surface stands over
  // the ice round about; and the stones it carries, in `debris`.
  tongueAt(see) {
    const bed = this.tongues; let high = 0; this.trough = 0; this.lies = 0; this.debris = 0; this.river = 0; if (see < 0.8 / (3200 / this.R)) return 0;
    for (let n = bed.count, w = bed.from, a = bed.data; n > 0; n--, w += STRIDE) {
      if (!meets(a, w)) continue; const half = a[w + HALF], key = a[w + KEY], u = Q[U], s = u / a[w + LONG], run = u / half, shown = admit(1 / half, see); if (!shown) continue;
      const v = Q[V] + half * (1.3 * grain(run * 0.11, 0.5, key) + 0.35 * grain(run * 0.37, 3.5, key)), lobe = smooth(0.45, 0.80, s), wide = (0.62 + 0.38 * smooth(-1, -0.2, s)) * (1 + 0.9 * lobe), out = Math.max(0, (s - 0.66) / 0.25), side = v / (half * wide), q = Math.sqrt(side * side + out * out) + 0.05 * Math.min(1, 4 * Math.abs(side)) * grain(run * 1.1, v < 0 ? 1.5 : 8.5, key + 1); if (q > 1.7) continue;
      const in_ = smooth(-1, -0.86, s), trough = shown * in_ * (1 - smooth(0.92, 1.55, q)) * (1 - smooth(0.5, 0.75, s)); if (trough > this.trough) this.trough = trough;
      if (q < 1.25) {
        const fine = admit(this.R / 14, see), on = shown * in_; let top = 0; this.lies = Math.max(this.lies, on * (1 - smooth(0.98, 1.22, q)));
        if (q < 1) {
          const e = 1 - q ** 4; top = mix(70, 150, lobe) * e / Math.sqrt(e + 0.03);
          // it is drawn out in long stripes, and bowed ridges follow one another down it
          top += 7 * admit(4 / half, see) * grain(side * 6.5, run * 0.10, key + 2) * (1 - q * q); const bow = run * 2.1 + 1.6 * side * side + 0.3 * grain(run * 0.5, side * 2, key + 3), wave = Math.abs(2 * (bow - Math.floor(bow)) - 1); top += 9 * admit(3 / half, see) * (wave - 0.5) * smooth(-0.4, 0.1, s) * (1 - q * q);
          if (fine > 0) top -= fine * this.gashes(run, side, half, key, Math.max(smooth(0.55, 0.85, Math.abs(side)) * (1 - lobe), 0.9 * smooth(0.3, 0.75, out), smooth(0.35, 0.6, grain(run * 0.21, side * 0.8, key + 6))));
          this.river = Math.max(this.river, on * (0.45 + 0.55 * (1 - wave) * smooth(-0.4, 0.1, s)) * (1 - q * q));
        }
        // stones along its sides, and in lines down its middle where two came together
        const m1 = 0.5 * grain(run * 0.02, 5.5, key + 4) + 0.25 * (unit(key) - 0.5), m2 = m1 + 0.35 + 0.3 * unit(key, 10), thin = 0.4 + 0.8 * unit(key, 4), line = Math.max(1 - smooth(0.010 * thin, 0.045 * thin, Math.abs(side - m1)), 0.8 * (1 - smooth(0.006, 0.03, Math.abs(side + m2 - 0.4)))) * smooth(-0.95, -0.6, s) * smooth(-0.55, 0.05, grain(run * 0.9, side * 2, key + 7) + 0.3) * (1 - smooth(0.90, 1.0, q)), bank = 1 - smooth(0.01, 0.09, Math.abs(q - 1.02));
        this.debris = Math.max(this.debris, on * Math.max(line, bank * mix(0.8, 0.55, lobe))); top += 12 * line * (q < 1 ? 1 : 0) + bank * 26 * (0.6 + 0.6 * grain(run * 1.7, 2.5, key + 5)); high = Math.max(high, on * top);
      }
    }
    return high;
  }

  // Crevasses, by so many metres: gashes across the flow, each a lens some hundred metres long.
  gashes(run, side, half, key, share) {
    if (share <= 0.02) return 0; const R = this.R, x = run * half * R, y = side * half * R, lean = x + 0.35 * Math.abs(y) + 95 * grain(x / 420, y / 700, key + 9) + 34 * grain(x / 130, y / 260, key + 10), i = Math.floor(lean / 85), f = lean / 85 - i, h = hash3(i, key, 17), long = 420 + 520 * unit(h), j = Math.floor(y / long + unit(h, 10)), g = y / long + unit(h, 10) - j, h2 = hash3(j, h, 23);
    const more = 1.1 * share * smooth(-0.25, 0.35, grain(x / 610, y / 480, key + 12)) - unit(h2); if (more <= 0) return 0; const w = (0.02 + 0.14 * unit(h2, 10) ** 3) * Math.sqrt(Math.max(0, 1 - (2 * g - 1) ** 2)), d = Math.abs(f - 0.3 - 0.4 * unit(h2, 20) - 0.05 * grain(y / 40, i, key)); return w > 0.01 && d < w ? 150 * w * (1 - (d / w) ** 2) * Math.min(1, (w - 0.01) / 0.03) * smooth(0, 0.12, more) : 0;
  }

  // 1 where the shell was made over, 0 where it is as old as the craters say.
  youngAt(x, y, z) {
    const edge = this.edge; if (edge <= -1e9) return 1; if (edge >= 1e9) return 0;
    const off = this.renewal(x, y, z) - edge, k = this.options.lanes ? 0.018 : this.options.belt ? 0.13 : 0.17; if (Math.abs(off) > 2 * k) return off > 0 ? 1 : 0;
    // and the line between them is frayed at every size
    const { nA, nB } = this;
    return smooth(-0.012, 0.012, off + k * (nA.noise(x * 13, y * 13, z * 13) + 0.6 * nB.noise(x * 31, y * 31, z * 31) + 0.35 * nA.noise(x * 74, y * 74, z * 74) + 0.2 * nB.noise(x * 170, y * 170, z * 170)));
  }

  // How early the shell gave way: first along the joints between blocks, or in
  // the middle of wandering provinces.
  renewal(x, y, z) {
    if (this.options.belt > 0) return Math.abs(y + 0.16 * this.nB.noise(x * 1.7 + 9, y * 1.7, z * 1.7) + 0.06) + 0.05 * this.nB.noise(x * 6, y * 6 + 4, z * 6) + 0.25 * smooth(1.35, 1.0, this.options.basin ? this.shoreAt(x, y, z) : 9) + 0.35 * smooth(0.35, 0.8, this.nA.noise(x * 1.3 + 4, y * 1.3, z * 1.3)) + 0.04 * this.nA.noise(x * 15, y * 15 + 4, z * 15);
    if (this.options.stripes > 0) return x * this.vent.x + y * this.vent.y + z * this.vent.z - 0.25 * (this.nB.noise(x * 1.7 + 9, y * 1.7, z * 1.7) + 0.3 * this.nB.noise(x * 5, y * 5 + 4, z * 5)) + 0.55 * smooth(0.25, 0.7, this.nA.noise(x * 1.5, y * 0.5 + 5, z * 1.5));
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
    const m = hash3(h2, h3, 71), kind = unit(h2), long = cell ? cell * (thin ? 0.46 + 0.2 * unit(h2, 10) : 0.40 + 0.25 * unit(h2, 10)) : 0.22 + 0.85 * unit(h2, 10) ** 1.6, r = unit(m, 0);
    this.lie(a, w, p, unit(h2, 20), thin ? 0.4 * o.order : o.order);
    let half, cuts, high;
    if (thin && (cell || kind < 0.94)) { // a pair of crests
      half = cell ? Math.min(long * (0.005 + 0.016 * r * r), (500 + 700 * r) / R) : (1300 + 4200 * r * r) / R; cuts = unit(m, 6) < o.cracks ? 0 : 1; high = 0.2 * half * R;
    } else if (thin || kind < 0.25) { // a band, pulled open and filled
      half = cell ? long * (0.03 + 0.07 * r * r) : (3500 + 4500 * r) / R; cuts = 5 + Math.floor(5 * unit(m, 10)); high = 0.02 * half * R;
    } else { // grooves side by side
      half = long * (0.10 + 0.24 * r); cuts = Math.max(7 + Math.floor(8 * unit(m, 10)), Math.round(half * R / (900 + 900 * unit(m, 3)))); high = 0.24 * half / cuts * R;
    }
    // small ones do not last: those there are came late
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + LONG] = long; a[w + HALF] = half; a[w + BEND] = (unit(m, 20) - 0.5) * (cell ? 0.55 / long : 1.7); a[w + KEY] = m >>> 1;
    a[w + AGE] = 0.02 + (cell ? 0.98 * clamp((cell * R / 150000) ** 0.3, 0.12, 1) : 0.35) * unit(h3); a[w + CUTS] = cuts; a[w + HIGH] = this.tall * (1 - Math.exp(-high / this.tall));
    a[w + CELL] = cell; a[w + STAIN] = o.stain * (cuts < 2 ? 0.12 + 0.72 * unit(m, 13) ** 2 : thin || kind < 0.25 ? 0.42 : unit(m, 12) < 0.3 ? 0.55 - 0.4 * o.dusk : 0.12) * (1 - 0.65 * a[w + AGE]) * smooth(25, 600, half * R);
    a[w + REACHED] = cuts > 1 ? 1.35 : cell ? 3.4 : 4 + 4 * unit(m, 14) ** 2; a[w + RANK] = this.pile.rankOf(half); a[w + SWAY] = a[w + CUSP] = 0;
    // A few of the great ones are plain to see and most are faint. None runs straight: the shell gave way
    // where it was weakest, and some opened a little with every tide, in a chain of arcs
    if (!cell) {
      const e = hash3(m, 29, 5); a[w + STAIN] = o.stain * (0.30 + 0.70 * unit(e, 0) ** 1.4) * (cuts < 2 ? 1 : 0.5);
      a[w + SWAY] = long * (0.012 + 0.030 * unit(e, 10)); if (cuts < 2 && unit(e, 20) < 0.22) { a[w + CUSP] = 0.045 + 0.060 * unit(m, 24); a[w + STAIN] *= 0.6; }
    }
    a[w + EDGE] = half * (a[w + REACHED] + 1.2) + 1.35 * a[w + SWAY] + 0.17 * a[w + CUSP];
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
    const R = this.R, half = a[w + HALF], cuts = a[w + CUTS], see = Q[SEE], seen = Q[SHARE] * admit((a[w + CELL] ? 0.8 : 2.2) / half, see), reach = half * a[w + REACHED], far = !a[w + CELL] && cuts < 2 ? Math.min(1, reach * see / 1.3) : 1,
      dyed = colour && cuts < 2 ? Q[SHARE] * (a[w + CELL] ? admit(2.4 / reach, see) : far) : seen;
    if (!seen && !dyed) return;
    const u = Q[U], s = u / a[w + LONG]; let v = Q[V], broad = 1, told = 1; if (!a[w + CELL]) {
      const k = a[w + KEY], c = a[w + CUSP], sway = a[w + SWAY], wide = colour ? Infinity : 4.8 * half + 0.17 * c;
      if (Math.abs(v) > wide + 1.35 * sway) return; v += sway * 0.9 * grain(s * 1.6, 11.5, k);      // (most that is asked about lies clear of it)
      if (Math.abs(v) > wide + 0.45 * sway) return; v += sway * (0.34 * grain(s * 4.7, 12.5, k) + 0.12 * grain(s * 13, 13.5, k));
      if (c > 0) { const t = u / c + 1.1 * grain(u / c * 0.31, 14.5, k), f = t - Math.floor(t); v += c * (f * (1 - f) * (1 + 0.8 * grain(Math.floor(t) * 0.37, 19.5, k)) - 0.167) * (0.24 + 0.30 * unit(k, 4)); }
      if (!colour && Math.abs(v) > 4.8 * half) return;
      broad = 1 + 0.55 * grain(s * 7.3, 15.5, k) + 0.3 * grain(s * 23, 16.5, k);
      if (colour) told = this.veil * mix(0.30, 1, smooth(-0.70, 0.10, grain(s * 3.7, 17.5, k) + 0.5 * grain(s * 11, 18.5, k)));
    }
    if (!colour && cuts < 2 && Math.abs(v) > (a[w + CELL] ? 3.2 : 4.8) * half) return;    // beyond its sag there is only its stain
    const key = a[w + KEY], run = u / half; v += half * (cuts < 2 ? 0.9 * grain(run * 0.11, 0.5, key) + 0.25 * grain(run * 0.45, 2.5, key) : 0.3 * grain(run * 0.35, 0.5, key));
    const q = v / (half * (a[w + CELL] ? cuts < 2 ? 0.35 + 0.65 * (1 - s * s * s * s) : 0.12 + 0.88 * (1 - Math.abs(s) ** 2.4) : (0.1 + 0.9 * (1 - s * s)) * broad));
    let b = Math.abs(q); if (b * far >= a[w + REACHED] + (cuts < 2 ? 0 : 0.5) || (!colour && cuts < 2 && b >= 1.9)) return;
    // the sides of a band are ragged where older cracks turned it
    const torn = cuts < 2 ? 0 : smooth(0.45, 0.75, b); if (torn > 0) {
      b += torn * 0.62 * grain(run * 0.47, q * 0.5, key + 7); if (!colour && b >= 1.55) return;
      b += torn * 0.34 * grain(run * 1.7, q * 0.9, key + 8); if (!colour && b >= 1.21) return;
      b += torn * 0.18 * admit(9 / half, see) * grain(run * 6.1, q * 2.7, key + 9); if (b >= a[w + REACHED]) return;
    }
    const end = 1 - smooth(a[w + CELL] ? 0.72 : 0.5, 1, Math.abs(s)); let high, cut, tint = 0, glass = 0;
    if (cuts < 2) {
      // its sides have slid: how far that has moved the crest
      const crest = cuts ? 0.4 : 0.5, last = cuts ? 1 : 1.2, inner = key + (q < 0 ? 11 : 31), outer = key + (q < 0 ? 21 : 41), slid = b < last ? admit(12 / half, see) : 0; let moved = crest;
      if (slid > 0) { moved = clamp(crest + slid * (crest * bitten(run / crest, inner, see * half * crest) - (cuts ? (last - crest) * bitten(run / (last - crest), outer, see * half * (last - crest)) : 0)), 0.22, 0.8); b = b < moved ? b * crest / moved : last - (last - b) * (last - crest) / (last - moved); }
      const tall = 0.72 + 0.5 * grain(run * 0.21, 4.5, key), fine = admit(5 / half, see);
      if (cuts) high = b >= 1 ? 0 : b < 0.4 ? mix(0.3, 1, smooth(0, 0.4, b)) : Math.pow((1 - b) / 0.6, 1.2);
      else high = b < 0.5 ? 0.25 - 1.25 * Math.pow(1 - b / 0.5, 0.75) : b < 1.2 ? 0.25 * (1 - smooth(0.5, 1.2, b)) : 0;
      high *= tall;
      if (fine > 0 && b < 1) {
        high += fine * 0.11 * (1 - b) * grain(run * 2.1, q * 1.6, key + 1);
        if (slid > 0) {
          const within = b < crest, long = within ? crest : last - crest, rise = within ? (cuts ? 0.7 : 1.25) : cuts ? 1 : 0; if (rise) flank(run / long, within ? b / crest : (last - b) / long, within ? inner : outer, see * half * long); else F.rise = 0;
          high += slid * F.rise * Math.min(long * half * R / a[w + HIGH], 1.6 * rise);
        }
      }
      if (b > 0.9 && b < 1.9) high -= 0.10 * smooth(0.9, 1.25, b) * (1 - smooth(1.25, 1.9, b)); // the shell sags beside the load
      cut = 1 - smooth(0.9, 1.3, b);
      if (colour) {
        tint = a[w + STAIN] * (1 - smooth(a[w + CELL] ? 0.7 : 0, a[w + REACHED], b * far)) ** (a[w + CELL] ? 1.5 : 1.15) * mix(0.95, 0.3 + 0.7 * smooth(0.35, 1.1, b), admit(2.6 / half, see)) *
          clamp(0.8 + (a[w + CELL] ? 0.9 : 0.5) * grain(run * (a[w + CELL] ? 0.05 : 0.012), 8.5, key + 2), a[w + CELL] ? 0.15 : 0.55, 1);
        // (that of a lesser one runs dry long before its ridge does: cut off with it, it is the dab of a brush)
        if (a[w + CELL] && tint > 0.004) tint *= 1 - smooth(0.10, 0.92, Math.abs(s) * (1 + 0.45 * Math.min(b * far / a[w + REACHED], 1)) + 0.24 * grain(s * 4.3, 21.5, key) + 0.10 * grain(s * 13, q, key + 22));
        glass = 0.8 * (1 - smooth(0.05, 0.3, b));
      }
    } else {
      cut = 1 - smooth(a[w + CELL] ? 0.8 : 0.93, 1.02, b); high = 0; const fine = admit(cuts / (1.7 * half), see);
      // (what a lesser one crosses goes under by degrees: cut off square, the rest of it would be a row of boxes)
      // (side by side to their ends: drawn together there they would stand like the ribs of a fan)
      if (fine > 0 && b < 1.02) high = fine * cut * (a[w + CELL] ? (this.grooves(v / half, run, cuts, key, admit(2.4 * cuts / half, see)) + 0.3) * (1 - smooth(0.45, 1, b)) - 0.3 : this.grooves(q, run, cuts, key));
      if (colour) { tint = a[w + STAIN] * (1 - smooth(0.10, 1.35, b)) * (0.25 + 0.75 * smooth(-0.45, 0.45, grain(run * 0.19, q * 0.6, key + 11))); glass = 0.25 * (1 - smooth(0.30, 1.02, b)) * (1 - a[w + AGE]) * (0.3 + 0.7 * smooth(-0.4, 0.4, grain(run * 0.23, q * 0.7, key + 10))); }
    }
    if (!a[w + CELL] && tint > 0) { const t = tint * end * dyed * told; this.line = Math.max(this.line, t) + 0.35 * Math.min(this.line, t); tint = 0; }   // the great ones show through whatever crosses them
    this.put(a[w + RANK], a[w + AGE], cut * end * seen, high * a[w + HIGH] * end * seen, tint * end * dyed, glass * end * seen);
  }

  // Crests of uneven height and spacing with narrow valleys between them.
  grooves(q, run, cuts, key, close = 0) {
    // (what turns them aside comes in more than one size, and not everywhere: else each would be scalloped like the next)
    let rough = 0; if (close > 0) { const some = smooth(-0.35, 0.45, grain(q * cuts * 0.17, run * cuts * 0.09, key + 8)); rough = close * (0.75 * grain(q * cuts * 0.45, run * cuts * 0.23, key + 6) + some * (0.62 * grain(q * cuts * 1.1, run * cuts * 0.62, key + 7) + 0.34 * grain(q * cuts * 2.9, run * cuts * 1.7, key + 9))); }
    const p = (q * 0.5 + 0.5) * cuts + 0.9 * grain(q * cuts * 0.21, run * 0.4, key + 3) + 0.2 * grain(q * cuts * 0.6, run * 1.6, key + 4) + 0.22 * rough, i = Math.floor(p), t = p - i, h = hash3(i, key, 3), peak = 0.32 + 0.36 * unit(h, 10), c = t < peak ? t / peak : (1 - t) / (1 - peak), high = unit(h);
    // some stand far over the rest, some hardly show, and none is as high all along
    return c * Math.sqrt(c) * (0.18 + 1.05 * high * high) * clamp(0.85 + 0.9 * grain(run * 0.62, i * 7.31 + 0.5, key + 5) + 0.35 * rough, 0.05, 1.7) - 0.3;
  }

  // Shell that broke, drifted and froze in again: plates that keep their old
  // face, tilted, in a low matrix of rubble.
  founder(a, w, colour) {
    const x = Q[PX], y = Q[PY], z = Q[PZ], see = Q[SEE], dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], radius = a[w + LONG], d2 = dx * dx + dy * dy + dz * dz;
    if (d2 >= radius * radius) return;
    const size = a[w + HALF], key = a[w + KEY], seen = admit(1 / size, see); if (!seen && !colour) return;
    const u = (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]) / size, v = (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]) / size;
    let rim = Math.sqrt(d2) / radius + 0.30 * grain(u * 0.3, v * 0.3, key) + 0.10 * grain(u * 1.1, v * 1.1, key + 1);
    // (its shore is frayed down to a few hundred metres: seen aslant, a smooth one would be a ruled line)
    if (Math.abs(rim - 0.7) < 0.03 + 0.6 * size / radius) rim += size / radius * (0.75 * admit(8 / size, see) * grain(u * 2.3, v * 2.3, key + 14) * (0.5 + grain(u * 0.7, v * 0.7, key + 17)) + 0.24 * admit(22 / size, see) * grain(u * 9, v * 9, key + 15) + 0.12 * admit(33 / size, see) * grain(u * 33, v * 33, key + 16));
    const on = 1 - smooth(0.68, 0.72, rim); if (on <= 0) return;
    // darkest at its heart: as dark to its very shore, that shore would be a line across the land
    const dye = colour ? a[w + STAIN] * (0.35 + 0.65 * unit(key, 12)) * (1.1 - 1.04 * smooth(0.08, 0.72, rim + 0.30 * grain(u * 0.8, v * 0.8, key + 18))) * on : 0;
    if (!seen) { this.put(a[w + RANK], a[w + AGE], 0, 0, 0.46 * dye, 0); return; }
    const i0 = Math.floor(u), j0 = Math.floor(v); let first = 1e9, second = 1e9, id = 0, cu = 0, cv = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i, j, key), pu = i + 0.1 + 0.8 * unit(n), pv = j + 0.1 + 0.8 * unit(n, 10), d = (u - pu) * (u - pu) + (v - pv) * (v - pv);
      if (d < first) { second = first; first = d; id = n; cu = pu; cv = pv; } else if (d < second) second = d;
    }
    const n = hash3(id, key, 5), away = Math.sqrt(cu * cu + cv * cv) * size / radius, stands = unit(n) < a[w + CUTS] * (0.35 + 1.1 * away);
    const plate = stands ? smooth(0.10, 0.20, Math.sqrt(second) - Math.sqrt(first)) : 0, fine = admit(5 / size, see);
    let lump = grain(u * 2.3, v * 2.3, key + 7); if (fine > 0) lump += fine * (0.6 * grain(u * 5.7, v * 5.7, key + 8) + 0.35 * grain(u * 13, v * 13, key + 9));
    // between the great plates lie the lesser, and between those the least
    if (plate < 1) for (let k = 0, f = 7, tall = 0.62; k < 2; k++, f *= 4.3, tall *= 0.32) { const on = admit(3 * f / size, see); if (!on) break; lump += on * tall * this.slabAt(u * f + 0.6 * lump, v * f, key + 20 + k); }
    const lift = (unit(n, 10) * 0.9 - 0.15) + 0.5 * ((u - cu) * (unit(n, 20) - 0.5) + (v - cv) * (unit(n, 4) - 0.5));
    const tint = colour ? dye * mix(0.46, 0.75 * (1 - plate) * clamp(0.78 - 0.42 * lump, 0.35, 1.2) + 0.1, admit(3 / size, see)) : 0;    // plates a dot across would only speckle it
    this.put(a[w + RANK], a[w + AGE], on * (1 - plate) * seen, on * seen * a[w + HIGH] * (plate * lift + (1 - plate) * (0.42 * lump - 0.4)), tint,
      0.3 * on * plate * (1 - plate) * 4 * seen);
  }

  // How high a broken slab stands here: each lies tilted, one end up and the other gone under, and is chipped along its edge
  slabAt(u, v, key) {
    u += 0.20 * grain(u * 1.9, v * 1.9, key + 41) + 0.07 * grain(u * 6.1, v * 6.1, key + 42); v += 0.20 * grain(u * 1.9, v * 1.9, key + 43) + 0.07 * grain(u * 6.1, v * 6.1, key + 44);
    const i0 = Math.floor(u), j0 = Math.floor(v); let first = 1e9, second = 1e9, id = 0, cu = 0, cv = 0;
    for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
      const n = hash3(i, j, key), pu = i + 0.1 + 0.8 * unit(n), pv = j + 0.1 + 0.8 * unit(n, 10), d = (u - pu) * (u - pu) + (v - pv) * (v - pv);
      if (d < first) { second = first; first = d; id = n; cu = pu; cv = pv; } else if (d < second) second = d;
    }
    const n = hash3(id, key, 5); if (unit(n) > 0.45) return 0;
    const turn = 6.2832 * unit(n, 20), up = 0.5 * unit(n, 10) - 0.15 + 1.5 * ((u - cu) * Math.cos(turn) + (v - cv) * Math.sin(turn)); if (up <= 0) return 0;
    return smooth(0.03, 0.14, Math.sqrt(second) - Math.sqrt(first)) * up;
  }

  // Drifts as long as a street and higher than a man, all lying with the wind. (They are laid out on
  // the faces of the cube, as the shader lays the small ones, and end short of where two of those meet.)
  driftAt(at, see) {
    const m = Math.min(at.s, at.t, 1 - at.s, 1 - at.t), near = smooth(0.0002, 0.004, m); if (!near) return 0; const k = Math.PI / 2 * this.R / 5.83, s = at.s * k, t = at.t * k; let h = 0;
    // 5 along and 3 over
    const u = (5 * s + 3 * t), v = (5 * t - 3 * s);
    // in fields, with ground between them that the wind has swept
    const field = 0.10 + 1.15 * smooth(-0.30, 0.55, grain(u / 2600, v / 1500, 41) + 0.6 * grain(u / 700, v / 420, 43));     for (let i = 0, wide = 88, tall = 1; i < 3; i++, wide *= 0.36, tall *= 0.42) { const on = admit(this.R / wide, see); if (!on) break; const sway = grain(u / (wide * 9), v / (wide * 7), 11 + i), r = 1 - 2.1 * Math.abs(grain(u / (wide * 6), v / wide + 1.1 * sway, 23 + i)); h += on * tall * Math.max(0, r) ** 1.5 * (0.6 + 0.8 * sway); }
    return near * field * h * this.options.drifts;
  }

  put(rank, when, cut, high, tint, glass) { const m = this.pile.put(rank, when, cut, high); this.tint[m] = tint; this.glass[m] = glass; }

  // One summit of the ranges that stand in the ice. They follow lines across
  // the country, each drawn out along its own, and drop away to either side.
  summit(a, w, p, h, h2, h3, cell) {
    const o = this.options, f = this.R / 52000, g = _g, n = this.nB.noiseD(p.x * f, p.y * f + 8, p.z * f, g), i = w + ALONG,
      k = 1 / Math.sqrt(g.x * g.x + g.y * g.y + g.z * g.z + 1e-12);
    const lift = this.liftAt(p.x, p.y, p.z),
      foot = (0.42 + 0.16 * unit(h2, 10)) * (1 - SPUR) * DRAWN * this.R,
      tall = Math.min(o.peaks * (lift * (0.5 + 0.5 * unit(h2)) * (1.15 - 2.1 * Math.abs(n) * (1 - 0.6 * lift * lift)) - 0.12), (REACH * cell - 1000 / this.R) * foot - DEEP);
    let vx = g.x * k, vy = g.y * k, vz = g.z * k; const d = vx * p.x + vy * p.y + vz * p.z; vx -= d * p.x; vy -= d * p.y; vz -= d * p.z;
    const q = 1 / Math.sqrt(vx * vx + vy * vy + vz * vz + 1e-12); vx *= q; vy *= q; vz *= q;
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[i] = vy * p.z - vz * p.y; a[i + 1] = vz * p.x - vx * p.z; a[i + 2] = vx * p.y - vy * p.x; a[i + 3] = vx; a[i + 4] = vy; a[i + 5] = vz;
    a[w + TOP] = tall; a[w + FALL] = foot / ((1 - SPUR) * DRAWN * this.R); a[w + MARK] = h3 >>> 1; return tall > -DEEP ? (tall + DEEP) / foot + 1000 / this.R : 0;
  }

  // A range as the ice and the falling stones have left it: metres over the ice round it. Leaves in `bare`
  // how much of it is too steep to hold snow, and in `foot` how far into the mountains the place lies.
  massifAt(x, y, z, see) {
    const G = this.ranges, R = this.R; this.bare = 0; this.foot = 0; if (!G.find(x, y, z, this.at, see)) return -UNDER;
    const S = this.spurs, rise = G.rise, { nA, nB } = this, tall = smooth(-UNDER, 1700, rise), f = R / 21000, g = R / 5200, much = tall * (0.75 + 0.5 * nB.noise(x * f, y * f + 21, z * f)) * (1 - 0.55 * G.seam), k = 0.34;
    this.foot = smooth(-UNDER, 900, rise); let h = rise - 0.25 * G.seam * Math.max(0, rise) + S.carve(x, y, z, this.at, G.gx, G.gy, G.gz, G.ax, G.ay, G.az, k * G.ux, k * G.uy, k * G.uz, see, much);
    const slope = Math.sqrt(S.gx * S.gx + S.gy * S.gy + S.gz * S.gz), blur = Math.sqrt(S.rough) * much; let steep = slope + 0.10 * S.crest + 0.10 * nA.noise(x * g, y * g + 7, z * g) * admit(g, see) + 0.55 * blur;
    const f2 = R / 420, rough = admit(f2, see) * smooth(0.28, 0.62, slope) * smooth(-UNDER, 0, h);
    if (rough > 0) { // broken rock on the steep: ribs with lesser ones on their flanks, and beds that stand as cliffs with a ledge above each
      const n0 = nA.noise(x * f2, y * f2, z * f2), r0 = 1 - 2.3 * Math.abs(n0), a = 0.35 * n0; let s = 26 * r0, part = 0.55 + 0.45 * r0;
      for (let k = 1, q = f2 * 2.7, m = 11; k < 5; k++, q *= 2.7, m *= 0.32) { const on = admit(q, see); if (!on) break; const n = (k & 1 ? nB : nA).noise(x * q + a, y * q + k, z * q - a), r = k & 1 ? 0.95 - 2.2 * Math.sqrt(n * n + 0.004) : 1.5 * n; s += on * m * part * r; part = clamp(0.5 * part + 0.5 * (0.5 + 0.5 * r) + 0.1, 0.25, 1); }
      const beds = admit(R / 45, see); let ledge = 0;
      if (beds > 0) { const { lead } = this, t = (h + s + 0.13 * R * (x * lead.y - y * lead.x + 0.4 * z) + 45 * n0) / 74, i = Math.floor(t), u = t - i, hard = unit(hash3(i, 5, this.salt)); s += beds * 74 * (0.10 + 0.85 * hard * hard) * (smooth(0.34, 0.66, u) - u) * part; ledge = beds * (0.15 + 0.85 * hard * hard) * (0.30 - 0.60 * smooth(0.15, 0.25, Math.abs(u - 0.5))); }
      h += rough * s; steep += rough * (0.10 * r0 + 0.45 * ledge);
    }
    this.bare = smooth(0.30 - 0.35 * blur, 0.54 + 0.35 * blur, steep) * smooth(-UNDER, -100, h); return h;
  }

  // Share of the ground that ranges hold, for views that cannot tell their summits apart.
  rangeAt(x, y, z) {
    const f = this.R / 52000, lift = this.lift; if (lift <= 0) return 0;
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
      if (rough > 0) {
        // Broken rock: sharp ribs with lesser ones on their flanks, and beds of it that stand as
        // cliffs with a ledge above each.
        const up = rough * smooth(40 - DEEP, 300 - DEEP, best), n0 = nA.noise(x * f, y * f, z * f), r0 = 1 - 2.3 * Math.abs(n0), a = 0.35 * n0; let s = 32 * r0, part = 0.55 + 0.45 * r0;
        for (let k = 1, g = f * 2.7, m = 13; k < 5; k++, g *= 2.7, m *= 0.32) { const on = admit(g, see); if (!on) break; const n = (k & 1 ? nB : nA).noise(x * g + a, y * g + k, z * g - a), r = k & 1 ? 0.95 - 2.2 * Math.sqrt(n * n + 0.004) : 1.5 * n; s += on * m * part * r; part = clamp(0.5 * part + 0.5 * (0.5 + 0.5 * r) + 0.1, 0.25, 1); }
        const beds = admit(R / 45, see); let ledge = 0;
        if (beds > 0) { const { lead } = this, t = (best + s + 0.13 * R * (x * lead.y - y * lead.x + 0.4 * z) + 45 * n0) / 74, i = Math.floor(t), u = t - i, hard = unit(hash3(i, 5, this.salt)); s += beds * 74 * (0.10 + 0.85 * hard * hard) * (smooth(0.34, 0.66, u) - u) * part; ledge = beds * (0.15 + 0.85 * hard * hard) * (0.30 - 0.60 * smooth(0.15, 0.25, Math.abs(u - 0.5))); }
        best += up * s; bare += up * (0.22 * r0 + ledge);
      }
      this.bare = smooth(0.0, 0.5, bare + 0.35 * nB.noise(x * f * 0.6, y * f * 0.6, z * f * 0.6));    // ribs stand clear, gullies and ledges hold snow
    }
    return mix(-DEEP, best, lod);
  }

  // Level ice that turns over slowly in cells some tens of kilometres wide.
  slab(x, y, z, see) {
    const f = this.R / 33000, lod = admit(f * 6, see); this.seam = 0; if (!lod) return 0;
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
    // (dust gathers along the creases, and in fields of pits where the ice has gone off into the air)
    const gap = 1 / Math.sqrt(near), g = this.R / 420, pit = admit(g, see), field = pit > 0 ? pit * smooth(-0.35, 0.35, this.nA.noise(bx * 0.7, by * 0.7, bz * 0.7)) * smooth(0.04, 0.2, gap) : 0, hole = field > 0 ? field * smooth(0.0, 0.6, this.nB.noise(x * g, y * g + 0.4 * this.nA.noise(x * g * 0.6, y * g * 0.6, z * g * 0.6), z * g)) : 0;
    this.seam = lod * Math.max(0.8 * (1 - smooth(0, 0.09, gap)), 0.30 * hole);
    return lod * (45 * smooth(0, 0.5, gap) - 95 * (1 - smooth(0, 0.07, gap)) - 24 * hole);
  }

  // Height in metres; `see` is the finest angular frequency wanted.
  sample(x, y, z, see = 1e12, out = null) {
    const o = this.options, at = locate(x, y, z, this.at), near = this.near, pile = this.pile, top = pile.top, young = this.youngAt(x, y, z); pile.count = 0; top.fill(0);
    Q[PX] = x; Q[PY] = y; Q[PZ] = z; Q[SEE] = see;
    this.line = 0;
    if (young > 0) { Q[SHARE] = young; near.find(at); if (out && near.count > 0) this.veil = mix(0.40, 1, smooth(-0.55, 0.05, this.nB.noise(x * 2.3 + 8, y * 2.3, z * 2.3) + 0.4 * this.nA.noise(x * 7.1, y * 7.1 + 3, z * 7.1))); for (let i = 0; i < near.count; i++) this.gather(this.arcs, near.list[near.from + i] * STRIDE, 1, out); }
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
    let stain = 0, blue = 0, wide = 0;                                // a stain is buried by what is wider, and shows through the rest
    for (let i = 0; i < pile.count; i++) {
      const e = pile.order[i]; pile.lay(e);
      if (out) { stain *= 1 - (pile.rank[e] > wide ? 0.05 : pile.rank[e] === wide ? 0.25 : 0.55) * pile.cut[e]; if (this.tint[e] > stain) { stain = this.tint[e]; wide = pile.rank[e]; } blue = blue * (1 - pile.cut[e]) + this.glass[e]; }
    }
    if (out && o.dusk > 0 && young > 0) {
      // where the shell is thin it has been let through in spots, thick on one face of the world and few on the other
      const { nA, nB, lead } = this, f = 0.55 * (x * lead.x + y * lead.y + z * lead.z) + 0.5 * nA.noise(x * 1.7 + 3, y * 1.7, z * 1.7) + 0.22 * nB.noise(x * 6, y * 6, z * 6), g = 0.34 * nA.noise(x * 13, y * 13, z * 13) + 0.30 * nB.noise(x * 29, y * 29, z * 29) + 0.24 * admit(64, see) * nA.noise(x * 64, y * 64, z * 64) + 0.18 * admit(140, see) * nB.noise(x * 140, y * 140, z * 140) + 0.12 * admit(310, see) * nA.noise(x * 310, y * 310, z * 310);
      stain = Math.max(stain, o.dusk * young * (0.30 * smooth(-0.35, 0.75, f + 0.4 * g) + 0.62 * smooth(0.05, 1.05, f + 0.75 * g)));
    }
    stain = Math.max(Math.min(this.line, 1), stain * (1 - 0.5 * this.line));
    const frost = this.R / 150, fine = admit(frost, see);
    if (fine > 0) top[top.length - 1] += fine *
      (1.8 * this.nA.noise(x * frost, y * frost, z * frost) + (o.drifts > 0 ? 0.3 : 0.8) * admit(frost * 4, see) * this.nB.noise(x * frost * 4, y * frost * 4, z * frost * 4));
    if (o.drifts > 0 && see > R0(this.R, 90)) top[top.length - 1] += this.driftAt(at, see);
    const crags = this.ranges ? this.massifAt(x, y, z, see) : 0, crown = this.ranges ? this.ranges.rise : 0, lift = this.lift = this.ranges ? this.foot : o.peaks > 0 ? this.liftAt(x, y, z) : 0, split = o.rifts > 0 ? this.riftAt(x, y, z, see) : 0, cap = this.capAt(x, y, z, see), crack = o.stripes > 0 ? this.stripeAt(x, y, z, see) : 0;
    const broad = this.swellAt(x, y, z) + (this.ranges ? 380 : 750) * lift * Math.sqrt(lift) + cap; let h = broad, white = 1, dug = 0;
    if (this.scars) {
      const mark = this.mark; if (out) for (let k = 0; k < top.length; k++) dug -= top[k];
      const struck = this.scars.sample(x, y, z, see, mark, (1 - o.since) * young); h += struck; dug += struck; white = mark.albedo; stain *= 1 - mark.fresh;
      blue = blue * (1 - mark.fresh) + 0.35 * mark.rock;
    } else for (let k = 0; k < top.length; k++) h += top[k];
    // soft ice finds its level in the lowest country, not in every hole
    const low = smooth(-0.1, 0.9, -broad / this.swellHeight) * (1 - lift); let rock = 0, wet = 0; h += crack;
    if (o.plains > 0) {
      let over = this.level - broad - 0.25 * (h - broad);             // its shore is as ragged as the land it laps at
      if (Math.abs(over) < 220) over += 70 * this.nB.noise(x * 19, y * 19, z * 19) + 38 * admit(58, see) * this.nA.noise(x * 58, y * 58, z * 58) + 20 * admit(190, see) * this.nB.noise(x * 190, y * 190, z * 190) + 9 * admit(620, see) * this.nA.noise(x * 620, y * 620, z * 620);
      wet = smooth(-25, 25, over); if (wet > 0) h = mix(h, this.level - 60 + this.slab(x, y, z, see) + top[top.length - 1], wet);
    }
    if (o.peaks > 0) {
      let r = broad + (this.ranges ? crags : this.rockAt(x, y, z, see)); if (this.tongues) { Q[PX] = x; Q[PY] = y; Q[PZ] = z; this.tongues.find(at); const up = this.tongueAt(see); if (up > 0 || this.trough > 0) { h += up; if (this.ranges) { const bed = 0.45 * smooth(-200, 700, crown) * Math.max(0, crown); h += bed * this.lies; r = mix(r, Math.min(r, broad + bed - 60), this.trough); } else r = mix(r, Math.min(r, h - 60), this.trough); } } else { this.trough = this.debris = this.river = 0; }
      const told = admit(this.R / 7000, see), apart = admit(this.R / 2600, see); rock = smooth(-4, 25, r - h) * this.bare; h = upper(h, r, 30);
      // summits a dot across would only speckle the ice: from afar whole ranges are dark
      if (apart < 1 && !this.ranges) { const share = this.rangeAt(x, y, z); rock = mix(0.7 * share, rock, apart); h += 0.55 * o.peaks * share * (1 - told); }
    }
    h -= split;
    if (out) {
      const old = o.dirt * (1 - young) * (1 - wet); out.old = 0; out.level = wet;
      // no two places are quite as bright, at any size, and the dust of ages lies thick and thin
      let mottle = 0; for (let f = 6, a = 0.085; f < 400 && see > f; f *= 2.7, a *= 0.8) mottle += a * admit(f, see) * this.nB.noise(x * f + 3, y * f, z * f);
      if (young < 1) {
        let thick = 0.62 + 0.3 * this.block + o.laid; for (let f = 8, a = 0.3; f < 2000 && see > f; f *= 3.1, a *= 0.78) thick += a * admit(f, see) * this.nA.noise(x * f, y * f + 5, z * f);
        out.old = (1 - young) * (1 - wet) * clamp(thick, 0.1, 1);
        if (o.sided > 0) { const { lead } = this, face = smooth(-0.22, 0.22, x * lead.x + y * lead.y + z * lead.z + 0.30 * this.nB.noise(x * 2.3, y * 2.3 + 1, z * 2.3) + 0.12 * this.nA.noise(x * 9, y * 9, z * 9) + 0.07 * this.nB.noise(x * 37, y * 37, z * 37)); out.old *= mix(1 - o.sided, 1, face); }
      }
      out.shade = mix(1.04 - 0.16 * low, 1.1, wet) * (1 + mottle);
      out.fresh = (white - 1) / (BRIGHT - 1) * (1 - wet);
      out.albedo = mix((1 - old) * white * (1.04 - 0.16 * low), 1.12, wet); out.stain = clamp(stain * (1 - wet) + 0.35 * old + (wet > 0 ? 0.4 * wet * this.seam : 0));
      out.blue = clamp((blue + 0.3 * low) * (1 - wet)); out.rock = rock;
      if (this.scars) {
        // Frost whitens the crest of a crater and dust comes to rest in it: of one colour, under a light from the right hand
        // the eye takes it for a blister. Between them the dust lies in tracts some miles across, whose mean stands for them from afar.
        // (only in the small: the great ones, seen from space, would be so many coins with a line round them)
        const f = this.R / 6500, told = admit(3 * f, see), close = admit(this.R / 2200, see), sunk = close * smooth(3, 26, -dug) * (1 - smooth(90, 320, -dug)), crest = close * smooth(2, 13, dug) * (1 - smooth(60, 240, dug));
        const tract = told > 0 ? mix(0.3, smooth(-0.42, 0.62, 0.52 * this.nB.noise(x * f * 0.27 + 4, y * f * 0.27, z * f * 0.27) + 0.30 * this.nA.noise(x * f, y * f + 9, z * f) + 0.32 * admit(11 * f, see) * this.nB.noise(x * f * 3.7, y * f * 3.7, z * f * 3.7) + 0.30 * admit(22 * f, see) * this.nA.noise(x * f * 11, y * f * 11, z * f * 11)), told) : 0.3;
        const thick = (1 - wet) * clamp(0.36 * tract + 0.36 * sunk - 0.3 * crest, 0, 0.6); out.old = Math.max(out.old * (1 - 0.35 * crest), thick) + 0.25 * thick * out.old; out.shade *= 1.05 - 0.17 * tract - 0.07 * sunk + 0.12 * crest * (1 - wet);
      }
      if (this.tongues) { out.rock = Math.max(rock, 0.85 * this.debris); out.blue = clamp(out.blue + 0.7 * this.river * (1 - this.debris)); }
      if (this.pale > 0) { out.stain = mix(out.stain, 0.42 * this.layer, this.pale); out.blue = mix(out.blue, 0.30 * this.layer, this.pale); out.old *= 1 - this.pale; out.shade = mix(out.shade, 1.12, this.pale); }
      if (split > 0) { out.blue = clamp(out.blue + 0.4 * this.cliff); out.stain = clamp(out.stain * (1 - 0.6 * this.cliff) + 0.35 * this.floor * o.stain); }
      if (this.hue > 0 && o.stripes > 0) { out.blue = Math.max(out.blue, this.hue); out.stain *= 1 - this.hue; }
      if (o.frost > 0) { const cold = o.frost * smooth(0.62, 0.86, Math.abs(y) + 0.12 * this.nA.noise(x * 4, y * 4, z * 4) + 0.05 * this.nB.noise(x * 21, y * 21, z * 21)); out.old *= 1 - 0.8 * cold; out.stain *= 1 - 0.6 * cold; out.shade *= 1 + 0.10 * cold; }
    }
    return h;
  }
}
