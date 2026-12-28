// Meshes a grown plant (./tree-grower.js): its wood as tubes, its sprigs as
// folded cards. The ridges of the root flare and the swellings of thick stems
// are reworked from Solstice's tree.rs
// (https://github.com/SamG-Coder/solstice, MIT License, Copyright (c) Sam G).
import { fbm3, smoothstep, vnoise3 } from './noise.js';
import { UP, add, cross, dot, lerp3, len, madd, norm, perpendicular, rotate, scale, sub } from './vec3.js';
import { meshBlade } from './blade-grower.js';
import { barkRound, platesOf } from './buttress.js';
import { meshRootPlate } from './root-plate.js';

const LISTS = [['pos', 3], ['nrm', 3], ['uv', 2], ['col', 3]];
export class MeshBuilder {
  // (the arrays are longer than what is in them: take() cuts one to size)
  constructor() { this.count = 0; this.room = 4096; this.idx = []; for (const [list, size] of LISTS) this[list] = new Float32Array(size * this.room); }
  vertex(p, n, u, v, c) {
    if (this.count === this.room) { this.room *= 2; for (const [list, size] of LISTS) { const more = new Float32Array(size * this.room); more.set(this[list]); this[list] = more; } }
    const { pos, nrm, uv, col } = this, i = this.count++, a = 3 * i;
    pos[a] = p[0]; pos[a + 1] = p[1]; pos[a + 2] = p[2]; nrm[a] = n[0]; nrm[a + 1] = n[1]; nrm[a + 2] = n[2];
    uv[2 * i] = u; uv[2 * i + 1] = v; col[a] = c[0]; col[a + 1] = c[1]; col[a + 2] = c[2];
    return i;
  }
  take(list) { return this[list].slice(0, (list === 'uv' ? 2 : 3) * this.count); }
}

// How deep the bark of each kind is cut, as real geometry: metres of relief,
// and the size of a ridge around and along the stem.
const RELIEF = {
  oak: [0.03, 0.1, 0.62], willow: [0.034, 0.11, 0.7], ash: [0.022, 0.08, 0.5], pine: [0.026, 0.12, 0.3],
  birch: [0.008, 0.14, 0.22], beech: [0.006, 0.2, 0.3], smooth: [0.01, 0.3, 0.5], ringed: [0.008, 0.3, 0.11],
  palm: [0.01, 0.5, 0.12],
  kapok: [0.012, 0.3, 0.6], fig: [0.012, 0.24, 0.34], furrows: [0.03, 0.1, 0.6], scales: [0.024, 0.14, 0.24], cracks: [0.02, 0.1, 0.5],
  hide: [0.007, 0.4, 0.2], skin: [0.03, 0.9, 0.26], flake: [0.008, 0.16, 0.3],
};
const ROOT_DEPTH = 1.5;
// Thinner wood than this just starts inside its parent: its collar is not seen.
const COLLAR_RADIUS = 0.026;
// A branch is never taken to leave at a flatter angle than this.
const MIN_SINE = 0.34;

// The roots of a trunk: where round the foot each leaves, and how strongly.
function rootsOf(habit, seed) {
  const hash = (k) => { const x = Math.sin((seed % 9973) * 12.9898 + k * 78.233) * 43758.5453; return x - Math.floor(x); };
  const count = 5 + Math.floor(hash(0) * 2.99);
  return Array.from({ length: count }, (_, k) => ({
    at: (k + 0.15 + 0.7 * hash(k * 3 + 1)) / count * Math.PI * 2,
    strength: 0.35 + 0.85 * hash(k * 3 + 2), phase: hash(k * 3 + 3) * 9,
  }));
}

// How far the foot has spread at height y, and how far round the flute above a
// root has swung by then.
const spreadAt = (y, zone) => 1 - smoothstep(-0.16, Math.min(1.48, 0.42 + zone * 0.3), y);
const swing = (root, spread) => 0.17 * Math.sin(3 * root.at + spread * 2.4) * spread;

// Tubes for the woody stems, thickest first, until `budget` triangles are
// spent (the bole of the fine level is not counted); stems thinner than
// `minRadius` at their base are left out. The main limbs are drawn whatever
// they cost, and nothing without the stem it grows from. Returns the indices
// of the stems drawn.
// lod: { sides(r, trunk), step(r, trunk), minRadius, budget, flare (share of the habit's root flare this
//   level can draw), color(p, stem), skin(p, outward, stem) a tint of it place by place, `fine` (the level seen from beside the tree), and either
//   bark: { width, length }   metres one repeat of the bark covers around and along. A stem
//         wraps it a whole number of times; u = -(1 + repeats around), v = repeats along,
//         both free to tile (the tree material reads u < 0 as wood), or
//   barkRect, tileAround, tileAlong   a strip of an atlas, for the shrub }
//
// The fine level shapes what can be seen within a few metres. A branch grows
// out of its parent's surface through a collar (collarOf); a fork starts as
// the whole cross-section it divides. The bole is fluted down to its roots,
// scarred by the branches it shed and cut by its bark, and the roots leave it
// as wood of their own and dive into the ground. Normals are those of the
// surface as built.
//
// A habit may shape its buttresses (trunk.roots): `height` in metres they
// climb the bole, `swell` how far the bole thickens between them, and `sharp` how
// thin a ridge is, with `sides` the facets its near level needs to show that, or
// `thick` for plates with columns of their own (./buttress.js) and `bend` how far
// those turn aside as they run out. `reach` is how far its roots show on the ground, over what is
// usual (0: not at all), and `trunk.lumps` how uneven the bole is, likewise.
export function meshWood(builder, plant, habit, lod, seed) {
  const { stems } = plant;
  const order = [];
  stems.forEach((stem, index) => {
    if (stem.twig || stem.merged || (index > 0 && stem.radii[0] < lod.minRadius)) return;
    order.push(index);
  });
  order.sort((a, b) => (a === 0 ? -1 : b === 0 ? 1 : stems[b].radii[0] - stems[a].radii[0] || a - b));
  const shape = habit.trunk.roots || {}, buttressed = Boolean(shape.height);
  const palm = !habit.crown && !habit.shoots.length; // stands on a ball of fibres, not on roots
  const zone = shape.height ?? Math.min(2.4, Math.max(0.5, habit.trunk.radius * 4.2));
  const swell = shape.swell ?? 0.2;
  const roots = rootsOf(habit, seed);
  const rootPower = (2 + roots.length * 0.9) * (shape.sharp ?? 1);
  const ridge = (theta, spread) => {
    let best = 0;
    for (const root of roots) {
      const c = Math.cos(theta - root.at - swing(root, spread));
      if (c > 0) best = Math.max(best, root.strength * Math.pow(c, rootPower * (1 + 2.6 * spread)));
    }
    return best;
  };
  const [cut, cutAround, cutAlong] = RELIEF[habit.bark] || RELIEF.oak;
  const scars = lod.fine ? scarsOf(plant, habit, seed) : [];

  // Where the rings of a stem go, as arcs along it, how many facets they have
  // and how it joins its parent.
  const layOut = (index) => {
    const stem = stems[index], trunk = index === 0, r0 = stem.radii[0];
    const parent = stem.parent >= 0 ? stems[stem.parent] : null;
    const arcs = [];
    let joint = null;
    // (a cane goes on down into the ground on its own: its stock is not seen)
    if (lod.fine && stem.round) arcs.push(0, stem.arc[1]);
    else if (lod.fine && parent && r0 > COLLAR_RADIUS) {
      const at = parent.at(stem.parentArc / Math.max(1e-6, parent.length));
      const rise = dot(stem.at(0.02).direction, at.direction), sine = Math.max(MIN_SINE, Math.sqrt(Math.max(0, 1 - rise * rise)));
      const ends = stem.parentArc > parent.length - 1e-3;
      if (ends || (sine < 0.44 && r0 > at.radius * 0.6)) {
        // it takes over the skin of a stem that ends in it, and turns off in a curve
        const turn = Math.min(stem.length * 0.5, at.radius * 2.2);
        joint = { fork: true, rings: 0, turn, seam: ends && !parent.snapped && r0 * 2 >= at.radius * 0.97 ? drawn.get(whole(stem.parent).index) : null };
        arcs.push(0, ...(r0 > 0.07 ? [turn * 0.3, turn * 0.64] : [turn * 0.45]), turn);
      } else {
        // the first round section stands clear of the parent all the way round
        joint = { fork: false, rings: r0 > 0.07 ? 3 : 2 };
        arcs.push(Math.min(stem.length * 0.6, at.radius / sine + r0 * (Math.abs(rise) / sine + 0.55)));
      }
    } else if (lod.collar && parent && r0 > COLLAR_RADIUS) {
      // (from further off: a short swelling, or a bough looks sawn off and pushed into the bole)
      const at = parent.at(stem.parentArc / Math.max(1e-6, parent.length)), out = Math.min(stem.length * 0.3, at.radius * 0.9);
      if (stem.parentArc < parent.length - 1e-3) { joint = { swell: out, ease: r0 * 2.2 }; arcs.push(0, out, Math.min(stem.length * 0.5, out + r0 * 2.2)); } else arcs.push(0);
    } else arcs.push(0);
    const last = arcs[arcs.length - 1];
    if (lod.fine && trunk) {
      // measured along the stem, not on the points it was grown with
      for (let a = last; ;) {
        const here = stem.at(a / stem.length), r = here.radius, y = here.point[1];
        // the relief of the bark is lost to the eye some metres up
        a += y < zone ? (shape.thick && y > 1 ? 0.27 : 0.15) : y < 3.4 ? 0.2 : Math.min(habit.crown?.umbrella?.girth ? 0.5 : 0.8, 0.3 + (y - 3.4) * 0.06);
        if (a > stem.length - lod.step(r, trunk) * 0.35) break;
        arcs.push(a);
      }
    } else if (lod.fine) {
      // a ring wherever the stem has turned enough to show at its thickness
      // (roots that stand in the open are looked at from as near as the bole is)
      const bend = stem.prop ? (r0 > 0.06 ? 0.10 : 0.17) : r0 > 0.06 ? 0.29 : r0 > 0.025 ? 0.38 : 0.6;
      let from = last, turned = 0;
      for (let i = 1; i < stem.points.length; i++) {
        const a = stem.arc[i], step = stem.prop ? 0.45 : lod.step(stem.radii[i], false), end = i === stem.points.length - 1;
        if (a < last + step * 0.25) continue;
        for (let k = 1, n = Math.ceil((a - from) / step - 0.2); k < n; k++) arcs.push(from + (a - from) * k / n);
        if (end) break;
        if (a - from > step) { from = a; turned = 0; arcs.push(a); continue; }
        const before = norm(sub(stem.points[i], stem.points[i - 1])), after = norm(sub(stem.points[i + 1], stem.points[i]));
        turned += Math.acos(Math.min(1, dot(before, after)));
        if (turned > bend && stem.length - a > step * 0.3) { from = a; turned = 0; arcs.push(a); }
      }
    } else {
      let since = 0;
      for (let i = 1; i < stem.points.length - 1; i++) {
        since += stem.arc[i] - stem.arc[i - 1];
        if (stem.arc[i] <= last) { since = 0; continue; }
        const step = lod.step(stem.radii[i], trunk);
        if (since >= (trunk && stem.points[i][1] < zone ? Math.min(lod.rootStep || step, step) : step)) { arcs.push(stem.arc[i]); since = 0; }
      }
    }
    // (a bottle keeps its shoulders however far off it is, or it runs to a point there)
    if (trunk && !lod.fine && habit.crown?.umbrella?.along) { const a = stem.length - r0 * 0.75; while (arcs.at(-1) > a - r0 * 0.5) arcs.pop(); arcs.push(a); }
    arcs.push(stem.length);
    // (a cane says how round it is: the rings at its joints show every corner)
    let sides = lod.fine && stem.round || lod.sides(r0, trunk);
    if (stem.prop && lod.fine) sides = Math.max(5, Math.min(22, Math.round(2 * Math.PI * r0 / 0.062)));
    if (joint?.seam) sides = Math.max(sides, Math.min(20, Math.round(2 * Math.PI * r0 / 0.085)));
    if (trunk && lod.fine) sides = Math.max(sides, shape.sides ?? 0, buttressed ? (r0 > 0.5 ? 52 : 40) : r0 > 0.24 ? 34 : r0 > 0.13 ? 22 : 12);
    // (the far level has no columns to spare for plates; their flanks take bark as well)
    const plated = trunk && Boolean(shape.thick) && (lod.flare ?? 1) === 1;
    if (plated) sides = Math.max(lod.fine ? 0 : sides, roots.length * (lod.fine ? 8 : 2));
    const around = 2 * Math.PI * r0 * (plated ? 1.4 : 1);
    const tile = lod.bark ? lod.bark.width : lod.tileAround;
    // (its bark goes on over a fork, as long as that does not squeeze it too much)
    const grain = joint?.seam && around / joint.seam.wraps > 0.4 * tile ? joint.seam : null;
    const wraps = grain?.wraps ?? Math.max(1, Math.min(sides, Math.round(around / tile)));
    const perWrap = Math.max(1, Math.ceil(sides / wraps));
    sides = perWrap * wraps;
    return { index, arcs, joint, sides, wraps, perWrap, plated, grain, cost: (arcs.length - 1 + (joint?.rings || 0) + (joint?.seam ? 1 : 0)) * sides * 2 };
  };

  // The bole of the fine level is what a walker sees most of: its limbs do not pay for it.
  let left = lod.budget;
  const drawn = new Map();
  // the limbs that make the tree's figure, and the leader its bole goes on into
  const main = ({ radii, parent, parentArc, round }) => (lod.fine && round) || radii[0] >= stems[0].radii[0] * (lod.fine ? 0.3 : 0.45)
    || (lod.fine && !parent && parentArc > stems[0].length - 1e-3);
  // the stem as it is drawn that a point of this one lies on, and how far along
  const whole = (index, arc = 0) => {
    const { merged, parent } = stems[index];
    return merged ? whole(parent, stems[parent].arc[stems[parent].onward.from] + arc) : { index, arc };
  };
  for (const index of order) {
    if (index > 0 && !drawn.has(whole(stems[index].parent).index)) continue;
    const plan = layOut(index);
    if (index > 0 && plan.cost > left && !main(stems[index])) continue;
    if (index > 0 || !lod.fine) left -= plan.cost;
    drawn.set(index, plan);
  }

  for (const plan of drawn.values()) {
    const { index, arcs, joint, sides, wraps, perWrap, plated, grain } = plan;
    const stem = stems[index], trunk = index === 0;
    // A parent is drawn with fewer bends than it was grown with: start on the
    // wood that is there, and be back on the stem's own line a little further on.
    const on = trunk ? null : whole(stem.parent, stem.parentArc), wood = on && drawn.get(on.index).rings;
    const foot = on && axisAt(wood, on.arc), drift = on && !stem.apart && sub(foot.point, stem.points[0]);   // (a cane has a root of its own)
    const r0 = stem.radii[0], around = 2 * Math.PI * r0;
    const rooted = trunk && lod.bark && habit.trunk.flare > 0;
    // the thickest of the stems that go on from its end, if any is drawn
    const heir = Math.max(0, ...stem.children.filter((c) => drawn.has(c) && stems[c].parentArc > stem.length - 1e-3).map((c) => stems[c].radii[0])), carriesOn = heir > 0;
    // a thin stem squeezes the bark round itself; it is squeezed along as much, and keeps its grain
    const squeeze = lod.bark ? Math.min(1.5, Math.max(0.2, around / wraps / lod.bark.width)) : 1;
    const along = lod.bark ? lod.bark.length * squeeze : lod.tileAlong;
    const thick = lod.fine ? smoothstep(0.05, 0.2, r0) : 0;
    const h = (index * 7919 + seed * 31) | 0;
    const bulge0 = (h % 1000) / 10, bulge1 = ((h >> 10) % 1000) / 10;
    // An arm of a fork starts as the last ring of what divides, point for point, lit and coloured as
    // that is: a tree is bent and crushed point by point, and wood that all but met came apart.
    const end = joint?.seam ? wood[wood.length - 1] : null, leave = joint?.fork ? stem.at(joint.turn / stem.length).point : null;
    const heading = leave && norm(sub(stem.at((joint.turn * 1.1 + 0.02) / stem.length).point, stem.at((joint.turn * 0.9 - 0.02) / stem.length).point), foot.direction);
    // (a stem with a `mark` says by it what it is of, in whole turns of the strip: a cane of reed, ./reed-grower.js)
    const vOffset = stem.mark ? stem.mark : grain ? grain.vOffset + (end.grain?.[0] ?? end.distance) / grain.along : ((h >> 6) % 997) / 997;
    Object.assign(plan, { vOffset, along });
    const flare = trunk ? habit.trunk.flare * (lod.flare ?? 1) : 0;

    const plates = plated ? platesOf(roots, sides, { thick: shape.thick, zone }) : null;

    // ---- the surface, ring by ring ----
    let normal = end?.normal ?? null, distance = 0, before = null;
    const rings = arcs.map((arc, k) => {
      const here = stem.at(arc / stem.length), turned = leave && arc < joint.turn ? arc / joint.turn : 1;
      const p = turned < 1 ? curveAt(foot.point, foot.direction, leave, heading, joint.turn, turned)
        : drift && !leave && k < 3 ? madd(here.point, drift, [1, joint ? 0.5 : 0, joint ? 0.2 : 0][k]) : here.point;
      const ahead = stem.at(Math.min(1, (arc + 0.02 * stem.length + 0.02) / stem.length)).point;
      const behind = stem.at(Math.max(0, (arc - 0.02 * stem.length - 0.02) / stem.length)).point;
      let tangent = norm(sub(ahead, behind), here.direction);
      // The centreline can lean, but the flare spreads in the ground plane.
      if (rooted && p[1] < 2) {
        const up = smoothstep(0.16, 2, p[1]);
        tangent = norm(add(scale(tangent, up), scale(UP, 1 - up)));
      }
      let radius = here.radius;
      if (turned < 1) {
        // both arms of a fork start as the cross-section they divide
        tangent = curveAt(foot.point, foot.direction, leave, heading, joint.turn, turned, true);
        radius += ((end ? foot.radius : Math.min(foot.radius * 0.97, r0 * 2)) - radius) * (1 - smoothstep(0, 1, turned));
      } else if (leave && arc === joint.turn) tangent = heading;
      if (joint?.swell && arc <= joint.swell + joint.ease) radius *= 1 + 0.75 * (1 - smoothstep(joint.swell * 0.8, joint.swell + joint.ease, arc));
      if (before) distance += len(sub(p, before));
      before = p;
      normal = normal ? norm(sub(normal, scale(tangent, dot(normal, tangent))), perpendicular(tangent, 0)) : perpendicular(tangent, 0);
      const binormal = cross(tangent, normal);
      // the tip hands over to the sprigs; a snapped stub ends blunt, and so does wood that bears
      // a rosette straight on its end (run out to a point it was a thorn, with leaves floating about it)
      if (k === arcs.length - 1 && !carriesOn) radius *= stem.snapped ? 0.72 : habit.crown?.umbrella?.blunt ?? 0.35;
      // From some way off a fork is not modelled: the stem narrows to the arm that carries it on, or it would end in a flat stump there.
      else if (k === arcs.length - 1 && !lod.fine) radius = Math.min(radius, heir * 1.1);
      const fl = flare * Math.pow(1 - smoothstep(-0.3, zone, p[1]), 2.4);
      const spread = rooted ? spreadAt(p[1], zone) : 0;
      const splay = rooted ? Math.min(buttressed ? 1.9 : 0.62, flare * (buttressed ? 2.85 : 1.1)) * spread ** 2
        : flare * 0.9 * Math.exp(-Math.max(p[1], -0.2) / (0.2 * zone));
      if (end && !k) {
        const round = Array.from({ length: sides }, (_, m) => m / sides), n = end.points.length;
        return { p: end.p, tints: end.tints && round.map((t) => onRing(end, 'tints', t)), arc, radius, normal: end.normal, binormal: end.binormal, points: round.map((t) => onRing(end, 'points', t)),
          outs: round.map((t) => norm(onRing(end, 'normals', t))), shades: round.map((t) => end.shades[Math.round(t * n) % n]), distance, color: end.color, given: true };
      }
      // (a root in the open is a plank on edge where it leaves the bole, and full of knots)
      const plank = stem.prop && lod.fine ? 0.24 * (1 - smoothstep(0.2, 1.9, arc)) : 0, knots = stem.prop ? 2 : 1;
      const points = [], outs = [], shades = [], tints = [];
      const reach = fl * 0.83 + splay, feet = plates && p[1] < zone ? plates(p[1], (root) => swing(root, spread) * (shape.bend ?? 1), reach, radius) : null;
      for (let m = 0; m < sides; m++) {
        const theta = feet ? feet.angles[m] : (m / sides) * Math.PI * 2;
        const c = Math.cos(theta), sn = Math.sin(theta);
        const outward = add(scale(normal, c), scale(binormal, sn));
        const root = feet ? feet.shares[m] : fl > 0.004 || splay > 0.004 ? ridge(theta, spread) : 0;
        let r = radius * (1 + fl * (swell + (rooted ? 0.83 : 1.1) * root) + splay * root), dark = 1;
        if (thick > 0) {
          const lump = 0.085 * fbm3(c * 1.3, distance * 0.8 + bulge0, sn * 1.3, 2, 97)
            + 0.035 * fbm3(c * 3.1, distance * 2.6 + bulge1, sn * 3.1, 2, 98);
          // ridges of the bark: sampled on the cylinder itself, so they close round it
          const cx = c * radius / cutAround, cz = sn * radius / cutAround;
          const groove = Math.abs(vnoise3(cx, distance / cutAlong + bulge0, cz, 211)) + 0.4 * Math.abs(vnoise3(cx * 2.1, distance / cutAlong * 2.3, cz * 2.1, 212));
          r += thick * (radius * (lump * (trunk ? habit.trunk.lumps ?? 1 : knots) + plank * (2 * outward[1] * outward[1] - 0.7)) + cut * Math.min(1, radius * 3.2) * (Math.min(1, groove * 1.5) - 0.62));
          if (trunk) for (const scar of scars) {
            const dy = p[1] - scar.y;
            if (Math.abs(dy) > scar.size * 2) continue;
            let da = theta - scar.at;
            da -= Math.round(da / (Math.PI * 2)) * Math.PI * 2;
            const d2 = (da * radius) ** 2 + (dy * 0.8) ** 2, s2 = scar.size * scar.size;
            const lip = Math.exp(-d2 / s2), eye = Math.exp(-d2 / (s2 * 0.16));
            r += scar.size * (0.42 * lip - 0.4 * eye);
            dark *= 1 - 0.62 * eye;
          }
        }
        // little light comes down between two plates
        if (feet) dark *= 1 - 0.5 * reach / (0.7 + reach) * (1 - Math.min(1, root * 2.2));
        const q = madd(p, outward, r);
        // The last rings are the roots themselves. Lift the ridge and
        // bury the trough so the junction is not a level cut across wood.
        if (rooted) q[1] += spread * Math.min(0.25, r0 * 0.6) * (root - 0.36 + 0.19 * Math.sin(theta * 5 + bulge1));
        points.push(q); outs.push(outward); shades.push(dark);
        if (lod.skin) tints.push(lod.skin(q, outward, stem));
      }
      return { p, tints: lod.skin ? tints : null, round: feet && barkRound(points, feet.crests), arc, radius, normal, binormal, points, outs, shades, distance, color: lod.color(p, stem), given: Boolean(joint?.fork && !k) };
    });
    // (and a cuff of it goes on inside, for the corners that the two do not share)
    if (end) rings.unshift({ ...rings[0], p: madd(foot.point, foot.direction, -0.12 * foot.radius), arc: -0.001, points: rings[0].points.map((q) => madd(lerp3(foot.point, q, 0.94), foot.direction, -0.12 * foot.radius)) });
    if (joint?.rings) rings.unshift(...collarOf(rings[0], r0, stem.at(arcs[0] / stem.length * 0.5).direction, foot, wood, joint.rings));
    plan.rings = rings;
    if (stem.snapped && lod.fine) {
      // a break is splintered round its edge and rotten in the middle
      const end = rings[rings.length - 1], { direction } = stem.at(1);
      end.points = end.points.map((q, m) => madd(q, direction, r0 * 1.3 * vnoise3(m * 1.7, index * 0.37, seed % 101, 419)));
      rings.push({ ...end, points: end.points.map((q) => madd(lerp3(end.p, q, 0.35), direction, -r0 * 0.5)), distance: distance + r0 * 0.5,
        shades: end.shades.map((v) => v * 0.4), outs: end.outs.map(() => direction), given: true });
      const hollow = rings[rings.length - 1];
      rings.push({ ...hollow, points: hollow.points.map((q) => lerp3(hollow.p, madd(q, direction, -r0 * 0.3), 0.02)), distance: distance + r0 * 0.8, shades: hollow.shades.map((v) => v * 0.5) });
    }
    if (flare > 0) {
      // The foot goes on down: on a slope the ground falls away from one side
      // of it, and there must be wood there for it to fall away from.
      const ground = rings[0];
      rings.unshift({ ...ground, p: madd(ground.p, UP, -ROOT_DEPTH), arc: -ROOT_DEPTH, distance: -ROOT_DEPTH,
        points: ground.points.map((q) => madd(lerp3(ground.p, q, 1.12), UP, -ROOT_DEPTH)) });
    }
    if (rooted) {
      // Keep the grain running along the swelling instead of stretching
      // a short vertical strip across the upper surface of the root.
      const above = rings.findIndex((ring) => ring.p[1] > zone);
      for (let k = above - 1; k >= 0; k--) {
        const next = rings[k + 1];
        rings[k].grain = rings[k].points.map((q, m) => (next.grain?.[m] ?? next.distance) - len(sub(next.points[m], q)));
      }
      if (lod.fine) builder.collar = rings.filter((ring) => ring.p[1] < 1.65).map((ring) => ring.points);
    }
    ringMesh(builder, rings, { sides, wraps, perWrap, along, vOffset, shaped: flare > 0 || thick > 0, lod });
    if (trunk && rooted && lod.fine && !buttressed && !palm && habit.trunk.radius > 0.09 && shape.reach !== 0) meshRoots(builder, roots, stem, habit, lod, zone, rings.filter((ring) => ring.arc >= 0));
    // (what stands on legs in the water has no plate of earth to tear up)
    if (trunk && lod.plate && !habit.trunk.props) {
      const spread = spreadAt(SOIL, zone), bole = lod.color([0, 1, 0], stem);
      meshRootPlate(lod.plate, {
        radius: habit.trunk.radius, palm, bark: lod.bark, seed, wood: (shade) => scale(bole, shade * 1.25),
        from: palm ? [] : roots.map((root) => { const a = root.at + swing(root, spread); return { x: -Math.sin(a), z: -Math.cos(a), strength: root.strength }; }),
      });
    }
  }
  return [...drawn.keys()];
}

// A cane from some way off: a strip as broad as the cane is from wherever it is seen, taken all in all. A
// tube of it is nine times as much, and leaves nothing for the next one.
function meshCane(builder, stem, opts) {
  const foot = stem.points[0], top = stem.points.at(-1), way = stem.mark * 2.399, line = norm(sub(top, foot)), side = norm(cross(line, [Math.cos(way), 0, Math.sin(way)])), out = norm([foot[0], 0.6 * Math.hypot(foot[0], foot[2]) + 0.05, foot[2]]);
  const [a, b, c, d] = [[foot, 0, -1], [foot, 0, 1], [top, 1, 1], [top, 1, -1]].map(([p, t, s]) => builder.vertex(madd(p, side, s * stem.radii[0] * (1.35 - 0.6 * t)), out, (opts.blade.rect.u0 + opts.blade.rect.u1) / 2, stem.mark + t * stem.length / 2, opts.wood([p[0], Math.max(p[1], 0.5), p[2]], stem)));
  builder.idx.push(a, b, c, a, c, d);
}

// The middle, direction and thickness of drawn wood `arc` metres along it.
function axisAt(rings, arc) {
  let k = 0;
  while (k < rings.length - 2 && !(rings[k + 1].arc > arc)) k++;
  const a = rings[k], b = rings[k + 1], t = Math.min(1, Math.max(0, (arc - a.arc) / Math.max(1e-6, b.arc - a.arc)));
  return { k, point: lerp3(a.p, b.p, t), direction: norm(sub(b.p, a.p)), radius: a.radius + (b.radius - a.radius) * t };
}

// What a ring has at `t` of the way round it.
function onRing(ring, key, t) {
  const n = ring[key].length, i = Math.floor(t * n);
  return lerp3(ring[key][i % n], ring[key][(i + 1) % n], t * n - i);
}

// From one place and heading to another, `size` metres on; or the way it goes there.
function curveAt(from, out, to, into, size, t, way = false) {
  const t2 = t * t, t3 = t2 * t;
  const w = way ? [6 * t2 - 6 * t, 3 * t2 - 4 * t + 1, 6 * t - 6 * t2, 3 * t2 - 2 * t] : [2 * t3 - 3 * t2 + 1, t3 - 2 * t2 + t, 3 * t2 - 2 * t3, t3 - t2];
  const q = [0, 1, 2].map((k) => from[k] * w[0] + out[k] * size * w[1] + to[k] * w[2] + into[k] * size * w[3]);
  return way ? norm(q, out) : q;
}

// The point of drawn wood beside q, looked for from ring `k` on, and its normal.
function skinAt(rings, k, q) {
  let t = 0;
  for (let step = 0, i = 0; i < 8; i++) {
    const axis = sub(rings[k + 1].p, rings[k].p);
    t = dot(sub(q, rings[k].p), axis) / Math.max(1e-9, dot(axis, axis));
    const next = t < 0 ? -1 : t > 1 ? 1 : 0;
    if (!next || next === -step || !rings[k + next] || !rings[k + next + 1]) break;
    k += next; step = next;
  }
  t = Math.min(1, Math.max(0, t));
  const a = rings[k], b = rings[k + 1], n = a.points.length, v = sub(q, lerp3(a.p, b.p, t));
  const turn = Math.atan2(dot(v, a.binormal), dot(v, a.normal)) / (Math.PI * 2) * n, m = Math.floor(turn), f = turn - m;
  const i = (m % n + n) % n, j = (i + 1) % n;
  const mix = (key) => lerp3(lerp3(a[key][i], a[key][j], f), lerp3(b[key][i], b[key][j], f), t);
  return { point: mix('points'), normal: norm(mix('normals')) };
}

// The collar of a branch: each column of its tube leaves the parent along the
// parent's skin, `sweep` radii away, and curves up into the first round
// section, `first`. The angle above the branch is tight and dark, the wood
// below it swells.
function collarOf(first, radius, direction, foot, wood, count, sweep = 0.8, sunk = 0.02) {
  const { k, point, direction: grain, radius: R } = foot;
  const rise = dot(direction, grain), out = norm(sub(direction, scale(grain, rise)), perpendicular(grain, 0)), side = cross(grain, out);
  const lean = rise / Math.max(MIN_SINE, Math.sqrt(Math.max(0, 1 - rise * rise)));
  const centre = sub(first.p, point), middle = dot(centre, grain) - (dot(centre, out) - R) * lean;
  const on = (a, angle) => skinAt(wood, k, madd(madd(madd(point, grain, a), out, R * Math.cos(angle)), side, R * Math.sin(angle)));
  const columns = first.points.map((q) => {
    // where the straight branch would enter the parent, and which way that is from the middle
    const v = sub(q, point), y = Math.min(0.97, Math.max(-0.97, dot(v, side) / R)), angle = Math.asin(y);
    const a = dot(v, grain) - (dot(v, out) - R * Math.cos(angle)) * lean;
    const up = a - middle, over = angle * R, l = Math.max(1e-6, Math.hypot(up, over)), crotch = rise * up / l;
    const reach = radius * (sweep - 0.5 * crotch);
    const start = on(a + reach * up / l, Math.min(1.9, Math.max(-1.9, angle + reach * over / l / R)));
    return { q, crotch: Math.max(0, crotch), turn: on(a, angle).point, normal: start.normal, start: madd(start.point, start.normal, -0.003 - sunk * radius) };
  });
  const rings = Array.from({ length: count }, (_, i) => {
    const t = i / count, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t;
    const points = columns.map(({ start, turn, q }) => add(add(scale(start, a), scale(turn, b)), scale(q, c)));
    return {
      ...first, points, p: scale(points.reduce((sum, q) => add(sum, q)), 1 / points.length), arc: first.arc * (0.6 + 0.4 * t),
      outs: columns.map(({ normal }, m) => norm(lerp3(normal, first.outs[m], t), normal)), given: !i, built: true,
      shades: columns.map(({ crotch }) => 1 - crotch * (i ? 0.5 : 0.25)), color: lerp3(wood[k].color, first.color, t),
    };
  });
  // the grain runs on along the curves instead of stretching over them
  for (let i = count - 1; i >= 0; i--) {
    const next = rings[i + 1] ?? first;
    rings[i].grain = rings[i].points.map((q, m) => (next.grain?.[m] ?? next.distance) - len(sub(next.points[m], q)));
  }
  return rings;
}

// Two rings to a band of quads. A shaped surface takes its normals from the
// rings and columns beside each point, a plain tube from its axis.
function ringMesh(builder, rings, { sides, wraps, perWrap, along, vOffset, shaped, lod }) {
  const base = builder.count;
  const segments = lod.bark ? 1 : wraps, perSegment = lod.bark ? sides : perWrap;
  const rowVerts = segments * (perSegment + 1);
  rings.forEach((ring, k) => {
    const below = rings[Math.max(0, k - 1)], above = rings[Math.min(rings.length - 1, k + 1)];
    const normals = ring.normals = [];
    for (let seg = 0; seg < segments; seg++) {
      for (let j = 0; j <= perSegment; j++) {
        const m = (seg * perSegment + j) % sides;
        let n = ring.outs[m];
        if ((shaped || ring.built) && !ring.given) {
          const next = (m + 1) % sides, prev = (m + sides - 1) % sides;
          const surface = cross(sub(ring.points[next], ring.points[prev]), sub(above.points[m], below.points[m]));
          n = norm(dot(surface, n) < 0 ? scale(surface, -1) : surface, n);
        }
        const u = lod.bark ? -(1 + (ring.round ? ring.round[seg * perSegment + j] : (seg * perSegment + j) / sides) * wraps)
          : lod.barkRect.u0 + (j / perSegment) * (lod.barkRect.u1 - lod.barkRect.u0);
        normals[m] = n;
        const shade = ring.shades[m], c = ring.tints ? ring.color.map((v, i) => v * ring.tints[m][i]) : ring.color;
        builder.vertex(ring.points[m], n, u, vOffset + (ring.grain?.[m] ?? ring.distance) / along, [c[0] * shade, c[1] * shade, c[2] * shade]);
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

// Scars on the bole: the healed collars of branches it shed long ago.
function scarsOf(plant, habit, seed) {
  if (habit.trunk.roots?.sharp || habit.trunk.radius < 0.08 || !(habit.crown || habit.shoots.length)) return [];
  const hash = (k) => { const x = Math.sin((seed % 7919) * 4.1414 + k * 37.719) * 24634.6345; return x - Math.floor(x); };
  const count = 3 + Math.floor(hash(1) * 5), from = Math.max(1.1, 0.42 * (habit.trunk.roots?.height ?? 0));   // (clear of its buttresses)
  return Array.from({ length: count }, (_, k) => ({
    y: from + 5.6 * (k + hash(k * 4 + 2)) / count, at: hash(k * 4 + 3) * Math.PI * 2,
    size: Math.min(0.14, habit.trunk.radius * (0.16 + 0.2 * hash(k * 4 + 4))),
  }));
}

// Surface roots: each leaves the bole on one of its flutes, as broad as that
// is, and runs out half buried until the soil closes over it where it is a few
// centimetres thick. The tree stands with its first
// quarter metre in the soil. On a slope the ground falls away under a root, up
// to FALL metres a metre: its underside is that deep as far as its back shows,
// and its end dives there, to a point.
const SOIL = 0.25, FALL = 0.36;
function meshRoots(builder, roots, trunk, habit, lod, zone, wood) {
  const r = habit.trunk.radius, foot = axisAt(wood, 0.45 + SOIL);
  const sides = r < 0.3 ? 7 : 9, count = r < 0.3 ? 7 : 8;
  // a slender stem hardly lifts the ground round it
  const lift = 0.2 + 0.8 * smoothstep(0.12, 0.45, r);
  for (const root of roots) {
    const show = habit.trunk.roots?.reach ?? 1, s0 = r * 0.5, reach = (Math.min(2.9, r * (2.1 + 4.6 * root.strength)) - s0) * show;
    const width = r * (0.17 + 0.19 * root.strength) * (0.4 + 0.6 * show);
    let heading = root.at + swing(root, spreadAt(SOIL, zone));
    const away = () => [-Math.sin(heading), 0, -Math.cos(heading)]; // as the rings of the trunk turn
    const skin = dot(sub(skinAt(wood, foot.k, madd(foot.point, away(), r)).point, foot.point), away());
    // it is wood of its own from where it stands clear of the flute it leaves by
    const first = (skin + width * 0.5 - s0) / reach;
    const along = (i) => first + (1 - first) * i / (count - 1);
    const at = (t) => {
      // as broad as the flute at first, and soon a root
      const thin = width * (1 - 0.95 * Math.pow(t, 0.8)), w = thin + width * 0.9 * Math.exp(-reach * (t - first) / (r * 0.45));
      const fall = FALL * (s0 + reach * t);
      const crest = zone * 0.36 * root.strength * Math.exp(-reach * t / (r * 0.8)) + thin * lift * (0.45 + 0.6 * root.strength) * (1 - smoothstep(0.3, 0.94, t))
        + 0.05 * Math.min(1, r * 3) * Math.sin(root.phase + t * 9) * 4 * t * (1 - t) - (0.1 + fall) * smoothstep(0.58, 1, t);
      return { w, tall: w * 0.95, fall: fall * (1 - smoothstep(0.6, 1, t)), y: SOIL + crest - w * 0.95 };
    };
    let p = madd(foot.point, away(), s0 + reach * first);
    const path = [];
    for (let i = 0; i < count; i++) {
      const t = along(i);
      if (i) {
        heading += 0.26 * Math.sin(root.phase + i * 0.9) * Math.sqrt(t);
        p = madd(p, away(), reach * (1 - first) / (count - 1));
      }
      path.push([p[0], at(t).y, p[2]]);
    }
    let distance = 0;
    const rings = path.map((point, i) => {
      const tangent = norm(sub(path[Math.min(count - 1, i + 1)], path[Math.max(0, i - 1)]));
      const side = norm(cross(tangent, UP)), up = cross(side, tangent), { w, tall, fall } = at(along(i));
      if (i) distance += len(sub(point, path[i - 1]));
      const points = [], outs = [], shades = [];
      for (let m = 0; m < sides; m++) {
        const a = m / sides * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a);
        const bump = 1 + 0.2 * vnoise3(c * 1.4 + root.phase * 3, distance * 2.6, sn * 1.4, 317);
        const q = madd(madd(point, side, sn * w * bump), up, c * tall * bump);
        if (c < 0) q[1] += c * fall;
        points.push(q);
        outs.push(norm(add(scale(side, sn), scale(up, c))));
        shades.push(0.8 + 0.2 * Math.max(0, c));
      }
      return { p: point, arc: distance, points, outs, shades, distance, color: lod.color([point[0], Math.max(0.3, point[1] + w), point[2]], trunk) };
    });
    rings.unshift(...collarOf(rings[0], at(first).w, norm(sub(path[1], path[0])), { ...foot, radius: skin }, wood, 3, 1.6, 0.12));
    ringMesh(builder, rings, { sides, wraps: 1, perWrap: sides, along: lod.bark.length * 0.5, vOffset: root.phase, shaped: true, lod });
  }
}

// The sprig cards of a plant grown in orders of shoots: one or more laid
// along every leafy twig, the last reaching past its tip. Each card is a
// folded quad: its midline follows the twig, its two wings rise by the fold
// so it never goes edge-on, and it faces the sky, or as far out of the crown
// as `leaves.out` says. Returns card records (for LOD selection, shading and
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
      const out = [a.point[0] - plant.crownCenter[0], 0, a.point[2] - plant.crownCenter[2]];
      const light = add(UP, scale(norm(out, [0, 0, 0]), L.out ?? 0));
      const upish = norm(sub(light, scale(axis, dot(light, axis))), perpendicular(axis, 0));
      const face = rotate(upish, axis, roll);
      let pick = rng() * total, variant = 0;
      while (variant < weights.length - 1 && pick >= weights[variant]) { pick -= weights[variant]; variant++; }
      // a sprig starts a little back from where it is set, so its stalk meets the wood
      const base = madd(a.point, axis, -length * 0.04);
      cards.push({
        base, axis, face, length, width: length * L.width, fold: L.fold, variant, flip: rng() < 0.5, cell: Math.floor(rng() * 4),
        centre: madd(base, axis, length * 0.5), limb: stem.limb, stem: index,
      });
    }
  }
  return cards;
}

// Whole boughs laid flat along the inner part of a conifer's branches, where
// the sprigs of its shoots leave the trunk in view: `limbs.boughs` to each.
export function layoutBoughs(limbs, habit, rng) {
  const L = habit.leaves, total = L.variants.reduce((a, b) => a + b, 0), cards = [];
  const signed = () => rng() * 2 - 1;
  for (const limb of limbs) {
    const n = Math.floor(habit.limbs.boughs + rng());
    for (let k = 0; k < n; k++) {
      const at = limb.at(0.06 + 0.7 * (k + rng()) / n);
      const length = Math.min(L.size * 2, limb.length * 0.9) * (0.85 + 0.3 * rng());
      const axis = norm(rotate(at.direction, UP, signed() * 0.7));
      const face = rotate(norm(sub(UP, scale(axis, axis[1])), UP), axis, signed() * 0.4);
      let pick = rng() * total, variant = 0;
      while (variant < L.variants.length - 1 && pick >= L.variants[variant]) { pick -= L.variants[variant]; variant++; }
      cards.push({
        base: at.point, axis, face, length, width: length * L.width, fold: L.fold, variant, flip: rng() < 0.5, cell: Math.floor(rng() * 4),
        centre: madd(at.point, axis, length * 0.5), limb: limb.limb, stem: 0, bough: true,
      });
    }
  }
  return cards;
}

// Mesh cards (all, or the given subset enlarged by `grow` about their centres).
// opts: { cells: [{ rect, wings }], boughs (the cells of cards that are whole
//   boughs), folded, grow, normals, upright, color(card, k, along, across) }
// Every card has `shade` = { centre, crown }: the middle of its own cloud of
// leaves and of the whole crown. Normals lean away from both, so a cloud is
// lit as one rounded mass. `upright` turns flat cards from facing the sky
// towards facing out of the crown, so the few big cards of a distant level are
// not seen edge-on from the side. Those of a crown made of clumps (`lay`) are
// laid along the outside of their clump instead, which from above is its top:
// stood up like the others they were a comb of slivers there, with holes in it. (One
// with a `roof`, the way out of a crown that is all one surface, goes by that.)
/** The way out of a card's bough, and a little out of the crown, from a place on it. */
export function cardOutward(card, at = card.centre, otherwise = card.face) {
  const own = norm(sub(at, card.shade.centre), otherwise), whole = norm(sub(at, card.shade.crown), otherwise);
  return norm(add(scale(own, 0.66), scale(whole, 0.34)), otherwise);
}

export function meshCards(builder, cards, opts, subset = null) {
  const stood = new Set();
  const list = subset || cards.map((_, i) => i);
  for (const ci of list) {
    const card = cards[ci];
    if (card.cane && !opts.folded && !stood.has(card.cane)) { stood.add(card.cane); meshCane(builder, card.cane, opts); }
    if (card.blade) { meshBlade(builder, card, ci, opts); continue; }
    const cells = card.bough ? opts.boughs : opts.cells, { rect, wings } = cells[card.cell % cells.length];
    const grow = opts.grow || 1;
    const length = card.length * grow, half = card.width * 0.5 * grow;
    let { axis, face } = card;
    if (opts.upright && card.lay) {
      const out = card.roof ?? cardOutward(card);
      axis = norm(sub(axis, scale(out, dot(axis, out) * Math.min(1, 2.4 * opts.upright))), axis);
      face = add(scale(face, 1 - opts.upright), scale(out, 2.4 * opts.upright));
      face = norm(sub(face, scale(axis, dot(face, axis))), card.face);
    }
    const base = madd(card.centre, axis, -length * 0.5);
    if (opts.upright && !card.lay) {
      const out = sub(card.centre, card.shade.crown);
      out[1] = 0;
      const across = sub(out, scale(card.axis, dot(out, card.axis)));
      if (len(across) > 1e-4) {
        const o = norm(across);
        face = norm(add(scale(face, 1 - opts.upright), scale(dot(o, face) < 0 ? scale(o, -1) : o, opts.upright)), face);
      }
    }
    const side = norm(cross(axis, face));
    // Leaves turn their faces up wherever they hang; `lift` lights a card as they are lit.
    const massed = (n, at) => norm(add(add(scale(n, 1 - opts.normals), scale(cardOutward(card, at, n), opts.normals)), [0, 0.12, 0]));
    const lit = opts.lift ? (n, at) => norm(add(massed(n, at), [0, opts.lift, 0])) : massed;
    const u0 = rect.u0, u1 = rect.u1, v0 = rect.v0 + (card.mark ?? 0), v1 = rect.v1 + (card.mark ?? 0);
    const uOf = (x) => u0 + (card.flip ? 1 - x : x) * (u1 - u0);
    const first = builder.count;
    // Keep the stalk and tip attached to the original axis. Turn the
    // margins as the sprig opens along the twig. The two triangles of
    // each wing now have different planes, without adding any vertices.
    const left = wings[card.flip ? 1 : 0], right = wings[card.flip ? 0 : 1];
    const twist = (card.flip ? -1 : 1) * (0.13 + card.variant * 0.055);
    const wing = (fit, sign, tip) => {
      const t = tip ? fit.end : fit.start;
      const u = 0.5 + 0.5 * sign * fit.width;
      const angle = card.fold * (tip ? 0.47 : 1.17) + sign * twist * (tip ? 1 : -0.5);
      const s = Math.sin(angle), c = Math.cos(angle);
      const p = madd(madd(madd(base, axis, length * t), side, sign * c * half * fit.width),
        face, s * half * fit.width);
      const n = madd(scale(face, c), side, -sign * s);
      builder.vertex(p, lit(n, p), uOf(u), v0 + t * (v1 - v0), opts.color(card, ci, t, u));
    };
    for (const r of [0, 1]) {
      const along = madd(base, axis, length * r);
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
