// Valleys where a shell of ice was pulled apart: some branch, all are wide in one place and all but shut in
// another, and neither wall takes any notice of the other. A wall is one cliff over the long slope of what
// fell from it, or, for a stretch, two, where a slab as long as a town let go and stopped half way. Blocks of
// ice lie about its foot, the largest nearest.
import { F, bitten, flank } from './flank.js';
import { grain } from './grain.js';
import { hash3 } from './lattice.js';
import { admit, clamp, mix, smooth, unit } from './shape.js';
import { ACROSS, ALONG, BEND, EDGE, HALF, KEY, LONG, OWN, PX, PY, PZ, Q, U, V, meets } from './strip.js';
import { makeRng } from '../rng.js';

const DEEP = OWN, STRIDE = OWN + 1;
const REACH = 2.1;                                // how far out from under its brink a wall comes, in depths
const CLIFF = 0.13, HEAD = 0.20;                  // the share of that which is cliff, and which is worked over in the cliff's own measure
const BLOCKS = [1300, 520, 190, 70], SHARE = [0.35, 0.7, 1, 1];    // how far apart, metres, and how many of the places are taken

// Blocks of ice that lie as they fell, one to a cell at most: how high the highest is here, in cells, and in
// `side` how near its edge. `much` is the share of the cells that have one.
let side = 0;
function heap(u, v, key, much) {
  const i0 = Math.floor(u), j0 = Math.floor(v); let top = 0; side = 0;
  for (let j = j0 - 1; j <= j0 + 1; j++) for (let i = i0 - 1; i <= i0 + 1; i++) {
    const h = hash3(i, j, key), grown = smooth(0, 0.12, much - unit(h)); if (grown <= 0) continue; const g = hash3(h, 3, key), a = u - i - 0.25 - 0.5 * unit(h, 10), b = v - j - 0.25 - 0.5 * unit(h, 20), t = unit(g) * Math.PI, c = Math.cos(t), s = Math.sin(t);
    const long = 0.20 + 0.42 * unit(g, 10) ** 2, wide = long * (0.45 + 0.5 * unit(g, 20)), p = (a * c + b * s) / long, q = (b * c - a * s) / wide, x = 1 - Math.max(Math.abs(p), Math.abs(q), 0.72 * (Math.abs(p + 0.3) + Math.abs(q - 0.2))); if (x <= 0) continue;
    const high = grown * wide * (0.42 + 0.5 * unit(h, 5)) * (1 + 0.75 * p * (unit(g, 15) - 0.2)) * Math.min(1, x / 0.13); if (high > top) { top = high; side = 1 - smooth(0.10, 0.20, x); }
  }
  return top;
}

export class Chasms {
  // `rifts` are the strips that run on through, `per` numbers each; some get a branch.
  constructor({ seed, R, rifts, per, deepAt }) {
    const rng = makeRng(seed + ':chasms:1'), n = rifts.length / per, out = []; this.R = R;
    for (let i = 0; i < n; i++) {
      const w = i * per, a = new Float64Array(STRIDE); a.set(rifts.subarray(w, w + OWN)); a[DEEP] = rifts[w + deepAt]; a[EDGE] = 2.6 * a[HALF] + REACH * a[DEEP] / R; out.push(a);
      for (let k = rng() < 0.7 ? 1 + Math.floor(1.6 * rng()) : 0; k > 0; k--) { // leaves it at a slant, and dies out
        const u = a[LONG] * (1.3 * rng() - 0.65), v = a[BEND] * u * u, lean = 2 * a[BEND] * u, on = rng() < 0.5 ? 1 : -1, up = rng() < 0.5 ? 1 : -1, t = 0.5 + 0.6 * rng(), long = a[LONG] * (0.24 + 0.24 * rng()), b = new Float64Array(STRIDE);
        const at = (n, u, v) => a[n] + u * a[ALONG + n] + v * a[ACROSS + n], du = on * Math.cos(t), dv = up * Math.sin(t) + lean * on * Math.cos(t), p = [0, 1, 2].map((n) => at(n, u + 0.92 * long * du, v + 0.92 * long * dv)), m = 1 / Math.hypot(...p); for (let n = 0; n < 3; n++) p[n] *= m;
        let x = du * a[ALONG] + dv * a[ACROSS], y = du * a[ALONG + 1] + dv * a[ACROSS + 1], z = du * a[ALONG + 2] + dv * a[ACROSS + 2]; const d = x * p[0] + y * p[1] + z * p[2]; x -= d * p[0]; y -= d * p[1]; z -= d * p[2]; const q = 1 / Math.hypot(x, y, z); x *= q; y *= q; z *= q;
        b.set([p[0], p[1], p[2], x, y, z, p[1] * z - p[2] * y, p[2] * x - p[0] * z, p[0] * y - p[1] * x]); b[LONG] = long; b[HALF] = a[HALF] * (0.34 + 0.3 * rng()); b[BEND] = (rng() - 0.5) * 1.5; b[KEY] = Math.floor(rng() * 1e9); b[DEEP] = a[DEEP] * (0.55 + 0.3 * rng()); b[EDGE] = 2.6 * b[HALF] + REACH * b[DEEP] / R; out.push(b);
      }
    }
    this.data = new Float64Array(out.length * STRIDE); out.forEach((a, i) => this.data.set(a, i * STRIDE)); this.cliff = this.floor = this.face = this.slab = 0;
  }

  // What is left standing of a wall `e` inside its brink, 1 at the brink and 0 out on the floor, and in this.face how
  // bare it is. `run` is how far along the valley, and `side` which wall.
  wall(e, along, foot, key, side, D, see) {
    this.face = 0; const { R } = this, wallKey = key + 12 + side, headKey = key + 15 + side, short = foot * HEAD; const out = 1 - smooth(2.2 * foot, 3.2 * foot, e); if (out <= 0) return 0;
    e += smooth(-0.6 * foot, -0.3 * foot, e) * (foot * 0.7 * bitten(along, wallKey, see * foot) + 1.2 * short * bitten(along / HEAD, headKey, see * short)); const t = e / foot; if (t <= 0) return 1;
    // the slab: where one let go, how wide it is, and how far down it stopped
    const slab = smooth(0.10, 0.34, grain(along * 0.21, side + 7.5, key + 7)), size = 0.20 + 0.22 * unit(key, 4) + 0.24 * grain(along * 0.33, side + 8.5, key + 8), drop = 0.34 + 0.24 * grain(along * 0.17, side + 9.5, key + 9), sheer = 0.52 + 0.30 * grain(along * 0.29, side + 11.5, key + 10);
    const last = CLIFF + size, whole = sheer * step(t) + (1 - sheer) * scree(t - CLIFF * 0.7), split = drop * step(t) - 0.10 * smooth(CLIFF, last, t) * (1 - smooth(last, last + 0.04, t)) + (1 - drop) * (0.62 * (t > last ? step(t - last) : 0) + 0.38 * scree(t - last - CLIFF * 0.7));
    const face = Math.max(1 - smooth(CLIFF, CLIFF + 0.05, t), slab * smooth(last - 0.01, last + 0.02, t) * (1 - smooth(last + CLIFF, last + CLIFF + 0.05, t))); let left = 1 - mix(whole, split, slab);
    if (face > 0) { const on = admit(R / 60, see); if (on > 0) { const l = left * D / 95 + 0.5 * grain(along * 4, side + 3.5, key + 11), i = Math.floor(l), hard = unit(hash3(i, key, 29)); left += on * smooth(0, 0.012, t) * face * 95 / D * 0.7 * hard * (smooth(0.36, 0.64, l - i) - (l - i)); } }   // (in beds)
    if (t < 1) { flank(along, 1 - t, wallKey, see * foot); left += F.rise * Math.min(foot * R / D, 0.8); }
    if (t < HEAD) { flank(along / HEAD, 1 - t / HEAD, headKey, see * short, 0, 2.2); left += F.rise * Math.min(short * R / D, 0.5); }
    this.face = face * smooth(0, 0.02, t); this.slab = slab; return out * Math.max(0, Math.min(1, left));
  }

  // Metres down into one; how much of its wall stands bare goes to `cliff`, and how far down it is to `floor`.
  at(x, y, z, see) {
    let deep = 0; this.cliff = this.floor = 0; const a = this.data, { R } = this;
    for (let w = 0; w < a.length; w += STRIDE) {
      Q[PX] = x; Q[PY] = y; Q[PZ] = z; if (!meets(a, w)) continue; if (x * a[w] + y * a[w + 1] + z * a[w + 2] < 0) continue;
      const half = a[w + HALF], u = Q[U], s = u / a[w + LONG], key = a[w + KEY], run = u / half, taper = 1 - s * s; if (taper < 0.031) continue;
      // which way it wanders; it goes by short straight pieces, as the shell parted
      const way = run + 0.35 * grain(run * 1.3, 4.5, key), v = Q[V] + half * (0.55 * grain(way * 0.31, 0.5, key) + 0.22 * grain(way * 0.83, 1.5, key)), D = a[w + DEEP] * Math.min(1, 1.6 * (taper - 0.03)) * (0.86 + 0.34 * grain(run * 0.4, 6.5, key + 3)), foot = REACH * a[w + DEEP] / R, along = u / foot;
      const some = admit(2.4 / half, see), more = admit(7 / half, see), open = 0.62 + 0.30 * grain(run * 0.27, 9.5, key + 4), base = Math.pow(taper, 0.7) * half; let left = 1, face = 0, slab = 0;
      for (let k = 0; k < 2; k++) { // how far off this wall stands, and what there is of it
        const side = k * 91, room = base * clamp(open + 0.95 * grain(way * 0.42, side + 1.5, key + 1) + 0.30 * grain(way * 1.15, side + 2.5, key + 2), 0.10, 1.7) + half * (some * 0.10 * (0.5 - Math.abs(2 * grain(way * 2.9, side + 3.5, key + 5))) + more * 0.045 * grain(way * 8.3, side + 5.5, key + 6));
        const e = room + (k ? v : -v), stands = this.wall(e, along, foot, key, side, D, see); left = k ? 1 - (1 - left) * (1 - stands) : stands; if (stands >= 1) { left = 1; break; } face = Math.max(face, this.face); if (stands > 0.02) slab = Math.max(slab, this.slab);
      }
      if (left >= 1) continue; let d = D * (1 - left), edges = 0;
      // what broke off lies below, thickest where a piece of the wall is missing; and here and there out on the floor
      const under = 1 - face, lying = under * smooth(0.52, 0.30, left) * (0.07 + 0.75 * smooth(0.005, 0.12, left)) * smooth(-0.35, 0.40, grain(along * 0.8, 13.5, key + 13) + 0.4 * slab);
      if (lying > 0.02) for (let k = 0; k < BLOCKS.length; k++) { const m = BLOCKS[k], on = admit(3 * R / m, see); if (!on) break; const held = smooth(2, 3.2, D / m); if (!held) continue; const up = on * held * m * heap(u * R / m, v * R / m, key + 40 + k, lying * SHARE[k]) * smooth(0.02, 0.12, lying); if (up > 0) { d -= up; edges = Math.max(edges, on * held * side); } }
      if (d > deep) { deep = d; this.cliff = Math.max(face, 0.7 * edges); this.floor = smooth(0.30, 0.04, left); }
    }
    return deep;
  }
}
const scree = (q) => 1 - Math.exp(-2.6 * Math.max(0, q)), step = (q) => 1 - Math.max(0, 1 - q / CLIFF) ** 1.7;
