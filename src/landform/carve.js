// Rivers against rock, on the whole sphere. Every node drains to a lower
// neighbour; the reach between them settles at the gradient that its share of
// the runoff can cut in that rock. Solved from a coarse grid to a fine one,
// so trunk valleys exist before their tributaries.
import { cellIndex, nodePositions, rimNeighbours, STEP_I, STEP_J } from './lattice.js';

export const CONCAVITY = 0.45;

function eachNeighbour(n, visit) {
  const offsets = STEP_I.map((x, q) => x + STEP_J[q] * n), rim = rimNeighbours(n);
  let b = 0, k = 0;
  for (let f = 0; f < 6; f++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++, k++) {
    if (i > 0 && j > 0 && i < n - 1 && j < n - 1) visit(k, offsets, -1);
    else { visit(k, rim, b); b += 8; }
  }
}

// Fill closed basins to their lowest outlet, once a level.
function drain(n, h, sea) {
  const count = h.length, done = new Uint8Array(count), heap = new Int32Array(count + 1);
  let size = 0;
  const push = (v) => {
    let k = size++;
    while (k > 0) { const q = (k - 1) >> 1; if (h[heap[q]] <= h[v]) break; heap[k] = heap[q]; k = q; }
    heap[k] = v;
  };
  const pop = () => {
    const r = heap[0], v = heap[--size]; let k = 0;
    for (;;) {
      let q = 2 * k + 1; if (q >= size) break;
      if (q + 1 < size && h[heap[q + 1]] < h[heap[q]]) q++;
      if (h[heap[q]] >= h[v]) break;
      heap[k] = heap[q]; k = q;
    }
    heap[k] = v; return r;
  };
  // only shores need to enter the queue; the open sea is already drained
  eachNeighbour(n, (i, table, b) => {
    if (!sea[i]) return;
    done[i] = 1;
    for (let q = 0; q < 8; q++) { const j = b < 0 ? i + table[q] : table[b + q]; if (j >= 0 && !sea[j]) { push(i); break; } }
  });
  if (!size) { let low = 0; for (let i = 0; i < count; i++) if (h[i] < h[low]) low = i; done[low] = 1; push(low); }
  while (size) {
    const v = pop(), f = Math.floor(v / (n * n)), rest = v - f * n * n, j = Math.floor(rest / n), i = rest - j * n;
    for (let q = 0; q < 8; q++) {
      const w = cellIndex(n, f, i + STEP_I[q], j + STEP_J[q]);
      if (w < 0 || done[w]) continue;
      done[w] = 1;
      if (h[w] <= h[v]) h[w] = h[v] + 0.02;
      push(w);
    }
  }
}

// Seas too small to matter become low ground, and drain like the rest.
function closePonds(n, crust, sea, least) {
  const count = crust.length, seen = new Uint8Array(count), list = new Int32Array(count);
  for (let s = 0; s < count; s++) {
    if (!sea[s] || seen[s]) continue;
    let top = 0; list[top++] = s; seen[s] = 1;
    for (let k = 0; k < top; k++) {
      const v = list[k], f = Math.floor(v / (n * n)), rest = v - f * n * n, j = Math.floor(rest / n), i = rest - j * n;
      for (let q = 0; q < 8; q++) { const w = cellIndex(n, f, i + STEP_I[q], j + STEP_J[q]); if (w >= 0 && sea[w] && !seen[w]) { seen[w] = 1; list[top++] = w; } }
    }
    if (top < least) for (let k = 0; k < top; k++) { sea[list[k]] = 0; crust[list[k]] = 0.004; }
  }
}

export function routes(n, P, R, h, sea, rec, len) {
  eachNeighbour(n, (i, table, b) => {
    let best = 0, to = i, l = 0; const z = h[i], x = P[3 * i], y = P[3 * i + 1], w = P[3 * i + 2];
    for (let q = 0; q < 8; q++) {
      const j = b < 0 ? i + table[q] : table[b + q];
      if (j < 0 || h[j] >= z) continue;
      const dx = P[3 * j] - x, dy = P[3 * j + 1] - y, dz = P[3 * j + 2] - w, d = Math.sqrt(dx * dx + dy * dy + dz * dz), g = (z - h[j]) / d;
      if (g > best) { best = g; to = j; l = d; }
    }
    rec[i] = to; len[i] = l * R;
  });
}

function relax(n, P, R, h, sea, u, rain, { steps, weight, cap, unit }) {
  const count = h.length, rec = new Int32Array(count), len = new Float32Array(count), area = new Float32Array(count);
  const first = new Int32Array(count), next = new Int32Array(count), order = new Int32Array(count);
  const cell = 4 * Math.PI * R * R / count / unit;
  let top = 0;
  for (let s = 0; s < steps; s++) {
    routes(n, P, R, h, sea, rec, len);
    first.fill(-1);
    top = 0;
    for (let i = 0; i < count; i++) {
      if (sea[i]) continue;                       // the sea takes no part
      const r = rec[i];
      if (r === i || sea[r]) order[top++] = i; else { next[i] = first[r]; first[r] = i; }
      area[i] = cell * rain[i];
    }
    for (let k = 0; k < top; k++) for (let j = first[order[k]]; j >= 0; j = next[j]) order[top++] = j;
    for (let k = top - 1; k >= 0; k--) { const i = order[k], r = rec[i]; if (r !== i && !sea[r]) area[r] += area[i]; }
    for (let k = 0; k < top; k++) {
      const i = order[k], r = rec[i];
      if (r === i) { h[i] += 2; continue; }
      const slope = Math.min(cap, u[i] * Math.pow(area[i], -CONCAVITY));
      h[i] += (h[r] + slope * len[i] - h[i]) * weight;
    }
  }
  return { rec, len, area, order, top };
}

// Coarse values at the finer nodes: bilinear, faces joined through the rims.
export function refine(n, a, T = Float32Array) {
  const m = n * 2, out = new T(6 * m * m);
  for (let f = 0; f < 6; f++) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
    const x = i >> 1, y = j >> 1, dx = i & 1 ? 1 : -1, dy = j & 1 ? 1 : -1;
    const k = (f * n + y) * n + x, kx = cellIndex(n, f, x + dx, y), ky = cellIndex(n, f, x, y + dy), kd = cellIndex(n, f, x + dx, y + dy);
    out[(f * m + j) * m + i] = 0.5625 * a[k] + 0.1875 * (a[kx] + a[ky]) + 0.0625 * (kd < 0 ? (a[kx] + a[ky]) * 0.5 : a[kd]);
  }
  return out;
}

export function carve({ R, seed, size, fieldsAt, fieldLimit = 256, steps = [60, 40, 24, 12, 6], cap = 0.7, unit = 1e6, pond = 5e-4, noise }) {
  let n = Math.min(32, size), h = null, sea, u, rain, crust, extra, P, net;
  for (let level = 0; ; level++) {
    if (level) { h = refine(n, h); }
    if (level) n *= 2;
    P = nodePositions(n, seed);
    if (n <= fieldLimit) { ({ sea, u, rain, crust, extra } = fieldsAt(n, P)); closePonds(n, crust, sea, 6 * n * n * pond); }
    else {
      crust = refine(n / 2, crust); u = refine(n / 2, u); rain = refine(n / 2, rain); extra = refine(n / 2, extra);
      sea = new Uint8Array(crust.length); for (let i = 0; i < sea.length; i++) sea[i] = crust[i] < 0 ? 1 : 0;
    }
    const count = 6 * n * n, rough = 4 * R / 2.5e6 * 512 / n;
    if (!h) h = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      if (sea[i]) h[i] = 0;
      else h[i] = Math.max(1, h[i]) + rough * (1 + noise(P[3 * i] * n, P[3 * i + 1] * n, P[3 * i + 2] * n));
    }
    drain(n, h, sea);
    net = relax(n, P, R, h, sea, u, rain, { steps: steps[level] ?? 5, weight: 0.8, cap, unit });
    if (n >= size) break;
  }
  return { n, P, h, sea, u, rain, crust, extra, ...net };
}
