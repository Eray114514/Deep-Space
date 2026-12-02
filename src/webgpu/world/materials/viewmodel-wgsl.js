// Line-for-line WGSL translations of the first-person weapon viewmodel
// materials in:
//   - src/weapons/pac9-viewmodel.js:
//       * applyDetailShader (pac9_anodised / pac9_phosphate / pac9_polymer /
//         pac9_polymer_tan; compiled WebGL #44/#45/#46)
//       * buildRedDotLens (#51)
//       * buildMuzzleFlash (#52)
//   - src/weapons/viewmodel-kit.js:
//       * applyDetailShader (kinds 0 anodised, 1 machined, 2 polymer, -1
//         wetness-only; compiled WebGL #55/#60/#70/#71/#73)
//       * buildMuzzleFlash (unsuppressed #61, suppressed #68)
//       * buildOpticLens (dot / holo / chevron / microdot; #58)
//       * buildMagnifiedScopeDisplay (#65)
//   - src/weapons/viewmodels.js:
//       * buildTacticalLaser (#66)
//
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the PMREM chunks of
// ./three-extra-chunks-wgsl.js. Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - AdditiveBlending without premultipliedAlpha uses explicit GPUBlendState
//   matching WebGL's blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
// - Premultiplied NormalBlending (red-dot / optic lenses) uses
//   `blend: 'premultiplied'` matching blendFuncSeparate(ONE, ONE_MINUS_SRC_ALPHA,
//   ONE, ONE_MINUS_SRC_ALPHA).
// - Muzzle flash GLSL writes four reversed `smoothstep(hi, lo, x)` calls
//   (`smoothstep(reach, reach * 0.15, r)`, `smoothstep(len, 0.06, u)`,
//   `smoothstep(1.0, 0.6, r)`, `smoothstep(1.0, 0.5, r)`); translated as
//   `1.0 - smoothstep(lo, hi, x)` for WGSL validity while matching ANGLE/D3D11.
// - Tactical laser GLSL writes `pow((vUv.x - 0.5) * 5.2, 2.0)` with a negative
//   base when `vUv.x < 0.5` (undefined in GLSL ES 3.00 and WGSL); translated as
//   `cx * cx`.
// - `dBump` / `vmBump` rename GLSL local variables `dpdx` / `dpdy` (WGSL
//   built-in names) and negate `dpdy` to match GLSL bottom-up `dFdy` sign, as
//   does `getTangentFrame`.
// - PMREM `envMap` applies the RenderTargetTexture Y-flip in `envMapRotation`
//   through the shared three PMREMNode convention; live scope
//   RenderTarget textures flip V via `uFlipScopeY` when `isRenderTargetTexture`
//   is true.
// - When `viewmodel-kit.js` `applyDetailShader` chains onto a material that
//   already carries an earlier custom `onBeforeCompile` (e.g. weapons-engine.js
//   camo/wear shaders), `portViewmodelDetail` leaves `wgslWorld` untouched so
//   those unported shaders are not silently replaced; the detail WGSL snippets
//   are exported for composition once those shaders are ported.
import { webglWindowFragmentWGSL } from '../webgl-window-depth.js';
import { worldMaterialPort } from '../../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './three-extra-chunks-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};

const GET_TANGENT_FRAME_WGSL = /* wgsl */`
fn getTangentFrame(eye_pos: vec3f, surf_norm: vec3f, uv: vec2f) -> mat3x3f {
  let q0 = dpdx(eye_pos);
  let q1 = -dpdy(eye_pos);
  let st0 = dpdx(uv);
  let st1 = -dpdy(uv);
  let N = surf_norm;
  let q1perp = cross(q1, N);
  let q0perp = cross(N, q0);
  let T = q1perp * st0.x + q0perp * st1.x;
  let B = q1perp * st0.y + q0perp * st1.y;
  let det = max(dot(T, T), dot(B, B));
  let scale = select(inverseSqrt(det), 0.0, det == 0.0);
  return mat3x3f(T * scale, B * scale, N);
}
`;

/* ================================================================
 * 1. pac9-viewmodel.js — applyDetailShader (pac9-detail-0 / 1 / 2)
 * ================================================================ */

const PAC9_DETAIL_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['uKind', 'f32'],
  ['uRain', 'f32'],
  ...ENVMAP_CUBE_UV_LAYOUT,
];

const pac9DetailCodeCache = new Map();

function buildPac9DetailWGSL({ vertexColors, doubleSide }) {
  const key = `${vertexColors ? 1 : 0}|${doubleSide ? 1 : 0}`;
  const cached = pac9DetailCodeCache.get(key);
  if (cached) return cached;

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('Pac9DetailUniforms', PAC9_DETAIL_LAYOUT)}
@group(2) @binding(0) var<uniform> U: Pac9DetailUniforms;
@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${ENVMAP_CUBE_UV_WGSL}

fn dh3(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453);
}

fn dn3Streak(x: f32) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  let h0 = fract(sin(fma(2.0, 74.7, fma(i, 127.1, 311.7))) * 43758.5453);
  let h1 = fract(sin(fma(2.0, 74.7, fma(i + 1.0, 127.1, 311.7))) * 43758.5453);
  return mix(h0, h1, f);
}

fn dn3(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(dh3(i), dh3(i + vec3f(1.0, 0.0, 0.0)), f.x),
      mix(dh3(i + vec3f(0.0, 1.0, 0.0)), dh3(i + vec3f(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(dh3(i + vec3f(0.0, 0.0, 1.0)), dh3(i + vec3f(1.0, 0.0, 1.0)), f.x),
      mix(dh3(i + vec3f(0.0, 1.0, 1.0)), dh3(i + vec3f(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

fn dh2(p: vec2f) -> vec2f {
  return fract(sin(vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)))) * 43758.5453);
}

fn dDrops(uv: vec2f, cell: f32, seed: f32) -> vec2f {
  let g = uv / cell;
  let i = floor(g);
  let f = fract(g);
  var best = 0.0;
  for (var a: i32 = -1; a <= 1; a++) {
    for (var b: i32 = -1; b <= 1; b++) {
      let o = vec2f(f32(a), f32(b));
      let r = dh2(i + o + vec2f(seed));
      let keep = step(0.70, fract(r.x * 7.31 + r.y * 3.17));
      let c = o + vec2f(0.2) + 0.6 * r;
      let rad = (0.16 + 0.22 * fract(r.x * 13.7)) * keep;
      let d = length(f - c);
      best = max(best, sqrt(max(rad * rad - d * d, 0.0)));
    }
  }
  return vec2f(best * cell, step(1e-6, best));
}

fn dBump(vViewPosition: vec3f, N: vec3f, h: f32) -> vec3f {
  let dpdx_ = dpdx(-vViewPosition);
  let dpdy_ = -dpdy(-vViewPosition);
  let dhx = dpdx(h);
  let dhy = -dpdy(h);
  let r1 = cross(dpdy_, N);
  let r2 = cross(N, dpdx_);
  let det = dot(dpdx_, r1);
  let g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - g);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vObjP: vec3f,
  @location(5) vWNrm: vec3f,
  @location(6) vONrm: vec3f,
  ${vertexColors ? '@location(7) vColor: vec4f,' : ''}
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  ${vertexColors ? '@location(2) color: vec3f,' : ''}
) -> VOut {
  var out: VOut;
  ${vertexColors ? 'out.vColor = vec4f(color, 1.0);' : ''}
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
  out.vObjP = position;
  out.vONrm = normal;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vWNrm = normalize(m3 * normal);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  ${vertexColors ? 'diffuseColor *= in.vColor;' : ''}
  var roughnessFactor = U.roughness;

  let dP = in.vObjP;
  let dAn = abs(in.vONrm);
  let dUV = select(select(dP.xy, dP.zy, dAn.x > dAn.z), dP.xz, dAn.y > dAn.x && dAn.y > dAn.z);
  let dSm = dn3(dP * 36.0);
  let dSm2 = dn3(dP * 150.0 + vec3f(7.0));
  let dFine = dn3(dP * 2400.0);
  var dHt = 0.0;
  var dR = 0.0;
  if (U.uKind < 0.5) {
    let scuff = smoothstep(0.70, 0.9, dn3(dP * vec3f(420.0, 420.0, 26.0) + vec3f(3.0)));
    let smudge = smoothstep(0.55, 0.8, dn3(dP * 55.0 + vec3f(11.0)));
    dR = (dSm - 0.5) * 0.20 + (dSm2 - 0.5) * 0.10 + (dFine - 0.5) * 0.08 + scuff * 0.18 - smudge * 0.12;
    dHt = dFine * 0.000010 - scuff * 0.000015;
  } else if (U.uKind < 1.5) {
    let ring = sin(dP.z * 5200.0) * 0.5 + 0.5;
    let streak = dn3Streak(dP.z * 950.0);
    dR = (streak - 0.5) * 0.26 + (dSm - 0.5) * 0.14 + (dFine - 0.5) * 0.10;
    dHt = ring * 0.000014 + dFine * 0.000010;
  } else {
    let st = dn3(dP * 1500.0) * 0.6 + dn3(dP * 3100.0 + vec3f(5.0)) * 0.4;
    dR = (dSm - 0.5) * 0.18 + (st - 0.5) * 0.14 - smoothstep(0.6, 0.85, dSm2) * 0.10;
    dHt = st * 0.000075;
  }
  let dUp = smoothstep(0.30, 0.75, in.vWNrm.y) * U.uRain;
  let dD1 = dDrops(dUV, 0.0046, 3.0);
  let dD2 = dDrops(dUV + vec2f(0.31), 0.0023, 9.0);
  let dDrop = max(dD1.y, dD2.y) * dUp;
  let dDropH = max(dD1.x, dD2.x) * dUp;
  let dWet = dUp * (0.5 + 0.5 * smoothstep(0.3, 0.7, dSm));
  roughnessFactor = clamp(roughnessFactor + dR, 0.10, 1.0);
  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.5, dWet);
  roughnessFactor = mix(roughnessFactor, 0.10, dDrop);
  diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.18 * dWet), diffuseColor.a);

  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
  normal = dBump(in.vViewPosition, normal, dHt + dDropH * 0.32);

  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.0525);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5);
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  let clearcoatRadiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;
  pac9DetailCodeCache.set(key, code);
  return code;
}

export function portPac9Detail(material, kind = 0) {
  if (!material?.isMeshStandardMaterial) return material;
  const vertexColors = Boolean(material.vertexColors);
  const doubleSide = material.side === THREE.DoubleSide;
  const emissive = new THREE.Color();
  const cubeUVEnvMap = () => (material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null);
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    uKind: { value: kind },
    uRain: { value: 0 },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
  };
  const attributes = [
    ['position', 'vec3f'],
    ['normal', 'vec3f'],
    ...(vertexColors ? [['color', 'vec3f']] : []),
  ];
  material.userData.wgslWorld = {
    code: buildPac9DetailWGSL({ vertexColors, doubleSide }),
    layout: PAC9_DETAIL_LAYOUT,
    uniforms,
    attributes,
    textures: [{ binding: 1, uniform: 'envMap', kind: '2d', sampler: { binding: 2 } }],
    phase: 'opaque',
    castShadow: false,
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: 'none',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      if (shader.uniforms.uKind) uniforms.uKind = shader.uniforms.uKind;
      if (shader.uniforms.uRain) uniforms.uRain = shader.uniforms.uRain;
    },
  };
  return material;
}

/* ================================================================
 * 2. pac9-viewmodel.js — buildRedDotLens
 * ================================================================ */

const PAC9_REDDOT_LAYOUT = [
  ['uBright', 'f32'],
  ['uSun', 'vec3f'],
  ['uSunCol', 'vec3f'],
  ['uZen', 'vec3f'],
  ['uHor', 'vec3f'],
  ['uTilt', 'f32'],
];

export const pac9RedDotWGSL = /* wgsl */`
${struct('Pac9RedDotUniforms', PAC9_REDDOT_LAYOUT)}
@group(2) @binding(0) var<uniform> U: Pac9RedDotUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vView: vec3f,
  @location(1) vFwd: vec3f,
  @location(2) vRight: vec3f,
  @location(3) vUp: vec3f,
  @location(4) vWPos: vec3f,
  @location(5) vWN: vec3f,
  @location(6) vUv: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  let mv = object.modelViewMatrix * vec4f(position, 1.0);
  out.vView = mv.xyz;
  out.vFwd = (object.modelViewMatrix * vec4f(0.0, 0.0, -1.0, 0.0)).xyz;
  out.vRight = (object.modelViewMatrix * vec4f(1.0, 0.0, 0.0, 0.0)).xyz;
  out.vUp = (object.modelViewMatrix * vec4f(0.0, 1.0, 0.0, 0.0)).xyz;
  out.vWPos = (object.modelMatrix * vec4f(position, 1.0)).xyz;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vWN = normalize(m3 * normalize(vec3f(0.0, -U.uTilt, 1.0)));
  out.position = frame.projectionMatrix * mv;
  return out;
}

fn fragmentColor(in: VOut) -> vec4f {
  let d = normalize(in.vView);
  let fw = normalize(in.vFwd);
  let k = max(dot(d, fw), 1e-3);
  let a = vec2f(dot(d, normalize(in.vRight)), dot(d, normalize(in.vUp))) / k;
  let r = length(a);
  let px = max(fwidth(r), 1e-5);
  let dotR = max(0.0011, px * 0.9);
  let ringW = max(0.00045, px * 0.6);
  let dotI = 1.0 - smoothstep(dotR - px, dotR + px, r);
  let ring = 1.0 - smoothstep(ringW - px * 0.5, ringW + px, abs(r - 0.0128));
  let tick = (1.0 - smoothstep(0.0, px * 1.2 + 0.0004, min(abs(a.x), abs(a.y))))
    * step(0.0128, r) * (1.0 - smoothstep(0.0165, 0.0175, r));
  var ret = clamp(dotI + ring * 0.8 + tick * 0.8, 0.0, 1.0);
  ret += 0.05 * exp(-r * r / 0.00002);
  var retCol = vec3f(1.0, 0.11, 0.045) * ret * U.uBright;

  let wv = normalize(in.vWPos - frame.cameraPosition);
  var n = normalize(in.vWN);
  if (dot(n, wv) > 0.0) { n = -n; }
  let rf = reflect(wv, n);
  let fres = pow(max(1.0 - abs(dot(wv, n)), 0.0), 3.0);
  var sky = mix(U.uHor, U.uZen, clamp(rf.y * 1.4 + 0.2, 0.0, 1.0));
  let sd = max(dot(rf, U.uSun), 0.0);
  sky += U.uSunCol * (pow(sd, 6.0) * 0.6 + pow(sd, 90.0) * 6.0);

  let band = smoothstep(0.25, 0.5, in.vUv.x * 0.6 + in.vUv.y)
    * (1.0 - smoothstep(0.62, 0.95, in.vUv.x * 0.6 + in.vUv.y));
  let coat = mix(vec3f(0.30, 0.50, 0.95), vec3f(1.0, 0.62, 0.28),
    clamp(fres * 2.2 + in.vUv.y * 0.75 - 0.15, 0.0, 1.0));
  let e = abs(in.vUv - vec2f(0.5)) * 2.0;
  let edge = smoothstep(0.90, 1.0, max(e.x, e.y));
  let refl = 0.12 + 0.60 * fres + 0.07 * band;

  let eg = (in.vUv - vec2f(0.5, 0.16)) * vec2f(1.0, 1.6);
  retCol += vec3f(1.0, 0.10, 0.04) * 0.20 * exp(-dot(eg, eg) * 60.0)
    * (1.0 - smoothstep(0.985, 0.9995, k));
  let col = (sky * 1.5 + vec3f(0.03, 0.035, 0.045)) * coat * refl * (1.0 - edge) + retCol;
  let alpha = clamp(0.20 + 0.32 * fres + 0.05 * band + 0.6 * edge, 0.0, 0.94);
  return vec4f(col, alpha);
}
${webglWindowFragmentWGSL()}
`;

export function portPac9RedDot(material) {
  material.userData.wgslWorld = {
    code: pac9RedDotWGSL,
    layout: PAC9_REDDOT_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['uv', 'vec2f']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' },
    castShadow: false,
  };
  return material;
}

/* ================================================================
 * 3. pac9-viewmodel.js & viewmodel-kit.js — buildMuzzleFlash
 * ================================================================ */

const MUZZLE_FLASH_LAYOUT = [
  ['uSeed', 'f32'],
  ['uInt', 'f32'],
  ['uHeat', 'f32'],
  ['uJet', 'f32'],
];

function buildMuzzleFlashWGSL(suppressed, windowDepth = false) {
  const tintVec = suppressed ? 'vec3f(0.76, 0.64, 0.52)' : 'vec3f(1.0, 0.50, 0.16)';
  return /* wgsl */`
${struct('MuzzleFlashUniforms', MUZZLE_FLASH_LAYOUT)}
@group(2) @binding(0) var<uniform> U: MuzzleFlashUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vType: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
  @location(2) aType: f32,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  out.vType = aType;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn h1(n: f32) -> f32 {
  return fract(sin(fma(U.uSeed, 311.7, n * 127.1)) * 43758.5453);
}

fn fragmentColor(in: VOut) -> vec4f {
  let p = in.vUv * 2.0 - vec2f(1.0);
  let r = length(p);
  let a = atan2(p.y, p.x);
  var I = 0.0;
  var tintc = ${tintVec};
  if (in.vType < 0.5) {
    let n1 = 3.0 + floor(h1(1.0) * 3.0);
    let n2 = 5.0 + floor(h1(2.0) * 4.0);
    var pet = pow(abs(cos(a * n1 * 0.5 + h1(3.0) * 6.283)), 5.0) * (0.55 + 0.45 * h1(4.0));
    pet += pow(abs(cos(a * n2 * 0.5 + h1(5.0) * 6.283)), 14.0) * 0.55;
    let reach = 0.35 + 0.65 * pet;
    I = (0.25 + pet) * (1.0 - smoothstep(reach * 0.15, reach, r)) * (0.75 + 0.25 * sin(r * 26.0 + h1(6.0) * 20.0));
  } else if (in.vType < 1.5) {
    let y = in.vUv.y;
    let x = p.x * (1.0 + 0.5 * sin(y * 17.0 + h1(7.0) * 30.0) * y);
    let wdt = mix(0.20, 0.75, smoothstep(0.0, 0.35, y)) * (1.0 - y * 0.75);
    I = exp(-x * x / (wdt * wdt * 0.35)) * pow(max(1.0 - y, 0.0), 1.4) * (0.7 + 0.3 * sin(y * 31.0 + h1(8.0) * 9.0)) * 0.9;
  } else if (in.vType < 2.5) {
    let u = abs(p.x);
    let len = 0.55 + 0.45 * h1(9.0 + step(0.0, p.x));
    let wv = p.y * (1.0 + u * 3.0) + 0.12 * sin(u * 14.0 + h1(10.0) * 20.0) * u;
    I = exp(-wv * wv * 22.0) * (1.0 - smoothstep(0.06, len, u)) * smoothstep(0.02, 0.10, u) * 0.85 * U.uJet;
  } else if (in.vType < 3.5) {
    I = exp(-r * r * 5.0) * 2.4 * (1.0 - smoothstep(0.6, 1.0, r));
    tintc = vec3f(1.0, 0.82, 0.58);
  } else {
    return vec4f(vec3f(1.0, 0.28, 0.06) * exp(-r * r * 4.0) * (1.0 - smoothstep(0.5, 1.0, r)) * U.uHeat, 1.0);
  }
  let col = mix(tintc, vec3f(1.0, 0.90, 0.70), clamp(I * I * 0.7, 0.0, 1.0)) * I * U.uInt;
  return vec4f(col, 1.0);
}
${windowDepth ? webglWindowFragmentWGSL() : '@fragment fn fs(in: VOut) -> @location(0) vec4f { return fragmentColor(in); }'}
`;
}

export const muzzleFlashWGSL = buildMuzzleFlashWGSL(false);
export const muzzleFlashSuppressedWGSL = buildMuzzleFlashWGSL(true);

// The PAC-9 and viewmodel-kit share the colour calculation. Only the kit
// includes three's logarithmic depth chunks.
const pac9MuzzleFlashWGSL = buildMuzzleFlashWGSL(false, true);
const pac9MuzzleFlashSuppressedWGSL = buildMuzzleFlashWGSL(true, true);

export function portViewmodelMuzzleFlash(material, suppressed = false) {
  const usesLogDepth = material.fragmentShader.includes('<logdepthbuf_fragment>');
  const code = usesLogDepth
    ? (suppressed ? muzzleFlashSuppressedWGSL : muzzleFlashWGSL)
    : (suppressed ? pac9MuzzleFlashSuppressedWGSL : pac9MuzzleFlashWGSL);
  material.userData.wgslWorld = {
    code,
    layout: MUZZLE_FLASH_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['uv', 'vec2f'], ['aType', 'f32']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
  return material;
}

/* ================================================================
 * 4. viewmodel-kit.js — applyDetailShader (kinds 0, 1, 2, -1)
 * ================================================================ */

// Exported so future ports (e.g. weapons-engine camo/wear materials) can
// compose viewmodel-kit's chainable detail + rain-bead pass directly.
export const VM_DETAIL_COMMON_WGSL = /* wgsl */`
fn vmDh3(p: vec3f) -> f32 {
  return fract(sin(dot(p, vec3f(127.1, 311.7, 74.7))) * 43758.5453);
}

fn vmDn3Streak(x: f32) -> f32 {
  let i = floor(x);
  var f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  let h0 = fract(sin(fma(2.0, 74.7, fma(i, 127.1, 311.7))) * 43758.5453);
  let h1 = fract(sin(fma(2.0, 74.7, fma(i + 1.0, 127.1, 311.7))) * 43758.5453);
  return mix(h0, h1, f);
}

fn vmDn3(p: vec3f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(
      mix(vmDh3(i), vmDh3(i + vec3f(1.0, 0.0, 0.0)), f.x),
      mix(vmDh3(i + vec3f(0.0, 1.0, 0.0)), vmDh3(i + vec3f(1.0, 1.0, 0.0)), f.x),
      f.y
    ),
    mix(
      mix(vmDh3(i + vec3f(0.0, 0.0, 1.0)), vmDh3(i + vec3f(1.0, 0.0, 1.0)), f.x),
      mix(vmDh3(i + vec3f(0.0, 1.0, 1.0)), vmDh3(i + vec3f(1.0, 1.0, 1.0)), f.x),
      f.y
    ),
    f.z
  );
}

fn vmDh2(p: vec2f) -> vec2f {
  return fract(sin(vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)))) * 43758.5453);
}

fn vmDrops(uv: vec2f, cell: f32, seed: f32) -> vec2f {
  let g = uv / cell;
  let i = floor(g);
  let f = fract(g);
  var best = 0.0;
  for (var a: i32 = -1; a <= 1; a++) {
    for (var b: i32 = -1; b <= 1; b++) {
      let o = vec2f(f32(a), f32(b));
      let r = vmDh2(i + o + vec2f(seed));
      let keep = step(0.70, fract(r.x * 7.31 + r.y * 3.17));
      let c = o + vec2f(0.2) + 0.6 * r;
      let rad = (0.16 + 0.22 * fract(r.x * 13.7)) * keep;
      let d = length(f - c);
      best = max(best, sqrt(max(rad * rad - d * d, 0.0)));
    }
  }
  return vec2f(best * cell, step(1e-6, best));
}

fn vmBump(vViewPosition: vec3f, N: vec3f, h: f32) -> vec3f {
  let dpdx_ = dpdx(-vViewPosition);
  let dpdy_ = -dpdy(-vViewPosition);
  let dhx = dpdx(h);
  let dhy = -dpdy(h);
  let r1 = cross(dpdy_, N);
  let r2 = cross(N, dpdx_);
  let det = dot(dpdx_, r1);
  let g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * N - g);
}
`;

export const VM_DETAIL_ROUGHNESS_WGSL = /* wgsl */`
  let vmDP = in.vVmObjP;
  let vmDAn = abs(in.vVmONrm);
  let vmDUV = select(select(vmDP.xy, vmDP.zy, vmDAn.x > vmDAn.z), vmDP.xz, vmDAn.y > vmDAn.x && vmDAn.y > vmDAn.z);
  let vmDSm = vmDn3(vmDP * 36.0);
  let vmDSm2 = vmDn3(vmDP * 150.0 + vec3f(7.0));
  let vmDFine = vmDn3(vmDP * 2400.0);
  var vmDHt = 0.0;
  var vmDR = 0.0;
  if (U.uVmDetailKind >= 0.0) {
    if (U.uVmDetailKind < 0.5) {
      let scuff = smoothstep(0.70, 0.9, vmDn3(vmDP * vec3f(420.0, 420.0, 26.0) + vec3f(3.0)));
      let smudge = smoothstep(0.55, 0.8, vmDn3(vmDP * 55.0 + vec3f(11.0)));
      vmDR = (vmDSm - 0.5) * 0.20 + (vmDSm2 - 0.5) * 0.10 + (vmDFine - 0.5) * 0.08 + scuff * 0.18 - smudge * 0.12;
      vmDHt = vmDFine * 0.000010 - scuff * 0.000015;
    } else if (U.uVmDetailKind < 1.5) {
      let ring = sin(vmDP.z * 5200.0) * 0.5 + 0.5;
      let streak = vmDn3Streak(vmDP.z * 950.0);
      vmDR = (streak - 0.5) * 0.26 + (vmDSm - 0.5) * 0.14 + (vmDFine - 0.5) * 0.10;
      vmDHt = ring * 0.000014 + vmDFine * 0.000010;
    } else {
      let st = vmDn3(vmDP * 1500.0) * 0.6 + vmDn3(vmDP * 3100.0 + vec3f(5.0)) * 0.4;
      vmDR = (vmDSm - 0.5) * 0.18 + (st - 0.5) * 0.14 - smoothstep(0.6, 0.85, vmDSm2) * 0.10;
      vmDHt = st * 0.000075;
    }
    roughnessFactor = clamp(roughnessFactor + vmDR, 0.10, 1.0);
  }
  let vmDUp = smoothstep(0.28, 0.75, dot(normalize(in.vVmWNrm), normalize(U.uVmWorldUp))) * U.uRain;
  let vmDD1 = vmDrops(vmDUV, 0.0046, 3.0);
  let vmDD2 = vmDrops(vmDUV + vec2f(0.31), 0.0023, 9.0);
  let vmDDrop = max(vmDD1.y, vmDD2.y) * vmDUp;
  let vmDDropH = max(vmDD1.x, vmDD2.x) * vmDUp;
  let vmDWet = vmDUp * (0.5 + 0.5 * smoothstep(0.3, 0.7, vmDSm));
  roughnessFactor = mix(roughnessFactor, roughnessFactor * 0.5, vmDWet);
  roughnessFactor = mix(roughnessFactor, 0.10, vmDDrop);
  diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.18 * vmDWet), diffuseColor.a);
`;

export const VM_DETAIL_NORMAL_WGSL = /* wgsl */`
  normal = vmBump(in.vViewPosition, normal, vmDHt + vmDDropH * 0.32);
`;

const vmDetailVariantCache = new Map();

function buildVmDetailVariant(variant) {
  const key = `${variant.hasMap ? 1 : 0}|${variant.hasNormalMap ? 1 : 0}|${variant.hasRoughnessMap ? 1 : 0}|${variant.hasMetalnessMap ? 1 : 0}|${variant.vertexColors ? 1 : 0}|${variant.doubleSide ? 1 : 0}`;
  const cached = vmDetailVariantCache.get(key);
  if (cached) return cached;

  const { hasMap, hasNormalMap, hasRoughnessMap, hasMetalnessMap, vertexColors, doubleSide } = variant;
  const needsUv = hasMap || hasNormalMap || hasRoughnessMap || hasMetalnessMap;

  const layout = [
    ['diffuse', 'vec3f'],
    ['opacity', 'f32'],
    ['emissive', 'vec3f'],
    ['roughness', 'f32'],
    ['metalness', 'f32'],
    ['fog', 'f32'],
    ['useEnvMap', 'f32'],
    ['uVmDetailKind', 'f32'],
    ['uRain', 'f32'],
    ['uVmWorldUp', 'vec3f'],
    ...(hasNormalMap ? [['normalScale', 'vec2f']] : []),
    ...(hasMap ? [['mapTransform', 'mat3x3f']] : []),
    ...(hasNormalMap ? [['normalMapTransform', 'mat3x3f']] : []),
    ...(hasRoughnessMap ? [['roughnessMapTransform', 'mat3x3f']] : []),
    ...(hasMetalnessMap ? [['metalnessMapTransform', 'mat3x3f']] : []),
    ...ENVMAP_CUBE_UV_LAYOUT,
  ];

  const textures = [
    { binding: 1, uniform: 'envMap', kind: '2d', sampler: { binding: 2 } },
  ];
  const texDecls = [
    '@group(2) @binding(1) var envMap: texture_2d<f32>;',
    '@group(2) @binding(2) var envMapSampler: sampler;',
  ];
  let nextBinding = 3;
  if (hasMap) {
    const bTex = nextBinding++, bSamp = nextBinding++;
    textures.push({ binding: bTex, uniform: 'map', kind: '2d', sampler: { binding: bSamp } });
    texDecls.push(`@group(2) @binding(${bTex}) var mapTex: texture_2d<f32>;`);
    texDecls.push(`@group(2) @binding(${bSamp}) var mapSampler: sampler;`);
  }
  if (hasNormalMap) {
    const bTex = nextBinding++, bSamp = nextBinding++;
    textures.push({ binding: bTex, uniform: 'normalMap', kind: '2d', sampler: { binding: bSamp } });
    texDecls.push(`@group(2) @binding(${bTex}) var normalMapTex: texture_2d<f32>;`);
    texDecls.push(`@group(2) @binding(${bSamp}) var normalMapSampler: sampler;`);
  }
  if (hasRoughnessMap) {
    const bTex = nextBinding++, bSamp = nextBinding++;
    textures.push({ binding: bTex, uniform: 'roughnessMap', kind: '2d', sampler: { binding: bSamp } });
    texDecls.push(`@group(2) @binding(${bTex}) var roughnessMapTex: texture_2d<f32>;`);
    texDecls.push(`@group(2) @binding(${bSamp}) var roughnessMapSampler: sampler;`);
  }
  if (hasMetalnessMap) {
    const bTex = nextBinding++, bSamp = nextBinding++;
    textures.push({ binding: bTex, uniform: 'metalnessMap', kind: '2d', sampler: { binding: bSamp } });
    texDecls.push(`@group(2) @binding(${bTex}) var metalnessMapTex: texture_2d<f32>;`);
    texDecls.push(`@group(2) @binding(${bSamp}) var metalnessMapSampler: sampler;`);
  }

  const attributes = [['position', 'vec3f'], ['normal', 'vec3f']];
  const vsInputs = [
    '  @location(0) position: vec3f,',
    '  @location(1) normal: vec3f,',
  ];
  let inLoc = 2;
  if (needsUv) {
    attributes.push(['uv', 'vec2f']);
    vsInputs.push(`  @location(${inLoc++}) uv: vec2f,`);
  }
  if (vertexColors) {
    attributes.push(['color', 'vec3f']);
    vsInputs.push(`  @location(${inLoc++}) color: vec3f,`);
  }

  let outLoc = 7;
  const extraVOut = [];
  if (vertexColors) extraVOut.push(`  @location(${outLoc++}) vColor: vec4f,`);
  if (hasMap) extraVOut.push(`  @location(${outLoc++}) vMapUv: vec2f,`);
  if (hasNormalMap) extraVOut.push(`  @location(${outLoc++}) vNormalMapUv: vec2f,`);
  if (hasRoughnessMap) extraVOut.push(`  @location(${outLoc++}) vRoughnessMapUv: vec2f,`);
  if (hasMetalnessMap) extraVOut.push(`  @location(${outLoc++}) vMetalnessMapUv: vec2f,`);

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('VmDetailUniforms', layout)}
@group(2) @binding(0) var<uniform> U: VmDetailUniforms;
${texDecls.join('\n')}

${ENVMAP_CUBE_UV_WGSL}
${hasNormalMap ? GET_TANGENT_FRAME_WGSL : ''}
${VM_DETAIL_COMMON_WGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vVmObjP: vec3f,
  @location(5) vVmWNrm: vec3f,
  @location(6) vVmONrm: vec3f,
${extraVOut.join('\n')}
}

@vertex fn vs(
${vsInputs.join('\n')}
) -> VOut {
  var out: VOut;
  ${hasMap ? 'out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;' : ''}
  ${hasNormalMap ? 'out.vNormalMapUv = (U.normalMapTransform * vec3f(uv, 1.0)).xy;' : ''}
  ${hasRoughnessMap ? 'out.vRoughnessMapUv = (U.roughnessMapTransform * vec3f(uv, 1.0)).xy;' : ''}
  ${hasMetalnessMap ? 'out.vMetalnessMapUv = (U.metalnessMapTransform * vec3f(uv, 1.0)).xy;' : ''}
  ${vertexColors ? 'out.vColor = vec4f(color, 1.0);' : ''}
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  out.vVmObjP = position;
  out.vVmONrm = normal;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vVmWNrm = normalize(m3 * normal);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
  ${hasMap ? 'let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv); diffuseColor *= sampledDiffuseColor;' : ''}
  ${vertexColors ? 'diffuseColor *= in.vColor;' : ''}
  var roughnessFactor = U.roughness;
  ${hasRoughnessMap ? 'let texelRoughness = textureSample(roughnessMapTex, roughnessMapSampler, in.vRoughnessMapUv); roughnessFactor *= texelRoughness.g;' : ''}
${VM_DETAIL_ROUGHNESS_WGSL}
  var metalnessFactor = U.metalness;
  ${hasMetalnessMap ? 'let texelMetalness = textureSample(metalnessMapTex, metalnessMapSampler, in.vMetalnessMapUv); metalnessFactor *= texelMetalness.b;' : ''}
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  ${hasNormalMap ? `
  var tbn = getTangentFrame(-in.vViewPosition, normal, in.vNormalMapUv);
  ${doubleSide ? 'tbn[0] *= faceDirection; tbn[1] *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
  var mapN = textureSample(normalMapTex, normalMapSampler, in.vNormalMapUv).xyz * 2.0 - 1.0;
  mapN = vec3f(mapN.xy * U.normalScale, mapN.z);
  normal = normalize(tbn * mapN);
  ` : 'let nonPerturbedNormal = normal;'}
${VM_DETAIL_NORMAL_WGSL}

  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.0525);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      directLight.color *= select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5);
    }
    RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  let clearcoatRadiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  let outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;
  const built = { code, layout, textures, attributes };
  vmDetailVariantCache.set(key, built);
  return built;
}

export const portViewmodelDetail = worldMaterialPort(function (material, kind = 0, wetUniform = null, hadPrevCompile = false) {
  if (!material || (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial)) return material;
  // Do not clobber a material that already carries an earlier custom
  // onBeforeCompile (e.g. weapons-engine.js camo/wear patches) or its own port.
  if (hadPrevCompile || material.userData?.wgslWorld) return material;

  const variant = {
    hasMap: Boolean(material.map),
    hasNormalMap: Boolean(material.normalMap),
    hasRoughnessMap: Boolean(material.roughnessMap),
    hasMetalnessMap: Boolean(material.metalnessMap),
    vertexColors: Boolean(material.vertexColors),
    doubleSide: material.side === THREE.DoubleSide,
  };
  const built = buildVmDetailVariant(variant);
  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  const identityMat3 = new THREE.Matrix3();
  const cubeUVEnvMap = () => (material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null);
  const uvTransformOf = (getter) => ({
    get value() {
      const m = getter();
      if (!m) return identityMat3;
      if (m.matrixAutoUpdate) m.updateMatrix();
      return m.matrix;
    },
  });
  let fallbackRain = wetUniform || { value: 0 };
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    uVmDetailKind: { value: kind },
    uRain: {
      get value() { return (material.userData?._vmWetUniform || fallbackRain).value; },
      set value(v) { (material.userData?._vmWetUniform || fallbackRain).value = v; },
    },
    uVmWorldUp: { value: new THREE.Vector3(0, 1, 0) },
    normalScale: {
      get value() {
        normalScale.copy(material.normalScale);
        if (material.side === THREE.BackSide) normalScale.negate();
        return normalScale;
      },
    },
    mapTransform: uvTransformOf(() => material.map),
    normalMapTransform: uvTransformOf(() => material.normalMap),
    roughnessMapTransform: uvTransformOf(() => material.roughnessMap),
    metalnessMapTransform: uvTransformOf(() => material.metalnessMap),
    map: { get value() { return material.map; } },
    normalMap: { get value() { return material.normalMap; } },
    roughnessMap: { get value() { return material.roughnessMap; } },
    metalnessMap: { get value() { return material.metalnessMap; } },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
  };

  material.userData.wgslWorld = {
    code: built.code,
    deformation: true,
    layout: built.layout,
    uniforms,
    attributes: built.attributes,
    textures: built.textures,
    phase: 'opaque',
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: 'none',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      if (shader.uniforms.uVmDetailKind) uniforms.uVmDetailKind = shader.uniforms.uVmDetailKind;
      if (shader.uniforms.uRain) fallbackRain = shader.uniforms.uRain;
      if (shader.uniforms.uVmWorldUp) uniforms.uVmWorldUp = shader.uniforms.uVmWorldUp;
    },
  };
  return material;
}, { userData: ['_vmWetUniform'] });

/* ================================================================
 * 5. viewmodel-kit.js — buildOpticLens (dot / holo / chevron / microdot)
 * ================================================================ */

const OPTIC_LENS_LAYOUT = [
  ['uBright', 'f32'],
  ['uReticleMode', 'f32'],
  ['uRetCol', 'vec3f'],
  ['uTilt', 'f32'],
  ['uSun', 'vec3f'],
  ['uSunCol', 'vec3f'],
  ['uUp', 'vec3f'],
  ['uZen', 'vec3f'],
  ['uHor', 'vec3f'],
  ['uHorAway', 'vec3f'],
];

export const opticLensWGSL = /* wgsl */`
${struct('OpticLensUniforms', OPTIC_LENS_LAYOUT)}
@group(2) @binding(0) var<uniform> U: OpticLensUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vView: vec3f,
  @location(1) vFwd: vec3f,
  @location(2) vRight: vec3f,
  @location(3) vUp: vec3f,
  @location(4) vWPos: vec3f,
  @location(5) vWN: vec3f,
  @location(6) vUv: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  let mv = object.modelViewMatrix * vec4f(position, 1.0);
  out.vView = mv.xyz;
  out.vFwd = (object.modelViewMatrix * vec4f(0.0, 0.0, -1.0, 0.0)).xyz;
  out.vRight = (object.modelViewMatrix * vec4f(1.0, 0.0, 0.0, 0.0)).xyz;
  out.vUp = (object.modelViewMatrix * vec4f(0.0, 1.0, 0.0, 0.0)).xyz;
  out.vWPos = (object.modelMatrix * vec4f(position, 1.0)).xyz;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vWN = normalize(m3 * normalize(vec3f(0.0, -U.uTilt, 1.0)));
  out.position = frame.projectionMatrix * mv;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let d = normalize(in.vView);
  let fw = normalize(in.vFwd);
  let k = max(dot(d, fw), 1e-3);
  let a = vec2f(dot(d, normalize(in.vRight)), dot(d, normalize(in.vUp))) / k;
  let r = length(a);
  let px = max(fwidth(r), 1e-5);
  var ret = 0.0;
  if (U.uReticleMode < 0.5) {
    let dotR = max(0.00095, px * 0.95);
    ret = 1.0 - smoothstep(dotR - px, dotR + px, r);
    ret += 0.045 * exp(-r * r / 0.000016);
  } else if (U.uReticleMode < 1.5) {
    let dotR = max(0.00072, px * 0.85);
    let ringW = max(0.00046, px * 0.65);
    let dotI = 1.0 - smoothstep(dotR - px, dotR + px, r);
    let ring = 1.0 - smoothstep(ringW - px * 0.5, ringW + px, abs(r - 0.0138));
    let tick = (1.0 - smoothstep(0.0, px * 1.2 + 0.00042, min(abs(a.x), abs(a.y))))
      * step(0.0138, r) * (1.0 - smoothstep(0.0176, 0.0186, r));
    ret = clamp(dotI + ring * 0.88 + tick * 0.88, 0.0, 1.0);
    ret += 0.05 * exp(-r * r / 0.000022);
  } else if (U.uReticleMode < 2.5) {
    let slope = abs(a.x) * 1.15 + a.y;
    let leg = 1.0 - smoothstep(0.00045, 0.00045 + px * 1.2, abs(slope));
    let span = step(-0.0065, a.y) * step(a.y, 0.0004) * step(abs(a.x), 0.0058);
    let bdc = (1.0 - smoothstep(0.00035, 0.00035 + px, abs(a.x)))
      * step(-0.016, a.y) * step(a.y, -0.0085);
    ret = clamp(leg * span + bdc * 0.65, 0.0, 1.0);
    ret += 0.04 * exp(-r * r / 0.000018);
  } else {
    let dotR = max(0.00125, px * 1.05);
    ret = 1.0 - smoothstep(dotR - px, dotR + px, r);
    ret += 0.055 * exp(-r * r / 0.000024);
  }

  let edgeDist = abs(in.vUv - vec2f(0.5)) * 2.0;
  let edge = smoothstep(0.90, 1.0, max(edgeDist.x, edgeDist.y));
  var retCol = U.uRetCol * ret * U.uBright * (1.0 - edge);

  let wv = normalize(in.vWPos - frame.cameraPosition);
  var n = normalize(in.vWN);
  if (dot(n, wv) > 0.0) { n = -n; }
  let rf = reflect(wv, n);
  let fres = pow(max(1.0 - abs(dot(wv, n)), 0.0), 3.0);
  let upN = normalize(U.uUp);
  let sunN = normalize(U.uSun);
  let sunAz = clamp(dot(rf, sunN) * 0.5 + 0.5, 0.0, 1.0);
  let horCol = mix(U.uHorAway, U.uHor, pow(sunAz, 2.2));
  var sky = mix(horCol, U.uZen, clamp(dot(rf, upN) * 1.4 + 0.2, 0.0, 1.0));
  let sd = max(dot(rf, sunN), 0.0);
  sky += U.uSunCol * (pow(sd, 6.0) * 0.6 + pow(sd, 90.0) * 6.0);

  let band = smoothstep(0.25, 0.5, in.vUv.x * 0.6 + in.vUv.y)
    * (1.0 - smoothstep(0.62, 0.95, in.vUv.x * 0.6 + in.vUv.y));
  let coat = mix(vec3f(0.30, 0.50, 0.95), vec3f(1.0, 0.62, 0.28),
    clamp(fres * 2.2 + in.vUv.y * 0.75 - 0.15, 0.0, 1.0));
  let refl = 0.12 + 0.60 * fres + 0.07 * band;

  let eg = (in.vUv - vec2f(0.5, 0.14)) * vec2f(1.0, 1.6);
  retCol += U.uRetCol * 0.20 * exp(-dot(eg, eg) * 60.0)
    * (1.0 - smoothstep(0.985, 0.9995, k));
  let col = (sky * 1.45 + vec3f(0.025, 0.03, 0.04)) * coat * refl * (1.0 - edge) + retCol;
  let alpha = clamp(0.18 + 0.32 * fres + 0.05 * band + 0.62 * edge, 0.0, 0.94);
  return vec4f(col, alpha);
}
`;

export function portViewmodelOpticLens(material) {
  material.userData.wgslWorld = {
    code: opticLensWGSL,
    layout: OPTIC_LENS_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['uv', 'vec2f']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' },
    castShadow: false,
  };
  return material;
}

/* ================================================================
 * 6. viewmodel-kit.js — buildMagnifiedScopeDisplay
 * ================================================================ */

const SCOPE_DISPLAY_LAYOUT = [
  ['uHasScope', 'f32'],
  ['eyeBox', 'f32'],
  ['ads', 'f32'],
  ['uFlipScopeY', 'f32'],
  ['uEyeOffset', 'vec2f'],
  ['uRetCol', 'vec3f'],
  ['uSun', 'vec3f'],
  ['uSunCol', 'vec3f'],
  ['uUp', 'vec3f'],
  ['uZen', 'vec3f'],
  ['uHor', 'vec3f'],
  ['uHorAway', 'vec3f'],
];

export const scopeDisplayWGSL = /* wgsl */`
${struct('ScopeDisplayUniforms', SCOPE_DISPLAY_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ScopeDisplayUniforms;
@group(2) @binding(1) var tScope: texture_2d<f32>;
@group(2) @binding(2) var tScopeSampler: sampler;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
  @location(1) vWPos: vec3f,
  @location(2) vWN: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  out.vWPos = (object.modelMatrix * vec4f(position, 1.0)).xyz;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vWN = normalize(m3 * vec3f(0.0, 0.0, 1.0));
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

fn scopeSampleUV(uv: vec2f) -> vec2f {
  return vec2f(uv.x, select(uv.y, 1.0 - uv.y, U.uFlipScopeY > 0.5));
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let p = in.vUv * 2.0 - vec2f(1.0);
  let r = length(p);
  let px = max(fwidth(r), 0.002);
  let rim = smoothstep(0.955, 1.0, r);

  let distK = 1.0 + 0.045 * r * r;
  let suv = clamp(vec2f(0.5) + p * 0.5 * distK, vec2f(0.002), vec2f(0.998));
  let ca = 0.0038 * smoothstep(0.35, 1.0, r);
  let caDir = select(vec2f(0.0), p / r, r > 1e-4);
  let uvR = scopeSampleUV(clamp(suv + caDir * ca, vec2f(0.002), vec2f(0.998)));
  let uvG = scopeSampleUV(suv);
  let uvB = scopeSampleUV(clamp(suv - caDir * ca, vec2f(0.002), vec2f(0.998)));
  var scopeImg = vec3f(
    textureSample(tScope, tScopeSampler, uvR).r,
    textureSample(tScope, tScopeSampler, uvG).g,
    textureSample(tScope, tScopeSampler, uvB).b
  );
  scopeImg *= mix(vec3f(1.0), vec3f(0.86, 0.98, 0.95), smoothstep(0.58, 0.98, r));

  let lineW = max(0.0032, px * 0.65);
  let gap = 0.055;
  let hLine = (1.0 - smoothstep(lineW * 0.6, lineW + px * 0.6, abs(p.y)))
    * step(gap, abs(p.x)) * (1.0 - smoothstep(0.88, 0.92, abs(p.x)));
  let vLine = (1.0 - smoothstep(lineW * 0.6, lineW + px * 0.6, abs(p.x)))
    * ((step(gap, -p.y) * (1.0 - smoothstep(0.88, 0.92, abs(p.y))))
     + (step(0.14, p.y) * (1.0 - smoothstep(0.62, 0.66, p.y))));
  let postW = lineW * 2.6;
  let hPost = (1.0 - smoothstep(postW * 0.7, postW + px, abs(p.y))) * step(0.52, abs(p.x)) * step(abs(p.x), 0.94);
  let vPost = (1.0 - smoothstep(postW * 0.7, postW + px, abs(p.x))) * step(0.52, -p.y) * step(-p.y, 0.94);

  var dots = 0.0;
  for (var i: i32 = 1; i <= 3; i++) {
    let m = f32(i) * 0.12 + 0.04;
    dots = max(dots, 1.0 - smoothstep(0.010, 0.010 + px, length(vec2f(abs(p.x) - m, p.y))));
    dots = max(dots, 1.0 - smoothstep(0.010, 0.010 + px, length(vec2f(p.x, p.y + m))));
  }
  let etched = clamp(max(max(hLine, vLine), max(max(hPost, vPost), dots)), 0.0, 1.0);

  let cDot = 1.0 - smoothstep(0.014, 0.014 + px, r);
  let cRing = (1.0 - smoothstep(0.005, 0.005 + px, abs(r - 0.044))) * step(-0.75, p.y / max(r, 1e-4));
  let illum = clamp(cDot + cRing * 0.9, 0.0, 1.0);

  scopeImg = mix(scopeImg, vec3f(0.02), etched * 0.9);
  scopeImg += U.uRetCol * illum * (1.35 + 0.6 * U.ads);

  let boxOpen = clamp(U.eyeBox, 0.0, 1.0) * smoothstep(0.08, 0.88, U.ads);
  let boxRad = mix(0.14, 1.06, boxOpen);
  let shadowCenter = U.uEyeOffset * mix(1.5, 0.55, boxOpen);
  let dEye = length(p - shadowCenter);
  let softness = mix(0.28, 0.085, boxOpen);
  var clearMask = 1.0 - smoothstep(boxRad - softness, boxRad + softness * 0.5, dEye);
  clearMask *= U.uHasScope;

  let wv = normalize(in.vWPos - frame.cameraPosition);
  var n = normalize(in.vWN);
  if (dot(n, wv) > 0.0) { n = -n; }
  let rf = reflect(wv, n);
  let fres = pow(max(1.0 - abs(dot(wv, n)), 0.0), 3.0);
  let upN = normalize(U.uUp);
  let sunN = normalize(U.uSun);
  let sunAz = clamp(dot(rf, sunN) * 0.5 + 0.5, 0.0, 1.0);
  let horCol = mix(U.uHorAway, U.uHor, pow(sunAz, 2.0));
  var sky = mix(horCol, U.uZen, clamp(dot(rf, upN) * 1.35 + 0.2, 0.0, 1.0));
  let sd = max(dot(rf, sunN), 0.0);
  sky += U.uSunCol * (pow(sd, 7.0) * 0.5 + pow(sd, 96.0) * 4.5);
  let coat = mix(vec3f(0.16, 0.52, 0.44), vec3f(0.58, 0.26, 0.72), clamp(fres * 2.0 + in.vUv.y * 0.5, 0.0, 1.0));
  let darkTube = vec3f(0.008, 0.009, 0.011) + sky * coat * (0.14 + 0.55 * fres);

  var col = mix(darkTube, scopeImg + sky * coat * 0.05 * fres, clearMask);
  col = mix(col, vec3f(0.005, 0.006, 0.007), rim);
  return vec4f(col, 1.0);
}
`;

export function portViewmodelScopeDisplay(material) {
  const uniforms = {
    ...material.uniforms,
    uFlipScopeY: {
      get value() {
        return material.uniforms.tScope?.value?.isRenderTargetTexture ? 1 : 0;
      },
    },
  };
  material.userData.wgslWorld = {
    code: scopeDisplayWGSL,
    layout: SCOPE_DISPLAY_LAYOUT,
    uniforms,
    attributes: [['position', 'vec3f'], ['uv', 'vec2f']],
    textures: [{ binding: 1, uniform: 'tScope', kind: '2d', sampler: { binding: 2 } }],
    phase: 'opaque',
    state: { depthTest: true, depthWrite: true, cullMode: 'back', blend: 'none' },
    castShadow: false,
  };
  return material;
}

/* ================================================================
 * 7. viewmodels.js — buildTacticalLaser
 * ================================================================ */

const TACTICAL_LASER_LAYOUT = [
  ['uColor', 'vec3f'],
  ['uAlpha', 'f32'],
];

export const tacticalLaserWGSL = /* wgsl */`
${struct('TacticalLaserUniforms', TACTICAL_LASER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: TacticalLaserUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.vUv = uv;
  out.position = frame.projectionMatrix * object.modelViewMatrix * vec4f(position, 1.0);
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let cx = (in.vUv.x - 0.5) * 5.2;
  let core = exp(-(cx * cx));
  let fade = smoothstep(0.0, 0.03, 1.0 - in.vUv.y) * exp(-(1.0 - in.vUv.y) * 3.4);
  let col = U.uColor * core * fade * U.uAlpha * 2.4;
  return vec4f(col, 1.0);
}
`;

export function portViewmodelTacticalLaser(material) {
  material.userData.wgslWorld = {
    code: tacticalLaserWGSL,
    layout: TACTICAL_LASER_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['uv', 'vec2f']],
    phase: 'transparent',
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: ADDITIVE },
    castShadow: false,
  };
  return material;
}
