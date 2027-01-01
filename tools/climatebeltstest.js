// Where a living world is warm and what of it is green (src/climate-belts.js).
//   node tools/climatebeltstest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { generateSystemSpec, orbitalPosition, orientationAt } from '../src/astronomy.js';
import { beltAt, beltsFor } from '../src/climate-belts.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { Planet } from '../src/planet.js';
import { ACTIVE_GALAXY_ID, applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';

globalThis.location ??= { search: '?rocks=0' };
const galaxyId = ACTIVE_GALAXY_ID, { seed } = getGalaxyConfig(galaxyId), catalog = new GalaxyCatalog(seed), V = THREE.Vector3;
const worldsOf = (systemId) => {
  const star = catalog.getSystem(systemId), tuningOf = (bodyId) => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId });
  return applySystemBodyTuning(generateSystemSpec(seed, star), tuningOf).bodies.filter((b) => b.type === 'lush' || b.type === 'ocean').map((spec) => ({ spec, tuning: tuningOf(spec.bodyId), belts: beltsFor({ ...spec, tuning: tuningOf(spec.bodyId) }), id: `${star.id}:${spec.bodyId}` }));
};

const all = catalog.records.flatMap(({ id }) => worldsOf(id)), kinds = {};
for (const { spec, tuning, belts, id } of all) {
  kinds[belts.kind] = (kinds[belts.kind] ?? 0) + 1;
  assert.deepEqual(belts, beltsFor({ ...spec, tuning }), id + ' is the same every time');
  assert.ok(belts.cold.every(Number.isFinite), id);
  const held = belts.cold[1] > 0; assert.equal(held, spec.tidallyLocked && !spec.isMoon, id + ' is held by its sun, or is not');
  if (!held) continue;
  // the sun of such a world stands over -x, at any hour
  for (const hours of [0, 137, 90211]) { const to = orbitalPosition(spec.orbit, hours).negate().normalize().applyQuaternion(orientationAt(spec, hours).invert()); assert.ok(to.x < -0.97, `${id}: the sun stands at ${to.toArray()}`); }
  assert.equal(beltAt(belts.cold, new V(-1, 0, 0)), 0); assert.equal(beltAt(belts.cold, new V(1, 0, 0)) >= 1, true);
  for (let x = -1, last = 0; x <= 1; x += 0.01) { const b = beltAt(belts.cold, { x, y: 0 }); assert.ok(b >= last && b - last < 0.2, `${id}: it only ever gets colder away from noon`); last = b; }
}
const share = Math.max(...Object.values(kinds)) / all.length;
assert.ok(all.length > 300 && Object.keys(kinds).length >= 12 && share < 0.25, 'no two in a row alike: ' + JSON.stringify(kinds));
assert.equal(worldsOf(HOME_SYSTEM_ID).find((w) => w.spec.bodyId === 'planet-0').belts.kind, 'even');

// One world of every kind, solved: nothing green in the dark or on the ice, and as much of the rest as was asked for.
const built = new Map(); for (const w of all) if (!built.has(w.belts.kind) && w.spec.type === 'lush') built.set(w.belts.kind, w);
for (const [kind, { spec, tuning, belts, id }] of built) {
  const planet = new Planet({ ...spec, tuning, posUniv: new V(), deferRoots: true }), d = new V(); let land = 0, green = 0, dark = 0, night = 0;
  assert.deepEqual([...planet.belts], [...belts.cold], id);
  for (let k = 0; k < 9000; k++) {
    const y = 1 - 2 * (k + 0.5) / 9000, r = Math.sqrt(1 - y * y), a = k * 2.399963229728653; d.set(Math.cos(a) * r, y, Math.sin(a) * r);
    const h = planet.height(d); if (h < planet.seaLevel + 5) continue;
    const m = planet.landMoisture(d), wood = planet.woodlandCover(d, planet.landT(h), m, planet.fullMaxFreq), frozen = planet.snowWeightAt(d, h) > 0.9;
    if (belts.cold[1] > 0 && d.x > 0.35) { night++; assert.equal(wood, 0, `${id}: a wood in the dark at ${d.toArray()}`); assert.ok(m < 0, `${id}: it is green in the dark, ${m}`); }
    if (belts.cold[1] > 0 && d.x > 0.35 && !frozen) dark++;
    if (frozen) continue; land++; if (m > 0) green++;
  }
  assert.ok(land > 0 && green / land > 0.08, `${id} (${kind}) is a living world: ${(100 * green / land).toFixed(0)}%`);
  assert.ok(dark <= 0.03 * night, `${id}: its night is under snow, but for ${dark} of ${night}`);
  console.log(`${kind.padEnd(8)} ${id.padEnd(18)} green on ${(100 * green / land).toFixed(0)}% of the land without ice`);
}
console.log(all.length, 'living worlds:', Object.entries(kinds).map(([k, n]) => `${k} ${n}`).join(', '));
process.exit(0);
