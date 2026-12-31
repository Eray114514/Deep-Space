// Where a voyage goes, in terms of the live star system. The flight law in
// voyage.js knows neither planets nor ports.
import { Quaternion, Vector3 } from 'three';
import { orientationAt } from './astronomy.js';
import { arrivalOffset, resolveStorm } from './arrival-target.js';
import { approachObstacles, revealOffset, starAt } from './planet-approach.js';
import { resolveRingSpec } from './rings.js';
import { arrivalRadius, outerRadius, stellarExtent } from './universe-scale.js';
import { holdAt, lapse, planVoyage, timeAt } from './voyage.js';
import { HOP } from './voyage-ways.js';

export const ARRIVAL_FACTOR = 2.2;
// Flying to a place on the same body: how high over it to end, over the hills on the
// way in, and from how far off that way is looked at.
const PLACE_OVER = 2300, HILLS_OVER = 1300, RUN_IN = 160000;
// From another world she is on the way down to it for so long, along the ground.
const GLIDE_IN = 150000;
// How close to come to a star, in its radii, and to pass one that is only on the way.
const STAR_VIEW = 14, STAR_ROOM = 2.5e9;
const _aim = new Vector3(), _turn = new Quaternion(), _still = new Quaternion();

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

// The last stretch towards `axis` from the bearing `from`, both body-local: straight down
// at the place. How steep that has to be, how high over the place it ends, and the ground there.
function runInTo(body, axis, from) {
  const plane = new Vector3().crossVectors(axis, from).normalize(), dir = new Vector3();
  const angle = Math.min(RUN_IN / body.R, axis.angleTo(from)), sea = body.hasLiquid ? body.seaRadius || 0 : 0;
  const ground = Math.max(sea, body.surfaceRadius(axis));
  const hills = Array.from({ length: 48 }, (_, i) => { const a = angle * ((i + 1) / 48) ** 1.5; return { far: a * body.R, high: body.surfaceRadius(dir.copy(axis).applyAxisAngle(plane, a)) - ground }; });
  let glide = HOP.glide, over = PLACE_OVER;
  for (const { far, high } of hills) if (far > over / glide) glide = Math.min(HOP.steepest, Math.max(glide, (high + HILLS_OVER) / far));
  // (a wall right before it is passed over, and the way down begins behind it)
  for (const { far, high } of hills) if (far > over / glide && glide * far < high + HILLS_OVER) over = glide * far;
  return { ground, glide, over };
}

/** Where to stop before a star with nothing else asked for. */
export function starStandoff(spec) {
  return Math.max(STAR_VIEW * spec.stars[0].radiusRender, 3.2 * stellarExtent(spec.stars, spec.binaryOrbit));
}

/**
 * world: { system, hours(), scale, speed?(), lens() → { fov, aspect }, exit?(nav) → corridor | null | false }
 * goal:  { body, destination } with an optional destination from arrival-target.js,
 *        { hole, direction(from), distance } or { port, berth } (voyage-berth.js)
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
  let origin = null, runIn = null, laid = 0;

  const route = {
    goal, target, port, reason: null, aim: null, sight: null,
    clock: () => world.hours() * 3600 / world.scale,
    anchor: out => out.copy(port ? port.posUniv : far && !goal.bodyId ? goal.star.pos : place(target.bodyId, far)),
    home: out => origin && (port || origin !== target) ? out.copy(place(origin.bodyId)) : null,
    ready: () => far ? goal.ready() : port ? !!port.hall : target.group?.visible !== false,
    cross: () => goal.cross(),
    // How far the ground at either end turns in that time, and a port with the body it stands over.
    turn(end, seconds, out) {
      const spec = end === 'home' ? origin?.spec : target.spec;
      if (!spec) return out.identity();
      orientationAt(spec, hoursIn(seconds), out);
      return out.multiply(orientationAt(spec, world.hours()).invert());
    },
    // A direction to somewhere on it `seconds` from now, as that place lies now.
    turned: (seconds, v) => v.applyQuaternion(route.turn('target', seconds, _turn).invert()),
    // ... and how far that body has turned since the course was laid.
    since: out => orientationAt(target.spec, world.hours(), out).multiply(orientationAt(target.spec, laid).invert()),
    plan(nav) {
      route.reason = null;
      laid = world.hours();
      origin = departureBody(system, nav.pos);
      // (beside the berth there is no way out to look for)
      const exit = port && goal.berth.near(nav) ? null : world.exit?.(nav);
      if (exit === false) { route.reason = 'structure'; return null; }
      const anchor = route.anchor(new Vector3()), start = nav.pos.clone().sub(anchor);
      const local = !port && origin === target;
      const home = origin && !local && !(port && origin === target) ? { center: place(origin.bodyId).clone().sub(anchor), radius: origin.R,
        surface: groundBelow(origin, nav.pos), air: origin.atmoHeight || 0 } : null;
      let plan = null, seconds = 26;
      // Everything keeps moving during the flight. The second pass knows for how long,
      // and there are more while a star still comes too near.
      for (let pass = 0; pass < 6; pass++) {
        const shot = far ? cross(start, anchor, seconds) : arrange(start, seconds, nav, plan?.suns && plan);
        if (!shot) { route.reason ||= 'gone'; return null; }
        plan = planVoyage({ start, speed: world.speed?.() ?? nav.vel?.length() ?? 0, home, local, exit, ...shot });
        if (!plan) {
          route.reason = !port && shot.end.distanceTo(start) < 90000 ? 'near' : 'blocked';
          return null;
        }
        seconds = plan.seconds;
        if (!far && target.bodyId && !plan.fixed) plan.suns = meetings(plan);
        if (pass && (!plan.suns || plan.suns.every(star => star.far > 1.25))) break;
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

  // The way is carried along with the bodies at either end, and to it the stars drift by.
  // Where each stands, as the plan sees it, when she comes closest; in radii, how close that is.
  function meetings(plan) {
    const now = world.hours(), moved = (id, hours) => system.positionAt(id, hours).sub(system.positionAt(id, now));
    const anchor = route.anchor(new Vector3()), from = origin && place(origin.bodyId).clone().sub(anchor);
    const p = new Vector3(), at = new Vector3(), lean = new Quaternion(), turned = new Quaternion(), still = new Quaternion();
    const found = system.starViews.map(({ spec }) => ({ far: Infinity, at: new Vector3(), radius: spec.radiusRender }));
    for (let k = 0; k <= 120; k++) {
      const s = plan.length * k / 120, hours = hoursIn(timeAt(plan, s)), hold = holdAt(plan, s), on = plan.curve.point(s, new Vector3());
      const drift = moved(target.bodyId, hours); p.copy(on); lean.identity();
      if (from) {
        lean.slerp(route.turn('home', lapse(plan, plan.spun, s), turned), hold);
        p.sub(from).applyQuaternion(lean).add(from).addScaledVector(moved(origin.bodyId, hours).sub(drift), hold);
      } else p.addScaledVector(drift, -hold);
      route.turn('target', lapse(plan, plan.spin, s), turned).invert().slerp(still, hold);
      lean.premultiply(turned).invert(); p.applyQuaternion(turned);
      for (const [i, star] of found.entries()) {
        starAt(system, i, hours, at).sub(anchor).sub(drift).sub(p);
        const far = at.length() / star.radius;
        if (far < star.far) { star.far = far; star.at.copy(at).applyQuaternion(lean).add(on); }
      }
    }
    return found;
  }
  function arrange(start, seconds, nav, last) {
    const obstacles = approachObstacles(system, target.spec, seconds * world.scale / 3600, origin?.spec);
    if (last) {
      const stood = port ? port.posUniv.clone().sub(place(target.bodyId)).applyQuaternion(route.turn('target', last.fixed ? 0 : seconds, _turn)) : new Vector3();
      for (const o of obstacles) if (o.star != null) o.center.copy(last.suns[o.star].at).add(stood);
    }
    route.aim = route.sight = null;
    if (port) {
      const { berth } = goal, own = origin === target;
      // Over the body it circles, and beside the yard itself, everything turns together.
      const fixed = own || berth.near(nav), way = berth.near(nav) ? berth.way(nav) : null;
      if (way ? !way.length : berth.near(nav)) { route.reason = way ? 'near' : 'structure'; return null; }
      route.aim = left => _aim.copy(berth.lane().at(-1)).applyQuaternion(route.turn('target', left, _turn));
      // From elsewhere, it will by then have turned with its planet.
      route.turn('target', fixed ? 0 : seconds, _turn);
      const offset = port.posUniv.clone().sub(place(target.bodyId)), centre = offset.clone().negate().applyQuaternion(_turn);
      const others = obstacles.filter(o => o.center.distanceTo(offset) > 1000);
      for (const o of others) o.center.add(centre);
      if (!own) others.push({ center: centre, radius: target.R + 60000 });
      const lane = berth.lane().map(v => v.applyQuaternion(_turn)), up = berth.up().applyQuaternion(_turn);
      return { end: lane.at(-1).clone(), radius: port.reach ?? 54000, settle: 'orbit', obstacles: others,
        berth: { lane, up, fixed, near: way, ground: { center: centre, radius: target.R + 90000 }, own: own && !way ? { center: centre, radius: target.R, surface: groundBelow(target, nav.pos), air: target.atmoHeight || 0 } : null } };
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
      // From one place to another on the same ground: come down at the place itself, and
      // end a little short of it, with it ahead of the glass.
      const place = route.aim, from = start.clone().normalize();
      const local = v => v.clone().applyQuaternion(target.frameOrientation.clone().invert()).normalize();
      runIn ||= runInTo(target, local(place(0)), local(from));
      const { ground, glide, over } = runIn;
      route.aim = left => {
        const at = place(left).normalize(), gap = at.angleTo(from);
        const back = new Vector3().crossVectors(at, from).normalize();
        return at.applyAxisAngle(back, Math.min(over / glide / target.R, .35 * gap)).multiplyScalar(ground + over);
      };
      route.sight = () => place(0).setLength(ground);
      const end = route.aim(0);
      return { end, radius: target.R, settle: 'skim', obstacles, hop: { glide, from: groundBelow(target, nav.pos), to: ground } };
    }
    if (destination.kind === 'coordinates' && target.surfaceRadius && !target.isGasGiant) {
      // From another world: round onto the same slope down, and along it to the place.
      const spot = route.aim, from = start.clone().normalize();
      const down = left => {
        const at = spot(left).normalize(), still = v => route.turned(left, v.clone()).applyQuaternion(_still.copy(target.frameOrientation).invert()).normalize();
        runIn ||= runInTo(target, still(at), still(from));
        const { ground, glide, over } = runIn, back = from.clone().addScaledVector(at, -from.dot(at)).normalize();
        const end = at.clone().multiplyScalar(ground + over).addScaledVector(back, over / glide);
        return { end, at, ground, outer: end.clone().addScaledVector(back, GLIDE_IN).addScaledVector(at, GLIDE_IN * glide) };
      };
      const { end, outer, at, ground } = down(seconds);
      route.aim = left => down(left).end;
      route.sight = () => spot(0).setLength(ground);
      return { end, radius: target.R, settle: 'hover', obstacles,
        berth: { lane: [outer, end.clone()], up: at, place: ground, ground: { center: new Vector3(), radius: target.R + 30000 } } };
    }
    const end = route.aim(seconds);
    if (!end || !(end.length() > target.R)) return null;
    const low = destination.kind === 'low';
    return { end, radius: target.R, settle: low ? 'skim' : 'hover', ...(!low && { residual: 90 }), obstacles };
  }
  return route;
}
