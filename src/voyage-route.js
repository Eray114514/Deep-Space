// Where a voyage goes, in terms of the live star system. The flight law in
// voyage.js knows neither planets nor ports.
import { Vector3 } from 'three';
import { orientationAt } from './astronomy.js';
import { arrivalOffset, resolveStorm } from './arrival-target.js';
import { approachObstacles, revealOffset } from './planet-approach.js';
import { resolveRingSpec } from './rings.js';
import { arrivalRadius, outerRadius, stellarExtent } from './universe-scale.js';
import { planVoyage } from './voyage.js';

export const ARRIVAL_FACTOR = 2.2;
const PORT_GATE = 140000, PORT_SPEED = 14000;
// Flying to a place on the same body: how high over it to end, over the hills on the
// way in, and how far short of it, in heights.
const PLACE_OVER = 4500, HILLS_OVER = 2500, PLACE_SHORT = 1.7, RUN_IN = 160000;
// How close to come to a star, in its radii, and to pass one that is only on the way.
const STAR_VIEW = 14, STAR_ROOM = 2.5e9;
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

// A body of a system that is still being built, as far as a route cares.
function standIn(system, id) {
  const frame = system.frames.get(id), { spec } = frame;
  return { bodyId: id, spec, type: spec.type, R: spec.radius, frameOrientation: frame.orientation,
    ringSpec: spec.ringSystem?.present ? resolveRingSpec(spec) : null, ringNormalLocal: new Vector3(0, 1, 0),
    get sunDirWorld() { return system.sunDirFrom(frame.position, new Vector3()); } };
}

// Everything in a system, seen from a fixed point.
function wholeSystem(system, centre, leadHours) {
  const list = [];
  for (const [id, { position, spec }] of system.frames) {
    const future = system.positionAt(id, system.universe.timeHours + leadHours), motion = future.distanceTo(position);
    list.push({ center: future.lerp(position, .5).sub(centre), radius: outerRadius(spec) + 32000 + motion * .5 });
  }
  for (const { positionUniv, spec } of system.starViews) list.push({ center: positionUniv.clone().sub(centre), radius: spec.radiusRender * 1.55 });
  return list;
}

// The last stretch towards `axis` from the bearing `from`, both body-local: how high
// above the centre it can be flown, and where the ground of the place is.
function runInHeight(body, axis, from) {
  const plane = new Vector3().crossVectors(axis, from).normalize(), dir = new Vector3();
  const angle = Math.min(RUN_IN / body.R, axis.angleTo(from)), sea = body.hasLiquid ? body.seaRadius || 0 : 0;
  const ground = Math.max(sea, body.surfaceRadius(axis));
  let hills = ground;
  for (let i = 1; i <= 40; i++) hills = Math.max(hills, body.surfaceRadius(dir.copy(axis).applyAxisAngle(plane, angle * i / 40)));
  return { ground, height: Math.max(ground + PLACE_OVER, hills + HILLS_OVER) };
}

/** Where to stop before a star with nothing else asked for. */
export function starStandoff(spec) {
  return Math.max(STAR_VIEW * spec.stars[0].radiusRender, 3.2 * stellarExtent(spec.stars, spec.binaryOrbit));
}

/**
 * world: { system, hours(), scale, speed?(), lens() → { fov, aspect }, exit?(nav) → corridor | null | false }
 * goal:  { body, destination } with an optional destination from arrival-target.js,
 *        { hole, direction(from), distance } or { port, gate(out) }
 *        For another star { far, star, bodyId?, ready(), cross() }, with the system built
 *        so far; a black hole there brings its direction and distance as well.
 *
 * After a failed plan `reason` is 'structure', 'near', 'blocked' or 'gone'.
 */
export function createRoute(world, goal) {
  const { system } = world, { port, far } = goal;
  const target = far ? goal.bodyId ? standIn(far, goal.bodyId) : { R: goal.star.radius } : goal.body || goal.hole || port.planet;
  const place = (id, from = system) => from.frames.get(id).position;
  const hoursIn = seconds => world.hours() + seconds * world.scale / 3600;
  let origin = null, runIn = null;

  const route = {
    goal, target, port, reason: null, aim: null, sight: null,
    clock: () => world.hours() * 3600 / world.scale,
    anchor: out => out.copy(port ? port.posUniv : far && !goal.bodyId ? goal.star.pos : place(target.bodyId, far)),
    home: out => origin && (port || origin !== target) ? out.copy(place(origin.bodyId)) : null,
    ready: () => far ? goal.ready() : !!port || target.group?.visible !== false,
    cross: () => goal.cross(),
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
        const shot = far ? cross(start, anchor, seconds) : arrange(start, seconds);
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

  // From this star to another. Both systems stand in the way, and any star between.
  function cross(start, anchor, seconds) {
    const lead = seconds * world.scale / 3600, inbound = start.clone().normalize();
    const obstacles = goal.bodyId ? approachObstacles(far, target.spec, lead) : wholeSystem(far, anchor, lead);
    if (origin) {
      const from = place(origin.bodyId).clone().sub(anchor);
      for (const o of approachObstacles(system, origin.spec, lead)) obstacles.push({ ...o, center: o.center.add(from) });
    } else obstacles.push(...wholeSystem(system, anchor, lead));
    const length = start.length();
    for (const star of world.stars?.() || []) {
      if (star.id === system.star.id || star.id === goal.star.id) continue;
      const center = star.pos.clone().sub(anchor), along = center.dot(inbound);
      if (along > 0 && along < length && center.lengthSq() - along * along < STAR_ROOM ** 2) obstacles.push({ center, radius: STAR_ROOM });
    }
    // Already there, only not yet arrived: a plain flight in one system.
    const stars = far === system ? null : { here: system.fadeEnd, there: far.fadeEnd, bare: !goal.bodyId };
    if (!goal.bodyId) return { end: inbound.multiplyScalar(starStandoff(far.spec)), radius: target.R, settle: 'orbit', obstacles, stars };
    if (goal.direction) return { end: goal.direction(inbound).multiplyScalar(goal.distance), radius: target.spec.accretionRadius,
      settle: 'orbit', obstacles, stars };
    const light = target.sunDirWorld, { fov, aspect } = world.lens();
    return { end: revealOffset(target, inbound.addScaledVector(light, 1.1).normalize(), light,
      arrivalRadius(target.type, target.R, ARRIVAL_FACTOR), obstacles, fov, aspect), radius: target.R, settle: 'orbit', obstacles, stars };
  }

  function arrange(start, seconds) {
    const obstacles = approachObstacles(system, target.spec, seconds * world.scale / 3600, origin?.spec);
    route.aim = route.sight = null;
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
    if (destination.kind === 'coordinates' && origin === target && target.surfaceRadius && !target.isGasGiant) {
      // From one place to another on the same ground: come in level, and end
      // a little short of it with the place ahead below the nose.
      const over = route.aim, from = start.clone().normalize();
      const local = v => v.clone().applyQuaternion(target.frameOrientation.clone().invert()).normalize();
      runIn ||= runInHeight(target, local(over(0)), local(from));
      const { ground, height } = runIn;
      route.aim = left => {
        const at = over(left).normalize(), gap = at.angleTo(from);
        const back = new Vector3().crossVectors(at, from).normalize();
        return at.applyAxisAngle(back, Math.min(PLACE_SHORT * (height - ground) / target.R, .35 * gap)).multiplyScalar(height);
      };
      route.sight = () => over(0).setLength(ground);
      const end = route.aim(seconds);
      return { end, radius: target.R, settle: 'skim', obstacles };
    }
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
