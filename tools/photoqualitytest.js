import assert from 'node:assert/strict';
import { PhotoPreview } from '../src/photo-preview.js';
import { VoxelTrees } from '../src/webgpu/world/voxel-trees.js';
import { DETAIL_GROUPS, QUALITY_PROFILES, resolveQualityProfile, sanitizeGraphicsSettings } from '../src/graphics-settings.js';
import { cheaperPhotoProfile, photoProfile } from '../src/photo-quality.js';

const stock = quality => resolveQualityProfile({ quality });
const tiers = Object.keys(QUALITY_PROFILES);
for (const [i, id] of tiers.entries()) {
  const base = stock(id);
  const next = photoProfile(base);
  if (id !== 'ultra') {
    assert.deepEqual(next, stock(tiers[i + 1]));
  } else {
    assert.equal(next.label, '拍照');
    assert.equal(next.liteClouds.steps, 96);
    assert.ok(next.liteClouds.scale > base.liteClouds.scale);
    assert.equal(next.indirectLight.stride, 1);
    assert.equal(next.sunCascades.resolution, 2048);
  }
  for (const key of DETAIL_GROUPS) {
    const overrides = { [key]: 'performance' };
    const custom = photoProfile(resolveQualityProfile({ quality: id, overrides }), overrides);
    const expected = resolveQualityProfile({ quality: next.id, overrides: { [key]: 'balanced' } });
    for (const field of ['gpuVegetation', 'grassRadius', 'treeDensity', 'grassDensity', 'rockReach',
      'terrainScreenError', 'cloudQuality', 'shadowMap', 'shadowDistance']) {
      assert.deepEqual(custom[field], expected[field], id + '/' + key + '/' + field);
    }
    assert.equal(custom.indirectLight.taps, expected.indirectLight.taps);
    assert.equal(custom.indirectLight.traceSteps, expected.indirectLight.traceSteps);
  }
  let steps = 0;
  for (let p = next; p; p = cheaperPhotoProfile(p, base)) {
    assert.ok(++steps <= 6);
    for (const key of ['dprMin', 'dprTarget', 'dprMax']) assert.equal(p[key], next[key]);
  }
  assert.deepEqual(base, stock(id));
}
const auto = sanitizeGraphicsSettings({ quality: 'auto', overrides: {
  clouds: 'ultra', trees: 'balanced', reach: 'performance', bloom: false, ao: false, lighting: 'high',
} });
const preview = photoProfile(resolveQualityProfile(auto, 'NVIDIA RTX 5080 Laptop GPU'), auto.overrides);
assert.equal(preview.label, '拍照');
assert.equal(preview.liteClouds.scale, 0.55);
assert.equal(preview.treeDensity, stock('high').treeDensity);
assert.equal(preview.gpuVegetation.grassReach, stock('balanced').gpuVegetation.grassReach);
assert.equal(preview.ao || preview.bloom, false);
assert.equal(preview.indirectLight.taps, stock('ultra').indirectLight.taps);
const split = photoProfile(stock('performance'), { shadows: 'ultra', lighting: 'ultra', clouds: 'high' });
assert.equal(split.sunCascades.resolution, 2048);
assert.equal(split.indirectLight.stride, 1);
assert.equal(split.liteClouds.scale, 0.5);
assert.equal(sanitizeGraphicsSettings({ quality: 'photo' }).quality, 'auto');
assert.equal(photoProfile(resolveQualityProfile({ quality: 'auto' }, 'Intel(R) Arc(TM) Graphics')).id, 'balanced');

// Mock the draw clock only. Keep the actual quality controller, compare
// clean draws with streaming and motion, then simulate sustained 5 FPS.
const base = stock('ultra');
const cloudPass = {
  ...base.liteClouds, baseScale: 0.5,
  setQuality(values) { Object.assign(this, values); },
};
const pipeline = { frameState: { epoch: 0 }, cloudPass };
const camera = { position: [0, 0, 0], quaternion: [0, 0, 0, 1], fov: 66 };
let busy = true, applied, now = 100;
const fields = { scatter: {}, farFlora: { pending: () => false }, rockField: {}, plantField: {} };
const controller = new PhotoPreview({ base, pipeline, fields, camera, streaming: () => busy,
  apply(profile) { applied = profile; } });
const draw = (count, ms) => {
  for (let i = 0; i < count; i++) controller.draw(now += ms, { time: 0, showShip: true, showPlayer: true });
};
globalThis.document = { hidden: false };
try {
  await controller.prepare();
  controller.start();
  draw(18, 220);
  assert.equal(controller.ready, false);
  assert.equal(controller.reductions, 0);
  busy = false;
  draw(15, 20);
  assert.equal(controller.ready, false);
  draw(1, 20);
  assert.equal(controller.ready, true);
  camera.position[0] += 1;
  draw(1, 20);
  assert.equal(controller.ready, false);
  draw(16, 20);
  assert.equal(controller.ready, true);
  pipeline.frameState.epoch++;
  draw(1, 20);
  assert.equal(controller.ready, false);
  draw(65, 20);
  assert.equal(controller.reductions, 0);
  draw(15, 200);
  assert.equal(controller.reductions, 1);
  assert.equal(applied.indirectLight.stride, 2);
  assert.equal(applied.liteClouds.scale, 0.55);
  assert.equal(controller.ready, false);
  controller.close();
  assert.equal(applied, base);
  assert.equal(cloudPass.scale, 0.5);
  assert.equal(cloudPass.maxPixels, base.liteClouds.maxPixels);
} finally {
  delete globalThis.document;
}
// A repeated High -> Ultra session must drop only its own field storage,
// shadow views and terrain subdivisions. Shared forms must stay resident.
class Field {
  constructor() { this.field = {}; }
  clear() {}
}
const high = stock('high');
const resident = new Field(), sun = {}, suns = [sun];
const table = new Map([[resident.field, {}]]);
const visibility = { fields: table, voxels: { grove: { suns } } };
const residentTile = {};
const sources = new Set([new WeakRef(residentTile)]);
const pool = { budget: 128, bytes: 42, geometries: {
  sources,
  remove(tile) {
    assert.notEqual(tile, residentTile);
    for (const ref of sources) if (ref.deref() === tile) sources.delete(ref);
  },
} };
const tip = { mesh: { visible: true } };
const lod = {
  roots: [tip],
  disposeChildren(node) {
    assert.equal(pool.budget, 42);
    node.children = null;
    node.splitActive = false;
  },
  setMeshVisible(node, value) { node.mesh.visible = value; },
};
let freed = 0;
const release = () => freed++;
const texture = { dispose() { assert.fail('Released shared thermal forms'); } };
const uCells = { value: texture };
const clouds = {
  ...high.liteClouds, baseScale: high.liteClouds.scale,
  volume: {}, marchUniforms: { uCells }, shade: { releaseTargets: release },
  setQuality(values) { Object.assign(this, values); },
};
const radius = 110, ring = { radius };
const rocks = { planet: {}, reach: high.rockReach, tiers: [ring], walls: { tiers: [] } };
const original = { scatter: resident, farFlora: new Field(), rockField: rocks, plantField: {} };
const world = { streamBuffers: pool, vegetation: { visibility } };
for (let i = 1; i <= 10; i++) {
  const view = new PhotoPreview({ base: high, terrain: [lod], fields: original,
    pipeline: { world, cloudPass: clouds }, apply(profile) { applied = profile; } });
  await view.prepare();
  view.start();
  assert.ok(ring.radius > radius && clouds.volume && applied.id === 'ultra');
  const buffer = { destroy: release };
  table.set(view.fields.scatter.field, { cells: buffer, boxes: buffer, soil: buffer });
  suns.unshift({ dispose: release });
  sources.add(new WeakRef(tip.mesh));
  tip.childPeak = 75;
  tip.forceSplitUntil = 5000;
  tip.children = [{}];
  tip.splitActive = true;
  tip.mesh.visible = false;
  view.close();
  assert.equal(freed, i * 5);
  assert.equal(uCells.value, texture);
  assert.equal(ring.radius, radius);
  assert.deepEqual(suns, [sun]);
  assert.deepEqual([...table.keys()], [resident.field]);
  assert.ok(clouds.volume && clouds.steps === high.liteClouds.steps && applied === high);
  assert.ok(!tip.children && tip.mesh.visible && pool.budget === 128);
  assert.equal(sources.size, 1);
  assert.equal(tip.childPeak, undefined);
  assert.equal(tip.forceSplitUntil, undefined);
}
// A cold program can finish after the player has cancelled. It may be
// reused on a later visit, but must never take over the cancelled view.
let compiled = 0, released = 0, finishCompilation;
const compilation = new Promise(resolve => { finishCompilation = resolve; });
class Cloud {
  constructor(renderer, camera, atmosphere, options) {
    this.renderer = renderer;
    this.activePlanet = null;
    Object.assign(this, options);
    this.marchUniforms = { uCells };
    this.surfaceUniforms = {};
    this.shadowPass = this.marchPass = { prewarmAsync: async () => {} };
  }
  async checkCompilation() { compiled++; await compilation; }
  setActivePlanet(planet) { this.activePlanet = planet; }
  setQuality(q) { Object.assign(this, q); }
  setVisualEnabled() {}
  resetHistory() {}
  _disposeListener() {}
  releaseTargets() { released++; }
}
const live = new Cloud({}, camera, {}, high.liteClouds);
live.activePlanet = {};
live.shadedWater = { cloudShade: live.surfaceUniforms };
const post = { cloud: live };
const context = { base: high, terrain: [], fields: original, pipeline: { cloudPass: live, post },
  apply(profile) { applied = profile; } };
const cancelled = new PhotoPreview(context);
const pending = cancelled.prepare();
assert.equal(cancelled.compiling, true);
cancelled.close();
finishCompilation();
await pending;
assert.ok(!cancelled.prepared && !cancelled.compiling);
assert.equal(post.cloud, live);
for (let i = 0; i < 2; i++) {
  const view = new PhotoPreview(context);
  await view.prepare();
  view.start();
  assert.equal(compiled, 1);
  assert.notEqual(post.cloud, live);
  assert.equal(post.cloud, context.pipeline.cloudPass);
  assert.equal(post.cloud.activePlanet, live.activePlanet);
  assert.equal(post.cloud.steps, 96);
  post.cloud.shadedWater = live.shadedWater;
  live.shadedWater.cloudShade = post.cloud.surfaceUniforms;
  if (!i) {
    view.profile = cheaperPhotoProfile(view.profile, high);
    view.apply();
    assert.equal(post.cloud, live);
  }
  view.close();
  assert.equal(post.cloud, live);
  assert.equal(live.steps, 88);
  assert.equal(live.shadedWater.cloudShade, live.surfaceUniforms);
  assert.equal(released, i + 1);
}
// Enabling lighting for the first time requires a separate world pipeline
// and two temporary attachments. Preserve any pre-existing lighting images.
for (const existing of [false, true]) {
  const lightingImages = existing ? [{}, {}] : [];
  let warmed = false, disposed = false;
  const temporalInputs = { lightingImages, dispose() { disposed = true; } };
  const host = { temporalInputs, indirectLight: { enabled: existing }, world: {
    prewarm(scene, eye, target, options) {
      assert.equal(eye, camera);
      assert.ok(options.lighting && options.programsOnly);
      warmed = true;
    },
  } };
  const view = new PhotoPreview({ base, camera, pipeline: host, fields, apply() {} });
  await view.prepare();
  assert.equal(warmed, !existing);
  view.start();
  if (!existing) lightingImages.push({}, {});
  view.close();
  assert.equal(disposed, !existing);
}
// The last asynchronous count belongs to the preview even when it arrives
// after close. Exercise the real resize path with descriptors only.
globalThis.GPUBufferUsage = { STORAGE: 1, COPY_DST: 2, COPY_SRC: 4, INDIRECT: 8 };
try {
  const device = {
    limits: { maxStorageBufferBindingSize: 128 << 20 },
    createBuffer: descriptor => ({ ...descriptor, destroy() {} }),
  };
  const trees = new VoxelTrees({ device }, { room: [1024, 2048] });
  const restore = trees.saveCapacity();
  const late = trees.wanted;
  trees.lists.room = [2048, 4096];
  restore();
  late[1] = 9000;
  assert.equal(trees.wanted[1], 0);
  assert.deepEqual(trees.lists.room, [1024, 2048]);
  assert.equal(trees.lists.batches.size, 8192);
  trees.dispose();
} finally {
  delete globalThis.GPUBufferUsage;
}
console.log('Photo preset isolation, automatic and custom steps, stable draw count, slow preview and rollback passed.');
