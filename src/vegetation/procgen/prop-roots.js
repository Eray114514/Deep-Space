// Roots that hold a tree up out of the water. A tree of the swamps does not stand in
// the mud on its bole: a few legs as thick as limbs leave it well above the flood, arch
// out and go down into the water on every side, thinner ones between them and beyond, and
// what is left of the bole runs out in the middle of them. Now and then a limb has let one
// down from high up, and it stands there as a hoop a man can walk under.
//
// `trunk.props` of a habit:
//   perch   how much of the bole's girth is left at its foot
//   legs    how many thick ones there are, `girth` how thick beside the bole, `from` the heights
//           they leave it at, `reach` how far out they come down, all in metres
//   thin    the same of the thin ones, with `radius` in metres
//   hoops   the same of the great ones, which leave it as high as limbs do
//   drops   threads that hang from the limbs into the water
//
// They feed nothing, so their thickness is set here, and they are grown after the tree
// from numbers of their own. The mesher takes them for wood like any other.
import { fbm3, smoothstep } from './noise.js';
import { GOLDEN_ANGLE, len, madd, sub } from './vec3.js';

const TURN = Math.PI * 2;
// How far down they go: under the bed, wherever that is
const DEEP = 1.3;

export function growProps(stems, push, habit, rng, sink) {
  const P = habit.trunk.props, trunk = stems[0], range = ([a, b]) => a + (b - a) * rng(), many = (n) => Math.round(range(n));
  const along = (y) => (y + sink) / trunk.length;
  // from the point `start`, out along `a`, to `reach` metres away and down into the bed
  const arch = (start, a, reach, lift, crook, points = 40) => {
    const bend = (rng() - 0.5) * 0.9, salt = Math.floor(rng() * 9973), path = [start];
    for (let i = 1; i <= points; i++) {
      const t = i / points, out = reach * (1 - (1 - t) ** 1.75), high = start[1] + lift * 6.75 * t * (1 - t) ** 2 - (start[1] + DEEP) * t ** 1.8;
      const sway = crook * smoothstep(0, 0.35, t), b = a + bend * t * t, q = [start[0] + Math.cos(b) * out, high, start[2] + Math.sin(b) * out];
      path.push([0, 1, 2].map((k) => q[k] + sway * (k === 1 ? 0.5 : 1) * fbm3(q[0] * 0.55 + 7 * k, q[1] * 0.55, q[2] * 0.55 - 5 * k, 2, salt)));
    }
    // (what the noise breaks off short, it heals)
    for (let pass = 0; pass < 3; pass++) for (let i = 1, was = path[0]; i < points; i++) { const p = path[i]; path[i] = [0, 1, 2].map((k) => 0.5 * p[k] + 0.25 * (was[k] + path[i + 1][k])); was = p; }
    return path;
  };
  const add = (points, order, parent, arc, radius) => {
    const index = push(points, order, parent, arc, -1), stem = stems[index];
    stem.radii = stem.arc.map((s, i) => radius(s / stem.length, points[i]));
    stem.prop = true;
    return index;
  };
  const knots = (salt) => (t) => 1 + 0.10 * Math.sin(t * 17 + salt) + 0.07 * Math.sin(t * 41 + 2 * salt);

  const spin = rng() * TURN;
  const root = (kind, a, thick, order = 1) => {
    const y = range(kind.from), at = trunk.at(along(y)), reach = range(kind.reach), r = thick ? at.radius * range(kind.girth) : range(kind.radius), wave = knots(rng() * 9);
    const points = arch(at.point, a, reach, (kind.lift ?? 0.25) * reach * (0.6 + 0.8 * rng()), 0.16 * reach);
    const leg = add(points, order, 0, y + sink, (t) => r * (1 - 0.40 * smoothstep(0, 0.6, t) + 0.16 * smoothstep(0.7, 0.85, t) - 0.5 * smoothstep(0.88, 1, t)) * wave(t));
    // it divides before it reaches the water
    for (let k = 0, n = many(kind.toes ?? [0, 0]); k < n; k++) {
      const stem = stems[leg], arc = stem.length * (0.26 + 0.3 * rng()), from = stem.at(arc / stem.length), side = (k % 2 ? -1 : 1) * (0.5 + 0.6 * rng());
      const own = from.radius * (0.5 + 0.22 * rng()), ripple = knots(rng() * 9);
      add(arch(from.point, a + side, from.point[1] * (0.42 + 0.5 * rng()) + 0.35, 0.08, 0.12 * reach, 28), order + 1, leg, arc, (t) => own * (1 - 0.34 * smoothstep(0, 0.7, t)) * ripple(t));
    }
    return leg;
  };
  const legs = many(P.legs.count);
  for (let k = 0; k < legs; k++) root(P.legs, spin + (k + 0.2 + 0.6 * rng()) / legs * TURN, true);
  for (let k = 0, n = many(P.thin.count); k < n; k++) root(P.thin, spin + 1 + k * GOLDEN_ANGLE + (rng() - 0.5) * 0.6, false);
  if (P.hoops) for (let k = 0, n = many(P.hoops.count); k < n; k++) root(P.hoops, spin + 2 + k * 2.1 + (rng() - 0.5), true);

  // what is left of the bole between them
  const girth = trunk.at(along(Math.max(...P.legs.from))).radius;
  trunk.points.forEach((p, i) => {
    const t = smoothstep(0.1, Math.max(...P.legs.from) * 0.92, p[1]);
    trunk.radii[i] = trunk.radii[i] * t + girth * (P.perch + (1 - P.perch) * t) * (1 - t);
  });

  const limbs = stems.map((_, i) => i).filter((i) => stems[i].order === 1 && stems[i].limb >= 0 && stems[i].length > 3);
  if (P.drops && limbs.length) for (let k = 0, n = many(P.drops); k < n; k++) {
    const parent = limbs[Math.floor(rng() * limbs.length)], stem = stems[parent], arc = stem.length * (0.2 + 0.45 * rng()), { point } = stem.at(arc / stem.length);
    const foot = [point[0] + (rng() - 0.5) * 0.9, -DEEP, point[2] + (rng() - 0.5) * 0.9], n2 = 7, salt = Math.floor(rng() * 9973), r = 0.010 + 0.016 * rng() ** 2;
    const line = Array.from({ length: n2 + 1 }, (_, i) => { const t = i / n2, p = madd(point, sub(foot, point), t); return [p[0] + 0.24 * Math.sin(Math.PI * t) * fbm3(t * 3, k, 1, 2, salt), p[1], p[2] + 0.24 * Math.sin(Math.PI * t) * fbm3(t * 3, k, 5, 2, salt)]; });
    if (len(sub(foot, point)) > 1.5) add(line, stem.order + 1, parent, arc, (t) => r * (1 + 0.5 * smoothstep(0.55, 0.9, t)));
  }
}
