// Voyages to both berths through the moving home system, from the other berth, from low
// over the ground, from the far side of the port itself: one flight from the drive key to
// the door, nose first, clear of everything, at rest and square to the door at the end.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BodyFrame, TIME_SCALE, generateSystemSpec, orbitalPosition } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { PORTS } from '../src/station/registry.js';
import { Voyage } from '../src/voyage.js';
import { createRoute } from '../src/voyage-route.js';
import { berthCourse } from '../src/voyage-berth.js';
import { berthQuaternion, berthToWorld, worldToBerth } from '../src/station/departure.js';

const v = (...a) => new THREE.Vector3(...a);
const { seed, id: galaxyId } = getGalaxyConfig();
const home = new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID);
const spec = applySystemBodyTuning(generateSystemSpec(seed, home),
  bodyId => resolveBodyTuning({ galaxyId, seed, systemId: HOME_SYSTEM_ID, bodyId }));
const planets = spec.bodies.map(body => {
  const frame = new BodyFrame(body);
  return { bodyId: body.bodyId, spec: body, frame, R: body.radius, posUniv: frame.position, frameOrientation: frame.orientation, atmoHeight: 60000,
    localPositionToWorld: frame.localToWorld.bind(frame), worldPositionToLocal: frame.worldToLocal.bind(frame), surfaceRadius: () => body.radius };
});
const body = id => planets.find(p => p.frame.spec.bodyId === id);
const starViews = spec.stars.map(spec => ({ spec, positionUniv: v() }));
const ports = PORTS.map(({ site, create }) => create(body(site.bodyId), 0));
const universe = { timeHours: 0 };
const system = { spec, planets, starViews, ports, universe, frames: new Map(planets.map(p => [p.bodyId, p.frame])),
  positionAt(id, hours) {
    const { spec } = body(id).frame, at = orbitalPosition(spec.orbit, hours, v());
    return spec.parentId ? at.add(system.positionAt(spec.parentId, hours)) : at;
  } };
const separation = v();
function tick(hours) {
  universe.timeHours = hours;
  const [a, b] = starViews;
  const total = a.spec.massSolar + b.spec.massSolar;
  orbitalPosition(spec.binaryOrbit, hours, separation);
  a.positionUniv.copy(separation).multiplyScalar(-b.spec.massSolar / total);
  b.positionUniv.copy(separation).multiplyScalar(a.spec.massSolar / total);
  for (const { frame } of planets) frame.update(hours, body(frame.spec.parentId)?.posUniv);
  for (const port of ports) port.update(hours);
}
for (const p of ports) {
  const moon = body(p.site.bodyId + '-moon-0');
  const { orbit } = moon.frame.spec;
  const pericentre = orbit.renderRadius * (1 - orbit.eccentricity);
  assert.ok(pericentre - moon.R > p.planet.R + p.site.altitude + p.reach,
    `${p.site.name} must clear the moon throughout its orbit`);
}

const nav = { pos: v(), vel: v(), quat: new THREE.Quaternion() };
const attitude = new THREE.Quaternion(), STEP = 1 / 20, seconds = [];
function run(start, target, origin, { exit = null, still = null } = {}) {
  const label = `${origin} → ${target.bay.id} at ${start}h`;
  let hours = start; tick(hours);
  const route = createRoute({ system, hours: () => hours, scale: TIME_SCALE, lens: () => ({ fov: 52, aspect: 16 / 9 }), exit: () => exit?.() ?? null },
    { port: target, berth: berthCourse(target) });
  route.ready = () => true;
  const voyage = new Voyage(route, nav), rates = v(), nose = v(), was = v(), step = v(), before = v();
  assert.ok(voyage.plan, label + ' ' + route.reason);
  let time = 0, gone = 0, stage = '', pace = 0;
  while (!voyage.done && time < 100) {
    // (till she goes she stands with what she stands on)
    if (!voyage.flying) still.worldPositionToLocal(nav.pos, before);
    hours += STEP * TIME_SCALE / 3600; time += STEP; tick(hours);
    if (voyage.flying) voyage.place(nav); else still.localPositionToWorld(before, nav.pos);
    worldToBerth(target, nav.pos, was);
    voyage.update(STEP, nav, rates);
    if (!voyage.flying) continue;
    nose.set(0, 0, -1).applyQuaternion(nav.quat);
    const off = nose.angleTo(voyage.axis);
    if (voyage.run > 1.5 || voyage.plan.climbs) assert.ok(off < .45, `${label}: flies ${(off * 57.3).toFixed(0)} degrees off her nose at ${time.toFixed(1)}s`);
    assert.ok(rates.length() < 1.3, `${label}: snap turn at ${time.toFixed(1)}s`);
    // On the way in she only slows.
    const left = voyage.plan.length - voyage.s;
    if (left < 3e5 && voyage.closing && pace) assert.ok(voyage.speed < Math.max(pace * 1.06 + 5, left / 6.5), `${label}: picks up again ${left.toFixed(0)} m from the door`);
    pace = voyage.closing ? voyage.speed : 0;
    for (const p of planets) assert.ok(nav.pos.distanceToSquared(p.posUniv) > p.R ** 2, `${label}: inside ${p.frame.spec.name} at ${time.toFixed(1)}s`);
    for (const star of starViews) assert.ok(nav.pos.distanceToSquared(star.positionUniv) > star.spec.radiusRender ** 2, `${label}: inside a star at ${time.toFixed(1)}s`);
  }
  assert.ok(voyage.arrived, `${label}: under way after ${time.toFixed(0)} s, ${voyage.phase}`);
  worldToBerth(target, nav.pos, step);
  assert.ok(step.distanceTo(v(0, 0, 620)) < 8, label + ' stands at ' + step.toArray().map(x => x.toFixed(1)));
  assert.ok(voyage.speed < 40, label + ' at rest');
  assert.ok(nav.quat.angleTo(berthQuaternion(target, attitude)) < .05, label + ' square to the door, off by ' + nav.quat.angleTo(attitude).toFixed(3));
  seconds.push([time, label]);
}

for (const source of ports) {
  const target = ports.find(p => p !== source);
  const berthed = (hours, z) => { tick(hours); berthToWorld(source, v(0, 2, z), nav.pos); berthQuaternion(source, nav.quat); };
  for (const hours of [...Array.from({ length: 12 }, (_, i) => i * 1853.7), 145888.896]) {
    berthed(hours, 700);
    const out = () => ({ direction: berthToWorld(source, v(0, 0, 1), v()).sub(berthToWorld(source, v(), v())).normalize(), length: source.reach * 1.4 });
    run(hours, target, source.bay.id, { still: source.planet, exit: out });
  }
  for (const dir of [v(1,0,0), v(-1,0,0), v(0,1,0), v(0,0,-1)]) {
    tick(24);
    nav.pos.copy(source.planet.posUniv).addScaledVector(dir, source.planet.R + 200);
    run(24, source, 'below it', { still: source.planet });
    tick(24);
    nav.pos.copy(source.planet.posUniv).addScaledVector(dir, source.planet.R + 200);
    run(24, target, 'low flight', { still: source.planet });
  }
  // Around the port itself, before it and behind it.
  for (const dir of [v(0,0,-1), v(1,.1,0), v(-1,0,.3), v(0,1,.1), v(.1,-1,0), v(0,0,1)]) for (const far of [1.05, 1.9]) {
    tick(30);
    berthToWorld(source, dir.clone().setLength(source.reach * far), nav.pos);
    berthQuaternion(source, nav.quat);
    run(30, source, `${dir.toArray()} by ${far}`, { still: source.planet });
  }
  berthed(30, 640);
  assert.deepEqual(berthCourse(source).way(nav), [], 'she is there already');
}
seconds.sort((a, b) => a[0] - b[0]);
console.log(`PASS ${seconds.length} moving port approaches, ${seconds[0][0].toFixed(0)} to ${seconds.at(-1)[0].toFixed(0)} s (${seconds.at(-1)[1]})`);
