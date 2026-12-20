// Metres throughout. These draws are part of the seeded catalogue: the
// unscaled planet radius also affects moon count and subsequent RNG draws.
export function seedPlanetRadius(type, sample) {
  if (type === 'gasGiant') return 850000 + sample * 850000;
  if (type === 'iceGiant') return 620000 + sample * 520000;
  return 160000 + sample * 240000;
}

export function seedMoonRadius(giant, sample) {
  return giant ? 36000 + sample * 110000 : 28000 + sample * 72000;
}

export const SEED_ORBIT_CAP = 4.2e9;

// This envelope is used for flight / rendering, not the visible cloud top.
export const GIANT_ATMOSPHERE_RATIO = 0.38;
// Global pressure and storm positions are angular. Noise, scattering and
// lightning near the observer use a fixed physical reference length.
export const WEATHER_LENGTH = 1600000;
export const LIGHT_FADE_WIDTH = 3e9;
export const DISK_FADE_WIDTH = 2.5e9;
export const DEFAULT_FADE_END = 9e9;

// Keep an active system lit all the way to its outermost satellite. The
// separate approach threshold is for an unbuilt, incoming system.
export function lightFadeEnd(spec) {
  return Math.max(DEFAULT_FADE_END, (spec.orbitalExtent ?? 0) + 2 * DISK_FADE_WIDTH);
}

// Applied after authored tuning, before the ephemeris and star map diverge.
export function giantFactor(type) {
  return type === 'gasGiant' ? 10 : type === 'iceGiant' ? 8.5 : 1;
}

// Restrict the comparison fixture to the local game server. Projecting
// here also moves the moon, its ephemeris and the system map together.
const trialRadius = globalThis.__NMS_DEV_SERVER__ &&
  Number(new URLSearchParams(globalThis.location?.search).get('rheaKm'));

export const ACTIVE_SCALE = Object.freeze({
  stellarFactor: 1, orbitFactor: 1, clearance: 100000, preserveSpeed: true,
  radiusFor(body, spec) {
    if (trialRadius && spec.systemId === '0,0,0' && body.bodyId === 'planet-0'
        && [1200, 2400, 3000, 4500].includes(trialRadius)) return trialRadius * 1000;
    if (!body.isMoon) return body.radius * giantFactor(body.type);
    const parent = spec.bodies.find(p => p.bodyId === body.parentId);
    return body.radius * (giantFactor(parent?.type) > 1 ? 9 : 1);
  },
});

// At 52 degrees vertical FOV, a sphere at 2.65 R fills 84% of the
// frame. Keep the reveal independent of the G drive's braking profile.
export function arrivalRadius(type, radius, factor) {
  return giantFactor(type) > 1 ? 2.65 * radius : factor * radius;
}

// Keep the arrival outside the debris sheet, even if the sun is on
// the equator. The spin axis is local Y tilted about world Z.
export function frameGiantArrival(direction, body) {
  if (giantFactor(body.type) === 1) return direction;
  const tilt = body.axialTilt || 0;
  const pole = direction.clone().set(-Math.sin(tilt), Math.cos(tilt), 0);
  const latitude = direction.dot(pole);
  if (Math.abs(latitude) < .36) {
    direction.addScaledVector(pole, -latitude).normalize()
      .multiplyScalar(Math.sqrt(1 - .36 ** 2)).addScaledVector(pole, latitude < 0 ? -.36 : .36);
  }
  return direction;
}

// A nearby star can be closer than the host at the outermost orbit.
// Only retain a local encounter, never the entire orbital envelope.
export function inBodyEncounter(system, position) {
  for (const frame of system.frames.values()) {
    const body = frame.spec;
    const reach = Math.max((body.satelliteExtent ?? outerRadius(body)) + 150000,
      (giantFactor(body.type) > 1 ? 5 : 2.1) * body.radius);
    if (frame.position.distanceToSquared(position) < reach * reach) return true;
  }
  return false;
}

export function outerRadius(body) {
  return body.ringSystem?.present ? body.radius * body.ringSystem.outerRadiusRatio : body.radius;
}

export function stellarExtent(stars, binaryOrbit) {
  if (!binaryOrbit) return stars[0].radiusRender;
  const [a, b] = stars;
  const apocentre = binaryOrbit.renderRadius * (1 + binaryOrbit.eccentricity);
  const unit = apocentre / (a.massSolar + b.massSolar);
  return Math.max(a.radiusRender + unit * b.massSolar, b.radiusRender + unit * a.massSolar);
}

// Preserve AU, climate and random identity. Optionally keep the same linear
// orbital speed instead of compressing a longer path into the old period.
function moveOrbit(body, radius, preserveSpeed) {
  const orbit = body.orbit;
  if (preserveSpeed && radius !== orbit.renderRadius) {
    orbit.periodHours *= radius / orbit.renderRadius;
    if (body.tidallyLocked) body.rotationPeriodHours = orbit.periodHours;
  }
  orbit.renderRadius = radius;
}

export function projectSystemScale(spec, profile) {
  // Isolated material previews can supply a body without an ephemeris.
  if (!profile || spec.isBlackHoleSystem || !spec.stars?.length) return spec;
  const { radiusFor, stellarFactor, orbitFactor, clearance, portAltitudes } = profile;
  const stars = spec.stars.map(star => ({ ...star,
    radiusRender: star.radiusRender * (star.spectral === 'D' ? 1 : stellarFactor) }));
  const binaryOrbit = spec.binaryOrbit && { ...spec.binaryOrbit };
  if (binaryOrbit && orbitFactor) {
    moveOrbit({ orbit: binaryOrbit }, binaryOrbit.renderRadius * orbitFactor, profile.preserveSpeed);
  }
  const bodies = spec.bodies.map(body => {
    const radius = radiusFor(body, spec);
    if (!(radius > 0 && Number.isFinite(radius))) throw new RangeError('Invalid radius for ' + body.bodyId);
    const ringSystem = body.ringSystem && { ...body.ringSystem,
      rocheRadius: body.ringSystem.rocheRadius * (radius / body.radius) };
    return { ...body, radius, ringSystem, orbit: { ...body.orbit } };
  });
  const result = { ...spec, stars, binaryOrbit, bodies };
  if (orbitFactor == null) return result; // radius-only comparison

  // Keep the catalogue order. Reserve the entire radial sweep at all phases,
  // including the outermost moon, before packing the next primary.
  let edge = stellarExtent(stars, binaryOrbit);
  for (const [index, planet] of bodies.entries()) {
    if (planet.isMoon) continue;
    const radialScale = planet.radius / spec.bodies[index].radius;
    const port = portAltitudes?.get(planet.bodyId) ?? 0;
    let extent = Math.max(outerRadius(planet), planet.radius + port);
    for (const moon of bodies) {
      if (moon.parentId !== planet.bodyId) continue;
      const orbit = moon.orbit;
      moveOrbit(moon, Math.max(orbit.renderRadius * radialScale,
        (extent + clearance + moon.radius) / (1 - orbit.eccentricity)), profile.preserveSpeed);
      extent = Math.max(extent, orbit.renderRadius * (1 + orbit.eccentricity) + moon.radius);
    }
    // Keep ownership throughout a trip from the outer moons to the
    // parent, including empty space between individual encounters.
    planet.satelliteExtent = extent;
    const orbit = planet.orbit;
    moveOrbit(planet, Math.max(orbit.renderRadius * orbitFactor,
      (edge + clearance + extent) / (1 - orbit.eccentricity)), profile.preserveSpeed);
    edge = Math.max(edge, orbit.renderRadius * (1 + orbit.eccentricity) + extent);
  }
  result.orbitalExtent = edge;
  return result;
}
