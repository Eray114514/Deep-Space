// The ways of the two voyages that do not end before a whole planet: a hop to a place on
// the same ground, and the run up to a berth. Points and paces only, for planVoyage.
import { Vector3 } from 'three';

const { min, max, abs, sqrt, log, sin, cos, tan, asin, acos, atan2, hypot, ceil, PI } = Math;
const clamp = (x, a, b) => max(a, min(b, x));
const step = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const V = Vector3;

/** What makes a flight over ground: slopes in metres per metre, rates in rad/s, times in seconds. */
export const HOP = Object.freeze({
  climb: .62,         // how steeply she goes up from the ground,
  glide: .34,         // and comes down: at the place itself, so that it is ahead of the glass all the way
  steepest: .52,      // where hills stand before it
  bend: .24,          // she tips over the top no faster
  low: .72, high: 1.35,  // heights over the ground flown in a second: near it, and far over it
  fall: 3,            // seconds of the last braking
  field: [25e3, 110e3],  // the drive only shines well above the air
});

export const BERTH = Object.freeze({
  bend: .34,          // round a turn within sight of the yard
  fall: 2.35,         // seconds per e-fold from where the yard can be made out,
  far: 1.15,          // and further out
  sight: [6e5, 8e6],
  lets: 4.5e5,        // from the gate; there the drive lets go
  walk: 700,          // m/s, of which the last braking takes one `fall`
  hand: 24,           // m/s she is handed back at
  near: 170000,       // closer than this there is no voyage, only the way in
  start: 1.5,         // seconds per e-fold, off a standstill among the structures
  wait: 2600,         // before the door, for a berth that is still being fetched
});

/** Metres per second over ground that is `high` metres below: what the country under her can be drawn at. */
export function groundPace(high) {
  const k = HOP.low + (HOP.high - HOP.low) * clamp(log(max(high, 1) / 9000) / log(20), 0, 1);
  return k * max(high, 300);
}

function plane(from, to) {
  const axis = new V().crossVectors(from, to), s = axis.length(), angle = atan2(s, from.dot(to));
  if (s < 1e-9) { axis.set(0, 1, 0); if (abs(from.y) > .9) axis.set(1, 0, 0); axis.addScaledVector(from, -axis.dot(from)); }
  return { axis: axis.normalize(), angle };
}

/**
 * From one place to another over the same body: up at one slope, over the top in one
 * long bend and down at another, straight at the place. Null where she would have to dive.
 */
export function hop(from, end, radius, glide = HOP.glide) {
  const r0 = from.length(), r1 = end.length(), a = from.clone().divideScalar(r0), { axis, angle } = plane(a, end.clone().divideScalar(r1));
  const d = angle * radius, fall = r0 - r1;
  if (d < 20000 || fall > .9 * d) return null;
  const up = HOP.climb + (.05 - HOP.climb) * step(15000, 160000, r0 - radius);
  // where the top is, so that both ends come out as asked
  const top = clamp((glide * d - fall) / (up + glide), 0, .8 * d), wide = min(.62 * d, 2 * top, 1.9 * (d - top));
  let slope;
  if (top > .12 * d) slope = x => { const t = step(top - wide / 2, top + wide / 2, x); return up * (1 - t) - glide * t; };
  else {
    // from high up: down all the way, steepest in the middle
    const last = x => step(.6, 1, x), mid = x => step(0, .3, x) * (1 - last(x));
    let m = 0, l = 0; for (let i = 0; i < 200; i++) { m += mid((i + .5) / 200) / 200; l += last((i + .5) / 200) / 200; }
    const most = (fall / d - glide * l) / m;
    slope = x => -(most * mid(x / d) + glide * last(x / d));
  }
  const n = 260, at = i => { const t = i / n; return d * (t < .5 ? .5 * (2 * t) ** 2.6 : 1 - .5 * (2 - 2 * t) ** 2.6); };
  const xs = [0], hs = [0];
  for (let i = 1; i <= n; i++) {
    const x0 = at(i - 1), x1 = at(i), h = (x1 - x0) / 4; let rise = 0;
    for (let k = 0; k < 4; k++) rise += slope(x0 + (k + .5) * h) * h;
    xs.push(x1); hs.push(hs[i - 1] + rise);
  }
  const off = -fall - hs[n];
  return xs.map((x, i) => a.clone().applyAxisAngle(axis, angle * x / d).multiplyScalar(r0 + hs[i] + off * x / d));
}

/** Straight stretches with a bend at every corner, no wider than `room` metres to either side of it. */
export function rounded(corners, room = Infinity) {
  const out = [corners[0].clone()];
  const straight = (a, b) => { for (const f of [.02, .1, .25, .5, .75, .9, .98, 1]) out.push(a.clone().lerp(b, f)); };
  let here = corners[0];
  for (let i = 1; i < corners.length - 1; i++) {
    const at = corners[i], into = at.clone().sub(corners[i - 1]), on = corners[i + 1].clone().sub(at), l0 = into.length(), l1 = on.length();
    into.divideScalar(l0); on.divideScalar(l1);
    const turn = into.angleTo(on); if (turn < 1e-3) continue;
    const leg = min(room, .47 * l0, .47 * l1), first = at.clone().addScaledVector(into, -leg), last = at.clone().addScaledVector(on, leg), w = cos(turn / 2), m = ceil(turn / .06) + 4;
    straight(here, first);
    for (let k = 1; k <= m; k++) {
      const x = k / m, y = 1 - x, p = y * y, q = 2 * x * y * w, r = x * x;
      out.push(first.clone().multiplyScalar(p).addScaledVector(at, q).addScaledVector(last, r).divideScalar(p + q + r));
    }
    here = last;
  }
  straight(here, corners.at(-1));
  return out;
}

/** The turn onto the line through `gate` along `into`: a straight, an arc of a circle, a straight. The corners are given back. */
function wheel(entry, gate, into, size, ground) {
  const rel = entry.clone().sub(gate), q = new V(); let best = null;
  for (let r = size; r > 70000; r *= .84) {
    const lead = .45 * r, pre = gate.clone().addScaledVector(into, -lead); rel.subVectors(entry, pre);
    const ex = rel.dot(into), side = rel.clone().addScaledVector(into, -ex), ey = side.length(), ox = hypot(ex, ey - r);
    if (ox <= 1.06 * r) continue;
    if (ey > 1e-6 * r) side.divideScalar(ey); else { side.set(0, 1, 0).addScaledVector(into, -into.y); if (side.lengthSq() < .01) side.set(1, 0, 0).addScaledVector(into, -into.x); side.normalize(); }
    // in the plane of both: x along the line, y towards where she comes from, the circle resting on the line
    const way = atan2(r - ey, -ex) - asin(min(1, r / ox)), long = sqrt(max(0, ox * ox - r * r));
    let arc = -way % (2 * PI); if (arc < 0) arc += 2 * PI; if (arc > 5.6) arc = 0;
    const put = (x, y, out = new V()) => out.copy(pre).addScaledVector(into, x).addScaledVector(side, y);
    // Seconds, as near as matters: most of them go into the turning. None of it through the ground.
    let low = Infinity; if (ground) for (let i = 0; i <= 8; i++) { const a = way - PI / 2 + arc * i / 8; low = min(low, put(r * cos(a), r + r * sin(a), q).distanceTo(ground.center) - ground.radius); }
    const cost = arc / .24 + 2 * log(1 + long / 4e5) + .6 * log(size / r) + max(0, -low) / 12000;
    if (!best || cost < best.cost) best = { first: put(ex + long * cos(way), ey + long * sin(way)), put, r, arc, way, cost };
  }
  return best || { first: gate.clone(), put: (x) => gate.clone().addScaledVector(into, x), r: 1, arc: 0, way: 0, cost: 0 };
}

/**
 * From `entry` to `gate`, there going `into`. `heading`, if there is one, is how she sets out.
 * `ground` ({ center, radius }) is what the turn must not go into; `body`, the same way, what may
 * lie in between: she keeps to its horizon till the turn is in sight.
 */
export function runUp(entry, gate, into, { heading = null, body = null, ground = null } = {}) {
  const far = entry.distanceTo(gate), size = clamp(.32 * far, 110000, 700000), out = [entry.clone()];
  let from = entry, turn = wheel(from, gate, into, size, ground);
  if (body) {
    const { center, radius } = body, a = entry.clone().sub(center), r0 = a.length(); a.divideScalar(r0);
    let over = null;
    for (let pass = 0; pass < 4; pass++) {
      const b = turn.first.clone().sub(center), r1 = b.length(), { axis, angle } = plane(a, b.divideScalar(r1));
      // (the further round, the higher over it)
      const rc = min(max(radius + clamp(.15 * angle * radius - 120000, 0, 900000), r0), .985 * r1);
      const left = angle - acos(rc / r1), sees = r0 >= rc ? 0 : acos(clamp(radius / 1.02 / r0, 0, 1));
      if (left <= max(sees, .01)) break;
      const top = rc > r0 ? min(rc, r0 + .45 * r0 * left) : rc;
      over = { axis, left, rc: top }; from = a.clone().applyAxisAngle(axis, left).multiplyScalar(top).add(center); turn = wheel(from, gate, into, size, ground);
    }
    if (over) {
      // (its last slope is that of the straight which follows; a long way round arches higher)
      const { axis, left, rc } = over, arch = clamp(.13 * left * radius - 60000, 0, 1e6), on = turn.first.clone().sub(from).normalize(), rise = rc - r0, up = from.clone().sub(center).normalize().dot(on);
      const lifts = max(3, .7 * r0 * left / max(rise, 1)), m1 = clamp(tan(asin(clamp(up, -.8, .8))) * rc * left, -3 * abs(rise) - 1, 3 * abs(rise) + 1);
      for (let i = 1; i <= 90; i++) { const x = (i / 90) ** 1.7, y = 1 - x, f = rise > 1 ? (1 - Math.exp(-lifts * x)) / (1 - Math.exp(-lifts)) : x * x * (3 - 2 * x); out.push(a.clone().applyAxisAngle(axis, left * x).multiplyScalar(r0 + rise * f - m1 * x * x * y + arch * sin(PI * x) ** 2).add(center)); }
      heading = null;
    }
  }
  const { first, put, r, arc, way } = turn, line = first.clone().sub(from), long = line.length(); line.divideScalar(max(long, 1));
  // sets out the way she points and comes round onto the line in one bend
  let begun = 0;
  if (heading && long > 1000 && heading.angleTo(line) > .02) {
    const leg = min(.42 * long, 260000), at = from.clone().addScaledVector(heading, leg), last = from.clone().addScaledVector(line, begun = 2 * leg * min(1, .5 + .5 * heading.dot(line)) + .15 * leg);
    for (let i = 1; i <= 40; i++) { const x = i / 40, y = 1 - x; out.push(from.clone().multiplyScalar(y * y).addScaledVector(at, 2 * x * y).addScaledVector(last, x * x)); }
  }
  for (const f of [.002, .02, .1, .3, .5, .7, .9, .98, 1]) out.push(from.clone().addScaledVector(line, begun + (long - begun) * f));
  // about the circle: the way it goes at an angle p on it is (-sin p, cos p)
  const n = max(2, ceil(arc / .05)), p0 = way - PI / 2;
  for (let i = 1; i <= n && arc > 1e-3; i++) { const p = p0 + arc * i / n; out.push(put(r * cos(p), r + r * sin(p))); }
  const pre = put(0, 0); for (const f of [.1, .3, .6, .9, 1]) out.push(pre.clone().lerp(gate, f));
  return out;
}
