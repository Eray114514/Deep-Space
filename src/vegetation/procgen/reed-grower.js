// Reeds: canes as thick as a pencil and higher than a man's reach, close together
// out of the mud, their feet in the water. The leaves come off a cane in two rows,
// but turn on their sheaths, and the wind has swung them all to one side of it,
// where they hang like pennants; over them nods a loose head of silk.
//
// The leaves are blades (./blade-grower.js). A head is a few sprigs of the finest
// needles there are, laid along one another in a colour of their own (`hue`): seen
// against the light the hairs of it are what shines.
//
// `crown.reeds` of a habit:
//   count    canes, the least and the most, no further `apart` in metres than that
//   tall     how tall a cane is as a share of the height, the least and the most
//   lean     degrees they lean to the lee (+x), and `splay` away from each other
//   nod      degrees more that the top gives, under its head and the wind
//   leaves   to a cane, the least and the most, from the share `bare` of it upward
//   swing    degrees to either side of the lee that a leaf points
//   stand    degrees off upright of the highest leaf and the lowest
//   arch     degrees it bends on its way to the tip, likewise
//   flower   the share of canes with a head, `head` its metres, the least and the most
//   straw    the share of canes that are last year's: dry, and most of their leaves gone
//   silk     the colours of a head, fresh and old
import { Stem } from './stem.js';
import { bladePath } from './blade-grower.js';
import { GOLDEN_ANGLE, UP, across, add, cross, madd, norm, rotate, scale } from './vec3.js';

const DEG = Math.PI / 180;
const JOINTS = [0, 0.52, 0.80, 1];   // of a cane, as shares of its length
const mix = (a, b, t) => a + (b - a) * t;
// one head is paler than the next, or browner: never green, nor pink
const silk = (c, pale, warm, red) => [c[0] * pale * (1 + warm + red), c[1] * pale, c[2] * pale * (1 - warm)];

export function growReeds(habit, rng, { sink = 0.14 } = {}) {
  const range = (a, b) => a + (b - a) * rng(), signed = () => rng() * 2 - 1;
  const { reeds } = habit.crown, leaves = habit.leaves, H = habit.height, stems = [], cards = [];
  const push = (points, order, parent, parentArc, limb, radii, extra) => {
    stems.push(Object.assign(new Stem(points, order, parent, parentArc), { limb, radii, live: true, ...extra }));
    if (parent >= 0) stems[parent].children.push(stems.length - 1);
    return stems.length - 1;
  };
  const r0 = habit.trunk.radius, total = leaves.variants.reduce((a, b) => a + b, 0), tint = () => { let pick = rng() * total, v = 0; while (v < leaves.variants.length - 1 && pick >= leaves.variants[v]) { pick -= leaves.variants[v]; v++; } return v; };
  push([[0, -sink, 0], [0, -sink * 0.7, 0], [0, -sink * 0.4, 0], [0, -0.02, 0]], 0, -1, 0, -1, [r0, r0, r0 * 0.8, r0 * 0.5]);

  const n = Math.round(range(reeds.count[0], reeds.count[1])), turn = rng() * 7;
  for (let i = 0; i < n; i++) {
    // ---- the cane ----
    const at = turn + i * GOLDEN_ANGLE + signed() * 0.5, out = Math.sqrt((i + 0.5) / n), away = reeds.apart * out * range(0.8, 1.15), old = rng() < reeds.straw;
    const length = H * range(reeds.tall[0], reeds.tall[1]) * (1.04 - 0.16 * out * out), flowers = rng() < reeds.flower * (length > H * 0.62 ? 1 : 0.3), give = (reeds.nod * range(0.5, 1.4)) * DEG;
    const first = norm([Math.sin(reeds.lean * DEG * range(0.4, 1.5)) + Math.cos(at) * Math.sin(reeds.splay * out * DEG) + signed() * 0.04, 1, Math.sin(at) * Math.sin(reeds.splay * out * DEG) + signed() * 0.05]);
    const lee = norm([1, 0, signed() * 0.35]), hinge = norm(cross(UP, lee)), points = [[Math.cos(at) * away, -sink, Math.sin(at) * away]];
    // (in no more pieces than it takes to bend: each has to be paid for out of the budget of its clump, and a
    // cane there is nothing left for leaves its leaves and its head in the air)
    for (let k = 1; k < JOINTS.length; k++) points.push(madd(points[k - 1], rotate(first, hinge, give * ((JOINTS[k - 1] + JOINTS[k]) / 2) ** 2.6), (length + sink) * (JOINTS[k] - JOINTS[k - 1])));
    const girth = reeds.girth * range(0.8, 1.2), index = push(points, 1, 0, 0, i, points.map((_, k) => girth * (1 - 0.62 * JOINTS[k])), { apart: true, tone: old ? reeds.dryCane : reeds.cane, mark: -(old ? 80 : 16) - 4 * (i & 15) + 0.05 }), stem = stems[index];

    // ---- its leaves ----
    const count = Math.round(range(reeds.leaves[0], reeds.leaves[1]) * (old ? 0.4 : 1) * (0.55 + 0.45 * length / H));
    for (let j = 0; j < count; j++) {
      const t = mix(reeds.bare, 0.97, (j + range(0.2, 0.8)) / count), low = 1 - t, here = stem.at(t), own = signed() * reeds.swing * DEG + (j % 2 ? 0.3 : -0.3);
      const stand = mix(reeds.stand[0], reeds.stand[1], low) * range(0.8, 1.2) * DEG, way = norm(add([Math.cos(own) * Math.sin(stand), Math.cos(stand), Math.sin(own) * Math.sin(stand)], scale(here.direction, 0.25)));
      const long = leaves.size * range(0.76, 1.16) * mix(0.8, 1.05, Math.sin(Math.PI * Math.min(1, 0.25 + 0.75 * t))), path = bladePath(here.point, way, long, { roll: signed() * leaves.roll, turn: signed() * 0.5, arch: mix(reeds.arch[0], reeds.arch[1], low) * range(0.5, 1.05) * DEG });
      const dry = old ? range(0.5, 0.8) : low > 0.6 && rng() < 0.35 ? range(0.3, 0.6) : 0;
      // last to go is what holds it up: a dead one hangs down its cane
      if (dry) {
        const chance = (k) => ((Math.imul(i * 97 + j * 13 + k + 1, 2654435761) >>> 0) % 1009) / 1008, limp = 1.75 + 0.7 * chance(0), down = norm(add([Math.cos(own) * Math.sin(limp), Math.cos(limp), Math.sin(own) * Math.sin(limp)], scale(here.direction, -0.1)));
        path.splice(0, path.length, ...bladePath(here.point, down, long, { roll: 1.8 * chance(1) - 0.9, turn: 3 * chance(2) - 1.5, arch: 0.9 }));
      }
      cards.push({
        base: here.point, axis: norm(add(path.at(-1).p, scale(here.point, -1)), way), face: path[4].up, length: long, width: long * leaves.width * range(0.8, 1.2), fold: 0, variant: tint(), cell: 0, flip: false,
        centre: path[4].p, limb: i, stem: index, cane: stem, ...(dry ? { dry } : {}),
        blade: { shape: 'pennant', lot: i * 5 + j * 3, path, torn: [[], []], gutter: 0.34, curl: 0.2, wave: 0.03, phase: rng() * 50, drops: [0] },
      });
    }

    // ---- and its head ----
    if (!flowers) continue;
    const age = old ? 1 : rng() ** 1.4, hue = reeds.silk[0].map((v, k) => mix(v, reeds.silk[1][k], age)), size = range(reeds.head[0], reeds.head[1]), top = stem.at(1), droop = range(0.2, 0.9);
    for (let k = 0; k < 3; k++) {
      // one goes on along the cane, the others hang off it to the lee, each lower than the last
      const angle = k ? signed() * 1.1 : 0, up = madd(top.point, top.direction, size * (k ? 0.10 * (3 - k) : -0.04)), axis = norm(add(add(scale(top.direction, k ? 0.8 : 1), [Math.cos(angle) * (0.25 + 0.42 * k * droop), 0, Math.sin(angle) * (0.25 + 0.4 * k * droop)]), [0, -0.26 * k * droop, 0]));
      const long = size * (k ? range(0.62, 0.86) : 1);
      cards.push({ base: up, axis, face: across([signed(), 0.6, signed()], axis), length: long, width: long * range(0.32, 0.44), fold: 0.5, variant: 1, cell: Math.floor(rng() * 4), flip: rng() < 0.5, centre: madd(up, axis, long * 0.5), limb: i, stem: index, cane: stem, hue: silk(hue, range(0.86, 1.14), range(-0.05, 0.05), range(-0.02, 0.02)), mark: 8 });
    }
  }
  return { stems, cards, limbs: n };
}
