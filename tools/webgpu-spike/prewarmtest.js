// Reproduce the r185 async attachment race without depending on boot timing.
// The game can draw and dispose a 2x2 warm target while another compile is
// between objects. Both the HDR and the colour-only passes must keep their PSO.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  // Use the game's import map and vendored renderer without running its RAF.
  await page.route('**/src/main.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: '' }));
  await page.goto(`http://127.0.0.1:${port}/`);
  const { formats, rgba } = await page.evaluate(async () => {
    const T = await import('three/webgpu');
    const { installUnmigratedMaterialGuard } = await import('/src/webgpu/frame.js');
    const renderer = new T.WebGPURenderer({ reversedDepthBuffer: true });
    await renderer.init();
    installUnmigratedMaterialGuard(renderer);
    const device = renderer.backend.device;
    const descriptors = {};
    const create = device.createRenderPipelineAsync.bind(device);
    device.createRenderPipelineAsync = (d) => {
      descriptors[d.label] = [d.fragment.targets[0].format, d.depthStencil?.format ?? null];
      return create(d);
    };
    const target = new T.RenderTarget(4, 4, {
      type: T.HalfFloatType, depthTexture: new T.DepthTexture(4, 4, T.FloatType),
    });
    const colorOnly = new T.RenderTarget(4, 4, { depthBuffer: false });
    const transient = target.clone();
    transient.setSize(2, 2);
    const camera = new T.PerspectiveCamera();
    const geometry = new T.BoxGeometry();
    const compile = (name, attachment) => {
      const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ name }));
      mesh.frustumCulled = false;
      renderer.setRenderTarget(attachment);
      return renderer.compileAsync(mesh, camera);
    };
    renderer.setRenderTarget(target);
    renderer.setClearColor(0x00ff00, 1);
    renderer.clear();
    renderer.setClearColor(0xff0000, 1);
    const a = compile('hdr', target);
    const pixel = renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1);
    const b = compile('color', colorOnly);
    renderer.setRenderTarget(transient);
    renderer.render(new T.Scene(), camera);
    renderer.setRenderTarget(null);
    transient.dispose();
    target.dispose();
    colorOnly.dispose();
    const [data] = await Promise.all([pixel, a, b]);
    const rgba = Array.from(new Uint16Array(data.buffer, data.byteOffset, 4), T.DataUtils.fromHalfFloat);
    renderer.dispose();
    return { formats: descriptors, rgba };
  });
  const forMaterial = (name) => Object.entries(formats).find(([key]) => key.startsWith(`renderPipeline_${name}_`))?.[1];
  assert.deepEqual(errors, []);
  assert.deepEqual(rgba, [0, 1, 0, 1], 'prewarm changed live target contents');
  assert.deepEqual(forMaterial('hdr'), ['rgba16float', 'depth32float']);
  assert.deepEqual(forMaterial('color'), ['rgba8unorm', null]);
  console.log('Concurrent HDR and colour-only prewarms retained their attachments.', formats);
} finally {
  await browser?.close();
  server.close();
}
