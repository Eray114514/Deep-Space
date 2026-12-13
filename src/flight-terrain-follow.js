// Low-level terrain following for atmospheric flight: a cushion under the hull,
// not a wall. The ship reads the ground ahead along its track (farther the
// faster it goes), and before a bank or ridge arrives it lifts the flight path
// smoothly and raises the nose a little; once the rise has passed the nose is
// handed back to the attitude the pilot had. Only the minimum needed to keep
// the keel above the ground is ever applied: climbing, hovering and the
// scripted landing are untouched, and the swept 3 m camera clamp in main.js
// stays as the last line of defence that ordinary flight should never reach.
//
// The same keel clearance feeds a low-altitude speed ceiling. Near the ground
// the plants (ferns, flowers, grass, seen from 40 to 120 m) only stream in fast
// enough below roughly 60 to 80 m/s, so close to the ground the air thickens
// and the top speed comes down; by about 100 m above the ground it is gone.

import * as THREE from 'three';
import { clamp, smoothstep } from './noise.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from './halcyon/ship/ships/halcyon.js';

export const TERRAIN_FOLLOW_CONFIG = {
  // --- cushion ---------------------------------------------------------
  // Keel clearance the cushion holds: base + per (m/s) of ground speed.
  // 1.8 m + 0.035 s → 2.9 m at 30 m/s, 4.3 m at 70 m/s, 4.6 m at 80 m/s.
  keelClearanceBase: 1.8,
  keelClearancePerSpeed: 0.035,
  // Look-ahead along the ground track: seconds of travel, never shorter than
  // the minimum distance past the bow.
  lookAheadTime: 1.7,
  lookAheadMin: 70,
  lookAheadSamples: 10,
  // A rise needed sooner than this is treated as needed at this time, so a
  // sample at the bow does not ask for an infinite climb rate.
  minLeadTime: 0.35,
  // Settling onto the cushion from above: the descent toward the held height
  // is bounded by a braking curve (this deceleration) and an exponential
  // settle (this time constant), whichever is gentler.
  settleDecel: 16,
  settleTime: 0.55,
  // Recovering when already below the held height.
  recoverTime: 0.4,
  // Vertical-speed command: response rate (1/s) and acceleration limits.
  liftResponse: 9,
  liftAccel: 26,
  liftAccelUrgent: 70,
  liftRelease: 22,
  // A rise steeper than this climb ratio cannot be taken at speed: the ship
  // eases off along its track instead of meeting it.
  maxClimbRatio: 1.1,
  brakeDecel: 30,
  // Active below this keel clearance (or speed × activeTime, if larger).
  activeBelow: 420,
  activeTime: 3,
  // Engagement (pitch assist, crosshair approach relief) fades in between.
  engageFull: 45,
  engageNone: 170,

  // --- pitch assist ----------------------------------------------------
  // The nose is raised toward the needed climb angle, never pushed down
  // below the pilot's own attitude. Rate-limited and smoothed so the camera
  // only ever sees a gentle nod.
  pitchAllowance: 0.1,         // the nose may sit this far (rad) below the climb path
  pitchMaxAssist: 0.55,        // rad (~31°) of nose-up the assist may hold
  pitchGain: 3.2,              // 1/s
  pitchMaxRate: 0.42,          // rad/s
  pitchRateSmoothing: 7,       // 1/s
  playerOverride: 1.2,         // pilot pitch input pays back assist at this ratio
  pitchReturnRoom: 2.5,        // m of keel room above the held height before the nose is handed back
  noseRateSmoothing: 12,       // 1/s, filter on the measured nose pitch rate

  // --- low-altitude speed ceiling -------------------------------------
  // At or below capFloorAltitude the ceiling is capFloorSpeed; above it grows
  // as (h / capFloorAltitude)^capExponent and fades to no limit by
  // capReleaseAltitude (keel clearance, metres).
  //   15 m → 70 m/s · 30 m → 126 · 50 m → 195 · 70 m → 260 · ≥100 m → none
  capFloorAltitude: 15,
  capFloorSpeed: 70,
  capExponent: 0.85,
  capReleaseStart: 70,
  capReleaseAltitude: 100,
  // Boost keeps a little surge near the ground (~80 m/s), still inside what
  // the plant streaming can follow.
  capBoostFactor: 1.14,
  // Above the ceiling the air drags the excess off at this rate (1/s), never
  // harder than capMaxDecel, so diving into the band is not a brake slam.
  capDecay: 1.4,
  capMaxDecel: 42,
};

const C = TERRAIN_FOLLOW_CONFIG;

// Keel clearance → top speed. Infinity means no limit.
export function lowAltitudeSpeedCeiling(keelClearance, boosting = false) {
  if (!Number.isFinite(keelClearance) || keelClearance >= C.capReleaseAltitude) return Infinity;
  const h = Math.max(keelClearance, C.capFloorAltitude);
  const curve = C.capFloorSpeed * Math.pow(h / C.capFloorAltitude, C.capExponent);
  const release = smoothstep(C.capReleaseStart, C.capReleaseAltitude, keelClearance);
  const cap = release >= 0.999 ? Infinity : curve / (1 - release);
  return boosting ? cap * C.capBoostFactor : cap;
}

// Thrust stops at the ceiling (the boost governor does the same); speed
// carried in from above loses its excess at a bounded rate.
export function speedCeilingDrag(speed, ceiling, dt) {
  if (!Number.isFinite(ceiling) || speed <= ceiling) return speed;
  const decel = Math.min((speed - ceiling) * C.capDecay, C.capMaxDecel);
  return Math.max(ceiling, speed - decel * dt);
}

// Hull keel points in the navigation (camera) frame. Mirror the neutral flight
// formation in effects.js and the fixed cockpit eye relative to the hull.
const KEEL_Y = -2.26;
const HULL_KEEL_Z = [-18, 0, 18];
const CHASE_HULL = new THREE.Vector3(0, -CHASE_MOUNT_Y, -CHASE_MOUNT_Z);
const COCKPIT_HULL = new THREE.Vector3(0, -2.54, 7.42);

const _pos = new THREE.Vector3();
const _up = new THREE.Vector3();
const _vel = new THREE.Vector3();
const _vh = new THREE.Vector3();
const _hdir = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _pt = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _axis = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _qLocal = new THREE.Quaternion();
const _keelH = [0, 0, 0];
const _keelZ = [0, 0, 0];

export class TerrainFollow {
  constructor() {
    this.liftW = 0;
    this.lifting = false;
    this.pitchDebt = 0;
    this.pitchRate = 0;
    this.lastNose = null;
    this.noseRate = 0;
    this.speedCeiling = Infinity;
    this.stats = {
      active: false, engage: 0, keelClearance: Infinity, floorDeficit: 0,
      wCmd: 0, liftW: 0, pitchDebt: 0, ceiling: Infinity, braking: 0,
    };
  }

  reset() {
    this.liftW = 0;
    this.lifting = false;
    this.pitchDebt = 0;
    this.pitchRate = 0;
    this.lastNose = null;
    this.noseRate = 0;
    this.speedCeiling = Infinity;
    this.stats.active = false;
    this.stats.engage = 0;
    this.stats.keelClearance = Infinity;
    this.stats.ceiling = Infinity;
  }

  // Engagement in [0, 1]: how much the crosshair approach convergence should
  // be relieved this frame. Uses last frame's clearance.
  get engage() { return this.stats.engage; }

  /**
   * planet: the flight reference body (not a gas giant)
   * nav: { pos, quat, vel } in universe space
   * cockpit: first-person hull placement instead of the chase formation
   * playerPitchRate: the controller's current pitch rate (rad/s)
   */
  update(planet, nav, dt, { cockpit = false, playerPitchRate = 0, thrustPose = 0 } = {}) {
    if (!planet || dt <= 0) { this.reset(); return this.stats; }
    planet.worldPositionToLocal(nav.pos, _pos);
    const r = _pos.length();
    if (!(r > 1)) { this.reset(); return this.stats; }
    _up.copy(_pos).multiplyScalar(1 / r);
    planet.worldOffsetToLocal(nav.vel, _vel);
    _qLocal.copy(planet._invFrame).multiply(nav.quat);
    _fwd.set(0, 0, -1).applyQuaternion(_qLocal);

    // How fast the nose is pitching (pilot and assist alike). The hull sits
    // ahead of the camera, so pitching swings the keel up or down by roughly
    // (distance ahead) × (pitch rate); the cushion has to see that coming.
    const noseAngle = Math.asin(clamp(_fwd.dot(_up), -1, 1));
    const rawNoseRate = this.lastNose === null ? 0 : (noseAngle - this.lastNose) / dt;
    this.lastNose = noseAngle;
    this.noseRate += (rawNoseRate - this.noseRate) * (1 - Math.exp(-dt * C.noseRateSmoothing));

    let w = _vel.dot(_up);
    _vh.copy(_vel).addScaledVector(_up, -w);
    const s = _vh.length();
    if (s > 2) _hdir.copy(_vh).multiplyScalar(1 / s);
    else {
      _hdir.copy(_fwd).addScaledVector(_up, -_fwd.dot(_up));
      if (_hdir.lengthSq() < 1e-6) _hdir.set(0, 0, 0);
      else _hdir.normalize();
    }

    // Keel points now: exact clearance under each, plus their along-track
    // offset and drop below the camera for the look-ahead constraints.
    const hull = cockpit ? COCKPIT_HULL : CHASE_HULL;
    // The chase formation moves forward under thrust (effects.js).
    // Account for the full bow in a vertical dive, including that offset.
    const hullZ = hull.z - (cockpit ? 0 : 4.2 * thrustPose);
    const clearance = C.keelClearanceBase + C.keelClearancePerSpeed * s;
    let keelClearance = Infinity;
    let frontH = -Infinity;
    let lowZ = 0;
    let nowCmd = -Infinity;
    let floorDeficit = -Infinity;
    for (let k = 0; k < HULL_KEEL_Z.length; k++) {
      _pt.set(hull.x, hull.y + KEEL_Y, hullZ + HULL_KEEL_Z[k]).applyQuaternion(_qLocal);
      const z = _pt.dot(_up);
      const h = _pt.dot(_hdir);
      _keelH[k] = h;
      _keelZ[k] = z;
      frontH = Math.max(frontH, h);
      lowZ = Math.min(lowZ, z);
      _pt.add(_pos);
      _dir.copy(_pt).normalize();
      const ground = planet.surfaceRadius(_dir);
      const keelR = r + z;
      keelClearance = Math.min(keelClearance, keelR - ground);
      const deficit = ground + clearance - keelR;
      floorDeficit = Math.max(floorDeficit, deficit);
      // settling curve when above the floor, recovery when below; the keel
      // point moves vertically at w + noseRate·h, so ask nav for the rest
      const need = deficit > 0
        ? deficit / C.recoverTime
        : -Math.min(Math.sqrt(2 * C.settleDecel * -deficit), -deficit / C.settleTime);
      nowCmd = Math.max(nowCmd, need - this.noseRate * h);
    }

    // A steep boosted dive can outrun the lift servo. Reserve time to
    // flare before the keel enters the cushion. Do not slow level passes
    // or pull-ups. Only remove the inward component of velocity.
    const room = Math.max(0, keelClearance - clearance);
    // Begin braking early enough for a heavy hull. Ease off the
    // deceleration for the last few seconds instead of snapping to zero.
    const sinkLimit = Math.min(Math.sqrt(2 * 235 * room), room * .75);
    if (w < -sinkLimit) {
      _vel.addScaledVector(_up, -sinkLimit - w);
      w = -sinkLimit;
      planet.localOffsetToWorld(_vel, nav.vel);
    }
    const activeBelow = Math.max(C.activeBelow, s * C.activeTime);
    this.stats.keelClearance = keelClearance;
    this.speedCeiling = lowAltitudeSpeedCeiling(keelClearance);
    this.stats.ceiling = this.speedCeiling;
    if (keelClearance > activeBelow) {
      // Clear air: forget any assist without moving the nose.
      this.liftW = w;
      this.lifting = false;
      this.pitchDebt = 0;
      this.pitchRate = 0;
      this.stats.active = false;
      this.stats.engage = 0;
      return this.stats;
    }

    // Look-ahead along the ground track, ahead of the bow.
    let wCmd = nowCmd;
    let needSlope = 0;
    if (_hdir.lengthSq() > 0.5) {
      const L = Math.max(C.lookAheadMin, s * C.lookAheadTime);
      const N = C.lookAheadSamples;
      for (let j = 1; j <= N; j++) {
        const x = L * Math.pow(j / N, 1.4);
        const along = frontH + x;
        _dir.copy(_up).addScaledVector(_hdir, along / r).normalize();
        const ground = planet.surfaceRadius(_dir);
        const deficit = ground + clearance - lowZ - r;
        const t = x / Math.max(s, 1);
        wCmd = Math.max(wCmd, deficit / Math.max(t, C.minLeadTime));
        if (deficit > 0) needSlope = Math.max(needSlope, deficit / Math.max(x, 1));
      }
    }

    // Vertical-speed command, smoothed and acceleration limited. Enforced
    // every frame as a floor on the actual vertical speed, so the losses to
    // aerodynamic alignment in the controller do not need to be re-earned.
    const engage = 1 - smoothstep(C.engageFull, C.engageNone, keelClearance);
    if (!this.lifting) this.liftW = w;
    if (wCmd > w) {
      const urgent = floorDeficit > 0;
      const limit = (urgent ? C.liftAccelUrgent : C.liftAccel) * dt;
      const base = Math.max(this.liftW, w);
      const step = (wCmd - base) * (1 - Math.exp(-dt * C.liftResponse));
      this.liftW = base + Math.min(Math.max(step, 0), limit);
      this.lifting = true;
    } else if (this.lifting) {
      this.liftW -= C.liftRelease * dt;
      if (this.liftW <= w) { this.liftW = w; this.lifting = false; }
    }
    if (this.lifting && this.liftW > w) {
      // Bend the path rather than add energy: trade along-track speed for the
      // climb, keeping at least half of it.
      const speed = _vel.length();
      const wNew = this.liftW;
      let k = 1;
      if (s > 1e-3 && speed > Math.abs(wNew)) {
        k = clamp(Math.sqrt(speed * speed - wNew * wNew) / s, 0.5, 1);
      } else if (s > 1e-3) k = 0.5;
      _vel.copy(_vh).multiplyScalar(k).addScaledVector(_up, wNew);
    }

    // A rise steeper than the ship can climb at this speed: ease off along
    // the track instead of meeting it.
    let braking = 0;
    if (needSlope > C.maxClimbRatio && s > 5) {
      braking = Math.min(C.brakeDecel, (needSlope - C.maxClimbRatio) * s * 1.5);
      const wv = _vel.dot(_up);
      _vh.copy(_vel).addScaledVector(_up, -wv);
      const sh = _vh.length();
      if (sh > 1e-3) _vh.multiplyScalar(Math.max(0, sh - braking * dt) / sh);
      _vel.copy(_vh).addScaledVector(_up, wv);
    }
    planet.localOffsetToWorld(_vel, nav.vel);

    // Pitch assist: lift the nose toward the needed climb angle, give it back
    // when the rise has passed. Debt is the nose-up the assist still holds.
    this.pitchDebt = Math.max(0, this.pitchDebt - Math.abs(playerPitchRate) * C.playerOverride * dt);
    const baseAngle = noseAngle - this.pitchDebt;
    let desiredDebt = 0;
    if (wCmd > 0 && engage > 0.01) {
      const climbAngle = Math.atan2(wCmd, Math.max(s, 8));
      desiredDebt = clamp(climbAngle - C.pitchAllowance - baseAngle, 0, C.pitchMaxAssist) * engage;
    }
    if (engage <= 0.01 && this.pitchDebt > 0) {
      this.pitchDebt = 0;
      this.pitchRate = 0;
    } else {
      let wanted = clamp((desiredDebt - this.pitchDebt) * C.pitchGain, -C.pitchMaxRate, C.pitchMaxRate);
      // Handing the nose back swings the hull down: only with room below it.
      if (wanted < 0 && floorDeficit > -C.pitchReturnRoom) wanted = 0;
      this.pitchRate += (wanted - this.pitchRate) * (1 - Math.exp(-dt * C.pitchRateSmoothing));
      let delta = this.pitchRate * dt;
      if (this.pitchDebt + delta < 0) { delta = -this.pitchDebt; this.pitchRate = 0; }
      if (Math.abs(delta) > 1e-7) {
        // Rotate about the horizontal axis across the nose so a banked ship
        // still lifts its nose toward the sky.
        _axis.crossVectors(_fwd, _up);
        if (_axis.lengthSq() > 1e-6) {
          _axis.normalize();
          planet.localOffsetToWorld(_axis, _axis).normalize();
          nav.quat.premultiply(_q.setFromAxisAngle(_axis, delta)).normalize();
          this.pitchDebt += delta;
        }
      }
    }

    const st = this.stats;
    st.active = true;
    st.engage = engage;
    st.floorDeficit = floorDeficit;
    st.wCmd = wCmd;
    st.liftW = this.lifting ? this.liftW : w;
    st.pitchDebt = this.pitchDebt;
    st.braking = braking;
    return st;
  }
}
