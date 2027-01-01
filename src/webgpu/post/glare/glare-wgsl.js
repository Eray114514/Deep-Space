// Stellar glare (src/webgpu/post/glare/glare-pass.js): a point-spread
// response to radiance far above the scene, built on a half-resolution
// pyramid. The prefilter keeps only pixels above a high threshold (the
// star's photosphere and its reflections); the pyramid sums Gaussians whose
// widths double per level, weighted to approximate the power-law tail of a
// real lens and eye PSF (a tight core plus a long faint skirt).
// A lens does the same to all light, not to a star's alone: veil is how much of
// the rest of the picture goes the same way.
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

// Full -> half resolution. Each of the four source texels is thresholded on
// its own before averaging, so a star a few pixels wide keeps its energy and
// a sub-pixel star does not shimmer as it crosses texel boundaries.
export const glarePrefilterWGSL = fullscreen + /* wgsl */`
struct Params { threshold: f32, ceiling: f32, veil: f32 }
@group(0) @binding(0) var<uniform> u: Params;

fn stellar(p: vec2i, size: vec2i) -> vec4f {
  let texel = textureLoad(source, clamp(p, vec2i(0), size - 1), 0);
  let nan = (bitcast<vec4u>(texel) & vec4u(0x7fffffffu)) >= vec4u(0x7f800000u);
  let c = clamp(select(texel.rgb, vec3f(0.0), nan.rgb), vec3f(0.0), vec3f(u.ceiling));
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  // Carry scene luminance independently of the stellar threshold in the
  // unused alpha channel. Bound it before filtering so a specular glint
  // cannot dominate the metering area around it.
  return vec4f(c * max(u.veil, smoothstep(0.5 * u.threshold, u.threshold, l)), clamp(l, 0.00390625, 2.0));
}

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(source, 0));
  // The 2x2 source block under this texel (the source may be the render
  // resolution while the pyramid follows the display resolution).
  let p = vec2i(floor(in.uv * vec2f(size) - 0.5));
  let sum = stellar(p, size) + stellar(p + vec2i(1, 0), size) + stellar(p + vec2i(0, 1), size) + stellar(p + vec2i(1, 1), size);
  return sum * 0.25;
}
`;

// 13-tap downsample (Jimenez, "Next generation post processing in Call of
// Duty: Advanced Warfare"): energy preserving and free of the box filter's
// temporal flicker on small bright sources.
export const glareDownsampleWGSL = fullscreen + /* wgsl */`
struct Params { texel: vec2f }
@group(0) @binding(0) var<uniform> u: Params;

fn tap(uv: vec2f, x: f32, y: f32) -> vec4f {
  return textureSampleLevel(source, linearSampler, uv + u.texel * vec2f(x, y), 0.0);
}

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let uv = in.uv;
  let e = tap(uv, 0.0, 0.0);
  let corners = tap(uv, -2.0, -2.0) + tap(uv, 2.0, -2.0) + tap(uv, -2.0, 2.0) + tap(uv, 2.0, 2.0);
  let edges = tap(uv, 0.0, -2.0) + tap(uv, -2.0, 0.0) + tap(uv, 2.0, 0.0) + tap(uv, 0.0, 2.0);
  let inner = tap(uv, -1.0, -1.0) + tap(uv, 1.0, -1.0) + tap(uv, -1.0, 1.0) + tap(uv, 1.0, 1.0);
  return e * 0.125 + corners * 0.03125 + edges * 0.0625 + inner * 0.125;
}
`;

// up_i = weight_i * down_i + tent(up_{i+1}): each level adds one Gaussian
// of the PSF; the 3x3 tent widens the coarser sum as it climbs. Weights are
// per channel: longer wavelengths spread wider (diffraction and intraocular
// scatter), so the far skirt warms instead of greying out the black sky.
export const glareUpsampleWGSL = fullscreen + /* wgsl */`
struct Params { weight: vec4f, lowerScale: vec4f, texel: vec2f }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(3) var level: texture_2d<f32>;

fn tap(uv: vec2f, x: f32, y: f32) -> vec3f {
  return textureSampleLevel(source, linearSampler, uv + u.texel * vec2f(x, y), 0.0).rgb;
}

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let uv = in.uv;
  let tent = (tap(uv, -1.0, -1.0) + tap(uv, 1.0, -1.0) + tap(uv, -1.0, 1.0) + tap(uv, 1.0, 1.0)
    + 2.0 * (tap(uv, 0.0, -1.0) + tap(uv, -1.0, 0.0) + tap(uv, 1.0, 0.0) + tap(uv, 0.0, 1.0))
    + 4.0 * tap(uv, 0.0, 0.0)) * (1.0 / 16.0);
  let own = textureSampleLevel(level, linearSampler, uv, 0.0).rgb;
  return vec4f(own * u.weight.rgb + tent * u.lowerScale.rgb, 1.0);
}
`;

// Lays the glare over the HDR frame, which keeps what it has not lost to it
// (alpha, the factor of the target in the blend). A tent
// upsample from half resolution keeps the core free of blocky steps.
export const glareCompositeWGSL = fullscreen + /* wgsl */`
struct Params { suns: array<vec4f, 2>, texel: vec2f, view: vec2f, strength: f32, lost: f32, rays: f32 }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(3) var spread: texture_2d<f32>;

fn tap(uv: vec2f, x: f32, y: f32) -> vec3f {
  return textureSampleLevel(source, linearSampler, uv + u.texel * vec2f(x, y), 0.0).rgb;
}

// The fine rays the lashes and the lens draw out of a point of light. They are made of what is seen of
// it, read where it stands from a level of the pyramid that holds all of it in a texel or two: a leaf
// before it, a cloud or the limb of a world takes of them what it takes of the light. Every line goes
// through the middle and is a pair of rays; none is as long as the next.
const RAYS = array<vec4f, 7>(   // the way it lies, and how much there is of it
  vec4f(0.9744, 0.2250, 1.00, 0.0), vec4f(0.8253, 0.5646, 0.34, 0.0), vec4f(0.4540, 0.8910, 0.72, 0.0), vec4f(0.0523, 0.9986, 0.28, 0.0),
  vec4f(-0.3746, 0.9272, 0.86, 0.0), vec4f(-0.7071, 0.7071, 0.30, 0.0), vec4f(-0.9563, 0.2924, 0.52, 0.0));

fn rays(uv: vec2f, sun: vec4f) -> vec3f {
  if (sun.z <= 0.0) { return vec3f(0.0); }
  let d = (uv - sun.xy) * u.view;
  let r = length(d);
  if (r > 0.16) { return vec3f(0.0); }
  let fine = u.texel.y * u.view.y * 0.5;
  var lit = 0.0;
  for (var i = 0; i < 7; i++) {
    let ray = RAYS[i];
    let aside = d.x * ray.y - d.y * ray.x;
    let wide = fine * 0.9 + 0.010 * r;
    lit += ray.z * exp(-aside * aside / (wide * wide)) * exp(-r / (0.034 * (0.35 + 0.65 * ray.z))) * fine * 0.9 / wide;
  }
  let edge = 1.0 - smoothstep(0.10, 0.16, r);
  return textureSampleLevel(spread, linearSampler, sun.xy, 0.0).rgb * (lit * edge * sun.z);
}

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let uv = in.uv;
  let tent = (tap(uv, -0.5, -0.5) + tap(uv, 0.5, -0.5) + tap(uv, -0.5, 0.5) + tap(uv, 0.5, 0.5)) * 0.25;
  let drawn = (rays(uv, u.suns[0]) + rays(uv, u.suns[1])) * u.rays;
  return vec4f(max(tent * u.strength + drawn, vec3f(0.0)), 1.0 - u.lost);
}
`;
