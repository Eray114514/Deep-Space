// Salt pans. Water once gathered in the low places of a dry world and went into the
// air again, and left them level and white. What stands higher stays as it is,
// for a shore, for capes and for islands. Here and there a hand of brine is left on the
// salt, too shallow for a wave.
import { TerrainSimplex } from '../terrain-noise.js';
import { makeRng } from '../rng.js';
import { Bed, REACH } from './bed.js';
import { locate } from './lattice.js';
import { admit, clamp, mix, smooth, unit, upper } from './shape.js';

const STRIDE = 7, X = 0, WIDE = 3, LEVEL = 4, WET = 5, TURN = 6;
const FALL = 0.035;                               // how gently its shore goes down where the country does; further out it is cut off steeply, or it would dam up a canyon

export class Pans {
  // `heightAt(x, y, z, see)` is the ground before any of this. `share` of the places that could have a pan do.
  constructor({ seed, R, heightAt, share = 0.4, apart = 90000, wet = 0.5 }) {
    const rng = makeRng(seed + ':pans'), n = Math.max(3, Math.round(Math.PI / 2 * R / apart)), cell = Math.PI / 2 / n; this.R = R; this.noise = new TerrainSimplex(rng); this.at = {}; this.salt = this.wet = 0; this.low = 0; this.fringe = 0; this.pale = 1;
    this.heightAt = heightAt; this.known = new Map();
    this.bed = new Bed({ n, per: 1, stride: STRIDE, most: 9, salt: Math.floor(rng() * 0x7fffffff), make: (a, w, p, h, h2, h3) => {
      // they lie together, where a whole country drains into itself: a few wide ones among many small, and next to none elsewhere
      const gather = smooth(0.02, 0.42, this.noise.noise(p.x * 2.3 + 31, p.y * 2.9, p.z * 2.3)); if (unit(h, 18) >= share * (0.05 + 1.45 * gather)) return 0;
      a[w] = p.x; a[w + 1] = p.y; a[w + 2] = p.z; a[w + WIDE] = Math.min(0.40 * cell, (3600 + (7000 + 27000 * gather) * unit(h2) ** 6) / R); a[w + LEVEL] = NaN; a[w + WET] = clamp(wet + 1.1 * (unit(h2, 10) - 0.5)); a[w + TURN] = 40 * unit(h2, 20);
      return Math.min(REACH * cell, 1.6 * a[w + WIDE]);
    } });
  }

  // How high the salt lies in the pan written at a[w], or far below everything where the country is too rough for
  // one. (Not while a list is being made: it asks for the ground, which has lists of its own.)
  level(a, w) {
    const px = a[w], py = a[w + 1], pz = a[w + 2], wide = a[w + WIDE], key = px + 3 * py + 7 * pz; let level = this.known.get(key); if (level !== undefined) return level;
    const flat = Math.abs(py) < 0.8, q = 1 / (flat ? Math.hypot(px, pz) : Math.hypot(py, pz)), ex = flat ? pz * q : 0, ey = flat ? 0 : -pz * q, ez = flat ? -px * q : py * q, fx = py * ez - pz * ey, fy = pz * ex - px * ez, fz = px * ey - py * ex, all = [];
    for (let i = 0; i < 25; i++) {
      const r = wide * Math.sqrt((i + 0.5) / 25), t = i * 2.399963, c = r * Math.cos(t), v = r * Math.sin(t), x = px + c * ex + v * fx, y = py + c * ey + v * fy, z = pz + c * ez + v * fz, l = 1 / Math.hypot(x, y, z);
      all.push(this.heightAt(x * l, y * l, z * l, 6 / wide));
    }
    all.sort((u, v) => u - v); level = all[17] - all[4] > Math.min(620, 0.06 * wide * this.R) ? -1e9 : all[14];     // (not across the edge of a canyon)
    this.known.set(key, level); return level;
  }

  // Ask before the ground itself is asked for: finding a pan's level reads the ground.
  find(x, y, z) { locate(x, y, z, this.at); const { bed } = this; bed.find(this.at); for (let i = bed.count, w = bed.from; i > 0; i--, w += STRIDE) if (Number.isNaN(bed.data[w + LEVEL])) bed.data[w + LEVEL] = this.level(bed.data, w); }

  // The ground h at a place with what a pan makes of it. Leaves in salt how far it is one, in wet how much
  // water stands on it, in fringe how near its shore is on dry land, and in pale how clean it is: the wide ones
  // are renewed by every flood and are the whitest, the small lie under the dust of the country.
  lay(h, x, y, z, see) {
    this.salt = this.wet = this.fringe = 0; const { bed, noise, R } = this;
    for (let i = bed.count, w = bed.from, a = bed.data; i > 0; i--, w += STRIDE) {
      const dx = x - a[w + X], dy = y - a[w + X + 1], dz = z - a[w + X + 2], wide = a[w + WIDE], d = Math.sqrt(dx * dx + dy * dy + dz * dz) / wide; if (d >= 1.6 || a[w + LEVEL] < -1e8) continue;
      const f = 1.7 / wide, own = a[w + TURN], u = d * (1 + 0.24 * noise.noise(x * f + own, y * f, z * f) + 0.10 * admit(4 * f, see) * noise.noise(x * f * 4, y * f * 4 + own, z * f * 4)), out = Math.max(0, u - 0.84), cut = Math.max(0, out - 0.12), level = a[w + LEVEL] - wide * R * (FALL * out * smooth(0, 0.35, out) + 1.3 * cut * cut);
      if (h > level + 40) continue;
      // the floor lies level to a hand's breadth over kilometres, and water stands where it is lowest
      const inside = 1 - smooth(0.80, 0.94, u); let swell = 0;
      if (inside > 0) { const g = R / 2600, k = R / 340; swell = 0.9 * noise.noise(x * f * 1.3 + 9, y * f * 1.3 + own, z * f * 1.3) + 0.55 * admit(g, see) * noise.noise(x * g, y * g + own, z * g) + 0.28 * admit(k, see) * noise.noise(x * k, y * k, z * k + own) + 1.5 * (1 - 2 * a[w + WET]) + 1.6 * smooth(0.45, 0.85, u); }
      const dry = clamp(0.5 + 2.2 * swell), floor = level + (inside > 0 ? inside * 0.16 * Math.max(0, swell) : 0), deep = floor - h, laid = smooth(-0.4, 1.2, deep) * inside;
      if (laid > this.salt) { this.salt = laid; this.pale = 0.2 + 0.8 * smooth(9000 / R, 24000 / R, wide); this.wet = (1 - dry) * smooth(0.4, 2.5, deep) * inside; }
      this.fringe = Math.max(this.fringe, (1 - smooth(0, 14, h - level)) * smooth(1.02, 0.9, u) * (1 - laid));
      h = upper(h, floor, 1.2);
    }
    return h;
  }
}
