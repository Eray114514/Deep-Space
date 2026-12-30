import * as THREE from 'three';
import { smoothstep } from './noise.js';
import { GiantInterior } from './giant-interior.js';
import { GiantWeather } from './giant-weather.js';
import { WEATHER_LENGTH } from './universe-scale.js';
import { makeRng } from './rng.js';

// Signed height is measured from the reference radius. The visible bank
// can deviate from it by kilometres. Neither one is a collision surface.
// Use directions, not longitude, so both poles and the date line are regular.
export class GiantEnvironment {
  constructor(seed, type, radius, temperature) {
    this.radius = radius;
    this.localLength = Math.min(WEATHER_LENGTH, radius);
    this.bankLength = Math.sqrt(radius * this.localLength);
    this.ice = type === 'iceGiant';
    this.seed = makeRng(seed + ':giant-weather')() * 6.28318530718;
    this.weather = new GiantWeather(seed, this.ice, temperature);
    this.climate = this.weather.climate;
    this.interior = new GiantInterior(seed, radius);
    this.exitPoint = new THREE.Vector3();
    this.exitWeather = {};
    this.setTime(0);
  }

  upWeight(height) {
    return smoothstep(0.47, 0.92, 1 + height / this.radius);
  }

  setTime(hours) {
    this.weather.setTime(hours);
    this.phase = this.seed + (hours * 0.27) % (2 * Math.PI);
  }

  // Ship windows, hull, and exposure use the same local light as
  // the medium. Deep scattering is isotropic, even across the centre.
  lightInterior(frame, air) {
    const k = 1 - air.sunlight;
    if (k <= 0) return;
    frame.keyIntensity *= air.sunlight;
    frame.sunIntensity *= air.sunlight;
    frame.sunVisibility *= air.sunlight;
    frame.moonIntensity *= air.sunlight;
    frame.planetShine.multiplyScalar(air.sunlight);
    const skylight = frame.day * smoothstep(-.018, -.002, air.height / this.radius);
    frame.day *= air.sunlight;
    const heat = air.heat;
    const fill = this.fill ??= new THREE.Color();
    const core = smoothstep(.68, .99, -air.height / this.radius);
    // Embers of this world's own colour, and at the heart of it white heat
    const { ember, veilTint: veil } = this.climate, warm = heat * (.40 - .12 * core), white = .5 * heat * core;
    fill.setRGB(.014 + .025 * veil[0] + warm * ember[0] + white * (this.ice ? .55 : 1),
      .028 + .035 * veil[1] + warm * ember[1] + white * (this.ice ? .64 : .56),
      .062 + .05 * veil[2] + warm * ember[2] + white * (this.ice ? .9 : .22));
    fill.r += .32 * air.flash;
    fill.g += .54 * air.flash;
    fill.b += .95 * air.flash;
    // A shadowed cloud still scatters daylight around the windows.
    if (skylight > 0) fill.lerp(frame.skyHorizon, .66 * skylight);
    frame.shadowTint.lerp(fill, k);
    frame.groundBounce.lerp(fill, k);
    frame.skyZenith.lerp(fill, k);
    frame.skyHorizon.lerp(fill, k);
  }

  sample(local, direction, out = {}) {
    const R = this.radius;
    const r = local.length();
    const f = r / R;
    const inv = 1 / Math.max(r, 1);
    const x = local.x * inv, y = local.y * inv, z = local.z * inv;
    const influence = smoothstep(.65, .98, f);
    const cloudOffset = this.weather.sample(x, y, z, out) * smoothstep(.86, .98, f);
    out.eye *= influence;
    out.vorticity *= influence;
    if (!influence) out.storm = null;
    out.height = r - R;
    out.cloudHeight = out.height - R * cloudOffset;
    const h = out.cloudHeight / R;
    out.layer = h > 0.06 ? 'orbit' : h > 0.008 ? 'haze' : h > -0.015 ? 'cloud'
      : f > 0.82 ? 'storm' : f > 0.23 ? 'deep' : 'core';
    out.upWeight = this.upWeight(out.height);
    out.immersion = 1 - smoothstep(-0.006, 0.018, h);
    out.density = 1 + (out.density - 1) * influence;
    out.extinction = out.immersion * 175 * out.density / this.bankLength
      + (1 - smoothstep(0.6, 0.99, f)) * 120 / this.localLength;
    out.sunlight = smoothstep(-0.022, 0.005, h);
    out.wind.multiplyScalar((this.ice ? 330 : 185) * influence * (1 - smoothstep(0, .055, h)));
    this.interior.sample(local, out);
    out.exit = direction && out.cloudHeight < 0
      ? this.cloudExit(local, direction, R * (1 + cloudOffset)) : null;
    return out;
  }

  // The receiving hemisphere can have a different deck height. Correct
  // the chord at its far end without changing the ship's local telemetry.
  cloudExit(local, direction, datum) {
    let path = distanceToExit(local, direction, datum);
    if (path === null) return null;
    const speed = direction.length();
    const b = local.dot(direction) / speed;
    const axis = this.exitPoint;
    for (let i = 0; i < 2; i++) {
      axis.copy(local).addScaledVector(direction, path / speed).normalize();
      const offset = this.weather.sample(axis.x, axis.y, axis.z, this.exitWeather);
      const radius = this.radius * (1 + offset);
      if (Math.abs(radius - datum) < 1) break;
      // A lower distant deck need not enclose the starting point.
      // Retain the local estimate for grazing paths with no far root.
      const disc = b * b + radius * radius - local.lengthSq();
      const chord = Math.sqrt(Math.max(0, disc));
      if (disc <= 0 || chord <= b) break;
      path = chord - b;
      datum = radius;
    }
    return path;
  }
}

// Normalise a velocity as well as a direction. The positive root measures
// the remaining path inside a sphere, including at the exact centre.
export function distanceToExit(local, direction, radius) {
  const d = direction.length();
  const inside = radius * radius - local.lengthSq();
  if (d < 1e-8 || inside < 0) return null;
  const b = local.dot(direction) / d;
  return Math.sqrt(b * b + inside) - b;
}

// G ignores the gaseous datum. Retain the normal terrain handover for a
// solid reference body and protect smaller obstacles along the actual ray.
export function driveClearance(body, altitude) {
  return body?.isGasGiant ? Infinity : altitude;
}

// The outer ring can lie beyond the usual synchronous flight frame, or
// closer to a moon. A stationary pilot must not sweep through local debris
// at the giant's equatorial rotation speed. Use the actual belt plane.
export function giantRingFrame(bodies, eye, margin = 80000) {
  for (const body of bodies) {
    const ring = body.ringSpec;
    if (!body.isGasGiant || !ring?.present || body.group?.visible === false) continue;
    if (eye.distanceToSquared(body.posUniv) > (ring.outerR + 2 * margin) ** 2) continue;
    body.worldPositionToLocal(eye, toBody);
    const height = toBody.dot(body.ringNormalLocal);
    if (Math.abs(height) > margin) continue;
    const r2 = toBody.lengthSq() - height * height;
    if (r2 >= (ring.innerR - margin) ** 2 && r2 <= (ring.outerR + margin) ** 2) return body;
  }
  return null;
}

// At the accelerated ephemeris rate the storm can rotate well off the
// bow before the usual low-orbit frame takes over. A moon off the beam
// must not tow the ship away. Match the same local frame only on a G
// course through the visible disk, never select or steer toward a vortex.
export function giantCruiseFrame(bodies, nearest, eye, heading) {
  const giant = nearest?.isGasGiant ? nearest : nearest?.parentPlanet;
  if (!giant?.isGasGiant || giant.group?.visible === false) return null;
  if (nearest !== giant && eye.distanceTo(nearest.posUniv)
      < nearest.R + Math.max(nearest.R * 1.05, 1.5 * (nearest.atmoHeight || 0))) return null;
  const r = giant.R;
  const delta = toBody.subVectors(giant.posUniv, eye);
  const d2 = delta.lengthSq();
  const along = delta.dot(heading);
  // The full-ring arrival can be beyond the old five-radius handoff.
  const reach = giant.ringSpec?.present ? Math.max(5 * r, 2.5 * giant.ringSpec.outerR) : 5 * r;
  if (d2 > reach * reach || d2 <= r * r || along <= 0) return null;
  const chord2 = r * r - delta.addScaledVector(heading, -along).lengthSq();
  if (chord2 <= 0) return null;
  const distance = along - Math.sqrt(chord2);
  return solidInCorridor(bodies, null, eye, heading, distance) ? null : giant;
}

const toBody = new THREE.Vector3();
export function solidInCorridor(bodies, reference, eye, axis, distance) {
  for (const body of bodies) {
    if (body === reference || body.isGasGiant || body.group?.visible === false) continue;
    const bound = body.R + Math.max(body.hAmp ?? 0, body.deckTop ?? 0, 0) + 60;
    toBody.subVectors(body.posUniv, eye);
    const along = toBody.dot(axis);
    if (along <= 0 || along > distance + bound) continue;
    if (toBody.addScaledVector(axis, -Math.min(distance, along)).lengthSq() <= bound * bound) return body;
  }
  return null;
}
