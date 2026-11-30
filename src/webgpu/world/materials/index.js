// Registration point for WGSL world-material ports (Gemini batch 2,
// docs/webgpu-gemini-prompt-2.md). Each port module exports a function that
// tags a material with userData.wgslWorld (see ../wgsl-mesh.js); register it
// here under the name its source file asks for with webgpuPort('<name>').
// Imported by ../index.js, which only loads on the WebGPU backend.
// import { registerWebGPUPort } from '../../registry.js';
