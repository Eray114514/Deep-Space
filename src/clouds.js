// The authored cloud shader/raymarch is the only deck. WebGPU runs its
// line-by-line WGSL translation (src/webgpu/); the earlier TSL port
// (clouds-node.js) was shelved on 2026-08-15 and lives in git history.
export { cloudNoiseTexture, disposeCloudNoiseTexture, makeCloudVolumeMaterial } from './clouds-webgl.js';
