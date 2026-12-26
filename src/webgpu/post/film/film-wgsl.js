// From light to a picture (film-pass.js).
//
// A lit meadow and the shade under the trees beside it lie five or six stops
// apart, the sky another two. One curve that holds them all leaves each of them
// flat. An eye, and whoever prints a photograph, sets every part of a view by
// what lies about it, and keeps the contrast within the part. So log light is
// split in two (a self-guided filter, He et al. 2010, at an eighth of the size):
// a base that follows the large areas and stops at their edges, and the detail
// on it. Only the base is drawn in; then one curve makes the print.
//
// The curve is a log-logistic, what a film's density does over log exposure,
// on AgX's rotated primaries, which carry strong colours to white without a
// turn of hue. `middle` is what mid grey comes out as, `contrast` the slope.
import { Matrix3 } from 'three';

export const stopsWGSL = /* wgsl */`
const LUMA = vec3f(0.2126, 0.7152, 0.0722);
// stops of light over mid grey, within what the split looks at
fn stopsOf(l: f32) -> f32 { return clamp(log2(max(l, 1e-7) / 0.18), -9.0, 8.0); }
`;

const fullscreen = /* wgsl */`
struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> VertexOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  return VertexOut(vec4f(p * 2.0 - 1.0, 0.0, 1.0), vec2f(p.x, 1.0 - p.y));
}
${stopsWGSL}`;

export const lightLayout = [['texel', 'vec2f'], ['exposure', 'f32']];
// Mean log light of each 8 x 8 block, and the mean of its square.
export const lightWGSL = fullscreen + /* wgsl */`
struct Params { texel: vec2f, exposure: f32 }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  var sum = vec2f(0.0);
  for (var i = 0; i < 16; i++) {
    let at = in.uv + (vec2f(f32(i & 3), f32(i >> 2)) * 2.0 - 3.0) * u.texel;
    let texel = textureSampleLevel(source, linearSampler, at, 0.0).rgb;
    let nan = (bitcast<vec3u>(texel) & vec3u(0x7fffffffu)) >= vec3u(0x7f800000u);
    let s = stopsOf(dot(select(texel, vec3f(0.0), nan), LUMA) * u.exposure);
    sum += vec2f(s, s * s);
  }
  return vec4f(sum / 16.0, 0.0, 1.0);
}
`;

export const blurLayout = [['along', 'vec2f'], ['edge', 'f32']];
/** Gaussian over 2 * radius + 1 texels, two to a tap; `fit` ends in the filter's line. */
export function blurWGSL(radius, fit = false) {
  const g = Array.from({ length: radius + 1 }, (_, i) => Math.exp(-0.5 * (i / (radius * 0.5)) ** 2));
  const total = g[0] + 2 * g.slice(1).reduce((a, b) => a + b, 0), taps = [[0, g[0] / total]];
  for (let i = 1; i <= radius; i += 2) {
    const a = g[i], b = g[i + 1] ?? 0; taps.push([i + b / (a + b), (a + b) / total]);
  }
  return fullscreen + /* wgsl */`
struct Params { along: vec2f, edge: f32 }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  var sum = textureSampleLevel(source, linearSampler, in.uv, 0.0).xy * ${taps[0][1].toFixed(6)};
  ${taps.slice(1).map(([o, w]) => `sum += (textureSampleLevel(source, linearSampler, in.uv + u.along * ${o.toFixed(5)}, 0.0).xy
    + textureSampleLevel(source, linearSampler, in.uv - u.along * ${o.toFixed(5)}, 0.0).xy) * ${w.toFixed(6)};`).join('\n  ')}
  ${fit ? `// Where log light varies by more than \`edge\` the base goes with it; where by
  // less, it is the mean of the place.
  let spread = max(0.0, sum.y - sum.x * sum.x);
  let slope = spread / (spread + u.edge);
  sum = vec2f(slope, sum.x * (1.0 - slope));` : ''}
  return vec4f(sum, 0.0, 1.0);
}
`;
}

export const filmLayout = [
  ['exposure', 'f32'],
  ['share', 'f32'],     // of this film; the rest is AgX as three draws it
  ['contrast', 'f32'], ['middle', 'f32'], ['chroma', 'f32'],
  // the base: the stops over and under mid grey from which it is drawn in, how
  // much of what is beyond them, and the most it moves
  ['high', 'f32'], ['highShare', 'f32'], ['highMost', 'f32'],
  ['low', 'f32'], ['lowShare', 'f32'], ['lowMost', 'f32'],
  ['toe', 'f32'],       // how much less steep the curve is in the dark
  ['detail', 'f32'], ['night', 'f32'], ['shade', 'f32'], ['warmth', 'f32'],
  ['leaf', 'f32'],      // how far green leaves are taken to where a camera has them
  ['glow', 'f32'],      // how much more chroma what is bright keeps, while a sun is low
];
// Rec. 709 light into AgX's primaries, and from them back (columns)
const TO2020 = [0.6274, 0.0691, 0.0164, 0.3293, 0.9195, 0.0880, 0.0433, 0.0113, 0.8956];
const INSET = [0.856627153315983, 0.137318972929847, 0.11189821299995,
  0.0951212405381588, 0.761241990602591, 0.0767994186031903, 0.0482516061458583, 0.101439036467562, 0.811302368396859];
const INTO = new Matrix3().fromArray(INSET).multiply(new Matrix3().fromArray(TO2020));
const columns = (m) => m.elements.map((v) => v.toFixed(10)).join(', ');

// For a pass whose uniforms `u` hold those of filmLayout, with the texture
// `base`, a `linearSampler` and stopsWGSL.
export const developWGSL = /* wgsl */`
const INTO = mat3x3f(${columns(INTO)});
fn agxAt(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
fn agxCurve(light: vec3f) -> vec3f { return agxAt(saturate((log2(max(light, vec3f(1e-10))) + 12.47393) / 16.5)); }
// In stops, a straight line that bends over where it is bright, and eases off by the
// toe where it is dark: what lies in the shade keeps its shapes and its own colour.
fn filmCurve(light: vec3f) -> vec3f {
  let k = (1.0 - u.middle) / u.middle;
  let at = log2(max(light, vec3f(1e-9)) / 0.18);
  let eased = u.toe * log2(1.0 + exp2(-1.5 * (at + 1.6))) / 1.5;
  return pow(1.0 / (1.0 + k * exp2(-u.contrast * at - eased)), vec3f(1.0 / 2.2));
}
fn drawnIn(over: f32, share: f32, most: f32) -> f32 {
  return most * tanh(share * max(over, 0.0) / max(most, 1e-4));
}
// The light of a pixel at its exposure, as the print has it before the curve.
fn developed(c: vec3f, uv: vec2f) -> vec3f {
  let s = stopsOf(dot(c, LUMA));
  let line = textureSampleLevel(base, linearSampler, uv, 0.0).xy;
  let b = line.x * s + line.y;
  // (black is black: what lies under the film's reach is not brought up)
  let gain = drawnIn(u.low - b, u.lowShare, u.lowMost) * smoothstep(-9.0, -6.0, b)
    - drawnIn(b - u.high, u.highShare, u.highMost) + (u.detail - 1.0) * (s - b);
  var f = c * exp2(gain);
  let m = max(dot(f, LUMA), 1e-7);
  let at = log2(m / 0.18);
  // By moonlight the eye has shapes but hardly colours, least of all the green
  // of leaves, and what is left leans to blue. What is lit keeps its own.
  if (u.night > 0.0) {
    let green = smoothstep(0.0, 0.4, (f.g - f.b) / m);
    let rods = u.night * (1.0 - smoothstep(-2.85, -0.22, at)) * mix(0.45, 0.92, green);
    f = mix(f, m * mix(vec3f(0.74, 1.01, 1.55), vec3f(0.86, 1.0, 1.2), green), rods);
  }
  // Three wide bands make of leaves a purer and a bluer green than any camera
  // has seen. Here they go toward yellow and lose a tenth of their colour and of
  // their light. (A lamp that is green and nothing else stays as it is.)
  let green = (f.g - max(f.r, f.b)) / m;
  let leaf = u.leaf * smoothstep(0.0, 0.4, green) * (1.0 - smoothstep(0.85, 1.1, green));
  f = mix(f, vec3f(m), 0.1 * leaf);
  f += leaf * max(vec3f(f.g) - f, vec3f(0.0)) * vec3f(0.4, 0.0, 0.05);
  f *= m * (1.0 - 0.1 * leaf) / max(dot(f, LUMA), 1e-7);
  // A print holds less colour the darker it is.
  f = mix(vec3f(m), f, u.chroma - u.shade * (1.0 - smoothstep(-5.0, -0.5, at)));
  return max(f * vec3f(1.0 + u.warmth, 1.0, 1.0 - u.warmth), vec3f(0.0));
}
`;
// Over a picture that AgX will print later on, as from the seat, where the cabin
// comes before the land: the light that AgX gives the tones of this film.
export const forAgxWGSL = /* wgsl */`
const OUTOF = mat3x3f(${columns(INTO.clone().invert())});
fn forAgx(light: vec3f) -> vec3f {
  let code = filmCurve(INTO * light);
  var lo = vec3f(0.0);
  var hi = vec3f(1.0);
  for (var i = 0; i < 12; i++) {   // (the curve only rises)
    let x = 0.5 * (lo + hi);
    let over = agxAt(x) > code;
    hi = select(hi, x, over);
    lo = select(x, lo, over);
  }
  return OUTOF * exp2(8.25 * (lo + hi) - 12.47393);
}
`;
export const filmWGSL = fullscreen + /* wgsl */`
struct Params { ${filmLayout.map(([name, type]) => `${name}: ${type}`).join(', ')} }
@group(0) @binding(0) var<uniform> u: Params;
@group(0) @binding(1) var source: texture_2d<f32>;
@group(0) @binding(2) var linearSampler: sampler;
@group(0) @binding(3) var base: texture_2d<f32>;
${developWGSL}
const FROM2020 = mat3x3f(1.6605, -0.1246, -0.0182, -0.5876, 1.1329, -0.1006, -0.0728, -0.0083, 1.1187);
const OUTSET = mat3x3f(1.1271005818144368, -0.1413297634984383, -0.14132976349843826,
  -0.11060664309660323, 1.157823702216272, -0.11060664309660294, -0.016493938717834573, -0.016493938717834257, 1.2519364065950405);

fn toCode(c: vec3f) -> vec3f {
  return select(1.055 * pow(max(c, vec3f(1e-6)), vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

@fragment fn fs(in: VertexOut) -> @location(0) vec4f {
  let texel = textureSampleLevel(source, linearSampler, in.uv, 0.0);
  let nan = (bitcast<vec3u>(texel.rgb) & vec3u(0x7fffffffu)) >= vec3u(0x7f800000u);
  var c = select(max(texel.rgb, vec3f(0.0)), vec3f(0.0), nan) * u.exposure;
  if (u.share > 0.0) { c = mix(c, developed(c, in.uv), u.share); }
  let w = INTO * c;
  var code = filmCurve(w);
  if (u.share < 1.0) { code = mix(agxCurve(w), code, u.share); }
  let print = toCode(saturate(FROM2020 * pow(max(OUTSET * code, vec3f(0.0)), vec3f(2.2))));
  // Both curves bleach what is bright. The dark parts keep the chroma they have.
  let l = dot(print, LUMA);
  let kept = 1.0 + u.glow * smoothstep(0.08, 0.36, l);
  return vec4f(max(mix(vec3f(l), print, kept), vec3f(0.0)), 1.0);
}
`;
