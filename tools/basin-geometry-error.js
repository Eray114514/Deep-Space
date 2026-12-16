// Offline estimate of the object-space change caused by one terrain split.
// Evaluate the actual parent triangle at every child vertex, including sphere
// curvature and the frequency band added by the next level. No rendering.
import { Vector3 } from 'three';
import { Planet } from '../src/planet.js';
import { directionToCubeFaceUV } from '../src/quadtree.js';
import { cubeFaces } from '../src/terrain-grid.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

const { spec, tuning } = canonicalHomeBody();
const planet = new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
const rows = [];
for (const [site, dir] of [
  ['valley', new Vector3(0.6990960995932617, -0.20012228739163196, 0.6864515377086932)],
  ['ridge', new Vector3(...planet.reliefChart.up)],
  ['seam', new Vector3(1, -.29, 1.00001).normalize()],
  ['coast', new Vector3(...planet.coastalDrainage.up)],
]) {
  const address = directionToCubeFaceUV(dir);
  for (const level of [7, 8, 9, 10, 11]) {
    const span = 2 ** (1 - level);
    const origin = x => Math.floor((1 + x) / span) * span - 1;
    const u = origin(address.u), v = origin(address.v);
    const n = planet.gridCellsAtLevel(level);
    const child = 2 * planet.gridCellsAtLevel(level + 1);
    function point(i, j, cells, lod) {
      const d = cubeFaces[address.face](u + i * span / cells, v + j * span / cells, new Vector3()).normalize();
      return d.multiplyScalar(planet.R + planet.height(d, planet.freqAtLevel(lod)));
    }
    const grid = Array.from({ length: (n+1)**2 }, (_, k) => point(k % (n+1), Math.floor(k / (n+1)), n, level));
    const errors = [], parent = new Vector3();
    for (let j = 0; j <= child; j++) for (let i = 0; i <= child; i++) {
      const x = i*n/child, y = j*n/child;
      const a = Math.min(n-1, Math.floor(x)), b = Math.min(n-1, Math.floor(y));
      const k = b*(n+1) + a, s = x-a, t = y-b;
      // Same diagonal as gridTopology in quadtree.js.
      if (s+t <= 1) {
        parent.copy(grid[k]).multiplyScalar(1-s-t).addScaledVector(grid[k+1], s).addScaledVector(grid[k+n+1], t);
      } else {
        parent.copy(grid[k+n+2]).multiplyScalar(s+t-1).addScaledVector(grid[k+1], 1-t).addScaledVector(grid[k+n+1], 1-s);
      }
      errors.push(parent.distanceTo(point(i, j, child, level + 1)));
    }
    errors.sort((a,b) => a-b);
    const max = errors.at(-1), p95 = errors[Math.floor(errors.length * 0.95)];
    if (!Number.isFinite(max)) throw new Error('Invalid terrain residual');
    rows.push({ site, level, cells: n, p95Metres: +p95.toFixed(3), peakMetres: +max.toFixed(3) });
  }
}
console.table(rows);
