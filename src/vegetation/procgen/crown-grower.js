// Broad crowns: limbs that reach for rounded masses of leaves.
//
// A grown crown is not a cone of side shoots. Its leaves sit in clumps where
// there was light, with holes between them, and its limbs are whatever wood
// got there. So the clumps are set out first, spread over the shell of the
// crown profile with a few inside it, and the limbs then grow towards them
// (space colonisation, after Runions, Lane and Prusinkiewicz 2007): every
// clump pulls the piece of wood that can reach it with the least detour and
// the most acute fork. Each clump ends in several branchlets, one of them the
// limb's own tip, and each branchlet in a tuft of sprigs that fans out of it.
// Whole boughs fill the shade behind them: a few to a clump, and more along
// the outer part of the limbs, so a crown is not hollow.
//
// The habit (./species.js) says how: `crown.clumps` and `size` (their number
// and radius in metres), `inner` (share set inside the shell), `flat` (how
// much lower than wide a clump is), `tufts` (branchlets to a clump), `crook`
// (how far the wood wanders), `rise` (its pull to the light), `hang` (how far
// the sprigs hang), `fill` (boughs to a clump), `along` (metres of limb to
// each bough on it), `top` (metres the topmost clump is raised) and `weep`
// ({ reach, max }: its sprigs hang in withes, chains of them up to `max` metres
// long let down from the branchlets to about `reach` above the ground).
import { fbm3, smoothstep, vnoise3 } from './noise.js';
import { crownProfile } from './species.js';
import { GOLDEN_ANGLE, UP, add, across, len, lerp3, madd, norm, perpendicular, rotate, scale, sub } from './vec3.js';
import { Stem, pipeRadii, taperBole } from './stem.js';

// Leader or bole: it sways in long curves, and gives way a little on the far
// side of every limb it feeds.
function growTrunk(habit, rng, sink, top, sites) {
  const { lean, gnarl } = habit.trunk;
  const points = [[0, -sink, 0]];
  const step = Math.min(0.32, Math.max(0.1, top / 34));
  const count = Math.max(8, Math.ceil((top + sink) / step));
  const turn = rng() * Math.PI * 2, phase = rng() * 9, bias = 0.35 + rng() * 0.65;
  const sway = habit.trunk.sway ?? 0.05;
  let dir = [0, 1, 0], point = points[0], next = 0;
  for (let i = 1; i <= count; i++) {
    const y = point[1], free = smoothstep(0.1, 1.6, y);
    const a = turn + 1.5 * Math.sin(y * 0.21 + phase);
    const swing = sway * Math.cos(y * (0.32 + 0.12 * bias) + phase) + lean * bias * (1 - 1.6 * smoothstep(top * 0.35, top, y));
    const target = [Math.cos(a) * swing, 1, Math.sin(a) * swing];
    dir = norm([
      dir[0] + (target[0] - dir[0]) * 0.22 * free + (rng() - 0.5) * gnarl * free,
      dir[1] + 0.2,
      dir[2] + (target[2] - dir[2]) * 0.22 * free + (rng() - 0.5) * gnarl * free,
    ]);
    while (next < sites.length && sites[next].y <= y) {
      const s = sites[next++];
      dir = norm([dir[0] - Math.cos(s.spin) * s.pull, dir[1], dir[2] - Math.sin(s.spin) * s.pull]);
    }
    point = madd(point, dir, (top + sink) / count);
    points.push(point);
  }
  return points;
}

// Where the clumps sit. Blue noise over the shell of the profile, its radius
// broken into broad lobes so no two sides of a crown match.
function setClumps(habit, rng, axisAt, base, seed) {
  const C = habit.crown, R = habit.width / 2, H = habit.height;
  const clumps = [];
  const crownTop = H * 1.1 - C.size[0] * 0.2 + (C.top ?? 0);
  let spacing = 1, misses = 0;
  const wanted = Math.max(5, Math.round(C.clumps));
  for (let tries = 0; clumps.length < wanted && tries < wanted * 90; tries++) {
    const inside = clumps.length >= wanted * (1 - C.inner);
    // the first one is the top of the tree
    const x = !clumps.length ? 1 : inside ? 0.12 + 0.6 * rng() : 1 - Math.pow(rng(), 0.86);
    const radius = (C.size[0] + (C.size[1] - C.size[0]) * rng()) * (1.06 - 0.26 * x);
    const theta = rng() * Math.PI * 2;
    const lobe = 0.5 + 0.5 * fbm3(Math.cos(theta) * 1.25, x * 2.1 + seed % 97, Math.sin(theta) * 1.25, 2, seed % 9973);
    const wide = Math.max(0.12 * R, R * crownProfile(habit.profile, x) * (0.66 + 0.4 * lobe) - radius * 0.55);
    // the dome over the top is open to the middle, the sides are a shell
    const shell = !clumps.length ? 0.3 * rng() : inside ? 0.18 + 0.5 * rng() : 1 - (x > 0.8 ? 1 : 0.34) * Math.pow(rng(), x > 0.8 ? 1.4 : 1.8);
    // The hem hangs low on one side and stands open on another: level all round,
    // the stems under a wood look sawn off at one height.
    const hem = fbm3(Math.cos(theta) * 1.7 + 4.3, seed % 89, Math.sin(theta) * 1.7, 2, seed % 7919);
    const y = Math.max(base * 0.7, base + (crownTop - base) * (x + 0.75 * hem * (1 - x) * (1 - x))) - (1 - shell) * radius * 0.3;
    const axis = axisAt(y);
    const centre = [axis[0] + Math.cos(theta) * wide * shell, y, axis[2] + Math.sin(theta) * wide * shell];
    let clear = true;
    for (const c of clumps) {
      const d = Math.hypot(centre[0] - c.centre[0], (centre[1] - c.centre[1]) / C.flat, centre[2] - c.centre[2]);
      if (d < (radius + c.radius) * 0.62 * spacing) { clear = false; break; }
    }
    if (!clear) { if (++misses > 14) { spacing *= 0.93; misses = 0; } continue; }
    misses = 0;
    const out = norm([centre[0] - axis[0], 0, centre[2] - axis[2]], [1, 0, 0]);
    clumps.push({ centre, radius, out, x, shell, node: -1 });
  }
  return clumps;
}

export function growCrown(habit, rng, { sink = 0.45, seed = 0 } = {}) {
  const range = (a, b) => a + (b - a) * rng();
  const signed = () => rng() * 2 - 1;
  const C = habit.crown, L = habit.limbs, H = habit.height, R = habit.width / 2;
  const stems = [];
  const push = (points, order, parent, parentArc, limb) => {
    const stem = new Stem(points, order, parent, parentArc);
    stem.limb = limb;
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stems.length - 1;
  };

  // ---- trunk and where its limbs leave ----
  const forks = habit.trunkTop < 0.9;
  const top = H * Math.min(0.96, habit.trunkTop);
  const first = Math.max(0.4, habit.bole * H * range(0.86, 1.08));
  const count = Math.max(3, Math.round(range(L.count[0], L.count[1])));
  const sites = [];
  let spin = range(0, Math.PI * 2);
  for (let j = 0; j < count; j++) {
    spin += GOLDEN_ANGLE + signed() * 0.4;
    const k = count > 1 ? (j + (j ? signed() * 0.32 : 0)) / (count - 1) : 0;
    const y = first + (top - first) * (forks ? Math.pow(Math.max(0, k), 0.8) : k) * (forks ? 0.97 : 0.95);
    sites.push({ y, k: Math.min(1, Math.max(0, k)), spin, pull: (forks ? 0.2 : 0.07) * range(0.6, 1.3) });
  }
  sites.sort((a, b) => a.y - b.y);
  const trunkPath = growTrunk(habit, rng, sink, top, sites);
  push(trunkPath, 0, -1, 0, -1);
  const trunk = stems[0];
  const axisAt = (y) => trunk.at((Math.min(y, top) + sink) / (top + sink)).point;

  // ---- the leaves they reach for ----
  const base = first + (H - first) * (C.lift ?? 0.06);
  const clumps = setClumps(habit, rng, axisAt, base, seed);

  // ---- limbs: nodes that grow toward the clumps ----
  const step = Math.min(0.42, Math.max(0.14, R / 20));
  const P = [], D = [], up = [], kids = [], roots = [];
  const node = (p, d, parent) => { P.push(p); D.push(d); up.push(parent); kids.push([]); if (parent >= 0) kids[parent].push(P.length - 1); return P.length - 1; };
  const start = (arc, direction, reach) => {
    const at = trunk.at(arc / trunk.length);
    let p = at.point, d = direction, parent = -1;
    const n = Math.max(2, Math.round(reach / step));
    for (let i = 0; i < n; i++) {
      d = norm([d[0], d[1] + (L.upturn || 0) * step * 0.6, d[2]]);
      p = madd(p, d, step);
      const id = node(p, d, parent);
      if (parent < 0) roots.push({ id, arc });
      parent = id;
    }
  };
  for (const s of sites) {
    // from a point of the trunk's own line, where its thickness counts this limb
    const arc = trunk.arc.findLast((a) => a <= s.y + sink), at = trunk.at(arc / trunk.length);
    const side = across([Math.cos(s.spin), 0, Math.sin(s.spin)], at.direction);
    const angle = (L.angle[0] + (L.angle[1] - L.angle[0]) * s.k + signed() * 8) * Math.PI / 180;
    start(arc, add(scale(at.direction, Math.cos(angle)), scale(side, Math.sin(angle))), step * 2 + at.radius + R * 0.06);
  }
  // the top of the bole parts into leaders of unequal weight; a tree that keeps its leader just goes on
  const heads = forks ? 2 + (rng() < 0.4 ? 1 : 0) : 1;
  const headSpin = range(0, Math.PI * 2);
  for (let h = 0; h < heads; h++) {
    const at = trunk.at(1), angle = (heads > 1 ? range(16, 34) : 2) * Math.PI / 180;
    const side = perpendicular(at.direction, headSpin + h * Math.PI * 2 / heads + signed() * 0.3);
    start(trunk.length, add(scale(at.direction, Math.cos(angle)), scale(side, Math.sin(angle))), step * 2);
  }

  const crook = C.crook ?? 0.25, rise = C.rise ?? 0.12, acute = C.acute ?? 0.8;
  const cost = (n, target) => {
    const p = P[n], d = D[n];
    const x = target[0] - p[0], y = target[1] - p[1], z = target[2] - p[2], l = Math.hypot(x, y, z);
    return l * (1 + acute * (1 - (x * d[0] + y * d[1] + z * d[2]) / Math.max(1e-6, l)));
  };
  const near = clumps.map(({ centre }) => {
    let best = Infinity, id = 0;
    for (let n = 0; n < P.length; n++) { const c = cost(n, centre); if (c < best) { best = c; id = n; } }
    return { id, cost: best };
  });
  let open = clumps.map((_, i) => i);
  for (let round = 0; open.length && round < 400; round++) {
    const pulls = new Map();
    const still = [];
    for (const i of open) {
      const c = clumps[i], n = near[i].id, v = sub(c.centre, P[n]), l = len(v);
      if (l < Math.max(step * 1.1, c.radius * 0.45)) { c.node = n; continue; }
      still.push(i);
      const pull = pulls.get(n) || { sum: [0, 0, 0], n: 0, close: null, far: Infinity };
      pull.sum = madd(pull.sum, v, 1 / l); pull.n++;
      if (l < pull.far) { pull.far = l; pull.close = scale(v, 1 / l); }
      pulls.set(n, pull);
    }
    open = still;
    const born = P.length;
    for (const [n, pull] of pulls) {
      // clumps on opposite sides cancel out: serve the closest of them
      const mean = scale(pull.sum, 1 / pull.n);
      const want = len(mean) < 0.45 || kids[n].length > 2 ? pull.close : norm(mean);
      const p = P[n], f = 0.55 / Math.max(0.6, R * 0.12), s = seed % 1013;
      const d = norm([
        want[0] + D[n][0] * 0.62 + crook * vnoise3(p[0] * f, p[1] * f, p[2] * f + s, 311),
        want[1] + D[n][1] * 0.62 + crook * 0.7 * vnoise3(p[0] * f + s, p[1] * f, p[2] * f, 312) + rise,
        want[2] + D[n][2] * 0.62 + crook * vnoise3(p[0] * f, p[1] * f + s, p[2] * f, 313),
      ]);
      node(madd(p, d, step), d, n);
    }
    for (const i of open) for (let n = born; n < P.length; n++) {
      const c = cost(n, clumps[i].centre);
      if (c < near[i].cost) near[i] = { id: n, cost: c };
    }
  }
  for (const [i, c] of clumps.entries()) if (c.node < 0) c.node = near[i].id;

  // ---- nodes into stems ----
  // how many clumps each node feeds; the heaviest child carries its stem on
  const feed = new Float64Array(P.length);
  for (const c of clumps) feed[c.node] += c.radius * c.radius;
  for (let n = P.length - 1; n >= 0; n--) if (up[n] >= 0) feed[up[n]] += feed[n];
  for (const list of kids) list.sort((a, b) => feed[b] - feed[a] || a - b);
  for (let pass = 0; pass < 4; pass++) {
    const smooth = P.map((p, n) => {
      const child = kids[n][0];
      return up[n] < 0 || child === undefined || !(feed[child] > 0) ? p : lerp3(p, scale(add(P[up[n]], P[child]), 0.5), 0.5);
    });
    for (let n = 0; n < P.length; n++) P[n] = smooth[n];
  }
  const home = new Int32Array(P.length).fill(-1), homeArc = new Float64Array(P.length);
  const tips = new Map(); // the last node of every limb, until a branchlet carries it on
  let limbs = 0;
  const queue = roots.filter((r) => feed[r.id] > 0)
    .map((r) => ({ id: r.id, order: 1, parent: 0, arc: r.arc, from: trunk.at(r.arc / trunk.length).point, limb: limbs++ }));
  for (const q of queue) {
    const points = [q.from], chain = [];
    for (let n = q.id; n !== undefined && feed[n] > 0; n = kids[n][0]) { points.push(P[n]); chain.push(n); }
    const stem = push(points, q.order, q.parent, q.arc, q.limb);
    if (chain.length) tips.set(chain[chain.length - 1], stem);
    chain.forEach((n, i) => {
      home[n] = stem; homeArc[n] = stems[stem].arc[i + 1];
      for (const side of kids[n].slice(1)) {
        if (feed[side] > 0) queue.push({ id: side, order: q.order + 1, parent: stem, arc: homeArc[n], from: P[n], limb: q.limb });
      }
    });
  }

  // ---- branchlets and their tufts of sprigs ----
  const tufts = [];
  const wantedTufts = Math.max(3, C.tufts ?? 6);
  clumps.forEach((c, index) => {
    const path = [];
    let back = 0;
    for (let n = c.node; n >= 0 && home[n] >= 0; n = up[n]) {
      path.push(n);
      back += step;
      if (back > c.radius * 1.5) break;
    }
    if (!path.length) return;
    const n = Math.max(3, Math.round(wantedTufts * range(0.8, 1.2)));
    const pole = norm([c.out[0] * 0.7 * c.shell + signed() * 0.25, 0.75, c.out[2] * 0.7 * c.shell + signed() * 0.25]);
    const sideways = perpendicular(pole, rng() * Math.PI * 2);
    const ends = Array.from({ length: n }, (_, j) => {
      const cosT = 1 - (j + 0.5) / n * 1.28, sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const d = add(scale(pole, cosT), scale(rotate(sideways, pole, j * GOLDEN_ANGLE + signed() * 0.4), sinT));
      const r = c.radius * range(0.56, 0.86);
      return [c.centre[0] + d[0] * r, c.centre[1] + d[1] * r * C.flat, c.centre[2] + d[2] * r];
    });
    // the limb goes on into the branchlet that turns it least
    let onward = -1;
    if (tips.has(path[0])) ends.forEach((tip, j) => { if (onward < 0 || cost(path[0], tip) < cost(path[0], ends[onward])) onward = j; });
    for (const [j, end] of ends.entries()) {
      let from = path[0], best = Infinity;
      if (j !== onward) for (const k of path) {
        const value = cost(k, end) + (len(sub(end, P[k])) < c.radius * 0.3 ? c.radius : 0);
        if (value < best) { best = value; from = k; }
      }
      const a = P[from], span = len(sub(end, a));
      const tip = C.weep ? madd(end, UP, -0.6 * span) : end;     // arches over under its withes
      const lead = norm(add(D[from], scale(norm(sub(end, a)), 0.9)));
      const bend = add(madd(a, lead, span * 0.5), [signed() * 0.12 * span * crook * 2, signed() * 0.1 * span * crook * 2, signed() * 0.12 * span * crook * 2]);
      const segments = Math.max(2, Math.min(4, Math.round(span / 0.45)));
      const points = [a];
      for (let s = 1; s <= segments; s++) {
        const t = s / segments;
        points.push(add(add(scale(a, (1 - t) * (1 - t)), scale(bend, 2 * t * (1 - t))), scale(tip, t * t)));
      }
      const parent = home[from];
      let stem = parent;
      if (j === onward) {
        stems[parent].ownFrom = stems[parent].points.length - 1;
        stems[parent].extend(points.slice(1));
        tips.delete(path[0]);
      } else stem = push(points, stems[parent].order + 1, parent, homeArc[from], index);
      tufts.push({ stem, clump: index, dir: norm(sub(points[segments], points[segments - 1])), tip, weight: c.radius * c.radius / n * (c.shell < 0.7 ? 0.7 : 1) });
    }
  });

  // ---- sprigs ----
  const leaves = habit.leaves, cards = [];
  const weight = tufts.reduce((s, t) => s + t.weight, 0);
  const total = leaves.variants.reduce((a, b) => a + b, 0);
  const tone = () => {
    let pick = rng() * total, variant = 0;
    while (variant < leaves.variants.length - 1 && pick >= leaves.variants[variant]) { pick -= leaves.variants[variant]; variant++; }
    return variant;
  };
  const hang = C.hang ?? 0;
  const withe = (t, spin, first) => {
    const stem = stems[t.stem], own = 1 - stem.arc[stem.ownFrom ?? 0] / stem.length;
    let at = stem.at(1 - (first ? 0 : 0.9 * own * rng())).point;
    const length = Math.min(C.weep.max * range(0.5, 1.05), at[1] - C.weep.reach * range(0.6, 2.4));
    const n = Math.max(1, Math.round(length / (leaves.size * 0.86)));
    let d = norm([t.dir[0] * 0.7 + Math.cos(spin) * 0.8, 0.5 * rng(), t.dir[2] * 0.7 + Math.sin(spin) * 0.8]);
    for (let k = 0; k < n; k++) {
      d = norm([d[0] * 0.5 + signed() * 0.07, d[1] - 0.72, d[2] * 0.5 + signed() * 0.07]);
      const size = leaves.size * range(0.9, 1.12), out = [at[0], 0.2, at[2]];
      cards.push({
        base: at, axis: d, face: rotate(across(out, d), d, signed() * leaves.roll), length: size, width: size * leaves.width, fold: leaves.fold,
        variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre: madd(at, d, size * 0.5), limb: t.clump, stem: t.stem,
      });
      at = madd(at, d, size * 0.88);
    }
    return n;
  };
  // twigs of one clump grew in the same light and flush together
  const flush = clumps.map(tone);
  let owed = 0;
  for (const t of tufts) {
    const variant = rng() < 0.6 ? flush[t.clump] : tone();
    owed += habit.cards * t.weight / weight;
    const n = Math.max(0, Math.round(owed));
    stems[t.stem].pipesOwn = Math.max(1, n);
    if (C.weep) {
      const spin = rng() * Math.PI * 2;
      for (let j = 0; owed > 0.5; j++) owed -= withe(t, spin + j * GOLDEN_ANGLE, !j);
      continue;
    }
    owed -= n;
    if (!n) continue;
    const c = clumps[t.clump], stem = stems[t.stem];
    const out = norm(sub(t.tip, madd(c.centre, UP, -c.radius * 0.35)), t.dir);
    const pole = norm([t.dir[0] * 0.5 + out[0] * 0.7, t.dir[1] * 0.5 + out[1] * 0.7 + 0.25 - hang, t.dir[2] * 0.5 + out[2] * 0.7]);
    const sideways = perpendicular(pole, rng() * Math.PI * 2);
    for (let j = 0; j < n; j++) {
      const cosT = 1 - (j + 0.35) / n * 1.22, sinT = Math.sqrt(Math.max(0, 1 - cosT * cosT));
      const ring = rotate(sideways, pole, j * GOLDEN_ANGLE + signed() * 0.35);
      let axis = add(scale(pole, cosT), scale(ring, sinT));
      axis = norm([axis[0], axis[1] - hang * 0.9, axis[2]]);
      const length = leaves.size * range(0.84, 1.16);
      // the older sprigs sit a little way back along the branchlet
      const at = stem.at(1 - Math.min(0.62, 0.35 * leaves.size / Math.max(0.2, stem.length)) * sinT * rng() * 1.6).point;
      const centre = madd(at, axis, length * 0.46);
      const open = norm(sub(centre, madd(c.centre, UP, -c.radius * 0.5)));
      // leaves turn to the light: up, and out of their own clump
      const face = across([open[0] * 0.75 + signed() * leaves.roll * 0.6, open[1] * 0.75 + 0.55 + signed() * leaves.roll * 0.5,
        open[2] * 0.75 + signed() * leaves.roll * 0.6], axis);
      cards.push({
        base: madd(centre, axis, -length * 0.5), axis, face, length, width: length * leaves.width, fold: leaves.fold,
        variant, cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb: t.clump, stem: t.stem,
      });
    }
  }

  // ---- boughs in the shade ----
  // a cloud of their own to each limb, so they are lit as part of it
  const bough = (from, axis, limb, stem) => {
    const length = leaves.size * 2 * range(0.82, 1.08);
    const centre = madd(from, axis, length * 0.44);
    const face = across([signed() * 0.7, 1, signed() * 0.7], axis);
    cards.push({
      base: madd(centre, axis, -length * 0.5), axis, face, length, width: length * leaves.width, fold: leaves.fold,
      variant: tone(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre, limb, stem, bough: true,
    });
  };
  for (const [index, c] of clumps.entries()) {
    const stem = home[c.node];
    if (stem < 0) continue;
    const n = Math.floor((C.fill ?? 1.5) * (c.radius / C.size[1]) * range(0.7, 1.3) + rng());
    for (let j = 0; j < n; j++) {
      const axis = norm([c.out[0] * 0.7 + signed(), 0.15 - hang * 0.8 + signed() * 0.5, c.out[2] * 0.7 + signed()]);
      bough(madd(c.centre, axis, -c.radius * range(0.1, 0.5)), axis, index, stem);
    }
  }
  stems.forEach((stem, index) => {
    if (stem.order < 1 || stem.limb < 0 || stem.length < 2.4 || !stem.children.length) return;
    const every = C.along ?? 0.9;
    for (let arc = stem.length * (stem.order > 1 ? 0.2 : 0.34) + every * rng(); arc < stem.length * 0.9; arc += every * range(0.7, 1.3)) {
      const at = stem.at(arc / stem.length), side = perpendicular(at.direction, rng() * Math.PI * 2);
      const axis = norm([side[0] + at.direction[0] * 0.8, side[1] * 0.7 + at.direction[1] * 0.4 - hang * 0.8, side[2] + at.direction[2] * 0.8]);
      bough(at.point, axis, clumps.length + stem.limb, index);
    }
  });

  pipeRadii(stems, habit);
  taperBole(trunk, habit, first);
  deadWood(stems, push, habit, rng, first, sink);
  return { stems, cards, limbs, clumps };
}

// Broken stubs where the shade killed a branch, and a few bare dead twigs
// under the crown. They feed nothing, so their thickness is set here.
function deadWood(stems, push, habit, rng, first, sink) {
  const signed = () => rng() * 2 - 1;
  const trunk = stems[0];
  const scars = habit.stage === 'young' ? 0 : habit.dead ?? 3;
  let spin = rng() * 7;
  const bare = (parent, arc, length, radius, snapped, lift) => {
    const stem = stems[parent], at = stem.at(arc / stem.length);
    spin += GOLDEN_ANGLE + signed() * 0.5;
    radius = Math.min(radius, at.radius);
    let d = norm(add(perpendicular(at.direction, spin), [0, lift, 0]));
    const n = snapped ? 2 : 7, points = [at.point], crook = snapped ? 0.32 : 0.52;
    let p = at.point;
    for (let i = 0; i < n; i++) {
      d = norm(add(d, [signed() * crook, signed() * crook + lift * 0.2, signed() * crook]));
      p = madd(p, d, length / n * (snapped ? 1 : 0.6 + 0.8 * rng()));
      points.push(p);
    }
    const index = push(points, stem.order + 1, parent, arc, -1);
    stems[index].radii = points.map((_, i) => radius * (snapped ? 1 - 0.28 * i / n : Math.max(0.12, 1 - i / n)));
    stems[index].snapped = snapped;
    return index;
  };
  for (let i = 0; i < scars; i++) {
    const y = 1.8 + (first * 1.05 - 1.8) * (i + rng()) / scars;
    if (y < 1.6 || y > first * 1.1) continue;
    const at = trunk.at((y + sink) / trunk.length), radius = at.radius * (0.13 + 0.13 * rng());
    bare(0, y + sink, at.radius + radius * (1.6 + 4 * rng()), radius, true, 0.35);
  }
  // dead twigs on the shaded inner part of the limbs
  const limbs = stems.map((s, i) => i).filter((i) => stems[i].order === 1 && stems[i].length > 2.4 && stems[i].limb >= 0);
  for (let i = 0; i < Math.min(limbs.length, scars * 2); i++) {
    const parent = limbs[Math.floor(rng() * limbs.length)], stem = stems[parent];
    const arc = stem.length * (0.14 + 0.3 * rng()), radius = Math.min(0.013, stem.at(arc / stem.length).radius * 0.3);
    const twig = bare(parent, arc, 0.6 + 0.9 * rng(), radius, false, -0.1);
    for (const f of [0.22, 0.45, 0.62, 0.8]) bare(twig, stems[twig].length * f, (0.2 + 0.4 * rng()) * (1.1 - f), radius * 0.75 * (1 - f), false, -0.1);
  }
}
