// Line-for-line WGSL translations of the two precipitation ShaderMaterials in
// src/weather/rain.js (rain-drops and rain-splashes, InstancedBufferGeometry
// camera-facing quads sharing PHASE_GLSL and a 7x7 ground height grid packed
// in uGround[13]). Source: the programs WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/rain-drops-254.active.*,
// rain-splashes-255.active.*). Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - GLSL `mod(vec3, vec3)` becomes `glslMod3(x, y) = x - y * floor(x / y)`
//   (WGSL `%` is truncated remainder).
// - GLSL `vec +/- scalar` and `clamp(vec, scalar, scalar)` expand scalars to
//   matching vector types.
// - Both materials use DoubleSide, depthTest true, depthWrite false, and
//   three's non-premultiplied AdditiveBlending
//   (`blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE)`).
// - `sHash` amplifies 1-ULP rounding differences in its input by ~2e4 via
//   `fract((q.xx + q.yz) * q.zy)`, so `aSeed.xy * 91.7 + cyc * 0.371` uses
//   explicit `fma(aSeed.xy, vec2f(91.7), vec2f(cyc * 0.371))` to match WebGL's
//   FXC instruction contraction (same pattern as post/grade/grade-wgsl.js).
// - Per-instance attribute `aSeed` (vec4f) is bound by WgslWorldRenderer via
//   InstancedBufferGeometry / InstancedBufferAttribute at @location(1).

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const SHARED_LAYOUT = [
  ['uTime', 'f32'],
  ['uRain', 'f32'],
  ['uOffset', 'vec3f'],
  ['uSunDir', 'vec3f'],
  ['uSunCol', 'vec3f'],
  ['uAmb', 'vec3f'],
  ['uGround', 'array<vec4f, 13>'],
  ['uGroundSpan', 'f32'],
  ['uGroundValid', 'f32'],
];

const DROP_LAYOUT = [
  ...SHARED_LAYOUT,
  ['uPix', 'f32'],
  ['uVel', 'vec3f'],
  ['uBox', 'vec3f'],
];

const PHASE_WGSL = /* wgsl */`
fn wPhase(c: f32) -> f32 {
  let g = 0.72;
  return (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * c, 1.5));
}

fn groundCell(i: i32) -> f32 {
  let v = U.uGround[i / 4];
  let k = i - (i / 4) * 4;
  if (k == 0) { return v.x; }
  if (k == 1) { return v.y; }
  if (k == 2) { return v.z; }
  return v.w;
}

fn groundAt(xz: vec2f) -> f32 {
  let g = clamp((xz / U.uGroundSpan * 0.5 + vec2f(0.5)) * 6.0, vec2f(0.0), vec2f(5.999));
  let i = floor(g);
  let f = g - i;
  let a = i32(i.y) * 7 + i32(i.x);
  let h00 = groundCell(a);
  let h10 = groundCell(a + 1);
  let h01 = groundCell(a + 7);
  let h11 = groundCell(a + 8);
  return mix(mix(h00, h10, f.x), mix(h01, h11, f.x), f.y);
}
`;

/* ---- rain-drops */

export const rainDropsWGSL = /* wgsl */`
${struct('RainDropsUniforms', DROP_LAYOUT)}
@group(2) @binding(0) var<uniform> U: RainDropsUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vCol: vec3f,
  @location(1) vA: f32,
  @location(2) vUv: vec2f,
}

${PHASE_WGSL}

fn glslMod3(x: vec3f, y: vec3f) -> vec3f {
  return x - y * floor(x / y);
}

@vertex fn vs(@location(0) position: vec3f, @location(1) aSeed: vec4f) -> VOut {
  var out: VOut;
  out.vUv = position.xy;
  let sp = 0.82 + 0.36 * aSeed.w;
  let vel = U.uVel * sp;
  var p = aSeed.xyz * U.uBox + vel * U.uTime - U.uOffset;
  p = glslMod3(p + 0.5 * U.uBox, U.uBox) - 0.5 * U.uBox;
  let len = 0.03 * length(vel);
  var kill = select(0.0, 1.0, fract(aSeed.w * 7.13 + aSeed.x) > U.uRain);
  if (U.uGroundValid > 0.5 && abs(p.x) < U.uGroundSpan && abs(p.z) < U.uGroundSpan && p.y < groundAt(p.xz)) {
    kill = 1.0;
  }
  let dir = normalize(vel);
  let dist = length(p);
  let side = normalize(cross(dir, p + vec3f(1e-4)));
  let w0 = 0.005 + 0.004 * fract(aSeed.w * 3.7);
  let w = max(w0, dist * U.uPix * 0.75);
  let wp = p + dir * (len * (position.y - 0.5)) + side * (w * position.x);
  let a = (w0 / w) * smoothstep(0.7, 2.6, dist) * (1.0 - smoothstep(0.38, 0.5, dist / U.uBox.x));
  let c = dot(p / max(dist, 1e-3), U.uSunDir);
  out.vCol = U.uAmb + U.uSunCol * wPhase(c);
  out.vA = a * (0.55 + 0.45 * fract(aSeed.w * 13.3));
  out.position = select(frame.projectionMatrix * object.modelViewMatrix * vec4f(wp, 1.0), vec4f(2.0, 2.0, 2.0, 1.0), kill > 0.5);
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let x = 1.0 - abs(in.vUv.x) * 2.0;
  let e = smoothstep(0.0, 0.12, in.vUv.y) * smoothstep(1.0, 0.55, in.vUv.y);
  return vec4f(in.vCol, in.vA * x * e);
}
`;

/* ---- rain-splashes */

export const rainSplashesWGSL = /* wgsl */`
${struct('RainSplashesUniforms', SHARED_LAYOUT)}
@group(2) @binding(0) var<uniform> U: RainSplashesUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vCol: vec3f,
  @location(1) vA: f32,
  @location(2) vUv: vec2f,
  @location(3) vLife: f32,
}

${PHASE_WGSL}

fn sHash(p: vec2f) -> vec2f {
  var q = fract(p.xyx * vec3f(0.1031, 0.1030, 0.0973));
  q += vec3f(dot(q, q.yzx + vec3f(33.33)));
  return fract((q.xx + q.yz) * q.zy);
}

@vertex fn vs(@location(0) position: vec3f, @location(1) aSeed: vec4f) -> VOut {
  var out: VOut;
  out.vUv = position.xy;
  let period = 0.26 + 0.14 * aSeed.z;
  let tt = U.uTime / period + aSeed.w * 10.0;
  let cyc = floor(tt);
  let life = fract(tt);
  let r = sHash(fma(aSeed.xy, vec2f(91.7), vec2f(cyc * 0.371)));
  var rr = r - vec2f(0.5);
  rr *= vec2f(0.35) + 1.3 * abs(rr);
  let snap = floor(U.uOffset.xz / 4.0) * 4.0;
  let xz = snap + rr * 30.0 - U.uOffset.xz;
  let k = fract(aSeed.w * 5.3 + cyc * 0.17);
  let kill = select(0.0, 1.0, k > 0.45 || k > 0.2 + 0.8 * U.uRain || U.uGroundValid < 0.5);
  let p = vec3f(xz.x, groundAt(xz), xz.y);
  let sz = mix(0.04, 0.08, aSeed.z) * 0.8;
  let wd = sz * (0.7 + 1.5 * life);
  let ht = sz * (0.4 + 1.3 * sin(life * 3.14159));
  let dist = length(p);
  let side = normalize(vec3f(p.z, 0.0, -p.x) + vec3f(1e-4, 0.0, 0.0));
  let wp = p + side * (wd * position.x * 2.0) + vec3f(0.0, ht * position.y + 0.004, 0.0);
  let c = dot(p / max(dist, 1e-3), U.uSunDir);
  out.vCol = U.uAmb * 1.4 + U.uSunCol * wPhase(c) * 0.8;
  out.vA = (1.0 - life) * (1.0 - smoothstep(11.0, 15.0, dist)) * 0.75;
  out.vLife = life;
  out.position = select(frame.projectionMatrix * object.modelViewMatrix * vec4f(wp, 1.0), vec4f(2.0, 2.0, 2.0, 1.0), kill > 0.5);
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let x = in.vUv.x * 2.0;
  let y = in.vUv.y;
  // little crown: a rim arc that opens outward
  let dome = smoothstep(1.0, 0.25, length(vec2f(x * 1.15, y * 1.5)));
  let crown = dome * (0.35 + 0.65 * smoothstep(0.25, 0.75, length(vec2f(x, y * 1.4))));
  let core = smoothstep(0.5, 0.0, length(vec2f(x * 1.6, (y - 0.25) * 1.6))) * (1.0 - in.vLife);
  let a = clamp(crown * 0.5 + core * 0.8, 0.0, 1.0) * in.vA * 0.6;
  if (a < 0.003) { discard; }
  return vec4f(in.vCol, a);
}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

const STATE = { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE };

/** Rain streaks material (src/weather/rain.js): DoubleSide, AdditiveBlending, no depth write. */
export function portRainDrops(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: rainDropsWGSL,
    layout: DROP_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aSeed']],
    phase: 'transparent',
    state: STATE,
    castShadow: false,
  };
}

/** Rain ground-splash material (src/weather/rain.js): DoubleSide, AdditiveBlending, no depth write. */
export function portRainSplashes(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: rainSplashesWGSL,
    layout: SHARED_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aSeed']],
    phase: 'transparent',
    state: STATE,
    castShadow: false,
  };
}
