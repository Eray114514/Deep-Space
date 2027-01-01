// Seamless ship landing, tripod terrain-conforming pad solver, atmospheric
// hover + HALO jump entry, out-of-sight cinematic recall fly-in (landed or
// steep-slope Hot Extraction hover), and seated liftoff trajectories.
//
// Coordinates:
//   - Planet-local space: origin at planet center, rotates with frameOrientation.
//   - Ship-local space: y = 0 is cabin deck, -Z = nose, +Z = aft, +Y = dorsal.
//   - Physical landing gear pads (tools/blender/halcyon/isobath.py):
//     a forked nose skid and independent port/starboard main oleos.

import * as THREE from 'three';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from './ship-view.js';
import {
  X, Y, Z, YAW, PITCH, ROLL, LEAN, STRUT, LIFT, DRIVE, STRIDE, STEP,
  flyDescent, flyLiftoff, flyAway, clearGround, calmTrack, noseDownAt, stiffenLegs, paceTrack, sampleTrack, stoppingDistance, landingRun, HARDEST,
} from './landing-dynamics.js';
import { LandingCamera, canopyOf, chooseObserver, handheld, hiddenShare, isWood } from './landing-camera.js';
import { galeAt, laidFlat, takes, wayOver } from './landing-clearing.js';
import { frozenOver } from './snow-depth.js';
import { GEAR_PADS } from './vegetation/ship-hull-shape.js';

const X_AXIS = new THREE.Vector3(1, 0, 0);

export const GEAR_GROUND_Y = -2.26;
export const MAX_LANDING_SLOPE_DEG = 15.5;
const MAX_LANDING_SLOPE_RAD = (MAX_LANDING_SLOPE_DEG * Math.PI) / 180;

// The 3 landing gear footpads in ship-local space, matching the
// ['gear-nose', 'gear-main-stbd', 'gear-main-port'] array order.
export { GEAR_PADS };

// Hull underbody, chine, nose sensor, nacelle and wingtip clearance checkpoints:
// [localX, minSafeLocalY, localZ]. Using real mesh heights (instead of -1.60
// everywhere) prevents elevated wingtips from falsely lifting the landing gear
// off sloped ground while still preventing any part of the hull from clipping.
const HULL_CLEARANCE_POINTS = Object.freeze([
  [0, -0.48, -20.75], [0, -0.92, -20], [0, -1.34, -19.1], [0, -1.66, -17.7], [0, -1.47, -15], [0, -1.06, -12.7], [0, -1.26, -4.2],
  [0, -1.61, -1.42], [0, -1.49, 3.4], [0, -1.33, 12.2], [0, -1.04, 15.15],
  ...[-1, 1].flatMap(s => [
    [s * 1.83, -1.37, -7.42], [s * 4.05, -1.59, -4.75], [s * 5.95, -1.47, 5.83],
    [s * 2.45, -1.49, 7.1], [s * 3.65, -1.47, 8.64], [s * 6.15, -1.22, 9.58],
    [s * 7.0, -.90, 18.1], [s * 11.9, .3, 10.1],
  ]),
]);

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _pNose = new THREE.Vector3();
const _pStbd = new THREE.Vector3();
const _pPort = new THREE.Vector3();
const _mainMid = new THREE.Vector3();
const _planeFwd = new THREE.Vector3();
const _planeRight = new THREE.Vector3();
const _planeUp = new THREE.Vector3();
const _planeBack = new THREE.Vector3();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _m1 = new THREE.Matrix4();

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
function lerp(a, b, t) { return a + (b - a) * t; }

function smoothstep(x, e0, e1) {
  const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

// High up the hull is drawn over the clouds, in its own light. Down in its dust
// it belongs to the landscape, and has taken on the light there beforehand.
function belong(height, out) {
  out.worldShare = Math.max(out.worldShare, smootherstep01((9 - height) / 5.5));
  out.inWorld ||= height < 2.8;
  return out;
}

function smootherstep01(t) {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function tangentBasis(up, e1, e2) {
  if (Math.abs(up.y) < 0.93) e1.set(up.z, 0, -up.x).normalize();
  else e1.set(0, -up.z, up.y).normalize();
  e2.crossVectors(up, e1).normalize();
}

function sampleSurfacePoint(planet, baseCenter, quat, lx, lz, out) {
  _v1.set(lx, 0, lz).applyQuaternion(quat).add(baseCenter);
  const len = _v1.length();
  out.copy(_v1).multiplyScalar(1 / Math.max(len, 1));
  const r = planet.surfaceRadius(out);
  return out.multiplyScalar(r);
}

/**
 * Evaluate whether the 3 physical landing-gear pads can set down cleanly at
 * `candDir` facing `fwdHint`, fitting the exact tripod plane and solving
 * per-leg oleo-strut offsets so zero pads float in mid-air.
 */
export function evaluateTripodPad(planet, candDir, fwdHint, {
  horizonQuat,
  allowSubmerged = false,
  maxSlopeRad = MAX_LANDING_SLOPE_RAD,
  rampExitZ = 19.6,
}) {
  const centerH = planet.height(candDir, planet.fullMaxFreq);
  // An active spill can cross a plateau far above the magma sea. Check
  // the same field used for emission, including all three feet and exit.
  const volcanic = !allowSubmerged && planet.liquid === 'lava';
  if (volcanic && planet.activeMelt(candDir, centerH)) return null;
  if (!allowSubmerged && planet.hasLiquid && centerH < planet.seaLevel + 0.8) {
    return null;
  }

  const fwdH = _v2.copy(fwdHint).addScaledVector(candDir, -fwdHint.dot(candDir));
  if (fwdH.lengthSq() < 1e-5) tangentBasis(candDir, fwdH, _v3);
  else fwdH.normalize();

  const levelQuat = horizonQuat(candDir, fwdH, _q1);
  const baseCenter = _v4.copy(candDir).multiplyScalar(planet.R + centerH);

  // 1. Sample exact planet-local 3D surface positions under the 3 gear pads.
  sampleSurfacePoint(planet, baseCenter, levelQuat, GEAR_PADS[0][0], GEAR_PADS[0][1], _pNose);
  sampleSurfacePoint(planet, baseCenter, levelQuat, GEAR_PADS[1][0], GEAR_PADS[1][1], _pStbd);
  sampleSurfacePoint(planet, baseCenter, levelQuat, GEAR_PADS[2][0], GEAR_PADS[2][1], _pPort);

  if (!allowSubmerged && planet.hasLiquid) {
    const minSeaR = planet.seaRadius + 0.55;
    if (_pNose.length() < minSeaR || _pStbd.length() < minSeaR || _pPort.length() < minSeaR) {
      return null;
    }
  }

  // 2. Fit exact plane through the 3 gear pads: +X = stbd - port, -Z = nose - mainMid.
  _mainMid.copy(_pStbd).add(_pPort).multiplyScalar(0.5);
  _planeFwd.copy(_pNose).sub(_mainMid);
  _planeRight.copy(_pStbd).sub(_pPort);
  if (_planeFwd.lengthSq() < 1 || _planeRight.lengthSq() < 1) return null;
  _planeFwd.normalize();
  _planeRight.normalize();

  // Right-hand basis: (+X) × (-Z) = +Y (upward tripod normal).
  _planeUp.crossVectors(_planeRight, _planeFwd);
  if (_planeUp.lengthSq() < 1e-5) return null;
  _planeUp.normalize();
  if (_planeUp.dot(candDir) < 0) _planeUp.negate();

  const slopeRad = Math.acos(clamp(_planeUp.dot(candDir), -1, 1));
  if (slopeRad > maxSlopeRad) return null;

  // Orthonormalize ship frame on the tripod plane.
  _planeRight.crossVectors(_planeFwd, _planeUp).normalize();
  _planeBack.crossVectors(_planeRight, _planeUp).normalize();
  _m1.makeBasis(_planeRight, _planeUp, _planeBack);
  const parkedLocalQuat = new THREE.Quaternion().setFromRotationMatrix(_m1);

  // Place ship origin so main-gear midpoint (0, GEAR_GROUND_Y, GEAR_PADS[1][1]) sits right on _mainMid.
  const padLocal = _mainMid.clone().sub(
    _v1.set(0, GEAR_GROUND_Y, GEAR_PADS[1][1]).applyQuaternion(parkedLocalQuat),
  );

  // 3. Check hull belly, nose, nacelles & wingtips against actual terrain.
  let maxIntrusion = 0;
  for (let i = 0; i < HULL_CLEARANCE_POINTS.length; i++) {
    const [lx, minY, lz] = HULL_CLEARANCE_POINTS[i];
    _v1.set(lx, minY, lz).applyQuaternion(parkedLocalQuat).add(padLocal);
    const ptR = _v1.length();
    _v2.copy(_v1).multiplyScalar(1 / Math.max(ptR, 1));
    const groundR = planet.surfaceRadius(_v2);
    const intrusion = groundR - ptR;
    if (intrusion > maxIntrusion) maxIntrusion = intrusion;
  }
  // Up to 0.24 m of convex micro-bump under the belly can be absorbed by
  // extending the 3 telescopic gear pistons; larger rocks reject the pad.
  if (maxIntrusion > 0.24) return null;
  if (maxIntrusion > 0) {
    padLocal.addScaledVector(_planeUp, maxIntrusion + 0.02);
  }

  // 4. Check rear cargo ramp exit ground (neither a sheer wall nor a cliff drop).
  _v1.set(0, GEAR_GROUND_Y, rampExitZ).applyQuaternion(parkedLocalQuat).add(padLocal);
  const rampRefR = _v1.length();
  _v2.copy(_v1).multiplyScalar(1 / Math.max(rampRefR, 1));
  const rampGroundR = planet.surfaceRadius(_v2);
  if (volcanic && planet.activeMelt(_v2, rampGroundR - planet.R)) return null;
  if (!allowSubmerged && planet.hasLiquid && rampGroundR < planet.seaRadius + 0.4) {
    return null;
  }
  const rampDelta = rampGroundR - rampRefR; // + means ground rises above -1.60, - means drops below
  if (rampDelta > 1.05 || rampDelta < -1.85) return null;

  // 5. Solve exact per-leg telescopic piston offsets (in local +Y along each leg)
  // so every circular footpad rests 100% flush on the terrain underneath it.
  const gearOffsets = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    const [px, pz] = GEAR_PADS[i];
    _v1.set(px, GEAR_GROUND_Y, pz).applyQuaternion(parkedLocalQuat).add(padLocal);
    const nominalR = _v1.length();
    _v2.copy(_v1).multiplyScalar(1 / Math.max(nominalR, 1));
    const actualGroundR = planet.surfaceRadius(_v2);
    if (volcanic && planet.activeMelt(_v2, actualGroundR - planet.R)) return null;
    gearOffsets[i] = clamp(actualGroundR - nominalR, -0.36, 0.24);
  }

  const slopeDeg = (slopeRad * 180) / Math.PI;
  const padUniv = planet.localPositionToWorld(padLocal, new THREE.Vector3());
  const parkedWorldQuat = planet.frameOrientation.clone().multiply(parkedLocalQuat);

  return {
    landable: true,
    padLocal,
    padUniv,
    parkedLocalQuat,
    parkedWorldQuat,
    gearOffsets,
    slopeDeg,
    rampDelta: Math.abs(rampDelta),
    bumpLift: Math.max(0, maxIntrusion),
  };
}

// Metres to the bank of a river, negative on it: its water is the ground as far
// as heights go, but nothing to stand a ship on, unless it is frozen under snow.
function toRiver(planet, dir) {
  if (!planet.landform || !planet.hasLiquid || !planet.groundAt) return 1e3;
  const { river, h } = planet.groundAt(dir);
  return river < 45 && frozenOver(planet, dir, h) ? 1e3 : river;
}
/** The three shoes and the end of the ramp that would stand in one. */
function wetFeet(planet, { padLocal, parkedLocalQuat }) {
  let wet = 0;
  for (const [x, z] of FEET) {
    _v1.set(x, GEAR_GROUND_Y, z).applyQuaternion(parkedLocalQuat).add(padLocal).normalize();
    if (toRiver(planet, _v1) < 1.5) wet++;
  }
  return wet;
}
const FEET = [...GEAR_PADS, [0, 19.6]];

// Metres out from where the ship comes to a stand, and how many places on each ring.
const RINGS = [[0, 1], [4, 8], [8, 8], [13, 12], [20, 12], [27, 12], [34, 12], [44, 14], [54, 16]];
// Out to here a place that is better than the first one found is worth the way.
const NEAR = 8;

/**
 * A place to stand where the ship comes to a stop by itself: right under it when it hangs in the
 * air. If that will not do, one a few metres off, then farther on along its way; only if there is
 * none ahead at all, one it has flown over (`behind`). When terrain is too steep or rugged
 * (`> 15.5°` or rocky), returns `landable: false` so the flight computer offers Hover + Skydive
 * instead!
 */
export function findLandingSite(...asked) {
  const search = searchLandingSite(...asked);
  for (;;) { const { done, value } = search.next(); if (done) return value; }
}
// The same a try at a time, for whoever asks in passing: broken ground takes tens of
// milliseconds to go through.
export function* searchLandingSite(planet, shipStartLocal, shipStartLocalQuat, {
  horizonQuat,
  allowSubmerged = false,
  forceFallback = false,
  clearPad,
  // Planet-local. A moving ship lands where it can stop, not under itself.
  velocity = null,
  // (centre, radius) => standing trees: between two places close by it takes the clearer one.
  trees = null,
  // (dir, fwd) => a float pad on open water (ship-float.js) or null. Tried
  // wherever the tripod finds no ground, so one search covers shore and sea.
  floatPad = null,
}) {
  const startR = shipStartLocal.length();
  const startDir = shipStartLocal.clone().multiplyScalar(1 / Math.max(startR, 1));

  const forwardH = new THREE.Vector3(0, 0, -1).applyQuaternion(shipStartLocalQuat);
  forwardH.addScaledVector(startDir, -forwardH.dot(startDir));
  if (forwardH.lengthSq() < 1e-4) tangentBasis(startDir, forwardH, _v1);
  else forwardH.normalize();

  const way = forwardH.clone();
  let speed = 0;
  if (velocity) {
    const drift = velocity.clone().addScaledVector(startDir, -velocity.dot(startDir));
    speed = drift.length();
    if (speed > 0.5) way.copy(drift).multiplyScalar(1 / speed); else speed = 0;
  }
  const run = landingRun(speed), least = landingRun(speed, HARDEST);
  const aimDir = startDir.clone().addScaledVector(way, run / planet.R).normalize();
  const aside = new THREE.Vector3().crossVectors(way, startDir).normalize();

  const cand = new THREE.Vector3();
  const candFwd = new THREE.Vector3(), _back = new THREE.Vector3();
  const maxSlopeRad = allowSubmerged ? (24 * Math.PI) / 180 : MAX_LANDING_SLOPE_RAD;
  // (on = metres past where it stops, along its way)
  const spot = (on, off) => cand.copy(startDir).addScaledVector(way, (run + on) / planet.R).addScaledVector(aside, off / planet.R).normalize();
  const wood = trees?.(aimDir.clone().multiplyScalar(planet.surfaceRadius(aimDir)), 60) || [];
  // Over a river: its banks, if they are not too far off.
  const bank = allowSubmerged ? 1e3 : toRiver(planet, aimDir), dry = bank < 45;

  let best = null;
  let bestScore = Infinity;
  /** Tries the place in `cand`, `far` metres out of the way, under the headings `turns`. */
  function* attempt(far, heading, turns, river) {
    if (river && toRiver(planet, cand) < 7) return;
    for (const yawOffset of turns) {
      candFwd.copy(heading).addScaledVector(cand, -heading.dot(cand));
      if (candFwd.lengthSq() < 1e-4) tangentBasis(cand, candFwd, _v1);
      else candFwd.normalize();
      if (yawOffset !== 0) {
        candFwd.applyQuaternion(_q2.setFromAxisAngle(cand, yawOffset)).normalize();
      }
      const evalRes = evaluateTripodPad(planet, cand, candFwd, {
        horizonQuat,
        allowSubmerged,
        maxSlopeRad,
      }) || (yawOffset === 0 && floatPad ? floatPad(cand, candFwd) : null);
      if (evalRes && !(clearPad && !clearPad(evalRes.padLocal, evalRes.parkedLocalQuat))) {
        const felled = wood.length && !evalRes.afloat ? treesUnder(wood, evalRes.padLocal, evalRes.parkedLocalQuat) : 0;
        const score = evalRes.slopeDeg * 0.14
          + far * 0.055
          + Math.abs(yawOffset) * 0.35
          + evalRes.rampDelta * 0.45
          + evalRes.bumpLift * 1.8
          + 1.5 * (1 - Math.exp(-felled / 3));
        if (score < bestScore && !(river && !evalRes.afloat && wetFeet(planet, evalRes))) { bestScore = score; best = evalRes; best.open = !felled; }
      }
      yield;
    }
  }

  const rings = [...RINGS];
  if (bank < 0 && bank > -300) rings.push([28 - bank, 12], [46 - bank, 12]);
  for (const [rad, samples] of rings) {
    for (let k = 0; k < samples; k++) {
      const a = (k / samples) * Math.PI * 2, on = Math.cos(a) * rad;
      // What it could only reach by braking harder still, it would fly over and come back to.
      if (speed && run + on < least) continue;
      spot(on, Math.sin(a) * rad);
      yield* attempt(rad, forwardH, [0, 0.38, -0.38], dry);
    }
    if (best && (rad >= NEAR || (bestScore < 2.2 && best.open))) break;
  }
  if (!best && speed > 8) {
    const most = 40 + Math.min(run * 0.7, 260);
    for (let on = 44; on < most && !best; on += 17) for (const off of [0, 16, -16, 32, -32]) { spot(on, off); yield* attempt(on, forwardH, [0], true); }
    for (let on = least - run - 12; on > -run - 40 && !best; on -= 17) for (const off of [0, 18, -18]) {
      spot(on, off);
      yield* attempt(-on, _back.copy(cand).sub(aimDir).normalize(), [0], true);
      if (best) best.behind = true;
    }
  }

  if (best) {
    return { ...best, dryFound: !allowSubmerged };
  }

  if (!forceFallback && !allowSubmerged) {
    return { landable: false, dryFound: false };
  }

  // Seabed / deterministic fixture fallback: conform as closely as possible.
  candFwd.copy(forwardH).addScaledVector(aimDir, -forwardH.dot(aimDir));
  if (candFwd.lengthSq() < 1e-4) tangentBasis(aimDir, candFwd, _v1);
  else candFwd.normalize();
  const relaxed = evaluateTripodPad(planet, aimDir, candFwd, {
    horizonQuat,
    allowSubmerged: true,
    maxSlopeRad: Math.PI * 0.45,
  });
  if (relaxed) {
    if (clearPad && !clearPad(relaxed.padLocal, relaxed.parkedLocalQuat)) return { landable: false, dryFound: false };
    return { ...relaxed, dryFound: false };
  }

  const parkedLocalQuat = horizonQuat(aimDir, candFwd, new THREE.Quaternion());
  const groundR = planet.surfaceRadius(aimDir);
  const padLocal = aimDir.clone().multiplyScalar(groundR - GEAR_GROUND_Y);
  if (clearPad && !clearPad(padLocal, parkedLocalQuat)) return { landable: false, dryFound: false };
  const padUniv = planet.localPositionToWorld(padLocal, new THREE.Vector3());
  const parkedWorldQuat = planet.frameOrientation.clone().multiply(parkedLocalQuat);
  return {
    landable: true,
    dryFound: false,
    padLocal,
    padUniv,
    parkedLocalQuat,
    parkedWorldQuat,
    gearOffsets: [0, 0, 0],
    slopeDeg: 0,
  };
}

/** Below this height the jets reach the ground: dust, grass, trees. */
export const WASH_HEIGHT = 34;
// Seconds on all three legs before the player has the ship back. It goes on
// working on them for a while after that, and nobody has to wait for it.
const HANDOVER = 0.8;
// How long the camera outside stays where it watched the touchdown from.
const WATCH = 2.2;
// Over the ground faster than about this (m/s) nothing is hurried for whoever sits in the seat.
const STILL = 4;
// How much of the hull's nodding and rolling is left for the seat.
const SEATED = 0.3;
// The legs slide this far either way out of their castings.
const STRUT_MIN = -0.52, STRUT_MAX = 0.32;
// Where the hull and the shoes come lowest, for keeping the approach off hills.
const HULL_POINTS = [[0, -1.7, -17.7], [0, -1.1, 15.2], [7, -0.9, 18.1], [-7, -0.9, 18.1], [11.9, 0.3, 10.1], [-11.9, 0.3, 10.1]];
const LOW_POINTS = [...HULL_POINTS, ...GEAR_PADS.map(([x, z]) => [x, GEAR_GROUND_Y, z])];

/** What stops the ship from the air: ground, or the sea where that is higher. */
function surfaceBelow(planet, dir) {
  const r = planet.surfaceRadius(dir);
  return planet.hasLiquid && Number.isFinite(planet.seaRadius) ? Math.max(r, planet.seaRadius) : r;
}

/**
 * Level frame of a pad, carried along the curve of the planet: x starboard, y
 * up, z aft of the parked heading, metres over the ground. `pad` stays live, a
 * float pad rides the swell while the ship comes down on it.
 */
function padFrame(planet, pad, parkedLocalQuat) {
  const up = pad.clone().normalize();
  const aft = new THREE.Vector3(0, 0, 1).applyQuaternion(parkedLocalQuat);
  aft.addScaledVector(up, -aft.dot(up)).normalize();
  const right = new THREE.Vector3().crossVectors(up, aft);
  const level = new THREE.Quaternion().setFromRotationMatrix(_m1.makeBasis(right, up, aft));
  const tilt = level.clone().invert().multiply(parkedLocalQuat).normalize();
  const flat = new THREE.Quaternion(), d = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const place = (x, y, z, outPos, outLevel = null) => {
    const far = Math.hypot(x, z), R = pad.length(), a = far / R;
    d.copy(up);
    if (far > 1e-6) {
      d.multiplyScalar(Math.cos(a)).addScaledVector(right, Math.sin(a) * x / far).addScaledVector(aft, Math.sin(a) * z / far);
    }
    outLevel?.setFromUnitVectors(up, d).multiply(level);
    return outPos.copy(d).multiplyScalar(R + y);
  };
  const locate = (local) => {
    const R = pad.length(), r = local.length(), c = local.dot(up) / r, x = local.dot(right) / r, z = local.dot(aft) / r;
    const s = Math.hypot(x, z), a = Math.atan2(s, c) * R;
    return { x: s > 1e-12 ? x / s * a : 0, y: r - R, z: s > 1e-12 ? z / s * a : 0 };
  };
  const floor = (x, z) => {
    place(x, 0, z, d);
    const R = d.length();
    return surfaceBelow(planet, d.multiplyScalar(1 / R)) - R;
  };
  // The same from a net of heights, for who asks a thousand times and may be a hand's breadth out.
  const net = new Map(), MESH = 4;
  const knot = (i, k) => { const key = i * 65536 + k; let y = net.get(key); if (y === undefined) net.set(key, y = floor(i * MESH, k * MESH)); return y; };
  const about = (x, z) => {
    const i = Math.floor(x / MESH), k = Math.floor(z / MESH), a = x / MESH - i;
    return lerp(lerp(knot(i, k), knot(i + 1, k), a), lerp(knot(i, k + 1), knot(i + 1, k + 1), a), z / MESH - k);
  };
  return {
    up, right, aft, level, tilt, place, locate, floor, about,
    /** Pose of the hull for one sample of a track. */
    pose(o, outPos, outQuat) {
      place(o[X], o[Y], o[Z], outPos, outQuat);
      if (o[LEAN] > 0) outQuat.multiply(q.copy(flat).slerp(tilt, o[LEAN]));
      return outQuat.multiply(q.setFromEuler(e.set(o[PITCH], o[YAW], o[ROLL], 'YXZ'))).normalize();
    },
    /** Start conditions for a track, from the hull's planet-local pose and velocity. */
    entry(local, quat, velocity) {
      const p = locate(local);
      place(p.x, p.y, p.z, d, q);
      q.invert();
      const v = _v1.copy(velocity).applyQuaternion(q);
      const euler = e.setFromQuaternion(q.multiply(quat), 'YXZ');
      return { ...p, vx: v.x, vy: v.y, vz: v.z, yaw: euler.y, pitch: euler.x, roll: euler.z };
    },
    slope() {
      e.setFromQuaternion(tilt, 'YXZ');
      return [e.x, e.z];
    },
  };
}

// Any two landings wander differently, the same landing never does.
function flightSeed(local) {
  const s = Math.sin(local.x * 0.113 + local.y * 0.271 + local.z * 0.419) * 43758.5453;
  return s - Math.floor(s);
}

/** The planet-local pose and velocity the ship has at this moment. */
function liveFlight(planet, ship, nav, camera, wasCockpit) {
  const invFrame = planet.frameOrientation.clone().invert();
  const local = planet.worldPositionToLocal(nav.pos.clone().add(ship.group.position), new THREE.Vector3());
  return {
    local,
    quat: invFrame.clone().multiply(ship.group.quaternion).normalize(),
    velocity: nav.vel.clone().applyQuaternion(invFrame),
    cam: planet.worldPositionToLocal(nav.pos.clone().add(camera.position), new THREE.Vector3()),
    camQuat: invFrame.clone().multiply(wasCockpit ? nav.quat : camera.quaternion).normalize(),
  };
}

// Doors, then legs: `down` seconds before the ground the gear is out and locked.
const gearAt = (t, touchdown, down = 2.6, takes = 3.1) => clamp(0.30 + 0.60 * (t - (touchdown - down - takes)) / takes, 0, 0.94);

// Trees in the frame of a pad, with the ground each of them stands on.
const stemsOf = (frame, trees) => trees.map((tree) => {
  const { x, y, z } = frame.locate(tree.root);
  return { ...tree, x, z, foot: y, lot: tree.lot ?? tree.radius * 97.3 % 1 };
});

/**
 * The jets over a wood (`strikes`: TreeStrikes): from the pose of every frame
 * how hard they blow on the trees round the pad.
 */
function jetsOver(strikes, frame, post) {
  const clearing = strikes.clearAround(frame.up.clone().multiplyScalar(frame.place(0, 0, 0, _v1).length()), frame.right, frame.aft, post);
  return (o) => { clearing.told = true; clearing.blow = galeAt(o[Y], Math.hypot(o[X], o[Z])) * clamp(1.15 * o[LIFT], 0, 1); };
}

// The air it drives over the ground round the pad, 0..1, and how far: harder in a
// wood, whose crowns it is close over while still high.
const washAt = (o, descent, blows) => Math.max(blows ? 0.65 : 0.35, 0.35 + 0.65 * descent) * (1 - smoothstep(o[Y], 36, 78)) * (1 - smoothstep(Math.hypot(o[X], o[Z]), 18, 55));
const REACH = 36, WOOD_REACH = 60;

/** The seated view rides the hull; only the frame's tremor is added to it. */
function seatShake(t, load, out) {
  const a = 0.0016 * load;
  return out.set(Math.sin(t * 41) * a, Math.sin(t * 53 + 1) * a + Math.sin(t * 9.1) * a * 0.6, 0);
}

/**
 * Landing from the live flight frame: the hull flies a track integrated from
 * its own speed, the view stays the player's. From outside, the camera stops
 * in the field and watches (landing-camera.js); from the seat the same track
 * runs at a brisker pace.
 */
export function createLandingSequence({
  planet,
  ship,
  shipView,
  nav,
  camera,
  landing,
  allowSubmerged = false,
  trees = null,
  strikes = null,
  clearPad = null,
  onTouchdown = null,
  onNoseDown = null,
}) {
  const wasCockpit = shipView.isCockpit();
  const D = ship.def.dims;
  const from = liveFlight(planet, ship, nav, camera, wasCockpit);
  const frame = padFrame(planet, landing.padLocal, landing.parkedLocalQuat);
  const afloat = Boolean(landing.afloat);
  if (!allowSubmerged) {
    // Skimming a rise it may start with the belly in the grass.
    const dir = _v2.copy(from.local).normalize();
    const least = surfaceBelow(planet, dir) - (afloat ? 0 : GEAR_GROUND_Y) + 0.45;
    if (from.local.length() < least) from.local.copy(dir).multiplyScalar(least);
  }
  const start = frame.entry(from.local, from.quat, from.velocity);
  const wood = trees?.(landing.padLocal, 80) || [], stems = stemsOf(frame, wood), blows = Boolean(strikes) && !afloat && isWood(stems);
  const track = flyDescent({
    start, slope: frame.slope(), gravity: planet.gravity, afloat, seed: flightSeed(landing.padLocal), over: afloat ? 0 : treeTops(frame, wood, start.x, start.z),
    settle: afloat ? 4.2 : wasCockpit ? 2.1 : 2.5, wood: blows ? canopyOf(stems) : 0,
  });
  if (wasCockpit) calmTrack(track, SEATED);
  if (!allowSubmerged) clearGround(track, frame.about, LOW_POINTS);
  if (!afloat && !allowSubmerged) stiffenLegs(track, frame.floor, HULL_POINTS);
  const pace = paceTrack(track, wasCockpit ? 2.6 : 1, { last: wasCockpit ? 1.6 : 1, still: STILL });
  const noseAt = noseDownAt(track), standing = pace.wallOf(afloat ? track.touchdown + 0.9 : noseAt);
  const duration = Math.min(pace.duration, standing + HANDOVER);

  const rest = landing.gearOffsets || [0, 0, 0];
  ship.gearOffsets = [...rest];
  let lowAt = 0;
  for (let i = 0; i < track.count; i++) if (track.data[i * STRIDE + Y] < WASH_HEIGHT * 0.8) { lowAt = i * STEP; break; }

  const now = new Float32Array(STRIDE), seen = new Float32Array(STRIDE);
  const shipLocal = new THREE.Vector3(), shipWorld = new THREE.Vector3();
  const shipLocalQuat = new THREE.Quaternion(), shipWorldQuat = new THREE.Quaternion();
  const camLocal = new THREE.Vector3(), camLocalQuat = new THREE.Quaternion();
  let view = null, jets = null;
  if (!wasCockpit || blows) {
    const sun = planet.sunDirLocal ? _v3.copy(planet.sunDirLocal) : null;
    const post = chooseObserver({
      floor: frame.about,
      jets: blows,
      from: frame.locate(from.cam),
      sun: sun ? { x: sun.dot(frame.right), y: sun.dot(frame.up), z: sun.dot(frame.aft) } : null,
      trees: stems,
      blocked: clearPad ? (x, z) => !clearPad(frame.place(x, frame.floor(x, z), z, _v4)) : null,
    });
    const edge = post?.clears ? { x: post.x, z: post.z } : null;
    if (blows) jets = jetsOver(strikes, frame, edge);
    // They need a second at full blast, and the trees two to come down.
    let down = 0;
    while (blows && down < track.touchdown && galeAt(sampleTrack(track, down, seen)[Y], Math.hypot(seen[X], seen[Z])) < 0.9) down += 0.05;
    if (!wasCockpit) view = new LandingCamera({
      post,
      wood: blows ? { down: down + 1.6, trees: stems.map((tree) => ({ ...tree, falls: laidFlat(tree, edge) })) } : null,
      start: { pos: from.cam, quat: from.camQuat },
      place: frame.place,
      touchdown: track.touchdown,
      hull(t, outPos, outLevel) {
        sampleTrack(track, t, seen);
        frame.place(seen[X], seen[Y], seen[Z], outPos, outLevel || _q2);
        outLevel?.multiply(_q1.setFromAxisAngle(_v1.set(0, 1, 0), seen[YAW]));
      },
      // Never into the ground, and no kink where it would have touched it.
      floor(p, least) {
        const r = p.length(), over = r - surfaceBelow(planet, _v1.copy(p).multiplyScalar(1 / r)) - least;
        if (over < 2) p.multiplyScalar((r + 0.25 * (2 - Math.max(over, -2)) ** 2 / 2 - Math.min(0, over + 2)) / r);
      },
    });
  }

  const eye = new THREE.Vector3(0, D.eyeY, D.eyeZ);
  _q1.copy(from.quat).invert();
  const seatFrom = from.cam.clone().sub(from.local).applyQuaternion(_q1);
  const seatLook = _q1.clone().multiply(from.camQuat).normalize();
  const layer = { inWorld: false, worldShare: 0 };
  let touched = false, noseDown = false, descent = 0, rode = 1, clock = duration;

  function hullAt(t) {
    sampleTrack(track, t, now);
    frame.pose(now, shipLocal, shipLocalQuat);
    planet.localPositionToWorld(shipLocal, shipWorld);
    shipWorldQuat.copy(planet.frameOrientation).multiply(shipLocalQuat).normalize();
    for (let i = 0; i < 3; i++) ship.gearOffsets[i] = clamp(rest[i] + now[STRUT + i], STRUT_MIN, STRUT_MAX);
  }
  function watch(t, buffet) {
    const since = t - track.touchdown;
    const thump = since > 0 ? Math.exp(-since * 5) + (t > noseAt ? 0.7 * Math.exp(-(t - noseAt) * 5) : 0) : 0;
    return view.at(t, { buffet, thump }, camLocal, camLocalQuat);
  }

  function step(k) {
    const wall = clamp(k, 0, 1) * duration, t = pace.at(wall);
    hullAt(t);
    jets?.(now);
    ship.setLandingPose(shipWorld, shipWorldQuat, t >= track.touchdown ? 0.96 : gearAt(t, track.touchdown));

    if (!touched && t >= track.touchdown) { touched = true; onTouchdown?.(); }
    if (!noseDown && t >= noseAt) { noseDown = true; if (!afloat) onNoseDown?.(); }
    const load = clamp(now[LIFT], 0, 1.6), near = Math.exp(-Math.max(0, now[Y]) / 13);
    if (view) {
      shipView.landingLens = watch(t, load * near);
    } else {
      const settle = smootherstep01(wall / 0.6);
      _v1.lerpVectors(seatFrom, eye, settle).add(seatShake(wall, load * (0.45 + 0.55 * near), _v2));
      camLocal.copy(_v1).applyQuaternion(shipLocalQuat).add(shipLocal);
      camLocalQuat.copy(shipLocalQuat).multiply(_q2.identity().slerp(seatLook, 1 - settle)).normalize();
    }
    planet.localPositionToWorld(camLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(camLocalQuat).normalize();
    descent = Math.max(descent, touched ? 1 : clamp(1 - (now[Y] - 1) / (WASH_HEIGHT - 1), 0, 1));
    if (view) belong(now[Y], layer);
    return {
      descent, touched, noseDown, ...layer, lift: load, drive: now[DRIVE], height: now[Y], strut: now[STRUT + 1], pitch: now[PITCH], shipLocal, shipWorld,
      wash: washAt(now, descent, blows), reach: blows ? WOOD_REACH : REACH,
    };
  }

  /**
   * The rest of it, once the player has the ship: the hull settles on its legs
   * under whoever is aboard, the camera outside stays where it stood and then
   * walks back. False when there is nothing left to do.
   */
  function after(dt) {
    if (ship.parkedLocal !== landing.padLocal) return false; // it is somewhere else by now
    clock += dt;
    const t = pace.at(clock), settled = clock >= pace.duration;
    if (settled) {
      if (ship.landingPose) { hullAt(track.duration); ship.finishLanding(); }
    } else {
      hullAt(t);
      ship.setLandingPose(shipWorld, shipWorldQuat, 1);
      // Seen from inside the anchor is the live hull, from outside its resting place.
      const inside = shipView.isCockpit() || shipView.shipwalk;
      rode += ((inside ? 1 : 0) - rode) * (view && rode === 1 && !inside ? 1 : Math.min(1, dt * 8));
      if (rode > 0.001) { ship.parkedPosUniv.lerp(shipWorld, rode); ship.parkedQuat.slerp(shipWorldQuat, rode); }
    }
    const returning = Boolean(view) && shipView.returnLens !== null && !shipView.returnHeld;
    if (returning && Number.isFinite(clock)) {
      watch(t + Math.max(0, clock - pace.duration), 0);
      planet.localPositionToWorld(camLocal, _v1);
      _q1.copy(landing.parkedLocalQuat).invert();
      shipView.parkedCamFrom.p.copy(camLocal).sub(landing.padLocal).applyQuaternion(_q1);
      shipView.parkedCamFrom.q.copy(_q1).multiply(camLocalQuat).normalize();
      if (clock < pace.touchdown + WATCH) shipView.parkedCamBlend = 0;
    }
    return !settled || returning;
  }

  return {
    duration,
    after,
    touchdownTime: pace.touchdown,
    // When the jets reach the ground, for whatever has to start then.
    washTime: pace.wallOf(lowAt),
    wasCockpit,
    observer: view?.post || null,
    track,
    step,
  };
}

/**
 * Out of flight into a stationary hover, over ground too rough to land on or
 * for a jump. The ship brakes as hard as in a landing; from outside the camera
 * then goes round over the fin into the seat, where a jump starts.
 */
export function createHoverEntrySequence({
  planet,
  ship,
  shipView,
  nav,
  camera,
  horizonQuat,
  minClearance = 92,
  // a place close over the ground (findDropSite), instead of a height above it
  site = null,
  trees = null,
  onCockpitReached = null,
}) {
  const wasCockpit = shipView.isCockpit();
  const D = ship.def.dims;
  const from = liveFlight(planet, ship, nav, camera, wasCockpit);
  const startR = from.local.length(), startDir = from.local.clone().multiplyScalar(1 / Math.max(startR, 1));
  const drift = from.velocity.clone().addScaledVector(startDir, -from.velocity.dot(startDir));
  const speed = drift.length();
  const fwdH = new THREE.Vector3(0, 0, -1).applyQuaternion(from.quat);
  fwdH.addScaledVector(startDir, -fwdH.dot(startDir));
  if (fwdH.lengthSq() < 1e-4) tangentBasis(startDir, fwdH, _v1);
  else fwdH.normalize();
  if (speed < 0.5) drift.copy(fwdH); else drift.multiplyScalar(1 / speed);

  const ahead = landingRun(speed);
  const hoverDir = startDir.clone().addScaledVector(drift, ahead / startR).normalize();
  const targetR = Math.max(startR, surfaceBelow(planet, hoverDir) + minClearance);
  const hoverLocal = site ? site.padLocal.clone() : hoverDir.clone().multiplyScalar(targetR);
  const hoverLocalQuat = site ? site.parkedLocalQuat.clone() : horizonQuat(hoverDir, fwdH, new THREE.Quaternion());
  const hoverUniv = planet.localPositionToWorld(hoverLocal, new THREE.Vector3());
  const hoverWorldQuat = planet.frameOrientation.clone().multiply(hoverLocalQuat);

  const frame = padFrame(planet, hoverLocal, hoverLocalQuat);
  const start = frame.entry(from.local, from.quat, from.velocity), wood = site && trees?.(hoverLocal, 80) || [];
  const track = flyDescent({
    start, gravity: planet.gravity, hover: true, over: wood.length ? treeTops(frame, wood, start.x, start.z) : 0,
    seed: flightSeed(hoverLocal), settle: site ? 1.2 : 0.8,
  });
  if (wasCockpit) calmTrack(track, SEATED);
  if (site) clearGround(track, frame.about, LOW_POINTS); else clearGround(track, frame.about, LOW_POINTS.slice(0, 4), 12);
  const pace = paceTrack(track, wasCockpit ? 2.1 : 1.8, { last: 1.6, still: STILL });

  const eyeLocalP = new THREE.Vector3(0, D.eyeY, D.eyeZ);
  const eyeLocalQ = new THREE.Quaternion();
  const now = new Float32Array(STRIDE);
  const shipLocal = new THREE.Vector3(), shipWorld = new THREE.Vector3();
  const shipLocalQuat = new THREE.Quaternion(), shipWorldQuat = new THREE.Quaternion();
  const camLocal = new THREE.Vector3(), camLocalQuat = new THREE.Quaternion();
  _q1.copy(from.quat).invert();
  const camFrom = from.cam.clone().sub(from.local).applyQuaternion(_q1);
  const lookFrom = _q1.clone().multiply(from.camQuat).normalize();

  // The move into the seat takes the last seconds. It clears the fin, reaches
  // the pane over the pilot and only then drops to eye height: a straight push
  // cuts through the fin and enters the hull behind the cockpit liner.
  const boarding = Math.min(1.6, pace.duration * 0.6);
  const flyoverY = Math.max(camFrom.y, 8.1);
  let cockpitSignaled = wasCockpit;
  if (!wasCockpit) {
    shipView.suppressCockpitSway = true;
    shipView.landingFovBlend = 0;
  }

  function step(k) {
    const wall = clamp(k, 0, 1) * pace.duration;
    sampleTrack(track, pace.at(wall), now);
    frame.pose(now, shipLocal, shipLocalQuat);
    planet.localPositionToWorld(shipLocal, shipWorld);
    shipWorldQuat.copy(planet.frameOrientation).multiply(shipLocalQuat).normalize();
    ship.setLandingPose(shipWorld, shipWorldQuat, 0);

    if (wasCockpit) {
      const settle = smootherstep01(wall / 0.5);
      _v1.lerpVectors(camFrom, eyeLocalP, settle);
      _q2.copy(lookFrom).slerp(eyeLocalQ, settle);
    } else {
      const u = clamp((wall - (pace.duration - boarding)) / boarding, 0, 1), e = smootherstep01(u);
      shipView.landingFovBlend = e;
      const push = smootherstep01(u / 0.82), lift = smootherstep01(u / 0.38), drop = smootherstep01((u - 0.44) / 0.56);
      _v1.lerpVectors(camFrom, eyeLocalP, push);
      _v1.y = lerp(lerp(camFrom.y, flyoverY, lift), eyeLocalP.y, drop);
      _q2.copy(lookFrom).slerp(eyeLocalQ, e);
      _q2.multiply(_q1.setFromAxisAngle(X_AXIS, -0.19 * Math.sin(Math.PI * u) ** 2));
      if (!cockpitSignaled && u >= 0.96) {
        cockpitSignaled = true;
        shipView.viewMode = 'cockpit';
        shipView.viewBlend = 1;
        shipView.parkedCamBlend = 1;
        shipView.freeYaw = 0;
        shipView.freePitch = 0;
        shipView.resetLookSway(nav.quat);
        onCockpitReached?.();
      }
    }

    camLocal.copy(shipLocal).add(_v1.applyQuaternion(shipLocalQuat));
    camLocalQuat.copy(shipLocalQuat).multiply(_q2).normalize();
    planet.localPositionToWorld(camLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(camLocalQuat).normalize();
    return { k, lift: clamp(now[LIFT], 0, 1.6), drive: now[DRIVE], height: site ? now[Y] + 2.4 : 1e3 };
  }

  return {
    duration: pace.duration,
    hoverLocal,
    hoverUniv,
    hoverLocalQuat,
    hoverWorldQuat,
    step,
  };
}

const DROP = 1.1, HULL_ROOM = 1.3, DROP_MOST = 9;

/**
 * Ground too steep or too broken for the legs: where the ship can hang with the lip of its
 * open ramp a step above it, close to where it would come to a stop, so that whoever is
 * aboard simply jumps down. Mostly that is bow out over the fall of the slope. Null where
 * even the best place is higher than anybody jumps.
 */
export function findDropSite(planet, ship, nav, { horizonQuat, rampTipAt, trees = null, clearPad = null }) {
  const quat = planet.frameOrientation.clone().invert().multiply(nav.quat), up = planet.worldPositionToLocal(nav.pos, new THREE.Vector3()).normalize();
  const vel = nav.vel.clone().applyQuaternion(_q1.copy(planet.frameOrientation).invert());
  const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(quat); fwd.addScaledVector(up, -fwd.dot(up));
  if (fwd.lengthSq() < 1e-4) tangentBasis(up, fwd, _v1); else fwd.normalize();
  vel.addScaledVector(up, -vel.dot(up));
  const speed = vel.length(), run = landingRun(speed), least = landingRun(speed, HARDEST);
  const stop = up.clone().addScaledVector(speed < 0.5 ? fwd : vel.multiplyScalar(1 / speed), run / planet.R).normalize();
  const at = stop.clone().multiplyScalar(surfaceBelow(planet, stop)), frame = padFrame(planet, at, horizonQuat(stop, fwd, new THREE.Quaternion()));
  const swing = 0.88, tip = rampTipAt(swing), wood = trees?.(at, 110) || [], found = [];
  // What it cannot stop at any more it would have to come back to.
  const wx = speed < 0.5 ? 0 : vel.dot(frame.right), wz = speed < 0.5 ? 0 : vel.dot(frame.aft), missed = (x, z) => { const short = least - run - x * wx - z * wz; return speed > 2 && short > 0 ? 3 + 0.06 * short : 0; };
  const over = (points, floor, x, z, s, c) => {
    let y = -Infinity;
    for (const [px, py, pz] of points) y = Math.max(y, floor(x + c * px + s * pz, z - s * px + c * pz) - py);
    return y + HULL_ROOM;
  };
  for (const [far, turns] of [[0, 1], [16, 6], [32, 8], [50, 12], [70, 12]]) for (let k = 0; k < turns; k++) {
    const b = k / turns * 2 * Math.PI, tx = Math.sin(b) * far, tz = Math.cos(b) * far, ground = frame.about(tx, tz);
    for (let i = 0; i < 16; i++) {
      const yaw = i / 16 * 2 * Math.PI, s = Math.sin(yaw), c = Math.cos(yaw), x = tx - s * tip.z, z = tz - c * tip.z;
      const y = Math.max(ground - tip.y + DROP, over(HULL_CLEARANCE_POINTS, frame.about, x, z, s, c)), drop = y + tip.y - ground;
      if (drop > DROP_MOST) continue;
      // Nobody jumps onto a wall, and the seat need not be swung right round for a hand's breadth.
      const fall = Math.abs(frame.about(tx + s * 2, tz + c * 2) - frame.about(tx - s * 2, tz - c * 2)) / 4, side = Math.abs(frame.about(tx + c * 2, tz - s * 2) - frame.about(tx - c * 2, tz + s * 2)) / 4;
      found.push({ x, z, tx, tz, yaw, y, cost: drop * 1.6 + 5 * Math.max(0, Math.hypot(fall, side) - 0.45) + far * 0.035 + (1 - c) * 0.7 + missed(x, z) });
    }
  }
  found.sort((a, b) => a.cost - b.cost);
  let best = null;
  for (const f of found.slice(0, 40)) {
    const s = Math.sin(f.yaw), c = Math.cos(f.yaw), ground = frame.floor(f.tx, f.tz);
    const y = Math.max(ground - tip.y + DROP, over(HULL_CLEARANCE_POINTS, frame.floor, f.x, f.z, s, c)), drop = y + tip.y - ground;
    if (drop > DROP_MOST) continue;
    const padLocal = frame.place(f.x, y, f.z, new THREE.Vector3(), _q2), parkedLocalQuat = _q2.clone().multiply(_q1.setFromAxisAngle(_v1.set(0, 1, 0), f.yaw));
    const cost = f.cost + 1.6 * (y - f.y) + (wood.length ? 4 * (1 - Math.exp(-treesUnder(wood, padLocal, parkedLocalQuat) / 4)) : 0);
    if (best && cost >= best.cost || clearPad && !clearPad(padLocal, parkedLocalQuat)) continue;
    best = { cost, drop, padLocal, parkedLocalQuat, rampOpenSwing: swing };
  }
  return best;
}

/** How many trees a hull coming down there takes with it. */
function treesUnder(trees, pad, quat) {
  let n = 0;
  _q2.copy(quat).invert();
  for (const tree of trees) {
    _v1.copy(tree.root).sub(pad).applyQuaternion(_q2);
    if (takes(_v1.x, _v1.z, tree.crown)) n++;
  }
  return n;
}

/** How much stands between `eye` and a pad: stems, and small trees leafy to the ground. */
function screenOf(trees, eye, pad, up) {
  let n = 0;
  _v2.copy(pad).sub(eye).addScaledVector(up, -_v2.dot(up));
  const far = _v2.length();
  _v2.divideScalar(Math.max(far, 1));
  for (const tree of trees) {
    _v1.copy(tree.root).sub(eye).addScaledVector(up, -_v1.dot(up));
    const along = _v1.dot(_v2);
    if (along < 2 || along > far - 17) continue;
    const aside = Math.sqrt(Math.max(0, _v1.lengthSq() - along * along));
    if (aside < 3 + 9 * along / far) n += tree.height < 14 ? 1 : 0.4;
  }
  return n;
}

/** Share of a ship on its last way down to a pad that the leaves left there hide from `eye`. */
function veilOf(trees, eye, pad, quat) {
  _q2.copy(quat).invert();
  const { x, y, z } = _v1.copy(eye).sub(pad).applyQuaternion(_q2), far = Math.hypot(x, z), post = { x, z, stands: true }, wood = [];
  for (const tree of trees) {
    const at = _v1.copy(tree.root).sub(pad).applyQuaternion(_q2);
    if (Math.abs(x * at.z - z * at.x) / far > tree.crown + 12 || (x * at.x + z * at.z) / far > far + tree.crown) continue;
    const stem = { ...tree, x: at.x, z: at.z, foot: at.y };
    if (laidFlat(stem, post)) stem.lies = wayOver(stem, post, tree.lot);
    wood.push(stem);
  }
  return hiddenShare(x, y, z, wood, [22, 9, 1]);
}

/** Height above the pad that clears the trees along the way in from (x, z). */
function treeTops(frame, trees, x, z) {
  const far = Math.hypot(x, z);
  let top = 0;
  if (far > 12) for (const tree of trees) {
    const at = frame.locate(tree.root), along = (at.x * x + at.z * z) / far, aside = Math.abs(at.x * z - at.z * x) / far;
    // (those round the pad itself are for the hull to push over)
    if (along > 17 && along < Math.min(far, 90) && aside < 17 + 0.5 * tree.crown) top = Math.max(top, at.y + tree.height + 4);
  }
  return Math.min(top, 60);
}

// The same for a long way in: what is still ahead of it, by its distance from the pad.
function treeLine(frame, trees, x, z) {
  const far = Math.hypot(x, z), tops = new Float32Array(Math.ceil(far / 4) + 2);
  for (const tree of trees) {
    const at = frame.locate(tree.root), along = (at.x * x + at.z * z) / far, aside = Math.abs(at.x * z - at.z * x) / far;
    if (along > 17 && along < far && aside < 20 + 0.8 * tree.crown) {
      const from = Math.max(0, Math.floor((along - 17 - tree.crown) / 4));
      // (its tail hangs low while it brakes)
      for (let i = from; i < tops.length; i++) if (tops[i] < at.y + tree.height + 8) tops[i] = at.y + tree.height + 8;
    }
  }
  return (r) => { const s = Math.min(r / 4, tops.length - 1.001), i = Math.floor(s); return tops[i] + (tops[i + 1] - tops[i]) * (s - i); };
}

/** Share of a ship coming down on a pad that a rise hides from `eye`. */
function behindRise(planet, eye, pad) {
  const r = eye.length();
  let least = -Infinity;
  for (let k = 1; k < 8; k++) {
    _v1.lerpVectors(eye, pad, k / 8).normalize();
    least = Math.max(least, (planet.surfaceRadius(_v1) + 0.5 - r) * 8 / k);
  }
  const at = pad.length() - r;
  return (at - 0.6 < least ? 0.25 : 0) + (at + 3 < least ? 0.45 : 0) + (at + 14 < least ? 0.3 : 0);
}

/**
 * Find the best recall arrival pose for a player on foot (`playerPosLocal`,
 * facing `playerLookFwd`):
 *   1. Prioritize flat landable spots in front of the player's gaze (`18..36 m`),
 *      then around the player (`20..42 m`), with the ship's rear cargo ramp (+Z)
 *      pointing straight toward the player (`mode: 'landed'`). Up to 60 m off
 *      if that spares the trees, or keeps the ship out from behind a rise.
 *   2. When surrounded by steep cliffs/slopes with no landable ground, solve a
 *      low-altitude **Hot Extraction Hover** (`mode: 'hover-extract'`) that
 *      extends the hull out over downhill/open air while positioning the open
 *      rear cargo ramp lip `+0.18 m` above the slope `~6.2 m` in front of the
 *      player so they can run straight aboard!
 */
export function findRecallSite(planet, playerPosLocal, playerLookFwd, {
  horizonQuat,
  rampTipAt,
  clearPad = null,
  // (dir, fwd) => a float pad on open water or null: given for a swimmer, who
  // cannot climb to a hovering ramp but can swim onto one lying in the water.
  floatPad = null,
  // standing around the player: [{ root, height, crown }], planet-local
  trees = [],
}) {
  const playerR = playerPosLocal.length();
  const playerDir = playerPosLocal.clone().multiplyScalar(1 / Math.max(playerR, 1));
  const playerGroundH = planet.height(playerDir, planet.fullMaxFreq);

  const lookH = playerLookFwd.clone().addScaledVector(playerDir, -playerLookFwd.dot(playerDir));
  if (lookH.lengthSq() < 1e-4) tangentBasis(playerDir, lookH, _v1);
  else lookH.normalize();
  const lookRight = new THREE.Vector3().crossVectors(lookH, playerDir).normalize();

  const cand = new THREE.Vector3();
  const shipFwd = new THREE.Vector3();
  const eye = playerDir.clone().multiplyScalar(planet.R + playerGroundH + 1.7);

  // Pass 1: Gaze-prioritized tripod landing search.
  let bestLand = null;
  let bestScore = Infinity;
  for (const rad of [21, 27, 33, 40, 50, 60]) {
    const turns = rad > 36 ? 24 : 16;
    for (let k = 0; k < turns; k++) {
      // Sample outward from gaze center (angle 0 = dead ahead of player)
      const relAngle = ((k % 2 === 0 ? k / 2 : -((k + 1) / 2)) / turns) * 2 * Math.PI;
      cand.copy(playerDir)
        .addScaledVector(lookH, (Math.cos(relAngle) * rad) / planet.R)
        .addScaledVector(lookRight, (Math.sin(relAngle) * rad) / planet.R)
        .normalize();

      // Tail (+Z) faces the player => nose (-Z, shipFwd) points away from player!
      shipFwd.copy(cand).sub(playerDir).multiplyScalar(planet.R).projectOnPlane(cand);
      if (shipFwd.lengthSq() < 1e-5) shipFwd.copy(lookH);
      else shipFwd.normalize();

      // A gap in the wood is worth a turn of the head and some steps more.
      let score = (1 - Math.cos(relAngle)) * 2.2 + rad * 0.025;
      if (trees.length && score < bestScore) {
        _v4.copy(cand).multiplyScalar(playerR);
        const turn = horizonQuat(cand, shipFwd, _q1);
        score += 10 * (1 - Math.exp(-treesUnder(trees, _v4, turn) / 5)) + Math.min(3, 0.35 * screenOf(trees, eye, _v4, playerDir));
        // They called it to see it come.
        if (score < bestScore) score += 4.5 * veilOf(trees, eye, _v4, turn);
      }
      if (score >= bestScore) continue;

      const evalRes = evaluateTripodPad(planet, cand, shipFwd, { horizonQuat });
      if (!evalRes || (clearPad && !clearPad(evalRes.padLocal, evalRes.parkedLocalQuat))) continue;
      const candH = evalRes.padLocal.length() - planet.R;
      const elevDiff = Math.abs(candH - playerGroundH);
      if (elevDiff > 16) continue;

      score += evalRes.slopeDeg * 0.14 + elevDiff * 0.15;
      if (score < bestScore) score += 1.5 * wetFeet(planet, evalRes);
      if (score < bestScore) score += 5 * behindRise(planet, eye, evalRes.padLocal);
      if (score < bestScore) {
        bestScore = score;
        bestLand = evalRes;
      }
    }
    if (bestLand && bestScore < 1.8) break;
  }

  if (bestLand) {
    return {
      mode: 'landed',
      rampOpenSwing: 1.0,
      ...bestLand,
    };
  }

  if (floatPad) {
    // Stern toward the swimmer, the ramp tip a few strokes away.
    for (const rad of [27, 32, 38]) {
      for (let k = 0; k < 16; k++) {
        const relAngle = ((k % 2 === 0 ? k / 2 : -((k + 1) / 2)) / 8) * Math.PI;
        cand.copy(playerDir)
          .addScaledVector(lookH, (Math.cos(relAngle) * rad) / planet.R)
          .addScaledVector(lookRight, (Math.sin(relAngle) * rad) / planet.R)
          .normalize();
        shipFwd.copy(cand).sub(playerDir).multiplyScalar(planet.R).projectOnPlane(cand);
        if (shipFwd.lengthSq() < 1e-5) shipFwd.copy(lookH);
        else shipFwd.normalize();
        const pad = floatPad(cand, shipFwd);
        if (pad && (!clearPad || clearPad(pad.padLocal, pad.parkedLocalQuat))) return { mode: 'landed', rampOpenSwing: 1.0, ...pad };
      }
    }
  }

  // Pass 2: Steep / rugged terrain — Hot Extraction Hover!
  // Place the open ramp tip (swing = 0.88) ~6.4 m from the player at +0.18 m
  // above the slope, picking the azimuth where terrain falls away under the nose.
  const extractSwing = 0.88;
  const tipLocal = rampTipAt ? rampTipAt(extractSwing) : { y: -2.26, z: 19.59 };
  let bestHover = null;
  let bestHoverScore = -Infinity;

  for (let k = 0; k < 16; k++) {
    const relAngle = (k / 16) * Math.PI * 2;
    const dirHoriz = _v3.copy(lookH).multiplyScalar(Math.cos(relAngle))
      .addScaledVector(lookRight, Math.sin(relAngle)).normalize();

    // Ramp tip point ~6.4 m from player along dirHoriz
    const tipGroundDir = cand.copy(playerDir)
      .addScaledVector(dirHoriz, 6.4 / planet.R).normalize();
    const tipSurfaceR = planet.hasLiquid && Number.isFinite(planet.seaRadius)
      ? Math.max(planet.surfaceRadius(tipGroundDir), planet.seaRadius)
      : planet.surfaceRadius(tipGroundDir);
    const tipTargetLocal = tipGroundDir.clone().multiplyScalar(tipSurfaceR + 0.24);

    // Hull nose (-Z) extends outward along dirHoriz so the open tail ramp (+Z) faces the player.
    const hullQuat = horizonQuat(tipGroundDir, dirHoriz, new THREE.Quaternion());
    const padLocal = tipTargetLocal.clone().sub(
      _v1.set(0, tipLocal.y, tipLocal.z).applyQuaternion(hullQuat),
    );

    // Check clearance along belly, wings and nose out over the valley/slope.
    let minClearance = Infinity;
    for (let i = 0; i < HULL_CLEARANCE_POINTS.length; i++) {
      const [lx, minY, lz] = HULL_CLEARANCE_POINTS[i];
      _v1.set(lx, minY, lz).applyQuaternion(hullQuat).add(padLocal);
      const ptR = _v1.length();
      _v2.copy(_v1).multiplyScalar(1 / Math.max(ptR, 1));
      const gR = planet.surfaceRadius(_v2);
      minClearance = Math.min(minClearance, ptR - gR);
    }

    // Gaze preference + strong reward for positive hull clearance over open air.
    const gazeAlign = Math.cos(relAngle);
    const clearanceScore = minClearance >= 0.4
      ? Math.min(minClearance, 12) * 1.2
      : minClearance * 18.0;
    const score = clearanceScore + gazeAlign * 3.2;
    if (score > bestHoverScore) {
      // If every single direction is inside a narrow pit (minClearance < 0.35),
      // lift just enough to keep the hull safe.
      const safetyLift = minClearance < 0.35 ? (0.35 - minClearance) : 0;
      const safePadLocal = padLocal.addScaledVector(tipGroundDir, safetyLift);
      if (clearPad && !clearPad(safePadLocal, hullQuat)) continue;
      bestHoverScore = score;
      bestHover = {
        mode: 'hover-extract',
        rampOpenSwing: extractSwing,
        padLocal: safePadLocal,
        padUniv: planet.localPositionToWorld(safePadLocal, new THREE.Vector3()),
        parkedLocalQuat: hullQuat,
        parkedWorldQuat: planet.frameOrientation.clone().multiply(hullQuat),
        gearOffsets: [0, 0, 0],
        slopeDeg: 0,
      };
    }
  }

  return bestHover;
}

/**
 * Recall: the ship is heard first, then comes in from outside the player's
 * view, brakes nose-high, turns its stern to the player, hangs a moment and
 * sets down. The ramp opens over the last metres.
 */
export function createRecallFlyInSequence({
  planet,
  ship,
  shipView,
  playerPosLocal,
  playerLookFwd,
  target,
  trees = [],
  // (centre, radius) => those further out on its way
  treesAt = null,
  strikes = null,
  onTouchdown = null,
  onNoseDown = null,
}) {
  // A float pad keeps moving with the sea while the ship flies in: aim at it
  // live so the hull arrives where the water is.
  const endLocal = target.afloat ? target.padLocal : target.padLocal.clone();
  const frame = padFrame(planet, endLocal, target.parkedLocalQuat);
  const onGround = target.mode === 'landed', afloat = Boolean(target.afloat);

  const look = playerLookFwd.clone().addScaledVector(frame.up, -playerLookFwd.dot(frame.up));
  if (look.lengthSq() < 1e-4) tangentBasis(frame.up, look, _v1);
  else look.normalize();
  const gaze = Math.atan2(look.dot(frame.right), look.dot(frame.aft));
  // From behind a shoulder, over whichever side has the lower ground.
  const speed = 58, far = stoppingDistance(speed) + 34, high = 74;
  let bearing = 0, least = Infinity;
  for (const side of [1, -1]) for (const off of [112, 128, 98]) {
    const a = gaze + side * off * Math.PI / 180;
    let worst = -Infinity;
    for (const r of [0.35, 0.7, 1]) worst = Math.max(worst, frame.floor(Math.sin(a) * far * r, Math.cos(a) * far * r) - high * r);
    const cost = worst + Math.abs(off - 112) * 0.2;
    if (cost < least) { least = cost; bearing = a; }
  }
  const x = Math.sin(bearing) * far, z = Math.cos(bearing) * far;
  // The nose points down the line it flies.
  const yaw = Math.atan2(x, z);
  const y = Math.max(high, frame.floor(x, z) + 48);
  const stems = stemsOf(frame, trees), blows = Boolean(strikes) && !afloat && isWood(stems), along = [...trees];
  if (treesAt) for (const r of [100, 135, 170, 205, 240]) for (const tree of treesAt(frame.place(x / far * r, 0, z / far * r, _v4), 44)) along.push(tree);
  const jets = blows ? jetsOver(strikes, frame, { ...frame.locate(playerPosLocal), stands: true }) : null;
  const over = treeLine(frame, along, x, z), track = flyDescent({
    wood: blows ? canopyOf(stems) : 0,
    start: { x, y, z, vx: -x / far * speed, vy: 0, vz: -z / far * speed, yaw, pitch: -0.01, roll: 0 }, curve: true,
    slope: frame.slope(), gravity: planet.gravity, afloat, hover: !onGround, seed: flightSeed(endLocal), over,
    settle: afloat ? 4.2 : onGround ? 2.4 : 1.2,
  });
  clearGround(track, frame.about, LOW_POINTS);
  if (onGround && !afloat) stiffenLegs(track, frame.floor, HULL_POINTS);
  // Nobody waits with the ship already in sight: it may come a little faster than it lands.
  // (over a wood that takes long enough)
  const pace = paceTrack(track, over(24) > 10 ? 1.18 : 1.1, { easeIn: 0, last: 1.05 });
  const deployGear = onGround && !afloat, rest = target.gearOffsets || [0, 0, 0];
  const noseAt = noseDownAt(track);
  const duration = onGround ? Math.min(pace.duration, pace.wallOf(afloat ? track.touchdown + 0.9 : noseAt) + HANDOVER) : pace.duration;

  const now = new Float32Array(STRIDE);
  const shipLocal = new THREE.Vector3(), shipWorld = new THREE.Vector3();
  const shipLocalQuat = new THREE.Quaternion(), shipWorldQuat = new THREE.Quaternion();
  const layer = { inWorld: false, worldShare: 0 };
  let touched = false, noseDown = false, descent = 0, clock = duration;

  ship.orbitalStandby = false;
  ship.group.visible = true;
  ship.gearOffsets = [...rest];
  shipView.closeRamp();
  shipView.rampT = 0;

  function hullAt(t) {
    sampleTrack(track, t, now);
    frame.pose(now, shipLocal, shipLocalQuat);
    planet.localPositionToWorld(shipLocal, shipWorld);
    shipWorldQuat.copy(planet.frameOrientation).multiply(shipLocalQuat).normalize();
    if (deployGear) for (let i = 0; i < 3; i++) ship.gearOffsets[i] = clamp(rest[i] + now[STRUT + i], STRUT_MIN, STRUT_MAX);
  }

  function step(k) {
    const t = pace.at(clamp(k, 0, 1) * duration);
    hullAt(t);
    jets?.(now);
    ship.setLandingPose(shipWorld, shipWorldQuat, !deployGear ? 0 : t >= track.touchdown ? 0.96 : gearAt(t, track.touchdown));

    if (!touched && t >= track.touchdown) { touched = true; onTouchdown?.(); }
    if (!noseDown && t >= noseAt) { noseDown = true; if (deployGear) onNoseDown?.(); }
    // The ramp comes down with the ship and is open when it stands still.
    const ramp = clamp((t - (track.touchdown - 2.2)) / (track.duration - track.touchdown + 2.0), 0, 1);
    if (ramp > 0) {
      shipView.openRamp();
      shipView.rampT = Math.max(shipView.rampT, ramp * (target.rampOpenSwing ?? 1) * Math.min(1, shipView.rampMax ?? 1));
    }
    descent = Math.max(descent, touched ? 1 : clamp(1 - (now[Y] - 1) / (WASH_HEIGHT - 1), 0, 1));
    return {
      k, descent, touched, noseDown, ...(onGround ? belong(now[Y], layer) : layer), lift: clamp(now[LIFT], 0, 1.6), drive: now[DRIVE], height: now[Y] + (onGround ? 0 : 2.4),
      strut: now[STRUT + 1], pitch: now[PITCH], shipLocal, shipWorld, wash: washAt(now, descent, blows), reach: blows ? WOOD_REACH : REACH,
    };
  }

  // As in a landing: it can be boarded while it still settles.
  function after(dt) {
    if (ship.parkedLocal !== target.padLocal) return false;
    clock += dt;
    if (clock >= pace.duration) { hullAt(track.duration); ship.finishLanding(); return false; }
    hullAt(pace.at(clock));
    ship.setLandingPose(shipWorld, shipWorldQuat, 1);
    return true;
  }

  return { duration, after, touchdownTime: pace.touchdown, track, step };
}

/**
 * Unmanned departure after the pilot has jumped: seals the ramp, eases off the
 * hover and climbs away until it is a speck.
 */
export function createAutoDepartSequence({
  planet,
  ship,
  shipView,
}) {
  const frame = padFrame(planet, ship.parkedLocal.clone(), ship.parkedLocalQuat);
  const track = flyAway();
  const now = new Float32Array(STRIDE);
  const shipLocal = new THREE.Vector3(), shipWorld = new THREE.Vector3();
  const shipLocalQuat = new THREE.Quaternion(), shipWorldQuat = new THREE.Quaternion();

  shipView.closeRamp();

  function step(k) {
    sampleTrack(track, clamp(k, 0, 1) * track.duration, now);
    frame.pose(now, shipLocal, shipLocalQuat);
    planet.localPositionToWorld(shipLocal, shipWorld);
    shipWorldQuat.copy(planet.frameOrientation).multiply(shipLocalQuat).normalize();
    ship.setLandingPose(shipWorld, shipWorldQuat, 0);
    return { lift: now[LIFT], drive: now[DRIVE], height: 1e3, risen: now[Y] };
  }

  return { duration: track.duration, step };
}

/**
 * Leaving a slope, the hull may level only as fast as it rises: the wing on the
 * uphill side has to come round over the ground. Puts the levelling off until it does.
 */
function levelOff(track, frame, planet) {
  const o = new Float32Array(STRIDE), at = new THREE.Vector3(), q = new THREE.Quaternion();
  const lean = (t, late) => 1 - smootherstep01((t - 0.9 - late) / (1.4 + 0.3 * late));
  const room = (t, late) => {
    let least = Infinity;
    sampleTrack(track, t, o);
    o[LEAN] = lean(t, late);
    frame.pose(o, at, q);
    for (const [x, y, z] of HULL_POINTS) {
      _v1.set(x, y, z).applyQuaternion(q).add(at);
      const r = _v1.length();
      least = Math.min(least, r - surfaceBelow(planet, _v1.multiplyScalar(1 / r)));
    }
    return least;
  };
  const stands = Math.min(0.2, room(0, 0) - 0.03);
  let late = 0;
  for (; late < 1.5; late += 0.15) {
    let clear = true;
    for (let t = 1; clear && t < 2.6 + 1.3 * late; t += 0.1) clear = room(t, late) > stands;
    if (clear) break;
  }
  for (let i = 0; i < track.count; i++) track.data[i * STRIDE + LEAN] = lean(i * STEP, late);
}

/** The track of a lift-off from where the ship stands: uphill she has to climb harder than the usual departure does. */
function liftoffTrack(planet, ship, frame, ahead, options) {
  let climb = 0;
  for (const d of ahead) climb = Math.max(climb, (frame.floor(0, -d) + 7) / d - 0.2);
  const track = flyLiftoff({
    gravity: planet.gravity, afloat: ship.afloat, seed: flightSeed(ship.parkedLocal), climb: clamp(climb, 0, 0.9), ...options,
  });
  if (!ship.afloat) levelOff(track, frame, planet);
  return track;
}
const LIFTOFF_AHEAD = [25, 50, 80, 120, 180, 260];
const gearAfter = (track, t) => clamp(0.94 - 0.64 * (t - track.touchdown - 0.55) / 2.2, 0, 0.94);

/**
 * Up from the ground by herself, whoever came in her staying behind: the same
 * lift-off as with somebody aboard, and on until she is a speck.
 */
export function createStandAsideSequence({ planet, ship, shipView }) {
  const frame = padFrame(planet, ship.parkedLocal.clone(), ship.parkedLocalQuat);
  const rest = [...(ship.gearOffsets || [0, 0, 0])];
  const track = liftoffTrack(planet, ship, frame, [...LIFTOFF_AHEAD, 420, 700, 1100, 1600, 2200], { duration: 10.5 });
  const now = new Float32Array(STRIDE);
  const shipLocal = new THREE.Vector3(), shipWorld = new THREE.Vector3();
  const shipLocalQuat = new THREE.Quaternion(), shipWorldQuat = new THREE.Quaternion();

  shipView.closeRamp();

  function step(k) {
    const t = clamp(k, 0, 1) * track.duration;
    sampleTrack(track, t, now);
    frame.pose(now, shipLocal, shipLocalQuat);
    planet.localPositionToWorld(shipLocal, shipWorld);
    shipWorldQuat.copy(planet.frameOrientation).multiply(shipLocalQuat).normalize();
    for (let i = 0; i < 3; i++) ship.gearOffsets[i] = clamp(rest[i] + now[STRUT + i], STRUT_MIN, STRUT_MAX);
    ship.setLandingPose(shipWorld, shipWorldQuat, gearAfter(track, t));
    return { lift: clamp(now[LIFT], 0, 1.6), drive: now[DRIVE], height: now[Y], risen: now[Y] };
  }

  return { duration: track.duration, step };
}

/**
 * Take-off from the ground, the water or a hover, from the seat or from
 * outside, with V free to change between them on the way. The legs unload, the
 * hull rises, steadies, puts its nose up and goes; from outside the camera lets
 * it climb out of the picture first and catches up by the time flight takes over.
 */
export function createTakeoffSequence({
  planet,
  ship,
  shipView,
  nav,
}) {
  const D = ship.def.dims;
  const wasHover = Boolean(ship.hoverMode);
  const startLocal = ship.parkedLocal.clone();
  const frame = padFrame(planet, startLocal, ship.parkedLocalQuat);
  const startView = shipView.viewMode;
  const camStart = shipView.captureShipLocalCamera();
  const rest = [...(ship.gearOffsets || [0, 0, 0])];

  const track = wasHover ? null : liftoffTrack(planet, ship, frame, LIFTOFF_AHEAD);
  const duration = wasHover ? 0.85 : track.duration;

  const now = new Float32Array(STRIDE);
  if (wasHover) now[LEAN] = 1;
  const shipLocal = new THREE.Vector3(), shipWorld = new THREE.Vector3();
  const shipLocalQuat = new THREE.Quaternion(), shipWorldQuat = new THREE.Quaternion();
  const camLocal = new THREE.Vector3(), camLocalQuat = new THREE.Quaternion();
  const standP = new THREE.Vector3(), standQ = new THREE.Quaternion();
  let stood = false;

  function step(k) {
    const t = clamp(k, 0, 1) * duration;
    if (track) sampleTrack(track, t, now);
    frame.pose(now, shipLocal, shipLocalQuat);
    if (!stood) {
      stood = true;
      standP.copy(camStart.p).applyQuaternion(shipLocalQuat).add(shipLocal);
      standQ.copy(shipLocalQuat).multiply(camStart.q);
    }
    planet.localPositionToWorld(shipLocal, shipWorld);
    shipWorldQuat.copy(planet.frameOrientation).multiply(shipLocalQuat).normalize();
    if (track) for (let i = 0; i < 3; i++) ship.gearOffsets[i] = clamp(rest[i] + now[STRUT + i], STRUT_MIN, STRUT_MAX);
    const gear = wasHover ? 0 : gearAfter(track, t);
    ship.setLandingPose(shipWorld, shipWorldQuat, gear);

    const load = clamp(now[LIFT], 0, 1.6), near = Math.exp(-Math.max(0, now[Y]) / 13);
    if (shipView.isCockpit()) {
      const settle = shipView.viewMode === startView ? smootherstep01(k / (wasHover ? 1 : 0.2)) : 1;
      _v1.set(0, D.eyeY, D.eyeZ + 0.035 * now[DRIVE] * (1 - smootherstep01((k - 0.8) / 0.2)));
      _v1.lerp(camStart.p, 1 - settle).add(seatShake(t, load * (0.4 + 0.6 * near) * (1 - k), _v2));
      camLocal.copy(_v1).applyQuaternion(shipLocalQuat).add(shipLocal);
      camLocalQuat.copy(shipLocalQuat).multiply(_q2.identity().slerp(camStart.q, 1 - settle)).normalize();
    } else {
      _v1.set(0, CHASE_MOUNT_Y, CHASE_MOUNT_Z).multiplyScalar(shipView.chaseZoom);
      camLocal.copy(_v1).applyQuaternion(shipLocalQuat).add(shipLocal);
      camLocalQuat.copy(shipLocalQuat);
      // Changing to the outside on the way goes straight to the chase position.
      const w = shipView.viewMode !== startView ? 1 : wasHover ? smootherstep01(k) : smootherstep01((t - 1.9) / (duration - 1.9));
      camLocal.lerp(standP, 1 - w);
      camLocalQuat.slerp(standQ, 1 - w);
      if (track) camLocalQuat.multiply(handheld(t, load * near, 0, _q2).slerp(_q1.identity(), smootherstep01((k - 0.55) / 0.45)));
      const r = camLocal.length(), least = planet.surfaceRadius(_v2.copy(camLocal).multiplyScalar(1 / Math.max(r, 1))) + 2.2;
      if (r < least) camLocal.copy(_v2).multiplyScalar(least);
    }
    planet.localPositionToWorld(camLocal, nav.pos);
    nav.quat.copy(planet.frameOrientation).multiply(camLocalQuat).normalize();
    // (out of a hover she is on her jets already, and flies off them)
    return { k, lift: wasHover ? 1 : load, drive: now[DRIVE], height: ship.hoverMode === 'high' ? 1e3 : now[Y] + (wasHover ? 2.4 : 0), airborne: !track || t > track.touchdown, inWorld: Boolean(track) && now[Y] < 3, worldShare: track ? 1 - smootherstep01((now[Y] - 3) / 8) : 0, shipLocal, shipWorld };
  }

  function finish() {
    shipView.parkedCamBlend = 1;
    shipView.parkedOrbitYaw = 0;
    shipView.parkedOrbitPitch = 0;
    shipView.parkedReach = 1;
    shipView.parkedHome = null;
    if (shipView.isCockpit()) {
      _v1.set(0, D.eyeY, D.eyeZ).applyQuaternion(shipWorldQuat).add(shipWorld);
    } else {
      // Flight applies zoom around the hull after navigation is placed.
      _v1.set(0, CHASE_MOUNT_Y, CHASE_MOUNT_Z).applyQuaternion(shipWorldQuat).add(shipWorld);
      ship.flightFormationBlend = 0;
    }
    nav.pos.copy(_v1);
    nav.quat.copy(shipWorldQuat);

    const v = track ? track.release : [0, 0, 0];
    frame.place(now[X], now[Y], now[Z], _v2, _q1);
    planet.localOffsetToWorld(_v2.set(v[0], v[1], v[2]).applyQuaternion(_q1), nav.vel);
  }

  return { duration, liftoffTime: track?.touchdown ?? 0, track, step, finish };
}
