// Relief finer than a valley: gullies steered down the slope, and the joints
// and beds of bare rock. Each works in metres of height from a direction on
// the sphere, and keeps the lattice cell it last touched.
import { cellIndex, hash3, place } from './lattice.js';

const _c = {};

// Sine of t turns, to a thousandth, without a corner anywhere.
function wave(t) { t = 2 * (t - Math.round(t)); t = 4 * t * (1 - Math.abs(t)); return 0.225 * (t * Math.abs(t) - t) + t; }

export class Stripes {
  constructor(R, length, wide, salt) {
    this.length = length; this.cells = Math.max(4, Math.round(Math.PI / 2 * R / (length * wide))); this.f = R / length; this.salt = salt;
    this.face = -1; this.i = 0; this.j = 0; this.centres = new Float64Array(48); this.inv = 1 / (1.6 * Math.PI / 2 / this.cells) ** 2;
    this.c = 0; this.s = 0;
  }

  // Waves across the direction t, held in phase cell by cell; leaves the
  // cosine and sine of the phase in c and s. `agree`: the share of the cells about
  // a place that have to agree on it, or else the waves are lower there: one that ends
  // between them would do so at its full height.
  at(x, y, z, at, tx, ty, tz, agree = 0) {
    const N = this.cells, I = Math.round(at.s * N) - 2, J = Math.round(at.t * N) - 2, c = this.centres;
    if (this.face !== at.f || this.i !== I || this.j !== J) {
      this.face = at.f; this.i = I; this.j = J;
      for (let b = 0, o = 0; b < 4; b++) for (let a = 0; a < 4; a++, o += 3) {
        const k = cellIndex(N, at.f, I + a, J + b); if (k < 0) { c[o] = 9; continue; }
        const f = Math.floor(k / (N * N)), rest = k - f * N * N, jj = Math.floor(rest / N), h = hash3(k, N, this.salt);
        place(f, (rest - jj * N + 0.5 + ((h & 65535) / 65536 - 0.5) * 0.7) / N, (jj + 0.5 + ((h >>> 16) / 65536 - 0.5) * 0.7) / N, _c);
        c[o] = _c.x; c[o + 1] = _c.y; c[o + 2] = _c.z;
      }
    }
    const k = this.f, inv = this.inv; let cs = 0, sn = 0, all = 0;
    for (let o = 0; o < 48; o += 3) {
      const dx = x - c[o], dy = y - c[o + 1], dz = z - c[o + 2]; let w = 1 - (dx * dx + dy * dy + dz * dz) * inv; if (w <= 0) continue;
      w *= w * w; all += w; const p = (dx * tx + dy * ty + dz * tz) * k + 0.25; cs += w * wave(p + 0.25); sn += w * wave(p);
    }
    const size = Math.sqrt(cs * cs + sn * sn), m = (size < agree * all ? 1 - (1 - size / (agree * all)) ** 2 : 1) / Math.max(0.3, size); this.c = Math.max(-1, Math.min(1, cs * m)); this.s = sn * m;
  }
}

// Beds of rock, hard and soft by turns, at a height of t beds. Returns how
// far the ground moves, in beds: a bench above, a cliff below.
export function outcrop(t, seed) {
  // most beds are soft and hardly show, and a few stand out as cliffs: all alike they would be a comb
  const i = Math.floor(t), u = t - i, h = hash3(i, seed, 71), centre = 0.32 + 0.36 * (h & 255) / 255, width = 0.10 + 0.20 * (h >>> 8 & 255) / 255, own = (h >>> 16 & 255) / 255, hard = 0.06 + 1.14 * own * own * own;
  let s = (u - centre + width) / (2 * width); s = s < 0 ? 0 : s > 1 ? 1 : s;
  return hard * (s * s * (3 - 2 * s) - u);
}

// Rock that parts along planes, t apart: flat between them, a drop at each,
// deep at a few of them and hardly to be seen at the rest.
// `blur` is the narrowest drop a grid can show, in the same measure.
export function parting(t, seed, blur) {
  const i = Math.floor(t), u = t - i, h = hash3(i, seed, 97), centre = 0.25 + 0.5 * (h & 255) / 255, width = Math.min(0.24, Math.max(blur, 0.04 + 0.10 * (h >>> 8 & 255) / 255)), own = (h >>> 16 & 255) / 255, hard = 0.08 + 1.12 * own * own * own;
  const s = (u - centre + width) / (2 * width);
  return hard * ((s < 0 ? 0 : s > 1 ? 1 : s) - u);
}
