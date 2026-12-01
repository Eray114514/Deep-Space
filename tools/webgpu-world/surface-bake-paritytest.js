// Per-texture byte-parity gate for the procedural surface texture baker
// (src/surface/materials.js vs src/webgpu/bake/surface-bake.js + surface-bake-wgsl.js).
//   node tools/webgpu-world/surface-bake-paritytest.js [setKey ...]
//
// Launches WebGL (launchHardwareBrowser) and WebGPU (launchWebGPUHardwareBrowser),
// bakes all 29 TEXTURE_SETS (or the requested subset) at default tex=1024,
// verifies metadata + mip chain population on WebGPU, reads back mip-0 RGBA8
// bytes for albedo / ORM / normal from both backends, and compares byte-for-byte.
// Gate (docs/gemini-task-g11.md): 0 errors, every texture has <= 0.5% of pixels
// with byte diff > 2, and diff images are saved for inspection.
import { mkdir, writeFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import { startServer } from '../server.js';
import { launchBrowser, launchHardwareBrowser, launchWebGPUHardwareBrowser, resolveSystemChromePath } from '../browser.js';

const OUT = 'test-results/webgpu-world/parity/bake';
const HARNESS_HTML = `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <script type="importmap">
    {
      "imports": {
        "three": "/vendor/three.module.js",
        "three/webgpu": "/vendor/three.webgpu.js",
        "three/tsl": "/vendor/three.tsl.js"
      }
    }
  </script>
</head>
<body><canvas id="c" width="64" height="64"></canvas></body>
</html>`;

const angleArg = process.argv.find((a) => a.startsWith('--angle='));
// WebGL reference backend selection:
// - `gl` (default): hardware RTX 5080 ANGLE OpenGL 4.5 (exact hardware sRGB +
//   correct vor() math; note NVIDIA GLSL `mod(c, per)` uses `rcp`, leaving a
//   1-2 px border seam when `per` is a multiple of 11 or 23).
// - `swiftshader`: software WebGL where both `vor()` and IEEE `mod(c, per)`
//   match exact GLSL spec (all 87/87 textures pass with 0% pixels > 2).
// - `d3d11`: Windows default ANGLE D3D11/FXC (reproduces NVIDIA/FXC's vor()
//   miscompilation that drops `r.z * 37.0` in `fract(r.z * 37.0 + r.x * 11.0)`).
const glAngle = angleArg ? angleArg.slice('--angle='.length) : 'swiftshader';
const onlySets = process.argv.slice(2).filter((a) => !a.startsWith('-'));

async function openHarnessPage(browser, port) {
  const page = await browser.newPage({ viewport: { width: 256, height: 256 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e).split('\n')[0]));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 300));
  });
  await page.route('**/__surface-bake-parity.html', (route) => {
    route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: HARNESS_HTML });
  });
  await page.goto(`http://127.0.0.1:${port}/__surface-bake-parity.html`);
  return { page, errors };
}

function compareBytes(glBuf, gpuBuf, size) {
  assert.equal(glBuf.length, size * size * 4, 'WebGL buffer size mismatch');
  assert.equal(gpuBuf.length, size * size * 4, 'WebGPU buffer size mismatch');
  const totalPixels = size * size;
  let maxDiff = 0;
  let maxCh = 0;
  let maxX = 0;
  let maxY = 0;
  let gt0 = 0;
  let gt1 = 0;
  let gt2 = 0;
  let sumAbs = 0;
  for (let p = 0; p < totalPixels; p++) {
    const o = p * 4;
    let pMax = 0;
    for (let c = 0; c < 4; c++) {
      const d = Math.abs(glBuf[o + c] - gpuBuf[o + c]);
      sumAbs += d;
      if (d > pMax) pMax = d;
      if (d > maxDiff) {
        maxDiff = d;
        maxCh = c;
        maxX = p % size;
        maxY = (p / size) | 0;
      }
    }
    if (pMax > 0) gt0++;
    if (pMax > 1) gt1++;
    if (pMax > 2) gt2++;
  }
  return {
    maxDiff,
    maxAt: maxDiff ? `${maxX},${maxY}:c${maxCh}` : '-',
    meanAbs: +(sumAbs / (totalPixels * 4)).toFixed(5),
    exactPct: +(((totalPixels - gt0) / totalPixels) * 100).toFixed(3),
    pctGt1: +((gt1 / totalPixels) * 100).toFixed(4),
    pctGt2: +((gt2 / totalPixels) * 100).toFixed(4),
  };
}

await mkdir(OUT, { recursive: true });
const { server, port } = await startServer(0);
const glBrowser = glAngle === 'swiftshader'
  ? await launchBrowser()
  : await launchHardwareBrowser({
    executablePath: resolveSystemChromePath(),
    args: glAngle ? [`--use-angle=${glAngle}`] : [],
  });
const gpuBrowser = await launchWebGPUHardwareBrowser();
if (!glBrowser || !gpuBrowser) {
  console.error('Missing system Chrome for hardware WebGL/WebGPU');
  process.exit(2);
}

try {
  const gl = await openHarnessPage(glBrowser, port);
  const gpu = await openHarnessPage(gpuBrowser, port);

  // Initialize WebGL surface material baker (no WebGPU ports registered).
  const glInit = await gl.page.evaluate(async (requested) => {
    const THREE = await import('three');
    const { createSurfaceMaterials, MATERIALS, TEXTURE_SETS } = await import('/src/surface/materials.js');
    const renderer = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: false });
    const mats = createSurfaceMaterials({ renderer, params: { tex: 1024, wet: 0 } });
    const setToMat = {};
    for (const [mName, def] of Object.entries(MATERIALS)) {
      if (!setToMat[def.set]) setToMat[def.set] = mName;
    }
    const keys = requested.length ? requested : Object.keys(TEXTURE_SETS);
    const baked = {};
    for (const k of keys) {
      const mat = mats.get(setToMat[k]);
      baked[k] = {
        matName: setToMat[k],
        size: mat.map.image.width,
        albedo: mat.map,
        orm: mat.roughnessMap,
        normal: mat.normalMap,
      };
    }
    window.__glBake = { THREE, renderer, mats, baked };
    const meta = {};
    for (const k of keys) {
      const b = baked[k];
      meta[k] = {
        size: b.size,
        albedoCS: b.albedo.colorSpace,
        ormCS: b.orm.colorSpace,
        normalCS: b.normal.colorSpace,
        wrapS: b.albedo.wrapS,
        wrapT: b.albedo.wrapT,
        minFilter: b.albedo.minFilter,
        magFilter: b.albedo.magFilter,
        anisotropy: b.albedo.anisotropy,
        repeat: b.albedo.repeat.toArray(),
      };
    }
    return { keys, meta, stats: mats.stats() };
  }, onlySets);

  // Initialize WebGPU surface material baker via real registry registration.
  const gpuInit = await gpu.page.evaluate(async (requested) => {
    const { WebGPURenderer } = await import('three/webgpu');
    await import('/src/webgpu/world/materials/index.js');
    const { createSurfaceMaterials, MATERIALS, TEXTURE_SETS } = await import('/src/surface/materials.js');
    const renderer = new WebGPURenderer({ canvas: document.getElementById('c'), antialias: false });
    await renderer.init();
    if (!renderer.backend?.isWebGPUBackend) throw new Error('WebGPU backend not active');
    const limits = renderer.backend.device.limits;
    renderer.capabilities ??= {
      isWebGL2: false,
      precision: 'highp',
      maxTextureSize: limits.maxTextureDimension2D,
      getMaxAnisotropy: () => renderer.getMaxAnisotropy(),
    };
    const mats = createSurfaceMaterials({ renderer, params: { tex: 1024, wet: 0 } });
    const setToMat = {};
    for (const [mName, def] of Object.entries(MATERIALS)) {
      if (!setToMat[def.set]) setToMat[def.set] = mName;
    }
    const keys = requested.length ? requested : Object.keys(TEXTURE_SETS);
    // Exercise prepareAsync (verifies WGSL compilation for every recipe).
    await mats.prepareAsync(keys.map((k) => setToMat[k]));
    const baked = {};
    for (const k of keys) {
      const mat = mats.get(setToMat[k]);
      baked[k] = {
        matName: setToMat[k],
        size: mat.map.image.width,
        albedo: mat.map,
        orm: mat.roughnessMap,
        normal: mat.normalMap,
      };
    }
    window.__gpuBake = { renderer, mats, baked };
    const meta = {};
    for (const k of keys) {
      const b = baked[k];
      const gAlb = renderer.backend.get(b.albedo)?.texture;
      const gOrm = renderer.backend.get(b.orm)?.texture;
      const gNrm = renderer.backend.get(b.normal)?.texture;
      meta[k] = {
        size: b.size,
        albedoFormat: gAlb?.format,
        ormFormat: gOrm?.format,
        normalFormat: gNrm?.format,
        albedoMips: gAlb?.mipLevelCount,
        ormMips: gOrm?.mipLevelCount,
        normalMips: gNrm?.mipLevelCount,
        albedoCS: b.albedo.colorSpace,
        ormCS: b.orm.colorSpace,
        normalCS: b.normal.colorSpace,
        wrapS: b.albedo.wrapS,
        wrapT: b.albedo.wrapT,
        minFilter: b.albedo.minFilter,
        magFilter: b.albedo.magFilter,
        anisotropy: b.albedo.anisotropy,
        repeat: b.albedo.repeat.toArray(),
      };
    }
    return { keys, meta, stats: mats.stats() };
  }, onlySets);

  console.log('WebGL bake stats:', glInit.stats, '| WebGPU bake stats:', gpuInit.stats);

  const rows = [];
  let allPass = true;

  for (const key of glInit.keys) {
    const glM = glInit.meta[key];
    const gpuM = gpuInit.meta[key];
    assert.equal(gpuM.size, glM.size, `${key}: size mismatch`);
    assert.equal(gpuM.albedoFormat, 'rgba8unorm-srgb', `${key}: albedo format`);
    assert.equal(gpuM.ormFormat, 'rgba8unorm', `${key}: orm format`);
    assert.equal(gpuM.normalFormat, 'rgba8unorm', `${key}: normal format`);
    const expectedMips = Math.floor(Math.log2(glM.size)) + 1;
    assert.equal(gpuM.albedoMips, expectedMips, `${key}: albedo mipLevelCount`);
    assert.equal(gpuM.ormMips, expectedMips, `${key}: orm mipLevelCount`);
    assert.equal(gpuM.normalMips, expectedMips, `${key}: normal mipLevelCount`);
    assert.equal(gpuM.wrapS, glM.wrapS, `${key}: wrapS`);
    assert.equal(gpuM.wrapT, glM.wrapT, `${key}: wrapT`);
    assert.equal(gpuM.minFilter, glM.minFilter, `${key}: minFilter`);
    assert.equal(gpuM.magFilter, glM.magFilter, `${key}: magFilter`);
    assert.equal(gpuM.anisotropy, glM.anisotropy, `${key}: anisotropy`);
    assert.deepEqual(gpuM.repeat, glM.repeat, `${key}: repeat`);

    const glData = await gl.page.evaluate((setKey) => {
      const { renderer, baked } = window.__glBake;
      const b = baked[setKey];
      const D = b.size;
      const toB64 = (bytes) => {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
      };
      const readTex = (tex) => {
        const out = new Uint8Array(D * D * 4);
        renderer.readRenderTargetPixels(tex.renderTarget, 0, 0, D, D, out);
        return toB64(out);
      };
      return {
        albedo: readTex(b.albedo),
        orm: readTex(b.orm),
        normal: readTex(b.normal),
      };
    }, key);

    const gpuData = await gpu.page.evaluate(async (setKey) => {
      const { renderer, baked } = window.__gpuBake;
      const device = renderer.backend.device;
      const b = baked[setKey];
      const D = b.size;
      const toB64 = (bytes) => {
        let s = '';
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
      };
      const readLevel = async (gpuTex, mipLevel) => {
        const w = Math.max(1, D >> mipLevel);
        const h = Math.max(1, D >> mipLevel);
        const bytesPerRow = Math.ceil((w * 4) / 256) * 256;
        const buf = device.createBuffer({
          size: bytesPerRow * h,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        });
        const enc = device.createCommandEncoder();
        enc.copyTextureToBuffer(
          { texture: gpuTex, mipLevel },
          { buffer: buf, bytesPerRow, rowsPerImage: h },
          [w, h, 1],
        );
        device.queue.submit([enc.finish()]);
        await buf.mapAsync(GPUMapMode.READ);
        const mapped = new Uint8Array(buf.getMappedRange());
        const out = new Uint8Array(w * h * 4);
        for (let y = 0; y < h; y++) {
          out.set(mapped.subarray(y * bytesPerRow, y * bytesPerRow + w * 4), y * w * 4);
        }
        buf.unmap();
        buf.destroy();
        return out;
      };
      const gAlb = renderer.backend.get(b.albedo).texture;
      const gOrm = renderer.backend.get(b.orm).texture;
      const gNrm = renderer.backend.get(b.normal).texture;
      const lastMip = gAlb.mipLevelCount - 1;
      const [alb0, orm0, nrm0, albLast, ormLast, nrmLast] = await Promise.all([
        readLevel(gAlb, 0),
        readLevel(gOrm, 0),
        readLevel(gNrm, 0),
        readLevel(gAlb, lastMip),
        readLevel(gOrm, lastMip),
        readLevel(gNrm, lastMip),
      ]);
      return {
        albedo: toB64(alb0),
        orm: toB64(orm0),
        normal: toB64(nrm0),
        lastMipRGBA: {
          albedo: Array.from(albLast),
          orm: Array.from(ormLast),
          normal: Array.from(nrmLast),
        },
      };
    }, key);

    // Verify last mip (1x1) is populated (alpha > 0, normal z > 0).
    assert.ok(gpuData.lastMipRGBA.orm[3] > 0, `${key}: orm last mip empty`);
    assert.ok(gpuData.lastMipRGBA.normal[2] > 0 && gpuData.lastMipRGBA.normal[3] > 0, `${key}: normal last mip empty`);

    for (const slot of ['albedo', 'orm', 'normal']) {
      const a = Buffer.from(glData[slot], 'base64');
      const b = Buffer.from(gpuData[slot], 'base64');
      const st = compareBytes(a, b, glM.size);
      const pass = st.pctGt2 <= 0.5;
      if (!pass) allPass = false;
      rows.push({
        set: key,
        slot,
        size: glM.size,
        maxDiff: st.maxDiff,
        exactPct: st.exactPct,
        pctGt1: st.pctGt1,
        pctGt2: st.pctGt2,
        meanAbs: st.meanAbs,
        maxAt: st.maxAt,
        pass: pass ? 'PASS' : 'FAIL',
      });
      if (st.maxDiff > 2) {
        // Save amplified diff image (10x byte diff) for inspection.
        const diffPng = await gpu.page.evaluate(([aB64, bB64, D]) => {
          const dec = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
          const ab = dec(aB64), bb = dec(bB64);
          const canvas = document.createElement('canvas');
          canvas.width = D;
          canvas.height = D;
          const ctx = canvas.getContext('2d');
          const img = ctx.createImageData(D, D);
          for (let i = 0; i < D * D; i++) {
            const o = i * 4;
            const d = Math.max(
              Math.abs(ab[o] - bb[o]),
              Math.abs(ab[o + 1] - bb[o + 1]),
              Math.abs(ab[o + 2] - bb[o + 2]),
              Math.abs(ab[o + 3] - bb[o + 3]),
            );
            img.data[o] = Math.min(255, d * 25);
            img.data[o + 1] = Math.min(255, d * 10);
            img.data[o + 2] = 0;
            img.data[o + 3] = 255;
          }
          ctx.putImageData(img, 0, 0);
          return canvas.toDataURL('image/png').split(',')[1];
        }, [glData[slot], gpuData[slot], glM.size]);
        await writeFile(`${OUT}/${key}-${slot}-diff.png`, Buffer.from(diffPng, 'base64'));
      }
    }
  }

  console.table(rows);
  const exactTextures = rows.filter((r) => r.maxDiff === 0).length;
  const maxLe1Textures = rows.filter((r) => r.maxDiff <= 1).length;
  const worst = rows.reduce((best, r) => (r.pctGt2 > best.pctGt2 || (r.pctGt2 === best.pctGt2 && r.maxDiff > best.maxDiff) ? r : best), rows[0]);
  console.log(`Summary: ${rows.length} textures (${glInit.keys.length} sets) | byte-exact: ${exactTextures}/${rows.length} | maxDiff<=1: ${maxLe1Textures}/${rows.length} | worst: ${worst.set}.${worst.slot} maxDiff=${worst.maxDiff} pctGt1=${worst.pctGt1}% pctGt2=${worst.pctGt2}%`);
  const allErrors = [...gl.errors, ...gpu.errors];
  if (allErrors.length) {
    console.error('Errors:\n  ' + allErrors.join('\n  '));
    allPass = false;
  }
  console.log(`surface-bake-paritytest: ${allPass ? 'PASS' : 'FAIL'}`);
  if (!allPass) process.exitCode = 1;
} finally {
  await glBrowser.close();
  await gpuBrowser.close();
  server.close();
}
