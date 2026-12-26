// Line-for-line WGSL translation of rigMaterial in src/skydive-rig.js
// (all compiled variants: base, SAIL, GLOVE with morph targets, DIAL, WEBBING,
// and InstancedMesh variants for suspension lines and riser straps).
// Source: the programs WebGL compiled, preprocessed
// (test-results/webgpu-world/programs/rig-unnamed-78..84.active.*).
// Logarithmic depth lines are dropped (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Reuses COMMON_WGSL (../three-chunks-wgsl.js) for PI, RECIPROCAL_PI and
//   inverseTransformDirection.
// - GLOVE meshes carry morphAttributes.position and morphAttributes.normal;
//   `deformation: true` lets WgslWorldRenderer inject the morph target variant
//   at `/* world_deform_vertex */` before the custom sleeve bend runs.
// - InstancedMesh variants (`lines` and `straps`) receive `instanceMatrix` as
//   four vec4f columns after the declared vertex attributes and apply three's
//   non-uniform scale normal transform (`transformedNormal /= dot(im[i], im[i])`).
// - `straps` has `vertexColors: true` (WEBBING) on a BoxGeometry lacking a
//   `color` attribute; in WebGL, THREE.ShaderMaterial's defaultAttributeValues
//   binds `color = [1, 1, 1]` via gl.vertexAttrib3fv (not 0), so `hasColor: false`
//   preserves `tint = vec3f(1.0)` instead of reading WgslWorldRenderer's (0,0,0,1).
// - `toggleMat.side` is mutated to THREE.DoubleSide after rigMaterial() returns,
//   so `state` is exposed as a getter reading `material.side`.
// - `pow(1.0 - vdh, 5.0)` / `pow(1.0 - ndv, ...)` clamp the base to >= 0.0 to
//   avoid NaN from tiny > 1.0 normalized dot-product rounding in WGSL pow().
import * as THREE from 'three/webgpu';
import { COMMON_WGSL } from '../three-chunks-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const BASE_LAYOUT = [
  ['ink', 'vec3f'],
  ['sun', 'vec3f'],
  ['vertical', 'vec3f'],
  ['uKeyDir', 'vec3f'],
  ['uKeyRadiance', 'vec3f'],
  ['uSkyZenith', 'vec3f'],
  ['uSkyHorizon', 'vec3f'],
  ['uSkyHorizonSun', 'vec3f'],
  ['uGroundBounce', 'vec3f'],
  ['uMatParams', 'vec3f'],
  ['cloud', 'f32'],
  ['uNight', 'f32'],
  ['brakes', 'vec2f'],
  ['clock', 'f32'],
];

const GLOVE_LAYOUT = [
  ...BASE_LAYOUT,
  ['shoulderOffset', 'vec3f'],
  ['sleeveAxis', 'vec3f'],
  ['restShoulder', 'vec3f'],
];

const CLOTH_TEXTURES = [{ binding: 1, uniform: 'cloth', kind: '2d', sampler: { binding: 2 } }];
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const CODE_CACHE = new Map();

export function buildSkydiveRigWGSL({
  sail = false,
  dial = false,
  glove = false,
  webbing = false,
  useColor = false,
  instanced = false,
} = {}) {
  const key = `${+sail}|${+dial}|${+glove}|${+webbing}|${+useColor}|${+instanced}`;
  let code = CODE_CACHE.get(key);
  if (code) return code;

  const layout = glove ? GLOVE_LAYOUT : BASE_LAYOUT;
  const hasCloth = sail || dial || glove;
  const instLoc = useColor ? 4 : 3;

  const vsParams = [
    '@location(0) position: vec3f',
    '@location(1) normal: vec3f',
    '@location(2) uv: vec2f',
    ...(useColor ? ['@location(3) color: vec3f'] : []),
    ...(instanced ? [
      `@location(${instLoc}) im0: vec4f`,
      `@location(${instLoc + 1}) im1: vec4f`,
      `@location(${instLoc + 2}) im2: vec4f`,
      `@location(${instLoc + 3}) im3: vec4f`,
    ] : []),
  ].join(',\n  ');

  code = COMMON_WGSL + /* wgsl */`
${struct('SkydiveRigUniforms', layout)}
@group(2) @binding(0) var<uniform> U: SkydiveRigUniforms;
${hasCloth ? /* wgsl */`
@group(2) @binding(1) var cloth: texture_2d<f32>;
@group(2) @binding(2) var clothSampler: sampler;
` : ''}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) nW: vec3f,
  @location(1) tint: vec3f,
  @location(2) pLocal: vec3f,
  @location(3) eyeW: vec3f,
  @location(4) tex: vec2f,
}
${glove ? /* wgsl */`
// Rotate a complete cross section from its rest axis onto the new
// centreline tangent. This preserves both sleeve thickness and lighting.
fn turnSection(v: vec3f, tangent: vec3f) -> vec3f {
  let k = cross(U.sleeveAxis, tangent);
  return v + cross(k, v) + cross(k, cross(k, v)) / max(0.0001, 1.0 + dot(U.sleeveAxis, tangent));
}
` : ''}
@vertex fn vs(
  ${vsParams},
) -> VOut {
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
${glove ? /* wgsl */`
  if (uv.x > 0.082) {
    let wrist = vec3f(0.0, 0.0, 0.022);
    let end = length(U.restShoulder - wrist);
    let t = clamp((uv.x - 0.082) / (end - 0.082), 0.0, 1.0);
    let start = wrist + U.sleeveAxis * 0.082;
    let elbow = wrist + U.sleeveAxis * 0.28;
    let shoulder = U.restShoulder + U.shoulderOffset;
    let a = mix(start, elbow, t);
    let b = mix(elbow, shoulder, t);
    let tangent = normalize(b - a);
    let radial = transformed - wrist - U.sleeveAxis * uv.x;
    transformed = mix(a, b, t) + turnSection(radial, tangent);
    objectNormal = turnSection(objectNormal, tangent);
  }
` : ''}
  var out: VOut;
  out.tex = uv;
  out.pLocal = position;
  out.tint = ${useColor ? 'color' : 'vec3f(1.0)'};
${sail ? /* wgsl */`
  let tail = smoothstep(0.65, 1.0, 1.0 - uv.y);
  let brake = mix(U.brakes.x, U.brakes.y, smoothstep(0.45, 0.55, uv.x));
  transformed.y += tail * (-brake * 0.46 + 0.022 * sin(U.clock * 7.0 + position.x * 4.0));
` : ''}
  var transformedNormal = objectNormal;
${instanced ? /* wgsl */`
  let instanceMatrix = mat4x4f(im0, im1, im2, im3);
  let im = mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
  transformedNormal /= vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  transformedNormal = im * transformedNormal;
` : ''}
  transformedNormal = object.normalMatrix * transformedNormal;
  var mvPosition = vec4f(transformed, 1.0);
${instanced ? /* wgsl */`
  mvPosition = instanceMatrix * mvPosition;
` : ''}
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.nW = inverseTransformDirection(normalize(transformedNormal), frame.viewMatrix);
  out.eyeW = (vec4f(-mvPosition.xyz, 0.0) * frame.viewMatrix).xyz;
  return out;
}

fn sampleSkyDome(d: vec3f) -> vec3f {
  let elev = dot(d, U.vertical);
  let sunAz = pow(max(dot(d, U.sun), 0.0), 2.0);
  let hor = mix(U.uSkyHorizon, U.uSkyHorizonSun, sunAz);
  if (elev >= 0.0) {
    return mix(hor, U.uSkyZenith, pow(clamp(elev, 0.0, 1.0), 0.58));
  }
  return mix(U.uGroundBounce, hor, exp(elev * 8.0) * 0.36);
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var N = normalize(in.nW) * select(-1.0, 1.0, frontFacing);
  let V = normalize(in.eyeW);
  let L = normalize(U.uKeyDir);
  let H = normalize(L + V);

  var base = U.ink * in.tint;
  let metal = U.uMatParams.x;
  var rough = U.uMatParams.y;
  var sheenAmt = U.uMatParams.z;
  var ao = 1.0;
${dial ? /* wgsl */`
  let dialTex = textureSample(cloth, clothSampler, in.tex).rgb;
  base *= dialTex;
  rough = 0.14;
` : ''}
${sail ? /* wgsl */`
  base *= textureSample(cloth, clothSampler, in.tex).rgb;
  let weave = in.tex * vec2f(940.0, 325.0);
  let thread = smoothstep(vec2f(0.72), vec2f(0.99), cos(6.28318 * weave));
  base *= 1.0 - 0.072 * dot(thread, vec2f(1.0) - smoothstep(vec2f(0.17), vec2f(0.55), fwidth(weave)));
  let bay = fract(in.tex.x * 9.0 + 0.5) - 0.5;
  let tab = min(abs(in.tex.y - 0.84), abs(in.tex.y - 0.30));
  let tension = exp(-13.0 * abs(bay) - 9.0 * tab);
  base *= 1.0 + 0.16 * tension * sin(83.0 * abs(bay) - 62.0 * tab);
  rough = 0.56;
  sheenAmt = 0.32;
` : ''}
${glove ? /* wgsl */`
  // The grain stays on the cut as the glove closes. Rebuild the tangent
  // frame from the bent surface, with a bounded scale near the silhouette.
  let lock = smoothstep(13.0, 20.0, in.tint.r);
  let leather = (1.0 - smoothstep(.001, .008, in.tex.x)) * (1.0 - lock);
  let patternUV = (in.pLocal.xz + in.pLocal.yy * vec2f(.63, -.8)) * 3.1;
  let scan = textureSample(cloth, clothSampler, patternUV);
  let relief = (mix(scan.rg, scan.ba, leather) * 2.0 - 1.0) * (1.0 - lock);
  let across = cross(dpdy(-in.eyeW), N);
  let down = cross(N, dpdx(-in.eyeW));
  let dx = dpdx(patternUV);
  let dy = dpdy(patternUV);
  let T = across * dx.x + down * dy.x;
  let B = across * dx.y + down * dy.y;
  let scale = inverseSqrt(max(max(dot(T,T), dot(B,B)), 1e-20));
  N = normalize(N + (T * relief.x + B * relief.y) * scale * 1.22);
  var grain = clamp(relief.x - .73 * relief.y, -.44, .44);
  let twill = sin(630.0 * patternUV.x + 332.0 * patternUV.y);
  grain += .21 * twill * (1.0 - smoothstep(.0012, .005, length(fwidth(patternUV)))) * smoothstep(.046, .065, in.tex.x);
  let inset = smoothstep(5.5, 9.0, in.tint.r);
  // Past the cuff it is the suit's own cloth, but for the band sewn on it.
  let sleeve = smoothstep(.066, .069, in.tex.x)
    * (1.0 - smoothstep(.1195, .1210, in.tex.x) * (1.0 - smoothstep(.1590, .1605, in.tex.x)));
  base = mix(base, vec3f(.181, .189, .194) * in.tint.g / 4.56, sleeve);
  base *= vec3f(1.13, 1.06, .94) * (1.0 + grain * .69);
  rough = clamp(mix(.84, .61 - .12 * inset, leather) - .42 * lock + .35 * grain, .34, .94);
  sheenAmt = mix(.49, .24, leather) * (1.0 - lock);
  let gap = (in.tex.x - .082) / .014;
  let cuffCrease = 1.0 - .24 * exp(-gap * gap);
  ao = clamp(cuffCrease * (.78 + .22 * (dot(N, U.vertical) * .5 + .5)), .45, 1.0);
` : ''}
${webbing ? /* wgsl */`
  let rib = sin(in.pLocal.x * 1600.0 + in.pLocal.y * 1600.0) * 0.045;
  base *= 1.0 + rib * (1.0 - smoothstep(0.0008, 0.004, length(fwidth(in.pLocal))));
  rough = 0.86;
  sheenAmt = 0.30;
` : ''}
  // Cloud immersion softens direct sunlight into isotropic in-cloud radiance
  let cloudRadi = (U.uSkyHorizon * 0.72 + U.uSkyZenith * 0.28) * 1.15;
  let keyRad = U.uKeyRadiance * (1.0 - U.cloud * 0.84);

  let ndl = max(dot(N, L), 0.0);
  let ndv = max(dot(N, V), 0.001);
  let ndh = max(dot(N, H), 0.0);
  let vdh = max(dot(V, H), 0.0);

  // GGX Microfacet Direct BRDF
  let a = max(0.045, rough * rough);
  let a2 = a * a;
  let dDenom = ndh * ndh * (a2 - 1.0) + 1.0;
  let D = a2 / max(PI * dDenom * dDenom, 1e-5);
  let k = rough + 1.0;
  let kG = (k * k) * 0.125;
  let G = (ndv / (ndv * (1.0 - kG) + kG)) * (ndl / (ndl * (1.0 - kG) + kG));
  let F0 = mix(vec3f(0.04), base, metal);
  let F = F0 + (vec3f(1.0) - F0) * pow(max(1.0 - vdh, 0.0), 5.0);
  let specDirect = (D * G * F) / max(4.0 * ndv * ndl, 1e-4);

  // Energy-conserving diffuse + subtle wrap for cloth microfibers
  let kD = (vec3f(1.0) - F) * (1.0 - metal);
  let wrapDiff = max((dot(N, L) + 0.12 * sheenAmt) / (1.0 + 0.12 * sheenAmt), 0.0);
  let direct = (kD * base * RECIPROCAL_PI * wrapDiff + specDirect * ndl) * keyRad;

  // Directional Sky/Ground Hemisphere Indirect Diffuse + Specular IBL
  let skyDiffuse = mix(sampleSkyDome(N), cloudRadi, U.cloud * 0.78);
  let R = reflect(-V, N);
  let envRefl = mix(sampleSkyDome(mix(R, N, rough * rough * 0.7)), cloudRadi, U.cloud * 0.78);
  let Fenv = F0 + (max(vec3f(1.0 - rough), F0) - F0) * pow(max(1.0 - ndv, 0.0), 5.0);
  // @lighting exportMaterial((frame.viewMatrix * vec4f(N,0)).xyz, rough, metal, base);
  // @lighting lightingEnvironment = packRadiance(envRefl * Fenv * mix(0.85, 0.22, rough) * ao);
  let indirect = (kD * base * skyDiffuse * 0.82 + envRefl * Fenv * mix(0.85, 0.22, rough)) * ao;

  // Cloth microfiber grazing sheen (Charlie-inspired rim scatter)
  let grazing = pow(max(1.0 - ndv, 0.0), 3.2);
  let sheenTint = mix(base, vec3f(1.0), 0.35);
  let clothSheen = sheenTint * (skyDiffuse * 0.55 + keyRad * (0.14 + 0.28 * max(dot(V, -L), 0.0)))
    * grazing * sheenAmt * ao * 0.45;

  var color = direct + indirect + clothSheen;
${sail ? /* wgsl */`
  // Ripstop nylon backlit subsurface transmission driven strictly by live sun/moon radiance
  let backSun = 0.22 + 0.58 * max(-dot(N, L), 0.0) + 0.25 * pow(max(dot(V, -L), 0.0), 3.0);
  color += base * keyRad * vec3f(1.08, 0.96, 0.82) * backSun * 0.36;
` : ''}
${dial ? /* wgsl */`
  // Subtle sapphire glass specular reflection + luminous tritium dial markings at night
  let glassFres = 0.04 + 0.96 * pow(max(1.0 - ndv, 0.0), 5.0);
  color += sampleSkyDome(R) * glassFres * 0.65;
  let tickGlow = smoothstep(0.45, 0.85, dot(dialTex, vec3f(0.3, 0.5, 0.2)));
  color += dialTex * vec3f(0.55, 0.92, 0.78) * tickGlow * U.uNight * 0.28;
` : ''}
  return vec4f(max(color, vec3f(0.0)), 1.0);
}
`;
  CODE_CACHE.set(key, code);
  return code;
}

/** Skydive harness / canopy / gloves / altimeter material (src/skydive-rig.js rigMaterial). */
export function portSkydiveRig(material, { instanced = false, hasColor = true } = {}) {
  const defs = material.defines || {};
  const sail = Boolean(defs.SAIL);
  const dial = Boolean(defs.DIAL);
  const glove = Boolean(defs.GLOVE);
  const webbing = Boolean(defs.WEBBING);
  const useColor = Boolean(material.vertexColors) && hasColor;
  const attributes = useColor ? [['position'], ['normal'], ['uv'], ['color']] : [['position'], ['normal'], ['uv']];
  material.userData.wgslWorld = {
    code: buildSkydiveRigWGSL({ sail, dial, glove, webbing, useColor, instanced }),
    layout: glove ? GLOVE_LAYOUT : BASE_LAYOUT,
    uniforms: material.uniforms,
    attributes,
    textures: sail || dial || glove ? CLOTH_TEXTURES : [],
    deformation: glove,
    phase: 'opaque',
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
      };
    },
    castShadow: false,
  };
  return material;
}
