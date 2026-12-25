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
const CLIFF = 0.62, SHEER = 0.20, LIES = 0.66;    // of a step in a scarp: how much of it is cliff, run over rise of that, and the slope of what lies between
const STEP = CLIFF * SHEER + (1 - CLIFF) / LIES;  // run of a whole one for each metre it rises
// What `rock` says of the ground here: broken stone lying loose, a bed laid bare, old lava.
export const LOOSE = 0.22, BARED = 0.45, LAVA = 0.62;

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
    this.scars = createCraters({ seed: seed + ':strata', R, gravity, keen: o.keen ?? 1, density: o.craters, basins: 0, mare: 0, swell: 0, hills: 0, heroes: 2, rayed: 0.2, depth: 0.8, wear: 1.3, finest: 18 });
    const across = (metres) => Math.max(3, Math.round(Math.PI / 2 * R / metres));
    this.domes = [92000, 30000].map((size, k) => {
      const n = across(size);
      return new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: salt + 7907 * k, make: (a, w, p, h, h2, h3) => this.dome(a, w, p, h, h2, h3, Math.PI / 2 / n) });
    });
    const n = across(24000);
    this.throats = new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: salt + 31, make: (a, w, p, h, h2, h3) => this.neck(a, w, p, h, h2, h3, Math.PI / 2 / n) });
    const tears = makeRng(seed + ':strata:tears'); this.tears = Array.from({ length: 3 }, () => this.tear(tears));
    this.d = { x: 0, y: 0, z: 0 }; this.gx = 0; this.gy = 0; this.gz = 0; this.flute = 0; this.gully = 0; this.bared = 0; this.loose = 0;
    this.fell = 0; this.low = 0; this.heap = 0; this.spoil = 0; this.near = false;
    this.at = {}; this.mark = {}; this.aside = new Float64Array(11); this.asked = false; this.over = this.grade = this.land = this.pit = this.gorge = 0; this.back = 1e9; this.up = 0; this.dip = 0; this.stone = 0; this.floor = 0; this.rise = 0;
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
    const f = 2.3, g = 6.1; let up = -(this.rough(this.nA, -1500, f, x, y, z, 0, 0) + this.rough(this.nB, -620, g, x, y, z, 0, 3)), dip = 1500 * f * 0.9 / this.R;
    for (const bed of this.domes) {
      bed.find(this.at);
      for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += STRIDE) {
        const dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], d2 = dx * dx + dy * dy + dz * dz, far = a[w + FAR]; if (d2 >= far * far) continue;
        const u = dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2], v = 1.22 * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]), d = Math.sqrt(u * u + v * v) + 1e-12;
        const t = d / a[w + WIDE] * (1 + 0.11 * grain(around(u / d, v / d) * 8, 0.5, a[w + KEY], 7)); if (t >= 1) continue;
        const e = 1 - t * t; up += a[w + HIGH] * e * e; const lean = 4 * a[w + HIGH] * t * e / a[w + WIDE]; dip += lean / this.R;
        const p = lean * u / d, q = lean * 1.22 * v / d; this.gx += p * a[w + ALONG] + q * a[w + ACROSS]; this.gy += p * a[w + ALONG + 1] + q * a[w + ACROSS + 1]; this.gz += p * a[w + ALONG + 2] + q * a[w + ACROSS + 2];
      }
    }
    this.up = up; this.dip = dip; return admit(3, see);
  }

  // An octave of noise, its slope added to that of the ground the beds are cut by.
  rough(noise, tall, f, x, y, z, ox, oy) {
    const d = this.d, h = tall * noise.noiseD(x * f + ox, y * f + oy, z * f, d); this.gx += tall * f * d.x; this.gy += tall * f * d.y; this.gz += tall * f * d.z; return h;
  }

  // Rock parts along its joints: the block of about `size` metres a place is in, by number.
  block(x, y, z, size, salt) {
    const f = this.R / size, a = x * f, b = y * f, c = z * f, i = Math.floor(a - 0.5), j = Math.floor(b - 0.5), k = Math.floor(c - 0.5); let best = 1e9, own = 0;
    for (let n = 0; n < 8; n++) {
      const p = i + (n & 1), q = j + (n >> 1 & 1), r = k + (n >> 2), h = hash3(p * 8191 + q, r, salt), dx = p + 0.24 + 0.52 * unit(h) - a, dy = q + 0.24 + 0.52 * unit(h, 10) - b, dz = r + 0.24 + 0.52 * unit(h, 20) - c, d = dx * dx + dy * dy + dz * dz;
      if (d < best) { best = d; own = h; this.sx = (a + dx) / f; this.sy = (b + dy) / f; this.sz = (c + dz) / f; }
    }
    return hash3(own, 3, salt);
  }

  // How a face is cut up along its length: buttresses with gullies between, in
  // metres that it stands back, and how far a place is down one of those.
  carve(x, y, z, see) {
    const R = this.R, f = R / 105, g = R / 36, a = admit(f, see), b = admit(g, see); this.flute = this.gully = 0; if (!a) return;
    const n = Math.abs(this.nA.noise(x * f + 7, y * f, z * f)); this.gully = a * (1 - smooth(0, 0.56, n)); this.flute = a * (15 * (0.30 - Math.min(0.62, n)));
    if (b) this.flute += b * 5.5 * this.nB.noise(x * g, y * g + 7, z * g);
  }

  // What fell lies here: how thickly, how far down its heap (1 at the foot), and how high that is.
  fall(much, low, heap) { if (much * heap > this.fell * this.heap) { this.fell = much; this.low = low; this.heap = heap; } }

  // Up a face in steps, each a cliff between slopes of what fell from it. `t` counts them.
  // `run` is the metres of ground one takes, `real` what it comes to where the face is bent.
  steps(t, x, y, z, see, tall, run = STEP * tall, real = run) {
    const j = Math.floor(t), f = t - j; let jog = 0;
    // (a cliff narrower than the cells that draw it has teeth along its edges)
    // and where a whole step is, the face goes up as one slope)
    const need = 0.96 * this.R / see, sheer = Math.min(0.8, Math.max(CLIFF * SHEER * tall / run, need / real)), told = smooth(0.45, 0.95, 0.8 * real / need);
    if (told <= 0) { this.face = 1; return t; }
    const a = admit(this.R / 8, see), b = admit(this.R / 4, see);
    if (a) jog += a * 7 * (unit(this.block(x, y, z, 13, 601 + j)) - 0.5); if (b) jog += b * 2.6 * (unit(this.block(x, y, z, 5.5, 907 + j)) - 0.5);
    const at = 0.5 + clamp(jog / run, -0.26, 0.26), u = clamp((f - at) / sheer + 0.5), up = 1 - (1 - u) ** 1.7;
    this.face = u > 0 && u < 1 ? 1 : 0; return mix(t, j + (1 - CLIFF) * f + CLIFF * up, told);
  }

  // One scarp, `d` metres in from its foot: broken stone heaped against cliffs `tall` in all.
  scarp(d, tall, x, y, z, see) {
    if (tall < 0.5 || d < -1.1 * tall - 40) return 0;
    if (tall > 4 && d < STEP * tall + 60) this.near = true;            // (what a cell of stones asks first)
    const much = Math.min(1, tall / 45); d -= this.flute * much; const count = Math.max(1, Math.round(tall / 40)), each = tall / count, run = STEP * each;
    const heap = Math.min(0.34 * tall, 14 + 0.12 * tall) * (0.70 + 0.5 * this.gully), lies = heap + d * TALUS; let h = 0; this.face = 0;
    if (d >= run * count) { h = tall; this.back = Math.min(this.back, d - run * count); }
    else if (d > 0) h = each * this.steps(d / run, x, y, z, see, each, run, run / this.press(d, much, x, y, z, see));
    if (lies > -6) { const top = upper(h, lies, 3); if (lies > h - 1 && lies < tall && d < run * count) { this.loose = Math.max(this.loose, smooth(-1, 4, lies)); this.face = 0; this.fall(smooth(-1, 1, lies), clamp(1 - lies / heap), heap); } if (top > h) h = Math.min(top, Math.max(h, tall)); }
    if (lies <= -1 || !(lies > h - 1)) { const out = -lies / heap; if (out > 0 && out < 0.9) this.fall(0.55 * (1 - out / 0.9) ** 2, 1, heap); }
    if (this.face) this.bared = 1; else if (d > 0 && d < run * count) { this.loose = Math.max(this.loose, 0.8); this.fall(0.4, 0.35, 0.3 * heap); }
    return h > 0 ? h * smooth(0.5, 2, tall) : 0;                        // (the lowest run out into the plain)
  }

  // Beds `thick` metres apart, `s` counting them: a scarp where each hard one is cut off, from
  // which the ground falls away gently to the foot of the next. `tall` is the most one stands up.
  cuesta(s, thick, slope, tall, x, y, z, see) {
    const i = Math.floor(s), u = s - i, own = (n) => { const b = this.beds[((n % GROUPS) + GROUPS) % GROUPS]; return tall * b.hard; };
    return this.scarp(u * thick / slope, own(i), x, y, z, see) * (1 - smooth(0.10, 0.94, u)) + this.scarp((u - 1) * thick / slope, own(i + 1), x, y, z, see);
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
    const bed = this.throats, R = this.R; let top = -1e3; this.stone = this.spoil = 0; bed.find(this.at);
    for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += STRIDE) {
      const dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2], d2 = dx * dx + dy * dy + dz * dz, far = a[w + FAR]; if (d2 >= far * far) continue;
      const u = R * (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]), v = R * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]), d = Math.sqrt(u * u + v * v) + 1e-6;
      const wide = a[w + WIDE] * R, tall = a[w + HIGH], key = a[w + KEY], turn = around(u / d, v / d), seen = admit(R / (2.5 * wide), see); if (!seen) continue;
      if (d < wide + 2.2 * tall) {
        const near = admit(R / 20, see) * (d < 1.35 * wide ? 1 : 0), size = clamp(0.075 * wide, 9, 24); const whole = this.tower(u, v, d, turn, wide, tall, key, see); let tower = whole;
        if (near) {
          // a column stands or falls whole, so each has the height of its middle
          const n = this.block(x, y, z, size, key & 4095), ex = this.sx - a[w], ey = this.sy - a[w + 1], ez = this.sz - a[w + 2], p = R * (ex * a[w + ALONG] + ey * a[w + ALONG + 1] + ez * a[w + ALONG + 2]), q = R * (ex * a[w + ACROSS] + ey * a[w + ACROSS + 1] + ez * a[w + ACROSS + 2]), e = Math.sqrt(p * p + q * q) + 1e-6;
          tower = mix(tower, mix(this.tower(p, q, e, around(p / e, q / e), wide, tall, key, see) * (0.93 + 0.12 * unit(n)), tower, 0.16), near);
          const fine = admit(R / 9, see); if (fine) tower += fine * tower / tall * 7 * (unit(this.block(x, y, z, 0.45 * size, 77)) - 0.5);
        }
        const skirt = 0.42 * tall - Math.max(0, d - 0.9 * wide) * TALUS * (0.86 + 0.2 * grain(turn * 24, d / 260, key + 4, 23)), h = (d > 1.5 * wide ? skirt : upper(tower, skirt, 0.03 * tall)) * seen;
        if (h > top) { top = h; this.stone = seen * smooth(0.0, 0.03, (Math.max(tower, whole) - skirt) / tall); this.spoil = seen * smooth(-2, 0.05 * tall, h); if (h > -9) this.fall((1 - this.stone) * smooth(-9, 1, h), clamp(1 - h / (0.42 * tall)), Math.min(30, 0.42 * tall)); }
      }
      // the cracks that ran out from it
      const count = 3 + (key & 3), reach = far * R;
      for (let k = 0; k < count; k++) {
        const n = hash3(key, k, 91), angle = (k + 0.2 + 0.6 * unit(n)) / count * Math.PI * 2, c = Math.cos(angle), s = Math.sin(angle), run = u * c + v * s; if (run <= 0) continue;
        const long = reach * (0.45 + 0.5 * unit(n, 10)), off = Math.abs(v * c - u * s + 0.035 * reach * grain(run / reach * 4, 0.5, n >>> 1)), thick = 7 + 11 * unit(n, 20); if (run > long || off > 260) continue;
        const stands = (45 + 120 * unit(n, 5)) * smooth(1, 0.55, run / long) * smooth(-0.35, 0.05, grain(run / 900, 1.5, n >>> 2)) * (0.8 + 0.35 * grain(run / 130, 2.5, n >>> 3)) - 5, shown = admit(R / 60, see), wall = stands; let from = off, tall = wall;
        if (off < thick + 40 && wall > 4) {
          const near = admit(R / 14, see); if (near) { const m = this.block(x, y, z, 11, n & 4095), r = unit(m), broken = unit(m, 10); from = off + near * 7 * (r - 0.5); tall *= 1 - near * (0.30 * broken * broken + 0.16 * Math.max(0, grain(run / 34, 0.5, n >>> 4))); }
        }
        if (wall < 0) continue;
        const h = Math.max(from < thick + 5 ? tall * (1 - smooth(thick, thick + 5, from)) : -1e3, 0.42 * wall - Math.max(0, off - thick) * TALUS) * shown;
        if (h > top) { top = h; this.stone = shown * (1 - smooth(thick + 7, thick + 9, from)) * smooth(2, 12, wall); this.spoil = shown * smooth(-2, 3, h) * smooth(2, 12, wall); if (h > -9) this.fall((1 - this.stone) * smooth(-9, 1, h), clamp(1 - h / (0.42 * wall + 1)), clamp(0.42 * wall, 0, 26)); }
      }
    }
    return top;
  }

  tower(u, v, d, turn, wide, tall, key, see) {
    const ribs = admit(this.R / (0.35 * wide), see) * (0.10 * grain(turn * 16, d / wide, key, 15) + 0.05 * grain(turn * 64, 2 * d / wide, key + 1, 63)), t = d / wide * (1 + 0.16 * grain(turn * 5, 0.5, key + 2, 4) + ribs);
    return t < 1.5 ? tall * (0.86 + 0.16 * grain(u / wide * 2.1, v / wide * 2.1, key + 3)) * (1 - smooth(0.60, 1.08, t)) : 0;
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

  // How steeply its walls go down at a place it is `deep` at, per metre along the ground.
  wallAt(x, y, z, see, deep) {
    const [a, b, c, d, e, f] = this.beside(x, y, z, 24); return Math.hypot(this.canyon(a, b, c, see) - deep, this.canyon(d, e, f, see) - deep) / 24;
  }

  // Two places `m` metres off, a quarter turn apart.
  beside(x, y, z, m) {
    const e = m / this.R, r = Math.hypot(x, z) || 1e-9, a = -z / r * e, b = x / r * e; return [x + a, y, z + b, x + y * b, y + z * a - x * b, z - y * a];
  }

  // How fast `d`, the way in from the foot of a scarp, goes by there: over 1 where the face is
  // bent in and out, so that its cliffs have less ground to stand on than they were given.
  press(d, much, x, y, z, see) {
    const at = this.aside;
    if (!this.asked) {
      const { flute, gully, up, dip, gx, gy, gz, grade } = this, q = this.beside(x, y, z, 2); this.asked = true; at[2] = this.over; at[3] = grade; at[4] = flute;
      for (let i = 0; i < 2; i++) {
        const u = q[3 * i], v = q[3 * i + 1], w = q[3 * i + 2], gorge = this.gorge > 0 ? this.canyon(u, v, w, see) : 0;
        at[5 + 3 * i] = this.lie(u, v, w, see, gorge, this.pit ? this.scars.sample(u, v, w, see, null) : 0); at[6 + 3 * i] = this.grade; at[7 + 3 * i] = this.flute;
      }
      Object.assign(this, { flute, gully, up, dip, gx, gy, gz, grade });
    }
    const foot = at[2] - (d + much * at[4]) * at[3];
    return Math.max(0.5, Math.hypot((at[5] - foot) / at[6] - much * at[7] - d, (at[8] - foot) / at[9] - much * at[10] - d) / 2);
  }

  // The ground the beds are cut by, in metres (`this.over`), how steeply it lies (`this.grade`) and how faces on it are cut up.
  lie(x, y, z, see, gorge, pit) {
    const { R, nA, nB } = this; this.gx = this.gy = this.gz = 0;
    const land = this.rough(nB, 520, 1.7, x, y, z, 4, 0) + this.rough(nA, 210, 5, x, y, z, 2, 0); this.uplift(x, y, z, see);
    // gullies bite into the edges of the beds
    const f = R / 5200, g = R / 1300, k = R / 340;
    let bite = this.rough(nB, 190, 13, x, y, z, 0, 6) + this.rough(nA, 130 * admit(30, see), 30, x, y, z, 0, 6);
    bite += this.rough(nA, 95 * admit(f, see), f, x, y, z, 0, 0) + this.rough(nB, 42 * admit(g, see), g, x, y, z, 0, 0) + this.rough(nA, 15 * admit(k, see), k, x, y, z, 5, 0);
    const away = this.gx * x + this.gy * y + this.gz * z; this.grade = Math.max(0.02, Math.hypot(this.gx - away * x, this.gy - away * y, this.gz - away * z) / R); this.carve(x, y, z, see);
    this.land = land; return this.over = land - 3400 * this.options.canyons * gorge + 0.4 * pit - this.up + bite;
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
    this.bared = this.loose = this.fell = this.low = this.heap = 0; this.near = this.asked = false; this.back = 1e9;
    const pit = this.scars.sample(x, y, z, see, out ? mark : null), over = this.lie(x, y, z, see, gorge, pit), land = this.land, slope = this.grade, f = R / 5200, g = R / 1300; this.pit = pit; this.gorge = gorge;
    // canyons go down through the beds: a stair of cliffs and slopes
    let deep = 3400 * o.canyons * gorge; const stair = admit(R / 170, see) * smooth(20, 260, deep) * smooth(3390 * o.canyons, 3100 * o.canyons, deep);
    if (stair > 0) { const each = 118, run = each / Math.max(0.2, this.wallAt(x, y, z, see, gorge) * 3400 * o.canyons), t = (3400 * o.canyons - deep) / each - this.flute * 0.012; deep = mix(deep, 3400 * o.canyons - each * (this.steps(t, x, y, z, see, each, run) + this.flute * 0.012), stair); if (stair > 0.5) { if (this.face) this.bared = 1; else { this.loose = 0.8; this.fall(0.8, 0.6, 14); } } }
    const plain = land - deep, cut = plain + pit, dip = this.dip, wide = o.thick / dip, s = over / o.thick;
    // groups, and in each of them ledges, as far as this view tells them apart
    let rise = 0; const seen = admit(R / (0.7 * wide), see);
    if (seen > 0) { rise += seen * this.cuesta(s, o.thick, slope, Math.min(330, 0.18 * wide) * o.ridges, x, y, z, see); }
    const ledges = admit(R * 7 / wide, see); if (ledges > 0) rise += ledges * this.cuesta(s * 7 + 0.4, o.thick / 7, slope, Math.min(70, 0.034 * wide) * o.ridges * (0.62 + 0.5 * nB.noise(x * f * 2.3, y * f * 2.3 + 9, z * f * 2.3)), x, y, z, see);
    // (a step narrower than the cells that show it would run across them as the teeth of a saw)
    const crop = admit(R / 14, see) * smooth(0.06, 0.34, nA.noise(x * f * 3.1 + 3, y * f * 3.1, z * f * 3.1) + 0.5 * nB.noise(x * g * 1.7, y * g * 1.7 + 5, z * g * 1.7)) * (1 - Math.min(1, 1.3 * this.loose)) * (1 - stair) * smooth(2, 34, this.back);
    if (crop > 0 && !this.bared) {
      // (their joints show at the edge of each, and not on its back, where dust has filled them)
      const t = s * 45 + 0.2, u = t - Math.floor(t), edge = Math.max(1 - smooth(0.08, 0.26, u), smooth(0.88, 0.97, u)), jog = edge > 0 ? edge * 7 * (unit(this.block(x, y, z, 9, 331)) - 0.5) * slope / (o.thick / 45) : 0, loose = this.loose;
      rise += this.cuesta(t + jog, o.thick / 45, slope, 9 * crop, x, y, z, see); if (crop < 0.3) { this.loose = loose; this.bared = 0; }
    }
    this.floor = cut; this.rise = rise;                                // for what lies on it
    let h = cut + rise; const lava = this.lavas(x, y, z, see), stone = lava > 0 ? this.stone : 0, spoil = lava > -2 ? this.spoil * (1 - stone) : 0; if (stair > 0 || lava > -60) this.near = true; if (lava > -60) h = upper(h, h + lava, 12);
    const rough = R / 120, fine = admit(rough, see); if (fine > 0) h += fine * (1.5 * nB.noise(x * rough * 0.7, y * rough * 1.6, z * rough * 0.7) + 0.3 * admit(4 * rough, see) * nA.noise(x * rough * 3.4, y * rough * 5, z * rough * 3.4)) * (1 - this.bared);
    if (out) {
      this.colour(s, out);
      const mean = 1 - seen; if (mean > 0) { out.pale = mix(out.pale, 0.3, mean); out.green = mix(out.green, 0.2, mean); out.light = mix(out.light, 1, mean); }
      // dust gathers in the low country and leaves the ledges bare
      // Flats keep what falls on them: the beds show their colours at their edges,
      // where they lie steep and in the walls of canyons, and only faintly elsewhere.
      const u = s - Math.floor(s), edge = Math.max(1 - smooth(0.10, 0.55, u), smooth(0.86, 1, u)), wall = smooth(0.03, 0.22, gorge) * (1 - smooth(0.80, 0.98, gorge));
      const cover = this.mantle(x, y, z, see), bald = 0.5 + 0.5 * nB.noise(x * 9 + 5, y * 9, z * 9) + 0.3 * admit(34, see) * nA.noise(x * 34 + 5, y * 34, z * 34);
      const shown = clamp(Math.max(0.10 + 0.46 * edge * smooth(24000, 5000, wide), 0.75 * smooth(9000, 2500, wide) * smooth(0.25, 0.85, bald), wall) * (1 - 0.6 * this.sand * (1 - wall)));
      const veil = 1 - shown; out.pale = mix(out.pale, this.cream * (1 - this.sand), veil); out.green = mix(out.green, 0.86 * this.sand, veil); out.light = mix(out.light * mix(1, cover, 0.45), cover, veil); const beds = admit(R * 9 / wide, see); if (beds > 0) { const n = Math.floor(s * 23), own = (i) => (hash3(i, 5, 77) & 255) / 255; out.light *= 1 + beds * 0.30 * (mix(own(n), own(n + 1), smooth(0.45, 1, s * 23 - n)) - 0.5); }
      out.light = mix(out.light * mix(1, mark.albedo, 0.7), 1, 0.8 * stone); out.pale *= 1 - Math.max(stone, 0.9 * spoil); out.green = mix(out.green * (1 - stone), 1, 0.9 * spoil); out.light = mix(out.light, 0.72, 0.8 * spoil);
      out.rock = Math.max(stone, (1 - spoil) * this.bared * BARED, this.loose * LOOSE, spoil * LOOSE, 0.5 * mark.rock); out.near = this.near; out.fell = this.fell; out.low = this.low; out.heap = this.heap;
    }
    return h;
  }
}
