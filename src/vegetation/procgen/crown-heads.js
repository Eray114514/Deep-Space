// The leaves of a crown that is not one round mass. A grown tree has let go of
// most of its limbs; each of those it kept has made a crown of its own, and
// between them one sees wood, shade and sky. So the heads come first, a few,
// some of them three times as large as others, set out apart from each other;
// then the clumps on each, which differ as much again. ./crown-grower.js grows
// the wood that carries them.
//
// `crown.heads` of a habit:
//   count     how many
//   size      the least and the most of their radii, as shares of the crown's own
//   rare      how much rarer the large are than the small
//   flat      how high a head is for its width
//   gap       metres of sky between two of them
//   nest      how far in below another one may reach, as a share of the smaller
//   aside     how far from the bole the largest stands, as a share of the crown's radius
//   drop      metres from the top of the crown to the heads at its rim
//   stagger   metres they stand higher and lower than that
//   roof      metres that one may still stand over the top of the crown for all that
//   under     how far down a head bears leaves: 0 only its upper half, 1 all round
//   loose     share of its clumps that have come away from it
//   ragged    how far a head is from round: 0 a ball, 1 torn into lobes and drawn out the way it grew
//   arms      ([least, most]) limbs that leave the bole, where several heads share one
import { vnoise3 } from './noise.js';
import { GOLDEN_ANGLE } from './vec3.js';

// A tree half grown has begun to part into heads, no more: they stand close,
// rounder, one under another, and leaves are left on the wood between them.
function headsOf(habit) {
  const H = { rare: 1.5, nest: 0.3, aside: 0, under: 0.15, loose: 0.14, ragged: 0, ...habit.crown.heads };
  if (habit.stage !== 'mid') return H;
  return {
    ...H, count: H.count.map((n) => n * 0.85), flat: H.flat + (0.85 - H.flat) * 0.45, gap: H.gap * 0.3, nest: Math.max(H.nest, 0.9),
    drop: H.drop * 0.8, under: H.under + 0.4, loose: H.loose + 0.16,
  };
}

/** The heads: how far from the bole's line (x, z), how high (y), how large (r). The largest come first. */
export function setHeads(habit, rng, fate) {
  const { count, size, rare, flat, gap, nest, aside, drop, stagger, roof = Infinity } = headsOf(habit);
  const R = habit.width / 2, top = habit.height * 1.03 * fate.tall;
  const n = Math.max(3, Math.round(count[0] + (count[1] - count[0]) * rng()));
  const radii = Array.from({ length: n }, (_, i) => R * (size[0] + (size[1] - size[0]) * (i ? rng() ** rare : 0.9 + 0.1 * rng()))).sort((a, b) => b - a);
  const heads = [];
  // (one that finds no room at its size tries at a lesser one, and then never grew)
  for (const wanted of radii) for (const r of [wanted, wanted * 0.8, wanted * 0.62]) {
    let best = null, least = Infinity;
    for (let k = 0; k < 110; k++) {
      const a = rng() * Math.PI * 2, d = Math.max(0, R * fate.reach(a) - r * 0.92) * Math.sqrt(rng()), x = Math.cos(a) * d, z = Math.sin(a) * d;
      const y = Math.min(top - r * flat + roof, top - r * flat - drop * (d / R) ** 2 + stagger * (2 * rng() - 1) * (heads.length ? 1 : 0.4));
      // it would sooner stand near the bole; it must stand clear of the rest
      let cost = heads.length ? 0.35 * d / R : Math.abs(d / R - aside);
      if (d > 0.3 * R && fate.lost(a)) cost += 9;
      if (fate.life === 'broken') cost += 4 * Math.max(0, 1 - d / (0.42 * R));
      for (const h of heads) {
        // (further in under the other the shade would have had it)
        const over = Math.min(1, Math.max(0, Math.abs(y - h.y) / ((r + h.r) * flat) - 0.8)), short = r + h.r + gap - Math.hypot(x - h.x, z - h.z) - over * Math.min(r, h.r) * nest;
        if (short > 0) cost += (short / Math.min(r, h.r)) ** 2 * 6;
      }
      if (cost < least) { least = cost; best = { x, y, z, r, d, spin: a }; }
    }
    if (heads.length && least > 1) continue;
    heads.push(best);
    break;
  }
  return heads;
}

/** The clumps on them, as growCrown wants its clumps. `axisAt` is the bole's line. */
export function clumpHeads(heads, habit, rng, axisAt) {
  const C = habit.crown, { flat, under, loose, ragged } = headsOf(habit), clumps = [];
  const all = heads.reduce((sum, h) => sum + h.r ** 1.7, 0);
  for (const [index, h] of heads.entries()) {
    const axis = axisAt(h.y), at = [axis[0] + h.x, h.y, axis[2] + h.z], wanted = Math.max(3, Math.round(C.clumps * h.r ** 1.7 / all)), own = [];
    let spacing = 1, misses = 0;
    // (it reaches further where it had the light, and is notched where a neighbour stood in it)
    const way = h.d > 0.5 ? Math.atan2(h.z, h.x) : h.spin, salt = 40 + index * 7.3 + h.r;
    const torn = (a, up, side) => 1 + ragged * (0.26 * side * Math.cos(a - way) + 0.62 * vnoise3(Math.cos(a) * side * 1.35 + salt, up * 1.35, Math.sin(a) * side * 1.35, 57));
    for (let tries = 0; own.length < wanted && tries < wanted * 60; tries++) {
      const first = !own.length, stray = own.length >= wanted * (1 - loose);
      const up = first ? 1 - 0.1 * rng() : 1 - (1 + under) * rng() ** 0.85, side = Math.sqrt(Math.max(0, 1 - up * up)), a = own.length * GOLDEN_ANGLE + rng() * 2.2;
      const radius = Math.min(C.size[1], Math.max(C.size[0], h.r * (first ? 0.5 + 0.16 * rng() : 0.2 + 0.4 * rng() ** 1.4))) * (stray ? 0.7 : 1);
      const out = stray ? h.r * (0.98 + 0.24 * rng()) : Math.max(0, h.r - radius * 0.6);
      const far = ragged ? out * torn(a, up, side) : out, centre = [at[0] + Math.cos(a) * side * far, at[1] + up * far * flat, at[2] + Math.sin(a) * side * far];
      const apart = Math.min(Infinity, ...own.map((c) => Math.hypot(centre[0] - c.centre[0], (centre[1] - c.centre[1]) / C.flat, centre[2] - c.centre[2]) / (radius + c.radius)));
      // (nor out of touch with the rest: the twig that carries it is too thin to be drawn, and it would hang in the air)
      if (apart < 0.6 * spacing || (ragged && !first && apart > 1.12)) {
        if (++misses > 12) { spacing *= 0.92; misses = 0; }
        continue;
      }
      misses = 0;
      own.push({ centre, radius, out: [Math.cos(a), 0, Math.sin(a)], x: 0.5 + 0.5 * up, shell: Math.max(0.3, side), node: -1, head: index });
    }
    clumps.push(...own);
  }
  return clumps;
}
