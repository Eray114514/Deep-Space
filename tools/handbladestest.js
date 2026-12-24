// The leaves within reach (src/vegetation/procgen/hand-blades.js) close up into the
// strips of the near mesh: at the end of that every triangle lies on it, and whatever
// has none there is gone. Before it, each leaf is a sound one: joined up, finite, round.
// The broad weeds between them (hand-weeds.js) lie down on its flat leaves in the same way.
import assert from 'node:assert/strict';
import { makeRng } from '../src/rng.js';
import { buildMeadowPatch } from '../src/vegetation/procgen/meadow.js';
import { buildPlumePatch } from '../src/vegetation/procgen/plume-grass.js';
import { HAND_ROW, HAND_ROWS } from '../src/vegetation/procgen/hand-blades.js';
import { GRASS_LOD } from '../src/vegetation/grass-lod.js';

const LEAF = HAND_ROW * 256, look = { flower: 'daisy', accent: null, tint: [0.1, 0.2, 0.05] };
const area = (P, a, b, c) => {
  const u = [0, 1, 2].map((k) => P[3 * b + k] - P[3 * a + k]), v = [0, 1, 2].map((k) => P[3 * c + k] - P[3 * a + k]);
  return 0.5 * Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]);
};
const less = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// how far a point is from a triangle
const gap = (p, [a, b, c]) => {
  const u = less(b, a), v = less(c, a), w = less(p, a), uu = dot(u, u), uv = dot(u, v), vv = dot(v, v), wu = dot(w, u), wv = dot(w, v), d = uu * vv - uv * uv;
  const s = (vv * wu - uv * wv) / d, t = (uu * wv - uv * wu) / d, on = (e, f) => { const l = less(f, e), k = Math.min(1, Math.max(0, dot(less(p, e), l) / dot(l, l))); return Math.hypot(...less(p, e.map((x, i) => x + k * l[i]))); };
  if (d > 0 && s >= 0 && t >= 0 && s + t <= 1) return Math.hypot(...less(p, a.map((x, i) => x + s * u[i] + t * v[i])));
  return Math.min(on(a, b), on(b, c), on(c, a));
};
const ripe = (set) => { let step; do step = set.hand.next(); while (!step.done); return { ...set, leaves: step.value }; };
const three = ({ array, itemSize }) => (itemSize === 3 ? array : Float32Array.from({ length: array.length / 4 * 3 }, (_, i) => array[4 * Math.floor(i / 3) + i % 3]));

for (const breed of ['meadow', 'dry', 'verge', 'tall', 'fescue', 'bunch', 'sedge', 'moor', 'heather', 'silver']) {
  const grow = () => ripe(breed === 'silver' ? buildPlumePatch(makeRng(breed), 'near', [1, 1, 1]) : buildMeadowPatch(makeRng(breed), breed, 'near', look));
  const { grass, leaves: grown } = grow(), twice = grow().leaves;
  for (const level of [0, 1]) {
    const grassHand = grown[level], again = twice[level], count = grassHand.attributes.position.count;
    for (const name of ['position', 'normal', 'color', 'lodPosition', 'lodNormal', 'lodColor', 'bladeSide']) {
      const { array } = grassHand.attributes[name];
      assert.equal(array.length, grassHand.attributes[name].itemSize * count);
      assert.ok(array.every(Number.isFinite), `${breed} ${level}: ${name} is finite`);
      assert.deepEqual(array, again.attributes[name].array, `${breed} ${level}: ${name} is grown the same twice`);
    }
    const index = grassHand.index.array, code = grassHand.attributes.lodNormal.array, side = grassHand.attributes.bladeSide.array;
    const weed = (i) => code[4 * i + 3] >= LEAF && side[4 * i + 3] >= 2, leaf = (i) => code[4 * i + 3] >= LEAF && !weed(i);
    for (const i of index) assert.ok(i < count);
    // where it ends is the near mesh: as much of it, no more, and in the same place
    const end = three(grassHand.attributes.lodPosition), P = grassHand.attributes.position.array, Q = grass.attributes.position.array, J = grass.index.array;
    const seen = P.map((v, k) => (k % 3 === 1 ? Math.max(v, 0) : v));   // (their feet are in the soil)
    let shut = 0, strips = 0, open = 0;
    for (let i = 0; i < index.length; i += 3) if (leaf(index[i])) { shut += area(end, index[i], index[i + 1], index[i + 2]); open += area(seen, index[i], index[i + 1], index[i + 2]); }
    for (let i = 0; i < grassHand.userData.strips; i += 3) strips += area(Q, J[i], J[i + 1], J[i + 2]);
    // (more rows go round the twist of a strip than its own two triangles do)
    assert.ok(Math.abs(shut / strips - 1) < 0.06, `${breed} ${level}: the closed leaves cover the strips, ${shut} for ${strips}`);
    assert.ok(open / strips > 0.6 && open / strips < 1.8, `${breed} ${level}: the open ones have about as much to show, ${(open / strips).toFixed(2)}`);
    const strip = new Set(); for (let i = 0; i < grassHand.userData.strips; i++) strip.add([0, 1, 2].map((k) => Q[3 * J[i] + k].toFixed(5)).join());
    const met = new Set(); for (let i = 0; i < count; i++) if (leaf(i)) met.add([0, 1, 2].map((k) => end[3 * i + k].toFixed(5)).join());
    assert.ok([...strip].filter((p) => !met.has(p)).length <= 0.002 * strip.size, `${breed} ${level}: every corner of a strip is hit`);
    // the weeds end on the flat leaves of that mesh, or shut on a point of one (a tooth or a lobe may lap over the next)
    const flat = []; let floor = 0, laid = 0, off = 0;
    for (let i = grassHand.userData.strips; i < J.length; i += 3) { floor += area(Q, J[i], J[i + 1], J[i + 2]); flat.push([0, 1, 2].map((k) => [0, 1, 2].map((n) => Q[3 * J[i + k] + n]))); }
    for (let i = 0; i < index.length; i += 3) if (weed(index[i])) laid += area(end, index[i], index[i + 1], index[i + 2]);
    for (let i = 0; i < count; i++) if (weed(i)) { const p = [0, 1, 2].map((k) => end[3 * i + k]); off = Math.max(off, Math.min(...flat.map((t) => gap(p, t)))); }
    if (laid) assert.ok(Math.abs(laid / floor - 1) < 0.18, `${breed} ${level}: the closed weeds cover the flat leaves, ${laid} for ${floor}`);
    assert.ok(off < 2e-4, `${breed} ${level}: a closed weed is ${off} m off the near mesh`);
    // a leaf runs from its foot to its tip, and turns by little from row to row
    let run = [], leaves = 0; const sharp = [];
    for (let i = 0; i < count; i++) if (leaf(i)) {
      const row = Math.floor(code[4 * i + 3] / 256) - HAND_ROW; assert.ok(row <= HAND_ROWS);
      run.push([row, i]); if (row < HAND_ROWS) continue;
      leaves++; assert.equal(run[0][0], 0); for (let k = 1; k < run.length; k++) assert.ok(run[k][0] >= run[k - 1][0]);
      const middle = []; for (let k = 0; k + 1 < run.length; k += 2) middle.push([0, 1, 2].map((n) => (P[3 * run[k][1] + n] + P[3 * run[k + 1][1] + n]) / 2)); middle.push([0, 1, 2].map((n) => P[3 * i + n]));
      for (let k = 1; k < middle.length - 1; k++) { const [u, v] = [k, k + 1].map((n) => middle[n].map((x, q) => x - middle[n - 1][q])); sharp.push(Math.acos(Math.min(1, u.reduce((s, x, q) => s + x * v[q], 0) / Math.hypot(...u) / Math.hypot(...v))) * 180 / Math.PI); }
      run = [];
    }
    sharp.sort((a, b) => a - b); assert.ok(leaves > 100); assert.ok(sharp[sharp.length >> 1] < (level ? 30 : 16), `${breed} ${level}: the corners of a leaf are ${sharp[sharp.length >> 1].toFixed(1)} degrees`);
    assert.ok(index.length / 3 < (level ? 4300 : 12500), `${breed} ${level}: ${index.length / 3} triangles`);
  }
}
assert.ok(GRASS_LOD.palm < GRASS_LOD.hand * GRASS_LOD.band && GRASS_LOD.hand < GRASS_LOD.near * GRASS_LOD.band, 'one reduction is over before the next begins');
console.log('the leaves within reach close up into the near mesh');
