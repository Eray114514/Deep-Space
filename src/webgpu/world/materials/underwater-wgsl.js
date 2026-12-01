// Line-for-line WGSL translation of the underwater god-ray shafts ShaderMaterial
// in src/underwater.js (UnderwaterSystem.shaftMat).
// Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/underwater-shaft-253.active.*).
// Logarithmic depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Note on UnderwaterSystem.snowMat and UnderwaterSystem.sprayMat:
// Both render on THREE.Points using variable gl_PointSize (1.2..6.8 px and
// 1.5..42.0 px) and gl_PointCoord. WgslWorldRenderer currently skips non-Mesh
// objects (`!object.isMesh`) and WebGPU point-list primitives are fixed 1x1 px
// without gl_PointSize/gl_PointCoord, so those two remain unported until the
// renderer supports point-sprite expansion (or the geometry is converted to
// instanced quads).
//
// Translation notes:
// - shaftMat uses DoubleSide, depthTest true, depthWrite false, and three's
//   non-premultiplied AdditiveBlending (`blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE)`).

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const SHAFT_LAYOUT = [
  ['uTime', 'f32'],
  ['uColor', 'vec3f'],
  ['uStrength', 'f32'],
];

export const underwaterShaftWGSL = /* wgsl */`
${struct('UnderwaterShaftUniforms', SHAFT_LAYOUT)}
@group(2) @binding(0) var<uniform> U: UnderwaterShaftUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vSeed: f32,
  @location(2) vDistFade: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
  @location(2) aSeed: f32,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  out.vSeed = aSeed;
  var p = position;
  // Gentle horizontal wave refraction sway near the top of each shaft
  p.x += sin(U.uTime * 0.85 + aSeed + uv.y * 2.4) * 0.65 * uv.y;
  p.z += cos(U.uTime * 0.72 + aSeed * 1.4 - uv.y * 2.0) * 0.65 * uv.y;
  let mvPosition = object.modelViewMatrix * vec4f(p, 1.0);
  let d = length(mvPosition.xyz);
  out.vDistFade = smoothstep(2.0, 5.5, d) * (1.0 - smoothstep(20.0, 34.0, d));
  out.position = frame.projectionMatrix * mvPosition;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  // Soft horizontal beam envelope with animated multi-ribbon wave modulation
  let xEdge = sin(in.vUv.x * 3.14159265);
  let beam = pow(max(xEdge, 0.0), 2.2);
  let ribbon = 0.55 + 0.45 * sin(in.vUv.x * 11.0 + U.uTime * 1.4 + in.vSeed * 2.0)
    * cos(in.vUv.x * 6.5 - U.uTime * 0.95 + in.vSeed);
  // Brightest toward surface (vUv.y -> 1), tapering softly downward & fading at top cap
  let vert = smoothstep(0.0, 0.68, in.vUv.y) * (1.0 - smoothstep(0.88, 1.0, in.vUv.y));
  let shimmer = 0.65 + 0.35 * sin(U.uTime * 1.15 + in.vSeed * 3.1);
  let alpha = beam * ribbon * vert * shimmer * in.vDistFade * U.uStrength * 0.24;
  if (alpha < 0.002) { discard; }
  return vec4f(U.uColor * alpha, alpha);
}
`;

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

const SHAFT_STATE = {
  depthTest: true,
  depthWrite: false,
  cullMode: 'none',
  blend: ADDITIVE,
};

/** Underwater sunlit god-ray curtains (src/underwater.js shaftMat). */
export function portUnderwaterShaft(material) {
  if (material.userData.wgslWorld) return material;
  material.userData.wgslWorld = {
    code: underwaterShaftWGSL,
    layout: SHAFT_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['uv'], ['aSeed']],
    phase: 'transparent',
    state: SHAFT_STATE,
    castShadow: false,
  };
  return material;
}
