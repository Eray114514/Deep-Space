import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { BodyFrame, generateSystemSpec, orientationAt } from '../src/astronomy.js';
import { arrivalOffset, arrivalOptions, coordinateAxis, resolveStorm } from '../src/arrival-target.js';
import { buildCivilizationSites } from '../src/civilization.js';
import { GiantWeather } from '../src/giant-weather.js';
import { Universe } from '../src/galaxy.js';
import { CELL, flightCatalog, GalaxyCatalog, HOME_SYSTEM_ID, SYSTEM_ENTRY, SYSTEM_SPACING } from '../src/galaxy-layout.js';
import { applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { ACTIVE_SCALE, surfaceGravity, projectSystemScale, lightFadeEnd, DISK_FADE_WIDTH, arrivalRadius, frameGiantArrival, inBodyEncounter } from '../src/universe-scale.js';
import { DRIVE, planGiantTransit } from '../src/flight-drive.js';
import { PORTS } from '../src/station/registry.js';
import { auditScale, candidate } from './universe-scale-audit.js';

const galaxy = getGalaxyConfig();
const catalog = new GalaxyCatalog(galaxy.seed);
const close = (a, b) => assert.ok(Math.abs(a - b) <= 1e-8 * Math.max(1, b), a + ' vs ' + b);

// Check every populated landing anchor at a different epoch. Streaming
// can leave the destination visual unbuilt at the time of route selection.
{
  const sites = buildCivilizationSites(galaxy.seed, catalog);
  let count = 0;
  for (const site of sites.filter(s => s.landingZone.enabled)) {
    const system = generateSystemSpec(galaxy.seed, catalog.getSystem(site.systemId));
    const spec = system.bodies.find(b => b.bodyId === site.bodyId);
    const options = arrivalOptions(spec, site.systemId, sites, []);
    const preset = options.find(o => o.kind === 'site');
    const p = { R: spec.radius, isGasGiant: site.anchor === 'upper-atmosphere',
      atmoHeight: 125000, orientationAt: t => orientationAt(spec, t, new Quaternion()) };
    const time = ++count * 1234.125;
    const delta = arrivalOffset(p, preset, null, [], time);
    assert.ok(delta.length() > p.R + 10000);
    const local = delta.normalize().applyQuaternion(p.orientationAt(time).invert());
    close(local.dot(new Vector3(...site.landingZone.normal).normalize()), 1);
  }
  assert.ok(count > 1);
  assert.ok(coordinateAxis(0, -180).distanceTo(coordinateAxis(0, 180)) < 1e-12);
  assert.equal(coordinateAxis(91, 0), null);
  assert.equal(coordinateAxis(0, NaN), null);
  assert.equal(coordinateAxis(0, 181), null);
  const weather = new GiantWeather('navigation', false, 150);
  const planet = { R: 2e7, isGasGiant: true, environment: { weather },
    orientationAt: t => new Quaternion().setFromAxisAngle(new Vector3(0,1,0), t*.15),
    sunDirWorld: new Vector3(1,0,0) };
  for (const t of [0, .1, 200, 1e6]) {
    const index = resolveStorm(planet, t);
    const end = arrivalOffset(planet, { kind: 'dayStorm', index }, null, [], t);
    weather.setTime(t);
    close(end.normalize().dot(weather.storms[index].axis.clone().applyQuaternion(planet.orientationAt(t))), 1);
  }
  console.log('Navigation anchors:', count, 'sites, coordinate limits and moving storms');
}
for (const systemId of [HOME_SYSTEM_ID, 'MW-0002', 'MW-0516']) {
  const raw = generateSystemSpec(galaxy.seed, catalog.getSystem(systemId));
  const resolve = bodyId => resolveBodyTuning({ galaxyId: galaxy.id, seed: galaxy.seed, systemId, bodyId });
  const base = applySystemBodyTuning(raw, resolve, null);
  const snapshot = structuredClone(base);
  const profile = ACTIVE_SCALE;
  const scaled = projectSystemScale(base, profile);
  assert.deepEqual(base, snapshot);
  assert.deepEqual(applySystemBodyTuning(raw, resolve), scaled);
  assert.deepEqual(scaled, applySystemBodyTuning(raw, resolve, profile));
  assert.equal(lightFadeEnd(base), 9e9);
  assert.ok(lightFadeEnd(scaled) - 2 * DISK_FADE_WIDTH >= scaled.orbitalExtent - 1e-4);
  for (const [i, body] of scaled.bodies.entries()) {
    const orig = base.bodies[i];
    for (const key of ['bodyId', 'parentId', 'seed', 'type', 'equilibriumK', 'formation', 'atmosphere']) {
      assert.deepEqual(body[key], orig[key]);
    }
    assert.equal(body.orbit.semiMajorAU, orig.orbit.semiMajorAU);
    if (!body.isMoon) close(body.orbit.renderRadius / body.orbit.periodHours, orig.orbit.renderRadius / orig.orbit.periodHours);
    else {
      // no faster than a landing can keep up with, nor than its planet would hold it
      const speed = 2 * Math.PI * body.orbit.renderRadius / body.orbit.apart / (body.orbit.periodHours * 3600);
      assert.ok(speed > 100 && speed < (systemId === '0,0,0' ? 401 : 1201), `${systemId} ${body.bodyId}: ${speed.toFixed(0)} m/s`);
      const inner = scaled.bodies.find(b => b.parentId === body.parentId);
      assert.ok(body.orbit.periodHours >= inner.orbit.periodHours - 1e-9, 'the farther moon takes the longer');
    }
    if (body.tidallyLocked && body.orbit.renderRadius !== orig.orbit.renderRadius) {
      assert.equal(body.rotationPeriodHours, body.orbit.periodHours);
    }
    if (body.ringSystem.present) close(body.ringSystem.rocheRadius / body.radius, orig.ringSystem.rocheRadius / orig.radius);
  }
  if (systemId === HOME_SYSTEM_ID) {
    assert.equal(scaled.bodies[0].radius, 2500000);
    assert.equal(applySystemBodyTuning(raw, resolve, candidate(systemId)).bodies[0].radius, 2400000);
  }
}
const core = generateSystemSpec(galaxy.seed, { ...galaxy.blackHoleSystem, kind: 'blackHole' });
assert.equal(projectSystemScale(core, candidate(core.systemId)), core);

// A nearby star must not unload an outer encounter, nor should an empty
// part of the orbital sweep trap the ship in its old system.
const origin = new Vector3(1e11, -5e9, 6e10);
const giant = { isGasGiant: true, R: 16e6, type: 'gasGiant' };
const frame = { spec: { radius: giant.R, type: giant.type }, position: origin };
const system = { frames: new Map([['planet-7', frame]]) };
assert.ok(inBodyEncounter(system, origin.clone().addScalar(2 * giant.R)));
assert.ok(!inBodyEncounter(system, origin.clone().addScalar(5 * giant.R)));
// MW-0619: the nearest star changed while framing Banks at 2.6 R.
const rock = { radius: 5457827, type: 'lush' };
const encounter = { frames: new Map([['planet-4', { spec: rock, position: origin }]]) };
for (const factor of [1.68, 2.6, 3.1, 4]) {
  const eye = origin.clone();
  eye.x += rock.radius * factor;
  assert.equal(inBodyEncounter(encounter, eye), factor < 4);
}
for (const type of ['gasGiant', 'iceGiant']) {
  const distance = arrivalRadius(type, giant.R, 3.1);
  close(distance, arrivalRadius(type, giant.R, 1.68));
  const fraction = Math.tan(Math.asin(giant.R / distance)) / Math.tan(26 * Math.PI / 180);
  assert.ok(fraction > .8 && fraction < .89);
  for (const axialTilt of [-.84, 0, .35, 1.1]) {
    const pole = new Vector3(-Math.sin(axialTilt), Math.cos(axialTilt), 0);
    for (const dot of [-1, -.2, 0, .1, .9]) {
      const eye = new Vector3(0, 0, Math.sqrt(1 - dot * dot)).addScaledVector(pole, dot);
      frameGiantArrival(eye, { type, axialTilt });
      close(eye.length(), 1);
      assert.ok(Math.abs(eye.dot(pole)) > .35);
    }
  }
}
close(arrivalRadius('lush', 1200000, 3.1), 3720000);

// Size is projected after generation. Audit the full live catalogue, including
// the upper tail where the largest terrestrial worlds approach ice giants.
const living = [0, 0, 0, 0, 0];
for (const star of catalog.records) {
  const raw = generateSystemSpec(galaxy.seed, star);
  const scaled = applySystemBodyTuning(raw, bodyId =>
    resolveBodyTuning({ galaxyId: galaxy.id, seed: galaxy.seed, systemId: star.id, bodyId }));
  for (const [i, body] of scaled.bodies.entries()) {
    const seed = raw.bodies[i];
    assert.equal(body.seed, seed.seed);
    assert.equal(body.bodyId, seed.bodyId);
    assert.ok(body.seedRadius > 0);
    if (body.isMoon) {
      const parent = scaled.bodies.find(p => p.bodyId === body.parentId);
      assert.ok(body.radius <= .42 * parent.radius);
    } else if (body.type === 'lush') {
      assert.ok(body.radius >= 1400000 && body.radius <= 5500000);
      living[[2, 3, 3.8, 4.5, 5.51].findIndex(x => body.radius < x * 1e6)]++;
    }
  }
}
assert.ok(living.every(n => n > 0) && living[1] > living.reduce((a,b) => a+b) / 2);
assert.ok(living[4] < living[3]);
close(surfaceGravity(2500000, false, 'lush'), 1);
close(surfaceGravity(16944000, false, 'gasGiant') * 9.81, 21.5);
close(surfaceGravity(7000000, false, 'iceGiant') * 9.81, 12.5);
assert.ok(surfaceGravity(1400000, false, 'lush') < 1);
assert.ok(surfaceGravity(4500000, false, 'lush') > 1.5);
assert.ok(surfaceGravity(5500000, false, 'lush') <= 1.8);
console.log('Living worlds by radius', living);

// The old closest pair overlapped even at the ice giant's centre.
// Fly out through its satellites, across the gap and back. No star
// geometry should be rebuilt just for a candidate query.
{
  const live = flightCatalog(catalog);
  assert.deepEqual(live.records, flightCatalog(new GalaxyCatalog(galaxy.seed)).records);
  const centres = [new Vector3()];
  for (const record of live.records) {
    const pos = new Vector3().fromArray(record.positionCells).multiplyScalar(CELL);
    for (const other of centres) assert.ok(pos.distanceTo(other) >= SYSTEM_SPACING);
    centres.push(pos);
  }
  assert.ok(SYSTEM_SPACING > 2 * SYSTEM_ENTRY);
  const star = id => ({ id, pos: new Vector3().fromArray(live.getSystem(id).positionCells).multiplyScalar(CELL) });
  const host = star('MW-0608'), other = star('MW-0500');
  const raw = generateSystemSpec(galaxy.seed, catalog.getSystem(host.id));
  const bodies = applySystemBodyTuning(raw, () => null).bodies;
  const ice = bodies.find(p => p.bodyId === 'planet-2');
  const frame = new BodyFrame(ice);
  const hour = 5892.9;
  const position = frame.update(hour, host.pos).position;
  assert.ok(position.distanceTo(other.pos) > SYSTEM_ENTRY);
  const swaps = [];
  const scene = { nearStarsList: [other], candidates: [], camPos: new Vector3(), lastStarRebuild: position.clone(),
    refreshCandidates: Universe.prototype.refreshCandidates,
    system: { star: host, frames: new Map([[ice.bodyId, frame]]), updateCelestial: t => frame.update(t, host.pos) },
    setSystem(star) {
      swaps.push(star.id);
      this.nearStarsList = [this.system.star];
      this.system = { star, frames: new Map(), updateCelestial() {} };
      this.refreshCandidates(this.camPos);
    } };
  const axis = other.pos.clone().sub(position).normalize();
  for (const distance of [0, ice.radius, 6 * ice.radius, ice.satelliteExtent]) {
    Universe.prototype.update.call(scene, position.clone().addScaledVector(axis, distance), true, hour);
    assert.equal(swaps.length, 0);
  }
  for (const [from, to] of [[position, other.pos], [other.pos, position]]) {
    for (let i = 1; i <= 500; i++) {
      Universe.prototype.update.call(scene, new Vector3().lerpVectors(from, to, i / 500), true, hour);
    }
  }
  assert.deepEqual(swaps, [other.id, host.id]);
}

// Exercise the real opt-in save path with a pre-scale slot and a second
// restore. Raw metre coordinates must only be converted once.
const key = 'deepspace.save.v1';
const legacy = JSON.stringify({ v: 1, systemId: 'MW-0002', mode: 'giant', bodyId: 'planet-7', local: [0, 0, 1440000] });
const slots = new Map([[key, legacy]]);
globalThis.location = { search: '?save=1' };
globalThis.localStorage = { getItem: k => slots.get(k), setItem: (k, v) => slots.set(k, v) };
const { writeSave, readSave, restoredGiantPosition, restoredAltitude } = await import('../src/game-save.js?scale-test');
const local = new Vector3();
assert.ok(restoredGiantPosition(readSave(), giant, local));
close(local.z, giant.R * .9);
assert.ok(writeSave({ ...readSave(), radiusMeters: giant.R, local: local.toArray() }));
assert.equal(slots.get(key + '.before-giants'), legacy);
assert.ok(restoredGiantPosition(readSave(), giant, local));
close(local.z, giant.R * .9);
slots.set(key, '{');
assert.deepEqual(readSave().local, [0, 0, 1440000]);
assert.ok(restoredGiantPosition({ local: [0, 0, 0] }, giant, local));
assert.equal(local.length(), 0);
assert.equal(restoredGiantPosition({ local: [0, 0, 16e6] }, giant, local), false);
close(restoredAltitude({ alt: 1.4 }, giant), 1.4);
const home = { R: 2500000, spec: { seedRadius: 1200000 }, surfaceRadius: () => 2500400 };
close(restoredAltitude({ alt: .1 }, home) * home.R, 120400);
close(restoredAltitude({ radiusMeters: home.R, alt: .1 }, home) * home.R, 250400);
close(restoredAltitude({ mode: 'surface' }, home) * home.R, 6400);
const moon = { R: 900000, parentPlanet: giant, surfaceRadius: () => 904000 };
close(restoredAltitude({ mode: 'orbit', alt: .1 }, moon) * moon.R, 14000);
close(restoredAltitude({ mode: 'surface' }, moon) * moon.R, 10000);
moon.seaRadius = 907000;
close(restoredAltitude({ mode: 'orbit', clearanceMeters: -3 }, moon) * moon.R, 7100);
delete globalThis.location;
delete globalThis.localStorage;

// Grazing, triangular, just reaching the requested speed, and long chords.
for (const distance of [0, 100, 300000, 300001, 900000, 3755999, 3756000, 3756001, 34e6]) {
  const { peak, edgeTime, rampTime, coastTime, seconds } = planGiantTransit(distance);
  const entry = DRIVE.cruiseLimit;
  close(2 * entry * edgeTime + (entry + peak) * rampTime + coastTime * peak, distance);
  assert.ok(peak >= entry && peak <= 400000 && rampTime <= 8 && coastTime >= 0);
  if (distance <= 300000) close(seconds, distance / entry);
}
assert.throws(() => planGiantTransit(-1), RangeError);

const { current, radiiOnly, giantsFirst, live, repacked } = auditScale();
assert.equal(current.systems, 1024);
assert.equal(live.interSystem.pairs, 0);
assert.ok(live.largestOrbitKm * 1000 + 1e9 < SYSTEM_ENTRY);
assert.ok(current.sharedCapSystems.length > 0 && current.risks.moonRing.length > 0);
assert.ok(radiiOnly.risks.moonParent.length > 5000 && radiiOnly.risks.binary.length > 0);
for (const report of [giantsFirst, live, repacked]) {
  assert.deepEqual(report.risks, {});
  assert.deepEqual(report.sharedCapSystems, []);
  assert.deepEqual(report.beyondLight, []);
  assert.equal(report.radiusKm.gasGiant.smallerThanHome + report.radiusKm.iceGiant.smallerThanHome, 0);
  assert.equal(report.ports.length, PORTS.length);
  assert.ok(report.minGapKm.moonRing >= 100 && report.minGapKm.moons >= 100 && report.minGapKm.portMoon >= 100);
}
assert.ok(repacked.beyondLegacyLight.length > 0);
assert.ok(repacked.interSystem.pairs > giantsFirst.interSystem.pairs);
for (const k of Object.keys(current.maxSpeed)) if (k !== 'moon') close(live.maxSpeed[k].mps, current.maxSpeed[k].mps);
assert.equal(live.transits.length, 2);
for (const trip of live.transits) {
  const original = current.transits.find(t => t.id === trip.id);
  assert.ok(Math.abs(trip.fastSeconds / original.currentDriveSeconds - 1) < 0.15);
}
console.log('PASS: catalogue identity, authored scale, orbital sweeps, light ranges and giant transit times.');
