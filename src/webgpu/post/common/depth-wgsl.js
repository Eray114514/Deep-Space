// Shared WGSL depth decoding/encoding and UV/NDC helpers for all post-processing passes.
//
// Convention:
// - WebGPU UV origin is top-left: uv=(0,0) -> top-left -> NDC=(-1,+1); uv=(1,1) -> bottom-right -> NDC=(+1,-1).
// - Depth mode is selected via pipeline-overridable constant `USE_LOG_DEPTH`:
//     false (default, runtime): Three.js WebGPURenderer reversed-Z depth buffer (1 = near, 0 = far/sky).
//     true  (parity replay):    WebGL logarithmic depth buffer (0 = near, 1 = far/sky).

export function wgslStructFromLayout(name, layout) {
  return `struct ${name} {\n${layout.map(([field, type]) => `  ${field}: ${type},`).join('\n')}\n}`;
}

export const fullscreenVsWGSL = /* wgsl */`
struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VsOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
`;

export const depthHelpersWGSL = /* wgsl */`
override USE_LOG_DEPTH: bool = false;

fn uvToNdc(uv: vec2f) -> vec2f {
  return vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
}

fn ndcToUv(ndc: vec2f) -> vec2f {
  return vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
}

// Nearest-texel fetch matching GL_NEAREST + GL_CLAMP_TO_EDGE on a DepthTexture.
// Works in non-uniform control flow without requiring a depth sampler.
fn sampleDepthNearest(tDepth: texture_depth_2d, uv: vec2f) -> f32 {
  let dims = vec2i(textureDimensions(tDepth, 0));
  let coord = clamp(vec2i(floor(uv * vec2f(dims))), vec2i(0), dims - vec2i(1));
  return textureLoad(tDepth, coord, 0);
}

fn isSkyDepth(d: f32) -> bool {
  if (USE_LOG_DEPTH) {
    return d >= 0.999999;
  }
  return d <= 0.0;
}

// Forward view-space depth (-view.z > 0) from hardware depth sample d.
fn decodeLinearDepth(d: f32, invProj: mat4x4f, cameraFar: f32) -> f32 {
  if (USE_LOG_DEPTH) {
    return pow(cameraFar + 1.0, d) - 1.0;
  }
  let v = invProj * vec4f(0.0, 0.0, d, 1.0);
  return -v.z / v.w;
}

// Encode forward view-space depth (-view.z > 0) back into depth buffer value.
fn encodeSceneDepth(linearZ: f32, proj: mat4x4f, cameraFar: f32) -> f32 {
  if (USE_LOG_DEPTH) {
    return log2(linearZ + 1.0) / log2(cameraFar + 1.0);
  }
  let c = proj * vec4f(0.0, 0.0, -linearZ, 1.0);
  return c.z / c.w;
}

// Reconstruct normalized view-space ray direction for WebGPU screen UV.
fn viewRayFromUv(uv: vec2f, invProj: mat4x4f) -> vec3f {
  let clip = vec4f(uvToNdc(uv), 1.0, 1.0);
  let view = invProj * clip;
  return normalize(view.xyz / max(abs(view.w), 1e-6));
}

// Reconstruct unnormalized view-space ray point at z_ndc = 1 (matches GTAO viewPosAt).
fn viewPosFromDepth(uv: vec2f, d: f32, invProj: mat4x4f, cameraFar: f32) -> vec3f {
  let linZ = decodeLinearDepth(d, invProj, cameraFar);
  let ray = invProj * vec4f(uvToNdc(uv), 1.0, 1.0);
  let dir = ray.xyz / max(abs(ray.w), 1e-6);
  return dir * (linZ / max(-dir.z, 1e-5));
}
`;
