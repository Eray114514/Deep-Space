// Herbs of a rainforest's floor with leaves as long as a man: wild bananas, taros,
// gingers. There are few leaves to one and each is seen for itself, so it is built
// as the blade it is and not laid on a card: a rib that bends under its weight, the
// two halves rising from it and hanging over, and, where wind and falling twigs
// have torn it, flags between the tears that hang each a little differently.
//
// A leaf is still one record among the cards of a plant (./tree-mesh.js), so that
// all that is worked out from those, its light, its colour, what the distant level
// keeps, holds for it as well. `blade` in it is what meshBlade reads.
//
// `crown.blades` of a habit:
//   shape    its outline: strap, heart or lance
//   shoots   the least and the most, as far `apart` in metres as that, `splay` degrees
//            the outermost leans, `lesser` how tall the others are beside the first
//   tall     how tall a shoot is as a share of the height, the least and the most
//   leaves   to a shoot, the least and the most
//   ranks    true where they stand in two rows up a cane, not in a rosette at its top
//   stalk    metres from the shoot to the blade, the least and the most
//   stand    degrees off upright of the youngest and the oldest
//   nod      degrees the blade is turned down from the line of its stalk, likewise
//   arch     degrees it bends on its way to the tip, likewise
//   gutter   degrees its halves rise from the rib, `curl` how far they hang over again
//   torn     tears to a half, the least and the most
//   withered dead leaves that hang on the shoot, the least and the most
import { smoothstep } from './noise.js';
import { Stem } from './stem.js';
import { GOLDEN_ANGLE, UP, add, cross, dot, lerp3, madd, norm, rotate, scale, sub } from './vec3.js';

const DEG = Math.PI / 180, TURN = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;

// Half the width of a blade along it (1 at its broadest), and how far from the rib
// it begins: behind the stalk an arrowhead has two lobes and nothing between them.
// `near` and `far` are the rows it is drawn in, `across` the columns to a half; a
// small one is two triangles from afar, folded along its rib.
const none = () => 0;
const SHAPES = {
  strap: {
    wide: (t) => Math.min(1, t / 0.1) ** 0.6 * (1 - Math.max(0, (t - 0.68) / 0.32) ** 2.3) ** 0.6, inner: none, sweep: 0.2,
    near: [0, 0.05, 0.17, 0.36, 0.58, 0.78, 0.92, 0.98, 1], far: [0, 0.16, 0.7, 1], across: [0.07, 0.52, 1],
  },
  heart: {
    wide: (t) => (t < 0 ? 0.52 + 0.48 * Math.sqrt(Math.max(0, 1 - (t / 0.36) ** 2)) : (1 - t) ** 0.8 * (1 + 0.62 * t)), inner: (t) => (t < 0 ? 0.52 * (t / -0.36) ** 0.8 : 0), sweep: 0.3, lobed: true,
    near: [-0.36, -0.345, -0.29, -0.18, 0, 0.13, 0.3, 0.5, 0.7, 0.87, 1], far: [-0.36, 0, 0.46, 1], across: [0.06, 0.5, 1],
  },
  // a fern that sits on a limb: wavy, undivided, broadest past its middle
  frond: {
    wide: (t) => Math.sin(Math.PI * Math.min(1, t) ** 0.85) ** 0.7, inner: none, sweep: 0.12,
    near: [0, 0.16, 0.38, 0.6, 0.82, 1], far: null, across: [1],
  },
  // a leaf of reed: broadest a third of the way out, and long in running to a point
  reed: {
    wide: (t) => Math.min(1, t / 0.12) ** 0.5 * (1 - Math.max(0, (t - 0.3) / 0.7) ** 1.7), inner: none, sweep: 0,
    near: [0, 0.3, 0.68, 1], far: null, across: [1], flat: true,   // (too narrow for a rib to be seen)
  },
  // the same within a stone's throw: from a point on its cane, its rows where it bends (bentRows), and all that is drawn on
  // it drawn by the shader (REED_SKIN_WGSL in webgpu/world/materials/reed-wgsl.js), by the metres across it
  pennant: {
    wide: (t) => Math.min(1, t / 0.4) ** 0.5 * (1 - Math.max(0, (t - 0.4) / 0.6) ** 1.5), inner: none, sweep: 0,
    near: [], far: null, across: [1], flat: true,
  },
  // a leaf of ginger: long in running to its point, which hangs
  ginger: {
    wide: (t) => Math.min(1, t / 0.24) ** 0.7 * (1 - Math.max(0, (t - 0.34) / 0.66) ** 2.1) ** 0.94, inner: none, sweep: 0.1,
    near: [0, 0.07, 0.2, 0.42, 0.64, 0.84, 1], far: null, across: [1],
  },
  lance: {
    wide: (t) => Math.sin(Math.PI * Math.min(1, t) ** 0.7) ** 0.86, inner: none, sweep: 0.1,
    near: [0, 0.2, 0.58, 1], far: null, across: [1],
  },
};

/**
 * The way the rib of a blade runs that leaves `from` along `d`: ten places on it, each
 * with its direction and the two ways across. `roll` turns it about itself and `turn`
 * as much more to its tip, `arch` (radians) is how far it bends under its weight.
 */
export function bladePath(from, d, length, { roll = 0, turn = 0, arch = 0 } = {}) {
  const K = 9, path = [], flat = norm([d[0], 0, d[2]], [1, 0, 0]), away = cross(flat, UP);
  let p = from, line = d;
  for (let k = 0; k <= K; k++) {
    const side = rotate(norm(cross(line, UP), away), line, roll + turn * k / K);
    path.push({ p, d: line, side, up: cross(side, line) });
    p = madd(p, line, length / K);
    // it sinks most past its middle, and never comes back under itself
    line = rotate(line, away, -Math.min(arch / K * (0.5 + 1.1 * k / K), Math.max(0, Math.asin(Math.min(1, line[1])) + 1.45)));
  }
  return path;
}

export function growBlades(habit, rng, { sink = 0.14 } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1;
  const B = habit.crown.blades, leaves = habit.leaves, H = habit.height, stems = [], cards = [];
  const push = (points, order, parent, parentArc, limb, radii, extra) => {
    const stem = Object.assign(new Stem(points, order, parent, parentArc), { limb, radii, live: true, ...extra });
    stems.push(stem);
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stem;
  };
  const total = leaves.variants.reduce((a, b) => a + b, 0), tint = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  const r0 = habit.trunk.radius, foot = push([[0, -sink, 0], [0, -sink * 0.5, 0], [0, 0, 0], [0, 0.05, 0]], 0, -1, 0, -1, [r0, r0, r0 * 0.9, r0 * 0.6]);

  // One blade from `from` out along `d`; `old` is 0 for the youngest and 1 for the oldest of its shoot
  const leaf = (from, d, length, old, limb, stem, { limp = 0, narrow = 1, rolled = 0, bend } = {}) => {
    const K = 9, arch = (bend ?? mix(B.arch[0], B.arch[1], old) * range(0.75, 1.25)) * DEG;
    const roll = signed() * leaves.roll * (1 - 0.6 * rolled), turn = signed() * 0.16, path = bladePath(from, d, length, { roll, turn, arch });
    const width = length * leaves.width * narrow * range(0.88, 1.12), torn = [];
    for (const half of [0, 1]) {
      const tears = [], n = rolled ? 0 : Math.round(range(B.torn[0], B.torn[1]) * (0.35 + 0.9 * old));
      for (let k = 0; k < n; k++) tears.push(0.14 + 0.7 * (k + range(0.15, 0.85)) / n);
      torn[half] = tears.map((t) => ({ t, gap: range(0.006, 0.03) * (0.5 + old), drop: 0 }));
    }
    const middle = path[Math.round(K * 0.45)];
    cards.push({
      base: from, axis: norm(sub(path[K].p, from), d), face: middle.up, length, width, fold: 0, variant: old < 0.2 ? 2 : tint(), cell: 0, flip: false,
      centre: middle.p, limb, stem, ...(limp ? { dry: limp } : {}),
      blade: {
        shape: B.shape, path, torn, gutter: rolled ? 1.2 * rolled : B.gutter * DEG * range(0.7, 1.25) * (1 - 0.4 * old), curl: B.curl * range(0.6, 1.4) * (0.35 + old), wave: range(0.03, 0.09) * (0.4 + old),
        phase: rng() * 50, drops: Array.from({ length: 24 }, () => (rng() ** 2) * (0.2 + 0.9 * old)),
      },
    });
  };

  const shoots = Math.max(1, Math.round(range(B.shoots[0], B.shoots[1]))), turn = rng() * TURN;
  for (let s = 0; s < shoots; s++) {
    // ---- the shoot: a stem of leaf bases, a cane, or next to nothing ----
    const at = turn + s * GOLDEN_ANGLE + signed() * 0.4, out = shoots > 1 ? Math.sqrt((s + 0.3) / shoots) : 0.25, lean = B.splay * out * range(0.7, 1.2) * DEG;
    const less = s ? range(B.lesser[0], B.lesser[1]) : 1, away = B.apart * (B.ranks ? out : s ? range(0.7, 1.1) : 0);
    const tall = H * range(B.tall[0], B.tall[1]) * less, n = Math.max(3, Math.round(tall / 0.28)), root = [Math.cos(at) * away, 0, Math.sin(at) * away];
    const spine = [[root[0], -sink, root[2]], root]; let d = [Math.cos(at) * Math.sin(lean), Math.cos(lean), Math.sin(at) * Math.sin(lean)], p = root;
    for (let k = 1; k <= n; k++) { p = madd(p, d, tall / n); spine.push(p); d = norm([d[0] + signed() * 0.03 + (B.ranks ? Math.cos(at) * 0.05 * k / n : 0), d[1], d[2] + signed() * 0.03 + (B.ranks ? Math.sin(at) * 0.05 * k / n : 0)]); }
    const thick = B.shoot * less * range(0.85, 1.15), stem = push(spine, 1, 0, 0, s, null, { tone: B.tone }), index = stems.length - 1;
    stem.radii = stem.arc.map((arc) => Math.max(0.004, thick * (1 - (B.ranks ? 0.65 : 0.4) * arc / stem.length)));

    // ---- its leaves ----
    const count = Math.max(3, Math.round(range(B.leaves[0], B.leaves[1]) * (B.ranks ? tall / H + 0.1 : less ** 0.4))), spin = rng() * TURN, plane = at + Math.PI / 2 + signed() * 0.9;
    for (let j = 0; j < count; j++) {
      const old = count > 1 ? 1 - (j + 0.5) / count : 0, own = B.ranks ? plane + (j % 2) * Math.PI + signed() * 0.3 : spin - j * GOLDEN_ANGLE + signed() * 0.25;
      const t = B.ranks ? mix(0.24, 1, (j + 0.6) / count) : 1 - 0.16 * old * Math.min(1, 0.9 / tall), up = stem.at(t), stand = mix(B.stand[0], B.stand[1], old ** 0.8) * range(0.86, 1.14) * DEG;
      let way = [Math.cos(own) * Math.sin(stand), Math.cos(stand), Math.sin(own) * Math.sin(stand)];
      if (B.ranks) way = norm(add(scale(way, 0.8), scale(up.direction, 0.35)));
      const rosette = !B.ranks, spear = rosette && B.shape === 'strap' && j === count - 1, size = leaves.size * (B.ranks ? 1 : less ** 0.7) * range(0.86, 1.14) * (rosette ? mix(0.8, 1.06, Math.sin(Math.PI * Math.min(1, 0.3 + 0.6 * old))) : mix(0.72, 1.05, Math.sin(Math.PI * (0.15 + 0.7 * (j + 0.5) / count))));
      const stalk = range(B.stalk[0], B.stalk[1]) * (B.ranks ? 1 : less) * (B.shape === 'heart' ? mix(1.12, 0.72, old) : 1), nod = mix(B.nod[0], B.nod[1], old) * range(0.8, 1.2) * DEG, side = cross(norm([way[0], 0, way[2]], [1, 0, 0]), UP);
      let from = up.point, line = way, owner = index;
      if (stalk > 0.05) {
        // the stalk gives a little under the blade
        const pieces = stalk > 0.6 ? 6 : 3, points = [from];
        for (let k = 1; k <= pieces; k++) { from = madd(from, line, stalk / pieces); points.push(from); line = rotate(line, side, -(0.1 + 0.32 * old) * (k / pieces) ** 2 / pieces * 2.4); }
        const girth = B.shape === 'heart' ? 0.019 : 0.017;
        push(points, 2, index, t * stem.length, s, points.map((_, k) => girth * (1 - 0.5 * k / pieces)), { tone: B.tone });
        owner = stems.length - 1;
      }
      leaf(from, rotate(line, side, -nod), size * (spear ? 0.62 : 1), old, s, owner, spear ? { rolled: 1, narrow: 0.3, bend: 8 } : {});
    }
    for (let k = Math.round(range(B.withered[0], B.withered[1]) * (s ? 0.4 : 1)); k > 0; k--) {
      const own = rng() * TURN, here = stem.at(range(0.55, 0.92)), drop = range(150, 172) * DEG;
      leaf(madd(here.point, [Math.cos(own), 0, Math.sin(own)], here.radius), [Math.cos(own) * Math.sin(drop), Math.cos(drop), Math.sin(own) * Math.sin(drop)], Math.min(leaves.size * range(0.6, 0.9), here.point[1] * 1.05), 1, s, index, { limp: range(0.8, 1), narrow: 0.5, bend: 0 });
    }
  }
  return { stems, cards, limbs: shoots };
}

// Where on its rib a place is, `t` of the way along, and which way things lie there
function along(path, t) {
  const last = path.length - 1, x = Math.max(0, Math.min(1, t)) * last, i = Math.min(last - 1, Math.floor(x)), f = x - i, a = path[i], b = path[i + 1];
  const here = { p: lerp3(a.p, b.p, f), d: norm(lerp3(a.d, b.d, f)), side: norm(lerp3(a.side, b.side, f)), up: norm(lerp3(a.up, b.up, f)) };
  return here;
}

// Two rows for a leaf that is straight and as many as five for one that hangs over, closest where it bends most
function bentRows(path) {
  const K = path.length - 1, turns = Array.from({ length: K }, (_, i) => Math.acos(Math.max(-1, Math.min(1, dot(path[i].d, path[i + 1].d))))), all = turns.reduce((a, b) => a + b, 0);
  const count = Math.max(2, Math.min(5, Math.round(1.18 + all / 0.42))), upTo = [0], rows = [];
  for (const turn of turns) upTo.push(upTo.at(-1) + Math.sqrt(turn * K) + 0.5);
  for (let k = 1, i = 0; k <= count; k++) { const want = upTo[K] * (k - 0.12) / (count + 0.80); while (upTo[i + 1] < want) i++; rows.push(Math.max(0.08, Math.min(0.88, (i + (want - upTo[i]) / (upTo[i + 1] - upTo[i])) / K))); }
  return rows;
}

/**
 * Mesh one leaf. opts as meshCards has them (./tree-mesh.js), with
 * `blade` { rect, along, tone }: an opaque strip of the atlas whose grain runs
 * across it, as the veins of such a leaf do, the metres of leaf that one repeat of
 * it covers, and what makes of its brightness that of a sprig's picture.
 */
// Those have a face of their own (webgpu/world/materials/great-leaf-wgsl.js), which cuts them to their outline
// too. A mesh of theirs is as much wider than that as its straight edges would else cut from it.
const FACE = { strap: 0, heart: 1, ginger: 2 };
const spares = {};
function spareOf(name, fine) {
  return spares[name + fine] ??= (() => {
    const { wide, near, far } = SHAPES[name], rows = fine ? near : far ?? [0, 0.42, 1], lack = rows.slice(1).map((to, i) => {
      const from = rows[i]; let most = 0;
      for (let k = 1; k < 24; k++) { const f = k / 24; most = Math.max(most, wide(mix(from, to, f)) - mix(wide(from), wide(to), f)); }
      return most;
    });
    return (t) => { let i = 0; while (i < rows.length - 2 && t > rows[i + 1]) i++; const at = (k) => Math.max(lack[k - 1] ?? 0, lack[k] ?? 0); return mix(at(i), at(i + 1), Math.max(0, Math.min(1, (t - rows[i]) / (rows[i + 1] - rows[i])))) + 0.004; };
  })();
}
export function meshBlade(builder, card, ci, opts) {
  const { blade } = card, shape = SHAPES[blade.shape], { rect, along: tile, tone } = opts.blade, half = card.width * 0.5 * (opts.grow || 1) ** (shape.flat ? 1.35 : 1), fine = opts.folded, length = card.length, face = FACE[blade.shape], spare = face === undefined ? null : spareOf(blade.shape, Boolean(fine));
  // (one narrow leaf far off stands for a few that hang one below another)
  const longer = shape.flat ? 1 + 0.5 * ((opts.grow || 1) - 1) : 1, foot = along(blade.path, 0).p;
  // a place on it: t along the rib, x from it, the side of it, how far its flag hangs
  const place = (t, x, sign, drop) => {
    const here = along(blade.path, t); if (longer > 1) here.p = madd(foot, sub(here.p, foot), longer);
    const broad = half * (Math.max(0, shape.wide(t)) + (spare ? spare(t) : 0)), y = mix(half * shape.inner(t) * (spare ? 0.94 : 1), broad, x), k = y / half;
    const hang = blade.curl + drop, angle = blade.gutter - hang * k, up = y * Math.sin(blade.gutter) - 0.5 * hang * half * k * k + blade.wave * half * Math.sin(t * 23 + blade.phase + sign) * k * k;
    // behind the stalk it goes back the way the rib came, and sinks
    const back = Math.min(0, t) * length, q = madd(madd(madd(here.p, here.side, sign * y * Math.cos(Math.min(1.4, Math.max(-1.4, angle)))), here.up, up), here.d, back + shape.sweep * y * (t < 0 ? 0.2 : 1 - 0.7 * smoothstep(0.75, 1, t)));
    return back ? madd(q, UP, 0.3 * back) : q;
  };
  const vertex = (t, x, sign, drop, torn) => {
    const p = place(t, x, sign, drop), e = 0.02, dt = sub(place(Math.min(1, t + e), x, sign, drop), place(t - e, x, sign, drop)), dx = sub(place(t, Math.min(1, x + 0.06), sign, drop), place(t, Math.max(0, x - 0.06), sign, drop));
    const here = along(blade.path, t); let n = norm(cross(dt, dx), here.up); if (dot(n, here.up) < 0) n = scale(n, -1);
    const base = opts.color(card, ci, Math.max(0, Math.min(1, t))), rib = x < 0.02 && t >= 0 && !spare ? 1 : 0, edge = torn && x > 0.4 ? 0.5 * x : 0;
    // the rib is paler than the blade, a torn edge has browned
    const c = [base[0] * tone[0] * (1 + 0.62 * rib + 0.1 * edge), base[1] * tone[1] * (1 + 0.42 * rib - 0.32 * edge), base[2] * tone[2] * (1 + 0.5 * rib - 0.3 * edge)];
    return builder.vertex(p, norm(add(scale(n, 0.94), [0, 0.1, 0]), n), face !== undefined ? 0.03125 + 0.027 * sign * mix(shape.inner(t) * 0.94, shape.wide(t) + spare(t), Math.min(1, x)) : mix(rect.u0, rect.u1, shape.flat ? 0.5 : 0.03 + 0.94 * Math.min(1, x)), face !== undefined ? 128.3 + 32 * face + Math.floor(blade.phase) % 32 + 0.6 * t : blade.phase + (t * length + shape.sweep * x * half) / tile, c);
  };
  const grid = (rows, columns, drop, frayed) => {
    const first = builder.count, wide = columns.length;
    rows.forEach((row, i) => columns.forEach(([x, sign]) => vertex(row.t + (row.gap ?? 0) * x, x, sign, drop, frayed && (i === 0 || i === rows.length - 1) && row.gap !== undefined)));
    for (let i = 0; i < rows.length - 1; i++) for (let j = 0; j < wide - 1; j++) {
      const a = first + i * wide + j;
      builder.idx.push(a, a + 1, a + wide + 1, a, a + wide + 1, a + wide);
    }
  };
  if (blade.shape === 'pennant') {
    const mid = (rect.u0 + rect.u1) / 2, per = 0.2018, mark = 16 + (blade.lot & 15);
    const at = (t, sign) => {
      const i = vertex(t, sign ? 1 : 0, sign || 1, 0);
      builder.uv[2 * i] = mid + sign * half * shape.wide(t) * per; builder.uv[2 * i + 1] = mark + 0.12 * t;
      return i;
    };
    const root = at(0, 0), pairs = (fine ? bentRows(blade.path) : [0.42]).map((t) => [at(t, -1), at(t, 1)]), tip = at(1, 0);
    builder.idx.push(root, pairs[0][1], pairs[0][0]);
    for (let i = 0; i + 1 < pairs.length; i++) { const [a, b] = pairs[i], [d, c] = pairs[i + 1]; builder.idx.push(a, b, c, a, c, d); }
    builder.idx.push(...pairs.at(-1), tip);
    return;
  }
  if (!fine && !shape.far) {
    const a = vertex(0, 0, 1, 0), b = vertex(0.42, 1, -1, 0), c = vertex(0.42, 1, 1, 0), d = vertex(1, 0, 1, 0);
    builder.idx.push(a, d, b, a, c, d);
    return;
  }
  const rows = shape[fine ? 'near' : 'far'], across = fine ? shape.across : [1], left = [...across].reverse().map((x) => [x, -1]), right = across.map((x) => [x, 1]);
  if (!shape.lobed && (!fine || !blade.torn.some((tears) => tears.length))) {
    // both halves in one piece, with one rib between them (from afar a torn one hangs a little more)
    grid(rows.map((t) => ({ t })), [...left, ...(shape.flat ? [] : [[0, 1]]), ...right], blade.torn.some((tears) => tears.length) ? 0.3 : 0, false);
    return;
  }
  for (const sign of [-1, 1]) {
    const tears = fine ? blade.torn[sign < 0 ? 0 : 1] : [], columns = sign < 0 ? [...left, [0, -1]] : [[0, 1], ...right], cuts = [null, ...tears, null];
    for (let k = 0; k < cuts.length - 1; k++) {
      const from = cuts[k], to = cuts[k + 1], flag = rows.filter((t) => t > (from ? from.t + 0.02 : -1) && t < (to ? to.t - 0.02 : 2)).map((t) => ({ t }));
      if (from) flag.unshift({ t: from.t, gap: from.gap });
      if (to) flag.push({ t: to.t, gap: -to.gap });
      grid(flag, columns, tears.length ? blade.drops[(k + (sign < 0 ? 0 : 12)) % blade.drops.length] : 0, true);
    }
  }
}
