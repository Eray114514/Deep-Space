import { rendererAdapterLabel } from './renderer-policy.js';

// three asks for the features it knows of. Plants are drawn from voxels with one more
// (src/webgpu/world/voxel-trees.js), and on a large screen from a buffer over the usual limit.
const VOXEL_FEATURE = 'atomic-vec2u-min-max';
async function withVoxelDevice(init, selected) {
  const { prototype } = globalThis.GPUAdapter ?? {}, ask = prototype?.requestDevice;
  if (!ask) return init();
  prototype.requestDevice = function requestDevice(descriptor = {}) {
    selected(this);
    const requiredFeatures = [...descriptor.requiredFeatures ?? []], requiredLimits = { ...descriptor.requiredLimits };
    if (this.features.has(VOXEL_FEATURE)) requiredFeatures.push(VOXEL_FEATURE);
    for (const name of ['maxBufferSize', 'maxStorageBufferBindingSize']) requiredLimits[name] ??= Math.min(this.limits[name], 2 ** 28);
    // (the sea and the land take 16 pictures each, and one more for who moves in the water: materials/ripples-wgsl.js)
    requiredLimits.maxSampledTexturesPerShaderStage ??= Math.min(this.limits.maxSampledTexturesPerShaderStage, 24);
    return ask.call(this, { ...descriptor, requiredFeatures, requiredLimits });
  };
  try { return await init(); } finally { prototype.requestDevice = ask; }
}

function unavailable(code, message, cause) {
  return Object.assign(new Error(message, { cause }), { code });
}

// Reversed depth takes the place of a logarithmic depth buffer, so no shader
// rewrites frag depth. Rejects with a code that graphics-notice.js explains:
// 'webgpu-missing' when the browser has no WebGPU at all, 'webgpu-failed' when
// it has, but no graphics card answered.
export async function createGameRenderer(policy, options = {}) {
  if (!policy.webgpuAvailable) throw unavailable('webgpu-missing', 'navigator.gpu is not there');
  let renderer = null;
  try {
    const { WebGPURenderer, PMREMGenerator } = await import('three/webgpu');
    renderer = new WebGPURenderer({
      canvas: options.canvas,
      antialias: false,
      alpha: false,
      powerPreference: options.powerPreference || 'high-performance',
      reversedDepthBuffer: true,
    });
    // A graphics process that hangs never answers at all.
    let timer, selectedAdapter;
    await Promise.race([withVoxelDevice(() => renderer.init(), adapter => { selectedAdapter = adapter; }), new Promise((_, fail) => {
      timer = setTimeout(() => fail(new Error('the graphics card did not answer for a minute')), 60000);
    })]).finally(() => clearTimeout(timer));
    // three turns to WebGL by itself when there is no adapter.
    if (!renderer.backend?.isWebGPUBackend) throw new Error('no WebGPU adapter');
    const { device } = renderer.backend;
    const adapter = renderer.backend.adapter ?? selectedAdapter;
    // Drawn by the processor the game stands still; tests may ask for it by name.
    if ((adapter?.info?.isFallbackAdapter || adapter?.isFallbackAdapter) && policy.requested !== 'webgpu') {
      throw new Error('only a software adapter');
    }
    const { leaseShaders, takeTurns } = await import('./webgpu/shader-lease.js');
    leaseShaders(device);
    // (left by main.js when the last device was lost for want of memory)
    try { if (sessionStorage.getItem('deep-space-one-by-one')) takeTurns(1); } catch { /* storage is shut */ }
    // WebGPU-only modules register their ports (src/webgpu/registry.js).
    await import('./webgpu/world/index.js');
    // Node-based PMREM for this renderer (shared-pmrem.js).
    renderer.PMREMGeneratorClass = PMREMGenerator;
    // The few WebGLRenderer.capabilities queries gameplay code makes.
    renderer.capabilities ??= {
      isWebGL2: false,
      precision: 'highp',
      logarithmicDepthBuffer: false,
      reversedDepthBuffer: true,
      maxSamples: 4,
      maxTextureSize: device.limits.maxTextureDimension2D,
      getMaxAnisotropy: () => renderer.getMaxAnisotropy(),
    };
    return {
      renderer,
      backend: 'webgpu',
      adapterInfo: adapter?.info || null,
      gpuName: rendererAdapterLabel(renderer, adapter?.info, options.powerPreference),
      reason: policy.reason,
    };
  } catch (error) {
    try { renderer?.dispose(); } catch { /* already torn down */ }
    throw unavailable('webgpu-failed', error?.message || String(error), error);
  }
}

/** Calls `onLost` when the device is taken away, but not when the page lets go of it. */
export function installDeviceRecovery(renderer, onLost) {
  const report = renderer.onDeviceLost;
  renderer.onDeviceLost = function deviceLost(info) {
    report.call(this, info);
    if (info?.reason !== 'destroyed') onLost(info?.message || info?.reason || 'unknown');
  };
}
