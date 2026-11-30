// WebGPU-only code lives in modules that are imported dynamically once a
// WebGPURenderer exists (renderer-runtime.js), so the WebGL build never loads
// three.webgpu.js. Those modules register themselves here; shared code asks
// for a port by name and falls back to its WebGL path when there is none.
// No three.js import: this module is safe to load on either backend.
const ports = new Map();

export function registerWebGPUPort(name, port) {
  ports.set(name, port);
}

export function webgpuPort(name) {
  return ports.get(name) || null;
}
