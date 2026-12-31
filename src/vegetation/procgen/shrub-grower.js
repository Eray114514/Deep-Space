// The undergrowth that wears sprigs: what lies on the ground in cushions, what
// stands up from one foot in a few thin stems, and the young trees of a rainforest
// that wait in its shade. (Hazel is grown in orders of shoots, ./tree-grower.js; the
// great leaves of the forest floor in ./blade-grower.js.)
//
// `crown.cushion` of a habit: a heap of domes, close to the ground all round
//   domes    how many, the least and the most
//   size     how wide the lesser ones are, the least and the most, as a share of the whole
//   tall     and how tall, as a share of the first of them
//   steep    1 for the top of a ball, less for a side that goes straight up from the ground
//   ragged   how uneven its outline is from above, `bumpy` its skin
//   per      sprigs to a tuft of its skin
//   open     degrees off the skin's normal of a tuft's innermost sprig and its outermost
//   rise     how far the sprigs turn up to the sky, `comb` how far out from its middle
//   fill     whole boughs just under its skin, where the tufts leave the widest gaps, that come
//            up from inside it, and `patch` how long each is, in sprigs
//   rods     stems from its foot to its skin, `creep` how low they run on the way
//   dry      [share, least, most]: tufts that are drying up, and how far they have
//   dead     bare sticks that stand out of it, the least and the most
//   wind     { low, crest, lee, comb }: a wind from -x keeps it down on that side to
//            `low` of its height, it is highest at `crest` of its reach on the other,
//            hangs over by `lee`, and its sprigs are combed that way by `comb`
import { BLEACHED, deadBranch } from './spire-grower.js';
import { fbm3, smoothstep } from './noise.js';
import { Stem } from './stem.js';
import { GOLDEN_ANGLE, UP, across, add, cross, dot, len, madd, norm, perpendicular, rotate, scale, sub } from './vec3.js';

const DEG = Math.PI / 180, TURN = Math.PI * 2;
const mix = (a, b, t) => a + (b - a) * t;

// What every grower here needs
function workshop(habit, rng) {
  const stems = [], { variants } = habit.leaves, total = variants.reduce((a, b) => a + b, 0);
  return {
    stems, range: (a, b) => a + (b - a) * rng(), signed: () => rng() * 2 - 1,
    push(points, order, parent, parentArc, limb) {
      const stem = new Stem(points, order, parent, parentArc);
      stem.limb = limb;
      stems.push(stem);
      if (parent >= 0) stems[parent].children.push(stems.length - 1);
      return stem;
    },
    // which of its greens a sprig is
    tint: () => { let pick = rng() * total, v = 0; while (v < variants.length - 1 && pick >= variants[v]) { pick -= variants[v]; v++; } return v; },
  };
}
// All that shows of what they stand on
const stock = (push, sink, radius) => Object.assign(push([[0, -sink, 0], [0, -sink * 0.5, 0], [0, 0, 0], [0, 0.04, 0]], 0, -1, 0, -1), { radii: [radius, radius, radius * 0.9, radius * 0.6] });

export function growCushion(habit, rng, { sink = 0.14 } = {}) {
  const { stems, range, signed, push, tint } = workshop(habit, rng);
  const C = habit.crown.cushion, leaves = habit.leaves, H = habit.height, R = habit.width / 2, { wind } = C;

  // ---- the heap ----
  // (the first is the oldest and the highest, the others lean on it all round)
  const turn = rng() * TURN;
  const domes = Array.from({ length: Math.max(1, Math.round(range(C.domes[0], C.domes[1]))) }, (_, i) => {
    const r = R * (i ? range(C.size[0], C.size[1]) : C.first ?? C.size[1]), at = turn + i * GOLDEN_ANGLE + signed() * 0.5, away = (R - r) * (i ? range(0.84, 1) : range(0, 0.4));
    return { x: Math.cos(at) * away, z: Math.sin(at) * away, r, h: H * (i ? range(C.tall[0], C.tall[1]) : 1), phase: rng() * 50 };
  });
  const blown = wind ? ([x, y, z]) => {
    const up = y * mix(wind.low, 1, smoothstep(-1, wind.crest, x / R));
    return [x + wind.lee * up, up, z];
  } : (p) => p;
  // a place on the skin of one, `a` round it and `b` down from its top
  const still = ({ x, z, r, h, phase }, a, b) => {
    const c = Math.cos(a), s = Math.sin(a), d = Math.max(0, Math.sin(b)) ** 0.9;
    const k = 1 + C.ragged * fbm3(c * 1.5 + phase, 3.1, s * 1.5, 2, 911) * d + C.bumpy * fbm3(c * d * r * 3.4 + phase, b * 3, s * d * r * 3.4, 2, 912);
    return [x + c * d * r * k, h * Math.max(0, Math.cos(b)) ** C.steep * k, z + s * d * r * k];
  };
  const inside = (p, own) => domes.some((o) => o !== own && Math.hypot(p[0] - o.x, p[2] - o.z) / o.r < 1 && p[1] < o.h * Math.sqrt(1 - ((p[0] - o.x) ** 2 + (p[2] - o.z) ** 2) / o.r ** 2) ** C.steep - 0.03);

  // ---- where its tufts are: spread evenly over what shows of that ----
  const need = Math.max(6, Math.round(habit.cards / C.per)), field = [];
  let most = 0;
  for (const dome of domes) for (let i = 0, n = need * 7; i < n; i++) {
    const b = Math.acos(1 - (i + 0.5) / n * 0.99), a = i * GOLDEN_ANGLE + dome.phase, p = still(dome, a, b);
    if (inside(p, dome)) continue;
    const e = 0.02, da = sub(blown(still(dome, a + e, b)), blown(still(dome, a - e, b))), db = sub(blown(still(dome, a, Math.min(1.57, b + e))), blown(still(dome, a, Math.max(0.001, b - e))));
    const skin = cross(da, db), area = len(skin) / Math.max(0.05, Math.sin(b)), point = blown(p);
    const normal = norm(dot(skin, sub(point, blown([dome.x, dome.h * 0.2, dome.z]))) < 0 ? scale(skin, -1) : skin);
    most = Math.max(most, area);
    field.push({ point, normal, area, dome, roll: rng() });
  }
  const open = field.filter(({ area, roll }) => roll < 0.12 + area / most).sort((a, b) => a.roll - b.roll), tufts = [];
  const skin = 2.4 * R * (R + 1.1 * H);
  for (let apart = 1.05 * Math.sqrt(skin / need); tufts.length < need && apart > 0.02; apart *= 0.84) {
    for (const spot of open) {
      if (tufts.length >= need) break;
      if (!spot.taken && tufts.every(({ point }) => (point[0] - spot.point[0]) ** 2 + (point[1] - spot.point[1]) ** 2 + (point[2] - spot.point[2]) ** 2 > apart * apart)) { spot.taken = true; tufts.push(spot); }
    }
  }

  // ---- the wood under them ----
  const foot = stock(push, sink, habit.trunk.radius), rods = [];
  const run = (q, creep) => {
    // out from the foot and up to the skin, or along the ground most of the way
    const at = Math.atan2(q[2], q[0]) + signed() * 0.3, from = [Math.cos(at) * habit.trunk.radius, -0.03, Math.sin(at) * habit.trunk.radius];
    const bend = [q[0] * mix(0.34, 0.8, creep), mix(q[1] * 0.62, 0.05, creep), q[2] * mix(0.34, 0.8, creep)], n = 6, wave = rng() * 9;
    return Array.from({ length: n + 1 }, (_, i) => {
      const t = i / n, a = (1 - t) ** 2, b = 2 * t * (1 - t), c = t * t, w = 0.06 * R * Math.sin(t * 7 + wave) * t * (1 - t) * 4;
      return [from[0] * a + bend[0] * b + q[0] * c + w * Math.sin(at), Math.max(-0.04, from[1] * a + bend[1] * b + q[1] * c), from[2] * a + bend[2] * b + q[2] * c - w * Math.cos(at)];
    });
  };
  // a twig to `q` and on past it, from the stem that comes nearest
  const reach = (q, dome, ...on) => {
    let best = Infinity, from = 0, joint = 0;
    for (const index of rods) stems[index].points.forEach((p, k) => { const d = len(sub(p, q)); if (k > 1 && k < stems[index].points.length - 1 && d < best) { best = d; from = index; joint = k; } });
    const rod = stems[from], start = rod.points[joint], middle = madd(madd(start, sub(q, start), 0.5), UP, 0.12 * best * (1 - 2 * C.creep));
    const twig = push([start, middle, q, ...on], 2, from, rod.arc[joint], domes.indexOf(dome));
    twig.radii = [rod.radii[joint] * 0.62, rod.radii[joint] * 0.45, ...on.map(() => 0.004), 0.003];
    return stems.length - 1;
  };
  tufts.forEach((tuft, i) => {
    const q = madd(tuft.point, tuft.normal, -0.3 * leaves.size);
    if (i < C.rods) {
      const thick = habit.trunk.radius * range(0.3, 0.56), rod = push([foot.points[2], ...run(q, C.creep)], 1, 0, foot.arc[2], domes.indexOf(tuft.dome));
      rod.radii = rod.arc.map((arc) => Math.max(0.003, thick * (1 - 0.82 * arc / rod.length)));
      rods.push(stems.length - 1); tuft.stem = stems.length - 1;
      return;
    }
    tuft.stem = reach(q, tuft.dome);
  });
  for (let k = Math.round(range(C.dead?.[0] ?? 0, C.dead?.[1] ?? 0)); k > 0; k--) {
    // (salt kills what the wind reaches first)
    const spots = tufts.filter(({ point }) => !wind || point[0] < -0.35 * R), { point, normal } = spots[Math.floor(rng() * spots.length)] ?? tufts[0], out = norm([normal[0] + signed() * 0.5, normal[1] + 0.4, normal[2] + signed() * 0.5]);
    deadBranch(push, rng, 0, foot.arc[2], madd(point, out, -0.22), out, range(0.3, 0.62), 0.007);
  }

  // ---- and what they wear ----
  const cards = [], sprig = (q, axis, face, length, limb, stem, variant, extra) => cards.push({
    base: madd(q, axis, -0.08 * length), axis, face, length, width: length * leaves.width, fold: leaves.fold, variant, cell: Math.floor(rng() * 4), flip: rng() < 0.5,
    centre: madd(q, axis, 0.42 * length), limb, stem, ...extra,
  });
  for (const { point, normal, dome, stem } of tufts) {
    const flush = tint(), size = leaves.size * range(0.86, 1.14), out = norm(add(normal, [0, C.rise, 0])), q = madd(point, out, signed() * C.bumpy * size), spin = rng() * 7, limb = domes.indexOf(dome);
    const dry = rng() < C.dry[0] ? range(C.dry[1], C.dry[2]) : 0, far = Math.hypot(point[0], point[2]), comb = (C.comb ?? 0) * Math.min(1, far / R) / Math.max(0.05, far);
    for (let j = 0; j < C.per; j++) {
      const off = mix(C.open[0], C.open[1], (j + 0.5) / C.per) * DEG * range(0.85, 1.15), side = perpendicular(out, spin + j * GOLDEN_ANGLE + signed() * 0.35);
      let axis = add(scale(out, Math.cos(off)), scale(side, Math.sin(off)));
      if (comb) axis = add(axis, [point[0] * comb, 0, point[2] * comb]);
      if (wind) axis = add(axis, [wind.comb * range(0.6, 1.3), 0, 0]);
      axis = norm([axis[0], axis[1] + (point[1] < 0.12 && axis[1] < 0 ? -axis[1] * 0.8 : 0), axis[2]]);
      const face = across(add(out, [signed() * leaves.roll, signed() * leaves.roll, signed() * leaves.roll]), axis);
      sprig(q, axis, face, size * range(0.8, 1.2), limb, stem, rng() < 0.6 ? flush : tint(), { lay: true, ...(dry && rng() < 0.7 ? { dry: dry * range(0.6, 1.2) } : {}) });
    }
  }
  const away = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
  for (const spot of open) { spot.gap = Infinity; for (const tuft of tufts) spot.gap = Math.min(spot.gap, away(spot.point, tuft.point)); }
  for (let k = 0; k < C.fill; k++) {
    const spot = open.reduce((a, b) => (b.gap > a.gap ? b : a)), { point, normal, dome } = spot, length = leaves.size * C.patch * range(0.9, 1.1);
    for (const other of open) other.gap = Math.min(other.gap, away(other.point, point));
    // it comes out of the bush there and leans along the skin, any way but down. (Hung from the skin by
    // its foot it had the cut end of a bare twig in the open and its leaves turned in)
    const lean = perpendicular(normal, rng() * TURN), axis = norm([normal[0] * 0.72 + lean[0], Math.max(0.05, normal[1] * 0.72 + Math.abs(lean[1])), normal[2] * 0.72 + lean[2]]), q = madd(point, normal, -0.3 * leaves.size);
    const base = [q[0] - axis[0] * 0.42 * length, Math.max(0.03, q[1] - axis[1] * 0.42 * length), q[2] - axis[2] * 0.42 * length];
    sprig(base, axis, across(normal, axis), length, domes.indexOf(dome), reach(base, dome, madd(base, axis, 0.5 * length)), 0, { bough: true });
  }
  return { stems, cards, limbs: domes.length };
}

// `crown.sparse`: thin stems that turn at every joint, with bare ground to be seen between them
//   stems    from one foot, the least and the most
//   lean     degrees off upright of the innermost and the outermost
//   node     metres from one joint to the next, `zig` degrees it turns there, now left, now right
//   rise     how strongly they turn up again
//   fork     the chance of a branch at a joint, of a stem and of a branch
//   angle    degrees it leaves at, the least and the most
//   bare     lower share of a stem that has shed its leaves
//   dead     share of the stems that are dead, `tone` of the live ones over the bark's own
export function growSparse(habit, rng, { sink = 0.14 } = {}) {
  const { stems, range, signed, push, tint } = workshop(habit, rng);
  const S = habit.crown.sparse, leaves = habit.leaves, H = habit.height, R = habit.width / 2, foot = stock(push, sink, habit.trunk.radius), joints = [];
  const grow = (from, direction, length, radius, order, parent, arc, limb, dead) => {
    const count = Math.max(2, Math.round(length / (S.node * (order > 1 ? 0.7 : 1)))), step = length / count, points = [from], first = rng() < 0.5 ? 1 : -1;
    let line = direction, p = from, side = perpendicular(line, rng() * TURN);
    for (let k = 1; k <= count; k++) {
      line = norm([line[0] + signed() * 0.12, line[1] + S.rise * step, line[2] + signed() * 0.12]);
      side = across(side, line);
      p = madd(p, norm(add(line, scale(side, first * (k % 2 ? 1 : -1) * Math.tan(S.zig * DEG) * range(0.5, 1.4)))), step);
      if (p[1] > H || p[1] < 0.03 || Math.hypot(p[0], p[2]) > R) break;
      points.push(p);
    }
    if (points.length < 2) return;
    const index = stems.length, stem = push(points, order, parent, arc, limb);
    stem.radii = stem.arc.map((a) => Math.max(0.0022, radius * (1 - 0.78 * a / Math.max(stem.length, length * 0.7))));
    stem.tone = dead ? BLEACHED : S.tone;
    for (let k = 1; k < points.length; k++) {
      const t = k / count, bare = order === 1 && t < S.bare;
      if (!dead && !bare) joints.push({ point: points[k], direction: norm(sub(points[k], points[k - 1])), stem: index, limb, out: order + t });
      if (bare || order > 2 || rng() > S.fork[order - 1]) continue;
      const away = norm(sub(points[k], points[k - 1])), angle = range(S.angle[0], S.angle[1]) * DEG, to = add(scale(away, Math.cos(angle)), scale(perpendicular(away, rng() * TURN), Math.sin(angle)));
      grow(points[k], norm([to[0], to[1] + 0.15, to[2]]), Math.max(0.12, length * (1 - t) * range(0.4, 0.85)), stem.radii[k] * 0.66, order + 1, index, stem.arc[k], limb, dead);
    }
  };
  const n = Math.round(range(S.stems[0], S.stems[1])), turn = rng() * TURN;
  for (let i = 0; i < n; i++) {
    const at = turn + i * GOLDEN_ANGLE + signed() * 0.5, lean = mix(S.lean[0], S.lean[1], Math.sqrt((i + 0.4) / n)) * DEG * range(0.8, 1.15), d = [Math.cos(at) * Math.sin(lean), Math.cos(lean), Math.sin(at) * Math.sin(lean)];
    grow(foot.points[2], d, Math.min(H * 1.12 / Math.max(0.3, Math.cos(lean * 0.8)), R * 1.7) * range(0.72, 1.08), habit.trunk.radius * range(0.36, 0.62), 1, 0, foot.arc[2], i, rng() < S.dead);
  }

  // ---- a few small leaves at the joints of the outer wood ----
  const cards = [], each = habit.cards / Math.max(1, joints.reduce((sum, { out }) => sum + out, 0));
  let owed = rng();
  for (const { point, direction, stem, limb, out } of joints) {
    for (owed += each * out; owed >= 1; owed--) {
      const side = perpendicular(direction, rng() * TURN), axis = norm([direction[0] * 0.55 + side[0], direction[1] * 0.55 + side[1] + 0.5, direction[2] * 0.55 + side[2]]), length = leaves.size * range(0.72, 1.25);
      cards.push({
        base: point, axis, face: across([signed() * leaves.roll, 1, signed() * leaves.roll], axis), length, width: length * leaves.width, fold: leaves.fold,
        variant: tint(), cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre: madd(point, axis, length * 0.46), limb, stem,
      });
    }
  }
  return { stems, cards, limbs: n };
}

// `crown.sapling`: thin poles with a few storeys of great leaves
//   stems    poles, the least and the most, and `apart` metres from the first the others
//            stand: a tree that fell let in light for more than one. `tall` the least
//            and the most of their height as shares of the first's
//   lean     degrees the first leans, `splay` the others, away from it
//   sway     how far they bend on the way, metres
//   storeys  [{ at, limbs, reach, rise, sag, sprigs, whorl }]: at what share of the
//            height, how many limbs as long as `reach` of the crown, how they leave the
//            pole and how they sink; sprigs to each, or a whorl of so many on the pole itself
//   hang     how far the sprigs hang
export function growSapling(habit, rng, { sink = 0.14 } = {}) {
  const { stems, range, signed, push, tint } = workshop(habit, rng);
  const S = habit.crown.sapling, leaves = habit.leaves, H = habit.height, R = habit.width / 2, cards = [], turn = rng() * TURN;
  let limbs = 0;
  const wear = (point, axis, length, limb, stem, variant) => cards.push({
    base: point, axis, face: across([signed() * leaves.roll * 0.5, 1, signed() * leaves.roll * 0.5], axis), length, width: length * leaves.width, fold: leaves.fold,
    variant, cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre: madd(point, axis, length * 0.48), limb, stem,
  });
  for (let s = 0, n = Math.round(range(S.stems[0], S.stems[1])); s < n; s++) {
    // ---- the pole ----
    const own = s ? mix(S.tall[1], S.tall[0], n > 2 ? (s - 1) / (n - 2) : 0.5) * range(0.9, 1.1) : 1, tall = H * own, at = turn + s * TURN / Math.max(1, n - 1) + signed() * 0.4, lean = (s ? S.splay * range(0.4, 1.3) : S.lean) * DEG, bow = rng() * TURN, sway = S.sway * range(0.6, 1.3) * Math.min(1, own * 1.4), pieces = Math.max(5, Math.round(tall / 0.45));
    const away = s ? range(S.apart[0], S.apart[1]) : 0, x0 = Math.cos(at) * away, z0 = Math.sin(at) * away, small = own ** 0.45;
    const spine = Array.from({ length: pieces + 1 }, (_, i) => {
      const t = i / pieces, y = t * tall, out = Math.sin(lean) * y * (1 - 0.3 * t), side = sway * (Math.sin(t * 4.1 + bow) - Math.sin(bow)) * t ** 0.6;
      return [x0 + Math.cos(at) * out + Math.cos(at + 1.6) * side, y, z0 + Math.sin(at) * out + Math.sin(at + 1.6) * side];
    });
    const pole = push([[x0, -sink, z0], ...spine], s ? 1 : 0, s ? 0 : -1, 0, -1), index = stems.length - 1, thick = habit.trunk.radius * own ** 0.7;
    pole.radii = pole.arc.map((arc) => Math.max(0.005, thick * (1 - 0.72 * (arc / pole.length) ** 1.2)));

    // ---- its storeys ----
    for (const { at: high, limbs: many = [0, 0], reach = 0, rise = 0, sag = 0, sprigs = 0, whorl = 0 } of S.storeys) {
      const t = Math.min(1, (high * tall * (high < 1 ? range(0.93, 1.07) : 1) + sink) / pole.length), here = pole.at(t), spin = rng() * TURN, flush = tint();
      for (let j = 0, k = Math.round(range(many[0], many[1])); j < k; j++) {
        const heading = spin + (j + signed() * 0.25) / k * TURN, length = R * reach * own ** 0.8 * range(0.7, 1.18), steps = Math.max(3, Math.round(length / 0.3)), points = [here.point];
        let d = [Math.cos(heading) * Math.cos(rise * DEG), Math.sin(rise * DEG) + signed() * 0.12, Math.sin(heading) * Math.cos(rise * DEG)], p = here.point;
        for (let i = 1; i <= steps; i++) { d = norm([d[0] + signed() * 0.1, d[1] - sag * 1.6 / steps, d[2] + signed() * 0.1]); p = madd(p, d, length / steps); points.push(p); }
        const limb = limbs++, branch = push(points, 2, index, t * pole.length, limb), bough = stems.length - 1;
        branch.radii = branch.arc.map((arc) => Math.max(0.003, here.radius * 0.5 * (1 - 0.7 * arc / branch.length)));
        let flip = rng() < 0.5 ? 1 : -1;
        for (let i = 0, many = Math.max(3, Math.round(sprigs * own ** 0.5)); i < many; i++) {
          // left and right by turns, and the last straight on
          const last = i === many - 1, from = branch.at(last ? 0.97 : mix(0.26, 0.94, (i + 0.5 * rng()) / Math.max(1, many - 1))), away = rotate(from.direction, UP, last ? signed() * 0.2 : flip * range(0.75, 1.15));
          flip = -flip;
          wear(from.point, norm([away[0], away[1] * 0.4 - S.hang * range(0.5, 1.4), away[2]]), leaves.size * small * range(0.82, 1.16) * (last ? 1.1 : 1), limb, bough, rng() < 0.6 ? flush : tint());
        }
      }
      if (!whorl) continue;
      const limb = limbs++;
      for (let j = 0; j < whorl; j++) {
        // the youngest stand up, the oldest hang
        const u = (j + 0.5) / whorl, heading = spin + j * GOLDEN_ANGLE, lift = mix(62, -34, u ** 0.8) * DEG + signed() * 0.12, from = pole.at(Math.max(0, t - 0.09 * u / Math.max(0.4, tall / 3)));
        const out = [Math.cos(heading) * Math.cos(lift), Math.sin(lift), Math.sin(heading) * Math.cos(lift)];
        wear(madd(from.point, out, from.radius), norm([out[0], out[1] - S.hang * 0.3 * u, out[2]]), leaves.size * small * range(0.86, 1.14) * mix(0.72, 1.08, Math.sin(Math.PI * Math.min(1, u + 0.2))), limb, index, rng() < 0.6 ? flush : tint());
      }
    }
  }
  return { stems, cards, limbs };
}
