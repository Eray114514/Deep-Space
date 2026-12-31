import { Vector3 } from 'three';
import { DRIVE, transitAccel } from './flight-drive.js';
import { t } from './i18n/index.js';
import { localName } from './i18n/names.js';

const delta = new Vector3(), relative = new Vector3(), normal = new Vector3(), probe = new Vector3();
const { cruiseLimit, transitLimit, deepLimit, bank } = DRIVE;

// A normal approach has a long, gentle final glide. Above that envelope
// reserve enough distance to step down through both faster speed bands.
export function approachLimit(distance) {
  const end = (transitLimit ** 2 - cruiseLimit ** 2) / (2 * transitAccel);
  return distance < end ? Math.sqrt(cruiseLimit ** 2 + 2 * transitAccel * distance)
    : Math.sqrt(transitLimit ** 2 + 2 * DRIVE.deepAccel * (distance - end));
}

// Keep fine trim below 30 km of remaining glide. Reach 32 km/s at
// 360 km instead of stretching the final crawl over 600 km. Blend in
// distance so the entry to the flare has no speed step.
export function surfaceApproachLimit(room) {
  if (room >= 360000) return approachLimit(room - 360000);
  const u = Math.max(0, Math.min(1, (room - 30000) / 150000));
  const slope = .051 + ((cruiseLimit - DRIVE.boostLimit) / 360000 - .051) * u * u * (3 - 2 * u);
  return DRIVE.boostLimit + Math.max(0, room) * slope;
}

function intersection(offset, axis, radius) {
  const along = offset.dot(axis);
  if (along <= 0) return Infinity;
  const h2 = radius * radius - (offset.lengthSq() - along * along);
  return h2 < 0 ? Infinity : Math.max(0, along - Math.sqrt(h2));
}

// All distances are measured along the actual velocity vector. A moving
// encounter is relevant within the braking horizon, not across a whole orbit.
function solidRange(body, axis, radius, speed, frame, timeScale) {
  const fixed = intersection(delta, axis, radius);
  if (!body.frameVelocity || body === frame || !timeScale || speed < 1) return fixed;
  relative.copy(axis).multiplyScalar(speed).addScaledVector(body.frameVelocity, -timeScale);
  if (frame?.frameVelocity) relative.addScaledVector(frame.frameVelocity, timeScale);
  const rate = relative.length();
  if (rate < 1) return fixed;
  const seconds = intersection(delta, relative.multiplyScalar(1 / rate), radius) / rate;
  return seconds < 6 ? Math.min(fixed, seconds * speed) : fixed;
}

// A world's sphere clears its highest summit, kilometres over its plains. Once
// at that height, walk on along the course to the ground or sea really there.
// A walk that runs out returns how far the way was found clear.
function groundRange(body, axis, radius, range) {
  if (!body.altitudeAt || body.deckTop || !(range < 20000)) return range;
  let t = range;
  for (let i = 0; i < 14; i++) {
    probe.copy(axis).multiplyScalar(t).sub(delta); // delta: ship to centre
    const r = probe.length();
    if (i && r > radius) return Infinity;
    const sea = body.hasLiquid && body.seaRadius ? r - body.seaRadius : Infinity;
    const height = Math.min(body.altitudeAt(probe), sea) - 60;
    if (height <= 0) return t;
    t += Math.max(60, height * .7);
  }
  return t;
}

// One reusable forecast per ship. Do not retain world objects after leaving G.
export class FlightCourse {
  constructor() {
    this.axis = new Vector3();
    this.world = null;
    this.reset();
  }

  reset() {
    // solid sets the pace of an arrival, wall is what she would really hit.
    this.solid = this.wall = this.entry = this.exit = this.ring = Infinity;
    this.solidName = this.giantName = this.reason = '';
    this.giantRadius = 0;
    this.departure = 0;
    this.port = false;
  }

  obstacle(distance, name, port = false, wall = distance) {
    this.wall = Math.min(this.wall, wall);
    if (distance >= this.solid) return;
    this.solid = distance;
    this.solidName = name;
    this.port = port;
  }

  sphere(nav, centre, radius, name, port = false) {
    delta.subVectors(centre, nav.pos);
    this.obstacle(intersection(delta, this.axis, radius), name, port);
  }

  pendingBodies(nav, frames, built) {
    for (const [id, frame] of frames) {
      if (built.has(id)) continue;
      const { type, radius, name } = frame.spec;
      if (type === 'gasGiant' || type === 'iceGiant') {
        this.giant(delta.subVectors(frame.position, nav.pos), radius, name);
      } else {
        this.sphere(nav, frame.position, type === 'blackHole' ? 2.85 * radius : radius + 13000, name);
      }
    }
  }

  giant(offset, radius, name) {
    const along = offset.dot(this.axis);
    const h2 = radius ** 2 - (offset.lengthSq() - along ** 2);
    if (h2 < 0) return;
    const half = Math.sqrt(h2);
    if (along + half <= 0) {
      // An outward chord can still be in the upper banks. Keep the final
      // seconds of the reveal at cloud speed on both sides of the datum.
      this.departure = Math.max(this.departure, along + half + bank);
      return;
    }
    if (along - half >= this.entry) return;
    this.entry = along - half;
    this.exit = along + half;
    this.giantRadius = radius;
    this.giantName = name;
  }

  scan(nav, axis, speed, bodies, frame, timeScale) {
    this.reset();
    this.axis.copy(axis);
    for (const body of bodies) {
      delta.subVectors(body.posUniv, nav.pos);
      if (body.ringSpec?.present && body.ringNormalLocal) {
        normal.copy(body.ringNormalLocal);
        if (body.frameOrientation) normal.applyQuaternion(body.frameOrientation);
        const slope = normal.dot(axis);
        const crossing = Math.abs(slope) < 1e-7 ? Infinity : normal.dot(delta) / slope;
        if (crossing >= 0 && crossing < this.ring) {
          const r = relative.copy(delta).addScaledVector(axis, -crossing).length();
          if (r >= body.ringSpec.innerR && r <= body.ringSpec.outerR) this.ring = crossing;
        }
      }
      if (!body.isGasGiant) {
        const radius = body.R + Math.max(body.hAmp ?? 0, body.deckTop ?? 0, 0) + 60;
        const range = solidRange(body, axis, radius, speed, frame, timeScale);
        // (the world she flies over sets its own pace by her height, and is only what she must not hit)
      this.obstacle(body === this.world ? Infinity : range, localName(body.name) || t('flight.solidBody'), false, groundRange(body, axis, radius, range));
        continue;
      }
      this.giant(delta, body.R, body.name);
    }
  }

  // Distances are signed, so the same function works for prediction and
  // integration. Respect both ends of a chord, including grazing passes.
  limitAt(travel, requested, record = false) {
    let limit = requested, reason = '';
    if (this.entry < Infinity && travel <= this.exit) {
      const remaining = this.entry - travel;
      // Original compact giants retain the 32 km/s crossing even on fast
      // command. Larger worlds have room for a faster interior.
      const ceiling = Math.min(transitLimit, cruiseLimit + Math.max(0, this.giantRadius - 1700000) * .06);
      const cap = remaining > 0 ? approachLimit(Math.max(0, remaining - bank))
        : Math.min(ceiling, approachLimit(Math.max(0, Math.min(-remaining, this.exit - travel) - bank)));
      if (cap < limit) {
        limit = cap;
        reason = remaining > 0 ? t('flight.cloudApproach') : cap > cruiseLimit ? t('flight.deepTransit') : t('flight.clouds');
      }
    }
    if (limit > cruiseLimit && (travel < this.departure ||
        (travel > this.exit && travel < this.exit + bank))) {
      limit = cruiseLimit;
      reason = t('flight.breakout');
    }
    const room = this.solid - travel - (this.port ? 8500 : DRIVE.takeover);
    const approach = !this.port ? surfaceApproachLimit(room)
      : room > 600000 ? approachLimit(room - 600000)
        : Math.min(cruiseLimit, DRIVE.boostLimit + Math.max(0, room) * .051);
    if (approach < limit) {
      limit = approach;
      reason = this.port ? t('flight.stationZone') : t('flight.surfaceApproach');
    }
    if (record) this.reason = reason;
    return limit;
  }
}

// Integrate with bounded substeps across speed bands and forecast boundaries.
// The same acceleration law feeds the HUD's forward simulation.
export function nextFieldSpeed(speed, target, dt, elapsed) {
  if (target < speed) {
    const rate = Math.max(DRIVE.fieldBrake, speed / 2,
      speed > transitLimit ? 1.15 * DRIVE.deepAccel : speed > cruiseLimit ? 1.15 * transitAccel : 0);
    return Math.max(target, speed - rate * dt);
  }
  const u = Math.min(1, elapsed / 2.8);
  const accel = speed < cruiseLimit - DRIVE.boostLimit ? DRIVE.fieldAccel * u * u * (3 - 2 * u)
    : speed < transitLimit - DRIVE.boostLimit ? transitAccel : DRIVE.deepAccel;
  return Math.min(target, speed + accel * dt);
}

export function estimateCourse(course, distance, field, hull, requested, elapsed) {
  if (!(distance > 0 && Number.isFinite(distance))) return 0;
  let travel = 0, time = 0;
  for (let i = 0; i < 600; i++) {
    const dt = .25;
    const target = course.limitAt(travel, requested) - DRIVE.boostLimit;
    const next = nextFieldSpeed(field, target, dt, elapsed + time);
    const speed = (next + field) * .5 + hull;
    if (travel + speed * dt >= distance) return time + (distance - travel) / speed;
    travel += speed * dt;
    time += dt;
    field = next;
    hull = Math.min(DRIVE.boostLimit, hull + DRIVE.boost * dt);
  }
  // For distant targets the extended middle section is steady cruise.
  return time + (distance - travel) / Math.max(1, field + hull);
}
