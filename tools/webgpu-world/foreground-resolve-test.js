// Resolve a native and a WGSL foreground layer over transparent HDR. The
// post-chain handoff and an in-place capture must produce the same half floats.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

async function render() {
  const T = await import('three/webgpu');
  const { WorldForegroundPass } = await import('/src/webgpu/world/foreground.js');
  const { installUnmigratedMaterialGuard } = await import('/src/webgpu/frame.js');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  const { portStandardMaterial } = await import('/src/webgpu/world/standard-wgsl.js');
  const renderer = new T.WebGPURenderer({ reversedDepthBuffer: true });
  await renderer.init();
  installUnmigratedMaterialGuard(renderer);
  const scene = new T.Scene();
  const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
  camera.position.z = 3;
  camera.updateMatrixWorld();
  const plane = new T.PlaneGeometry(0.9, 0.8);
  const native = new T.Mesh(plane, new T.MeshBasicMaterial({ color: 0x3081ac }));
  native.layers.set(3);
  native.position.x = -0.3;
  native.rotation.z = 0.18;
  const port = new T.Mesh(plane, portStandardMaterial(new T.MeshStandardMaterial({ emissive: 0xe9a530 })));
  port.layers.set(6);
  port.position.x = 0.32;
  port.rotation.z = -0.28;
  scene.add(native, port);
  scene.updateMatrixWorld();
  const target = new T.RenderTarget(64, 64, { type: T.HalfFloatType,
    depthTexture: new T.DepthTexture(64, 64, T.FloatType) });
  const world = new WgslWorldRenderer(renderer);
  const foreground = new WorldForegroundPass([3, 6], { msaaSamples: 4 });
  foreground.enabled = true;
  const copy = renderer.copyTextureToTexture.bind(renderer);
  let copies = 0;
  renderer.copyTextureToTexture = (source, ...args) => {
    if (source === foreground.msaaTarget?.texture) copies++;
    return copy(source, ...args);
  };
  const read = async rt => {
    const data = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, 64, 64);
    return new Uint16Array(data.buffer, data.byteOffset, 64 * 64 * 4).slice();
  };
  async function draw(reuseColor) {
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x102030, 0);
    renderer.clear();
    world.beginFrame(scene, camera);
    return foreground.draw(renderer, scene, camera, world, target, target, reuseColor);
  }
  const inPlace = await read(await draw(false));
  const inPlaceCopies = copies;
  const resolved = await draw(true);
  const forwarded = await read(resolved);
  const original = await read(target);
  let covered = 0, edges = 0, mismatches = 0, originalCovered = 0;
  for (let i = 0; i < inPlace.length; i++) {
    if (inPlace[i] !== forwarded[i]) mismatches++;
    if (i % 4 === 3) {
      const alpha = T.DataUtils.fromHalfFloat(forwarded[i]);
      if (alpha > 0) covered++;
      if (alpha > 0 && alpha < 1) edges++;
      if (original[i]) originalCovered++;
    }
  }
  // A nested camera or failed draw must leave the outer mask intact
  // until its own return. Reuse the same scopes on the next pass.
  const slots = [port.material, native.material];
  const mixed = new T.Mesh(plane, slots);
  const nested = new T.Scene(), child = new T.Mesh(plane, port.material);
  nested.add(child);
  scene.add(mixed);
  const stop = new Error('test early return');
  const stub = {
    getRenderTarget: () => null,
    compileAsync() {},
    render(view) {
      if (view === nested) {
        if (child.visible || port.visible) throw Error('Nested native object drawn twice');
        return;
      }
      this.render(nested, camera);
      if (port.visible || !child.visible || mixed.material[0] || mixed.material[1] !== native.material) {
        throw Error('Outer material mask leaked across views');
      }
      throw stop;
    },
  };
  installUnmigratedMaterialGuard(stub);
  for (let i = 0; i < 2; i++) {
    try { stub.render(scene, camera); }
    catch (e) { if (e !== stop) throw e; }
    if (mixed.material !== slots || !port.visible || !child.visible) throw Error('Material restoration failed');
  }
  foreground.dispose();
  target.dispose();
  return { covered, edges, mismatches, originalCovered, inPlaceCopies, handoffCopies: copies - inPlaceCopies };
}

const { server, port } = await startServer(0);
const b = await launchWebGPUHardwareBrowser();
try {
  const p = await b.newPage();
  const errors = [];
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await p.route('**/resolve.html', r => r.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js","three/tsl":"/vendor/three.tsl.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>' }));
  await p.goto(`http://127.0.0.1:${port}/resolve.html`);
  const result = await p.evaluate(render);
  console.log(result);
  assert.deepEqual(errors, []);
  assert.ok(result.covered > 900 && result.edges > 25);
  assert.equal(result.mismatches, 0);
  assert.equal(result.originalCovered, 0);
  assert.equal(result.inPlaceCopies, 1);
  assert.equal(result.handoffCopies, 0);
} finally { await b.close(); server.close(); }
