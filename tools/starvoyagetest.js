// Flights between real pairs of stars, on the CPU, over the live orbits of both ends.
import assert from 'node:assert/strict';
import { Quaternion, Vector3 } from 'three';
import { BodyFrame, TIME_SCALE, generateSystemSpec, orbitalPosition } from '../src/astronomy.js';
import { CELL, GalaxyCatalog, flightCatalog } from '../src/galaxy-layout.js';
import { makeRng } from '../src/rng.js';
import { lightFadeEnd } from '../src/universe-scale.js';
import { createRoute, starStandoff } from '../src/voyage-route.js';
import { Voyage } from '../src/voyage.js';
import { applySystemBodyTuning, getGalaxyConfig, resolveBodyTuning } from '../src/world-config.js';

const { seed, id: galaxyId } = getGalaxyConfig(), random = makeRng('starvoyagetest');
const stars = flightCatalog(new GalaxyCatalog(seed)).allSystems()
  .map(star => ({ ...star, pos: new Vector3(...star.positionCells).multiplyScalar(CELL) }));
const universe = { timeHours: 0 };
const any = list => list[Math.floor(random() * list.length)];

function build(star) {
  const spec = applySystemBodyTuning(generateSystemSpec(seed, star),
    bodyId => resolveBodyTuning({ galaxyId, seed, systemId: star.id, bodyId }));
  const frames = new Map(spec.bodies.map(body => [body.bodyId, new BodyFrame(body)]));
  star.radius = spec.stars[0].radiusRender;
  const system = { star, spec, frames, ports: [], universe, fadeEnd: lightFadeEnd(spec),
    starViews: spec.stars.map(sun => ({ spec: sun, positionUniv: star.pos.clone() })),
    sunDirFrom: (from, out) => out.copy(star.pos).sub(from).normalize(),
    positionAt(id, time) {
      const { spec: body } = frames.get(id);
      return orbitalPosition(body.orbit, time, new Vector3()).add(body.parentId ? system.positionAt(body.parentId, time) : star.pos);
    },
    tick(time) {
      for (const body of spec.bodies) frames.get(body.bodyId).update(time, frames.get(body.parentId)?.position || star.pos);
    } };
  system.planets = spec.bodies.map(body => {
    const frame = frames.get(body.bodyId);
    return { bodyId: body.bodyId, spec: body, R: body.radius, atmoHeight: 6e4, isGasGiant: /iant$/.test(body.type),
      surfaceRadius: () => body.radius, worldPositionToLocal: frame.worldToLocal.bind(frame) };
  });
  return system;
}

// slow: how long the far system keeps us waiting. bare: to the star itself.
function fly({ from, to, bare, ground, slow = 0, fps = 60 }) {
  const A = build(from), B = build(to), start = any(A.planets), target = bare ? null : any(B.planets);
  let hours = random() * 3000, held = 0, crossed = 0, between = 0, t = 0;
  const tick = time => { universe.timeHours = time; A.tick(time); B.tick(time); };
  tick(hours);
  const nav = { quat: new Quaternion(), vel: new Vector3(), pos: new Vector3() }, home = A.frames.get(start.bodyId);
  const berth = new Vector3(random() - .5, random() - .5, random() - .5).setLength(start.R + (ground ? 2500 : start.R * (.05 + 2 * random())));
  home.localToWorld(berth, nav.pos);
  const goal = { star: to, far: B, bodyId: target?.bodyId || null, ready: () => held >= slow, cross: () => { crossed++; return true; } };
  const world = { system: A, stars: () => stars, hours: () => hours, scale: TIME_SCALE, lens: () => ({ fov: 52, aspect: 16 / 9 }) };
  const voyage = new Voyage(createRoute(world, goal), nav), dt = 1 / fps, rates = new Vector3(), was = new Vector3(), axis = new Vector3();
  const name = `${from.id} to ${to.id} ${goal.bodyId || 'star'} at ${fps}`;
  assert.ok(voyage.plan, `${name}: ${voyage.route.reason}`);
  while (!voyage.done && t < 90) {
    const { flying, speed } = voyage;
    hours += dt * TIME_SCALE / 3600; t += dt;
    if (!flying) home.worldToLocal(nav.pos, berth);
    tick(hours);
    if (flying) voyage.place(nav); else home.localToWorld(berth, nav.pos);
    was.copy(nav.pos); axis.copy(voyage.axis);
    voyage.update(dt, nav, rates);
    if (voyage.held) held += dt;
    if (flying) {
      const step = nav.pos.distanceTo(was) / dt / Math.max(speed, voyage.speed, 2e5);
      assert.ok(step < 1.25, `${name}: the ship is never moved, only flown (${step.toFixed(2)} at ${t.toFixed(1)} s)`);
      if (voyage.run > .1) assert.ok(axis.angleTo(voyage.axis) / dt < .8, `${name}: no sharp turn`);
    }
    if (voyage.between) {
      if (voyage.hold < .1) assert.ok(voyage.shown > voyage.speed * 5, `${name}: the dial does not drop while the ship waits`);
      between += dt;
      voyage.leave();
      assert.ok(voyage.phase === 'run' && !voyage.left, `${name}: no way out between two stars`);
    }
    for (const system of [A, B]) for (const { position, spec } of system.frames.values()) {
      assert.ok(nav.pos.distanceTo(position) > spec.radius, `${name}: through ${spec.bodyId}`);
    }
  }
  assert.ok(voyage.arrived, `${name}: arrives`);
  // From the shift to the top of the speed it only ever gets faster.
  const { curve: { s }, v, shift } = voyage.plan, gear = s.findIndex(x => x >= shift), top = v.indexOf(Math.max(...v));
  for (let i = gear + 1; i <= top; i++) assert.ok(v[i] >= v[i - 1] * .999, `${name}: slows down after the shift`);
  assert.equal(crossed, 1, `${name}: changes systems once`);
  assert.ok(between > 3, `${name}: a stretch in the second gear`);
  assert.ok(held >= slow, `${name}: waits for the far system`);
  assert.ok(nav.pos.distanceTo(to.pos) < B.fadeEnd, `${name}: ends inside the far system`);
  if (bare) {
    const range = nav.pos.distanceTo(to.pos) / starStandoff(B.spec);
    assert.ok(Math.abs(range - 1) < .02, `${name}: ends where the star can be looked at (${range.toFixed(3)})`);
  }
  const cruise = t - held;
  assert.ok(cruise > 15 && cruise < 48, `${name}: ${cruise.toFixed(1)} s`);
  return cruise;
}

const home = stars.find(star => star.id === '0,0,0');
const near = from => stars.filter(star => star !== from).sort((a, b) => a.pos.distanceTo(from.pos) - b.pos.distanceTo(from.pos));
const neighbours = near(home);
const times = [
  fly({ from: home, to: neighbours[0] }),
  fly({ from: home, to: neighbours.at(-1) }),
  fly({ from: home, to: neighbours[2], bare: true, ground: true }),
  fly({ from: home, to: neighbours[500], slow: 3 }),
  fly({ from: home, to: neighbours[40], fps: 20 }),
  fly({ from: home, to: neighbours[700], bare: true, fps: 144 }),
];
for (let i = 0; i < 6; i++) {
  let from; do from = any(stars); while (!build(from).planets.length);
  let to; do to = any(i % 2 ? near(from).slice(0, 8) : stars); while (to === from || !build(to).planets.length);
  times.push(fly({ from, to, ground: i === 2, bare: i === 3 }));
}
console.log(`${times.length} flights between the stars pass, ${Math.min(...times).toFixed(0)} to ${Math.max(...times).toFixed(0)} s.`);
