// Compare the actual HDR composite with both forms of culling disabled.
// Replay identical depth, jitter and history so the comparison also covers
// holes in the canopy and the full-resolution edges of the shaft mask.
import assert from 'node:assert/strict';
import { launchWebGPUHardwareBrowser } from './browser.js';
import { startServer } from './server.js';

async function replay() {
  const { renderer, nodePipeline } = NMS._internals;
  const c = nodePipeline.post.cloud;
  const u = c.marchUniforms;
  const limit = u.uOcclusionDepth.value;
  const history = c.history[c.historyIndex];
  const { width, height } = u.tSceneDepth.value.image;
  const output = new NMS._THREE.RenderTarget(width, height, { type: NMS._THREE.HalfFloatType, depthBuffer: false });
  const gpu = renderer.backend.device;
  const read = (texture, size) => {
    const source = renderer.backend.get(texture).texture;
    const pitch = Math.ceil(source.width * size / 256) * 256;
    const buffer = gpu.createBuffer({ size: source.height * pitch, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const encoder = gpu.createCommandEncoder();
    encoder.copyTextureToBuffer({ texture: source }, { buffer, bytesPerRow: pitch }, [source.width, source.height]);
    gpu.queue.submit([encoder.finish()]);
    return buffer.mapAsync(GPUMapMode.READ).then(() => {
      const data = new Uint8Array(buffer.getMappedRange());
      const bytes = new Uint8Array(source.width * source.height * size);
      for (let y = 0; y < source.height; y++) {
        bytes.set(data.subarray(y * pitch, y * pitch + source.width * size), y * source.width * size);
      }
      buffer.destroy();
      return bytes.buffer;
    });
  };
  function draw(threshold) {
    u.uOcclusionDepth.value = threshold;
    c.marchPass.render(c.target);
    c.resolvePass.render(history);
    c.compositePass.render(output);
    return read(output.texture, 8);
  }
  const aux = read(c.target.textures[1], 16);
  const left = c.shadowUniforms.uClipLeft.value;
  const right = c.shadowUniforms.uClipRight.value;
  const l = left.clone(), r = right.clone();
  left.setScalar(0);
  right.setScalar(0);
  c.shadowPass.render(c.shadowTarget);
  const reference = draw(0);
  left.copy(l);
  right.copy(r);
  c.shadowPass.render(c.shadowTarget);
  const optimized = draw(limit);
  const [a, b, raw] = await Promise.all([reference, optimized, aux]);
  output.dispose();
  const cells = new Float32Array(raw);
  let hidden = 0;
  for (let i = 3; i < cells.length; i += 4) hidden += Number(cells[i] < 0);
  const first = new Uint16Array(a), second = new Uint16Array(b);
  let changed = 0, invalid = 0;
  for (let i = 0; i < first.length; i++) {
    changed += Number(first[i] !== second[i]);
    invalid += Number((second[i] & 0x7c00) === 0x7c00);
  }
  return { limit, hidden, total: cells.length / 4, changed, invalid, width, height,
    wedge: l.lengthSq() > 0 && r.lengthSq() > 0 };
}

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 961, height: 541 } });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (/GPUValidationError|Error while parsing WGSL|GPUPipelineError|Invalid BindGroup/i.test(m.text())) errors.push(m.text());
  });
  await page.goto(`http://127.0.0.1:${port}/?renderer=webgpu&quality=ultra&fsr=native&time=0&nohero=1&nolock=1`);
  await page.waitForFunction(() => window.NMS?.booted, null, { timeout: 240000 });
  await page.evaluate(() => {
    NMS.setAdaptiveQualityLocked(true);
    NMS.resetAdaptiveQuality();
    NMS.setTimeFrozen(true);
    NMS.setBuildBudget(36);
    NMS.landAt(0, [0.7340454700370445, -0.2613807969558525, 0.6267833173440545], [0, 0, -1]);
    NMS.setLocalSunAltitude(0, 55);
  });
  await page.waitForFunction(() => {
    const c = NMS._internals.nodePipeline.post.cloud;
    return c.historyValid && c.settleFrames === 0 && !NMS.stats().terrainPending && !NMS.stats().waterPending;
  }, null, { polling: 300, timeout: 240000 });
  assert.deepEqual(errors, []);
  const sample = await page.evaluate(replay);
  console.log(sample);
  assert.deepEqual(errors, []);
  assert.ok(sample.limit > 0 && sample.hidden > 0 && sample.hidden < sample.total);
  assert.ok(sample.wedge);
  assert.equal(sample.invalid, 0);
  assert.equal(sample.changed, 0);
} finally {
  await browser.close();
  server.close();
}
