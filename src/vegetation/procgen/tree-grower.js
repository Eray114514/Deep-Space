// Grows a plant from a species description (./species.js) and meshes it.
//
// The growth model is ported from Solstice (https://github.com/SamG-Coder/solstice,
// crates/solstice-procgen/src/foliage/tree.rs), MIT License, Copyright (c) Sam G:
// a trunk carries levels of shoots that spiral round their parent at the golden
// angle (or grow in whorls), each stem marched forward in steps that wander,
// turn to the light and sag under their weight; the crown envelope sets how
// long the trunk's branches are at each height; hanging shoots stop where they
// would reach the ground; tubes swell and hollow along thick stems and spread
// into buttresses at the root; bark wraps a whole number of times.
//
// Changed for this engine: the last level of shoots is not meshed as wood but
// carries folded sprig cards (alpha-cut atlas cells), and every stem can be
// meshed at several levels of detail from the same skeleton.

import { fbm3, smoothstep } from './noise.js';

const GOLDEN_ANGLE = 2.399963;
const HANG_FLOOR = 0.12;

// ---- small vector helpers on [x, y, z] arrays ----
const v3 = (x = 0, y = 0, z = 0) => [x, y, z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
function norm(a, fallback = [0, 1, 0]) {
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
  const reference = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  return rotate(norm(cross(axis, reference)), axis, angle);
}

class Stem {
  constructor(points, radii, length, depth) {
    this.points = points; this.radii = radii; this.length = length; this.depth = depth;
  }
  // point, direction and radius at t of the way along
  at(t) {
    const segs = this.points.length - 1;
    const x = Math.min(Math.max(0, Math.min(1, t)) * segs, segs - 1e-4);
    const i = Math.floor(x), f = x - i;
    const a = this.points[i], b = this.points[i + 1];
    return {
      point: [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f],
      direction: norm(sub(b, a)),
      radius: this.radii[i] + (this.radii[i + 1] - this.radii[i]) * f,
    };
  }
}

function ringSpacing(radius, length) {
  const finest = radius < 0.008 ? 0.2 : 0.12;
  return Math.min(Math.min(0.6, Math.max(finest, radius * 6)), length / 2);
}

function growStem(rng, start, direction, length, radius, tipRadius, level, depth) {
  const signed = () => rng() * 2 - 1;
  let step = level.reach > 0 ? Math.min(0.3, length / 2) : ringSpacing(radius, length);
  // the trunk gets finer rings so its root buttresses and swellings are smooth
  if (depth === 0) step = Math.min(step, 0.3);
  const segments = Math.max(2, Math.ceil(length / step));
  step = length / segments;
  const points = [start.slice()], radii = [radius];
  let dir = norm(direction), point = start.slice(), grown = 0;
  for (let i = 1; i <= segments; i++) {
    const t = i / segments;
    const wander = [signed() * level.gnarl, signed() * 0.5 * level.gnarl, signed() * level.gnarl];
    dir = norm([
      dir[0] + wander[0] * step,
      dir[1] + (wander[1] + level.upturn - level.droop * t * 2) * step,
      dir[2] + wander[2] * step,
    ]);
    point = madd(point, dir, step);
    if (level.reach > 0 && point[1] < HANG_FLOOR && i > 2) break;
    grown += step;
    points.push(point);
    radii.push(radius + (tipRadius - radius) * Math.pow(t, 0.8));
  }
  radii[radii.length - 1] = Math.min(radii[radii.length - 1], Math.max(tipRadius, 0.0015));
  return new Stem(points, radii, grown, depth);
}

function shootPositions(level, count, rng) {
  const span = level.span[1] - level.span[0];
  const out = [];
  const range = (a, b) => a + (b - a) * rng();
  if (level.whorl > 0) {
    const perRing = level.whorl;
    const rings = Math.max(1, Math.ceil(count / perRing));
    for (let ring = 0; ring < rings; ring++) {
      const t = level.span[0] + span * (ring + range(0.35, 0.65)) / rings;
      const start = range(0, Math.PI * 2);
      for (let k = 0; k < perRing; k++) {
        const spin = start + (k + (rng() * 2 - 1) * 0.15) / perRing * Math.PI * 2;
        out.push([t + (rng() * 2 - 1) * 0.004, spin]);
      }
    }
  } else {
    let spin = range(0, Math.PI * 2);
    for (let k = 0; k < count; k++) {
      spin += GOLDEN_ANGLE;
      out.push([level.span[0] + span * (k + range(0.2, 0.8)) / count, spin]);
    }
  }
  return out;
}

// Grow the skeleton. `sink` starts the trunk below ground so it stays seated on slopes.
export function growPlant(species, rng, { sink = 0.45, envelope } = {}) {
  const range = (a, b) => a + (b - a) * rng();
  const trunkLevel = { upturn: 0.02, gnarl: species.trunkGnarl, droop: 0, reach: 0 };
  const lean = [(rng() * 2 - 1) * 0.05, 0, (rng() * 2 - 1) * 0.05];
  const trunk = growStem(rng, [0, -sink, 0], add([0, 1, 0], lean), species.height + sink,
    species.trunkRadius, species.trunkRadius * 0.25, trunkLevel, 0);
  const stems = [trunk];
  let generation = [0], previous = [];
  species.levels.forEach((level, depth) => {
    const next = [];
    for (const parentIndex of generation) {
      const parent = stems[parentIndex];
      const span = level.span[1] - level.span[0];
      const count = Math.max(1, Math.round(parent.length * span * level.perMetre));
      const positions = shootPositions(level, count, rng);
      // A branch does not end in a bare point: its tip carries on as a shoot
      // of the next level, nearly straight ahead.
      if (depth > 0 && level.span[1] >= 0.95 && level.whorl === 0) positions.push([0.985, range(0, Math.PI * 2)]);
      const last = positions.length - 1;
      positions.forEach(([t, spin], index) => {
        const terminal = depth > 0 && index === last && t > 0.98;
        const { point, direction: along, radius: parentRadius } = parent.at(t);
        const side = perpendicular(along, spin);
        const alongSpan = Math.min(1, Math.max(0, (t - level.span[0]) / Math.max(1e-6, span)));
        let angle = terminal ? range(4, 16)
          : level.angle[0] + (level.angle[1] - level.angle[0]) * alongSpan + (rng() * 2 - 1) * 10;
        angle *= Math.PI / 180;
        const direction = add(scale(along, Math.cos(angle)), scale(side, Math.sin(angle)));
        let length = parent.length * level.length * range(0.75, 1.2);
        if (depth === 0) length *= (envelope || ((x) => 1))(alongSpan);
        else length *= 1 - level.taper * alongSpan;
        if (level.reach > 0) {
          const drop = point[1] - level.reach * range(0.55, 1.6);
          length = Math.min(length, Math.max(drop, 0.25));
        }
        if (length < 0.03) return;
        const radius = Math.max(parentRadius * level.radius, 0.003);
        next.push(stems.length);
        stems.push(growStem(rng, point, direction, length, radius, Math.max(radius * 0.2, 0.0015), level, depth + 1));
      });
    }
    previous = generation;
    generation = next;
  });
  // the middle of where the leaves are
  let cx = 0, cy = 0, cz = 0, n = 0;
  for (const i of generation) for (const p of stems[i].points) { cx += p[0]; cy += p[1]; cz += p[2]; n++; }
  const crownCenter = n ? [cx / n, cy / n, cz / n] : [0, species.height * 0.6, 0];
  // stems that carry cards: the sprigs, and with on=2 their parent shoots as well
  const carriers = generation.slice();
  if ((species.leaves.on || 1) > 1 && species.levels.length > 1) carriers.push(...previous);
  return { stems, sprigs: generation, carriers, crownCenter };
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

// Tubes for every woody stem at least `minRadius` thick at its base.
// lod: { sides(r), step(r), minRadius, lumps, barkRect, tile, color(p, stem) }
export function meshWood(builder, plant, species, lod, seed) {
  const { stems, sprigs } = plant;
  const sprigSet = new Set(sprigs);
  stems.forEach((stem, index) => {
    if (sprigSet.has(index)) return;
    const r0 = stem.radii[0];
    if (index > 0 && r0 < lod.minRadius) return;
    // pick rings: every point whose distance from the last kept one reaches the step
    const keep = [0];
    let since = 0;
    for (let i = 1; i < stem.points.length; i++) {
      since += len(sub(stem.points[i], stem.points[i - 1]));
      const r = stem.radii[i];
      if (i === stem.points.length - 1 || since >= lod.step(r, index === 0)) { keep.push(i); since = 0; }
    }
    if (keep.length < 2) return;
    let sides = lod.sides(r0, index === 0);
    const around = 2 * Math.PI * r0;
    const wraps = Math.max(1, Math.min(sides, Math.round(around / lod.tileAround)));
    const perWrap = Math.max(1, Math.ceil(sides / wraps));
    sides = perWrap * wraps;
    const thick = lod.lumps ? smoothstep(0.06, 0.2, r0) : 0;
    const h = (index * 7919 + seed * 31) | 0;
    const bulge0 = (h % 1000) / 10, bulge1 = ((h >> 10) % 1000) / 10;
    const lobes = ((h >> 4) % 628) / 100;
    const vOffset = ((h >> 6) % 997) / 997;
    const flare = index === 0 ? species.flare : 0;
    const base = builder.count;
    let normal = perpendicular(norm(sub(stem.points[1], stem.points[0])), 0);
    let distance = 0;
    const rowVerts = sides + wraps;
    keep.forEach((pi, k) => {
      const p = stem.points[pi];
      const tangent = pi + 1 < stem.points.length
        ? norm(sub(stem.points[pi + 1], p)) : norm(sub(p, stem.points[pi - 1]));
      if (k > 0) distance += len(sub(p, stem.points[keep[k - 1]]));
      normal = norm(sub(normal, scale(tangent, dot(normal, tangent))), perpendicular(tangent, 0));
      const binormal = cross(tangent, normal);
      const tip = k === keep.length - 1;
      const fl = flare * Math.pow(1 - smoothstep(0, 1.2, p[1]), 2);
      const color = lod.color(p, stem);
      for (let w = 0; w < wraps; w++) {
        for (let j = 0; j <= perWrap; j++) {
          const theta = ((w * perWrap + j) / sides) * Math.PI * 2;
          const c = Math.cos(theta), s = Math.sin(theta);
          const buttress = 1 + fl * (0.6 + 0.4 * Math.cos(theta * 5 + lobes));
          let lump = 1;
          if (thick > 0) {
            lump = 1 + thick * (0.075 * fbm3(c * 1.3, distance * 0.9 + bulge0, s * 1.3, 3, 97)
              + 0.03 * fbm3(c * 3.1, distance * 2.6 + bulge1, s * 3.1, 2, 98));
          }
          const outward = add(scale(normal, c), scale(binormal, s));
          const radius = tip ? 0 : stem.radii[pi] * buttress * lump;
          // buttresses lean the surface outward: tilt the normal up the flare
          const n = fl > 0.02 ? norm(madd(outward, [0, 1, 0], fl * 0.35)) : outward;
          builder.vertex(madd(p, outward, radius), n,
            lod.barkRect.u0 + (j / perWrap) * (lod.barkRect.u1 - lod.barkRect.u0),
            vOffset + distance / lod.tileAlong, color);
        }
      }
    });
    for (let k = 0; k < keep.length - 1; k++) {
      for (let w = 0; w < wraps; w++) {
        for (let j = 0; j < perWrap; j++) {
          const a = base + k * rowVerts + w * (perWrap + 1) + j;
          const b = a + 1, c = a + rowVerts + 1, d = a + rowVerts;
          builder.idx.push(a, c, b, a, d, c);
        }
      }
    }
  });
}

// The sprig cards: for every last-level shoot, one or more cards laid along
// it from `1 - cover` of the way to its tip. Each card is a folded quad: its
// midline follows the shoot, its two wings rise by the fold so it never goes
// edge-on, and it faces the sky give or take a roll. Returns card records
// (for LOD selection and impostors) without meshing them.
export function layoutCards(plant, species, rng) {
  const { stems, crownCenter } = plant;
  const carriers = plant.carriers || plant.sprigs;
  const L = species.leaves;
  const cards = [];
  const weights = L.variants, total = weights.reduce((a, b) => a + b, 0);
  for (const index of carriers) {
    const stem = stems[index];
    const t0 = Math.max(0, 1 - L.cover);
    const cover = stem.length * (1 - t0);
    const size = L.size;
    const n = Math.max(1, Math.round(cover / (size * 0.82)));
    for (let k = 0; k < n; k++) {
      const ta = t0 + (1 - t0) * (k / n);
      const tb = t0 + (1 - t0) * ((k + 1) / n);
      const a = stem.at(ta), b = stem.at(tb);
      let axis = norm(sub(b.point, a.point), a.direction);
      // lean > 1 lays the card down the shoot more steeply (willow, fronds)
      const length = size * (0.85 + rng() * 0.3);
      const roll = (rng() * 2 - 1) * 0.6;
      const upish = norm(sub([0, 1, 0], scale(axis, axis[1])), perpendicular(axis, 0));
      const face = rotate(upish, axis, roll);
      let pick = rng() * total, variant = 0;
      while (variant < weights.length - 1 && pick >= weights[variant]) { pick -= weights[variant]; variant++; }
      cards.push({
        base: a.point, axis, face, length, width: length * L.width, fold: L.fold,
        variant, flip: rng() < 0.5, centre: madd(a.point, axis, length * 0.5), crownCenter,
      });
    }
  }
  return cards;
}

// Mesh cards (all, or the given subset enlarged by `grow` about their centres).
// opts: { rect, folded, grow, normals, upright, color(card, k, along, across) }
// `upright` turns flat cards from facing the sky towards facing out of the crown,
// so the few big cards of a distant level are not seen edge-on from the side.
export function meshCards(builder, cards, opts, subset = null) {
  const list = subset || cards.map((_, i) => i);
  for (const ci of list) {
    const card = cards[ci];
    const grow = opts.grow || 1;
    const length = card.length * grow, half = card.width * 0.5 * grow;
    const base = madd(card.centre, card.axis, -length * 0.5);
    let face = card.face;
    if (opts.upright) {
      const out = sub(card.centre, card.crownCenter);
      out[1] = 0;
      const across = sub(out, scale(card.axis, dot(out, card.axis)));
      if (len(across) > 1e-4) {
        const o = norm(across);
        face = norm(add(scale(face, 1 - opts.upright), scale(dot(o, face) < 0 ? scale(o, -1) : o, opts.upright)), face);
      }
    }
    const side = norm(cross(card.axis, face));
    const lift = Math.sin(card.fold * 0.9) * half;   // wings rise towards the face
    const inward = Math.cos(card.fold * 0.9) * half;
    const lit = (n, at) => {
      const out = norm(sub(at, card.crownCenter), n);
      return norm(add(add(scale(n, 1 - opts.normals), scale(out, opts.normals)), [0, 0.15, 0]));
    };
    const u0 = opts.rect.u0, u1 = opts.rect.u1, v0 = opts.rect.v0, v1 = opts.rect.v1;
    const uOf = (x) => u0 + (card.flip ? 1 - x : x) * (u1 - u0);
    const first = builder.count;
    const rows = [0, 1];
    for (const r of rows) {
      const along = madd(base, card.axis, length * r);
      const vv = v0 + r * (v1 - v0);
      if (opts.folded) {
        const wingL = madd(madd(along, side, -inward), face, lift);
        const wingR = madd(madd(along, side, inward), face, lift);
        const nL = lit(norm(madd(face, side, 0.45)), wingL);
        const nC = lit(face, along);
        const nR = lit(norm(madd(face, side, -0.45)), wingR);
        builder.vertex(wingL, nL, uOf(0), vv, opts.color(card, ci, r, 0));
        builder.vertex(along, nC, uOf(0.5), vv, opts.color(card, ci, r, 0.5));
        builder.vertex(wingR, nR, uOf(1), vv, opts.color(card, ci, r, 1));
      } else {
        const l = madd(along, side, -half), rr = madd(along, side, half);
        builder.vertex(l, lit(face, l), uOf(0), vv, opts.color(card, ci, r, 0));
        builder.vertex(rr, lit(face, rr), uOf(1), vv, opts.color(card, ci, r, 1));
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
