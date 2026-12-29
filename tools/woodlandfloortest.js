import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WoodlandFloor } from '../src/vegetation/woodland-floor.js';
import { Grove } from '../src/vegetation/grove.js';
import { discover, SurfaceCells } from '../src/vegetation/surface-cells.js';
import { plantSeed, randomLane } from '../src/vegetation/cell-sampling.js';
import { SCRUB_DENSITY, SCRUB_LANES, scrubChance } from '../src/vegetation/scrub-country.js';
import { TexelData } from '../src/webgpu/world/texel-data.js';
import { Planet } from '../src/planet.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { buildPlantCell, CELL, plantRules, plantSnapshot, SETS, createPlantProducer } from '../src/plant-placement.js';
import { PlantField, plantAxes } from '../src/plant-field.js';
import { loadSurfaceScan, scanManifest } from '../src/surface-scan-library.js';
import { publishScanBatch } from '../src/vegetation/scan-batch.js';

// A budget cut or a chart shift before arrival must never expose an
// unfinished bed. Compare all four channels with the cold landing path.
{
  const world = { R: 2.5e6, intSeed: 137, seaLevel: 0, height: q => q.x*2e5 + 2,
    landT: h => h, landMoisture: q => .55 + q.z*3000, woodlandCover: () => .71 };
  const chart = { u: new THREE.Vector3(1/2048,0,0), v: new THREE.Vector3(0,0,1/2048),
    x: 0, y: 0, map: { image: { data: new Uint8Array(512*512*3) } } };
  const eye = new THREE.Vector3(0,world.R + 120,0);
  const fresh = new Grove();
  fresh.paint(chart, { planet: world }, null, [], eye);
  const expected = chart.map.image.data.slice();
  for (const mode of ['interrupted', 'ready', 'shift']) {
    const warm = new Grove();
    warm.prefetch(chart, world, eye, -Infinity);
    assert.equal(warm.samples.size, 1);
    assert.equal(warm.tiles.size, 0);
    if (mode !== 'interrupted') {
      const start = mode === 'shift' ? eye.clone().setX(4) : eye;
      warm.prefetch(chart, world, start, Infinity);
      assert.equal(warm.tiles.size, 256);
    }
    chart.map.image.data.fill(0);
    warm.paint(chart, { planet: world }, null, [], eye);
    assert.deepEqual(chart.map.image.data, expected);
  }
  // Old tiles can be used after the chart moves, but a stone changes
  // both soil and moss. Compare the CPU values and all four map channels.
  const rock = { root: eye.clone(), contactRadius: 2 };
  for (const [x, stones] of [[0, [rock]], [8, [rock]], [8, []], [0, []]]) {
    const at = eye.clone().setX(x);
    chart.x = x / 2048;
    fresh.paint(chart, { planet: world }, null, stones, at);
    const pixels = chart.map.image.data.slice(), cold = new Grove();
    chart.map.image.data.fill(0);
    cold.paint(chart, { planet: world }, null, stones, at);
    assert.deepEqual(fresh.planes, cold.planes);
    assert.deepEqual(pixels, chart.map.image.data);
  }
}

{
  const { spec, tuning } = canonicalHomeBody();
  const planet = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true });
  const kinds = [...new Set(SETS.lush.map(rule => rule.plant))].map((id, index) =>
    ({ id, index, variants: [0, 1, 2], close: 26, exact: 18 }));
  const rules = plantRules(planet, kinds);
  const up = new THREE.Vector3(0.8504506530692753, 0.4408375, 0.2870470088466227).normalize();
  const cells = discover(up, planet, CELL, 80);
  const produce = createPlantProducer(structuredClone(plantSnapshot(planet, kinds)));
  const results = structuredClone(produce(cells));
  const field = new PlantField();
  Object.assign(field, { planet, kinds, rules, radius: 120, ready: true });
  for (const cell of cells) {
    field.pending.set(cell.key, cell);
    field.wanted.add(cell.key);
  }
  field.finished = results;
  field.accept(up.clone().multiplyScalar(planet.R), 0);
  let count = 0;
  for (const cell of cells) {
    const local = buildPlantCell(planet, rules, cell);
    // Node's three entry point and the renderer-free worker module load
    // separate Vector3 constructors. Compare in the live scene's class.
    local.centre = new THREE.Vector3().copy(local.centre);
    assert.deepEqual(field.cells.get(cell.key), local);
    count += local.count;
  }
  assert.ok(count > 0);
  // A late result must not repopulate an old footprint or cross a new pad.
  const occupied = results.find(r => r.plants.count);
  const old = cells.find(c => c.key !== occupied.key);
  field.cells.clear();
  field.pending.set(old.key, old);
  field.pending.set(occupied.key, cells.find(c => c.key === occupied.key));
  field.wanted.delete(old.key);
  field.exclusions = () => () => true;
  field.finished = produce([...field.pending.values()]);
  field.accept(up, 1);
  assert.equal(field.cells.size, 0);
  assert.deepEqual(field.queue.map(c => c.key), [occupied.key]);
  assert.equal(field.build(field.queue[0], false).count, 0);
  delete field.exclusions;

  // A cold, vertical approach preloads a disk before the first visible frame.
  // If dispatch fails the same cells are still available for the local pass.
  field.toned = planet.flora?.grassTint ?? false;
  field.assign = () => assert.fail('hidden fields must not draw');
  field.worker = { postMessage() { throw new Error('test fallback'); }, terminate() {} };
  field.update(planet, up.clone().multiplyScalar(planet.R + 320), 320, 0);
  assert.ok(field.worker, 'no batch sent while the worker is downloading');
  assert.equal(field.pending.size, 0);
  assert.ok(field.cells.size, 'the foreground can plant before the worker starts');
  field.workerReady = true;
  field.dispatch(0);
  assert.equal(field.worker, null);
  assert.equal(field.pending.size, 0);
  const first = field.wanted.size;
  field.seenAt = performance.now() - 100;
  field.update(planet, up.clone().multiplyScalar(planet.R + 220), 220, 0);
  assert.ok(field.wanted.size > first * 2);
  assert.equal(field.cells.size + field.queue.length, field.wanted.size);
  assert.equal(field.count, 0);

  // The aft edge is outside both discovery disks. Keep the actual batch
  // long enough for an immediate turn, but never carry it across a jump.
  field.assign = () => {};
  const aft = field.build(cells[0], false);
  field.cells.set(cells[0].key, aft);
  const tangent = new THREE.Vector3(-up.z, 0, up.x).normalize();
  const cameraAt = x => aft.centre.clone().addScaledVector(tangent, x);
  field.seenFrom.copy(cameraAt(173));
  field.lastAltitude = 32;
  field.seenAt = performance.now() - 40;
  field.update(planet, cameraAt(186), 32, 0);
  assert.ok(!field.wanted.has(cells[0].key));
  assert.equal(field.cells.get(cells[0].key), aft);
  field.seenAt = performance.now() - 40;
  field.update(planet, cameraAt(186), 32, 0);
  assert.equal(field.cells.get(cells[0].key), aft);
  for (let x = 173; x >= 95; x -= 13) {
    field.seenAt = performance.now() - 40;
    field.update(planet, cameraAt(x), 32, 0);
    assert.equal(field.cells.get(cells[0].key), aft);
  }
  assert.ok(field.wanted.has(cells[0].key));
  field.update(planet, cameraAt(1000), 32, 0);
  assert.ok(!field.cells.has(cells[0].key));

  // Every place of a cell must hold a shrub or none as the rule says, also those
  // that were passed over without looking at their ground. Count actual terrain
  // queries so this cannot pass by silently doing full work.
  const camera = up.clone().multiplyScalar(planet.R + planet.height(up, planet.fullMaxFreq));
  const shrubRoots = density => {
    let queries = 0;
    const surface = Object.create(planet);
    surface.height = (...args) => { queries++; return planet.height(...args); };
    const shrubs = new SurfaceCells(false, 260, true);
    shrubs.shrubDensity = density;
    shrubs.update(surface, camera, Infinity);
    return { shrubs, roots: shrubs.nearby(camera, 260, 2, density), queries };
  };
  const dense = shrubRoots(SCRUB_DENSITY), sparse = shrubRoots(1.25), places = dense.shrubs.cells.length * SCRUB_LANES ** 2;
  let standing = 0;
  for (const cell of dense.shrubs.cells) for (let lane = 0; lane < SCRUB_LANES ** 2; lane++) {
    const seed = plantSeed(cell.seed, lane, 2), d = cell.data;
    const s = (lane % SCRUB_LANES + randomLane(seed, 1)) / SCRUB_LANES, t = (Math.floor(lane / SCRUB_LANES) + randomLane(seed, 2)) / SCRUB_LANES;
    const at = new THREE.Vector3(...[0, 1, 2].map(k => cell.origin.getComponent(k) + d[k + 4] * s + d[k + 8] * t + d[k + 12] * s * t));
    const flat = at.length(); at.normalize();
    const h = planet.height(at, planet.fullMaxFreq), moist = planet.solvedMoisture(at, planet.fullMaxFreq);
    const grows = h >= planet.seaLevel + 1 && randomLane(seed, 0) < scrubChance(planet, at, planet.groundAt(at, planet.fullMaxFreq), moist,
      planet.woodlandCover(at, planet.landT(h), moist, planet.fullMaxFreq), cell.steep);
    assert.equal(cell.contact[lane] > -48, grows, 'a shrub where the rule has one');
    if (!grows) continue;
    standing++;
    assert.ok(Math.abs(flat + cell.contact[lane] - planet.R - h) < 0.04, 'its foot on the ground');
  }
  assert.ok(standing > 0 && dense.roots.length > 0);
  // Fewer of them are some of the same ones. The ground sampled in another order
  // may differ in its last digits.
  const all = new Map(dense.roots.map(root => [root.id, root]));
  assert.ok(sparse.roots.length > 0 && sparse.roots.length < dense.roots.length);
  for (const root of sparse.roots) assert.ok(root.root.distanceTo(all.get(root.id).root) < 1e-3);
  assert.ok(dense.queries < places * 0.8 && sparse.queries < places * 0.6, `${dense.queries} and ${sparse.queries} of ${places}`);
  planet.dispose();
  console.log(`PASS: ${count} understory plants match worker placement, stale jobs, exclusions, vertical prefetch and fallback.`);
}

// Switching a batch to indirect drawing must leave the CPU-selected
// instances, including the full LOD overlap, available to both paths.
for (const indexed of [true, false]) {
  const kind = indexed ? 'stone' : 'understory';
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(indexed ? 9 : 9216), 3));
  if (indexed) geometry.setIndex(new THREE.Uint16BufferAttribute(new Uint16Array(3072), 1));
  const mesh = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 128);
  mesh.setColorAt(0, new THREE.Color(0xffffff));
  for (const [count, indirect] of [[80, false], [100, true], [80, true], [50, false], [0, false]]) {
    mesh.count = count;
    publishScanBatch(mesh, kind);
    assert.equal(mesh.count, count);
    assert.equal(mesh.visible, count > 0);
    assert.equal(mesh.userData.vegetationKind, indirect ? kind : null);
    if (!count) continue;
    assert.deepEqual(mesh.instanceMatrix.updateRanges, [{ start: 0, count: count * 16 }]);
    assert.deepEqual(mesh.instanceColor.updateRanges, [{ start: 0, count: count * 3 }]);
  }
}

// Two fields arriving concurrently share a retry. A missing collection
// falls back immediately and can become available on another landing.
{
  let calls = 0;
  const open = scanManifest('plants', () => '/plants/', async (url, options) => {
    calls++;
    assert.equal(url, '/plants/manifest.json');
    assert.ok(options.signal);
    if (calls === 1) throw new DOMException('timeout', 'TimeoutError');
    if (calls === 2) return new Response(null, { status: 503 });
    if (calls === 3) return new Response(null, { status: 404 });
    return Response.json({ plants: { fern: { file: 'fern.glb' } } });
  });
  const landing = open();
  assert.equal(open(), landing);
  assert.equal(await landing, null);
  assert.equal(calls, 3); // timeout and 503 retry in place, 404 ends this landing
  const library = await open();
  assert.equal(library.plants.fern.file, 'fern.glb');
  assert.equal(library, await open());
  assert.equal(calls, 4);
  let active = 0, peak = 0;
  const loader = {
    async parseAsync(bytes, path) {
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      if (bytes === 1) throw Error('Invalid GLB');
      return path + bytes;
    },
  };
  const fetchScan = async url => ({ ok: true, arrayBuffer: async () => Number(url.at(-1)) });
  const scans = await Promise.allSettled([0, 1, 2, 3, 4].map(i =>
    loadSurfaceScan(loader, '/rocks/' + i, fetchScan)));
  assert.equal(peak, 2);
  assert.equal(scans[1].status, 'rejected');
  assert.equal(scans[4].value, '/rocks/4');
  const disabled = scanManifest('rocks', () => null, () => { calls++; });
  assert.equal(await disabled(), null);
  assert.equal(calls, 4);
}

// The CPU must submit both meshes throughout a handover, including its
// boundary. The last plant uses the two-level shortcut on a three-level mesh.
{
  const field = new PlantField();
  field.grain = true;
  field.radius = 50;
  const levels = Array.from({ length: 3 }, () => ({
    geometry: new THREE.PlaneGeometry(), userData: {},
    instanceMatrix: new THREE.InstancedBufferAttribute(new Float32Array(16), 16),
    instanceColor: new THREE.InstancedBufferAttribute(new Float32Array(3), 3),
  }));
  field.meshes = levels;
  const kind = { variants: [levels], far: 50, near: 10, inner: 5, nearEnd: 12, outer: 18, close: 26,
    nearBand: [7, 10], midBand: [20, 24] };
  const plants = { count: 1, centre: new THREE.Vector3(), reach: 10,
    spans: [{ from: 0, to: 1, kind, zone: 60 }], root: [0, 0, 0], variant: [0], far: [1],
    axes: [1, 0, 0, 0, 1, 0, 0, 0, 1], shade: [1, 1, 1], exact: [1] };
  field.cells.set('one', plants);
  const draws = x => {
    field.assign(new THREE.Vector3(x, 0, 0));
    return levels.map(mesh => mesh.count);
  };
  assert.deepEqual(draws(4.99), [1, 0, 0]);
  assert.deepEqual(draws(5), [1, 1, 0]);
  assert.deepEqual(draws(12), [1, 1, 0]);
  assert.deepEqual(draws(12.01), [0, 1, 0]);
  assert.deepEqual(draws(18), [0, 1, 1]);
  assert.deepEqual(draws(26), [0, 1, 1]);
  assert.deepEqual(draws(26.01), [0, 0, 1]);
  assert.deepEqual(draws(55), [0, 0, 1]);
  assert.deepEqual(draws(55.01), [0, 0, 0]);
  plants.far[0] = 3;
  assert.deepEqual(draws(8), [1, 0, 1]);
  kind.inner = -0.5;
  assert.deepEqual(draws(0), [1, 0, 1]);
}

// Understory growth forms preserve the planted area and handedness of the
// east/up/north frame, including on an inclined surface.
{
  const up = new THREE.Vector3(1, 2, 3).normalize();
  const east = new THREE.Vector3(-2, 1, 0).normalize();
  const north = up.clone().cross(east);
  const axes = new Float32Array(9);
  for (const tilt of [-0.27, 0, 0.27]) for (const spread of [1, 1.15, 1.39]) {
    plantAxes(axes, 0, east, north, up, 2.71, 1.5, 0.8, spread, tilt);
    const [x, y, z] = [0, 3, 6].map(i => new THREE.Vector3().fromArray(axes, i));
    assert.ok(Math.abs(y.length() - 1.2) < 1e-6);
    assert.ok(Math.max(Math.abs(x.dot(y)), Math.abs(y.dot(z)), Math.abs(z.dot(x))) < 1e-6);
    assert.ok(Math.abs(x.cross(z).dot(y.normalize()) - 2.25) < 1e-6);
  }
}

// A grassy nine-metre square straddling four chart tiles at the pole.
const R = 1200000, camera = new THREE.Vector3(0, R + 1.7, 0);
const data = new Float32Array(24);
data[4] = data[10] = 9;
data[7] = data[17] = 1;
const cell = { data, seed:193, origin:new THREE.Vector3(-4.5, R, -4.5), woodland:true };
const desc = {}, planet = { group:new THREE.Group(), terrainMaterial:{userData:{wgslWorld:desc}},
  lod:{ renderedRadiusAt(dir, sample) {
    sample.cellSize = 1;
    sample.normal.set(0, 1, 0);
    return R / dir.y;
  } },
  // (every planet can be asked, but only one with rivers has an answer)
  groundAt: () => assert.fail('no landform to read') };
const field = new SurfaceCells(false, 84);
Object.assign(field, { planet, cells:[cell], distances:[0], prefix:() => 1 });
const geometry = new THREE.BoxGeometry(1, 0.1, 1);
const material = new THREE.MeshBasicMaterial();
const asset = { id:'dead_branch', geometries:[null, null, geometry], material, longest:1, about:{size:[1, 0.1, 1]} };
const rocks = { ready:true, planet, assets:[asset], tint:new Map([[asset, new THREE.Color()]]) };
const plants = { ready:false };
const source = { visible:true, geometry:{userData:{crowns:[0, 0]}}, plantField:{density:0.91} };
const scatter = { planet, field, meshes:{grassNear:source} };
const floor = new WoodlandFloor();
const update = x => floor.update(scatter, rocks, plants, camera.clone().setX(x), 2);
update(0);
assert.equal(desc.floor, floor);
const image = floor.map.image, original = image.data.slice();
// Replay the WebGPU uploads into a separate mirror. A turn at a seam
// must not leave the old row of shade behind.
const previousUsage = globalThis.GPUTextureUsage;
globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 4, COPY_DST: 2 };
let written = 0, destroyed = 0;
const gpu = new TexelData({
  createTexture({ size:[width, height], format }) {
    assert.equal(format, 'r8unorm');
    return { width, height, format, bytes:new Uint8Array(width * height), destroy() { destroyed++; } };
  },
  queue:{ writeTexture({ texture, origin:[x, y] = [0, 0] }, data, { offset = 0, bytesPerRow }, [w, h]) {
    written += w * h;
    for (let j = 0; j < h; j++) {
      const start = offset + j * bytesPerRow;
      texture.bytes.set(data.subarray(start, start + w), x + (j + y) * texture.width);
    }
  } },
});
const publish = () => {
  written = 0;
  assert.deepEqual(gpu.resolve(floor.map).bytes, image.data);
  return written;
};
assert.equal(publish(), original.length);
assert.equal(publish(), 0);
assert.ok(original.some(v => v > 150));
const count = floor.batches.get(asset.id).mesh.count;
assert.ok(count > 0);
const u = new THREE.Vector4(), v = new THREE.Vector4();
floor.sync(camera, u, v);
const root = new THREE.Vector4(1, -1.7, 2, 1);
const uv = [root.dot(u), root.dot(v)];
update(5);
assert.ok(publish() > 0 && written < original.length);
while (floor.pending) { update(5); publish(); }
floor.sync(camera.clone().setX(5), u, v);
root.x -= 5;
assert.ok(Math.abs(root.dot(u) - uv[0]) < 1e-8 && Math.abs(root.dot(v) - uv[1]) < 1e-8);
update(-13);
update(0);
assert.equal(publish(), original.length);
assert.deepEqual(image.data, original);
assert.equal(floor.batches.get(asset.id).mesh.count, count);
// A tree can arrive after the grass without a camera step, then be felled.
// Neither event should leave stale contact texels under the walker.
const trunk = { root:new THREE.Vector3(1,R,1), up:new THREE.Vector3(0,1,0), variation:.44, contacts:[] };
const grove = { planet, u:new THREE.Vector3(1,0,0), v:new THREE.Vector3(0,0,1), trees:[trunk],
  version:1, sample:(_,out)=>out.fill(0), conifer:()=>0 };
desc.scrub = { grove };
update(0);
const first = image.data.slice(), retained = floor.tiles.slice();
trunk.contacts = [{ p:new THREE.Vector3(1.7,R,1), height:0, span:.2, column:1 }];
grove.version++;
update(0);
assert.ok(image.data.some((value,i)=>value > first[i]));
assert.ok(floor.tiles.filter((tile,i)=>tile===retained[i]).length >= 21);
trunk.contacts = [];
grove.version++;
update(0);
assert.deepEqual(image.data,first);
delete desc.scrub;
let disposed = 0;
floor.map.addEventListener('dispose', () => disposed++);
geometry.addEventListener('dispose', () => assert.fail('floor disposed a shared scan'));
material.addEventListener('dispose', () => assert.fail('floor disposed a shared material'));
floor.clear();
floor.clear();
assert.equal(disposed, 1);
assert.equal(destroyed, 1);
if (previousUsage === undefined) delete globalThis.GPUTextureUsage;
assert.equal(planet.group.children.length, 0);
assert.equal(desc.floor, null);
floor.update(scatter, {ready:false}, plants, camera, 1);
assert.equal(floor.batches.size, 0);
assert.ok(floor.map.image.data.some(v => v > 150));
planet.R = R;
field.publishedAnchor = new THREE.Vector3(0, R, 0);
floor.update(scatter, {ready:false}, plants, camera.clone().setX(500), 1);
assert.equal(desc.floor, null);
assert.equal(floor.map, null);
update(0);
assert.ok(desc.floor);
floor.update(scatter, rocks, plants, camera, 701);
assert.equal(desc.floor, null);
floor.clear();
console.log('PASS: rolling floor returns to identical contact texels, respects camera offsets and borrows scans safely');
