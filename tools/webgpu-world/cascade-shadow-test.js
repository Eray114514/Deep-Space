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
    worldPositionToLocal: (p,o) => o.copy(p), localOffsetToWorld: (p,o) => o.copy(p),
    worldOffsetToLocal: (p,o) => o.copy(p) };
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
  const camera = new T.OrthographicCamera(-1,79,4,-4,0.1,30);
  camera.position.z = 10;
  camera.updateMatrixWorld();
  const target = new T.RenderTarget(W,H,{type:T.FloatType,depthTexture:new T.DepthTexture(W,H,T.FloatType)});
  const world = new WgslWorldRenderer(renderer);
  async function render() {
    scene.updateMatrixWorld(true);
    renderer.setRenderTarget(target); renderer.clear();
    world.beginFrame(scene,camera);
    world.draw(scene,camera,target,'opaque');
    const raw = await renderer.readRenderTargetPixelsAsync(target,0,0,W,H);
    const pixels = new Float32Array(raw.buffer,raw.byteOffset,W*H*4);
    return xs.map(x => pixels[(32*W+Math.floor((x+1)*8))*4]);
  }
  const lit = await render();
  const slices = structuredClone(world.shadow.stats.cascades);
  const ridgeMaterial = portStandardMaterial(new T.MeshStandardMaterial({ color: 0xffffff, side: T.DoubleSide }));
  ridgeMaterial.userData.wgslWorld.terrainCaster = true;
  casters.at(-1).material = ridgeMaterial;
  sun.shadow.cascades.terrainRange = 128;
  sun.shadow.cascades.terrainWeight = 1;
  const lowSun = await render();
  const farCasters = world.shadow.stats.cascades.at(-1).casters;
  for (const mesh of casters) mesh.castShadow = false;
  for (const slice of world.shadow.cascades) slice.incomplete = true;
  const bare = await render();
  return { attenuation: bare.map((v,i)=>v-lit[i]), farShadow: bare.at(-1)-lowSun.at(-1), farCasters, slices };
}
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', m => { if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError/.test(m.text())) errors.push(m.text()); });
  await page.route('**/csm-fixture', r => r.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/csm-fixture`);
  const result = await page.evaluate(sample);
  console.log(result, errors);
  assert.deepEqual(errors, []);
  assert.ok(result.attenuation.slice(0,5).every(v=>v>0.1), 'each split and blend band receives its caster');
  assert.equal(result.attenuation[5], 0);
  assert.ok(result.farShadow > 0.1);
  assert.equal(result.farCasters, 1);
  assert.ok(result.slices[0].casters < result.slices[2].casters);
} finally { await browser.close(); server.close(); }
