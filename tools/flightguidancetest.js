import assert from 'node:assert/strict';
import { Vector3, Quaternion } from 'three';
import { SpaceControls, keys } from '../src/controls.js';
import { DRIVE, planGiantTransit } from '../src/flight-drive.js';
import { FlightCourse, estimateCourse, surfaceApproachLimit } from '../src/flight-guidance.js';
import { revealOffset, ringDistance } from '../src/planet-approach.js';
import { arrivalRadius } from '../src/universe-scale.js';

const surface = { addEventListener() {}, removeEventListener() {} };
const nav = { pos: new Vector3(), vel: new Vector3(), quat: new Quaternion() };
globalThis.window = globalThis.document = surface;
const ctl = new SpaceControls(surface, nav);
ctl.dispose();
delete globalThis.window;
delete globalThis.document;
const forward = new Vector3(0, 0, -1);
// The final hand-off and close trim are unchanged. The high-altitude
// section should spend less time decelerating on a clear radial course.
const rockCourse = new FlightCourse();
rockCourse.obstacle(2600000, 'rock');
let old = 0, current = 0;
for (let room = 0; room < 600000; room += 100) {
  const before = Math.min(DRIVE.cruiseLimit, DRIVE.boostLimit + room * .051);
  const after = surfaceApproachLimit(room);
  if (room <= 30000) assert.equal(after, before);
  assert.ok(after >= before && after < surfaceApproachLimit(room + 100));
  assert.equal(rockCourse.limitAt(2600000 - DRIVE.takeover - room, DRIVE.deepLimit), after);
  old += 100 / before;
  current += 100 / Math.min(after, DRIVE.cruiseLimit);
}
assert.ok(old - current > 5);
console.log('Final 600 km at cruise command, ideal seconds', { old, current });

const point = new Vector3();
const ring = { spec: { type: 'gasGiant' }, ringSpec: { present: true, outerR: 3e6 },
  ringNormalLocal: new Vector3(0, 1, 0), frameOrientation: new Quaternion() };
const normal = ring.ringNormalLocal;
for (const aspect of [1, 16 / 9, 21 / 9]) {
  const offset = revealOffset(ring, forward, forward, 2.65e6, [], 52, aspect);
  const dir = offset.clone().normalize(), right = normal.clone().cross(dir).normalize();
  const up = dir.clone().cross(right);
  assert.ok(dir.dot(forward) > .5 && Math.abs(dir.dot(normal)) > .35);
  assert.ok(offset.length() >= ringDistance(dir, normal, 3e6, 52, aspect) - 1e-6);
  for (let i = 0; i < 360; i++) {
    point.set(Math.sin(i), 0, Math.cos(i)).multiplyScalar(3e6).sub(offset);
    const height = -point.dot(dir) * Math.tan(26 * Math.PI / 180);
    assert.ok(Math.abs(point.dot(right)) <= height * aspect && Math.abs(point.dot(up)) <= height);
  }
}
const giant = { name: 'giant', R: 16944080, isGasGiant: true, posUniv: new Vector3() };
const bodies = [];
ctl.forecast = c => c.course.scan(nav, c.course.axis, c.speed, bodies, null, 60);

function launch(z, ...planets) {
  bodies.splice(0, bodies.length, ...planets);
  for (const k in keys) delete keys[k];
  ctl.clearTransientInput();
  nav.pos.set(0, 0, z);
  nav.vel.set(0, 0, -DRIVE.boostLimit);
  nav.quat.identity();
  ctl.altitude = Infinity;
  ctl.toggleCruise();
  ctl.charge = 1;
  ctl.fieldTime = 3;
  ctl.fieldSpeed = DRIVE.cruiseLimit - DRIVE.boostLimit;
}

for (const hz of [10, 30, 60, 120]) {
  const dt = 1 / hz;
  // From the full-disk reveal the fast approach should still take less
  // than a minute, including spool-up and braking at the cloud bank.
  for (const [type, radius] of [['iceGiant', 5277000], ['gasGiant', 16968250]]) {
    giant.R = radius;
    launch(arrivalRadius(type, radius, 1.68), giant);
    nav.vel.setScalar(0);
    ctl.charge = ctl.fieldTime = ctl.fieldSpeed = 0;
    keys.ShiftLeft = true;
    for (let i = 0; i < 60 * hz && nav.pos.z > radius; i++) ctl.update(dt);
    assert.ok(nav.pos.z <= radius && ctl.speed <= DRIVE.cruiseLimit + 1);
  }
  for (const radius of [918525, 1694408, 9185250, 16944080]) {
    giant.R = radius;
    for (const impact of [0, .6, .998]) {
      const half = radius * Math.sqrt(1 - impact * impact);
      launch(half, giant);
      nav.pos.x = impact * radius;
      keys.ShiftLeft = true;
      const compact = radius < 1700000;
      const expected = compact ? 2 * half / DRIVE.cruiseLimit : planGiantTransit(2 * half).seconds;
      let frames = 0, eta;
      while (nav.pos.z > -half && frames < 180 * hz) {
        ctl.update(dt);
        if (!frames) eta = estimateCourse(ctl.course, 2 * half, 30500, 1500, DRIVE.deepLimit, 3);
        if (Math.abs(nav.pos.z) > half - DRIVE.bank - 1 && nav.pos.z > -half) {
          assert.ok(ctl.speed <= DRIVE.cruiseLimit + 5000, 'bank speed');
        }
        assert.ok(ctl.cruise && ctl.speed <= DRIVE.transitLimit);
        frames++;
      }
      const elapsed = frames / hz;
      assert.ok(Math.abs(elapsed - expected) < .4, JSON.stringify({ hz, radius, impact, expected, elapsed }));
      assert.ok(Math.abs(eta - elapsed) < 1, JSON.stringify({ eta, elapsed }));
      while (nav.pos.z > -half - DRIVE.bank + DRIVE.cruiseLimit * dt) {
        ctl.update(dt);
        assert.ok(ctl.speed <= DRIVE.cruiseLimit + 1, 'accelerated into outbound clouds');
      }
      for (let i = 0; i < hz; i++) ctl.update(dt);
      assert.ok(ctl.speed > DRIVE.cruiseLimit, 'failed to release after outbound clouds');
    }
  }

  launch(0);
  keys.KeyS = true;
  for (let i = 0; i < hz; i++) ctl.update(dt);
  assert.ok(ctl.cruise && ctl.setSpeed < 11000);
  const selected = ctl.setSpeed;
  keys.KeyS = false;
  for (let i = 0; i < hz * 4; i++) ctl.update(dt);
  assert.equal(ctl.setSpeed, selected);
  assert.ok(Math.abs(ctl.speed - selected) < .1);
  keys.KeyW = true;
  for (let i = 0; i < hz; i++) ctl.update(dt);
  keys.KeyW = false;
  assert.ok(Math.abs(ctl.setSpeed - DRIVE.cruiseLimit) < .1);
  keys.ShiftLeft = true;
  for (let i = 0; i < hz * 30; i++) ctl.update(dt);
  assert.equal(ctl.speed, DRIVE.deepLimit);
  const start = nav.pos.clone(), braking = ctl.stopDistance;
  ctl.toggleBrake();
  for (let i = 0; i < hz * 8; i++) ctl.update(dt);
  assert.equal(ctl.speed, 0);
  assert.ok(Math.abs(start.distanceTo(nav.pos) - braking) < .001);
  launch(0);
  ctl.fieldSpeed = DRIVE.deepLimit - DRIVE.boostLimit;
  ctl.toggleCruise();
  for (let i = 0; i < hz * 3; i++) ctl.update(dt);
  assert.equal(ctl.speed, DRIVE.boostLimit);

  // A new intersection during release can be much closer than X's nominal
  // stopping distance. It must not be possible to skip the whole moon.
  launch(500000);
  ctl.fieldSpeed = DRIVE.deepLimit - DRIVE.boostLimit;
  ctl.toggleCruise();
  bodies.push({ R: 50000, posUniv: new Vector3() });
  for (let i = 0; i < hz * 8; i++) ctl.update(dt);
  assert.ok(nav.pos.z > 50000 && ctl.speed === 0);

  launch(0);
  ctl.fieldSpeed = DRIVE.deepLimit - DRIVE.boostLimit;
  nav.quat.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2);
  keys.ShiftLeft = true;
  ctl.update(dt);
  assert.ok(ctl.fieldAxis.angleTo(forward) < .1 * dt);

  // The actual heading, not a body's presence off the beam, sets the cap.
  const rock = { name: 'rock', R: 600000, hAmp: 10000, posUniv: new Vector3(800000, 0, 0) };
  launch(500000000, rock);
  keys.ShiftLeft = true;
  for (let i = 0; i < hz * 24; i++) ctl.update(dt);
  assert.equal(ctl.speed, DRIVE.deepLimit);
  rock.posUniv.x = 0;
  let min = Infinity;
  for (let i = 0; i < hz * 120 && ctl.cruise; i++) {
    ctl.altitude = nav.pos.z - rock.R - rock.hAmp;
    ctl.update(dt);
    min = Math.min(min, nav.pos.z - rock.R - rock.hAmp);
  }
  assert.ok(min > 10000 && min < 12500, JSON.stringify({ hz, min, z: nav.pos.z, speed: ctl.speed }));
  assert.ok(ctl.fieldSpeed < 10);
}

// A world with 6 km summits and a ship diving at its plains: the held burn
// carries her down to the handover without a stop in mid-air. A mountain that
// really stands in the way still stops her.
const plain = { name: 'plain', R: 600000, hAmp: 6000, posUniv: new Vector3(), summit: 0, altitudeAt(p) { return p.length() - this.R - this.summit; } };
for (const hz of [30, 60]) for (const summit of [0, 5900]) {
  plain.summit = summit;
  launch(plain.R + 40000, plain);
  ctl.fieldSpeed = 0;
  keys.ShiftLeft = true;
  ctl.surfaceUp.set(0, 0, 1);
  let stops = 0;
  for (let i = 0; i < hz * 60 && ctl.cruise && !stops; i++) {
    ctl.altitude = nav.pos.z - plain.R; // open country below, the summit ahead
    ctl.update(1 / hz);
    if (ctl.braking) stops++;
  }
  const height = nav.pos.z - plain.R - summit;
  for (let i = 0; summit && i < hz * 20; i++) ctl.update(1 / hz);
  if (summit) assert.ok(stops && !ctl.speed && nav.pos.z - plain.R - summit > 0, JSON.stringify({ hz, height, stops }));
  else assert.ok(!stops && !ctl.blockedInputs && height > 5000 && height < 5600, JSON.stringify({ hz, height, stops }));
}

const c = new FlightCourse();
nav.pos.setScalar(0);
const moon = { R: 3000, posUniv: new Vector3(10000, 0, -60000), frameVelocity: new Vector3(-5000, 0, 0) };
c.scan(nav, forward, 30000, [moon], null, 1);
assert.ok(c.solid < 60000);
c.scan(nav, forward, 30000, [moon], moon, 1);
assert.equal(c.solid, Infinity);
c.sphere(nav, new Vector3(0, 0, -90000), 10000, 'station', true);
assert.equal(c.solid, 80000);
assert.ok(c.limitAt(0, DRIVE.deepLimit) < DRIVE.cruiseLimit);
const cold = new Map([['moon', { position: new Vector3(0, 0, -45000), spec: { radius: 9000, name: 'cold' } }]]);
c.pendingBodies(nav, cold, new Map());
assert.equal(c.solid, 23000);
const ringed = { ...giant, ringNormalLocal: new Vector3(0, 0, 1),
  ringSpec: { present: true, innerR: giant.R * 1.5, outerR: giant.R * 2.5 } };
nav.pos.set(giant.R * 2, 0, 44000);
c.scan(nav, forward, 32000, [ringed], null, 1);
assert.equal(c.ring, 44000);
assert.equal(c.solid, Infinity);
assert.equal(c.limitAt(0, DRIVE.cruiseLimit), DRIVE.cruiseLimit);
console.log('PASS: G speed trim, fast and grazing transits, ETA, emergency stop, handover, moving hazards and ports.');
