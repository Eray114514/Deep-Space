// Shared geometry and material, different per-object instance streams.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function renderCases() {
  const T = await import('three');
  const G = await import('three/webgpu');
  const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const gl = new T.WebGLRenderer();
  const gpu = new G.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await gpu.init();
  gl.setClearColor(0, 0);
  gpu.setClearColor(0, 0);
  const world = new WgslWorldRenderer(gpu);
  const pipelines = [];
  const pipeline = world.pipeline.bind(world);
  world.pipeline = (...args) => {
    const [, , kind, , , , layout] = args;
    pipelines.push({ kind, instanceColor: layout.instanceColor });
    return pipeline(...args);
  };
  const W = 320, H = 192;
  const targetGL = new T.WebGLRenderTarget(W, H, { type: T.FloatType });
  const targetGPU = new G.RenderTarget(W, H, { type: G.FloatType,
    depthTexture: new G.DepthTexture(W, H, G.FloatType) });
  const camera = new T.OrthographicCamera(-2.5, 2.5, 1.5, -1.5, 0.1, 10);
  camera.position.z = 4;
  camera.updateMatrixWorld();
  const gpuCamera = camera.clone();
  const scene = new T.Scene();
  scene.add(new T.AmbientLight(0xffffff, Math.PI));
  const geo = new T.PlaneGeometry(0.9, 0.64);
  geo.setAttribute('color', new T.Float32BufferAttribute([1,0.5,0.75, 0.6,1,1, 0.3,1,0.5, 1,0.25,1],3));
  const mat = portStandardMaterial(new T.MeshStandardMaterial({ color: new T.Color(0.75, 0.5, 0.875) }));
  const sun = new T.DirectionalLight(0xffefd7, 0.3);
  sun.position.set(1, 2, 4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(128, 128);
  scene.add(sun, sun.target);
  const rows = [];
  for (let y = 0; y < 3; y++) {
    const mesh = new T.InstancedMesh(geo, mat, 3);
    mesh.castShadow = true;
    mesh.position.y = (1 - y) * 0.94;
    for (let x = 0; x < 3; x++) {
      mesh.setMatrixAt(x, new T.Matrix4().makeTranslation((x - 1) * 1.35, 0, 0));
      if (y < 2) mesh.setColorAt(x, new T.Color().setRGB(...[0, 1, 2].map(c => (x + y) % 3 === c ? 1 : 0.1)));
    }
    rows.push(mesh);
    scene.add(mesh);
  }
  const snapshots = [];
  for (const phase of ['initial', 'dirty', 'replacement', 'vertex-product']) {
    if (phase === 'dirty') {
      rows[0].setColorAt(1, new T.Color(0.75, 0.2, 0.65));
      rows[0].instanceColor.needsUpdate = true;
    } else if (phase === 'replacement') {
      rows[1].instanceColor = rows[0].instanceColor.clone();
      rows[2].setColorAt(0, new T.Color(0.2, 0.45, 0.7));
      rows[0].instanceColor = null;
    } else if (phase === 'vertex-product') {
      mat.vertexColors = true;
      mat.needsUpdate = true;
    }
    scene.updateMatrixWorld(true);
    gl.setRenderTarget(targetGL);
    gl.render(scene, camera);
    const a = new Float32Array(W * H * 4);
    gl.readRenderTargetPixels(targetGL, 0, 0, W, H, a);
    gpu.setRenderTarget(targetGPU);
    gpu.clear();
    pipelines.length = 0;
    world.beginFrame(scene, gpuCamera);
    world.draw(scene, gpuCamera, targetGPU, 'opaque');
    const bytes = await gpu.readRenderTargetPixelsAsync(targetGPU, 0, 0, W, H);
    const b = new Float32Array(bytes.buffer, bytes.byteOffset, W * H * 4);
    let peak = 0, lit = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = 4 * (y * W + x), j = 4 * ((H - y - 1) * W + x);
      if (a[j] + a[j + 1] + a[j + 2] > 0) lit++;
      for (let c = 0; c < 4; c++) peak = Math.max(peak, Math.abs(a[j+c] - b[i+c]));
    }
    const pixel = (x, y) => Array.from(b.slice(4*(y*W+x), 4*(y*W+x)+3));
    const canvas = document.createElement('canvas');
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(W, H);
    for (let i = 0; i < b.length; i++) img.data[i] = i%4 === 3 ? 255 : 255 * Math.sqrt(Math.min(1, b[i]));
    ctx.putImageData(img, 0, 0);
    const shadow = pipelines.filter(p => p.kind === 'shadow');
    if (shadow.length !== 3 || shadow.some(p => p.instanceColor)) throw new Error('colour streams in the shadow layout');
    snapshots.push({ phase, peak, lit, centers: [pixel(160,36),pixel(160,96),pixel(160,156)],
      png: canvas.toDataURL().split(',')[1] });
  }
  return snapshots;
}
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/instances.html', r => r.fulfill({ contentType: 'text/html',
    body: '<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/instances.html`);
  const result = await page.evaluate(renderCases);
  assert.deepEqual(errors, []);
  const out = 'test-results/webgpu-world/instances';
  await mkdir(out, { recursive: true });
  for (const { phase, lit, peak, centers, png } of result) {
    await writeFile(`${out}/${phase}.png`, Buffer.from(png,'base64'));
    console.log(phase, { lit, peak, centers });
    assert.ok(lit > 17500 && peak < 0.00001);
  }
  assert.notDeepEqual(result[0].centers[0], result[1].centers[0]);
  assert.deepEqual(result[1].centers[0], result[2].centers[1]);
  assert.deepEqual(result[0].centers[2], result[2].centers[0]);
  assert.notDeepEqual(result[2].centers[1], result[3].centers[1]);
} finally { await browser.close(); server.close(); }
