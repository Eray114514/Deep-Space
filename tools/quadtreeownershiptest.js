import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ChunkedLOD, flushChunkQueue, setTerrainScreenError } from '../src/quadtree.js';
import { SurfaceMotion } from '../src/surface-motion.js';
import { TerrainPrefetch } from '../src/terrain-prefetch.js';

setTerrainScreenError(0.72);
const planet = { R: 6000000, hAmp: 1, gridCells: 4, maxLevel: 5, noSkirt: true,
  height: () => 0, freqAtLevel: () => 1, terrainMaterial: new THREE.MeshBasicMaterial(), group: new THREE.Group() };
const lod = new ChunkedLOD(planet);
lod._levelCap = 5; lod._forceLevel = 0; lod._frame = 20; lod._dt = 0.016;
// Isolate ownership from visibility: a requested peer ancestor lies beyond
// its own distance/prefetch thresholds but must retain the requested branch.
lod.camLocal.set(1e9, 0, 0);
lod.beyondHorizon = () => false;
const source = lod.findNode(0, 3, 0, 0, true);
const addresses = lod.boundaryEdges(source).map((edge) => lod.neighbourAddress(source, edge));
lod.synchronizeFaceBoundarySplit(source);
for (const address of addresses) {
  const peer = lod.findNode(address.face, 3, address.ix, address.iy, false);
  assert.ok(peer);
  for (let node = peer; node; node = node.parent) assert.ok(node.forceSplitUntil >= lod._frame,
    `Forced descendant ownership must reach ancestor L${node.level}`);
  lod.process(lod.roots[address.face]);
  assert.equal(lod.findNode(address.face, 3, address.ix, address.iy, false), peer,
    'Distance cleanup cannot destroy a freshly requested peer branch.');
}
lod._frame = 100;
for (const address of addresses) {
  lod.process(lod.roots[address.face]);
  assert.equal(lod.roots[address.face].children, null, 'Expired unneeded forced branches remain reclaimable.');
}
lod._levelCap = 2;
assert.equal(lod.findNode(5, 4, 0, 0, true), null, 'Peer creation never exceeds the active LOD cap.');
const visit = (node) => { assert.ok(node.level <= 2); for (const child of node.children || []) visit(child); };
visit(lod.roots[5]);
lod.dispose(); planet.terrainMaterial.dispose();
const hiddenPlanet = { ...planet, group: new THREE.Group(), terrainMaterial: new THREE.MeshBasicMaterial() };
const hiddenLod = new ChunkedLOD(hiddenPlanet);
hiddenLod._levelCap = 5;
const visibleSource = hiddenLod.findNode(0, 3, 0, 0, true);
hiddenLod.beyondHorizon = (node) => node.face !== 0;
let hiddenCreates = 0;
const create = hiddenLod.createChildren;
hiddenLod.createChildren = function (node) {
  if (node.face !== 0) hiddenCreates++;
  return create.call(this, node);
};
for (let frame = 0; frame < 120; frame++) {
  hiddenLod._frame = frame;
  hiddenLod.synchronizeFaceBoundarySplit(visibleSource);
}
assert.equal(hiddenCreates, 0, 'Occluded cross-face peers must not create then discard queued ancestry.');
for (let face = 1; face < 6; face++) assert.equal(hiddenLod.roots[face].children, null);
hiddenLod.dispose(); hiddenPlanet.terrainMaterial.dispose();
// A focused descent may refine one rung early. Startup, background
// worlds and the ocean shell must retain the cheap whole-disk cap.
const terrain = { ...planet, orbitLevelCap: 3, pal: {}, group: new THREE.Group(),
  terrainMaterial: new THREE.MeshBasicMaterial() };
const orbit = new ChunkedLOD(terrain);
const camera = new THREE.Vector3(0, 0, terrain.R * 1.4);
orbit.update(camera);
assert.equal(orbit._levelCap, 3);
orbit.focused = true;
orbit.startupPriority = true;
orbit.update(camera);
assert.equal(orbit._levelCap, 3);
orbit.startupPriority = false;
orbit.update(camera);
assert.equal(orbit._levelCap, 4);
assert.equal(orbit.approachLevel, 3);
const progress = orbit.approachProgress;
orbit.update(camera.setLength(terrain.R * 1.28));
assert.ok(progress > 0 && orbit.approachProgress > progress && orbit.approachProgress < 1);
terrain.pal = null;
orbit.update(camera);
assert.equal(orbit._levelCap, 3);
terrain.pal = {};
orbit.update(camera.setLength(terrain.R * 1.8));
assert.equal(orbit._levelCap, 3);
assert.equal(orbit.approachLevel, -1);
terrain.maxLevel = 12;
terrain.orbitApproachLevelThresholds = [1.35, 1.16, 1.06, 1.025];
for (const sea of [false, true]) {
  terrain.pal = sea ? null : {};
  terrain.depthField = sea;
  orbit.startupPriority = true;
  orbit.update(camera.setLength(terrain.R * 1.04));
  assert.equal(orbit._levelCap, 6);
  assert.equal(orbit.descentLevel, Infinity);
  orbit.startupPriority = false;
  orbit.update(camera);
  assert.equal(orbit.descentLevel, 7);
  assert.equal(orbit._levelCap, 9);
  const first = orbit.descentProgress;
  orbit.update(camera.setLength(terrain.R * 1.02));
  assert.ok(first > 0 && orbit.descentProgress > first && orbit.descentProgress < 1);
  orbit.update(camera.setLength(terrain.R * 1.017));
  assert.equal(orbit._levelCap, terrain.maxLevel);
  assert.equal(orbit.descentLevel, Infinity);
}
orbit.dispose(); terrain.terrainMaterial.dispose();

// Keep the distance threshold isolated from screen error, ground and seams.
// On ultra a focused parent used to stay coarse indefinitely at 6.3 widths
// even though the same patch on a background body got its four children.
{
  const body = { ...planet, R: 1000, group: new THREE.Group(), terrainMaterial: new THREE.MeshBasicMaterial() };
  const tree = new ChunkedLOD(body);
  tree.focused = true;
  tree._levelCap = 4;
  tree._forceLevel = 0;
  tree._cameraClearance = 0;
  tree._dt = .016;
  tree._frame = 1;
  tree.beyondHorizon = () => false;
  const patch = tree.findNode(0, 3, 3, 3, true);
  for (const tile of [patch.parent.parent, patch.parent, patch]) tree.buildNodeMesh(tile);
  const eye = tree.camLocal.copy(patch.centerPos);
  const motion = tree.motion = new SurfaceMotion();
  const at = widths => eye.copy(patch.centerPos).addScaledVector(patch.centerDir, patch.size * (widths + .75));
  motion.update(at(7.7), body.R, 10);
  tree.process(patch);
  assert.equal(patch.children, null, 'no speculative ring around a stationary camera');
  motion.update(at(7.2), body.R, 110);
  tree.process(patch);
  assert.equal(patch.children?.length, 4, 'approaching parent warms before reaching its split threshold');
  assert.equal(patch.splitActive, false, 'prediction cannot expose children');
  tree.disposeChildren(patch);
  motion.reset();
  motion.update(at(6.3), body.R, 210);
  let blocked = 0;
  tree.onSplitWait = (node, ready) => {
    assert.equal(node, patch);
    assert.equal(ready, false);
    blocked++;
  };
  tree.process(patch);
  assert.equal(blocked, 1, 'one wait for four missing children');
  assert.equal(patch.children?.length, 4, 'an actual split cannot be gated by the prefetch ring');
  assert.ok(patch.children.every(child => child.queueIndex >= 0));
  assert.ok(patch.mesh.visible);
  tree.dispose();
  body.terrainMaterial.dispose();
}

// Model a worker that owns a ground dependency. Returning from a flush
// must not strand ready vertex payloads, or start a slow sample-only job.
{
  const body = { ...planet, group: new THREE.Group(), terrainMaterial: new THREE.MeshBasicMaterial() };
  const tree = new ChunkedLOD(body);
  tree.focused = true;
  tree.createChildren(tree.roots[0]);
  const [ground, sibling] = tree.roots[0].children;
  ground.urgentFrame = tree._frame;
  const commits = [];
  tree.stepBuildJob = job => { commits.push(job.node); return true; };
  const pump = TerrainPrefetch.prototype.pump;
  let age = 0, vertices, candidate = sibling;
  try {
    TerrainPrefetch.prototype.pump = function () {
      this.jobs.set(ground, { started: performance.now() - age });
      this.jobs.set(candidate, { values: { vertices } });
    };
    assert.equal(flushChunkQueue(5), 0, 'sample-only results cannot bypass a ground dependency');
    vertices = {};
    assert.equal(flushChunkQueue(5), 1);
    assert.equal(commits[0], sibling);
    assert.ok(ground.queueIndex >= 0);
    age = 200;
    candidate = tree.roots[0].children[2];
    flushChunkQueue(5);
    assert.equal(commits[1], ground, 'timeout still starts the ground fallback first');
  } finally {
    TerrainPrefetch.prototype.pump = pump;
    tree.dispose();
    body.terrainMaterial.dispose();
  }
}
console.log('PASS: cross-face ownership, level cap, predicted requests and ground priority');
