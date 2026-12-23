// The strips that stand for the sward past its blades (webgpu/world/sward-band-wgsl.js):
// one patch is a few of them about its foot. They are turned to the eye as they are drawn,
// each off it by an angle of its own, so that no two run into one line.
//   position  where the strip stands, and 0 at its foot, 1 at its top
//   normal    how far along it (in metres of the patch), its angle, its height beside the others
//   color     where along the grass it is cut from, its tone, its number
import * as THREE from 'three';

const TIERS = {
  // of a patch to half a metre
  far: { strips: 2, spread: 0.34, half: 0.42 },
  wide: { strips: 2, spread: 0.85, half: 1.10 },
  crest: { strips: 2, spread: 2.5, half: 3.40 },
};

export function buildSwardBand(rng, tier, height = 1) {
  const { strips, spread, half } = TIERS[tier], pos = [], nrm = [], col = [], idx = [];
  for (let i = 0; i < strips; i++) {
    const r = Math.sqrt((i + 0.25 + 0.5 * rng()) / strips) * spread, a = i * 2.39996323 + rng() * 0.8;
    const at = [Math.cos(a) * r, Math.sin(a) * r], yaw = (rng() - 0.5) * 1.25, rise = height * (0.84 + 0.32 * rng()), cut = rng() * 64, tone = 0.93 + 0.14 * rng(), n = pos.length / 3;
    for (const t of [0, 1]) for (const s of [-1, 1]) { pos.push(at[0], t, at[1]); nrm.push(s * half, yaw, rise); col.push(cut, tone, i); }
    idx.push(n, n + 1, n + 3, n, n + 3, n + 2);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.5 * height, 0), Math.hypot(spread + half, height));
  g.userData.band = true;
  return g;
}

// How high a patch of leaves stands, to where nine tenths of it have ended, and the mean
// colour of what shows of it: the upper leaves hide the rest.
export function swardLook(geometry) {
  const { position, color } = geometry.attributes, P = position.array, C = color.array, I = geometry.index.array, mean = [0, 0, 0];
  const heights = Float32Array.from({ length: position.count }, (_, i) => P[3 * i + 1]).sort();
  let all = 0;
  for (let i = 0; i < I.length; i += 3) {
    const [a, b, c] = [3 * I[i], 3 * I[i + 1], 3 * I[i + 2]], u = [0, 1, 2].map((k) => P[b + k] - P[a + k]), v = [0, 1, 2].map((k) => P[c + k] - P[a + k]);
    const area = Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) * Math.max(0, P[a + 1] + P[b + 1] + P[c + 1]) ** 1.5;
    all += area;
    for (let k = 0; k < 3; k++) mean[k] += area * (Math.abs(C[a + k]) + Math.abs(C[b + k]) + Math.abs(C[c + k])) / 3;
  }
  return { height: heights[Math.floor(heights.length * 0.9)], mean: mean.map((m) => m / all) };
}
