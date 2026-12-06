#!/usr/bin/env node
// Calibration of the lite cloud coverage threshold (src/cloud/lite-cloud-pass.js,
// cloudDensity, and its WGSL mirror). Pure Node, reads the real noise volume.
//
// 1. Field statistics: the mixed cell fields are bell-shaped; their mean and
//    spread set the rank (logistic CDF) that turns a weather coverage into an
//    area. Printed for the near (lod 2), mid and far mixes.
// 2. Opening fit: up close erosion strips a rim off every cloud, so the rank
//    threshold has to open past the bare area for the share of columns that
//    read as cloud (vertical optical depth > 0.5) to equal the coverage. The
//    opening is bisected per coverage and fitted with a cubic.
//
// Usage: node tools/cloud-coverage-calibration.js
import { buildLiteCloudNoise, LITE_CLOUD_NOISE_SIZE as N } from '../src/cloud/lite-cloud-noise.js';

const data = buildLiteCloudNoise(N);
const sat = (x) => Math.min(1, Math.max(0, x));
const ss = (a, b, x) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
// Trilinear, repeating, texel-centred lookup of one channel.
function tex(x, y, z, c) {
  x = x * N - 0.5; y = y * N - 0.5; z = z * N - 0.5;
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  const fx = x - ix, fy = y - iy, fz = z - iz;
  const w = (v) => ((v % N) + N) % N;
  const at = (i, j, k) => data[((w(k) * N + w(j)) * N + w(i)) * 4 + c] / 255;
  const l = (a, b, t) => a + (b - a) * t;
  return l(
    l(l(at(ix, iy, iz), at(ix + 1, iy, iz), fx), l(at(ix, iy + 1, iz), at(ix + 1, iy + 1, iz), fx), fy),
    l(l(at(ix, iy, iz + 1), at(ix + 1, iy, iz + 1), fx), l(at(ix, iy + 1, iz + 1), at(ix + 1, iy + 1, iz + 1), fx), fy),
    fz);
}
function lcg(seed) { return () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296; }

// Shader constants (home-world tuning: layer depth, extinction, sharpness).
const DEPTH = 11000, EXT = 0.005, SHARP = 5, HAZE = 0.05, BILLOW = 0.4, NEAR = 0.85;
const MEAN = 0.505, SPREAD_NEAR = 0.088;
const topBase = (thick) => 0.21 + (0.46 - 0.21) * ss(0.3, 0.72, thick);
const towerTop = (wide, thick) => 0.52 * ss(0.55, 0.8, wide) * ss(0.4, 0.74, thick);

function fields(q) {
  const [x, y, z] = q;
  return {
    base: tex(x / 27000, y / 27000, z / 27000, 0),
    wide: tex(y / 63000 + 0.5, z / 63000 + 0.5, x / 63000 + 0.5, 0),
    thick: tex(z / 149000 + 0.37, x / 149000 + 0.37, y / 149000 + 0.37, 2),
    small: tex(z / 8300 + 0.29, x / 8300 + 0.29, y / 8300 + 0.29, 0),
    g7: tex(x / 7300, y / 7300, z / 7300, 1),
  };
}

// cloudDensity at lod 2 next to the camera (fine = 1, no far or sheet blend,
// no step softening) for a given opening.
function density(q, f, h, cov, opening) {
  const raw = f.base * 0.46 + f.wide * 0.2 + f.small * 0.34;
  const base = sat((raw - 0.22) / 0.6);
  const rank = 1 / (1 + Math.exp(-1.702 * (raw - MEAN) / SPREAD_NEAR));
  let top = topBase(f.thick) * (0.5 + 0.5 * base * base) + towerTop(f.wide, f.thick) * ss(0.35, 0.7, base);
  top *= 1 - (0.22 * (1 - f.small) + 0.12 * (1 - f.g7));
  const profile = ss(0, 0.05, h) * (1 - ss(top * 0.74, top, h));
  const cut = 1 - opening;
  let d = sat((rank * profile - Math.max(cut, cut * profile)) / opening);
  if (d <= 0) return 0;
  const [x, y, z] = q;
  let e = (1 - f.g7) * 0.34 * (1 - d);
  e += (1 - tex(z / 1900 + 0.13, x / 1900 + 0.13, y / 1900 + 0.13, 1)) * 0.26 * NEAR * (1 - d);
  e += (1 - tex(y / 640 + 0.71, z / 640 + 0.71, x / 640 + 0.71, 1)) * BILLOW * NEAR * NEAR * (1 - d);
  e = Math.min(e, 0.9);
  d = sat((d - e) / (1 - e));
  return Math.pow(sat((d - HAZE) * SHARP), 1.15) * cov * 1.3;
}

// 1. Field statistics.
{
  const rnd = lcg(12345);
  const n = 20000;
  const acc = { near: [0, 0], mid: [0, 0], far: [0, 0] };
  for (let i = 0; i < n; i++) {
    const f = fields([rnd() * 3e6, rnd() * 3e6, rnd() * 3e6]);
    const mix = {
      near: f.base * 0.46 + f.wide * 0.2 + f.small * 0.34,
      mid: f.base * 0.7 + f.wide * 0.3,
      far: f.base * 0.35 + f.wide * 0.65,
    };
    for (const k in mix) { acc[k][0] += mix[k]; acc[k][1] += mix[k] * mix[k]; }
  }
  console.log('field   mean   spread');
  for (const k in acc) {
    const mean = acc[k][0] / n;
    console.log(k.padEnd(6), mean.toFixed(3), Math.sqrt(acc[k][1] / n - mean * mean).toFixed(3));
  }
}

// 2. Opening fit over a fixed column set, so the bisection is monotone.
const STEPS = 40;
const rnd = lcg(777);
const cols = Array.from({ length: 4000 }, () => {
  const q = [rnd() * 3e6, 6.4e6 + rnd() * 1e5, rnd() * 3e6];
  return { q, f: fields(q) };
});
function covered(cov, opening) {
  let n = 0;
  for (const { q, f } of cols) {
    let tau = 0;
    for (let k = 0; k < STEPS; k++) tau += density(q, f, (k + 0.5) / STEPS, cov, opening) * EXT * DEPTH / STEPS;
    if (tau > 0.5) n++;
  }
  return n / cols.length;
}
const points = [];
console.log('\ncoverage  opening');
for (const c of [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0]) {
  const target = Math.min(c, 0.95);
  let lo = 0.01, hi = 4;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    if (covered(c, mid) < target) lo = mid; else hi = mid;
  }
  const s = (lo + hi) / 2;
  points.push([c, s]);
  console.log(c.toFixed(2).padStart(8), s.toFixed(3).padStart(8));
}

// Least-squares cubic s(c) = a0 + c (a1 + c (a2 + c a3)).
const A = Array.from({ length: 4 }, () => new Array(5).fill(0));
for (const [c, s] of points) {
  const p = [1, c, c * c, c * c * c];
  for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) A[i][j] += p[i] * p[j]; A[i][4] += p[i] * s; }
}
for (let i = 0; i < 4; i++) {
  let m = i;
  for (let r = i + 1; r < 4; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
  [A[i], A[m]] = [A[m], A[i]];
  for (let r = 0; r < 4; r++) {
    if (r === i) continue;
    const k = A[r][i] / A[i][i];
    for (let j = i; j < 5; j++) A[r][j] -= k * A[i][j];
  }
}
const a = A.map((row, i) => row[4] / row[i]);
console.log(`\nopening = ${a[0].toFixed(3)} + cov * (${a[1].toFixed(3)} + cov * (${a[2].toFixed(3)} + cov * ${a[3].toFixed(3)}))`);
console.log('shader caps it at 1.25: a full deck keeps a fifth of its sky in pores.');
