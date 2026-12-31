import { Vector3 } from 'three';
import { orbitalPosition } from './astronomy.js';
import { frameGiantArrival, outerRadius } from './universe-scale.js';

// Distances in this module are in metres, relative to the moving target.
// The same star/planet ephemeris exists before the renderer builds any mesh.
// A ship leaving `home` moves with it at first, so its moons and its parent
// only sweep the distance they cover in that frame.
export function approachObstacles(system, target, leadHours, home = null) {
  const obstacles = [];
  const origin = system.frames.get(target.bodyId).position;
  const endTime = system.universe.timeHours + leadHours;
  const end = system.positionAt(target.bodyId, endTime);
  const family = body => body.parentId || body.bodyId;
  const drift = home && family(home) !== family(target) && system.positionAt(home.bodyId, endTime).sub(end)
    .sub(system.frames.get(home.bodyId).position).add(origin);
  for (const [id, frame] of system.frames) {
    if (id === target.bodyId || id === home?.bodyId) continue;
    const center = frame.position.clone().sub(origin);
    const future = system.positionAt(id, endTime).sub(end);
    if (drift && family(frame.spec) === family(home)) future.sub(drift);
    // Include a moving satellite's sweep, without inflating a nearby
    // parent by its common heliocentric velocity.
    const radius = outerRadius(frame.spec) + 32000;
    const motion = center.distanceTo(future);
    obstacles.push({ center: center.lerp(future, .5), radius: radius + motion * .5 });
  }
  for (const [i, star] of system.starViews.entries()) {
    obstacles.push({ center: star.positionUniv.clone().sub(origin), radius: star.spec.radiusRender * 1.55, star: i });
  }
  for (const port of system.ports) {
    obstacles.push({ center: port.posUniv.clone().sub(origin), radius: 30000 });
  }
  return obstacles;
}

/** Where star `i` of a system stands at another hour: two of them go round each other. */
export function starAt(system, i, hours, out = new Vector3()) {
  const { starViews: stars, universe } = system, { binaryOrbit } = system.spec || {};
  out.copy(stars[i].positionUniv);
  if (!binaryOrbit || stars.length !== 2) return out;
  const share = (i ? 1 : -1) * stars[1 - i].spec.massSolar / (stars[0].spec.massSolar + stars[1].spec.massSolar);
  return out.addScaledVector(orbitalPosition(binaryOrbit, hours, new Vector3()).sub(orbitalPosition(binaryOrbit, universe.timeHours, new Vector3())), share);
}

// Project the entire outer circle against each frustum side plane.
// The near edge of a tilted ring is closer than the centre of its disk.
export function ringDistance(direction, pole, radius, fov, aspect) {
  const y = Math.tan(fov * Math.PI / 360) * .93;
  const right = new Vector3(direction.z, 0, -direction.x);
  if (right.lengthSq() < 1e-10) right.set(1, 0, 0);
  right.normalize();
  const up = direction.clone().cross(right);
  const side = (axis, extent) => {
    const dot = Math.abs(direction.dot(pole)) - Math.abs(axis.dot(pole)) / extent;
    return Math.sqrt(Math.max(0, 1 + 1 / (extent * extent) - dot * dot));
  };
  return radius * Math.max(side(right, y * aspect), side(up, y));
}

// Check the full reveal chord, not just its end. Prefer some terminator
// relief over backlighting the camera with the sun directly behind it.
export function revealOffset(planet, preferred, light, base, obstacles, fov, aspect) {
  const body = planet.spec;
  const pole = planet.ringSpec?.present && planet.ringNormalLocal?.clone().applyQuaternion(planet.frameOrientation);
  let best = null, score = -Infinity;
  for (let i = 0; i <= 96; i++) {
    const y = (i - .5) / 48 - 1, r = Math.sqrt(Math.max(0, 1 - y * y));
    const angle = i * 2.39996323;
    const dir = i ? new Vector3(r * Math.cos(angle), y, r * Math.sin(angle)) : preferred.clone().normalize();
    frameGiantArrival(dir, body);
    if (pole && Math.abs(dir.dot(pole)) < .24) continue;
    const distance = pole ? Math.max(base, ringDistance(dir, pole, planet.ringSpec.outerR, fov, aspect)) : base;
    const sun = dir.dot(light);
    let quality = .35 * dir.dot(preferred) - Math.abs(sun - .74) - .3 * (distance / base - 1);
    for (const { center, radius } of obstacles) {
      const z = center.dot(dir);
      const t = Math.max(0, Math.min(10 * distance, z));
      const miss2 = center.lengthSq() + t * (t - 2 * z);
      if (miss2 < radius * radius) {
        // A foreground occluder is undesirable. Occupying it is worse.
        quality -= z + radius < distance ? 2 : 20;
      }
      // Nor may a moon that circles this close loom beside its planet: it would
      // swing across the picture in the last second and look out of place.
      const range = Math.sqrt(center.lengthSq() + distance * (distance - 2 * z));
      const looms = radius / Math.max(range, radius) * distance / body.radius;
      quality -= 1.2 * Math.max(0, Math.min(1, (looms - .24) / .4)) * (z < distance ? 1 : .6);
    }
    if (quality > score) { best = dir.multiplyScalar(distance); score = quality; }
  }
  return best;
}

