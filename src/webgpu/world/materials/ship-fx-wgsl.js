// Line-for-line WGSL translation of the unlit transparent barrierMaterial in
// src/halcyon/ship/fx.js. Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/ship-barrier-158.active.*). Logarithmic
// depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - GLSL `mod(x, y)` becomes `glslMod(x, y) = x - y * floor(x / y)`.
// - GLSL `clamp(vec, scalar, scalar)` expands scalar bounds to `vecNf`.
// - GLSL `hexEdge(vec2 p)` / `hexId(vec2 p)` mutate their parameter, so WGSL
//   copies `p_in` into `var p`.

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

/* ---- cargo-ramp containment field */

const BARRIER_LAYOUT = [
  ['uTime', 'f32'],
  ['uOpen', 'f32'],
];

export const shipBarrierWGSL = /* wgsl */`
${struct('ShipBarrierUniforms', BARRIER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ShipBarrierUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vN: vec3f,
  @location(2) vV: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vN = normalize(m3 * normal);
  let wp = object.modelMatrix * vec4f(position, 1.0);
  out.vV = normalize(frame.cameraPosition - wp.xyz);
  out.position = frame.projectionMatrix * frame.viewMatrix * wp;
  return out;
}

fn glslMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn hexEdge(p_in: vec2f) -> f32 {
  var p = p_in;
  p.x *= 1.1547;
  p.y += glslMod(floor(p.x), 2.0) * 0.5;
  let f = fract(p) - vec2f(0.5);
  return 0.5 - max(abs(f.x) * 1.2, abs(f.y));
}

fn hexId(p_in: vec2f) -> f32 {
  var p = p_in;
  p.x *= 1.1547;
  p.y += glslMod(floor(p.x), 2.0) * 0.5;
  let i = floor(p);
  return fract(sin(i.x * 12.9898 + i.y * 78.233) * 43758.5453);
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let uv = clamp(in.vUv, vec2f(0.0), vec2f(1.0));
  let t = glslMod(U.uTime, 64.0);

  let pc = uv * vec2f(5.0, 6.0) + vec2f(0.0, t * 0.03);
  let pf = uv * vec2f(16.0, 19.0) - vec2f(0.0, t * 0.11);
  let ec = smoothstep(0.10, 0.0, hexEdge(pc));
  let ef = smoothstep(0.06, 0.0, hexEdge(pf));
  let cellC = hexId(pc);
  let cellF = hexId(pf);
  let flick = 0.55 + 0.45 * sin(t * (1.7 + cellF * 3.1) + cellF * 31.0);
  let lattice = ec * 0.85 + ef * (0.30 + 0.45 * step(0.72, cellC)) * flick;

  let pulse = exp(-pow((fract(uv.y - t * 0.22) - 0.5) / 0.10, 2.0));
  let wash = 0.5 + 0.5 * sin(uv.y * 22.0 + uv.x * 7.0 - t * 2.1);

  let bx = min(uv.x, 1.0 - uv.x);
  let by = min(uv.y, 1.0 - uv.y);
  let rim = smoothstep(0.085, 0.0, bx) * 0.85 + smoothstep(0.05, 0.0, by) * 0.4;
  let inner = smoothstep(0.0, 0.10, bx) * smoothstep(0.0, 0.06, by);

  let f = 1.0 - clamp(abs(dot(normalize(in.vN), normalize(in.vV))), 0.0, 1.0);
  let fres = 0.28 + 0.72 * (f * f);

  var a = (lattice * 0.20 + pulse * 0.30 + wash * 0.035 + 0.022) * inner * fres
          + rim * 0.20;
  a *= U.uOpen;

  let col = mix(vec3f(0.20, 0.55, 1.0), vec3f(0.62, 0.92, 1.0), clamp(rim + pulse * 0.7, 0.0, 1.0));
  return clamp(vec4f(col * a * 2.6, a * 0.9), vec4f(0.0), vec4f(32.0));
}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

/** Cargo-ramp containment field: DoubleSide, AdditiveBlending, depth-tested, no depth write. */
export function portShipBarrier(material) {
  material.userData.wgslWorld = {
    code: shipBarrierWGSL,
    layout: BARRIER_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['normal'], ['uv']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
}
