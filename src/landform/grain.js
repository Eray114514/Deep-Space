// Cheap gradient noise on a plane, for detail drawn in a landform's own frame.
// The tables are fixed; `key` picks one of 65,536 patterns. `wrap` closes the
// first axis after wrap + 1 cells, so a pattern can run round a ring.
import { makeRng } from '../rng.js';

const P = new Uint8Array(512), X = new Float64Array(256), Y = new Float64Array(256);
{
  const rng = makeRng('landform:grain:1');
  for (let i = 0; i < 256; i++) { P[i] = i; const a = rng() * Math.PI * 2; X[i] = Math.cos(a) * 1.5; Y[i] = Math.sin(a) * 1.5; }
  for (let i = 255; i > 0; i--) { const j = Math.floor(rng() * (i + 1)), t = P[i]; P[i] = P[j]; P[j] = t; }
  for (let i = 0; i < 256; i++) P[i + 256] = P[i];
}

// About -1 to 1, zero at the lattice points.
export function grain(u, v, key, wrap = 255) {
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, salt = key >>> 8 & 255;
  const p = P[j + key & 255] ^ salt, q = P[j + 1 + key & 255] ^ salt, i0 = i & wrap, i1 = i + 1 & wrap;
  const g = P[i0 + p], h = P[i1 + p], k = P[i0 + q], l = P[i1 + q];
  const s = a * a * a * (a * (a * 6 - 15) + 10), t = b * b * b * (b * (b * 6 - 15) + 10);
  const c = X[g] * a + Y[g] * b, d = X[h] * (a - 1) + Y[h] * b, e = X[k] * a + Y[k] * (b - 1), f = X[l] * (a - 1) + Y[l] * (b - 1);
  const m = c + (d - c) * s; return m + (e + (f - e) * s - m) * t;
}

// The same pattern with its slope along both axes in out[0] and out[1].
export function grainD(u, v, key, out) {
  const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, salt = key >>> 8 & 255;
  const p = P[j + key & 255] ^ salt, q = P[j + 1 + key & 255] ^ salt, i0 = i & 255, i1 = i + 1 & 255;
  const g = P[i0 + p], h = P[i1 + p], k = P[i0 + q], l = P[i1 + q];
  const s = a * a * a * (a * (a * 6 - 15) + 10), t = b * b * b * (b * (b * 6 - 15) + 10), ds = 30 * a * a * (a * (a - 2) + 1), dt = 30 * b * b * (b * (b - 2) + 1);
  const c = X[g] * a + Y[g] * b, d = X[h] * (a - 1) + Y[h] * b, e = X[k] * a + Y[k] * (b - 1), f = X[l] * (a - 1) + Y[l] * (b - 1);
  const m = c + (d - c) * s, n = e + (f - e) * s, mx = X[g] + (X[h] - X[g]) * s + (d - c) * ds, nx = X[k] + (X[l] - X[k]) * s + (f - e) * ds, my = Y[g] + (Y[h] - Y[g]) * s, ny = Y[k] + (Y[l] - Y[k]) * s;
  out[0] = mx + (nx - mx) * t; out[1] = my + (ny - my) * t + (n - m) * dt; return m + (n - m) * t;
}
