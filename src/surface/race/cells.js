// The cells of the ground around a place, numbered as src/vegetation/surface-cells.js numbers them, for a thread:
// that one reads "three" by its name, which only the page knows.
import { direction } from '../../vegetation/cell-grid.js';
import { Vector3 } from '../../../vendor/three.core.js';

const QUARTER = Math.PI / 4, _dir = new Vector3();

/** [{ face, x, y, n, distance, key }], the nearest first. */
export function cellsAround(up, planet, size, radius) {
  const n = Math.ceil(planet.R * Math.PI / (2 * size)), reach = (radius + size * 1.5) / planet.R, cells = [];
  for (let face = 0; face < 6; face++) {
    const axis = face >> 1, major = up.getComponent(axis) * (face & 1 ? -1 : 1); if (major < 1 / Math.sqrt(3) - reach || major <= 0) continue;
    const at = (k) => (Math.atan(up.getComponent((axis + k) % 3) / major) / QUARTER + 1) * n / 2, cx = Math.floor(at(1)), cy = Math.floor(at(2)), span = Math.ceil(reach * n / (2 * QUARTER * Math.max(.15, major - reach))) + 2;
    for (let y = Math.max(0, cy - span); y < Math.min(n, cy + span + 1); y++) for (let x = Math.max(0, cx - span); x < Math.min(n, cx + span + 1); x++) {
      const distance = direction(face, x + .5, y + .5, n, _dir).distanceTo(up) * planet.R; if (distance <= radius + size) cells.push({ face, x, y, n, distance, key: (face * 2097152 + y) * 2097152 + x });
    }
  }
  return cells.sort((a, b) => a.distance - b.distance || a.face - b.face || a.y - b.y || a.x - b.x);
}
