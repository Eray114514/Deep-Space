// A voyage: one continuous flight between two places in the same star system.
//
// The route is a single curve in the moving frame of the destination. It climbs
// away from the departure body while bending towards the exit bearing, crosses on
// the line between the two centres, and swings round to the lit side while
// closing. Speed follows the scale of the surroundings: every body recedes or
// grows by a constant factor per second, so an eighty-fold difference in distance
// adds seconds, not minutes. Only the end breaks that rule: the ship holds its
// pace, the planet comes up faster and faster, and half a second before it would
// fill the sky the brakes bite as hard as they can, to a dead stop.
//
// Between two stars it is the same flight with a second gear. A few seconds after
// the jump, on a straight course, the scale of things starts to run twenty times
// faster per second: the sun shrinks to a point and the stars themselves begin to
// move. Close to the destination the ship drops back into the first gear.
//
// Everything here is metres, seconds and radians, without a renderer.
import { Quaternion, Vector3 } from 'three';
import { BERTH, HOP, groundPace, hop as hopWay, rounded, runUp } from './voyage-ways.js';

export const VOYAGE = Object.freeze({
  rise: 1,            // seconds per e-fold while leaving
  fall: 1.15,         // seconds per e-fold while closing, and of the final braking
  launch: .15,        // speed one ramp after ignition, in departure altitudes per second
  arrive: .35,        // speed as the final braking starts, in arrival altitudes per second
  dash: 4.6,          // before a whole planet: pace held to the last, in arrival distances per second
  brake: .55,         // and the seconds it takes to stop from there, at one steady force
  snap: .05,          // the drive lets go this long before the ship stands
  still: 1.25,        // and she hangs there while the light runs off her
  bend: .5,           // steepest turn of the flight path, rad/s
  spool: 1.7,         // drive charge
  climb: 14000,       // clearance below which the engines do the work
  climbRate: .62,     // climb speed gained per metre of altitude
  climbSpeed: 380,
  climbAccel: 420,
  residual: 380,      // hull speed handed back to the pilot
  drop: 1.7,          // collapse of the field when leaving early
  helm: 1.15,         // rad/s, alignment on the thrusters
  shortest: 60000,
});

export const PASSAGE = Object.freeze({
  after: 2,           // seconds in the first gear
  rise: .34,          // seconds per e-fold in the second, out
  fall: .42,          // and in
  cruise: [3.8, 10.5],  // seconds it would take to fly all of it at top speed, for the
  span: [1.8e10, 9e11], // nearest and the farthest star
  inner: 60,          // arrival distances left when the first gear takes over again,
  innerStar: 14,      // and when all there is to see is the star itself
});

const { min, max, abs, sqrt, log, exp, sin, cos, atan2, hypot, PI } = Math;
const clamp = (x, a, b) => max(a, min(b, x));
const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// 0 to 1 with a chosen slope at each end.
const ease = (x, a, b) => {
  const y = 1 - x;
  return x * x * (3 - 2 * x) + a * x * y * y - b * x * x * y;
};

const _a = new Vector3(), _b = new Vector3(), _c = new Vector3(), _d = new Vector3();

// A stable normal for the plane of a turn, also when the turn is a full reversal.
function turnPlane(from, to) {
  const axis = new Vector3().crossVectors(from, to);
  const s = axis.length();
  const angle = atan2(s, from.dot(to));
  if (s < 1e-9) {
    axis.set(0, 1, 0);
    if (abs(from.y) > .9) axis.set(1, 0, 0);
    axis.addScaledVector(from, -axis.dot(from));
  }
  return { axis: axis.normalize(), angle };
}
const turned = (from, plane, t, out) => out.copy(from).applyAxisAngle(plane.axis, plane.angle * t);

// Leave `centre` on a widening arc from `offset` and end on the ray `exit`.
function departure(points, centre, offset, exit, reach, steep) {
  const from = offset.clone(), start = from.length();
  from.divideScalar(start);
  const plane = turnPlane(from, exit);
  const span = max(.05, log(reach / start));
  // Limit how far the climb-out may lean from the vertical.
  const slope = min(1.15, Math.tan(steep) * span / max(plane.angle, .01));
  for (let i = 0; i <= 72; i++) {
    const x = i / 72;
    points.push(turned(from, plane, ease(x, slope, 0), new Vector3())
      .multiplyScalar(start * exp(span * x)).add(centre));
  }
}

// Close on the origin from the ray `entry`, ending at `end`.
function arrival(points, entry, reach, end, radius, settle) {
  const out = end.clone(), distance = out.length();
  out.divideScalar(distance);
  const plane = turnPlane(entry, out);
  const skim = settle === 'skim', hover = settle === 'hover';
  // Measure a low arrival from the ground, a wide one from the centre.
  const base = distance < radius * 2.2 ? radius : 0;
  const near = distance - base, span = log((reach - base) / near);
  for (let i = 0; i <= 110; i++) {
    const x = i / 110;
    const depth = skim ? 1 - (1 - x) ** 2 : x;
    const swing = hover ? ease(min(1, x / .6), 0, 0) : ease(x, 0, skim ? 1.2 : .9);
    points.push(turned(entry, plane, swing, new Vector3())
      .multiplyScalar(base + near * exp(span * (1 - depth))));
  }
}

// Coming in on a whole planet: fly past it on the lit side, turn while it is
// still a point of light, and run straight at it. In arrival distances the turn
// is twelve wide and ends four out, or further where there is room.
function finalTurn(from, end) {
  const distance = end.length(), room = .45 * from.length() / distance;
  if (room < 6) return null;
  const { angle } = turnPlane(from.clone().normalize(), end.clone().normalize());
  if (angle > 2) return null;
  const out = clamp(.3 * room, 4, 12);
  const leg = clamp(clamp(.5 * room, 12, 26) * Math.tan(angle / 2), 2, room - out);
  return { at: end.clone().multiplyScalar(out + leg), leg: leg * distance };
}
function runIn(points, entry, end, { at, leg }) {
  const inbound = at.clone().sub(entry), length = inbound.length();
  const first = at.clone().addScaledVector(inbound, -leg / length), last = at.clone().setLength(at.length() - leg);
  points.push(entry.clone());
  for (const f of [.002, .02, .1, .3, .5, .7, .9, .98]) points.push(entry.clone().lerp(first, f));
  // An arc of a circle, as a weighted quadratic.
  const w = cos(turnPlane(inbound.divideScalar(length), at.clone().normalize().negate()).angle / 2);
  for (let i = 0; i <= 40; i++) {
    const x = i / 40, y = 1 - x, a = y * y, b = 2 * x * y * w, c = x * x;
    points.push(first.clone().multiplyScalar(a).addScaledVector(at, b).addScaledVector(last, c).divideScalar(a + b + c));
  }
  for (const f of [.02, .1, .25, .45, .65, .85, 1]) points.push(last.clone().lerp(end, f));
}

// Between two places around the same body. Arch over it instead of
// following the ground, more so the further round the destination is.
function around(points, from, end, radius, settle, radial) {
  const start = from.length(), distance = end.length();
  const a = from.clone().divideScalar(start), b = end.clone().divideScalar(distance);
  const plane = turnPlane(a, b);
  const skim = settle === 'skim';
  let hump = .32 * radius * plane.angle;
  if (radial) hump = max(hump, .6 * (start - distance), .36 * start);
  for (let i = 0; i <= 140; i++) {
    const x = i / 140, y = 1 - x;
    const arch = skim ? 6.75 * x * y * y : 4 * x * y;
    points.push(turned(a, plane, ease(x, radial ? 0 : 1, skim ? 1.1 : .9), new Vector3())
      .multiplyScalar(start + (distance - start) * (skim ? 1 - y * y : x) + hump * arch));
  }
}

const hermite = (p0, m0, p1, m1, t, out) => {
  const u = t * t, v = u * t;
  const h01 = 3 * u - 2 * v, h10 = v - 2 * u + t, h11 = v - u;
  return out.set(
    p0.x + (p1.x - p0.x) * h01 + m0.x * h10 + m1.x * h11,
    p0.y + (p1.y - p0.y) * h01 + m0.y * h10 + m1.y * h11,
    p0.z + (p1.z - p0.z) * h01 + m0.z * h10 + m1.z * h11);
};

/** A curve through points, by arc length, with a continuous tangent. */
class Curve {
  constructor(points) {
    this.p = points;
    const n = points.length;
    this.s = new Float64Array(n);
    for (let i = 1; i < n; i++) this.s[i] = this.s[i - 1] + points[i].distanceTo(points[i - 1]);
    this.length = this.s[n - 1];
    // Non-uniform central differences: samples are dense at both ends.
    this.t = points.map((p, i) => {
      if (!i) return points[1].clone().sub(p).normalize();
      if (i === n - 1) return p.clone().sub(points[n - 2]).normalize();
      const h0 = this.s[i] - this.s[i - 1], h1 = this.s[i + 1] - this.s[i];
      return points[i + 1].clone().sub(p).multiplyScalar(h0 / h1)
        .add(_a.subVectors(p, points[i - 1]).multiplyScalar(h1 / h0)).normalize();
    });
    // The outer tangents of a parabola through the end samples.
    if (n > 2) {
      this.t[0].multiplyScalar(2 * this.t[0].dot(this.t[1])).sub(this.t[1]).normalize();
      this.t[n - 1].multiplyScalar(2 * this.t[n - 1].dot(this.t[n - 2])).sub(this.t[n - 2]).normalize();
    }
  }
  index(s) {
    const { s: S } = this;
    let lo = 0, hi = S.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (S[mid] <= s) lo = mid; else hi = mid - 1;
    }
    return lo;
  }
  point(s, out) {
    s = clamp(s, 0, this.length);
    const i = this.index(s), h = this.s[i + 1] - this.s[i];
    return hermite(this.p[i], _a.copy(this.t[i]).multiplyScalar(h), this.p[i + 1],
      _b.copy(this.t[i + 1]).multiplyScalar(h), (s - this.s[i]) / h, out);
  }
  tangent(s, out) {
    s = clamp(s, 0, this.length);
    const i = this.index(s), h = this.s[i + 1] - this.s[i], t = (s - this.s[i]) / h;
    const k = 6 * t * (1 - t);
    return out.subVectors(this.p[i + 1], this.p[i]).multiplyScalar(k / h)
      .addScaledVector(this.t[i], 1 - 4 * t + 3 * t * t).addScaledVector(this.t[i + 1], 3 * t * t - 2 * t).normalize();
  }
}

// Every feature of the route scales with its distance to the nearer end, except
// a turn, which wants a few samples of its own.
function resample(curve, fine0, fine1) {
  const out = [], here = new Vector3(), next = new Vector3();
  const { length } = curve;
  for (let s = 0; s < length;) {
    out.push(curve.point(s, new Vector3()));
    let step = .045 * min(s + fine0, length - s + fine1);
    curve.tangent(s, here);
    for (let i = 0; i < 4 && here.dot(curve.tangent(s + step, next)) < .985; i++) step *= .5;
    s += step;
    if (length - s < .02 * fine1) break;
  }
  out.push(curve.point(length, new Vector3()));
  return new Curve(out);
}

function closest(curve, centre) {
  let best = Infinity, at = 0;
  const { p, s } = curve;
  for (let i = 1; i < p.length; i++) {
    _c.subVectors(p[i], p[i - 1]);
    const l2 = _c.lengthSq();
    const t = l2 ? clamp(_d.subVectors(centre, p[i - 1]).dot(_c) / l2, 0, 1) : 0;
    const d = _d.copy(p[i - 1]).addScaledVector(_c, t).distanceToSquared(centre);
    if (d < best) { best = d; at = s[i - 1] + (s[i] - s[i - 1]) * t; }
  }
  return { distance: sqrt(best), at };
}

// Bow the route around whatever stands in the way, as gently as the room allows.
function clearObstacles(curve, obstacles, fine0, fine1) {
  const start = curve.p[0], end = curve.p.at(-1);
  const solid = obstacles.map(({ center, radius, skin = .97 }) => ({ center,
    radius: min(radius, skin * start.distanceTo(center), skin * end.distanceTo(center)) }));
  for (let pass = 0; pass < 48; pass++) {
    let worst = null, deepest = 1e-3;
    for (const o of solid) {
      const hit = closest(curve, o.center);
      const depth = (o.radius - hit.distance) / o.radius;
      if (depth > deepest) { deepest = depth; worst = { ...hit, ...o }; }
    }
    if (!worst) return curve;
    const { at, center, radius, distance } = worst;
    const axis = curve.tangent(at, new Vector3());
    const side = curve.point(at, new Vector3()).sub(center);
    side.addScaledVector(axis, -side.dot(axis));
    if (side.length() < radius * .02) {
      side.set(0, 1, 0);
      if (abs(axis.y) > .9) side.set(1, 0, 0);
      side.addScaledVector(axis, -side.dot(axis));
    }
    side.setLength((radius - distance) * 1.12 + radius * .06);
    // Two unequal halves, each as wide as the leg on its side.
    const before = .94 * at, after = .94 * (curve.length - at);
    if (min(before, after) < radius * .02) return null;
    curve = new Curve(curve.p.map((p, i) => {
      const x = curve.s[i] - at, u = x / (x < 0 ? before : after);
      const w = abs(u) < 1 ? (1 - u * u) ** 3 : 0;
      return w ? p.clone().addScaledVector(side, w) : p;
    }));
    if (pass % 4 === 3) curve = resample(curve, fine0, fine1);
  }
  return null;
}

/**
 * Plan a flight. All positions are relative to the centre of the destination.
 *
 * start      ship
 * speed      present hull speed
 * home       { center, radius, surface, air } of the body being left, or null.
 *            `surface` is the radius of the ground below the ship.
 * local      the ship is already around the destination
 * orbiting   the destination is a satellite of `home`
 * end        where to hand over
 * radius     destination radius
 * settle     'orbit' (planet ahead), 'skim' (level flight) or 'hover' (straight down)
 * obstacles  [{ center, radius }]
 * exit       { direction, length } of a swept corridor out of a station
 * hop        from one place to another on the ground of the destination: the slope it
 *            ends at and the radius of the ground at either end, { glide, from, to }
 * berth      a way through a structure to a door: { lane, up, ground, own, near }. `lane` is its
 *            corners from open space to the door, `own` ({ center, radius, surface, air })
 *            the body it circles when she comes from there, `near` the corners of the
 *            whole way from a ship that is there already. With `place`, the radius of the
 *            ground there, it is no structure but the way down to a place on the destination
 * stars      between two stars: how far the light of either system reaches,
 *            { here, there }, metres, and whether the star is all there is to see,
 *            { bare }. The systems change places between them.
 */
export function planVoyage({ start, speed = 0, home = null, local = false, end, radius,
  settle = 'orbit', orbiting = false, obstacles = [], exit = null, residual = VOYAGE.residual, stars = null, hop = null, berth = null }) {
  const lane = berth?.lane, near = berth?.near, own = berth?.own, place = berth?.place;
  if (lane) end = lane[0];
  if (lane && !place) residual = BERTH.hand;
  const distance = end.length();
  const points = [], within = local || !!own || !!near;
  const altitude = home ? start.distanceTo(home.center) - home.surface : own ? start.distanceTo(own.center) - own.surface : local ? start.length() - (hop?.from ?? radius) : Infinity;
  const low = altitude < 90000;
  const steep = low ? .62 : 1.05;
  let entry = start, spiral = false;
  let corner = settle === 'orbit' && !lane && !local && !orbiting ? finalTurn(home ? home.center : start, end) : null;
  if (home && !local && !orbiting) {
    const offset = start.clone().sub(home.center), rise = offset.length(), gap = home.center.length();
    // From well outside the body it is an obstacle like any other.
    if (rise < .3 * gap) {
      // A moon inside the arrival orbit has to climb out to it first.
      const outward = gap - 1.06 * rise < 1.45 * distance;
      if (outward) corner = null;
      const bearing = corner ? corner.at.clone().sub(home.center).normalize() : home.center.clone().multiplyScalar((outward ? 1 : -1) / gap);
      const angle = turnPlane(offset.clone().normalize(), bearing).angle;
      const room = outward ? .3 * gap : min(.55 * gap, gap - 1.4 * distance);
      const reach = clamp(rise * exp(clamp(angle * 1.3, .45, 3.1)), rise * 1.06, max(rise * 1.06, room));
      departure(points, home.center, offset, bearing, reach, steep);
      entry = points.pop();
      spiral = true;
      local = outward;
    }
  }
  const far = entry.length(), hopped = hop && local ? hopWay(start, end, radius, hop.glide) : null;
  if (hopped) points.push(...hopped);
  else if (near) points.push(...rounded([start, ...near]));
  else if (lane) {
    // off the ground at a slant, else as the straight goes
    let heading = null;
    if (own && low) { const up = start.clone().sub(own.center).normalize(); heading = end.clone().sub(start).normalize(); if (heading.dot(up) < .5) heading.addScaledVector(up, .5 - heading.dot(up)).normalize(); }
    points.push(...runUp(entry, end, lane[1].clone().sub(end).normalize(), { heading, ground: berth.ground, body: own && { center: own.center, radius: own.radius + max(120000, 1.6 * (own.air || 0)) } }));
  } else if (orbiting) {
    // The destination circles the body being left.
    around(points, start.clone().sub(home.center), end.clone().sub(home.center), home.radius, 'orbit', false);
    for (const p of points) p.add(home.center);
  } else if (local || far < 1.35 * distance) around(points, entry, end, radius, settle, spiral);
  else if (corner && entry.distanceTo(corner.at) > 1.2 * corner.leg) runIn(points, entry, end, corner);
  else {
    const bearing = entry.clone().divideScalar(far);
    const swing = turnPlane(bearing, end.clone().normalize()).angle;
    const reach = min(distance * exp(clamp(swing * 1.75, .9, 3.5)), distance + .9 * (far - distance));
    points.push(entry.clone());
    // The straight leg only needs samples to carry the speed profile.
    for (const f of [.002, .02, .1, .3, .5, .7, .9, .98, .998]) {
      points.push(bearing.clone().multiplyScalar(far + (reach - far) * f));
    }
    arrival(points, bearing, reach, end, radius, settle);
  }

  const total = points.reduce((sum, p, i) => i ? sum + p.distanceTo(points[i - 1]) : 0, 0);
  if (!near && !(total > VOYAGE.shortest)) return null;
  const short = distance - (hopped ? hop.to : radius);
  const room = clamp(min(altitude, ...obstacles.map(o => start.distanceTo(o.center) - o.radius).filter(d => d > 0)),
    4e5, 1.1e7);
  const v0 = VOYAGE.launch * room;
  // Close to the ground the last kilometres may rush up at the ship.
  const v1 = place ? 1.4 * groundPace(lane.at(-1).length() - place) : lane ? BERTH.walk : hopped ? 1.4 * groundPace(short) : clamp((short < .4 * radius ? .9 : VOYAGE.arrive) * short, 20000, 4e6);
  const fine0 = near ? 300 : low || exit ? 1500 : .3 * v0, fine1 = lane && !near ? 6000 : near ? 900 : .3 * v1;

  let curve = resample(new Curve(points), fine0, fine1);
  if (exit) {
    // Run straight out of the structure and only then turn onto the course.
    const join = min(exit.length * 2.6, curve.length * .5);
    const to = curve.point(join, new Vector3()), t1 = curve.tangent(join, new Vector3());
    const chord = to.distanceTo(start), m0 = exit.direction.clone().multiplyScalar(chord * 1.25);
    t1.multiplyScalar(chord);
    const lead = [];
    for (let i = 0; i < 64; i++) lead.push(hermite(start, m0, to, t1, (i / 64) ** 1.5, new Vector3()));
    curve = resample(new Curve([...lead, ...curve.p.filter((_, i) => curve.s[i] >= join - 1e-6)]), fine0, fine1);
  }
  // The two bodies themselves count as well, down to the altitude flown at.
  const solid = [...obstacles, { center: new Vector3(), radius: radius + 30000, skin: .9995 }];
  if (home) solid.push({ center: home.center, radius: home.surface + 30000, skin: .9995 });
  if (own) solid.push({ center: own.center, radius: own.surface + 30000, skin: .9995 });
  if (!near) curve = clearObstacles(curve, solid, fine0, fine1);
  if (!curve) return null;
  curve = resample(curve, fine0, fine1);
  // The lane through the yard is swept clear as it is published: nothing may bow it.
  const gate = near ? 0 : curve.length;
  if (lane && !near) curve = resample(new Curve([...curve.p.slice(0, -1), ...rounded(lane)]), fine0, 900);
  // Round one and the same planet there is no straight to run in on.
  const dash = settle === 'orbit' && !lane && !local && !orbiting ? VOYAGE.dash * distance : 0, bite = .5 * dash * VOYAGE.brake;
  // She stands a little short of the end and drifts the rest while the light runs off her.
  const tail = dash ? residual * VOYAGE.still : 0, stand = curve.length - tail;
  if (tail) curve = new Curve([...curve.p.filter((_, i) => curve.s[i] < stand - .5 * tail), curve.point(stand, new Vector3()), curve.p.at(-1)]);

  // Ignition waits for clear air. Before that the ship climbs on its engines.
  const n = curve.p.length, { s, p, t } = curve;
  const body = near ? null : own ? own : home && (spiral || !local) ? home : local ? { center: new Vector3(), surface: radius, air: 0 } : null;
  let first = 0;
  const lift = body ? max(VOYAGE.climb, .3 * (home?.air || 0)) : 0;
  if (body && altitude < lift) {
    while (first < n - 2 && p[first].distanceTo(body.center) - body.surface < lift) first++;
  }
  // How high over the ground, along a hop. A short one stays below where the drive is lit.
  const over = hop && local && Float64Array.from(p, (q, i) => max(0, q.length() - hop.from - (hop.to - hop.from) * s[i] / curve.length));
  if (over) first = min(first, over.indexOf(max(...over)));
  const cap = new Float64Array(n).fill(Infinity);
  for (let i = 1; i < n - 1; i++) {
    const turn = atan2(_a.crossVectors(t[i - 1], t[i + 1]).length(), t[i - 1].dot(t[i + 1]));
    cap[i] = (hopped ? HOP.bend : lane && s[i] > .5 * gate ? BERTH.bend : VOYAGE.bend) * (s[i + 1] - s[i - 1]) / max(turn, 1e-9);
  }
  cap[0] = cap[1]; cap[n - 1] = cap[n - 2];
  for (let i = 1, old = cap[0]; i < n - 1; i++) {
    const here = cap[i];
    cap[i] = min(old, here, cap[i + 1]);
    old = here;
  }
  for (let i = 0; i < first; i++) {
    const h = max(0, p[i].distanceTo(body.center) - body.surface);
    cap[i] = min(cap[i], VOYAGE.climbSpeed + VOYAGE.climbRate * h);
  }
  // (both sides of the profile reach these, and together they fly a little less)
  if (over) for (let i = 0; i < n; i++) cap[i] = min(cap[i], 1.41 * groundPace(over[i]));
  if (place) for (let i = 0; i < n; i++) cap[i] = min(cap[i], 1.41 * groundPace(p[i].length() - place));
  if (own) for (let i = 0; i < n; i++) cap[i] = min(cap[i], 1.41 * groundPace(p[i].distanceTo(own.center) - own.surface));
  if (near) for (let i = 0; i < n; i++) cap[i] = min(cap[i], (s[i] + 450) / BERTH.start);
  const out = new Float64Array(n), back = new Float64Array(n), v = new Float64Array(n);
  out[0] = clamp(speed, 40, 1500);
  // The second gear waits until the course is straight for good, not just swinging
  // past the bearing, and clear of the body left behind.
  let shift = 0, since = 0, settled = n >> 1;
  const straight = (i, cone = .9985) => t[i].dot(t[n >> 1]) > cone && !(home && p[i].distanceTo(home.center) < 3.4 * home.radius);
  while (stars && settled > first + 1 && straight(settled - 1, .992)) settled--;
  for (let i = 1; i < n; i++) {
    const ds = s[i] - s[i - 1], u = out[i - 1];
    // The last degree or two of the turn must not slow the second gear.
    if (shift && straight(i)) cap[i] = Infinity;
    const rise = shift ? PASSAGE.rise : VOYAGE.rise;
    out[i] = min(cap[i], i <= first ? sqrt(u * u + 2 * VOYAGE.climbAccel * ds)
      : u < v0 ? sqrt(u * u + 2 * v0 / rise * ds) : u + ds / rise);
    if (i > first) since += 2 * ds / (u + out[i]);
    if (stars && !shift && since > PASSAGE.after && i >= settled && straight(i)) shift = i;
  }
  back[n - 1] = residual;
  const inner = stars ? min((stars.bare ? PASSAGE.innerStar : PASSAGE.inner) * distance, .2 * curve.length) : Infinity;
  const pace = left => left < inner ? left / VOYAGE.fall : inner / VOYAGE.fall + (left - inner) / PASSAGE.fall;
  const top = stars ? curve.length / (PASSAGE.cruise[0] + (PASSAGE.cruise[1] - PASSAGE.cruise[0])
    * clamp(log(curve.length / PASSAGE.span[0]) / log(PASSAGE.span[1] / PASSAGE.span[0]), 0, 1)) : Infinity;
  for (let i = n - 2; i >= 0; i--) {
    const ds = s[i + 1] - s[i], u = back[i + 1], left = max(0, curve.length - tail - s[i]);
    const fall = lane ? BERTH.fall + (BERTH.far - BERTH.fall) * clamp(log(max(left, 1) / BERTH.sight[0]) / log(BERTH.sight[1] / BERTH.sight[0]), 0, 1)
      : hopped ? HOP.fall : left < inner ? VOYAGE.fall : PASSAGE.fall;
    back[i] = min(max(cap[i], residual), dash
      ? min(residual + (left < bite ? dash * sqrt(left / bite) : max(dash, pace(left))), max(u + ds / fall, sqrt(u * u + 6 * dash / VOYAGE.brake * ds)))
      : u < v1 ? sqrt(u * u + 2 * v1 / (lane || hopped ? fall : VOYAGE.fall) * ds) : u + ds / (lane || hopped ? fall : VOYAGE.fall));
  }
  // Once she is round and on her way in, she only ever slows: a second dash between
  // two bends of the way in reads as a stumble.
  if (lane) for (let i = 1, on = false; i < n; i++) {
    on ||= i > first && (near ? curve.length : gate) - s[i] < 4 * BERTH.sight[0] && back[i] < out[i];
    if (on) back[i] = min(back[i], max(back[i - 1], (curve.length - s[i]) / 7));
  }
  const time = new Float64Array(n);
  let peak = 0;
  for (let i = 0; i < n; i++) {
    v[i] = max(40, 1 / sqrt(1 / out[i] ** 2 + 1 / back[i] ** 2 + 1 / top ** 2));
    if (v[i] > v[peak]) peak = i;
    if (i) time[i] = time[i - 1] + 2 * (s[i] - s[i - 1]) / (v[i] + v[i - 1]);
  }
  // Near a body the ship turns with its ground, as in free flight. Time spent
  // there, counted from the start for one end and to the finish for the other.
  const spun = new Float64Array(n), spin = new Float64Array(n);
  const grip = (d, r) => 1 - smoothstep(.7, 1.05, (d - r) / r);
  // (over the body a berth circles everything goes round together, near the berth from anywhere)
  const fixed = !!berth?.fixed || !!(hop && local);
  const w0 = i => fixed ? 1 : home ? grip(p[i].distanceTo(home.center), home.radius) : within ? grip(p[i].length(), radius) * (i <= peak) : 0;
  const w1 = i => fixed ? 0 : place ? grip(p[i].length(), radius) : lane ? 1 - smoothstep(4e5, 2.4e6, p[i].length()) : settle === 'orbit' || (!home && within && i <= peak) ? 0 : grip(p[i].length(), radius);
  for (let i = 1; i < n; i++) spun[i] = spun[i - 1] + (time[i] - time[i - 1]) * (w0(i - 1) + w0(i)) * .5;
  for (let i = n - 2; i >= 0; i--) spin[i] = spin[i + 1] + (time[i + 1] - time[i]) * (w1(i) + w1(i + 1)) * .5;
  let settleAt = n - 1;
  while (settleAt > peak && (dash ? stand - s[settleAt - 1] < bite : back[settleAt - 1] < v1)) settleAt--;
  // How brightly the drive burns: by how high a hop is over the ground, and hardly for a short way.
  const bright = clamp(log(v[peak] / 6e4) / log(8), 0, 1);
  const field = over ? at => { const i = curve.index(at); return bright * smoothstep(...HOP.field, over[i] + (over[i + 1] - over[i]) * (at - s[i]) / (s[i + 1] - s[i])); }
    : near ? () => 0 : place ? at => at < s[peak] ? 1 : smoothstep(...HOP.field, curve.point(at, _a).length() - place) : lane ? () => bright : null;
  return { curve, v, time, field, bright: field ? bright : 1, hop: !!hopped, fixed, ...(lane && { lane: gate, up: berth.up, wait: place ? 0 : curve.length - BERTH.wait, over: place ? new Vector3() : own?.center, place: !!place }), seconds: time[n - 1], length: curve.length, heading: curve.tangent(0, new Vector3()),
    ignite: s[first], climbs: first > 0, brake: s[settleAt], snap: dash ? stand - bite * (VOYAGE.snap / VOYAGE.brake) ** 2 : place ? s[p.findIndex((q, i) => i > peak && q.length() - place < HOP.field[1])] : lane ? max(s[peak], gate - BERTH.lets) : hopped ? curve.length : s[settleAt], stand, peak: s[peak], top: v[peak], dash, settle, residual,
    ...(stars && { shift: s[shift], down: curve.length - inner, cross: curve.length * stars.here / (stars.here + stars.there) }),
    distance, radius, spun, spin, frame: home ? 'home' : within ? 'target' : 'space' };
}

// Where the plan is `dt` seconds after `s`: exact, so that a slow clock cannot
// step over the brakes and creep the last of the way.
function after(plan, s, dt) {
  const { curve, time, v } = plan, now = timeAt(plan, s) + dt;
  if (now >= plan.seconds) return plan.length;
  let i = curve.index(s);
  while (time[i + 1] <= now) i++;
  const span = time[i + 1] - time[i], t = now - time[i];
  return curve.s[i] + t * (v[i] + (v[i + 1] - v[i]) * t / span * .5);
}

export function sampleSpeed(plan, s) {
  const { curve, v } = plan;
  s = clamp(s, 0, curve.length);
  const i = curve.index(s), h = curve.s[i + 1] - curve.s[i];
  const f = (s - curve.s[i]) / h;
  // Constant acceleration between samples.
  return sqrt(v[i] ** 2 * (1 - f) + v[i + 1] ** 2 * f);
}

// Read a list kept per sample at `s`, evenly in time. The ship gains speed
// between two samples, so distance is no measure of how far along it is.
export function lapse(plan, list, s) {
  const { curve, v, time } = plan;
  s = clamp(s, 0, curve.length);
  const i = curve.index(s), part = s - curve.s[i];
  const f = 2 * part / (v[i] + sampleSpeed(plan, s)) / (time[i + 1] - time[i]);
  return list[i] + (list[i + 1] - list[i]) * clamp(f, 0, 1);
}
export const timeAt = (plan, s) => lapse(plan, plan.time, s);

const _q = new Quaternion(), _inv = new Quaternion(), _e = new Vector3();

/**
 * Rotate a hull towards `ahead` on finite torque. `rates` are body rates, so
 * the same signal drives the jets, the pilot's hands and the chase camera.
 * Returns the remaining angle.
 */
export function steerHull(quat, rates, ahead, up, dt, { rate = VOYAGE.helm, roll = 0, torque = 1.9 } = {}) {
  let angle = 0;
  const steps = max(1, Math.ceil(dt * 120)), h = dt / steps;
  for (let i = 0; i < steps; i++) {
    _inv.copy(quat).invert();
    _e.copy(ahead).applyQuaternion(_inv);
    const side = hypot(_e.x, _e.y);
    angle = atan2(side, -_e.z);
    // Dead astern has no shortest way round. Yaw keeps the horizon.
    const x = side > 1e-6 ? _e.y / side : 0, y = side > 1e-6 ? -_e.x / side : 1;
    const want = min(rate, 3.1 * angle, sqrt(1.25 * torque * angle));
    let wz = 0;
    if (roll > 0 && up) {
      _e.copy(up).applyQuaternion(_inv);
      wz = clamp(1.4 * atan2(-_e.x, _e.y), -.42, .42) * roll * min(1, hypot(_e.x, _e.y) * 1.6);
    }
    const spin = (key, target, limit) => {
      const w = rates[key], step = limit * h;
      rates[key] = w + clamp((target - w) * (1 - exp(-11 * h)), -step, step);
      return (w + rates[key]) * .5 * h;
    };
    const dx = spin('x', x * want, torque * 1.12), dy = spin('y', y * want, torque), dz = spin('z', wz, .8);
    const a = hypot(dx, dy, dz);
    if (a > 1e-12) quat.multiply(_q.setFromAxisAngle(_e.set(dx / a, dy / a, dz / a), a)).normalize();
  }
  return angle;
}

const WORLD_UP = new Vector3(0, 1, 0);

/** How much she still goes along with what she left, 0..1: let go of over the crossing, never in one step. */
export function holdAt(plan, s) {
  return plan.fixed ? 1 : 1 - (plan.shift ? smoothstep(0, 3.5, log(max(1, s / plan.shift))) : smoothstep(.02, .75, s / plan.length));
}

/**
 * The flight itself. `route` supplies the live world:
 *   anchor(out)   centre of the destination
 *   home(out)     centre of the departure body, or null
 *   plan(nav)     a fresh plan from the present position, or null
 *   ready()       the destination can be shown
 *   aim(end)      optional: the handover point as of the predicted arrival
 *   turn(end, seconds, out)   how far the 'home' or 'target' ground turns in that time
 *   cross()       between two stars: put the far system in place of this one
 */
export class Voyage {
  constructor(route, nav) {
    this.route = route;
    this.name = route.name;
    this.phase = 'align';
    this.charge = 0;
    this.age = 0;          // since the order
    this.run = 0;          // since ignition
    this.s = 0;
    this.speed = 0;
    this.rush = 0;         // 0..1 presence of the drive in picture and sound
    this.glow = 0;         // the drive gathering at the bow
    this.surge = 0;        // the instant it lets go
    this.flare = 0;        // the instant it lets go of us
    this.flareAge = 10;
    this.clench = 0;       // 0..1 through the final braking, gone a moment after it
    this.released = false;
    this.waiting = false;
    this.deep = 0;         // 0..1 presence of the second gear, between two stars
    this.gearAge = 0;      // since it went in
    this.easeAge = 10;     // since it came out
    this.crossed = false;
    this.hold = 1;         // share of the planned speed while the far system is not ready
    this.stick = { x: 0, y: 0 };
    this.axis = new Vector3();
    this.shift = new Vector3();
    this.anchor0 = new Vector3();
    this.anchor1 = new Vector3();
    this.ahead = new Vector3();
    this.origin = new Vector3();
    this.lean = new Quaternion();
    this.homeStart = null;
    this.plan = route.plan(nav);
    this.heading = this.plan?.heading.clone();
  }

  get flying() { return this.phase === 'climb' || this.phase === 'run' || this.phase === 'drop'; }
  get done() { return this.phase === 'done'; }
  get arrived() { return this.done && !this.left; }
  /** Closing under the braking half of the profile. */
  get closing() { return this.phase === 'run' && this.s > this.plan.peak; }
  get remaining() {
    const { plan } = this;
    if (!this.flying) return plan.seconds + max(0, 1 - this.charge) * VOYAGE.spool;
    return max(0, plan.seconds - (plan.dash ? VOYAGE.still : 0) - timeAt(plan, this.s));
  }
  /** The drive burns, for the eye and the ear. */
  get lit() { return this.phase === 'run' && !this.released && (!this.plan.field || this.plan.field(this.s) > .25); }
  /** In the second gear there is nowhere to stop. */
  get between() { return this.phase === 'run' && this.s >= this.plan.shift && this.s < this.plan.down; }
  /** What the dial shows: waiting for the far system is not slowing down. */
  get shown() { return this.between ? sampleSpeed(this.plan, this.s) : this.speed; }
  /** Pace between the stars, as a share of the top speed of this flight. */
  get rate() { return this.flying ? sampleSpeed(this.plan, this.s) / this.plan.top : 0; }
  get distance() { return this.flying ? max(0, this.plan.length - this.s) : this.plan.length; }

  begin(nav) {
    const { route } = this;
    // The ship has drifted while it turned.
    const plan = route.plan(nav);
    if (!plan) { this.phase = 'done'; this.left = this.blocked = true; return; }
    this.plan = plan;
    route.anchor(this.anchor0);
    this.homeStart = route.home?.(new Vector3())?.sub(this.anchor0) || null;
    // Without a body to leave, the departure point itself is the fixed frame.
    this.origin.copy(this.anchor0);
    this.s = this.slip = 0;
    this.clock = route.clock?.() ?? 0;
    this.speed = plan.v[0];
    this.phase = plan.climbs ? 'climb' : 'run';
    this.place(nav);
  }

  // Leaving early keeps the course and sheds the field. The hull never stops dead.
  leave() {
    if (this.phase === 'drop' || this.done || this.between) return;
    if (this.plan.dash && this.released) { this.phase = 'done'; return; }
    this.left = true;
    if (!this.flying) { this.phase = 'done'; return; }
    if (this.phase === 'run' && !this.released) this.release();
    this.phase = 'drop';
    this.dropAge = 0;
    this.dropSpeed = this.speed;
  }

  release() {
    this.released = true;
    this.flareAge = 0;
  }

  step(dt) {
    const { plan } = this;
    if (this.phase === 'drop') {
      this.dropAge += dt;
      const k = max(0, 1 - this.dropAge / VOYAGE.drop);
      // (among the structures of a yard she all but stops)
      const keep = min(plan.wait ? clamp((plan.length - this.s) / 40, 30, 760) : VOYAGE.residual * 2, this.dropSpeed);
      // The original profile still guards the end of the route.
      this.speed = min(keep + (this.dropSpeed - keep) * k ** 4, sampleSpeed(plan, this.s) + keep);
      this.s += this.speed * dt;
      if (!k || this.s >= plan.length) this.phase = 'done';
      return;
    }
    this.hold += (1 - this.hold) * (1 - exp(-dt * 2.5));
    if (this.held) this.hold = min(this.hold, max(0, (plan.cross ?? plan.wait) - this.s) * (plan.cross ? 2.5 : .8) / sampleSpeed(plan, this.s));
    this.s = after(plan, this.s, dt * this.hold);
    this.speed = sampleSpeed(plan, this.s) * this.hold;
    if (this.phase === 'climb' && this.s >= plan.ignite) this.phase = 'run';
    if (this.phase === 'run') {
      this.run += dt;
      // Before a planet it holds until the ship all but stands, and lets go at once.
      // Along one it goes as soon as the pace has gone out of it.
      const slow = !plan.dash && !plan.field && (this.remaining < 3 || (this.closing && this.speed < min(9e5, plan.top * .35)));
      if ((slow || this.s >= plan.snap) && !this.released) this.release();
    }
    if (this.s >= plan.length - 1) {
      this.phase = 'done';
      this.speed = min(this.speed, plan.residual);
    }
  }

  /** Advance. Returns the hull's angular error for the alignment phase. */
  update(dt, nav, rates) {
    this.age += dt;
    const { route, plan } = this;
    if (!plan) { this.phase = 'done'; this.left = this.blocked = true; return; }
    if (this.phase === 'align') {
      this.off = steerHull(nav.quat, rates, this.heading, null, dt);
      const low = plan.climbs;
      if (this.off < .5 || low) this.charge = min(1, this.charge + dt / VOYAGE.spool);
      this.waiting = this.charge >= 1 && !plan.cross && !plan.wait && !route.ready();
      if (low ? this.off < .3 : this.charge >= 1 && this.off < .05 && !this.waiting) this.begin(nav);
    } else if (this.flying) {
      this.keepTime(dt);
      if (plan.wait) this.held = !route.ready();
      if (plan.cross && !this.crossed) {
        this.held = !route.ready();
        if (!this.held && this.s + this.speed * dt >= plan.cross) this.crossed = route.cross() !== false;
      }
      const steps = max(1, Math.ceil(dt * 90));
      for (let i = 0; i < steps && this.flying; i++) this.step(dt / steps);
      if (this.phase === 'climb' || (plan.climbs && this.charge < 1)) this.charge = min(1, this.charge + dt / VOYAGE.spool);
      this.place(nav);
      this.point(dt, nav, rates);
    }
    this.light(dt);
  }

  // The planets run on their own clock, which a dropped frame does not hold up.
  keepTime(dt) {
    const { route, plan } = this, now = route.clock?.() ?? 0;
    const i = plan.curve.index(this.s);
    this.slip += (route.clock ? now - this.clock - dt : 0) * (plan.spun[i + 1] - plan.spun[i]) / (plan.time[i + 1] - plan.time[i]);
    this.clock = now;
  }

  place(nav) {
    const { route, plan, s } = this;
    route.anchor(this.anchor1);
    const f = s / plan.length;
    plan.curve.point(s, nav.pos).add(this.anchor1);
    const hold = holdAt(plan, s);
    this.lean.identity();
    if (hold > 0) {
      // (what is laid out against a turning body goes round with it exactly)
      const spun = plan.fixed ? 1 : route.turn ? lapse(plan, plan.spun, s) + this.slip : 0;
      const round = end => plan.fixed ? route.since(_q) : route.turn(end, spun, _q);
      if (this.homeStart) {
        const now = route.home(_c)?.sub(this.anchor1);
        if (now) {
          if (spun > 0) {
            this.lean.slerp(round('home'), hold);
            nav.pos.sub(this.anchor1).sub(this.homeStart).applyQuaternion(this.lean).add(this.homeStart).add(this.anchor1);
          }
          nav.pos.addScaledVector(now.sub(this.homeStart), hold);
        }
      } else if (plan.frame === 'space') nav.pos.addScaledVector(_c.subVectors(this.origin, this.anchor1), hold);
      else if (spun > 0) {
        this.lean.slerp(round('target'), hold);
        nav.pos.sub(this.anchor1).applyQuaternion(this.lean).add(this.anchor1);
      }
    }
    const spin = route.turn ? lapse(plan, plan.spin, s) : 0;
    if (spin > 0) {
      route.turn('target', spin, _q).invert().slerp(_inv.identity(), hold);
      this.lean.premultiply(_q);
      nav.pos.sub(this.anchor1).applyQuaternion(_q).add(this.anchor1);
    }
    // A landmark keeps turning with its planet while we are under way.
    if (route.aim && !plan.fixed && f > .25 && (!plan.cross || this.crossed)) {
      const now = route.aim(plan.seconds - timeAt(plan, s));
      if (now) nav.pos.addScaledVector(now.sub(plan.curve.p.at(-1)), smoothstep(.25, 1, f));
    }
    nav.pos.add(this.shift);
    plan.curve.tangent(s, this.axis).applyQuaternion(this.lean);
  }

  // Keep whatever a terrain, station or corona guard added after place().
  absorb(delta, dt) {
    this.shift.multiplyScalar(exp(-dt * .8)).add(delta);
    if (this.shift.length() > 4000 + .02 * this.s) this.leave();
  }

  point(dt, nav, rates) {
    const { plan, s } = this;
    // Look a moment ahead so the hull does not trail its own path.
    const lead = min(plan.length, s + this.speed * .3);
    const ahead = plan.curve.tangent(lead, this.ahead).applyQuaternion(this.lean);
    const centre = plan.curve.point(lead, _d).applyQuaternion(this.lean).negate();
    const range = centre.length();
    // The nose follows the path out and turns to the destination only while closing
    // on it. Nobody flies stern first.
    const closing = smoothstep(.6, 1.2, s / plan.peak);
    const near = plan.frame === 'target';
    let up = WORLD_UP;
    if (near) {
      // Over the ground she came from the wings keep to its horizon.
      const k = smoothstep(plan.radius * 1.9, plan.radius * 1.06, range);
      up = _b.copy(WORLD_UP).lerp(_a.copy(centre).divideScalar(-range), k).normalize();
    }
    if (plan.lane != null) {
      // Up is away from the ground below, then what is up at the door. She leans into every turn.
      const left = plan.length - s, home = plan.over;
      if (home) up = _b.copy(centre).negate().sub(_a.copy(home).applyQuaternion(this.lean)).normalize();
      up = _b.copy(up).lerp(_a.copy(plan.up).applyQuaternion(this.lean), smoothstep(9e5, 6e4, left)).normalize();
      const on = plan.curve.tangent(min(plan.length, s + this.speed * .9), _a).applyQuaternion(this.lean).sub(this.axis);
      up.addScaledVector(on, 2.6 * smoothstep(400, 6000, left)).normalize();
    } else if (this.phase !== 'climb') {
      if (plan.settle === 'skim') {
        // Bring the horizon into frame, then level the wings with it.
        const k = plan.hop ? 0 : closing * smoothstep(plan.radius * 1.9, plan.radius * 1.06, range);
        if (k > 0) {
          const down = centre.divideScalar(range), dip = Math.acos(min(1, plan.radius / range)) + .07;
          const level = _c.copy(ahead).addScaledVector(down, -ahead.dot(down)).normalize();
          ahead.lerp(level.multiplyScalar(cos(dip)).addScaledVector(down, sin(dip)), k).normalize();
          if (!near) up = _b.copy(WORLD_UP).lerp(_a.copy(down).negate(), k).normalize();
        }
        // One place on the ground: end with it in front of the glass.
        const place = this.route.sight?.();
        if (place) {
          place.sub(nav.pos).add(this.anchor1).normalize();
          ahead.lerp(place, smoothstep(6.5, 2, this.remaining)).normalize();
        }
      } else {
        // Around one body the path may end going away from it. She turns last, when the pace is gone.
        const k = closing * (near ? smoothstep(5, 2.2, this.remaining) : 1)
          * smoothstep(plan.distance * 7, plan.distance * 1.2, range);
        if (k > 0) ahead.lerp(centre.divideScalar(range), k).normalize();
      }
    }
    // The stick only leans the nose. The field holds the course.
    const { stick } = this;
    if (stick.x || stick.y) {
      _e.set(stick.x * .16, -stick.y * .11, 0).applyQuaternion(nav.quat);
      ahead.add(_e).normalize();
    }
    const level = this.phase === 'climb' ? 0 : smoothstep(.6, 3.5, this.run);
    steerHull(nav.quat, rates, ahead, up, dt, { rate: .95, roll: level, torque: 1.5 });
  }

  /** 0..1, how fast it should feel: the real range spans seven decades. */
  get pace() {
    return this.flying ? clamp(log(max(1, this.speed / 2e4)) / log(3000), 0, 1) : 0;
  }

  light(dt) {
    const run = this.phase === 'run', lit = run && !this.released;
    this.flareAge = min(10, this.flareAge + dt);
    // A hard edge going in, an instant release coming out.
    const burn = lit ? this.plan?.field?.(this.s) ?? 1 : 0;
    this.rush += (burn - this.rush) * (1 - exp(-dt * (lit ? 3.4 : this.plan?.dash ? 13 : 5.5)));
    if (!burn && this.rush < .002) this.rush = 0;
    // The bow lights up for the last moments before the jump, not all the way up.
    const { plan } = this;
    let gather = 0;
    if (this.phase === 'climb') gather = 1 - smoothstep(.1, 2.3, timeAt(plan, plan.ignite) - timeAt(plan, this.s));
    else if (this.phase === 'align' && plan && !plan.climbs) gather = this.charge;
    else if (run && this.s < plan.shift) gather = 1 - smoothstep(0, 1.1, timeAt(plan, plan.shift) - timeAt(plan, this.s));
    gather *= gather * (plan?.hop && plan.climbs ? 0 : plan?.bright ?? 1);
    this.glow += (gather - this.glow) * (1 - exp(-dt * (gather > this.glow ? 9 : 5)));
    this.clench = run && plan.dash && this.s > plan.brake && !this.released
      ? 1 - sqrt(max(0, plan.stand - this.s) / (plan.stand - plan.brake)) : this.clench * exp(-dt * 9);
    const kick = age => age < 1.6 ? sin(PI * min(1, age / 1.6) ** .5) ** 2 : 0;
    const flash = age => age < 1.3 ? (1 - age / 1.3) ** 2 * smoothstep(0, .05, age) : 0;
    const kicks = plan?.hop && plan.climbs ? 0 : plan?.bright ?? 1;
    this.surge = run ? kicks * kick(this.run) : 0;
    this.flare = kicks * flash(this.flareAge);
    if (!plan?.cross) return;
    // The second jump, harder than the first, and the step back down.
    const { between } = this;
    if (between) this.gearAge += dt;
    else if (this.gearAge) this.easeAge = this.easeAge === 10 ? 0 : min(9.9, this.easeAge + dt);
    this.deep += ((between ? 1 : 0) - this.deep) * (1 - exp(-dt * (between ? 2.6 : 3.2)));
    if (between) this.surge = max(this.surge, kick(this.gearAge));
    this.flare = max(this.flare, .4 * flash(this.easeAge));
  }
}
