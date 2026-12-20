import { hash3i, hashFloat } from './rng.js';

// Two fixed neighbourhood slots cover the two authored crater lanes. Values
// are exact Float64 hash results, never interpolated heights. Arbitrary lane,
// seed or cell changes replace a slot; no spatial/universe-sized cache grows.
export class TerrainCraterField {
  constructor() {
    this.slots = Array.from({ length: 2 }, () => ({
      seed: NaN, x: NaN, y: NaN, z: NaN, end: 0, sites: new Float64Array(27 * 8),
    }));
  }

  neighbourhood(cx, cy, cz, seed, lane) {
    const slot = this.slots[(lane & 1)];
    if (slot.seed === seed && slot.x === cx && slot.y === cy && slot.z === cz) return slot;
    slot.seed = seed; slot.x = cx; slot.y = cy; slot.z = cz;
    let index = 0;
    for (let dz = -1; dz <= 1; dz++) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const hash = hash3i(cx + dx, cy + dy, cz + dz, seed);
          const x = hashFloat(hash, 0), y = hashFloat(hash, 1), z = hashFloat(hash, 2);
          const r = 0.16 + ((hash >>> 4) % 64) / 64 * 0.26;
          // Reject support spheres that miss the entire query cell, once
          // per cell. Preserve both the summation order and the two separate
          // subtractions used by the collision sampler.
          const ax = Math.max(0, Math.abs(dx + x - 0.5) - 0.5);
          const ay = Math.max(0, Math.abs(dy + y - 0.5) - 0.5);
          const az = Math.max(0, Math.abs(dz + z - 0.5) - 0.5);
          if (ax * ax + ay * ay + az * az > r * r * 2.56 + 1e-12) continue;
          slot.sites[index++] = cx + dx;
          slot.sites[index++] = x;
          slot.sites[index++] = cy + dy;
          slot.sites[index++] = y;
          slot.sites[index++] = cz + dz;
          slot.sites[index++] = z;
          slot.sites[index++] = r;
          slot.sites[index++] = 0.35 + ((hash >>> 10) % 64) / 64 * 0.65;
        }
      }
    }
    slot.end = index;
    return slot;
  }
}
