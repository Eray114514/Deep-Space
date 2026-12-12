import * as THREE from 'three';
import { waterGridCoordinate } from './near-water-geometry.js';

// A 64 KiB local horizon map, updated only when a water survey is published.
// Reuse the signed bathymetry from the worker. No extra terrain queries or
// scene captures. Square-root encoding preserves low dunes below high cliffs.
const SIZE = 256;
const WIDTH = 4096;

export function createShoreReflection(material, planet) {
  const data = new Uint8Array(SIZE * SIZE);
  const map = new THREE.DataTexture(data, SIZE, SIZE, THREE.RedFormat);
  map.name = 'Ocean / shore elevation';
  map.minFilter = map.magFilter = THREE.LinearFilter;
  map.needsUpdate = true;
  material.addEventListener('dispose', () => map.dispose());
  const u = new THREE.Vector4(), v = new THREE.Vector4();
  const land = planet.pal?.land;
  const sand = land?.[0]?.c || new THREE.Color(0.35, 0.26, 0.17);
  const slope = land?.[Math.min(2, land.length - 1)]?.c || sand;
  const tint = slope.clone().lerp(sand, 0.22);
  const index = new Uint16Array(SIZE);
  const fraction = new Float32Array(SIZE);

  material.userData.updateShore = ({ depth, tangent, bitangent, grid }) => {
    u.w = 0;
    if (grid.size < WIDTH || !depth.some(value => value < -0.5)) return;
    // Invert the graded survey once per axis, not once per texel.
    let cell = 0;
    for (let x = 0; x < SIZE; x++) {
      const metres = (x + 0.5 - SIZE / 2) * WIDTH / SIZE;
      while (cell < grid.cells - 1 && waterGridCoordinate(grid, cell + 1) < metres) cell++;
      const left = waterGridCoordinate(grid, cell);
      index[x] = cell;
      fraction[x] = (metres - left) / (waterGridCoordinate(grid, cell + 1) - left);
    }
    const stride = grid.cells + 1;
    let peak = 0;
    for (let y = 0; y < SIZE; y++) {
      const row = index[y] * stride;
      for (let x = 0; x < SIZE; x++) {
        const k = row + index[x];
        const a = depth[k] + (depth[k + 1] - depth[k]) * fraction[x];
        const b = depth[k + stride] + (depth[k + stride + 1] - depth[k + stride]) * fraction[x];
        const h = Math.max(0, -a - (b - a) * fraction[y]);
        data[y * SIZE + x] = Math.min(255, Math.round(Math.sqrt(h) * 8));
        peak = Math.max(peak, h);
      }
    }
    if (peak < 0.5) return;
    u.set(tangent.x / WIDTH, tangent.y / WIDTH, tangent.z / WIDTH, 1);
    v.set(bitangent.x / WIDTH, bitangent.y / WIDTH, bitangent.z / WIDTH, 0);
    map.needsUpdate = true;
  };
  return {
    uShoreHeight: { value: map },
    uShoreU: { value: u },
    uShoreV: { value: v },
    uShoreTint: { value: tint },
  };
}
