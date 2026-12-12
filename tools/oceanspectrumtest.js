// node tools/oceanspectrumtest.js
import assert from 'node:assert/strict';
import { MeshBasicMaterial, Vector3 } from 'three';
import { bakeWindSea, updateWindSea, windSeaBands } from '../src/ocean-spectrum.js';
import { createOceanClimate, OCEAN_ARCHETYPES, sampleOceanClimate } from '../src/ocean-climate.js';
import { createShoreReflection } from '../src/ocean-shore.js';
import { waterGridCoordinate } from '../src/near-water-geometry.js';

const field = bakeWindSea();
assert.deepEqual(field, bakeWindSea());
const size = Math.sqrt(field.length / 4);
const pixels = size * size;
const rms = [];
for (let channel = 0; channel < 4; channel++) {
  let bias = 0, power = 0, clipped = 0;
  for (let i = channel; i < field.length; i += 4) {
    const sample = field[i] - 127.5;
    power += sample ** 2;
    bias += sample;
    if (Math.abs(sample) === 127.5) clipped++;
  }
  assert.ok(Math.abs(bias / pixels) < 0.3, 'unresolved waves leave a neutral mip');
  assert.ok(clipped / pixels < 0.02);
  rms.push(Math.sqrt(power / pixels));
}
assert.ok(rms[0] > rms[1] * 1.4 && rms[1] > 15, 'directional spread');
assert.ok(rms[2] > 30 && rms[3] > 20, 'height and convergence');

// Exact same wave sample on both sides of a 256 m anchor boundary,
// including accelerated game clocks and planets with million-metre radii.
const shore = new Vector3(3276991.125, -4609123.125, 192308.25);
const a = new Vector3(3276800, -4609280, 192256);
const b = a.clone().add(new Vector3(256, -256, 256));
const fract = x => x - Math.floor(x);
const at = (row, anchor) => {
  const delta = shore.clone().sub(anchor);
  return fract(Math.fround(row.x) * delta.x + Math.fround(row.y) * delta.y
    + Math.fround(row.z) * delta.z + Math.fround(row.w));
};
const signatures = new Set();
for (const state of Object.values(OCEAN_ARCHETYPES)) {
  const bands = windSeaBands('ocean-rebase', 9.81, state);
  assert.equal(bands.length, 18);
  for (let i = 0; i < bands.length; i += 3) {
    const axes = bands.slice(i, i + 3).map(({ u, v }) => u.clone().cross(v));
    for (const [j, axis] of axes.entries()) {
      assert.ok(Math.abs(axis.length() - 1) < 1e-12);
      assert.ok(Math.abs(axis.dot(axes[(j + 1) % 3])) < 1e-12);
    }
  }
  const rows = bands.flatMap(band => [band.rowU, band.rowV]);
  for (const seconds of [0, -600, 5e7]) {
    updateWindSea(bands, a, seconds);
    const prior = rows.map(row => at(row, a));
    updateWindSea(bands, b, seconds);
    rows.forEach((row, i) => {
      const d = Math.abs(prior[i] - at(row, b));
      assert.ok(Math.min(d, 1 - d) * size < 0.004, 'wind sea moved on rebase');
    });
  }
  signatures.add(rows.map(row => row.x.toFixed(7)).join(','));
}
assert.equal(signatures.size, Object.keys(OCEAN_ARCHETYPES).length);
const weather = { wind: { speed: 4 } };
const conditions = oceanClass => {
  const climate = createOceanClimate('fetch', { type: 'ocean', oceanClass });
  return sampleOceanClimate(climate, shore, { depth: 1200, weather });
};
const lagoon = conditions('tropical-lagoon'), storm = conditions('pelagic-storm');
assert.ok(storm.significantHeight > lagoon.significantHeight * 2);
assert.ok(storm.wavelength > lagoon.wavelength);

// The low-resolution survey and the full mesh must project the same
// bank to the same place. Positive depth is underwater.
const material = new MeshBasicMaterial();
const { uShoreHeight, uShoreU } = createShoreReflection(material, {});
const map = uShoreHeight.value;
for (const grid of [
  { cells: 64, coreCells: 20, cellSize: 32, size: 16384 },
  { cells: 512, coreCells: 200, cellSize: 4, size: 16384 },
]) {
  const depth = new Float32Array((grid.cells + 1) ** 2);
  const update = () => material.userData.updateShore({ depth, grid,
    tangent: new Vector3(1, 0, 0), bitangent: new Vector3(0, 1, 0) });
  for (let k = 0; k < depth.length; k++) {
    depth[k] = -waterGridCoordinate(grid, k % (grid.cells + 1)) * 0.1;
  }
  update();
  assert.equal(uShoreU.value.w, 1);
  assert.equal(map.image.data[0], 0);
  for (const x of [128, 164, 232]) {
    const height = (map.image.data[128 * 256 + x] / 8) ** 2;
    assert.ok(Math.abs((x - 127.5) * 1.6 - height) < 1.7);
  }
  depth.fill(80);
  update();
  assert.equal(uShoreU.value.w, 0, 'old shore must not leak into open water');
}
let disposed = false;
map.addEventListener('dispose', () => { disposed = true; });
material.dispose();
assert.ok(disposed);
console.log('PASS wind sea, phase stability and', signatures.size, 'sea states');
