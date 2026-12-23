import * as THREE from 'three';
import { actualRendererBackend, rendererAdapterLabel } from './renderer-policy.js';
import { installProgramRetirement } from './program-retirement.js';
import { installRenderContextResources } from './render-context-resources.js';

// WebGPU is the default backend and WebGL 2 the fallback (renderer-policy.js).
// Keeping renderer creation in one place prevents gameplay code from
// accidentally touching backend state before it exists.
export function classifyWebGLCreationError(statusMessage = '', error = null) {
  const text = `${statusMessage || ''} ${error?.message || ''}`;
  if (/context loss.*blocked|was blocked|domain.*blocked/i.test(text)) {
    return 'webgl-domain-blocked';
  }
  if (/disabled|not supported|unsupported|blocklist|blacklist/i.test(text)) {
    return 'webgl-disabled';
  }
  return 'webgl-unavailable';
}

function tryCreateWebGLRenderer(options) {
  const ownsCanvas = !options.canvas && typeof document !== 'undefined';
  const canvas = options.canvas || (ownsCanvas ? document.createElement('canvas') : undefined);
  let statusMessage = '';
  const onCreationError = (event) => {
    if (event?.statusMessage) statusMessage = String(event.statusMessage);
  };
  canvas?.addEventListener?.('webglcontextcreationerror', onCreationError, false);
  try {
    const renderer = new THREE.WebGLRenderer(canvas ? { ...options, canvas } : options);
    return { renderer, statusMessage };
  } catch (error) {
    error.statusMessage = statusMessage;
    throw error;
  } finally {
    canvas?.removeEventListener?.('webglcontextcreationerror', onCreationError, false);
  }
}

// three asks for the features it knows of. Plants are drawn from voxels with one more
// (src/webgpu/world/voxel-trees.js), and on a large screen from a buffer over the usual limit.
const VOXEL_FEATURE = 'atomic-vec2u-min-max';
async function withVoxelDevice(init) {
  const { prototype } = globalThis.GPUAdapter ?? {}, ask = prototype?.requestDevice;
  if (!ask) return init();
  prototype.requestDevice = function requestDevice(descriptor = {}) {
    const requiredFeatures = [...descriptor.requiredFeatures ?? []], requiredLimits = { ...descriptor.requiredLimits };
    if (this.features.has(VOXEL_FEATURE)) requiredFeatures.push(VOXEL_FEATURE);
    for (const name of ['maxBufferSize', 'maxStorageBufferBindingSize']) requiredLimits[name] ??= Math.min(this.limits[name], 2 ** 28);
    return ask.call(this, { ...descriptor, requiredFeatures, requiredLimits });
  };
  try { return await init(); } finally { prototype.requestDevice = ask; }
}

// The WebGPU runtime (docs/engine-webgpu.md): reversed depth replaces the
// logarithmic depth buffer, so no shader rewrites frag depth. Returns null
// when three falls back to its own WebGL backend (no usable adapter) or the
// only adapter is a software one; the caller then creates WebGL 2.
async function createWebGPUGameRenderer(policy, options) {
  const { WebGPURenderer, PMREMGenerator } = await import('three/webgpu');
  const renderer = new WebGPURenderer({
    canvas: options.canvas,
    antialias: false,
    alpha: false,
    powerPreference: options.powerPreference || 'high-performance',
    reversedDepthBuffer: true,
  });
  try {
    await withVoxelDevice(() => renderer.init());
    // A software (fallback) adapter is slower than WebGL 2 on the same machine.
    const adapter = renderer.backend?.adapter;
    if (!renderer.backend?.isWebGPUBackend || adapter?.info?.isFallbackAdapter || adapter?.isFallbackAdapter) {
      renderer.dispose();
      return null;
    }
    const { leaseShaders } = await import('./webgpu/shader-lease.js');
    leaseShaders(renderer.backend.device);
    // WebGPU-only modules register their ports (src/webgpu/registry.js).
    await import('./webgpu/world/index.js');
  } catch (error) {
    // Release the half-initialised device before the WebGL 2 fallback.
    try { renderer.dispose(); } catch { /* already torn down */ }
    throw error;
  }
  // Node-based PMREM for this renderer (shared-pmrem.js); the WebGL one is GLSL.
  renderer.PMREMGeneratorClass = PMREMGenerator;
  // The few WebGLRenderer.capabilities queries gameplay code makes.
  const limits = renderer.backend.device.limits;
  renderer.capabilities ??= {
    isWebGL2: false,
    precision: 'highp',
    logarithmicDepthBuffer: false,
    reversedDepthBuffer: true,
    maxSamples: 4,
    maxTextureSize: limits.maxTextureDimension2D,
    getMaxAnisotropy: () => renderer.getMaxAnisotropy(),
  };
  return describeRenderer(renderer, policy, renderer.backend.adapter?.info || null);
}

export async function createGameRenderer(policy, options = {}) {
  if (policy.backend === 'webgpu') {
    try {
      const described = await createWebGPUGameRenderer(policy, options);
      if (described) return described;
    } catch (error) {
      console.warn('WebGPU renderer unavailable, falling back to WebGL 2:', error?.message || error);
    }
    policy = { ...policy, backend: 'webgl2', reason: 'webgpu-init-failed-webgl2' };
  }
  let renderer = null;
  let fallbackUsed = false;
  let lastError = null;
  let lastStatus = '';

  const attempts = [options];
  if (options.antialias || options.preserveDrawingBuffer || options.powerPreference === 'high-performance') {
    attempts.push({
      ...options,
      canvas: undefined,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    });
  }

  for (let i = 0; i < attempts.length; i++) {
    try {
      const result = tryCreateWebGLRenderer(attempts[i]);
      renderer = result.renderer;
      fallbackUsed = i > 0;
      break;
    } catch (error) {
      lastError = error;
      lastStatus = error.statusMessage || lastStatus;
      // When Chromium blocks the domain after a prior context loss, retrying
      // with downgraded attributes cannot succeed and only duplicates console noise.
      if (classifyWebGLCreationError(lastStatus, error) === 'webgl-domain-blocked') break;
    }
  }

  if (!renderer) {
    const code = classifyWebGLCreationError(lastStatus, lastError);
    const wrapped = new Error(lastError?.message || 'Error creating WebGL context.');
    wrapped.code = code;
    wrapped.statusMessage = lastStatus;
    wrapped.cause = lastError;
    throw wrapped;
  }

  installRenderContextResources(renderer);
  renderer.programRetirement = installProgramRetirement(renderer);
  return describeRenderer(renderer, policy, null, { fallbackUsed });
}

function describeRenderer(renderer, policy, adapterInfo, extra = {}) {
  const backend = actualRendererBackend(renderer);
  return {
    renderer,
    backend,
    adapterInfo,
    gpuName: rendererAdapterLabel(renderer, adapterInfo),
    reason: extra.fallbackUsed ? `${policy.reason} (safe-fallback)` : policy.reason,
    fallbackUsed: !!extra.fallbackUsed,
  };
}

export function installDeviceRecovery(renderer, onState) {
  let disposed = false;
  const canvas = renderer.domElement;

  const mark = (state, detail = null) => {
    if (!disposed) onState?.(state, detail);
  };

  const glLost = (event) => {
    event.preventDefault();
    mark('lost', 'webgl-context-lost');
  };
  const glRestored = () => mark('restored', 'webgl-context-restored');
  canvas.addEventListener('webglcontextlost', glLost, false);
  canvas.addEventListener('webglcontextrestored', glRestored, false);

  return () => {
    disposed = true;
    canvas.removeEventListener('webglcontextlost', glLost, false);
    canvas.removeEventListener('webglcontextrestored', glRestored, false);
  };
}
