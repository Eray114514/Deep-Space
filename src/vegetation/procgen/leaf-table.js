// Where every sprig of a plant stands.
//
// Each card of a plant's near level is the picture of a sprig (leaf-sprig.js).
// Close by the sprig itself stands in its place, so the cards, the leaves and
// the compute pass that chooses between them (webgpu/world/leaf-sprigs.js) all
// read this one table: four texels of
//   where it leaves the wood, its length     the way it grows, its width (< 0: mirrored)
//   the way it faces, how much sky it has    the colour of its leaves, its lot
// in the plant's own metres. A lot below 0 is a card that stays a card. With
// the sky goes the way out of the bough it is part of, a byte to each number.
import * as THREE from '../../../vendor/three.core.js';

export const LEAF_TABLE_ROW = 256;

// a direction in two bytes, on an octahedron unfolded about +y
function octahedral([x, y, z]) {
  const s = Math.abs(x) + Math.abs(y) + Math.abs(z) || 1;
  let u = x / s, v = z / s;
  if (y < 0) [u, v] = [(1 - Math.abs(v)) * (u < 0 ? -1 : 1), (1 - Math.abs(u)) * (v < 0 ? -1 : 1)];
  return [u, v].map((c) => Math.round((c * 0.5 + 0.5) * 255));
}

/**
 * from: the first vertex of the cards, six to a card; cards: all cards of the
 * plant, list: those it wears, in the order they are meshed.
 * describe(card, index) gives { tone, open, out, lot }.
 */
export function leafTable(kind, from, cards, list, grow, describe) {
  const rows = Math.max(1, Math.ceil(list.length / LEAF_TABLE_ROW));
  const data = new Float32Array(LEAF_TABLE_ROW * rows * 16);
  const byPicture = [[], [], [], []];
  list.forEach((ci, id) => {
    const card = cards[ci], length = card.length * grow, { tone, open, out, lot } = describe(card, ci), [u, v] = octahedral(out);
    const base = card.centre.map((v, k) => v - card.axis[k] * length * 0.5);
    data.set([...base, length, ...card.axis, (card.flip ? -1 : 1) * card.width / card.length,
      ...card.face, Math.round(255 * open) + 256 * u + 65536 * v, ...tone, card.bough ? -1 : lot], id * 16);
    if (!card.bough) byPicture[card.cell % 4].push([...card.centre, length, lot, id, 0, 0]);
  });
  const texture = new THREE.DataTexture(data, LEAF_TABLE_ROW * 4, rows, THREE.RGBAFormat, THREE.FloatType);
  texture.name = `leaf table ${kind}`;
  texture.needsUpdate = true;
  let first = 0;
  const spans = byPicture.map((all) => { const span = [first, all.length]; first += all.length; return span; });
  return { kind, texture, from, count: list.length, spans, places: new Float32Array(byPicture.flat(2)) };
}
