// Line-for-line WGSL translations of the two starflow ShaderMaterials in
// src/starflow.js (catalogue stars and galactic backdrop: instanced capsule
// quads, one instance per star). Source: the programs WebGL compiled
// (test-results/webgpu-world/programs/starflow-{44,45}.active.*). The
// programs contain no logarithmic-depth code.
//
// Translation notes: the GLSL varyings and gl_Position are module-scope
// `var<private>` with the GLSL names, so starflowVertex() and the fragment
// helpers keep their bodies; `vs` packs them into VOut, `fs` unpacks VOut
// into them. GLSL's `?:` on vec2 becomes select() (both operands are
// finite). Parameters GLSL reassigns become `<name>_in` copied into a `var`.

import { webglWindowFragmentWGSL } from '../webgl-window-depth.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

// The shared starflowUniforms (src/starflow.js) first, then each material's own.
const SHARED_LAYOUT = [
  ['uFlowAxis', 'vec3f'],
  ['uStreak', 'f32'],
  ['uAberr', 'f32'],
  ['uDoppler', 'f32'],
  ['uSky', 'f32'],
  ['uViewport', 'vec2f'],
  ['uDim', 'f32'],
  ['uTravel', 'vec3f'],
];
const STAR_LAYOUT = [...SHARED_LAYOUT, ['uPixelRatio', 'f32'], ['uProj', 'f32']];
const BACKDROP_LAYOUT = SHARED_LAYOUT;

const VARYINGS = /* wgsl */`
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vSeg: vec2f,
  @location(1) vLen: f32,
  @location(2) vHalf: f32,
  @location(3) vEnergy: f32,
  @location(4) vShift: f32,
  @location(5) vColor: vec3f,
  @location(6) vExtra: f32,
}

var<private> gl_Position: vec4f;
var<private> vSeg: vec2f;      // x: pixels along from the tail (caps included), y: across
var<private> vLen: f32;        // capsule core length in pixels
var<private> vHalf: f32;       // capsule radius in pixels
var<private> vEnergy: f32;     // brightness compensation for streaked light
var<private> vShift: f32;      // -1 red .. +1 blue
`;

const STARFLOW_VERTEX_CORE = /* wgsl */`
override integrateBackdropStars: bool = false;

fn starHash(p_in: vec3f) -> f32 {
  var p = p_in;
  p = fract(p * vec3f(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

// Relativistic aberration of a unit view direction for speed b along the axis.
fn aberrate(d: vec3f, b: f32) -> vec3f {
  let c = dot(d, U.uFlowAxis);
  let perp = d - c * U.uFlowAxis;
  let pl = length(perp);
  if (pl < 1e-6) { return d; }
  let c2 = clamp((c + b) / (1.0 + b * c), -1.0, 1.0);
  return U.uFlowAxis * c2 + perp / pl * sqrt(max(0.0, 1.0 - c2 * c2));
}

fn starflowVertex(position: vec3f, starView: vec3f, starSize: f32, seed: vec3f, exposure: f32, parallax: f32) {
  let dist = length(starView);
  let d = starView / max(dist, 1e-6);
  let rnd = starHash(seed);
  let beta = clamp(U.uAberr, -0.6, 0.94);
  let shutter = exposure * U.uStreak * (.055 + .72 * rnd * rnd);
  let tailBeta = beta + (.978 - beta) * shutter;
  let head = aberrate(d, beta);
  let was = starView + U.uTravel * parallax;
  let tail = aberrate(was / max(length(was), 1e-6), tailBeta);
  let range = dist;
  let headClip = frame.projectionMatrix * vec4f(head * range, 1.0);
  var tailClip = frame.projectionMatrix * vec4f(tail * range, 1.0);
  vShift = dot(d, U.uFlowAxis) * U.uDoppler;
  if (headClip.w <= 1e-4) {
    gl_Position = vec4f(2.0, 2.0, 2.0, 1.0);
    vSeg = vec2f(0.0); vLen = 0.0; vHalf = 1.0; vEnergy = 0.0;
    return;
  }
  if (tailClip.w <= 1e-4) { tailClip = headClip; }
  let halfVp = 0.5 * U.uViewport;
  let hp = headClip.xy / headClip.w * halfVp;
  var tp = tailClip.xy / tailClip.w * halfVp;
  let axis = hp - tp;
  var len = length(axis);
  // Cap absurd lengths from stars sweeping across the frame edge.
  len = min(len, max(U.uViewport.x, U.uViewport.y) * 0.75);
  let u = select(vec2f(1.0, 0.0), axis / max(length(axis), 1e-3), len > 1e-3);
  tp = hp - u * len;
  let n = vec2f(-u.y, u.x);
  let h = max(starSize * 0.5, 0.5);
  var extent = vec2f(mix(h, max(3.0, min(h, 1.5) * 5.0), smoothstep(.0, 6.0, len)));
  if (integrateBackdropStars && len < 0.001) {
    extent = vec2f(h * 1.0381) + 0.5 * U.uViewport / frame.viewport.zw;
  }
  let along = position.x * (len + 2.0 * extent.x) - extent.x;
  let pixel = tp + u * along + n * position.y * extent.y;
  gl_Position = vec4f(pixel / halfVp * headClip.w, headClip.z, headClip.w);
  vSeg = vec2f(along, position.y * extent.y);
  vLen = len;
  vHalf = h;
  // A streak spreads the same light over a longer path; keep it readable
  // without letting long trails turn into flat bars.
  vEnergy = inverseSqrt(1.0 + len / (4.0 * h)) * (1.0 + 1.8 * exposure * U.uStreak);
}

fn packVaryings(vColor: vec3f, vExtra: f32) -> VOut {
  var out: VOut;
  out.position = gl_Position;
  out.vSeg = vSeg; out.vLen = vLen; out.vHalf = vHalf; out.vEnergy = vEnergy; out.vShift = vShift;
  out.vColor = vColor;
  out.vExtra = vExtra;
  return out;
}
`;

const STARFLOW_FRAGMENT_CORE = /* wgsl */`
fn unpackVaryings(in: VOut) {
  vSeg = in.vSeg; vLen = in.vLen; vHalf = in.vHalf; vEnergy = in.vEnergy; vShift = in.vShift;
}

// 0 at the tail, 1 at the head (the star's current position). At rest the
// capsule is a disc and every pixel counts as head.
fn starflowAlong() -> f32 {
  return select(1.0, clamp(vSeg.x / vLen, 0.0, 1.0), vLen > 1.0);
}

// Integrate an intense point and its softer, tapered shutter trail.
// The halo is broadest around the leading tip and dies before the quad edge.
fn trailLight() -> f32 {
  let a = starflowAlong();
  let dx = max(0.0, max(-vSeg.x, vSeg.x - vLen));
  let rr = dx * dx + vSeg.y * vSeg.y;
  let width = max(.56, min(vHalf, 1.5) * (.42 + .48 * a));
  let q = rr / (width * width);
  let head = (vSeg.x - vLen) / (width * 2.5);
  let tip = exp(-head * head - q * .74);
  let light = (.15 + .85 * a * a) * smoothstep(.0, .45, a);
  return tip * .8 + light * (exp(-q * 1.25) + .105 * exp(-q * .135));
}

fn starflowShift(color: vec3f) -> vec3f {
  let blue = color * vec3f(0.72, 0.92, 1.38) + vec3f(0.02, 0.05, 0.12);
  let red = color * vec3f(1.25, 0.78, 0.55);
  let shifted = select(mix(color, red, clamp(-vShift, 0.0, 1.0)), mix(color, blue, clamp(vShift, 0.0, 1.0)), vShift >= 0.0);
  let tail = mix(shifted, vec3f(.14, .39, .87), .58);
  return mix(tail, shifted, starflowAlong());
}
`;

// Catalogue stars (makeStarflowStarMaterial). vExtra carries vBright.
export const starflowStarWGSL = /* wgsl */`
${struct('StarflowStarUniforms', STAR_LAYOUT)}
@group(2) @binding(0) var<uniform> U: StarflowStarUniforms;
${VARYINGS}
${STARFLOW_VERTEX_CORE}
${STARFLOW_FRAGMENT_CORE}

@vertex fn vs(@location(0) position: vec3f, @location(1) aStar: vec3f, @location(2) aColor: vec3f, @location(3) aSize: f32) -> VOut {
  let vColor = aColor;
  let mv = object.modelViewMatrix * vec4f(aStar, 1.0);
  let dist = length(mv.xyz);
  let discPx = 1.2e7 * aSize * U.uProj / max(dist, 1.0);
  let size = clamp(max(1.8 + aSize * 0.55, discPx), 1.8, 28.0) * U.uPixelRatio;
  let vBright = clamp(2.2e10 / max(dist, 1.0), 0.42, 1.0)
    * (1.0 - smoothstep(7.5e10, 9.2e10, dist));
  starflowVertex(position, mv.xyz, size, aStar * 1e-9, .78, 1.0);
  return packVaryings(vColor, vBright);
}

fn fragmentColor(in: VOut) -> vec4f {
  unpackVaryings(in);
  let vColor = in.vColor;
  let vBright = in.vExtra;
  let r = length(vSeg) / vHalf;
  let point = 1.0 - smoothstep(.15, 1.0, r);
  let a = mix(point, trailLight(), smoothstep(.0, 6.0, vLen));
  if (a < .001) { discard; }
  let c = starflowShift(vColor) * (1.0 + .5 * max(0.0, 1.0 - r));
  return vec4f(c, 1.0) * a * vBright * vEnergy * (1.0 - U.uDim) * U.uSky;
}
${webglWindowFragmentWGSL()}
`;

// Galactic backdrop (makeStarflowBackdropMaterial). vExtra carries vAlpha.
export const starflowBackdropWGSL = /* wgsl */`
${struct('StarflowBackdropUniforms', BACKDROP_LAYOUT)}
@group(2) @binding(0) var<uniform> U: StarflowBackdropUniforms;
${VARYINGS}
${STARFLOW_VERTEX_CORE}
${STARFLOW_FRAGMENT_CORE}

// Integral of a unit-height tent, in units of its radius. Its 2D product
// has the same total energy as the original radial smoothstep when the
// radius is scaled by sqrt(pi * 0.343). Integrating the pixel footprint
// keeps a one-pixel star visible between projection jitter samples.
fn tentIntegral(x: vec2f) -> vec2f {
  let tail = 0.5 * pow(max(vec2f(0.0), 1.0 - abs(x)), vec2f(2.0));
  return select(tail, 1.0 - tail, x >= vec2f(0.0));
}

@vertex fn vs(@location(0) position: vec3f, @location(1) aStar: vec3f, @location(2) aColor: vec3f, @location(3) aSize: f32, @location(4) aAlpha: f32, @location(5) aDistant: f32) -> VOut {
  let vColor = aColor;
  let vAlpha = aAlpha;
  var view = (object.modelViewMatrix * vec4f(aStar, 1.0 - aDistant)).xyz;
  if (aDistant > .5) { view *= 7e10; }
  starflowVertex(position, view, aSize, aStar * mix(3.7e-8, 41.0, aDistant), mix(.18, 1.0, aDistant), 1.0 - aDistant);
  return packVaryings(vColor, vAlpha);
}

fn fragmentColor(in: VOut) -> vec4f {
  unpackVaryings(in);
  let vColor = in.vColor;
  let vAlpha = in.vExtra;
  let point = 1.0 - smoothstep(.1, 1.0, length(vSeg) / vHalf);
  var a = mix(point, trailLight(), smoothstep(.0, 6.0, vLen));
  if (integrateBackdropStars && vLen < 0.001) {
    let pixel = U.uViewport / frame.viewport.zw;
    let radius = 1.0381 * vHalf;
    let area = (tentIntegral((vSeg + 0.5 * pixel) / radius)
      - tentIntegral((vSeg - 0.5 * pixel) / radius)) * radius / pixel;
    a = area.x * area.y;
  }
  if (a < .001) { discard; }
  return vec4f(starflowShift(vColor) * 0.78,
    a * vAlpha * pow(vEnergy, 1.5) * (1.0 - U.uDim) * U.uSky);
}
${webglWindowFragmentWGSL()}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

// transparent, depthWrite false, depthTest true, FrontSide, additive.
const STATE = { depthTest: true, depthWrite: false, cullMode: 'back', blend: ADDITIVE };

/** Catalogue-star starflow material (galaxy.js nearStarsMesh). Idempotent. */
export function portStarflowStar(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: starflowStarWGSL,
    layout: STAR_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aStar'], ['aColor'], ['aSize']],
    phase: 'transparent',
    state: STATE,
    castShadow: false,
  };
}

/** Galactic-backdrop starflow material (galaxy.js backdropMesh). Idempotent. */
export function portStarflowBackdrop(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: starflowBackdropWGSL,
    temporalConstants: { integrateBackdropStars: 1 },
    layout: BACKDROP_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aStar'], ['aColor'], ['aSize'], ['aAlpha'], ['aDistant']],
    phase: 'transparent',
    state: STATE,
    castShadow: false,
  };
}
