import * as THREE from 'three';
import { makeRng } from './rng.js';

// A stationary sample of a directional wind sea. Large swells still use the
// time-dependent dispersion relation shared with the CPU contact solver.
// Build this once per session, then advect independent bands at their own
// phase speeds. No frame-by-frame FFT, downloads or per-planet textures.
const LOG_SIZE = 8;
const SIZE = 1 << LOG_SIZE;
const TAU = Math.PI * 2;
let spectrumTexture;

// Inverse radix-2 transform, unnormalised (we normalise the field by RMS).
function inverse(real, imag, base, stride) {
  for (let i = 1, j = 0; i < SIZE; i++) {
    let bit = SIZE >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i >= j) continue;
    const a = base + i * stride, b = base + j * stride;
    const r = real[a], m = imag[a];
    real[a] = real[b]; imag[a] = imag[b];
    real[b] = r; imag[b] = m;
  }
  for (let half = 1; half < SIZE; half *= 2) {
    const c = Math.cos(Math.PI / half), s = Math.sin(Math.PI / half);
    for (let start = 0; start < SIZE; start += half * 2) {
      let x = 1, y = 0;
      for (let j = 0; j < half; j++) {
        const a = base + (start + j) * stride, b = a + half * stride;
        const r = x * real[b] - y * imag[b], m = y * real[b] + x * imag[b];
        real[b] = real[a] - r; imag[b] = imag[a] - m;
        real[a] += r; imag[a] += m;
        const nx = x * c - y * s;
        y = x * s + y * c; x = nx;
      }
    }
  }
}

export function bakeWindSea() {
  const rng = makeRng('ocean:wind-sea:v1');
  const count = SIZE ** 2;
  const height = new Float32Array(count), quadrature = new Float32Array(count);
  for (let i = 1; i < count; i++) {
    const x = (i + SIZE / 2) % SIZE - SIZE / 2;
    const y = ((i >> LOG_SIZE) + SIZE / 2) % SIZE - SIZE / 2;
    // Phillips short-wave tail. The angular spread grows for shorter waves.
    // A circular high cut keeps grid axes out of both derivatives.
    const k2 = x * x + y * y;
    const along = x * x / k2;
    const directional = along * (0.25 + 0.75 * along) + 0.035;
    const a = Math.sqrt(-2 * Math.log(1 - rng()) * directional)
      * Math.exp(-65 / k2 - k2 / 5600) / k2;
    const phase = TAU * rng();
    height[i] = a * Math.cos(phase);
    quadrature[i] = a * Math.sin(phase);
  }
  // Taking the real part superposes each mode with its conjugate.
  for (let i = 0; i < SIZE; i++) inverse(height, quadrature, i * SIZE, 1);
  for (let i = 0; i < SIZE; i++) inverse(height, quadrature, i, SIZE);
  const ix = (x, y) => (y & (SIZE - 1)) * SIZE + (x & (SIZE - 1));
  const data = new Uint8ClampedArray(count * 4);
  let variance = 0, slope = 0;
  for (let i = 0; i < count; i++) {
    variance += height[i] ** 2;
    slope += (height[ix(i + 1, i >> LOG_SIZE)] - height[ix(i - 1, i >> LOG_SIZE)]) ** 2;
  }
  const norm = Math.sqrt(count / variance), gradient = Math.sqrt(count / slope);
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = ix(x, y), z = height[i] * norm;
    const l = height[ix(x - 1, y)], r = height[ix(x + 1, y)];
    const d = height[ix(x, y - 1)], u = height[ix(x, y + 1)];
    // Derivative of a slightly crest-sharpened profile. The last two
    // channels carry height and convergence, averaged by hardware mips.
    const scale = gradient * Math.max(0.42, 1 + z * 0.21);
    data[i * 4] = 127.5 + 38 * (r - l) * scale;
    data[i * 4 + 1] = 127.5 + 38 * (u - d) * scale;
    data[i * 4 + 2] = 127.5 + 40 * z;
    data[i * 4 + 3] = 127.5 + 68 * (4 * height[i] - l - r - d - u) * gradient;
  }
  return new Uint8Array(data.buffer);
}

export function windSeaTexture() {
  if (!spectrumTexture) {
    const map = new THREE.DataTexture(bakeWindSea(), SIZE, SIZE);
    map.name = 'Ocean / wind sea';
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    map.generateMipmaps = true;
    map.needsUpdate = true;
    spectrumTexture = map;
  }
  return spectrumTexture;
}

// Each band has a full orthogonal frame. Two projections alone always
// have a common tangent where both collapse to lines. Keep their support
// independent of the viewing direction, even at the poles.
const spans = [5.7, 26, 113, 438, 1750, 7950];
export function windSeaBands(seed, gravity, seaState) {
  const random = makeRng(seed + ':ocean-wind:v1');
  const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(
    random() * TAU, random() * TAU, random() * TAU));
  const spread = THREE.MathUtils.clamp(seaState.langmuirStrength, 0, 1);
  const bands = [];
  for (const [i, size] of spans.entries()) {
    const frame = new THREE.Quaternion().setFromEuler(new THREE.Euler(i * 0.83, i * 0.51, 0.32))
      .premultiply(rotation);
    for (let j = 0; j < 3; j++) {
      const axis = new THREE.Vector3().setComponent(j, 1).applyQuaternion(frame);
      const u = new THREE.Vector3().setComponent((j + 1) % 3, 1).applyQuaternion(frame);
      u.applyAxisAngle(axis, (i % 2 ? -0.31 : 0.16) + j * (1.2 - spread * 0.46) + 0.21 * random());
      const v = new THREE.Vector3().crossVectors(axis, u);
      const span = size * (1 + j * 0.173) * (0.82 + seaState.swellSteepness * 0.16);
      const speed = Math.sqrt(gravity * span / (TAU * 16));
      bands.push({ u, v, span, speed, rowU: new THREE.Vector4(), rowV: new THREE.Vector4() });
    }
  }
  return bands;
}

export function updateWindSea(bands, anchor, seconds) {
  for (const { u, v, span, speed, rowU, rowV } of bands) {
    const x = (anchor.dot(u) - seconds * speed) / span;
    const y = anchor.dot(v) / span;
    rowU.set(u.x / span, u.y / span, u.z / span, x - Math.floor(x));
    rowV.set(v.x / span, v.y / span, v.z / span, y - Math.floor(y));
  }
}
