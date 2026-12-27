// Smoke, steam and dust are drawn into the picture before the air is laid over it, and
// have no depth there: before the open sky thick air would swallow a column of steam a
// hundred metres off as it does the stars. So the frame's own light of them, what they
// cover and how far off they stand is kept for the passes that draw air and clouds.
const kept = new WeakMap();

/** What the half-resolution layer (half-res-transparent.js) has just drawn: two GPUTextures. */
export function noteHaze(device, color, depth) { kept.set(device, { color, depth }); }

/** Whether nobody has asked for this one yet, so that it may not be drawn over. */
export function hazeWaits(device, color) { return !!color && kept.get(device)?.color === color; }

export function forgetHaze(device) { kept.delete(device); }

/** Fills tPlume, tPlumeDepth and uPlume with this frame's, for a picture of that size. */
export function bindHaze(renderer, uniforms, width, height) {
  const device = renderer.backend.device, haze = kept.get(device);
  const fits = haze && haze.color.width === Math.ceil(width / 2) && haze.color.height === Math.ceil(height / 2);
  uniforms.uPlume.value = fits ? 1 : 0; uniforms.tPlume.value = fits ? haze.color : null; uniforms.tPlumeDepth.value = fits ? haze.depth : null;
  forgetHaze(device);
}

export const hazeUniforms = () => ({ uPlume: { value: 0 }, tPlume: { value: null }, tPlumeDepth: { value: null } });

// Needs the uniform uPlume in U, tPlume, sPlume, tPlumeDepth and depth-wgsl.js.
export const HAZE_WGSL = /* wgsl */`
// The light of what stands in the air before a pixel, how much that covers, and how far ahead it is
struct Haze { light: vec4f, ahead: f32 }
fn hazeAt(pixel: vec2f, sceneDepth: f32) -> Haze {
  if (U.uPlume < 0.5) { return Haze(vec4f(0.0), 0.0); }
  let uv = pixel * 0.5 / vec2f(textureDimensions(tPlume)); let light = textureSampleLevel(tPlume, sPlume, uv, 0.0);
  if (light.a < 0.002) { return Haze(vec4f(0.0), 0.0); }
  // (the edge of it has cells with none beside those that have)
  let z4 = textureGather(0, tPlumeDepth, sPlume, uv); let z = max(max(z4.x, z4.y), max(z4.z, z4.w));
  if (z <= 0.0 || sceneDepth > z * 1.005 + 1e-6) { return Haze(vec4f(0.0), 0.0); }
  return Haze(max(light, vec4f(0.0)), decodeLinearDepth(z, U.uInvProjection, U.uCameraFar));
}
`;
