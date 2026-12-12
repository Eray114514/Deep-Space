// A foreground ship renders through its own layer-specific shadow camera.
// Compare the production pass to drawing the same ship layer on its own.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function run() {
  const T = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  const renderer = new T.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await renderer.init();
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-3, 3, 2, -2, 0.1, 25);
  camera.position.set(0, 0, 8);
  camera.updateMatrixWorld();
  const ship = 3;
  for (const [layer, x] of [[0, -3], [ship, 3]]) {
    const sun = new T.DirectionalLight(0xffffff, 3);
    sun.position.set(x, 2, 4);
    sun.castShadow = true;
    sun.layers.set(layer);
    sun.shadow.mapSize.set(128, 128);
    Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.1, far: 20 });
    scene.add(sun, sun.target);
  }
  const material = portStandardMaterial(new T.MeshStandardMaterial({ color: 0xffffff, roughness: 1 }));
  const plane = new T.Mesh(new T.PlaneGeometry(6,4), material);
  plane.layers.set(ship);
  plane.receiveShadow = true;
  const caster = new T.Mesh(new T.BoxGeometry(1,1,1), material);
  caster.position.z = 1;
  caster.castShadow = true;
  caster.layers.set(ship);
  scene.add(plane,caster);
  scene.updateMatrixWorld(true);
  const W = 128, H = 96;
  const target = new T.RenderTarget(W,H,{ type:T.FloatType,depthTexture:new T.DepthTexture(W,H,T.FloatType) });
  const world = new WgslWorldRenderer(renderer);
  const render = async (layered, castShadow) => {
    caster.castShadow = castShadow;
    renderer.setRenderTarget(target);
    renderer.clear();
    camera.layers.set(layered ? 0 : ship);
    world.beginFrame(scene,camera);
    if (layered) {
      camera.layers.set(ship);
      world.beginLayer(scene,camera);
    }
    world.draw(scene,camera,target,'opaque');
    const raw = await renderer.readRenderTargetPixelsAsync(target,0,0,W,H);
    return new Float32Array(raw.buffer,raw.byteOffset,W*H*4).slice();
  };
  const expected = await render(false,true);
  const keyLight = scene.children.find(o => o.isDirectionalLight && o.layers.isEnabled(ship));
  keyLight.shadow.autoUpdate = false;
  const mainFrozen = await render(false,false);
  keyLight.shadow.needsUpdate = true;
  const mainBare = await render(false,false);
  keyLight.shadow.autoUpdate = true;
  keyLight.shadow.needsUpdate = false;
  // Compare the shared hull depth path against the original full material,
  // including the layer-specific camera and frozen shadow map.
  material.userData.wgslWorld.rigidDepth = true;
  const actual = await render(true,true);
  keyLight.shadow.autoUpdate = false;
  keyLight.shadow.needsUpdate = false;
  const frozen = await render(true,false);
  keyLight.shadow.needsUpdate = true;
  const bare = await render(true,false);
  let error=0, frozenError=0, shadowPixels=0;
  let mainFrozenError=0, mainRefreshError=0;
  for(let i=0;i<actual.length;i+=4) {
    mainFrozenError=Math.max(mainFrozenError,Math.abs(expected[i]-mainFrozen[i]));
    mainRefreshError=Math.max(mainRefreshError,Math.abs(mainBare[i]-bare[i]));
    error=Math.max(error,Math.abs(expected[i]-actual[i]));
    frozenError=Math.max(frozenError,Math.abs(frozen[i]-actual[i]));
    if(bare[i]-actual[i]>0.05)shadowPixels++;
  }
  return {error,frozenError,mainFrozenError,mainRefreshError,shadowPixels};
}

const {server,port} = await startServer(0);
const b = await launchWebGPUHardwareBrowser();
try {
  const p = await b.newPage();
  await p.route('**/layer-shadow.html', r => r.fulfill({ contentType:'text/html',
    body:'<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await p.goto(`http://127.0.0.1:${port}/layer-shadow.html`);
  const result = await p.evaluate(run);
  console.log(result);
  assert.equal(result.error,0);
  assert.equal(result.frozenError,0);
  assert.equal(result.mainFrozenError,0);
  assert.equal(result.mainRefreshError,0);
  assert.ok(result.shadowPixels>100);
} finally { await b.close(); server.close(); }
