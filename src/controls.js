// Input controllers. SpaceControls: free-look + keyboard/boost flight where
// inertial translation and rate-command attitude (mouse wheel controls view zoom). WalkControls:
// first-person on a sphere — gravity points at the planet core and the
// ground is the planet's own height function, not a mesh raycast.

import * as THREE from 'three';
import { clamp, lerp, smoothstep } from './noise.js';
import { BURN, DRIVE, TURN, brakeStep, burnKick, burnShare, nearLimit, stoppingDistance, stoppingTime, emergencyRate } from './flight-drive.js';
import { FlightCourse, nextFieldSpeed, surfaceApproachLimit } from './flight-guidance.js';
import { movementIntent, stepDistance, PACE, SWIM, crawlSurge } from './locomotion.js';
import {
  TERRAIN_FOLLOW_CONFIG, speedCeilingDrag,
} from './flight-terrain-follow.js';
import { pad, padAxesFresh, padSteerFresh } from './pad-state.js';
import { frozenOver, snowSink } from './snow-depth.js';
import { JETS, SuitJets } from './surface/jets.js';
import { Foothold, HOLD } from './foothold.js';
import { WORLD_FLIGHT } from './world-flight.js';

export const keys = {};
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { keys[e.code] = true; });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  // The right button is what the ship boosts with; whatever else has jets or a boost reads it here.
  window.addEventListener('mousedown', (e) => { if (e.button === 2) keys.MouseRight = true; });
  window.addEventListener('mouseup', (e) => { if (e.button === 2) keys.MouseRight = false; }, true);
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _swellF = new THREE.Vector3(), _swellR = new THREE.Vector3();
const _w = new THREE.Vector3();
const _q = new THREE.Quaternion();
const identityRotation = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);

// A pulse is a discrete fold owned by the flight state, not a second cruise
// tier; its timing lives in transit.js. This is only its reach.
export function pulseBurstDistance(speedScale, altitude = Infinity, hasBody = false) {
  let distance = clamp(Math.max(0, speedScale) * 10, 90, 1.2e6);
  if (hasBody && Number.isFinite(altitude)) {
    // Near terrain the pulse stays useful but short enough for the existing
    // swept clearance probe to catch ridges. Atmosphere itself is not a ban.
    distance = Math.min(distance, Math.max(80, Math.max(0, altitude) * 0.3 + 100));
  }
  return distance;
}

export function flightBoostSpeedLimit(ceiling = Infinity) {
  return Math.min(DRIVE.boostLimit, ceiling * TERRAIN_FOLLOW_CONFIG.capBoostFactor);
}

export function stabilizeHorizon(quat, surfaceUp, amount = 1, maxStep = Math.PI) {
  _f.set(0, 0, -1).applyQuaternion(quat).normalize();
  _u.set(0, 1, 0).applyQuaternion(quat).projectOnPlane(_f);
  _v.copy(surfaceUp).projectOnPlane(_f);
  if (_u.lengthSq() < 1e-8 || _v.lengthSq() < 1e-8) return 0;
  _u.normalize();
  _v.normalize();
  const sin = clamp(_f.dot(_v2.crossVectors(_u, _v)), -1, 1);
  const cos = clamp(_u.dot(_v), -1, 1);
  const error = Math.atan2(sin, cos);
  const correction = clamp(error * clamp(amount, 0, 1), -maxStep, maxStep);
  if (Math.abs(correction) > 1e-7) {
    quat.premultiply(_q.setFromAxisAngle(_f, correction)).normalize();
  }
  return Math.abs(error);
}

const PAD_IDLE = Object.freeze({ throttle: 0, strafe: 0, lift: 0 });
const _padAxes = { throttle: 0, strafe: 0, lift: 0 };

const initialVelocity = new THREE.Vector3();
const localDrive = new THREE.Vector3();
const drift = new THREE.Vector3();
const _lean = new THREE.Vector3(), _start = new THREE.Vector3();

// R/C and A/D are independent velocity servos. A released trim key
// arrests only its own axis. A powered turn also takes out sideslip,
// whereas turning on the float leaves the world velocity untouched.
function vectorAuthority(speed, boost) {
  return Math.max(boost ? DRIVE.boostVectorBrake : DRIVE.vectorBrake, speed * (boost ? 1.8 : 1.2));
}

function trimStep(speed, stick, thrust, authority, dt) {
  const target = stick * DRIVE.trimSpeed;
  const building = stick && speed * stick >= 0 && Math.abs(speed) < Math.abs(target);
  const step = (building ? thrust : authority) * dt;
  if (speed * stick < 0 && Math.abs(speed) < step) {
    return -speed + stick * thrust * (dt - Math.abs(speed) / authority);
  }
  return clamp(target - speed, -step, step);
}

export function applyFlightThrusters(velocity, quat, forward, right, up, dt,
  gravity = 1, navigation = 1, limit = Infinity, trim = 0, boost = forward >= DRIVE.boost) {
  if (!forward && !right && !up && !trim) return velocity;
  // Cap the result so turns remain available at full speed. Switching
  // out of boost alone must not dispose of kinetic energy.
  const speed = velocity.length();
  const cap = Math.max(limit, speed);
  drift.copy(velocity).applyQuaternion(_q.copy(quat).invert());
  const authority = forward ? vectorAuthority(speed, boost) : DRIVE.trimBrake;
  const dx = right || forward || (trim & 1)
    ? trimStep(drift.x, right, DRIVE.lateral, authority, dt * navigation) : 0;
  const dy = up || forward || (trim & 2)
    ? trimStep(drift.y, up, DRIVE.lift, authority, dt * navigation) : 0;
  // Split a reversal at zero. The higher arrest authority must never
  // spill over into ordinary acceleration, even on a long frame.
  let dz = -forward * gravity * dt;
  if (drift.z * forward > 0) {
    const arrest = forward < 0 ? Math.max(45, speed * .65)
      : Math.max(Math.abs(forward), speed * 1.2, boost ? DRIVE.boostCounterBurn : DRIVE.counterBurn);
    const rated = Math.abs(forward);
    const cancelled = Math.min(Math.abs(drift.z), Math.abs(dz) * arrest / rated);
    dz += Math.sign(dz) * cancelled * (1 - rated / arrest);
  }
  // At speed the nose leads the track. Bleed lateral slip over time.
  // cancelling the entire turn every frame makes the hull pivot on a rail.
  const follow = forward > 0 ? smoothstep(150, 500, speed) : 0;
  const response = 1 - Math.exp(-(boost ? 5.2 : 3.6) * navigation * dt);
  const x = right ? dx : lerp(dx, -drift.x * response, follow);
  const y = up ? dy : lerp(dy, -drift.y * response, follow);
  localDrive.set(x, y, 0).clampLength(0, authority * dt * navigation);
  localDrive.z = dz;
  velocity.add(localDrive.applyQuaternion(quat));
  if (velocity.lengthSq() > cap * cap) velocity.setLength(cap);
  return velocity;
}

export const FLIGHT_FEEL_CONFIG = {
  steerLinearBlend: .46,
  stickReturn: 4.1,
  pitchMaxRate: TURN.pitch, yawMaxRate: TURN.yaw, rollMaxRate: TURN.roll,
  pitchAccel: 1.9, yawAccel: 1.65, rollAccel: 2.1,
  bank: .25,                         // rad she is laid over in a full turn in air, see levelled()
  atmoAeroAlign: 2.8,
};

// Rate servo with finite torque. Give the counter-burn slightly more
// authority than spin-up so small corrections settle without hunting.
function servo(rate, target, torque, dt) {
  const arrest = rate * (target - rate) < 0;
  const step = torque * (arrest ? 1.45 : 1) * dt;
  return rate + clamp((target - rate) * (1 - Math.exp(-(arrest ? 10 : 7) * dt)), -step, step);
}

function steerResponseCurve(v) {
  const b = FLIGHT_FEEL_CONFIG.steerLinearBlend;
  // Soft centre, with full authority available on a sustained sweep.
  const x = Math.abs(v);
  return v * (b + (1 - b) * x * (2 - x));
}

/** How far she lies over to the right, as the horizon has it. */
function bankOf(quat, surfaceUp) {
  _f.set(0, 0, -1).applyQuaternion(quat);
  _u.set(0, 1, 0).applyQuaternion(quat);
  _v.copy(surfaceUp).projectOnPlane(_f);
  return _v.lengthSq() < 1e-8 ? 0 : Math.atan2(_f.dot(_v2.crossVectors(_v, _u)), _v.dot(_u));
}

// Fly-by-wire starship steering: mouse input requests a curved, weighted angular
// rate (never snapping the quaternion directly), Q/E command deliberate roll.
// Laid over by `bank` in air, she is pulled round so that the nose still goes
// where the hand sends it, along the horizon and not down to one side of it.
export function applyFlightSteering(quat, rates, steerX, steerY, dt, rollInput = 0, bank = 0) {
  const c = FLIGHT_FEEL_CONFIG;
  const { x, y, z } = rates;
  rates.x = servo(x, -steerResponseCurve(steerY) * c.pitchMaxRate, c.pitchAccel, dt);
  rates.y = servo(y, -steerResponseCurve(steerX) * c.yawMaxRate, c.yawAccel, dt);
  rates.z = servo(z, rollInput * c.rollMaxRate, c.rollAccel, dt);
  const up = (x + rates.x) * dt * .5, yaw = (y + rates.y) * dt * .5, cos = Math.cos(bank), sin = Math.sin(bank);
  _q.setFromEuler(_e.set(up * cos - yaw * sin, up * sin + yaw * cos, (z + rates.z) * dt * .5, 'XYZ'));
  return quat.multiply(_q).normalize();
}

export class SpaceControls {
  get enabled() { return this._enabled && !this.holdingPosition?.(); }
  set enabled(value) { this._enabled = value; }

  constructor(dom, nav) {
    this.dom = dom;
    this.nav = nav;                  // { pos, quat, vel } — pos in universe coords
    this.enabled = true;
    this.speedScale = 1000;          // transit reach only, never manual thrust
    this.altitude = Infinity;
    this.fieldAxis = new THREE.Vector3(0, 0, -1);
    this.course = new FlightCourse();
    this._travelVelocity = new THREE.Vector3();
    this.clearCorridor = () => true;
    this.atmoHeight = 0;
    this.density = 0;
    this.gravityPower = 1;
    this.navigationPower = 1;
    this.atmosphereFactor = 0;
    this.surfaceUp = new THREE.Vector3(0, 1, 0);
    this.horizonAssist = 0;
    // Low-altitude top speed (m/s, unboosted), set per frame by main from the
    // keel clearance; see flight-terrain-follow.js. Infinity = no limit.
    this.speedCeiling = Infinity;
    this.boosting = false;
    this.boostKick = 0;
    this._wasBoosting = false;
    this.firing = false;
    this.firePressed = false;
    this.wheelImpulse = 0;
    this.onVoyageEnd = null;
    this.world = null;               // the world she flies over: { body, R, high, pace }, see world-flight.js
    this.program = null;             // what flies her in the pilot's stead, with these same controls
    this.worldSpeed = WORLD_FLIGHT.most;
    this.resetDrive();
    this.throttleInput = 0;
    this.strafeInput = 0;
    this.rollInput = 0;
    this.levelDelay = 0;
    this.strafeCommand = 0;
    this.liftCommand = 0;
    this.lookInput = { yaw: 0, pitch: 0 };
    this.steerInput = { x: 0, y: 0 };
    this.angularVelocity = new THREE.Vector3();
    // ShipView replaces these after construction. They keep free-look from also
    // steering or mouse-boosting, and route canvas wheel input to view zoom.
    this.canSteer = () => true;
    this.steerScale = () => 1;
    this.onWheel = null;
    this.focus = null;               // planet in view
    this.padBlocked = false;         // a held stick waits for centre after a brake
    pad.flight = this;

    // held pointers, for dragging the view where the pointer is not locked
    this.pointers = new Map();       // pointerId -> {x, y}

    this._onPointerDown = (e) => this.pointerDown(e);
    this._onPointerMove = (e) => this.pointerMove(e);
    this._onPointerUp = (e) => this.pointerUp(e);
    this._onGlobalPointerUp = (e) => {
      if (e.button === 2 || !(e.buttons & 2)) this.boosting = false;
      if (e.button === 0 || !(e.buttons & 1)) this.firing = false;
    };
    this._onPointerCancel = (e) => {
      // Cancellation commonly has button=-1, and may target document after
      // capture is lost. It ends the drag.
      this._onGlobalPointerUp(e);
      this.pointerUp(e);
    };
    this._onBlur = () => {
      this.boosting = false;
      this.firing = false;
      this.clearTransientInput(true);
    };
    this._onWheel = (e) => this.wheel(e);
    this._onLockedMove = (e) => this.lockedMove(e);
    this._onContextMenu = (e) => e.preventDefault();
    dom.addEventListener('pointerdown', this._onPointerDown);
    dom.addEventListener('pointermove', this._onPointerMove);
    dom.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerCancel, true);
    dom.addEventListener('wheel', this._onWheel, { passive: false });
    document.addEventListener('mousemove', this._onLockedMove);
    window.addEventListener('pointerup', this._onGlobalPointerUp, true);
    window.addEventListener('blur', this._onBlur);
    dom.addEventListener('contextmenu', this._onContextMenu);
  }

  pointerDown(e) {
    // A finger on a touch screen neither flies nor fires: keys, mouse and pad do.
    if (!this.enabled || e.pointerType === 'touch') return;
    if (e.button === 1) {
      e.preventDefault();
    }
    if (e.button === 2) {
      e.preventDefault();
      this.boosting = true;
    }
    if (e.button === 0) {
      this.firing = true;
      this.firePressed = true;
    }
    if (!window.NMS_NOLOCK && document.pointerLockElement !== this.dom) {
      this.dom.requestPointerLock();
    }
    try { this.dom.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  }

  pointerMove(e) {
    if (!this.enabled || !this.pointers.has(e.pointerId)) return;
    this.boosting = !!(e.buttons & 2);
    this.firing = !!(e.buttons & 1);
    if (document.pointerLockElement === this.dom) return;
    const prev = this.pointers.get(e.pointerId);
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    prev.x = e.clientX; prev.y = e.clientY;

    // drag-look fallback for nolock mode.
    if (this.canSteer()) this.captureSteering(dx, dy, 0.0036);
  }

  lockedMove(e) {
    if (!this.enabled || document.pointerLockElement !== this.dom) return;
    if (this.canSteer()) this.captureSteering(e.movementX, e.movementY, 0.0034);
  }

  captureSteering(dx, dy, sensitivity) {
    const power = this.navigationPower * (this.steerScale ? this.steerScale() : 1);
    this.steerInput.x = clamp(this.steerInput.x + dx * sensitivity * power, -1, 1);
    this.steerInput.y = clamp(this.steerInput.y + dy * sensitivity * power, -1, 1);
  }

  updateAttitude(dt) {
    const { program } = this, steering = !!program || this.enabled && this.canSteer();
    // A controller rolls with the left stick (analog, + = left).
    const padRoll = steering && padAxesFresh() ? pad.axes.roll : 0;
    const roll = steering && !program ? clamp(Number(!!keys.KeyQ) - Number(!!keys.KeyE) + padRoll, -1, 1) : 0;
    this.rollInput = roll;
    const stick = program ? program.stick : this.steerInput;
    if (!steering) stick.x = stick.y = 0;
    // A controller's right stick is a rate command: its deflection is held
    // as the stick, not accumulated and returned to centre like mouse travel.
    const held = !!program || steering && padSteerFresh();
    if (held && !program) {
      const power = this.navigationPower * (this.steerScale ? this.steerScale() : 1);
      stick.x = clamp(pad.steer.x * power, -1, 1);
      stick.y = clamp(pad.steer.y * power, -1, 1);
    }
    const c = FLIGHT_FEEL_CONFIG;
    // Integrate a decaying stick at the midpoint of short intervals.
    // A six-pixel correction must not get an extra full frame at 30 Hz.
    const steps = Math.max(1, Math.ceil(dt * 120));
    const h = dt / steps;
    const decay = held ? 1 : Math.exp(-c.stickReturn * h);
    const helm = (1 - .72 * this.fieldLoad) * (held ? 1 : Math.sqrt(decay));
    const { quat } = this.nav, wind = this.nav.vel.length();
    for (let i = 0; i < steps; i++) {
      this.levelDelay = roll ? .55 : Math.max(0, this.levelDelay - h);
      let level = this.horizonAssist;
      if (level > 0) {
        // There is no useful horizon in a vertical dive. Fade the
        // reference out before its projection flips across the pole.
        _f.set(0, 0, -1).applyQuaternion(quat);
        level *= 1 - smoothstep(.83, .985, Math.abs(_f.dot(this.surfaceUp)));
        level *= 1 - smoothstep(0, .35, this.levelDelay);
        if (level > 0) {
          // A turn in air is flown laid over, as deep as it is hard and as she is fast.
          const turn = -this.angularVelocity.y / c.yawMaxRate, wing = this.atmosphereFactor * smoothstep(18, 190, wind);
          _f.set(0, 0, -1).applyQuaternion(quat);
          _lean.copy(this.surfaceUp).applyAxisAngle(_f, c.bank * wing * Math.sign(turn) * Math.abs(turn) ** 1.3);
          stabilizeHorizon(quat, _lean, 1 - Math.exp(-h * 2.1 * level), .56 * h * level);
        }
      }
      const bank = level > 0 ? clamp(bankOf(quat, this.surfaceUp), -.4, .4) * level * this.atmosphereFactor : 0;
      applyFlightSteering(quat, this.angularVelocity, stick.x * helm, stick.y * helm, h, roll, bank);
      stick.x *= decay;
      stick.y *= decay;
    }
    // A single, signed body-rate signal feeds the stick, hull and pilot.
    // Neither raw mouse packets nor passive planet rotation enter the pose.
    this.lookInput.yaw = -this.angularVelocity.y / c.yawMaxRate;
    this.lookInput.pitch = -this.angularVelocity.x / c.pitchMaxRate;
  }

  get boostLimit() { return flightBoostSpeedLimit(this.speedCeiling); }

  // The field collapses in parallel with mechanical braking. The sum
  // bounds the stopping corridor even during a steering correction.
  get stopDistance() {
    return stoppingDistance(this.nav.vel.length()) + this.fieldSpeed ** 2 / (2 * this.brakeRate);
  }
  get brakeRate() { return this.braking ? this.exitBrake : emergencyRate(this.fieldSpeed); }
  get stopTime() { return Math.max(stoppingTime(this.nav.vel.length()), this.fieldSpeed / this.brakeRate); }
  get travelVelocity() {
    return this._travelVelocity.copy(this.nav.vel).addScaledVector(this.fieldAxis, this.fieldSpeed);
  }
  get speed() { return this.travelVelocity.length(); }

  resetDrive() {
    this.voyage = null;              // an autopilot flight in progress, see voyage.js
    this.program = null;
    this.push = 0;                   // m/s² along the nose, under power or braking
    this.braking = false;
    this.cruise = false;
    this.charge = 0;
    this.burnTime = 0;                // seconds the drives have burned, and how rested they were when they lit
    this.burnRest = BURN.rest;
    this.burnFresh = 1;
    this.working = 0;                // 0..1 of their rating that the drives give
    this.fieldSpeed = 0;
    this.fieldTime = 0;
    this.exitBrake = DRIVE.fieldBrake;
    this.course.reset();
    this.setSpeed = this.requestedSpeed = this.targetSpeed = DRIVE.cruiseLimit;
    this.fast = false;
    this.fieldLoad = 0;
    this.heat = 0;
    this.vapour = 0;
    this.approach = false;
    this.reentry = false;
    this.boostLevel = 0;
    this.liftInput = 0;
    this.trimAxes = 0;
    this.blockedInputs = 0;
  }

  thrustMask() {
    // Keys a controller stick holds for the state machine are not thrust:
    // the stick's analog value is (padAxes).
    const key = (code) => keys[code] && !pad.stickKeys.has(code);
    return (key('KeyW') ? 1 : 0) | (key('KeyS') ? 2 : 0) | (key('KeyD') ? 4 : 0)
      | (key('KeyA') ? 8 : 0) | (keys.KeyR ? 16 : 0) | (keys.KeyC ? 32 : 0)
      | (keys.ShiftLeft || keys.ShiftRight || this.boosting ? 64 : 0);
  }

  // Everything a hand does at the controls but for the stick, which looks about
  // while the program flies: the thrust keys, a roll, a trigger or the left stick.
  handsOn() {
    const { throttle, strafe, lift, roll } = padAxesFresh() ? pad.axes : PAD_IDLE;
    return this.thrustMask() | (keys.KeyQ || keys.KeyE ? 128 : 0) | (throttle > .3 ? 1 : throttle < -.3 ? 2 : 0)
      | (Math.abs(strafe) > .5 ? 4 : 0) | (Math.abs(lift) > .5 ? 16 : 0) | (Math.abs(roll || 0) > .5 ? 128 : 0);
  }

  /** How fast a pose of hers moves: the hull's own way and the drive's. */
  speedOf(pose) {
    return this._travelVelocity.copy(pose.vel).addScaledVector(this.fieldAxis, this.fieldSpeed).length();
  }

  // Controller translation: trigger throttle (RT ahead, LT brake and
  // reverse), left stick lift and, when chosen, strafe.
  padAxes() {
    if (!this.enabled || this.program || !padAxesFresh()) return PAD_IDLE;
    const { throttle, strafe, lift } = pad.axes;
    if (this.padBlocked) {
      if (Math.max(Math.abs(throttle), Math.abs(strafe), Math.abs(lift)) < .2) this.padBlocked = false;
      return PAD_IDLE;
    }
    _padAxes.throttle = throttle;
    _padAxes.strafe = strafe;
    _padAxes.lift = lift;
    return _padAxes;
  }

  // X takes priority even when pressed one frame before releasing Shift.
  // A fresh input on any thrust axis immediately hands control back.
  toggleBrake() {
    if (this.voyage) return this.voyage.leave();
    this.braking = !this.braking && (this.nav.vel.lengthSq() > 0 || this.fieldSpeed > 0);
    this.exitBrake = emergencyRate(this.fieldSpeed);
    this.trimAxes = 0;
    this.blockedInputs = this.thrustMask();
    this.padBlocked = pad.active && Math.hypot(pad.move.x, pad.move.y) > .2;
    this.cruise = false;
    this.charge = 0;
  }

  toggleCruise() {
    if (this.voyage) return this.voyage.leave();
    if (this.cruise) {
      this.cruise = false;
      this.charge = 0;
      return;
    }
    // Over a world she takes it from the ground up: how high she is says how fast.
    if (!this.world && (this.altitude < DRIVE.takeover || this.fieldSpeed > 0)) return;
    this.cruise = true;
    this.worldSpeed = WORLD_FLIGHT.most;
    this.setSpeed = this.requestedSpeed = this.targetSpeed = DRIVE.cruiseLimit;
    this.course.reset();
    this.braking = false;
    this.blockedInputs = 0;
    this.charge = 0;
  }

  prepareCourse(dt, input, pinch) {
    const { nav, course } = this;
    this.fast = Boolean(input & 64) && !(input & 2);
    const trim = input & 2 ? -1 : input & 1 ? 1 : pinch, { world } = this;
    if (world && this.cruise && trim) {
      // From what she does now, not from what she would do higher up. Slower than the
      // engines give is for the engines.
      this.worldSpeed = clamp((trim < 0 ? Math.min(this.worldSpeed, world.pace) : this.worldSpeed) * Math.exp(trim * dt * 1.15), DRIVE.boostLimit, WORLD_FLIGHT.most);
      if (trim < 0 && this.worldSpeed <= DRIVE.boostLimit) { this.cruise = false; this.charge = 0; }
    }
    if (this.cruise && !this.fast && trim && !world) {
      this.setSpeed = clamp(this.setSpeed * Math.exp(trim * dt * 1.15), DRIVE.boostLimit, DRIVE.deepLimit);
    }
    this.requestedSpeed = this.fast ? DRIVE.deepLimit : world ? this.worldSpeed >= WORLD_FLIGHT.most ? Math.max(this.setSpeed, WORLD_FLIGHT.most) : this.worldSpeed : this.setSpeed;
    if (this.program) this.requestedSpeed = Math.min(DRIVE.deepLimit, this.program.ceiling);
    _f.set(0, 0, -1).applyQuaternion(nav.quat);
    if (!this.fieldSpeed) this.fieldAxis.copy(_f);
    else if (this.cruise) {
      const angle = this.fieldAxis.angleTo(_f);
      const rate = 2.1 / Math.sqrt(Math.max(1, this.fieldSpeed / DRIVE.cruiseLimit));
      _q.setFromUnitVectors(this.fieldAxis, _f);
      _q.slerp(identityRotation, Math.max(Math.exp(-dt * 2.1), 1 - rate * dt / Math.max(angle, 1e-8)));
      this.fieldAxis.applyQuaternion(_q).normalize();
    }
    course.reset();
    course.world = world?.body ?? null;
    course.axis.copy(this.fieldAxis);
    if (this.fieldSpeed && this.speed > 1) course.axis.copy(this.travelVelocity).normalize();
    this.forecast?.(this);
    // Emergency braking is reserved for a late intercept, e.g. after a
    // turn. Normal arrivals are constrained continuously by limitAt().
    const reserve = this.speed * (dt + .12) + 60;
    // (over a world the engines alone are flown low as they are without the drive)
    if (course.wall <= this.stopDistance + reserve && (!world || this.fieldSpeed > 0)) {
      if (!this.braking) this.toggleBrake();
      // A late turn can reveal a nearer intersection than the nominal X
      // corridor. Tighten only the field collapse, never jump the hull.
      const available = course.wall - reserve - stoppingDistance(nav.vel.length());
      this.exitBrake = Math.max(this.exitBrake, this.fieldSpeed ** 2 / (2 * Math.max(1, available)));
    }
  }

  // G bends the path through space without storing that extra speed
  // in the hull. Shutdown leaves the pilot's mechanical velocity intact.
  updateField(dt, nav = this.nav) {
    const prev = this.fieldSpeed;
    if (this.cruise && this.charge >= 1) {
      const closing = -this.fieldAxis.dot(this.surfaceUp);
      const airEdge = this.atmoHeight * 1.12;
      this.reentry = closing > .05 && this.altitude < airEdge && this.density > 0;
      this.approach = closing > .05 && this.altitude < Math.max(airEdge * 1.45, 60000);
      // Reserve a final conventional approach and flare. Crossing the gas
      // boundary changes the signature, never the displacement in one step.
      const room = Math.max(0, this.altitude - DRIVE.takeover);
      const localLimit = this.world ? this.world.pace : !this.forecast || this.altitude < 60000 || this.approach
        ? surfaceApproachLimit(room / Math.max(.65, closing)) : Infinity;
      const steps = Math.max(1, Math.ceil(dt * 60));
      const step = dt / steps;
      let travel = 0;
      for (let i = 0; i < steps; i++) {
        this.fieldTime += step;
        const speed = this.fieldSpeed;
        const cap = this.course.limitAt(travel + (speed + DRIVE.boostLimit) * step, this.requestedSpeed, true);
        this.targetSpeed = Math.min(localLimit, cap);
        this.fieldSpeed = nextFieldSpeed(speed, this.targetSpeed - DRIVE.boostLimit, step, this.fieldTime);
        travel += (speed + this.fieldSpeed) * step * .5;
      }
      nav.pos.addScaledVector(this.fieldAxis, travel);
      // Hand over the remaining glide once air drag cannot strand a
      // coasting ship above the landing zone.
      if (this.world) {
        if (this.altitude < WORLD_FLIGHT.low && closing > .2 && !this.program) { this.cruise = false; this.charge = 0; }
      } else if (this.altitude < DRIVE.takeover && (this.altitude < 5500 || closing < .2
          || (this.thrustMask() & 3) || Math.abs(this.padAxes().throttle) > .3)) {
        this.cruise = false;
        this.charge = 0;
      }
    } else {
      if (this.fieldTime && !this.braking) this.exitBrake = prev / DRIVE.releaseTime;
      this.fieldTime = 0;
      this.reentry = this.approach = false;
      const decel = this.exitBrake;
      this.fieldSpeed = Math.max(0, prev - decel * dt);
      if (prev) {
        const elapsed = this.fieldSpeed ? dt : Math.min(dt, prev / decel);
        nav.pos.addScaledVector(this.fieldAxis, (prev + this.fieldSpeed) * elapsed * .5);
      }
    }
    const air = this.atmosphereFactor * this.density;
    const speed = nav === this.nav ? this.speed : this.speedOf(nav);
    // Over a world it is the way down that burns: climbing out and crossing she keeps
    // to air thin enough for it, and trails no vapour above the weather.
    const down = this.world ? smoothstep(.08, .32, -this.fieldAxis.dot(this.surfaceUp)) : 1;
    const heat = down * smoothstep(this.world ? .15 : .01, this.world ? .8 : .38, air) * smoothstep(1550, 4700, speed);
    this.heat += (heat - this.heat) * (1 - Math.exp(-dt * 2.2));
    this.vapour = smoothstep(.25, .85, air) * smoothstep(350, 1150, speed) * (1 - this.heat)
      * (this.world ? 1 - smoothstep(9000, 24000, this.altitude) : 1);
    this.fieldLoad = smoothstep(0, 9500, this.fieldSpeed);
  }

  // She keeps to the round of the world, and not to a straight line off it: a nose held on
  // the horizon stays there, however far she flies.
  followRound(before) {
    const { world, nav } = this;
    if (!world || !(this.cruise || this.fieldSpeed > 0 || this.program)) return;
    const hold = 1 - smoothstep(WORLD_FLIGHT.leaving, 2 * WORLD_FLIGHT.leaving, world.high / world.R);
    if (hold <= 0) return;
    _v2.subVectors(nav.pos, world.body.posUniv).normalize();
    _q.setFromUnitVectors(before, _v2);
    if (hold < 1) _q.slerp(identityRotation, 1 - hold);
    nav.quat.premultiply(_q).normalize();
    nav.vel.applyQuaternion(_q);
    this.fieldAxis.applyQuaternion(_q).normalize();
  }

  // Close to level, and the stick let go, she settles level: at these speeds a
  // degree too many is a mountain a second.
  settleLevel(dt) {
    const { world, nav, program } = this;
    if (!world || program || !this.cruise || this.fieldSpeed < 200 || world.high > WORLD_FLIGHT.leaving * world.R) return;
    if (Math.abs(this.steerInput.y) > .015 || Math.abs(this.angularVelocity.x) > .05) return;
    _f.set(0, 0, -1).applyQuaternion(nav.quat);
    const off = Math.asin(clamp(_f.dot(this.surfaceUp), -1, 1)), near = 1 - smoothstep(.03, .07, Math.abs(off));
    if (near <= 0) return;
    _r.crossVectors(_f, this.surfaceUp).normalize();
    nav.quat.premultiply(_q.setFromAxisAngle(_r, -off * near * (1 - Math.exp(-dt * .9)))).normalize();
  }

  // The program's turn at the controls. It takes hold of the drive as a hand does.
  heedProgram(dt) {
    const { program, steerInput: hand } = this, ease = Math.exp(-FLIGHT_FEEL_CONFIG.stickReturn * dt);
    hand.x *= ease; hand.y *= ease;
    if (program.gear !== this.cruise && !(program.gear && this.braking)) {
      if (program.gear) this.toggleCruise(); else { this.cruise = false; this.charge = 0; }
    }
    if (program.brake && !this.braking) this.toggleBrake();
    else if (!program.brake && this.braking) this.braking = false;
  }

  releaseToAutopilot() {
    this.clearTransientInput(true);
    this.cruise = this.braking = this.boosting = false;
    this.charge = this.wheelImpulse = 0;
    if (this.fieldTime) this.exitBrake = this.fieldSpeed / DRIVE.releaseTime;
    this.fieldTime = 0;
  }

  startVoyage(voyage) {
    this.cruise = this.braking = false;
    this.program = null;
    this.charge = 0;
    this.trimAxes = 0;
    if (this.fieldTime) this.exitBrake = Math.max(DRIVE.fieldBrake, this.fieldSpeed / 1.2);
    this.fieldTime = 0;
    this.voyage = voyage;
  }

  // The voyage flies the hull; the stick only leans its nose. Speed beyond
  // what the engines can hold belongs to the field, as in high-speed cruise.
  updateVoyage(dt) {
    const { nav, voyage, steerInput: stick } = this;
    this.wheelImpulse = 0;
    this.blockedInputs = this.thrustMask();
    if (!this.enabled || !this.canSteer()) stick.x = stick.y = 0;
    else if (padSteerFresh()) {
      stick.x = clamp(pad.steer.x, -1, 1);
      stick.y = clamp(pad.steer.y, -1, 1);
    }
    voyage.stick.x += (stick.x - voyage.stick.x) * (1 - Math.exp(-dt * 6));
    voyage.stick.y += (stick.y - voyage.stick.y) * (1 - Math.exp(-dt * 6));
    stick.x *= Math.exp(-FLIGHT_FEEL_CONFIG.stickReturn * dt);
    stick.y *= Math.exp(-FLIGHT_FEEL_CONFIG.stickReturn * dt);

    const before = voyage.speed;
    if (!voyage.flying) {
      // Turning onto the course: the engines bend what way the ship has.
      const speed = nav.vel.length();
      if (speed > 0) nav.vel.lerp(_v.copy(voyage.heading).multiplyScalar(speed), 1 - Math.exp(-dt * 1.4)).setLength(speed);
      nav.pos.addScaledVector(nav.vel, dt);
      this.updateField(dt);
    }
    voyage.update(dt, nav, this.angularVelocity);
    if (voyage.flying || (voyage.done && voyage.s > 0)) {
      const hull = Math.min(voyage.speed, DRIVE.boostLimit);
      this.fieldAxis.copy(voyage.axis);
      nav.vel.copy(voyage.axis).multiplyScalar(hull);
      this.fieldSpeed = voyage.done ? 0 : voyage.speed - hull;
    }

    const c = FLIGHT_FEEL_CONFIG, { phase } = voyage;
    this.lookInput.yaw = -this.angularVelocity.y / c.yawMaxRate;
    this.lookInput.pitch = -this.angularVelocity.x / c.pitchMaxRate;
    this.rollInput = this.strafeInput = this.liftInput = this.strafeCommand = this.liftCommand = 0;
    const braking = voyage.closing || phase === 'drop';
    const slowing = braking && voyage.speed < before;
    // The engines lift her clear and kick once at the jump. After that the drive
    // carries her: they only idle, and are out by the time she is caught.
    // On a way over the ground they work on until she is over the top of it.
    const uphill = voyage.plan.hop && voyage.plan.climbs ? .82 * (1 - voyage.rush) : 0;
    this.boostLevel = phase === 'climb' ? .82 : phase === 'run' && !braking ? Math.max(.9 * voyage.surge, uphill) : 0;
    this.throttleInput = this.boostLevel > .02 ? this.boostLevel : slowing && voyage.speed < 2e4 ? -1 : 0;
    this.boostKick = voyage.surge;
    this.push = slowing ? -110 * (1 - Math.exp(-voyage.speed / 60)) : phase === 'climb' ? 70 : 160 * voyage.surge;
    this.boosting = false;
    const air = this.atmosphereFactor * this.density;
    const heat = (voyage.plan.hop || voyage.plan.place ? .62 : .35) * smoothstep(.01, .38, air) * smoothstep(2200, 9000, voyage.speed);
    this.heat += (heat - this.heat) * (1 - Math.exp(-dt * 2.2));
    this.vapour = smoothstep(.25, .85, air) * smoothstep(350, 1150, voyage.speed) * (1 - this.heat);
    this.fieldLoad = 0;
    if (voyage.done) {
      this.voyage = null;
      this._wasBoosting = false;
      this.boostKick = 0;
      this.onVoyageEnd?.(voyage);
    }
  }

  resumeLaunch(throttle, boost, stick) {
    this.throttleInput = throttle;
    this.boostLevel = boost;
    this._wasBoosting = boost > 0;
    this.burnTime = throttle > 0 || boost > 0 ? 1 : 0;
    if (this.canSteer()) this.captureSteering(stick.x, stick.y, .0034);
  }

  clearTransientInput(preserveFlight = false) {
    // Menus and focus loss release the stick, not accumulated field speed.
    if (!preserveFlight) this.resetDrive();
    else {
      this.blockedInputs = 0;
      this.trimAxes = 0;
      this.burnTime = 0;
      this.boostLevel = 0;
      this.liftInput = 0;
    }
    this.throttleInput = this.push = 0;
    this.strafeInput = 0;
    this.rollInput = 0;
    this.levelDelay = 0;
    this.strafeCommand = 0;
    this.liftCommand = 0;
    this.lookInput.yaw = 0;
    this.lookInput.pitch = 0;
    this.steerInput.x = 0;
    this.steerInput.y = 0;
    this.angularVelocity.set(0, 0, 0);
    this.boostKick = 0;
    this._wasBoosting = false;
  }

  pointerUp(e) {
    if (e.button === 2) this.boosting = false;
    if (e.button === 0) this.firing = false;
    this.pointers.delete(e.pointerId);
  }

  wheel(e) {
    e.preventDefault();
    this.onWheel?.(e);
  }

  update(dt) {
    if (this.holdingPosition?.()) return;
    if (this.voyage) return this.updateVoyage(dt);
    const { nav, world, program } = this;
    if (world) _start.subVectors(nav.pos, world.body.posUniv).normalize();
    if (program) this.heedProgram(dt);
    this.updateAttitude(dt);
    this.settleLevel(dt);

    const air = clamp(this.atmosphereFactor, 0, 1);
    const held = program ? program.mask : this.enabled ? this.thrustMask() : 0;
    this.blockedInputs &= program ? 0 : held;
    const input = held & ~this.blockedInputs, eased = program && !this.cruise ? program.push : 1;
    const pinch = this.enabled ? clamp(this.wheelImpulse / Math.max(dt * 240, 1), -1, 1) : 0;
    this.wheelImpulse = 0;
    const { throttle: padThrottle, strafe: padStrafe, lift: padLift } = this.padAxes();
    if (input || pinch || Math.abs(padThrottle) > .15 || Math.abs(padStrafe) > .15 || Math.abs(padLift) > .15) this.braking = false;
    if (!this.enabled && !program) this.cruise = false;
    if (this.cruise || (this.forecast && this.fieldSpeed)) {
      this.prepareCourse(dt, input, clamp(pinch + padThrottle, -1, 1));
    }
    if ((this.cruise || this.fieldSpeed > 0) && !this.braking && !this.clearCorridor(this)) this.cruise = false;
    this.charge = this.cruise ? Math.min(1, this.charge + dt / DRIVE.spoolTime) : 0;
    const throttle = this.cruise ? 0 : input & 2 ? -1 : clamp((input & 1) * eased + pinch + padThrottle, -1, 1);
    const right = clamp(((input >> 2) & 1) - ((input >> 3) & 1) + padStrafe, -1, 1);
    const up = clamp(((input >> 4) & 1) - ((input >> 5) & 1) * eased + padLift, -1, 1);
    this.strafeCommand = right;
    this.liftCommand = up;
    const boosting = !this.braking && ((Boolean(input & 64) && throttle >= 0) || this.charge >= 1);
    const powered = boosting || throttle > 0;
    // Each burn starts anew, and the boost is a burn of its own.
    if (powered && (!this.burnTime || boosting && !this._wasBoosting)) {
      this.burnTime = 0;
      this.burnFresh = Math.min(1, .2 + .8 * this.burnRest / BURN.rest);
    }
    const age = this.burnTime + dt * .5;
    this.burnTime = powered ? Math.min(9, this.burnTime + dt) : 0;
    this.burnRest = boosting ? 0 : Math.min(BURN.rest, this.burnRest + dt);
    this.boostKick = boosting ? burnKick(this.burnTime, this.burnFresh) : this.boostKick * Math.exp(-dt * 8.5);
    if (this.boostKick < 1e-4) this.boostKick = 0;
    this._wasBoosting = boosting;
    // A partly deflected stick holds a partial speed. Easing off never
    // takes speed away in vacuum: the cap only stops further gain.
    const padShare = !boosting && !(input & 1) && padThrottle > 0
      ? lerp(.22, 1, smoothstep(.12, .92, padThrottle)) : 1;
    const limit = boosting ? DRIVE.boostLimit : DRIVE.normalLimit * padShare;
    initialVelocity.copy(nav.vel);
    const speed = nav.vel.length();
    // Aerodynamic forces scale continuously from zero at the air boundary.
    // Air still bends an unpowered flight path toward the nose.
    if (air && speed > 0) {
      _f.set(0, 0, -1).applyQuaternion(nav.quat);
      const axial = nav.vel.dot(_f);
      if (axial > 0 && !this.braking) {
        const bite = 1 - Math.exp(-dt * air * air * FLIGHT_FEEL_CONFIG.atmoAeroAlign);
        nav.vel.lerp(_f.multiplyScalar(speed), bite);
      }
      if (!this.braking) nav.vel.multiplyScalar(Math.exp(-dt * air * air * .125));
    }
    const before = _v.copy(nav.vel);
    _f.set(0, 0, -1).applyQuaternion(nav.quat);
    const room = powered ? nearLimit(Math.max(0, nav.vel.dot(_f)), limit) : 1;
    const dragged = air && !this.braking ? (speed - before.length()) / dt : 0;
    let elapsed = dt;
    const braking = this.braking;
    if (this.braking) {
      const v = nav.vel.length();
      const next = brakeStep(v, dt);
      elapsed = Math.min(dt, stoppingTime(v));
      nav.vel.setLength(next);
      this.braking = next > 0 || this.fieldSpeed > 0;
      if (v > 0) nav.pos.addScaledVector(before,
        (stoppingDistance(v) - stoppingDistance(next)) / v);
    } else {
      const jet = boosting ? DRIVE.boost : DRIVE.main;
      const share = burnShare(age, this.burnFresh, boosting ? BURN.boost : BURN.main) * room;
      // (in the blink before the boost catches the drives still give what they gave)
      const forward = boosting ? Math.max(jet * share, DRIVE.main * .7 * room) * eased
        : throttle * (throttle < 0 ? DRIVE.reverse : jet * share);
      applyFlightThrusters(nav.vel, nav.quat, forward, right, up, dt,
        this.gravityPower, this.navigationPower, throttle < 0 ? 65 : powered ? limit : Infinity,
        this.trimAxes, boosting);
      if (this.trimAxes || right || up) {
        drift.copy(nav.vel).applyQuaternion(_q.copy(nav.quat).invert());
        const trimX = right || ((this.trimAxes & 1) && Math.abs(drift.x) > 1e-6);
        const trimY = up || ((this.trimAxes & 2) && Math.abs(drift.y) > 1e-6);
        this.trimAxes = (trimX ? 1 : 0) | (trimY ? 2 : 0);
        if (!this.trimAxes && nav.vel.lengthSq() < 1e-12) nav.vel.setScalar(0);
      }
    }
    // A held burn remains under load at top speed and on approach.
    localDrive.subVectors(nav.vel, before).applyQuaternion(_q.copy(nav.quat).invert())
      .multiplyScalar(1 / Math.max(elapsed, 1e-6));
    // What whoever sits in her feels: the thrust less what the air takes.
    this.push = -localDrive.z - dragged;
    this.throttleInput = clamp(-localDrive.z / (localDrive.z > 0 ? DRIVE.reverse : DRIVE.main), -1, 1);
    // Course corrections at speed have much more authority than trim.
    // Scale their jets to that authority, never to the low-speed A/D rating.
    const vector = powered ? vectorAuthority(speed, boosting) : 0;
    this.strafeInput = clamp(localDrive.x / (right || !vector ? DRIVE.lateral : vector), -1, 1);
    this.liftInput = clamp(localDrive.y / (up || !vector ? DRIVE.lift : vector), -1, 1);
    const load = (.8 + .2 * clamp((1 - speed / Math.max(1, limit)) * 8, 0, 1)) * (boosting ? eased : 1);
    this.boostLevel = boosting ? load : 0;
    // (carried by the field the drives work on, whatever the hull's own speed)
    this.working = powered ? Math.max(room * eased, smoothstep(0, 1500, this.fieldSpeed) * .6) : 0;
    if (powered) this.throttleInput = boosting ? load : throttle * load;
    else if (throttle < 0) this.throttleInput = throttle;

    // A lower throttle setting never erases vacuum momentum.
    const ceiling = Math.min(this.speedCeiling * (boosting ? TERRAIN_FOLLOW_CONFIG.capBoostFactor : 1), program ? program.ceiling : Infinity);
    if (!braking && nav.vel.lengthSq() > ceiling * ceiling) {
      nav.vel.setLength(speedCeilingDrag(Math.min(nav.vel.length(), Math.max(speed, ceiling)), ceiling, dt));
    }
    if (!braking) nav.pos.addScaledVector(initialVelocity, dt * .5).addScaledVector(nav.vel, dt * .5);
    this.updateField(dt);
    if (world) this.followRound(_start);
  }

  dispose() {
    this.dom.removeEventListener('pointerdown', this._onPointerDown);
    this.dom.removeEventListener('pointermove', this._onPointerMove);
    this.dom.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerCancel, true);
    this.dom.removeEventListener('wheel', this._onWheel);
    this.dom.removeEventListener('contextmenu', this._onContextMenu);
    document.removeEventListener('mousemove', this._onLockedMove);
    window.removeEventListener('pointerup', this._onGlobalPointerUp, true);
    window.removeEventListener('blur', this._onBlur);
  }
}

// ============================================================================

// Of a stroke: when, and where from the eyes (metres ahead, and to the right).
const CRAWL_BEATS = [[0.02, 0.62, -0.17], [0.52, 0.62, 0.17]];
const SCULL_BEATS = [[0.30, 0.35, 0]];

// The fine water about the eye is drawn at .07 over the sea's own height, where the planet
// tells of .18 as further off (ocean-wgsl.js): how far under the one the other lies (m).
export const waterDropAt = (planet) => (planet?.liquidMat?.userData.seaRing?.ready ? .11 : 0);

export class WalkControls {
  constructor(dom, {
    lookScale = () => 1,
    onLook = null,
    resolveCollision = null,
    onStep = null,
    onJump = null,
    onLand = null,
    onSlide = null,
    onSplash = null,
    onStroke = null,
    onKick = null,
    onDry = null,
  } = {}) {
    this.dom = dom;
    this.lookScale = lookScale;
    this.onLook = onLook;
    this.resolveCollision = resolveCollision;
    this.onStep = onStep;
    this.onJump = onJump;
    this.onLand = onLand;
    this.onSlide = onSlide;
    this.onSplash = onSplash;
    this.onStroke = onStroke;
    this.onKick = onKick;
    this.onDry = onDry;
    // Swimming (locomotion.js SWIM). `swimming` is this frame's support,
    // `swimBlend` its eased weight for the camera, the pace and the body.
    this.swimming = false;
    this.swimBlend = 0;
    this.swimPhase = 0;      // 0..1 through one stroke
    this.swimMove = 0;       // 0 treading water .. 1 stroking
    this.swimAhead = 0;      // 0 sculling any other way .. 1 lying forwards in a crawl
    this.swimSprint = 0;     // 0 an easy crawl .. 1 a quick one
    this.waterDepth = 0;     // live surface above the ground under the feet
    // False only for the underwater dev fixture (NMS.dive): the sea then
    // carries nobody and the walker stands on the seabed, as before.
    this.buoyant = true;
    this.active = false;
    this.planet = null;
    this.posLocal = new THREE.Vector3();   // eye position, planet-local
    this.yaw = 0;
    this.pitch = 0;
    this.vR = 0;                            // radial (vertical) velocity
    this.grounded = false;
    this.eyeHeight = PACE.eye;
    this.sunk = 0;               // metres the boots are down in snow
    this.jets = new SuitJets();  // the second jump, and the climb of a held key
    this.foothold = new Foothold();  // what the steepness of the ground leaves to the legs
    this.onDeck = false;         // stood on something built, or on a rock, and not on the ground itself
    this._jumpKey = false;
    this.overGround = PACE.eye;  // the eye over whatever is below, water too
    this.standEyeHeight = PACE.eye;
    this.headroomLimit = Infinity;
    this.crouching = false;
    this.sliding = false;
    this.stance = 'stand';
    this.slideT = 0;
    this.slideDir = new THREE.Vector3();
    this._wasCrouchKey = false;
    this._stepPhase = 0;
    this.strideScale = 1;     // shorter down a slope, as the body steps it
    this._rollTilt = 0;
    this.landDip = 0;
    this._landHold = 0;
    this._nod = 0;
    this._nodVel = 0;
    this.runOut = 0;
    this.hSpeed = new THREE.Vector3();
    this.running = false;
    this.moveInput = { x: 0, y: 0 };   // last walk input: x strafe, y forward
    this.quat = new THREE.Quaternion();
    this.previousPosLocal = new THREE.Vector3();

    this._drag = null;
    this._onMove = (e) => {
      if (!this.active) return;
      let mx = 0, my = 0;
      if (document.pointerLockElement) { mx = e.movementX; my = e.movementY; }
      else if (this._drag && this._drag.id === e.pointerId) {
        mx = e.clientX - this._drag.x; my = e.clientY - this._drag.y;
        this._drag.x = e.clientX; this._drag.y = e.clientY;
      } else return;
      this.look(mx, my);
    };
    this._onDown = (e) => {
      if (this.active && !document.pointerLockElement && !this._drag) {
        try { dom.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
        this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
      }
    };
    this._onUp = (e) => { if (this._drag && this._drag.id === e.pointerId) this._drag = null; };
    dom.addEventListener('pointermove', this._onMove);
    dom.addEventListener('pointerdown', this._onDown);
    dom.addEventListener('pointerup', this._onUp);
    dom.addEventListener('pointercancel', this._onUp);
  }

  /** The head turned by so many pixels of the mouse. */
  look(mx, my) {
    const scale = this.lookScale();
    this.yaw += mx * 0.0024 * scale;
    this.pitch = clamp(this.pitch - my * 0.0024 * scale, -1.45, 1.45);
    this.onLook?.(mx, my);
  }

  // frame vectors for the point we are standing on
  frame(up, east, north) {
    if (Math.abs(up.y) < 0.93) east.crossVectors(Y_AXIS, up).normalize();
    else east.crossVectors(X_AXIS, up).normalize();
    north.crossVectors(up, east);
  }

  enter(planet, posLocal, viewDir) {
    this.active = true;
    this.planet = planet;
    this.posLocal.copy(posLocal);
    this.vR = 0;
    this.hSpeed.set(0, 0, 0);
    this.eyeHeight = this.standEyeHeight;
    this.headroomLimit = Infinity;
    this.running = false;
    this.crouching = false;
    this.sliding = false;
    this.stance = 'stand';
    this.slideT = 0;
    this._wasCrouchKey = false;
    this._stepPhase = 0;
    this._rollTilt = 0;
    this.landDip = 0;
    this._landHold = 0;
    this._nod = 0;
    this._nodVel = 0;
    this.runOut = 0;
    this.foothold.reset(); this.onDeck = false; this.jets.reset(); this._jumpKey = true;   // (whatever is held was pressed for something else)
    this.resetSwim();
    _u.copy(posLocal).normalize();
    this.frame(_u, _r, _f);                       // east in _r, north in _f
    _v.copy(viewDir).projectOnPlane(_u).normalize();
    if (_v.lengthSq() < 0.1) _v.copy(_f);
    this.yaw = Math.atan2(_v.dot(_r), _v.dot(_f));
    this.pitch = clamp(Math.asin(clamp(viewDir.dot(_u), -1, 1)), -1.5, 1.5);
    this.updateQuat();
  }

  exit() {
    if (this.sliding) this.onSlide?.('stop');
    this.active = false;
    this.planet = null;
    this.crouching = false;
    this.sliding = false;
    this.stance = 'stand';
    this.slideT = 0;
    this._rollTilt = 0;
    this.landDip = 0;
    this._landHold = 0;
    this._nod = 0;
    this._nodVel = 0;
    this.runOut = 0;
    this.eyeHeight = this.standEyeHeight;
    this.headroomLimit = Infinity;
    this.resetSwim();
  }

  resetSwim() {
    this.buoyant = true;
    this.swimming = false;
    this._swimSurfaceR = NaN;
    this.swimSwell = 0;
    this.swimBlend = 0;
    this.swimPhase = 0;
    this.swimMove = 0;
    this.swimSprint = 0;
    this.waterDepth = 0;
  }

  // Live surface of a sea the walker can be in (water, toxic), or null.
  sampleWater(planet, localPosition) {
    if (!planet?.hasLiquid || (planet.liquid !== 'water' && planet.liquid !== 'toxic')) return null;
    const sample = planet.sampleWaterSurface?.(localPosition, planet.weatherHours, { normal: false });
    if (!sample?.wet || !Number.isFinite(sample.surfaceRadius)) return null;
    const drop = waterDropAt(planet);
    sample.surfaceRadius -= drop;
    sample.clearance += drop;
    return sample;
  }

  // Aboard a floating ship the foot of the ramp lies in the water, and the swell can come over
  // whoever stands there. The eye is held over it as a swimmer's is. Changes `localPosition`.
  keepOverWater(planet, localPosition) {
    const water = this.sampleWater(planet, localPosition), r = localPosition.length();
    if (water && r < water.surfaceRadius + SWIM.minEye) localPosition.setLength(water.surfaceRadius + SWIM.minEye);
    return localPosition;
  }

  // How deep a river or a lake is at a place. Its surface is the ground the
  // planet tells of; the bed a walker stands on lies this far under it.
  inlandDepth(planet, dir) {
    if (!this.buoyant || !planet?.landform || !planet.groundAt || !planet.hasLiquid) return 0;
    if (planet.liquid !== 'water' && planet.liquid !== 'toxic') return 0;
    const ground = planet.groundAt(dir, planet.fullMaxFreq);
    // (one that is frozen over is walked on)
    return ground.rel < 0 && ground.h > planet.seaLevel && !frozenOver(planet, dir, ground.h) ? -ground.rel : 0;
  }

  // Eye radius for a person put down at `dir`: standing on the ground, or
  // afloat where the water is deeper than they are tall.
  eyeRadiusAt(planet, dir) {
    const surface = planet.surfaceRadius(dir);
    const water = this.sampleWater(planet, dir);
    const deep = water ? 0 : this.inlandDepth(planet, _u.copy(dir).normalize());
    const stand = surface - deep + this.standEyeHeight;
    return water ? Math.max(stand, water.surfaceRadius + SWIM.eye)
      : deep > 0 ? Math.max(stand, surface + SWIM.eye) : stand;
  }

  // A parachute or long-fall touchdown: knees take the load, the head nods
  // forward, and the carried speed bleeds off over a few running steps.
  absorbLanding(impact01 = 0.5) {
    const k = clamp(impact01, 0, 1);
    this.landDip = 0.2 + 0.5 * k;
    this._landHold = 0.1 + 0.08 * k;
    this._nodVel -= 1.1 + 2.2 * k;
    this.runOut = 0.55 + 0.45 * k;
    this._stepPhase = 0.25;
  }

  updateQuat() {
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _r, _f);
    // view direction from yaw/pitch in the local frame
    const pitch = clamp(this.pitch + this._nod, -1.5, 1.5);
    _v.copy(_f).multiplyScalar(Math.cos(this.yaw)).addScaledVector(_r, Math.sin(this.yaw));
    _v2.copy(_v).multiplyScalar(Math.cos(pitch)).addScaledVector(_u, Math.sin(pitch)); // viewDir
    _r.crossVectors(_v2, _u);
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
    _r.normalize();
    _f.crossVectors(_r, _v2);                     // camera-up
    if (Math.abs(this._rollTilt) > 1e-4) {
      const c = Math.cos(this._rollTilt), s = Math.sin(this._rollTilt);
      const rx = _r.x, ry = _r.y, rz = _r.z;
      _r.set(rx * c + _f.x * s, ry * c + _f.y * s, rz * c + _f.z * s).normalize();
      _f.crossVectors(_r, _v2).normalize();
    }
    _m.makeBasis(_r, _f, _v.copy(_v2).negate());
    this.quat.setFromRotationMatrix(_m);
    return _v2; // viewDir (in _v2)
  }

  update(dt) {
    if (!this.active || !this.planet) return;
    const p = this.planet;
    const wasGrounded = this.grounded;
    this.previousPosLocal.copy(this.posLocal);
    _u.copy(this.posLocal).normalize();
    this.frame(_u, _r, _f);

    const fwd = _v.copy(_f).multiplyScalar(Math.cos(this.yaw)).addScaledVector(_r, Math.sin(this.yaw));
    const right = _v2.crossVectors(fwd, _u).normalize();

    const swimK = this.swimBlend;
    const land = (dir) => p.R + p.height(dir, p.fullMaxFreq);
    this.foothold.read(dt, this.posLocal, fwd, right, land, !this.onDeck && !this.swimming && swimK < 0.5 && this.overGround - this.eyeHeight < 0.6);
    // Nobody ducks under: afloat, the crouch key does nothing.
    const crouchHeld = Boolean(keys.KeyC || keys.ControlLeft) && swimK < 0.5;
    const { forward: fIn, side: rIn, scale, run } = movementIntent(keys, crouchHeld);
    const crouchPressed = crouchHeld && !this._wasCrouchKey;
    this._wasCrouchKey = crouchHeld;

    // Sprint-slide: pressing crouch while sprinting on ground
    // launches a low momentum slide that settles into crouch.
    if (crouchPressed && this.grounded && !this.sliding && this.running && this.hSpeed.length() > PACE.run * 0.6) {
      this.sliding = true;
      this.slideT = 0.62;
      this.slideDir.copy(this.hSpeed);
      if (this.slideDir.lengthSq() < 1) this.slideDir.copy(fwd);
      this.slideDir.projectOnPlane(_u).normalize();
      this.slideSpeed = Math.min(this.hSpeed.length(), PACE.run);
      this.onSlide?.('start');
    }
    if (this.sliding) {
      this.slideT -= dt;
      if (!this.grounded || this.slideT <= 0 || (!crouchHeld && this.slideT < 0.35)) {
        this.sliding = false;
        this.onSlide?.('stop');
      }
    }

    const wasLow = this.crouching || this.eyeHeight < this.standEyeHeight - 0.12;
    const forcedCrouch = wasLow && this.headroomLimit < this.standEyeHeight - 0.05;
    this.crouching = this.sliding || crouchHeld || forcedCrouch;
    this.stance = this.sliding ? 'slide' : this.crouching ? 'crouch' : 'stand';
    // Wading, a crouch or a landing dip stops with the chin at the water.
    const rawTargetEye = Math.max(
      (this.sliding ? 0.86 : this.crouching ? 1.08 : this.standEyeHeight) - this.landDip,
      Math.min(this.standEyeHeight, this.waterDepth + SWIM.minEye + 0.05));
    const targetEye = Math.max(0.8, wasLow ? Math.min(rawTargetEye, this.headroomLimit) : rawTargetEye);
    const prevEye = this.eyeHeight;
    this.eyeHeight += (targetEye - this.eyeHeight) * (1 - Math.exp(-dt * 14));
    if (wasLow && this.eyeHeight > this.headroomLimit) this.eyeHeight = Math.max(0.8, this.headroomLimit);
    if (this._landHold > 0) this._landHold -= dt;
    else if (this.landDip > 0) this.landDip = this.landDip < 0.004 ? 0 : this.landDip * Math.exp(-dt * 3.4);
    if (this._nod !== 0 || this._nodVel !== 0) {
      const nodStep = Math.min(dt, 0.04);
      this._nodVel += (-70 * this._nod - 11.7 * this._nodVel) * nodStep;
      this._nod += this._nodVel * nodStep;
      if (Math.abs(this._nod) < 1e-4 && Math.abs(this._nodVel) < 1e-3) this._nod = this._nodVel = 0;
    }
    if (this.runOut > 0) this.runOut = Math.max(0, this.runOut - dt);
    // Stroke clock. Treading water keeps it turning slowly; a front crawl
    // rolls the shoulders, and the head with them.
    const inputMag = Math.min(1, Math.hypot(fIn, rIn));
    const stroking = inputMag > 0.05;
    // Out of treading water the first thing is a pull.
    if (stroking && this.swimMove < 0.04) this.swimPhase = 0.30;
    this.swimMove += ((stroking ? 1 : 0) - this.swimMove) * (1 - Math.exp(-dt * 5));
    this.swimAhead += ((stroking && fIn > 0.3 ? 1 : 0) - this.swimAhead) * (1 - Math.exp(-dt * (stroking ? 4 : 0.6)));
    this.swimSprint += ((run && stroking && fIn > 0 ? 1 : 0) - this.swimSprint) * (1 - Math.exp(-dt * 3.5));
    if (swimK > 0.01) {
      const rate = lerp(SWIM.treadRate, lerp(SWIM.scullRate, lerp(SWIM.strokeRate, SWIM.sprintRate, this.swimSprint), this.swimAhead), this.swimMove);
      const before = this.swimPhase;
      this.swimPhase = (before + dt * rate) % 1;
      // What the water is struck by, as the body is drawn (explorer/swim.js):
      // each hand going in, or both of them sculling.
      if (this.swimMove > 0.5) for (const [at, ahead, side] of this.swimAhead > 0.5 ? CRAWL_BEATS : SCULL_BEATS) {
        const now = this.swimPhase;
        if (now < before ? before < at || now >= at : before < at && now >= at) {
          this.onStroke?.({ sprint: this.swimSprint, speed: this.hSpeed.length(), posLocal: this.posLocal, ahead, side });
        }
      }
    } else {
      this.swimPhase = 0;
    }
    const crawlRoll = swimK * this.swimMove * this.swimAhead * lerp(0.030, 0.045, this.swimSprint) * Math.sin(this.swimPhase * Math.PI * 2);
    const targetRoll = this.sliding ? -0.055 : crawlRoll;
    this._rollTilt += (targetRoll - this._rollTilt) * (1 - Math.exp(-dt * 12));

    this.running = run && !this.sliding && (fIn !== 0 || rIn !== 0);
    this.moveInput.x = rIn;
    this.moveInput.y = fIn;

    if (this.sliding) {
      const slideSpd = lerp(PACE.crouch, this.slideSpeed, Math.max(0, this.slideT / 0.62));
      _f.copy(this.slideDir).multiplyScalar(slideSpd);
      this.hSpeed.lerp(this.foothold.bend(_f, p.gravity), 1 - Math.exp(-dt * 8));
    } else {
      _f.set(0, 0, 0).addScaledVector(fwd, fIn).addScaledVector(right, rIn);
      _f.multiplyScalar(scale);
      // Water drags at the legs from the knee up; chest deep, a run is a wade.
      const wade = smoothstep(0.35, 1.3, this.waterDepth) * (1 - swimK);
      if (wade > 0) _f.multiplyScalar(1 - 0.56 * wade);
      if (this.sunk > 0.03) _f.multiplyScalar(1 - 1.9 * (this.sunk - 0.03));   // (deep snow takes a quarter of it)
      if (swimK > 0) {
        // Afloat the pace is the stroke's, in surges, and slower any way but ahead.
        const ahead = inputMag > 0.05 ? Math.max(0, fIn) / Math.hypot(fIn, rIn) : 0;
        const surge = lerp(1, lerp(crawlSurge(this.swimPhase), 1, this.swimSprint), this.swimAhead);
        const pace = lerp(SWIM.speed, SWIM.sprint, this.swimSprint) * surge * (0.60 + 0.40 * ahead);
        _w.set(0, 0, 0).addScaledVector(fwd, fIn).addScaledVector(right, rIn);
        if (_w.lengthSq() > 1) _w.normalize();
        _f.lerp(_w.multiplyScalar(pace), swimK);
      }
      // smooth accelerate / decelerate; a touchdown run-out keeps momentum
      let response = lerp(lerp(PACE.response, 1.6, clamp(this.runOut / 0.8, 0, 1)),
        SWIM.response, Math.max(swimK, wade * 0.6));
      // Up on the jets the legs have no say: what speed there is, is kept, and the jets lean it over.
      if (this.jets.flown && !this.grounded && swimK < 0.5) {
        const burn = Math.min(1, this.jets.power), carried = Math.max(scale, Math.min(this.hSpeed.length(), JETS.dash));
        if (inputMag > 0.05) { _f.setLength(lerp(carried, run ? JETS.dash : JETS.ahead, burn) * inputMag); response = lerp(0.9, 1.9, burn); }
        else { _f.set(0, 0, 0); response = 0.25; }
      }
      this.hSpeed.lerp(this.foothold.bend(_f, p.gravity), 1 - Math.exp(-dt * response));
    }
    // What speed they had carries nobody up a face.
    const { steep, up: uphill } = this.foothold, into = this.hSpeed.dot(uphill);
    if (steep > HOLD.eases && into > 0) this.hSpeed.addScaledVector(uphill, -into * smoothstep(HOLD.eases, HOLD.ends, steep) * (1 - Math.exp(-dt * 30)));
    this.posLocal.addScaledVector(this.hSpeed, dt);
    if (!this.swimming && swimK < 0.5) this.foothold.stops(this.previousPosLocal, this.posLocal, this.hSpeed, dt, this.previousPosLocal.length() - prevEye, fwd, right, (dir) => land(dir) - this.inlandDepth(p, dir));

    // vertical: gravity toward the core, ground = the height function
    let r = this.posLocal.length();
    _u.copy(this.posLocal).multiplyScalar(1 / r);
    r += this.eyeHeight - prevEye;
    const preLandingVr = this.vR;
    const inland = this.inlandDepth(p, _u);
    const topR = p.R + p.height(_u, p.fullMaxFreq);
    this.sunk += ((inland > 0 ? 0 : snowSink(p, _u, topR - p.R)) - this.sunk) * (1 - Math.exp(-dt * 7)); if (this.sunk < 1e-4) this.sunk = 0;
    const groundR = topR - inland - this.sunk + this.eyeHeight;
    this.foothold.top = topR - inland;
    // Water deeper than the walker is tall carries them: the eye line rides
    // the live surface, bobbing with the stroke, and gravity is the water's
    // to answer. Shallower than that they stand on the bottom and wade.
    const water = this.buoyant ? this.sampleWater(p, this.posLocal) : null;
    const surfaceR = water ? water.surfaceRadius : inland > 0 ? topR : -Infinity;
    this.waterDepth = surfaceR > 0 ? Math.max(0, surfaceR - (groundR - this.eyeHeight)) : 0;
    const cycle = this.swimPhase * Math.PI * 2;
    const strokeBob = lerp(0.024 * Math.sin(cycle),
      lerp(0.030 * Math.sin(cycle * 2), lerp(0.024, 0.016, this.swimSprint) * Math.sin(cycle * 2), this.swimAhead), this.swimMove);
    const floatR = surfaceR + SWIM.eye + strokeBob * swimK;
    const wasSwimming = this.swimming;
    const jumpKey = !!keys.Space, { kicks, dry } = this.jets;
    const lift = this.jets.step({ dt, pressed: jumpKey && !this._jumpKey, held: jumpKey, free: (!this.grounded || this.foothold.slips) && !this.swimming, afloat: this.swimming, climb: this.vR, height: r - groundR, pull: p.gravity });
    this._jumpKey = jumpKey;
    if (this.jets.kicks !== kicks) { this._nodVel -= 0.28; this.onKick?.(this.swimming); }
    if (this.jets.dry && !dry) this.onDry?.();
    // Judged standing, so ducking in the shallows is never a way to float.
    const standR = groundR - this.eyeHeight + this.standEyeHeight;
    const leaves = this.jets.lit < 0.5 && (this.vR > 0 || lift > 0);   // (a kick takes a swimmer out of the water)
    if (!leaves && surfaceR > 0 && floatR > standR + 0.02 && r - floatR < SWIM.capture) {
      const step = Math.min(dt, 0.05);
      if (!wasSwimming && this.vR < -2.2) this.onSplash?.(Math.min(1, -this.vR / 9));
      // A floating body goes up and down with the swell under it; the spring
      // only settles the head to its line after a drop or a stroke. (One who is
      // still being lifted off a slipway goes up with it too: held to a deck that
      // heaves with the ship, the eye was left behind down at the water.)
      if ((wasSwimming || r < floatR) && Number.isFinite(this._swimSurfaceR)) {
        r += clamp(surfaceR - this._swimSurfaceR, -0.5, 0.5);
      }
      this._swimSurfaceR = surfaceR;
      // Whoever lies on the water lies along the swell.
      this.frame(_u, _swellR, _swellF);
      _swellF.multiplyScalar(Math.cos(this.yaw)).addScaledVector(_swellR, Math.sin(this.yaw));
      const behind = this.sampleWater(p, _swellR.copy(this.posLocal).addScaledVector(_swellF, -1.7));
      const swell = behind ? clamp(Math.atan2(surfaceR - behind.surfaceRadius, 1.7), -.45, .45) : 0;
      this.swimSwell += (swell - this.swimSwell) * (1 - Math.exp(-6 * step));
      this.vR += (-SWIM.spring * (r - floatR) - SWIM.damping * this.vR) * step;
      r += this.vR * step;
      const floor = Math.max(surfaceR + SWIM.minEye, groundR);
      if (r < floor) { r = floor; this.vR = Math.max(0, this.vR); }
      if (this.sliding) {
        this.sliding = false;
        this.onSlide?.('stop');
      }
      this.swimming = true;
      this.grounded = false;
    } else {
      this.swimming = false;
      this._swimSurfaceR = NaN;
      this.vR += lift - p.gravity * dt;
      if (this.grounded && keys.Space && !this.foothold.slips) {
        if (this.sliding) {
          this.sliding = false;
          this.onSlide?.('stop');
        }
        this.vR = Math.sqrt(2 * p.gravity * 1.4);
        this.grounded = false;
        this.onJump?.();
      }
      r += this.vR * dt;
      const snapTol = wasGrounded && this.vR <= 0 ? this.foothold.reach(this.hSpeed.length(), dt) : 0;
      if (r <= groundR + snapTol) { r = groundR; this.vR = 0; this.grounded = true; }
      else if (r > groundR + 0.01) this.grounded = false;
    }
    this.posLocal.copy(_u).multiplyScalar(r);
    this.overGround = r - Math.max(groundR - this.eyeHeight, surfaceR);

    // Optional authored props share the same planet-local frame as terrain.
    // The resolver may push the capsule out of a volume, cap headroom under an
    // overhang, or replace the terrain floor with a walkable top face.
    this.headroomLimit = Infinity;
    this.resolveCollision?.(this, this.previousPosLocal);
    this.onDeck = this.grounded && this.posLocal.length() > groundR + 0.05;
    // A deck or a rock under the feet ends the swim (the slipway of a
    // floating ship, a boulder in the shallows).
    if (this.grounded) this.swimming = false;
    if (surfaceR > 0) {
      const resolvedR = this.posLocal.length();
      if (this.grounded && resolvedR - this.eyeHeight + this.standEyeHeight < surfaceR + SWIM.minEye) {
        // The deck they were put on lies deeper than they are tall
        this.posLocal.setLength(surfaceR + SWIM.minEye);
        this.grounded = false; this.swimming = true;
      } else if (this.grounded) {
        // On a deck or a slipway the depth that matters is over the feet.
        this.waterDepth = Math.max(0, surfaceR - (resolvedR - this.eyeHeight));
      } else if (resolvedR < surfaceR + SWIM.minEye - 1e-3) {
        // A hull overhead would press the swimmer under. The surface is as low
        // as they go, so the hull is a wall: back to where the head was clear.
        const clearR = Math.max(this.previousPosLocal.length(), surfaceR + SWIM.minEye);
        this.posLocal.copy(this.previousPosLocal).setLength(clearR);
        this.hSpeed.multiplyScalar(0.15);
        this.vR = Math.max(0, this.vR);
      }
    }
    this.swimBlend += ((this.swimming ? 1 : 0) - this.swimBlend) * (1 - Math.exp(-dt * 6));
    if (this.swimBlend < 1e-3 && !this.swimming) this.swimBlend = 0;

    if (!wasGrounded && this.grounded && preLandingVr < -1.8) {
      this.onLand?.(Math.min(1, -preLandingVr / 14));
      pad.haptic?.('land', Math.min(1, -preLandingVr / 14));
      if (this.jets.flown && this.hSpeed.length() > PACE.run) this.runOut = Math.max(this.runOut, 0.8);
      this._stepPhase = 0.25;
    } else if (this.grounded && !this.sliding) {
      const horizSpeed = this.hSpeed.length();
      if (horizSpeed > 0.55) {
        const stride = stepDistance(this.running, this.crouching) * this.strideScale;
        this._stepPhase += (horizSpeed * dt) / stride;
        if (this._stepPhase >= 1) {
          this._stepPhase -= Math.floor(this._stepPhase);
          this.onStep?.({
            running: this.running,
            crouching: this.crouching,
            speed: horizSpeed,
            posLocal: this.posLocal,
          });
        }
      } else {
        this._stepPhase = Math.min(this._stepPhase, 0.65);
      }
    }

    this.updateQuat();
  }

  dispose() {
    this.dom.removeEventListener('pointermove', this._onMove);
    this.dom.removeEventListener('pointerdown', this._onDown);
    this.dom.removeEventListener('pointerup', this._onUp);
    this.dom.removeEventListener('pointercancel', this._onUp);
  }
}
