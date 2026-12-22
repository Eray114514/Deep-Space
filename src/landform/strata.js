// Layered ground pushed up from below and planed off again. Where the beds were
// domed, the cut lays them bare in rings: hard ones stand as ridges, steep
// toward the middle, soft ones are worn to valleys. The throats of old volcanoes
// and the cracks they fed outlast the beds, as towers and long broken walls.
import { hash3, locate } from './lattice.js';
import { Bed, REACH, turned } from './bed.js';
import { createCraters } from './craters.js';
import { grain } from './grain.js';
import { admit, around, clamp, mix, smooth, unit, upper } from './shape.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

const ALONG = 3, ACROSS = 6, WIDE = 9, HIGH = 10, KEY = 11, FAR = 12, STRIDE = 13;
const GROUPS = 32;                                // beds before the pattern of them comes round again
const TALUS = 0.62;                               // slope of loose rock

export function createStrata(options) { return new Strata(options); }

export class Strata {
  constructor({ seed, R, gravity = 0.2, ...options }) {
    const o = this.options = {
      thick: 900,          // metres of beds of one make
      dust: 0.36,          // share of the low country under a pale mantle
      ridges: 1,           // how far the hard ones stand out
      domes: 0.8,          // share of the places a dome could be that have one
      necks: 0.42,         // the same for the throats of volcanoes
      craters: 0.10,       // density of the few that wind and time have left
      canyons: 1,          // how deep the great canyons go, times 3.4 km
      dark: 0.42,          // share of the world under dark lava sand
      ...options,
    };
    this.R = R;
    const rng = makeRng(seed + ':strata:1'), salt = Math.floor(rng() * 0x7fffffff);
    this.nA = new TerrainSimplex(makeRng(seed + ':strata:A')); this.nB = new TerrainSimplex(makeRng(seed + ':strata:B'));
    this.beds = Array.from({ length: GROUPS }, (_, i) => {
      const kind = rng(), hard = rng() < 0.42 ? 0.55 + 0.45 * rng() : 0.12 * rng();
      return { hard, pale: (kind < 0.36 ? 0.4 : 0) + 0.3 * rng(), green: (kind > 0.8 ? 0.35 : 0) + 0.15 * rng(), light: mix(0.82, 1.18, rng()) * (hard > 0.5 ? 0.92 : 1) };
    });
    this.scars = createCraters({ seed: seed + ':strata', R, gravity, keen: o.keen ?? 1, density: o.craters, basins: 0, mare: 0, swell: 0, hills: 0, heroes: 2, rayed: 0.2, depth: 0.8, wear: 1.3, finest: 60 });
    const across = (metres) => Math.max(3, Math.round(Math.PI / 2 * R / metres));
    this.domes = [92000, 30000].map((size, k) => {
      const n = across(size);
      return new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: salt + 7907 * k, make: (a, w, p, h, h2, h3) => this.dome(a, w, p, h, h2, h3, Math.PI / 2 / n) });
    });
    const n = across(24000);
    this.throats = new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: salt + 31, make: (a, w, p, h, h2, h3) => this.neck(a, w, p, h, h2, h3, Math.PI / 2 / n) });
    const tears = makeRng(seed + ':strata:tears'); this.tears = Array.from({ length: 3 }, () => this.tear(tears));
    this.at = {}; this.mark = {}; this.up = 0; this.dip = 0; this.stone = 0; this.floor = 0; this.rise = 0;
  }

  put(a, w, p, turn, wide, high, key, far) {
    a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; turned(a, w + ALONG, p, turn);
    a[w + WIDE] = wide; a[w + HIGH] = high; a[w + KEY] = key; a[w + FAR] = far; return far;
  }

  dome(a, w, p, h, h2, h3, cell) {
    if (unit(h, 18) >= this.options.domes) return 0;
    const wide = cell * (0.26 + 0.36 * unit(h2)), high = wide * this.R * (0.09 + 0.11 * unit(h2, 10));
    return this.put(a, w, p, unit(h2, 20), wide, high, h3 >>> 1, Math.min(REACH * cell, 1.12 * wide));
  }

  neck(a, w, p, h, h2, h3, cell) {
    if (unit(h, 18) >= this.options.necks) return 0;
    const big = unit(h2) ** 2, wide = (150 + 460 * big) / this.R, high = 330 + 1150 * big * (0.7 + 0.5 * unit(h2, 10));
    return this.put(a, w, p, unit(h2, 20), wide, high, h3 >>> 1, Math.min(REACH * cell, wide + (2600 + 9000 * unit(h3, 10)) / this.R));
  }

  // How far the beds were lifted here, and how steeply they lie for it.
  uplift(x, y, z, see) {
    const f = 2.3, g = 6.1; let up = 1500 * this.nA.noise(x * f, y * f, z * f) + 620 * this.nB.noise(x * g, y * g + 3, z * g), dip = 1500 * f * 0.9 / this.R;
    for (const bed of this.domes) {
      bed.find(this.at);
      for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += STRIDE) {
        const dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], d2 = dx * dx + dy * dy + dz * dz, far = a[w + FAR]; if (d2 >= far * far) continue;
        const u = dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2], v = 1.22 * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]), d = Math.sqrt(u * u + v * v) + 1e-12;
        const t = d / a[w + WIDE] * (1 + 0.11 * grain(around(u / d, v / d) * 8, 0.5, a[w + KEY], 7)); if (t >= 1) continue;
        const e = 1 - t * t; up += a[w + HIGH] * e * e; dip += 4 * a[w + HIGH] * t * e / (a[w + WIDE] * this.R);
      }
    }
    this.up = up; this.dip = dip; return admit(3, see);
  }

  // One bed after another along `s`, counted in groups: how high it stands out
  // of the plain, 0 to 1. `sheer` is how much of a group its scarp takes up.
  stand(s, sheer) {
    const i = Math.floor(s), u = s - i, bed = this.beds[((i % GROUPS) + GROUPS) % GROUPS];
    return bed.hard * smooth(0, sheer, u) * (1 - smooth(sheer, 0.92, u));
  }

  colour(s, out) {
    const i = Math.floor(s), u = s - i, a = this.beds[((i % GROUPS) + GROUPS) % GROUPS], b = this.beds[(((i + 1) % GROUPS) + GROUPS) % GROUPS], t = smooth(0.86, 1, u);
    out.pale = mix(a.pale, b.pale, t); out.green = mix(a.green, b.green, t); out.light = mix(a.light, b.light, t);
  }

  // Towers and walls of old lava, above ground level. `stone` is how much of the place they are.
  lavas(x, y, z, see) {
    const bed = this.throats, R = this.R; let top = -1e3; this.stone = 0; bed.find(this.at);
    for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += STRIDE) {
      const dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], d2 = dx * dx + dy * dy + dz * dz, far = a[w + FAR]; if (d2 >= far * far) continue;
      const u = R * (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]), v = R * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]), d = Math.sqrt(u * u + v * v) + 1e-6;
      const wide = a[w + WIDE] * R, tall = a[w + HIGH], key = a[w + KEY], turn = around(u / d, v / d), seen = admit(R / (2.5 * wide), see); if (!seen) continue;
      if (d < wide + 2.2 * tall) {
        const ribs = admit(R / (0.35 * wide), see) * (0.10 * grain(turn * 16, d / wide, key, 15) + 0.05 * grain(turn * 64, 2 * d / wide, key + 1, 63)), t = d / wide * (1 + 0.16 * grain(turn * 5, 0.5, key + 2, 4) + ribs);
        const crown = tall * (0.86 + 0.16 * grain(u / wide * 2.1, v / wide * 2.1, key + 3)), tower = t < 1.5 ? crown * (1 - smooth(0.62, 1.12, t)) : 0;
        const skirt = 0.42 * tall - Math.max(0, d - 0.9 * wide) * TALUS * (0.86 + 0.2 * grain(turn * 24, d / 260, key + 4, 23)), h = upper(tower, skirt, 0.05 * tall) * seen;
        if (h > top) { top = h; this.stone = seen * Math.max(smooth(0.05, 0.3, (tower - skirt) / tall), 0.35 * smooth(0, 0.1, h / tall)); }
      }
      // the cracks that ran out from it
      const count = 3 + (key & 3), reach = far * R;
      for (let k = 0; k < count; k++) {
        const n = hash3(key, k, 91), angle = (k + 0.2 + 0.6 * unit(n)) / count * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle), run = u * c + v * s; if (run <= 0) continue;
        const long = reach * (0.45 + 0.5 * unit(n, 10)), off = Math.abs(v * c - u * s + 0.035 * reach * grain(run / reach * 4, 0.5, n >>> 1)), thick = 16 + 26 * unit(n, 20); if (run > long || off > 420) continue;
        const wall = (60 + 170 * unit(n, 5)) * smooth(1, 0.55, run / long) * smooth(-0.35, 0.05, grain(run / 900, 1.5, n >>> 2)) * (0.8 + 0.35 * grain(run / 130, 2.5, n >>> 3));
        const shown = admit(R / 90, see), h = Math.max(wall * (1 - smooth(thick, thick + 14, off)), 0.45 * wall - Math.max(0, off - thick) * TALUS) * shown;
        if (h > top) { top = h; this.stone = shown * Math.max(1 - smooth(thick + 4, thick + 20, off), 0.3) * smooth(4, 20, wall); }
      }
    }
    return top;
  }

  // The great rifts: where the crust was pulled apart it dropped along a few
  // troughs side by side, each widest in its middle and running out at both ends.
  tear(rng) {
    const z = rng() * 1.1 - 0.55, a = rng() * Math.PI * 2, r = Math.sqrt(1 - z * z), c = [r * Math.cos(a), z, r * Math.sin(a)], lean = (rng() - 0.5) * 0.9;
    const e = [-Math.sin(a), 0, Math.cos(a)], n = [c[1] * e[2] - c[2] * e[1], c[2] * e[0] - c[0] * e[2], c[0] * e[1] - c[1] * e[0]], along = e.map((v, i) => v * Math.cos(lean) + n[i] * Math.sin(lean)), over = n.map((v, i) => v * Math.cos(lean) - e[i] * Math.sin(lean));
    const long = 0.55 + 0.4 * rng(), count = 3 + Math.floor(rng() * 3);
    return { c, along, over, long, reach: Math.cos(Math.min(1.5, long + 0.25)), troughs: Array.from({ length: count }, (_, i) => {
      const main = i === 0, half = main ? 0.030 + 0.012 * rng() : 0.008 + 0.014 * rng(), mid = main ? 0 : (rng() - 0.5) * 1.3 * long, span = main ? long : long * (0.18 + 0.34 * rng());
      return { off: main ? 0 : (rng() < 0.5 ? -1 : 1) * (0.045 + 0.055 * rng()), half, from: mid - span, to: mid + span, deep: main ? 1 : 0.45 + 0.4 * rng(), key: 40 * rng() };
    }) };
  }

  // How deep they are cut here, 0 to 1.
  canyon(x, y, z, see) {
    const nA = this.nA, nB = this.nB; let deep = 0;
    for (const t of this.tears) {
      const up = x * t.c[0] + y * t.c[1] + z * t.c[2]; if (up < t.reach) continue;
      const v0 = x * t.over[0] + y * t.over[1] + z * t.over[2]; if (Math.abs(v0) > 0.22) continue;
      const u = Math.atan2(x * t.along[0] + y * t.along[1] + z * t.along[2], up), v = v0 + 0.030 * nA.noise(x * 4 + 3, y * 4, z * 4) + 0.010 * nB.noise(x * 13 + 3, y * 13, z * 13);
      // spurs and gullies down to the finest this view shows, and bays where walls fell
      const fray = 0.34 * nB.noise(x * 26, y * 26, z * 26 + 4) + 0.24 * admit(60, see) * nA.noise(x * 60, y * 60 + 4, z * 60) + 0.15 * admit(140, see) * nB.noise(x * 140, y * 140 + 4, z * 140) + 0.08 * admit(330, see) * nA.noise(x * 330, y * 330 + 4, z * 330);
      for (const w of t.troughs) {
        const q = (u - w.from) / (w.to - w.from); if (q <= 0 || q >= 1) continue;
        const half = w.half * Math.sqrt(Math.sin(Math.PI * q)) * (0.85 + 0.45 * nA.noise(u * 9 + w.key, 0.5, w.key)), e = Math.abs(v - w.off) / Math.max(half, 1e-4) + fray * Math.min(1, 0.014 / Math.max(half, 0.004));
        const d = w.deep * smooth(0, 0.16, Math.min(q, 1 - q)) * (1 - smooth(0.62, 1.04, e)); if (d > deep) deep = d;
      }
    }
    return deep;
  }

  // What the wind has laid over the flats: dark sand in some countries, pale dust
  // in others, drawn out along the wind where the two meet. Brightness over the mean.
  mantle(x, y, z, see) {
    const nA = this.nA, nB = this.nB, wx = 0.13 * nB.noise(x * 2.2, y * 2.2, z * 2.2 + 9), wy = 0.08 * nA.noise(x * 2.6 + 9, y * 2.6, z * 2.6);
    const blown = (f, k, off) => admit(f * k, see) * nA.noise((x + wx) * f + off, (y + wy) * f * k, (z - wx) * f);
    const land = nB.noise((x + wx) * 1.25 + 31, (y + wy) * 1.7, (z + wx) * 1.25) + 0.42 * nA.noise((x + wx) * 3.3, (y + wy) * 4.2 + 31, z * 3.3) + 0.27 * blown(7, 1.5, 2) + 0.21 * blown(17, 1.9, 5) + 0.16 * blown(41, 1.8, 8) + 0.12 * blown(97, 1.5, 11) + 0.09 * blown(230, 1.3, 19) + 0.06 * blown(560, 1.2, 23);
    const line = 1.7 * (0.5 - this.options.dark);
    this.sand = smooth(line - 0.22, line + 0.34, land);
    // the dust itself runs from ochre to cream, thickest where the wind slackens
    const drift = 0.5 * nA.noise(x * 2.1 + 41, y * 2.9, z * 2.1) + 0.3 * blown(9, 1.7, 26) + 0.2 * blown(31, 1.8, 29) + 0.14 * blown(140, 1.4, 32); this.cream = clamp(0.36 + 0.62 * drift);
    return mix(1.02 + 0.16 * drift, 0.62 + 0.07 * blown(23, 1.8, 17) + 0.07 * blown(180, 1.4, 35), this.sand);
  }

  // Height in metres; `see` is the finest angular frequency wanted.
  sample(x, y, z, see = 1e12, out = null) {
    const o = this.options, R = this.R, nA = this.nA, nB = this.nB, mark = this.mark; locate(x, y, z, this.at);
    const gorge = this.canyon(x, y, z, see);
    const plain = 520 * nB.noise(x * 1.7 + 4, y * 1.7, z * 1.7) + 210 * nA.noise(x * 5 + 2, y * 5, z * 5) - 3400 * o.canyons * gorge, pit = this.scars.sample(x, y, z, see, out ? mark : null);
    this.uplift(x, y, z, see);
    // gullies bite into the edges of the beds
    const f = R / 5200, g = R / 1300, k = R / 340;
    let bite = 190 * nB.noise(x * 13, y * 13 + 6, z * 13) + 130 * admit(30, see) * nA.noise(x * 30, y * 30 + 6, z * 30);
    bite += 95 * admit(f, see) * nA.noise(x * f, y * f, z * f) + 42 * admit(g, see) * nB.noise(x * g, y * g, z * g) + 15 * admit(k, see) * nA.noise(x * k + 5, y * k, z * k);
    const cut = plain + pit, dip = this.dip, wide = o.thick / dip, s = (cut - this.up + bite) / o.thick;
    // groups, and in each of them ledges, as far as this view tells them apart
    let rise = 0; const seen = admit(R / (0.7 * wide), see);
    if (seen > 0) rise += seen * Math.min(360, 0.20 * wide) * o.ridges * this.stand(s, clamp(380 / wide, 0.05, 0.3));
    const ledges = admit(R * 7 / wide, see); if (ledges > 0) rise += ledges * Math.min(46, 0.030 * wide) * o.ridges * this.stand(s * 7 + 0.4, clamp(300 / wide, 0.08, 0.4));
    this.floor = cut; this.rise = rise;                                // for what lies on it
    let h = cut + rise; const lava = this.lavas(x, y, z, see), stone = lava > 0 ? this.stone : 0; if (lava > -60) h = upper(h, h + lava, 12);
    const rough = R / 95, fine = admit(rough, see); if (fine > 0) h += fine * (2.6 * nB.noise(x * rough, y * rough, z * rough) + 1.2 * admit(4 * rough, see) * nA.noise(x * rough * 4, y * rough * 4, z * rough * 4));
    if (out) {
      this.colour(s, out);
      const mean = 1 - seen; if (mean > 0) { out.pale = mix(out.pale, 0.3, mean); out.green = mix(out.green, 0.2, mean); out.light = mix(out.light, 1, mean); }
      // dust gathers in the low country and leaves the ledges bare
      // Flats keep what falls on them: the beds show their colours at their edges,
      // where they lie steep and in the walls of canyons, and only faintly elsewhere.
      const u = s - Math.floor(s), edge = Math.max(1 - smooth(0.10, 0.55, u), smooth(0.86, 1, u)), wall = smooth(0.03, 0.22, gorge) * (1 - smooth(0.80, 0.98, gorge));
      const cover = this.mantle(x, y, z, see), bald = 0.5 + 0.5 * nB.noise(x * 9 + 5, y * 9, z * 9) + 0.3 * admit(34, see) * nA.noise(x * 34 + 5, y * 34, z * 34);
      const shown = clamp(Math.max(0.10 + 0.46 * edge * smooth(24000, 5000, wide), 0.75 * smooth(9000, 2500, wide) * smooth(0.25, 0.85, bald), wall) * (1 - 0.6 * this.sand * (1 - wall)));
      const veil = 1 - shown; out.pale = mix(out.pale, this.cream * (1 - this.sand), veil); out.green = mix(out.green, 0.86 * this.sand, veil); out.light = mix(out.light * mix(1, cover, 0.45), cover, veil); const beds = admit(R * 9 / wide, see); if (beds > 0) out.light *= 1 + beds * 0.16 * (((hash3(Math.floor(s * 23), 5, 77) & 255) / 255) - 0.5) * 2;
      out.light = mix(out.light * mix(1, mark.albedo, 0.7), 1, 0.8 * stone); out.pale *= 1 - stone; out.green *= 1 - stone; out.rock = Math.max(stone, 0.5 * mark.rock);
    }
    return h;
  }
}
