// The walls of steep ground (src/cliff-placement.js, src/cliff-field.js) on a
// made-up escarpment: sheer, steep and gentle stretches of one hillside.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Matrix4, Vector3 } from 'three';
import { buildWallCell, PIECE, WALL_TIERS } from '../src/cliff-placement.js';
import { CliffField } from '../src/cliff-field.js';
import { discover } from '../src/vegetation/surface-cells.js';
import { unpackGround } from '../src/rock-lanes.js';

const R = 640000, FOOT = 1200, HEAD = 1460;
let looked = 0;
// Uphill is +x. The run from foot to head narrows from one end to the other.
const ramp = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const run = (z) => 700 - 485 * ramp(-740, -660, z) - 163 * ramp(-40, 40, z);
const planet = {
  R, type: 'lush', intSeed: 5517, fullMaxFreq: 1e6, hasLiquid: false,
  height(u) {
    looked++;
    const x = u.x / u.y * R, z = u.z / u.y * R, t = Math.min(1, Math.max(0, x / run(z)));
    return FOOT + (HEAD - FOOT) * t + 1.5 * Math.sin(x * 0.09) * Math.cos(z * 0.07);
  },
  snowWeightAt: (u, h) => h > 1400 ? 0.7 : 0, landMoisture: () => 0.3,
};
const walls = [[32, 20, 4.5], [20, 13, 2.7], [51, 38, 8.4]].map((size, i) => ({ longest: size[0], beds: i === 2, about: { size } }));
const up = new Vector3(0, 1, 0);
const lay = (tier) => discover(up, planet, tier.cell, 1500).flatMap((cell) => {
  const data = buildWallCell(planet, walls, tier, cell), out = [];
  assert.deepEqual(data, buildWallCell(planet, walls, tier, cell), 'a cell is the same every time it is built');
  for (let o = 0; o < data.length; o += PIECE.stride) {
    const axes = [0, 1, 2].map((c) => new Vector3().fromArray(data, o + PIECE.axes + c * 3)), at = new Vector3().fromArray(data, o + PIECE.at);
    out.push({ at, axes, size: walls[data[o]].about.size, beds: walls[data[o]].beds, slope: data[o + PIECE.slope], bed: data[o + PIECE.bed], proud: data[o + PIECE.proud], cover: data[o + PIECE.cover],
      x: at.x / at.y * R, z: at.z / at.y * R, inverse: new Matrix4().makeBasis(...axes).setPosition(at).invert() });
  }
  return out;
});
const tiers = WALL_TIERS.map(lay), all = tiers.flat();
const metres = (piece) => Math.max(piece.size[0] * piece.axes[0].length(), piece.size[1] * piece.axes[1].length());

for (const [i, tier] of WALL_TIERS.entries()) {
  assert.ok(tiers[i].length > 40, `tier ${i} lays ${tiers[i].length} pieces`);
  for (const piece of tiers[i]) assert.ok(metres(piece) > tier.least * 0.36 && metres(piece) < tier.most * 1.4);
}
let flipped = 0, aside = 0, mirrored = 0;
for (const piece of all) {
  assert.ok(piece.slope > 0.79, 'nothing is laid on ground that holds soil');
  const [x, y, z] = piece.axes.map((a) => a.clone().normalize());
  assert.ok(Math.abs(x.dot(y)) < 1e-9 && Math.abs(y.dot(z)) < 1e-9 && Math.abs(x.dot(z)) < 1e-9);
  // (where one stretch gives way to the next the wall turns a corner)
  if (Math.abs(piece.z) > 120 && Math.abs(piece.z + 700) > 120) assert.ok(z.x < -0.55, 'a face looks out from the hillside');
  if (Math.abs(y.dot(up)) < 0.25) { aside++; assert.ok(!piece.beds, 'beds are not stood on end'); }
  else if (y.dot(up) < 0) { flipped++; assert.ok(!piece.beds, 'beds are not laid upside down'); }
  if (x.dot(new Vector3().crossVectors(y, z)) < 0) mirrored++;
  // its middle is on the ground, less how far it was set out
  const root = piece.at.clone().addScaledVector(z, -piece.proud);
  assert.ok(Math.abs(root.length() - R - planet.height(root.normalize())) < 0.01);
  const [depth] = unpackGround(piece.bed);
  assert.ok(depth > 0.02 && depth < 0.98);
}
assert.ok(flipped > 20 && aside > 20 && mirrored > all.length * 0.35 && mirrored < all.length * 0.65);
assert.ok(all.some((piece) => piece.cover >= 4096) && all.some((piece) => piece.cover < 4096), 'snow lies where the hillside has it');
assert.ok(!all.some((piece) => piece.z < -820), 'the gentle stretch stays earth');

// The rock is one wall: hardly a place on either steep stretch is left bare.
const cover = {};
for (const [name, z0, z1] of [['steep', -640, -60], ['sheer', 60, 700]]) {
  let bare = 0, seen = 0, deep = 0;
  for (let i = 0; i < 1500; i++) {
    const z = z0 + (z1 - z0) * ((i * 0.754877666) % 1), x = run(z) * (0.08 + 0.84 * ((i * 0.569840296) % 1));
    const d = new Vector3(x, R, z).normalize(), at = d.multiplyScalar(R + planet.height(d));
    let over = 0;
    for (const piece of all) {
      if (piece.at.distanceToSquared(at) > 90 * 90) continue;
      const q = at.clone().applyMatrix4(piece.inverse);
      if (Math.abs(q.x) < piece.size[0] / 2 && Math.abs(q.y) < piece.size[1] / 2 && Math.abs(q.z) < piece.size[2]) over++;
    }
    seen++; deep += over;
    if (!over) bare++;
  }
  cover[name] = { bare: +(bare / seen).toFixed(3), layers: +(deep / seen).toFixed(1) };
  assert.ok(bare / seen < 0.06, `${name}: ${(100 * bare / seen).toFixed(1)}% bare`);
}

// ---- touching them: a slab twenty metres square and three thick, leaning back a little
const field = new CliffField();
field.planet = planet;
const grid = { cell: 1, nx: 20, ny: 20, x0: -10, y0: -10, front: new Array(400).fill(300) };
const lean = 0.2, out = new Vector3(-Math.cos(lean), Math.sin(lean), 0), rise = new Vector3(Math.sin(lean), Math.cos(lean), 0), along = new Vector3().crossVectors(rise, out);
const root = new Vector3(0, R + FOOT, 0), data = new Float64Array(PIECE.stride);
data.set([0, ...root.toArray(), ...along.toArray(), ...rise.toArray(), ...out.toArray()]);
data[PIECE.reach] = 14.2;
field.near = [{ data, o: 0, grid, touch: true }];
const walker = (p) => ({ planet, eyeHeight: 1.7, vR: -1, grounded: false, posLocal: root.clone().add(p).add(new Vector3(0, 1.7, 0)) });
const footOf = (walk) => walk.posLocal.clone().sub(root).sub(new Vector3(0, 1.7, 0));
let walk = walker(new Vector3(-2.4, 0, 0));
field.resolveWalk(walk);
assert.ok(footOf(walk).x < -2.9 && Math.abs(footOf(walk).y) < 1e-4 && !walk.grounded, 'a walker is kept out of the face');
walk = walker(new Vector3(-8, 0, 0));
field.resolveWalk(walk);
assert.deepEqual(footOf(walk).toArray().map((v) => Math.round(v * 1000) / 1000 + 0), [-8, 0, 0], 'and left alone in front of it');
// the head of the slab, laid flat, is a ledge to come down on
data.set([1, 0, 0, 0, 0, -1, 0, 1, 0], PIECE.axes);
walk = walker(new Vector3(1, 2.2, 1));
walk.previousPosLocal = walk.posLocal.clone().add(new Vector3(0, 1.4, 0));
field.resolveWalk(walk);
assert.ok(walk.grounded && Math.abs(footOf(walk).y - 3) < 0.05, 'a fall ends on a ledge');
assert.ok(Math.abs(field.heightOver(planet, root.clone().add(new Vector3(1, -4, 1))) - 7) < 0.3, 'a ship is told how high the rock stands');
assert.equal(field.heightOver(planet, root.clone().add(new Vector3(40, 0, 0))), -Infinity);
assert.equal(field.heightOver({}, root), -Infinity);
assert.equal(field.clearPad(planet, root), false);
assert.equal(field.clearPad(planet, root.clone().add(new Vector3(0, 0, 60))), true);

// ---- drawing them: whole and full size, sunk into the hillside at the far edge
{
  const wide = new CliffField(), group = new THREE.Group(), geometry = new THREE.BoxGeometry(), material = new THREE.MeshStandardMaterial();
  material.userData.wgslWorld = {};
  let asked = 0, offset = 0;
  const world = Object.assign(Object.create(planet), { group, biomeAt: () => 'grass', colorAt: (d, h, slope, f, out) => out.setRGB(0.16, 0.13, 0.09),
    lod: { renderedRadiusAt: (d) => R + planet.height(d) + offset } });
  wide.begin(world, walls.map((wall, i) => ({ ...wall, id: 'w' + i, mean: new THREE.Color(0.08, 0.08, 0.08), about: { ...wall.about, grid } })),
    () => { asked++; return Promise.resolve({ geometries: Array(4).fill(geometry), material, about: { size: [32, 20, 4.5], grid } }); });
  const eye = new Vector3(-260, R + FOOT + 2, 300);
  let now = 0;
  for (let i = 0; i < 4000 && (wide.waiting || !i); i++) { wide.update(eye, now += 100); wide.build(); }
  assert.equal(asked, 3, 'the models are sent for once there is a wall');
  await new Promise((resolve) => setTimeout(resolve, 20));
  const draw = (at, later = 5000) => { wide.assign(at, performance.now() + later); return wide.meshes.flatMap((mesh) => Array.from({ length: mesh.count }, (_, i) => Array.from(mesh.instanceMatrix.array.slice(i * 16, i * 16 + 16)))); };
  const seen = draw(eye);
  assert.ok(seen.length > 400 && seen.length === wide.count, `${seen.length} pieces drawn`);
  const tones = wide.meshes.filter((mesh) => mesh.count).map((mesh) => mesh.instanceColor.array[0] * 0.08);
  assert.ok(tones.every((v) => v > 0.12 && v < 0.2), 'a piece is the colour of the bedrock whatever its scan was');
  assert.ok(draw(eye, 0).every((m) => m[3] > 0), 'a cell that has just been laid fades in');
  const size = (m) => Math.hypot(m[0], m[1], m[2]) + Math.hypot(m[4], m[5], m[6]);
  const spread = new Set(seen.map((m) => size(m).toFixed(4)));
  let part = 0;
  const stands = new Set(), spot = (x, y, z) => [x, y, z].map((v) => v.toFixed(1)).join();
  for (const tier of wide.tiers) for (const { data, count } of tier.cells.values()) for (let k = 0; k < count; k++) stands.add(spot(...data.slice(k * PIECE.stride + 1, k * PIECE.stride + 4)));
  for (let x = -500; x > -9000; x -= 500) for (const m of draw(new Vector3(x, R + FOOT + 60, 300))) {
    assert.ok(spread.has(size(m).toFixed(4)) || size(m) > 1, 'full size');
    assert.equal(m[3], 0, 'every pixel of it is there');
    if (!stands.has(spot(m[12] + wide.origin.x, m[13] + wide.origin.y, m[14] + wide.origin.z))) part++;
  }
  assert.ok(part > 50, `some are part way out at the edge of sight: ${part}`);
  // far ground drawn ten metres low takes its walls with it, straight back
  const before = draw(new Vector3(-900, R + FOOT + 60, 300));
  offset = -10;
  for (const tier of wide.tiers) for (const cell of tier.cells.values()) cell.lift.fill(NaN);
  const after = draw(new Vector3(-900, R + FOOT + 60, 300));
  assert.equal(after.length, before.length);
  const moved = after.map((m, i) => Math.hypot(m[12] - before[i][12], m[13] - before[i][13], m[14] - before[i][14]));
  assert.ok(Math.max(...moved) < 9 && Math.max(...moved) > 1);
  wide.clear();
  assert.equal(group.children.length, 0);
}

looked = 0;
const t0 = performance.now(), flat = discover(up.clone().add(new Vector3(0, 0, -0.01)).normalize(), planet, 512, 3000);
flat.forEach((cell) => buildWallCell(planet, walls, WALL_TIERS[0], cell));
console.log('PASS', tiers.map((t) => t.length).join(' + '), 'pieces', JSON.stringify(cover), `flat cell ${(looked / flat.length).toFixed(0)} heights, ${((performance.now() - t0) / flat.length).toFixed(2)} ms`);
