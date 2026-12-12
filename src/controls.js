// Input controllers. SpaceControls: free-look + keyboard/boost flight where
// speed scales with altitude (mouse wheel controls view zoom). WalkControls:
// first-person on a sphere — gravity points at the planet core and the
// ground is the planet's own height function, not a mesh raycast.

import * as THREE from 'three';
import { clamp, lerp } from './noise.js';
import { movementIntent, stepDistance, PACE } from './locomotion.js';
import {
  TERRAIN_FOLLOW_CONFIG, speedCeilingDrag,
} from './flight-terrain-follow.js';

export const keys = {};
if (typeof window !== 'undefined') {
  window.addEventListener('keydown', (e) => { keys[e.code] = true; });
  window.addEventListener('keyup', (e) => { keys[e.code] = false; });
  window.addEventListener('blur', () => { for (const k in keys) keys[k] = false; });
}

const _f = new THREE.Vector3();
const _r = new THREE.Vector3();
const _u = new THREE.Vector3();
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _q = new THREE.Quaternion();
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

// The RMB boost governor is also the HUD's full-scale mark. Keep this as one
// pure contract so flight physics and the cockpit pointer cannot drift apart.
// lowAltitudeCeiling is the unboosted terrain-follow ceiling (Infinity aloft).
export function flightBoostSpeedLimit(speedScale, atmosphereFactor = 0, gravityPower = 1,
  lowAltitudeCeiling = Infinity) {
  const atmosphere = clamp(atmosphereFactor, 0, 1);
  const governor = Math.max(0, speedScale)
    * (8.4 + (1 - atmosphere) * 2.62)
    * Math.max(0, gravityPower);
  return Math.min(governor, lowAltitudeCeiling * TERRAIN_FOLLOW_CONFIG.capBoostFactor);
}

// Remove only roll around the current viewing direction. Forward/pitch remain
// untouched, so planetary horizon assist never steals aiming from the player.
export function stabilizeHorizon(quat, surfaceUp, amount = 1) {
  _f.set(0, 0, -1).applyQuaternion(quat).normalize();
  _u.set(0, 1, 0).applyQuaternion(quat).projectOnPlane(_f);
  _v.copy(surfaceUp).projectOnPlane(_f);
  if (_u.lengthSq() < 1e-8 || _v.lengthSq() < 1e-8) return 0;
  _u.normalize();
  _v.normalize();
  const sin = clamp(_f.dot(_v2.crossVectors(_u, _v)), -1, 1);
  const cos = clamp(_u.dot(_v), -1, 1);
  const error = Math.atan2(sin, cos);
  const correction = error * clamp(amount, 0, 1);
  if (Math.abs(correction) > 1e-7) {
    quat.premultiply(_q.setFromAxisAngle(_f, correction)).normalize();
  }
  return Math.abs(error);
}

// Keep an approach on the line the player is actually aiming along. The old
// limiter removed only the inward component of velocity; at an oblique polar
// entry that preserved all sideways momentum and bent a planet-bound path
// into an apparent climb/fly-by. Scaling the whole vector preserves its
// direction, while the heading convergence makes arcade flight follow the
// crosshair whenever that crosshair ray genuinely intersects the planet.
export function guidePlanetApproach(velocity, forward, radialOut,
  centerDistance, targetRadius, maxInwardSpeed, dt = 0) {
  _f.copy(forward).normalize();
  _u.copy(radialOut).normalize();
  const b = centerDistance * _u.dot(_f);
  const discriminant = b * b - centerDistance * centerDistance + targetRadius * targetRadius;
  const intersects = b < 0 && discriminant >= 0;

  if (intersects && dt > 0 && velocity.lengthSq() > 1e-6) {
    const forwardSpeed = velocity.dot(_f);
    if (forwardSpeed > 0) {
      _v.copy(velocity).addScaledVector(_f, -forwardSpeed);
      const proximity = 1 - clamp((centerDistance / Math.max(targetRadius, 1) - 1) / 5, 0, 1);
      const align = 1 - Math.exp(-dt * (1.4 + proximity * 7.2));
      velocity.copy(_f).multiplyScalar(forwardSpeed).addScaledVector(_v, 1 - align);
    }
  }

  const inwardSpeed = -velocity.dot(_u);
  if (inwardSpeed > maxInwardSpeed && maxInwardSpeed > 0) {
    velocity.multiplyScalar(maxInwardSpeed / inwardSpeed);
  }
  return intersects;
}

export function applyFlightThrusters(velocity, quat, throttle, strafe, speedScale, dt,
  gravityPower = 1, navigationPower = 1) {
  if (throttle) {
    _f.set(0, 0, -1).applyQuaternion(quat);
    velocity.addScaledVector(_f, throttle * speedScale * 3.0 * gravityPower * dt);
  }
  if (strafe) {
    _r.set(1, 0, 0).applyQuaternion(quat);
    velocity.addScaledVector(_r, strafe * speedScale * 4.2 * navigationPower * dt);
  }
  return velocity;
}

// Tunable flight feel parameters for HALCYON VII (36 m corvette):
// fine micro-aiming near center, weighted rotational momentum, distinct
// vacuum side-slip vs atmospheric wing bite, and a crisp boost ignition punch.
export const FLIGHT_FEEL_CONFIG = {
  steerLinearBlend: 0.55,
  pitchMaxRate: 1.24,
  yawMaxRate: 0.96,
  rollMaxRate: 1.28,
  pitchDamp: 3.9,
  yawDamp: 3.5,
  rollDamp: 4.6,
  atmoDampBonus: 0.22,
  vacuumBankCoupling: 0.20,
  atmoBankCoupling: 0.54,
  vacuumDrag: 0.64,
  vacuumBoostDrag: 0.22,
  atmoDragExtra: 1.48,
  atmoBoostDragExtra: 0.58,
  vacuumSlipDamp: 0.45,
  atmoAeroAlign: 2.8,
  atmoTurnConservation: 0.84,
  boostKickDuration: 0.42,
  boostKickCooldown: 0.75,
  boostKickAccelBonus: 0.24,
};

function steerResponseCurve(v) {
  const b = FLIGHT_FEEL_CONFIG.steerLinearBlend;
  return v * (b + (1 - b) * Math.abs(v));
}

// Fly-by-wire starship steering: mouse input requests a curved, weighted angular
// rate (never snapping the quaternion directly), Q/E command deliberate roll, and
// yaw couples softly in vacuum or bites into a coordinated bank in atmosphere.
export function applyFlightSteering(quat, angularVelocity, steerX, steerY, dt,
  rollInput = 0, atmosphereFactor = 0) {
  const atmo = clamp(atmosphereFactor, 0, 1);
  const dampScale = 1 + atmo * FLIGHT_FEEL_CONFIG.atmoDampBonus;
  const pitchTarget = -steerResponseCurve(steerY) * FLIGHT_FEEL_CONFIG.pitchMaxRate;
  const yawTarget = -steerResponseCurve(steerX) * FLIGHT_FEEL_CONFIG.yawMaxRate;
  const rollTarget = rollInput * FLIGHT_FEEL_CONFIG.rollMaxRate;
  angularVelocity.x += (pitchTarget - angularVelocity.x) * (1 - Math.exp(-FLIGHT_FEEL_CONFIG.pitchDamp * dampScale * dt));
  angularVelocity.y += (yawTarget - angularVelocity.y) * (1 - Math.exp(-FLIGHT_FEEL_CONFIG.yawDamp * dampScale * dt));
  angularVelocity.z += (rollTarget - angularVelocity.z) * (1 - Math.exp(-FLIGHT_FEEL_CONFIG.rollDamp * dampScale * dt));
  // Vacuum uses subtle RCS roll coupling; atmosphere bites into coordinated bank.
  const bankCoupling = lerp(FLIGHT_FEEL_CONFIG.vacuumBankCoupling, FLIGHT_FEEL_CONFIG.atmoBankCoupling, atmo);
  const bankRate = angularVelocity.y * bankCoupling;
  _q.setFromEuler(_e.set(
    angularVelocity.x * dt,
    angularVelocity.y * dt,
    (angularVelocity.z + bankRate) * dt,
    'XYZ',
  ));
  quat.multiply(_q).normalize();
  return quat;
}

export class SpaceControls {
  get enabled() { return this._enabled && !this.holdingPosition?.(); }
  set enabled(value) { this._enabled = value; }

  constructor(dom, nav, { onClick } = {}) {
    this.dom = dom;
    this.nav = nav;                  // { pos, quat, vel } — pos in universe coords
    this.onClick = onClick;
    this.enabled = true;
    this.speedScale = 1000;          // set per-frame by main from altitude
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
    this._boostKickCooldown = 0;
    this.firing = false;
    this.firePressed = false;
    this.wheelImpulse = 0;
    this.throttleInput = 0;
    this.strafeInput = 0;
    this.rollInput = 0;
    this.lookInput = { yaw: 0, pitch: 0 };
    this.steerInput = { x: 0, y: 0 };
    this.angularVelocity = new THREE.Vector3();
    // ShipView replaces these after construction. They keep free-look from also
    // steering or mouse-boosting, and route canvas wheel input to view zoom.
    this.canSteer = () => true;
    this.canMouseBoost = () => true;
    this.steerScale = () => 1;
    this.onWheel = null;
    this.focus = null;               // planet (for RMB orbit / two-finger orbit)

    // active pointers (multi-touch aware: 1 finger = look, 2 = pinch-fly + orbit)
    this.pointers = new Map();       // pointerId -> {x, y}
    this._drag = null;               // primary pointer gesture (click detection)
    this._pinchDist = 0;

    this._onPointerDown = (e) => this.pointerDown(e);
    this._onPointerMove = (e) => this.pointerMove(e);
    this._onPointerUp = (e) => this.pointerUp(e);
    this._onGlobalPointerUp = (e) => {
      if (e.button === 2 || !(e.buttons & 2)) this.boosting = false;
      if (e.button === 0 || !(e.buttons & 1)) this.firing = false;
    };
    this._onPointerCancel = (e) => {
      // Cancellation commonly has button=-1, and may target document after
      // capture is lost. It ends the gesture without synthesizing a tap.
      this._onGlobalPointerUp(e);
      if (this._drag?.id === e.pointerId) this._drag = null;
      this.pointerUp(e);
    };
    this._onBlur = () => {
      this.boosting = false;
      this.firing = false;
      this.clearTransientInput();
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

  midpointOf(ids) {
    let mx = 0, my = 0;
    for (const p of ids) { mx += p.x; my += p.y; }
    return { x: mx / ids.length, y: my / ids.length };
  }

  pinchDistOf(ids) {
    const [a, b] = ids;
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  pointerDown(e) {
    if (!this.enabled) return;
    if (e.button === 1) {
      e.preventDefault();
    }
    if (e.button === 2) {
      e.preventDefault();
      this.boosting = true;
    }
    if (e.button === 0 && e.pointerType !== 'touch') {
      this.firing = true;
      this.firePressed = true;
    }
    if (!window.NMS_NOLOCK && e.pointerType !== 'touch' && document.pointerLockElement !== this.dom) {
      this.dom.requestPointerLock();
    }
    try { this.dom.setPointerCapture(e.pointerId); } catch { /* synthetic pointers */ }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.pointers.size === 1) {
      this._drag = {
        id: e.pointerId, button: e.button, touch: e.pointerType === 'touch',
        moved: 0,
      };
    } else {
      this._drag = null;             // a second finger means it's not a tap
      if (this.pointers.size === 2) {
        this._pinchDist = this.pinchDistOf([...this.pointers.values()]);
        this._pinchMid = this.midpointOf([...this.pointers.values()]);
      }
    }
  }

  pointerMove(e) {
    if (!this.enabled || !this.pointers.has(e.pointerId)) return;
    if (e.pointerType !== 'touch') {
      this.boosting = !!(e.buttons & 2);
      this.firing = !!(e.buttons & 1);
    }
    if (document.pointerLockElement === this.dom && e.pointerType !== 'touch') return;
    const prev = this.pointers.get(e.pointerId);
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    prev.x = e.clientX; prev.y = e.clientY;

    if (this.pointers.size === 2) {
      // pinch: spread = fly forward, squeeze = fly back (the touch "wheel")
      const pts = [...this.pointers.values()];
      const dist = this.pinchDistOf(pts);
      this.wheelImpulse += (dist - this._pinchDist) * 1.0;
      this._pinchDist = dist;
      // two-finger drag orbits the focused planet
      const mid = this.midpointOf(pts);
      if (this.focus) this.orbit((mid.x - this._pinchMid.x) * 0.7, (mid.y - this._pinchMid.y) * 0.7);
      this._pinchMid = mid;
      return;
    }

    if (this._drag && this._drag.id === e.pointerId) {
      this._drag.moved += Math.abs(dx) + Math.abs(dy);
      // drag-look fallback for nolock mode and touch.
      if (this.canSteer()) this.captureSteering(dx, dy, 0.0036);
    }
  }

  lockedMove(e) {
    if (!this.enabled || document.pointerLockElement !== this.dom) return;
    if (this.canSteer()) this.captureSteering(e.movementX, e.movementY, 0.0034);
  }

  captureSteering(dx, dy, sensitivity) {
    const power = this.navigationPower * (this.steerScale ? this.steerScale() : 1);
    this.steerInput.x = clamp(this.steerInput.x + dx * sensitivity * power, -1, 1);
    this.steerInput.y = clamp(this.steerInput.y + dy * sensitivity * power, -1, 1);
    this.captureLookInput(dx * power, dy * power);
  }

  captureLookInput(dx, dy) {
    // This is a short-lived presentation signal, not another steering system.
    // It lets the visible hull react only to deliberate player motion instead
    // of mistaking horizon assist or planetary rotation for pilot input.
    this.lookInput.yaw = clamp(this.lookInput.yaw + dx * 0.038, -1, 1);
    this.lookInput.pitch = clamp(this.lookInput.pitch + dy * 0.038, -1, 1);
  }

  clearTransientInput() {
    this.throttleInput = 0;
    this.strafeInput = 0;
    this.rollInput = 0;
    this.lookInput.yaw = 0;
    this.lookInput.pitch = 0;
    this.steerInput.x = 0;
    this.steerInput.y = 0;
    this.angularVelocity.set(0, 0, 0);
    this.boostKick = 0;
    this._wasBoosting = false;
  }

  orbit(dx, dy) {
    const center = _v.copy(this.focus.posUniv);
    _v2.copy(this.nav.pos).sub(center);
    _u.set(0, 1, 0).applyQuaternion(this.nav.quat);
    _r.set(1, 0, 0).applyQuaternion(this.nav.quat);
    _v2.applyQuaternion(_q.setFromAxisAngle(_u, -dx * 0.004));
    _v2.applyQuaternion(_q.setFromAxisAngle(_r, -dy * 0.004));
    this.nav.pos.copy(center).add(_v2);
    _m.lookAt(this.nav.pos, center, _u);
    this.nav.quat.setFromRotationMatrix(_m);
  }

  pointerUp(e) {
    if (e.button === 2) this.boosting = false;
    if (e.button === 0) this.firing = false;
    this.pointers.delete(e.pointerId);
    if (this.pointers.size === 2) {
      this._pinchDist = this.pinchDistOf([...this.pointers.values()]);
      this._pinchMid = this.midpointOf([...this.pointers.values()]);
    }
    if (!this._drag || this._drag.id !== e.pointerId) return;
    // press-and-release without movement IS a click, however long it took —
    // time-based windows get inflated by slow frames and eat valid taps
    const thresh = this._drag.touch ? 14 : 7;        // fingers wobble more than mice
    const wasClick = this._drag.moved < thresh;
    const wasTouch = this._drag.touch;
    const btn = this._drag.button;
    this._drag = null;
    // Desktop LMB belongs exclusively to weapons. Keeping the old target-click
    // side effect here could switch to fly-to before a quick shot reached the
    // next simulation frame. Touch taps still mark/select planets.
    if (wasClick && btn === 0 && wasTouch && this.onClick) {
      this.onClick(e.clientX, e.clientY);
    }
  }

  wheel(e) {
    e.preventDefault();
    this.onWheel?.(e);
  }

  update(dt) {
    if (this.holdingPosition?.()) return;
    const nav = this.nav;
    const lookDecay = Math.exp(-dt * 7.5);
    this.lookInput.yaw *= lookDecay;
    this.lookInput.pitch *= lookDecay;
    if (this.horizonAssist > 0) {
      const response = 1 - Math.exp(-dt * (0.8 + this.horizonAssist * 5.2));
      stabilizeHorizon(nav.quat, this.surfaceUp, response * this.horizonAssist);
    }
    const steering = this.enabled && this.canSteer();
    const rollKey = steering ? ((keys.KeyQ ? 1 : 0) - (keys.KeyE ? 1 : 0)) : 0;
    this.rollInput = rollKey;
    // Crisp IFCS stick self-centring always runs (including during free-look)
    // so releasing free-look never resumes a stale stick deflection.
    const centre = Math.exp(-3.8 * dt);
    if (steering) {
      applyFlightSteering(nav.quat, this.angularVelocity,
        this.steerInput.x, this.steerInput.y, dt, rollKey, this.atmosphereFactor);
      this.steerInput.x *= centre;
      this.steerInput.y *= centre;
    } else {
      this.steerInput.x *= centre;
      this.steerInput.y *= centre;
      this.angularVelocity.multiplyScalar(Math.exp(-dt * 5));
    }
    const boosting = this.enabled
      && ((this.boosting && this.canMouseBoost()) || keys.ShiftLeft || keys.ShiftRight);
    this._boostKickCooldown = Math.max(0, this._boostKickCooldown - dt);
    if (boosting && !this._wasBoosting && this._boostKickCooldown <= 0) {
      this.boostKick = 1;
      this._boostKickCooldown = FLIGHT_FEEL_CONFIG.boostKickCooldown;
    } else if (!boosting) {
      this.boostKick *= Math.exp(-dt * 8.5);
    } else {
      this.boostKick = Math.max(0, this.boostKick - dt / FLIGHT_FEEL_CONFIG.boostKickDuration);
    }
    if (this.boostKick < 1e-4) this.boostKick = 0;
    this._wasBoosting = boosting;

    const atmo = clamp(this.atmosphereFactor, 0, 1);
    const drag = boosting
      ? (FLIGHT_FEEL_CONFIG.vacuumBoostDrag + atmo * FLIGHT_FEEL_CONFIG.atmoBoostDragExtra)
      : (FLIGHT_FEEL_CONFIG.vacuumDrag + atmo * FLIGHT_FEEL_CONFIG.atmoDragExtra);
    nav.vel.multiplyScalar(Math.exp(-dt * drag));

    // Vacuum vs atmosphere flight dynamics:
    // - In atmosphere, aerodynamic lift redirects transverse slip onto the nose
    //   heading while conserving most speed, so atmospheric turns carve cleanly.
    // - In vacuum, coupled-IFCS gently damps side-slip when not actively strafing,
    //   preserving controllable inertial drift through turns.
    const velLenSq = nav.vel.lengthSq();
    if (velLenSq > 1e-4) {
      _f.set(0, 0, -1).applyQuaternion(nav.quat);
      const vFwd = nav.vel.dot(_f);
      _v.copy(nav.vel).addScaledVector(_f, -vFwd);
      if (atmo > 0.02 && vFwd > 0) {
        const speedBefore = Math.sqrt(velLenSq);
        const aeroRate = atmo * FLIGHT_FEEL_CONFIG.atmoAeroAlign * (boosting ? 1.3 : 1);
        const keepSlip = Math.exp(-dt * aeroRate);
        const targetSpeed = lerp(
          speedBefore,
          vFwd,
          (1 - FLIGHT_FEEL_CONFIG.atmoTurnConservation) * (1 - keepSlip),
        );
        nav.vel.copy(_f).multiplyScalar(vFwd).addScaledVector(_v, keepSlip);
        const newLen = nav.vel.length();
        if (newLen > 1e-4 && newLen < targetSpeed) {
          nav.vel.multiplyScalar(targetSpeed / newLen);
        }
      } else if (!this.enabled || (!(keys.KeyD || keys.KeyA))) {
        const slipKeep = Math.exp(-dt * FLIGHT_FEEL_CONFIG.vacuumSlipDamp);
        nav.vel.copy(_f).multiplyScalar(vFwd).addScaledVector(_v, slipKeep);
      }
    }
    // Near the ground the air thickens (see flight-terrain-follow.js): thrust
    // runs into the low-altitude ceiling like the boost governor, and speed
    // carried in from above it is dragged off gradually, never braked.
    const ceiling = Number.isFinite(this.speedCeiling)
      ? this.speedCeiling * (boosting ? TERRAIN_FOLLOW_CONFIG.capBoostFactor : 1)
      : Infinity;
    const speedBeforeThrust = nav.vel.length();
    if (this.enabled && this.wheelImpulse !== 0) {
      _f.set(0, 0, -1).applyQuaternion(nav.quat);
      const wheelGain = 0.012 * (1 - this.atmosphereFactor * 0.55);
      nav.vel.addScaledVector(_f, this.wheelImpulse * wheelGain * this.speedScale * this.gravityPower);
      this.wheelImpulse = 0;
      // Loosen the atmospheric cruise cap a touch: the old 18→5 drop (−72%)
      // felt like hitting a wall. 18→8 keeps space top speed intact while
      // letting dense-air flight breathe.
      const maxV = this.speedScale * (18 - this.atmosphereFactor * 10) * this.gravityPower;
      if (nav.vel.length() > maxV) nav.vel.setLength(maxV);
    } else {
      this.wheelImpulse = 0;
    }
    // Keyboard thrusters complement mouse steering. A/D used to share the
    // same weak acceleration as W/S, so lateral motion was almost invisible
    // against a planet or at orbital speed. Give the lateral jets their own
    // stronger authority and expose the axes to the ship presentation.
    if (this.enabled) {
      const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
      const r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
      this.throttleInput = f;
      this.strafeInput = r;
      applyFlightThrusters(nav.vel, nav.quat, f, r, this.speedScale, dt,
        this.gravityPower, this.navigationPower);
      if (boosting) {
        _f.set(0, 0, -1).applyQuaternion(nav.quat);
        const kickScale = 1 + this.boostKick * FLIGHT_FEEL_CONFIG.boostKickAccelBonus;
        const boostAcceleration = this.speedScale * (10.0 + (1 - this.atmosphereFactor) * 7.1)
          * this.gravityPower * kickScale;
        nav.vel.addScaledVector(_f, boostAcceleration * dt);
        // Raise the atmospheric floor (6.96 → 8.4) and trim the space bonus
        // (4.06 → 2.62) so vacuum top speed is unchanged at 11.02.
        const boostLimit = flightBoostSpeedLimit(
          this.speedScale,
          this.atmosphereFactor,
          this.gravityPower,
        );
        if (nav.vel.length() > boostLimit) nav.vel.setLength(boostLimit);
      }
    } else {
      this.throttleInput = 0;
      this.strafeInput = 0;
    }
    if (Number.isFinite(ceiling)) {
      const speed = nav.vel.length();
      if (speed > ceiling) {
        // Already over it: thrust adds nothing and the excess bleeds off.
        const limited = speedBeforeThrust <= ceiling
          ? ceiling
          : speedCeilingDrag(Math.min(speed, speedBeforeThrust), ceiling, dt);
        nav.vel.multiplyScalar(limited / speed);
      }
    }
    nav.pos.addScaledVector(nav.vel, dt);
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

export class WalkControls {
  constructor(dom, {
    lookScale = () => 1,
    onLook = null,
    resolveCollision = null,
    onStep = null,
    onJump = null,
    onLand = null,
    onSlide = null,
  } = {}) {
    this.dom = dom;
    this.lookScale = lookScale;
    this.onLook = onLook;
    this.resolveCollision = resolveCollision;
    this.onStep = onStep;
    this.onJump = onJump;
    this.onLand = onLand;
    this.onSlide = onSlide;
    this.active = false;
    this.planet = null;
    this.posLocal = new THREE.Vector3();   // eye position, planet-local
    this.yaw = 0;
    this.pitch = 0;
    this.vR = 0;                            // radial (vertical) velocity
    this.grounded = false;
    this.eyeHeight = PACE.eye;
    this.standEyeHeight = PACE.eye;
    this.headroomLimit = Infinity;
    this.crouching = false;
    this.sliding = false;
    this.stance = 'stand';
    this.slideT = 0;
    this.slideDir = new THREE.Vector3();
    this._wasCrouchKey = false;
    this._stepPhase = 0;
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

    // analog input (virtual joystick): x strafe, y forward, set by the UI
    this.touchMove = { x: 0, y: 0 };
    this.touchJump = false;

    this._drag = null;
    this._onMove = (e) => {
      if (!this.active) return;
      let mx = 0, my = 0;
      if (document.pointerLockElement) { mx = e.movementX; my = e.movementY; }
      else if (this._drag && this._drag.id === e.pointerId) {
        mx = e.clientX - this._drag.x; my = e.clientY - this._drag.y;
        this._drag.x = e.clientX; this._drag.y = e.clientY;
      } else return;
      const scale = this.lookScale();
      this.yaw += mx * 0.0024 * scale;
      this.pitch = clamp(this.pitch - my * 0.0024 * scale, -1.45, 1.45);
      this.onLook?.(mx, my);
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

    const crouchHeld = Boolean(keys.KeyC || keys.ControlLeft);
    const { forward: fIn, side: rIn, scale, run } = movementIntent(keys, this.touchMove, crouchHeld);
    const crouchPressed = crouchHeld && !this._wasCrouchKey;
    this._wasCrouchKey = crouchHeld;

    // Sprint-slide (Golden Hour feel): pressing crouch while sprinting on ground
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
    const rawTargetEye = (this.sliding ? 0.86 : this.crouching ? 1.08 : this.standEyeHeight) - this.landDip;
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
    const targetRoll = this.sliding ? -0.055 : 0;
    this._rollTilt += (targetRoll - this._rollTilt) * (1 - Math.exp(-dt * 12));

    this.running = run && !this.sliding && (fIn !== 0 || rIn !== 0);
    this.moveInput.x = rIn;
    this.moveInput.y = fIn;

    if (this.sliding) {
      const slideSpd = lerp(PACE.crouch, this.slideSpeed, Math.max(0, this.slideT / 0.62));
      _f.copy(this.slideDir).multiplyScalar(slideSpd);
      this.hSpeed.lerp(_f, 1 - Math.exp(-dt * 8));
    } else {
      _f.set(0, 0, 0).addScaledVector(fwd, fIn).addScaledVector(right, rIn);
      _f.multiplyScalar(scale);
      // smooth accelerate / decelerate; a touchdown run-out keeps momentum
      this.hSpeed.lerp(_f, 1 - Math.exp(-dt * lerp(PACE.response, 1.6, clamp(this.runOut / 0.8, 0, 1))));
    }
    this.posLocal.addScaledVector(this.hSpeed, dt);

    // vertical: gravity toward the core, ground = the height function
    let r = this.posLocal.length();
    _u.copy(this.posLocal).multiplyScalar(1 / r);
    r += this.eyeHeight - prevEye;
    const preLandingVr = this.vR;
    this.vR -= p.gravity * dt;
    if (this.grounded && (keys.Space || this.touchJump)) {
      if (this.sliding) {
        this.sliding = false;
        this.onSlide?.('stop');
      }
      this.vR = Math.sqrt(2 * p.gravity * 1.4);
      this.grounded = false;
      this.touchJump = false;   // latched: a quick tap survives slow frames
      this.onJump?.();
    }
    r += this.vR * dt;
    const groundR = p.R + p.height(_u, p.fullMaxFreq) + this.eyeHeight;
    const snapTol = wasGrounded && this.vR <= 0 ? 0.24 : 0;
    if (r <= groundR + snapTol) { r = groundR; this.vR = 0; this.grounded = true; }
    else if (r > groundR + 0.01) this.grounded = false;
    this.posLocal.copy(_u).multiplyScalar(r);

    // Optional authored props share the same planet-local frame as terrain.
    // The resolver may push the capsule out of a volume, cap headroom under an
    // overhang, or replace the terrain floor with a walkable top face.
    this.headroomLimit = Infinity;
    this.resolveCollision?.(this, this.previousPosLocal);

    if (!wasGrounded && this.grounded && preLandingVr < -1.8) {
      this.onLand?.(Math.min(1, -preLandingVr / 14));
      this._stepPhase = 0.25;
    } else if (this.grounded && !this.sliding) {
      const horizSpeed = this.hSpeed.length();
      if (horizSpeed > 0.55) {
        const stride = stepDistance(this.running, this.crouching);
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
