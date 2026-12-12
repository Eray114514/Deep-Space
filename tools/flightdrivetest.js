// Run the actual flight controller with a deterministic clock and no renderer.
import assert from 'node:assert/strict';
import { DRIVE } from '../src/flight-drive.js';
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
  nav.quat.identity();
  nav.vel.set(-22, 38, 108);
  fly(1, hz, 'ShiftLeft', 'KeyW');
  near(nav.vel.x, 0);
  near(nav.vel.y, 0);
  near(nav.vel.z, -9);
  // A fixed overspeed in reverse used to take eight seconds to recover.
  nav.vel.set(0, 0, DRIVE.normalLimit);
  fly(3, hz, 'ShiftLeft', 'KeyW');
  near(nav.vel.z, -15);
  nav.vel.set(0, -19, -60);
  fly(1, hz, 'KeyW');
  near(nav.vel.y, 0);
  near(nav.vel.z, -78);
  fly(4, hz, 'KeyR');
  near(nav.vel.y, DRIVE.trimSpeed);
  fly(1, hz, 'KeyC');
  assert.ok(nav.vel.y < -2);
  fly(1, hz);
  near(nav.vel.y, 0);
  near(nav.vel.z, -78);
  nav.vel.set(-40, 4, -11);
  fly(.5, hz, 'KeyC');
  fly(.5, hz);
  near(nav.vel.x, -40);
  near(nav.vel.y, 0);
  near(nav.vel.z, -11);
  nav.vel.setScalar(0);
  nav.quat.identity();
  ctl.speedScale = 28;
  fly(2, hz, 'ShiftLeft', 'KeyW');
  near(-nav.vel.z, 90);
  ctl.speedScale = 220000;
  fly(1, hz, 'KeyW');
  near(-nav.vel.z, 108);
  fly(1, hz, 'KeyR', 'KeyD');
  near(nav.vel.x, 5);
  near(nav.vel.y, 6);
  fly(.4, hz);
  near(nav.vel.x, 0);
  near(nav.vel.y, 0);
  near(nav.vel.z, -108);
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
  near(nav.vel.length(), coast.length() - DRIVE.brake);
  assert.ok(ctl.throttleInput > 0, 'braking tail first needs the main drive');
  fly(5, hz);
  near(nav.pos.distanceTo(start), coast.lengthSq() / (2 * DRIVE.brake));
  assert.equal(ctl.braking, false);
  assert.equal(nav.vel.length(), 0);
  nav.quat.identity();
  fly(1, hz, 'KeyS');
  near(nav.vel.z, 8);
  ctl.toggleBrake();
  fly(.1, hz, 'KeyS');
  near(nav.vel.z, 5.6);
  fly(.1, hz, 'KeyA');
  assert.equal(ctl.braking, false);
  near(nav.vel.x, -.5);
  nav.vel.setScalar(0);
  ctl.toggleCruise();
  fly(1, hz);
  near(nav.vel.length(), 0);
  fly(30, hz);
  near(nav.vel.length(), DRIVE.cruiseLimit);
  ctl.toggleCruise();
  fly(1, hz, 'ShiftLeft');
  fly(1, hz);
  near(nav.vel.length(), DRIVE.cruiseLimit);
  ctl.toggleBrake();
  fly(1, hz);
  ctl.toggleBrake();
  fly(1, hz);
  const cutoff = DRIVE.cruiseLimit * Math.exp(-1 / 15);
  near(nav.vel.length(), cutoff);
  const marker = nav.pos.clone();
  const predicted = ctl.stopDistance;
  const seconds = ctl.stopTime;
  ctl.toggleBrake();
  fly(Math.ceil(seconds), hz);
  near(nav.vel.length(), 0);
  near(marker.distanceTo(nav.pos), predicted);
  nav.vel.set(0, 0, -cutoff);
  ctl.toggleCruise();
  ctl.atmosphereFactor = .001;
  fly(1, hz);
  assert.equal(ctl.cruise, false);
  near(nav.vel.length(), cutoff, .001);
}
console.log('HALCYON inertial drive: 30/60/120 Hz coast, thrust, steering, braking and cruise OK');
