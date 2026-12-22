// One square of ground worked out to the texel: how it slopes, what it is
// made of, and how high the land round about stands in eight directions, from
// which a shader can tell sun from shade at any hour.
import { clamp, mix } from './shape.js';

export const PAGE = 128, RIM = 4, SLOT = PAGE + 2 * RIM, LAYERS = 3;
const FINE = 4, EDGE = RIM + FINE, WIDE = PAGE + 2 * EDGE;            // heights at every texel, some way past the rim
const STEP = 4, REACH = 48, OUT = (REACH + 2 * RIM) / STEP, BROAD = PAGE / STEP + 2 * OUT + 1;   // and at every fourth much further out
export const FAR = PAGE / STEP + 3, WAYS = 8;                         // what stands beyond that, handed down from page to page
const HALF_PI = Math.PI / 2;
// Each cube face as along, over and outward (see lattice.js).
export const FACES = [
  [[0, 0, -1], [0, 1, 0], [1, 0, 0]], [[0, 0, 1], [0, 1, 0], [-1, 0, 0]], [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[1, 0, 0], [0, 0, 1], [0, -1, 0]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]], [[-1, 0, 0], [0, 1, 0], [0, 0, -1]],
];
// The eight directions run along the rows, columns and diagonals of the page.
const RUN = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const steps = (from, to, by) => { const out = []; for (let d = from; d <= to; d *= by) out.push(d); return out; };
// Steps between a point and what may shade it: near by at every texel, farther
// off at every second one, against smoother land, so close that no crest slips
// between two of them.
const NEAR = [1, 2, 3, 4, 5, 6, 7], MID = steps(8, 54, 1.1), LAST = steps(24, 54, 1.1), HALF = SLOT / 2 + 1;

const fine = new Float64Array(WIDE * WIDE), broad = new Float64Array(BROAD * BROAD), mid = new Float64Array(HALF * HALF * WAYS), mark = {};
const f32 = new Float32Array(1), u32 = new Uint32Array(f32.buffer);
function half(v) {
  f32[0] = v; const x = u32[0] + 0x1000, e = (x >>> 23 & 255) - 112; if (e <= 0) return 0;
  return x >>> 16 & 0x8000 | e << 10 | x >>> 13 & 1023;
}
const byte = (v) => clamp(v) * 255 + 0.5 | 0;
// Sines of horizons, finest near level ground: a low sun is where it shows.
export const packSine = (v) => 0.5 + 0.5 * Math.sign(v) * Math.sqrt(Math.min(1, Math.abs(v)));

// Metres to a texel along each axis of a page, and how far the axes lean.
function measure(R, step, T, U, out) {
  const L2 = 1 + T * T + U * U, L = Math.sqrt(L2), ap = Math.sqrt(1 - T * T / L2), lean = -U * T / (L2 * ap), k = R * step / L;
  out[0] = k * (1 + T * T) * ap; out[1] = k * (1 + U * U) * lean; out[2] = k * (1 + U * U) * Math.sqrt(Math.max(1e-9, 1 - U * U / L2 - lean * lean)); return out;
}

const at = (a, n, i, j) => {                      // bilinear, in texels of that field
  const x = i < 0 ? 0 : i > n - 1.001 ? n - 1.001 : i, y = j < 0 ? 0 : j > n - 1.001 ? n - 1.001 : j, i0 = x | 0, j0 = y | 0, s = x - i0, t = y - j0, k = j0 * n + i0;
  return (a[k] * (1 - s) + a[k + 1] * s) * (1 - t) + (a[k + n] * (1 - s) + a[k + n + 1] * s) * t;
};

/**
 * `bare` a world of bare.js; the page is number x, y of the 2^level to an edge
 * of `face`. `above` is the `far` of the page it is a quarter of. Returns slopes
 * as half floats, tones as LAYERS layers of bytes, `far`, and the mean height.
 */
export function bakePage(bare, { level, face, x, y }, above = null) {
  const R = bare.R, n = 2 ** level, size = PAGE * n, step = HALF_PI / size, metres = R * step, see = 0.4 / step, [a, b, c] = FACES[face];
  const slope = new Uint16Array(SLOT * SLOT * 2), tone = new Uint8Array(SLOT * SLOT * 4 * LAYERS), far = new Float32Array(FAR * FAR * WAYS), T0 = (x * PAGE + 0.5) / size - 0.5, U0 = (y * PAGE + 0.5) / size - 0.5;
  const turn = (v0, i) => Math.tan((v0 + i / size) * HALF_PI), Ts = new Float64Array(WIDE), Us = new Float64Array(WIDE);
  for (let i = 0; i < WIDE; i++) { Ts[i] = turn(T0, i - EDGE); Us[i] = turn(U0, i - EDGE); }
  const height = (T, U, out, see) => {
    const q = 1 / Math.sqrt(1 + T * T + U * U);
    return bare.sample((c[0] + T * a[0] + U * b[0]) * q, (c[1] + T * a[1] + U * b[1]) * q, (c[2] + T * a[2] + U * b[2]) * q, see, out);
  };
  let sum = 0;
  for (let j = 0; j < WIDE; j++) for (let i = 0; i < WIDE; i++) {
    const p = i - FINE, q = j - FINE, on = p >= 0 && q >= 0 && p < SLOT && q < SLOT, h = fine[j * WIDE + i] = height(Ts[i], Us[j], on ? mark : null, see);
    if (!on) continue;
    const w = (q * SLOT + p) * 4; sum += h;
    tone[w] = byte(mark.light * 0.5); tone[w + 1] = byte(mark.rock); tone[w + 2] = byte(mark.first); tone[w + 3] = byte(mark.second);
  }
  for (let j = 0; j < BROAD; j++) for (let i = 0; i < BROAD; i++) {
    broad[j * BROAD + i] = height(turn(T0, (i - OUT) * STEP), turn(U0, (j - OUT) * STEP), null, see / 2);
  }
  // length of one step each way
  const E = [0, 0, 0], long = new Float64Array(WAYS), stride = (T, U) => { measure(R, step, T, U, E); for (let k = 0; k < WAYS; k++) long[k] = Math.hypot(RUN[k][0] * E[0] + RUN[k][1] * E[1], RUN[k][1] * E[2]); };
  // what the page above says stands beyond the reach of this one
  const beyond = (i, j, k) => {
    const s = ((x & 1) * 64 + (i + 0.5) / 2 - 0.5) / STEP + 1, t = ((y & 1) * 64 + (j + 0.5) / 2 - 0.5) / STEP + 1, i0 = Math.min(FAR - 2, s | 0), j0 = Math.min(FAR - 2, t | 0), e = s - i0, f = t - j0, w = (j0 * FAR + i0) * WAYS + k;
    return mix(mix(above[w], above[w + WAYS], e), mix(above[w + FAR * WAYS], above[w + FAR * WAYS + WAYS], e), f);
  };
  // how high the land from `steps` on stands over a point, in texels of this page, along way k
  const over = (p, q, h, k, steps) => {
    let top = above ? beyond(p, q, k) : -1; const a = RUN[k][0], b = RUN[k][1], l = long[k], bow = l / (2 * R);
    for (let r = 0; r < steps.length; r++) { const d = steps[r], e = (at(broad, BROAD, (p + a * d) / STEP + OUT, (q + b * d) / STEP + OUT) - h) / (d * l) - d * bow; if (e > top) top = e; }
    return top;
  };
  for (let j = 0; j < HALF; j++) for (let i = 0; i < HALF; i++) {
    const p = 2 * i + FINE, q = 2 * j + FINE; stride(Ts[p], Us[q]);
    for (let k = 0; k < WAYS; k++) mid[(j * HALF + i) * WAYS + k] = over(2 * i - RIM, 2 * j - RIM, fine[q * WIDE + p], k, MID);
  }
  const BLOCK = 8, layer = SLOT * SLOT * 4;
  for (let J = 0; J < SLOT; J += BLOCK) for (let I = 0; I < SLOT; I += BLOCK) {
    stride(Ts[Math.min(WIDE - 1, I + FINE + BLOCK / 2)], Us[Math.min(WIDE - 1, J + FINE + BLOCK / 2)]);
    for (let j = J; j < Math.min(SLOT, J + BLOCK); j++) for (let i = I; i < Math.min(SLOT, I + BLOCK); i++) {
      const p = i + FINE, q = j + FINE, m = q * WIDE + p, h = fine[m], w = j * SLOT + i, count = i < RIM || j < RIM || i >= SLOT - RIM || j >= SLOT - RIM ? FINE : NEAR.length;
      measure(R, step, Ts[p], Us[q], E); const g1 = (fine[m + 1] - fine[m - 1]) / (2 * E[0]), g2 = ((fine[m + WIDE] - fine[m - WIDE]) / 2 - E[1] * g1) / E[2];
      slope[2 * w] = half(g1); slope[2 * w + 1] = half(g2);
      const u = ((j >> 1) * HALF + (i >> 1)) * WAYS, r1 = (i & 1) * WAYS, r2 = (j & 1) * HALF * WAYS;
      for (let k = 0; k < WAYS; k++) {
        let top = 0.25 * (mid[u + k] + mid[u + r1 + k] + mid[u + r2 + k] + mid[u + r1 + r2 + k]); const off = RUN[k][1] * WIDE + RUN[k][0], l = long[k], bow = l / (2 * R);
        for (let r = 0; r < count; r++) { const d = NEAR[r], e = (fine[m + d * off] - h) / (d * l) - d * bow; if (e > top) top = e; }
        tone[layer * (1 + (k >> 2)) + 4 * w + (k & 3)] = byte(packSine(top / Math.sqrt(1 + top * top)));
      }
    }
  }
  // the same for the pages below: everything from half this page's reach on
  for (let j = 0; j < FAR; j++) for (let i = 0; i < FAR; i++) {
    const p = (i - 1) * STEP, q = (j - 1) * STEP, h = at(broad, BROAD, p / STEP + OUT, q / STEP + OUT); stride(turn(T0, p), turn(U0, q));
    for (let k = 0; k < WAYS; k++) far[(j * FAR + i) * WAYS + k] = over(p, q, h, k, LAST);
  }
  return { slope, tone, far, mean: sum / (SLOT * SLOT) };
}
