// Read the lit receiver under a separate raised caster at each radial split,
// in the transition bands, and outside the shadow range.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function sample() {
  const T = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  const renderer = new T.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await renderer.init();
  const scene = new T.Scene();
  const sun = new T.DirectionalLight(0xffffff, 3);
  sun.position.set(0, 0.6, 1);
  sun.castShadow = true;
  const body = { posUniv: new T.Vector3(), frameOrientation: new T.Quaternion(),
    worldPositionToLocal(p,o) { return this.worldOffsetToLocal(o.copy(p).sub(this.posUniv),o); },
    localOffsetToWorld(p,o) { return o.copy(p).applyQuaternion(this.frameOrientation); },
    worldOffsetToLocal(p,o) { return o.copy(p).applyQuaternion(this.frameOrientation.clone().invert()); } };
  sun.shadow.cascades = { body, origin: new T.Vector3(), active: true,
    splits: [8, 24, 64], resolution: 256 };
  scene.add(sun, sun.target);
  const mat = portStandardMaterial(new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
  const floor = new T.Mesh(new T.PlaneGeometry(160,16), mat);
  floor.receiveShadow = true;
  scene.add(floor);
  const xs = [2, 7.6, 15, 23, 35, 75];
  const casters = xs.map(x => {
    const m = new T.Mesh(new T.BoxGeometry(2.4,1.4,1), mat);
    m.position.set(x, 1.8, 3); m.castShadow = true;
    scene.add(m);
    return m;
  });
  const W = 640, H = 64;
  // Camp rigid props opt out of colour-camera culling.
  casters.at(-1).frustumCulled = false;
  const camera = new T.OrthographicCamera(-1,79,4,-4,0.1,30);
  camera.position.z = 10;
  camera.updateMatrixWorld();
  const target = new T.RenderTarget(W,H,{type:T.FloatType,depthTexture:new T.DepthTexture(W,H,T.FloatType)});
  const world = new WgslWorldRenderer(renderer);
  async function render(row = false) {
    scene.updateMatrixWorld(true);
    renderer.setRenderTarget(target); renderer.clear();
    world.beginFrame(scene,camera);
    world.draw(scene,camera,target,'opaque');
    const raw = await renderer.readRenderTargetPixelsAsync(target,0,0,W,H);
    const pixels = new Float32Array(raw.buffer,raw.byteOffset,W*H*4);
    if (row) return Array.from({length:W}, (_,i)=>pixels[(32*W+i)*4]);
    return xs.map(x => pixels[(32*W+Math.floor((x+1)*8))*4]);
  }
  const lit = await render();
  const slices = structuredClone(world.shadow.stats.cascades);
  // Compare identical rigid geometry using the original colour vertex shader
  // and the shared position-only shadow path, then change transforms/ranges.
  mat.userData.wgslWorld.rigidDepth = true;
  const redraw = () => {
    for (const layer of world.shadow.cascades) layer.incomplete = true;
    return render();
  };
  const repeated = await redraw();
  casters[0].position.y += 4;
  const moved = await redraw();
  casters[0].position.y -= 4;
  casters[0].geometry.setDrawRange(0, 0);
  const empty = await redraw();
  casters[0].geometry.setDrawRange(0, Infinity);
  const restored = await redraw();
  delete mat.userData.wgslWorld.rigidDepth;
  const ridgeMaterial = portStandardMaterial(new T.MeshStandardMaterial({ color: 0xffffff, side: T.DoubleSide }));
  const bolt = new T.Mesh(new T.BoxGeometry(0.02,0.02,0.02),mat);
  bolt.position.set(0,0.5,2);
  bolt.castShadow = true;
  scene.add(bolt);
  casters[0].material = [mat,mat,mat,mat,mat,mat];
  ridgeMaterial.userData.wgslWorld.terrainCaster = true;
  casters.at(-1).material = ridgeMaterial;
  sun.shadow.cascades.terrainRange = 128;
  sun.shadow.cascades.terrainWeight = 1;
  const lowSun = await render();
  const farCasters = world.shadow.stats.cascades.at(-1).casters;
  const boltLayers = world.shadow.cascades.map(slice => slice.casters.includes(bolt));
  // The weapon's own camera and key light have no layer-0 lights or meshes.
  // Observe both a world box shadow on the equipment and a small self shadow.
  const weapon = 4;
  const key = new T.DirectionalLight(0xffffff,3);
  key.layers.set(weapon);
  key.position.set(0,0.6,1);
  key.shadow.useWorldCascades = true;
  Object.assign(key.shadow.camera, {left:-4,right:4,bottom:-4,top:4,near:0.01,far:12});
  key.position.multiplyScalar(5);
  scene.add(key,key.target);
  const rig = new T.Mesh(new T.PlaneGeometry(10,6), mat);
  rig.layers.set(weapon); rig.receiveShadow = true;
  const detail = new T.Mesh(new T.BoxGeometry(1,0.6,0.4),mat);
  detail.layers.set(weapon); detail.position.set(-2,0.6,1); detail.castShadow = true;
  scene.add(rig,detail);
  const view = new T.OrthographicCamera(-4,4,0.4,-0.4,0.1,20);
  view.position.z = 8; view.layers.set(weapon); view.updateMatrixWorld();
  async function equipment() {
    scene.updateMatrixWorld(true);
    renderer.setRenderTarget(target); renderer.clear();
    world.beginLayer(scene,view); world.draw(scene,view,target,'opaque');
    const raw = await renderer.readRenderTargetPixelsAsync(target,0,0,W,H);
    const pixels = new Float32Array(raw.buffer,raw.byteOffset,W*H*4);
    return [160,480].map(x => pixels[(32*W+x)*4]);
  }
  const gunLit = await equipment();
  for (const mesh of casters) mesh.castShadow = false;
  for (const slice of world.shadow.cascades) slice.incomplete = true;
  const bare = await render();
  detail.castShadow = false;
  const gunBare = await equipment();
  const maps = world.shadow, context = sun.shadow.cascades;
  const fixed = new T.Vector3(12,-5,2);
  const saved = fixed.clone().applyMatrix4(maps.cascades[2].sampleMatrix);
  body.frameOrientation.setFromAxisAngle(new T.Vector3(0,1,0), 0.1);
  body.posUniv.set(1e9,-2e8,1e7);
  context.origin.copy(body.posUniv).add(new T.Vector3(0.5,0.2,0));
  sun.position.applyQuaternion(body.frameOrientation);
  sun.updateMatrixWorld();
  maps.frame = 2;
  let redrawn = false;
  maps.drawCascades(sun, context, [], slice => { if (slice === maps.cascades[2]) redrawn = true; });
  const rebased = body.localOffsetToWorld(fixed,new T.Vector3())
    .add(body.posUniv).sub(context.origin).applyMatrix4(maps.cascades[2].sampleMatrix);
  // Force a refresh after a body rotation and a camera rebase. A fixed
  // receiver must remain at the same sub-texel coordinates on both axes.
  const slice = maps.cascades[2];
  slice.incomplete = true;
  maps.drawCascades(sun, context, [], () => {});
  const refreshed = body.localOffsetToWorld(fixed,new T.Vector3())
    .add(body.posUniv).sub(context.origin).applyMatrix4(slice.sampleMatrix);
  const phase = [refreshed.x - saved.x, refreshed.y - saved.y]
    .map(d => d * context.resolution).map(d => Math.abs(d - Math.round(d)));
  // Cross the movement threshold one frame before the old fixed
  // deadline. The 64 m slice should hold for its full eight frames
  // afterwards. Do not mask incomplete maps or move the near split.
  slice.incomplete = false;
  maps.frame = 8;
  context.origin.x += 8;
  const refreshes = [];
  for (let i = 0; i < 9; i++) {
    maps.drawCascades(sun, context, [], layer => {
      layer.incomplete = false;
      if (layer === slice) refreshes.push(maps.frame);
    });
  }
  // A low sun sees the same slope as a steep cliff in afternoon light.
  // Check a whole row across many coarse shadow texels, with both a bare
  // receiver and a separate ridge casting a real shadow at x=430 m.
  scene.clear();
  body.frameOrientation.identity();
  body.posUniv.set(0,0,0);
  context.origin.set(0,0,0);
  context.terrainRange = 1280;
  sun.position.set(1,0,0.15);
  floor.scale.set(12,15,1);
  floor.material = ridgeMaterial;
  floor.castShadow = true;
  scene.add(sun,sun.target,floor);
  camera.left = 80;
  camera.right = 720;
  camera.updateProjectionMatrix();
  const slopeLit = await render(true);
  const ridge = new T.Mesh(new T.BoxGeometry(130,100,8),ridgeMaterial);
  ridge.position.set(630,0,30);
  ridge.castShadow = true;
  scene.add(ridge);
  for (const layer of maps.cascades) layer.incomplete = true;
  const slopeShade = await render(true);
  // Repeat the same depth pass via cached terrain commands. A moved
  // caster must still update its object uniform without rebuilding them.
  ridgeMaterial.userData.wgslWorld.cascadeInvariant = true;
  ridgeMaterial.userData.wgslWorld.gridShadowViewOnly = true;
  ridge.geometry.isStreamedGrid = true;
  let bundles = 0;
  const execute = GPURenderPassEncoder.prototype.executeBundles;
  GPURenderPassEncoder.prototype.executeBundles = function (list) {
    bundles += list.length;
    return execute.call(this, list);
  };
  const refresh = () => {
    for (const layer of maps.cascades) layer.incomplete = true;
    return render(true);
  };
  await refresh();
  const cached = await refresh();
  ridge.position.y += 150;
  const shifted = await refresh();
  GPURenderPassEncoder.prototype.executeBundles = execute;
  const slopeMin = Math.min(...slopeLit), slopeMax = Math.max(...slopeLit);
  return { refreshes, bundles, cachedMatch: cached.every((v,i) => v === slopeShade[i]), shifted: shifted[350],
    slopeMin, slopeMax, ridgeShade:slopeShade[350],
    matches: lit.every((v, i) => v === repeated[i] && v === restored[i]),
    motion: moved[0] - lit[0], removed: empty[0] - lit[0],
    attenuation: bare.map((v,i)=>v-lit[i]), farShadow: bare.at(-1)-lowSun.at(-1), farCasters, slices,
    weapon: gunBare.map((v,i)=>v-gunLit[i]), boltLayers, drift: rebased.distanceTo(saved), redrawn, phase };
}
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', m => { if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/.test(m.text())) errors.push(m.text()); });
  await page.route('**/csm-fixture', r => r.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/csm-fixture`);
  const result = await page.evaluate(sample);
  console.log(result, errors);
  assert.deepEqual(errors, []);
  assert.deepEqual(result.refreshes, [9, 17], 'motion resets the next cascade refresh deadline');
  assert.ok(result.matches, 'position-only and full shadow draws match across all cascades');
  assert.ok(result.motion > 0.1 && result.removed > 0.1, 'shadow follows matrix and draw range changes');
  assert.ok(result.attenuation.slice(0,5).every(v=>v>0.1), 'each split and blend band receives its caster');
  assert.equal(result.attenuation[5], 0);
  assert.ok(result.farShadow > 0.1);
  assert.ok(result.slopeMin > 0.05 && result.slopeMin > 0.95 * result.slopeMax, 'no stripes on a grazing slope');
  assert.ok(result.ridgeShade < 0.5 * result.slopeMin, 'coarse terrain still casts a shadow');
  assert.ok(result.bundles > 0 && result.cachedMatch, 'terrain bundles match direct depth draws');
  assert.ok(result.shifted > 0.9 * result.slopeMin, 'cached terrain uses current transforms');
  assert.equal(result.farCasters, 1);
  assert.deepEqual(result.boltLayers, [true,false,false,false], 'tiny rigid fittings retain near detail');
  assert.equal(result.redrawn, false);
  assert.ok(result.phase.every(d => d < 1e-5), 'refresh preserves the rotating body texel lattice');
  assert.ok(result.drift < 1e-8, 'cached projection tracks translation and body rotation');
  assert.ok(result.weapon.every(v=>v>0.1), 'weapon receives self and world occlusion');
  assert.ok(result.slices[0].casters < result.slices[2].casters);
  assert.equal(result.slices[0].casters, 2, 'offscreen camp props are culled per layer');
} finally { await browser.close(); server.close(); }
