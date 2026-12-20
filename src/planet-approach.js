import { Vector3 } from 'three';
import { frameGiantArrival, outerRadius } from './universe-scale.js';

// Distances in this module are in metres, relative to the moving target.
// The same star/planet ephemeris exists before the renderer builds any mesh.
export function approachObstacles(system, target, leadHours) {
  const obstacles = [];
  const origin = system.frames.get(target.bodyId).position;
  const endTime = system.universe.timeHours + leadHours;
  const end = system.positionAt(target.bodyId, endTime);
  for (const [id, frame] of system.frames) {
    if (id === target.bodyId) continue;
    const center = frame.position.clone().sub(origin);
    const future = system.positionAt(id, endTime).sub(end);
    // Include a moving satellite's sweep, without inflating a nearby
    // parent by its common heliocentric velocity.
    const radius = outerRadius(frame.spec) + 32000;
    const motion = center.distanceTo(future);
    obstacles.push({ center: center.lerp(future, .5), radius: radius + motion * .5 });
  }
  for (const star of system.starViews) {
    obstacles.push({ center: star.positionUniv.clone().sub(origin), radius: star.spec.radiusRender * 1.55 });
  }
  for (const port of system.ports) {
    obstacles.push({ center: port.posUniv.clone().sub(origin), radius: 30000 });
  }
  return obstacles;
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
    }
    if (quality > score) { best = dir.multiplyScalar(distance); score = quality; }
  }
  return best;
}

// Insert a bypass at the closest approach to each obstruction. Re-test
// both legs, including the target itself when departing its night side.
export function approachPath(start, end, obstacles) {
  const points = [start, end];
  for (const { center, radius } of obstacles) {
    if (end.distanceToSquared(center) < radius ** 2) return null;
    if (start.distanceToSquared(center) < radius ** 2) {
      const up = start.clone().sub(center);
      if (!up.lengthSq()) up.copy(end).sub(center);
      points.splice(1, 0, center.clone().addScaledVector(up.normalize(), radius * 1.15));
      break;
    }
  }
  const ray = new Vector3(), normal = new Vector3();
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    ray.subVectors(b, a);
    const length = ray.length();
    if (length < 1) continue;
    ray.divideScalar(length);
    for (const { center, radius } of obstacles) {
      const along = normal.subVectors(center, a).dot(ray);
      if (along <= 0 || along >= length) continue;
      normal.multiplyScalar(-1).addScaledVector(ray, along);
      if (normal.lengthSq() >= radius ** 2) continue;
      if (points.length >= 32) return null;
      if (normal.lengthSq() < 1) {
        normal.set(0, 1, 0);
        if (Math.abs(ray.y) > .9) normal.set(1, 0, 0);
        normal.projectOnPlane(ray);
      }
      points.splice(i, 0, center.clone().addScaledVector(normal.normalize(), radius * 1.35));
      i--;
      break;
    }
  }
  const lengths = points.map((p, i) => i ? p.distanceTo(points[i - 1]) : 0);
  const total = lengths.reduce((a, b) => a + b, 0);
  // Ease in apparent size on long routes. A linear position tween used
  // to cover almost the entire visible approach in its last few frames.
  const scale = Math.max(1, end.length() * 2);
  const growth = Math.log1p(total / scale);
  return (t, out) => {
    if (t <= 0) return out.copy(start);
    let remaining = scale * Math.expm1(growth * (1 - t));
    for (let i = points.length - 1; i > 0; i--) {
      if (remaining <= lengths[i]) return out.lerpVectors(points[i], points[i - 1], remaining / (lengths[i] || 1));
      remaining -= lengths[i];
    }
    return out.copy(start);
  };
}
