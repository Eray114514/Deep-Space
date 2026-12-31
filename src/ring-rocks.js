import { ringProfile, readProfile } from './ring-profile.js';

// Every rock of a ring, worked out from the place it has in a lattice. Nothing is
// stored: the shaders (ring-optics.js) and this file come to the same rock from the
// same whole numbers, so that what is seen, what is struck and what is broken agree.
// Lengths are in metres. The lattice runs round the planet: i outward, j along.

//            cell   radius, from - to   half depth
export const SIZES = [
  { cell: 540, small: 24, large: 108, deep: 250 },
  { cell: 130, small: 8.0, large: 26, deep: 330 },
  { cell: 43, small: 2.7, large: 8.5, deep: 340 },
  { cell: 14.6, small: .9, large: 2.9, deep: 330 },
  { cell: 5.0, small: .30, large: 1.0, deep: 300 },
  { cell: 1.85, small: .09, large: .33, deep: 170 },
];
export const REACH = 192;      // cells to either side of the eye that the shaders draw
export const DEPTH = 280;      // metres in which the haze of the ring thins out to 1/e
export const SKEW = 2.3;       // how much rarer the large ones are than the small ones
// Streaks in which the rocks crowd together: outward and along, in metres, and how strongly.
export const STREAKS = [
  { a: 5200, b: 52000, tilt: .16, share: .40 },
  { a: 1300, b: 6200, tilt: .30, share: .85 },
  { a: 290, b: 1150, tilt: .42, share: 1.35 },
  { a: 70, b: 230, tilt: .42, share: 1.30 },
  { a: 19, b: 42, tilt: .35, share: .90 },
  { a: 5.3, b: 8.1, tilt: .25, share: .70 },
];
export const ROCK_STREAKS = 3; // the finer ones only stir the haze

export const BLOCK = 8;        // cells along each side of a block of them

const TAU = Math.PI * 2, words = new Uint32Array(4);

// Four well stirred words out of four (Jarzynski and Olano's pcg4d).
export function stir(a, b, c, d, out = words) {
  let x = (Math.imul(a, 1664525) + 1013904223) >>> 0, y = (Math.imul(b, 1664525) + 1013904223) >>> 0;
  let z = (Math.imul(c, 1664525) + 1013904223) >>> 0, w = (Math.imul(d, 1664525) + 1013904223) >>> 0;
  x = (x + Math.imul(y, w)) >>> 0; y = (y + Math.imul(z, x)) >>> 0; z = (z + Math.imul(x, y)) >>> 0; w = (w + Math.imul(y, z)) >>> 0;
  x = (x ^ x >>> 16) >>> 0; y = (y ^ y >>> 16) >>> 0; z = (z ^ z >>> 16) >>> 0; w = (w ^ w >>> 16) >>> 0;
  x = (x + Math.imul(y, w)) >>> 0; y = (y + Math.imul(z, x)) >>> 0; z = (z + Math.imul(x, y)) >>> 0; w = (w + Math.imul(y, z)) >>> 0;
  out[0] = x; out[1] = y; out[2] = z; out[3] = w;
  return out;
}
const part = (word) => (word >>> 8) / 16777216;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class RingRocks {
  constructor(spec) {
    this.spec = spec;
    this.seed = Math.floor((spec.seed ?? 0) * 1e6) + 17;
    this.span = spec.outerR - spec.innerR;
    this.profile = ringProfile(spec);
    const mid = .5 * (spec.innerR + spec.outerR);
    this.sizes = SIZES.map((s, level) => ({ ...s, level, round: Math.round(TAU * mid / s.cell / 8) * 8 }));
    this.streaks = STREAKS.map((s, k) => ({ ...s, k, round: Math.round(TAU * mid / s.b), climb: Math.round(s.tilt * TAU * mid / s.a) }));
    this.broken = SIZES.map(() => new Map());   // for each size: key -> { level, i, j }
    this.version = 0;
    this.blocks = SIZES.map(() => new Map()); this.beat = 0; this.made = 0;
    this.lane = [0, 0, 0, 0];
    this.found = new Uint32Array(4);
  }

  // (a whole number that a double holds; two rocks that share one are thousands of kilometres apart)
  key(i, j) { return (i % 4194304) * 1073741824 + j; }

  corner(k, ia, ib, x, y) {
    const s = this.streaks[k];
    if (ib >= s.round) { ib -= s.round; ia -= s.climb; } else if (ib < 0) { ib += s.round; ia += s.climb; }
    const h = stir(ia >>> 0, ib >>> 0, 977 + k, this.seed);
    return (part(h[0]) * 2 - 1) * x + (part(h[1]) * 2 - 1) * y;
  }

  // Between -1 and 1, and smooth.
  streak(k, r, turn) {
    const s = this.streaks[k], a = r / s.a + turn * s.climb, b = turn * s.round;
    const ia = Math.floor(a), ib = Math.floor(b), x = a - ia, y = b - ib;
    const u = x * x * (3 - 2 * x), v = y * y * (3 - 2 * y);
    const p = this.corner(k, ia, ib, x, y), q = this.corner(k, ia + 1, ib, x - 1, y);
    const m = this.corner(k, ia, ib + 1, x, y - 1), n = this.corner(k, ia + 1, ib + 1, x - 1, y - 1);
    return 1.7 * ((p + (q - p) * u) * (1 - v) + (m + (n - m) * u) * v);
  }

  // How crowded a place is: 0 for nothing at all, 1 for a thick sheet's usual measure.
  crowd(r, turn) {
    const u = (r - this.spec.innerR) / this.span;
    if (u <= 0 || u >= 1) return 0;
    const tau = readProfile(this.profile, u, this.lane)[3];
    if (tau < .002) return 0;
    let sum = 0;
    for (let k = 0; k < ROCK_STREAKS; k++) sum += this.streaks[k].share * this.streak(k, r, turn);
    return (1 - Math.exp(-tau * 1.1)) * Math.exp(1.1 * sum - .40);
  }

  // What a cell may hold: where, and how large at most. Cheap, and enough to pass over most of them.
  lot(level, i, j) {
    const s = this.sizes[level], h = stir(i, j, level, this.seed, this.found);
    const top = s.small * (s.large / s.small) ** (part(h[2]) ** SKEW);
    return { level, i, j, r: (i + .08 + .84 * part(h[0])) * s.cell, turn: (j + .08 + .84 * part(h[1])) / s.round, top, y: 0, radius: -1, words: null };
  }

  // The rest of it, the first time that it is asked for: false if the cell is empty after all.
  settle(rock) {
    if (rock.radius >= 0) return rock.radius > 0;
    const s = this.sizes[rock.level], h = stir(rock.i, rock.j, rock.level, this.seed, this.found);
    // It is there if its lot is under the crowd of the place, and full grown a little below that.
    const grown = smooth(0, .12, this.crowd(rock.r, rock.turn) - part(h[3]) * 1.15);
    rock.radius = rock.top * grown;
    if (grown <= 0) return false;
    rock.words = stir(h[0], h[1], h[2], h[3], new Uint32Array(4));
    rock.y = (part(rock.words[0]) + part(rock.words[1]) - 1) * s.deep;
    return true;
  }

  /** The rock of a cell, or null: { level, i, j, r, turn, y, radius, words }. */
  at(level, i, j) {
    const round = this.sizes[level].round, rock = this.lot(level, i, ((j % round) + round) % round);
    return this.settle(rock) ? rock : null;
  }

  isBroken(level, i, j) { const gone = this.broken[level]; return gone.size > 0 && gone.has(this.key(i, j)); }

  // Its rock is gone for as long as this ring is loaded.
  break({ level, i, j }) {
    this.broken[level].set(this.key(i, j), { level, i, j });
    this.version++;
  }

  // What one block of the lattice may hold, largest first, found once and kept while it is asked for.
  block(level, bi, bj) {
    const near = this.blocks[level], key = (bi & 2047) << 19 | bj & 524287, kept = near.get(key);
    if (kept && kept.bi === bi && kept.bj === bj) {
      kept.used = this.beat;
      // (cells that turned out empty need no more looking at)
      if ((++kept.asked & 31) === 0) kept.rocks = kept.rocks.filter(rock => rock.radius !== 0);
      return kept.rocks;
    }
    this.made++;
    const list = [];
    for (let j = 0; j < BLOCK; j++) for (let i = 0; i < BLOCK; i++) list.push(this.lot(level, bi * BLOCK + i, bj * BLOCK + j));
    list.sort((a, b) => b.top - a.top);
    near.set(key, { bi, bj, rocks: list, used: this.beat, asked: bi + bj & 31 });
    return list;
  }

  // Makes some of the blocks that the eye is about to want, so that no frame has to make a
  // whole size of them: `ratio` is how many of its radii off a rock is first asked for.
  ahead(r, turn, range, ratio, few = 40) {
    const end = this.made + few;
    // (the small ones are wanted soonest; half of the sizes in one frame, half in the next)
    for (let level = this.sizes.length - 1 - (this.beat & 1); level >= 0; level -= 2) {
      const s = this.sizes[level], reach = s.large * ratio * 1.25;
      if (range > reach + s.deep + 200) continue;
      const wide = s.cell * BLOCK, round = s.round / BLOCK, long = TAU * r / round, j0 = turn * round, dj = reach / long;
      for (let i = Math.max(0, Math.floor((r - reach) / wide)); i <= (r + reach) / wide; i++) for (let j = Math.floor(j0 - dj); j <= j0 + dj; j++) {
        const aside = Math.max(0, i * wide - r, r - (i + 1) * wide), along = Math.max(0, j - j0, j0 - j - 1) * long;
        const least = Math.sqrt(aside * aside + along * along) / ratio / 1.25;
        if (least > s.large) continue;
        const before = this.made, list = this.block(s.level, i, (j % round + round) % round);
        if (this.made === before) continue;
        for (const rock of list) { if (rock.top < least) break; this.settle(rock); }
        if (this.made >= end) return;
      }
    }
  }

  // Once a frame: lets go of blocks that nobody came back to.
  tick() {
    if (++this.beat % 90) return;
    for (const near of this.blocks) for (const [key, kept] of near) if (this.beat - kept.used > 180) near.delete(key);
  }
  forget() { for (const near of this.blocks) near.clear(); }

  // The rocks that a ball of radius `reach` could touch, nearest surface first, without the sizes
  // of which the largest is under `least`. It stands at height
  // `y`, `dx` outward and `dz` along from the place (r, turn) that the rocks are told from.
  near(r, y, turn, reach, out = [], dx = 0, dz = 0, least = 0) {
    out.length = 0;
    const eye = turn * TAU, r1 = r + dx, turn1 = turn + dz / (TAU * r);
    for (const s of this.sizes) {
      if (s.large < least) break;
      const far = reach + s.large * 1.5;
      if (Math.abs(y) > far + s.deep) continue;
      const wide = s.cell * BLOCK, round = s.round / BLOCK, j0 = turn1 * round, dj = far * round / (TAU * r1);
      for (let i = Math.max(0, Math.floor((r1 - far) / wide)); i <= Math.floor((r1 + far) / wide); i++) for (let j = Math.floor(j0 - dj); j <= Math.floor(j0 + dj); j++) {
        for (const rock of this.block(s.level, i, (j % round + round) % round)) {
          if (rock.top < least) break;
          if (Math.abs(rock.r - r1) - rock.top * 1.5 > reach + 1 || !this.settle(rock)) continue;
          if (Math.abs(rock.y - y) - rock.radius * 1.5 > reach || this.isBroken(rock.level, rock.i, rock.j)) continue;
          place(rock, r, eye);
          const d = Math.hypot(rock.x - dx, rock.y - y, rock.z - dz) - rock.radius * 1.5;
          if (d < reach) { rock.gap = d; rock.form = undefined; out.push(rock); }
        }
      }
    }
    return out.sort((a, b) => a.gap - b.gap);
  }
}

// Where a rock stands from the eye's place in the ring: x outward, z along.
export function place(rock, r0, eye) {
  let d = rock.turn * TAU - eye;
  d -= TAU * Math.round(d / TAU);
  const s = Math.sin(.5 * d);
  rock.x = (rock.r - r0) - 2 * rock.r * s * s;
  rock.z = rock.r * Math.sin(d);
  return rock;
}
