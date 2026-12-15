// A tile of gradient turbulence and three independent families of expanding
// bubbles. Scatter parabolic profiles with different ages. The interpolation
// across a bubble's centre then stays round, without cones or faceted peaks.
import * as THREE from 'three';
import { makeRng } from '../../../rng.js';

const size = 96;
let texture;

// Trilinear gradient noise. Along a row the four YZ neighbours give
// the same affine function of X throughout each lattice cell. Collapse
// those four corners once per column instead of eight dots per voxel.
function accumulateGradients(field, gradients, n, cells, gain) {
  const cell = new Int32Array(n);
  const fraction = new Float64Array(n);
  const weight = new Float64Array(n);
  const slope = new Float64Array(cells + 1);
  const offset = new Float64Array(cells + 1);
  for (let k = 0; k < n; k++) {
    cell[k] = Math.floor(k * cells / n);
    const x = fraction[k] = k * cells / n - cell[k];
    weight[k] = x * x * x * (10 + x * (6 * x - 15));
  }

  let i = 0;
  for (let z = 0; z < n; z++) {
    for (let y = 0; y < n; y++) {
      slope.fill(0);
      offset.fill(0);
      for (let dz = 0; dz <= 1; dz++) {
        const a = (cell[z] + dz) % cells;
        const vz = fraction[z] - dz;
        for (let dy = 0; dy <= 1; dy++) {
          const b = (cell[y] + dy) % cells;
          const vy = fraction[y] - dy;
          const w = (dz ? weight[z] : 1 - weight[z]) * (dy ? weight[y] : 1 - weight[y]);
          let g = 3 * cells * (a * cells + b);
          for (let x = 0; x < cells; x++, g += 3) {
            slope[x] += gradients[g] * w;
            offset[x] += (gradients[g + 1] * vy + gradients[g + 2] * vz) * w;
          }
        }
      }
      slope[cells] = slope[0];
      offset[cells] = offset[0];
      for (let x = 0; x < n; x++) {
        const j = cell[x], f = fraction[x];
        const left = slope[j] * f + offset[j];
        const right = slope[j + 1] * (f - 1) + offset[j + 1];
        field[i++] += (left + (right - left) * weight[x]) * gain;
      }
    }
  }
}

export function makeErosionData(n = size) {
  const rand = makeRng('cloud:entrainment:01');
  const data = new Uint8Array(4 * n ** 3);
  const field = new Float32Array(n ** 3);
  const unitByte = x => Math.max(0, Math.min(255, Math.round(255 * x)));

  for (const [channel, count] of [[1, 6], [2, 12], [3, 24]]) {
    field.fill(-4);
    const step = n / count;
    for (let site = 0; site < count ** 3; site++) {
      const px = (site % count + rand()) * step;
      const py = (Math.floor(site / count) % count + rand()) * step;
      const pz = (Math.floor(site / (count * count)) + rand()) * step;
      const age = 0.87 + rand() * 0.26;
      const radius = 1.26 * step;
      const inv = 1 / (step * step);
      for (let z = Math.floor(pz - radius); z <= pz + radius; z++) {
        const dz = z - pz;
        for (let y = Math.floor(py - radius); y <= py + radius; y++) {
          const dy = y - py;
          const h = age - (dz * dz + dy * dy) * inv;
          if (h < 0) continue;
          const row = ((z + n) % n * n + (y + n) % n) * n;
          const rx = Math.sqrt(h / inv);
          for (let x = Math.ceil(px - rx); x <= px + rx; x++) {
            const dx = x - px;
            const i = row + (x + n) % n;
            const f = h - dx * dx * inv;
            if (f < field[i] - 0.10) continue;
            const gap = Math.max(0, 0.10 - Math.abs(f - field[i]));
            field[i] = Math.max(f, field[i]) + 2.5 * gap * gap;
          }
        }
      }
    }
    for (let i = 0; i < field.length; i++) data[i * 4 + channel] = unitByte(0.5 + (field[i] - 0.72) * 1.08);
  }

  field.fill(0);
  for (const [cells, gain] of [[5, 0.80], [10, 0.39], [20, 0.18]]) {
    const gradients = new Float32Array(cells ** 3 * 3);
    for (let i = 0; i < gradients.length; i += 3) {
      const z = rand() * 2 - 1;
      const r = Math.sqrt(1 - z * z);
      const az = 2 * Math.PI * rand();
      gradients[i] = r * Math.cos(az);
      gradients[i + 1] = r * Math.sin(az);
      gradients[i + 2] = z;
    }
    accumulateGradients(field, gradients, n, cells, gain);
  }
  for (let i = 0; i < field.length; i++) data[i * 4] = unitByte(0.5 + field[i]);
  return data;
}

export function thermalNoise() {
  if (texture) return texture;
  texture = new THREE.Data3DTexture(makeErosionData(), size, size, size);
  texture.name = 'cloud.entrainment';
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = THREE.RepeatWrapping;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
