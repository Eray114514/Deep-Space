// Old v1 voyages against newly generated terrain. Exercise the map, deferred
// ephemeris and real save codec in Node, without publishing any planet meshes.
import assert from 'node:assert/strict';
import { Group, Vector3 } from 'three';
import { StarSystem, Universe } from '../src/galaxy.js';
import { GalaxyCatalog } from '../src/galaxy-layout.js';
import { Planet } from '../src/planet.js';
import { StarMap, bodyProfile } from '../src/starmap.js';
import { surfaceTemperatureK } from '../src/surface-climate.js';
import { getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';

// Indices, projected radii in metres and terrain seeds from 9577ec4f.
// The first two share a body ID and an index. The old radius of MW-0002/planet-5
// predates its reclassification; the last two are under water where the ship was left.
const stops = [
  ['MW-0001', 'planet-1-moon-0', 3, 263179.5973274857, 'm:MW-0001:1:0'],
  ['0,0,0', 'planet-1-moon-0', 3, 797294.205090031, 'm:0,0,0:1:0'],
  ['MW-0002', 'planet-5', 5, 797899.1783844929, 'p:MW-0002:5'],
  ['0,0,0', 'planet-1', 2, 2800000, 'p:0,0,0:1'],
  ['MW-0861', 'planet-5-moon-3', 16, 995699.8752811924, 'm:MW-0861:5:3'],
  ['MW-0002', 'planet-7-moon-3', 13, 1143169.7111469693, 'm:MW-0002:7:3'],
  ['MW-0861', 'planet-2-moon-0', 4, 482628.74012533575, 'm:MW-0861:2:0'],
  ['MW-0903', 'planet-0', 0, 2400000, 'p:MW-0903:0'],
  ['MW-0865', 'planet-0', 0, 2400000, 'p:MW-0865:0'],
];
const { seed } = getGalaxyConfig();
const catalog = new GalaxyCatalog(seed);
const universe = Object.assign(Object.create(Universe.prototype), {
  seed, group: new Group(), catalogStarById: new Map(),
  bodyTuning: (systemId, bodyId) => resolveBodyTuning({ seed, systemId, bodyId }),
});
for (const id of new Set(stops.map(([systemId]) => systemId))) {
  universe.catalogStarById.set(id, universe.starFromRecord(catalog.getSystem(id)));
}
universe.system = { universe, star: universe.starById('0,0,0') };
const map = Object.assign(Object.create(StarMap.prototype), {
  getSeed: () => seed, getUniverse: () => universe, previewCache: new Map(),
});

// The free-resume slot is opt-in. Isolate it from any real browser storage.
const slots = new Map();
globalThis.location = { search: '?save=1' };
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: key => slots.get(key), setItem: (key, value) => slots.set(key, value),
} });
const { readSave, writeSave, restoredAltitude } = await import('../src/game-save.js?continuity');

const startHours = 19, returnHours = 1234;
let wet = 0, dry = 0, resized = 0;
for (const [systemId, bodyId, bodyIndex, radiusMeters, oldSeed] of stops) {
  const key = systemId + '/' + bodyId;
  const dir = new Vector3(1, 1, -1).normalize().toArray();
  slots.set('deepspace.save.v1', JSON.stringify({
    v: 1, scaleVersion: 1, systemId, bodyId, bodyIndex, radiusMeters, dir, mode: 'surface', alt: 6000 / radiusMeters,
  }));
  const save = readSave();
  const star = universe.starById(save.systemId);
  const preview = map.systemPreview(star);
  const target = preview.bodies.find(b => b.bodyId === save.bodyId);
  assert.equal(preview.systemId, systemId, key);
  assert.equal(target.index, bodyIndex, key);
  assert.equal(target.seed, 'MILKY-038:' + oldSeed, key);

  const system = new StarSystem(universe, star, { deferred: true, timeHours: startHours });
  universe.system = system;
  const frame = system.frames.get(save.bodyId);
  const spec = frame.spec;
  assert.equal(system.spec.bodies[save.bodyIndex], spec, key);
  assert.ok(spec.landable && spec.formation.climate, key);
  assert.equal(spec.parentId, bodyId.includes('-moon-') ? bodyId.split('-moon-')[0] : null, key);
  assert.equal(preview.bodies[target.parentSpec]?.bodyId ?? null, spec.parentId, key);
  assert.deepEqual(target.orbitSpec, spec.orbit, key);
  const planet = system.createPlanet(Planet, spec, frame, true, true);
  assert.equal(planet.seed, target.seed, key);
  assert.equal(planet.type, target.type, key);
  assert.equal(planet.R, target.radius, key);
  assert.deepEqual(planet.formation, target.formation, key);
  const told = bodyProfile(preview.bodies.find((body) => body.bodyId === bodyId));
  assert.equal(parseInt(told.temperature, 10), Math.round(surfaceTemperatureK(planet)), key);

  const axis = new Vector3().fromArray(dir).normalize();
  const rock = planet.R + planet.height(axis, planet.fullMaxFreq);
  const ground = Math.max(rock, planet.seaRadius);
  if (ground > rock) wet++;
  else dry++;
  if (Math.abs(radiusMeters - planet.R) > 1000) resized++;
  // Surface resumes recompute clearance over the current rock or water.
  // A legacy orbit expressed in radii must retain its old metre clearance.
  const check = (slot, clearance, hours = startHours) => {
    const local = new Vector3().fromArray(slot.dir).normalize();
    local.multiplyScalar(planet.R * (1 + restoredAltitude(slot, planet, local)));
    const world = frame.localToWorld(local);
    // Independent parent-chain lookup catches an orphaned moon frame even
    // if the two transforms below are still perfect inverses.
    const center = system.positionAt(slot.bodyId, hours);
    assert.ok(Math.abs(world.distanceTo(center) - ground - clearance) < .001, key);
    const back = frame.worldToLocal(world);
    assert.ok(back.distanceTo(axis.clone().multiplyScalar(ground + clearance)) < .001, key);
    return world;
  };
  const before = check(save, 6000);
  check({ ...save, mode: 'orbit', alt: .025 }, .025 * radiusMeters);
  check({ ...save, mode: 'orbit', clearanceMeters: -1 }, 100);
  assert.ok(writeSave({ ...save, radiusMeters: planet.R, alt: 6000 / planet.R }));
  const again = readSave();
  assert.deepEqual([again.systemId, again.bodyId, again.dir, again.radiusMeters], [systemId, bodyId, dir, planet.R], key);
  system.updateCelestial(returnHours);
  assert.ok(before.distanceTo(check(again, 6000, returnHours)) > 1, key);
  system.dispose();
}
assert.ok(wet && dry && resized, 'fixtures must exercise flooding, exposed terrain and a changed radius');
console.log({ systems: map.previewCache.size, saves: stops.length, wet, dry, resized });
