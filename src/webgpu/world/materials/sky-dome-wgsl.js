// Line-for-line WGSL translation of SkyDome's ShaderMaterial in src/effects.js.
// Source: the program WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/skydome-253.active.*). Logarithmic depth
// lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - BackSide, NormalBlending (non-premultiplied -> 'alpha'), depthWrite false.
// - `depthTest` is false by default, but src/surface-weapons.js temporarily
//   toggles `skyMat.depthTest = true` when rendering the sniper scope target,
//   so `state` is exposed as a getter reflecting `material.depthTest`.
// - The atmosphere pass draws the whole sky of the main view, so a colour
//   behind it would only tint what the air really scatters. The dome is left
//   to the scope, whose picture has no such pass.
// - Placed in phase 'background' (renderOrder -7, after space-radiance -30).
// - Lives on SKY_BACKDROP_LAYER (layer 4).

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const LAYOUT = [
  ['uUp', 'vec3f'],
  ['uSunDir', 'vec3f'],
  ['uHorizon', 'vec3f'],
  ['uZenith', 'vec3f'],
  ['uSunTint', 'vec3f'],
  ['uSecondarySunDir', 'vec3f'],
  ['uSecondarySunTint', 'vec3f'],
  ['uSecondarySunEnergy', 'f32'],
  ['uAlpha', 'f32'],
  ['uHorizonOnly', 'f32'],
  ['uSunset', 'f32'],
];

export const skyDomeWGSL = /* wgsl */`
${struct('SkyDomeUniforms', LAYOUT)}
@group(2) @binding(0) var<uniform> U: SkyDomeUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vDir: vec3f,
}

@vertex fn vs(@location(0) position: vec3f) -> VOut {
  var out: VOut;
  out.vDir = normalize(position);
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  if (U.uAlpha <= 0.0) { out.position = vec4f(0.0, 0.0, 0.0, 1.0); }
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let dir = normalize(in.vDir);
  let u = dot(dir, U.uUp);
  let t = pow(clamp(1.0 - max(u, 0.0), 0.0, 1.0), 3.2);
  var col = mix(U.uZenith, U.uHorizon * 0.92, t);
  let sd = max(dot(dir, U.uSunDir), 0.0);
  let duskBand = U.uSunset * pow(clamp(1.0 - abs(u), 0.0, 1.0), 1.7);
  let forwardDusk = pow(sd, 2.2);
  let antiDusk = pow(max(dot(dir, -U.uSunDir), 0.0), 1.5);
  var dusk = mix(vec3f(0.105, 0.018, 0.075),
    vec3f(1.05, 0.13, 0.012), forwardDusk);
  dusk += vec3f(0.055, 0.014, 0.105) * antiDusk;
  col = mix(col, dusk, duskBand * 0.68);
  col += U.uSunTint * (pow(sd, 700.0) * 1.3 + pow(sd, 16.0) * 0.16);
  let sd2 = max(dot(dir, U.uSecondarySunDir), 0.0);
  col += U.uSecondarySunTint * (pow(sd2, 700.0) * 1.3
    + pow(sd2, 16.0) * 0.16) * U.uSecondarySunEnergy;
  let directional = mix(1.0, pow(1.0 - abs(u), 3.0), U.uHorizonOnly);
  let a = U.uAlpha * directional * select(1.0, max(0.0, 1.0 + u * 2.4), u < 0.0);
  return vec4f(col, clamp(a, 0.0, 1.0));
}
`;

/** SkyDome material (src/effects.js): BackSide, alpha-blended, no depth write. */
export function portSkyDome(material) {
  if (material.userData.wgslWorld) return;
  material.userData.wgslWorld = {
    code: skyDomeWGSL,
    layout: LAYOUT,
    uniforms: {
      ...material.uniforms,
      uAlpha: { get value() { return material.depthTest ? material.uniforms.uAlpha.value : 0; } },
    },
    attributes: [['position']],
    phase: 'background',
    get state() {
      return { depthTest: Boolean(material.depthTest), depthWrite: false, cullMode: 'front', blend: 'alpha' };
    },
    castShadow: false,
  };
}
