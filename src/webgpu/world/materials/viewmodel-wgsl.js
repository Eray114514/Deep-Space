// Line-for-line WGSL translations of the first-person weapon viewmodel
// materials in:
//   - src/weapons/pac9-viewmodel.js:
//       * applyDetailShader (pac9_anodised / pac9_phosphate / pac9_polymer /
//         pac9_polymer_tan; compiled WebGL #44/#45/#46)
//       * buildRedDotLens (#51)
//       * buildMuzzleFlash (#52)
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
// - `dBump` / `vmBump` rename GLSL local variables `dpdx` / `dpdy` (WGSL
//   built-in names) and negate `dpdy` to match GLSL bottom-up `dFdy` sign, as
//   does `getTangentFrame`.
// - PMREM `envMap` applies the cubemap X-flip in `envMapRotation`
//   through the shared three PMREMNode convention;
import { webglWindowFragmentWGSL } from '../webgl-window-depth.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './three-extra-chunks-wgsl.js';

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
  ...PMREM_LAYOUT,
];

const pac9DetailCodeCache = new Map();

function buildPac9DetailWGSL({ vertexColors, doubleSide }) {
  const key = `${vertexColors ? 1 : 0}|${doubleSide ? 1 : 0}`;
  const cached = pac9DetailCodeCache.get(key);
  if (cached) return cached;

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('Pac9DetailUniforms', PAC9_DETAIL_LAYOUT)}
@group(2) @binding(0) var<uniform> U: Pac9DetailUniforms;
@group(2) @binding(1) var envMap: texture_cube<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${PMREM_WGSL}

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
  material.roughness = max(roughnessFactor, 0.045);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(geometryNormal, geometryViewDir))));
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
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);
  }
  RE_Indirect(irradiance, iblIrradiance, radiance, geometryPosition, geometryNormal, geometryViewDir, geometryNormal, material, 1.0, &reflectedLight);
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
  const pmrem = () => (material.envMap?.isPMREMTexture ? material.envMap : null);
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return pmrem() ? 1 : 0; } },
    uKind: { value: kind },
    uRain: { value: 0 },
    envMap: { get value() { return pmrem(); } },
    ...pmremUniforms(material, pmrem),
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
    textures: [{ binding: 1, uniform: 'envMap', kind: 'cube', sampler: { binding: 2 } }],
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
  ['uUp', 'vec3f'],
  ['uZen', 'vec3f'],
  ['uHor', 'vec3f'],
  ['uTilt', 'f32'],
  ['uHeld', 'f32'],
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
  var sky = mix(U.uHor, U.uZen, clamp(dot(rf, U.uUp) * 1.4 + 0.2, 0.0, 1.0));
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
  let col = (sky * 1.5 + vec3f(0.03, 0.035, 0.045) * U.uHeld) * coat * refl * (1.0 - edge) + retCol * U.uHeld;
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

// The PAC-9 and viewmodel-kit share the colour calculation. Only the PAC-9
// asks for window depth.
const pac9MuzzleFlashWGSL = buildMuzzleFlashWGSL(false, true);
const pac9MuzzleFlashSuppressedWGSL = buildMuzzleFlashWGSL(true, true);

export function portViewmodelMuzzleFlash(material, suppressed = false, windowDepth = false) {
  const code = windowDepth
    ? (suppressed ? pac9MuzzleFlashSuppressedWGSL : pac9MuzzleFlashWGSL)
    : (suppressed ? muzzleFlashSuppressedWGSL : muzzleFlashWGSL);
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
