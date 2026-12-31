// The card samples the ground by squares of four tiles (ground-tiles.js) and the
// scheduler hands what it tells to the workers for their meshes. Here a card that
// answers with the CPU's own field stands in for it.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { flushChunkQueue } from '../src/quadtree.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { TerrainPrefetch } from '../src/terrain-prefetch.js';
import { cubeFaces, foldGap, sampleGrid } from '../src/terrain-grid.js';
import { prepareVertices, vertexRequest } from '../src/terrain-vertices.js';
import { GroundPages, PAGE_BYTES } from '../src/webgpu/world/ground-pages.js';
import { SIDE, WORDS } from '../src/webgpu/world/ground-tiles-wgsl.js';
import { GroundTiles, tileOf } from '../src/webgpu/world/ground-tiles.js';

const { spec, tuning } = canonicalHomeBody();
const p = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true });
assert.ok(GroundTiles.fits(p), 'the home world has its ground from the card');
const field = TerrainHeightField.fromSnapshot(p.createGridSnapshot()), dir = new THREE.Vector3();

// The corners of a square, as the shader leaves them, read off the CPU's field
function cornersOf({ face, u0, v0, u1, cells, frequency }) {
  const cell = (u1 - u0) / (2 * cells), side = 2 * cells + 3, corners = new Float32Array(SIDE * SIDE * WORDS), material = { lowland: 0, ejecta: 0, floor: 0 }, mask = new THREE.Vector4();
  for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
    cubeFaces[face](u0 + cell * (i - 1), v0 + cell * (j - 1), dir).normalize();
    const h = field.height(dir, frequency, material), o = WORDS * (j * side + i);
    field.extrasAt(dir, h, frequency, mask, material); corners.set([h, material.lowland, mask.x, mask.y, mask.z, mask.w], o);
  }
  return { corners, layout: { side, cells, face, u0, v0, cell, R: p.R } };
}

const lod = p.lod, sea = p.waterLod;
for (const tree of [lod, sea]) { tree.focused = true; tree.startupPriority = false; tree._frame = 5; tree.sampleHits = 0; }
let node = lod.roots[4]; lod.buildNodeMesh(node);
while (node.level < 5) { lod.createChildren(node); node = node.children[node.level & 3]; lod.buildNodeMesh(node); }
lod.createChildren(node);

// What the card tells is what a worker would have sampled (the slope along the rim
// is taken over a cell to either side instead of half of one)
{
  const { level, face, u0, v0, u1, v1 } = node, cells = p.gridCellsAtLevel(level + 1), frequency = p.freqAtLevel(level + 1);
  const { corners, layout } = cornersOf({ face, u0, v0, u1, v1, cells, frequency });
  node.children.forEach((child, q) => {
    const told = tileOf(corners, 0, layout, q & 1, q >> 1), own = sampleGrid(field, { ...child, cells, frequency });
    for (const [k, tolerance] of [['heights', 2e-3], ['lowland', 1e-6], ['extra', 2e-6], ['rim', 0.08]]) {
      assert.equal(told[k].length, own[k].length, k);
      let worst = 0; for (let i = 0; i < own[k].length; i++) worst = Math.max(worst, Math.abs(told[k][i] - own[k][i]));
      assert.ok(worst <= tolerance, `${k} differs by ${worst}`);
    }
    const bed = tileOf(corners, 0, { ...layout, bed: p.seaLevel }, q & 1, q >> 1);
    assert.equal(bed.rim, null); assert.ok(Math.abs(bed.heights[70] - (p.seaLevel - own.heights[70])) < 2e-3);
  });
}

// In mountains it tells the middles of the cells that may be folded either way too,
// and the mesh is folded no differently for having them from the card
{
  const top = new THREE.Vector3(0.642321, 0.336336, 0.688696).normalize(), nearest = (list) => list.reduce((a, b) => (top.dot(a.centerDir) > top.dot(b.centerDir) ? a : b));
  let peak = nearest(lod.roots); if (!peak.mesh) lod.buildNodeMesh(peak);
  while (peak.level < 9) { if (!peak.children) lod.createChildren(peak); peak = nearest(peak.children); lod.buildNodeMesh(peak); }
  lod.createChildren(peak); const child = nearest(peak.children), q = peak.children.indexOf(child), { level, face, u0, v0, u1, v1 } = peak, cells = p.gridCellsAtLevel(level + 1), frequency = p.freqAtLevel(level + 1);
  const { corners, layout } = cornersOf({ face, u0, v0, u1, v1, cells, frequency }), { side, cell } = layout, gap = foldGap(child.size / cells); assert.ok(gap > 1);
  assert.ok(Math.abs(foldGap(Math.PI / 4 * p.R * cell) / gap - 1) < 1e-9, 'the card asks about the same cells as the mesh');
  const fold = 0.96 * gap, at = (i, j) => WORDS * (j * side + i); let asked = 0;
  for (let j = 0; j < side - 1; j++) for (let i = 0; i < side - 1; i++) {
    if (Math.abs(corners[at(i, j)] + corners[at(i + 1, j + 1)] - corners[at(i + 1, j)] - corners[at(i, j + 1)]) / 2 < fold) continue;
    cubeFaces[face](u0 + cell * (i - 0.5), v0 + cell * (j - 0.5), dir).normalize(); corners[at(i, j) + 6] = field.height(dir, frequency); corners[at(i, j) + 7] = 1;
  }
  const told = tileOf(corners, 0, { ...layout, fold }, q & 1, q >> 1), request = { face, u0: child.u0, v0: child.v0, u1: child.u1, v1: child.v1, level: child.level, cells, frequency };
  assert.ok(told.middles.some((h) => h === h) && told.middles.some((h) => h !== h)); assert.equal(tileOf(corners, 0, layout, 0, 0).middles, null);
  const own = Object.getPrototypeOf(field).height; field.height = function (...a) { asked++; return own.apply(this, a); };
  const folds = (middles) => { asked = 0; const made = prepareVertices(field, { ...request, vertices: vertexRequest(child) }, { ...told, middles }); return [made.diagonals, asked]; };
  const [with_, few] = folds(told.middles), [without, many] = folds(null); delete field.height;
  assert.ok(many > 100, 'a tile of the mountains asks for ' + many); assert.equal(few, 0); assert.deepEqual(with_, without);
}

// The passes have room for all the land's levels, wherever on a face, and for the
// bed of the sea but for the coarser ones, which read it far finer than they show it
const scratch = new ArrayBuffer(PAGE_BYTES), pages = Object.assign(Object.create(GroundPages.prototype), {
  planet: p, land: p.landform, R: p.R, atlas: { floats: new Float32Array(scratch), ints: new Int32Array(scratch), across: 1 } });
const room = new GroundTiles(pages), bed = sea.planet;
{
  for (let level = 1; level <= p.maxLevel; level++) assert.ok(room.takes(level, p.gridCellsAtLevel(level), p.freqAtLevel(level)), 'land of level ' + level);
  const levels = Array.from({ length: bed.maxLevel }, (_, i) => i + 1).filter((level) => !room.takes(level, bed.gridCellsAtLevel(level), bed.depthFreqAtLevel(level)));
  assert.deepEqual(levels, [1, 2, 3, 5, 6, 7, 8]);
}

// The scheduler, with that card and one worker. Tiles come to it by the letter.
const requests = [], letters = [], worker = { postMessage(input, transfer) {
  const letter = structuredClone(input, { transfer }); letters.push(letter); requests.push(...(Array.isArray(letter) ? letter : [letter]));
}, terminate() {} };
const asked = [], card = { ready: true, open: true, takes: (...tile) => room.takes(...tile), ask(squares, tell) { asked.push({ squares, tell }); } };
p.terrainMaterial.userData.wgslWorld = { tiles: card };
const pool = new TerrainPrefetch({ threads: 9, spawn: () => ({ ...worker }) });
const answer = ({ squares, tell }, shift = 0) => squares.forEach((square) => {
  const { corners, layout } = cornersOf(square); if (shift) for (let o = 0; o < corners.length; o += WORDS) corners[o] += shift;
  tell(square, [0, 1, 2, 3].map((q) => tileOf(corners, 0, { ...layout, bed: square.bed }, q & 1, q >> 1)));
});
{
  const queue = [...node.children]; pool.survey(queue, 2);
  assert.equal(asked.length, 1); assert.equal(asked[0].squares.length, 1, 'four tiles of one parent are one square');
  assert.deepEqual([asked[0].squares[0].u0, asked[0].squares[0].u1, asked[0].squares[0].frequency], [node.u0, node.u1, p.freqAtLevel(node.level + 1)]);
  pool.survey(queue, 2); assert.equal(asked.length, 1, 'asked for once');
  pool.pump(queue); assert.equal(requests.length, 0, 'no worker samples what the card is sampling');
  for (const child of queue) { assert.equal(pool.ready(child), false); assert.ok(pool.waiting(child, true)); }
  answer(asked[0]);
  assert.equal(requests.length, 4, 'a worker is given them all as soon as the card has told');
  assert.equal(letters.length, 2, 'and in one letter to each lane, not one a tile');
  const request = requests[0], first = queue.find((child) => child.u0 === request.u0 && child.v0 === request.v0);
  assert.ok(request.samples && request.vertices, 'only its mesh is left to make'); assert.equal(pool.ready(first), false);
  // The worker itself: what came together goes back together, in the order it came
  const sent = []; globalThis.self = { postMessage(data, transfer) { sent.push(structuredClone(data, { transfer })); } };
  await import('../src/terrain-grid-worker.js'); const made = request.samples.heights.slice(), whole = Array.isArray(letters[0]) ? letters[0] : [letters[0]];
  assert.equal(whole.length, 2); self.onmessage({ data: whole }); delete globalThis.self;
  const told = sent.flat(); assert.equal(told.length, whole.length); assert.ok(sent.length <= 2); assert.deepEqual(told[0].heights, made);
  const slot = pool.slots.find((each) => each.busy?.node === first); slot.worker.onmessage({ data: told });
  assert.ok(pool.ready(first)); assert.equal(queue.filter((child) => pool.ready(child)).length, 2); assert.equal(slot.busy, null);
  const taken = pool.take(first); assert.ok(taken.vertices); assert.equal(lod.sampleTold, 1);
  pool.stop();
}

// Neighbouring squares meet in the very same heights
{
  requests.length = letters.length = asked.length = 0;
  const parent = node.parent, [a, b] = parent.children; for (const side of [a, b]) { if (!side.mesh) lod.buildNodeMesh(side); if (!side.children) lod.createChildren(side); }
  const queue = [...a.children, ...b.children].filter((child) => !child.mesh); pool.survey(queue, 8);
  const { squares, tell } = asked[0]; assert.equal(squares.length, 2); lod.toldRows = new Map();
  answer({ squares: [squares[0]], tell }); answer({ squares: [squares[1]], tell }, 0.75);
  const [left, right] = [a, b].map((side) => side.children), n = p.gridCellsAtLevel(a.level + 1), values = (child) => pool.jobs.get(child)?.values ?? requests.find((r) => r.u0 === child.u0 && r.v0 === child.v0)?.samples;
  for (const [l, r] of [[left[1], right[0]], [left[3], right[2]]]) for (let k = 0; k <= n; k++) assert.equal(values(l).heights[k * (n + 1) + n], values(r).heights[k * (n + 1)]);
  assert.notEqual(values(left[1]).heights[5], undefined); pool.stop();
}

// A bed is asked for by itself, and how deep it lies is all that is told of it
{
  requests.length = letters.length = asked.length = 0; let deep = sea.roots[4];
  const open = () => { if (!deep.mesh) sea.buildNodeMesh(deep); if (!deep.children) sea.createChildren(deep); };
  for (open(); deep.level < 3; open()) deep = deep.children[0];
  pool.survey(deep.children, 2); assert.equal(asked[0].squares[0].bed, p.seaLevel); assert.equal(asked[0].squares[0].frequency, bed.depthFreqAtLevel(4));
  pool.pump(deep.children); answer(asked[0]); assert.ok(requests[0].depth && requests[0].samples.heights.length === (bed.gridCellsAtLevel(4) + 1) ** 2); assert.equal(requests[0].samples.extra, null); pool.stop();
  // and what the card has no room for the workers sample, as they always have
  requests.length = letters.length = asked.length = 0; deep = deep.children[0]; open(); pool.survey(deep.children, 2); assert.equal(asked.length, 0);
  assert.ok(!pool.told(deep.children[0]) && !pool.told(sea.roots[4])); pool.pump(deep.children); assert.ok(requests[0].depth && !requests[0].samples); pool.stop();
}

// Without the card the workers sample as they always have
{
  requests.length = letters.length = asked.length = 0; const queue = [...node.children, ...node.parent.children[(node.level & 3) ^ 1].children ?? []].filter((child) => !child.mesh);
  pool.survey(queue, 2); const { squares, tell } = asked[0]; card.ready = card.open = false; for (const square of squares) tell(square, null);
  pool.pump(queue); assert.ok(requests.length && !requests[0].samples, 'a lost card leaves its tiles to the workers'); pool.stop();
  asked.length = 0; pool.survey(queue, 2); assert.equal(asked.length, 0);
}
// Come upon a place, the whole ladder of tiles under the eye is asked for at once and
// built from the top down, not one trip to the card for every rung
{
  card.ready = card.open = true; asked.length = 0; sea.focused = false;
  const build = lod.createBuildJob; lod.createBuildJob = (tile) => { assert.ok(!tile.parent || tile.parent.mesh, 'built before its parent'); return build.call(lod, tile); };
  for (const root of lod.roots) if (!root.mesh) lod.buildNodeMesh(root);
  const eye = new THREE.Vector3(0.7110618, -0.1647211, 0.6835628).normalize(); eye.multiplyScalar(p.R + p.height(eye, 1e9) + 60);
  const depth = (tile) => { while (tile.children) tile = tile.children.reduce((a, b) => (eye.dot(a.centerDir) > eye.dot(b.centerDir) ? a : b)); return tile.level; };
  const root = lod.roots.reduce((a, b) => (eye.dot(a.centerDir) > eye.dot(b.centerDir) ? a : b));
  const waited = lod.pendingBuilds, before = performance.now(); lod.update(eye); const took = performance.now() - before, more = lod.pendingBuilds - waited; assert.ok(lod.groundLodDeficit > 10); assert.ok(depth(root) >= 5, 'several rungs are there from the first look, not ' + depth(root));
  assert.ok(more < 140, 'and no more of the rest than a frame can bear, not ' + more + ' in ' + took.toFixed(0) + ' ms');
  // By a clock that goes on a fiftieth of a millisecond each time it is read, however busy the machine
  let frames = 0, trips = 0, now = performance.now(); Object.defineProperty(performance, 'now', { value: () => (now += 0.02), configurable: true });
  for (; lod.groundLodDeficit > 0 && frames < 60; frames++) {
    flushChunkQueue(60);
    // the answer comes two frames later, and flat, which is all the same to the scheduler
    if (frames >= 2) for (const { squares, tell } of asked.splice(0)) {
      trips++;
      for (const square of squares) {
        const side = 2 * square.cells + 3, layout = { side, cells: square.cells, face: square.face, u0: square.u0, v0: square.v0, cell: (square.u1 - square.u0) / (2 * square.cells), R: p.R, bed: square.bed };
        tell(square, [0, 1, 2, 3].map((q) => tileOf(new Float32Array(side * side * WORDS), 0, layout, q & 1, q >> 1)));
      }
    }
    lod.update(eye);
    if (frames === 3) assert.ok(depth(root) >= 14, 'and all of it after a few, not down to ' + depth(root));
  }
  assert.equal(lod.groundLodDeficit, 0, 'the ground underfoot is as fine as it gets');
  assert.ok(frames < 40, frames + ' frames'); lod.createBuildJob = build; delete performance.now;
  console.log('underfoot in', frames, 'frames and', trips, 'trips;', more, 'tiles foreseen at first,', took.toFixed(1), 'ms');
}
// An answer that is no ground, or not this one, is not built from: the processor takes over
{
  const { face, u0, v0, u1, v1, level } = node, cells = p.gridCellsAtLevel(level + 1), frequency = p.freqAtLevel(level + 1), { corners } = cornersOf({ face, u0, v0, u1, v1, cells, frequency });
  globalThis.GPUBufferUsage ??= { MAP_READ: 1, COPY_DST: 8 }; globalThis.GPUMapMode ??= { READ: 1 };
  const answer = async (spoil, bed = null) => {
    const given = corners.slice(); spoil(given);
    const read = { mapAsync: async () => {}, getMappedRange: () => given.buffer, unmap() {}, destroy() {} }, device = { queue: { writeBuffer() {}, submit() {} }, createBuffer: () => read };
    const tiles = new GroundTiles({ planet: p, survey: () => ({ copyBufferToBuffer() {}, finish() {} }) });
    Object.assign(tiles, { device, kit: {}, free: [], words: new ArrayBuffer(4096), F: new Float32Array(1024), I: new Uint32Array(1024) });
    let told; const say = console.error; console.error = () => {};
    await tiles.ask([{ face, u0, v0, u1, v1, cells, frequency, bed }], (square, got) => { told = got; }); console.error = say;
    return { told, failed: Boolean(tiles.kit.failed), gap: tiles.gap };
  };
  const good = await answer(() => {}); assert.ok(good.told?.length === 4 && !good.failed && good.gap < 0.01, 'the ground as it is passes, ' + good.gap + ' m off');
  assert.ok((await answer(() => {}, p.seaLevel)).told, 'and so does the bed of a sea');
  for (const [name, spoil] of [['nothing', (c) => c.fill(NaN)], ['zeros', (c) => c.fill(-3e3)], ['another place', (c) => { for (let i = 0; i < c.length; i += WORDS) c[i] += 400; }]]) {
    const bad = await answer(spoil); assert.ok(bad.told === null && bad.failed, name + ' is not taken for ground');
  }
}
// Each reader sees the prerequisites it needs, before the next page
// reuses the same scratch buffers. The mesh never consumes field[].
{
  const log = [];
  const pass = { setPipeline(name) { log.push(name); }, setBindGroup() {}, dispatchWorkgroups() {}, end() {} };
  const names = ['rivers', 'gather', 'lands', 'mouths', 'plumes', 'finish'];
  const atlas = { ints: new Int32Array(1), pipelines: Object.fromEntries(names.map(name => [name, name])) };
  const device = { queue: { writeBuffer() {} }, createCommandEncoder: () => ({ beginComputePass: () => pass }) };
  const survey = (n, flow) => {
    log.length = 0;
    const lay = () => Object.fromEntries(names.map(name => [name, [1]]));
    GroundPages.prototype.survey.call({ atlas, device, lay }, [{}, {}], n, () => log.push('read'), flow);
    return log;
  };
  const twice = (...passes) => [...passes, 'read', ...passes, 'read'];
  assert.deepEqual(survey(null), twice('rivers', 'gather'));
  assert.deepEqual(survey(11, false), twice('rivers', 'gather', 'lands'));
  assert.deepEqual(survey(11, true), twice('rivers', 'gather', 'lands', 'mouths', 'plumes'));
}
console.log('groundtilestest PASS');
