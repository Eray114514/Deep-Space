// Trees that grow in storeys, as terminalias and many albizias do: a leader, and
// from it at every storey a few long limbs. No storey is a plate. Its limbs leave
// the leader at heights and slopes of their own, climb, come level and sink towards
// their ends under what they carry; each has side branches to the left and the
// right, those have twigs, and the leaves stand up from the ends of these in
// rosettes: so a storey is a shallow, torn umbrella as deep as a man is tall.
// Between two of them a few short limbs have lived on.
//
// `crown.tiers` of a habit:
//   count   storeys
//   limbs   to a storey, the lowest having the most
//   bare    inner share of a limb without side branches
//   every   metres between two of them
//   wide    how long the longest is, as a share of its limb
//   lift    how far the sprigs stand up out of the level
//   arch    how steeply a limb climbs before it comes level, and how far it sinks again
//   uneven  how far the storeys are from evenly spaced, and their limbs from one length
//   between short limbs to a gap between two storeys
import { makeRng } from '../../rng.js';
import { deadWood, growTrunk } from './crown-grower.js';
import { fateOf } from './fate.js';
import { crownProfile } from './species.js';
import { Stem, pipeRadii, taperBole } from './stem.js';
import { GOLDEN_ANGLE, UP, across, add, cross, madd, norm, rotate, scale } from './vec3.js';

export function growTiers(habit, rng, { sink = 0.45, seed = 0, variant } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1;
  const C = habit.crown, T = C.tiers, L = habit.limbs, leaves = habit.leaves, H = habit.height, R = habit.width / 2;
  const fate = fateOf(makeRng('tree-life:' + seed), variant), younger = { mid: 0.85, young: 0.75 }[habit.stage] ?? 1;
  const stems = [];
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stems.length - 1;
  };

  // ---- the leader and its storeys ----
  const uneven = T.uneven ?? 0.26, [arch, sink_] = T.arch ?? [0, 0], top = H * 0.96 * fate.tall, first = Math.max(0.5, habit.bole * H * range(0.9, 1.08));
  const n = Math.max(2, Math.round(range(T.count[0], T.count[1]) * younger));
  const tiers = Array.from({ length: n }, (_, i) => {
    const k = i / (n - 1), free = i && i < n - 1 ? signed() * uneven / (n - 1) : 0;
    return { k, y: first + (top - first) * (k ** 0.9 + free) };
  });
  push(growTrunk(habit, rng, sink, top, []), 0, -1, 0, -1);
  const trunk = stems[0];

  // ---- limbs, and what leaves them to either side ----
  const bearers = [];      // { stem, from: the arc its leaves start at }
  let turn = range(0, Math.PI * 2), limbs = 0;
  const gaps = tiers.slice(1).flatMap(({ k, y }, i) => Array.from({ length: Math.round((T.between ?? 0) * range(0.4, 1.6)) }, () => ({ k: k - 0.5 / n, y: tiers[i].y + (y - tiers[i].y) * range(0.25, 0.8), short: range(0.2, 0.46) })));
  for (const { k, y, short = 1 } of [...tiers, ...gaps]) {
    turn += GOLDEN_ANGLE * 0.5 + signed() * 0.3;
    const count = short < 1 ? 1 : Math.max(2, Math.round(range(T.limbs[0], T.limbs[1]) * (1 - 0.3 * k) * (0.6 + 0.4 * younger)));
    // (a storey that did badly stays small for good)
    const lean = short * (1 - uneven * 0.7 * rng());
    for (let j = 0; j < count; j++) {
      const at = turn + (j + signed() * 0.24) / count * Math.PI * 2;
      const length = R * crownProfile(habit.profile, k) * range(0.6 - 0.24 * Math.min(1, uneven), 1.14 + 0.12 * uneven) * fate.reach(at) * lean;
      if (fate.lost(at) || rng() < 0.07 || length < 0.5) continue;
      const arc = trunk.arc.findLast((a) => a <= y + sink + signed() * (0.14 + (T.arch ? 0.12 * (top - first) / n : 0))), from = trunk.at(arc / trunk.length);
      const angle = (L.angle[0] + (L.angle[1] - L.angle[0]) * k + signed() * 7) * Math.PI / 180;
      const pieces = Math.max(4, Math.ceil(length / 0.5)), step = length / pieces, points = [from.point];
      const climb = arch * range(0.5, 1.5), fall = sink_ * range(0.3, 1.6);
      let heading = at, rise = Math.cos(angle), p = from.point;
      for (let i = 1; i <= pieces; i++) {
        const t = i / pieces, level = (L.upturn || 0) * Math.max(0, t - 0.5) * 1.6 - (L.droop || 0) * t + climb * (1 - 1.7 * t) - fall * Math.max(0, t - 0.45) * (1 - 0.8 * Math.max(0, t - 0.82) / 0.18);
        rise += (level - rise) * Math.min(1, 0.55 * step);
        heading += signed() * (C.crook ?? 0.25) * step * 0.5;
        const flat = Math.sqrt(Math.max(0.05, 1 - rise * rise));
        p = madd(p, [Math.cos(heading) * flat, rise, Math.sin(heading) * flat], step);
        points.push(p);
      }
      const limb = push(points, 1, 0, arc, limbs), stem = stems[limb], bare = T.bare * range(0.8, 1.25);
      bearers.push({ stem: limb, from: 0.7 });
      let flip = rng() < 0.5 ? 1 : -1;
      for (let s = stem.length * bare + T.every * rng(); s < stem.length * 0.95; s += T.every * range(0.72, 1.3)) {
        flip = -flip;
        // (from a joint of the limb, where its line is what is drawn)
        const joint = stem.arc.findLast((a) => a <= s), t = joint / stem.length, u = Math.max(0, (t - bare) / (1 - bare)), here = stem.at(t);
        const reach = Math.max(0.35, stem.length * T.wide * Math.sin(Math.PI * (0.14 + 0.78 * u)) * range(0.72, 1.2));
        const lean = (64 - 24 * u + signed() * 9) * Math.PI / 180, side = scale(across(cross(here.direction, UP), here.direction), flip);
        const parts = Math.max(2, Math.min(5, Math.round(reach / 0.55))), line = [here.point];
        let d = add(scale(here.direction, Math.cos(lean)), scale(side, Math.sin(lean))), q = here.point;
        d = norm([d[0], d[1] * 0.4 + 0.06 + signed() * 0.07, d[2]]);
        for (let i = 1; i <= parts; i++) {
          // it turns the way its limb goes, and the sprig at its end up
          d = norm([d[0] + here.direction[0] * 0.13 + signed() * 0.09, d[1] + 0.025 + signed() * 0.05, d[2] + here.direction[2] * 0.13 + signed() * 0.09]);
          q = madd(q, d, reach / parts);
          line.push(q);
        }
        const side_ = push(line, 2, limb, joint, limbs);
        bearers.push({ stem: side_, from: 0.12 });
        // twigs off it, up more than down: what makes the storey deep
        if (T.arch) for (let m = 1, twigs = Math.round(reach / 0.95 * range(0.6, 1.5)); m <= twigs; m++) {
          const branch = stems[side_], at2 = branch.at(Math.min(0.92, (m - 0.4 * rng()) / (twigs + 0.4))), way = norm(add(add(scale(at2.direction, 0.75), scale(across(cross(at2.direction, UP), at2.direction), (m % 2 ? 1 : -1) * range(0.35, 0.95))), scale(UP, range(-0.28, 0.75))));
          const long = range(0.3, 0.42 + 0.2 * reach), mid = madd(at2.point, way, long * 0.5);
          bearers.push({ stem: push([at2.point, mid, madd(mid, norm(add(way, [0, 0.22, 0])), long * 0.5)], 3, side_, branch.arc.findLast((a) => a <= (branch.length * Math.min(0.92, m / (twigs + 0.4)))), limbs), from: 0.4 });
        }
      }
      limbs++;
    }
  }
  bearers.push({ stem: 0, from: 1 - 0.7 / trunk.length });

  // ---- sprigs, laid out flat on both sides ----
  const cards = [], total = leaves.variants.reduce((a, b) => a + b, 0);
  const tone = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  const leafy = bearers.map(({ stem, from }) => stems[stem].length * (1 - from) + 0.3), all = leafy.reduce((a, b) => a + b, 0);
  const flush = Array.from({ length: limbs + 1 }, tone), lift = T.lift ?? 0.2;
  let owed = 0;
  bearers.forEach(({ stem: index, from }, b) => {
    const stem = stems[index];
    owed += habit.cards * leafy[b] / all;
    const count = Math.max(0, Math.round(owed));
    owed -= count;
    stem.pipesOwn = Math.max(1, count);
    stem.ownFrom = Math.max(0, stem.arc.findLastIndex((a) => a <= from * stem.length));
    if (stem.ownFrom >= stem.points.length - 1) stem.ownFrom = 0;
    const cloud = index ? stem.limb : limbs;
    let flip = rng() < 0.5 ? 1 : -1;
    for (let j = 0; j < count; j++) {
      const last = j === count - 1, t = last ? 1 : from + (1 - from) * (j + rng()) / count, here = stem.at(t), along = index ? here.direction : norm([signed(), 0.2, signed()]);
      flip = -flip;
      const open = last ? signed() * 0.25 : flip * (0.85 + signed() * 0.42);
      let axis = rotate(along, UP, open);
      axis = norm([axis[0], axis[1] * 0.4 + lift * range(-0.35, 1.6), axis[2]]);
      const length = leaves.size * range(0.82, 1.16), centre = madd(here.point, axis, length * 0.45);
      cards.push({
        base: madd(centre, axis, -length * 0.5), axis, face: across([signed() * leaves.roll * 0.6, 1, signed() * leaves.roll * 0.6], axis), length, width: length * leaves.width, fold: leaves.fold,
        variant: rng() < 0.4 ? flush[cloud] : tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: cloud, stem: index,
      });
    }
  });
  // whole sprays on the inner part of the limbs, a storey of shade
  for (const stem of stems) {
    if (stem.order !== 1) continue;
    for (let k = 0; k < Math.round(range(0.6, 1.4) * (C.fill ?? 1) * stem.length / 3); k++) {
      const here = stem.at(range(T.bare, 0.8)), axis = norm([here.direction[0] + signed() * 0.8, 0.05, here.direction[2] + signed() * 0.8]), length = leaves.size * 2 * range(0.8, 1.05), centre = madd(here.point, axis, length * 0.4);
      cards.push({
        base: madd(centre, axis, -length * 0.5), axis, face: across([signed() * 0.3, 1, signed() * 0.3], axis), length, width: length * leaves.width, fold: leaves.fold,
        variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: stem.limb, stem: stems.indexOf(stem), bough: true,
      });
    }
  }

  pipeRadii(stems, habit);
  taperBole(trunk, habit, first);
  deadWood(stems, push, habit, rng, first, sink, fate);
  return { stems, cards, limbs };
}
