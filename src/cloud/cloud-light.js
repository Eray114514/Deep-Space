// Shared constants of the lite cloud lighting, used by the GLSL march
// (src/cloud/lite-cloud-pass.js) and its WGSL translation
// (src/webgpu/post/cloud/lite-cloud-wgsl.js).
//
// Light a thick cloud passes on by diffusion, and the sky and ground light it
// gathers, relative to the sun's octave series (diffuseThrough, skyLight).
export const CLOUD_DIFFUSE_GAIN = 1.0;
export const CLOUD_AMBIENT_GAIN = 1.0;

// A JS number as a shader float literal (GLSL and WGSL both need the point).
export const shaderFloat = (x) => (Number.isInteger(x) ? x.toFixed(1) : String(x));
