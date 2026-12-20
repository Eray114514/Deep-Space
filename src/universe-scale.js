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
export const LIGHT_FADE_WIDTH = 3e9;
export const DISK_FADE_WIDTH = 2.5e9;
export const DEFAULT_FADE_END = 9e9;

// Keep an active system lit all the way to its outermost satellite. The
// separate approach threshold is for an unbuilt, incoming system.
export function lightFadeEnd(spec) {
  return Math.max(DEFAULT_FADE_END, (spec.orbitalExtent ?? 0) + 2 * DISK_FADE_WIDTH);
}

// No reprojection by default. Change only after drive, arrival and save
// migration are ready. A profile is applied once, AFTER authored tuning.
export const ACTIVE_SCALE = null;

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
  if (!profile || spec.isBlackHoleSystem) return spec;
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
    const orbit = planet.orbit;
    moveOrbit(planet, Math.max(orbit.renderRadius * orbitFactor,
      (edge + clearance + extent) / (1 - orbit.eccentricity)), profile.preserveSpeed);
    edge = Math.max(edge, orbit.renderRadius * (1 + orbit.eccentricity) + extent);
  }
  result.orbitalExtent = edge;
  return result;
}
