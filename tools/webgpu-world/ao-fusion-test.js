import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

// Render a floor and a block into a reversed-depth target. Compare the
// standalone and fused contact-shadow operators with air transport disabled,
// then turn AO off to check that no prior-view binding leaks into the sky.
async function run() {
  const T = await import('three/webgpu');
  const { GTAOPassWebGPU } = await import('/src/webgpu/post/gtao/gtao-pass.js');
  const { AtmospherePassWebGPU } = await import('/src/webgpu/post/atmosphere/atmosphere-pass.js');
  const renderer = new T.WebGPURenderer({ reversedDepthBuffer: true });
  await renderer.init();
  const device = renderer.backend.device;
  device.pushErrorScope('validation');
  const width = 256, height = 128;
  const camera = new T.PerspectiveCamera(54, width / height, 0.1, 1200);
  camera.position.set(0, 2, 4);
  camera.lookAt(0, 0.6, 0);
  const scene = new T.Scene();
  const material = new T.MeshBasicMaterial({ color: 0x999999 });
  const floor = new T.Mesh(new T.BoxGeometry(15, 1, 18), material);
  floor.position.y = -0.5;
  const block = new T.Mesh(new T.BoxGeometry(1, 2, 1), material);
  block.position.y = 1;
  scene.add(floor, block);
  const input = new T.RenderTarget(width, height, { type: T.HalfFloatType,
    depthTexture: new T.DepthTexture(width, height, T.FloatType) });
  const output = new T.RenderTarget(width, height, { type: T.HalfFloatType, depthBuffer: false });
  renderer.setRenderTarget(input);
  renderer.render(scene, camera);
  renderer.setRenderTarget(null);
  const ao = new GTAOPassWebGPU(renderer, camera);
  const air = new AtmospherePassWebGPU(renderer, camera);
  air.setVisualEnabled(false);
  const read = async () => {
    const p = await renderer.readRenderTargetPixelsAsync(output, 0, 0, width, height);
    return new Uint16Array(p.buffer, p.byteOffset, width * height * 4).slice();
  };
  ao.render(input, output);
  const reference = await read();
  const sky = device.createCommandEncoder();
  const filtered = ao.render(input, null, null, sky);
  air.render(input, output, null, sky, null, filtered);
  device.queue.submit([sky.finish()]);
  const fused = await read();
  air.render(input, output);
  const disabled = await read();
  const error = await device.popErrorScope();
  if (error) throw Error(error.message);
  let changed = 0, maxError = 0;
  for (let i = 0; i < reference.length; i++) {
    if (disabled[i] !== reference[i]) changed++;
    maxError = Math.max(maxError, Math.abs(reference[i] - fused[i]));
  }
  for (const resource of [floor.geometry, block.geometry, material, ao, air, input, output, renderer]) resource.dispose();
  return { changed, maxError };
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/post.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/post.html`);
  const result = await page.evaluate(run);
  console.log(result);
  assert.ok(result.changed > 100, 'fixture must contain contact shadows');
  assert.ok(result.maxError <= 1, 'fused AO exceeds one half-float step');
} finally {
  await browser.close();
  server.close();
}
