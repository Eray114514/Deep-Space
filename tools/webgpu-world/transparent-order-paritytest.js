// Overlapping red front and blue back triangles submitted front-first.
// A single unculled draw blends them in the opposite order to renderObject.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function renderCases() {
  const T = await import('three');
  const G = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const gl = new T.WebGLRenderer({ alpha: true });
  const gpu = new G.WebGPURenderer({ alpha: true, antialias: false, reversedDepthBuffer: true });
  await gpu.init();
  const world = new WgslWorldRenderer(gpu);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(45, 1, 0.1, 5);
  camera.position.z = 2;
  camera.updateMatrixWorld();
  const gpuCamera = camera.clone();
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute([-1,-1,0, 1,-1,0, 0,1,0, -1,-1,0, 0,1,0, 1,-1,0], 3));
  geo.setAttribute('tint', new T.Float32BufferAttribute([1,0,0, 1,0,0, 1,0,0, 0,0,1, 0,0,1, 0,0,1], 3));
  const mat = new T.ShaderMaterial({ side: T.DoubleSide, transparent: true, depthWrite: false,
    vertexShader: 'attribute vec3 tint; varying vec3 v; void main(){v=tint;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 v; void main(){gl_FragColor=vec4(v,0.5);}' });
  mat.userData.wgslWorld = {
    attributes: [['position','vec3f'], ['tint','vec3f']], uniforms: {},
    get phase() { return mat.transparent ? 'transparent' : 'opaque'; },
    get state() { return { depthWrite: false, blend: mat.transparent ? 'alpha' : 'none',
      cullMode: ['back','front','none'][mat.side] }; },
    code: `struct V { @builtin(position) p: vec4f, @location(0) tint: vec3f }
@vertex fn vs(@location(0) p: vec3f, @location(1) tint: vec3f) -> V {
  return V(frame.projectionMatrix * object.modelViewMatrix * vec4f(p, 1.0), tint);
}
@fragment fn fs(v: V) -> @location(0) vec4f { return vec4f(v.tint, 0.5); }`,
  };
  const mesh = new T.Mesh(geo, mat);
  scene.add(mesh);
  const hooks = [];
  mesh.onBeforeRender = () => hooks.push('mesh');
  mat.onBeforeRender = () => hooks.push('material');
  mesh.onAfterRender = () => hooks.push('after');
  const results = [];
  const size = 64;
  gl.setClearColor(0, 0);
  gpu.setClearColor(0, 0);
  for (const [name, side, single, transparent, samples, a2c] of [
    ['split', T.DoubleSide, false, true, 0, false], ['single', T.DoubleSide, true, true, 0, false],
    ['mirrored', T.DoubleSide, false, true, 0, false], ['front', T.FrontSide, false, true, 0, false], ['back', T.BackSide, false, true, 0, false],
    ['opaque', T.DoubleSide, false, false, 0, false], ['coverage-offscreen', T.FrontSide, false, false, 0, true],
    ['coverage-msaa', T.FrontSide, false, false, 4, true],
  ]) {
    mesh.scale.x = name === 'mirrored' ? -1 : 1;
    Object.assign(mat, { side, forceSinglePass: single, transparent, alphaToCoverage: a2c, needsUpdate: true });
    const target = new T.WebGLRenderTarget(size, size, { type: T.HalfFloatType, samples });
    gl.setRenderTarget(target);
    hooks.length = 0;
    gl.render(scene, camera);
    const glHooks = hooks.join(',');
    gl.setRenderTarget(null);
    const pixel = new Uint16Array(4);
    gl.readRenderTargetPixels(target, 32, 32, 1, 1, pixel);
    const gpuTarget = new G.RenderTarget(size, size, { samples, type: G.HalfFloatType,
      depthTexture: new G.DepthTexture(size, size, G.FloatType) });
    gpu.setRenderTarget(gpuTarget);
    gpu.clear();
    hooks.length = 0;
    const before = world.stats.drawn;
    world.beginFrame(scene, gpuCamera);
    world.draw(scene, gpuCamera, gpuTarget, mat.userData.wgslWorld.phase);
    const raw = await gpu.readRenderTargetPixelsAsync(gpuTarget, 32, 32, 1, 1);
    results.push({ name, gl: Array.from(pixel, T.DataUtils.fromHalfFloat),
      gpu: Array.from(new Uint16Array(raw.buffer, raw.byteOffset, 4), T.DataUtils.fromHalfFloat),
      glHooks, gpuHooks: hooks.join(','), draws: world.stats.drawn - before });
    gpu.setRenderTarget(null);
    gpuTarget.dispose();
    target.dispose();
  }
  // Same object origins, distinct geometry centres. Sorting the red front
  // triangle and blue back triangle tests group order and the depth tie-break.
  scene.remove(mesh);
  const groups = [];
  for (let i = 0; i < 2; i++) {
    const triangle = geo.clone();
    triangle.setDrawRange(i * 3, 3);
    triangle.translate(0, 0, i * -0.5);
    const group = new T.Group();
    group.add(new T.Mesh(triangle, mat));
    groups.push(group);
    scene.add(group);
  }
  Object.assign(mat, { transparent: true, side: T.DoubleSide, forceSinglePass: true, alphaToCoverage: false, needsUpdate: true });
  for (const [name, order] of [['sort-centre', 0], ['sort-group', 1]]) {
    groups[1].renderOrder = order;
    const target = new T.WebGLRenderTarget(size, size, { type: T.FloatType });
    gl.setRenderTarget(target);
    gl.render(scene, camera);
    const pixel = new Float32Array(4);
    gl.readRenderTargetPixels(target, 32, 32, 1, 1, pixel);
    const gpuTarget = new G.RenderTarget(size, size, { type: G.FloatType,
      depthTexture: new G.DepthTexture(size, size, G.FloatType) });
    gpu.setRenderTarget(gpuTarget);
    gpu.clear();
    const before = world.stats.drawn;
    world.beginFrame(scene, gpuCamera);
    world.draw(scene, gpuCamera, gpuTarget, 'transparent');
    const raw = await gpu.readRenderTargetPixelsAsync(gpuTarget, 32, 32, 1, 1);
    results.push({ name, gl: Array.from(pixel), gpu: Array.from(new Float32Array(raw.buffer, raw.byteOffset, 4)),
      draws: world.stats.drawn - before });
    gpu.setRenderTarget(null);
    gl.setRenderTarget(null);
    target.dispose();
    gpuTarget.dispose();
  }
  return results;
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.route('**/order-test.html', (route) => route.fulfill({ contentType: 'text/html',
    body: '<link rel="icon" href="data:,"><script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/order-test.html`);
  const results = await page.evaluate(renderCases);
  console.table(results);
  assert.deepEqual(errors, []);
  for (const r of results) {
    assert.equal(r.draws, ['split', 'mirrored', 'sort-centre', 'sort-group'].includes(r.name) ? 2 : 1);
    if (r.glHooks) assert.equal(r.glHooks, 'mesh,material,after');
    assert.equal(r.gpuHooks, r.glHooks);
    assert.deepEqual(r.gpu, r.gl, r.name);
  }
  assert.deepEqual(results[0].gl, [0.5, 0, 0.25, 0.75]);
  assert.deepEqual(results[1].gl, [0.25, 0, 0.5, 0.75]);
  const byName = Object.fromEntries(results.map((r) => [r.name, r.gl]));
  assert.ok(byName['coverage-msaa'][0] > 0 && byName['coverage-msaa'][0] < byName['coverage-offscreen'][0]);
  assert.deepEqual(byName['sort-centre'], byName.split);
  assert.deepEqual(byName['sort-group'], byName.single);
} finally { await browser.close(); server.close(); }
