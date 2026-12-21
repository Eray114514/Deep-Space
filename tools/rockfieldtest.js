// The rock field without a browser or the scanned assets: where rocks are put
// is a pure function of the planet, none lie under the sea, and a walker steps
// onto a low rock and is turned aside by a tall one.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Planet } from '../src/planet.js';
import { RockField, rockPresence, rockTiers } from '../src/rock-field.js';
import { regolithCover, rockPatch } from '../src/rock-geology.js';
import { createRockProducer, rockSnapshot } from '../src/rock-stream.js';
import { discover } from '../src/vegetation/surface-cells.js';
import { updatePlantFootprints } from '../src/vegetation/plant-footprints.js';

const home = canonicalHomeBody();
const planet = new Planet({ seed: home.spec.seed, name: home.spec.name, posUniv: new THREE.Vector3(), type: home.spec.type,
  isMoon: home.spec.isMoon, radius: home.spec.radius, atmosphere: home.spec.atmosphere, clouds: home.spec.clouds,
  formation: home.spec.formation, ringSystem: home.spec.ringSystem, tuning: home.tuning });

// a block one metre high and two across, and a slab a quarter of a metre high
function standIn(id, role, height) {
  const n = 8, cell = 0.25;
  return { id, role, reach: 1.5, footprint: 1, longest: 2, flat: role === 'scatter', mean: new THREE.Color(0.1, 0.1, 0.1),
    about: { size: [2, height, 2], grid: { cell, nx: n, nz: n, x0: -1, z0: -1, top: new Array(n * n).fill(Math.round(height * 100)) } } };
}
function field() {
  const rocks = new RockField();
  rocks.planet = planet;
  const block = standIn('block', 'boulder', 1), slab = standIn('slab', 'stone', 0.25), pebbles = standIn('pebbles', 'scatter', 0.1);
  const cliff = standIn('cliff', 'cliff', 33);
  cliff.about.size = [23, 33, 37];
  cliff.footprint = 18.5;
  cliff.longest = 37;
  rocks.roles = { cliff: [cliff], stone: [slab], woodStone: [slab], shoreStone: [slab], boulder: [block], shore: [block], ledge: [], outcrop: [block],
    snow: [block], cobble: [slab], pebbles: [pebbles], rubble: [pebbles] };
  return rocks;
}

// A delayed scan cannot hold up another model or change worker placement.
// The same decoded geometry is also reused on the next visit. No instance
// buffers, collision contacts or late promises may follow it across worlds.
{
  const stream = new RockField();
  const geometry = new THREE.BoxGeometry();
  const material = new THREE.MeshStandardMaterial();
  const scan = { about: { size: [1, 1, 1] }, geometries: Array(4).fill(geometry),
    material, dryColor: material.color.clone(), dryRoughness: material.roughness };
  const entry = { size: scan.about.size, role: 'stone', mean: [.2,.18,.17] };
  const lib = { rocks: { early: entry, late: entry, lost: entry } };
  const init = () => {
    stream.planet = planet;
    stream.set = { stone: ['late', 'early', 'lost'], tint: .6 };
  };
  init();
  let release;
  const delayed = new Promise(resolve => { release = resolve; });
  stream.beginScans(lib, (_, id) => id === 'late' ? delayed : Promise.resolve(id === 'lost' ? null : scan));
  assert.ok(stream.ready);
  const expected = rockSnapshot(planet, stream.roles, stream.tiers);
  assert.deepEqual(expected.roles.stone.map(s => s.id), ['late', 'early', 'lost']);
  await Promise.resolve();
  assert.equal(stream.decoded.length, 1);
  stream.publishRock(stream.decoded.shift());
  assert.equal(stream.pendingScans, 1);
  assert.equal(stream.assets[0].id, 'early');
  assert.equal(stream.meshes.length, 4);
  assert.equal(stream.roles.stone[0].meshes, null);
  assert.deepEqual(rockSnapshot(planet, stream.roles, stream.tiers), expected);
  const first = stream.meshes.slice();
  stream.clear();
  assert.ok(first.every(m => !m.parent));
  init();
  stream.beginScans(lib, () => Promise.resolve(scan));
  release(scan);
  await Promise.resolve();
  assert.equal(stream.decoded.length, 3);
  assert.deepEqual(rockSnapshot(planet, stream.roles, stream.tiers), expected);
  assert.ok(!scan.meshes);
  stream.clear();
  assert.equal(stream.pendingScans, 0);
  assert.equal(stream.decoded.length, 0);
  init();
  const legacy = { rocks: { early: { role: 'stone', file: 'early.glb' } } };
  await stream.beginScans(legacy, () => Promise.resolve({ ...scan, about: entry }));
  assert.deepEqual(stream.roles.stone.map(s => s.id), ['early']);
  assert.equal(stream.decoded.length, 1);
  assert.equal(legacy.rocks.early.size, undefined);
  stream.clear();
  geometry.dispose();
  material.dispose();
}

// A rocky moon uses the same impact field for primary stones and loose
// debris, whether the grid arrived from a worker or was filled locally.
{
  const moon = new Planet({ seed: 'impact:rock-worker', name: 'basin', type: 'barren',
    radius: 66000, deferRoots: true, posUniv: new THREE.Vector3() });
  const local = field();
  local.planet = moon;
  local.tiers = rockTiers(1, true);
  const dir = new THREE.Vector3(), material = {};
  let strongest = -1;
  for (let i = 0; i < 384; i++) {
    const test = new THREE.Vector3(Math.cos(i), Math.sin(i*9.7), Math.sin(i)).normalize();
    moon.height(test, moon.fullMaxFreq, material);
    const cover = regolithCover(moon, test, material.ejecta);
    for (const tier of local.tiers) {
      const core = rockPatch(moon, test, tier.cell > 100, material.ejecta);
      const density = regolithCover(moon, test, material.ejecta, Infinity, tier);
      assert.ok(density >= core && density <= 1);
      if (tier.blocks) assert.ok(Math.abs(density - Math.max(core, cover)) < 1e-12);
    }
    if (material.ejecta > strongest) {
      strongest = material.ejecta;
      dir.copy(test);
    }
  }
  assert.ok(strongest > .4);
  const jobs = local.tiers.map(tier => discover(dir, moon, tier.cell, Math.min(tier.radius, 750)).slice(0, 96));
  const produced = createRockProducer(structuredClone(rockSnapshot(moon, local.roles, local.tiers)))(jobs);
  assert.ok(produced[3].some(cell => cell.rocks.some(rock => rock.reach * 300 > 500)));
  let onRim = 0;
  local.tiers.forEach((tier, i) => jobs[i].forEach((cell,j) => {
    const here = local.build(tier, cell);
    const worker = produced[i][j].rocks;
    assert.equal(here.length, worker.length);
    here.forEach((rock,k) => {
      assert.deepEqual(rock.root.toArray(), worker[k].root);
      assert.equal(rock.shade, worker[k].shade);
      assert.equal(rock.ground, moon.R + moon.height(rock.up,moon.fullMaxFreq,material));
      if (material.ejecta > .4) onRim++;
    });
  }));
  assert.ok(onRim > 0);
  moon.dispose();
}

// placement
const up = planet.scenicDir().clone().normalize();
const a = field(), b = field();
const produce = createRockProducer(structuredClone(rockSnapshot(planet, b.roles, b.tiers)));
const byId = new Map(Object.values(b.roles).flat().map(asset => [asset.id, asset]));
let count = 0, loose = 0;
for (const [index, tier] of a.tiers.entries()) {
  const cells = discover(up, planet, tier.cell, Math.min(tier.radius, 900)).slice(0, 160);
  const remote = b.tiers[index];
  for (const cell of cells) {
    remote.pending.set(cell.key, cell);
    remote.wanted.add(cell.key);
  }
  const result = produce(a.tiers.map((_, i) => i === index ? cells : []));
  b.accept(structuredClone(result), byId);
  assert.equal(remote.pending.size, 0);
  for (const cell of cells) {
    const first = a.build(tier, cell), again = remote.cells.get(cell.key);
    assert.equal(first.length, again.length, 'a cell holds the same rocks every time it is built');
    first.forEach((rock, i) => {
      assert.ok(rock.root.distanceTo(again[i].root) < 1e-6 && rock.scale === again[i].scale, 'the same rock in the same place');
      assert.equal(byId.get(rock.asset.id), again[i].asset);
      assert.deepEqual(rock.quaternion.toArray(), again[i].quaternion.toArray());
      assert.deepEqual(rock.inverse.toArray(), again[i].inverse.toArray());
      assert.equal(rock.shade, again[i].shade);
      assert.ok(Number.isFinite(rock.root.x + rock.root.y + rock.root.z) && rock.scale > 0);
      assert.ok(rock.scale >= 0.14 && rock.scale <= 3.2, 'no scan is stretched out of recognition');
      if (rock.asset.flat || rock.scale * rock.asset.longest < 0.45) loose++;
      if (planet.hasLiquid) assert.ok(rock.ground - planet.R > planet.seaLevel - 0.5, 'no rock lies under the sea');
      const ground = planet.R + planet.height(rock.up, planet.fullMaxFreq);
      assert.ok(Math.abs(rock.ground - ground) < 1e-6, 'a rock stands on the ground a walker stands on');
    });
    count += first.length;
  }
}
assert.ok(count > 0, 'the home world has rocks near its landing place');
assert.ok(loose > 0, 'and small loose stones among them');

// The wide ring holds the boulders of the near tier's cells and the near tier
// everything else in them: together, each rock of the cell exactly once.
{
  const stones = a.tiers[0], boulders = a.tiers.at(-1);
  assert.equal(stones.salt, boulders.salt);
  assert.ok(boulders.radius > stones.radius * 2);
  let large = 0;
  for (const cell of discover(up, planet, stones.cell, 900).slice(0, 700)) {
    const all = a.build({ ...stones, most: 0 }, cell).map(r => r.root.toArray().join());
    const near = a.build(stones, cell), wide = a.build(boulders, cell);
    assert.deepEqual([...near, ...wide].map(r => r.root.toArray().join()).sort(), all.sort());
    for (const rock of wide) assert.ok(rock.reach > boulders.least && !rock.asset.flat);
    large += wide.length;
  }
  assert.ok(large > 0, 'some rocks near home are boulders');
}

// An alpine flank outside the authored chart. Trimming the source mesh
// or losing its base below the hillside must never shift the worker copy.
const slope = new THREE.Vector3(.64797653, -.27922520, .70863227).normalize();
const tier = a.tiers[1];
const cliffCells = discover(slope, planet, tier.cell, 2300);
const remote = produce([[], cliffCells, []])[1];
let cliffs = 0;
for (let i = 0; i < cliffCells.length; i++) {
  const local = a.build(tier, cliffCells[i]);
  assert.equal(local.length, remote[i].rocks.length);
  for (const [j, rock] of local.entries()) {
    if (rock.asset.role !== 'cliff') continue;
    const copy = remote[i].rocks[j];
    assert.equal(copy.id, rock.asset.id);
    assert.deepEqual(copy.root, rock.root.toArray());
    assert.deepEqual(copy.quaternion, rock.quaternion.toArray());
    const burial = rock.ground - rock.root.length();
    assert.ok(burial > 0 && burial < rock.asset.about.size[1] * rock.tall);
    assert.ok(rock.up.dot(new THREE.Vector3(0, 1, 0).applyQuaternion(rock.quaternion)) > .99999);
    cliffs++;
  }
}
assert.ok(cliffs > 0, 'exercise the cliff mesh on a real slope');

// A pad added after dispatch must still clear its footprint, even when
// the worker had already generated a parent boulder and its debris.
const camp = field(), near = camp.tiers[0];
const site = discover(up, planet, near.cell, near.radius).find(cell => camp.build(near, cell).length);
assert.ok(site);
near.pending.set(site.key, site);
near.wanted.add(site.key);
const ready = produce([[site], [], []]);
const origin = new THREE.Vector3().fromArray(ready[0][0].origin);
const xAxis = new THREE.Vector3(1, 0, 0).projectOnPlane(up).normalize();
updatePlantFootprints({ campPlanet: planet, campOriginLocal: origin,
  campAxes: [xAxis, up, xAxis.clone().cross(up)],
  campColliders: [{ hw: 80, hd: 80, x: 0, z: 0, yaw: 0 }] }, planet);
camp.accept(ready, byId);
assert.equal(near.cells.has(site.key), false);
assert.equal(near.local[0], site);
camp.ready = true;
camp.assign = () => {};
camp.update(planet, origin, 1, 0);
assert.deepEqual(near.cells.get(site.key), []);
assert.equal(near.pending.size, 0);
updatePlantFootprints({}, planet);

// Flying must retain the complete original circle, even on a face seam.
const flight = field(), seam = new THREE.Vector3(1, 0, 1).normalize();
const heading = new THREE.Vector3(1, 0, -1).normalize();
flight.trackMotion(seam, 1000);
const next = seam.clone().addScaledVector(heading, 40 / planet.R).normalize();
flight.trackMotion(next, 1100);
assert.ok(flight.drift.dot(heading) > 250);
for (const tier of flight.tiers) {
  flight.schedule(tier, next);
  const normal = discover(next, planet, tier.cell, tier.radius);
  for (const { key } of normal) assert.ok(tier.wanted.has(key), 'forecast dropped a visible cell');
  assert.ok(tier.wanted.size > normal.length);
}
let batch;
flight.worker = { postMessage(jobs) { batch = jobs; }, terminate() {} };
flight.dispatch(106);
flight.trackMotion(up, 1120);
assert.equal(flight.drift.length(), 0, 'a teleport is not motion');
for (const tier of flight.tiers) flight.schedule(tier, up);
flight.accept(produce(batch), byId);
assert.ok(flight.tiers.every(tier => !tier.cells.size && !tier.pending.size), 'late work from the previous view was discarded');
flight.dispatch(106);
flight.stopWorker();
for (const tier of flight.tiers) {
  flight.schedule(tier, up);
  assert.equal(tier.queue.length, tier.wanted.size, 'worker failure must restore every missing cell');
}

// A 26 m descent step used to skip the whole fade of an 80 m stone.
assert.ok(rockPresence(111, 1, true, 110, 16) > 0.02, 'litter must begin fading before the old cutoff');
assert.equal(rockPresence(85, 1, true, 110, 16), 1);
assert.ok(rockPresence(380, 2.5, false, 340, 156, true) > 0);
assert.equal(rockPresence(496, 2.5, false, 340, 156, true), 0);
for (let d = 0; d < 500; d += 2) {
  for (const size of [.15, .55, 1, 2.5]) {
    assert.ok(rockPresence(d,size,false,340,156,true) >= rockPresence(d,size,false,340));
  }
}
for (const flat of [true, false]) {
  const reach = 80 / (flat ? 110 : 300);
  const growth = d => rockPresence(d, reach, flat, 110);
  assert.equal(growth(110), 0);
  assert.ok(growth(86) > 0.02 && growth(86) < 1);
  assert.equal(growth(60), 1);
  for (let d = 0; d < 110; d++) assert.ok(growth(d) >= growth(d + 1));
}

// Keep a single submitted mesh, even while braking just inside/outside
// each LOD cut. A changing terrain tile must invalidate its height now,
// not on this rock's next staggered probe eight assignments later.
{
  const stream = new RockField();
  const geometry = new THREE.BoxGeometry(), material = new THREE.MeshStandardMaterial();
  const asset = { ...standIn('test', 'boulder', 2), geometries: Array(4).fill(geometry), material,
    dryColor: material.color.clone(), dryRoughness: material.roughness };
  const node = { mesh: { visible: true, geometry: { id: 1, attributes: { aLodMorph: { version: 0 } } } } };
  let queries = 0, offset = 1;
  const lod = { renderedRadiusAt(_, hit) {
    queries++;
    if (offset == null) return null;
    Object.assign(hit, { node, geometryId: node.mesh.geometry.id, version: node.mesh.geometry.attributes.aLodMorph.version });
    return 100 + offset;
  } };
  stream.planet = { group: new THREE.Group(), lod };
  stream.tint = new Map([[asset, new THREE.Color()]]);
  stream.pendingScans = 1;
  stream.publishRock(asset);
  const boulder = { asset, root: new THREE.Vector3(0, 100, 0), up: new THREE.Vector3(0, 1, 0),
    quaternion: new THREE.Quaternion(), turn: 7, lift: null, reach: 2, footprint: 1, ground: 100,
    scale: 1, tall: 1, shade: 1 };
  stream.tiers[0].cells.set(1, [boulder]);
  function draw(distance, level) {
    stream.assign(new THREE.Vector3(distance, 100, 0), 0);
    assert.equal(stream.count, 1);
    assert.equal(stream.meshes.filter(m => m.visible).length, 1);
    assert.equal(stream.meshes[level].count, 1);
    return stream.meshes[level].instanceMatrix.array[13];
  }
  assert.equal(draw(200, 2), 101);
  assert.equal(draw(200, 2), 101);
  assert.equal(queries, 1);
  node.mesh.geometry.attributes.aLodMorph.version++;
  offset = .625;
  assert.equal(draw(200, 2), 100.625);
  node.mesh.geometry.id++;
  offset = null;
  assert.equal(draw(200, 2), 100.625);
  offset = -.125;
  assert.equal(draw(200, 2), 99.875);
  assert.equal(queries, 4);
  for (const [level, cut] of [24, 80, 220].entries()) {
    draw(cut * 1.1, level + 1);
    draw(cut * .999, level);
    draw(cut * 1.03, level);
    draw(cut * 1.1, level + 1);
  }
  assert.deepEqual(boulder.root.toArray(), [0, 100, 0]);
  // Approached from out of sight, a rock is its full size from the first
  // frame that draws it. Only the share of its pixels changes.
  let shares = 0;
  for (const fades of [true, false]) {
    asset.fades = fades;
    let before = 0;
    for (let distance = 420; distance > 200; distance -= 5) {
      stream.assign(new THREE.Vector3(distance, 100, 0), 0);
      const mesh = stream.meshes.find(m => m.count);
      if (!mesh) { assert.equal(before, 0, 'a rock that has come in stays'); continue; }
      const m = mesh.instanceMatrix.array;
      assert.deepEqual([m[0], m[5], m[10]], [1, 1, 1]);
      const share = 1 - m[3];
      assert.ok(share >= before && share <= 1);
      if (!fades) assert.equal(share, 1);
      else if (share < 1) shares++;
      before = share;
    }
    assert.equal(before, 1);
  }
  assert.ok(shares > 5, 'the dither covers a stretch of the approach');
  stream.clear();
  geometry.dispose();
  material.dispose();
}

// walking
const rocks = field();
const root = up.clone().multiplyScalar(planet.R + 100);
const quaternion = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), up);
const rock = (asset) => ({ asset, root, quaternion, inverse: quaternion.clone().invert(), scale: 1, tall: 1, reach: 2, up });
const east = new THREE.Vector3(-up.y, up.x, 0).addScaledVector(up, 0).normalize();
east.addScaledVector(up, -east.dot(up)).normalize();
const walker = (along, above) => ({ planet, eyeHeight: 1.7, vR: 0, grounded: false,
  posLocal: root.clone().addScaledVector(east, along).addScaledVector(up, above + 1.7) });

const crag = rock(standIn('crag', 'cliff', 8));
crag.tall = 2;
crag.reach = 18;
rocks.cliffs.push(crag);
assert.ok(Math.abs(rocks.cliffHeight(planet, root.clone().addScaledVector(up, 12)) - 4) < 1e-6);
assert.equal(rocks.cliffHeight(planet, root.clone().addScaledVector(east, 4)), -Infinity);
assert.equal(rocks.cliffHeight({}, root), -Infinity);
assert.equal(rocks.clearPad(planet, root), false);
assert.equal(rocks.clearPad(planet, root.clone().addScaledVector(east, 30)), true);
rocks.close = [crag];
const fall = walker(0, 15);
fall.vR = -20;
fall.previousPosLocal = fall.posLocal.clone().addScaledVector(up, 1.5);
rocks.resolveWalk(fall);
assert.ok(fall.grounded && Math.abs(fall.posLocal.clone().sub(root).dot(up) - 17.7) < 1e-6);

rocks.close = [rock(rocks.roles.boulder[0])];
// A raindrop and a boot must meet the same top, including a partially
// retracted rock near a landing pad. The unoccupied cells retain terrain.
const heights = new Float32Array(64 * 64);
const forward = up.clone().cross(east);
const eye = root.clone().addScaledVector(up, 1.7);
const stone = rocks.close[0];
stone.renderScale = 1;
stone.renderLift = 0;
assert.ok(rocks.rainHeights(planet, eye, east, forward, 6, heights));
assert.ok(Math.abs(heights[32 * 64 + 32] + 0.7) < 1e-5);
assert.equal(heights[32 * 64 + 47], -128);
stone.renderScale = 0.75;
stone.renderLift = 0.1;
rocks.rainHeights(planet, eye, east, forward, 6, heights);
assert.ok(Math.abs(heights[32 * 64 + 32] + 0.85) < 1e-5);
assert.equal(rocks.rainHeights({}, eye, east, forward, 6, heights), false);
const material = new THREE.MeshStandardMaterial({ roughness: 0.8 });
const dryColor = material.color.clone();
rocks.assets = [{ material, dryColor, dryRoughness: 0.8 }];
rocks.setWetness(1);
assert.ok(material.color.r < dryColor.r && material.roughness < 0.8);
rocks.setWetness(0);
assert.ok(material.color.equals(dryColor) && material.roughness === 0.8);
let walk = walker(0.4, 0);
rocks.resolveWalk(walk);
const out = walk.posLocal.clone().sub(root);
out.addScaledVector(up, -out.dot(up));
assert.ok(out.length() > 1.25, `a walker inside a block a metre high is put outside it (${out.length().toFixed(2)} m from its middle)`);
assert.equal(walk.grounded, false, 'and is not lifted onto it');

walk = walker(0.4, 0.9);
rocks.resolveWalk(walk);
assert.ok(Math.abs(walk.posLocal.clone().sub(root).dot(up) - 2.7) < 1e-6 && walk.grounded, 'a walker coming down on the block stands on its top');

rocks.close = [rock(rocks.roles.stone[0])];
walk = walker(0.4, 0);
rocks.resolveWalk(walk);
assert.ok(Math.abs(walk.posLocal.clone().sub(root).dot(up) - 1.95) < 1e-6 && walk.grounded, 'a walker steps up onto a low slab');

walk = walker(3, 0);
const before = walk.posLocal.clone();
rocks.resolveWalk(walk);
assert.ok(walk.posLocal.equals(before), 'a walker beside a rock is left alone');

console.log(`PASS: ${count} rocks (${loose} loose) match worker placement, with flight coverage, cancellation, fallback, camp exclusions and walk collision.`);
