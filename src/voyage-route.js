// Where a voyage goes, in terms of the live star system. The flight law in
// voyage.js knows neither planets nor ports.
import { Vector3 } from 'three';
import { orientationAt } from './astronomy.js';
import { arrivalOffset, resolveStorm } from './arrival-target.js';
import { approachObstacles, revealOffset } from './planet-approach.js';
import { arrivalRadius } from './universe-scale.js';
import { planVoyage } from './voyage.js';

export const ARRIVAL_FACTOR = 2.65;
const PORT_GATE = 140000, PORT_SPEED = 14000;
const _aim = new Vector3();

// The body the ship is moving with: the nearest one, measured in body radii.
function departureBody(system, position) {
  let best = null, nearest = 10;
  for (const body of system.planets) {
    const ratio = system.frames.get(body.bodyId).position.distanceTo(position) / body.R;
    if (ratio < nearest) { best = body; nearest = ratio; }
  }
  return best;
}

function groundBelow(body, position) {
  if (body.isGasGiant || !body.surfaceRadius) return body.R;
  const up = body.worldPositionToLocal(position, new Vector3());
  return up.length() > body.R * 1.2 ? body.R : body.surfaceRadius(up.normalize());
}

/**
 * world: { system, hours(), scale, speed?(), lens() → { fov, aspect }, exit?(nav) → corridor | null | false }
 * goal:  { body, destination } with an optional destination from arrival-target.js,
 *        { hole, direction(from), distance } or { port, gate(out) }
 *
 * After a failed plan `reason` is 'structure', 'near', 'blocked' or 'gone'.
 */
export function createRoute(world, goal) {
  const { system } = world, { port } = goal;
  const target = goal.body || goal.hole || port.planet;
  const place = id => system.frames.get(id).position;
  const hoursIn = seconds => world.hours() + seconds * world.scale / 3600;
  let origin = null;

  const route = {
    goal, target, port, reason: null, aim: null,
    clock: () => world.hours() * 3600 / world.scale,
    anchor: out => out.copy(port ? port.posUniv : place(target.bodyId)),
    home: out => origin && (port || origin !== target) ? out.copy(place(origin.bodyId)) : null,
    ready: () => !!port || target.group?.visible !== false,
    // How far the ground at either end turns in that time. The gate of a
    // port already follows its yard.
    turn(end, seconds, out) {
      const spec = end === 'home' ? origin?.spec : !port && target.spec;
      if (!spec) return out.identity();
      orientationAt(spec, hoursIn(seconds), out);
      return out.multiply(orientationAt(spec, world.hours()).invert());
    },
    plan(nav) {
      route.reason = null;
      origin = departureBody(system, nav.pos);
      const exit = world.exit?.(nav);
      if (exit === false) { route.reason = 'structure'; return null; }
      const anchor = route.anchor(new Vector3()), start = nav.pos.clone().sub(anchor);
      const local = !port && origin === target;
      const home = origin && !local ? { center: place(origin.bodyId).clone().sub(anchor), radius: origin.R,
        surface: groundBelow(origin, nav.pos), air: origin.atmoHeight || 0 } : null;
      let plan = null, seconds = 26;
      // Everything keeps moving during the flight. The second pass knows for how long.
      for (let pass = 0; pass < 2; pass++) {
        const shot = arrange(start, seconds);
        if (!shot) { route.reason = 'gone'; return null; }
        plan = planVoyage({ start, speed: world.speed?.() ?? nav.vel?.length() ?? 0, home, local, exit, ...shot });
        if (!plan) {
          route.reason = shot.end.distanceTo(start) < 90000 ? 'near' : 'blocked';
          return null;
        }
        seconds = plan.seconds;
      }
      return plan;
    },
  };

  function arrange(start, seconds) {
    const obstacles = approachObstacles(system, target.spec, seconds * world.scale / 3600, origin?.spec);
    route.aim = null;
    if (port) {
      const offset = port.posUniv.clone().sub(place(target.bodyId));
      const others = obstacles.filter(o => o.center.distanceTo(offset) > 1000);
      for (const o of others) o.center.sub(offset);
      if (origin !== target) others.push({ center: offset.negate(), radius: target.R + 60000 });
      route.aim = () => goal.gate(_aim).sub(port.posUniv);
      return { end: route.aim().clone(), radius: port.reach ?? 54000, settle: 'orbit',
        residual: PORT_SPEED, orbiting: origin === target, obstacles: others };
    }
    if (goal.hole) return { end: goal.direction(start.clone().normalize()).multiplyScalar(goal.distance),
      radius: target.spec.accretionRadius, settle: 'orbit', obstacles };
    const light = target.sunDirWorld;
    const facing = start.clone().normalize().addScaledVector(light, 1.1).normalize();
    let { destination } = goal;
    if (!destination) {
      const { fov, aspect } = world.lens();
      return { end: revealOffset(target, facing, light, arrivalRadius(target.spec.type, target.R, ARRIVAL_FACTOR),
        obstacles, fov, aspect), radius: target.R, settle: 'orbit', obstacles };
    }
    if (destination.kind === 'dayStorm') destination = { ...destination, index: resolveStorm(target, hoursIn(seconds)) };
    route.aim = left => arrivalOffset(target, destination, facing, system.ports, hoursIn(left));
    const end = route.aim(seconds);
    if (!end || !(end.length() > target.R)) return null;
    const low = destination.kind === 'low';
    return { end, radius: target.R, settle: low ? 'skim' : 'hover', ...(!low && { residual: 90 }), obstacles };
  }
  return route;
}

// Out along the first published fix of the berth's fairway, clear of the yard.
export function portGate(port, berthToWorld) {
  const point = new Vector3(...port.bay.fairway[0].pos);
  point.multiplyScalar(Math.max(1.3, PORT_GATE / point.length()));
  return out => berthToWorld(port, point, out);
}
