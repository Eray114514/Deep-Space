import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Planet, TYPES } from '../src/planet.js';
import { rockPatch } from '../src/rock-geology.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { cubeFaces, sampleGrid, rimOffset } from '../src/terrain-grid.js';
import { vertexRequest, prepareVertices } from '../src/terrain-vertices.js';
import { SurfaceMotion, splitPriority, streamDistance } from '../src/surface-motion.js';
import { gridEdges, TerrainPrefetch } from '../src/terrain-prefetch.js';
import { TerrainHeightOracle } from './terrain-height-oracle.js';
import { frequencyBlend, clamp } from '../src/noise.js';
import { makeRng } from '../src/rng.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

// The land of these worlds is solved, not summed from noise. A worker that got
// it by snapshot must stand on the same ground and grow the same woods, and
// ground drawn from afar must lie close to what it turns out to be.
for (const bodyId of ['planet-0', 'planet-1']) {
  const { spec, tuning } = canonicalHomeBody({ bodyId });
  const world = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true });
  assert.ok(world.landform, bodyId + ' has a solved landform');
  // A copy that has seen nothing yet, as a worker's: where the sea takes a low shore over it has to
  // know the lie of the land as one that has been about does. (NaN there sowed shrubs at no height.)
  if (bodyId === 'planet-0') {
    const fresh = TerrainHeightField.fromSnapshot(structuredClone(world.createTerrainSnapshot())), q = 1 / Math.hypot(0.52903124, 0.54095508, 0.65382990);
    const shore = { x: 0.52903124 * q, y: 0.54095508 * q, z: 0.65382990 * q };
    for (const [name, value] of Object.entries(fresh.groundAt(shore, fresh.fullMaxFreq))) assert.ok(!Number.isNaN(value), name + ' of a low shore is a number');
    assert.ok(Number.isFinite(fresh.solvedMoisture(shore, fresh.fullMaxFreq)), 'its moisture is a number');
    // What a place is like must not hang on what was asked before. Here one brook ends where the next begins,
    // and the last digit of its bed told whether that one is dry: seven metres of ground, either way.
    const copy = () => TerrainHeightField.fromSnapshot(structuredClone(world.createTerrainSnapshot())), first = copy(), later = copy(), { fullMaxFreq } = world;
    const bank = { x: 0.12398924306678075, y: -0.6812990279996317, z: -0.721427960402481 };
    later.height({ x: 0.1240253369840568, y: -0.6817594720084478, z: -0.7209866421181144 }, world.freqAtLevel(7));
    const apart = first.height(bank, fullMaxFreq) - later.height(bank, fullMaxFreq);
    assert.ok(Math.abs(apart) < 0.01, `the same ground whoever asks, and when: ${apart} m apart`);
  }
  const worker = TerrainHeightField.fromSnapshot(structuredClone(world.createGridSnapshot()));
  const dir = new THREE.Vector3(), count = 6000, coarse = world.freqAtLevel(5);
  let land = 0, wooded = 0, peaks = 0, drift = 0, swapped = 0;
  for (let i = 0; i < count; i++) {
    const y = 1 - 2 * (i + 0.5) / count, r = Math.sqrt(1 - y * y), phi = i * 2.39996323;
    dir.set(r * Math.cos(phi), y, r * Math.sin(phi));
    const h = world.height(dir, world.fullMaxFreq), afar = world.height(dir, coarse);
    assert.equal(h, worker.height(dir, world.fullMaxFreq));
    assert.equal(afar, worker.height(dir, coarse));
    if ((h > world.seaLevel) !== (afar > world.seaLevel)) swapped++;
    if (h <= world.seaLevel) continue;
    land++;
    const t = world.landT(h), moisture = world.landMoisture(dir);
    const cover = world.woodlandCover(dir, t, moisture, world.fullMaxFreq);
    assert.equal(cover, worker.woodlandCover(dir, t, moisture, world.fullMaxFreq));
    assert.ok(cover >= 0 && cover <= 1);
    if (cover > 0.3) wooded++;
    if (h < world.seaLevel + 1800) continue;
    peaks++;
    drift += afar - h;
  }
  assert.ok(land > 200 && land < count * 0.7, bodyId + ': land ' + land);
  assert.ok(swapped < count * 0.01, bodyId + ': shores wander as they resolve: ' + swapped);
  if (bodyId === 'planet-0') {
    assert.ok(wooded > 200, 'woods: ' + wooded);
    assert.ok(peaks > 40, 'ranges: ' + peaks);
    assert.ok(Math.abs(drift / peaks) < 90, 'mountains change height as they resolve: ' + drift / peaks);
  }
  console.log(`${bodyId}: ${land} of ${count} on land, ${wooded} wooded, ${peaks} high, drift ${(drift / Math.max(peaks, 1)).toFixed(1)} m, ${swapped} shores moved`);
  world.dispose();
}

// Same numbers but for the last bits of a 32-bit float.
function assertNear(actual, expected, message, reach = 1e-6) {
  assert.equal(actual.length, expected.length, message);
  for (let i = 0; i < actual.length; i++) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= reach, `${message}[${i}]: ${actual[i]} for ${expected[i]}`);
  }
}

// A prepared grid must land on the same triangle and carry the same
// surface weights as a cold synchronous build across the 32->64 step.
{
  const { spec, tuning } = canonicalHomeBody();
  const p = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true });
  const field = TerrainHeightField.fromSnapshot(p.createGridSnapshot());
  const lod = p.lod;
  let parent = lod.roots[0];
  lod.buildNodeMesh(parent);
  for (const index of [1, 0, 3, 1, 0]) {
    lod.createChildren(parent);
    const child = parent.children[index];
    const { level, face, u0, v0, u1, v1 } = child;
    const job = structuredClone({ level, face, u0, v0, u1, v1, cells: p.gridCellsAtLevel(level),
      frequency: p.freqAtLevel(level), vertices: vertexRequest(child) });
    const samples = sampleGrid(field, job);
    const data = prepareVertices(field, job, samples);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.relativePositions, 3));
    geometry.computeBoundingSphere();
    const { center, radius } = geometry.boundingSphere;
    assert.deepEqual(data.bounds, [...center.toArray(), radius]);
    if (level === 4) {
      // A reversal must transfer grid ownership once, prepare the new
      // parent-relative mesh off-thread and ignore yielded foreground jobs.
      const sampler = {
        postMessage(input, transfer) { this.request = structuredClone(input, { transfer }); },
        terminate() {},
      };
      const pool = new TerrainPrefetch({ threads: 3, spawn: () => sampler });
      lod.focused = true;
      pool.remember(child, { ...samples, vertices: data });
      pool.restore(child);
      child.building = true;
      pool.pump(parent.children);
      assert.notEqual(pool.slots[0].busy.node, child);
      pool.stop();
      child.building = false;
      pool.remember(child, samples);
      pool.restore(child);
      pool.pump(parent.children);
      const request = sampler.request;
      assert.equal(samples.heights.byteLength, 0);
      assert.ok(request.samples && !request.samples.vertices);
      request.samples.vertices = prepareVertices(field, request, request.samples);
      sampler.onmessage({ data: request.samples });
      const restored = pool.take(child);
      assert.deepEqual(restored.vertices.packed, data.packed);
      assert.deepEqual(restored.vertices.shadow.packed, data.shadow.packed);
      pool.stop();
      lod.focused = false;
    }
    const { attributes } = lod.buildNodeMesh(child).geometry;
    assertNear(data.relativePositions, attributes.position.array, 'positions', 1e-2);
    assertNear(data.normals, attributes.normal.array, 'normals');
    assertNear(data.packed, attributes.aMat.data.array, 'materials', 1e-3);
    assertNear(data.shadow.packed, attributes.aLocal.data.array, 'shadow positions', 1e-3);
    assert.equal(attributes.aLocal.data, attributes.aPositionDelta.data);
    assert.notEqual(attributes.aLocal.data, attributes.aMat.data);
    assert.equal(data.shadow.stride, 6);
    assert.ok(Math.abs(data.maxMorphHeightDelta - child.parentPeak) < 1e-2);
    parent = child;
  }
  const sea = p.waterLod;
  const root = sea.roots[2];
  sea.buildNodeMesh(root);
  sea.createChildren(root);
  for (const child of root.children) {
    const { level, face, u0, v0, u1, v1 } = child;
    const cells = sea.planet.gridCellsAtLevel(level);
    const job = structuredClone({ level, face, u0, v0, u1, v1, cells, depth: true,
      frequency: sea.planet.depthFreqAtLevel(level), vertices: vertexRequest(child) });
    let count = 0;
    const grid = sampleGrid({ seaLevel: field.seaLevel, height(d, f) {
      count++;
      return field.height(d, f);
    } }, job);
    // a level that reads the bed as finely as its parent takes over the vertices they share
    assert.equal(count, (cells + 1) ** 2 - (sea.planet.sharesDepth(level) ? (cells / 2 + 1) ** 2 : 0));
    const data = prepareVertices(field, job, grid);
    const { attributes } = sea.buildNodeMesh(child).geometry;
    assertNear(data.relativePositions, attributes.position.array, 'positions', 1e-2);
    assertNear(data.normals, attributes.normal.array, 'sea normals');
    assertNear(data.packed, attributes.aDepth.data.array, 'sea depths', 1e-3);
  }
  p.dispose();
}

const oldBlend = (f, maxFreq) => {
  if (!Number.isFinite(maxFreq)) return 1;
  const t = clamp(Math.log2(Math.max(maxFreq,1e-12)/Math.max(f,1e-12)),0,1);
  return t*t*(3-2*t);
};
const rng = makeRng('exact-height-snapshot-contract');
let blends = 0, heights = 0;
for (const f of [NaN, Infinity, -Infinity, 0, 1e-14, 1e-12, 1e-9, 1, 2.3, 1e8, 1e308]) {
  for (const cap of [NaN, Infinity, -Infinity, -1, 0, 1e-14, 1e-12,
    f*(1-Number.EPSILON), f, f*(1+Number.EPSILON), f*1.5, f*2*(1-Number.EPSILON), f*2, f*2*(1+Number.EPSILON)]) {
    assert.equal(frequencyBlend(f,cap),oldBlend(f,cap)); blends++;
  }
}
for (let i=0;i<20000;i++) {
  const f=2**(rng()*80-40),cap=f*2**(rng()*6-3);
  assert.equal(frequencyBlend(f,cap),oldBlend(f,cap)); blends++;
}
for (const type of Object.keys(TYPES)) {
  const planet = new Planet({ seed: `height-snapshot:${type}`, name: type, type,
    posUniv: new THREE.Vector3(), radius: 6000000,
    tuning: { oceanProfile: type==='ocean'?'pelagic-storm':undefined },
    formation: { tectonicActivity:.7, volcanicActivity:.6, impactRate:.8, erosion:.4, waterInventory:.5 } });
  const snapshot = planet.createTerrainSnapshot();
  const field = TerrainHeightField.fromSnapshot(structuredClone(snapshot));
  const gridField = TerrainHeightField.fromSnapshot(structuredClone(planet.createGridSnapshot()));
  const mask = new THREE.Vector4();
  for (let face = 0; face < 6; face++) {
    for (const depth of [false, true]) {
      const frequency = depth ? planet.fullMaxFreq : planet.freqAtLevel(6);
      const { heights, lowland, extra, rim } = sampleGrid(gridField, { face, depth, frequency, cells: 16, level: 6,
        u0: -0.75, v0: 0.125, u1: -0.5, v1: 0.375 });
      assert.equal(!!lowland, !!planet.lowlandAmp && !depth);
      assert.equal(!!extra, !depth);
      for (let j = 0; j <= 16; j++) for (let i = 0; i <= 16; i++) {
        const dir = cubeFaces[face](-0.75 + i / 64, 0.125 + j / 64, new THREE.Vector3()).normalize();
        const h = depth ? planet.bedHeight(dir, frequency) : planet.height(dir, frequency);
        if (depth) {
          // Whichever of the two is asked for first, and land and water where they are.
          for (const afloat of [true, false]) { planet._afloat = afloat; assert.ok(Math.abs(planet.bedHeight(dir, frequency) - h) < 1e-3); }
          assert.equal(h < planet.seaLevel, planet.height(dir, frequency) < planet.seaLevel);
        }
        // The same ground reached in another order may differ in its last digits.
        assert.ok(Math.abs(heights[j * 17 + i] - (depth ? planet.seaLevel - h : h)) < (depth ? 1e-3 : 1e-4));
        if (!depth && (!i || !j || i === 16 || j === 16)) {
          // Original intrinsic normal, including the polar tangent.
          const t = Math.abs(dir.y) < 0.95
            ? new THREE.Vector3(-dir.z, 0, dir.x).normalize()
            : new THREE.Vector3(1, 0, 0).projectOnPlane(dir).normalize();
          const point = (tangent, sign) => {
            const n = dir.clone().addScaledVector(tangent, sign * (Math.PI/2) / (16*64)).normalize();
            return n.multiplyScalar(planet.R + planet.height(n, frequency));
          };
          const diff = tangent => point(tangent,1).sub(point(tangent,-1));
          const normal = diff(t).cross(diff(dir.clone().cross(t))).normalize();
          if (normal.dot(dir) < 0) normal.negate();
          assert.ok(new THREE.Vector3().fromArray(rim, rimOffset(i,j,16)).distanceTo(normal) < 1e-6);
        }
        if (extra) {
          planet.extrasAt(dir, h, frequency, mask);
          const offset = (j * 17 + i) * 4;
          for (let c = 0; c < 4; c++) assert.ok(Math.abs(extra[offset + c] - mask.getComponent(c)) < 1e-6);
        }
        if (lowland && !planet.landform) {
          const bank = h - Math.max(planet.landDatum, planet.seaLevel);
          const expected = bank > 0 && bank < 1800 ? planet.lowlandShape(dir, frequency) : 0;
          assert.ok(Math.abs(lowland[j * 17 + i] - expected) < 1e-6, `${type} ${depth} ${bank}: ${lowland[j * 17 + i]} for ${expected}`);
        }
      }
    }
  }
  const oracle = Object.assign(Object.create(planet), { craters: TerrainHeightOracle.prototype.craters });
  for (let i=0;i<1800;i++) {
    const dir = new THREE.Vector3(rng()*2-1,rng()*2-1,rng()*2-1).normalize();
    const cap = [planet.fullMaxFreq,1e9,0,5,50,300][i%6];
    const expected = TerrainHeightField.prototype.height.call(oracle,dir,cap);
    assert.ok(Math.abs(planet.height(dir,cap)-expected) < 1e-4,`${type} live height`);
    assert.ok(Math.abs(field.height(dir,cap)-expected) < 1e-4,`${type} snapshot height`);
    if (type === 'barren') {
      const material = {};
      assert.equal(field.height(dir, cap, material), expected);
      gridField.extrasAt(dir, expected, cap, mask, material);
      // old lava, ground lately broken, brightness and rock; stones lie on the second
      const { ejecta } = material;
      assert.equal(mask.y, ejecta);
      assert.ok(mask.toArray().every(v => v >= -1e-9 && v <= 1));
      for (const large of [true,false]) {
        assert.ok(rockPatch(planet, dir, large, ejecta) >= rockPatch(planet, dir, large, 0));
      }
      assert.deepEqual(gridField.extrasAt(dir,expected,cap,new THREE.Vector4()),mask);
    }
    heights++;
  }
  const probe = new THREE.Vector3(1,2,-3).normalize(), before=field.height(probe);
  snapshot.parameters.contAmp*=5; snapshot.noise.nA.perm.fill(0); planet.contAmp*=7;
  assert.equal(field.height(probe),before,'Snapshot restore must own its parameters/permutations');
  if (!planet.bare) assert.equal(field._craterField.slots.length,2);
}
assert.throws(()=>TerrainHeightField.fromSnapshot({version:2}),/Unsupported/);

// Two worlds with the same radius can reuse a worker. Sampling the
// very same lattice cell must still select the new seed at each scale.
{
  const dir = new THREE.Vector3(-3, 5, 1).normalize();
  for (const far of [false, true]) {
    const sample = intSeed => rockPatch({ R: 66000, intSeed }, dir, far, 0);
    const first = Array.from({ length: 64 }, (_, seed) => sample(seed));
    assert.ok(new Set(first).size > 1);
    for (let i = first.length - 1; i >= 0; i--) assert.equal(sample(i), first[i]);
  }
}

// Same-LOD row transfer avoids five height queries per shared edge
// vertex and must reproduce the complete grid including both corners.
{
  const { spec, tuning } = canonicalHomeBody();
  const p = new Planet({ ...spec, tuning, posUniv: new THREE.Vector3(), deferRoots: true });
  const field = TerrainHeightField.fromSnapshot(p.createGridSnapshot());
  const n = 16, span = 1/32, frequency = p.freqAtLevel(6);
  const lod = { focused: true, planet: { gridCellsAtLevel: () => n, freqAtLevel: () => frequency } };
  const cell = (u0,v0) => ({ lod, face: 0, level: 6, frequency, cells:n, u0,v0,u1:u0+span,v1:v0+span });
  const target = cell(-.96875,-.3125);
  // Borrowed rows were worked out from the neighbour's own list of rivers,
  // so they agree to a tenth of a millimetre and not to the last bit.
  const sameGrid = (got,want) => {
    assert.deepEqual(Object.keys(got),Object.keys(want));
    for (const key of Object.keys(want)) {
      assert.equal(got[key]?.length,want[key]?.length,key);
      want[key]?.forEach?.((v,i) => assert.ok(Math.abs(v-got[key][i]) <= 1e-4,key));
    }
  };
  const expected = sampleGrid(field,target);
  const pool = new TerrainPrefetch();
  const x = target.u0, y = target.v0;
  let count = 0;
  const height = field.height.bind(field);
  field.height = (...args) => { count++; return height(...args); };
  for (const [u,v] of [[x,y-span],[x,y+span],[x+span,y],[x-span,y]]) {
    const next = cell(u,v);
    pool.remember(next,sampleGrid(field,next));
    const edges = gridEdges(target,n);
    count = 0;
    sameGrid(sampleGrid(field,{ ...target, edges }),expected);
  }
  assert.equal(count,(n-1)**2);
  // Ready but unpublished sibling jobs can supply rows without taking the
  // grid, detaching its buffers, or accessing the cache of another planet.
  const other = { ...lod, recentGrids: new Map() };
  const sibling = cell(x+span,y);
  const jobs = new Map([[sibling, { values: sampleGrid(field,sibling) }]]);
  assert.equal(gridEdges({ ...target, lod: other },n,jobs), null);
  const edges = gridEdges(target,n,jobs);
  sameGrid(sampleGrid(field,{ ...target, edges }),expected);
  assert.equal(gridEdges({ ...target, face:1 },n), null);
  assert.equal(gridEdges({ ...target, level:7 },n), null);
  pool.forget(lod);
  const ready = gridEdges(target,n,jobs);
  count = 0;
  sameGrid(sampleGrid(field,{ ...target, edges: ready }),expected);
  assert.equal(count,(n+1)**2 + n*16 - (n+1)*5);
  assert.equal(jobs.get(sibling).values.rim.length,n*12);

  const ocean = { focused: true, planet: { gridCellsAtLevel: () => n, depthField: field, depthFreqAtLevel: () => field.fullMaxFreq } };
  const depth = (u, v) => ({ ...cell(u,v), depth: true, lod: ocean, frequency: field.fullMaxFreq });
  const sea = depth(x,y);
  const depths = sampleGrid(field,sea);
  for (const [u,v] of [[x,y-span],[x,y+span],[x+span,y],[x-span,y]]) {
    const neighbor = depth(u,v);
    pool.remember(neighbor,sampleGrid(field,neighbor));
  }
  const shoreline = gridEdges(sea,n);
  count = 0;
  sameGrid(sampleGrid(field,{ ...sea, edges: shoreline }),depths);
  assert.equal(count,(n-1)**2);
  pool.forget(ocean);
}

// Flight prediction is in metres along the surface. Neither a radial
// dive nor a teleport is a reason to run ahead of the landing point.
{
  const motion = new SurfaceMotion();
  const camera = new THREE.Vector3(10000, 0, 0);
  motion.update(camera, 9000, 1);
  motion.update(camera.setX(9500), 9000, 51);
  assert.equal(motion.speed, 0);
  assert.ok(motion.descent > 80 && motion.lead.equals(camera));
  assert.ok(motion.splitEye.x < camera.x && motion.splitEye.x >= camera.x - 280);
  assert.equal(motion.splitEye.z, 0);
  motion.update(camera.setZ(80), 9000, 101);
  assert.equal(motion.descent, 0);
  assert.ok(motion.ascent > 0);
  assert.ok(motion.speed > 500 && motion.lead.z > camera.z);
  const lod = { motion, camLocal: camera, viewForward: new THREE.Vector3(), nodeDistance: () => 600 };
  const front = { lod, size: 120, centerPos: camera.clone().setZ(770) };
  const rear = { lod, size: 120, centerPos: camera.clone().setZ(-610) };
  assert.ok(streamDistance(front) < streamDistance(rear));
  motion.update(camera.setZ(35), 9000, 151);
  assert.ok(motion.velocity.z < 0 && streamDistance(rear) < streamDistance(front));
  motion.update(camera.setZ(5000), 9000, 201);
  assert.equal(motion.speed, 0);
  assert.ok(motion.splitEye.equals(camera), 'no prediction across a teleport');
  motion.update(camera.setZ(5050), 9000, 1010);
  assert.equal(motion.speed, 0);
}

// Workers and foreground publication score the whole visible family. A
// stale view cannot keep the preference on siblings after a camera turn.
{
  const lod = { _frame: 7, focused: true, camLocal: new THREE.Vector3(), viewCone: .67,
    viewForward: new THREE.Vector3(0, 0, 1), nodeDistance: () => 600 };
  const parent = { lod, processedFrame: 7, size: 200, centerPos: new THREE.Vector3(0, 0, 700) };
  const child = { lod, parent, size: 100 };
  const warm = splitPriority(parent, false);
  parent.splitPriority = splitPriority(parent, true);
  assert.ok(parent.splitPriority > warm);
  assert.ok(streamDistance(child) < 6);
  assert.equal(streamDistance(child, true), 6, 'ground blockers ignore view bias');
  lod._frame++;
  lod.viewForward.negate();
  assert.equal(streamDistance(child), 6);
  assert.ok(splitPriority(parent, true) < parent.splitPriority);
  lod.startupPriority = true;
  assert.equal(splitPriority(parent, true), 0);
}

// A retired node may be requested again before an old worker result arrives.
// Neither a cancelled result nor a failed worker can publish stale heights.
const workers = [];
const pool = new TerrainPrefetch({ threads: 12, spawn: () => {
  const worker = { postMessage(message) { this.message = message; }, terminate() { this.closed = true; } };
  workers.push(worker);
  return worker;
} });
const makeTree = name => ({
  focused: true, nodeDistance: () => 1, sampleHits: 0,
  planet: { gridCellsAtLevel: () => 8, freqAtLevel: () => 64, createTerrainSnapshot: () => ({ name }) },
});
const nodes = lod => Array.from({ length: 10 }, (_, ix) => ({ lod, size: 12, level: 4, ix }));
const first = nodes(makeTree('first')), second = nodes(makeTree('second'));
pool.pump(first, first[0]);
assert.equal(workers.length, 3);
assert.ok(!pool.jobs.has(first[0]));
const data = { heights: new Float64Array(81), lowland: null };
pool.cancel(first[1]);
const running = pool.jobs.get(first[2]);
assert.equal(pool.take(first[2]), undefined);
assert.equal(pool.jobs.get(first[2]), running, 'foreground fallback retains a live worker result');
workers.forEach(worker => worker.onmessage({ data }));
assert.equal(pool.take(first[1]), undefined);
const arrival = first[0].lod.lastGridDelivery;
assert.ok(Number.isFinite(arrival));
assert.equal(pool.delivering(first[0].lod, arrival), false, 'no busy slots');
assert.equal(pool.take(first[2]), data);
assert.equal(first[0].lod.sampleHits, 1);
pool.pump(second);
assert.ok(workers.every(worker => worker.message.snapshot.name === 'second'));
workers[0].onmessage({ data: { heights: new Float64Array(3), lowland: null } });
assert.equal(pool.failed, true);
assert.equal(pool.jobs.size, 0);
assert.ok(workers.every(worker => worker.closed));
pool.pump(first);
assert.equal(pool.slots.length, 0);

// Only one successor per hot lane. Cancelling its predecessor must
// not assign a retired tile's payload to the next request.
{
  const flight = new TerrainPrefetch({ threads: 24, spawn: () => ({ postMessage() {}, terminate() {} }) });
  const land = makeTree('flyover');
  land.motion = { speed: 500, lead: new THREE.Vector3() };
  land.viewForward = new THREE.Vector3(0,0,1);
  land.camLocal = new THREE.Vector3();
  const tiles = [...nodes(land), ...nodes(land), ...nodes(land)];
  for (const tile of tiles) tile.centerPos = new THREE.Vector3();
  flight.pump(tiles);
  assert.equal(flight.jobs.size, 2*flight.limit-1);
  assert.ok(!flight.slots[0].next);
  assert.equal(flight.slots.length, flight.limit);
  land.motion = { speed: 0, descent: 500 };
  const backlog = [...tiles, ...nodes(land), ...nodes(land)];
  for (const tile of backlog) tile.centerPos ??= new THREE.Vector3();
  flight.pump(backlog);
  assert.equal(flight.slots.length, 10, 'extra samplers only on a fast pass with a backlog');
  assert.equal(flight.jobs.size, 2*flight.flightLimit-1);
  const slot = flight.slots[1], { busy, next } = slot;
  slot.headSince = performance.now() - 150;
  flight.cancel(busy.node);
  land.motion.speed = 0;
  flight.pump(tiles.slice(0, 4));
  slot.worker.onmessage({ data });
  assert.equal(slot.busy, next);
  assert.equal(slot.slow, true);
  flight.pump(backlog);
  assert.equal(slot.next, null, 'a slow lane must be free to pivot after its queued tile');
  assert.equal(flight.take(busy.node), undefined);
  assert.equal(next.values, undefined);
  const blocker = backlog.at(-1);
  land._frame = 7;
  blocker.urgentFrame = land._frame;
  assert.ok(!flight.jobs.has(blocker));
  slot.headSince = performance.now();
  slot.worker.onmessage({ data });
  assert.equal(slot.slow, false);
  assert.equal(slot.busy.node, blocker, 'ground dependency overtakes speculative work');
  assert.ok(slot.busy && slot.next, 'fast lane resumes speculation without waiting for another frame');
  assert.equal(flight.take(next.node), data);
  flight.stop();
}

// A full horizon cache must not lock out the next split during a descent.
const sampler = { postMessage() {}, terminate() {} };
const flight = new TerrainPrefetch({ threads: 3, spawn: () => sampler });
const land = makeTree('land');
land._frame = 7;
const horizon = Array.from({ length: 160 }, () => ({ lod: land, size: 12, level: 4 }));
for (let i = 0; i < horizon.length; i++) {
  flight.pump(horizon);
  if (!flight.slots[0].busy) break;
  sampler.onmessage({ data });
}
const full = flight.jobs.size;
assert.ok(full > 1 && full < horizon.length);
const parent = {};
const active = { lod: land, parent, level: 10, size: 6, urgentFrame: 7 };
const sibling = { ...active };
const peer = { ...active, parent: {} };
const blocker = { ...peer, level: 9 };
const queue = [...horizon, active, peer, sibling, blocker];
horizon[0].urgentFrame = 7;
horizon[1].urgentFrame = 6;
flight.pump(queue, active);
assert.equal(flight.slots[0].busy.node, blocker);
assert.equal(flight.jobs.size, full);
assert.ok(flight.jobs.has(horizon[0]));
assert.ok(!flight.jobs.has(horizon[1]));
sampler.onmessage({ data });
flight.pump(queue, active);
assert.equal(flight.slots[0].busy.node, sibling);
sampler.onmessage({ data });
land._frame++;
flight.pump(queue, active);
assert.equal(flight.slots[0].busy, null);
assert.equal(flight.take(sibling), data);
flight.stop();

// A high-altitude descent can leave many prepared water grids queued
// behind all the new land tiles. No dependency is marked urgent up here.
const coast = new TerrainPrefetch({ threads: 24, spawn: () => ({
  postMessage() {}, terminate() {},
}) });
const sea = makeTree('water');
sea.planet.depthField = land.planet;
sea.planet.bakeDepth = true;
sea.planet.depthFreqAtLevel = () => 1;
const ocean = horizon.map(node => ({ ...node, lod: sea }));
coast.pump(ocean);
for (let i = 0; i < full; i++) {
  for (const slot of coast.slots) if (slot.busy) slot.worker.onmessage({ data });
}
assert.ok(coast.jobs.size > 0 && coast.jobs.size < full, 'water should warm without saturating the pool');
const mixed = [...ocean,...horizon];
land._frame = 10;
coast.pump(mixed);
assert.equal(coast.slots.length, coast.limit);
for (let wave = 0; wave < 2; wave++) {
  for (const slot of coast.slots) {
    assert.equal(slot.busy?.node.lod, land, 'all workers can still prepare terrain');
    slot.worker.onmessage({ data });
  }
}
assert.equal(coast.jobs.size, full);
coast.stop();

const reuse = new TerrainPrefetch({ threads: 3, spawn: () => sampler });
const tree = makeTree('reuse');
tree.sampleReuses = 0;
const tiles = nodes(tree).map((node,i) => ({ ...node, face: 1, u0: i/16, v0: 0 }));
reuse.pump(tiles);
sampler.onmessage({ data });
assert.equal(reuse.take(tiles[0]), data);
const revisit = { ...tiles[0] };
reuse.restore({ ...revisit, lod: makeTree('elsewhere') });
assert.equal(reuse.jobs.size, 0);
reuse.restore(revisit);
assert.equal(reuse.take(revisit), data);
assert.equal(tree.sampleReuses, 1);
assert.equal(reuse.bytes, data.heights.byteLength);
reuse.forget(tree);
assert.equal(reuse.bytes, 0);
reuse.stop();

// When the renderer stalls, keep filling the live backlog. An unrelated
// queue or a retired generation must not be captured by the worker closure.
const continuous = new TerrainPrefetch({ threads: 3, spawn: () => sampler });
continuous.pump(horizon, horizon[0]);
sampler.onmessage({ data });
assert.equal(continuous.slots[0].busy.node, horizon[2]);
assert.ok(continuous.delivering(land, land.lastGridDelivery + 16));
assert.equal(continuous.delivering(land, land.lastGridDelivery + 150), false);
assert.equal(continuous.delivering(tree, land.lastGridDelivery + 16), false);
continuous.idle();
sampler.onmessage({ data });
assert.equal(continuous.slots[0].busy, null);
continuous.stop();
console.log(`PASS: exact terrain snapshot/oracle (${heights} heights, all 8 planet types and 6 cutoffs; ${blends} blend cases), independent ownership and bounded crater cache.`);
