// CPU event-order regression. This deliberately omits compatibility mouse
// button events after canceled pointerdown. It is not a browser/visual gate.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PACE } from '../src/locomotion.js';

class EventSurface {
  listeners = new Map();
  addEventListener(type, callback, options = false) {
    const list = this.listeners.get(type) || [];
    list.push({ callback, capture: options === true || options.capture === true });
    this.listeners.set(type, list);
  }
  removeEventListener(type, callback) {
    this.listeners.set(type, (this.listeners.get(type) || []).filter((item) => item.callback !== callback));
  }
  emit(event, capture) {
    for (const item of this.listeners.get(event.type) || []) {
      if (item.capture === capture) item.callback(event);
    }
  }
  setPointerCapture() {}
  releasePointerCapture() {}
}
const windowSurface = new EventSurface();
const documentSurface = new EventSurface();
const canvas = new EventSurface(), ui = new EventSurface();
globalThis.window = windowSurface;
globalThis.document = documentSurface;
documentSurface.pointerLockElement = null;
documentSurface.querySelector = () => canvas;
canvas.requestPointerLock = () => { documentSurface.pointerLockElement = canvas; };
const dispatch = (type, properties = {}, target = canvas) => {
  const event = { type, target, pointerType: 'mouse', pointerId: 1, button: 2,
    buttons: 2, clientX: 0, clientY: 0, defaultPrevented: false,
    preventDefault() { this.defaultPrevented = true; }, ...properties };
  const path = target === windowSurface ? [windowSurface]
    : target === documentSurface ? [windowSurface, documentSurface]
      : [windowSurface, documentSurface, target];
  for (const item of path) item.emit(event, true);
  for (const item of [...path].reverse()) item.emit(event, false);
  return event;
};
const {
  ShipView,
  pilotAtControls,
  applyOpticalZoomFov,
  cockpitPitchMin,
  FREE_LOOK_CONFIG,
  VIEW_ZOOM_CONFIG,
} = await import('../src/ship-view.js');
const { SpaceControls, keys } = await import('../src/controls.js');
const camera = new THREE.PerspectiveCamera();
camera.domElement = canvas;
const nav = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: new THREE.Quaternion() };
// Match production construction order: flight's target listener exists before
// ShipView's document capture listener. Event phases, not registration order,
// must establish RMB ownership before SpaceControls consumes the event.
const controls = new SpaceControls(canvas, nav);
const view = new ShipView({ def: { rooms: [], blocks: [] } }, camera);
// The control seat and the camera are independent. In particular a recall
// also plays a landing animation, with the player still on foot.
for (const state of ['space', 'warp', 'landing', 'landed', 'takeoff']) {
  assert.ok(pilotAtControls(state, false), state + ' keeps the pilot');
  assert.ok(!pilotAtControls(state, true), 'the aisle owns the one body during a seat transfer');
}
for (const state of ['walk', 'skydive', 'boarding', 'shipwalk', 'hangar']) {
  assert.ok(!pilotAtControls(state, false), state + ' leaves the chair empty');
}
{
  const lens = new THREE.PerspectiveCamera(52, 16 / 9);
  const hull = new THREE.Group();
  hull.position.set(13, -7, 54);
  hull.rotation.set(.4, 1.7, -.83);
  const observer = { camera: lens, ship: { group: hull, mats: { glassCoat: {} } },
    def: { dims: { eyeY: 2.54, eyeZ: -7.42, bulkheadZ: -4.85 } } };
  const reveal = (x, y, z) => {
    lens.position.set(x, y, z).applyQuaternion(hull.quaternion).add(hull.position);
    ShipView.prototype.syncCanopyCoat.call(observer, 1440);
    return observer.canopyReveal;
  };
  assert.equal(reveal(0, 7.9, 41.6), 0, 'the spine blocks the settled chase camera');
  for (const eye of [[0, 7, -40], [12, 4, -19], [-7, 3, -7], [5, 3, -7], [0, 7, -7]]) {
    assert.equal(reveal(...eye), 1, 'clear view of the pilot from ' + eye);
  }
  let last = 1;
  for (let z = -200; z > -620; z -= 2) {
    const now = reveal(0, 3, z);
    assert.ok(now <= last && last - now < .03, 'smooth retreat to the baked cabin');
    last = now;
  }
  assert.equal(last, 0);
  lens.fov = 12;
  lens.updateProjectionMatrix();
  assert.equal(reveal(0, 3, -620), 1, 'optical zoom resolves the flight deck again');
}
controls.canSteer = () => !view.freeLookActive();
controls.onWheel = (e) => view.consumeWheel(e);
view.viewMode = 'cockpit';
// The right button boosts from the seat as it does from outside.
const down = dispatch('pointerdown');
assert.equal(down.defaultPrevented, true, 'real flight handler cancels pointerdown');
assert.equal(documentSurface.pointerLockElement, canvas);
assert.equal(view.freeLookActive(), false, 'RMB does not look about');
controls.update(0.1);
assert.ok(nav.vel.length() > 0, 'cockpit RMB boosts');
dispatch('pointerup', { buttons: 0 });
nav.vel.set(0, 0, 0);
// The middle one looks about, and leaves the ship alone.
const middle = { button: 1, buttons: 4 };
dispatch('pointerdown', middle);
assert.equal(view.freeLookActive(), true, 'MMB needs no compatibility mousedown');
dispatch('mousemove', { movementX: 100, movementY: 80, buttons: 4 }, documentSurface);
assert.equal(view.freeYaw, -0.3);
assert.equal(view.freePitch, -0.24);
assert.deepEqual(controls.steerInput, { x: 0, y: 0 }, 'free-look does not feed hull steering');
controls.update(0.1);
assert.equal(nav.vel.length(), 0, 'free-look does not propel the ship');
assert.equal(nav.quat.angleTo(new THREE.Quaternion()), 0, 'free-look leaves flight attitude untouched');
keys.ShiftLeft = true;
controls.update(0.1);
assert.ok(nav.vel.length() > 0, 'keyboard boost remains available while looking');
keys.ShiftLeft = false;
dispatch('pointerup', { button: 1, buttons: 0 });
assert.equal(view.freeLookActive(), false);

for (const release of ['pointercancel', 'blur', 'pointerlockchange']) {
  documentSurface.pointerLockElement = canvas;
  dispatch('pointerdown', middle);
  if (release === 'pointerlockchange') documentSurface.pointerLockElement = null;
  dispatch(release, {}, release === 'blur' ? windowSurface : documentSurface);
  assert.equal(view.freeLookActive(), false, `${release} releases stale free-look`);
}
documentSurface.pointerLockElement = null;
dispatch('pointerdown', middle, ui);
assert.equal(view.mmb, false, 'an unlocked click on the interface does not claim flight input');
dispatch('pointerdown', { pointerType: 'touch' });
assert.equal(view.mmb, false, 'touch does not masquerade as a mouse');

view.viewMode = 'chase';
nav.vel.set(0, 0, 0);
documentSurface.pointerLockElement = canvas;
dispatch('pointerdown');
assert.equal(view.freeLookActive(), false);
controls.update(0.1);
assert.ok(nav.vel.length() > 0, 'chase RMB still boosts');
dispatch('pointerup', { buttons: 0 });

view.viewMode = 'cockpit';
view.shipwalk = true;
view.seatT = 0.5;
const before = [view.walkYaw, view.walkPitch, view.freeYaw, view.freePitch];
dispatch('pointerdown');
dispatch('mousemove', { movementX: 70, movementY: 40 }, documentSurface);
assert.deepEqual([view.walkYaw, view.walkPitch, view.freeYaw, view.freePitch], before,
  'seat transition does not consume head-look');
view.seatT = 1;
dispatch('mousemove', { movementX: 70, movementY: 40 }, documentSurface);
assert.ok(view.walkYaw < before[0] && view.walkPitch < before[1], 'standing cabin head-look remains active');
assert.equal(view.freeYaw, before[2], 'standing cabin does not change cockpit free-look');
dispatch('pointerup', { buttons: 0 });
// Browsers cancel a pointer without reporting a released mouse button.
// It must not leave the boost latched.
view.shipwalk = false;
view.viewMode = 'cockpit';
documentSurface.pointerLockElement = canvas;
dispatch('pointerdown');
dispatch('pointercancel', { button: -1, buttons: 0 });
assert.equal(controls.boosting, false, 'pointer cancellation clears held boost');
assert.equal(controls.pointers.size, 0, 'document cancellation releases the captured gesture');
dispatch('pointerdown', { pointerType: 'touch', button: 0, buttons: 1 });
assert.equal(controls.pointers.size, 0, 'a finger on the canvas is ignored');
assert.equal(controls.firing, false);
dispatch('pointerup', { pointerType: 'touch', button: 0, buttons: 0 });

// Wheel must never propel the ship; it zooms first-person FOV or third-person chase distance.
view.shipwalk = false;
view.viewMode = 'cockpit';
view.resetZoom({ immediate: true });
nav.vel.set(0, 0, 0);
dispatch('wheel', { deltaY: -200, deltaMode: 0 });
controls.update(0.1);
assert.equal(controls.wheelImpulse, 0, 'wheel never injects flight wheelImpulse');
assert.equal(nav.vel.length(), 0, 'wheel never changes ship velocity');
assert.ok(view.fpZoomTarget > 1.3, `cockpit wheel-up magnifies fpZoomTarget (${view.fpZoomTarget})`);
const zoomedFov = applyOpticalZoomFov(66, 2.0);
assert.ok(Math.abs(Math.tan(THREE.MathUtils.degToRad(zoomedFov * 0.5)) - Math.tan(THREE.MathUtils.degToRad(33)) / 2) < 1e-6,
  'applyOpticalZoomFov preserves exact optical magnification');
// Scrolling down returns cleanly to 1.0x floor without overshooting wider than normal.
for (let i = 0; i < 6; i++) dispatch('wheel', { deltaY: 200, deltaMode: 0 });
assert.equal(view.fpZoomTarget, VIEW_ZOOM_CONFIG.fpMin, 'wheel-down stops cleanly at 1.0x normal view');
// Zoom in, verify look sensitivity scales down in shipwalk, then MMB click resets immediately.
view.shipwalk = true;
view.seatT = 1;
view.fpZoom = 3.0;
const yaw0 = view.walkYaw;
documentSurface.pointerLockElement = canvas;
dispatch('mousemove', { movementX: 100, movementY: 0 }, documentSurface);
const zoomedDelta = Math.abs(view.walkYaw - yaw0);
view.fpZoom = 1.0;
const yaw1 = view.walkYaw;
dispatch('mousemove', { movementX: 100, movementY: 0 }, documentSurface);
const normalDelta = Math.abs(view.walkYaw - yaw1);
assert.ok(Math.abs(zoomedDelta * 3 - normalDelta) < 1e-5, 'shipwalk look sensitivity scales 1:1 with optical zoom');
view.fpZoom = 2.8;
dispatch('pointerdown', { button: 1, buttons: 4 });
dispatch('pointerup', { button: 1, buttons: 0 });
assert.equal(view.fpZoomTarget, 1, 'MMB click resets zoom immediately in shipwalk');
// Cockpit MMB drag does free-look without resetting zoom; MMB tap resets zoom.
view.shipwalk = false;
view.viewMode = 'cockpit';
view.fpZoom = 2.5;
dispatch('pointerdown', { button: 1, buttons: 4 });
dispatch('mousemove', { movementX: 80, movementY: 20 }, documentSurface);
dispatch('pointerup', { button: 1, buttons: 0 });
assert.equal(view.fpZoomTarget, 2.5, 'MMB free-look drag preserves active cockpit zoom');
dispatch('pointerdown', { button: 1, buttons: 4 });
dispatch('pointerup', { button: 1, buttons: 0 });
assert.equal(view.fpZoomTarget, 1, 'MMB click resets cockpit zoom cleanly');
// Chase view wheel adjusts chaseZoom without activating free-look orbit (crosshair stays visible).
view.viewMode = 'chase';
view.clearFreeLook({ resetAngles: true, resetZoom: true });
dispatch('wheel', { deltaY: 240, deltaMode: 0 });
assert.ok(view.chaseZoomTarget > 1.2, 'chase wheel-down increases chase distance');
assert.equal(view.chaseLookActive(), false, 'chase wheel zoom alone does not hide flight crosshair');

// Cockpit free-look yaw & yaw-coupled downward pitch envelope prevents staring into
// the empty headrest or headless collar while keeping full straight-down leg view.
view.shipwalk = false;
view.viewMode = 'cockpit';
view.clearFreeLook({ resetAngles: true, resetZoom: true });
assert.ok(FREE_LOOK_CONFIG.cockpitYawMax <= 1.65, 'cockpit yaw cap prevents turning back into headrest');
assert.equal(cockpitPitchMin(0), FREE_LOOK_CONFIG.cockpitPitchMin, 'forward look keeps full downward pitch');
assert.equal(cockpitPitchMin(FREE_LOOK_CONFIG.cockpitYawMax), FREE_LOOK_CONFIG.cockpitSidePitchMin,
  'sideways yaw tapers downward pitch smoothly');
view.applyFreeLookDelta(0, 1000);
assert.equal(view.freePitch, FREE_LOOK_CONFIG.cockpitPitchMin, 'forward look reaches full seated leg view');
view.applyFreeLookDelta(-2000, 0);
assert.equal(view.freeYaw, FREE_LOOK_CONFIG.cockpitYawMax, 'cockpit yaw stops cleanly at side limit');
assert.equal(view.freePitch, FREE_LOOK_CONFIG.cockpitSidePitchMin,
  'panning sideways while looking down lifts pitch along ergonomic envelope');
view.applyFreeLookDelta(0, -2000);
assert.equal(view.freePitch, FREE_LOOK_CONFIG.cockpitPitchMax, 'sideways upward canopy view remains unrestricted');
// Flight rotational sway cannot push an in-envelope cockpit gaze past the safe bounds.
view.freeYaw = FREE_LOOK_CONFIG.cockpitYawMax;
view.freePitch = FREE_LOOK_CONFIG.cockpitSidePitchMin;
view.angVel.set(-6, -6, 0);
camera.quaternion.identity();
view.applyCockpitLook(camera, 0, 0);
const swayedEuler = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ');
assert.ok(swayedEuler.y <= FREE_LOOK_CONFIG.cockpitYawMax + 1e-4,
  `flight yaw sway stays inside cockpitYawMax (${swayedEuler.y.toFixed(4)})`);
assert.ok(swayedEuler.x >= cockpitPitchMin(swayedEuler.y) - 1e-4,
  `flight pitch sway stays inside cockpitPitchMin (${swayedEuler.x.toFixed(4)})`);
view.angVel.set(0, 0, 0);
view.clearFreeLook({ resetAngles: true, resetZoom: true });

// On a capped 100 ms tick a sprint can travel 56 cm. The final hull-space
// collision check must allow the whole step before handing off to terrain.
view.shipwalk = true;
view.seatT = 1;
view.rampTarget = view.rampT = 1;
view.vol.threshold = 5;
view.rampTipLocal = () => ({ z: 8 });
view.walkYaw = Math.PI;
view.walkPos.set(0, 0, 7.999);
view.walkVelocity.set(0, 0, PACE.run);
keys.KeyW = keys.ShiftLeft = true;
view.walk(.1, true);
assert.ok(Math.abs(view.walkPos.z - (7.999 + PACE.run * .1)) < 1e-6, 'uninterrupted sprint off lip');
keys.KeyW = keys.ShiftLeft = false;

// Walk the full step in either direction, including the fraction beyond the
// lip. A fixed exit position can look smooth at one frame rate and jump at
// another. Measure in the moving hull's frame, not world coordinates.
{
  const { Departure } = await import('../src/station/departure.js');
  const { HALCYON } = await import('../src/halcyon/ship/ships/halcyon.js');
  const { GEAR_GROUND_Y } = await import('../src/ship-landing.js');
  const { rampWalkHalfWidth } = await import('../src/ship-view.js');
  const ship = {
    def: HALCYON, introOffset: new THREE.Vector3(), group: new THREE.Group(),
    setParked(p, q) { this.parkedPosUniv = p.clone(); this.parkedQuat = q.clone(); },
    finishLanding() { this.parkAmt = 1; },
  };
  const port = {
    group: new THREE.Group(), posUniv: new THREE.Vector3(100, 200, 300),
    bay: { stand: -94, sill: -22, spawn: { x: 0, z: -130, yaw: 0, pitch: -.15 },
      walk: { zones: [{ min: [-20, -200], max: [20, 0] }], blocks: [] } },
    gatePose: () => ({ position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }),
  };
  const walker = new ShipView(ship, camera);
  const crew = new Departure(port, ship, walker, nav);
  const tip = walker.rampTipLocal().z;
  const localEye = new THREE.Vector3(), inverse = new THREE.Quaternion();
  for (const [dt, speed, x] of [[1 / 144, PACE.walk, 0], [1 / 60, PACE.run, .64], [.1, PACE.run, rampWalkHalfWidth(HALCYON.dims)]]) {
    keys.ShiftLeft = speed === PACE.run;
    for (const sign of [-1, 1]) {
      keys.KeyW = sign < 0;
      keys.KeyS = sign > 0;
      const start = tip + (sign < 0 ? 1 : -5);
      if (sign < 0) {
        crew.eye.set(-x, 0, crew.stand - start);
        crew.velocity.set(0, 0, speed);
      } else {
        walker.walkPos.set(x, 0, start);
        walker.walkVelocity.set(0, 0, speed);
      }
      const distance = speed * dt;
      for (let i = 1; i <= Math.ceil(6 / distance); i++) {
        port.group.rotation.y += .001;
        crew.attach();
        const boardedViaRamp = !walker.shipwalk && crew.walk(dt, keys);
        walker.tick(dt, { nav, landed: true, boardedViaRamp });
        if (walker.pendingSurfaceExit) {
          crew.leaveShip();
          walker.shipwalk = false;
        }
        localEye.copy(nav.pos).sub(ship.parkedPosUniv).applyQuaternion(inverse.copy(ship.parkedQuat).invert());
        assert.ok(Math.abs(localEye.z - (start + sign * i * distance)) < 1e-8, 'one complete stride per tick');
        assert.ok(Math.abs(localEye.x - x) < 1e-8, 'no sideways correction at the rail');
        assert.ok(Math.abs(walker.walkVelocity.z - sign * speed) < 1e-8, 'speed survives the threshold');
      }
      assert.equal(walker.shipwalk, sign < 0);
    }
  }
  keys.KeyW = keys.KeyS = keys.ShiftLeft = false;
  const eye = z => (z < tip ? walker.rampFloorY(z) : crew.floorAt(0, z))
    + walker.rampEyeLift(0, z, GEAR_GROUND_Y);
  for (const joint of [tip, HALCYON.dims.rampHingeZ]) {
    for (let z = joint - .75; z <= joint + .75; z += .01) {
      const rise = eye(z - .01) - eye(z);
      const next = eye(z) - eye(z + .01);
      assert.ok(rise >= -1e-8 && rise <= .0061 && Math.abs(next - rise) < .0001,
        `continuous eye slope at z=${z}, successive rises ${rise}, ${next}`);
    }
  }
  walker.toggleRamp({ x: 0, z: tip - .1 });
  assert.equal(walker.rampTarget, 1, 'a walker straddling the lip keeps the ramp down');
  walker.enterFromRamp(ship.parkedPosUniv, ship.parkedQuat, { z: tip - 1.6 });
  assert.equal(walker.interactPrompt(true), '', 'no close prompt while standing on the moving floor');
  walker.interact(nav);
  assert.equal(walker.rampTarget, 1, 'operating the door underfoot cannot take away the floor');
  keys.KeyW = true;
  for (let i = 0; i < 100; i++) walker.tick(1 / 60, { nav, landed: true });
  keys.KeyW = false;
  assert.ok(walker.walkPos.z < walker.vol.rampGate[0].z0, 'still free to walk into the hold');
  walker.interact(nav);
  assert.equal(walker.rampTarget, 0, 'the door can close behind the walker');
}

// The pressure door amidships is a thing one cannot walk through: whatever the
// pace and the frame rate, nobody is ever where a leaf is, and it still opens
// early enough that somebody walking is not held up at all.
{
  const { Ship } = await import('../src/effects.js');
  const { HALCYON } = await import('../src/halcyon/ship/ships/halcyon.js');
  const { doorLets } = await import('../src/ship-view.js');
  const Z = 5.4, SIDE = 0.24, THICK = 0.10;
  const cross = (dt, sprint, sign, x) => {
    const leaf = (side) => ({ position: new THREE.Vector3(side * 0.4725, 0, Z), userData: { side, closedX: side * 0.4725, travel: 1.035 } });
    const ship = Object.assign(Object.create(Ship.prototype), {
      def: HALCYON, int: { doors: [leaf(-1), leaf(1)] }, emit() {}, group: new THREE.Group(),
    });
    const walker = new ShipView(ship, camera);
    walker.shipwalk = true; walker.seatT = 1; walker.walkYaw = 0;
    walker.walkPos.set(x, 0, Z - sign * 1.9);
    keys.KeyW = sign < 0; keys.KeyS = sign > 0; keys.ShiftLeft = sprint;
    const pace = sprint ? PACE.run : PACE.walk;
    walker.walkVelocity.set(0, 0, sign * pace);
    let time = 0;
    while (sign * (walker.walkPos.z - Z) < 0.6 && time < 6) {
      ship.updateDoors(dt, walker.walkPos);
      const z0 = walker.walkPos.z;
      walker.walk(dt, false);
      const { x: at, z } = walker.walkPos, met = (z0 - Z) * (z - Z) <= 0 || Math.abs(z - Z) < THICK + SIDE;
      if (met) assert.ok(Math.abs(at) + SIDE <= ship.doorway.clear + 1e-9, `inside a door leaf: x ${at.toFixed(2)}, z ${z.toFixed(2)}, open ${ship.doorway.clear.toFixed(2)}`);
      time += dt;
    }
    return time - 2.5 / pace;
  };
  for (const dt of [1 / 144, 1 / 60, 0.1]) for (const sign of [-1, 1]) for (const x of [0, 0.45]) {
    const walked = cross(dt, false, sign, x), ran = cross(dt, true, sign, x);
    assert.ok(walked < dt + 1e-6, `a walker is not held up (${walked.toFixed(2)} s at ${dt.toFixed(3)})`);
    assert.ok(ran < 0.75, `a sprinter waits a moment at most (${ran.toFixed(2)} s at ${dt.toFixed(3)})`);
  }
  keys.KeyW = keys.KeyS = keys.ShiftLeft = false;
  const shut = { z: Z, clear: -0.115 };
  assert.equal(doorLets(shut, Z - 1, 0, Z + 1), false, 'not through a shut door in one long step');
  assert.equal(doorLets(shut, Z + 0.2, 0, Z + 0.4), true, 'whoever stands in the doorway may leave it');
  assert.equal(doorLets(shut, Z + 0.2, 0, Z - 0.4), false, 'but only the way that is open');
}

// Sloped planetary landing: standing cabin walk aligns camera up to local
// planet gravity regardless of hull roll/pitch or planet rotation, while space
// and hangar (no parkedPlanet) remain hull-aligned.
{
  const planetRot = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.37, -1.12, 0.24, 'YXZ'));
  const padDir = new THREE.Vector3(0.42, 0.78, -0.46).normalize();
  const east = new THREE.Vector3(0, 1, 0).cross(padDir).normalize();
  const north = new THREE.Vector3().crossVectors(padDir, east).normalize();
  const levelLocalQuat = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(east, padDir, north.clone().negate()),
  );
  // Park hull with 12 deg roll + 6 deg pitch relative to local planet horizon.
  const tiltQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.105, 0, 0.21, 'YXZ'));
  const parkedLocalQuat = levelLocalQuat.clone().multiply(tiltQuat).normalize();
  const parkedQuat = planetRot.clone().multiply(parkedLocalQuat).normalize();
  const planetUpWorld = padDir.clone().applyQuaternion(planetRot).normalize();
  const parkedShip = {
    def: {
      dims: {
        seatZ: -7.1, seatY: 1.04, eyeY: 2.54, eyeZ: -7.42,
        stairBaseZ: -3.34, stairTopZ: -4.96, rampHingeZ: 15.15, rampHingeY: -0.06,
        rampTopZ: 18.25, rampTopY: 2.22, rampHalfW: 2.18, rampControlZ: 12.4, holdEndZ: 15.15,
      },
      rooms: [
        { x0: -2.04, x1: 2.04, z0: -9.95, z1: -4.57 },
        { x0: -2.6, x1: 2.6, z0: 5.5, z1: 15.48 },
      ],
      blocks: [],
    },
    group: { position: new THREE.Vector3(), quaternion: parkedQuat.clone() },
    parkedPlanet: { frameOrientation: planetRot, surfaceRadius: () => 599990 },
    parkedLocal: padDir.clone().multiplyScalar(600000),
    parkedLocalQuat,
    parkedPosUniv: new THREE.Vector3(10, 20, 30),
    parkedQuat,
    parkAmt: 1,
    interactables: [{ x: 0, y: 1.6, z: 10, reach: 3, faceZ: 1, act() {} }],
  };
  const slopedCam = new THREE.PerspectiveCamera();
  slopedCam.domElement = canvas;
  const slopedNav = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), quat: parkedQuat.clone() };
  const slopedView = new ShipView(parkedShip, slopedCam);
  assert.equal(slopedView.hasSurfaceGravity(false), false, 'space flight has no surface gravity leveling');
  assert.equal(slopedView.walkLevelQuat(new THREE.Quaternion(), { landed: false }).angleTo(new THREE.Quaternion()), 0,
    'space walkLevelQuat is identity');
  const levelQ = slopedView.walkLevelQuat(new THREE.Quaternion(), { landed: true });
  const leveledUpWorld = new THREE.Vector3(0, 1, 0).applyQuaternion(parkedQuat.clone().multiply(levelQ)).normalize();
  assert.ok(leveledUpWorld.angleTo(planetUpWorld) < 1e-6,
    `walkLevelQuat aligns hull up to planet gravity (${leveledUpWorld.angleTo(planetUpWorld)})`);

  // Stand up from tilted cockpit seat: seat move starts at seated pose, finishes
  // gravity-aligned with zero angular jump across seatT -> 1.
  slopedView.viewMode = 'cockpit';
  slopedCam.position.set(0, 2.54, -7.42).applyQuaternion(parkedQuat);
  slopedCam.quaternion.copy(parkedQuat);
  slopedView.standUp(slopedNav, { landed: true });
  slopedView.tick(0, { nav: slopedNav, landed: true, planet: parkedShip.parkedPlanet });
  assert.ok(slopedNav.quat.angleTo(parkedQuat) < 1e-5, 'stand-up starts seamlessly at seated tilt');
  // Advance until seatT finishes.
  let prevQ = slopedNav.quat.clone();
  for (let i = 0; i < 47; i++) {
    slopedView.tick(0.1, { nav: slopedNav, landed: true, planet: parkedShip.parkedPlanet });
    if (slopedView.seatT >= 1) break;
    prevQ.copy(slopedNav.quat);
  }
  assert.equal(slopedView.seatT, 1, 'stand-up reaches standing state');
  const qAtFinish = slopedNav.quat.clone();
  slopedView.tick(0.016, { nav: slopedNav, landed: true, planet: parkedShip.parkedPlanet });
  assert.ok(qAtFinish.angleTo(slopedNav.quat) < 1e-5,
    `zero angular pop when seat transition hands off to shipwalk (${qAtFinish.angleTo(slopedNav.quat)})`);

  // Looking in any direction inside the tilted landed ship keeps horizon level.
  for (const yaw of [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.35]) {
    slopedView.walkYaw = yaw;
    slopedView.walkPitch = -0.08;
    slopedView.tick(0.016, { nav: slopedNav, landed: true, planet: parkedShip.parkedPlanet });
    const camRight = new THREE.Vector3(1, 0, 0).applyQuaternion(slopedNav.quat);
    assert.ok(Math.abs(camRight.dot(planetUpWorld)) < 1e-5,
      `horizon stays level at yaw=${yaw.toFixed(2)} (right·up=${camRight.dot(planetUpWorld).toExponential(2)})`);
  }

  // Hangar (no parkedPlanet) leaves walkLevelQuat as identity.
  parkedShip.parkedPlanet = null;
  assert.equal(slopedView.walkLevelQuat(new THREE.Quaternion(), { landed: true }).angleTo(new THREE.Quaternion()), 0,
    'hangar without parkedPlanet keeps hull-aligned up');
}

controls.dispose();
assert.equal((windowSurface.listeners.get('pointercancel') || []).length, 0,
  'disposing controls removes global cancellation ownership');
console.log('PASS: canceled pointerdown RMB ownership, UI/touch isolation, release paths, chase/keyboard boost, steering, seat head-look, and wheel optical zoom/reset. CPU event model only; browser evidence remains required.');
