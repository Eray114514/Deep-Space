// Where every sprig of a plant stands.
//
// Each card of a plant's nearer levels is the picture of a sprig (leaf-sprig.js).
// Close by the sprig itself stands in its place, so the cards, the leaves and
// the compute pass that chooses between them (webgpu/world/leaf-sprigs.js) all
// read this one table: four texels of
//   where it leaves the wood, its length     the way it grows, its width (< 0: mirrored)
//   the way it faces, how much sky it has    the colour of its leaves, its lot
// in the plant's own metres. With the sky goes the way out of the bough it is
// part of, a byte to each number.
//   A card that fills the shade of a crown is the picture of a whole bough. At
// arm's length, on a sapling, that is a black board, so there it comes apart
// into twigs: rows behind those of the cards, that no card answers to. The lot
// of a bough is 1 below that of a sprig, that of its twigs 2.
import * as THREE from '../../../vendor/three.core.js';

export const LEAF_TABLE_ROW = 256;

const add = (a, b, k) => a.map((v, i) => v + b[i] * k);
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
// Two twigs one behind the other are the branch, and four leave it to either
// side, each half as long as the bough (as the picture was put together too).
const TWIGS = [[0, 0], [0.47, 0], [0.13, 1], [0.27, -1], [0.44, 1], [0.6, -1]];
function twigsOf(card, length, lot) {
  const { axis } = card, face = norm(add(card.face, axis, -card.face.reduce((s, v, k) => s + v * axis[k], 0))), side = cross(face, axis);
  const base = add(card.centre, axis, -length * 0.5), wide = Math.min(1, card.width / card.length);
  return TWIGS.map(([t, hand], k) => {
    const own = (i) => (lot * 97.31 + k * 0.618034 + i * 0.414214) % 1 - 0.5, long = length * (0.52 + 0.1 * own(0));
    const turn = hand * (0.75 + 0.35 * own(1)) * wide + 0.16 * own(2), lift = 0.7 * own(3) * (hand ? 1 : 0.3), roll = 1.1 * own(4);
    const way = norm(add(add(axis.map((v) => v * Math.cos(turn)), side, Math.sin(turn)), face, lift));
    const up = norm(add(face, way, -face.reduce((s, v, i) => s + v * way[i], 0))), out = norm(add(up.map((v) => v * Math.cos(roll)), cross(way, up), Math.sin(roll)));
    return { base: add(base, axis, t * length), length: long, axis: way, face: out, cell: (card.cell + k) % 4, flip: (k & 1) === Number(Boolean(card.flip)) };
  });
}

// a direction in two bytes, on an octahedron unfolded about +y
function octahedral([x, y, z]) {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / s, v = z / s;
  if (y < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
  return [u, v].map((c) => Math.round((c * 0.5 + 0.5) * 255));
}

const PICTURE = 2;      // the lot of a card that no leaves stand for (leafIsReal in webgpu/world/materials/leaf-wgsl.js)

/**
 * from: the first vertex of the cards, `corners` to a card; cards: all cards of the
 * plant, list: those it wears, in the order they are meshed.
 * describe(card, index) gives { tone, open, out, lot }.
 */
export function leafTable(kind, from, corners, cards, list, grow, describe) {
  // (the middle level is never that close)
  const apart = corners === 6, twigs = apart ? TWIGS.length * list.filter((ci) => cards[ci].bough).length : 0;
  const rows = Math.max(1, Math.ceil((list.length + twigs) / LEAF_TABLE_ROW));
  const data = new Float32Array(LEAF_TABLE_ROW * rows * 16);
  const byPicture = [[], [], [], []];
  let next = list.length;
  list.forEach((ci, id) => {
    const card = cards[ci], length = card.length * grow, wide = card.width / card.length, { tone, open, out, lot } = describe(card, ci), [u, v] = octahedral(out);
    const put = (row, base, long, axis, flip, face, tone, lot) => data.set([...base, long, ...axis, (flip ? -1 : 1) * wide,
      ...face, Math.round(255 * open) + 256 * u + 65536 * v, ...tone, lot], row * 16);
    put(id, add(card.centre, card.axis, -length * 0.5), length, card.axis, card.flip, card.face, tone, card.hue ? PICTURE : card.bough ? lot - 1 : lot);
    // (petals are no leaves: they stay as they are)
    if (card.hue) return;
    if (!card.bough) byPicture[card.cell % 4].push([...card.centre, length, lot, id, 0, 0]);
    else if (apart) for (const twig of twigsOf(card, length, lot)) {
      put(next, twig.base, twig.length, twig.axis, twig.flip, twig.face, describe({ ...card, cell: twig.cell }, ci).tone, lot - 2);
      byPicture[twig.cell].push([...add(twig.base, twig.axis, twig.length * 0.5), twig.length, lot - 2, next++, 0, 0]);
    }
  });
  const texture = new THREE.DataTexture(data, LEAF_TABLE_ROW * 4, rows, THREE.RGBAFormat, THREE.FloatType);
  texture.name = `leaf table ${kind}`;
  texture.needsUpdate = true;
  let first = 0;
  const spans = byPicture.map((all) => { const span = [first, all.length]; first += all.length; return span; });
  return { kind, texture, from, corners, count: list.length, spans, places: new Float32Array(byPicture.flat(2)) };
}
