import { CELLS, RIBS, ROWS, CHAMBERS, TOP, LOW, TAIL, LIP, LINK, HEIGHT, LINE_ROWS, STEERED, loaded, ribAt, sewn, upper, lower } from './wing.js';

// The canopy's cloth: twelve knots on each of nineteen ribs. Threads between
// them give way when pushed and hold when pulled; the air in the cells keeps
// them apart, the lines keep the whole from leaving. The eye sees the curve of
// each cell between its ribs from how far apart they are held (canopy-wgsl.js).

export const KNOTS = RIBS * ROWS;
const RATE = 480, MOST = 40;                // steps a second, and in one frame
const PRESSURE = 210, LIFT = 46;            // what a full cell does to a knot, and the wing to its lines (m/s2)
const PROP = .16;
const FULLNESS = .945;                      // the ribs stand this much closer than their cloth is wide
const at = (rib, row) => (rib * ROWS + row) * 3;
const { sqrt, exp, min, max, sin, cos } = Math;

function threads() {
  const from = [], to = [], rest = [], p = [0, 0, 0], places = new Float64Array(KNOTS * 3);
  for (let r = 0; r < RIBS; r++) for (let k = 0; k < ROWS; k++) {
    const x = k < LIP ? TOP[k] : LOW[k - LIP];
    places.set(sewn(ribAt(r), x, k === TAIL ? 0 : k < LIP ? upper(x) : lower(x), p), at(r, k));
  }
  const tie = (a, b, slack = 1) => {
    from.push(a); to.push(b);
    rest.push(slack * Math.hypot(places[a] - places[b], places[a + 1] - places[b + 1], places[a + 2] - places[b + 2]));
  };
  const LOWER = [LIP, LIP + 1, LIP + 2, LIP + 3, LIP + 4, TAIL];
  // the lines run out to these places, so the spread of the ribs comes first and the ribs' own shape last
  for (let r = 0; r < CHAMBERS; r++) for (let k = 0; k < ROWS; k++) tie(at(r, k), at(r + 1, k), FULLNESS);
  for (let r = 0; r < CHAMBERS; r++) {
    for (let k = 0; k < TAIL; k++) (r + k) % 2 ? tie(at(r, k), at(r + 1, k + 1), 1.0) : tie(at(r + 1, k), at(r, k + 1), 1.0);
    for (let k = 0; k < LOWER.length - 1; k++) (r + k) % 2 ? tie(at(r, LOWER[k]), at(r + 1, LOWER[k + 1]), 1.0) : tie(at(r + 1, LOWER[k]), at(r, LOWER[k + 1]), 1.0);
  }
  for (let r = 0; r < RIBS; r++) {
    for (let k = 0; k < TAIL; k++) tie(at(r, k), at(r, k + 1));
    for (let k = 0; k < LOWER.length - 1; k++) tie(at(r, LOWER[k]), at(r, LOWER[k + 1]));
    for (const [a, b] of [[0, 0], [1, 1], [0, 1], [2, 1], [2, 2], [1, 2], [3, 2], [3, 3], [4, 3], [4, 4], [3, 4], [5, 4]]) tie(at(r, a), at(r, LIP + b));
    tie(at(r, 1), at(r, LIP));
  }
  const threads = from.length, cell = [];
  // A full cell is a stiff tube. From here on they are props: they push, by how full the cells are.
  for (let r = 0; r < RIBS - 2; r++) for (let k = 0; k < ROWS; k++) { tie(at(r, k), at(r + 2, k), FULLNESS * .985); cell.push(r); }
  for (let r = 0; r < RIBS; r++) {
    for (let k = 0; k < TAIL - 1; k++) { tie(at(r, k), at(r, k + 2), .99); cell.push(min(r, CHAMBERS - 2)); }
    for (let k = 0; k < LOWER.length - 2; k++) { tie(at(r, LOWER[k]), at(r, LOWER[k + 2]), .99); cell.push(min(r, CHAMBERS - 2)); }
  }
  return { places, from: Int32Array.from(from), to: Int32Array.from(to), rest: Float64Array.from(rest), LOWER, threads, cell: Int32Array.from(cell) };
}

const LIVELY = [0, 0];
export class Canopy {
  constructor() {
    const t = threads();
    this.sewn = t.places; this.from = t.from; this.to = t.to; this.rest = t.rest; this.lower = t.LOWER; this.threads = t.threads; this.cell = t.cell;
    this.x = Float64Array.from(t.places);
    this.was = new Float64Array(KNOTS * 3);
    this.v = new Float64Array(KNOTS * 3);
    this.fill = new Float64Array(CHAMBERS).fill(1);
    this.mouth = new Float64Array(CHAMBERS).fill(1);
    // Four links: left front, left rear, right front, right rear. A line leaves the
    // link, goes through the slider's ring, and what is left of it reaches the cloth.
    this.links = new Float64Array(12);
    this.rings = new Float64Array(12);
    this.lines = [];
    for (let r = 0; r < RIBS; r++) {
      if (!loaded(r)) continue;
      LINE_ROWS.forEach((row, n) => {
        // (the middle of the wing is the middle of a cell, and has none)
        const side = r < RIBS / 2 ? 0 : 1, link = side * 2 + (n > 1 ? 1 : 0), k = at(r, LIP + row);
        const l = [(side ? 1 : -1) * LINK.x, 0, n > 1 ? LINK.rear : LINK.front];
        this.lines.push({ rib: r, row: n, link, k, full: Math.hypot(t.places[k] - l[0], t.places[k + 1] - l[1], t.places[k + 2] - l[2]), reach: 9 });
      });
    }
    // and the steering lines, from a ring on each rear riser to the tail
    this.steer = [];
    for (let side = 0; side < 2; side++) for (const [n, r] of STEERED.entries()) {
      const k = at(side ? RIBS - 1 - r : r, TAIL), l = [(side ? 1 : -1) * LINK.x, -.12, LINK.rear];
      this.steer.push({ side, k, full: Math.hypot(t.places[k] - l[0], t.places[k + 1] - l[1], t.places[k + 2] - l[2]) + .10 + .03 * n, give: 1 - .16 * n, reach: 9 });
    }
    this.pulls = new Float64Array(6);
    this.left = 0;
    this.time = 0;
    this.ground = null;
    this.com = [0, HEIGHT, 0]; this.vel = [0, 0, 0]; this.spin = [0, 0, 0];
   
    this.place = new Float64Array(RIBS);
    // How it lies when it has come down: which cells fold on their neighbours, and the ridges that stay up.
    const chance = (n) => { const q = sin(n * 127.1 + 311.7) * 43758.5453; return q - Math.floor(q); };
    this.folds = new Float64Array(RIBS); this.skew = new Float64Array(RIBS); this.heap = new Float64Array(KNOTS);
    for (let r = 0; r < RIBS; r++) {
      this.skew[r] = .34 * sin(r * 1.27 + .8) + .22 * (chance(r + 40) - .5);
      if (r) this.folds[r] = this.folds[r - 1] + 2 * 4.15 / CHAMBERS * (.22 + .72 * chance(r) ** 1.4);
      for (let k = 0; k < ROWS; k++) { const ridge = max(0, sin(r * 1.05 + k * .9 + 1) * .6 + sin(r * .47 - k * 1.3) * .5 + .3 * (chance(r * 13 + k) - .5)); this.heap[r * ROWS + k] = k < LIP ? .035 + .24 * ridge * ridge : .010; }
    }
    const half = this.folds[RIBS - 1] / 2; for (let r = 0; r < RIBS; r++) this.folds[r] -= half;
  }

  /** As it comes out of the bag: a bundle at the end of the lines, along `d`. */
  bundle(d, reach, right = [1, 0, 0]) {
    const { x, v, sewn: s } = this;
    const b = [right[1] * d[2] - right[2] * d[1], right[2] * d[0] - right[0] * d[2], right[0] * d[1] - right[1] * d[0]];
    for (let r = 0; r < RIBS; r++) for (let k = 0; k < ROWS; k++) {
      const i = at(r, k), a = ribAt(r), c = (s[i + 2] - .1) / 3;
      // cells laid on each other like a fan, tail to the outside, the skins half pulled apart
      const u = .15 * a + .09 * sin(r * 2.4), w = c * .34 + .05 * cos(r * 2.1 + k), h = reach + .10 + (k < LIP ? .34 : .04) * (1 - Math.abs(a) * .3) + .11 * c + .05 * sin(r * 1.7 + k);
      for (let j = 0; j < 3; j++) { x[i + j] = right[j] * u + d[j] * h - b[j] * w; v[i + j] = 0; }
    }
    this.fill.fill(0); this.mouth.fill(0); this.left = 0;
  }

  /** Already flying. */
  spread() { this.x.set(this.sewn); this.v.fill(0); this.fill.fill(1); this.mouth.fill(1); this.left = 0; }

  /**
   * On by `dt`. `air`: { up: the way from the links to the wing, right, push:
   * how hard the air fills it, 0 to 1 and over, lift, hold: how firmly it is kept over
   * the links, gust, unfold and spread: how firmly the cells are
   * kept in their order while it opens, and how wide, tips: how far each, left and right, has lost its air, blow: the wind as metres a second,
   * for what lies about on the ground }. Links, rings and pulls are read as they are.
   */
  advance(dt, air) {
    this.left += min(dt, .35);
    let n = min(MOST, Math.floor(this.left * RATE));
    // A long frame is taken in as many steps as there is time for, and the rest let go.
    this.left = n === MOST ? 0 : this.left - n / RATE;
    const h = 1 / RATE;
    while (n-- > 0) this.#step(h, air);
    return this;
  }

  #step(h, air) {
    const { x, v, was, fill, mouth, from, to, rest, rings } = this, { up, right, push, lift = .35, hold = 1, gust = 0, tips = LIVELY, blow = null } = air;
    const N = KNOTS * 3, t = (this.time += h);

    // Air comes in at the mouths and through the holes in the ribs. ------------
    for (let c = 0; c < CHAMBERS; c++) {
      const a = Math.abs((c + .5) / CELLS - 1);
      const tip = max(0, a - .45) / .55, lost = tip * tips[c >= CELLS ? 1 : 0];
      const next = .5 * ((fill[c - 1] ?? fill[c]) + (fill[c + 1] ?? fill[c]));
      const want = min(1.15, push) * mouth[c] * (1 - lost);
      fill[c] += h * (8 * (want - fill[c]) * (want < fill[c] && !this.ground ? .6 : 1) + 5 * (next - fill[c]));
    }

    // How the whole of it goes, so that only its own shape is damped. ------------
    let cx = 0, cy = 0, cz = 0, vx = 0, vy = 0, vz = 0;
    for (let i = 0; i < N; i += 3) { cx += x[i]; cy += x[i + 1]; cz += x[i + 2]; vx += v[i]; vy += v[i + 1]; vz += v[i + 2]; }
    cx /= KNOTS; cy /= KNOTS; cz /= KNOTS; vx /= KNOTS; vy /= KNOTS; vz /= KNOTS;
    let lx = 0, ly = 0, lz = 0, ii = 1e-6;
    for (let i = 0; i < N; i += 3) {
      const a = x[i] - cx, b = x[i + 1] - cy, c = x[i + 2] - cz, p = v[i] - vx, q = v[i + 1] - vy, r = v[i + 2] - vz;
      lx += b * r - c * q; ly += c * p - a * r; lz += a * q - b * p; ii += a * a + b * b + c * c;
    }
    const wx = lx / ii * 1.5, wy = ly / ii * 1.5, wz = lz / ii * 1.5;
    this.com[0] = cx; this.com[1] = cy; this.com[2] = cz; this.vel[0] = vx; this.vel[1] = vy; this.vel[2] = vz;

    // Kept over the links, and square to the way it flies. ------------
    let ax = 0, ay = 0, az = 0, tx = 0, ty = 0, tz = 0;
    if (hold > 0) {
      const l = (cx * up[0] + cy * up[1] + cz * up[2]);
      const ex = up[0] * l - cx, ey = up[1] * l - cy, ez = up[2] * l - cz, vl = vx * up[0] + vy * up[1] + vz * up[2];
      ax = hold * (60 * ex - 11 * (vx - vl * up[0])); ay = hold * (60 * ey - 11 * (vy - vl * up[1])); az = hold * (60 * ez - 11 * (vz - vl * up[2]));
      const A = at(1, 3), B = at(RIBS - 2, 3), C = at(CELLS, 0), D = at(CELLS, TAIL);
      let r0 = x[B] - x[A], r1 = x[B + 1] - x[A + 1], r2 = x[B + 2] - x[A + 2], q = 1 / sqrt(r0 * r0 + r1 * r1 + r2 * r2 + .01); r0 *= q; r1 *= q; r2 *= q;
      let b0 = x[D] - x[C], b1 = x[D + 1] - x[C + 1], b2 = x[D + 2] - x[C + 2]; q = 1 / sqrt(b0 * b0 + b1 * b1 + b2 * b2 + .01); b0 *= q; b1 *= q; b2 *= q;
      const w0 = right[1] * up[2] - right[2] * up[1], w1 = right[2] * up[0] - right[0] * up[2], w2 = right[0] * up[1] - right[1] * up[0];
      tx = hold * (55 * (r1 * right[2] - r2 * right[1] + b1 * w2 - b2 * w1) - 9 * wx);
      ty = hold * (55 * (r2 * right[0] - r0 * right[2] + b2 * w0 - b0 * w2) - 9 * wy);
      tz = hold * (55 * (r0 * right[1] - r1 * right[0] + b0 * w1 - b1 * w0) - 9 * wz);
    }
    const { heap = 0, gather = 0 } = air;
    // (a full wing comes down slowly, an empty one like a sheet that is let fall)
    const g = this.ground ? 9.8 : 0, own = this.ground ? 5 : 3.4, keep = exp(-own * h), still = this.ground ? exp(-1.5 * h) : 1, raise = LIFT * lift;
    const bx = blow ? blow[0] : 0, bz = blow ? blow[2] : 0;
    for (let i = 0; i < N; i += 3) {
      const a = x[i] - cx, b = x[i + 1] - cy, c = x[i + 2] - cz;
      const sx = vx + wy * c - wz * b, sy = vy + wz * a - wx * c, sz = vz + wx * b - wy * a;
      let px = sx + (v[i] - sx) * keep, py = sy + (v[i + 1] - sy) * keep, pz = sz + (v[i + 2] - sz) * keep;
      px = bx + (px - bx) * still; py *= still; pz = bz + (pz - bz) * still;
      v[i] = px + h * (ax + up[0] * raise + ty * c - tz * b);
      v[i + 1] = py + h * (ay + up[1] * raise - g + tz * a - tx * c);
      v[i + 2] = pz + h * (az + up[2] * raise + tx * b - ty * a);
    }

    if (tips[0] + tips[1] > .04 && !this.ground) this.#tuck(h, tips, t, air);
    if (air.unfold > 0) this.#unfold(h, air);
    if (gather > 0) this.#gather(h, gather, air);

    // The air in each half cell, on the cloth round it. ------------
    const low = this.lower;
    for (let c = 0; c < CHAMBERS; c++) {
      // a gust is a swelling that runs along the wing
      const swell = 1 + gust * (.30 * sin(t * 6.1 - c * .52) + .20 * sin(t * 10.3 + c * .83 + 1.3));
      const p = PRESSURE * fill[c] * swell * h;
      if (p < 1e-4) continue;
      const L = c * ROWS * 3, R = L + ROWS * 3;
      for (let k = 0; k < TAIL; k++) push4(x, v, L + k * 3, R + k * 3, L + k * 3 + 3, R + k * 3 + 3, -p * 1.22);
      for (let k = 0; k < 5; k++) push4(x, v, L + low[k] * 3, R + low[k] * 3, L + low[k + 1] * 3, R + low[k + 1] * 3, p * .74);
    }
    // Past the last rib there is no cell to push back.
    for (let e = 0; e < 2; e++) {
      const p = PRESSURE * fill[e ? CHAMBERS - 1 : 0] * h * (e ? 1 : -1), r = e ? RIBS - 1 : 0;
      for (let k = 0; k < 5; k++) push4(x, v, at(r, low[k]), at(r, k + 1), at(r, low[k + 1]), at(r, min(k + 2, TAIL)), p);
    }

    for (let i = 0; i < N; i++) { was[i] = x[i]; x[i] += v[i] * h; }

    // Threads -----------------------------------------------------------------
    const cell = this.cell;
    for (let n = 0, m = this.threads, e = from.length, k = m; k < e; k++) {
      const c = cell[n++], f = min(fill[c], fill[c + 1]);
      if (f < .15) continue;
      const i = from[k], j = to[k], a = x[j] - x[i], b = x[j + 1] - x[i + 1], d = x[j + 2] - x[i + 2], q = a * a + b * b + d * d, l = rest[k];
      if (q >= l * l || q < 1e-6) continue;
      const s = PROP * f * (1 - l / sqrt(q));
      x[i] += a * s; x[i + 1] += b * s; x[i + 2] += d * s; x[j] -= a * s; x[j + 1] -= b * s; x[j + 2] -= d * s;
    }
    for (let n = 0, m = this.threads; n < m; n++) {
      const i = from[n], j = to[n], a = x[j] - x[i], b = x[j + 1] - x[i + 1], c = x[j + 2] - x[i + 2], q = a * a + b * b + c * c, l = rest[n];
      if (q <= l * l) continue;
      const s = .5 * (1 - l / sqrt(q));
      x[i] += a * s; x[i + 1] += b * s; x[i + 2] += c * s; x[j] -= a * s; x[j + 1] -= b * s; x[j + 2] -= c * s;
    }
    if (this.slack) this.#lie();
    else {
      const pulls = this.pulls;
      for (const line of this.lines) {
        const o = line.link * 3, i = line.k, a = x[i] - rings[o], b = x[i + 1] - rings[o + 1], c = x[i + 2] - rings[o + 2], q = a * a + b * b + c * c, l = line.reach;
        if (q <= l * l) continue;
        const s = 1 - l / sqrt(q);
        x[i] -= a * s; x[i + 1] -= b * s; x[i + 2] -= c * s;
      }
      for (const line of this.steer) {
        const o = line.side * 3, i = line.k, a = x[i] - pulls[o], b = x[i + 1] - pulls[o + 1], c = x[i + 2] - pulls[o + 2], q = a * a + b * b + c * c, l = line.reach;
        if (q <= l * l) continue;
        const s = (1 - l / sqrt(q)) * .5;
        x[i] -= a * s; x[i + 1] -= b * s; x[i + 2] -= c * s;
      }
    }
    if (this.ground) this.#land(h, heap);
    const inv = 1 / h;
    for (let i = 0; i < N; i++) v[i] = (x[i] - was[i]) * inv;
  }

  // A tip that has lost its air is folded under and back by the wind, till it fills again.
  #tuck(h, tips, t, { up, right }) {
    const { v } = this, b0 = right[1] * up[2] - right[2] * up[1], b1 = right[2] * up[0] - right[0] * up[2], b2 = right[0] * up[1] - right[1] * up[0];
    for (let e = 0; e < 2; e++) {
      const much = tips[e]; if (much < .02) continue;
      for (let n = 0; n < 5; n++) {
        const k = h * much * (1 - n / 5), inward = (e ? -1 : 1) * 46 * k, down = -62 * k, flap = 1 + .5 * sin(t * 17 - n * 1.1);
        for (let i = at(e ? RIBS - 1 - n : n, 0), to = i + ROWS * 3, row = 0; i < to; i += 3, row++) {
          const back = (row < LIP ? 26 : 10) * k * flap;
          v[i] += right[0] * inward + up[0] * down + b0 * back; v[i + 1] += right[1] * inward + up[1] * down + b1 * back; v[i + 2] += right[2] * inward + up[2] * down + b2 * back;
        }
      }
    }
  }

  /** Afloat: `ground` has risen or sunk since the last time, and what lies on it with it. */
  ride(ground) {
    const { x } = this, sea = this.sea || (this.sea = new Float32Array(KNOTS).fill(NaN));
    for (let k = 0, i = 0; k < KNOTS; k++, i += 3) { const y = ground(x[i], x[i + 2]); if (sea[k] === sea[k] && x[i + 1] < y + .6) x[i + 1] += y - sea[k]; sea[k] = y; }
  }

  // While it opens the cells lie side by side, wide where they have air and in
  // pleats where they have none: cloth here goes through cloth, and would tangle.
  #unfold(h, { up, right, unfold, spread }) {
    const { x, v, fill, com, vel } = this, w = 2 * 4.15 / CHAMBERS, out = this.place;
    out[CELLS] = 0;
    for (let e = -1; e <= 1; e += 2) for (let n = 1; n <= CELLS; n++) {
      const r = CELLS + e * n, c = e > 0 ? r - 1 : r;
      out[r] = out[r - e] + e * w * (.09 + .85 * min(1, fill[c]) * spread);
    }
    const back0 = right[1] * up[2] - right[2] * up[1], back1 = right[2] * up[0] - right[0] * up[2], back2 = right[0] * up[1] - right[1] * up[0];
    const k = 130 * unfold * h, d = 15 * unfold * h;
    for (let r = 0; r < RIBS; r++) {
      let a = 0, b = 0, c = 0, p = 0, q = 0, o = 0;
      const i0 = at(r, 0), i1 = i0 + ROWS * 3;
      for (let i = i0; i < i1; i += 3) { a += x[i]; b += x[i + 1]; c += x[i + 2]; p += v[i]; q += v[i + 1]; o += v[i + 2]; }
      a = a / ROWS - com[0]; b = b / ROWS - com[1]; c = c / ROWS - com[2]; p = p / ROWS - vel[0]; q = q / ROWS - vel[1]; o = o / ROWS - vel[2];
      const empty = 1 - min(1, fill[min(r, CHAMBERS - 1)]), u = out[r], pleat = empty * (r % 2 ? .10 : -.10);
      const across = k * (u - (a * right[0] + b * right[1] + c * right[2])) - d * (p * right[0] + q * right[1] + o * right[2]);
      const over = .6 * (k * (.55 - .11 * u * u - .22 * empty + pleat - (a * up[0] + b * up[1] + c * up[2])) - d * (p * up[0] + q * up[1] + o * up[2]));
      const behind = .6 * (k * (.55 * empty - .15 + pleat - (a * back0 + b * back1 + c * back2)) - d * (p * back0 + q * back1 + o * back2));
      const fx = across * right[0] + over * up[0] + behind * back0, fy = across * right[1] + over * up[1] + behind * back1, fz = across * right[2] + over * up[2] + behind * back2;
      for (let i = i0; i < i1; i += 3) { v[i] += fx; v[i + 1] += fy; v[i + 2] += fz; }
    }
  }

  // Coming down empty, some cells close on their neighbours like a fan and some do not.
  #gather(h, much, { right }) {
    const { x, v, com, vel, folds, skew } = this, b0 = -right[2], b2 = right[0], k = 26 * much * h, d = 7 * much * h;
    for (let r = 0; r < RIBS; r++) {
      const i0 = at(r, 0), i1 = i0 + ROWS * 3; let a = 0, c = 0, p = 0, o = 0;
      for (let i = i0; i < i1; i += 3) { a += x[i]; c += x[i + 2]; p += v[i]; o += v[i + 2]; }
      a = a / ROWS - com[0]; c = c / ROWS - com[2]; p = p / ROWS - vel[0]; o = o / ROWS - vel[2];
      const across = k * (folds[r] - a * right[0] - c * right[2]) - d * (p * right[0] + o * right[2]), along = k * (skew[r] - a * b0 - c * b2) - d * (p * b0 + o * b2);
      for (let i = i0; i < i1; i += 3) { v[i] += across * right[0] + along * b0; v[i + 2] += across * right[2] + along * b2; }
    }
  }

  // Lines that lie on the ground still hold what they are tied to.
  #lie() {
    const { x, links } = this;
    for (const line of this.lines) {
      const o = line.link * 3, i = line.k, a = x[i] - links[o], b = x[i + 1] - links[o + 1], c = x[i + 2] - links[o + 2], q = a * a + b * b + c * c, l = line.full;
      if (q <= l * l) continue;
      const s = 1 - l / sqrt(q);
      x[i] -= a * s; x[i + 1] -= b * s; x[i + 2] -= c * s;
    }
  }

  #land(h, much) {
    const { x, was, heap } = this, rub = exp(-34 * h);
    for (let n = 0, i = 0; n < KNOTS; n++, i += 3) {
      // the upper skin has the lower one, its folds and some air under it
      const low = n % ROWS < LIP ? .035 + (heap[n] - .035) * much : heap[n], y = this.ground(x[i], x[i + 2]) + low;
      if (x[i + 1] >= y) continue;
      x[i + 1] += (y - x[i + 1]) * (x[i + 1] < y - low ? 1 : .08);
      was[i] = x[i] - (x[i] - was[i]) * rub; was[i + 2] = x[i + 2] - (x[i + 2] - was[i + 2]) * rub;
      was[i + 1] = x[i + 1];
    }
  }

  /** How long each line has left beyond the slider's rings, and the steering ones as pulled. */
  rig(links, rings, pulls, brakes) {
    this.links.set(links); this.rings.set(rings); this.pulls.set(pulls);
    for (const line of this.lines) {
      const o = line.link * 3;
      line.reach = max(.05, line.full - Math.hypot(rings[o] - links[o], rings[o + 1] - links[o + 1], rings[o + 2] - links[o + 2]));
    }
    for (const line of this.steer) line.reach = line.full - .72 * line.give * brakes[line.side];
  }
}

// The pressure on a patch goes in equal parts to its corners.
function push4(x, v, a, b, c, d, p) {
  const ux = x[d] - x[a], uy = x[d + 1] - x[a + 1], uz = x[d + 2] - x[a + 2], wx = x[c] - x[b], wy = x[c + 1] - x[b + 1], wz = x[c + 2] - x[b + 2];
  // (a knot's own share of cloth is a ninth of a square metre)
  const k = p * 1.125, nx = (uy * wz - uz * wy) * k, ny = (uz * wx - ux * wz) * k, nz = (ux * wy - uy * wx) * k;
  v[a] += nx; v[a + 1] += ny; v[a + 2] += nz; v[b] += nx; v[b + 1] += ny; v[b + 2] += nz;
  v[c] += nx; v[c + 1] += ny; v[c + 2] += nz; v[d] += nx; v[d + 1] += ny; v[d + 2] += nz;
}
