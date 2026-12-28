// The game is drawn with WebGPU and nothing else. A browser without it is told
// so (graphics-notice.js); there is no lesser renderer to fall back to.

export const RENDER_PIPELINE_VERSION = 2;

export function resolveRendererPolicy(params = new URLSearchParams(), gpu = globalThis.navigator?.gpu) {
  const requested = params.get('renderer') === 'webgpu' ? 'webgpu' : 'auto';
  return {
    requested,
    webgpuAvailable: Boolean(gpu),
    reason: requested === 'webgpu' ? 'player-forced-webgpu' : 'webgpu-default',
  };
}

// WebGPU adapter info usually names only the vendor and architecture
// ("nvidia blackwell"), which cannot tell an RTX 5080 from a 5050 Laptop, so
// automatic quality could not be chosen by it. When the description is empty,
// read the model from a throwaway WebGL context, then release it.
function probeWebGLAdapterLabel(powerPreference = 'high-performance') {
  if (typeof document === 'undefined') return '';
  let gl = null;
  try {
    gl = document.createElement('canvas').getContext('webgl2', { powerPreference });
    return gl ? webglAdapterLabel(gl) : '';
  } catch {
    return '';
  } finally {
    gl?.getExtension?.('WEBGL_lose_context')?.loseContext();
  }
}

export function rendererAdapterLabel(renderer, adapterInfo = null, powerPreference) {
  const info = adapterInfo || renderer.backend?.adapter?.info || {};
  const label = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ');
  if (info.description) return label;
  const model = probeWebGLAdapterLabel(powerPreference);
  // A hybrid machine can give the diagnostic canvas another adapter.
  const vendors = [/intel/i, /nvidia/i, /amd|radeon|ati technologies/i, /apple/i];
  const vendor = vendors.find(pattern => pattern.test(info.vendor ?? ''));
  if (model && (!vendor || vendor.test(model))) return model;
  return label || 'WebGPU adapter';
}

function webglAdapterLabel(gl) {
  const ext = gl.getExtension?.('WEBGL_debug_renderer_info');
  const rawRenderer = (ext && gl.getParameter?.(ext.UNMASKED_RENDERER_WEBGL))
    || gl.getParameter?.(gl.RENDERER)
    || '';
  const label = String(rawRenderer).trim();
  if (!label) return '';
  if (/Intel|AMD|NVIDIA|ATI|Apple|SwiftShader|llvmpipe|softpipe|lavapipe|Microsoft/i.test(label)) {
    return label;
  }
  const vendor = String((ext && gl.getParameter?.(ext.UNMASKED_VENDOR_WEBGL))
    || gl.getParameter?.(gl.VENDOR) || '').trim();
  return vendor && /Intel|AMD|NVIDIA|ATI/i.test(vendor) ? `${vendor} ${label}` : label;
}
