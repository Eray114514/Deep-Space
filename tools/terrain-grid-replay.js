// Fixed cells from the B4 mountain traverse. Keep noise generation separate
// from worker scheduling, vertex packing and GPU submission.
import { Vector3 } from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { sampleGrid } from '../src/terrain-grid.js';
import assert from 'node:assert/strict';

const { spec, tuning } = canonicalHomeBody();
const planet = new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
const terrain = TerrainHeightField.fromSnapshot(planet.createGridSnapshot());
// Same start and camera direction as --site basin --only B4 --return.
const up = new Vector3(0.6990960995932617, -0.20012228739163196, 0.6864515377086932);
const forward = new Vector3(-0.14605116675421165, -0.9791825085691958, -0.14096336971664064);
const side = forward.clone().cross(up).normalize();
const cells = [];
for (const level of [8, 10, 12, 13, 14, 15]) {
  const step = 2 / (1 << level);
  for (let x = 0; x <= 18000; x += 3000) {
    const d = up.clone().addScaledVector(side, x / planet.R);
    assert.ok(d.x > Math.max(Math.abs(d.y), Math.abs(d.z)));
    const u0 = Math.floor(-d.z / d.x / step) * step;
    const v0 = Math.floor(d.y / d.x / step) * step;
    cells.push({ face: 0, u0, v0, u1: u0 + step, v1: v0 + step, cells: planet.gridCellsAtLevel(level),
      frequency: planet.freqAtLevel(level), level });
  }
}
const run = () => cells.map(cell => sampleGrid(terrain, cell));
const reference = run();
const times = [];
for (let i = 0; i < 5; i++) {
  const start = performance.now();
  const result = run();
  times.push(Math.round(performance.now() - start));
  assert.deepEqual(result, reference);
}
console.log({ radius: planet.R, tiles: cells.length, samples: reference.reduce((s, grid) => s + grid.heights.length, 0),
  times, medianMs: times.slice().sort((a, b) => a - b)[2] });
planet.dispose();
