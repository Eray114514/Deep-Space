// What the damp grows on the trees of a rainforest. A bare bole of one grey is a
// cement post; there every one of them is dark and green to well over a man's
// height, stained by the water that runs down it and blotched with lichen, one in
// three is clothed in a climber's leaves half way up, ropes hang out of the crown
// to the ground, and ferns sit in the forks.
//
//   skin     the colour of the wood, place by place: no more than a tint, on every level
//   climber  its leaves lie against the bole; large patches of them are left from afar
//   ropes    lianas, from a limb to the ground, part of the way, or to another limb
//   curtain  creepers in full leaf that hang from the ends of the limbs, close beside one
//            another: what shuts the rim of a wood
//   ferns    rosettes on the great limbs and here and there on the bole (`fern`: how large
//            they are, and how light, beside a rainforest's)
//   beards   grey moss that hangs from the limbs in strands
//
// All of it is grown after the tree and from numbers of its own, so the tree is the
// same with and without it. `habit.dress` (./habits.js) says how much of each a kind has.
import { fbm3, smoothstep, vnoise3 } from './noise.js';
import { meshCards } from './tree-mesh.js';
import { GOLDEN_ANGLE, UP, add, cross, lerp3, len, madd, norm, perpendicular, rotate, scale, sub } from './vec3.js';
import { makeRng } from '../../rng.js';

const TURN = Math.PI * 2;
// Whole turns on from the strip of any bole: by this the tree material knows a rope, which has no plates to lay bark on
export const ROPE = -32;
// What a bark's own colour becomes under each, beside what it is
const MOSS = [0.39, 0.56, 0.27], LICHEN = [1.45, 1.6, 1.5], STAIN = [0.46, 0.46, 0.45];
const HUES = [[1, 1, 1], [1.06, 0.99, 0.92], [0.94, 1.02, 0.97], [1.03, 1, 0.94], [0.97, 1, 1.05]];
// What each level keeps of a climber's leaves, and how much larger it draws them
const KEEP = [[1, 1], [0.34, 1.75], [0.11, 3]];

export function growDress(plant, habit, { seed, variant = 0 }) {
  const D = habit.dress, rng = makeRng('tree-dress:' + seed), range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1;
  const trunk = plant.stems[0], life = habit.stage === 'tall' ? variant : habit.stage, grown = habit.stage === 'tall', bole = habit.bole * habit.height, sunk = -trunk.points[0][1];
  const dress = { cards: [], ropes: [], garlands: [], ferns: [], beards: [], skin: skinOf(D, trunk, rng, seed, D.pale?.[life]) };
  // the bole at height y: its middle, and how far from it the wood is towards `a`
  const at = (y) => trunk.at((y + sunk) / trunk.length), swell = (y) => 1 + habit.trunk.flare * (habit.trunk.roots?.swell ?? 0.2) * Math.pow(1 - smoothstep(-0.3, habit.trunk.roots?.height ?? 1.5, y), 2.4);
  const away = (a) => [Math.cos(a), 0, Math.sin(a)];
  const on = (y, a, over) => { const { point, radius } = at(y); return madd(point, away(a), radius * swell(y) + over); };
  const pick = () => { const r = rng(); return r < 0.4 ? 0 : r < 0.74 ? 1 : r < 0.96 ? 2 : 3; };
  const leaf = (list, base, axis, out, length, light, own) => {
    const face = norm(sub(out, scale(axis, out[0] * axis[0] + out[1] * axis[1] + out[2] * axis[2])), perpendicular(axis, 0)), centre = madd(base, axis, length * 0.5);
    list.push({ base, axis, face, length, width: length * 0.98, fold: 0.34, variant: pick(), flip: rng() < 0.5, cell: Math.floor(rng() * 4), centre, lay: true, light, shade: { centre: own, crown: own } });
  };

  if (D.climbed?.includes(life)) {
    const side = rng() * TURN, top = Math.max(range(2.4, 3.4), bole * range(0.46, 0.7)), vines = 4 + Math.floor(rng() * 2.99);
    for (let v = 0; v < vines; v++) {
      // each vine goes its own way up and stops where it has got to: no edge of the whole is straight
      const high = v ? Math.max(1.6, top * range(0.34, 0.96)) : top, turn = signed() * 0.05, path = [];
      let a = side + (v ? signed() * 1.5 : 0);
      for (let y = -0.3, k = 0; y < high; k++) { path.push({ y, a }); const step = 0.55 + 0.5 * rng(); a += (turn + signed() * 0.13) * step / Math.max(0.4, at(y).radius * 2); y += step; }
      const thick = range(0.014, 0.034), bends = path.filter((_, k) => k % 2 === 0 || k < 3);
      dress.ropes.push({ points: bends.map(({ y, a: b }, k) => on(y, b, thick * (0.4 + 0.5 * (k % 2)))), radii: bends.map((_, k) => thick * (1 - 0.6 * k / bends.length)), sides: 7, tone: [0.62, 0.56, 0.4] });
      const count = Math.round(high * D.leafy * Math.sqrt(at(1.3).radius / 0.5));
      for (let k = 0; k < count; k++) {
        // thin on the first metre or two, then close over the bark, larger the higher and the more light
        const t = Math.pow((k + rng()) / count, 0.86), y = 0.25 + (high - 0.25) * t, i = Math.min(path.length - 2, Math.max(0, path.findIndex((p) => p.y > y) - 1)), { radius } = at(y);
        const aside = (signed() + signed()) * (0.34 + 0.4 * Math.sin(Math.PI * Math.min(1, t * 1.25))), b = path[i].a + aside / radius, out = away(b), along = cross(UP, out);
        const size = (0.44 + 0.42 * smoothstep(0, 0.5, t)) * range(0.78, 1.25), roll = aside * 1.1 + signed() * 0.8, up = rng() < 0.72 ? 1 : -1;
        const axis = norm(add(add(scale(UP, up * Math.cos(roll)), scale(along, -Math.sin(roll))), scale(out, range(0.1, 0.55))));
        leaf(dress.cards, on(y, b, 0.03), axis, out, size, (0.62 + 0.3 * smoothstep(0.5, 7, y) + 0.16 * rng()) * (1 - 0.2 * Math.max(0, 1 - Math.abs(aside) * 2)), madd(at(y).point, UP, -0.2));
      }
    }
  }

  // limbs that would bear a rope or a fern, and where on them
  const limbs = plant.stems.filter((stem, i) => i && !stem.twig && !stem.merged && stem.order <= 2 && stem.radii[0] > 0.05 && stem.points[0][1] > bole * 0.8);
  const spot = (from, to, least) => { for (let k = 0; k < 24 && limbs.length; k++) { const stem = limbs[Math.floor(rng() * limbs.length)], here = stem.at(range(from, to)); if (here.radius > least) return here; } return null; };
  if (grown && D.ropes) {
    for (let k = 0, n = Math.round(range(D.ropes[0], D.ropes[1])); k < n; k++) {
      const from = spot(0.12, 0.7, 0.035); if (!from) break;
      const [x, y, z] = from.point, thick = k ? range(0.012, 0.03) : range(0.036, 0.06), other = k > 1 && rng() < 0.45 ? spot(0.1, 0.6, 0.04) : null, far = other && len(sub(other.point, from.point));
      const phase = rng() * TURN, sway = range(0.1, 0.24) * (k ? 1 : 1.5), points = [];
      if (other && far > 2.5 && far < 9) {
        const sag = range(0.28, 0.62) * Math.min(y, other.point[1]), n2 = 15;
        for (let i = 0; i <= n2; i++) { const t = i / n2, p = lerp3(from.point, other.point, t), s = Math.sin(Math.PI * t); points.push([p[0] + sway * s * Math.sin(phase + t * 9), p[1] - sag * (1 - (2 * t - 1) ** 2) ** 0.8, p[2] + sway * s * Math.cos(phase * 1.7 + t * 7)]); }
      } else {
        // to the ground and into it, or as far as it has got
        const end = k < 2 || rng() < 0.5 ? -1.1 : y * range(0.12, 0.55), foot = [x + signed() * 0.07 * y, end, z + signed() * 0.07 * y], n2 = Math.max(5, Math.round((y - end) / 1.35));
        for (let i = 0; i <= n2; i++) { const t = i / n2, p = lerp3(from.point, foot, t), h = y * t, s = Math.min(1, h * 0.4) * (0.5 + t); points.push([p[0] + sway * s * Math.sin(phase + h * 0.62), p[1], p[2] + sway * s * Math.cos(phase * 1.7 + h * 0.49)]); }
      }
      dress.ropes.push({ points, radii: points.map((_, i) => thick * (1 + 0.14 * Math.sin(phase + i * 1.9))), sides: thick > 0.03 ? 9 : 7, tone: k % 2 ? [0.66, 0.6, 0.46] : [0.52, 0.48, 0.38] });
      // leaves of its own hang on it, most of them up in the light
      for (let j = 0; j < D.garland; j++) {
        const t = 0.05 + 0.75 * rng() * rng(), i = Math.min(points.length - 2, Math.floor(t * (points.length - 1))), p = lerp3(points[i], points[i + 1], rng()), out = away(rng() * TURN), size = range(0.4, 0.75);
        leaf(dress.garlands, p, norm(add(scale(UP, -0.8), scale(out, range(0.2, 0.8)))), out, size, range(0.7, 1), madd(p, out, -0.5));
      }
    }
  }
  if (D.curtain) for (let k = 0, n = Math.round(range(D.curtain[0], D.curtain[1]) * (grown ? 1 : 0.5)); k < n; k++) {
    const from = spot(0.5, 0.98, 0.015); if (!from || from.point[1] < 2.2) continue;
    // (three to five from one place, each its own length)
    const run = norm([from.direction[0], 0, from.direction[2]], [1, 0, 0]);
    for (let v = 0, vines = 3 + Math.floor(rng() * 2.99); v < vines; v++) {
      const start = madd(from.point, run, signed() * 0.8), long = Math.min(start[1] - 0.3, start[1] * range(0.3, 1.05), 9), phase = rng() * TURN, sway = range(0.05, 0.16), steps = Math.max(4, Math.round(long / 1.1)), points = [];
      for (let i = 0; i <= steps; i++) { const h = long * i / steps, s = Math.min(1, h * 0.5); points.push([start[0] + sway * s * Math.sin(phase + h * 0.9), start[1] - h, start[2] + sway * s * Math.cos(phase * 1.7 + h * 0.7)]); }
      dress.ropes.push({ points, radii: points.map(() => 0.011), sides: 4, tone: [0.5, 0.5, 0.34] });
      for (let j = 0, leaves = Math.round(long * 3.4); j < leaves; j++) {
        // close together above and ragged below
        const t = Math.min(0.999, Math.pow((j + rng()) / leaves, 1.25)), i = Math.min(steps - 1, Math.floor(t * steps)), p = lerp3(points[i], points[i + 1], t * steps - i), out = away(rng() * TURN), size = range(0.42, 0.72) * (1 - 0.35 * t);
        leaf(dress.garlands, p, norm(add(scale(UP, -1), scale(out, range(0.15, 0.6)))), out, size, range(0.72, 1.02), madd(p, out, -0.4));
      }
    }
  }
  if (grown && D.ferns) for (let k = 0, n = Math.round(range(D.ferns[0], D.ferns[1])); k < n; k++) {
    // two of them low enough on the bole to be seen from beside it, the rest in the crown
    const low = k < 2; let base, axis;
    if (low) { const y = Math.min(bole * 0.8, range(3.2, 9)), a = rng() * TURN; base = on(y, a, -0.03); axis = norm(add(scale(UP, 0.8), scale(away(a), 0.75))); } else {
      const here = spot(0.04, 0.5, 0.07); if (!here) break;
      const out = norm(sub(UP, scale(here.direction, here.direction[1])), UP); base = madd(here.point, out, here.radius * 0.8); axis = norm(add(out, [signed() * 0.35, 0, signed() * 0.35]));
    }
    const stiff = !low && rng() < 0.45, size = stiff ? range(0.45, 0.75) : range(0.75, 1.25), count = stiff ? 11 : 9, start = rng() * TURN;
    for (let i = 0; i < count; i++) {
      const old = i / (count - 1), out = perpendicular(axis, start + i * GOLDEN_ANGLE), stand = (stiff ? 22 + 44 * old : 16 + 62 * old) * Math.PI / 180, path = [];
      let d = norm(add(scale(axis, Math.cos(stand)), scale(out, Math.sin(stand)))), p = base;
      const length = size * (D.fern?.[0] ?? 1) * range(0.8, 1.12), fall = (stiff ? 0.5 : 1.5) / 5;
      for (let q = 0; q <= 5; q++) { const across = norm(cross(d, UP), out); path.push({ p, d, side: across, up: cross(across, d) }); p = madd(p, d, length / 5); d = norm(add(d, scale(UP, -fall * (0.4 + 0.24 * q)))); }
      dress.ferns.push({ length, width: length * (stiff ? 0.12 : 0.21), variant: pick(), centre: path[3].p, light: (0.72 + 0.3 * (1 - old)) * (D.fern?.[1] ?? 1), blade: { shape: stiff ? 'lance' : 'frond', path, gutter: 0.35, curl: 0.25, wave: stiff ? 0 : 0.09, phase: rng() * 9, torn: [[], []], drops: [0] } });
    }
  }
  // The longest strands in the middle of each. A strand is a thread, thicker here and
  // thinner there, that never hangs straight: a few slivers, one below another.
  if (grown && D.beards) for (let k = 0, n = Math.round(range(D.beards[0], D.beards[1])); k < n; k++) {
    const here = spot(0.12, 0.96, 0.022); if (!here) break;
    const run = norm([here.direction[0], 0, here.direction[2]], [1, 0, 0]), strands = 44 + Math.floor(rng() * 23), long = Math.min(range(0.55, 1.4) * (here.point[1] > 4.5 ? 1.4 : 0.9), (here.point[1] - 2.3) / 1.1), wide = range(0.08, 0.36);
    // (none down where a man walks into them)
    for (let i = 0; long > 0.3 && i < strands; i++) {
      const s = 2 * (i + rng()) / strands - 1, length = long * (1 - 0.72 * s * s) * range(0.4, 1.1), a = rng() * TURN, light = range(0.6, 1.2), pieces = Math.max(1, Math.round(length / 0.32)), run_ = length / pieces;
      let p = add(madd(here.point, run, s * wide), [signed() * 0.04, -here.radius * 0.6, signed() * 0.04]);
      for (let k = 0; k < pieces; k++) {
        const side = away(a + 2.1 * k), path = [], top = p;
        for (let q = 0; q <= 3; q++) { const d = norm([0.24 * Math.sin(a * 3 + 1.1 * (3 * k + q)), -1, 0.24 * Math.cos(a * 5 + 0.9 * (3 * k + q))]); path.push({ p, d, side, up: norm(cross(side, d)) }); p = madd(p, d, 1.12 * run_ / 3); }
        dress.beards.push({ length: 1.12 * run_, width: range(0.005, 0.014) * (1 - 0.35 * k / pieces), variant: 0, centre: path[1].p, light, blade: { shape: 'reed', path, gutter: 0.2, curl: 0.3, wave: 0.14, phase: rng() * 9, torn: [[], []], drops: [0] } });
        // (each begins a little above where the last one ends)
        p = madd(top, norm(sub(p, top)), run_);
      }
    }
  }
  return dress;
}

// The bark's tint at a place: moss from the ground up, higher on the side the damp
// comes from and in the hollows of the foot, dark runs of water down the bole, lichen in
// blotches where it dries, and moss again along the top of every limb.
function skinOf(D, trunk, rng, seed, pale) {
  const n = seed % 9973, turn = HUES[Math.floor(rng() * HUES.length)], hue = turn.map((v, k) => v * (D.hue?.[k] ?? 1)), bright = pale ?? D.tone[0] + (D.tone[1] - D.tone[0]) * rng();
  const own = hue.map((v) => v * bright), damp = rng() * TURN, high = D.moss * (0.7 + 0.7 * rng()) * (pale ? 0.55 : 1), blotch = 0.1 + 0.16 * rng(), wet = 0.5 + 0.5 * rng(), side = [Math.cos(damp), Math.sin(damp)];
  const mix = (from, to, t) => from.map((v, k) => v + (to[k] * (D.hue?.[k] ?? 1) * (0.4 + 0.6 * bright) - v) * t);
  return (q, out, stem) => {
    const [x, y, z] = q;
    if (stem.prop) {
      // Roots that stand in water: bare and dark where the floods reach, and over
      // that a rug of moss along whatever of them lies level
      const rug = smoothstep(-0.05, 0.5, out[1] + 0.35 * vnoise3(x * 2.3, y * 2.3, z * 2.3, n + 5)) * smoothstep(0.35, 0.8, y + 0.3 * vnoise3(x * 1.1, 3, z * 1.1, n + 7)) * (1 - 0.6 * smoothstep(2.6, 6, y));
      return mix(mix(own, STAIN, 0.45 + 0.4 * (1 - smoothstep(0.5, 1.6, y))), MOSS, 0.9 * rug);
    }
    if (stem !== trunk) return mix(own, MOSS, 0.75 * smoothstep(0.1, 0.8, out[1]) * smoothstep(-0.2, 0.35, vnoise3(x * 0.7, y * 0.7, z * 0.7, n + 5) + 0.15));
    const facing = 0.5 + 0.5 * (out[0] * side[0] + out[2] * side[1]);
    const cover = 1 - y / (high * (0.45 + 0.9 * facing)) + 0.8 * fbm3(x * 0.8, y * 0.5, z * 0.8, 2, n + 11) + 0.6 * vnoise3(x * 3.3, y * 1.7, z * 3.3, n + 17);
    const moss = smoothstep(0.1, 0.46, cover) * (0.8 + 0.2 * vnoise3(x * 4.1, y * 3.1, z * 4.1, n + 19));
    // (as wide as a hand or an arm, and metres long)
    const run = smoothstep(0.12, 0.5, vnoise3(out[0] * 4.6, y * 0.13 + 3, out[2] * 4.6, n + 23) + 0.35 * vnoise3(out[0] * 11, y * 0.3, out[2] * 11, n + 29)) * wet;
    const spots = smoothstep(blotch, blotch + 0.16, fbm3(x * 1.5, y * 1.05, z * 1.5, 2, n + 41)) * smoothstep(0.6, 3.5, y);
    return mix(mix(mix(own, LICHEN, D.lichen * spots), STAIN, 0.8 * run), MOSS, moss);
  };
}

/**
 * Adds a tree's dress to one level of it (0 near, 1 mid, 2 far). `sprigs` and `boughs` are the
 * cells of the climber's leaves in the atlas and `leaf` their colour, `blade` what the ferns are
 * cut from (./blade-grower.js), `wood(p, stem)` the colour of the bark and `bark` the size of its scan.
 */
export function meshDress(builder, dress, { level, sprigs, boughs, leaf, blade, wood, bark }) {
  const fine = level === 0, [keep, grow] = KEEP[level], every = 1 / keep, some = [];
  for (let k = 0; k < dress.cards.length; k += every) some.push(Math.floor(k));
  const own = [[0.86, 0.94, 0.9], [1, 1, 1], [1.14, 1.08, 0.94], [1.3, 1.12, 0.8]];
  const color = (list) => (card, ci, t) => { const m = own[list[ci].variant], k = list[ci].light * (0.74 + 0.36 * t); return [leaf[0] * m[0] * k, leaf[1] * m[1] * k, leaf[2] * m[2] * k]; };
  if (some.length) meshCards(builder, dress.cards, { cells: fine ? sprigs : boughs, boughs, folded: fine, grow, normals: fine ? 0.45 : 0.75, upright: 0, color: color(dress.cards) }, some);
  if (!fine) return;
  for (const list of [dress.garlands, dress.ferns]) meshCards(builder, list, { cells: sprigs, boughs, folded: true, grow: 1, normals: 0.5, color: color(list), blade });
  if (dress.beards.length) {
    const pale = 0.34 * leaf[0] + 0.52 * leaf[1] + 0.14 * leaf[2], grey = [0.80 * pale, 0.86 * pale, 0.84 * pale];
    meshCards(builder, dress.beards, { cells: sprigs, boughs, folded: true, grow: 1, normals: 0.5, color: (card, ci, t) => grey.map((v) => v * dress.beards[ci].light * (0.72 + 0.42 * t)), blade });
  }
  for (const rope of dress.ropes) tube(builder, rope, wood, bark);
}

function tube(builder, { points, radii, sides, tone }, wood, bark) {
  const first = builder.count, last = points.length - 1, round = TURN * radii[0], squeeze = Math.max(0.12, round / bark.width), stem = { order: 3, tone };
  let side = null, run = 0;
  points.forEach((p, i) => {
    const d = norm(sub(points[Math.min(last, i + 1)], points[Math.max(0, i - 1)])); side = side ? norm(sub(side, scale(d, side[0] * d[0] + side[1] * d[1] + side[2] * d[2])), perpendicular(d, 0)) : perpendicular(d, 0);
    if (i) run += len(sub(p, points[i - 1]));
    const c = wood(p, stem);
    for (let j = 0; j <= sides; j++) { const out = rotate(side, d, j / sides * TURN); builder.vertex(madd(p, out, radii[i]), out, ROPE - 1 - j / sides, run / (bark.length * squeeze), c); }
  });
  for (let i = 0; i < last; i++) for (let j = 0; j < sides; j++) { const a = first + i * (sides + 1) + j, b = a + 1, c = a + sides + 2, d = a + sides + 1; builder.idx.push(a, c, b, a, d, c); }
}
