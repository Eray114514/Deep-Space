import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

// Compare the combined HDR submission with the standalone passes on the
// same device. The bright centre feeds glare, the dimmer background bloom.
async function run() {
  const T = await import('three/webgpu');
  const { BloomPassWebGPU } = await import('/src/webgpu/post/bloom-pass.js');
  const { GlarePassWebGPU, GLARE_THRESHOLD } = await import('/src/webgpu/post/glare/glare-pass.js');
  const renderer = new T.WebGPURenderer();
  await renderer.init();
  const device = renderer.backend.device;
  device.pushErrorScope('validation');
  const width = 256, height = 128;
  const target = new T.RenderTarget(width, height, { type: T.HalfFloatType, depthBuffer: false });
  const glare = new GlarePassWebGPU(renderer);
  const bloom = new BloomPassWebGPU(renderer, { bloomHandoff: GLARE_THRESHOLD });
  glare.setSize(width, height);
  bloom.setSize(width, height);
  renderer.setRenderTarget(target);
  renderer.clear();
  renderer.setRenderTarget(null);
  const texture = renderer.backend.get(target.texture).texture;
  const data = new Uint16Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const bright = Math.abs(i % width - 128) < 8 && Math.abs(Math.floor(i / width) - 64) < 8;
    data.set(bright ? [0x5000, 0x4c00, 0x4800, 0x3c00] : [0x4000, 0x3c00, 0x3800, 0x3c00], i * 4);
  }
  const draw = async combined => {
    device.queue.writeTexture({ texture }, data, { bytesPerRow: width * 8 }, [width, height]);
    const queue = device.queue;
    let submits = 0, hdrPasses = 0;
    const begin = GPUCommandEncoder.prototype.beginRenderPass;
    GPUCommandEncoder.prototype.beginRenderPass = function (desc) {
      if (desc.label === 'bloom.add' || desc.label === 'glare.composite') hdrPasses++;
      return begin.call(this, desc);
    };
    const submit = queue.submit;
    queue.submit = function (buffers) { submits++; submit.call(this, buffers); };
    try {
      if (combined) glare.prepare(target, { bloom });
      else {
        glare.prepare(target, { meter: false });
        bloom.render(target);
        glare.apply(target);
      }
    } finally {
      queue.submit = submit;
      GPUCommandEncoder.prototype.beginRenderPass = begin;
    }
    const pixels = await renderer.readRenderTargetPixelsAsync(target, 0, 0, width, height);
    return { submits, hdrPasses, pixels: new Uint16Array(pixels.buffer, pixels.byteOffset, data.length).slice() };
  };
  await draw(false); // Warm the render targets before counting submissions.
  const before = await draw(false), after = await draw(true);
  bloom.enabled = false;
  const solo = await draw(false), disabled = await draw(true);
  await device.queue.onSubmittedWorkDone();
  const error = await device.popErrorScope();
  if (error) throw Error(error.message);
  const result = {
    before: before.submits, after: after.submits, meter: glare.meterFrames,
    passes: [before.hdrPasses, after.hdrPasses, disabled.hdrPasses],
    glareOnly: solo.pixels.every((x, i) => x === disabled.pixels[i]),
    changed: before.pixels.some((x, i) => x !== data[i]),
    identical: before.pixels.every((x, i) => x === after.pixels[i]),
  };
  glare.dispose();
  bloom.dispose();
  target.dispose();
  renderer.dispose();
  return result;
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/post.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/post.html`);
  const result = await page.evaluate(run);
  assert.deepEqual(result, { before: 3, after: 1, meter: 2, passes: [2, 1, 1],
    glareOnly: true, changed: true, identical: true });
  console.log('PASS: identical HDR output and exposure readback with and without bloom', result);
} finally {
  await browser.close();
  server.close();
}
