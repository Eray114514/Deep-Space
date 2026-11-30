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
    ? new THREE.Data3DTexture(data, width, height, depth)
    : new THREE.DataTexture(data, width, height, format, type);
  tex.format = format;
  tex.type = type;
  tex.minFilter = meta.minFilter ?? THREE.LinearFilter;
  tex.magFilter = meta.magFilter ?? THREE.LinearFilter;
  tex.wrapS = meta.wrapS ?? THREE.ClampToEdgeWrapping;
  tex.wrapT = meta.wrapT ?? THREE.ClampToEdgeWrapping;
  if (meta.is3D) tex.wrapR = meta.wrapR ?? THREE.RepeatWrapping;
  tex.generateMipmaps = Boolean(meta.generateMipmaps);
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
