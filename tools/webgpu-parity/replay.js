// Browser-side WebGPU parity replay engine.
// Loads captured manifests + binary textures, rebuilds Three textures & uniforms,
// executes the target WGSL pass via WgslPass on THREE.WebGPURenderer, reads back
// float32 outputs, computes per-channel stats, and streams GPU float outputs to
// the Node runner for PNG heatmap generation.
import * as THREE from 'three/webgpu';
import {
  flipRows,
  deserializeUniformValue,
  computeChannelStats,
} from './parity-common.js';
import { GradePassWebGPU } from '../../src/webgpu/post/grade/grade-pass.js';
import { AtmospherePassWebGPU } from '../../src/webgpu/post/atmosphere/atmosphere-pass.js';
import { createMultipleScatteringLutWebGPU } from '../../src/webgpu/post/atmosphere/atmosphere-multiple-scattering.js';
import { LiteCloudPassWebGPU } from '../../src/webgpu/post/cloud/lite-cloud-pass.js';
import { liteCloudDetailNoiseTexture, liteCloudCellTexture } from '../../src/cloud/lite-cloud-noise.js';
import { BlackHolePassWebGPU } from '../../src/webgpu/post/black-hole/black-hole-pass.js';
import { PortalCompositePassWebGPU } from '../../src/webgpu/post/portal/portal-composite-pass.js';
import { TransitPassWebGPU } from '../../src/webgpu/post/transit/transit-pass.js';
import { GTAOPassWebGPU } from '../../src/webgpu/post/gtao/gtao-pass.js';

let renderer = null;
let device = null;
const gpuErrors = [];

async function ensureRenderer() {
  if (renderer) return { renderer, device };
  renderer = new THREE.WebGPURenderer({ antialias: false });
  renderer.setSize(64, 64);
  renderer.setPixelRatio(1);
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  device = renderer.backend.device;
  device.addEventListener('uncapturederror', (e) => gpuErrors.push(e.error.message));
  return { renderer, device };
}

async function fetchTypedArray(url, dataType) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Fetch failed (${res.status}): ${url}`);
  const buf = await res.arrayBuffer();
  const Ctor = globalThis[dataType] || Float32Array;
  return new Ctor(buf);
}

function reconstructTexture(meta, rawData) {
  const { width, height, depth = 1, channels = 4 } = meta;
  const data = meta.flipYOnReplay && !meta.is3D
    ? flipRows(rawData, width, height, channels)
    : rawData;

  let format = THREE.RGBAFormat;
  if (channels === 1) format = THREE.RedFormat;
  else if (channels === 2) format = THREE.RGFormat;

  let type = THREE.FloatType;
  if (meta.dataType === 'Uint8Array' || meta.dataType === 'Uint8ClampedArray') type = THREE.UnsignedByteType;
  else if (meta.dataType === 'Uint16Array') type = THREE.HalfFloatType;

  const tex = meta.is3D
    ? new THREE.Data3DTexture(meta.mipLevels ? data.subarray(0, width * height * depth * channels) : data, width, height, depth)
    : new THREE.DataTexture(data, width, height, format, type);
  tex.format = format;
  tex.type = type;
  tex.minFilter = meta.minFilter ?? THREE.LinearFilter;
  tex.magFilter = meta.magFilter ?? THREE.LinearFilter;
  tex.wrapS = meta.wrapS ?? THREE.ClampToEdgeWrapping;
  tex.wrapT = meta.wrapT ?? THREE.ClampToEdgeWrapping;
  if (meta.is3D) tex.wrapR = meta.wrapR ?? THREE.RepeatWrapping;
  if (meta.is3D && Array.isArray(meta.mipLevels) && meta.mipLevels.length > 0) {
    let off = 0;
    tex.mipmaps = meta.mipLevels.map((lvl) => {
      const len = lvl.width * lvl.height * lvl.depth * channels;
      const slice = data.subarray(off, off + len);
      off += len;
      return { data: slice, width: lvl.width, height: lvl.height, depth: lvl.depth };
    });
    tex.generateMipmaps = false;
  } else {
    tex.generateMipmaps = Boolean(meta.generateMipmaps);
  }
  tex.name = meta.name || meta.id || '';
  tex.needsUpdate = true;
  return tex;
}

async function readGpuTextureFloat(gpuTex, width, height, flipY = true) {
  const isHalf = gpuTex.format === 'rgba16float';
  const bpp = isHalf ? 8 : 16;
  const bytesPerRow = Math.ceil((width * bpp) / 256) * 256;
  const read = device.createBuffer({
    size: bytesPerRow * height,
    usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
  });
  const enc = device.createCommandEncoder({ label: 'parity.readback' });
  enc.copyTextureToBuffer({ texture: gpuTex }, { buffer: read, bytesPerRow }, [width, height]);
  device.queue.submit([enc.finish()]);
  await read.mapAsync(GPUMapMode.READ);
  const mapped = new Uint8Array(read.getMappedRange());
  const out = new Float32Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const dstY = flipY ? height - 1 - y : y;
    const dstOff = dstY * width * 4;
    if (isHalf) {
      const row = new Uint16Array(mapped.buffer, mapped.byteOffset + y * bytesPerRow, width * 4);
      for (let i = 0; i < width * 4; i++) out[dstOff + i] = THREE.DataUtils.fromHalfFloat(row[i]);
    } else {
      const row = new Float32Array(mapped.buffer, mapped.byteOffset + y * bytesPerRow, width * 4);
      out.set(row, dstOff);
    }
  }
  read.unmap();
  read.destroy();
  return out;
}

async function uploadBin(uploadBaseUrl, relPath, floatArr) {
  const bytes = new Uint8Array(floatArr.buffer, floatArr.byteOffset, floatArr.byteLength);
  const res = await fetch(uploadBaseUrl + '/upload?file=' + encodeURIComponent(relPath), {
    method: 'POST',
    body: bytes,
  });
  if (!res.ok) throw new Error('Replay upload failed: ' + res.status);
}

// Registry of pass replay executors. Each receives ({ renderer, device, manifest, textures, uniforms })
// and returns { [outputName]: { gpuFloat, width, height, channels } }.
const REPLAY_HANDLERS = {
  async grade({ renderer: r, manifest, textures, uniforms }) {
    const pass = new GradePassWebGPU(r);
    await pass.checkCompilation();
    for (const [k, v] of Object.entries(uniforms)) {
      if (pass.uniforms[k]) pass.uniforms[k].value = v;
    }
    const rt = new THREE.RenderTarget(manifest.width, manifest.height, {
      type: THREE.FloatType,
      depthBuffer: false,
    });
    pass.render(textures.tDiffuse, rt);
    const gpuFloat = await readGpuTextureFloat(
      r.backend.get(rt.texture).texture,
      manifest.width,
      manifest.height,
      manifest.outputs.color.flipYOnReplay !== false,
    );
    pass.dispose();
    rt.dispose();
    return {
      color: {
        gpuFloat,
        width: manifest.width,
        height: manifest.height,
        channelNames: ['r', 'g', 'b', 'a'],
      },
    };
  },

  async atmosphere({ renderer: r, manifest, textures, uniforms }) {
    const pass = new AtmospherePassWebGPU(r, null, { useLogDepth: true });
    await pass.checkCompilation();
    for (const [k, v] of Object.entries(uniforms)) {
      if (pass.uniforms[k]) pass.uniforms[k].value = v;
    }
    pass.uniforms.tBase.value = textures.tBase;
    pass.uniforms.tSceneDepth.value = textures.tSceneDepth;
    pass.uniforms.tOpticalDepth.value = textures.tOpticalDepth;
    pass.uniforms.tMultipleScattering.value = textures.tMultipleScattering;

    const rt = new THREE.RenderTarget(manifest.width, manifest.height, {
      type: THREE.FloatType,
      depthBuffer: false,
    });
    pass.pass.render(rt);
    const gpuFloat = await readGpuTextureFloat(
      r.backend.get(rt.texture).texture,
      manifest.width,
      manifest.height,
      manifest.outputs.color.flipYOnReplay !== false,
    );

    const results = {
      color: {
        gpuFloat,
        width: manifest.width,
        height: manifest.height,
        channelNames: ['r', 'g', 'b', 'a'],
      },
    };

    // Also verify WebGPU multiple-scattering LUT baking directly against WebGL's baked LUT.
    if (manifest.outputs.multipleScattering && textures.tOpticalDepth) {
      const msRT = createMultipleScatteringLutWebGPU(r, pass.uniforms, { type: THREE.HalfFloatType });
      const msFloat = await readGpuTextureFloat(
        r.backend.get(msRT.texture).texture,
        32,
        32,
        false,
      );
      msRT.dispose();
      results.multipleScattering = {
        gpuFloat: msFloat,
        width: 32,
        height: 32,
        channelNames: ['r', 'g', 'b', 'a'],
      };
    }

    pass.dispose();
    rt.dispose();
    return results;
  },

  async 'lite-cloud'({ renderer: r, manifest, textures }) {
    const atmoDummy = new AtmospherePassWebGPU(r, null, { useLogDepth: true });
    const pass = new LiteCloudPassWebGPU(r, null, atmoDummy, {
      steps: manifest.marchSteps || 96,
      useLogDepth: true,
    });
    // The isolated pass has no planet to bind these deterministic 3D fields.
    pass.marchUniforms.uDetailNoise.value = liteCloudDetailNoiseTexture();
    pass.marchUniforms.uCells.value = liteCloudCellTexture();
    pass.marchUniforms.uPrecipitation.value = textures.uCloudTex;
    await pass.checkCompilation();

    const applySerialized = (dstUniforms, serializedObj) => {
      for (const [k, s] of Object.entries(serializedObj || {})) {
        if (dstUniforms[k]) dstUniforms[k].value = deserializeUniformValue(s, THREE);
      }
    };

    const results = {};

    // 1. Shadow subpass
    if (manifest.subpasses.shadow) {
      const sp = manifest.subpasses.shadow;
      applySerialized(pass.shadowUniforms, sp.uniforms);
      pass.shadowUniforms.uNoise.value = textures.uNoise;
      pass.shadowUniforms.uCloudTex.value = textures.uCloudTex;
      pass.shadowUniforms.uSurfaceTex.value = textures.uSurfaceTex;
      const shRT = new THREE.RenderTarget(sp.width, sp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.shadowPass.render(shRT);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(shRT.texture).texture, sp.width, sp.height, false);
      shRT.dispose();
      results.shadow = { gpuFloat, width: sp.width, height: sp.height, channelNames: ['T', 'front', 'back', 'a'] };
    }

    // 2. March subpass (3-MRT: HalfFloat, Float, HalfFloat — exact production layout!)
    {
      const mp = manifest.subpasses.march;
      applySerialized(pass.marchUniforms, mp.uniforms);
      pass.marchUniforms.tSceneDepth.value = textures.tSceneDepth;
      pass.marchUniforms.tOpticalDepth.value = textures.tOpticalDepth;
      pass.marchUniforms.tMultipleScattering.value = textures.tMultipleScattering;
      pass.marchUniforms.uNoise.value = textures.uNoise;
      pass.marchUniforms.uCloudTex.value = textures.uCloudTex;
      pass.marchUniforms.uSurfaceTex.value = textures.uSurfaceTex;
      pass.marchUniforms.tShadow.value = textures.tShadow;
      pass.target.setSize(mp.width, mp.height);
      pass.marchPass.render(pass.target);
      const outColor = await readGpuTextureFloat(r.backend.get(pass.target.textures[0]).texture, mp.width, mp.height, true);
      const outAux = await readGpuTextureFloat(r.backend.get(pass.target.textures[1]).texture, mp.width, mp.height, true);
      const outShaft = await readGpuTextureFloat(r.backend.get(pass.target.textures[2]).texture, mp.width, mp.height, true);
      results.marchColor = { gpuFloat: outColor, width: mp.width, height: mp.height, channelNames: ['r', 'g', 'b', 'T'] };
      results.marchAux = { gpuFloat: outAux, width: mp.width, height: mp.height, channelNames: ['tFront', 'tBack', 'tRep', 'w'] };
      results.marchShaft = { gpuFloat: outShaft, width: mp.width, height: mp.height, channelNames: ['r', 'g', 'b', 'a'] };
    }

    // 3. Resolve subpass (single frame with captured tHistory)
    {
      const rp = manifest.subpasses.resolve;
      applySerialized(pass.resolveUniforms, rp.uniforms);
      pass.resolveUniforms.tCurrent.value = textures.tCurrent;
      pass.resolveUniforms.tCurrentAux.value = textures.tCurrentAux;
      pass.resolveUniforms.tHistory.value = textures.tHistory;
      pass.resolveUniforms.tSceneDepth.value = textures.tSceneDepth;
      const resRT = new THREE.RenderTarget(rp.width, rp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.resolvePass.render(resRT);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(resRT.texture).texture, rp.width, rp.height, true);
      resRT.dispose();
      results.resolve = { gpuFloat, width: rp.width, height: rp.height, channelNames: ['r', 'g', 'b', 'T'] };
    }

    // 4. Composite subpass
    {
      const cp = manifest.subpasses.composite;
      applySerialized(pass.compositeUniforms, cp.uniforms);
      pass.compositeUniforms.tBase.value = textures.tBase;
      pass.compositeUniforms.tSceneDepth.value = textures.tSceneDepth;
      pass.compositeUniforms.tCloud.value = textures.tCloud;
      pass.compositeUniforms.tCloudAux.value = textures.tCurrentAux;
      pass.compositeUniforms.tShaft.value = textures.tShaft;
      pass.compositeUniforms.tShadow.value = textures.tShadow;
      pass.compositeUniforms.uSurfaceTex.value = textures.uSurfaceTex;
      const compRT = new THREE.RenderTarget(cp.width, cp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.compositePass.render(compRT);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(compRT.texture).texture, cp.width, cp.height, true);
      compRT.dispose();
      results.composite = { gpuFloat, width: cp.width, height: cp.height, channelNames: ['r', 'g', 'b', 'a'] };
    }

    pass.dispose();
    atmoDummy.dispose();
    return results;
  },

  async 'black-hole'({ renderer: r, manifest, textures, uniforms }) {
    const pass = new BlackHolePassWebGPU(r, null, null, { useLogDepth: true });
    await pass.checkCompilation();
    for (const [k, v] of Object.entries(uniforms)) {
      if (pass.uniforms[k]) pass.uniforms[k].value = v;
    }
    pass.uniforms.tBase.value = textures.tBase;
    pass.uniforms.tSceneDepth.value = textures.tSceneDepth;

    const rt = new THREE.RenderTarget(manifest.width, manifest.height, {
      type: THREE.FloatType,
      depthBuffer: false,
    });
    pass.pass.render(rt);
    const gpuFloat = await readGpuTextureFloat(
      r.backend.get(rt.texture).texture,
      manifest.width,
      manifest.height,
      manifest.outputs.color.flipYOnReplay !== false,
    );
    pass.dispose();
    rt.dispose();
    return {
      color: {
        gpuFloat,
        width: manifest.width,
        height: manifest.height,
        channelNames: ['r', 'g', 'b', 'a'],
      },
    };
  },

  async 'portal-composite'({ renderer: r, manifest, textures, uniforms }) {
    const pass = new PortalCompositePassWebGPU(r, null, { useLogDepth: true });
    await pass.checkCompilation();
    for (const [k, v] of Object.entries(uniforms)) {
      if (pass.uniforms[k]) pass.uniforms[k].value = v;
    }
    pass.uniforms.tBase.value = textures.tBase;
    pass.uniforms.tSceneDepth.value = textures.tSceneDepth;
    pass.uniforms.tPortal.value = textures.tPortal;

    const rt = new THREE.RenderTarget(manifest.width, manifest.height, {
      type: THREE.FloatType,
      depthBuffer: false,
    });
    pass.pass.render(rt);
    const gpuFloat = await readGpuTextureFloat(
      r.backend.get(rt.texture).texture,
      manifest.width,
      manifest.height,
      manifest.outputs.color.flipYOnReplay !== false,
    );
    pass.dispose();
    rt.dispose();
    return {
      color: {
        gpuFloat,
        width: manifest.width,
        height: manifest.height,
        channelNames: ['r', 'g', 'b', 'a'],
      },
    };
  },

  async transit({ renderer: r, manifest, textures, uniforms }) {
    const pass = new TransitPassWebGPU(r);
    await pass.checkCompilation();
    pass.enabled = true;
    for (const [k, v] of Object.entries(uniforms)) {
      if (pass.uniforms[k]) pass.uniforms[k].value = v;
    }
    const rt = new THREE.RenderTarget(manifest.width, manifest.height, {
      type: THREE.FloatType,
      depthBuffer: false,
    });
    pass.render(textures.tDiffuse, rt);
    const gpuFloat = await readGpuTextureFloat(
      r.backend.get(rt.texture).texture,
      manifest.width,
      manifest.height,
      manifest.outputs.color.flipYOnReplay !== false,
    );
    pass.dispose();
    rt.dispose();
    return {
      color: {
        gpuFloat,
        width: manifest.width,
        height: manifest.height,
        channelNames: ['r', 'g', 'b', 'a'],
      },
    };
  },

  async gtao({ renderer: r, manifest, textures }) {
    const pass = new GTAOPassWebGPU(r, null, { useLogDepth: true });
    await pass.checkCompilation();

    const applySerialized = (targetUniforms, serializedMap) => {
      for (const [k, s] of Object.entries(serializedMap || {})) {
        if (targetUniforms[k]) targetUniforms[k].value = deserializeUniformValue(s, THREE);
      }
    };

    const results = {};

    // 1. Half-res horizon GTAO + contact shadows
    {
      const sp = manifest.subpasses.rawAo;
      applySerialized(pass.aoUniforms, sp.uniforms);
      pass.aoUniforms.tDepth.value = textures.tSceneDepth;
      const rt = new THREE.RenderTarget(sp.width, sp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.aoPass.render(rt);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(rt.texture).texture, sp.width, sp.height, true);
      rt.dispose();
      results.rawAo = { gpuFloat, width: sp.width, height: sp.height, channelNames: ['ao', 'contact', 'zNorm', 'a'] };
    }

    // 2. Horizontal bilateral blur
    {
      const sp = manifest.subpasses.blurH;
      applySerialized(pass.blurUniforms, sp.uniforms);
      pass.blurUniforms.tInput.value = textures.tRawAoHf;
      const rt = new THREE.RenderTarget(sp.width, sp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.blurPass.render(rt);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(rt.texture).texture, sp.width, sp.height, true);
      rt.dispose();
      results.blurH = { gpuFloat, width: sp.width, height: sp.height, channelNames: ['ao', 'contact', 'zNorm', 'a'] };
    }

    // 3. Vertical bilateral blur
    {
      const sp = manifest.subpasses.blurV;
      applySerialized(pass.blurUniforms, sp.uniforms);
      pass.blurUniforms.tInput.value = textures.tBlurHHf;
      const rt = new THREE.RenderTarget(sp.width, sp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.blurPass.render(rt);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(rt.texture).texture, sp.width, sp.height, true);
      rt.dispose();
      results.blurV = { gpuFloat, width: sp.width, height: sp.height, channelNames: ['ao', 'contact', 'zNorm', 'a'] };
    }

    // 4. Full-res Jimenez multi-bounce colored composite
    {
      const sp = manifest.subpasses.composite;
      applySerialized(pass.compositeUniforms, sp.uniforms);
      pass.compositeUniforms.uInvProjection.value.copy(pass.aoUniforms.uInvProjection.value);
      pass.compositeUniforms.tBase.value = textures.tBase;
      pass.compositeUniforms.tSceneDepth.value = textures.tSceneDepth;
      pass.compositeUniforms.tAo.value = textures.tAo;
      const rt = new THREE.RenderTarget(sp.width, sp.height, { type: THREE.FloatType, depthBuffer: false });
      pass.compositePass.render(rt);
      const gpuFloat = await readGpuTextureFloat(r.backend.get(rt.texture).texture, sp.width, sp.height, true);
      rt.dispose();
      results.composite = { gpuFloat, width: sp.width, height: sp.height, channelNames: ['r', 'g', 'b', 'a'] };
    }

    pass.dispose();
    return results;
  },
};

window.__PARITY_REPLAY__ = {
  registerHandler(name, fn) {
    REPLAY_HANDLERS[name] = fn;
  },

  async runCapture({ captureBaseUrl, relManifestPath, uploadBaseUrl, gpuOutPrefix }) {
    const { renderer: r, device: dev } = await ensureRenderer();
    gpuErrors.length = 0;

    const manifestRes = await fetch(`${captureBaseUrl}/${relManifestPath}`);
    if (!manifestRes.ok) throw new Error(`Manifest fetch failed: ${relManifestPath}`);
    const manifest = await manifestRes.json();

    const handler = REPLAY_HANDLERS[manifest.pass];
    if (!handler) throw new Error(`No replay handler registered for pass "${manifest.pass}"`);

    // Rebuild all captured textures
    const textures = {};
    for (const [key, meta] of Object.entries(manifest.textures || {})) {
      if (!meta) {
        textures[key] = null;
        continue;
      }
      const raw = await fetchTypedArray(`${captureBaseUrl}/${meta.file}`, meta.dataType || 'Float32Array');
      textures[key] = reconstructTexture(meta, raw);
    }

    // Rebuild all scalar/vector/matrix/array uniforms
    const uniforms = {};
    for (const [key, serialized] of Object.entries(manifest.uniforms || {})) {
      uniforms[key] = deserializeUniformValue(serialized, THREE);
    }

    // Run WebGPU pass
    const outputs = await handler({
      renderer: r,
      device: dev,
      manifest,
      textures,
      uniforms,
      THREE,
      readGpuTextureFloat,
      flipRows,
    });

    await dev.queue.onSubmittedWorkDone();

    // Compare each output against WebGL reference
    const reportOutputs = {};
    for (const [outName, outInfo] of Object.entries(outputs)) {
      const refMeta = manifest.outputs[outName];
      const refFloat = await fetchTypedArray(`${captureBaseUrl}/${refMeta.file}`, refMeta.dataType || 'Float32Array');
      const stats = computeChannelStats(
        refFloat,
        outInfo.gpuFloat,
        outInfo.width,
        outInfo.height,
        outInfo.channelNames || ['r', 'g', 'b', 'a'],
      );
      let gpuFile = null;
      if (uploadBaseUrl && gpuOutPrefix) {
        gpuFile = `${gpuOutPrefix}/gpu_${outName}.bin`;
        await uploadBin(uploadBaseUrl, gpuFile, outInfo.gpuFloat);
      }
      reportOutputs[outName] = {
        width: outInfo.width,
        height: outInfo.height,
        stats,
        gpuFile,
        refFile: refMeta.file,
      };
    }

    for (const tex of Object.values(textures)) {
      if (tex && typeof tex.dispose === 'function') tex.dispose();
    }

    return {
      pass: manifest.pass,
      scene: manifest.scene,
      adapter: r.backend.adapter?.info || {},
      gpuErrors: [...gpuErrors],
      outputs: reportOutputs,
    };
  },
};

window.__PARITY_REPLAY_READY__ = true;
