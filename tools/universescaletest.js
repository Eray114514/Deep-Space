import assert from 'node:assert/strict';
import { generateSystemSpec } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { projectSystemScale, lightFadeEnd, DISK_FADE_WIDTH } from '../src/universe-scale.js';
import { DRIVE, planGiantTransit } from '../src/flight-drive.js';
import { PORTS } from '../src/station/registry.js';
import { auditScale, candidate } from './universe-scale-audit.js';

const galaxy = getGalaxyConfig();
const catalog = new GalaxyCatalog(galaxy.seed);
const close = (a, b) => assert.ok(Math.abs(a - b) <= 1e-8 * Math.max(1, b), a + ' vs ' + b);
for (const systemId of [HOME_SYSTEM_ID, 'MW-0002', 'MW-0516']) {
  const raw = generateSystemSpec(galaxy.seed, catalog.getSystem(systemId));
  const resolve = bodyId => resolveBodyTuning({ galaxyId: galaxy.id, seed: galaxy.seed, systemId, bodyId });
  const base = applySystemBodyTuning(raw, resolve, null);
  const snapshot = structuredClone(base);
  const profile = candidate(systemId, { giantsOnly: true });
  const scaled = projectSystemScale(base, profile);
  assert.deepEqual(base, snapshot);
  assert.deepEqual(applySystemBodyTuning(raw, resolve), base);
  assert.deepEqual(scaled, applySystemBodyTuning(raw, resolve, profile));
  assert.equal(lightFadeEnd(base), 9e9);
  assert.ok(lightFadeEnd(scaled) - 2 * DISK_FADE_WIDTH >= scaled.orbitalExtent - 1e-4);
  for (const [i, body] of scaled.bodies.entries()) {
    const orig = base.bodies[i];
    for (const key of ['bodyId', 'parentId', 'seed', 'type', 'equilibriumK', 'formation', 'atmosphere']) {
      assert.deepEqual(body[key], orig[key]);
    }
    assert.equal(body.orbit.semiMajorAU, orig.orbit.semiMajorAU);
    close(body.orbit.renderRadius / body.orbit.periodHours, orig.orbit.renderRadius / orig.orbit.periodHours);
    if (body.tidallyLocked && body.orbit.renderRadius !== orig.orbit.renderRadius) {
      assert.equal(body.rotationPeriodHours, body.orbit.periodHours);
    }
    if (body.ringSystem.present) close(body.ringSystem.rocheRadius / body.radius, orig.ringSystem.rocheRadius / orig.radius);
  }
  if (systemId === HOME_SYSTEM_ID) {
    assert.equal(scaled.bodies[0].radius, 1200000);
    assert.equal(applySystemBodyTuning(raw, resolve, candidate(systemId)).bodies[0].radius, 2400000);
  }
}
const core = generateSystemSpec(galaxy.seed, { ...galaxy.blackHoleSystem, kind: 'blackHole' });
assert.equal(projectSystemScale(core, candidate(core.systemId)), core);

// Grazing, triangular, just reaching the requested speed, and long chords.
for (const distance of [0, 100, 300000, 300001, 900000, 3755999, 3756000, 3756001, 34e6]) {
  const { peak, edgeTime, rampTime, coastTime, seconds } = planGiantTransit(distance);
  const entry = DRIVE.cruiseLimit;
  close(2 * entry * edgeTime + (entry + peak) * rampTime + coastTime * peak, distance);
  assert.ok(peak >= entry && peak <= 400000 && rampTime <= 8 && coastTime >= 0);
  if (distance <= 300000) close(seconds, distance / entry);
}
assert.throws(() => planGiantTransit(-1), RangeError);

const { current, radiiOnly, giantsFirst, repacked } = auditScale();
assert.equal(current.systems, 1024);
assert.ok(current.sharedCapSystems.length > 0 && current.risks.moonRing.length > 0);
assert.ok(radiiOnly.risks.moonParent.length > 5000 && radiiOnly.risks.binary.length > 0);
for (const report of [giantsFirst, repacked]) {
  assert.deepEqual(report.risks, {});
  assert.deepEqual(report.sharedCapSystems, []);
  assert.deepEqual(report.beyondLight, []);
  assert.equal(report.radiusKm.gasGiant.smallerThanHome + report.radiusKm.iceGiant.smallerThanHome, 0);
  assert.equal(report.ports.length, PORTS.length);
  assert.ok(report.minGapKm.moonRing >= 100 && report.minGapKm.moons >= 100);
}
assert.ok(repacked.beyondLegacyLight.length > 0);
assert.ok(repacked.interSystem.pairs > giantsFirst.interSystem.pairs);
for (const k of Object.keys(current.maxSpeed)) close(giantsFirst.maxSpeed[k].mps, current.maxSpeed[k].mps);
assert.equal(giantsFirst.transits.length, 2);
for (const trip of giantsFirst.transits) {
  const original = current.transits.find(t => t.id === trip.id);
  assert.ok(Math.abs(trip.fastSeconds / original.currentDriveSeconds - 1) < 0.15);
}
console.log('PASS: catalogue identity, authored scale, orbital sweeps, light ranges and giant transit times.');
