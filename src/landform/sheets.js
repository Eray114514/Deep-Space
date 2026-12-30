// The plains of a world of lava, laid down in sheets: each came in one outpouring, has one age and one
// tone, and stops at a lobed edge against the next. Some were broken up again by lesser ones.
import { hash3 } from './lattice.js';
import { admit, mix, smooth, unit } from './shape.js';
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';

const BENT = [0.30, 0.125, 0.052, 0.022, 0.0095, 0.004], OFTEN = [1.15, 3.4, 10.3, 31, 93, 280];
const SOOT = [0, 0.30, 0.42, 0.34, 0.26, 0.20];    // how much dust and ash there is at each size
const HILLS = [0, 0.15, 0.078, 0.038, 0.018, 0.008], PLAIT = [0, 1, 0.24, 0.08, 0.03, 0.012], WAY = [0, 0, 1.2, -0.9, 1.1, 0.8, -1.2, 0.9];    // how high the hills are, how a ridge is plaited, and which way an edge is pushed
const PRESSED = 6500;                             // how wide the ridges are that a sheet was pressed into as it sank, metres
const ids = new Int32Array(27), far = new Float64Array(27); let count = 0, one = 0, gap = 0;
// The bodies nearest to a point, one in every cell: the first, and all that are hardly further off than it, by
// `wide` at most; and in `gap` how much further the second is, or `wide`.
function nearest(x, y, z, key, wide) {
  const i0 = Math.floor(x), j0 = Math.floor(y), k0 = Math.floor(z), u = x - i0, v = y - j0, w = z - k0; let first = 9, most = 9; count = 0;
  for (let k = -1; k <= 1; k++) {
    const dz = k < 0 ? w + 0.1 : k > 0 ? 1.1 - w : 0; if (dz * dz > most) continue; const i1 = i0 + 1619 * (k0 + k), j1 = j0 - 971 * (k0 + k);
    for (let j = -1; j <= 1; j++) {
      const dy = j < 0 ? v + 0.1 : j > 0 ? 1.1 - v : 0, dd = dz * dz + dy * dy; if (dd > most) continue;
      for (let i = -1; i <= 1; i++) {
        const dx = i < 0 ? u + 0.1 : i > 0 ? 1.1 - u : 0; if (dd + dx * dx > most) continue;
        const n = hash3(i1 + i, j1 + j, key), a = i + 0.1 + 0.8 * unit(n) - u, b = j + 0.1 + 0.8 * unit(n, 10) - v, c = k + 0.1 + 0.8 * unit(n, 20) - w, d = a * a + b * b + c * c;
        if (d >= most) continue; ids[count] = n; far[count++] = d; if (d < first) { first = d; one = n; most = (Math.sqrt(d) + wide) ** 2; }
      }
    }
  }
  const from = Math.sqrt(first); let left = 0; gap = wide;
  for (let i = 0; i < count; i++) { const q = Math.sqrt(far[i]) - from; if (q >= wide) continue; if (ids[i] !== one && q < gap) gap = q; ids[left] = ids[i]; far[left++] = q; } count = left;
}
// What `of` says of them, those that lie within `wide` of being the nearest mixed as they near it.
function mixed(wide, of) { if (count === 1) return of(one); let sum = 0, all = 0; for (let i = 0; i < count; i++) { const q = 1 - far[i] / wide; if (q <= 0) continue; sum += q * q * of(ids[i]); all += q * q; } return sum / all; }

export class Sheets {
  // `often` how many lie along the radius; `dark` the share that is young.
  constructor({ seed, R, often = 3, dark = 0.4 }) {
    this.nA = new TerrainSimplex(makeRng(seed + ':sheets:A')); this.nB = new TerrainSimplex(makeRng(seed + ':sheets:B')); this.salt = Math.floor(makeRng(seed + ':sheets:1')() * 0x7fffffff);
    Object.assign(this, { R, often, from: 1 - dark }); this.young = this.high = this.soot = this.hills = this.rust = 0;
  }

  // Leaves in `young` how fresh the lava is, 0 to 1, in `soot` how much ash lies on it, about 0, in `rust` how far it has rusted, in `high` how
  // thick it is, metres, and in `hills` how high the country stands under it, about 0.
  find(x, y, z, see) {
    const { nA, nB, R, often: F } = this; let u = 0, v = 0, w = 0, line = 0, stands = 0, soot = 0, hills = 0, rust = 0;
    for (let k = 0; k < 6; k++) {
      const f = F * OFTEN[k], on = admit(f, see); if (!on) break; const m = on * BENT[k], a = (k & 1 ? nB : nA).noise(x * f + k, y * f, z * f); soot += on * SOOT[k] * a; hills += on * HILLS[k] * a;
      if (k < 2) { const b = (k & 1 ? nA : nB).noise(x * f, y * f + k, z * f); u += m * a; v += m * b; w += m * 0.7 * (a - b); if (k) { line = a; stands = smooth(0.02, 0.45, b); } else rust = b; } else { u += m * WAY[k] * a; v += m * WAY[k + 1] * a; w += m * WAY[k + 2] * a; line += on * PLAIT[k] * a; }
    }
    this.hills = hills; this.rust = smooth(0.12, 0.80, 0.9 * rust + 0.8 * soot);
    this.soot = soot;
    const fine = admit(R / 3200, see), px = x * F + u, py = y * F + v, pz = z * F + w, from = this.from, tone = (n) => smooth(from - 0.22, from + 0.22, unit(n, 7)) * (0.65 + 0.35 * unit(n, 15)) + 0.20 * unit(n, 3), thick = (n) => 90 * unit(n, 18);
    let soft = F * Math.max(0.6 / see, 110 / R), low = fine ? Math.max(soft, F * 700 / R) : soft; nearest(px, py, pz, this.salt, low); const own = one, rim = gap / low; let young = mixed(soft, tone), high = fine && mixed(low, thick);
    if (rim > 0 && unit(own, 1) < 0.62) { // broken up by lesser ones
      const G = 3.1, laid = (n) => unit(n, 5) < 0.42, under = young; soft *= G; low *= G; nearest(px * G + 0.7 * v, py * G - 0.7 * u, pz * G, this.salt + 77, low);
      young = mix(young, mixed(soft, (n) => laid(n) ? tone(n) : under), smooth(0, 1, rim)); if (fine) high += 0.7 * smooth(0, 1, rim) * mixed(low, (n) => laid(n) ? thick(n) : 0);
    }
    this.young = young; this.high = fine * high;
    const bent = admit(R / 9000, see); if (bent && stands > 0) { const q = Math.abs(line) / (PRESSED / R * F * OFTEN[1] * 1.7); if (q < 4) this.high += bent * stands * (90 * (1 - smooth(0, 4, q)) + 130 * (1 - smooth(0, 1, q))); }
  }
}
