// The buttresses of a rainforest tree: plates of wood a hand or two thick that
// stand out from the foot of its bole, as high as a room and higher.
//
// Columns spaced evenly round such a foot miss the crests and make a skirt of it.
// So they go where the plates are: one on every crest, two down either side of it
// to where the plate meets the bole, and the rest over the hollows between. Up
// the bole they go back to their even places, where the limbs look for them
// (skinAt in tree-mesh.js).
import { len, sub } from './vec3.js';
import { smoothstep } from './noise.js';

const TURN = Math.PI * 2;
const SIDE = [0.34, 0.035];   // how much of a crest's reach the columns beside it have

/**
 * `roots` where round the foot the plates stand (rootsOf in tree-mesh.js), `sides`
 * how many columns there are, `thick` metres from the middle of a plate to its side
 * where it leaves the bole. Null if there are too few columns to show any.
 */
export function platesOf(roots, sides, { thick = 0.2, zone }) {
  const crests = [...roots].sort((a, b) => a.at - b.at), n = crests.length, beside = sides >= n * 7 ? 2 : sides >= n * 5 ? 1 : 0;
  if (sides < n * 2) return null;
  const gap = (i, at) => (i + 1 < n ? at(i + 1) : at(0) + TURN) - at(i);
  // how many columns go into each hollow: at least those of the plates beside it, and one where there is none
  const least = Math.max(1, 2 * beside), spare = sides - n - n * least, wants = crests.map((_, i) => gap(i, (k) => crests[k].at) / TURN * spare), counts = wants.map((w) => least + Math.floor(w));
  const order = wants.map((w, i) => [w - Math.floor(w), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0, left = sides - n - counts.reduce((a, b) => a + b, 0); k < left; k++) counts[order[k % n][1]]++;
  const first = Math.round(crests[0].at / TURN * sides);

  // The columns of the ring `y` metres up: where round it each stands, and how much of a
  // crest it is, 0 to 1 and as strong as its root. `swing(root)` is how far round the crest
  // has gone by there, `reach` how far out the strongest stands, in radii of the bole (`radius`).
  return (y, swing, reach, radius) => {
    const at = (i) => crests[i].at + swing(crests[i]), fitted = 1 - smoothstep(zone * 0.55, zone * 0.95, y), angles = new Array(sides), shares = new Array(sides);
    let j = 0; const at0 = [];
    const put = (angle, share) => { const m = first + j++, even = m / sides * TURN; angles[m % sides] = even + (angle - even) * fitted; shares[m % sides] = share; };
    crests.forEach((root, i) => {
      const from = at(i), wide = gap(i, at), next = crests[(i + 1) % n], count = counts[i];
      const off = SIDE.map((share, k) => Math.min(wide * (k ? 0.4 : 0.22), (k ? thick * 1.5 : thick * 0.5) / (radius * (1 + reach * share)))).slice(beside === 1 ? 1 : 0, beside === 1 ? 2 : beside), edge = off.at(-1) ?? 0;
      const side = beside === 1 ? [SIDE[1]] : SIDE;
      // (no two crests stand as high at any height: each has bites and swells of its own)
      at0.push(first + j); put(from, root.strength * (1 + 0.1 * Math.sin(root.phase + y * 2.3)));
      for (let k = 1; k <= count; k++) {
        if (k <= beside) put(from + off[k - 1], root.strength * side[k - 1]);
        else if (k > count - beside) put(from + wide - off[count - k], next.strength * side[count - k]);
        else put(from + edge + (wide - 2 * edge) * (k - beside) / (count - 2 * beside + 1), 0);
      }
    });
    return { angles, shares, crests: at0 };
  };
}

// How far round the bark each column of a ring stands, 0 to 1. A crest keeps its place in
// the scan all the way down, or that would be sheared to threads where the plates run out;
// between two of them it lies as evenly over their flanks as over the hollow.
export function barkRound(points, crests) {
  const sides = points.length, round = new Array(sides + 1);
  crests.forEach((from, i) => {
    const to = crests[i + 1] ?? crests[0] + sides, arc = [0];
    for (let m = from; m < to; m++) arc.push(arc.at(-1) + len(sub(points[(m + 1) % sides], points[m % sides])));
    arc.forEach((a, k) => { if (k === to - from) return; const m = from + k, u = (from + (to - from) * a / arc.at(-1)) / sides; round[m % sides] = m < sides ? u : u - 1; });
  });
  round[sides] = round[0] + 1;
  return round;
}
