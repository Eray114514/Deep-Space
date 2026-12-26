// Ground rain-wetness uniforms. The puddles and rain rings themselves are
// drawn by the WGSL ports (src/webgpu/world/materials/).

export const RAIN_WET_UNIFORMS = {
  uRainWet: { value: 0 },
  uRainTime: { value: 0 },
};

export function createRainWetUniforms({ wet = 0, time = 0 } = {}) {
  return {
    uRainWet: { value: wet },
    uRainTime: { value: time },
  };
}

export function patchShaderWithRainWetness(shader, uniforms = RAIN_WET_UNIFORMS) {
  if (!shader) {
    throw new TypeError('patchShaderWithRainWetness expects a Three.js onBeforeCompile shader object');
  }
  shader.uniforms = shader.uniforms || {};
  shader.uniforms.uRainWet = uniforms?.uRainWet || RAIN_WET_UNIFORMS.uRainWet;
  shader.uniforms.uRainTime = uniforms?.uRainTime || RAIN_WET_UNIFORMS.uRainTime;
  if (uniforms?.uRainUp) shader.uniforms.uRainUp = uniforms.uRainUp;
  if (uniforms?.uRainOffset) shader.uniforms.uRainOffset = uniforms.uRainOffset;

  return shader;
}
