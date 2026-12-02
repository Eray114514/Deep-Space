// WebGPU is the default renderer (docs/engine-webgpu.md): every world
// material and post pass is a line-by-line WGSL port of the GLSL source,
// held to numeric parity with it. WebGL 2 runs the GLSL itself and stays the
// fallback: it is chosen when the browser has no navigator.gpu, when the
// WebGPU device fails to initialise (renderer-runtime.js), and when the
// player forces it with ?renderer=webgl.

export const RENDER_PIPELINE_VERSION = 2;

export function resolveRendererPolicy(params = new URLSearchParams(), gpu = globalThis.navigator?.gpu) {
  const value = params.get('renderer');
  const requested = value === 'webgl' ? 'webgl' : value === 'webgpu' ? 'webgpu' : 'auto';
  const webgpu = requested !== 'webgl' && Boolean(gpu);
  return {
    requested,
    backend: webgpu ? 'webgpu' : 'webgl2',
    webgpuAvailable: Boolean(gpu),
    parityReady: true,
    reason: requested === 'webgl' ? 'player-forced-webgl2'
      : webgpu ? (requested === 'webgpu' ? 'player-forced-webgpu' : 'webgpu-default')
        : 'webgpu-unavailable-webgl2',
  };
}

export function actualRendererBackend(renderer = null) {
  return renderer?.isWebGPURenderer && renderer.backend?.isWebGPUBackend ? 'webgpu' : 'webgl2';
}

// WebGPU adapter info usually names only the vendor and architecture
// ("nvidia blackwell"), which cannot tell an RTX 5080 from a 5050 Laptop, so
// automatic quality would differ between backends on the same GPU. When the
// description is empty, read the same WEBGL_debug_renderer_info string the
// WebGL path uses from a throwaway context, then release it.
function probeWebGLAdapterLabel() {
  if (typeof document === 'undefined') return '';
  let gl = null;
  try {
    gl = document.createElement('canvas').getContext('webgl2', { powerPreference: 'high-performance' });
    return gl ? webglAdapterLabel(gl) : '';
  } catch {
    return '';
  } finally {
    gl?.getExtension?.('WEBGL_lose_context')?.loseContext();
  }
}

export function rendererAdapterLabel(renderer, adapterInfo = null) {
  if (renderer?.isWebGPURenderer) {
    const info = adapterInfo || renderer.backend?.adapter?.info || {};
    const label = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ');
    if (info.description) return label;
    const probed = probeWebGLAdapterLabel();
    return probed && probed !== 'WebGL 2 adapter' ? probed : label || 'WebGPU adapter';
  }
  const gl = renderer?.getContext?.();
  if (!gl) return 'WebGL 2 adapter';
  return webglAdapterLabel(gl);
}

function webglAdapterLabel(gl) {
  const ext = gl.getExtension?.('WEBGL_debug_renderer_info');
  const rawRenderer = (ext && gl.getParameter?.(ext.UNMASKED_RENDERER_WEBGL))
    || gl.getParameter?.(gl.RENDERER)
    || '';
  const label = String(rawRenderer).trim();
  if (!label) return 'WebGL 2 adapter';
  if (/Intel|AMD|NVIDIA|ATI|Apple|SwiftShader|llvmpipe|softpipe|lavapipe|Microsoft/i.test(label)) {
    return label;
  }
  const vendor = String((ext && gl.getParameter?.(ext.UNMASKED_VENDOR_WEBGL))
    || gl.getParameter?.(gl.VENDOR) || '').trim();
  return vendor && /Intel|AMD|NVIDIA|ATI/i.test(vendor) ? `${vendor} ${label}` : label;
}
