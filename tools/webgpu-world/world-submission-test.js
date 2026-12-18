import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';
import { previousValues } from '../../src/webgpu/world/temporal-inputs.js';

// Reusing staging slots must not alias earlier submissions or a second
// camera. Reappearing geometry starts with zero motion after a gap.
{
  const mesh = {}, a = {}, b = {};
  const values = new Float32Array(2);
  const sample = (camera, id, n) =>
    previousValues(mesh, camera, { id, previousId: id - 1 }, values.fill(n));
  const first = sample(a, 1, 10);
  const second = sample(a, 2, 20);
  assert.deepEqual([...second], [10, 10]);
  assert.equal(sample(a, 2, 21), second);
  assert.deepEqual([...sample(b, 2, 50)], [50, 50]);
  assert.deepEqual([...sample(a, 3, 30)], [21, 21]);
  assert.deepEqual([...sample(b, 3, 60)], [50, 50]);
  const returned = sample(a, 8, 80);
  assert.ok(returned === first || returned === second);
  assert.deepEqual([...returned], [80, 80]);
  assert.deepEqual([...sample(a, 8, 81)], [80, 80]);
}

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
  geometry.isStreamedGrid = true;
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
  // Cold descent must reuse the startup compute and AO pipelines even
  // when startup preparation is requested more than once.
  const { GTAOPassWebGPU } = await import('/src/webgpu/post/gtao/gtao-pass.js');
  const { WebGPUFramePipeline } = await import('/src/webgpu/frame.js');
  const gtao = new GTAOPassWebGPU(renderer, camera);
  const frame = { world, post: { gtao } };
  const compute = device.createComputePipeline.bind(device);
  const render = device.createRenderPipeline.bind(device);
  const compiled = [];
  device.createComputePipeline = spec => { compiled.push(spec.label); return compute(spec); };
  device.createRenderPipeline = spec => { compiled.push(spec.label); return render(spec); };
  await WebGPUFramePipeline.prototype.prewarmPostPasses.call(frame);
  const first = compiled.length;
  await WebGPUFramePipeline.prototype.prewarmPostPasses.call(frame);
  world.vegetation.visibilityPass().placement();
  const output = target.clone();
  gtao.render(target, output);
  if (first !== 7 || compiled.length !== first || world.vegetation.visibility.fields.size) {
    throw Error('Unexpected descent preparation: ' + compiled);
  }
  device.createComputePipeline = compute;
  device.createRenderPipeline = render;
  gtao.dispose();
  output.dispose();

  const compile = device.createRenderPipelineAsync.bind(device);
  let count = 0, sync = 0, modules = 0, release;
  const block = new Promise(resolve => { release = resolve; });
  device.createRenderPipelineAsync = async spec => { count++; await block; return compile(spec); };
  const create = device.createRenderPipeline.bind(device);
  device.createRenderPipeline = spec => { sync++; return create(spec); };
  const shader = device.createShaderModule.bind(device);
  device.createShaderModule = spec => { modules++; return shader(spec); };
  const foreground = { layers: [], layerCameras: new Map([[3, camera]]), msaaSamples: 4 };
  const msaa = target.clone();
  msaa.samples = 4;
  scene.children[1].layers.enable(3);
  // Terrain needs the ordinary shadow variant and the back-face culling
  // used by the sampled cascades, before the first shadowed approach.
  scene.children[0].material.userData.wgslWorld.terrainCaster = true;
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
  // Non-word-sized typed subview, overlapping writes and a skipped version.
  const attr = new T.BufferAttribute(new Uint8Array(64).subarray(3, 32), 1);
  const usage = GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_SRC;
  const buffer = world.gpuBuffer(attr, usage);
  const { publishScanBatch } = await import('/src/vegetation/scan-batch.js');
  const batch = new T.InstancedMesh(geometry, new T.MeshBasicMaterial(), 1000);
  batch.setColorAt(0,new T.Color());
  const live = [], ranges = [];
  device.queue.writeBuffer = (dest, offset, data, start, size) => {
    if (dest === buffer) ranges.push([offset, size ?? data.byteLength]);
    if (data === batch.instanceMatrix.array.buffer || data === batch.instanceColor.array.buffer) live.push(size);
    return write(dest, offset, data, start, size);
  };
  for (const n of [3, 5, 9]) {
    batch.count = n;
    publishScanBatch(batch, 'understory');
    if (n === 5) continue;
    world.gpuBuffer(batch.instanceMatrix, usage);
    world.gpuBuffer(batch.instanceColor, usage);
  }
  // An unrelated writer invalidates the live-prefix guarantee.
  batch.instanceMatrix.needsUpdate = true;
  world.gpuBuffer(batch.instanceMatrix, usage);
  if (live.join() !== '192,36,576,108,64000') throw Error('Wrong instance uploads: '+live);
  attr.array.fill(33, 5, 11);
  attr.array[28] = 77;
  attr.addUpdateRange(28, 1);
  attr.addUpdateRange(6, 5);
  attr.addUpdateRange(5, 3);
  attr.needsUpdate = true;
  world.gpuBuffer(attr, usage);
  const read = device.createBuffer({ size: 32, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
  const encoder = device.createCommandEncoder();
  encoder.copyBufferToBuffer(buffer, 0, read, 0, 32);
  device.queue.submit([encoder.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const bytes = new Uint8Array(read.getMappedRange());
  const partialCorrect = attr.array.every((v, i) => bytes[i] === v) && bytes[31] === 0;
  read.unmap();
  read.destroy();
  attr.array[0] = 1;
  attr.needsUpdate = true;
  attr.addUpdateRange(13, 1);
  attr.needsUpdate = true;
  world.gpuBuffer(attr, usage);
  await device.queue.onSubmittedWorkDone();
  if (!world.streamBuffers.geometries.sources.size) throw Error('Missing stream ownership');
  geometry.dispose();
  if (!world.streamBuffers.bytes) throw Error('Released geometry did not return any vertex buffers');
  world.dispose();
  world.dispose();
  if (world.streamBuffers.bytes || world.streamBuffers.geometries.sources.size
      || world.objectBatches.length || world.pairBatches.length) throw Error('Renderer retained stream resources');
  return { shadowPending, shadowReady, primedCold, primedReady, skipped, critical, ready, worldTraversals, layerTraversals, objectUploads, packedBoth, ranges, partialCorrect, count, sync, modules };
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/async.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/async.html`);
  const errors = [];
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', error => errors.push(error.message));
  const result = await page.evaluate(run);
  assert.deepEqual(errors, []);
  console.log(result);
  assert.deepEqual(result, { shadowPending: true, shadowReady: true, primedCold: false, primedReady: true, skipped: 0, critical: 2, ready: 2, worldTraversals: 1, layerTraversals: 1, objectUploads: 2, packedBoth: true, ranges: [[4, 8], [28, 4], [0, 32]], partialCorrect: true, count: 6, sync: 1, modules: 2 });
} finally { await browser.close(); server.close(); }
