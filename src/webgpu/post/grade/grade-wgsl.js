// Port of src/halcyon/gfx/grade.js with a surface daylight print curve.
//
// Notes vs original GLSL:
// - GLSL `smoothstep(1.12, 0.26, x)` passes edge0 > edge1 (undefined in GLSL ES 3.00,
//   compile error in WGSL for const expressions); translated via `glslSmoothstep`
//   matching ANGLE/D3D11 evaluation `t = clamp((x - e0) / (e1 - e0), 0, 1); t*t*(3-2*t)`.
// - Non-uniform CA branch uses `textureSampleLevel(..., 0.0)` instead of implicit-derivative
//   `textureSample` (tDiffuse is a single-mip screen target).
// - Film grain hashes bottom-left fragCoord `(pos.x, dims.y - pos.y)` so grain matches
//   WebGL `gl_FragCoord.xy` pixel-for-pixel.

export const gradeUniformLayout = [
  ['uTime', 'f32'],
  ['uAberration', 'f32'],
  ['uVignette', 'f32'],
  ['uGrain', 'f32'],
  ['uContrast', 'f32'],
  ['uVibrance', 'f32'],
  ['uDaylight', 'f32'],
  ['uNight', 'f32'],
  ['uOrbit', 'f32'],
  ['uPhotoTemperature', 'f32'],
  ['uPhotoTint', 'f32'],
  ['uPhotoSaturation', 'f32'],
  ['uPhotoMono', 'f32'],
  ['uPhotoFade', 'f32'],
  ['uPrinted', 'f32'],
];

// What the grade adds to the picture's contrast unasked. A photographer's own
// setting comes on top.
export const HOUSE_CONTRAST = 0.075;

export const gradeTextures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: true },
};

export const gradeWGSL = /* wgsl */`
struct GradeUniforms {
  uTime: f32,
  uAberration: f32,
  uVignette: f32,
  uGrain: f32,
  uContrast: f32,
  uVibrance: f32,
  uDaylight: f32,
  uNight: f32,
  uOrbit: f32,
  uPhotoTemperature: f32,
  uPhotoTint: f32,
  uPhotoSaturation: f32,
  uPhotoMono: f32,
  uPhotoFade: f32,
  uPrinted: f32,   // how much of the picture film-wgsl.js has printed already
}

@group(0) @binding(0) var<uniform> U: GradeUniforms;
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;

struct VsOut {
  @builtin(position) pos: vec4f,
  @location(0) vUv: vec2f,
}

@vertex fn vs(@builtin(vertex_index) i: u32) -> VsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  // WebGPU UV origin is top-left: clip y=+1 -> vUv.y=0, clip y=-1 -> vUv.y=1.
  return VsOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn glslSmoothstep(e0: f32, e1: f32, x: f32) -> f32 {
  let t = clamp((x - e0) / (e1 - e0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn hash(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += vec3f(dot(p3, p3.yzx + 33.33));
  return fract((p3.x + p3.y) * p3.z);
}

@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let vUv = in.vUv;
  let c = vUv - 0.5;
  let r2 = dot(c, c);

  /* radial CA: displacement grows with r^2 so the centre is clean;
     skip the extra two fetches inside the sub-quarter-pixel core */
  var col: vec3f;
  if (r2 < 0.09 || U.uAberration < 0.0001) {
    col = textureSampleLevel(tDiffuse, sDiffuse, vUv, 0.0).rgb;
  } else {
    let d = c * r2 * U.uAberration * 4.0;
    col = vec3f(
      textureSampleLevel(tDiffuse, sDiffuse, clamp(vUv + d, vec2f(0.0), vec2f(1.0)), 0.0).r,
      textureSampleLevel(tDiffuse, sDiffuse, vUv, 0.0).g,
      textureSampleLevel(tDiffuse, sDiffuse, clamp(vUv - d, vec2f(0.0), vec2f(1.0)), 0.0).b
    );
  }

  // By moonlight the eye has shapes but hardly colours, least of all the green
  // of leaves, and what is left leans to blue. What is lit keeps its own.
  let raw = 1.0 - U.uPrinted;
  if (U.uNight * raw > 0.0) {
    let dim = dot(col, vec3f(0.2126, 0.7152, 0.0722));
    let rods = U.uNight * raw * (1.0 - smoothstep(0.17, 0.47, dim))
      * mix(0.45, 0.92, smoothstep(0.0, 0.18, (col.g - col.b) / max(dim, 0.01)));
    col = mix(col, dim * vec3f(0.84, 1.01, 1.27), rods);
  }

  // Film holds little colour in its shadows, and least the green that leaves lend
  // to all the light under them: there it leans to olive and grey.
  if (raw > 0.0) {
    let dim = dot(col, vec3f(0.2126, 0.7152, 0.0722));
    let leafy = saturate((col.g - max(col.r, col.b)) / max(col.g, 0.004) * 1.6);
    col = mix(col, dim * vec3f(1.06, 1.0, 0.82), 0.5 * raw * leafy * (1.0 - smoothstep(0.05, 0.33, dim)));
  }

  // Gentle cinema S-curve micro-contrast in display luminance (preserves black point & highlights)
  var luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  let bend = U.uContrast - ${HOUSE_CONTRAST} * U.uPrinted + 0.36 * U.uOrbit * raw;
  if (abs(bend) > 0.0001 && luma > 0.001) {
    let sCurve = luma * luma * (3.0 - 2.0 * luma);
    let targetLuma = mix(luma, sCurve, bend);
    col *= targetLuma / max(luma, 1e-4);
    luma = targetLuma;
  }

  // Restrained vibrance: restores AgX midtone chroma without oversaturating
  // already vivid sunsets or deep blue skies
  if (U.uVibrance * raw > 0.0001) {
    let maxC = max(col.r, max(col.g, col.b));
    let minC = min(col.r, min(col.g, col.b));
    let sat = select(0.0, (maxC - minC) / maxC, maxC > 1e-4);
    let vibWeight = (1.0 - sat) * smoothstep(0.015, 0.14, luma) * (1.0 - smoothstep(0.75, 0.98, luma));
    col = mix(vec3f(luma), col, 1.0 + U.uVibrance * raw * vibWeight);
  }

  if (U.uDaylight * raw > 0.0) {
    // Keep detail near black. Give the lower mids more density while
    // separating sunlit surfaces, with a soft return to neutral white.
    let mid = 4.0 * luma * (1.0 - luma);
    let y = luma + 0.21 * mid * (luma - 0.47) * smoothstep(0.0, 0.23, luma);
    let light = smoothstep(0.16, 0.63, luma);
    let balance = mix(vec3f(-0.012, 0.001, 0.009), vec3f(0.021, 0.000, -0.017), light);
    let chroma = col - vec3f(luma);
    let green = smoothstep(0.01, 0.22, col.g - max(col.r, col.b));
    let print = vec3f(y) + balance * mid + chroma * (0.99 - 0.21 * green);
    col = mix(col, print, U.uDaylight * raw);
  }

  if (abs(U.uPhotoTemperature) + abs(U.uPhotoTint) + abs(U.uPhotoSaturation) + U.uPhotoMono + U.uPhotoFade > 0.0001) {
    let wb = vec3f(
      1.0 + 0.14 * U.uPhotoTemperature + 0.05 * U.uPhotoTint,
      1.0 + 0.02 * U.uPhotoTemperature - 0.10 * U.uPhotoTint,
      1.0 - 0.16 * U.uPhotoTemperature + 0.05 * U.uPhotoTint,
    );
    col *= wb / dot(wb, vec3f(0.2126, 0.7152, 0.0722));
    let pl = dot(col, vec3f(0.2126, 0.7152, 0.0722));
    col = max(mix(vec3f(pl), col, 1.0 + U.uPhotoSaturation), vec3f(0.0));
    col = mix(col, vec3f(pl), clamp(U.uPhotoMono, 0.0, 1.0));
    col = mix(col, col * 0.84 + vec3f(0.07), clamp(U.uPhotoFade, 0.0, 1.0));
    luma = dot(col, vec3f(0.2126, 0.7152, 0.0722));
  }

  let vig = glslSmoothstep(1.12, 0.26, r2 * 2.15);
  col *= mix(1.0, vig, U.uVignette);

  // Luminance-gated film grain: breaks gradient banding in dim sky/nebula while
  // keeping velvet-black deep space spotless (zero dark-pixel noise lift).
  let grainMask = smoothstep(0.004, 0.045, luma);
  let dims = vec2f(textureDimensions(tDiffuse, 0));
  let fragCoord = vec2f(in.pos.x, dims.y - in.pos.y);
  let hashCoord = fma(vec2f(glslMod(U.uTime, 64.0)), vec2f(19.37), fragCoord);
  col += (hash(hashCoord) - 0.5) * U.uGrain * grainMask;

  return vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
}
`;
