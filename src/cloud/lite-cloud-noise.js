// Tileable 64^3 RGBA8 noise volumes for the lite cloud pass.
//   Base noise (liteCloudNoiseTexture):
//     R: Perlin-Worley cloud body (closed cells; low values along cell walls)
//     G: high-frequency Worley for edge erosion
//     B: low-frequency value noise for thickness and coverage breakup
//     A: mid-frequency Perlin-Worley for orbital & mesoscale band continuity
//   Detail noise (liteCloudDetailNoiseTexture):
//     R: cotton Perlin turbulence (zero-centered folding)
//     G: crisp multi-octave Worley billows (cauliflower lobes)
//     B: curling 3D wisp filaments (trailing vapour tendrils)
//     A: fine Perlin-Worley micro-erosion & cirrus fibres
// Seeded and deterministic. It only shapes pixels: nothing in the canonical
// universe (terrain, weather, names) reads it, so it owns its own RNG.
import * as THREE from 'three';

export const LITE_CLOUD_NOISE_SIZE = 64;
export const LITE_CLOUD_DETAIL_SIZE = 64;

function makeSeededRng(initialSeed) {
  let seed = initialSeed | 0;
  return () => {
    seed |= 0;
    seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoiseSamplers(rnd) {
  const valueField = (f) => {
    const a = new Float32Array(f * f * f);
    for (let i = 0; i < a.length; i++) a[i] = rnd();
    return a;
  };
  // Evaluate the periodic Worley field once per octave. A site's influence
  // is zero at one cell, so scatter only its unit sphere into the volume.
  // Distances stay in doubles until the original channel normalisation.
  const pointField = (f, n, second = null) => {
    // When baking cell walls we also need the next site beyond the
    // normal unit support. Include its periodic copies at the corners.
    const radius = second ? 1.5 : 1;
    const apron = Math.ceil(radius);
    const points = new Float32Array(f * f * f * 3);
    for (let i = 0; i < points.length; i++) points[i] = rnd();
    const d = new Float64Array(n * n * n).fill(radius * radius);
    const grid = new Float64Array(n);
    for (let i = 0; i < n; i++) grid[i] = (i + 0.5) / n * f;
    const start = x => Math.max(0, Math.ceil((x - radius) * n / f - 0.5));
    const end = x => Math.min(n, Math.floor((x + radius) * n / f - 0.5) + 1);
    // Duplicate the outermost layer of sites across each wrap boundary.
    for (let z = -apron; z < f + apron; z++) for (let y = -apron; y < f + apron; y++) for (let x = -apron; x < f + apron; x++) {
      const o = (((z + f) % f * f + (y + f) % f) * f + (x + f) % f) * 3;
      const px = x + points[o], py = y + points[o + 1], pz = z + points[o + 2];
      const ix = start(px), iy = start(py), iz = start(pz);
      const ex = end(px), ey = end(py), ez = end(pz);
      for (let k = iz; k < ez; k++) {
        const dz = pz - grid[k];
        for (let j = iy; j < ey; j++) {
          const dy = py - grid[j];
          if (dy * dy + dz * dz >= radius * radius) continue;
          let at = (k * n + j) * n + ix;
          for (let i = ix; i < ex; i++, at++) {
            const dx = px - grid[i];
            const dist = dx * dx + dy * dy + dz * dz;
            if (dist < d[at]) {
              if (second) second[at] = d[at];
              d[at] = dist;
            } else if (second && dist < second[at]) {
              second[at] = dist;
            }
          }
        }
      }
    }
    for (let i = 0; i < d.length; i++) d[i] = 1 - Math.sqrt(d[i]);
    return d;
  };
  const sampleValue = (a, f, x, y, z) => {
    x *= f; y *= f; z *= f;
    const x0 = Math.floor(x), y0 = Math.floor(y), z0 = Math.floor(z);
    let fx = x - x0, fy = y - y0, fz = z - z0;
    fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    fz = fz * fz * fz * (fz * (fz * 6 - 15) + 10);
    const X0 = ((x0 % f) + f) % f, X1 = (X0 + 1) % f;
    const Y0 = ((y0 % f) + f) % f, Y1 = (Y0 + 1) % f;
    const Z0 = ((z0 % f) + f) % f, Z1 = (Z0 + 1) % f;
    const g = (i, j, k) => a[(k * f + j) * f + i];
    const l = (p, q, t) => p + (q - p) * t;
    return l(
      l(l(g(X0, Y0, Z0), g(X1, Y0, Z0), fx), l(g(X0, Y1, Z0), g(X1, Y1, Z0), fx), fy),
      l(l(g(X0, Y0, Z1), g(X1, Y0, Z1), fx), l(g(X0, Y1, Z1), g(X1, Y1, Z1), fx), fy),
      fz,
    );
  };
  return { valueField, pointField, sampleValue };
}

function normalizeChannelsToRGBA(channels, n) {
  const out = new Uint8Array(n * 4);
  for (let c = 0; c < 4; c++) {
    let lo = Infinity;
    let hi = -Infinity;
    const arr = channels[c];
    for (let i = 0; i < n; i++) {
      if (arr[i] < lo) lo = arr[i];
      if (arr[i] > hi) hi = arr[i];
    }
    const span = Math.max(hi - lo, 1e-6);
    for (let i = 0; i < n; i++) {
      out[i * 4 + c] = Math.round(((arr[i] - lo) / span) * 255);
    }
  }
  return out;
}

export function buildLiteCloudNoise(N = LITE_CLOUD_NOISE_SIZE) {
  const rnd = makeSeededRng(0x38b4c10d);
  const { valueField, pointField, sampleValue } = makeNoiseSamplers(rnd);
  const v2 = valueField(2), v4 = valueField(4), v8 = valueField(8), v16 = valueField(16);
  const w3 = pointField(3, N), w6 = pointField(6, N), w12 = pointField(12, N), w8 = pointField(8, N), w16 = pointField(16, N);
  const v3 = valueField(3), w5 = pointField(5, N);
  const n = N * N * N;
  const channels = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let p = 0;
  for (let k = 0; k < N; k++) {
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++, p++) {
        const x = (i + 0.5) / N, y = (j + 0.5) / N, z = (k + 0.5) / N;
        const p4 = sampleValue(v4, 4, x, y, z);
        const p8 = sampleValue(v8, 8, x, y, z);
        const p16 = sampleValue(v16, 16, x, y, z);
        const perlin = p4 * 0.5 + p8 * 0.3 + p16 * 0.2;
        const worley = w3[p] * 0.6 + w6[p] * 0.28 + w12[p] * 0.12;
        channels[0][p] = worley * 0.72 + perlin * 0.42;
        channels[1][p] = w8[p] * 0.62 + w16[p] * 0.38;
        channels[2][p] = sampleValue(v2, 2, x, y, z) * 0.5 + p4 * 0.32 + p8 * 0.18;
        // Channel A: smoother multi-octave ridge/billow for orbital & synoptic structure
        const p3 = sampleValue(v3, 3, x + 0.19, y + 0.37, z + 0.61);
        const w5v = w5[p];
        channels[3][p] = p3 * 0.44 + p8 * 0.24 + w5v * 0.32;
      }
    }
  }
  return normalizeChannelsToRGBA(channels, n);
}

export function buildLiteCloudDetailNoise(N = LITE_CLOUD_DETAIL_SIZE) {
  const rnd = makeSeededRng(0x91e7a24f);
  const { valueField, pointField, sampleValue } = makeNoiseSamplers(rnd);
  const p3 = valueField(3), p6 = valueField(6), p12 = valueField(12);
  const p4a = valueField(4), p4b = valueField(4), b2x = valueField(2), b2y = valueField(2), b2z = valueField(2);
  const w4 = pointField(4, N), w8 = pointField(8, N), w16 = pointField(16, N);
  const n = N * N * N;
  const channels = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  let idx = 0;
  for (let k = 0; k < N; k++) {
    for (let j = 0; j < N; j++) {
      for (let i = 0; i < N; i++, idx++) {
        const x = (i + 0.5) / N, y = (j + 0.5) / N, z = (k + 0.5) / N;
        // R: Cottony multi-octave turbulence (folds smooth shapes into cumulus edges)
        const v3 = sampleValue(p3, 3, x, y, z);
        const v6 = sampleValue(p6, 6, x, y, z);
        const v12 = sampleValue(p12, 12, x, y, z);
        channels[0][idx] = v3 * 0.52 + v6 * 0.31 + v12 * 0.17;

        // G: Crisp multi-scale cauliflower Worley billows
        const wg4 = w4[idx];
        const wg8 = w8[idx];
        const wg16 = w16[idx];
        channels[1][idx] = wg4 * 0.54 + wg8 * 0.31 + wg16 * 0.15;

        // B: Curling 3D wisp filaments formed by intersection of two domain-warped sheets
        const wx = sampleValue(b2x, 2, x + 0.31, y + 0.11, z + 0.73) - 0.5;
        const wy = sampleValue(b2y, 2, x + 0.67, y + 0.43, z + 0.19) - 0.5;
        const wz = sampleValue(b2z, 2, x + 0.13, y + 0.89, z + 0.47) - 0.5;
        const px = x + wx * 0.14, py = (y + wy * 0.14) * 2.0, pz = z + wz * 0.14;
        const sA = (sampleValue(p4a, 4, px, py, pz) - 0.5) * 2.0;
        const sB = (sampleValue(p4b, 4, px + 0.37, py + 0.71, pz + 0.19) - 0.5) * 2.0;
        const dist = Math.hypot(sA, sB);
        channels[2][idx] = Math.max(0, 1.0 - dist / 0.42);

        // A: Fine Perlin-Worley micro-erosion & cirrus fibres
        channels[3][idx] = v6 * 0.42 + wg8 * 0.36 + wg16 * 0.22;
      }
    }
  }
  return normalizeChannelsToRGBA(channels, n);
}

// F2 - F1 vanishes where neighbouring cells meet. Bake two scales of
// wall distance and core strength so the entire sun march can reuse them.
export function buildCloudCells(n = LITE_CLOUD_NOISE_SIZE) {
  const { pointField } = makeNoiseSamplers(makeSeededRng(0x7312acde));
  const data = new Uint8Array(n ** 3 * 4);
  for (const [channel, count] of [[0, 5], [2, 9]]) {
    const second = new Float64Array(n ** 3).fill(Infinity);
    const cores = pointField(count, n, second);
    for (let i = 0; i < cores.length; i++) {
      const wall = Math.sqrt(second[i]) - (1 - cores[i]);
      data[i * 4 + channel] = Math.round(Math.min(1, wall * 2.5) * 255);
      data[i * 4 + channel + 1] = Math.round(Math.max(0, cores[i]) * 255);
    }
  }
  return data;
}

function noiseTexture(name, build, size) {
  const texture = new THREE.Data3DTexture(build(size), size, size, size);
  texture.name = name;
  texture.format = THREE.RGBAFormat;
  texture.type = THREE.UnsignedByteType;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

let shared, sharedDetail, sharedCells;

export function liteCloudNoiseTexture() {
  return shared ??= noiseTexture('lite-cloud.noise', buildLiteCloudNoise, LITE_CLOUD_NOISE_SIZE);
}

export function liteCloudDetailNoiseTexture() {
  return sharedDetail ??= noiseTexture('lite-cloud.detail-noise', buildLiteCloudDetailNoise, LITE_CLOUD_DETAIL_SIZE);
}

export function liteCloudCellTexture() {
  return sharedCells ??= noiseTexture('lite-cloud.cells', buildCloudCells, LITE_CLOUD_NOISE_SIZE);
}
