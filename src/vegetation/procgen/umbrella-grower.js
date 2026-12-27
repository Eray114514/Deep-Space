// A dragon tree: every few years each of its shoots flowers, and two or three grow on in
// the place of the one. No arm is ever left behind by the others, so after a few hundred
// years they all end in one surface, a low dome as wide as the tree is tall, closed above
// with stiff leaves and bare below, where one looks up into the ribs of an umbrella.
//
// So the ends come first, spread evenly under that dome, and the wood is what joins them:
// all of them are parted among the arms at the top of the bole, those of an arm in two (now
// and then in three), and so on until each has its own shoot. A fork lies as far under the
// leaves as the patch of them it has to serve is wide.
//
// `crown.umbrella` of a habit:
//   tips    shoots of a grown tree
//   arms    into how many the bole parts, the least and the most
//   rim     how far the edge of the dome hangs below its top, over the height of the tree
//   round   how the dome falls to it: 2 is a ball's, more is flat with a turned edge
//   uneven  metres its surface rises and falls by, from one arm's leaves to the next
//   even    how the depth of a fork goes by the share of the shoots it bears: 0.5 as the patch is wide, less keeps the forks closer under the leaves
//   out     how far the wood points away from the bole rather than up, 0 to 1
//   knots   how much thicker the wood is where it has divided
//   twig    radius of a shoot, metres
//   leaves  fans of leaves to a shoot, the least and the most
//   lean    degrees off the line of the shoot that the youngest stands, and the oldest
//   depth   metres of the shoot that they clasp
//   girth   how thick the bole is at so many heights from the ground to its top, over the habit's radius (none: it only tapers): a bottle
//   wood    radius that all its shoots add up to, where that is not the bole's
//   along   where on the bole its arms leave it, from and to, as shares of its height (none: it parts into them at its top)
//   sleeve  the dead leaves that a shoot keeps on: how far down it, metres, and how many
//   bend    metres from one ring of the wood to the next, where its arms are few and thick and turn short
//   bloom   flowers: at what share of the shoots, how many together, metres across the half of one, and their colour
//   crook   how far an arm strays from its line, over its length (0.045)
//   withered  a dead one: how many bare twigs to a shoot, how long, and the colour of what clings to them
//   flank   how far along an arm a shoot leaves it that has to turn back, where another goes on from its end (none: all from the end, and with
//           few leaves about them those are seen to stand on a sawn-off block)
//   low     share of the bole that is left where a tree divided when it was small: an old one of the open
import { makeRng } from '../../rng.js';
import { growTrunk } from './crown-grower.js';
import { fateOf } from './fate.js';
import { fbm3 } from './noise.js';
import { BLEACHED, deadBranch } from './spire-grower.js';
import { Stem } from './stem.js';
import { GOLDEN_ANGLE, across, add, len, lerp3, madd, norm, perpendicular, scale, sub } from './vec3.js';

const DEG = Math.PI / 180, TAU = Math.PI * 2, DOWN = [0, -1, 0];

export function growUmbrella(habit, rng, { sink = 0.45, seed = 0, variant } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1, mix = (a, b, t) => a + (b - a) * t;
  const U = habit.crown.umbrella, leaves = habit.leaves, H = habit.height, R = habit.width / 2, young = habit.stage === 'young' && !U.along;   // (one shoot; but a bottle has arms from the first)
  const fate = fateOf(makeRng('tree-life:' + seed), variant), life = young ? 'whole' : fate.life, stems = [];
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stem;
  };

  // ---- the bole ----
  const tall = H * fate.tall, low = life === 'spread' ? U.low ?? 0.4 : 1, hub = young ? H * 0.72 : tall * habit.bole * low, thick = habit.trunk.radius * (life === 'spread' ? 1.16 : 1);
  const trunk = push(growTrunk({ trunk: { ...habit.trunk, lean: habit.trunk.lean * (life === 'leaning' ? 2.4 : 1) } }, rng, sink, hub, []), 0, -1, 0, -1);
  // (it is thickest at the ground, slimmest past the middle, and swells again under its arms)
  const stout = (t) => { const G = U.girth, x = t * (G.length - 1), i = Math.min(G.length - 2, Math.floor(x)), f = x - i; return mix(G[i], G[i + 1], f * f * (3 - 2 * f)); };
  trunk.radii = trunk.arc.map((arc) => { const t = Math.min(1, Math.max(0, arc - sink) / hub); return thick * (U.girth ? stout(t) : 1 + (habit.trunk.taper ?? 0.3) * (1 - Math.min(1, 1.7 * t)) ** 1.6 - 0.14 * t); });

  // ---- the dome, and the shoots under it ----
  const foot = trunk.at(1).point, way = trunk.at(1).direction, tips = [];
  const middle = life === 'leaning' ? [foot[0] + Math.cos(fate.at) * R * 0.16, foot[2] + Math.sin(fate.at) * R * 0.16] : [foot[0] + way[0] * 0.6, foot[2] + way[2] * 0.6];
  const salt = seed % 911, wide = (a) => R * fate.reach(a) * (1 + 0.2 * fbm3(Math.cos(a) * 1.4 + salt, Math.sin(a) * 1.4, 3.7, 2, seed % 7919));
  const dome = (x, z) => {
    const dx = x - middle[0], dz = z - middle[1], a = Math.atan2(dz, dx), d = Math.hypot(dx, dz) / wide(a);
    return tall * (1 - U.rim * d ** U.round) + U.uneven * 2 * fbm3(x / R * 2.1 + salt, 7.3, z / R * 2.1, 2, seed % 6151);
  };
  if (young) tips.push([0, 0, 0]);
  else {
    // as even as shoots are that keep out of each other's light: the best of a few throws, each time
    const wanted = Math.round(U.tips * (life === 'spread' ? 1.16 : 1));
    for (let i = 0; i < wanted; i++) {
      let best = null, gap = -1;
      for (let k = 0; k < 14; k++) {
        const a = rng() * TAU, d = Math.sqrt(rng()) * wide(a), x = middle[0] + Math.cos(a) * d, z = middle[1] + Math.sin(a) * d;
        let near = 1e9; for (const t of tips) near = Math.min(near, (t[0] - x) ** 2 + (t[2] - z) ** 2);
        if (near > gap) { gap = near; best = [x, 0, z, a, d / R]; }
      }
      tips.push(best);
    }
    // what grew where a limb came down is gone, and an old tree has holes of its own
    const hole = life === 'broken' ? 0.2 : 0.42;
    for (let i = tips.length - 1; i >= 0; i--) {
      const [x, , z, a, d] = tips[i];
      if ((fate.lost(a) && d > 0.18) || (d > 0.25 && fbm3(x / R * 1.7 + salt * 1.3, 1.9, z / R * 1.7, 2, seed % 5987) > hole)) tips.splice(i, 1);
      else tips[i] = [x, dome(x, z) - leaves.size * 0.62, z];
    }
  }

  // ---- the wood that joins them ----
  const all = tips.length, e = 1 / (habit.pipe ?? 2), unit = (U.wood ?? thick) * 0.96 / Math.max(1, all) ** e, girth = (n) => (n > 1 ? Math.max(U.twig * 1.2, unit * n ** e) : U.twig);
  const deep = tall - hub, ends = [], patches = [];
  const centre = (set) => { const c = scale(set.reduce((sum, t) => add(sum, t), [0, 0, 0]), 1 / set.length); return [c[0], dome(c[0], c[2]) - leaves.size * 0.62, c[2]]; };
  // where the wood of a patch of leaves divides
  const forkOf = (set) => {
    const c = centre(set), n = set.length; if (n === 1) return set[0];
    const share = n / all, back = norm(add(scale(norm(sub(foot, c)), U.out), scale(DOWN, 1 - U.out)));
    // (its first arms are short: the bole is as good as parted in five or six)
    return madd(c, back, deep * 0.92 * share ** U.even * (1 + 0.32 * Math.min(1, share * 3) ** 2) * range(0.88, 1.12));
  };
  const parted = (set, parts) => {
    // along the way it is longest, near the middle but not in it
    const c = centre(set); let xx = 0, xz = 0, zz = 0;
    for (const t of set) { const x = t[0] - c[0], z = t[2] - c[2]; xx += x * x; xz += x * z; zz += z * z; }
    const a = 0.5 * Math.atan2(2 * xz, xx - zz) + signed() * 0.35, u = Math.cos(a), v = Math.sin(a), list = set.slice().sort((p, q) => (p[0] - q[0]) * u + (p[2] - q[2]) * v);
    if (parts === 3 && list.length > 5) { const i = Math.round(list.length * range(0.28, 0.38)), j = Math.round(list.length * range(0.62, 0.72)); return [list.slice(0, i), list.slice(i, j), list.slice(j)]; }
    const cut = Math.max(1, Math.min(list.length - 1, Math.round(list.length * range(0.36, 0.64))));
    return [list.slice(0, cut), list.slice(cut)];
  };
  const arm = (parent, set, level, patch, part = 1, thickest = 0, flank = 0) => {
    const from = stems[parent]; let end = from.at(part); const n = set.length, to = forkOf(set).slice(), root = end.point;
    // (no arm of a tree that parts at its top goes down before it goes up)
    if (part === 1) to[1] = Math.max(to[1], root[1] + (level === 1 ? Math.min(0.55 * Math.hypot(to[0] - root[0], to[2] - root[2]), 0.3 * deep) : 0));
    // (out of a bottle it comes through the shoulder on its own side, not all of them through one spot on top)
    if (part < 1) { const c = centre(set), out = norm([c[0] - root[0], 0, c[2] - root[2]]); end.point = add(madd(root, out, end.radius * 0.7), [0, end.radius * 0.3, 0]); }
    let chord = sub(to, end.point), long = len(chord);
    const steps = Math.max(2, Math.min(U.bend ? 11 : 7, Math.round(long / (U.bend ?? (n < 3 ? 0.5 : 0.32)))));
    if (flank) { end = from.at(flank); chord = sub(to, end.point); long = len(chord); }
    if (patch < 0 && n <= U.patch) { patches.push(1); patch = patches.length - 1; }
    // it leaves along the line of the wood it grew from, and comes to its own end the way it will go on
    const onward = n > 1 ? norm(sub(centre(set), to)) : norm([(to[0] - middle[0]) / R * 0.75, 1, (to[2] - middle[1]) / R * 0.75]);
    // (and the first arms go up with the bole before they turn out)
    const on = part < 1 ? 0.1 : level === 1 ? 0.62 : 0.28, d0 = norm(add(scale(norm(chord), 1 - on), scale(end.direction, on))), d1 = norm(add(norm(chord), scale(onward, 0.7)));
    const side = perpendicular(norm(chord), rng() * TAU), bow = long * (U.crook ?? 0.045) * signed(), points = part < 1 ? [root, end.point] : [end.point];
    for (let i = 1; i <= steps; i++) {
      const t = i / steps, a = t * t * (3 - 2 * t), p = add(lerp3(end.point, to, a), add(scale(d0, long * t * (1 - t) * (1 - t)), scale(d1, -long * t * t * (1 - t))));
      points.push(i === steps ? to : madd(p, side, bow * Math.sin(Math.PI * t) + (U.crook ? 0.4 * U.crook : 0.02) * long * signed()));
    }
    const thin = Math.min(Math.max(thickest, girth(n) * range(0.94, 1.05)), end.radius * 0.94), stem = push(points, Math.min(3, level), parent, from.length * (flank || part), patch);
    // (the joints are swollen: a string of sausages, less so the older the wood)
    const knot = U.knots * Math.min(1, 0.09 / thin + 0.35);
    stem.radii = stem.arc.map((arc) => { const t = arc / stem.length; return thin * Math.min(end.radius / thin, 1 - 0.05 * t + knot * ((1 - Math.min(1, t * 3.4)) ** 2 * 0.6 + (n > 1 ? Math.max(0, t * 3.4 - 2.4) ** 2 : 0))); });
    const index = stems.length - 1;
    if (n === 1) { ends.push({ index, patch }); return; }
    const parts = parted(set, rng() < 0.16 ? 3 : 2), last = stem.at(1), ahead = parts.map((one) => { const w = norm(sub(centre(one), last.point)); return w[0] * last.direction[0] + w[1] * last.direction[1] + w[2] * last.direction[2]; }), best = Math.max(...ahead);
    parts.forEach((one, k) => arm(index, one, level + 1, patch, 1, 0, U.flank && one.length === 1 && ahead[k] < 0.35 && ahead[k] < best - 0.15 ? U.flank : 0));
  };
  if (young) ends.push({ index: 0, patch: 0 });
  else {
    // the arms: a slice of the dome to each, and what stands straight over the bole to whichever is nearest
    const count = Math.round(range(U.arms[0], U.arms[1])), turn = rng() * TAU, cuts = Array.from({ length: count }, (_, k) => turn + (k + 0.32 * signed()) / count * TAU), sets = cuts.map(() => []);
    for (const t of tips) {
      const a = Math.atan2(t[2] - middle[1], t[0] - middle[0]); let best = 0, near = 9;
      cuts.forEach((c, k) => { const d = Math.abs(((a - c) % TAU + TAU * 1.5) % TAU - Math.PI); if (d < near) { near = d; best = k; } });
      sets[best].push(t);
    }
    // (they are two thirds as thick as it is, or its top would stand out between them as a stump)
    sets.forEach((set, k) => {
      if (!set.length) return;
      if (U.along) arm(0, set, 1, -1, (sink + hub * mix(U.along[0], U.along[1], (k * 0.618 + 0.1) % 1)) / trunk.length); else arm(0, set, 1, -1, 1, trunk.at(1).radius * (count > 2 ? 0.6 : 0.66));
    });
    // and the stubs of those it has lost
    if (life === 'gapped' || life === 'broken') {
      const end = trunk.at(1), out = [Math.cos(fate.at), 0.62, Math.sin(fate.at)], points = [end.point];
      let p = end.point, d = norm(out); for (let i = 0; i < 4; i++) { d = norm([d[0] + signed() * 0.12, d[1] + 0.06, d[2] + signed() * 0.12]); p = madd(p, d, deep * 0.11); points.push(p); }
      const stub = push(points, 1, 0, trunk.length, -1); stub.radii = stub.arc.map((arc) => end.radius * 0.52 * (1 - 0.3 * arc / stub.length)); stub.snapped = true; if (!U.withered) stub.tone = BLEACHED;
      const last = stems.length - 1, tip = stub.at(0.92);
      for (let j = 0; j < 2; j++) deadBranch(push, rng, last, stub.length * 0.92, tip.point, norm(add(tip.direction, scale(perpendicular(tip.direction, j * 2.8 + rng()), 0.7))), range(0.5, 1.2), tip.radius * 0.34, U.withered ? null : BLEACHED);
    }
  }

  // ---- the leaves ----
  const cards = [], total = leaves.variants.reduce((a, b) => a + b, 0);
  const tone = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  const each = habit.cards / ends.length;
  ends.forEach(({ index, patch }) => {
    const stem = stems[index], tip = stem.at(1), n = young ? U.leaves[1] * 3 : Math.max(U.leaves[0], Math.min(U.leaves[1], Math.round(each * range(0.8, 1.2)))), spin = rng() * TAU, back = Math.min(stem.length * 0.7, U.depth * (young ? 3 : 1));
    stem.limb = patch; stem.pipesOwn = 1;
    const size = leaves.size * range(0.88, 1.14) * (young ? 1.7 : 1);
    for (let j = 0; j < n; j++) {
      const u = (j + 0.5) / n, off = mix(U.lean[0], U.lean[1], u ** 0.8) * DEG * range(0.88, 1.12), side = perpendicular(tip.direction, spin + j * GOLDEN_ANGLE + signed() * 0.3);
      const d = norm(add(scale(tip.direction, Math.cos(off)), scale(side, Math.sin(off)))), base = stem.at(1 - back * u / stem.length).point, length = size * range(0.86, 1.1);
      const top = norm([(base[0] - middle[0]) / R * 0.5, 1, (base[2] - middle[1]) / R * 0.5]), sky = across([d[0] * 0.3 + signed() * leaves.roll, 1, d[2] * 0.3 + signed() * leaves.roll], d), dry = u > 0.8 && rng() < 0.14 ? range(0.4, 0.9) : 0;
      cards.push({ base, axis: d, face: sky, length, width: length * leaves.width, fold: leaves.fold, variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre: madd(base, d, length * 0.5), limb: patch, stem: index, lay: true, roof: top, ...(U.withered ? { hue: scale(U.withered.hue, range(0.7, 1.3)) } : dry ? { dry } : {}) });
    }
    if (U.withered) for (let j = 0; j < U.withered.twigs; j++) {
      const at = stem.at(range(0.45, 1)), side = perpendicular(at.direction, spin + j * GOLDEN_ANGLE);
      deadBranch(push, rng, index, at.arc ?? stem.length * 0.9, at.point, norm(add(at.direction, scale(side, range(0.5, 1.3)))), range(...U.withered.long), at.radius * 0.72, null);
    }
    if (U.bloom && rng() < U.bloom.share) for (let j = Math.round(range(...U.bloom.many)); j > 0; j--) {
      // (each is two fans of petals, open to the sky)
      const up = norm(add(tip.direction, scale(perpendicular(tip.direction, rng() * TAU), 0.75))), base = madd(tip.point, up, size * range(0.4, 0.7)), turn = rng() * TAU, hue = scale(U.bloom.hue, range(0.75, 1.25)), reach = U.bloom.size * range(0.85, 1.15);
      for (const half of [0, Math.PI]) { const out = perpendicular(up, turn + half), d = norm(add(out, scale(up, 0.55))); cards.push({ base, axis: d, face: across(up, d), length: reach, width: reach * 1.05, fold: 0.2, variant: 1, cell: Math.floor(rng() * 4), flip: false, centre: madd(base, d, reach * 0.5), limb: patch, stem: index, lay: true, roof: up, hue }); }
    }
    if (!U.sleeve) return;
    // (they hang close, the oldest lowest, and go on past a fork as far as they go)
    const long = Math.min(range(...U.sleeve.long), young ? stem.length * 0.5 : 9), many = Math.round(U.sleeve.leaves * long);
    for (let j = 0, way = spin; j < many; j++) {
      let down = (j + 0.6 * rng()) / many * long, from = stem; way += GOLDEN_ANGLE;
      while (down > from.length * 0.96 && from.parent > 0) { down -= from.length; from = stems[from.parent]; }
      if (down > from.length * 0.96) continue;
      const at = from.at(1 - Math.max(0, down) / from.length), side = perpendicular(at.direction, way), hang = norm(add(scale(at.direction, -0.35), add(scale(side, range(0.34, 0.72)), DOWN))), length = size * range(0.5, 0.78);
      cards.push({ base: madd(at.point, side, at.radius * 0.8), axis: hang, face: across(side, hang), length, width: length * leaves.width, fold: -leaves.fold, variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre: madd(madd(at.point, side, at.radius * 0.8), hang, length * 0.5), limb: patch, stem: index, hue: scale([0.27, 0.172, 0.13], range(0.6, 1.25)) });
    }
  });
  for (const stem of stems) stem.radii = stem.radii.map((r) => Math.max(0.012, r));
  return { stems, cards, limbs: Math.max(1, patches.length) };
}
