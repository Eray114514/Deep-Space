// No moon of any system lies upon another world of it on the chart: node tools/chartlayouttest.js [-v]
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateSystemSpec, orbitalPosition } from '../src/astronomy.js';
import { GalaxyCatalog } from '../src/galaxy-layout.js';
import { getGalaxyConfig } from '../src/world-config.js';
import { chartOrbits, moonLanes, moonRadius, planetRadius } from '../src/sysview-layout.js';

const { seed } = getGalaxyConfig(), catalog = new GalaxyCatalog(seed), systems = catalog.systems ?? catalog.records; assert.equal(systems.length, 1024);
let moons = 0, drawnIn = 0, farthest = 0, least = Infinity, tight = '';
for (let n = 0; n < systems.length; n += 3) {
  const spec = generateSystemSpec(seed, systems[n]), planets = spec.bodies.filter((b) => !b.parentId);
  for (const hours of [0, 731, 5200]) {
    const moonsOf = (body) => spec.bodies.filter((b) => b.parentId === body.bodyId).map((moon) => ({ orbit: moon.orbit.renderRadius / body.radius, size: moonRadius(moon) }));
    const lanes = chartOrbits(planets.map((b) => ({ ...b, orbitSpec: b.orbit })), spec.stars.length > 1, hours, planets.map(moonsOf));
    farthest = Math.max(farthest, ...lanes); const houses = planets.map((body, i) => ({
      at: orbitalPosition(body.orbit, hours, new THREE.Vector3()).multiplyScalar(lanes[i] / body.orbit.renderRadius), extent: planetRadius(body) * (body.ringSystem?.present ? 2.12 : 1),
      moons: moonsOf(body),
    }));
    moonLanes(houses).forEach((orbits, i) => orbits.forEach((orbit, k) => {
      const { size, orbit: real } = houses[i].moons[k]; moons++; if (orbit < houses[i].extent + .74 + .28 * real - 1e-6) drawnIn++;
      assert.ok(orbit - size > houses[i].extent, `${spec.systemId}: a moon in its planet`);
      houses[i].moons.forEach((other, j) => { if (j !== k) assert.ok(Math.abs(orbits[j] - orbit) > .5 * size, `${spec.systemId}: two moons on one track`); if (other.orbit < real) assert.ok(orbits[j] < orbit, 'in their order'); });
      houses.forEach((house, j) => { if (j === i) return; const free = houses[i].at.distanceTo(house.at) - orbit - size - house.extent; if (free < least) { least = free; tight = `${spec.systemId} ${planets[i].bodyId}`; } });
    }));
  }
}
if (process.argv.includes('-v')) console.log({ moons, drawnIn, farthest, least, tight });
assert.ok(least > .02, `${tight}: a moon within ${least.toFixed(2)} of another world`);
console.log(`chart layout ok: ${moons} moons, ${drawnIn} drawn in, never nearer than ${least.toFixed(2)}`);
