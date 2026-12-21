// Verify both texture uploaders, including the 1x1 tail and nonzero offsets
// in the transferred RG8 chain. Compare the old hardware filter separately.
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchWebGPUHardwareBrowser } from '../browser.js';

const { server, port } = await startServer(0);
const browser = await launchWebGPUHardwareBrowser();
try {
  const page = await browser.newPage();
  await page.route('**/grain.html', route => route.fulfill({ contentType: 'text/html',
    body: '<script type="importmap">{"imports":{"three":"/vendor/three.module.js","three/webgpu":"/vendor/three.webgpu.js"}}</script>' }));
  await page.goto(`http://127.0.0.1:${port}/grain.html`);
  const results = await page.evaluate(async () => {
    const T = await import('three');
    const { WebGPURenderer } = await import('three/webgpu');
    const { buildRockMaterial, disposeRockMaterial } = await import('/src/rock-grain.js');
    const renderer = new WebGPURenderer();
    await renderer.init();
    const { device } = renderer.backend;
    const fallback = new T.WebGLRenderer();
    const gl = fallback.getContext();
    const fb = gl.createFramebuffer();
    const results = [];
    for (const bedded of [false, true]) {
      const material = buildRockMaterial({ mean: new T.Color() }, bedded);
      const map = material.roughnessMap;
      const original = map.clone();
      original.mipmaps = [];
      original.generateMipmaps = true;
      renderer.initTexture(map);
      renderer.initTexture(original);
      fallback.initTexture(map);
      const textures = [map, original].map(t => renderer.backend.get(t).texture);
      let native = 0, legacy = 0, maxDelta = 0;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      for (const [level, { width, height, data }] of map.mipmaps.entries()) {
        const row = Math.ceil(2 * width / 256) * 256, size = row * height;
        const read = device.createBuffer({ size: 2 * size, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
        const encoder = device.createCommandEncoder();
        textures.forEach((texture, i) => encoder.copyTextureToBuffer({ texture, mipLevel: level },
          { buffer: read, bytesPerRow: row, offset: i * size }, [width, height]));
        device.queue.submit([encoder.finish()]);
        await read.mapAsync(GPUMapMode.READ);
        const values = new Uint8Array(read.getMappedRange());
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D,
          fallback.properties.get(map).__webglTexture, level);
        const bytes = new Uint8Array(4 * width * height);
        gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
        if (gl.getError()) throw Error('WebGL mip read failed at ' + level);
        for (let i = 0; i < width * height; i++) {
          const j = Math.floor(i / width) * row + (i % width) * 2;
          for (let c = 0; c < 2; c++) {
            if (values[j+c] !== data[2*i+c]) native++;
            if (bytes[4*i+c] !== data[2*i+c]) legacy++;
            maxDelta = Math.max(maxDelta, Math.abs(values[j+c] - values[size+j+c]));
          }
        }
        read.destroy();
      }
      results.push({ bedded, levels: textures[0].mipLevelCount, native, legacy, maxDelta });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      original.dispose();
      disposeRockMaterial(material);
    }
    gl.deleteFramebuffer(fb);
    renderer.dispose();
    fallback.dispose();
    return results;
  });
  console.table(results);
  for (const row of results) {
    assert.equal(row.levels, 9);
    assert.equal(row.native + row.legacy, 0);
    assert.ok(row.maxDelta <= 2);
  }
} finally {
  await browser.close();
  server.close();
}
