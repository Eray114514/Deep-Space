import { portAltitude } from './station/sites.js';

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

// Kilometres at the 0/15/50/70/93/99/100th percentiles. Reuse the
// catalogue's original uniform draw so orbital identities and the order
// of sizes within a biome survive the projection. No new RNG calls.
const percentiles = [0, .15, .5, .7, .93, .99, 1];
const rockyRadii = {
  lush:   [1400, 2000, 2500, 3000, 3800, 4500, 5500],
  ocean:  [1600, 2100, 2800, 3300, 4100, 4700, 5500],
  desert: [1000, 1500, 2100, 2500, 3150, 3600, 3800],
  toxic:  [1200, 1900, 2700, 3100, 3800, 4400, 4800],
  lava:   [800, 1300, 2000, 2400, 3100, 3500, 3800],
  ice:    [600, 1000, 1600, 2000, 2700, 3200, 3500],
  barren: [500, 850, 1400, 1800, 2300, 2600, 2800],
};

function primaryRadius(body, spec) {
  if (spec.systemId === '0,0,0') {
    if (body.bodyId === 'planet-0') {
      return [1200, 2400, 2500, 3000, 4500].includes(trialRadius) ? trialRadius * 1000 : 2500000;
    }
    if (body.bodyId === 'planet-1') return 2800000;
  }
  const knots = rockyRadii[body.type];
  if (!knots) return body.radius * giantFactor(body.type);
  const lo = seedPlanetRadius(body.type, 0), hi = seedPlanetRadius(body.type, 1);
  if (body.radius < lo || body.radius > hi) return body.radius;
  const t = (body.radius - lo) / (hi - lo);
  let i = 1;
  while (t > percentiles[i]) i++;
  const weight = (t - percentiles[i - 1]) / (percentiles[i] - percentiles[i - 1]);
  return 1000 * (knots[i - 1] + weight * (knots[i] - knots[i - 1]));
}

// Gameplay gravity in g. The original mass draw is independent of size
// and is used by formation/climate, not a dynamical mass in SI units.
export function surfaceGravity(radius, isMoon, type) {
  if (type === 'gasGiant') return 21.5 / 9.81;
  if (type === 'iceGiant') return 12.5 / 9.81;
  const r = radius / 2500000;
  if (isMoon) return Math.max(.16, Math.min(.75, r * 1.15));
  const density = type === 'ice' ? .77 : type === 'ocean' ? .91 : 1;
  return Math.max(.32, Math.min(1.8, density * r ** .8));
}

// The moons of the small worlds are drawn this much farther out than they were sown, where they
// stand in the sky as moons do and not as a second ground. Their days stay as long as they were:
// whoever lands goes round with the moon, and only sees the sun and its planet go over. The
// giants fill the sky of their moons, and are meant to.
export const MOON_APART = 3;

export const ACTIVE_SCALE = Object.freeze({
  stellarFactor: 1, orbitFactor: 1, clearance: 100000, preserveSpeed: true, moonApart: MOON_APART,
  radiusFor(body, spec) {
    if (!body.isMoon) return primaryRadius(body, spec);
    const parent = spec.bodies.find(p => p.bodyId === body.parentId);
    if (!parent || giantFactor(parent.type) > 1) return body.radius * 9;
    return Math.min(body.radius * 9, primaryRadius(parent, spec) * .42);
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
  if (giantFactor(body.type) === 1 && !body.ringSystem?.present) return direction;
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
      // Keep the full disk and 3.1 R approach inside the local encounter.
      (giantFactor(body.type) > 1 ? 5 : 3.5) * body.radius);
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

// A moon goes round as fast as the weight of its planet asks for at the distance
// it is drawn at, which on these small worlds takes a day or two. The clock runs
// TIME_SCALE times too fast, though, and a landing has to keep up with the ground: hence the
// limit. The moons of home keep a slower one: Samos stays a moon that rises in the east.
const MOON_SPEED = 1200, HOME_MOON_SPEED = 400; // m/s
function moonPeriodHours(orbitRadius, planet, home) {
  const density = giantFactor(planet.type) > 1 ? 1300 : 5000;
  const free = Math.sqrt(3 * Math.PI / (6.6743e-11 * density) * (orbitRadius / planet.radius) ** 3);
  return Math.max(free, 2 * Math.PI * orbitRadius / (home ? HOME_MOON_SPEED : MOON_SPEED)) / 3600;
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
    return { ...body, seedRadius: body.radius, radius, ringSystem, orbit: { ...body.orbit } };
  });
  const result = { ...spec, stars, binaryOrbit, bodies };
  if (orbitFactor == null) return result; // radius-only comparison

  // Keep the catalogue order. Reserve the entire radial sweep at all phases,
  // including the outermost moon, before packing the next primary.
  let edge = stellarExtent(stars, binaryOrbit);
  for (const [index, planet] of bodies.entries()) {
    if (planet.isMoon) continue;
    const radialScale = planet.radius / spec.bodies[index].radius;
    const port = Math.max(portAltitude(spec.systemId, planet.bodyId), portAltitudes?.get(planet.bodyId) ?? 0);
    let extent = Math.max(outerRadius(planet), planet.radius + port), packed = extent;
    const apart = giantFactor(planet.type) > 1 ? 1 : profile.moonApart ?? 1;
    for (const moon of bodies) {
      if (moon.parentId !== planet.bodyId) continue;
      const orbit = moon.orbit, sown = Math.max(orbit.renderRadius * radialScale,
        (packed + clearance + moon.radius) / (1 - orbit.eccentricity));
      moveOrbit(moon, sown * apart, false); moon.orbit.apart = apart;
      if (profile.preserveSpeed) orbit.periodHours = moon.rotationPeriodHours = moonPeriodHours(sown, planet, spec.systemId === '0,0,0');
      packed = Math.max(packed, sown * (1 + orbit.eccentricity) + moon.radius);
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
