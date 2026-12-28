import { Vector3 } from 'three';
import { stormAxisAt } from './giant-weather.js';
import { t } from './i18n/index.js';
import { localName } from './i18n/names.js';

// Keep a route body-relative through preview, deferred construction and
// the warp. Never retain a live object from the departure system.
export function arrivalOptions(body, systemId, sites, ports) {
  if (!body || body.type === 'blackHole') return [];
  const giant = body.type === 'gasGiant' || body.type === 'iceGiant';
  const ring = !body.isMoon && body.ringSystem?.present;
  const options = [
    { kind: 'disk', label: ring ? t('dest.diskRing') : t('dest.disk') },
    { kind: 'low', label: giant ? t('dest.cloudTops') : t('dest.low') },
  ];
  if (giant) options.push({ kind: 'storm', label: t('dest.storm') }, { kind: 'dayStorm', label: t('dest.dayStorm') });
  if (ring) options.push({ kind: 'gap', label: t('dest.gap') });
  const site = sites.find(s => s.systemId === systemId && s.bodyId === body.bodyId && s.landingZone?.enabled);
  if (site) options.push({ kind: 'site', label: site.anchor === 'surface' ? t('dest.base') : t('dest.city'),
    normal: site.landingZone.normal });
  for (const { site: port } of ports) {
    options.push({ kind: 'port', label: t('dest.port', { name: localName(port.name) }), portId: port.id });
  }
  options.push({ kind: 'coordinates', label: t('dest.coordinates') });
  return options;
}

export function coordinateAxis(latitude, longitude) {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  const lat = latitude * Math.PI / 180, lon = longitude * Math.PI / 180;
  // east is the way the ground turns, where the sun comes up
  return new Vector3(Math.cos(lat) * Math.cos(lon), Math.sin(lat), -Math.cos(lat) * Math.sin(lon));
}

// Compute the protected stand-off at the end of the flight. Re-evaluate
// at handover so spin and weather drift do not move a landmark off axis.
export function resolveStorm(planet, hours) {
  const sun = planet.sunDirWorld.clone().applyQuaternion(planet.orientationAt(hours).invert());
  let best = -Infinity, index = 0;
  for (const [i, storm] of planet.environment.weather.storms.entries()) {
    const mu = stormAxisAt(storm, hours).dot(sun);
    const score = Math.min(.65, mu) + storm.size * 2;
    if (score > best) { best = score; index = i; }
  }
  return index;
}

export function arrivalOffset(planet, target, preferred, ports, hours) {
  const { R, isGasGiant, ringSpec } = planet;
  const orientation = planet.orientationAt(hours);
  const clearance = isGasGiant ? 95000 : Math.max(14000, (planet.hAmp || 0) * 1.8);
  let axis, height = clearance;
  switch (target.kind) {
    case 'low':
      axis = preferred.clone().normalize();
      if (ringSpec?.present) {
        const pole = planet.ringNormalLocal.clone().applyQuaternion(orientation);
        const dot = axis.dot(pole);
        if (Math.abs(dot) < .25) axis.addScaledVector(pole, dot < 0 ? -.38 : .38).normalize();
      }
      return axis.multiplyScalar(R + (isGasGiant ? clearance : Math.max(60000, planet.atmoHeight || 0, clearance)));
    case 'gap': {
      if (!ringSpec?.present) return null;
      const pole = planet.ringNormalLocal.clone().applyQuaternion(orientation);
      axis = preferred.clone().projectOnPlane(pole);
      if (axis.lengthSq() < 1e-8) axis.set(1, 0, 0).applyQuaternion(orientation).projectOnPlane(pole);
      return axis.normalize().multiplyScalar(ringSpec.innerR + ringSpec.gaps[0] * (ringSpec.outerR - ringSpec.innerR));
    }
    case 'dayStorm':
    case 'storm': {
      const storm = planet.environment?.weather.storms[target.index ?? 0];
      if (!storm) return null;
      axis = stormAxisAt(storm, hours);
      // Frame the vortex before descent. A fixed cloud-top altitude
      // put the entire viewport inside one bank on larger worlds.
      height = Math.max(clearance, R * storm.size * 2.4);
      break;
    }
    case 'site':
      axis = new Vector3().fromArray(target.normal).normalize();
      if (isGasGiant) height += planet.atmoHeight * .52;
      break;
    case 'port': {
      const port = ports.find(p => p.site.id === target.portId && p.planet === planet);
      if (!port) return null;
      axis = port.posUniv.clone().sub(planet.posUniv).applyQuaternion(planet.frameOrientation.clone().invert()).normalize();
      height = port.site.altitude + 106000;
      break;
    }
    case 'coordinates':
      axis = coordinateAxis(target.latitude, target.longitude);
      break;
    default: return null;
  }
  return axis?.applyQuaternion(orientation).multiplyScalar(R + height) ?? null;
}
