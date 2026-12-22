// Where rain falls. Air takes up water over the sea and is carried along by
// the winds of its latitude; hills wring it out on their weather side and
// leave the lee dry. Kept as one number a cell, from desert to rainforest.
import { cellIndex, locate, position, spline4 } from './lattice.js';
import { clamp, mix, smooth } from './shape.js';

const DEG = 180 / Math.PI, bell = (x, w) => Math.exp(-(x / w) * (x / w));
// Share of the land, from the driest up, against how moist it is there
const RANKS = [[0, -0.85], [0.08, -0.60], [0.17, -0.38], [0.28, -0.12], [0.41, 0.10], [0.63, 0.32], [0.87, 0.55], [1, 0.80]];

const LIFT = 0.42, LEE = 0.36, PLAIN = [9000, 160000];

function curve(r) { let k = 1; while (k < RANKS.length - 1 && r > RANKS[k][0]) k++; const [a, p] = RANKS[k - 1], [b, q] = RANKS[k]; return p + (q - p) * (r - a) / (b - a); }

// `height`, `sea` and `area` (drained, km²) are per node of the n grid, `rain`
// how wet the world is as a whole from 0 to 1, `noise` a smooth field of position.
export function solveClimate({ n, height, sea, area, rain = 0.5, noise }) {
  const m = Math.min(n, 128), k = n / m, count = 6 * m * m, h = new Float32Array(count), wet = new Float32Array(count), p = {}, at = {};
  for (let f = 0; f < 6; f++) for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = (f * n + j) * n + i, b = (f * m + Math.floor(j / k)) * m + Math.floor(i / k); h[b] += sea[a] ? 0 : Math.max(0, height[a]) / (k * k); wet[b] += (sea[a] ? 1 : 0) / (k * k); }
  // Air feels the broad swell of the land, not every hill.
  let g = h;
  for (let pass = 0; pass < 3; pass++) {
    const s = new Float32Array(count);
    for (let f = 0, c = 0; f < 6; f++) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++, c++) { let sum = 0, all = 0; for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const e = cellIndex(m, f, i + a, j + b); if (e < 0) continue; const w = (a ? 1 : 2) * (b ? 1 : 2); sum += w * g[e]; all += w; } s[c] = sum / all; }
    g = s;
  }
  // where the air over a cell came from one cell ago
  const from = new Int32Array(count * 4), share = new Float32Array(count * 4), wind = new Float32Array(count * 3), lift = new Float32Array(count), belt = new Float32Array(count), warm = new Float32Array(count), step = Math.PI / 2 / m;
  for (let f = 0, c = 0; f < 6; f++) for (let j = 0; j < m; j++) for (let i = 0; i < m; i++, c++) {
    position(f, (i + 0.5) / m, (j + 0.5) / m, p); const { x, y, z } = p, stray = noise(x * 2.1, y * 2.1, z * 2.1), lat = Math.asin(clamp(y, -1, 1)), away = Math.abs(lat) * DEG + 5 * noise(x * 3 + 9, y * 3, z * 3), t = clamp(away / 90) * Math.PI / 2;
    // trade winds, then westerlies, each leaning toward or from the equator
    let along = -Math.cos(3 * t), up = -0.45 * Math.sin(6 * t) * Math.sign(y || 1); const turn = 0.5 * stray, ca = Math.cos(turn), sa = Math.sin(turn), a2 = along * ca - up * sa; up = along * sa + up * ca; along = a2;
    const q = 1 / Math.sqrt(along * along + up * up + 1e-9); along *= q; up *= q;
    const r = 1 / Math.max(1e-4, Math.hypot(x, z)), ex = -z * r, ez = x * r, nx = -y * x * r, ny = 1 / r * 1, nz = -y * z * r;
    wind[c * 3] = along * ex + up * nx; wind[c * 3 + 1] = up * ny; wind[c * 3 + 2] = along * ez + up * nz;
    const X = x - step * wind[c * 3], Y = y - step * wind[c * 3 + 1], Z = z - step * wind[c * 3 + 2]; locate(X, Y, Z, at);
    const s = at.s * m - 0.5, v = at.t * m - 0.5, a = Math.floor(s), b = Math.floor(v), fs = s - a, ft = v - b; let all = 0, before = 0;
    for (let e = 0; e < 4; e++) { const g = cellIndex(m, at.f, a + (e & 1), b + (e >> 1)), w = g < 0 ? 0 : (e & 1 ? fs : 1 - fs) * (e >> 1 ? ft : 1 - ft); from[c * 4 + e] = Math.max(0, g); share[c * 4 + e] = w; all += w; }
    for (let e = 0; e < 4; e++) { share[c * 4 + e] /= all; before += share[c * 4 + e] * g[from[c * 4 + e]]; }
    lift[c] = g[c] - before; warm[c] = Math.cos(lat) ** 2;
    belt[c] = 0.40 + 1.2 * bell(away, 11) + 0.75 * bell(away - 50, 18) - 0.22 * bell(away - 26, 9);
  }
  // Let the air settle into a steady round.
  const scale = 128 / m, fall = new Float32Array(count); let q = new Float32Array(count).fill(0.5), next = new Float32Array(count);
  for (let round = 0; round < 260; round++) {
    for (let c = 0, e = 0; c < count; c++, e += 4) {
      let v = share[e] * q[from[e]] + share[e + 1] * q[from[e + 1]] + share[e + 2] * q[from[e + 2]] + share[e + 3] * q[from[e + 3]];
      v += (0.45 + 0.55 * warm[c] - v) * 0.13 * scale * wet[c];
      const climb = lift[c], drop = v * (1 - Math.exp(-0.026 * scale * belt[c] * (climb < 0 ? Math.exp(climb / 150) : 1) - Math.max(0, climb) / 750));
      fall[c] = drop; next[c] = v - drop * (1 - 0.32 * (1 - wet[c]));
    }
    const a = q; q = next; next = a;
  }
  // Rain against what the warmth of the place can dry off, ranked over land.
  const dry = new Float32Array(count), land = [];
  for (let c = 0; c < count; c++) { dry[c] = fall[c] / scale / (0.30 + 0.70 * warm[c] * Math.exp(-g[c] / 2600)); if (wet[c] < 0.6) land.push(dry[c]); }
  land.sort((a, b) => a - b); const out = new Float32Array(count), bend = 2 ** (3 * (0.5 - rain));
  for (let c = 0; c < count; c++) {
    let a = 0, b = land.length; while (a < b) { const mid = (a + b) >> 1; if (land[mid] < dry[c]) a = mid + 1; else b = mid; }
    out[c] = curve(Math.pow(land.length ? a / land.length : 0.5, bend));
  }
  return { m: n, moist: settle({ n, m, height, sea, area, wind, broad: out }) };
}

// From weather to country, on the grid the land was cut on. Every range is
// green on the side the wind meets and dry behind, and a great river keeps the
// plain along it green through any desert.
function settle({ n, m, height, sea, area, wind, broad }) {
  const count = 6 * n * n, k = n / m, step = Math.PI / 2 / n, own = new Float32Array(count), mean = new Float32Array(6 * m * m), share = new Float32Array(6 * m * m), p = {}, at = {}, out = new Int8Array(count);
  const rise = (x, y, z) => { locate(x, y, z, at); const i = (at.f * n + Math.min(n - 1, Math.floor(at.t * n))) * n + Math.min(n - 1, Math.floor(at.s * n)); return sea[i] ? 0 : Math.max(0, height[i]); };
  for (let f = 0, i = 0; f < 6; f++) for (let t = 0; t < n; t++) for (let s = 0; s < n; s++, i++) {
    if (sea[i]) continue;
    const c = (f * m + Math.floor(t / k)) * m + Math.floor(s / k), u = wind[c * 3] * step, v = wind[c * 3 + 1] * step, w = wind[c * 3 + 2] * step, h = Math.max(0, height[i]);
    position(f, (s + 0.5) / n, (t + 0.5) / n, p); const { x, y, z } = p;
    const near = rise(x - 1.5 * u, y - 1.5 * v, z - 1.5 * w), mid = rise(x - 4 * u, y - 4 * v, z - 4 * w), far = rise(x - 9 * u, y - 9 * v, z - 9 * w), climb = 0.6 * (h - near) + 0.4 * (h - mid), wall = Math.max(near, mid, far) - h - 120;
    own[i] = LIFT * Math.tanh(climb / 420) - LEE * Math.tanh(Math.max(0, wall) / 700); mean[c] += own[i]; share[c]++;
  }
  // (the weather itself has already been counted: only what differs within it)
  for (let c = 0; c < mean.length; c++) mean[c] = broad[c] - (share[c] ? mean[c] / share[c] : 0);
  for (let f = 0, i = 0; f < 6; f++) for (let t = 0; t < n; t++) for (let s = 0; s < n; s++, i++) {
    let v = spline4(mean, m, f, (s + 0.5) / k, (t + 0.5) / k) + own[i];
    if (!sea[i]) { const great = smooth(Math.log(PLAIN[0]), Math.log(PLAIN[1]), Math.log(area[i])); v += great * Math.max(0, 0.30 - v); }
    out[i] = Math.round(127 * clamp(v, -1, 1));
  }
  return out;
}
