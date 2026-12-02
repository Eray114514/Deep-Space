// The classic GLSL banded giant is the only deck. WebGPU runs its line-by-line
// WGSL translation (src/webgpu/world/materials/gas-giant-wgsl.js); the earlier
// TSL port (gas-giant-node.js) was shelved on 2026-08-15 (git history).
export { GasGiant } from './gas-giant-webgl.js';
