// Sets the sprigs of a plant on its wood.
//
// A sprig stands where its card does, and a card was laid so as to fill the crown: made larger about its
// middle, along a shoot too thin to be drawn, or one of the six twigs a whole bough comes apart into. Its
// foot hung a hand's breadth from any branch, a stick with leaves in the air. So each keeps its tip and
// starts from the wood beside it instead, or from the twig of another that has found its own. High in a tree
// nobody stands beside them, and there they are left alone.
import { sprigWood } from './leaf-sprig.js';

const CELL = 0.25, STEPS = [0.015, 0.04, 0.09, 0.18, 0.34], MOST = 0.45, SUNK = 0.004, HIGH = 9;
const TWIG = { from: 0.05, step: 0.03 };      // of its length: where others may leave it, how closely it is followed

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const madd = (a, b, k) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

// (Ericson, Real-Time Collision Detection, 5.1.5)
function onTriangle(p, a, b, c) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return madd(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return madd(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 >= d3 && d5 >= d6) return madd(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
  const k = 1 / (va + vb + vc);
  return madd(madd(a, ab, vb * k), ac, vc * k);
}

// Places along the wood of a picture, in the lengths of its sprig
function placesOn(kind, cell) {
  const all = [];
  for (const line of sprigWood(kind, cell)) for (let i = 0; i + 1 < line.length; i++) {
    const way = sub(line[i + 1], line[i]), n = Math.max(1, Math.round(Math.hypot(...way) / TWIG.step));
    for (let k = 0; k < n; k++) { const p = madd(line[i], way, (k + 0.5) / n); if (p[1] > TWIG.from) all.push(p); }
  }
  return all;
}

const key = (x, y, z) => (x + 512) + (y + 512) * 1024 + (z + 512) * 1048576, cellOf = (v) => Math.floor(v / CELL);
class Cells {
  constructor() { this.map = new Map(); }
  put(low, high, thing) {
    const [a, b] = [low.map(cellOf), high.map(cellOf)];
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) { const k = key(x, y, z), list = this.map.get(k); if (list) list.push(thing); else this.map.set(k, [thing]); }
  }
  // every list of things that may be within `far` of a place
  *near(p, far) {
    const [a, b] = [p.map((v) => cellOf(v - far)), p.map((v) => cellOf(v + far))];
    for (let x = a[0]; x <= b[0]; x++) for (let y = a[1]; y <= b[1]; y++) for (let z = a[2]; z <= b[2]; z++) { const list = this.map.get(key(x, y, z)); if (list) yield list; }
  }
}

/** table: of leafTable (./leaf-table.js), changed in place; position, index: the mesh, of which all vertices before `table.from` are wood. `loose` is then how many found none. */
export function rootSprigs(table, position, index) {
  const { places, from } = table, data = table.texture.image.data, wood = new Cells(), twigs = new Cells(), count = places.length / 8;
  const at = (i) => [position[i * 3], position[i * 3 + 1], position[i * 3 + 2]];
  for (let i = 0; i < index.length; i += 3) {
    if (index[i] >= from || index[i + 1] >= from || index[i + 2] >= from) continue;
    if (position[index[i] * 3 + 1] > HIGH + 1) continue;
    const t = [at(index[i]), at(index[i + 1]), at(index[i + 2])];
    wood.put([0, 1, 2].map((k) => Math.min(t[0][k], t[1][k], t[2][k])), [0, 1, 2].map((k) => Math.max(t[0][k], t[1][k], t[2][k])), t);
  }
  const cells = table.spans.map((_, cell) => placesOn(table.kind, cell)), cellAt = (n) => table.spans.findIndex(([first, many]) => n >= first && n < first + many);
  let left = Array.from({ length: count }, (_, n) => { const o = places[n * 8 + 5] * 16; return { n, o, foot: [data[o], data[o + 1], data[o + 2]], long: data[o + 3], axis: [data[o + 4], data[o + 5], data[o + 6]] }; }).filter((s) => s.foot[1] < HIGH);
  const near = (s, step) => {
    let best = Math.min(step, MOST * s.long), found = null;
    for (const list of wood.near(s.foot, best)) for (const [a, b, c] of list) {
      const p = onTriangle(s.foot, a, b, c), d = Math.hypot(...sub(p, s.foot));
      if (d < best) { best = d; found = madd(p, norm(cross(sub(b, a), sub(c, a))), -SUNK); }
    }
    for (const list of twigs.near(s.foot, best)) for (const p of list) { const d = Math.hypot(...sub(p, s.foot)); if (d < best) { best = d; found = p; } }
    return found;
  };
  for (const step of STEPS) {
    // (the twigs found in one round carry others in the same)
    for (let again = true; again;) {
      again = false;
      left = left.filter((s) => {
        const found = near(s, step);
        if (!found) return true;
        stand(s, found);
        again = true;
        return false;
      });
    }
  }
  // A skirt of leaves that hangs well clear of any limb holds on to itself, the lower from the higher.
  let loose = 0;
  for (const s of left.sort((a, b) => b.foot[1] - a.foot[1])) { const found = near(s, STEPS.at(-1)); if (!found) loose++; stand(s, found ?? s.foot); }
  table.loose = loose;

  function stand({ n, o, foot, long, axis }, root) {
    const tip = madd(foot, axis, long), reach = sub(tip, root), way = norm(reach), length = Math.min(Math.hypot(...reach), long * 1.25);
    const face = [data[o + 8], data[o + 9], data[o + 10]], turned = norm(madd(face, way, -dot(face, way)));
    data.set([...root, length, ...way], o); data.set(turned, o + 8);
    places.set([...madd(root, way, length * 0.5), length], n * 8);
    // (as leafPose in webgpu/world/materials/leaf-wgsl.js lays them)
    const side = madd([0, 0, 0], norm(cross(way, turned)), data[o + 7]);
    for (const [x, y, z] of cells[cellAt(n)]) { const p = madd(madd(madd(root, side, x * length), way, y * length), turned, z * length); twigs.put(p, p, p); }
  }
}
