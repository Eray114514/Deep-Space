// A volcano that stands alone on a world with rivers: a cone heaped up by itself on low country, so even that
// it is known for what it is from fifty kilometres off. It is steepest under the mouth and runs out ever more
// gently to the plain. Water has begun to cut it: ribs and gullies go down it on every side, more of them the
// wider it gets; tongues of lava lie on its foot, and lesser vents have opened along one crack.
// Everything is in metres, `u` and `v` over the ground from the middle; fire-hill-wgsl.js is the same on the GPU.
import { admit, clamp, mix, smooth } from './shape.js';
import { STEP_I, STEP_J } from './lattice.js';
import { makeRng } from '../rng.js';

export const TONGUES = 7, VENTS = 7, FOOT = 18500;
export const WORDS = 12 + 8 * TONGUES + 4 * VENTS;
// Ribs: metres from one to the next, and how deep the gullies between them
export const RIBS = [[1050, 30], [330, 17], [104, 6.5]];
// What is rough on it, by the size of it
export const ROUGH = [[610, 9], [170, 4.2], [52, 1.7], [17, 0.6]];
// How the plain gives way under it, and how its rivers end, by how high it stands there
export const COVER = [10, 150], DRIES = [5, 45];
// From what part of its height on nothing grows, and how far that strays
export const BARE = [0.34, 0.60];

/**
 * All of one in a row of numbers, which goes to the shader as it is: `high` metres over `base`, at `dir`.
 * 0 high, 1 long, 2 mouth, 3 depth | 4 base, 5 key, 6 end, 7 how far up (0 to 1) its snow begins | 8.. a bite out of its side: u, v, radius, depth |
 * the tongues: u, v of where each breaks out, which way it runs (2) | length, width, height, key | the vents: u, v, radius, height
 */
export function heap({ seed, dir, high, base, snow }) {
  const rng = makeRng(seed + ':landform:fire-hill'), w = new Float64Array(WORDS), way = Math.PI * 2 * rng(), long = high * (1.20 + 0.10 * rng());
  w[0] = high; w[1] = long; w[2] = 300 + 90 * rng(); w[3] = 170 + 60 * rng(); w[4] = base; w[5] = Math.floor(900 * rng()); w[6] = fall(FOOT - 1500, long); w[7] = (snow - base) / high;
  const bite = way + 0.3 * (rng() - 0.5), far = 1750 + 500 * rng(); w[8] = far * Math.cos(bite); w[9] = far * Math.sin(bite); w[10] = 430 + 130 * rng(); w[11] = 150 + 60 * rng();
  for (let i = 0; i < TONGUES; i++) {
    const a = Math.PI * 2 * (i + 0.7 * rng()) / TONGUES, from = 3600 + 4200 * rng(), lean = a + 0.5 * (rng() - 0.5), o = 12 + 8 * i;
    w[o] = from * Math.cos(a); w[o + 1] = from * Math.sin(a); w[o + 2] = Math.cos(lean); w[o + 3] = Math.sin(lean); w[o + 4] = 3200 + 3600 * rng(); w[o + 5] = 210 + 330 * rng(); w[o + 6] = 11 + 13 * rng(); w[o + 7] = Math.floor(400 * rng());
  }
  for (let i = 0; i < VENTS; i++) {
    const side = i % 2 ? Math.PI : 0, a = way + side + 0.9 * (rng() - 0.5), from = 3000 + 8200 * rng() ** 0.8, r = 190 + 250 * rng(), o = 12 + 8 * TONGUES + 4 * i;
    w[o] = from * Math.cos(a); w[o + 1] = from * Math.sin(a); w[o + 2] = r; w[o + 3] = r * (0.34 + 0.14 * rng());
  }
  return { dir, words: w };
}
const fall = (q, l) => 0.80 * Math.exp(-q / l) + 0.20 * Math.exp(-q / (3.2 * l));

export class FireHill {
  // `noise` is the land's own, R the world's radius
  constructor({ dir, words }, R, noise) {
    const q = 1 / Math.hypot(...dir), [x, y, z] = dir.map((c) => c * q), l = 1 / Math.sqrt(x * x + z * z);
    this.x = x; this.y = y; this.z = z; this.w = words; this.R = R; this.noise = noise; this.reach = (FOOT / R) ** 2;
    this.ex = -z * l; this.ez = x * l; this.nx = -y * this.ez; this.ny = this.ez * x - this.ex * z; this.nz = y * this.ex;   // (east, and the third axis)
    this.rise = this.bare = this.rib = this.gu = this.gv = 0;
  }

  // Metres that it stands over the plain here. Leaves in `bare` how much of the place is ash and cinder, in
  // `rib` whether it lies in a gully (below zero) or on a rib, and how the cone climbs in gu and gv.
  at(x, y, z, see) {
    const dx = x - this.x, dy = y - this.y, dz = z - this.z; this.rise = this.bare = this.rib = this.gu = this.gv = 0; if (dx * dx + dy * dy + dz * dz >= this.reach) return 0;
    const { R, w, noise: N } = this, u = (dx * this.ex + dz * this.ez) * R, v = (dx * this.nx + dy * this.ny + dz * this.nz) * R, n = (f, a, b = 0) => N.noise(u / f + a, v / f + b, w[5] * 0.37), high = w[0], mouth = w[2];
    const r0 = Math.sqrt(u * u + v * v) + 1e-3, far = smooth(0, 2600, r0), bent = far * (0.055 * n(5600, 3) + 0.030 * n(1900, 11)), blunt = 0.45 * R / see, r = Math.sqrt(r0 * r0 + blunt * blunt) * (1 + bent), q = Math.max(0, r - mouth), l = w[1];
    const a = 0.80 * Math.exp(-q / l), b = 0.20 * Math.exp(-q / (3.2 * l)), k = high / (1 - w[6]); let h = Math.max(0, k * (a + b - w[6])), tilt = k * (a + b / 3.2) / l; if (h <= 0) return 0;
    this.gu = -tilt * u / r0; this.gv = -tilt * v / r0;
    const up = h / high, solid = 1 - smooth(0.55, 0.9, r0 / FOOT);
    // the mouth, its rim higher here than there
    const t = r / mouth, ring = Math.exp(-(((t - 1.05) / 0.5) ** 2)); h += ring * (26 * n(420, 21) + 11 * n(130, 5)) * admit(R / 420, see); const pit = 1 - smooth(0.30, 1, t); h -= w[3] * pit * admit(R / (2 * mouth), see);
    // ribs and gullies: twice as many of them wherever the last have grown too wide
    const whole = smooth(1.1 * mouth, 4.2 * mouth, r0) * solid, sway = far * (330 * n(3100, 31) + 60 * n(900, 41)) / (r0 + 900), turn = Math.atan2(v, u) + sway; let rib = 0, weigh = 1;
    for (let i = 0; i < RIBS.length; i++) {
      const [wide, deep] = RIBS[i], lod = admit(R / wide, see) * whole; if (lod <= 0) break;
      const often = Math.log2(Math.max(8, 6.2832 * r0 / wide)), step = Math.floor(often), s = 0.5 * 2 ** step * (turn + 1.7 * i), c = mix(Math.abs(Math.sin(s)), Math.abs(Math.sin(2 * s)), smooth(0.2, 0.8, often - step));
      const steep = smooth(0.16, 0.50, up), much = lod * (i ? mix(0.06, 0.55, steep) + 1.05 * smooth(-0.15 + 0.45 * (1 - steep), 0.65, n(wide * 3.4, 51 + 9 * i)) * mix(0.35, 1, steep) : 0.25 + 1.45 * smooth(-0.35, 0.5, n(wide * 2.9, 51)) * mix(1.25, 0.9, steep));
      h += much * deep * (c - 0.62); rib += weigh * (c - 0.62) * 1.9 * lod; weigh *= 0.6;
    }
    this.rib = rib;
    for (const [wide, tall] of ROUGH) { const lod = admit(R / wide, see); if (lod <= 0) break; h += lod * tall * smooth(0, 0.05, up) * n(wide, 71) * (1 - 0.6 * pit); }
    // one side has been blown out below the top
    { const bu = (u - w[8]) / w[10], bv = (v - w[9]) / w[10], d = Math.sqrt(bu * bu + bv * bv) * (1 + 0.16 * n(380, 81)); if (d < 2) h += w[11] * (0.22 * Math.exp(-(((d - 1.12) / 0.26) ** 2)) - (1 - smooth(0.25, 1.05, d))) * admit(R / (2 * w[10]), see); }
    let fresh = 0; for (let i = 0; i < TONGUES; i++) {
      const o = 12 + 8 * i, px = u - w[o], pv = v - w[o + 1], along = px * w[o + 2] + pv * w[o + 3], long = w[o + 4]; if (along < -300 || along > long + 300) continue;
      const wide = w[o + 5] * (0.55 + 0.75 * clamp(along / long)), side = px * -w[o + 3] + pv * w[o + 2] - 1.1 * w[o + 5] * N.noise(along / 1500, 9.5, w[o + 7]), e = Math.abs(side) / wide * (1 + 0.22 * n(210, 91)); if (e > 1.3) continue;
      const on = smooth(-250, 500, along) * (1 - smooth(long - 420, long + 120, along + 160 * n(260, 17))) * admit(R / (2 * wide), see), body = 1 - smooth(0.76, 1.06, e), bank = Math.exp(-(((e - 0.80) / 0.13) ** 2)); h += on * w[o + 6] * (0.78 * body + 0.34 * bank); fresh = Math.max(fresh, on * body);
    }
    for (let i = 0; i < VENTS; i++) { const o = 12 + 8 * TONGUES + 4 * i, du = u - w[o], dv = v - w[o + 1], d = Math.sqrt(du * du + dv * dv) / w[o + 2] * (1 + 0.10 * n(240, 61)); if (d < 1.15) h += w[o + 3] * admit(R / (2 * w[o + 2]), see) * (Math.min(1, 1.38 * (1 - smooth(0, 1.15, d))) - 0.62 * (1 - smooth(0.06, 0.34, d))); }
    // (ash and cinders are loose: under deep snow none of it shows)
    this.bare = Math.max(smooth(BARE[0], BARE[1], up + 0.07 * n(1300, 13) + 0.05 * n(300, 7) + 0.05 * rib) * (1 - 0.88 * smooth(0.04, 0.24, up - w[7])), 0.35 * fresh * smooth(0.06, 0.2, up)); return this.rise = Math.max(0, h);
  }
}

// How high the plain lies about a place, by the beds of the map's rivers
export function levelAbout({ P, H, sea, R }, dir) {
  const q = 1 / Math.hypot(...dir), [x, y, z] = dir.map((v) => v * q), near = ((FOOT * 0.8) / R) ** 2; let sum = 0, n = 0;
  for (let i = 0; i < H.length; i++) { const k = 3 * i, a = P[k] - x, b = P[k + 1] - y, c = P[k + 2] - z; if (a * a + b * b + c * c < near) { sum += sea[i] ? 0 : H[i]; n++; } }
  return Math.round(n ? sum / n : 40) + 12;
}

// Room for one on a map: low even country away from the poles, with no sea under it and no river that comes in
// from outside, for that would end at its foot. Nothing where there is none.
export function roomFor({ n, P, H, sea, code, cell, R, seed }) {
  const rng = makeRng(seed + ':landform:fire-hill:1'), count = H.length, wide = FOOT * 0.9 / R, cells = Math.ceil(FOOT / cell) + 2; let best = null, least = Infinity;
  for (let tries = 0, good = 0; tries < 9000 && good < 40; tries++) {
    const i = Math.floor(rng() * count), k = 3 * i, x = P[k], y = P[k + 1], z = P[k + 2]; if (sea[i] || H[i] < 30 || H[i] > 700 || Math.abs(y) > 0.74) continue;
    const f = Math.floor(i / (n * n)), rest = i - f * n * n, v = Math.floor(rest / n), u = rest - v * n; if (u < cells || v < cells || u >= n - cells || v >= n - cells) continue;
    let low = 1e9, high = -1e9, fit = true; for (let b = -cells; b <= cells && fit; b++) for (let a = -cells; a <= cells; a++) {
      const j = i + b * n + a, away = Math.hypot(P[3 * j] - x, P[3 * j + 1] - y, P[3 * j + 2] - z); if (away < wide) { if (sea[j]) { fit = false; break; } low = Math.min(low, H[j]); high = Math.max(high, H[j]); continue; }
      if (sea[j] || code[j] > 7) continue; const to = j + STEP_J[code[j]] * n + STEP_I[code[j]]; if (Math.hypot(P[3 * to] - x, P[3 * to + 1] - y, P[3 * to + 2] - z) < wide * 0.86) { fit = false; break; }
    }
    if (!fit || high - low > 420) continue; good++; const worth = high - low - 260 * Math.abs(y); if (worth < least) { least = worth; best = [x, y, z]; }
  }
  return best && { dir: best, high: Math.round(2700 + 1500 * rng()) };
}
