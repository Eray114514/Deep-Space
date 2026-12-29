// What the ground piles against a stone (src/ground-heaps.js) has no edge that
// stands off the ground, no face turned away from the eye and no gap behind the
// stone's ragged foot that one could look into. Where stones lie close the ground
// goes over from one heap to the next with no crease. And a pebble that the ground
// cuts is closed below. The scanned stones, where they are to be had, show that a
// heap stays a low skirt and does not bury them. No browser.
//   node tools/groundheaptest.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GRAIN, GroundHeaps, heapOf, joined, layHeap, lieOf, turfOf, Under } from '../src/ground-heaps.js';
import { packGroundLayout } from '../src/webgpu/world/ground-surface.js';
import { coarseness, feet, FOOT_ROWS, FOOT_SLOTS, lieAt, turfHeaps, TURF_SIDE } from '../src/ground-feet.js';
import { directionToCubeFaceUV } from '../src/quadtree.js';
import { packCover, packGround, unpackGround } from '../src/rock-lanes.js';
import { SEAT } from '../src/rock-placement.js';
import { domeOf, STONE_WORDS, unpackStones } from '../src/shingle-bed.js';
import { scannedStones } from './scanned-stones.mjs';

const R = 2.5e6, N = 64, CELL = 3.6;
// One tile of ground, as the quadtree holds it: a hillside with humps in it.
const up0 = new THREE.Vector3(0.77, -0.13, 0.62).normalize(), east = new THREE.Vector3(-up0.y, up0.x, 0).normalize(), north = new THREE.Vector3().crossVectors(up0, east);
const groundOf = (tilt, humps) => (x, z) => tilt * x + humps * (Math.sin(x * 0.21) * Math.cos(z * 0.17) + 0.4 * Math.sin(z * 0.6 + 1));
function tile(height) {
  // (the face's own chart, found by asking for it: a square of it about the place)
  const at = directionToCubeFaceUV(up0, {}), { face } = at, u = at.u, v = at.v, half = N * CELL / 2 / R, uv = (dir) => { const c = directionToCubeFaceUV(dir, {}); return [c.u, c.v]; };
  const step = 1e-5, e = uv(up0.clone().addScaledVector(east, step).normalize()), n = uv(up0.clone().addScaledVector(north, step).normalize());
  const a = (e[0] - u) / step, b = (n[0] - u) / step, c = (e[1] - v) / step, d = (n[1] - v) / step, det = a * d - b * c, span = half * Math.max(Math.hypot(a, b), Math.hypot(c, d));
  const count = (N + 1) ** 2, position = new Float32Array(count * 3), normal = new Float32Array(count * 3), centre = up0.clone().multiplyScalar(R), p = new THREE.Vector3(), rise = (x, z) => height(x, z);
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
    const du = (i / N * 2 - 1) * span, dv = (j / N * 2 - 1) * span, x = (d * du - b * dv) / det * R, z = (a * dv - c * du) / det * R, k = j * (N + 1) + i;
    p.copy(up0).addScaledVector(east, x / R).addScaledVector(north, z / R).normalize().multiplyScalar(R + rise(x, z)).sub(centre).toArray(position, k * 3);
    const sx = (rise(x + 1, z) - rise(x - 1, z)) / 2, sz = (rise(x, z + 1) - rise(x, z - 1)) / 2; p.copy(up0).addScaledVector(east, -sx).addScaledVector(north, -sz).normalize().toArray(normal, k * 3);
  }
  const of = (size) => new THREE.BufferAttribute(new Float32Array(count * size), size), attributes = { position: new THREE.BufferAttribute(position, 3), normal: new THREE.BufferAttribute(normal, 3) };
  for (const [name, size] of [['aMat', 3], ['aSurfaceHeight', 2], ['aExtra', 4], ['aPositionDelta', 3], ['aNormalDelta', 3], ['aMatDelta', 3], ['aExtraDelta', 4], ['aLodMorph', 1]]) attributes[name] = of(size);
  const node = { face, u0: u - span, u1: u + span, v0: v - span, v1: v + span, gridCells: N, mesh: { visible: true, position: centre, geometry: { id: 1, attributes } } };
  return { roots: Array.from({ length: 6 }, (_, f) => (f === face ? node : null)) };
}
// Stones of the shapes that give trouble: round, long, drawn in at the waist, flat, and a hook.
const SHAPES = { round: (x, z) => 1, waist: (x, z) => 1 - 0.45 * Math.exp(-14 * x * x), hook: (x, z) => 1 - 0.62 * Math.max(0, Math.cos(Math.atan2(z, x) * 1 - 0.6)) ** 6, star: (x, z) => 0.8 + 0.3 * Math.cos(5 * Math.atan2(z, x)) };
function stone(shape, size, place, height, how) {
  const ball = new THREE.IcosahedronGeometry(0.5, 24), p = ball.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = SHAPES[shape](x * 2, z * 2) * (1 + 0.05 * Math.sin(17 * x + 9 * y) * Math.cos(13 * z)); p.setXYZ(i, x * k * size[0], (y + 0.5) * size[1], z * k * size[2]); }
  return lay({ id: shape, about: { size }, geometries: [ball, ball], longest: Math.max(...size) }, place, height, how);
}
function lay(asset, place, height, { tip = 0, turn = 0.7, sink = 0.25, scale = 1 } = {}) {
  const high = asset.about.size[1] * scale, up = up0.clone().addScaledVector(east, place[0] / R).addScaledVector(north, place[1] / R).normalize(), quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up.clone().addScaledVector(east, tip).normalize());
  quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn));
  const ground = R + height(...place), root = up.clone().multiplyScalar(ground - sink * high), inverse = quaternion.clone().invert();
  const run = up.clone().multiplyScalar(ground).sub(root).applyQuaternion(inverse), lean = up.clone().applyQuaternion(inverse), sx = -lean.x / lean.y, sz = -lean.z / lean.y;
  return { asset, root, quaternion, inverse, up, ground, scale, tall: scale, bed: packGround((run.y - sx * run.x - sz * run.z) / high, sx, sz), cover: packCover(0, 0.2, 0.1) };
}

let heaps = 0, points = 0, worst = 0, tallest = 0, bites = 0, bare = 0, most = 0, gaps = 0, seams = 0, took = []; const sizes = [];
// The stone's shader leaves out of the stone what lies under the heap and a grain's
// height over that (footOf in src/ground-feet.js). It goes by a small map, which
// is held here against the faces of the heap themselves.
function bitten(rock, heap, mesh, table) {
  const grain = coarseness(table[6]), p = rock.asset.geometries[0].attributes.position, index = rock.asset.geometries[0].index?.array, total = index?.length ?? p.count, [depth, slopeX, slopeZ] = unpackGround(rock.bed), level = 1 / Math.hypot(1, slopeX, slopeZ), v = new THREE.Vector3(), q = new THREE.Vector3();
  const over = (o) => (o.y - depth * rock.asset.about.size[1] * rock.tall - slopeX * o.x - slopeZ * o.z) * level;
  // (the faces sorted into squares, or every place would be asked of every one of them)
  const laid = [], squares = new Map(), step = 0.12, key = (x, z) => Math.floor(x / step) * 4096 + Math.floor(z / step);
  for (let i = 0; i < mesh.place.length / 3; i++) { q.fromArray(mesh.place, i * 3).add(heap.foot).sub(rock.root).applyQuaternion(rock.inverse); laid.push([q.x, q.z, over(q)]); }
  for (let k = 0; k < mesh.index.length; k += 3) { const [a, b, c] = [0, 1, 2].map((o) => laid[mesh.index[k + o]]); for (let x = Math.floor(Math.min(a[0], b[0], c[0]) / step); x <= Math.floor(Math.max(a[0], b[0], c[0]) / step); x++) for (let z = Math.floor(Math.min(a[1], b[1], c[1]) / step); z <= Math.floor(Math.max(a[1], b[1], c[1]) / step); z++) { const w = x * 4096 + z; if (!squares.has(w)) squares.set(w, []); squares.get(w).push([a, b, c]); } }
  for (let t = 0; t < total; t += 3) {
    v.set(0, 0, 0); for (let k = 0; k < 3; k++) { q.fromBufferAttribute(p, index ? index[t + k] : t + k); v.x += q.x * rock.scale / 3; v.y += q.y * rock.tall / 3; v.z += q.z * rock.scale / 3; }
    const above = over(v); if (above < -0.01 || above > lieAt(table, v.x, v.z) + GRAIN * grain) continue;
    let real = -Infinity; for (const [a, b, c] of squares.get(key(v.x, v.z)) ?? []) { const x0 = b[0] - a[0], y0 = b[1] - a[1], x1 = c[0] - a[0], y1 = c[1] - a[1], area = x0 * y1 - x1 * y0, r = ((v.x - a[0]) * y1 - x1 * (v.z - a[1])) / area, s = (x0 * (v.z - a[1]) - (v.x - a[0]) * y0) / area; if (r >= -1e-6 && s >= -1e-6 && r + s <= 1.000001) real = Math.max(real, a[2] + (b[2] - a[2]) * r + (c[2] - a[2]) * s); }
    bites++; const gap = above - real; if (gap > GRAIN * grain + 0.02) bare++; if (real > -1) most = Math.max(most, gap);
  }
}
for (const [tilt, humps] of [[0, 0], [0.12, 0.3], [0.4, 0.5]]) {
  const height = groundOf(tilt, humps), lod = tile(height), planet = { R, intSeed: 77, lod }, under = new Under(lod), dir = new THREE.Vector3(), where = [0, 0, 0];
  const drawn = (p) => { dir.copy(p).normalize(); assert.ok(under.find(dir)); under.read('position', 'aPositionDelta', where); return new THREE.Vector3().fromArray(where).add(under.node.mesh.position).dot(dir); };
  for (const biome of ['sand', 'grass', 'dryland', 'rock', 'snow', 'regolith']) for (const [shape, size, how] of [['round', [1.2, 0.8, 1], {}], ['round', [0.4, 0.3, 0.3], { tip: 0.3 }], ['waist', [2.4, 0.9, 0.8], {}], ['round', [4, 0.4, 0.42], { sink: 0.4 }], ['hook', [1.5, 0.8, 1.4], {}], ['star', [1.4, 0.7, 1.4], { tip: 0.2 }], ['round', [3, 2.2, 2.6], { tip: 0.1 }]]) {
    const name = `${biome}, ${shape} ${size}, slope ${tilt}`, rock = stone(shape, size, [heaps % 7 * 3.1 - 9, heaps % 5 * 4.3 - 9], height, how), since = performance.now(), heap = heapOf(planet, rock, biome, new Under(lod));
    assert.ok(heap, `${name}: none was made`);
    const mesh = layHeap(heap), table = new Float32Array(FOOT_ROWS * 4); lieOf(heap, table, 0, 4); took.push(performance.now() - since); assert.ok(mesh?.index.length, name);
    heaps++; const at = (i) => new THREE.Vector3().fromArray(mesh.place, i * 3).add(heap.foot), many = mesh.place.length / 3, { up } = rock, h = (i) => mesh.local[i * 6 + 3], d = (i) => mesh.local[i * 6 + 4]; sizes.push(many);
    // Where it ends it lies just under the ground, or inside the stone: never over the
    // ground, where its edge would be seen. (A side that one face has is an edge.)
    const sides = new Map(); for (let k = 0; k < mesh.index.length; k += 3) for (let c = 0; c < 3; c++) { const a = mesh.index[k + c], b = mesh.index[k + (c + 1) % 3], w = Math.min(a, b) * 65536 + Math.max(a, b); sides.set(w, (sides.get(w) ?? 0) + 1); }
    for (const [w, faces] of sides) {
      assert.ok(faces < 3, `${name}: three faces on one side`); if (faces > 1) continue; const a = Math.floor(w / 65536), b = w % 65536; seams++;
      if (d(a) < 0 && d(b) < 0) continue;
      for (const t of [0, 0.25, 0.5, 0.75]) { const p = at(a).lerp(at(b), t), off = p.length() - drawn(p); points++; worst = Math.max(worst, Math.abs(off)); assert.ok(off < 0.002 && off > -0.02, `${name}: the edge is ${(off * 100).toFixed(1)} cm off the ground`); }
    }
    // every face looks up, as it is wound and as it is lit
    for (let k = 0; k < mesh.index.length; k += 3) { const [a, b, c] = [at(mesh.index[k]), at(mesh.index[k + 1]), at(mesh.index[k + 2])], n = b.clone().sub(a).cross(c.clone().sub(a)); points++; assert.ok(n.dot(up) > 0, `${name}: a face is turned over`); }
    let highest = 0; for (let i = 0; i < many; i++) { assert.ok(new THREE.Vector3().fromArray(mesh.facing, i * 3).dot(up) > 0.25, `${name}: lit from below`); if (d(i) > 0) highest = Math.max(highest, h(i)); }
    tallest = Math.max(tallest, highest); assert.ok(highest > 0.012 && highest < Math.min(0.45, 0.11 + 0.4 * size[1]), `${name}: ${highest.toFixed(2)} m high`);
    // It goes all the way round: there is no side of the stone where the ground meets it as it lay before.
    let round = 0, low = 0; for (let n = 0; n < heap.away.length; n++) if (heap.away[n] > 0 && heap.away[n] < 0.054) { round++; if (heap.high[n] < 0.004) low++; } assert.ok(round > 12 && low < round * 0.02, `${name}: nothing at ${low} of ${round} places along its foot`);
    bitten(rock, heap, mesh, table);
    // the grass is told of the same heap: its middle, and at every corner of its map how far off the stone is and how high the ground
    const { map, centre } = turfOf(heap), { na, nb, cell, high, away } = heap; assert.ok(Math.abs(centre.length() - drawn(centre)) < 0.003, `${name}: the middle of its map is off the ground`);
    for (const k of [0, TURF_SIDE - 1, TURF_SIDE ** 2 - 1, (TURF_SIDE ** 2 - 1) / 2]) { const x = k % TURF_SIDE / (TURF_SIDE - 1) * (na - 1), z = Math.floor(k / TURF_SIDE) / (TURF_SIDE - 1) * (nb - 1), n = Math.round(z) * na + Math.round(x), word = map[12 + k], [d_, h_] = [Math.floor(word / 4096), word % 4096].map((v) => v * 2 / 4095 - 0.7); assert.ok(Math.abs(d_ - Math.min(1.3, Math.max(-0.7, away[n]))) < 1.1 * cell && Math.abs(h_ - high[n]) < 0.05, `${name}: its map says ${d_.toFixed(2)}, ${h_.toFixed(2)}`); }
  }
}
took.sort((a, b) => a - b); sizes.sort((a, b) => a - b);

// The scanned stones: against what shows of one its heap is low, nearly all of the
// stone is still to be seen, and there is no gap under it that one could look into.
const scans = scannedStones().filter((asset) => !asset.wood && !asset.flat), told = [];
{
  const height = groundOf(0.08, 0.05), lod = tile(height), planet = { R, intSeed: 77, lod };
  const LONG = { stone: [0.3, 0.5, 1, 1.7], boulder: [1.5, 3, 6], ledge: [2.5, 5], outcrop: [7, 14], snow: [3, 6] };   // (as rock-placement.js lays them)
  for (const biome of ['grass', 'dryland', 'snow', 'regolith']) for (const asset of scans) for (const long of LONG[asset.role]) for (const [turn, part] of [[0.7, 0.2], [2.6, 0.5], [4.9, 0.8]]) {
    const [least, most_] = SEAT[asset.id] ?? [0.17, 0.41], rock = lay(asset, [turn * 3, long * 4], height, { turn, scale: long / asset.longest, tip: 0.06, sink: least + (most_ - least) * part }), heap = heapOf(planet, rock, biome, new Under(lod)); if (!heap) continue;
    const { na, nb, cell, high, away, first, topside, lid, shown } = heap; let top = 0, ring = 0, near = 0, body = 0, before = 0, after = 0, hollow = 0;
    for (let j = 1; j < nb - 1; j++) for (let i = 1; i < na - 1; i++) {
      const n = j * na + i; if (away[n] > 0) { top = Math.max(top, high[n]); if (away[n] < 1.5 * cell) { near++; ring += high[n]; } }
      if (lid[n] < 9) { before++; if (lid[n] > high[n]) after++; }
      if (first[n] > 8) continue; body++; const gap = first[n] - high[n]; if (topside[n] || away[n] <= 0 || gap < 0.03 || gap > 0.3) continue;
      const r = Math.floor(2 * gap / cell); let clear = false; for (let q = -r; q <= r && !clear; q++) for (let p = -r; p <= r && !clear; p++) if (p * p + q * q <= r * r) clear = !(first[Math.min(nb - 1, Math.max(0, j + q)) * na + Math.min(na - 1, Math.max(0, i + p))] < 9);
      if (!clear) hollow++;
    }
    told.push({ name: `${biome}, ${asset.id} ${long} m, turned ${turn}`, biome, long, top: top / shown, ring: ring / Math.max(1, near) / shown, left: after / before, hollow: hollow / body });
  }
  for (const t of told) t.size = t.long < 0.45 ? 'cobbles' : t.long < 1.4 ? 'stones' : t.long < 4 ? 'boulders' : 'crags';
  const middle = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  for (const biome of ['grass', 'dryland', 'snow', 'regolith']) for (const size of ['cobbles', 'stones', 'boulders', 'crags']) {
    const of = told.filter((t) => t.biome === biome && t.size === size); if (!of.length) continue; const top = middle(of.map((t) => t.top)), left = middle(of.map((t) => t.left)), snow = biome === 'snow';
    assert.ok(top < (snow ? 0.5 : 0.36), `${biome}, ${size}: the heaps are ${top.toFixed(2)} as high as what shows of them`); assert.ok(left > (snow ? 0.4 : 0.55), `${biome}, ${size}: ${left.toFixed(2)} of them is left to be seen`);
  }
  if (process.argv.includes('--told')) for (const t of told.filter((t) => t.left < 0.5 || t.top > 0.5 || t.hollow > 0.03).sort((a, b) => a.left - b.left)) console.log(t.name.padEnd(52), 'left', t.left.toFixed(2), 'top', t.top.toFixed(2), 'hollow', t.hollow.toFixed(3));
  for (const { name, hollow, left } of told) { assert.ok(hollow < 0.05, `${name}: one can look in under ${(hollow * 100).toFixed(0)}% of it`); assert.ok(left > 0.4, `${name}: ${(left * 100).toFixed(0)}% of it is left to be seen`); }
}

// Two stones close by: between them the ground is as high in the one's grid as in the
// other's, it turns from one slope into the other over some way, and neither grid ends
// above what the other draws there.
let shared = 0, bent = 0, creased = 0;
{
  const height = groundOf(0.08, 0.05), lod = tile(height), planet = { R, intSeed: 77, lod }, p = new THREE.Vector3();
  const over = (heap, field) => (at) => { p.copy(at).sub(heap.foot); const s = (p.dot(heap.u) - heap.from[0]) / heap.cell, r = (p.dot(heap.v) - heap.from[1]) / heap.cell; if (!(s >= 0 && r >= 0 && s < heap.na - 1 && r < heap.nb - 1)) return 0; const i = Math.floor(s), j = Math.floor(r), n = j * heap.na + i, e = s - i, g = r - j; return (field[n] * (1 - e) + field[n + 1] * e) * (1 - g) + (field[n + heap.na] * (1 - e) + field[n + heap.na + 1] * e) * g; };
  for (const biome of ['sand', 'grass', 'dryland', 'snow', 'regolith']) for (const apart of [1.2, 1.5]) {
    const name = `${biome}, two ${apart} m apart`, [a, b] = [stone('round', [0.9, 0.6, 0.8], [0, 0], height, { turn: 0.4 }), stone('star', [1.2, 0.8, 1], [apart, 0.3], height, { turn: 2 })].map((rock) => heapOf(planet, rock, biome, new Under(lod))), A = joined(a, [b]), B = joined(b, [a]);
    const rawB = over(b, b.high), offB = over(b, b.away), allB = over(B, B.high), at = new THREE.Vector3(), place = (i, j) => at.copy(a.foot).addScaledVector(a.u, a.from[0] + i * a.cell).addScaledVector(a.v, a.from[1] + j * a.cell); let here = 0, turn = 0, was = 0;
    for (let j = 1; j < a.nb - 1; j++) for (let i = 1; i < a.na - 1; i++) {
      const n = j * a.na + i, its = rawB(place(i, j)); if (a.away[n] < a.cell || its < 0.012 || a.high[n] < 0.012 || offB(at) < 0.05) continue; here++; shared++;
      assert.ok(Math.abs(allB(at) - A.high[n]) < 0.009, `${name}: ${(A.high[n] * 100).toFixed(1)} cm high for the one, ${(allB(at) * 100).toFixed(1)} for the other`); assert.ok(A.high[n] >= Math.max(a.high[n], its) - 1e-4 && A.high[n] < 1.5 * Math.max(a.high[n], its), `${name}: joined too high or too low`);
      for (const [m, di, dj] of [[1, 1, 0], [a.na, 0, 1]]) { const high = [-1, 0, 1].map((k) => Math.max(a.high[n + k * m], rawB(place(i + k * di, j + k * dj)))); was = Math.max(was, Math.abs(high[0] - 2 * high[1] + high[2]) / a.cell); turn = Math.max(turn, Math.abs(A.high[n - m] - 2 * A.high[n] + A.high[n + m]) / a.cell); }
    }
    assert.ok(A.met.length === (here ? 1 : A.met.length) && B.met.length === A.met.length, `${name}: they do not know of each other`); if (here < 12) continue;
    assert.ok(turn < 0.75 * was, `${name}: a crease of ${turn.toFixed(2)}, ${was.toFixed(2)} with nothing done`); bent = Math.max(bent, turn); creased = Math.max(creased, was);
    for (const [one, other] of [[A, B], [B, A]]) { const mesh = layHeap(one), theirs = over(other, other.high), sides = new Map(); for (let k = 0; k < mesh.index.length; k += 3) for (let c = 0; c < 3; c++) { const s = mesh.index[k + c], t = mesh.index[k + (c + 1) % 3], w = Math.min(s, t) * 65536 + Math.max(s, t); sides.set(w, (sides.get(w) ?? 0) + 1); }
      for (const [w, faces] of sides) for (const i of faces > 1 ? [] : [Math.floor(w / 65536), w % 65536]) { if (mesh.local[i * 6 + 4] < 0) continue; at.fromArray(mesh.place, i * 3).add(one.foot); const up = theirs(at), off = mesh.local[i * 6 + 3] - Math.max(up, 0); assert.ok(off < 0.003, `${name}: an edge ${(off * 100).toFixed(1)} cm over the ground there`); } }
  }
  assert.ok(shared > 200, 'they hardly meet');
}

// They are made a few steps to a frame. When a tile is drawn anew its heaps stay
// till there are others, which take over their slots; and at the end nothing is left.
{
  const height = groundOf(0.1, 0.2), planet = { R, intSeed: 77, lod: tile(height), group: new THREE.Group(), terrainMaterial: new THREE.MeshBasicMaterial() }, eye = up0.clone().multiplyScalar(R + 2), near = new Map(), field = new GroundHeaps(); planet.terrainMaterial.userData.wgslWorld = {};
  for (let k = 0; k < 6; k++) near.set(stone('round', [0.8 + 0.2 * k, 0.6, 0.9], [k * 4 - 10, k * 3 - 8], height, { turn: k }), 'grass');
  const { data } = feet.value.image, used = () => Array.from({ length: FOOT_SLOTS }, (_, slot) => data[slot * 4]).filter(Boolean).length, all = () => near.size === [...field.held.values()].filter((e) => e.mesh?.parent && e.slot >= 0 && !e.stale).length; let frames = 0, fewest = 6;
  field.update(planet, eye, near, 0); assert.equal(field.held.size, 0, 'a heap was made at one go'); while (!all()) { field.update(planet, eye, near, 0.3); assert.ok(++frames < 4000); }
  assert.equal(planet.group.children.length, 6); assert.equal(used(), 6); assert.equal(turfHeaps.held.size, 6); const slots = [...near.keys()].map((rock) => field.held.get(rock).slot);
  // It goes to the card in the ground's own narrow format, or the ground's shader would be built a second time while someone lands.
  if (typeof Float16Array !== 'undefined') for (const { geometry } of planet.group.children) {
    const source = geometry.attributes.aMat.data, sources = [source], buffers = [{ arrayStride: 76, attributes: [3, 4, 5, 7, 8, 9].map((shaderLocation) => ({ shaderLocation })) }];
    assert.ok(geometry.isStreamedGrid && packGroundLayout(geometry, sources, buffers, { groundSurface: (_, landSource) => ({ landSource }) }), 'a heap is not packed as the ground is');
    assert.deepEqual([buffers[0].arrayStride, sources[0].landSource], [52, source]);
  }
  const { mesh } = planet.lod.roots.find(Boolean); mesh.geometry = { ...mesh.geometry, id: 2 }; for (const entry of field.held.values()) entry.again = 0;
  for (frames = 0, field.update(planet, eye, near, 0); !all(); frames++) { field.update(planet, eye, near, 0.3); fewest = Math.min(fewest, planet.group.children.length); assert.ok(frames < 4000); }
  assert.equal(fewest, 6, 'a stone stood without its heap'); assert.deepEqual([...near.keys()].map((rock) => field.held.get(rock).slot), slots); assert.equal(used(), 6);
  // One that comes to lie beside another is laid with it, and that one again; and there it ends.
  const first = [...near.keys()][0], lays = new Map(), laying = field.meshOf; field.meshOf = function (planet, heap, lists) { lays.set(heap.rock, (lays.get(heap.rock) ?? 0) + 1); return laying.call(this, planet, heap, lists); };
  const last = stone('round', [0.9, 0.6, 0.8], [-10 + 0.9, -8 + 0.2], height, { turn: 1 }); near.set(last, 'grass'); for (frames = 0; frames < 600; frames++) field.update(planet, eye, near, 0.3);
  assert.deepEqual([lays.get(last), lays.get(first), lays.size], [1, 1, 2], 'laid once, and its neighbour once more'); assert.deepEqual([field.held.get(first).among[0].rock, field.held.get(last).among[0].rock], [last, first]); near.delete(last); eye.addScaledVector(up0, 80); field.update(planet, eye, near, 0); assert.equal(field.raised.size, 6); eye.addScaledVector(up0, -80);
  // A great one leaves the ground at its side to the finer grid of a small one. When that comes to nothing, on ground that has changed a little, it has it back.
  near.clear(); field.update(planet, eye, near, 0); const [great, small] = [stone('round', [1.7, 0.8, 1.5], [0, 0], height), stone('round', [0.34, 0.3, 0.3], [1.15, 0.1], height)], faces = () => field.held.get(great).mesh.geometry.index.count / 3; near.set(great, 'snow'); near.set(small, 'snow');
  for (frames = 0; frames < 600; frames++) field.update(planet, eye, near, 0.3); const before = faces(); assert.equal(field.held.get(great).gave[0]?.rock, small, 'nothing is left to the small one');
  field.raised.get(small).heap = null; field.held.get(small).apart = true; for (frames = 0; frames < 600; frames++) field.update(planet, eye, near, 0.3);
  assert.equal(field.held.get(small).mesh, null); assert.ok(faces() > before && !field.held.get(great).gave.length, 'a hole is left where the small one had its heap');
  near.clear(); field.update(planet, eye, near); assert.equal(field.raised.size, 0); assert.equal(planet.group.children.length, 0); assert.equal(used(), 0); assert.equal(turfHeaps.held.size, 0);
}

// A pebble is a dome that closes in under its rim: what is open below that has to be in the ground.
const bytes = readFileSync(new URL('../assets/surfaces/shingle/stones.bin', import.meta.url)), { beds, words } = unpackStones(new Uint16Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))), F = new Float32Array(words.buffer);
const lowest = Math.min(...[[22, 6, 3], [12, 4, 2], [7, 2, 1]].map((of) => { const { points: p } = domeOf(...of); let low = 1; for (let i = 0; i < p.length; i += 3) low = Math.min(low, p[i]); return -low; }));
let loose = 0, all = 0; for (const { first, many } of beds) for (let i = 0; i < many; i++) { const o = (first + i) * STONE_WORDS, z = F[o + 2], c = F[o + 6]; all++; if (z - lowest * c > 0.012) loose++; }
// What a stone's shader and the ground's hand on from corner to pixel has to leave
// room for the way back to the last frame, which the game adds, and for the side
// that is seen: past sixteen there is no pipeline, and nothing at all is drawn.
for (const file of ['rock-wgsl.js', 'terrain-wgsl.js', 'bare-ground-wgsl.js']) {
  const text = readFileSync(new URL('../src/webgpu/world/materials/' + file, import.meta.url), 'utf8'), passed = new Set([...text.matchAll(/struct (?:VOut|VertexOut|Out)\w* \{([\s\S]*?)\n\}/g)].flatMap(([, body]) => [...body.matchAll(/^\s*@location\((\d+)\)/gm)].map(([, n]) => +n)));
  assert.ok(passed.size > 4 && passed.size + 1 + (/@builtin\(front_facing\)/.test(text) ? 1 : 0) <= 16, `${file}: ${passed.size} things to hand on`);
}
console.log(`PASS ground heaps: ${heaps} of them, ${points} places on their edges and faces, the edge ${(worst * 100).toFixed(2)} cm off the ground at most, ${tallest.toFixed(2)} m the highest, ${sizes[sizes.length >> 1]} corners, ${sizes.at(-1)} at most, ${took[took.length >> 1].toFixed(1)} ms each, ${took.at(-1).toFixed(1)} at most; ${bites} places where a stone is left out, ${bare} of them bare, ${(most * 100).toFixed(1)} cm over it at most; ${shared} between two stones, where the slope turns by ${bent.toFixed(2)} at most and not ${creased.toFixed(2)}; ${loose} of ${all} pebbles open above the ground; ${told.length} at scanned stones, ${told.length ? told.map((t) => t.top).sort((a, b) => a - b)[told.length >> 1].toFixed(2) : 0} as high as what shows of those`);
assert.ok(bare < bites * 0.01, `${bare} of ${bites} places where the stone is left out have no ground behind them`);
assert.ok(loose < all * 0.02, `${loose} of ${all} pebbles can be looked into`);
