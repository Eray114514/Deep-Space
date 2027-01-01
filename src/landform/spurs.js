// What water, ice and falling stones make of a slope: spurs with hollows between them, each branching
// into lesser ones that run down its own sides. Every size of them follows the slope that the larger
// ones have left, so that they meet in a tree and none lies across another. The largest lie across the
// crest itself, which makes its peaks and passes. Works on any smooth ground whose slope is known,
// point by point.
import { cellIndex, hash3, place } from './lattice.js';
import { admit, clamp, mix, smooth, unit } from './shape.js';

const TAU = Math.PI * 2, _c = {};
const ease = (t) => t >= 1 ? 1 : 1 - (1 - t) * (1 - t), round = (t, q) => t >= q ? t - q * 0.5 : t * t / (2 * q);
// Sine of t turns, to a thousandth, without a corner anywhere.
const turn = (t) => { t = 2 * (t - Math.round(t)); t = 4 * t * (1 - Math.abs(t)); return 0.225 * (t * Math.abs(t) - t) + t; };

// Towards the edges of the cube's faces its cells are narrow and stand aslant: a wave may reach no further
// than the block it asks. The square of that, in cells.
export function span(x, y, z) { const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z), mid = Math.max(Math.min(ax, ay), Math.min(Math.max(ax, ay), az)); return Math.min(2.1, 2.62 * (1 - mid * mid)); }

// Waves across a direction, held in phase cell by cell, and the same for a direction and its opposite:
// so they run on over a crest, where the way down turns round.
export class Combs {
  constructor(R, length, salt) {
    this.length = length; this.f = R / length; this.cells = Math.max(4, Math.round(Math.PI / 2 * R / (length * 0.74))); this.salt = salt; this.share = (this.cells / (Math.PI / 2)) ** 2;
    this.face = -1; this.i = this.j = 0; this.at = new Float64Array(80); this.c = this.s = 0;
  }

  // The cosine and sine of the phase for the unit tangent t, in c and s. `wide` is the square of how many
  // cells one reaches.
  find(x, y, z, at, tx, ty, tz, wide) {
    const N = this.cells, I = Math.round(at.s * N) - 2, J = Math.round(at.t * N) - 2, a = this.at;
    if (this.face !== at.f || this.i !== I || this.j !== J) {
      this.face = at.f; this.i = I; this.j = J;
      for (let q = 0, o = 0; q < 4; q++) for (let p = 0; p < 4; p++, o += 5) {
        const k = cellIndex(N, at.f, I + p, J + q); if (k < 0) { a[o] = 9; continue; }
        const f = Math.floor(k / (N * N)), rest = k - f * N * N, j = Math.floor(rest / N), h = hash3(k, N, this.salt);
        place(f, (rest - j * N + 0.5 + ((h & 32767) / 32768 - 0.5) * 0.7) / N, (j + 0.5 + ((h >>> 15 & 32767) / 32768 - 0.5) * 0.7) / N, _c); a[o] = _c.x; a[o + 1] = _c.y; a[o + 2] = _c.z; a[o + 3] = h >>> 30 & 1 ? 1 : -1; a[o + 4] = this.f * (0.62 + 0.76 * unit(hash3(h, 5, 11)));    // (evenly spaced, they would be the legs of a centipede)
      }
    }
    const inv = this.share / wide; let cs = 0, sn = 0;
    for (let o = 0; o < 80; o += 5) {
      const dx = x - a[o], dy = y - a[o + 1], dz = z - a[o + 2]; let w = 1 - (dx * dx + dy * dy + dz * dz) * inv; if (w <= 0) continue;
      w *= w * w * a[o + 3]; const p = (dx * tx + dy * ty + dz * tz) * a[o + 4]; cs += w * turn(p + 0.25); sn += w * turn(p);
    }
    const m = 1 / Math.max(0.3, Math.sqrt(cs * cs + sn * sn)); this.c = Math.max(-1, Math.min(1, cs * m)); this.s = sn * m;
  }
}

export class Spurs {
  // `first` the distance from one great spur to the next, metres; each size after it is `ratio` of the
  // one before, and `gain` as high; `strength` the height of the first over that distance; `tree` how far
  // the lesser turn towards the sides of the greater; `flat` how wide floors are against crests; `keen`
  // how sharp crests are, 0 to 1; `fade` how much sooner each size gives out than the one before.
  constructor({ R, salt, first, sizes = 6, ratio = 0.46, gain = 0.46, strength = 0.07, tree = 0.8, flat = 0.26, keen = 0.62, fade = 1.2 }) {
    Object.assign(this, { R, gain, strength, tree, flat, keen, fade }); this.waves = [];
    for (let k = 0, l = first; k < sizes; k++, l *= ratio) this.waves.push(new Combs(R, l, salt + 6007 * (k + 1)));
    this.gx = this.gy = this.gz = 0; this.crest = 0; this.rough = 0; this.clear = 0;
  }

  // Metres to add at a point (its cell in `at`). (gx, gy, gz) is how the ground climbs, metres a metre;
  // (nx, ny, nz) the line, either way along it, that its sides fall away on: the greatest lie by that, and
  // (sx, sy, sz) is where all lesser ones begin to look for the way down. Leaves the slope as it is then in
  // gx, gy, gz; in `crest` where between floor and crest of the greater ones the point lies, -1 to 1; and in
  // `rough` the mean square of the slopes too small for `see`; `clear` is how steep it is by those that can be told
  // well: what is only just seen would lie on a picture in soft spots.
  carve(x, y, z, at, gx, gy, gz, nx, ny, nz, sx, sy, sz, see, much = 1) {
    const { waves } = this; let sum = 0, target = 0, crest = 0, all = 0, rough = 0, bx = gx, by = gy, bz = gz, weight = 1, mask = 1, amp = this.strength * waves[0].length * much;
    const low = mix(0.38, 1, smooth(0.02, 0.27, Math.sqrt(sx * sx + sy * sy + sz * sz)));    // (a pass is not cut as deep as the valleys on both sides of it: the crest runs on)
    const wide = span(x, y, z);
    for (let i = 0; i < waves.length; i++) {
      const g = waves[i], lod = admit(g.f, see), steep = 4.4 * amp / g.length; sum += amp * target * (1 - mask);
      if (lod > 0 && mask > 0) {
        // (where the slopes left by the larger ones cancel there is no way down, and none can form)
        const vx = i ? sx : nx, vy = i ? sy : ny, vz = i ? sz : nz, l = Math.sqrt(vx * vx + vy * vy + vz * vz + 1e-18), q = 1 / l, tx = (y * vz - z * vy) * q, ty = (z * vx - x * vz) * q, tz = (x * vy - y * vx) * q, held = lod * (i ? smooth(0.04, 0.26, l) : low), m = mask * held; g.find(x, y, z, at, tx, ty, tz, wide);
        const c = g.c, d = -g.s * TAU / g.length * amp, wave = c + (1 - 2 * Math.acos(c) / Math.PI - c) * this.keen, on = held * smooth(0, 0.2, mask), b = d * this.tree * on; sum += amp * m * wave;
        gx += d * tx * m; gy += d * ty * m; gz += d * tz * m; const told = admit(g.f, 0.4 * see), e = d * m * told / lod; bx += e * tx; by += e * ty; bz += e * tz; sx += b * tx; sy += b * ty; sz += b * tz; target = mix(target, wave, m);
        rough += (1 - told) * mask * steep * steep; mask = Math.max(0, Math.pow(mask, this.fade) * mix(0.72, ease(round(Math.abs(g.s) * 1.7, mix(this.flat, 0.1, clamp(0.5 + 2.5 * c)))), on) - 0.004);
      } else { rough += mask * steep * steep; mask = Math.max(0, Math.pow(mask, this.fade) * 0.72 - 0.004); }
      crest += weight * target; all += weight; weight *= 0.5; amp *= this.gain;
    }
    this.gx = gx; this.gy = gy; this.gz = gz; this.crest = clamp(crest / all, -1, 1); this.rough = rough; this.clear = Math.sqrt(bx * bx + by * by + bz * bz); return sum;
  }
}
