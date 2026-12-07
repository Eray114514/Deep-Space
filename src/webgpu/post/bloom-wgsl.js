// UnrealBloomPass (r185), with the game's hardenBloom high-pass replacement.
// With the star glare on (src/webgpu/post/glare/), pixels brighter than its
// handoff level leave the scene bloom and are spread by the glare PSF only.
// All inputs are single-level, linear-filtered HDR render targets.
const fullscreen = /* wgsl */`
struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> VertexOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VertexOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}

@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
`;

export const highPassWGSL = fullscreen + /* wgsl */`
struct Params { threshold: f32, handoff: f32 }
@group(0) @binding(0) var<uniform> u: Params;

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let texel = textureSample(source, linearSampler, in.uv);
  // hardenBloom's four NaN checks. On the ANGLE/D3D reference, x == x
  // compiles to true even for NaN alpha, then saturate(NaN) writes zero.
  // Match that observed RGBA16F result explicitly; blur only consumes RGB.
  let nan = (bitcast<vec4u>(texel) & vec4u(0x7fffffffu)) > vec4u(0x7f800000u);
  let sanitized = clamp(select(texel, vec4f(0.0), nan), vec4f(0.0), vec4f(64.0, 64.0, 64.0, 1.0));
  let v = dot(sanitized.rgb, vec3f(0.2126, 0.7152, 0.0722));
  // Extract excess luminance with a soft knee. Admitting the whole pixel at
  // the threshold traced a bright contour around the sunlit part of clouds.
  let knee = max(0.5 * u.threshold, 1e-4);
  let excess = v - u.threshold;
  let soft = clamp(excess + knee, 0.0, 2.0 * knee);
  var alpha = max(excess, soft * soft / (4.0 * knee)) / max(v, 1e-4);
  if (u.handoff > 0.0) { alpha *= 1.0 - smoothstep(0.5 * u.handoff, u.handoff, v); }
  return mix(vec4f(0.0), sanitized, alpha);
}
`;

export function blurWGSL(radius) {
  // The GL pass uploads these CPU-computed coefficients as float uniforms.
  const sigma = radius / 3;
  const weights = Array.from({ length: radius }, (_, i) =>
    Math.fround(0.39894 * Math.exp(-0.5 * i * i / (sigma * sigma)) / sigma));
  return fullscreen + /* wgsl */`
struct Params { stepUV: vec2f }
@group(0) @binding(0) var<uniform> u: Params;
const coefficients = array<f32, ${radius}>(${weights.join(', ')});

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  var diffuseSum = textureSample(source, linearSampler, in.uv).rgb * coefficients[0];
  for (var i = 1; i < ${radius}; i++) {
    let uvOffset = u.stepUV * f32(i);
    let sample1 = textureSample(source, linearSampler, in.uv + uvOffset).rgb;
    let sample2 = textureSample(source, linearSampler, in.uv - uvOffset).rgb;
    diffuseSum += (sample1 + sample2) * coefficients[i];
  }
  return vec4f(diffuseSum, 1.0);
}
`;
}

export const compositeWGSL = fullscreen + /* wgsl */`
struct Params {
  strength: f32,
  radius: f32,
  tints: array<vec3f, 5>,
}
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(3) var blur2: texture_2d<f32>;
@group(0) @binding(4) var blur3: texture_2d<f32>;
@group(0) @binding(5) var blur4: texture_2d<f32>;
@group(0) @binding(6) var blur5: texture_2d<f32>;

fn lerpBloomFactor(factor: f32) -> f32 {
  return mix(factor, 1.2 - factor, u.radius);
}

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let bloom = 3.0 * u.strength * (
    lerpBloomFactor(1.0) * u.tints[0] * textureSample(source, linearSampler, in.uv).rgb +
    lerpBloomFactor(0.8) * u.tints[1] * textureSample(blur2, linearSampler, in.uv).rgb +
    lerpBloomFactor(0.6) * u.tints[2] * textureSample(blur3, linearSampler, in.uv).rgb +
    lerpBloomFactor(0.4) * u.tints[3] * textureSample(blur4, linearSampler, in.uv).rgb +
    lerpBloomFactor(0.2) * u.tints[4] * textureSample(blur5, linearSampler, in.uv).rgb
  );
  return vec4f(bloom, max(bloom.r, max(bloom.g, bloom.b)));
}
`;

// CopyShader with its default opacity of one; blending happens on the target.
export const copyWGSL = fullscreen + /* wgsl */`
@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  return textureSample(source, linearSampler, in.uv);
}
`;
