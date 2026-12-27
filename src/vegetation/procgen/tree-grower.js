// Grows a plant from a habit (./species.js). Broad crowns are ./crown-grower.js,
// crowns in storeys ./tier-grower.js, crowns on one leader ./spire-grower.js, a
// clump of canes ./cane-grower.js, leaves in tufts on bare wood ./tuft-grower.js, an umbrella of
// them ./umbrella-grower.js, dead
// trees ./snag-grower.js, the undergrowth ./shrub-grower.js, ./blade-grower.js and ./reed-grower.js; here are
// the plants built in orders of side shoots. ./tree-mesh.js meshes them all.
//
// The habit model follows the beech of akella's codevember 2026 #24
// (https://akella.github.io/codevember-2026/24/notes.html):
//
//   - a trunk runs to a fork (or keeps a leader); its limbs leave the top of
//     the bole in a spiral (or in whorls) and grow until they reach the crown
//     profile, some of them forking once on the way;
//   - orders of side shoots follow, alternating left and right in flat sprays,
//     each about half as long as what is left of its parent beyond it, and
//     pressed flatter than its parent; the last of them carries its parent on;
//   - the inner part of every limb carries nothing, and a smooth noise removes
//     whole sprays, so leaves gather at the limb ends;
//   - radii come from the pipe model (./stem.js).
//
// The marching of a stem (wander, turning to the light, sagging) is kept from
// the earlier port of Solstice's tree.rs
// (https://github.com/SamG-Coder/solstice, MIT License, Copyright (c) Sam G).
//
// The last order of shoots is not meshed as wood: it carries folded sprig
// cards. Every level of detail is cut from the same skeleton.

import { fbm3, smoothstep } from './noise.js';
import { crownProfile } from './species.js';
import { makeRng } from '../../rng.js';
import { growBlades } from './blade-grower.js';
import { growReeds } from './reed-grower.js';
import { growCanes } from './cane-grower.js';
import { growCrown } from './crown-grower.js';
import { growCushion, growSapling, growSparse } from './shrub-grower.js';
import { growSnag } from './snag-grower.js';
import { growSpire } from './spire-grower.js';
import { Stem, pipeRadii, taperBole } from './stem.js';
import { growTiers } from './tier-grower.js';
import { growDress } from './trunk-dress.js';
import { growTufts } from './tuft-grower.js';
import { growUmbrella } from './umbrella-grower.js';
import { layoutBoughs, layoutCards } from './tree-mesh.js';
import { GOLDEN_ANGLE, UP, add, cross, madd, norm, perpendicular, rotate, scale, sub } from './vec3.js';

// March a stem forward in steps that wander, turn to the light and sag.
// `stop(point)` ends it early (the crown profile); `kink` turns it once, where
// it forks.
function march(rng, start, direction, length, bend, step, { stop, kink } = {}) {
  const signed = () => rng() * 2 - 1;
  const segments = Math.max(2, Math.ceil(length / step));
  step = length / segments;
  const points = [start.slice()];
  let dir = norm(direction), point = start.slice(), kinked = false;
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    if (kink && !kinked && (i - 1) * step >= kink.arc) {
      dir = rotate(dir, kink.axis, kink.angle);
      kinked = true;
      kink.index = points.length - 1;
    }
    dir = norm([
      dir[0] + signed() * bend.gnarl * step,
      dir[1] + (signed() * 0.5 * bend.gnarl + bend.upturn - bend.droop * t * 2) * step,
      dir[2] + signed() * bend.gnarl * step,
    ]);
    point = madd(point, dir, step);
    points.push(point);
    if (stop && i > 2 && stop(point)) break;
  }
  return points;
}

// A leader reaches sideways into a gap, then recovers towards the sky.
// Integrate a few long changes of direction rather than increasing the
// random walk of individual rings. Keep the collar at its planted centre.
function trainLeader(points, habit, form) {
  const { height, width, trunkTop } = habit;
  const pine = habit.limbs.whorl > 0;
  const strong = form();
  const angle = 2 * Math.PI * form();
  const reach = Math.min(height * trunkTop, width * 1.28);
  const lean = pine ? 0.03 + 0.05 * strong : 0.07 + 0.205 * strong;
  const elbow = reach * (0.23 + 0.24 * form());
  const recovery = (pine ? 1.14 : 0.82) + form() * 1.4;
  const lateral = (form() < 0.5 ? -1 : 1) * lean * (0.38 + form() * 0.64);
  const x = Math.cos(angle), z = Math.sin(angle);
  let dx = 0, dz = 0;
  for (let i = 1; i < points.length; i++) {
    const y = points[i][1], dy = y - points[i - 1][1];
    const t = smoothstep(0.35, Math.min(1.8, elbow), y);
    const bend = smoothstep(elbow * 0.74, elbow * 1.26, y);
    const up = smoothstep(elbow * 1.5, reach * 0.97, y);
    const along = lean * (1 - recovery * bend) * (1 - up);
    const across = lateral * (bend - up);
    dx += t * dy * (x * along - z * across);
    dz += t * dy * (z * along + x * across);
    points[i][0] += dx;
    points[i][2] += dz;
  }
}

// Grow the skeleton. `sink` starts the trunk below ground so it stays seated
// on slopes; `density` multiplies how closely side shoots are set; `variant`
// numbers the individuals of a kind that a world grows (./fate.js).
// Returns { stems, cards } and what each way of growing adds to them.
const CROWNS = {
  tiers: growTiers, canes: growCanes, spire: growSpire, snag: growSnag, tufts: growTufts,
  cushion: growCushion, sparse: growSparse, sapling: growSapling, blades: growBlades,
  reeds: growReeds, umbrella: growUmbrella,
};
export function growPlant(habit, rng, { sink = 0.45, density = 1, seed = 0, variant } = {}) {
  if (habit.crown) {
    const plant = (CROWNS[habit.crown.form] ?? growCrown)(habit, rng, { sink, seed, variant });
    if (habit.dress) plant.dress = growDress(plant, habit, { seed, variant });
    return plant;
  }
  const range = (a, b) => a + (b - a) * rng();
  const signed = () => rng() * 2 - 1;
  const H = habit.height, R = habit.width / 2;
  const stems = [];
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stems.length - 1;
  };

  // ---- trunk ----
  const lean = habit.trunk.lean;
  const trunkLength = H * habit.trunkTop + sink;
  const trunkBend = { gnarl: habit.trunk.gnarl, upturn: 0.03, droop: 0 };
  const trunkStep = Math.min(0.3, Math.max(0.08, trunkLength / 12));
  const form = makeRng('tree-form:' + seed);
  const tree = habit.name !== 'bush' && habit.shoots.length > 0;
  const path = march(rng, [0, -sink, 0], [signed() * lean, 1, signed() * lean], trunkLength, trunkBend, trunkStep);
  if (tree) trainLeader(path, habit, form);
  push(path, 0, -1, 0, -1);
  const trunk = stems[0];

  // ---- limbs ----
  const L = habit.limbs;
  const forks = habit.trunkTop < 0.9;
  const y0 = habit.bole * H * (tree ? 0.68 + 0.32 * form() : 1);
  const top = trunk.points[trunk.points.length - 1];
  const beyond = (reachK) => (p) => {
    if (p[1] >= H) return true;
    const x = (p[1] - y0) / Math.max(1e-3, H - y0);
    if (x < -0.12) return true;
    // Let the crown follow a leaning stem instead of clipping the limbs
    // on one side against a profile centred on the roots.
    const w = tree ? Math.min(1, p[1] / Math.max(1, top[1])) : 0;
    return Math.hypot(p[0] - w * top[0], p[2] - w * top[2]) >= R * reachK * crownProfile(habit.profile, x);
  };
  const count = Math.max(1, Math.round(range(L.count[0], L.count[1] + 0.999) - 0.5));
  const t0 = Math.min(0.98, (y0 + sink) / trunkLength), t1 = forks ? 0.97 : 0.985;
  const places = [];   // [t along the trunk, spin, k 0..1 from lowest to highest, leader]
  if (L.whorl > 0) {
    const rings = Math.max(1, Math.round(count / L.whorl));
    for (let ring = 0; ring < rings; ring++) {
      const k = (ring + range(0.3, 0.7)) / rings;
      const start = range(0, Math.PI * 2);
      // a spire's top whorls have fewer, shorter branches
      const here = Math.max(3, Math.round(L.whorl * (k > 0.85 ? 0.7 : 1)));
      for (let j = 0; j < here; j++) {
        places.push([t0 + (t1 - t0) * k + signed() * 0.003, start + (j + signed() * 0.18) / here * Math.PI * 2, k, false]);
      }
    }
  } else {
    let spin = range(0, Math.PI * 2);
    const side = forks ? count - 1 : count;
    for (let j = 0; j < side; j++) {
      spin += GOLDEN_ANGLE + signed() * 0.25;
      const k = side > 1 ? (j + range(0.25, 0.75)) / side : 0.5;
      places.push([t0 + (t1 - t0) * k, spin, k, false]);
    }
  }
  // the trunk does not stop: its top carries on as the last limb (or, on a
  // tree that keeps its leader, as the leading shoot)
  places.push([1, range(0, Math.PI * 2), 1, true]);
  const axes = [];      // limbs and their forks: the stems that carry the first order of shoots
  const limbStep = Math.min(0.4, Math.max(0.06, R / 12));
  for (const [t, spin, k, leader] of places) {
    const from = trunk.at(t);
    const side = perpendicular(from.direction, spin);
    const angle = (leader ? range(3, 12) : L.angle[0] + (L.angle[1] - L.angle[0]) * k + signed() * 7) * Math.PI / 180;
    const direction = add(scale(from.direction, Math.cos(angle)), scale(side, Math.sin(angle)));
    const reachK = range(0.86, 1.08);
    const fixed = L.length ? L.length * range(0.8, 1.15) * (0.75 + 0.25 * Math.sin(Math.PI * Math.min(1, k * 1.2))) : 0;
    const longest = fixed || 2.5 * R + (H - from.point[1]);
    // where it would meet the profile if it grew straight: the fork is set by that
    let straight = fixed;
    if (!fixed) {
      const out = beyond(reachK);
      for (straight = 0.3; straight < longest && !out(madd(from.point, direction, straight)); straight += 0.2);
    }
    const fork = L.fork && rng() < (L.fork.chance ?? 1) && straight > 1.2 ? L.fork : null;
    let kink = null;
    if (fork) {
      // split sideways more than up and down
      const lift = norm(sub(UP, scale(direction, direction[1])), perpendicular(direction, 0));
      kink = {
        arc: straight * range(fork.at[0], fork.at[1]),
        axis: rotate(lift, direction, signed() * 0.9), angle: -fork.angle * 0.4 * Math.PI / 180 * range(0.7, 1.2),
        index: -1,
      };
    }
    const options = { stop: fixed ? null : beyond(reachK), kink };
    const limb = push(march(rng, from.point, direction, longest, L, limbStep, options), 1, 0, t * trunk.length, axes.length);
    axes.push({ stem: limb, bare: leader && !forks ? 0.05 : L.bare });
    if (kink && kink.index > 0 && kink.index < stems[limb].points.length - 2) {
      const main = stems[limb];
      const at = main.points[kink.index];
      const before = norm(sub(at, main.points[kink.index - 1]));
      const away = rotate(before, kink.axis, fork.angle * 0.6 * Math.PI / 180 * range(0.8, 1.25));
      const rest = main.length - main.arc[kink.index];
      const points = march(rng, at, away, Math.max(1, rest * range(0.85, 1.15) + 2), L, limbStep, { stop: beyond(reachK * range(0.9, 1.05)) });
      axes.push({ stem: push(points, 1, limb, main.arc[kink.index], axes.length), bare: 0.12 });
    }
  }

  // ---- orders of side shoots ----
  const clumpOrder = Math.max(0, habit.shoots.length - 2);
  const noiseSeed = (seed % 9973) | 0;
  let generation = axes;
  habit.shoots.forEach((rule, depth) => {
    const next = [];
    const last = depth === habit.shoots.length - 1;
    for (const { stem: parentIndex, bare } of generation) {
      const parent = stems[parentIndex];
      const leafy = parent.length * (1 - bare);
      // the spacing that meets the card budget is set on the leafy orders; boughs keep theirs
      const n = Math.max(1, Math.round(leafy * (depth >= habit.shoots.length - 2 ? density : 1) / rule.every));
      let spin = range(0, Math.PI * 2);
      let flip = rng() < 0.5 ? 1 : -1;
      for (let i = 0; i <= n; i++) {
        // the last one carries the stem on from its tip
        const terminal = i === n;
        const t = terminal ? 1 : bare + (1 - bare) * (i + range(0.2, 0.8)) / n;
        const from = parent.at(t);
        const remaining = parent.length * (1 - t);
        const length = terminal ? rule.min * range(0.9, 1.5)
          : Math.min(rule.max, Math.max(rule.min * range(0.75, 1.1), rule.rest * remaining * range(0.78, 1.22)));
        spin += GOLDEN_ANGLE; flip = -flip;
        if (!terminal && depth === clumpOrder && habit.clump.cut > 0 && t < 0.9) {
          const s = habit.clump.scale, p = from.point;
          const n3 = fbm3(p[0] / s + 31.7, p[1] / s + noiseSeed * 0.37, p[2] / s - 12.3, 2, 733 + noiseSeed);
          if (n3 * 0.5 + 0.5 < 0.5 + (habit.clump.cut - 0.5) * 0.62) continue;
        }
        const along = from.direction;
        let side;
        if (Math.abs(along[1]) < 0.82 && rng() < rule.plane) {
          side = scale(norm(cross(along, UP)), flip);
          side = rotate(side, along, signed() * 0.3);
        } else side = perpendicular(along, spin);
        const k = terminal ? 0 : t;
        const angle = (terminal ? range(2, 14) : rule.angle[0] + (rule.angle[1] - rule.angle[0]) * k + signed() * 9) * Math.PI / 180;
        let direction = add(scale(along, Math.cos(angle)), scale(side, Math.sin(angle)));
        if (!terminal && rule.flat) direction = norm([direction[0], direction[1] * (1 - rule.flat), direction[2]]);
        const step = last ? Math.max(0.1, length / 2) : Math.min(0.35, Math.max(0.1, length / 4));
        const stop = rule.crown && !terminal ? beyond(1.04) : null;
        const child = push(march(rng, from.point, direction, length, rule, step, { stop }), depth + 2,
          parentIndex, t * parent.length, parent.limb);
        if (last) stems[child].twig = true;
        else {
          next.push({ stem: child, bare: rule.bare });
          // its wood is the end of its parent's
          if (terminal) { parent.extend(stems[child].points.slice(1), stems[child]); stems[child].merged = true; }
        }
      }
    }
    if (!last) generation = next;
  });
  // a habit without side shoots (the palm) carries its cards on the limbs
  if (!habit.shoots.length) for (const { stem } of axes) stems[stem].twig = true;

  pipeRadii(stems, habit);
  taperBole(trunk, habit, y0);

  // The oldest, shaded whorls on a pine have shed their needles. Leave
  // some broken bases in the lower bole. These no longer feed the crown
  // and use the same wood budget and radius cutoffs as living branches.
  if (L.whorl && y0 > 3.2) {
    const count = 2 + Math.floor(4 * form());
    let spin = form() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const arc = sink + 1.4 + (y0 - 1.7) * (i + form()) / count;
      const at = trunk.at(arc / trunk.length);
      spin += GOLDEN_ANGLE + form() * 0.65;
      const side = perpendicular(at.direction, spin);
      const length = at.radius * (1.7 + 3.6 * form());
      const radius = at.radius * (0.14 + 0.12 * form());
      const joint = madd(madd(at.point, side, length * 0.72), UP, length * (form() * 0.44 - 0.29));
      const end = madd(madd(joint, side, length * 0.28), UP, length * (form() * 0.29 - 0.1));
      const index = push([at.point, joint, end], 1, 0, arc, -1);
      stems[index].radii = [radius, radius * 0.6, radius * 0.36];
    }
  }

  const twigs = [];
  stems.forEach((stem, index) => { if (stem.twig) twigs.push(index); });
  const carriers = twigs.map((index) => ({ stem: index, cover: habit.leaves.cover }));
  if (habit.leaves.limbTips > 0 && habit.shoots.length) {
    const seen = new Set();
    for (const index of twigs) {
      const parent = stems[index].parent;
      if (parent > 0 && !seen.has(parent)) { seen.add(parent); carriers.push({ stem: parent, cover: habit.leaves.limbTips }); }
    }
  }
  let cx = 0, cy = 0, cz = 0, n = 0;
  for (const i of twigs) for (const p of stems[i].points) { cx += p[0]; cy += p[1]; cz += p[2]; n++; }
  const crownCenter = n ? [cx / n, cy / n, cz / n] : [0, H * 0.6, 0];
  const plant = { stems, carriers, limbs: places.length, crownCenter };
  plant.cards = layoutCards(plant, habit, rng);
  if (L.boughs) plant.cards.push(...layoutBoughs(axes.map(({ stem }) => stems[stem]), habit, rng));
  return plant;
}
