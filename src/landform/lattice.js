// Six equal-angle grids that meet edge to edge. A cell just past the rim of
// one face is the matching cell of its neighbour, so anything gathered from a
// block of cells reads the same from both sides of a cube edge.
import { cubeFaces } from '../terrain-grid.js';
import { unit } from './shape.js';

const QUARTER = Math.PI / 4;
const vec = () => ({ x: 0, y: 0, z: 0, set(x, y, z) { this.x = x; this.y = y; this.z = z; } });

export function faceOf(x, y, z) {
  const a = Math.abs(x), b = Math.abs(y), c = Math.abs(z);
  return a >= b && a >= c ? (x > 0 ? 0 : 1) : b >= c ? (y > 0 ? 2 : 3) : (z > 0 ? 4 : 5);
}

// Face and position across it, both coordinates from 0 to 1.
export function locate(x, y, z, out) {
  const f = out.f = faceOf(x, y, z);
  let u, v;
  if (f === 0) { u = -z / x; v = y / x; }
  else if (f === 1) { u = -z / x; v = -y / x; }
  else if (f === 2) { u = x / y; v = -z / y; }
  else if (f === 3) { u = -x / y; v = -z / y; }
  else if (f === 4) { u = x / z; v = y / z; }
  else { u = x / z; v = -y / z; }
  out.s = Math.atan(u) / (2 * QUARTER) + 0.5;
  out.t = Math.atan(v) / (2 * QUARTER) + 0.5;
  return out;
}

const _v = vec();
export function position(f, s, t, out) {
  cubeFaces[f](Math.tan((s - 0.5) * 2 * QUARTER), Math.tan((t - 0.5) * 2 * QUARTER), _v);
  const inv = 1 / Math.sqrt(_v.x * _v.x + _v.y * _v.y + _v.z * _v.z);
  out.x = _v.x * inv; out.y = _v.y * inv; out.z = _v.z * inv;
  return out;
}

// The same place by way of a table, for points that only need to be found again
// where they were put: about a tenth of the work.
const TURNS = 4096, bent = Float64Array.from({ length: TURNS + 2 }, (_, i) => Math.tan((i / TURNS - 0.5) * 2 * QUARTER));
export function place(f, s, t, out) {
  s *= TURNS; t *= TURNS; const i = s | 0, j = t | 0, u = bent[i] + (bent[i + 1] - bent[i]) * (s - i), v = bent[j] + (bent[j + 1] - bent[j]) * (t - j), q = 1 / Math.sqrt(1 + u * u + v * v);
  switch (f) {
    case 0: out.x = q; out.y = v * q; out.z = -u * q; break;
    case 1: out.x = -q; out.y = v * q; out.z = u * q; break;
    case 2: out.x = u * q; out.y = q; out.z = -v * q; break;
    case 3: out.x = u * q; out.y = -q; out.z = v * q; break;
    case 4: out.x = u * q; out.y = v * q; out.z = q; break;
    default: out.x = -u * q; out.y = v * q; out.z = -q;
  }
  return out;
}

// For each face and side: the face beyond, whether depth runs along its first
// axis, whether it counts down from the far end, and whether the coordinate
// along the edge is reversed. Independent of the grid's resolution.
export const seams = [];
{
  const p = vec(), a = {}, b = {}, e = 1e-6;
  for (let f = 0; f < 6; f++) for (let side = 0; side < 4; side++) {
    const at = (w, out) => {
      const depth = side & 1 ? 1 + e : -e;
      position(f, side < 2 ? depth : w, side < 2 ? w : depth, p);
      return locate(p.x, p.y, p.z, out);
    };
    at(0.25, a); at(0.75, b);
    const alongT = Math.abs(a.t - b.t) > 0.25;
    const depth = alongT ? a.s : a.t, along = alongT ? a.t : a.s;
    seams.push({ face: a.f, alongT, far: depth > 0.5, flip: Math.abs(along - 0.25) > 0.1 });
  }
}

// Cell of an n x n grid; one coordinate may lie past the rim. The corner
// blocks past two rims do not exist on a cube and return -1.
export function cellIndex(n, f, i, j) {
  const outI = i < 0 || i >= n, outJ = j < 0 || j >= n;
  if (!outI && !outJ) return (f * n + j) * n + i;
  if (outI && outJ) return -1;
  const seam = seams[f * 4 + (outI ? (i < 0 ? 0 : 1) : (j < 0 ? 2 : 3))];
  let depth = outI ? (i < 0 ? -1 - i : i - n) : (j < 0 ? -1 - j : j - n);
  let along = outI ? j : i;
  if (seam.far) depth = n - 1 - depth;
  if (seam.flip) along = n - 1 - along;
  return (seam.face * n + (seam.alongT ? along : depth)) * n + (seam.alongT ? depth : along);
}

export function hash3(a, b, c) {
  let h = Math.imul(a, 0x27d4eb2d) ^ Math.imul(b, 0x165667b1) ^ Math.imul(c, 0x9e3779b1);
  h = Math.imul(h ^ h >>> 15, 0x2c1b3c6d);
  h = Math.imul(h ^ h >>> 12, 0x297a2d39);
  return h ^ h >>> 15;
}

export const JITTER = 0.36;

// Cubic B-spline through a field of n x n cells a face, at (x, y) in cells
export function spline4(field, n, f, x, y) {
  x -= 0.5; y -= 0.5; const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, inside = i > 0 && j > 0 && i < n - 2 && j < n - 2; let sum = 0, all = 0;
  const a = knot(0, u), b = knot(1, u), c = knot(2, u), d = knot(3, u);
  for (let q = 0; q < 4; q++) {
    const w = knot(q, v);
    if (inside) { const k = (f * n + j - 1 + q) * n + i - 1; sum += w * (a * field[k] + b * field[k + 1] + c * field[k + 2] + d * field[k + 3]); all += w; continue; }
    for (let p = 0; p < 4; p++) { const k = cellIndex(n, f, i - 1 + p, j - 1 + q), s = w * (p === 0 ? a : p === 1 ? b : p === 2 ? c : d); if (k >= 0) { sum += s * field[k]; all += s; } }
  }
  return sum / all;
}
const knot = (i, t) => i === 0 ? (1 - t) ** 3 / 6 : i === 1 ? (3 * t ** 3 - 6 * t * t + 4) / 6 : i === 2 ? (-3 * t ** 3 + 3 * t * t + 3 * t + 1) / 6 : t ** 3 / 6;
// Every cell owns one point, displaced from the middle by its own hash.
export function nodePosition(n, index, seed, out, jitter = JITTER) {
  const f = Math.floor(index / (n * n)), rest = index - f * n * n, j = Math.floor(rest / n), i = rest - j * n;
  const h = hash3(index, n, seed);
  return place(f, (i + 0.5 + ((h & 65535) / 65536 - 0.5) * 2 * jitter) / n,
    (j + 0.5 + ((h >>> 16) / 65536 - 0.5) * 2 * jitter) / n, out);
}

export function nodePositions(n, seed) {
  const count = 6 * n * n, P = new Float32Array(count * 3), p = {};
  for (let i = 0; i < count; i++) { nodePosition(n, i, seed, p); P[3 * i] = p.x; P[3 * i + 1] = p.y; P[3 * i + 2] = p.z; }
  return P;
}

// Neighbours of the cells along the rims, in scan order; interior cells use
// plain offsets.
export const STEP_I = [1, 1, 0, -1, -1, -1, 0, 1], STEP_J = [0, 1, 1, 1, 0, -1, -1, -1];
const rims = new Map();
export function rimNeighbours(n) {
  let table = rims.get(n);
  if (!table) {
    table = new Int32Array(6 * (4 * n - 4) * 8);
    let b = 0;
    for (let f = 0; f < 6; f++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      if (i > 0 && j > 0 && i < n - 1 && j < n - 1) { i = n - 2; continue; }
      for (let q = 0; q < 8; q++) table[b++] = cellIndex(n, f, i + STEP_I[q], j + STEP_J[q]);
    }
    rims.set(n, table);
  }
  return table;
}

// Rock parts along its joints: the number of the block that a place is in, of a world cut into
// `f` of them to its radius, and in _joint the block's middle.
export const _joint = { x: 0, y: 0, z: 0 };
export function joint(x, y, z, f, salt) {
  const a = x * f, b = y * f, c = z * f, i = Math.floor(a - 0.5), j = Math.floor(b - 0.5), k = Math.floor(c - 0.5); let best = 1e9, own = 0;
  for (let n = 0; n < 8; n++) {
    const p = i + (n & 1), q = j + (n >> 1 & 1), r = k + (n >> 2), h = hash3(p * 8191 + q, r, salt), dx = p + 0.24 + 0.52 * unit(h) - a, dy = q + 0.24 + 0.52 * unit(h, 10) - b, dz = r + 0.24 + 0.52 * unit(h, 20) - c, d = dx * dx + dy * dy + dz * dz;
    if (d < best) { best = d; own = h; _joint.x = (a + dx) / f; _joint.y = (b + dy) / f; _joint.z = (c + dz) / f; }
  }
  return hash3(own, 3, salt);
}
