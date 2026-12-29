// Actual main-loop wiring and auxiliary view methods. Render doubles validate
// admission and exception leases; native GPU/image checks live separately.
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { SurfaceWeapons, SURFACE_WEAPONS } from '../src/surface-weapons.js';
import { WeaponLighting } from '../src/weapon-lighting.js';
import { WeaponSkyProbe } from '../src/weapon-sky-probe.js';
import { GiantOcclusion } from '../src/giant-volume.js';
import { IndirectLight } from '../src/webgpu/post/indirect-light.js';

const main = await readFile('src/main.js', 'utf8');
let passed = 0;
const test = work => { work();passed++; };
function load(name, context) {
  const start = main.indexOf(`function ${name}(`), end = main.indexOf('\n}', start);
  assert.ok(start >= 0 && end > start, name);
  return vm.runInNewContext(`(${main.slice(start, end + 2)})`, context);
}
function captured(work) {
  let caught = false, value;
  try { work(); } catch (error) { caught = true;value = error; }
  assert.equal(caught, true);return value;
}
function worldFixture({ busy = false, ready = true, shipPending = false, bootstrapReady = false, fault = null } = {}) {
  const events = [], context = {
    renderer: { info: { reset() { events.push('reset'); } } },
    camera: {},
    surfaceWeapons: { prepareLighting() { events.push('lighting');if (fault === 'lighting') throw null; },
      renderScopeView() { events.push('scope');if (fault === 'scope') throw null; } },
    renderRiftPortal() { events.push('portal');if (fault === 'portal') throw null; },
    finishSurfaceBootstrap() { events.push('bootstrap');if (bootstrapReady) context.surfacePipelinesReady = true; },
    pipelineResizePending: true, pipelineResourcesBusy: () => false, sizePost() { events.push('resize'); },
    surfacePipelinesReady: ready, shipPipelineWarmPending: shipPending,
    bloomPass: { enabled: false }, gradePass_: { enabled: false, uniforms: { uTime: { value: -1 } } },
    usePost: true, QUALITY_LOW: false, QUALITY_PROFILE: { bloom: true }, DEV_SERVER: true, FREEZE: false, devWaterWakeFixture: null, clock: { elapsedTime: 12 },
    nav: { pos: {} }, universe: { system: {} }, celestialClock: { epoch: 5 },
    loadingCleared: false, scatter: { suspended: false },
    giantOcclusion: new GiantOcclusion(), nearest: null, arrival: null, riftRoute: null,
    departure: null, closedBay: false, hiddenBayBodies: [],
    state: 'space', shipView: { viewMode: 'chase', isCockpit() { return this.viewMode === 'cockpit'; } }, envUnderwater: false,
    inFlight: () => context.state === 'space', ship: { group: {}, foregroundOnly: true }, foregroundPass: {}, rigidWorldObjects: new Map(),
  };
  context.nodePipeline = { renderPass: {}, post: { closedBay: false }, submitFrame(work) {
    if (busy) return false;
    events.push('admitted');
    work(options => {
      events.push('graph');assert.equal(options.origin, context.nav.pos);
      assert.equal(options.context, context.universe.system);assert.equal(options.timeEpoch, 5);
      assert.equal(options.underwater, context.envUnderwater);
      context.view = [options.cameraMode, options.enclosure];context.watch?.();
      assert.equal(options.parkedShip, context.state === 'walk' && !context.envUnderwater ? context.ship : null);
      assert.equal(options.rigidObjects.get(context.ship.group), context.ship.foregroundOnly
        ? context.foregroundPass : context.nodePipeline.renderPass);
      if (fault === 'graph') {
        assert.equal(context.universe.backdropMesh.visible, false);
        throw null;
      }
      return true;
    });
    events.push('fence');return true;
  } };
  return { context, events, run: load('renderWorldFrame', context) };
}
test(() => {
  const f = worldFixture({ busy: true });assert.equal(f.run(), false);assert.deepEqual(f.events, []);
  assert.equal(f.context.gradePass_.uniforms.uTime.value, -1);
});
test(() => {
  const f = worldFixture();assert.equal(f.run(), true);
  assert.deepEqual(f.context.view, ['space/chase', null]);
  assert.deepEqual(f.events, ['admitted', 'reset', 'lighting', 'portal', 'scope', 'bootstrap', 'resize', 'graph', 'fence']);
  assert.equal(f.context.gradePass_.uniforms.uTime.value, 12);
  f.context.ship.foregroundOnly = false;assert.equal(f.run(), true);
  f.context.shipView.viewMode = 'cockpit';assert.equal(f.run(), true);
  assert.deepEqual(f.context.view, ['space/cockpit', 'cockpit']);
  f.context.state = 'walk';assert.equal(f.run(), true);
  f.context.envUnderwater = true;assert.equal(f.run(), true);
});
test(() => {
  const f = worldFixture();
  for (const mount of ['chase', 'cockpit']) {
    f.context.shipView.viewMode = mount;
    for (const [state, enclosure] of [['hangar', 'cabin'], ['shipwalk', 'cabin'], ['walk', null]]) {
      f.context.state = state;
      assert.equal(f.run(), true);
      assert.deepEqual(f.context.view, ['foot', enclosure], 'one pedestrian camera, independent of flight mount');
    }
  }
});
test(() => {
  const f = worldFixture(), c = f.context, near = { visible: true }, away = { visible: false }, seen = [];
  c.state = 'hangar';c.universe = { system: { planets: [{ group: near }, { group: away }] } };
  c.departure = { port: { inBay: true, aperture: 0 } };c.watch = () => seen.push([near.visible, c.nodePipeline.post.closedBay]);
  const rest = () => assert.deepEqual([near.visible, away.visible, c.nodePipeline.post.closedBay, c.hiddenBayBodies.length], [true, false, false, 0]);
  assert.equal(f.run(), true);rest();
  c.departure.port.aperture = 0.1;assert.equal(f.run(), true);rest();
  c.departure.port.aperture = 0;c.photoMode = { active: true, applyGrade() {}, afterDraw() {} };c.renderer.domElement = {};assert.equal(f.run(), true);rest();
  assert.deepEqual(seen, [[false, true], [true, false], [true, false]], 'a shut bay hides the worlds outside it, for that picture alone');
});
test(() => {
  const light = new IndirectLight({}, { diffuse: true, reflections: true, stride: 0, taps: 0, traceSteps: 0 });
  const scan = () => assert.fail('disabled local light requested a scene scan');
  for (const enclosure of [null, 'cabin', 'cabin', 'cockpit']) {
    assert.equal(light.beginView({}, enclosure, false, scan), false);
    assert.equal(light.indoor, enclosure !== null, 'the film still knows whether the eye is inside');
  }
  light.setQuality({ stride: 2, taps: 4, traceSteps: 24 });
  let requests = 0;
  assert.equal(light.beginView({}, 'cabin', false, () => { requests++;return true; }), true);
  assert.equal(requests, 1, 'preparation is retained when the pass is enabled');
});
test(() => {
  const f = worldFixture({ ready: false, bootstrapReady: true });assert.equal(f.run(), true);
  assert.ok(f.events.indexOf('bootstrap') < f.events.indexOf('graph'), 'Bootstrap readiness cannot depend on a main graph admission');
});
test(() => {
  const f = worldFixture({ ready: false });
  f.context.scatter.suspended = true;
  assert.equal(f.run(), false, 'keep the cover until the first prewarm');
  f.context.loadingCleared = true;
  assert.equal(f.run(), true, 'an invisible field does not stop the camera');
  f.context.scatter.suspended = false;
  assert.equal(f.run(), false, 'do not present an unprepared visible field');
  f.context.scatter.suspended = true;
  f.context.shipPipelineWarmPending = true;
  assert.equal(f.run(), false, 'never bypass ship preparation');
});
for (const options of [{ ready: false }, { shipPending: true }]) test(() => {
  const f = worldFixture(options);assert.equal(f.run(), false);
  assert.equal(f.events.includes('graph'), false);assert.equal(f.events.at(-1), 'fence');
});
for (const fault of ['lighting', 'portal', 'scope']) test(() => {
  const f = worldFixture({ fault });assert.equal(captured(f.run), null);assert.equal(f.events.includes('graph'), false);
});
test(() => {
  const f = worldFixture({ fault: 'graph' });
  const sky = { visible: true };
  f.context.universe = { backdropMesh: sky, system: { planets: [], starViews: [] } };
  f.context.nearest = {
    isGasGiant: true, R: 1e6, group: { visible: true },
    volume: { visible: true, position: new THREE.Vector3(),
      material: { visible: true, uniforms: { uBlend: { value: 1 } } } },
  };
  assert.equal(captured(f.run), null);
  assert.equal(sky.visible, true, 'An aborted giant draw must restore the sky for subsequent views');
});

function scopeFixture(fault, error, lensVisible = true) {
  const scopeTarget = { texture: {} }, lens = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  lens.material.map = scopeTarget.texture;lens.visible = lensVisible;
  const group = new THREE.Group();group.add(lens);
  const caller = {}, initial = { target: caller, face: 4, mip: 2 };
  let target = caller, face = 4, mip = 2, draws = 0;
  const subject = { index: 0, models: [],
    rig: new THREE.Group(), scopeTarget, scopeCamera: new THREE.PerspectiveCamera(),
    camera: new THREE.PerspectiveCamera(), scene: new THREE.Scene() };
  subject.models[subject.index] = { group, opticGlass: lens, hasScope: true };
  const renderer = {
    getRenderTarget: () => target, getActiveCubeFace: () => face, getActiveMipmapLevel: () => mip,
    setRenderTarget(value, nextFace = 0, nextMip = 0) {
      target = value;face = nextFace;mip = nextMip;
      if (fault === 'bind' && value === scopeTarget) throw error;
      if (value === caller) {
        if (fault === 'restore') throw error;
        if (fault === 'draw-and-restore') throw new Error('secondary restore failure');
      }
    },
    clear() { if (fault === 'clear') throw error; },
    render(scene, camera) {
      draws++;assert.equal(scene, subject.scene);assert.equal(camera, subject.scopeCamera);
      assert.equal(subject.rig.visible, false);assert.equal(lens.visible, false);
      if (fault === 'draw' || fault === 'draw-and-restore') throw error;
    },
  };
  return { subject, renderer, run: () => SurfaceWeapons.prototype.renderScopeView.call(subject, renderer),
    restored() { assert.deepEqual({ target, face, mip }, initial);assert.equal(subject.rig.visible, true);assert.equal(lens.visible, lensVisible); },
    get draws() { return draws; }, dispose() { lens.geometry.dispose();lens.material.dispose(); } };
}
for (const fault of [null, 'bind', 'clear', 'draw', 'restore', 'draw-and-restore']) {
  for (const error of [null, undefined, false, new Error('scope draw')]) test(() => {
    const f = scopeFixture(fault, error, false);
    try {
      if (fault) assert.equal(captured(f.run), error);else { f.run();assert.equal(f.draws, 1); }
      f.restored();
    } finally { f.dispose(); }
  });
}
test(() => {
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(), lighting = new WeaponLighting(scene, camera);
  const material = new THREE.MeshStandardMaterial(), source = new THREE.Mesh(new THREE.BoxGeometry(), material);
  const weapon = { rig: { visible: true }, lighting }, records = [], space = new THREE.Texture(), outdoor = new THREE.Texture();
  const radiance = { renderer: {}, sources: [], spaceEnvironment: space, environmentIntensity: .3 };
  lighting.register(source);
  lighting.skyProbe.update = (renderer, environment, up) => { records.push({ renderer, day: environment.day, up: up.toArray() });return outdoor; };
  try {
    SurfaceWeapons.prototype.updateLighting.call(weapon, radiance, { day: 1, atmosphere: 1 }, new THREE.Vector3(0, 1, 0));
    SurfaceWeapons.prototype.updateLighting.call(weapon, radiance, { day: .5, atmosphere: 1 }, new THREE.Vector3(1, 0, 0));
    assert.equal(records.length, 0, 'CPU updates do not generate the PMREM');assert.equal(material.envMap, null);
    SurfaceWeapons.prototype.prepareLighting.call(weapon);
    assert.deepEqual(records, [{ renderer: radiance.renderer, day: .5, up: [1, 0, 0] }]);assert.equal(material.envMap, outdoor);
    lighting.root.visible = false;SurfaceWeapons.prototype.prepareLighting.call(weapon);
    assert.equal(records.length, 1);assert.equal(material.envMap, space);
  } finally { lighting.dispose();material.dispose();source.geometry.dispose();space.dispose();outdoor.dispose(); }
});
test(() => {
  const probe = new WeaponSkyProbe(), calls = [];
  probe.generator = { fromEquirectangular(source, reuse) {
    calls.push(reuse);
    return reuse || { texture: {}, dispose() { throw new Error('live bind group lost its probe'); } };
  } };
  const renderer = { isWebGPURenderer: true }, up = new THREE.Vector3(0, 1, 0);
  const first = probe.update(renderer, { day: 0, atmosphere: 1 }, up);
  const second = probe.update(renderer, { day: 0.5, atmosphere: 1 }, up);
  assert.notEqual(first, second);
  assert.equal(probe.update(renderer, { day: 1, atmosphere: 1 }, up), first);
  assert.equal(calls[2].texture, first);
});
test(() => {
  const probe = new WeaponSkyProbe(), oldTarget = { texture: {} }, error = new Error('PMREM draw');let disposed = 0;
  probe.target = oldTarget;probe.key = 'old';
  probe.generator = { fromEquirectangular(source) { source.addEventListener('dispose', () => disposed++);throw error; } };
  assert.equal(captured(() => probe.update({}, { day: 1, atmosphere: 1 }, new THREE.Vector3(0, 1, 0))), error);
  assert.equal(disposed, 1);assert.equal(probe.target, oldTarget);assert.equal(probe.key, 'old');
});

for (const failSetup of [false, true]) test(() => {
  // The far-view lease of the space-fold portal: hides the near world, reveals
  // the far one, moves the sky, binds the far medium - and restores all of it
  // whether the bind succeeds or throws midway.
  const group = () => new THREE.Group(), source = group(), target = group(), extra = group(), sourceOrphan = group(), targetOrphan = group();
  const star = { group: group(), light: new THREE.DirectionalLight() }, planet = { group: target, bodyId: 'far-body' };
  const far = { starViews: [star], planets: [planet], compactObjects: [{ group: extra }], artificialSites: [{ parentBody: null, group: targetOrphan }] };
  target.visible = false;extra.visible = true;star.light.visible = false;targetOrphan.visible = false;
  const fog = {}, stars = group(), error = new Error('far medium bind');stars.position.set(1, 2, 3);
  let skyBorrowed = false;
  const context = { THREE, scene: { fog }, portalView: { camera: {} }, universe: { nearStarsMesh: stars, backdropMesh: null,
    borrowArrivalSky() { skyBorrowed = true; return () => { skyBorrowed = false; }; },
    system: { starViews: [], planets: [{ group: source }], compactObjects: [], artificialSites: [{ parentBody: null, group: sourceOrphan }] }, fadingSystem: null },
    ship: { group: group() }, weapons: {}, sunShadow: group(), headlamp: group(), skyDome: { mesh: group() }, hemi: group(), ambient: group(), scatter: { meshes: {} },
    riftPortalAmbient: group(), riftRoute: { arrived: false }, riftFarBodyId: 'far-body', atmospherePass: { activePlanet: null } };
  context.riftPortalAmbient.visible = false;
  context.standaloneSiteGroups = load('standaloneSiteGroups', context);
  const before = [source, target, extra, sourceOrphan, targetOrphan, star.group, star.light, context.riftPortalAmbient, context.ship.group]
    .map(object => ({ object, visible: object.visible }));
  const setup = load('setupRiftFarScene', context);
  const pipeline = { setActiveAtmosphere() { assert.ok(skyBorrowed);assert.equal(sourceOrphan.visible, false);assert.equal(target.visible, true);
    assert.equal(extra.visible, false);assert.equal(context.scene.fog, null);if (failSetup) throw error; } };
  if (failSetup) assert.equal(captured(() => setup(pipeline, far, new THREE.Vector3(9, 9, 9), planet)), error);
  else setup(pipeline, far, new THREE.Vector3(9, 9, 9), planet)();
  for (const row of before) assert.equal(row.object.visible, row.visible);
  assert.equal(context.scene.fog, fog);assert.deepEqual(stars.position.toArray(), [1, 2, 3]);
  assert.equal(skyBorrowed, false);
});
console.log(JSON.stringify({ passed: true, cases: passed, scope: 'Actual main/auxiliary CPU contracts; no native GPU, image or performance claim' }));
