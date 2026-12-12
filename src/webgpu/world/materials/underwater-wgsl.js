// Line-for-line WGSL translations of the ShaderMaterials in src/underwater.js
// (UnderwaterSystem): the god-ray shafts (shaftMat), the marine snow and
// micro-bubbles (snowMat) and the surface skim spray (sprayMat).
// Source: the programs WebGL compiled, preprocessed (test-results/webgpu-world/
// programs/underwater-{shaft-253,snow-254,spray-256}.active.*).
// Logarithmic depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - shaftMat uses DoubleSide, depthTest true, depthWrite false, and three's
//   non-premultiplied AdditiveBlending (`blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE)`).
// - snowMat and sprayMat draw THREE.Points: `pointSprites: true`; gl_PointSize
//   goes through worldPointSprite (same [1, ALIASED_POINT_SIZE_RANGE] clamp)
//   and gl_PointCoord is the sprite's pointCoord (upper-left origin).
// - GLSL mod(x, y) is x - y * floor(x / y); WGSL `%` truncates, so glslMod
//   spells the GLSL definition out.
// - snowMat: AdditiveBlending as above; sprayMat: NormalBlending
//   (`blendFuncSeparate(SRC_ALPHA, ONE_MINUS_SRC_ALPHA, ONE, ONE_MINUS_SRC_ALPHA)`,
//   the renderer's 'alpha' shorthand). Both depthTest true, depthWrite false.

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

const SNOW_LAYOUT = [
  ['uTime', 'f32'],
  ['uOpacity', 'f32'],
  ['uPixelRatio', 'f32'],
  ['uBiolumGlow', 'f32'],
  ['uBox', 'vec3f'],
  ['uScroll', 'vec3f'],
  ['uUp', 'vec3f'],
  ['uRight', 'vec3f'],
  ['uForward', 'vec3f'],
  ['uColor', 'vec3f'],
  ['uBiolumColor', 'vec3f'],
];

export const underwaterSnowWGSL = /* wgsl */`
${struct('UnderwaterSnowUniforms', SNOW_LAYOUT)}
@group(2) @binding(0) var<uniform> U: UnderwaterSnowUniforms;

fn glslMod(x: vec3f, y: vec3f) -> vec3f { return x - y * floor(x / y); }

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) pointCoord: vec2f,
  @location(1) vAlpha: f32,
  @location(2) vBubble: f32,
  @location(3) vSpark: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) aMeta: vec4f,
  @builtin(vertex_index) vertex: u32,
) -> VOut {
  var out: VOut;
  var p = position - U.uScroll;
  // Bubbles rise gently along local up; marine snow sways lazily in current
  p.y += U.uTime * aMeta.w * mix(0.22, 1.0, aMeta.y);
  p.x += sin(U.uTime * 0.65 + aMeta.z) * 0.42;
  p.z += cos(U.uTime * 0.52 + aMeta.z * 1.37) * 0.42;
  // Wrap toroidally inside camera-local cube
  p = glslMod(p + U.uBox * 0.5, U.uBox) - U.uBox * 0.5;
  let worldOffset = U.uRight * p.x + U.uUp * p.y + U.uForward * p.z;
  let mvPosition = object.modelViewMatrix * vec4f(worldOffset, 1.0);
  let dist = max(length(mvPosition.xyz), 0.6);
  let edgeFade = smoothstep(2.4, 5.2, dist) * (1.0 - smoothstep(U.uBox.x * 0.34, U.uBox.x * 0.49, dist));
  let pulse = 0.72 + 0.28 * sin(U.uTime * 2.2 + aMeta.z * 3.1);
  out.vAlpha = edgeFade * U.uOpacity * pulse;
  out.vBubble = aMeta.y;
  out.vSpark = fract(aMeta.z * 1.713);
  let pointSize = clamp(aMeta.x * U.uPixelRatio * (11.5 / dist), 1.2, 6.8);
  let sprite = worldPointSprite(frame.projectionMatrix * mvPosition, pointSize, vertex);
  out.position = sprite.position;
  out.pointCoord = sprite.pointCoord;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let uv = in.pointCoord * 2.0 - 1.0;
  let r2 = dot(uv, uv);
  if (r2 > 1.0) { discard; }
  let r = sqrt(r2);
  // Micro-bubbles have a crisp specular rim + bright off-center glint;
  // marine snow is a soft bokeh mote.
  let mote = exp(-r2 * 3.8);
  let rim = smoothstep(0.42, 0.88, r) * (1.0 - smoothstep(0.88, 1.0, r));
  let spec = exp(-dot(uv - vec2f(-0.32, -0.34), uv - vec2f(-0.32, -0.34)) * 18.0);
  let shape = mix(mote * 0.62, rim * 0.68 + spec * 0.95 + mote * 0.22, in.vBubble);
  let bioSelect = smoothstep(0.45, 0.9, in.vSpark) * U.uBiolumGlow;
  let col = mix(U.uColor, U.uBiolumColor * 1.65, vec3f(clamp(bioSelect, 0.0, 1.0)));
  let alpha = shape * in.vAlpha * mix(0.65, 1.25, bioSelect);
  if (alpha < 0.004) { discard; }
  return vec4f(col * alpha, alpha);
}
`;

const SNOW_STATE = {
  depthTest: true,
  depthWrite: false,
  cullMode: 'none',
  blend: ADDITIVE,
};

/** Underwater marine snow and rising micro-bubbles (src/underwater.js snowMat). */
export function portUnderwaterSnow(material) {
  if (material.userData.wgslWorld) return material;
  material.userData.wgslWorld = {
    code: underwaterSnowWGSL,
    layout: SNOW_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aMeta']],
    pointSprites: true,
    phase: 'transparent',
    state: SNOW_STATE,
    castShadow: false,
  };
  return material;
}

const SPRAY_LAYOUT = [
  ['uColor', 'vec3f'],
  ['uPixelRatio', 'f32'],
];

export const underwaterSprayWGSL = /* wgsl */`
${struct('UnderwaterSprayUniforms', SPRAY_LAYOUT)}
@group(2) @binding(0) var<uniform> U: UnderwaterSprayUniforms;
@group(2) @binding(1) var uJet: texture_2d<f32>;
@group(2) @binding(2) var jetSampler: sampler;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) pointCoord: vec2f,
  @location(1) vLife: f32,
  @location(2) vJet: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) aLife: f32,
  @location(2) aSize: f32,
  @location(3) aVelocity: vec3f,
  @builtin(vertex_index) vertex: u32,
) -> VOut {
  var out: VOut;
  out.vLife = aLife;
  let vel = (object.modelViewMatrix * vec4f(aVelocity, 0.0)).xy;
  let shear = fract(aSize * 17.73) - 0.5;
  out.vJet = normalize(vec2f(vel.x, -vel.y) + shear * vel.yx + vec2f(0.0, 0.001));
  let mvPosition = object.modelViewMatrix * vec4f(position, 1.0);
  let dist = max(length(mvPosition.xyz), 0.5);
  let pointSize = select(0.0, clamp(aSize * U.uPixelRatio * (600.0 / dist), 1.35, 155.0), aLife > 0.001);
  let sprite = worldPointSprite(frame.projectionMatrix * mvPosition, pointSize, vertex);
  out.position = sprite.position;
  out.pointCoord = sprite.pointCoord;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let uv = in.pointCoord * 2.0 - 1.0;
  let sampleUV = vec2f(dot(uv, vec2f(in.vJet.y, -in.vJet.x)), dot(uv, in.vJet));
  let alpha = textureSample(uJet, jetSampler, 0.5 + 0.5 * sampleUV).r * in.vLife * 0.64;
  if (alpha < 0.004) { discard; }
  return vec4f(U.uColor, alpha);
}
`;

const SPRAY_STATE = {
  depthTest: true,
  depthWrite: false,
  cullMode: 'none',
  blend: 'alpha',
};

/** Surface skim spray and water-entry splash droplets (src/underwater.js sprayMat). */
export function portUnderwaterSpray(material) {
  if (material.userData.wgslWorld) return material;
  material.userData.wgslWorld = {
    code: underwaterSprayWGSL,
    layout: SPRAY_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position'], ['aLife'], ['aSize'], ['aVelocity']],
    textures: [{ binding: 1, uniform: 'uJet', sampler: { binding: 2 } }],
    pointSprites: true,
    phase: 'transparent',
    state: SPRAY_STATE,
    castShadow: false,
  };
  return material;
}
