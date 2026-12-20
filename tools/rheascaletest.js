// Run with node tools/rheascaletest.js. Compare physical relief separately
// from the registered valley, which is intentionally held fixed.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { drainageDirection } from '../src/coastal-drainage.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

const { spec, tuning } = canonicalHomeBody();
assert.equal(spec.radius, 2500000);
const build = radius => new Planet({ ...spec, radius, tuning, posUniv: new Vector3(), deferRoots: true });
const home = build(spec.seedRadius);
const { up, v, u } = home.reliefChart;
const site = (p, x, y) => new Vector3(...up).addScaledVector(new Vector3(...u), x / p.R)
  .addScaledVector(new Vector3(...v), y / p.R).normalize();

for (const km of [1200, 2400, 2500, 3000, 4500, 5500]) {
  const p = km === 1200 ? home : build(km * 1000);
  const worker = TerrainHeightField.fromSnapshot(p.createGridSnapshot());
  const spacing = Math.PI * .5 * p.R / (p.gridCellsAtLevel(p.maxLevel) * 2 ** p.maxLevel);
  assert.ok(spacing <= 3.6 && .4 * p.R / p.fullMaxFreq <= 1.5);
  const orbital = Math.PI * .5 * p.R / (p.gridCellsAtLevel(p.orbitLevelCap) * 2 ** p.orbitLevelCap);
  assert.ok(orbital <= 9500);
  assert.deepEqual(p.coastalDrainage.channels, home.coastalDrainage.channels);
  for (const inland of [-84000, -62000, -42000, -3000, 0, 12000, 22000, 42000, 64000, 84000]) {
    for (const across of [-3200, 0, 4200]) {
      const direction = (world, x) => drainageDirection(world.coastalDrainage, world.R, x, across);
      const d = direction(p, inland);
      for (const f of [p.fullMaxFreq, p.fullMaxFreq / 64]) {
        const h = p.height(d, f);
        assert.equal(h, worker.height(d, f));
        if (Math.abs(inland) <= 22000) {
          const ref = home.height(direction(home, inland), f * home.R / p.R);
          assert.ok(Math.abs(h - ref) < .001, 'estuary mismatch ' + [km, inland, across]);
        }
        assert.ok(Math.abs(h - p.height(direction(p, inland + .01), f)) < 1);
      }
    }
  }
  for (const x of [-46000, -23000, -18000, 0, 1600, 23000, 35000, 46000]) {
    for (const y of [-7000, 0, 12000]) {
      const d = site(p, x, y);
      for (const f of [p.fullMaxFreq, p.fullMaxFreq / 64]) {
        const a = {}, b = {};
        const h = p.height(d, f, a);
        assert.equal(h, worker.height(d, f, b));
        assert.deepEqual(a, b);
        assert.ok(Number.isFinite(h));
        if (Math.hypot(x, y) < 22500) {
          const ref = home.height(site(home, x, y), f * home.R / p.R);
          assert.ok(Math.abs(h - ref) < .001, 'survey mismatch ' + [km, x, y, h, ref]);
        }
        assert.ok(Math.abs(h - p.height(site(p, x + .01, y), f)) < 1);
      }
    }
  }

  const relief = [], land = [], samples = 8192, pole = new Vector3(...up);
  let total = 0;
  for (let i = 0; i < samples; i++) {
    const d = new Vector3().setFromSphericalCoords(1, Math.acos(1 - 2 * (i + .5) / samples),
      Math.PI * (3 - Math.sqrt(5)) * i);
    if (d.dot(pole) > .999) continue;
    total++;
    const elevation = p.height(d, p.fullMaxFreq) - p.seaLevel;
    if (elevation <= 0) continue;
    land.push(elevation);
    const east = new Vector3(-d.z, 0, d.x).normalize();
    const neighbor = d.clone().addScaledVector(east, 5000 / p.R).normalize();
    const next = Math.max(0, p.height(neighbor, p.fullMaxFreq) - p.seaLevel);
    relief.push(Math.abs(elevation - next));
  }
  const q = (a, f) => Math.round(a.sort((x, y) => x - y)[Math.floor(f * a.length)]);
  console.log({ km, spacing, landPct: (100 * land.length / total).toFixed(2),
    altitudeP99: q(land, .99), delta5kmP95: q(relief, .95) });
}
