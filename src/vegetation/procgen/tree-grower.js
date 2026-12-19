// Grows a plant from a habit (./species.js) and meshes it.
//
// The habit model follows the beech of akella's codevember 2026 #24
// (https://akella.github.io/codevember-2026/24/notes.html):
//
//   - a trunk runs to a fork (or keeps a leader); its limbs leave the top of
//     the bole in a spiral (or in whorls) and grow until they reach the crown
//     profile, most of them forking once on the way;
//   - orders of side shoots follow, alternating left and right in flat sprays,
//     each about half as long as what is left of its parent beyond it, and
//     pressed flatter than its parent;
//   - the inner part of every limb carries nothing, and a smooth noise removes
//     whole sprays, so the crown is clouds of leaves at the limb ends with
//     bare wood between them;
//   - radii come from the pipe model: the cross-section of a stem at any point
//     is the sum of the twigs it still has to feed, so nothing is tapered by
//     hand. The foot of the trunk flares into buttresses.
//
// The marching of a stem (wander, turning to the light, sagging, hanging to a
// height above the ground), the buttress and the swellings of thick stems are
// kept from the earlier port of Solstice's tree.rs
// (https://github.com/SamG-Coder/solstice, MIT License, Copyright (c) Sam G).
//
// The last order of shoots is not meshed as wood: it carries folded sprig
// cards (alpha-cut atlas cells). Every level of detail is cut from the same
// skeleton.

import { fbm3, smoothstep } from './noise.js';
import { crownProfile } from './species.js';
import { makeRng } from '../../rng.js';

const GOLDEN_ANGLE = 2.399963;
const UP = [0, 1, 0];

// ---- small vector helpers on [x, y, z] arrays ----
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
function norm(a, fallback = UP) {
  const l = len(a);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : fallback.slice();
}
const madd = (a, b, s) => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
// rotate v around unit axis k by angle (Rodrigues)
function rotate(v, k, angle) {
  const c = Math.cos(angle), s = Math.sin(angle);
  const kv = cross(k, v), kd = dot(k, v) * (1 - c);
  return [v[0] * c + kv[0] * s + k[0] * kd, v[1] * c + kv[1] * s + k[1] * kd, v[2] * c + kv[2] * s + k[2] * kd];
}
// a unit vector perpendicular to axis, turned `angle` around it
export function perpendicular(axis, angle) {
  const reference = Math.abs(axis[1]) < 0.9 ? UP : [1, 0, 0];
  return rotate(norm(cross(axis, reference)), axis, angle);
}

class Stem {
  constructor(points, order, parent, parentArc) {
    this.points = points; this.order = order; this.parent = parent; this.parentArc = parentArc;
    this.arc = [0];
    for (let i = 1; i < points.length; i++) this.arc.push(this.arc[i - 1] + len(sub(points[i], points[i - 1])));
    this.length = this.arc[this.arc.length - 1];
    this.radii = null; this.children = []; this.twig = false; this.limb = -1;
  }
  // point, direction and radius at t of the way along
  at(t) {
    const target = Math.min(1, Math.max(0, t)) * this.length;
    let i = 0;
    while (i < this.arc.length - 2 && this.arc[i + 1] < target) i++;
    const a = this.points[i], b = this.points[i + 1];
    const f = Math.min(1, Math.max(0, (target - this.arc[i]) / Math.max(1e-6, this.arc[i + 1] - this.arc[i])));
    return {
      point: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f],
      direction: norm(sub(b, a)),
      radius: this.radii ? this.radii[i] + (this.radii[i + 1] - this.radii[i]) * f : 0,
    };
  }
}

// March a stem forward in steps that wander, turn to the light and sag.
// `stop(point)` ends it early (the crown profile); `kink` turns it once, where
// it forks; `floor` is the height a hanging stem stops at.
function march(rng, start, direction, length, bend, step, { stop, kink, floor = -Infinity } = {}) {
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
    if (point[1] < floor && i > 2) break;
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
  const lean = pine ? 0.115 + 0.112 * strong : 0.07 + 0.205 * strong;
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
// on slopes; `density` multiplies how closely side shoots are set.
// Returns { stems, twigs, carriers, limbs, crownCenter }.
export function growPlant(habit, rng, { sink = 0.45, density = 1, seed = 0 } = {}) {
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
  const split = tree && forks && habit.stage === 'tall' && form() < 0.68;
  const y0 = habit.bole * H * (tree ? (split ? 0.42 : 0.68) + 0.32 * form() : 1);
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
  // Promote an existing low limb into a second leader. Its continuation
  // and the trunk diverge, then both turn upwards under their own buds.
  const twin = split ? places[0][1] : 0;
  for (const [t, spin, k, leader] of places) {
    const from = trunk.at(t);
    const partner = split && !axes.length;
    const side = perpendicular(from.direction, split && leader ? twin + Math.PI : spin);
    const angle = (partner ? range(24, 38) : leader ? (split ? range(14, 26) : range(3, 12))
      : L.angle[0] + (L.angle[1] - L.angle[0]) * k + signed() * 7) * Math.PI / 180;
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
    const bend = partner ? { ...L, upturn: L.upturn + 0.11, gnarl: L.gnarl * 0.58 } : L;
    const limb = push(march(rng, from.point, direction, longest, bend, limbStep, options), 1, 0, t * trunk.length, axes.length);
    axes.push({ stem: limb, bare: partner ? 0.44 : leader && !forks ? 0.05 : L.bare });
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
        let length = terminal ? rule.min * range(0.9, 1.5)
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
        let floor = -Infinity;
        if (rule.reach > 0) {
          floor = rule.reach * range(0.6, 1.5);
          length = Math.min(length, Math.max(from.point[1] - floor, rule.min)) * range(0.8, 1.05);
        }
        const step = last ? Math.max(0.1, length / (rule.reach > 0 ? Math.max(3, Math.ceil(length / 0.45)) : 2))
          : Math.min(0.35, Math.max(0.1, length / 4));
        const stop = rule.crown && !terminal ? beyond(1.04) : null;
        const child = push(march(rng, from.point, direction, length, rule, step, { floor, stop }), depth + 2,
          parentIndex, t * parent.length, parent.limb);
        if (last) stems[child].twig = true;
        else next.push({ stem: child, bare: rule.bare });
      }
    }
    if (!last) generation = next;
  });
  // a habit without side shoots (the palm) carries its cards on the limbs
  if (!habit.shoots.length) for (const { stem } of axes) stems[stem].twig = true;

  // ---- pipe model ----
  // pipes[i] at each point: the twigs fed through that point. Children are
  // visited after their parents were created, so walk the list backwards.
  const exponent = habit.pipe || 2;
  for (let s = stems.length - 1; s >= 0; s--) {
    const stem = stems[s];
    const pipes = new Float64Array(stem.points.length).fill(stem.twig || !stem.children.length ? 1 : 0);
    for (const c of stem.children) {
      const child = stems[c];
      for (let i = 0; i < stem.points.length && stem.arc[i] <= child.parentArc + 1e-6; i++) pipes[i] += child.pipes[0];
    }
    stem.pipes = pipes;
  }
  const unit = habit.trunk.radius / Math.pow(Math.max(1, trunk.pipes[0]), 1 / exponent);
  for (const stem of stems) {
    stem.radii = Array.from(stem.pipes, (p) => Math.max(0.0015, unit * Math.pow(Math.max(p, 0.35), 1 / exponent)));
  }
  // a bole is not a cylinder: it thickens toward the ground below its lowest limb
  for (let i = 0; i < trunk.points.length; i++) {
    const y = trunk.points[i][1];
    trunk.radii[i] *= 1 + (habit.trunk.taper ?? 0.22) * Math.pow(1 - Math.min(1, Math.max(0, y / Math.max(0.5, y0))), 1.5);
  }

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
      stems[index].radii = [radius, radius * 0.57, 0];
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
  return { stems, twigs, carriers, limbs: places.length, crownCenter };
}

// ---- meshing ----

export class MeshBuilder {
  constructor() { this.pos = []; this.nrm = []; this.uv = []; this.col = []; this.idx = []; }
  get count() { return this.pos.length / 3; }
  vertex(p, n, u, v, c) {
    this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v); this.col.push(c[0], c[1], c[2]);
    return this.pos.length / 3 - 1;
  }
}

// Tubes for the woody stems, thickest first, until `budget` triangles are
// spent; stems thinner than `minRadius` at their base are left out.
// lod: { sides(r, trunk), step(r, trunk), minRadius, budget, lumps, flare (share of the habit's root
//   flare this level can draw), color(p, stem), and either
//   bark: { width, length }   metres one repeat of the bark covers around and along. A stem
//         wraps it a whole number of times; u = -(1 + repeats around), v = repeats along,
//         both free to tile (the tree material reads u < 0 as wood), or
//   barkRect, tileAround, tileAlong   a strip of an atlas, for the shrub }
// The foot of the trunk spreads into roots: a few ridges of unequal strength
// that widen down to the ground and go on widening under it. Normals are those
// of the surface as built, roots and swellings included. A habit may shape
// them (trunk.roots): `height` in metres they climb the bole, `swell` how far
// the bole thickens between them, `sharp` how thin a ridge is (above 1, a
// plank buttress) and `sides` the facets round the trunk its near level needs
// to show that.
const ROOT_DEPTH = 1.5;
export function meshWood(builder, plant, habit, lod, seed) {
  const { stems } = plant;
  const order = [];
  stems.forEach((stem, index) => {
    if (stem.twig || (index > 0 && stem.radii[0] < lod.minRadius)) return;
    order.push(index);
  });
  order.sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : stems[b].radii[0] - stems[a].radii[0] || a - b));
  const rootShape = habit.trunk.roots || {};
  const zone = rootShape.height ?? Math.min(2.2, Math.max(0.5, habit.trunk.radius * 4.5));
  const swell = rootShape.swell ?? 0.3;
  // the roots: where round the foot each leaves, and how strongly
  const rootHash = (k) => { const x = Math.sin((seed % 9973) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const rootCount = 4 + Math.floor(rootHash(0) * 3.99);
  const roots = Array.from({ length: rootCount }, (_, k) => ({
    at: (k + 0.15 + 0.7 * rootHash(k * 3 + 1)) / rootCount * Math.PI * 2,
    strength: 0.45 + 0.75 * rootHash(k * 3 + 2),
  }));
  const rootPower = (2 + rootCount * 0.9) * (rootShape.sharp ?? 1);
  const ridge = (theta, spread) => {
    let best = 0;
    for (const root of roots) {
      const bend = .17 * Math.sin(3 * root.at + spread * 2.4) * spread;
      const c = Math.cos(theta - root.at - bend);
      if (c > 0) best = Math.max(best, root.strength * Math.pow(c, rootPower * (1 + 4.1 * spread)));
    }
    return best;
  };
  let spent = 0;
  for (const index of order) {
    const stem = stems[index];
    const r0 = stem.radii[0];
    // pick rings: every point whose distance from the last kept one reaches the step
    const keep = [0];
    let since = 0;
    for (let i = 1; i < stem.points.length; i++) {
      since += stem.arc[i] - stem.arc[i - 1];
      const fine = index === 0 && stem.points[i][1] < zone;
      const step = lod.step(stem.radii[i], index === 0);
      if (i === stem.points.length - 1 || since >= (fine ? Math.min(lod.rootStep || step, step) : step)) {
        keep.push(i); since = 0;
      }
    }
    if (keep.length < 2) continue;
    let sides = lod.sides(r0, index === 0);
    if (index === 0 && lod.lumps && rootShape.sides) sides = Math.max(sides, rootShape.sides);
    const rooted = index === 0 && lod.bark && habit.trunk.flare > 0;
    if (rooted && r0 > .13 && lod.lumps) sides = Math.max(sides, rootShape.height ? 52 : 36);
    const around = 2 * Math.PI * r0;
    const tile = lod.bark ? lod.bark.width : lod.tileAround;
    const wraps = Math.max(1, Math.min(sides, Math.round(around / tile)));
    const perWrap = Math.max(1, Math.ceil(sides / wraps));
    sides = perWrap * wraps;
    const cost = (keep.length - 1) * sides * 2;
    if (index > 0 && spent + cost > lod.budget) continue;
    spent += cost;
    // a thin stem squeezes the bark round itself; it is squeezed along as much, and keeps its grain
    const squeeze = lod.bark ? Math.min(1.5, Math.max(0.2, around / wraps / lod.bark.width)) : 1;
    const along = lod.bark ? lod.bark.length * squeeze : lod.tileAlong;
    const thick = lod.lumps ? smoothstep(0.06, 0.2, r0) : 0;
    const h = (index * 7919 + seed * 31) | 0;
    const bulge0 = (h % 1000) / 10, bulge1 = ((h >> 10) % 1000) / 10;
    const vOffset = ((h >> 6) % 997) / 997;
    const flare = index === 0 ? habit.trunk.flare * (lod.flare ?? 1) : 0;
    let normal = perpendicular(norm(sub(stem.points[1], stem.points[0])), 0);
    let distance = 0;
    // the surface first, ring by ring, then its normals from the rings and columns beside each point
    const rings = keep.map((pi, k) => {
      const p = stem.points[pi];
      let tangent = pi + 1 < stem.points.length
        ? norm(sub(stem.points[pi + 1], p)) : norm(sub(p, stem.points[pi - 1]));
      // The centreline can lean, but the flare spreads in the ground plane.
      // A slanted ring on a wide kapok otherwise raises one whole flange.
      if (rooted && p[1] < 2) {
        const k = smoothstep(.16, 2, p[1]);
        tangent = norm(add(scale(tangent,k),scale(UP,1-k)));
      }
      if (k > 0) distance += len(sub(p, stem.points[keep[k - 1]]));
      normal = norm(sub(normal, scale(tangent, dot(normal, tangent))), perpendicular(tangent, 0));
      const binormal = cross(tangent, normal);
      // a stem that ends in a terminal shoot hands its tip to it; the tube closes to a point
      const tip = k === keep.length - 1;
      const fl = flare * Math.pow(1 - smoothstep(-0.3, zone, p[1]), 2.2);
      const spread = rooted ? 1 - smoothstep(-.16, Math.min(1.48,.46+zone*.34), p[1]) : 0;
      const foot = rooted ? Math.min(1.9,flare*2.85) * spread ** 2 :
        flare * .9 * Math.exp(-Math.max(p[1], -.2) / (.2 * zone));
      const points = [], outs = [];
      for (let m = 0; m < sides; m++) {
        const theta = (m / sides) * Math.PI * 2;
        const c = Math.cos(theta), sn = Math.sin(theta);
        const root = fl > .004 || foot > .004 ? ridge(theta,spread) : 0;
        const buttress = 1 + fl * (swell + (rooted ? .83 : 1.1) * root) + foot * root;
        let lump = 1;
        if (thick > 0) {
          lump = 1 + thick * (0.075 * fbm3(c * 1.3, distance * 0.9 + bulge0, sn * 1.3, 3, 97)
            + 0.03 * fbm3(c * 3.1, distance * 2.6 + bulge1, sn * 3.1, 2, 98));
        }
        const outward = add(scale(normal, c), scale(binormal, sn));
        outs.push(outward);
        const q = madd(p, outward, tip ? stem.radii[pi] * .35 : stem.radii[pi] * buttress * lump);
        // The last rings are the roots themselves. Lift the ridge and
        // bury the trough so the junction is not a level cut across wood.
        if (rooted) q[1] += spread * Math.min(.25,r0*.6) * (root-.36+.19*Math.sin(theta*5+bulge1));
        points.push(q);
      }
      return { p, points, outs, distance, color: lod.color(p, stem) };
    });
    if (flare > 0) {
      // The roots go on down: on a slope the ground falls away from one side
      // of the foot, and there must be wood there for it to fall away from.
      const first = rings[0];
      rings.unshift({
        p: first.p, outs: first.outs, distance: -ROOT_DEPTH, color: first.color,
        points: first.points.map((q, m) => madd(madd(q, first.outs[m], len(sub(q, first.p)) * 0.12), [0, 1, 0], -ROOT_DEPTH)),
      });
    }
    if (rooted) {
      // Keep the grain running along the swelling instead of stretching
      // a short vertical strip across the upper surface of the root.
      const last = rings.findIndex(ring => ring.p[1] > zone);
      for (let k = last-1; k >= 0; k--) {
        const next = rings[k+1];
        rings[k].grain = rings[k].points.map((q,m) =>
          (next.grain?.[m] ?? next.distance) - len(sub(next.points[m],q)));
      }
      if (lod.lumps) builder.collar = rings.filter(ring => ring.p[1] < 1.65).map(ring => ring.points);
    }
    const shaped = flare > 0 || thick > 0;
    const base = builder.count;
    const segments = lod.bark ? 1 : wraps, perSegment = lod.bark ? sides : perWrap;
    const rowVerts = segments * (perSegment + 1);
    rings.forEach((ring, k) => {
      const below = rings[Math.max(0, k - 1)], above = rings[Math.min(rings.length - 1, k + 1)];
      for (let seg = 0; seg < segments; seg++) {
        for (let j = 0; j <= perSegment; j++) {
          const m = (seg * perSegment + j) % sides;
          let n = ring.outs[m];
          if (shaped) {
            const next = (m + 1) % sides, prev = (m + sides - 1) % sides;
            const surface = cross(sub(ring.points[next], ring.points[prev]), sub(above.points[m], below.points[m]));
            n = norm(dot(surface, n) < 0 ? scale(surface, -1) : surface, n);
          }
          const u = lod.bark ? -(1 + (seg * perSegment + j) / sides * wraps)
            : lod.barkRect.u0 + (j / perSegment) * (lod.barkRect.u1 - lod.barkRect.u0);
          builder.vertex(ring.points[m], n, u, vOffset + (ring.grain?.[m] ?? ring.distance) / along, ring.color);
        }
      }
    });
    for (let k = 0; k < rings.length - 1; k++) {
      for (let seg = 0; seg < segments; seg++) {
        for (let j = 0; j < perSegment; j++) {
          const a = base + k * rowVerts + seg * (perSegment + 1) + j;
          const b = a + 1, c = a + rowVerts + 1, d = a + rowVerts;
          builder.idx.push(a, c, b, a, d, c);
        }
      }
    }
  }
  return spent;
}

// The sprig cards: one or more laid along every leafy twig, the last reaching
// past its tip. Each card is a folded quad: its midline follows the twig, its
// two wings rise by the fold so it never goes edge-on, and it faces the sky
// give or take a roll. Returns card records (for LOD selection, shading and
// impostors) without meshing them.
export function layoutCards(plant, habit, rng) {
  const { stems } = plant;
  const L = habit.leaves;
  const cards = [];
  const weights = L.variants, total = weights.reduce((a, b) => a + b, 0);
  for (const { stem: index, cover } of plant.carriers) {
    const stem = stems[index];
    const t0 = Math.max(0, 1 - cover);
    const covered = stem.length * (1 - t0);
    const n = Math.max(1, Math.round(covered / (L.size * 0.85)));
    for (let k = 0; k < n; k++) {
      const ta = t0 + (1 - t0) * (k / n);
      const a = stem.at(ta), b = stem.at(Math.min(1, ta + 0.5 / n));
      const axis = norm(sub(b.point, a.point), a.direction);
      const length = L.size * (0.85 + rng() * 0.3);
      const roll = (rng() * 2 - 1) * L.roll;
      const upish = norm(sub(UP, scale(axis, axis[1])), perpendicular(axis, 0));
      const face = rotate(upish, axis, roll);
      let pick = rng() * total, variant = 0;
      while (variant < weights.length - 1 && pick >= weights[variant]) { pick -= weights[variant]; variant++; }
      // a sprig starts a little back from where it is set, so its stalk meets the wood
      const base = madd(a.point, axis, -length * 0.04);
      cards.push({
        base, axis, face, length, width: length * L.width, fold: L.fold, variant, flip: rng() < 0.5,
        centre: madd(base, axis, length * 0.5), limb: stem.limb, stem: index,
      });
    }
  }
  return cards;
}

// Mesh cards (all, or the given subset enlarged by `grow` about their centres).
// opts: { rect, folded, grow, normals, upright, color(card, k, along, across) }
// Every card has `shade` = { centre, crown }: the middle of its own cloud of
// leaves and of the whole crown. Normals lean away from both, so a cloud is
// lit as one rounded mass. `upright` turns flat cards from facing the sky
// towards facing out of the crown, so the few big cards of a distant level are
// not seen edge-on from the side.
export function meshCards(builder, cards, opts, subset = null) {
  const list = subset || cards.map((_, i) => i);
  for (const ci of list) {
    const card = cards[ci];
    const grow = opts.grow || 1;
    const length = card.length * grow, half = card.width * 0.5 * grow;
    const base = madd(card.centre, card.axis, -length * 0.5);
    let face = card.face;
    if (opts.upright) {
      const out = sub(card.centre, card.shade.crown);
      out[1] = 0;
      const across = sub(out, scale(card.axis, dot(out, card.axis)));
      if (len(across) > 1e-4) {
        const o = norm(across);
        face = norm(add(scale(face, 1 - opts.upright), scale(dot(o, face) < 0 ? scale(o, -1) : o, opts.upright)), face);
      }
    }
    const side = norm(cross(card.axis, face));
    const lit = (n, at) => {
      const own = norm(sub(at, card.shade.centre), n), whole = norm(sub(at, card.shade.crown), n);
      const out = norm(add(scale(own, 0.6), scale(whole, 0.4)), n);
      return norm(add(add(scale(n, 1 - opts.normals), scale(out, opts.normals)), [0, 0.15, 0]));
    };
    const u0 = opts.rect.u0, u1 = opts.rect.u1, v0 = opts.rect.v0, v1 = opts.rect.v1;
    const uOf = (x) => u0 + (card.flip ? 1 - x : x) * (u1 - u0);
    const first = builder.count;
    // Keep the stalk and tip attached to the original axis. Turn the
    // margins as the sprig opens along the twig. The two triangles of
    // each wing now have different planes, without adding any vertices.
    const left = opts.wings[card.flip ? 1 : 0], right = opts.wings[card.flip ? 0 : 1];
    const twist = (card.flip ? -1 : 1) * (0.13 + card.variant * 0.055);
    const wing = (fit, sign, tip) => {
      const t = tip ? fit.end : fit.start;
      const u = 0.5 + 0.5 * sign * fit.width;
      const angle = card.fold * (tip ? 0.47 : 1.17) + sign * twist * (tip ? 1 : -0.5);
      const s = Math.sin(angle), c = Math.cos(angle);
      const p = madd(madd(madd(base, card.axis, length * t), side, sign * c * half * fit.width),
        face, s * half * fit.width);
      const n = madd(scale(face, c), side, -sign * s);
      builder.vertex(p, lit(n, p), uOf(u), v0 + t * (v1 - v0), opts.color(card, ci, t, u));
    };
    for (const r of [0, 1]) {
      const along = madd(base, card.axis, length * r);
      const vv = v0 + r * (v1 - v0);
      if (opts.folded) {
        wing(left, -1, r);
        builder.vertex(along, lit(face, along), uOf(0.5), vv, opts.color(card, ci, r, 0.5));
        wing(right, 1, r);
      } else {
        // Keep extra room for alpha at coarse mips. The actual texture
        // coordinates on the remaining surface stay fixed.
        const pad = opts.grow > 2 ? 0.20 : 0.09;
        const l = Math.min(1, left.width + pad), rr = Math.min(1, right.width + pad);
        const a = madd(along, side, -half * l), b = madd(along, side, half * rr);
        builder.vertex(a, lit(face, a), uOf(0.5 - l * 0.5), vv, opts.color(card, ci, r, 0));
        builder.vertex(b, lit(face, b), uOf(0.5 + rr * 0.5), vv, opts.color(card, ci, r, 1));
      }
    }
    if (opts.folded) {
      const [a, b, c, d, e, f] = [0, 1, 2, 3, 4, 5].map((x) => first + x);
      builder.idx.push(a, b, e, a, e, d, b, c, f, b, f, e);
    } else {
      const [a, b, c, d] = [0, 1, 2, 3].map((x) => first + x);
      builder.idx.push(a, b, d, a, d, c);
    }
  }
}
