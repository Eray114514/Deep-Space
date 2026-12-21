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
  // The small cloud volume should compile one pipeline per approach
  // frame. A camera cut during compilation still renders all three stages.
  {
    const { CloudLightVolume } = await import('/src/webgpu/post/cloud/cloud-light-volume.js');
    const eye = new T.Vector3(0, 0, 1400000);
    const grid = Object.create(CloudLightVolume.prototype);
    const prepared = [], drawn = [];
    Object.assign(grid, { size: 48, nextPipeline: 0, center: new T.Vector3(), targets: [0, 1, 2],
      uniforms: {
        uCameraLocal: { value: eye }, uSunDirection0: { value: new T.Vector3(0, 0, 1) },
        uShellDepth: { value: 10000 }, uShellTop: { value: 1010000 }, uShellBase: { value: 1000000 },
        uCloudMat: { value: new T.Matrix3() }, uLightOrigin: { value: new T.Vector4() },
        tCloudLight: {}, tCloudField: {},
      },
      passes: [0, 1, 2].map(i => ({
        prewarmAsync(format) {
          if (format !== 'rgba8unorm') throw Error('Wrong cloud grid format');
          prepared.push(i);
          return i === 1 ? Promise.reject(Error('Simulated compiler failure')) : new Promise(() => {});
        },
        render(target) { drawn.push(target); },
      })),
    });
    grid.render();
    if (prepared.length || drawn.length) throw Error('Cloud compilation at startup distance');
    eye.z = 1050000;
    for (let i = 0; i < 4; i++) {
      grid.render();
      if (prepared.length !== Math.min(i + 1, 3) || drawn.length) throw Error('Cloud pipeline burst');
    }
    eye.z = 1005000;
    grid.render();
    if (drawn.join() !== '0,1,2') throw Error('Skipped cloud lighting on first visible frame');
  }
  const { ThermalVolume } = await import('/src/webgpu/post/cloud/thermal-volume.js');
  const volume = Object.create(ThermalVolume.prototype);
  const uniforms = Object.fromEntries(['tCloudLight', 'tCloudField', 'tThermalFar', 'tThermalFill',
    'tSolarBeam', 'uSolarOrigin', 'tForecast', 'tThermalBounds'].map(k => [k, { value: {} }]));
  Object.assign(volume, { renderer, uniforms, grids: [] });
  volume.stageGrid();
  volume.releaseTargets();
  if (volume.pendingGrids.size || volume.touchBuffer) throw Error('Partial grid leak');
  for (let i = 0; i < 4; i++) {
    if (!volume.stageGrid() || volume.grids.length || volume.pendingGrids.size !== i + 1) {
      throw Error('Unexpected cloud grid budget or early publication');
    }
  }
  const mid = volume.pendingGrids.get('thermal.field.1');
  volume.createGrids();
  if (volume.grids[1].field !== mid || mid.width !== 224 || volume.stageGrid()) throw Error('Grid duplicated');
  volume.releaseTargets();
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
  const objectStride = Math.ceil(224 / device.limits.minUniformBufferOffsetAlignment) * device.limits.minUniformBufferOffsetAlignment;
  const packedBoth = uploads.every(size => size === objectStride + 224);
  const worldTraversals = traversals;
  camera.layers.set(3);
  world.draw(scene, camera, target, 'opaque');
  const layerTraversals = traversals - worldTraversals;
  camera.layers.set(0);
  // A new shell can enter the view midway through staging. The first
  // draw must see every byte, including edits made to an uploaded prefix.
  for (const edit of [false, true]) {
    const shell = new T.Mesh(new T.BoxGeometry(), scene.children[0].material);
    const index = shell.geometry.index;
    const before = world.uploadBytes;
    if (world.stageStaticGeometry(shell, 19) || world.uploadBytes - before !== 16
        || world.buffers.get(index)?.version !== -1) throw Error('Partial index published or over budget');
    const staged = world.buffers.get(index).buffer;
    if (edit) {
      index.array[0] = 17;
      index.needsUpdate = true;
    }
    const current = world.staticBuffer(index, GPUBufferUsage.INDEX);
    if (current !== staged || world.uploadBytes - before !== index.array.byteLength + (edit ? 16 : 0)) {
      throw Error('Incorrect first-draw upload after staging');
    }
    const copy = device.createBuffer({ size: current.size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const check = device.createCommandEncoder();
    check.copyBufferToBuffer(current, 0, copy, 0, current.size);
    device.queue.submit([check.finish()]);
    await copy.mapAsync(GPUMapMode.READ);
    const result = new Uint16Array(copy.getMappedRange());
    if (!index.array.every((v, i) => result[i] === v)) throw Error('Incomplete staged geometry');
    copy.unmap();
    copy.destroy();
    if (!world.stageStaticGeometry(shell, 4096)) throw Error('Staging did not drain');
    const total = world.uploadBytes;
    world.gpuBuffer(shell.geometry.attributes.position, GPUBufferUsage.VERTEX);
    if (!world.stageStaticGeometry(shell, 4096) || total !== world.uploadBytes) throw Error('Duplicate upload');
    shell.geometry.dispose();
  }
  // A shadow-first buffer is also a valid colour and compute input.
  for (const array of [new Uint16Array([0,2,1]), new Float32Array([1,2,3])]) {
    const attr = new T.BufferAttribute(array, array instanceof Uint16Array ? 1 : 3);
    const usage = attr.itemSize === 1 ? GPUBufferUsage.INDEX : GPUBufferUsage.VERTEX;
    const start = world.uploadBytes;
    const first = world.staticBuffer(attr, usage);
    if (world.gpuBuffer(attr,usage) !== first || world.uploadBytes - start !== array.byteLength) {
      throw Error('Station depth uploaded a duplicate stream');
    }
    const promoted = world.gpuBuffer(attr,usage | GPUBufferUsage.STORAGE);
    if (first === promoted || world.staticBuffer(attr,usage) !== promoted) throw Error('Stale depth buffer');
    promoted.destroy();
  }
  // A converted vertex stream (e.g. skin indices) must be packed
  // before its first slice. A version change must invalidate the prefix.
  {
    const geo = new T.BufferGeometry();
    const pos = new T.BufferAttribute(new Uint16Array([1, 2, 3, 4, 5, 6]), 3);
    geo.setAttribute('position', pos);
    const mesh = new T.Mesh(geo, scene.children[0].material);
    const layout = world.vertexLayout(world.meshState(mesh.material, mesh), geo);
    const source = layout.sources[0];
    if (!layout.updates.length || world.stageStaticGeometry(mesh, 32) || source.array[1] !== 2) {
      throw Error('Conversion must precede staged upload');
    }
    world.stageStaticGeometry(mesh, 4);
    pos.setX(0, 7);
    pos.needsUpdate = true;
    for (const update of layout.updates) update();
    world.gpuBuffer(source, GPUBufferUsage.VERTEX);
    if (source.array[0] !== 7 || world.buffers.get(source).version !== source.version) {
      throw Error('Stale converted vertex data');
    }
    geo.dispose();
  }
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
  // Compiling a cold material must not upload all its maps. Each stage
  // initializes one image, then the remaining grants go to vertex data.
  device.createShaderModule = shader;
  device.createRenderPipelineAsync = compile;
  const maps = [1, 2].map(value => {
    const map = new T.DataTexture(new Uint8Array(16).fill(value), 2, 2);
    map.needsUpdate = true;
    return map;
  });
  const shell = new T.Mesh(new T.BoxGeometry(), portStandardMaterial(
    new T.MeshStandardMaterial({ map: maps[0], roughnessMap: maps[1] })));
  await world.prewarm(shell, camera, target, { programsOnly: true });
  const resident = () => maps.filter(map => renderer.backend.get(map).texture).length;
  if (resident()) throw Error('Pipeline warmup eagerly uploaded textures');
  const startBytes = world.uploadBytes;
  for (let i = 1; i <= 2; i++) {
    if (world.stageStaticGeometry(shell, 4096) || resident() !== i || world.uploadBytes !== startBytes) {
      throw Error('Image copies not isolated from vertex staging');
    }
  }
  if (!world.stageStaticGeometry(shell, 4096) || world.uploadBytes === startBytes) throw Error('Missing shell');
  for (const map of maps) map.dispose();
  shell.material.dispose();
  shell.geometry.dispose();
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
