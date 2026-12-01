// Line-for-line WGSL translations of the two instanced particle ShaderMaterials
// in src/surface/fx.js (createParticleBatch: fx_lit and fx_add).
// Source: the programs WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/fx-fx_lit-256.active.*,
// fx-fx_add-257.active.*). Logarithmic depth lines are dropped (reversed depth,
// see ../wgsl-mesh.js). Both #include <tonemapping_fragment> (empty) and
// #include <colorspace_fragment> (identity linearToOutputTexel) are no-ops
// when drawing into the linear HDR scene target.
//
// Translation notes:
// - Geometry is THREE.InstancedBufferGeometry with plain `position` (vec3f) and
//   four per-instance Float32 attributes (`aPos`, `aAxis`, `aCol`, `aMisc`).
// - GLSL `mod(f, uAtlas.x)` becomes `glslMod(f, U.uAtlas.x) = x - y * floor(x / y)`.
// - GLSL `sl > 1e-3 ? side / sl : camR` uses `if/else` to avoid evaluating `side / 0`.
// - CustomBlending factors from src/surface/fx.js are copied verbatim into
//   GPUBlendState (alpha srcFactor is 'zero', dstFactor 'one').

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const ATTRIBUTES = [['position'], ['aPos'], ['aAxis'], ['aCol'], ['aMisc']];
const TEXTURES = [{ binding: 1, uniform: 'uTex', kind: '2d', sampler: { binding: 2 } }];

const LIT_LAYOUT = [
  ['uAtlas', 'vec2f'],
  ['uPx', 'f32'],
  ['uSun', 'vec3f'],
  ['uSunDir', 'vec3f'],
  ['uAmbLo', 'vec3f'],
  ['uAmbHi', 'vec3f'],
  ['uUpDir', 'vec3f'],
];

const ADD_LAYOUT = [
  ['uAtlas', 'vec2f'],
  ['uPx', 'f32'],
];

const PARTICLE_COMMON_WGSL = /* wgsl */`
@group(2) @binding(1) var uTex: texture_2d<f32>;
@group(2) @binding(2) var uTexSampler: sampler;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vCol: vec4f,
  @location(2) vOff: vec3f,
  @location(3) vToCam: vec3f,
  @location(4) vInfo: vec3f,
  @location(5) vT: vec3f,
  @location(6) vB: vec3f,
}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) aPos: vec4f,
  @location(2) aAxis: vec4f,
  @location(3) aCol: vec4f,
  @location(4) aMisc: vec4f,
) -> VOut {
  let c = position.xy;
  let center = aPos.xyz;
  let size = aPos.w;
  let mode = aMisc.y;
  let camR = vec3f(frame.viewMatrix[0][0], frame.viewMatrix[1][0], frame.viewMatrix[2][0]);
  let camU = vec3f(frame.viewMatrix[0][1], frame.viewMatrix[1][1], frame.viewMatrix[2][1]);
  var toCam = frame.cameraPosition - center;
  let dist = length(toCam);
  toCam /= max(dist, 1e-4);
  let sn = sin(aAxis.w);
  let cs = cos(aAxis.w);
  let rc = vec2f(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  var off: vec3f;
  var vT: vec3f;
  var vB: vec3f;
  var comp = 1.0;
  if (mode < 0.5) {
    off = (camR * rc.x + camU * rc.y) * size;
    vT = camR * cs + camU * sn;
    vB = camU * cs - camR * sn;
  } else if (mode < 1.5) {
    let len = length(aAxis.xyz);
    let d = aAxis.xyz / max(len, 1e-5);
    var side = cross(d, toCam);
    let sl = length(side);
    if (sl > 1e-3) {
      side = side / sl;
    } else {
      side = camR;
    }
    var w = max(size, dist * U.uPx * 1.4);
    comp = size / w;
    if (aMisc.w > 1.5) {
      w = min(w, dist * U.uPx * aMisc.w);
    }
    off = d * (c.x * max(len, w)) + side * (c.y * w);
    vT = d;
    vB = side;
  } else {
    let n = normalize(aAxis.xyz);
    let t = normalize(select(cross(vec3f(0.0, 1.0, 0.0), n), cross(n, vec3f(1.0, 0.0, 0.0)), abs(n.y) > 0.9));
    let b = cross(n, t);
    off = (t * rc.x + b * rc.y) * size;
    vT = t * cs + b * sn;
    vB = b * cs - t * sn;
  }
  let mv = frame.viewMatrix * vec4f(center + off, 1.0);
  var out: VOut;
  out.position = frame.projectionMatrix * mv;
  let f = floor(aMisc.x + 0.5);
  let col = glslMod(f, U.uAtlas.x);
  let row = floor(f / U.uAtlas.x);
  out.vUv = (vec2f(col, row) + c + vec2f(0.5)) / U.uAtlas;
  out.vCol = vec4f(aCol.rgb * comp, aCol.a);
  out.vOff = off / max(size, 1e-4);
  out.vToCam = toCam;
  out.vInfo = vec3f(mv.z, aMisc.z, aMisc.w);
  out.vT = vT;
  out.vB = vB;
  return out;
}
`;

export const surfaceFxLitWGSL = /* wgsl */`
${struct('SurfaceFxLitUniforms', LIT_LAYOUT)}
@group(2) @binding(0) var<uniform> U: SurfaceFxLitUniforms;
${PARTICLE_COMMON_WGSL}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = textureSample(uTex, uTexSampler, in.vUv);
  let er = in.vInfo.y * 0.45;
  var a = smoothstep(er, er + select(0.6, 0.38, in.vInfo.z > 1.5), t.a) * in.vCol.a;
  a *= smoothstep(0.15, 0.85, -in.vInfo.x);
  if (a < 0.004) { discard; }
  let V = normalize(in.vToCam);
  let q = in.vOff * 2.0;
  let r2 = min(dot(q, q), 1.0);
  let Ns = q + V * (sqrt(1.0 - r2) * 0.9 + 0.05);
  let tn = t.rg * 2.0 - vec2f(1.0);
  let Nb = in.vT * tn.x + in.vB * tn.y + V * sqrt(max(1.0 - dot(tn, tn), 0.0));
  let N = normalize(Ns * 0.55 + Nb);
  let wrap = clamp((dot(N, U.uSunDir) + 0.45) / 1.45, 0.0, 1.0);
  let back = pow(clamp(dot(-V, U.uSunDir), 0.0, 1.0), 5.0);
  let thin = 1.0 - t.b * smoothstep(0.0, 0.5, a);
  let hot = step(1.5, in.vInfo.z);
  let shade = in.vInfo.z - 2.0 * hot;
  let sun = U.uSun * (wrap * wrap * 0.85 + back * (0.15 + 1.3 * thin)) * shade;
  let amb = mix(U.uAmbLo, U.uAmbHi, dot(N, U.uUpDir) * 0.5 + 0.5) * (1.0 - 0.35 * t.b);
  var col = in.vCol.rgb * (amb + sun);
  if (hot > 0.5) {
    let lump = clamp(dot(tn, vec2f(0.6, 0.8)) * 0.6 + 0.5, 0.0, 1.0);
    let core = t.b * t.b * smoothstep(0.15, 0.9, t.a);
    let fire = in.vCol.rgb * (0.10 + 1.7 * core) * (0.45 + 1.1 * lump);
    col = vec3f(0.045, 0.042, 0.04) * (amb + sun) + fire;
  }
  return vec4f(col * a, a);
}
`;

export const surfaceFxAddWGSL = /* wgsl */`
${struct('SurfaceFxAddUniforms', ADD_LAYOUT)}
@group(2) @binding(0) var<uniform> U: SurfaceFxAddUniforms;
${PARTICLE_COMMON_WGSL}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let t = textureSample(uTex, uTexSampler, in.vUv).r;
  let k = t * in.vCol.a;
  if (k < 0.002) { discard; }
  return vec4f(in.vCol.rgb * k, 1.0);
}
`;

// Exact WebGL CustomBlending mappings from createParticleBatch in src/surface/fx.js:
//   blendEquation: AddEquation
//   blendSrc: OneFactor
//   blendDst: lit ? OneMinusSrcAlphaFactor : OneFactor
//   blendSrcAlpha: ZeroFactor
//   blendDstAlpha: OneFactor
const BLEND_LIT = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

const BLEND_ADD = {
  color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

/** Surface particle batch (fx_lit / fx_add): DoubleSide, depth-tested, no depth write, custom blending. */
export function portSurfaceFx(material, { lit = false } = {}) {
  material.userData.wgslWorld = {
    code: lit ? surfaceFxLitWGSL : surfaceFxAddWGSL,
    layout: lit ? LIT_LAYOUT : ADD_LAYOUT,
    uniforms: material.uniforms,
    attributes: ATTRIBUTES,
    textures: TEXTURES,
    phase: 'transparent',
    state: {
      depthTest: true,
      depthWrite: false,
      cullMode: 'none',
      blend: lit ? BLEND_LIT : BLEND_ADD,
    },
    castShadow: false,
  };
}
