// Same-system autopilot. During the crossing, a planet can move farther than
// the whole port. Each waypoint stays attached to the body or berth it clears.
import * as THREE from 'three';
import { berthQuaternion, berthToWorld, worldToBerth } from './departure.js';
import { portPulseRange } from './contact.js';

const v = (...args) => new THREE.Vector3(...args);
const q = () => new THREE.Quaternion();
const { smoothstep, smootherstep, clamp } = THREE.MathUtils;

function lane(port) {
  return port.bay.fairway.map(({ pos, aim = [0, 0, 0], up = [0, 1, 0], seconds }) => {
    const point = v(...pos);
    const waypoint = out => berthToWorld(port, point, out);
    waypoint.local = point;
    waypoint.aim = v(...aim);
    waypoint.attitude = q().setFromRotationMatrix(new THREE.Matrix4().lookAt(point, waypoint.aim, v(...up)));
    waypoint.seconds = seconds;
    return waypoint;
  });
}

function relative(centre, offset) {
  return out => out.copy(centre).add(offset);
}

function originOf(system, source, position) {
  if (source) {
    const start = worldToBerth(source, position, v());
    return out => berthToWorld(source, start, out);
  }
  // Follow the ground during the initial lift, even if a cold download
  // holds us at the start of the first leg.
  // A close moon (e.g. Weddell) also sits inside the parent's 2.05R
  // neighbourhood. Anchor to the closest surface in body radii.
  let body = null, nearest = 2.05;
  for (const candidate of system.planets) {
    const distance = candidate.posUniv.distanceTo(position) / candidate.R;
    if (distance < nearest) {
      nearest = distance;
      body = candidate;
    }
  }
  if (body) {
    const local = position.sub(body.posUniv).applyQuaternion(body.frameOrientation.clone().invert());
    return out => body.localPositionToWorld(local, out);
  }
  return out => out.copy(position);
}

// Insert a waypoint on the short arc around any obstacle that intersects
// a transfer leg. Retest both chords: a grazing point at the limb alone
// does not clear a planet when departing from low orbit on its far side.
function transfer(system, start, end, port) {
  const obstacles = [
    ...system.planets.map(p => {
      const radius = p.R + Math.min(p.R * .24, 150000);
      // The midpoint of a detour around Curie would lie right in the yard's
      // orbit. Put new waypoints outside the entire swept volume. The chords
      // still only need to clear the planet and the actual station.
      const orbit = system.ports.find(port => port.planet === p);
      const arc = orbit ? Math.max(radius * 1.25, p.R + orbit.site.altitude + orbit.reach * 1.4) : radius * 1.25;
      return [p.posUniv, radius, arc];
    }),
    ...system.starViews.map(s => [s.positionUniv, s.spec.radiusRender * 1.4]),
    ...system.ports.map(p => [p.posUniv, p.reach]),
  ];
  const path = [start, end];
  for (let i = 1; i < path.length;) {
    if (path.length > 32) return null;
    const a = path[i - 1](v()), b = path[i](v());
    const line = new THREE.Line3(a, b);
    const near = v();
    const hit = obstacles.find(([centre, radius]) =>
      line.closestPointToPoint(centre, true, near).distanceTo(centre) < radius - 1);
    if (!hit) { i++; continue; }
    const [centre, radius, arc = radius * 1.25] = hit;
    const from = a.sub(centre), to = b.sub(centre);
    if (to.length() < radius - 1) return null;
    // The first point alone may be within a planet's clearance margin.
    // Lift radially before turning onto the transfer.
    if (from.length() < radius - 1) {
      if (i !== 1) return null;
      path.splice(i, 0, relative(centre, from.setLength(radius * 1.08)));
      i++;
      continue;
    }
    const side = from.normalize().add(to.normalize());
    if (side.lengthSq() < 1e-8) {
      side.set(0, 1, 0);
      if (Math.abs(to.y) > .95) side.set(1, 0, 0);
      side.projectOnPlane(to);
    }
    const waypoint = relative(centre, side.setLength(arc));
    if (centre === port.posUniv) {
      // On the far side of the port we see it before the first published
      // fix. Start the pan here, looking across the yard rather than down
      // the tangent of the avoidance manoeuvre.
      const eye = worldToBerth(port, waypoint(v()), v());
      const forward = end.aim.clone().sub(end.local).normalize();
      waypoint.attitude = q().setFromUnitVectors(forward, end.aim.clone().sub(eye).normalize()).multiply(end.attitude);
    }
    path.splice(i, 0, waypoint);
  }
  return path.slice(1);
}

// Join the published corridor wherever there is an unobstructed path from
// the player's actual pose. The same sweep used by pulse flight checks the
// departure hull, the chase camera, and the rotating districts.
function leave(port, nav, cockpit, returning) {
  const points = lane(port);
  const local = worldToBerth(port, nav.pos, v());
  const clear = point => {
    const dir = point(v()).sub(nav.pos);
    const distance = dir.length();
    return distance < 1 || portPulseRange(port, nav, dir.normalize(), distance, cockpit, 'step') >= distance;
  };
  if (local.z > (port.bay.apron || port.bay.collar) && Math.hypot(local.x, local.y) < 35 && local.z < 8600) {
    return returning ? [points.at(-1)] : points.slice(0, -1).reverse();
  }
  for (let i = points.length - 1; i >= 0; i--) {
    if (!clear(points[i])) continue;
    if (returning) return points.slice(i);
    // Skip a needless trip back to the lock when already outbound.
    while (i > 0 && clear(points[i - 1])) i--;
    return points.slice(0, i + 1).reverse();
  }
  // On the back side, climb out of the port's enclosing sphere first.
  const radial = port.localPoint(nav.pos, v()).normalize();
  for (const dir of [radial, v(1,0,0), v(-1,0,0), v(0,1,0), v(0,-1,0), v(0,0,1), v(0,0,-1)]) {
    const offset = dir.multiplyScalar(port.reach * 1.4);
    const point = out => out.copy(offset).applyQuaternion(port.group.quaternion).add(port.posUniv);
    if (offset.lengthSq() && clear(point)) return [point];
  }
  return null;
}

/** `velocity`: how the ship arrives, relative to the port. The first leg takes it over. */
export function planPortApproach(system, port, nav, cockpit, velocity = null) {
  const source = system.ports.find(p => p.posUniv.distanceTo(nav.pos) < p.reach);
  const initial = nav.quat.clone();
  const arriving = !source && velocity?.length() > 3000;
  const path = [originOf(system, source || (arriving ? port : null), nav.pos.clone())];
  const inbound = lane(port);
  if (source) {
    const exit = leave(source, nav, cockpit, source === port);
    if (!exit) return null;
    path.push(...exit);
  }
  let approach = 1;
  if (source !== port || path.at(-1)(v()).distanceTo(port.posUniv) > port.reach) {
    const crossing = transfer(system, path.at(-1), inbound[0], port);
    if (!crossing) return null;
    path.push(...crossing);
    approach = path.length - 1;
    path.push(...inbound.slice(1));
  }

  const legs = [];
  let duration = 0, hold = 0;
  let turn = approach;
  while (turn > 1 && path[turn - 1].attitude && !path[turn - 1].local) turn--;
  const up = v(0, 1, 0).applyQuaternion(initial);
  const matrix = new THREE.Matrix4();
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1](v()), b = path[i](v());
    const distance = a.distanceTo(b);
    const final = i === path.length - 1;
    const seconds = final ? clamp(distance / 2600 + 1.6, 2.2, 4)
      : i > approach && path[i].seconds ? path[i].seconds
      : distance > 1e7 ? 6 : clamp(1 + Math.log10(1 + distance / 10000), 1.1, 3.2);
    const heading = q().setFromRotationMatrix(matrix.lookAt(a, b, up));
    up.set(0, 1, 0).applyQuaternion(heading);
    if (i === turn) hold = duration;
    const attitude = i >= turn ? path[i].attitude : null;
    legs.push({ a: path[i - 1], b: path[i], heading, attitude, seconds, at: duration, long: distance > 1e7 });
    duration += seconds;
  }

  // Round only the published bends, leaving the swept departure, transfer
  // legs and their clearance margins intact. The same tangent on either side
  // of a bend lets the pilot see a continuous deceleration into the lock.
  const carry = arriving && approach === 1;
  if (carry) {
    // One continuous braking curve from the end of the voyage.
    const [first, next] = legs;
    first.a.local = worldToBerth(port, nav.pos, v());
    const pace = next.b.local.distanceTo(next.a.local) / next.seconds;
    const seconds = clamp(2 * first.a.local.distanceTo(first.b.local) / (velocity.length() + pace), 1.5, 6);
    for (const leg of legs) if (leg !== first) leg.at += seconds - first.seconds;
    duration += seconds - first.seconds;
    first.seconds = seconds;
    first.start = velocity.clone().applyQuaternion(berthQuaternion(port, q()).invert()).multiplyScalar(seconds);
  }
  for (let i = approach + (carry ? 0 : 1); i < legs.length; i++) {
    const prev = legs[i - 1], next = legs[i];
    const into = v().subVectors(prev.b.local, prev.a.local);
    const out = v().subVectors(next.b.local, next.a.local);
    const speed = Math.min(into.length() / prev.seconds, out.length() / next.seconds);
    const tangent = into.normalize().add(out.normalize()).setLength(speed);
    prev.end = tangent.clone().multiplyScalar(prev.seconds);
    next.start = tangent.multiplyScalar(next.seconds);
  }

  // Lock the direction of the turn that crosses from the inertial frame
  // into the rotating port. Near 180 degrees a fresh shortest-arc choice
  // every frame can reverse the bank halfway through this manoeuvre.
  const entry = legs[turn - 1];
  const inboundFrom = entry.long ? entry.heading : legs[turn - 2]?.heading ?? initial;
  const halfway = inboundFrom.clone().slerp(berthQuaternion(port, q()).multiply(entry.attitude), .5);
  const a = v(), b = v(), frame = q(), aim = q(), speed = v();
  function fly(time) {
    const i = legs.findIndex(leg => time < leg.at + leg.seconds);
    const index = i < 0 ? legs.length - 1 : i;
    const leg = legs[index];
    const t = clamp((time - leg.at) / leg.seconds, 0, 1);
    // A soft ramp at each end of an interplanetary leg keeps the first
    // and last hundred kilometres on screen long enough to read the port.
    const bend = leg.start || leg.end;
    const k = leg.long ? t ** 5 / (t ** 5 + (1 - t) ** 5) : bend ? smoothstep(t, 0, 1) : smootherstep(t, 0, 1);
    nav.pos.lerpVectors(leg.a(a), leg.b(b), k);
    const w = t * (1 - t);
    const slope = leg.long ? 5 * w ** 4 / (t ** 5 + (1 - t) ** 5) ** 2 : bend ? 6 * w : 30 * w * w;
    speed.subVectors(b, a).multiplyScalar(slope);
    berthQuaternion(port, frame);
    if (leg.start) {
      a.copy(leg.start).applyQuaternion(frame);
      nav.pos.addScaledVector(a, w * (1 - t));
      speed.addScaledVector(a, (1 - t) * (1 - 3 * t));
    }
    if (leg.end) {
      b.copy(leg.end).applyQuaternion(frame);
      nav.pos.addScaledVector(b, -w * t);
      speed.addScaledVector(b, t * (3 * t - 2));
    }

    // Bank into the first view before reaching the port. Later turns are
    // entirely in its rotating frame, independent of the last rendered frame.
    const previous = legs[index - 1];
    if (previous?.attitude) nav.quat.copy(frame).multiply(previous.attitude);
    else nav.quat.copy(previous?.heading ?? initial);
    if (!leg.attitude || leg.long) nav.quat.slerp(leg.heading, smoothstep(t, 0, leg.long ? .43 : .74));
    if (leg.attitude) {
      aim.copy(frame).multiply(leg.attitude);
      const bank = smoothstep(t, leg.long ? .56 : 0, leg.long ? .96 : 1);
      if (leg !== entry) nav.quat.slerp(aim, bank);
      else if (bank < .5) nav.quat.slerp(halfway, bank * 2);
      else nav.quat.copy(halfway).slerp(aim, bank * 2 - 1);
    }
    return speed.length() / leg.seconds;
  }
  return { duration, hold, fly };
}
