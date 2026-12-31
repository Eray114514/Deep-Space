// Replay small corrections and sustained turns through the actual flight,
// external hull and chase camera. No renderer or wall clock involved.
import assert from 'node:assert/strict';
import { Euler, Group, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { SpaceControls, keys } from '../src/controls.js';
import { Ship } from '../src/effects.js';
import { ShipView } from '../src/ship-view.js';

const dom = { addEventListener() {}, removeEventListener() {} };
const nav = { pos: new Vector3(), quat: new Quaternion(), vel: new Vector3() };
const original = { window: globalThis.window, document: globalThis.document };
globalThis.window = globalThis.document = dom;
const ctl = new SpaceControls(dom, nav);
ctl.dispose();
for (const [k,v] of Object.entries(original)) {
  if (v === undefined) delete globalThis[k];
  else globalThis[k] = v;
}
const savedKeys = { ...keys };
for (const k in keys) delete keys[k];
const deg = 180 / Math.PI;
function replay(hz, pixels, seconds, speed = 1500, alternate = false) {
  const ship = Object.assign(Object.create(Ship.prototype), {
    group: new Group(), smQuat: new Quaternion(), flightFormationBlend: 1,
    roll: 0, lookYaw: 0, lookPitch: 0, parkAmt: 0, parkedQuat: new Quaternion(),
    loadedEmissives: [], loadedGear: [], loadedRamp: [],
  });
  const view = Object.assign(Object.create(ShipView.prototype), {
    ship, viewMode: 'chase', freeYaw: 0, freePitch: 0, _chaseZoom: 1, syncCanopyCoat() {},
    chaseLagYaw: 0, chaseLagPitch: 0, chaseLagRoll: 0, chaseSurgeZ: 0, chaseStrafeX: 0,
  });
  const camera = new PerspectiveCamera(65, 16 / 9);
  ctl.clearTransientInput();
  nav.quat.identity();
  nav.pos.setScalar(0);
  nav.vel.set(0, 0, -speed);
  keys.ShiftLeft = speed > 0;
  let roll = 0, shift = 0, rate = 0, lag = 0, backtrack = 0, last = 0, offset = 0;
  for (let frame = -hz*2; frame < hz*3; frame++) {
    const dt = 1/hz;
    const steps = Math.max(1, Math.round(seconds*hz));
    if (frame >= 0 && frame < steps) {
      const dx = alternate ? (frame % 2 ? -pixels : pixels) : pixels / steps;
      ctl.captureSteering(dx, 0, .0034);
    }
    ctl.update(dt);
    const ang = ctl.angularVelocity;
    const slipX = nav.vel.clone().applyQuaternion(nav.quat.clone().invert()).x / Math.max(140, ctl.speed*.55);
    ship.update(dt, nav, 'space', ctl.speed, 0, ctl.boostLevel, {
      yaw: ctl.lookInput.yaw, pitch: ctl.lookInput.pitch, angVelY: ang.y, slipX,
      push: ctl.push, throttle: ctl.throttleInput, strafeCommand: ctl.strafeCommand, liftCommand: ctl.liftCommand,
    });
    camera.position.setScalar(0);
    camera.quaternion.copy(nav.quat);
    view.applyChaseCamera(camera, nav, { dt, angVel: ang, boost: ctl.boostLevel,
      throttle: ctl.throttleInput, strafe: ctl.strafeCommand });
    if (frame < 0) continue;
    const relative = new Euler().setFromQuaternion(camera.quaternion.clone().invert().multiply(ship.group.quaternion),'YXZ');
    const screen = ship.group.position.clone().sub(camera.position).applyQuaternion(camera.quaternion.clone().invert());
    const heading = -new Euler().setFromQuaternion(camera.quaternion,'YXZ').y;
    backtrack += Math.max(0, (last-heading) * Math.sign(pixels)) * deg;
    last = heading;
    roll = Math.max(roll, Math.abs(relative.z)*deg);
    rate = Math.max(rate, Math.abs(ang.y)*deg);
    shift = Math.max(shift, Math.abs(screen.x/screen.z)*565);
    lag = Math.max(lag, camera.quaternion.angleTo(nav.quat)*deg);
    offset = Math.max(offset, Math.abs(view.chaseStrafeX));
  }
  return { hz, pixels, yaw: last*deg, rate, roll, shift, lag, backtrack, offset };
}
let reference;
for (const hz of [30, 60, 120]) {
  const tiny = replay(hz, 6, 0);
  const turn = replay(hz, 600, .6);
  const left = replay(hz, -600, .6);
  const jitter = replay(hz, 2, .4, 1500, true);
  assert.ok(tiny.yaw > .06 && tiny.yaw < .14, 'fine corrections must reach the helm');
  assert.ok(tiny.roll < .05 && tiny.shift < .5 && tiny.offset === 0, 'trim moved the camera');
  assert.ok(jitter.roll < .05 && jitter.shift < .5 && Math.abs(jitter.yaw) < .02);
  assert.ok(turn.yaw > 17 && turn.yaw < 23 && turn.rate > 28, 'sweep lost steering authority');
  // Forty metres of ship: a sweep lays her over and leaves the lens behind, a nudge does neither.
  assert.ok(turn.roll > 3 && turn.roll < 9 && turn.lag < 3.5 && turn.shift < 45, `roll ${turn.roll}, lag ${turn.lag}, shift ${turn.shift}`);
  assert.ok(turn.backtrack < .01 && Math.abs(turn.yaw + left.yaw) < .001);
  reference ??= turn.yaw;
  assert.ok(Math.abs(turn.yaw - reference) < .05, 'frame-dependent steering');
  console.log(hz, 'Hz | 6px roll', tiny.roll.toFixed(3), 'deg | 600px yaw', turn.yaw.toFixed(2), 'deg');
}

// A hard turn in air is flown laid over, and the nose stays on the horizon it was sent along.
ctl.clearTransientInput();
nav.quat.identity();
nav.vel.set(0, 0, -300);
ctl.surfaceUp.set(0, 1, 0);
ctl.horizonAssist = ctl.atmosphereFactor = 1;
let bank = 0, drop = 0;
for (let i = 0; i < 150; i++) {
  ctl.steerInput.x = 1;
  ctl.updateAttitude(1/60);
  const seen = new Euler().setFromQuaternion(nav.quat, 'YXZ');
  bank = Math.max(bank, -seen.z*deg);
  drop = Math.max(drop, Math.abs(seen.x)*deg);
}
assert.ok(bank > 10 && bank < 18 && drop < .5, `banks ${bank}, nose off by ${drop}`);
for (let i = 0; i < 300; i++) ctl.updateAttitude(1/60);
assert.ok(Math.abs(new Euler().setFromQuaternion(nav.quat, 'YXZ').z) < .002, 'comes level again');
nav.vel.setScalar(0);

// Rolling in air remains under pilot authority. Once released, level
// gradually without snapping when the projected horizon is undefined.
ctl.clearTransientInput();
nav.quat.identity();
ctl.surfaceUp.set(0, 1, 0);
ctl.horizonAssist = ctl.atmosphereFactor = 1;
keys.KeyQ = true;
for (let i = 0; i < 60; i++) ctl.updateAttitude(1/60);
assert.ok(nav.quat.angleTo(new Quaternion()) > .8);
delete keys.KeyQ;
for (let i = 0; i < 300; i++) ctl.updateAttitude(1/60);
assert.ok(nav.quat.angleTo(new Quaternion()) < .002);
nav.quat.setFromEuler(new Euler(-Math.PI/2+.001, 0, 2));
const vertical = nav.quat.clone();
for (let i = 0; i < 60; i++) ctl.updateAttitude(1/60);
assert.ok(nav.quat.angleTo(vertical) < .00001);
for (const k in keys) delete keys[k];
Object.assign(keys, savedKeys);
