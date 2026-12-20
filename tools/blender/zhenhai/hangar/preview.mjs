// Review stills of the D04 hangar as the game material draws it.
//
//   node tools/blender/zhenhai/hangar/preview.mjs                 all views, WebGL 2
//   node tools/blender/zhenhai/hangar/preview.mjs pad,store       named views
//   node tools/blender/zhenhai/hangar/preview.mjs --webgpu pad    WGSL world renderer against WebGL, same camera
//
// Stills land in test-results/zhenhai/hangar/ as web-<view>.jpg; the WebGPU
// run writes webgpu-<view>.png and prints the largest difference in linear
// radiance between the two backends.
import { mkdir, writeFile } from 'node:fs/promises';
import { startServer } from '../../../server.js';
import { launchWebGPUHardwareBrowser } from '../../../browser.js';

const args = process.argv.slice(2);
const webgpu = args.includes('--webgpu');
const extra = args.filter(arg => arg.startsWith('--') && arg.includes('=')).map(arg => arg.slice(2));
const names = args.filter(arg => !arg.startsWith('--')).flatMap(arg => arg.split(',')).filter(Boolean);
const out = 'test-results/zhenhai/hangar';
const PAGE = '/tools/blender/zhenhai/hangar/preview.html';

async function parity(width, height) {
  const { THREE: T, hall, scene, camera, state, backdrop } = window.preview;
  const G = await import('three/webgpu');
  const { WgslWorldRenderer } = await import('/src/webgpu/world/wgsl-mesh.js');
  backdrop.visible = false;
  hall.update(state);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const gl = window.preview.renderer;
  const target = new T.WebGLRenderTarget(width, height, { type: T.FloatType });
  gl.setRenderTarget(target);
  gl.setClearColor(0x000000, 1);
  gl.clear();
  gl.render(scene, camera);
  const a = new Float32Array(width * height * 4);
  gl.readRenderTargetPixels(target, 0, 0, width, height, a);
  gl.setRenderTarget(null);

  const gpu = new G.WebGPURenderer({ antialias: false, reversedDepthBuffer: true });
  await gpu.init();
  const dst = new G.RenderTarget(width, height, {
    type: G.FloatType, depthTexture: new G.DepthTexture(width, height, G.FloatType),
  });
  const world = new WgslWorldRenderer(gpu);
  const gpuCamera = camera.clone();
  gpuCamera.updateMatrixWorld(true);
  let b;
  // textures and pipelines settle over a few submissions
  for (let i = 0; i < 4; i++) {
    gpu.setRenderTarget(dst);
    gpu.clear();
    world.beginFrame(scene, gpuCamera);
    world.draw(scene, gpuCamera, dst, 'opaque');
    world.draw(scene, gpuCamera, dst, 'transparent');
    const raw = await gpu.readRenderTargetPixelsAsync(dst, 0, 0, width, height);
    b = new Float32Array(raw.buffer, raw.byteOffset, width * height * 4);
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  // WebGL reads rows bottom up, WebGPU top down
  let worst = 0, sum = 0, lit = 0;
  const aces = (x) => {
    x *= 1.1 / 0.6;
    return Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
  };
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, j = ((height - 1 - y) * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const d = Math.abs(a[j + c] - b[i + c]);
        if (Number.isFinite(d)) { worst = Math.max(worst, d); sum += d; }
        image.data[i + c] = 255 * Math.pow(aces(b[i + c]), 1 / 2.2);
      }
      if (b[i] + b[i + 1] + b[i + 2] > 0.001) lit++;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return { worst, mean: sum / (width * height * 3), lit: lit / (width * height), png: canvas.toDataURL().split(',')[1] };
}

await mkdir(out, { recursive: true });
const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser({ headless: true });
if (!browser) throw new Error('preview needs an installed Chrome or Edge');
let failed = false;
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') console.log('[page]', message.type(), message.text().slice(0, 600));
  });
  page.on('pageerror', (error) => { failed = true; console.log('[page] exception', String(error).slice(0, 800)); });
  const open = async (view) => {
    await page.goto(`http://127.0.0.1:${port}${PAGE}?view=${view}&t=2.2${extra.length ? '&' + extra.join('&') : ''}`);
    await page.waitForFunction(() => window.ready === true, null, { timeout: 120000 });
    await page.waitForTimeout(1500);
  };
  await open(names[0] || 'pad');
  const views = names.length ? names : await page.evaluate(() => Object.keys(window.preview.VIEWS));
  for (const view of views) {
    if (view !== (names[0] || 'pad') || webgpu) await open(view);
    if (webgpu) {
      const { png, ...stats } = await page.evaluate(`(${parity.toString()})(800, 450)`);
      await writeFile(`${out}/webgpu-${view}.png`, Buffer.from(png, 'base64'));
      console.log('webgpu', view, JSON.stringify(stats));
    } else {
      await page.screenshot({ path: `${out}/web-${view}.jpg`, type: 'jpeg', quality: 90 });
      console.log('web', view);
    }
  }
} finally {
  await browser.close();
  server.close();
}
if (failed) process.exit(1);
