// What the frame knows of the surfaces in it, for the passes that relight them
// (sky-share.js): the normal and albedo of each pixel, the depth they were
// recorded at, and the lights they were shaded with. A frame that kept no such
// record reads zeros, and a pass goes by the colour alone.
import { LIGHTS_BYTES } from '../../world/light-layout.js';

const records = new WeakMap();

function recordOf(device) {
  let record = records.get(device);
  if (!record) {
    const blank = (label, format) => device.createTexture({ label, size: [1, 1], format, usage: GPUTextureUsage.TEXTURE_BINDING });
    const none = { surface: blank('no surfaces', 'rg32uint'), depth: blank('no surface depth', 'r32float'),
      lights: device.createBuffer({ label: 'no lights', size: LIGHTS_BYTES, usage: GPUBufferUsage.UNIFORM }) };
    records.set(device, record = { none, ...none });
  }
  return record;
}

/** Fill a pass's tSurface, tSurfaceDepth and lights. */
export function bindSurfaceLight(renderer, uniforms) {
  const record = recordOf(renderer.backend.device);
  uniforms.tSurface.value = record.surface;
  uniforms.tSurfaceDepth.value = record.depth;
  uniforms.lights.value = record.lights;
}

/** known: { surface, depth, lights } of this frame, or null. */
export function noteSurfaceLight(renderer, known) {
  const record = recordOf(renderer.backend.device);
  Object.assign(record, known ?? record.none);
}
