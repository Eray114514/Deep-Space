import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function run() {
  const T = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  const renderer = new T.WebGPURenderer({ reversedDepthBuffer: true });
  await renderer.init();
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 30);
  const target = new T.RenderTarget(32, 32, { type: T.HalfFloatType,
    depthTexture: new T.DepthTexture(32, 32, T.FloatType) });
  renderer.setRenderTarget(target);
  renderer.clear();
  const geometry = new T.BoxGeometry();
  for (const x of [-1, 1]) {
    const mesh = new T.Mesh(geometry, portStandardMaterial(new T.MeshStandardMaterial()));
    mesh.position.set(x, 0, -4);
    mesh.castShadow = true;
    scene.add(mesh);
  }
  const sun = new T.DirectionalLight();
  sun.position.set(0, 2, 2);
  sun.target.position.z = -4;
  sun.castShadow = true;
  sun.shadow.mapSize.set(32, 32);
  scene.add(sun, sun.target);
  scene.updateMatrixWorld();
  const world = new WgslWorldRenderer(renderer, { deferPipelines: true });
  const device = renderer.backend.device;
  const compile = device.createRenderPipelineAsync.bind(device);
  let count = 0, sync = 0, modules = 0, release;
  const block = new Promise(resolve => { release = resolve; });
  device.createRenderPipelineAsync = async spec => { count++; await block; return compile(spec); };
  const create = device.createRenderPipeline.bind(device);
  device.createRenderPipeline = spec => { sync++; return create(spec); };
  const shader = device.createShaderModule.bind(device);
  device.createShaderModule = spec => { modules++; return shader(spec); };
  const foreground = { layers: [3], msaaSamples: 4 };
  const msaa = target.clone();
  msaa.samples = 4;
  scene.children[1].layers.enable(3);
  const warm = world.prewarm(scene, camera, target, { foreground });
  const primedCold = world.primeMultisampleColor(target, msaa);
  world.beginFrame(scene, camera);
  world.draw(scene, camera, target, 'opaque');
  const skipped = world.stats.drawn;
  const shadowPending = world.shadow.incomplete;
  scene.children[0].material.userData.wgslWorld.firstDrawRequired = true;
  world.draw(scene, camera, target, 'opaque');
  const critical = world.stats.drawn;
  release();
  await warm;
  const primedReady = world.primeMultisampleColor(target, msaa);
  world.beginFrame(scene, camera);
  const shadowReady = !world.shadow.incomplete && world.stats.shadowCasters === 2;
  world.stats.drawn = 0;
  world.draw(scene, camera, target, 'opaque');
  const ready = world.stats.drawn;
  const uploads = [];
  const write = device.queue.writeBuffer.bind(device.queue);
  device.queue.writeBuffer = (buffer, ...args) => {
    if (buffer.label === 'wgsl-world.objects') uploads.push(args[3]);
    return write(buffer, ...args);
  };
  let traversals = 0;
  const visit = scene.traverseVisible.bind(scene);
  scene.traverseVisible = callback => { traversals++; visit(callback); };
  world.beginFrame(scene, camera);
  for (const phase of ['background', 'opaque', 'transparent']) world.draw(scene, camera, target, phase);
  const objectUploads = uploads.length;
  const objectStride = Math.ceil(192 / device.limits.minUniformBufferOffsetAlignment) * device.limits.minUniformBufferOffsetAlignment;
  const packedBoth = uploads.every(size => size === objectStride + 192);
  const worldTraversals = traversals;
  camera.layers.set(3);
  world.draw(scene, camera, target, 'opaque');
  const layerTraversals = traversals - worldTraversals;
  camera.layers.set(0);
  await device.queue.onSubmittedWorkDone();
  return { shadowPending, shadowReady, primedCold, primedReady, skipped, critical, ready, worldTraversals, layerTraversals, objectUploads, packedBoth, count, sync, modules };
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/async.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/async.html`);
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  const result = await page.evaluate(run);
  assert.deepEqual(errors, []);
  console.log(result);
  assert.deepEqual(result, { shadowPending: true, shadowReady: true, primedCold: false, primedReady: true, skipped: 0, critical: 2, ready: 2, worldTraversals: 1, layerTraversals: 1, objectUploads: 2, packedBoth: true, count: 4, sync: 1, modules: 2 });
} finally { await browser.close(); server.close(); }
