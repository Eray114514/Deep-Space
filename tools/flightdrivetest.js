// Run the actual flight controller with a deterministic clock and no renderer.
import assert from 'node:assert/strict';
import { DRIVE, brakeStep, stoppingDistance } from '../src/flight-drive.js';
import { Vector3, Quaternion } from 'three';
import { SpaceControls, keys } from '../src/controls.js';

const surface = { addEventListener() {}, removeEventListener() {} };
const nav = { pos: new Vector3(), vel: new Vector3(), quat: new Quaternion() };
const original = { window: globalThis.window, document: globalThis.document };
globalThis.window = globalThis.document = surface;
const ctl = new SpaceControls(surface, nav);
ctl.dispose();
for (const [k,v] of Object.entries(original)) {
  if (v === undefined) delete globalThis[k];
  else globalThis[k] = v;
}

function fly(seconds, hz, ...held) {
  for (const k in keys) delete keys[k];
  for (const k of held) keys[k] = true;
  for (let i = 0; i < Math.round(hz * seconds); ++i) ctl.update(1 / hz);
}

function near(value, expected, tolerance = 1e-6) {
  assert.ok(Math.abs(value - expected) < tolerance, value + ' vs ' + expected);
}

for (const hz of [30, 60, 120]) {
  ctl.clearTransientInput();
  ctl.atmosphereFactor = 0;
  ctl.altitude = 300;
  ctl.density = 0;
  nav.pos.setScalar(0);
  ctl.surfaceUp.set(0, 1, 0);
  nav.quat.identity();
  nav.vel.set(-22, 38, 108);
  fly(1, hz, 'ShiftLeft', 'KeyW');
  near(nav.vel.x, 0);
  near(nav.vel.y, 0);
  assert.ok(nav.vel.z < 0);
  nav.vel.set(0, 0, 360);
  fly(3, hz, 'ShiftLeft', 'KeyW');
  assert.ok(nav.vel.z < -80);
  nav.vel.set(0, -19, -60);
  fly(1, hz, 'KeyW');
  const forward = -nav.vel.z;
  assert.ok(forward > 80 && forward < 120);
  near(nav.vel.y, 0);
  near(nav.vel.z, -forward);
  fly(4, hz, 'KeyR');
  near(nav.vel.y, DRIVE.trimSpeed);
  fly(1, hz, 'KeyC');
  assert.ok(nav.vel.y < -2);
  fly(1, hz);
  near(nav.vel.y, 0);
  near(nav.vel.z, -forward);
  nav.vel.set(-40, 4, -11);
  fly(.5, hz, 'KeyC');
  fly(.5, hz);
  near(nav.vel.x, -40);
  near(nav.vel.y, 0);
  near(nav.vel.z, -11);
  nav.vel.setScalar(0);
  nav.quat.identity();
  // Pulse reach, proximity and heading must have no influence on thrust.
  let reference;
  for (const [altitude, reach, sign] of [[420000, 28, 1], [80000, 220000, -1], [Infinity, 9000, 1]]) {
    ctl.clearTransientInput();
    ctl.altitude = altitude;
    ctl.speedScale = reach;
    ctl.surfaceUp.set(0, 0, sign);
    nav.vel.setScalar(0);
    fly(3, hz, 'ShiftLeft');
    reference ??= nav.vel.length();
    near(nav.vel.length(), reference);
    assert.ok(reference > 390 && reference < 450);
    fly(20, hz, 'ShiftLeft');
    near(nav.vel.length(), DRIVE.boostLimit);
    near(ctl.boostLevel, .8);
    fly(2, hz, 'KeyW');
    near(nav.vel.length(), DRIVE.boostLimit);
    fly(2, hz);
    near(nav.vel.length(), DRIVE.boostLimit);
    near(ctl.boostLevel, 0);
  }
  nav.vel.set(0, 0, -120);
  fly(1, hz, 'KeyR', 'KeyD');
  near(nav.vel.x, 5);
  near(nav.vel.y, 6);
  fly(.4, hz);
  near(nav.vel.x, 0);
  near(nav.vel.y, 0);
  near(nav.vel.z, -120);
  nav.vel.set(5, 6, -108);
  const coast = nav.vel.clone();
  ctl.captureSteering(280, 0, .0034);
  fly(4, hz);
  assert.ok(nav.quat.angleTo(new Quaternion()) > .12);
  near(nav.vel.distanceTo(coast), 0);
  near(ctl.angularVelocity.length(), 0);
  near(ctl.throttleInput, 0);
  nav.quat.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI);
  const start = nav.pos.clone();
  ctl.toggleBrake();
  fly(1, hz);
  near(nav.vel.length(), brakeStep(coast.length(), 1));
  assert.ok(ctl.throttleInput > 0, 'braking tail first needs the main drive');
  fly(5, hz);
  near(nav.pos.distanceTo(start), stoppingDistance(coast.length()));
  assert.equal(ctl.braking, false);
  assert.equal(nav.vel.length(), 0);
  nav.quat.identity();
  fly(1, hz, 'KeyS');
  near(nav.vel.z, 8);
  ctl.toggleBrake();
  fly(.1, hz, 'KeyS');
  near(nav.vel.z, .8);
  fly(.1, hz, 'KeyA');
  assert.equal(ctl.braking, false);
  near(nav.vel.x, -.5);
  nav.vel.setScalar(0);
  ctl.altitude = Infinity;
  ctl.toggleCruise();
  fly(.5, hz);
  near(nav.vel.length(), 0);
  fly(30, hz);
  near(nav.vel.length(), DRIVE.boostLimit);
  near(ctl.speed, DRIVE.cruiseLimit);
  ctl.clearTransientInput(true);
  near(ctl.speed, DRIVE.cruiseLimit);
  assert.equal(ctl.cruise, true);
  ctl.toggleCruise();
  fly(5, hz, 'ShiftLeft');
  near(ctl.fieldSpeed, 0);
  fly(1, hz);
  near(nav.vel.length(), DRIVE.boostLimit);
  ctl.toggleBrake();
  fly(1, hz);
  ctl.toggleBrake();
  fly(1, hz);
  const cutoff = brakeStep(DRIVE.boostLimit, 1);
  near(nav.vel.length(), cutoff);
  const marker = nav.pos.clone();
  const predicted = ctl.stopDistance;
  const seconds = ctl.stopTime;
  ctl.toggleBrake();
  fly(Math.ceil(seconds), hz);
  near(nav.vel.length(), 0);
  near(marker.distanceTo(nav.pos), predicted);
  ctl.altitude = 420000;
  ctl.clearCorridor = () => false;
  ctl.toggleCruise();
  fly(4, hz, 'ShiftRight');
  assert.equal(ctl.cruise, false);
  assert.ok(nav.vel.length() > 500);
  ctl.clearCorridor = () => true;
  ctl.toggleCruise();
  fly(13, hz, 'ShiftRight');
  assert.ok(ctl.speed > 20000);
  near(ctl.heat, 0);
  const xStart = nav.pos.clone(), stop = ctl.stopDistance;
  ctl.toggleBrake();
  fly(8, hz);
  near(nav.pos.distanceTo(xStart), stop, .001);
  near(ctl.speed, 0);
  fly(12, hz, 'ShiftRight');
  ctl.captureSteering(280, 0, .0034);
  fly(.3, hz, 'ShiftRight');
  const lead = nav.vel.angleTo(new Vector3(0, 0, -1).applyQuaternion(nav.quat));
  assert.ok(lead > .01 && lead < .15, 'bank should lead the flight path');
  fly(1.7, hz, 'ShiftRight');
  assert.ok(nav.vel.angleTo(new Vector3(0, 0, -1).applyQuaternion(nav.quat)) < .01);
  ctl.toggleBrake();
  fly(12, hz, 'ShiftRight');
  near(nav.vel.length(), 0);
  fly(.1, hz, 'ShiftRight');
  near(nav.vel.length(), 0);
  fly(.1, hz);
  ctl.clearTransientInput();
  nav.quat.identity();
  ctl.surfaceUp.set(0, 0, 1);
  ctl.altitude = 420000;
  ctl.atmoHeight = 126000;
  ctl.density = 1;
  nav.pos.set(0, 0, ctl.altitude);
  ctl.toggleCruise();
  keys.ShiftLeft = true;
  let frames = 0, peak = 0, sawApproach = false, sawReentry = false;
  while (nav.pos.z > 1500 && frames < 100 * hz) {
    ctl.altitude = nav.pos.z;
    ctl.atmosphereFactor = Math.max(0, Math.min(1, (1.12 - ctl.altitude / ctl.atmoHeight) / .7));
    ctl.update(1 / hz);
    assert.ok(ctl.boostLevel >= .8 && ctl.throttleInput >= .8);
    if (ctl.approach && !ctl.reentry) sawApproach = true;
    if (ctl.reentry) sawReentry = true;
    peak = Math.max(peak, ctl.heat);
    frames++;
  }
  console.log(hz, 'Hz descent to 1500 m:', frames / hz, 's');
  assert.ok(frames / hz > 50 && frames / hz < 95);
  assert.ok(sawApproach && sawReentry);
  assert.ok(peak > .7 && ctl.heat < .01);
  assert.equal(ctl.cruise, false);
  near(ctl.fieldSpeed, 0);
  assert.ok(nav.vel.length() > 1100 && nav.vel.length() < 1300);

  // Outbound and level high-speed cruise inside atmosphere must not report reentry.
  for (const up of [new Vector3(0, 0, -1), new Vector3(0, 1, 0)]) {
    ctl.clearTransientInput();
    nav.quat.identity();
    nav.vel.setScalar(0);
    ctl.surfaceUp.copy(up);
    ctl.altitude = 40000;
    ctl.atmoHeight = 126000;
    ctl.density = 1;
    ctl.atmosphereFactor = 1;
    ctl.toggleCruise();
    fly(4, hz);
    assert.equal(ctl.cruise, true);
    assert.ok(ctl.fieldSpeed > 0);
    assert.equal(ctl.reentry, false);
    assert.equal(ctl.approach, false);
  }

  // Turning away during atmospheric reentry clears reentry once the flight path climbs.
  ctl.clearTransientInput();
  nav.quat.identity();
  nav.vel.setScalar(0);
  ctl.surfaceUp.set(0, 0, 1);
  ctl.altitude = 80000;
  ctl.atmoHeight = 126000;
  ctl.density = 1;
  ctl.atmosphereFactor = .7;
  ctl.toggleCruise();
  fly(4, hz);
  assert.equal(ctl.reentry, true);
  assert.equal(ctl.approach, true);
  nav.quat.setFromAxisAngle(new Vector3(0, 1, 0), Math.PI * .75);
  fly(2, hz);
  assert.equal(ctl.cruise, true);
  assert.equal(ctl.reentry, false);
  assert.equal(ctl.approach, false);
}
console.log('HALCYON inertial drive: 30/60/120 Hz coast, thrust, steering, braking and cruise OK');
