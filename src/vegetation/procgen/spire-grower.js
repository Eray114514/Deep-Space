// Trees that keep one leader to the top and hang the rest of themselves on it: a
// spruce, a larch, and, their branches swept up against the bole, a cypress and a
// poplar. The leader puts on a few branches a year and each goes its own way from
// then on: some are half as long as their neighbours, some have died, some are gone.
// That is what keeps a spruce from looking turned on a lathe.
//
// `crown.spire` of a habit (its `limbs.angle` is how far from upright its branches
// leave the bole, the lowest and the highest, in degrees):
//   every    metres of the bole between one year's branches and the next's, at the foot of the crown
//   per      branches to a year, the least and the most
//   sag      degrees they sink on the way out, and `tip` what their ends turn to
//   uneven   how much shorter than the longest a branch may be
//   bare     inner share of a branch without leaves
//   side     { every, wide, angle }: metres between its side shoots, how long they are
//            for what is left of it beyond them, how far they stand off it
//   flat     1 where the side shoots lie out to the left and the right, 0 where they stand all round
//   hang     how far the sprigs on them hang
//   dead     dead branches on the bole under the crown, the least and the most
import { makeRng } from '../../rng.js';
import { growTrunk } from './crown-grower.js';
import { fateOf } from './fate.js';
import { fbm3, smoothstep } from './noise.js';
import { crownProfile } from './species.js';
import { Stem, pipeRadii, taperBole } from './stem.js';
import { GOLDEN_ANGLE, UP, across, add, cross, madd, norm, rotate, scale } from './vec3.js';

// What a life (./fate.js) does to a tree of this build: how much of its foliage it
// has kept, how much of its height it has, how far its top has filled out to a
// table, how many of the branches in its crown are dead, and how far down it is
// green (with room all round it a crown comes to the grass).
const LIFE = {
  whole: { leaf: 1, tall: 1, table: 0, dead: 0.05, foot: 1 },
  leaning: { leaf: 0.92, tall: 0.97, table: 0, dead: 0.1, foot: 0.9 },
  gapped: { leaf: 0.6, tall: 0.94, table: 0, dead: 0.3, foot: 1.1 },
  spread: { leaf: 1.05, tall: 0.86, table: 0.3, dead: 0.1, foot: 0.3 },
  broken: { leaf: 0.84, tall: 0.74, table: 0, dead: 0.16, foot: 0.8 },
};
// Wood that has lost its bark, over the colour of wood that has not
export const BLEACHED = [1.36, 1.42, 1.52];
const DEG = Math.PI / 180;

/** A dead branch: crooked, broken off short, and thin to where it broke. */
export function deadBranch(push, rng, parent, arc, from, direction, length, radius, tone = BLEACHED) {
  const signed = () => rng() * 2 - 1, pieces = Math.max(2, Math.min(5, Math.round(length / 0.35))), points = [from];
  let d = direction, p = from;
  for (let i = 1; i <= pieces; i++) {
    d = norm([d[0] + signed() * 0.22, d[1] + signed() * 0.2 - 0.05, d[2] + signed() * 0.22]);
    p = madd(p, d, length / pieces);
    points.push(p);
  }
  return Object.assign(push(points, 2, parent, arc, -1), { radii: points.map((_, i) => radius * (1 - 0.6 * i / pieces)), tone });
}

export function growSpire(habit, rng, { sink = 0.45, seed = 0, variant } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1, mix = (a, b, t) => a + (b - a) * t;
  const C = habit.crown, S = C.spire, L = habit.limbs, leaves = habit.leaves, H = habit.height, R = habit.width / 2;
  const fate = fateOf(makeRng('tree-life:' + seed), variant), life = LIFE[habit.stage === 'young' ? 'whole' : fate.life];
  const stems = [];
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stem;
  };

  // ---- the leader ----
  const top = H * 0.98 * life.tall, snapped = life.tall < 0.8, first = Math.max(0.3, habit.bole * H * range(0.8, 1.15) * life.foot), crown = H * 0.98 * Math.max(life.tall, 0.92) - first;
  push(growTrunk(habit, rng, sink, top, []), 0, -1, 0, -1);
  const trunk = stems[0], bearers = [], bones = [];
  let limbs = 0;

  // One branch, from `y` up the bole towards `at`. Its line sinks under its own
  // weight and its end turns to the light.
  const branch = (y, at, leave, sag, tip, reach, { most = Infinity, side = S.side, flat = S.flat ?? 1, stiff = 1 } = {}) => {
    const arc = trunk.arc.findLast((a) => a <= y + sink), from = trunk.at(arc / trunk.length).point;
    const incline = (t) => mix(leave + sag * smoothstep(0, 0.55, t), tip, smoothstep(0.5, 1, t));
    let out = 0, up = 0; for (let i = 0; i < 6; i++) { out += Math.sin(incline((i + 0.5) / 6)) / 6; up += Math.cos(incline((i + 0.5) / 6)) / 6; }
    out = Math.max(0.12, out);
    // (it may go out as far as the crown is wide where it ends, which of a branch swept up is well above where it leaves)
    let far = reach(y); for (let i = 0; i < 4; i++) far = (far + reach(y + far / out * up)) / 2;
    const length = Math.min(most, far / out);
    if (length < 0.25) return;
    const pieces = Math.max(3, Math.min(9, Math.round(length / 0.45))), step = length / pieces, points = [from];
    let heading = at, p = from;
    for (let i = 1; i <= pieces; i++) {
      const lean = incline((i - 0.5) / pieces) + signed() * 0.07;
      heading += signed() * (C.crook ?? 0.2) * 0.35;
      p = madd(p, [Math.cos(heading) * Math.sin(lean), Math.cos(lean), Math.sin(heading) * Math.sin(lean)], step);
      points.push(p);
    }
    const limb = limbs++, stem = push(points, 1, 0, arc, limb), own = stems.length - 1, bare = Math.min(0.8, S.bare * range(0.7, 1.4));
    bearers.push({ index: own, from: flat ? Math.max(bare, 1 - 1.4 / length) : bare, spine: true });
    let flip = rng() < 0.5 ? 1 : -1, spin = rng() * 7;
    for (let s = length * bare + side.every * rng(); s < length * 0.96; s += side.every * range(0.7, 1.35)) {
      flip = -flip; spin += GOLDEN_ANGLE;
      const joint = stem.arc.findLast((a) => a <= s), here = stem.at(joint / length), left = length - s;
      // (the inner ones have had their time)
      const long = side.wide * left * (0.62 + 0.38 * smoothstep(bare, bare + 0.25, s / length)) * range(0.6, 1.25) + 0.12;
      const off = side.angle * DEG * range(0.8, 1.2) * stiff, across0 = norm(cross(here.direction, UP), [1, 0, 0]);
      const beside = flat > rng() ? scale(across0, flip) : rotate(across0, here.direction, spin);
      if (long < leaves.size * 0.5) { bearers.push({ index: own, at: s / length, beside, weight: 0.5 }); continue; }
      const parts = Math.max(2, Math.min(4, Math.round(long / 0.45))), line = [here.point];
      let d = norm(add(scale(here.direction, Math.cos(off)), scale(beside, Math.sin(off)))), q = here.point;
      for (let i = 1; i <= parts; i++) {
        d = norm([d[0] + here.direction[0] * 0.12 + signed() * 0.1, d[1] - 0.12 * (S.hang ?? 0) + signed() * 0.07, d[2] + here.direction[2] * 0.12 + signed() * 0.1]);
        q = madd(q, d, long / parts);
        line.push(q);
      }
      push(line, 2, own, joint, limb);
      bearers.push({ index: stems.length - 1, from: 0.14 });
    }
  };

  // ---- a year's branches after another's ----
  let turn = range(0, Math.PI * 2), y = first;
  const lobe = (a, h) => 0.5 + 0.5 * fbm3(Math.cos(a) * 1.4 + 7.7, h * 0.24 + seed % 97, Math.sin(a) * 1.4, 2, seed % 9973);
  // (the crown comes down further on the side that has the light)
  const hem = (a) => (fate.life === 'leaning' ? 0.5 - 0.5 * Math.cos(a - fate.at) : lobe(a, 40)) * (S.flat ? 0.2 : 0.07);
  while (y < top - 0.2) {
    const k = Math.min(1, (y - first) / crown);
    turn += GOLDEN_ANGLE * 0.5 + signed() * 0.5;
    // (where all the branches are swept up, the lowest have to stand out or the foot would be bare)
    const low = S.flat ? 0 : 1 - smoothstep(0, 0.13, k);
    const count = Math.max(2, Math.round(range(S.per[0], S.per[1]) * (1 - 0.25 * k + 0.7 * low)));
    for (let j = 0; j < count; j++) {
      const at = turn + (j + signed() * 0.34) / count * Math.PI * 2, h = Math.min(top - 0.1, y + signed() * S.every * 0.42 * (1 - 0.6 * k));
      if (k < hem(at)) { if (rng() < 0.6) bones.push([h, at, k]); continue; }
      if (fate.lost(at) && k < 0.66) { if (rng() < 0.45) bones.push([h, at, k]); continue; }
      if (rng() < life.dead * (1 - k) * 1.6) { bones.push([h, at, k]); continue; }
      const own = R * fate.reach(at) * (1 - S.uneven * rng() ** 1.8) * (0.82 + 0.44 * lobe(at, h));
      const reach = (height) => { const u = Math.min(1, (height - first) / crown); return own * Math.max(crownProfile(habit.profile, u), life.table * smoothstep(0.55, 0.85, u) * (1.1 - 0.35 * smoothstep(0.93, 1, u))); };
      const flatter = life.table * smoothstep(0.5, 0.9, k) * 34, leave = (mix(L.angle[0], L.angle[1], k) + flatter + low * 34 + signed() * 9) * DEG;
      branch(h, at, leave, S.sag * DEG * (1 - k) * range(0.4, 1.5), (mix(S.tip[0], S.tip[1], k) + flatter * 0.6 + low * 22 + signed() * 8) * DEG, reach, { most: (H * 0.99 * Math.max(life.tall, 0.8) - h + 0.4) / Math.max(0.2, Math.cos(leave)) * 1.25 });
    }
    y += S.every * (1 - 0.55 * k) * (1 - 0.45 * low) * range(0.72, 1.3);
  }
  // A leader that went in a storm is followed by the branches next under the break:
  // two or three of them turn up and race each other.
  if (snapped) {
    trunk.snapped = true;
    const heirs = Array.from({ length: 2 + (rng() < 0.4 ? 1 : 0) }, () => range(0.3, 0.46));
    for (let j = 0; j < heirs.length; j++) branch(top - range(0.3, 1.8), fate.at + (j + signed() * 0.2) / heirs.length * Math.PI * 2, 62 * DEG, 0, range(2, 9) * DEG, () => R * heirs[j], { most: H * range(0.12, 0.2) * (j ? 0.75 : 1), flat: 0, side: { ...S.side, every: S.side.every * 0.6, wide: 0.34, angle: 66 } });
  } else bearers.push({ index: 0, from: 1 - 1.1 / trunk.length, spine: true });

  // ---- sprigs ----
  const cards = [], total = leaves.variants.reduce((a, b) => a + b, 0), hang = S.hang ?? 0;
  const tone = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  const leafy = bearers.map(({ index, from, weight }) => weight ?? stems[index].length * (1 - from) + 0.2), all = leafy.reduce((a, b) => a + b, 0);
  const flush = Array.from({ length: limbs + 1 }, tone), wanted = habit.cards * life.leaf;
  let owed = 0;
  bearers.forEach(({ index, from, at, beside, spine }, b) => {
    const stem = stems[index], cloud = index ? stem.limb : limbs;
    owed += wanted * leafy[b] / all;
    const count = Math.max(spine ? 1 : 0, Math.round(owed));
    owed -= count;
    stem.pipesOwn = Math.max(0.6, (stem.pipesOwn ?? 0) + count);
    if (from !== undefined) stem.ownFrom = Math.max(0, stem.arc.findLastIndex((a) => a <= from * stem.length));
    if (stem.ownFrom >= stem.points.length - 1) stem.ownFrom = 0;
    let flip = rng() < 0.5 ? 1 : -1;
    for (let j = 0; j < count; j++) {
      const last = at === undefined && j === count - 1, t = at ?? (last ? 1 : from + (1 - from) * (j + 0.2 + 0.6 * rng()) / count), here = stem.at(t);
      flip = -flip;
      const wing = beside ?? scale(rotate(norm(cross(here.direction, UP), [1, 0, 0]), here.direction, (S.flat ?? 1) > rng() ? signed() * 0.3 : rng() * 7), flip);
      // (on the spine of a branch they lie flat and take the light, on its side shoots they hang)
      const open = last ? signed() * 0.2 : beside ? 0.9 + signed() * 0.3 : 0.62 + signed() * 0.3, drop = index && !spine ? hang * range(0.4, 2.2) : hang * 0.24 * rng();
      let axis = add(scale(here.direction, Math.cos(open)), scale(wing, Math.sin(open)));
      axis = norm([axis[0], axis[1] - drop, axis[2]]);
      const length = leaves.size * range(0.8, 1.18), centre = madd(here.point, axis, length * 0.44), out = norm([centre[0], 0, centre[2]], [1, 0, 0]);
      // (what hangs is as broad from one side as from another: all turned outwards, those
      // at either edge of the crown would be seen edge on)
      const yaw = rng() * Math.PI * 2, aside = 0.2 + 1.9 * drop, face = across([(out[0] * 0.35 + Math.cos(yaw)) * aside, 1, (out[2] * 0.35 + Math.sin(yaw)) * aside], axis);
      cards.push({
        base: madd(centre, axis, -length * 0.5), axis, face, length, width: length * leaves.width, fold: leaves.fold,
        variant: rng() < 0.45 ? flush[cloud] : tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: cloud, stem: index,
      });
    }
  });
  // whole sprays in the shade by the bole
  for (const [index, stem] of stems.entries()) {
    if (stem.order !== 1 || stem.length < 1.6) continue;
    for (let n = Math.floor((C.fill ?? 0.6) * stem.length / 2.5 + rng()); n > 0; n--) {
      const here = stem.at(range(S.bare * 0.7, 0.62)), axis = norm([here.direction[0] + signed() * 0.7, here.direction[1] - 0.3 * hang, here.direction[2] + signed() * 0.7]), length = leaves.size * 1.8 * range(0.8, 1.05), centre = madd(here.point, axis, length * 0.4);
      cards.push({
        base: madd(centre, axis, -length * 0.5), axis, face: across([signed() * 0.4, 1, signed() * 0.4], axis), length, width: length * leaves.width, fold: leaves.fold,
        variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: stem.limb, stem: index, bough: true,
      });
    }
  }

  pipeRadii(stems, habit);
  taperBole(trunk, habit, first);
  // ---- what is dead ----
  const under = Math.round(range(S.dead?.[0] ?? 0, S.dead?.[1] ?? 0) * (habit.stage === 'young' ? 0.3 : 1) * Math.min(1, first / Math.max(1, habit.bole * H)) ** 1.5);
  for (let i = 0; i < under; i++) bones.push([mix(Math.min(1.6, first * 0.4), first, Math.sqrt(rng())), rng() * Math.PI * 2, 0]);
  for (const [h, at, k] of bones) {
    const arc = trunk.arc.findLast((a) => a <= h + sink), here = trunk.at(arc / trunk.length), lean = (mix(L.angle[0], L.angle[1], k) + 8 + signed() * 14) * DEG;
    const reach = Math.min(R * 0.62, here.radius * range(3, 13)) * (0.5 + 0.5 * rng());
    if (reach > 0.18) deadBranch(push, rng, 0, arc, here.point, [Math.cos(at) * Math.sin(lean), Math.cos(lean), Math.sin(at) * Math.sin(lean)], reach, Math.min(here.radius * 0.34, 0.012 + reach * 0.016));
  }
  return { stems, cards, limbs };
}
