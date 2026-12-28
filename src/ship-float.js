// The ship as a boat. Open water is a surface the hull rests on, not a volume
// it flies through: a float pad replaces the tripod pad over deep water, and a
// parked hull rides the swell (heave from the mean surface under it, a little
// pitch and roll from the slope between bow, stern and the two wing roots).
//
// Ship-local space as in ship-landing.js: y = 0 cabin deck, -Z nose, +Y dorsal.

import * as THREE from 'three';

// Ship-local height of the resting waterline. The belly keel sits at about
// -1.6 m, so the hull draws about a metre and sits in the water rather than
// on it; the cabin deck stays dry and the deployed aft ramp, reaching
// -2.26 m, becomes a slipway into the water.
export const SHIP_WATERLINE_Y = -0.65;
// Still-water depth the whole footprint needs before the hull may float.
export const FLOAT_MIN_DEPTH = 2.4;

// [x, z] ship-local: bow, stern, port and starboard wing roots, centre.
const FLOAT_PROBES = Object.freeze([[0, -19], [0, 16], [-9, 6], [9, 6], [0, 0]]);
const PITCH_SPAN = 35;
const ROLL_SPAN = 18;
const MAX_TILT = 0.06;

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _v = new THREE.Vector3();
const _dir = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _heights = [0, 0, 0, 0, 0];

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

/** Water or a toxic sea: liquid the hull floats on and the pilot swims in. */
export function hasFloatableSea(planet) {
  return Boolean(planet?.hasLiquid
    && (planet.liquid === 'water' || planet.liquid === 'toxic')
    && Number.isFinite(planet.seaRadius));
}

/** Radial lift of the live surface above the mean sea radius at a point. */
export function seaLiftAt(planet, localPosition) {
  const sample = planet.sampleWaterSurface?.(localPosition, planet.weatherHours, { normal: false, open: true });
  return sample?.wet && Number.isFinite(sample.height) ? sample.height : 0;
}

/**
 * Mean lift of the live surface along a hull centred at `centreLocal` with its
 * bow toward `fwdLocal`: what a long hull rides, where one point would have it
 * chase every crest.
 */
export function hullSeaLift(planet, centreLocal, fwdLocal) {
  let sum = 2 * seaLiftAt(planet, centreLocal);
  sum += seaLiftAt(planet, _dir.copy(centreLocal).addScaledVector(fwdLocal, 16));
  sum += seaLiftAt(planet, _dir.copy(centreLocal).addScaledVector(fwdLocal, -16));
  return sum / 4;
}

// Live lift under each float probe of a level hull at `base`; returns the
// mean the hull rides (the centre counted twice).
function sampleFootprint(planet, base, levelQuat) {
  for (let i = 0; i < FLOAT_PROBES.length; i++) {
    const [x, z] = FLOAT_PROBES[i];
    _heights[i] = seaLiftAt(planet, _dir.set(x, 0, z).applyQuaternion(levelQuat).add(base));
  }
  return (_heights[0] + _heights[1] + _heights[2] + _heights[3] + 2 * _heights[4]) / 6;
}

/**
 * A level float pad at `candDir`, bow along `fwdHint`. Null when any part of
 * the footprint has less than FLOAT_MIN_DEPTH of water under it.
 */
export function evaluateFloatPad(planet, candDir, fwdHint, { horizonQuat }) {
  if (!hasFloatableSea(planet)) return null;
  const fwd = _v.copy(fwdHint).addScaledVector(candDir, -fwdHint.dot(candDir));
  if (fwd.lengthSq() < 1e-5) return null;
  fwd.normalize();
  const levelQuat = horizonQuat(candDir, fwd, new THREE.Quaternion());
  const base = candDir.clone().multiplyScalar(planet.seaRadius);
  for (const [x, z] of FLOAT_PROBES) {
    _dir.set(x, 0, z).applyQuaternion(levelQuat).add(base).normalize();
    if (planet.seaLevel - planet.height(_dir, planet.fullMaxFreq) < FLOAT_MIN_DEPTH) return null;
  }
  const lift = sampleFootprint(planet, base, levelQuat);
  const padLocal = candDir.clone().multiplyScalar(planet.seaRadius + lift - SHIP_WATERLINE_Y);
  return {
    landable: true,
    afloat: true,
    padLocal,
    padUniv: planet.localPositionToWorld(padLocal, new THREE.Vector3()),
    parkedLocalQuat: levelQuat,
    parkedWorldQuat: planet.frameOrientation.clone().multiply(levelQuat),
    gearOffsets: [0, 0, 0],
    slopeDeg: 0,
    rampDelta: 0,
    bumpLift: 0,
  };
}

/**
 * Rides a parked hull on the swell. `ship.parkedLocal` / `parkedLocalQuat` are
 * rewritten in place every frame, so the cabin walk, the ramp and the hull
 * collision all follow the same motion without knowing about it.
 */
export class ShipFloat {
  constructor() {
    this.planet = null;
    this.dir = new THREE.Vector3();
    this.levelQuat = new THREE.Quaternion();
    this.heave = 0;
    this.heaveVel = 0;
    this.pitch = 0;
    this.pitchVel = 0;
    this.roll = 0;
    this.rollVel = 0;
  }

  get active() { return !!this.planet; }

  begin(planet, padLocal, levelQuat) {
    this.planet = planet;
    this.dir.copy(padLocal).normalize();
    this.levelQuat.copy(levelQuat);
    this.heave = padLocal.length() + SHIP_WATERLINE_Y - planet.seaRadius;
    this.heaveVel = this.pitch = this.pitchVel = this.roll = this.rollVel = 0;
  }

  end() { this.planet = null; }

  // `heaveOnly` while a scripted landing or fly-in is still bringing the hull
  // down: the pad it is aiming for keeps to the sea's height, level, so the
  // hull meets the water where the water is when it arrives.
  update(dt, ship, { heaveOnly = false } = {}) {
    const planet = this.planet;
    if (!planet || !ship.parkedLocal || !ship.parkedLocalQuat || ship.parkedPlanet !== planet) return;
    const step = Math.min(Math.max(dt, 0), 0.05);
    if (step > 0) {
      const base = _v.copy(this.dir).multiplyScalar(planet.seaRadius);
      const mean = sampleFootprint(planet, base, this.levelQuat);
      const [bow, stern, port, starboard] = _heights;
      const pitchTarget = heaveOnly ? 0
        : clamp(Math.atan2(bow - stern, PITCH_SPAN) * 0.7, -MAX_TILT, MAX_TILT);
      const rollTarget = heaveOnly ? 0
        : clamp(Math.atan2(starboard - port, ROLL_SPAN) * 0.7, -MAX_TILT, MAX_TILT);
      // Slightly under-damped: a heavy hull lags the wave and settles after it.
      this.heaveVel += ((mean - this.heave) * 9.5 - this.heaveVel * 4.6) * step;
      this.heave += this.heaveVel * step;
      this.pitchVel += ((pitchTarget - this.pitch) * 6.0 - this.pitchVel * 3.4) * step;
      this.pitch += this.pitchVel * step;
      this.rollVel += ((rollTarget - this.roll) * 5.0 - this.rollVel * 3.0) * step;
      this.roll += this.rollVel * step;
    }
    ship.parkedLocal.copy(this.dir).multiplyScalar(planet.seaRadius + this.heave - SHIP_WATERLINE_Y);
    if (heaveOnly) return;
    ship.parkedLocalQuat.copy(this.levelQuat)
      .multiply(_q.setFromAxisAngle(X_AXIS, this.pitch))
      .multiply(_q.setFromAxisAngle(Z_AXIS, this.roll))
      .normalize();
  }
}
