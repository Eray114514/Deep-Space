// Monument country. A plateau has gone but for a few blocks of it: mesas, buttes and rows of
// slender fins, all about as high as the ground once was. Each is a sheer face of one thick bed,
// cut by upright joints, over a long skirt of softer rock and what fell on it.
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';
import { Bed, REACH, turned } from './bed.js';
import { grain } from './grain.js';
import { admit, around, clamp, mix, smooth, unit } from './shape.js';

const ALONG = 3, ACROSS = 6, WIDE = 9, HIGH = 10, KEY = 11, FAR = 12, LONG = 13, COUNT = 14, STRIDE = 15;
const APART = 2700, TALUS = 0.60, FOOT = 0.40;    // metres from one place for one to the next; slope of the skirt, and how far up it reaches

export class Buttes {
  // `gorge(x, y, z)`: whether a place is in a canyon, where there are none. `share` of the world is such country.
  constructor({ seed, R, gorge, share = 0.24 }) {
    const rng = makeRng(seed + ':buttes'); this.R = R; this.noise = new TerrainSimplex(rng); this.line = 0.62 - 1.05 * share; this.turn = rng(); this.stands = this.skirt = 0;
    const n = Math.max(3, Math.round(Math.PI / 2 * R / APART)), cell = Math.PI / 2 / n;
    this.bed = new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: Math.floor(rng() * 0x7fffffff), make: (a, w, p, h, h2, h3) => {
      const f = R / 11000, much = this.country(p.x, p.y, p.z) * (0.18 + 1.25 * smooth(-0.15, 0.45, this.noise.noise(p.x * f + 31, p.y * f, p.z * f))); if (unit(h, 18) >= 0.70 * much || gorge(p.x, p.y, p.z)) return 0;
      const pick = unit(h2), size = unit(h2, 10), own = unit(h3), old = 255 + 70 * this.noise.noise(p.x * R / 60000 + 5, p.y * R / 60000, p.z * R / 60000), fin = pick > 0.60;
      const wide = fin ? 17 + 24 * size : pick < 0.24 ? 230 + 300 * size : 85 + 110 * size, high = old * (fin ? 0.62 + 0.40 * own : 0.88 + 0.16 * own), count = fin ? 2 + (h3 >>> 12 & 3) : 1, long = fin ? 0.45 + 0.35 * own : pick < 0.24 ? 0.50 + 0.4 * own : 0.42 + 0.5 * own;
      a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; turned(a, w + ALONG, p, this.turn + (fin ? 0.16 : 1) * (unit(h3, 20) - 0.5)); a[w + WIDE] = wide; a[w + HIGH] = high; a[w + KEY] = h3 >>> 1; a[w + LONG] = long; a[w + COUNT] = count;
      return a[w + FAR] = Math.min(REACH * cell, ((fin ? 1.6 * wide * count / long : 1.35 * wide / long) + FOOT * high / TALUS + 0.45 * high) / R);
    } });
  }

  // Harder beds in the skirt come through what lies on it, here and there, as low steps.
  ledges(S, t, x, y, z, see, foot, key) {
    const n = 4, i = Math.floor(t * n), f = t * n - i, own = unit(key * 13 + i * 977 >>> 0, 3), k = this.R / 240, jog = 0.10 * admit(this.R / 12, see) * (unit(S.block(x, y, z, 12, 841 + i)) - 0.5);
    const much = admit(this.R / 22, see) * smooth(0.0, 0.35, this.noise.noise(x * k + 7 * i, y * k, z * k) + 0.5 * own) * (0.4 + 0.6 * own);
    return foot * mix(t, (i + smooth(0.42, 0.42 + 0.16, f + jog) * 0.62 + 0.38 * f) / n, much);
  }

  // How far a place belongs to it, 0 to 1.
  country(x, y, z) { const f = this.R / 150000, n = this.noise; return smooth(this.line, this.line + 0.24, n.noise(x * f, y * f + 7, z * f) + 0.35 * n.noise(x * f * 3.1 + 9, y * f * 3.1, z * f * 3.1)); }

  // Metres it stands over the plain at a place, or less than nothing where there is none. `S`, the
  // beds, cuts up its faces and is told what lies here.
  raise(S, x, y, z, see) {
    this.stands = this.skirt = 0; const { bed, R } = this; bed.find(S.at); let top = -1e3;
    for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += STRIDE) {
      const dx = x - a[w], dy = y - a[w + 1], dz = z - a[w + 2]; if (dx * dx + dy * dy + dz * dz >= a[w + FAR] ** 2) continue;
      const seen = admit(R / (2.0 * a[w + WIDE]), see); if (!seen) continue;
      const u = R * (dx * a[w + ALONG] + dy * a[w + ALONG + 1] + dz * a[w + ALONG + 2]), v = R * (dx * a[w + ACROSS] + dy * a[w + ACROSS + 1] + dz * a[w + ACROSS + 2]), tall = a[w + HIGH], key = a[w + KEY], long = a[w + LONG], count = a[w + COUNT];
      // a row of fins stands along one joint, what is left of a wall: no two of a size, the gaps uneven
      const row = count > 1, broad = a[w + WIDE];
      for (let k = 0; k < count; k++) {
        const n = key * 7 + k * 353 >>> 0, luck = unit(n, 14), own = row ? unit(n, k + 3) : 0.5, wide = row ? broad * (0.62 + 1.0 * unit(n, k + 11) ** 1.6) : broad, off = row ? (k - 0.5 * (count - 1) + 0.95 * (unit(n, 1) - 0.5)) * 2.5 * broad : 0;
        const q = v - off, p = u * long + (row ? (own - 0.5) * 1.6 * broad : 0), d = (row ? Math.cbrt(Math.abs(p) ** 3 + Math.abs(q) ** 3) : Math.sqrt(p * p + q * q)) + 1e-6, turn = around(p / d, q / d), high = tall * (!row ? 1 : luck < 0.36 ? 0.16 + 0.75 * luck : 0.52 + 0.80 * (luck - 0.36));
        // (what weather has left of a table has bays and points in it, and no corners)
        const bent = 1 + (row ? 0.10 : 0.34) * grain(turn * 4, 0.5, key + 3 * k, 3) + (row ? 0 : 0.17 * grain(turn * 8, 0.5, key + 11 + k, 7)) + 0.10 * grain(turn * 16, 0.5, key + 5 + k, 15) * admit(R / (0.5 * wide), see), fast = Math.hypot(p * long, q) / Math.hypot(p, q);
        const c = (wide * bent - d) / Math.max(0.35, fast), foot = FOOT * tall; if (c < -foot / TALUS - 0.5 * high) continue;
        // (its joints run straight up: each place goes by the one at its foot)
        const out = c / R * fast / d, ou = out * p * long, ov = out * q, fx = x + ou * a[w + ALONG] + ov * a[w + ACROSS], fy = y + ou * a[w + ALONG + 1] + ov * a[w + ACROSS + 1], fz = z + ou * a[w + ALONG + 2] + ov * a[w + ACROSS + 2];
        S.carve(fx, fy, fz, high, see, 2.2 * wide); const cone = S.cone, near = admit(R / 14, see), noise = this.noise;
        // (sheer and whole in one place, split to the ground in the next)
        const need = 0.96 * R / see, face = Math.max(high - foot - 0.06 * tall, 0.1 * tall), least = 0.11 * face, run = Math.max(least, Math.min(1.2 * need, row ? 0.45 * wide : 1e9));
        const f = R / 390, much = 0.16 + 1.15 * smooth(-0.15, 0.55, noise.noise(fx * f + 3, fy * f, fz * f)), g = R / 155; let e = c - Math.min(S.flute * much * least / run, 0.35 * wide) * (row ? 0.5 : 1) - (row ? 0 : 16 * admit(g, see) * smooth(0.12, 0.5, noise.noise(fx * g, fy * g + 5, fz * g)));
        if (near && e > -14 && e < 40) e += near * (3.8 * (unit(S.block(x, y, z, 15, 811)) - 0.5) + admit(R / 5, see) * 1.3 * (unit(S.block(x, y, z, 5.5, 823)) - 0.5));
        // the skirt: a ledge or two in it, and its toe runs far out
        const slide = foot * (0.86 + 0.30 * cone) + c * TALUS, toe = 0.5 * foot, bare = slide > toe ? slide : slide > -1.4 * toe ? (slide + 1.4 * toe) ** 2 / (5.76 * toe) : 0;
        const lies = bare > 0.12 * foot && bare < foot && admit(R / 22, see) ? this.ledges(S, bare / foot, x, y, z, see, foot, key) : bare;
        const lean = row ? 0.40 * wide : 0, t = clamp(e / run), full = lean ? mix(0.66 + 0.16 * own, 1, 1 - (1 - clamp(e / lean)) ** 1.6) : 1;
        // blocks along the edge have broken off at one joint or another and left it lower there
        let left = 1; const edge = lean ? 1 : 1 - smooth(0.10, 0.34, e / wide), size = lean ? 0.46 * wide : clamp(0.16 * wide, 17, 46), told = admit(1.3 * R / size, see);
        if (e > 0 && edge > 0 && told) { const b = S.block(x, y, z, size, key & 2047); left = 1 - told * edge * (unit(b) < (lean ? 0.62 : 0.36) ? (lean ? 0.34 : 0.46) * unit(b, 10) ** 1.4 : 0.03 * unit(b, 10)); }
        const wall = foot + face * (1 - (1 - t) ** (1 + 0.8 * least / run)) * full * left, cap = e > run && !lean ? Math.min(0.06 * high, 0.5 * (e - run)) * left : 0;
        const h = (e > 0 ? Math.max(wall + cap, Math.min(lies, foot)) : Math.min(lies, foot)) * seen; if (h <= top) continue;
        top = h; const rock = e > 0 ? 1 : 0; this.stands = rock * seen; this.skirt = (1 - rock) * smooth(0, 6, lies) * seen; this.flat = e > run ? 1 : 0; this.low = clamp(1 - lies / foot); this.heap = 0.25 * foot; this.cone = cone;
      }
    }
    return top;
  }
}
