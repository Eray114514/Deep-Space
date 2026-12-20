// Sample both approach paths against the moving home system, including
// conjunctions where a straight-line transfer crosses the target planet.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BodyFrame, TIME_SCALE, generateSystemSpec, orbitalPosition } from '../src/astronomy.js';
import { GalaxyCatalog, HOME_SYSTEM_ID } from '../src/galaxy-layout.js';
import { applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';
import { PORTS } from '../src/station/registry.js';
import { planPortApproach } from '../src/station/approach.js';
import { berthQuaternion, berthToWorld, worldToBerth } from '../src/station/departure.js';

const v = (...a) => new THREE.Vector3(...a);
const { seed, id: galaxyId } = getGalaxyConfig();
const home = new GalaxyCatalog(seed).getSystem(HOME_SYSTEM_ID);
const spec = applySystemBodyTuning(generateSystemSpec(seed, home),
  bodyId => resolveBodyTuning({ galaxyId, seed, systemId: HOME_SYSTEM_ID, bodyId }));
const planets = spec.bodies.map(body => {
  const frame = new BodyFrame(body);
  return { frame, R: body.radius, posUniv: frame.position, frameOrientation: frame.orientation,
    localPositionToWorld: frame.localToWorld.bind(frame) };
});
const body = id => planets.find(p => p.frame.spec.bodyId === id);
const starViews = spec.stars.map(spec => ({ spec, positionUniv: v() }));
const ports = PORTS.map(({ site, create }) => create(body(site.bodyId), 0));
const system = { planets, starViews, ports };
const separation = v();
function tick(hours) {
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
const local = v(), nose = v(), attitude = new THREE.Quaternion();
let transfers = 0;
function run(hours, target, origin) {
  const label = `${origin} → ${target.bay.id} at ${hours}h`;
  const route = planPortApproach(system, target, nav, false);
  assert.ok(route, label);
  assert.ok(route.hold < route.duration && route.duration < 50, label);
  const n = Math.ceil(route.duration * 12);
  const previous = nav.quat.clone(), start = nav.pos.clone();
  for (let i = 0; i <= n; i++) {
    const time = route.duration * i / n;
    tick(hours + time * TIME_SCALE / 3600);
    const speed = route.fly(time);
    if (!i) assert.ok(nav.pos.distanceTo(start) < .001, label);
    assert.ok(speed >= 0 && Number.isFinite(speed), label);
    if (!i || i === n) assert.ok(speed < .001, `${label}: residual speed ${speed}`);
    assert.ok(previous.angleTo(nav.quat) < .52, `${label}: sudden turn at ${time}s`);
    previous.copy(nav.quat);
    for (const p of planets) {
      assert.ok(nav.pos.distanceToSquared(p.posUniv) > p.R ** 2,
        `${label}: inside ${p.frame.spec.name} at ${time}s`);
    }
    for (const star of starViews) {
      assert.ok(nav.pos.distanceToSquared(star.positionUniv) > star.spec.radiusRender ** 2,
        `${label}: inside a star at ${time}s`);
    }
  }
  worldToBerth(target, nav.pos, local);
  assert.ok(local.distanceTo(v(0, 0, 620)) < .001, label);
  nose.set(0, 0, -1).applyQuaternion(nav.quat).applyQuaternion(berthQuaternion(target, attitude).invert());
  assert.ok(nose.z < -.99999, label);
  transfers++;
}

for (const source of ports) {
  const target = ports.find(p => p !== source);
  // Include a transfer on which the port rotates through a half-turn
  // relative to the inbound heading during the bank.
  for (const hours of [...Array.from({ length: 128 }, (_, i) => i * 173.71), 145888.896]) {
    tick(hours);
    berthToWorld(source, v(0, 2, source.bay.apron ? 270 : 80), nav.pos);
    berthQuaternion(source, nav.quat);
    run(hours, target, source.bay.id);
  }
  for (const dir of [v(1,0,0), v(-1,0,0), v(0,1,0), v(0,0,-1)]) {
    tick(24);
    nav.pos.copy(source.planet.posUniv).addScaledVector(dir, source.planet.R + 200);
    run(24, target, 'low flight');
  }
  tick(30);
  berthToWorld(source, v(0, 0, 460), nav.pos);
  berthQuaternion(source, nav.quat);
  run(30, source, 'same berth');
  for (const p of planets) {
    tick(1.5);
    const dir = p.posUniv.clone().sub(target.posUniv).normalize();
    nav.pos.copy(p.posUniv).addScaledVector(dir, p.R + 100);
    const ground = p.frame.worldToLocal(nav.pos);
    const lift = planPortApproach(system, target, nav, false);
    assert.ok(lift, p.frame.spec.name);
    tick(1.5 + 6 * TIME_SCALE / 3600);
    lift.fly(0);
    assert.ok(p.frame.worldToLocal(nav.pos).distanceTo(ground) < .001, 'track the ground at liftoff');
    run(1.6, target, p.frame.spec.name);
  }
}
console.log(`PASS ${transfers} moving port approaches`);
