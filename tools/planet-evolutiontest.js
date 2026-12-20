import assert from 'node:assert/strict';
import { flightCatalog, GalaxyCatalog } from '../src/galaxy-layout.js';
import { generateSystemSpec } from '../src/astronomy.js';
import { applySystemBodyTuning } from '../src/world-config.js';
import { tidalFlux } from '../src/planet-evolution.js';
import { seed } from './planet-census.js';

const close = (x, y) => assert.ok(Math.abs(x - y) < 1e-10 * Math.max(1, x, y), x + ' vs ' + y);
assert.equal(tidalFlux(1e26, 2e6, 3e8, 0, .003), 0);
assert.ok(tidalFlux(1e26, 2e6, 3e8, .01, .003) > tidalFlux(1e26, 2e6, 6e8, .01, .003));
for (const s of [seed, 'formation-test:a', 'formation-test:b']) {
  let total = 0, multi = 0, diverse = 0;
  for (const record of flightCatalog(new GalaxyCatalog(s)).records) {
    const spec = generateSystemSpec(s, record), disk = spec.inventory;
    close(disk.initialKg, disk.assembledKg + disk.dispersedKg);
    close(disk.assembledKg, spec.bodies.reduce((sum, b) => sum + b.formation.massKg, 0));
    const game = applySystemBodyTuning(spec, () => ({ radiusMeters: 1200000 }));
    let outer = 0;
    for (const primary of spec.bodies.filter(b => !b.isMoon)) {
      const f = primary.formation, o = f.orbit;
      const moons = spec.bodies.filter(b => b.parentId === primary.bodyId);
      let edge = (primary.ringSystem?.present ? primary.ringSystem.outerRadiusRatio : 1) * f.radiusM;
      if (moons.length > 1) {
        multi++;
        if (new Set(moons.map(m => m.type)).size > 1) diverse++;
      }
      for (const m of moons) {
        const a = m.formation, q = a.orbit;
        const peri = q.orbitM * (1 - q.eccentricity);
        assert.ok(peri > q.disruptionM && peri - a.radiusM > edge);
        edge = q.orbitM * (1 + q.eccentricity) + a.radiusM;
        assert.ok(edge < .43 * o.hillM);
        assert.equal(a.lockTarget, primary.bodyId);
        assert.ok(q.initialE >= q.eccentricity && q.eccentricity >= 0);
      }
      assert.ok(o.orbitM * (1 - o.eccentricity) - edge > outer);
      outer = o.orbitM * (1 + o.eccentricity) + edge;
    }
    for (const b of spec.bodies) {
      const f = b.formation;
      assert.deepEqual(game.bodies.find(p => p.bodyId === b.bodyId).formation, f);
      close(f.ice + f.rock + f.gas, 1);
      close(f.massKg, 4 / 3 * Math.PI * f.radiusM ** 3 * f.density);
      for (const n of [f.rock, f.ice, f.gas, f.waterInventory, f.effectiveK, ...Object.values(f.heat)]) {
        assert.ok(n >= 0 && Number.isFinite(n));
      }
      close(f.heat.internal, f.heat.radiogenic + f.heat.cooling + f.heat.tides);
      total++;
    }
  }
  assert.ok(diverse && diverse < multi);
  console.log(s, { total, multi, diverse });
}
