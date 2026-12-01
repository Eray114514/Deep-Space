// Line-for-line WGSL translations of the weapon materials in
// src/weapons/weapons-engine.js that viewmodel-wgsl.js (G13) does not cover:
//
//   weapon-finish (lit patches; MeshStandardMaterial / MeshPhysicalMaterial):
//     * 'kr7-body'  MA()  kr7:anodised / polymer / furniture ("kr7-body-1")
//     * 'kr7-hard'  SJ()  kr7:hardware ("kr7-hard-1")
//     * 'att-hard'  rF()  att:hardware, knurl / grip patterns ("gh-att-hard-1")
//     * 'camo'      aJ()  camo:<id>|<part> ("gh-camo-2", "-ember" with an
//                         emissive map); standard, physical with clearcoat +
//                         anisotropy (carbon) and physical + ember (obsidian)
//     * 'smg'       H4()  smg:<finish> triplanar wear ("smg-finish-1")
//   weapon-lens   vy()  att:lens:<kind>, ShaderMaterial, RET 0 / 1 / 2 and
//                       NO_PORTAL, portal (opaque) and transparent states
//   weapon-heat   qJ()  barrel heat glow, additive ShaderMaterial
//
// Translation sources are the programs WebGL compiled in game (KR-7 carbine
// and Vantage, VESPER 9, M12, STRIX 9) plus an obsidian camo and every
// attachment optic built on the side: compiled #56 kr7-body, #57 kr7-hard,
// #59 att-hard, #65 camo (standard), #77 camo (carbon: PHYSICAL, IOR,
// USE_CLEARCOAT, USE_ANISOTROPY), #312 camo (obsidian: PHYSICAL, IOR,
// USE_EMISSIVEMAP), #72 smg-finish, #75 / #60 / #66 / #313 lenses, #62 heat.
//
// In game every opaque weapon material also carries viewmodel-kit's
// applyDetailShader(kind -1) chained on top (patchWeaponMaterialsForWetness):
// the compiled program is "this patch + vm-detail". Whether the chain is
// there is only known at the first draw (it is added after the material is
// created), so the lit variant is chosen in onCompile from the uniforms the
// combined onBeforeCompile produces, and the detail blocks come from
// viewmodel-wgsl.js (VM_DETAIL_*). Placement follows the compiled programs:
// the detail roughness block sits right after roughnessmap_fragment and
// before the patch's own lines appended there; the detail bump right after
// the normal map (or before clearcoat_normal_fragment_begin when the patch
// replaced normal_fragment_maps, which is the same spot).
//
// three's shared WGSL lighting (../three-chunks-wgsl.js) has no clearcoat,
// anisotropy or IOR. The carbon camo needs them, so this file carries local
// line-for-line translations of the r185 GLSL (BRDF_GGX_Clearcoat,
// V_GGX_SmithCorrelated_Anisotropic, D_GGX_Anisotropic, the anisotropic
// BRDF_GGX, RE_Direct_Physical / RE_IndirectSpecular_Physical clearcoat
// lines, getIBLAnisotropyRadiance and the physical lights_fragment setup).
// Candidates for the shared library once another material needs them.
//
// Translation notes:
// - GLSL `mod(floor(kc.y), 2.0)` is floored modulo; WGSL `%` truncates, so it
//   is written out as x - 2 * floor(x / 2).
// - getTangentFrame negates dpdy (WebGPU window y runs down), as in G13.
// - Lens: `fs` (a local in GLSL) is renamed `fs_` (it would shadow the entry
//   point); the macro variants RET / NO_PORTAL are generated per material.
// - Lens and heat are ShaderMaterials without the logdepthbuf chunks: on
//   WebGL they write ordinary window depth while every other weapon program
//   writes logarithmic depth, so their depth tests against the gun are not
//   meaningful there. The WGSL world renderer uses one reversed depth for
//   all; see the G18 report. The heat's polygonOffset has no equivalent in
//   the renderer state (no depthBias field).
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './three-extra-chunks-wgsl.js';
import { VM_DETAIL_COMMON_WGSL, VM_DETAIL_ROUGHNESS_WGSL, VM_DETAIL_NORMAL_WGSL } from './viewmodel-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

// three's AdditiveBlending without premultiplied alpha (WebGLState):
// blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
const ADDITIVE = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
};
// NormalBlending + premultipliedAlpha, and the portal lens's CustomBlending
// (ONE, ONE_MINUS_SRC_ALPHA for colour and alpha): the same factors.
const PREMULTIPLIED = {
  color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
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
 * 1. Lit weapon finishes
 * ================================================================ */

// Per patch: material uniforms, sampled textures, extra vertex attributes and
// varyings, and the GLSL inserts in program order.
const PATCHES = {
  'kr7-body': {
    layout: [['uWear', 'vec4f'], ['uBareCol', 'vec3f'], ['uBareRM', 'vec2f'], ['uAltCol', 'vec3f'], ['uAltBare', 'vec3f'], ['uEdge', 'vec2f']],
    textures: ['uWearMap'],
    // color_fragment replaced: no diffuseColor *= vColor.
    color: (vc) => /* wgsl */`
  var krEdge = 0.0; var krAO = 1.0; var krAlt = 0.0;
  ${vc ? `krEdge = smoothstep(1.05, 1.9, in.vColor.r); krAO = clamp(in.vColor.g, 0.0, 1.0); krAlt = clamp(in.vColor.b, 0.0, 1.0);
  diffuseColor = vec4f(mix(diffuseColor.rgb, U.uAltCol, krAlt), diffuseColor.a);` : ''}`,
    metalness: /* wgsl */`
  {
    let kw = textureSample(uWearMap, uWearMapSampler, in.vNormalMapUv * U.uWear.w);
    let kv = textureSample(uWearMap, uWearMapSampler, in.vNormalMapUv * U.uWear.w * 0.27 + vec2f(0.37, 0.11));
    let lvl = mix(U.uWear.x, U.uWear.y, krEdge);
    let kt = smoothstep(0.98 - lvl, 1.08 - lvl, kw.r * 0.8 + kv.r * 0.2) * step(0.001, lvl) * U.uWear.z;
    // burnished edges: a little lighter and smoother even where the finish has not worn through
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 + U.uEdge.x * krEdge), diffuseColor.a);
    roughnessFactor *= 1.0 - U.uEdge.y * krEdge;
    diffuseColor = vec4f(diffuseColor.rgb * (0.88 + 0.24 * kv.b), diffuseColor.a);
    roughnessFactor = clamp(roughnessFactor * (0.86 + 0.28 * kv.g), 0.04, 1.0);
    diffuseColor = vec4f(mix(diffuseColor.rgb, mix(U.uBareCol, U.uAltBare, krAlt), kt), diffuseColor.a);
    roughnessFactor = mix(roughnessFactor, U.uBareRM.x, kt); metalnessFactor = mix(metalnessFactor, U.uBareRM.y, kt);
    diffuseColor = vec4f(diffuseColor.rgb * mix(0.3, 1.0, krAO), diffuseColor.a);
    roughnessFactor = mix(min(1.0, roughnessFactor + 0.35), roughnessFactor, krAO);
  }`,
  },
  'kr7-hard': {
    layout: [],
    textures: ['uWearMap'],
    attributes: [['aMR', 'vec3f']],
    varyings: [['vMR', 'vec3f', 'aMR']],
    roughness: /* wgsl */`
  let kv = textureSample(uWearMap, uWearMapSampler, in.vNormalMapUv * 0.045 + vec2f(0.2, 0.6));
  roughnessFactor = clamp(roughnessFactor * in.vMR.y * (0.88 + 0.26 * kv.g), 0.04, 1.0);
  diffuseColor = vec4f(diffuseColor.rgb * (0.9 + 0.2 * kv.b), diffuseColor.a);`,
    metalness: /* wgsl */`
  metalnessFactor = in.vMR.x;`,
  },
  'att-hard': {
    layout: [],
    textures: [],
    attributes: [['aMR', 'vec3f'], ['aK', 'vec3f']],
    varyings: [['vMR', 'vec3f', 'aMR'], ['vK', 'vec3f', 'aK']],
    roughness: /* wgsl */`
  roughnessFactor = clamp(roughnessFactor * in.vMR.y, 0.03, 1.0);`,
    metalness: /* wgsl */`
  metalnessFactor = in.vMR.x;`,
    // BQ, appended after normal_fragment_maps (after the vm-detail bump).
    normal: /* wgsl */`
  {
    let kq = in.vK.xy;
    let kfw = max(fwidth(kq.x), fwidth(kq.y)) + 1e-5;
    let ktb = getTangentFrame(-in.vViewPosition, normal, kq);
    if (in.vK.z > 0.5) {
      let kfade = 1.0 - smoothstep(0.28, 0.85, kfw);
      let kw = kfw * 1.2 + 0.03;
      var kg = vec2f(0.0); var kh = 0.5;
      if (in.vK.z < 1.5) {
        let kp = vec2f(kq.x + kq.y, kq.x - kq.y);
        let kt = fract(kp) - 0.5; let ka = abs(kt);
        kh = 1.0 - 2.0 * max(ka.x, ka.y);
        let ks = clamp(kt / kw, vec2f(-1.0), vec2f(1.0)) * clamp((0.5 - ka) / kw, vec2f(0.0), vec2f(1.0));
        let gp = select(vec2f(0.0, -ks.y), vec2f(-ks.x, 0.0), ka.x > ka.y);
        kg = vec2f(gp.x + gp.y, gp.x - gp.y);
      } else if (in.vK.z < 2.5) {
        let kt = fract(kq.x) - 0.5; kh = 1.0 - 2.0 * abs(kt);
        kg = vec2f(-clamp(kt / kw, -1.0, 1.0) * clamp((0.5 - abs(kt)) / kw, 0.0, 1.0), 0.0) * 1.3;
      } else if (in.vK.z < 3.5) {
        let kt = fract(kq.y) - 0.5; kh = 1.0 - 2.0 * abs(kt);
        kg = vec2f(0.0, -clamp(kt / kw, -1.0, 1.0) * clamp((0.5 - abs(kt)) / kw, 0.0, 1.0)) * 1.3;
      } else {
        var kc = kq; let kcy = floor(kc.y); kc.x += 0.5 * (kcy - 2.0 * floor(kcy / 2.0));
        let kt = fract(kc) - 0.5; let kd = length(kt);
        kh = 1.0 - smoothstep(0.10, 0.44, kd);
        kg = select(vec2f(0.0), -(kt / kd) * smoothstep(0.06, 0.2, kd) * (1.0 - smoothstep(0.36, 0.46, kd)) * 1.5, kd > 1e-4);
      }
      normal = normalize(normal - (ktb[0] * kg.x + ktb[1] * kg.y) * kfade);
      diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.62 + 0.78 * kh * kh, kfade), diffuseColor.a);
    }
  }`,
    emissive: /* wgsl */`
  totalEmissiveRadiance += in.vColor.rgb * in.vMR.z;`,
  },
  camo: {
    layout: [['uDetail', 'vec3f'], ['uWear', 'vec3f'], ['uUnderCol', 'vec3f'], ['uBareCol', 'vec3f'], ['uWearRM', 'vec4f'],
      ['uRoughMA', 'vec2f'], ['uCamoTime', 'f32'], ['uEmber', 'vec4f']],
    textures: ['uDetailMap'],
    color: (vc) => /* wgsl */`
  let camoD = textureSample(uDetailMap, uDetailMapSampler, in.vNormalMapUv * U.uDetail.x);
  var camoEdge = 0.0;
  var camoWorn = 0.0;
  ${vc ? 'camoEdge = step(1.05, in.vColor.r);' : ''}`,
    metalness: /* wgsl */`
  {
    let cw = texelRoughness.r;
    let lvl = mix(U.uWear.x, U.uWear.y, camoEdge);
    let t1 = smoothstep(0.96 - lvl, 1.03 - lvl, cw) * step(0.001, lvl);
    let l2 = lvl * U.uWear.z;
    let t2 = smoothstep(0.955 - l2, 1.045 - l2, cw) * step(0.001, l2);
    roughnessFactor = clamp(roughnessFactor * U.uRoughMA.x + U.uRoughMA.y + (camoD.b - 0.5) * U.uDetail.z, 0.03, 1.0);
    diffuseColor = vec4f(mix(diffuseColor.rgb, U.uUnderCol, t1), diffuseColor.a);
    roughnessFactor = mix(roughnessFactor, U.uWearRM.x, t1); metalnessFactor = mix(metalnessFactor, U.uWearRM.y, t1);
    diffuseColor = vec4f(mix(diffuseColor.rgb, U.uBareCol, t2), diffuseColor.a);
    roughnessFactor = mix(roughnessFactor, U.uWearRM.z, t2); metalnessFactor = mix(metalnessFactor, U.uWearRM.w, t2);
    camoWorn = t1;
  }`,
    // Replaces normal_fragment_maps.
    normalMaps: /* wgsl */`
  var mapN = textureSample(normalMapTex, normalMapSampler, in.vNormalMapUv).xyz * 2.0 - 1.0;
  mapN = vec3f(mapN.xy * U.normalScale, mapN.z);
  mapN = vec3f(mapN.xy + (camoD.xy * 2.0 - 1.0) * U.uDetail.y * (1.0 - 0.7 * camoWorn), mapN.z);
  normal = normalize(tbn * mapN);`,
    // Replaces emissivemap_fragment when the camo has an emissive map ("-ember").
    emissiveMap: /* wgsl */`
  let emissiveColor = textureSample(emissiveMapTex, emissiveMapSampler, in.vEmissiveMapUv);
  var cph = 0.5 + 0.5 * sin(6.2831853 * (emissiveColor.a * U.uEmber.x - U.uCamoTime * U.uEmber.y));
  cph = cph * cph * (3.0 - 2.0 * cph);
  let cbr = 0.84 + 0.16 * sin(U.uCamoTime * U.uEmber.z);
  // cooler embers are redder: green and blue fall away first
  totalEmissiveRadiance *= emissiveColor.rgb * vec3f(1.0, mix(0.5, 1.0, cph), mix(0.25, 1.0, cph)) * mix(U.uEmber.w, 1.0, cph) * cbr;`,
  },
  smg: {
    layout: [['uWear', 'vec4f'], ['uBareCol', 'vec3f'], ['uBareRM', 'vec2f'], ['uEdge', 'vec2f'], ['uVar', 'vec3f']],
    textures: ['uWearMap'],
    varyings: [['vSmgP', 'vec3f', 'position'], ['vSmgN', 'vec3f', 'normal']],
    functions: /* wgsl */`
fn smgTri(p: vec3f, w: vec3f) -> vec4f {
  return textureSample(uWearMap, uWearMapSampler, p.zy) * w.x + textureSample(uWearMap, uWearMapSampler, p.zx) * w.y
    + textureSample(uWearMap, uWearMapSampler, p.xy) * w.z;
}`,
    color: (vc) => /* wgsl */`
  var smgEdge = 0.0;
  ${vc ? 'smgEdge = smoothstep(1.05, 1.9, in.vColor.r);' : ''}`,
    metalness: /* wgsl */`
  {
    var sw = pow(abs(normalize(in.vSmgN)), vec3f(4.0)); sw /= (sw.x + sw.y + sw.z);
    let kw = smgTri(in.vSmgP * U.uWear.w, sw);
    let kv = smgTri(in.vSmgP * U.uWear.w * 0.23 + vec3f(0.37, 0.11, 0.53), sw);
    let lvl = mix(U.uWear.x, U.uWear.y, smgEdge);
    let kt = smoothstep(0.98 - lvl, 1.08 - lvl, kw.r * 0.8 + kv.r * 0.2) * step(0.001, lvl) * U.uWear.z;
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 + U.uEdge.x * smgEdge), diffuseColor.a);   // burnished edges even where the finish holds
    roughnessFactor *= 1.0 - U.uEdge.y * smgEdge;
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.5 * U.uVar.x + U.uVar.x * kv.b), diffuseColor.a);   // tone drifts across a panel
    roughnessFactor = clamp(roughnessFactor * (1.0 - 0.5 * U.uVar.y + U.uVar.y * kv.g) - U.uVar.z * kw.a * 0.5, 0.05, 1.0);   // sheen: handled areas, scratches
    diffuseColor = vec4f(mix(diffuseColor.rgb, U.uBareCol, kt), diffuseColor.a);
    roughnessFactor = mix(roughnessFactor, U.uBareRM.x, kt); metalnessFactor = mix(metalnessFactor, U.uBareRM.y, kt);
  }`,
  },
};

// lights_physical_pars_fragment pieces three-chunks-wgsl.js leaves out
// (USE_CLEARCOAT, USE_ANISOTROPY), and the env-map anisotropy radiance.
function physicalExtWGSL({ clearcoat, anisotropy }) {
  return /* wgsl */`
struct PhysicalExt {
  clearcoat: f32,
  clearcoatRoughness: f32,
  clearcoatF0: vec3f,
  clearcoatF90: f32,
  ior: f32,
  anisotropy: f32,
  alphaT: f32,
  anisotropyT: vec3f,
  anisotropyB: vec3f,
}
${anisotropy ? `
fn V_GGX_SmithCorrelated_Anisotropic(alphaT: f32, alphaB: f32, dotTV: f32, dotBV: f32, dotTL: f32, dotBL: f32, dotNV: f32, dotNL: f32) -> f32 {
  let gv = dotNL * length(vec3f(alphaT * dotTV, alphaB * dotBV, dotNV));
  let gl = dotNV * length(vec3f(alphaT * dotTL, alphaB * dotBL, dotNL));
  return 0.5 / max(gv + gl, EPSILON);
}
fn D_GGX_Anisotropic(alphaT: f32, alphaB: f32, dotNH: f32, dotTH: f32, dotBH: f32) -> f32 {
  let a2 = alphaT * alphaB;
  let v = vec3f(alphaB * dotTH, alphaT * dotBH, a2 * dotNH);
  let v2 = dot(v, v);
  let w2 = a2 / v2;
  return RECIPROCAL_PI * a2 * pow2(w2);
}` : ''}
${clearcoat ? `
fn BRDF_GGX_Clearcoat(lightDir: vec3f, viewDir: vec3f, normal: vec3f, ext: PhysicalExt) -> vec3f {
  let f0 = ext.clearcoatF0;
  let f90 = ext.clearcoatF90;
  let roughness = ext.clearcoatRoughness;
  let alpha = pow2(roughness);
  let halfDir = normalize(lightDir + viewDir);
  let dotNL = saturate(dot(normal, lightDir));
  let dotNV = saturate(dot(normal, viewDir));
  let dotNH = saturate(dot(normal, halfDir));
  let dotVH = saturate(dot(viewDir, halfDir));
  let F = F_Schlick(f0, f90, dotVH);
  let V = V_GGX_SmithCorrelated(alpha, dotNL, dotNV);
  let D = D_GGX(alpha, dotNH);
  return F * (V * D);
}` : ''}
fn BRDF_GGX_Ext(lightDir: vec3f, viewDir: vec3f, normal: vec3f, material: PhysicalMaterial, ext: PhysicalExt) -> vec3f {
  let f0 = material.specularColorBlended;
  let f90 = material.specularF90;
  let roughness = material.roughness;
  let alpha = pow2(roughness);
  let halfDir = normalize(lightDir + viewDir);
  let dotNL = saturate(dot(normal, lightDir));
  let dotNV = saturate(dot(normal, viewDir));
  let dotNH = saturate(dot(normal, halfDir));
  let dotVH = saturate(dot(viewDir, halfDir));
  let F = F_Schlick(f0, f90, dotVH);
${anisotropy ? `
  let dotTL = dot(ext.anisotropyT, lightDir);
  let dotTV = dot(ext.anisotropyT, viewDir);
  let dotTH = dot(ext.anisotropyT, halfDir);
  let dotBL = dot(ext.anisotropyB, lightDir);
  let dotBV = dot(ext.anisotropyB, viewDir);
  let dotBH = dot(ext.anisotropyB, halfDir);
  let V = V_GGX_SmithCorrelated_Anisotropic(ext.alphaT, alpha, dotTV, dotBV, dotTL, dotBL, dotNV, dotNL);
  let D = D_GGX_Anisotropic(ext.alphaT, alpha, dotNH, dotTH, dotBH);` : `
  let V = V_GGX_SmithCorrelated(alpha, dotNL, dotNV);
  let D = D_GGX(alpha, dotNH);`}
  return F * (V * D);
}
fn BRDF_GGX_Multiscatter_Ext(lightDir: vec3f, viewDir: vec3f, normal: vec3f, material: PhysicalMaterial, ext: PhysicalExt) -> vec3f {
  let singleScatter = BRDF_GGX_Ext(lightDir, viewDir, normal, material, ext);
  let dotNL = saturate(dot(normal, lightDir));
  let dotNV = saturate(dot(normal, viewDir));
  let dfgV = dfgSample(vec2f(material.roughness, dotNV));
  let dfgL = dfgSample(vec2f(material.roughness, dotNL));
  let FssEss_V = material.specularColorBlended * dfgV.x + material.specularF90 * dfgV.y;
  let FssEss_L = material.specularColorBlended * dfgL.x + material.specularF90 * dfgL.y;
  let Ess_V = dfgV.x + dfgV.y;
  let Ess_L = dfgL.x + dfgL.y;
  let Ems_V = 1.0 - Ess_V;
  let Ems_L = 1.0 - Ess_L;
  let Favg = material.specularColorBlended + (1.0 - material.specularColorBlended) * 0.047619;
  let Fms = FssEss_V * FssEss_L * Favg / (1.0 - Ems_V * Ems_L * Favg + EPSILON);
  let compensationFactor = Ems_V * Ems_L;
  let multiScatter = Fms * compensationFactor;
  return singleScatter + multiScatter;
}
fn RE_Direct_PhysicalExt(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, ext: PhysicalExt,
    reflectedLight: ptr<function, ReflectedLight>, clearcoatSpecularDirect: ptr<function, vec3f>) {
  let dotNL = saturate(dot(geometryNormal, directLight.direction));
  let irradiance = dotNL * directLight.color;
${clearcoat ? `
  let dotNLcc = saturate(dot(geometryClearcoatNormal, directLight.direction));
  let ccIrradiance = dotNLcc * directLight.color;
  *clearcoatSpecularDirect += ccIrradiance * BRDF_GGX_Clearcoat(directLight.direction, geometryViewDir, geometryClearcoatNormal, ext);` : ''}
  (*reflectedLight).directSpecular += irradiance * BRDF_GGX_Multiscatter_Ext(directLight.direction, geometryViewDir, geometryNormal, material, ext);
  (*reflectedLight).directDiffuse += irradiance * BRDF_Lambert(material.diffuseContribution);
}
${anisotropy ? `
fn getIBLAnisotropyRadiance(viewDir: vec3f, normal: vec3f, roughness: f32, bitangent: vec3f, anisotropy: f32) -> vec3f {
  var bentNormal = cross(bitangent, viewDir);
  bentNormal = normalize(cross(bentNormal, bitangent));
  bentNormal = normalize(mix(bentNormal, normal, pow2(pow2(1.0 - anisotropy * (1.0 - roughness)))));
  return getIBLRadiance(viewDir, bentNormal, roughness);
}` : ''}
`;
}

const finishVariantCache = new Map();

function buildFinishVariant(v) {
  const key = JSON.stringify(v);
  const cached = finishVariantCache.get(key);
  if (cached) return cached;
  const P = PATCHES[v.patch];
  const { detail, hasMap, hasMetalnessMap, physical, clearcoat, anisotropy, ember, vertexColors, doubleSide } = v;
  const ext = physical;

  const layout = [
    ['diffuse', 'vec3f'],
    ['opacity', 'f32'],
    ['emissive', 'vec3f'],
    ['roughness', 'f32'],
    ['metalness', 'f32'],
    ['fog', 'f32'],
    ['useEnvMap', 'f32'],
    ['normalScale', 'vec2f'],
    ...(detail ? [['uVmDetailKind', 'f32'], ['uRain', 'f32'], ['uVmWorldUp', 'vec3f']] : []),
    ...(physical ? [['ior', 'f32'], ['specularIntensity', 'f32'], ['specularColor', 'vec3f']] : []),
    ...(clearcoat ? [['clearcoat', 'f32'], ['clearcoatRoughness', 'f32']] : []),
    ...(anisotropy ? [['anisotropyVector', 'vec2f'], ['anisotropyMapTransform', 'mat3x3f']] : []),
    ...(hasMap ? [['mapTransform', 'mat3x3f']] : []),
    ['normalMapTransform', 'mat3x3f'],
    ['roughnessMapTransform', 'mat3x3f'],
    ...(hasMetalnessMap ? [['metalnessMapTransform', 'mat3x3f']] : []),
    ...(ember ? [['emissiveMapTransform', 'mat3x3f']] : []),
    ...P.layout,
    ...ENVMAP_CUBE_UV_LAYOUT,
  ];

  const textures = [];
  const texDecls = [];
  let nextBinding = 1;
  const addTexture = (uniform, name) => {
    const bTex = nextBinding++, bSamp = nextBinding++;
    textures.push({ binding: bTex, uniform, kind: '2d', sampler: { binding: bSamp } });
    texDecls.push(`@group(2) @binding(${bTex}) var ${name}: texture_2d<f32>;`);
    texDecls.push(`@group(2) @binding(${bSamp}) var ${name === 'envMap' ? 'envMapSampler' : name.replace(/Tex$/, '') + 'Sampler'}: sampler;`);
  };
  addTexture('envMap', 'envMap');
  if (hasMap) addTexture('map', 'mapTex');
  addTexture('normalMap', 'normalMapTex');
  addTexture('roughnessMap', 'roughnessMapTex');
  if (hasMetalnessMap) addTexture('metalnessMap', 'metalnessMapTex');
  if (ember) addTexture('emissiveMap', 'emissiveMapTex');
  if (anisotropy) addTexture('anisotropyMap', 'anisotropyMapTex');
  for (const name of P.textures) addTexture(name, name);

  const attributes = [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']];
  if (vertexColors) attributes.push(['color', 'vec3f']);
  attributes.push(...(P.attributes || []));
  const vsInputs = attributes.map(([name, type], i) => `  @location(${i}) ${name}: ${type},`);

  const varyings = [
    ['vViewPosition', 'vec3f'], ['vNormal', 'vec3f'], ['vFogDepth', 'f32'], ['vDirectionalShadowCoord0', 'vec4f'],
    ...(detail ? [['vVmObjP', 'vec3f'], ['vVmWNrm', 'vec3f'], ['vVmONrm', 'vec3f']] : []),
    ...(vertexColors ? [['vColor', 'vec4f']] : []),
    ...(hasMap ? [['vMapUv', 'vec2f']] : []),
    ['vNormalMapUv', 'vec2f'],
    ['vRoughnessMapUv', 'vec2f'],
    ...(hasMetalnessMap ? [['vMetalnessMapUv', 'vec2f']] : []),
    ...(ember ? [['vEmissiveMapUv', 'vec2f']] : []),
    ...(anisotropy ? [['vAnisotropyMapUv', 'vec2f']] : []),
    ...(P.varyings || []).map(([n, t]) => [n, t]),
  ];
  const vOut = varyings.map(([n, t], i) => `  @location(${i}) ${n}: ${t},`);

  const code = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('WeaponFinishUniforms', layout)}
@group(2) @binding(0) var<uniform> U: WeaponFinishUniforms;
${texDecls.join('\n')}

${ENVMAP_CUBE_UV_WGSL}
${GET_TANGENT_FRAME_WGSL}
${detail ? VM_DETAIL_COMMON_WGSL : ''}
${P.functions || ''}
${ext ? physicalExtWGSL({ clearcoat, anisotropy }) : ''}

struct VOut {
  @builtin(position) position: vec4f,
${vOut.join('\n')}
}

@vertex fn vs(
${vsInputs.join('\n')}
) -> VOut {
  var out: VOut;
  ${hasMap ? 'out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;' : ''}
  out.vNormalMapUv = (U.normalMapTransform * vec3f(uv, 1.0)).xy;
  ${hasMetalnessMap ? 'out.vMetalnessMapUv = (U.metalnessMapTransform * vec3f(uv, 1.0)).xy;' : ''}
  out.vRoughnessMapUv = (U.roughnessMapTransform * vec3f(uv, 1.0)).xy;
  ${ember ? 'out.vEmissiveMapUv = (U.emissiveMapTransform * vec3f(uv, 1.0)).xy;' : ''}
  ${anisotropy ? 'out.vAnisotropyMapUv = (U.anisotropyMapTransform * vec3f(uv, 1.0)).xy;' : ''}
  ${vertexColors ? 'out.vColor = vec4f(1.0); out.vColor = vec4f(out.vColor.rgb * color, out.vColor.a);' : ''}
  var objectNormal = vec3f(normal);
  var transformed = vec3f(position);
  /* world_deform_vertex */
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  ${detail ? `out.vVmObjP = position; out.vVmONrm = normal;
  let m3 = mat3x3f(object.modelMatrix[0].xyz, object.modelMatrix[1].xyz, object.modelMatrix[2].xyz);
  out.vVmWNrm = normalize(m3 * normal);` : ''}
  ${(P.varyings || []).map(([n, , src]) => `out.${n} = ${src};`).join(' ')}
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
  var totalEmissiveRadiance = U.emissive;
  ${hasMap ? 'let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv); diffuseColor *= sampledDiffuseColor;' : ''}
  ${P.color ? P.color(vertexColors) : (vertexColors ? 'diffuseColor *= in.vColor;' : '')}
  var roughnessFactor = U.roughness;
  let texelRoughness = textureSample(roughnessMapTex, roughnessMapSampler, in.vRoughnessMapUv);
  roughnessFactor *= texelRoughness.g;
${detail ? VM_DETAIL_ROUGHNESS_WGSL : ''}
${P.roughness || ''}
  var metalnessFactor = U.metalness;
  ${hasMetalnessMap ? 'let texelMetalness = textureSample(metalnessMapTex, metalnessMapSampler, in.vMetalnessMapUv); metalnessFactor *= texelMetalness.b;' : ''}
${P.metalness || ''}
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  ${doubleSide ? 'normal *= faceDirection;' : ''}
  var tbn = getTangentFrame(-in.vViewPosition, normal, in.vNormalMapUv);
  ${doubleSide ? 'tbn[0] *= faceDirection; tbn[1] *= faceDirection;' : ''}
  let nonPerturbedNormal = normal;
${P.normalMaps || `
  var mapN = textureSample(normalMapTex, normalMapSampler, in.vNormalMapUv).xyz * 2.0 - 1.0;
  mapN = vec3f(mapN.xy * U.normalScale, mapN.z);
  normal = normalize(tbn * mapN);`}
${detail ? VM_DETAIL_NORMAL_WGSL : ''}
${P.normal || ''}
  ${clearcoat ? 'let clearcoatNormal = nonPerturbedNormal;' : ''}
${ember ? P.emissiveMap : ''}
${P.emissive || ''}

  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(dpdx(nonPerturbedNormal)), abs(dpdy(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = max(roughnessFactor, 0.0525);
  material.roughness += geometryRoughness;
  material.roughness = min(material.roughness, 1.0);
${physical ? `
  var ext: PhysicalExt;
  ext.ior = U.ior;
  let specularIntensityFactor = U.specularIntensity;
  let specularColorFactor = U.specularColor;
  material.specularF90 = mix(specularIntensityFactor, 1.0, metalnessFactor);
  material.specularColor = min(pow2((ext.ior - 1.0) / (ext.ior + 1.0)) * specularColorFactor, vec3f(1.0)) * specularIntensityFactor;
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);` : `
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;`}
${clearcoat ? `
  ext.clearcoat = U.clearcoat;
  ext.clearcoatRoughness = U.clearcoatRoughness;
  ext.clearcoatF0 = vec3f(0.04);
  ext.clearcoatF90 = 1.0;
  ext.clearcoat = saturate(ext.clearcoat);
  ext.clearcoatRoughness = max(ext.clearcoatRoughness, 0.0525);
  ext.clearcoatRoughness += geometryRoughness;
  ext.clearcoatRoughness = min(ext.clearcoatRoughness, 1.0);` : ''}
${anisotropy ? `
  let anisotropyMat = mat2x2f(U.anisotropyVector.x, U.anisotropyVector.y, -U.anisotropyVector.y, U.anisotropyVector.x);
  let anisotropyPolar = textureSample(anisotropyMapTex, anisotropyMapSampler, in.vAnisotropyMapUv).rgb;
  var anisotropyV = anisotropyMat * normalize(2.0 * anisotropyPolar.rg - vec2f(1.0)) * anisotropyPolar.b;
  ext.anisotropy = length(anisotropyV);
  if (ext.anisotropy == 0.0) {
    anisotropyV = vec2f(1.0, 0.0);
  } else {
    anisotropyV /= ext.anisotropy;
    ext.anisotropy = saturate(ext.anisotropy);
  }
  ext.alphaT = mix(pow2(material.roughness), 1.0, pow2(ext.anisotropy));
  ext.anisotropyT = tbn[0] * anisotropyV.x + tbn[1] * anisotropyV.y;
  ext.anisotropyB = tbn[1] * anisotropyV.x - tbn[0] * anisotropyV.y;` : ''}

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  var geometryClearcoatNormal = vec3f(0.0);
  ${clearcoat ? 'geometryClearcoatNormal = clearcoatNormal;' : ''}
  var clearcoatSpecularDirect = vec3f(0.0);
  var clearcoatSpecularIndirect = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    ${ext ? 'RE_Direct_PhysicalExt(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, ext, &reflectedLight, &clearcoatSpecularDirect);'
    : 'RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);'}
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
    ${ext ? 'RE_Direct_PhysicalExt(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, ext, &reflectedLight, &clearcoatSpecularDirect);'
    : 'RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);'}
  }
  var iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  var radiance = vec3f(0.0);
  var clearcoatRadiance = vec3f(0.0);
  if (U.useEnvMap > 0.5) {
    iblIrradiance += getIBLIrradiance(geometryNormal);
    ${anisotropy ? 'radiance += getIBLAnisotropyRadiance(geometryViewDir, geometryNormal, material.roughness, ext.anisotropyB, ext.anisotropy);'
    : 'radiance += getIBLRadiance(geometryViewDir, geometryNormal, material.roughness);'}
    ${clearcoat ? 'clearcoatRadiance += getIBLRadiance(geometryViewDir, geometryClearcoatNormal, ext.clearcoatRoughness);' : ''}
  }
  RE_IndirectDiffuse(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  ${clearcoat ? 'clearcoatSpecularIndirect += clearcoatRadiance * EnvironmentBRDF(geometryClearcoatNormal, geometryViewDir, ext.clearcoatF0, ext.clearcoatF90, ext.clearcoatRoughness);' : ''}
  RE_IndirectSpecular(radiance, iblIrradiance, clearcoatRadiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  let totalDiffuse = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  let totalSpecular = reflectedLight.directSpecular + reflectedLight.indirectSpecular;
  var outgoingLight = totalDiffuse + totalSpecular + totalEmissiveRadiance;
  ${clearcoat ? `let dotNVcc = saturate(dot(geometryClearcoatNormal, geometryViewDir));
  let Fcc = F_Schlick(ext.clearcoatF0, ext.clearcoatF90, dotNVcc);
  outgoingLight = outgoingLight * (1.0 - ext.clearcoat * Fcc) + (clearcoatSpecularDirect + clearcoatSpecularIndirect) * ext.clearcoat;` : ''}
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;
  const built = { code, layout, textures, attributes };
  finishVariantCache.set(key, built);
  return built;
}

const FINISH_PATCH_UNIFORMS = ['uVmDetailKind', 'uRain', 'uVmWorldUp'];

/**
 * Port for a weapons-engine.js lit finish. `patch` names the onBeforeCompile
 * (see PATCHES). The game's onBeforeCompile, including any chained
 * viewmodel-kit detail pass, runs at the first draw on a stand-in shader
 * (runOnBeforeCompile) so both backends share its uniform objects.
 */
export const portWeaponFinish = worldMaterialPort(function (material, patch) {
  if (!material || (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial) || !PATCHES[patch]) return material;
  const P = PATCHES[patch];
  const emissive = new THREE.Color();
  const normalScale = new THREE.Vector2();
  const anisotropyVector = new THREE.Vector2();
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
  let fallbackRain = { value: 0 };
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    normalScale: {
      get value() {
        normalScale.copy(material.normalScale);
        if (material.side === THREE.BackSide) normalScale.negate();
        return normalScale;
      },
    },
    uVmDetailKind: { value: -1 },
    uRain: {
      get value() { return (material.userData?._vmWetUniform || fallbackRain).value; },
      set value(v) { (material.userData?._vmWetUniform || fallbackRain).value = v; },
    },
    uVmWorldUp: { value: new THREE.Vector3(0, 1, 0) },
    ior: { get value() { return material.ior; } },
    specularIntensity: { get value() { return material.specularIntensity; } },
    specularColor: { get value() { return material.specularColor; } },
    clearcoat: { get value() { return material.clearcoat; } },
    clearcoatRoughness: { get value() { return material.clearcoatRoughness; } },
    anisotropyVector: {
      get value() {
        return anisotropyVector.set(material.anisotropy * Math.cos(material.anisotropyRotation),
          material.anisotropy * Math.sin(material.anisotropyRotation));
      },
    },
    mapTransform: uvTransformOf(() => material.map),
    normalMapTransform: uvTransformOf(() => material.normalMap),
    roughnessMapTransform: uvTransformOf(() => material.roughnessMap),
    metalnessMapTransform: uvTransformOf(() => material.metalnessMap),
    emissiveMapTransform: uvTransformOf(() => material.emissiveMap),
    anisotropyMapTransform: uvTransformOf(() => material.anisotropyMap),
    map: { get value() { return material.map; } },
    normalMap: { get value() { return material.normalMap; } },
    roughnessMap: { get value() { return material.roughnessMap; } },
    metalnessMap: { get value() { return material.metalnessMap; } },
    emissiveMap: { get value() { return material.emissiveMap; } },
    anisotropyMap: { get value() { return material.anisotropyMap; } },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
  };

  const desc = {
    code: '',
    deformation: true,
    layout: [],
    uniforms,
    attributes: [],
    textures: [],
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
      // WebGL: the game's patch (and any chained vm-detail) runs now.
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      const detail = shader.uniforms.uVmDetailKind !== undefined;
      for (const name of [...P.layout.map(([n]) => n), ...P.textures]) {
        if (!shader.uniforms[name]) throw new Error(`weapon-finish ${patch}: patch uniform ${name} missing`);
        uniforms[name] = shader.uniforms[name];
      }
      if (detail) {
        uniforms.uVmDetailKind = shader.uniforms.uVmDetailKind;
        fallbackRain = shader.uniforms.uRain;
        uniforms.uVmWorldUp = shader.uniforms.uVmWorldUp;
      }
      const physical = Boolean(mat.isMeshPhysicalMaterial);
      const built = buildFinishVariant({
        patch, detail,
        hasMap: Boolean(mat.map),
        hasMetalnessMap: Boolean(mat.metalnessMap),
        physical,
        clearcoat: physical && mat.clearcoat > 0,
        anisotropy: physical && mat.anisotropy > 0,
        // The "-ember" program: the camo patch replaces emissivemap_fragment.
        ember: patch === 'camo' && Boolean(mat.emissiveMap),
        vertexColors: Boolean(mat.vertexColors),
        doubleSide: mat.side === THREE.DoubleSide,
      });
      if (!mat.normalMap || !mat.roughnessMap) throw new Error(`weapon-finish ${patch}: expected normalMap and roughnessMap`);
      if (physical && mat.anisotropy > 0 && !mat.anisotropyMap) throw new Error(`weapon-finish ${patch}: anisotropy without anisotropyMap`);
      desc.code = built.code;
      desc.layout = built.layout;
      desc.attributes = built.attributes;
      desc.textures = built.textures;
    },
  };
  material.userData.wgslWorld = desc;
  return material;
}, { userData: ['_vmWetUniform'] });

/* ================================================================
 * 2. Attachment optic lens (vy, att:lens:<kind>)
 * ================================================================ */

const LENS_LAYOUT = [
  ['uColor', 'vec3f'],
  ['uBright', 'f32'],
  ['uTint', 'vec4f'],
  ['uCoat', 'vec4f'],
  ['uRet', 'vec4f'],
  ['uScope', 'vec4f'],
  ['uCenter', 'vec3f'],
  ['uObjR', 'f32'],
];

const lensCodeCache = new Map();

function buildLensWGSL(RET, noPortal) {
  const key = `${RET}|${noPortal ? 1 : 0}`;
  if (lensCodeCache.has(key)) return lensCodeCache.get(key);
  const code = /* wgsl */`
${struct('LensUniforms', LENS_LAYOUT)}
@group(2) @binding(0) var<uniform> U: LensUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vView: vec3f,
  @location(1) vN: vec3f,
  @location(2) vF: vec3f,
  @location(3) vR: vec3f,
  @location(4) vU: vec3f,
  @location(5) vC: vec3f,
  @location(6) vLocal: vec3f,
  @location(7) vGlass: f32,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) aGlass: f32,
) -> VOut {
  var out: VOut;
  let p = object.modelViewMatrix * vec4f(position, 1.0);
  out.vView = p.xyz;
  out.vF = normalize((object.modelViewMatrix * vec4f(0.0, 0.0, -1.0, 0.0)).xyz);
  out.vR = normalize((object.modelViewMatrix * vec4f(1.0, 0.0, 0.0, 0.0)).xyz);
  out.vU = normalize((object.modelViewMatrix * vec4f(0.0, 1.0, 0.0, 0.0)).xyz);
  out.vC = (object.modelViewMatrix * vec4f(U.uCenter, 1.0)).xyz;
  out.vN = object.normalMatrix * normal;
  out.vLocal = position; out.vGlass = aGlass;
  out.position = frame.projectionMatrix * p;
  return out;
}

// what the glass mirrors, in the gun's own frame (x right, y up, z back): teal sky, warm horizon, a low orange sun
// behind the shooter's left shoulder
fn envMap(r: vec3f) -> vec3f {
  var c = mix(vec3f(0.075, 0.055, 0.042), vec3f(0.15, 0.25, 0.36), smoothstep(-0.3, 0.6, r.y));
  // a run of tall sunset-lit windows all around (bright panes, dark mullions), strongest towards the sun
  let az = atan2(r.x, r.z);
  let pane = smoothstep(0.15, 0.5, sin(az * 7.0 + 0.9));
  let band = smoothstep(-0.16, -0.05, r.y) * (1.0 - smoothstep(0.38, 0.5, r.y));
  let sunSide = 0.22 + 0.78 * max(0.0, dot(normalize(r.xz + 1e-5), vec2f(-0.464, 0.886)));
  c += vec3f(1.9, 1.1, 0.52) * pane * band * sunSide;
  c += vec3f(0.5, 0.56, 0.62) * smoothstep(0.80, 0.9, r.y) * 0.5;                  // soft ceiling light
  let sun = max(dot(r, vec3f(-0.44, 0.31, 0.84)), 0.0);
  c += vec3f(5.2, 2.7, 1.1) * (pow(sun, 70.0) + 0.08 * pow(sun, 6.0));
  return c;
}
fn seg(p: vec2f, a: vec2f, b: vec2f) -> f32 { let pa = p - a; let ba = b - a; return length(pa - ba * clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0)); }
fn hash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let d = normalize(in.vView); let f = normalize(in.vF); let rr = normalize(in.vR); let uu = normalize(in.vU);
  var n = normalize(in.vN); if (!frontFacing) { n = -n; }
  let ndv = clamp(-dot(d, n), 0.0, 1.0); let fres = pow(1.0 - ndv, 4.0);
  let rv = reflect(d, n);
  let E = envMap(vec3f(dot(rv, rr), dot(rv, uu), -dot(rv, f)));
  let fz = dot(d, f);
  let ang = vec2f(dot(d, rr), dot(d, uu)) / max(abs(fz), 1e-4);      // tan-angles off the optical axis
  let fwa = fwidth(ang); let px = 0.7 * max(fwa.x, fwa.y) + 1e-6;
  let rad = length(ang);
  var col = vec3f(0.0); var a = 0.0;
  if (in.vGlass > 1.5 && in.vGlass < 2.5) {
    // ground edge: frosted, greenish, catches the light
    a = 0.62 + 0.3 * fres;
    col = vec3f(0.035, 0.07, 0.062) * (0.25 + 0.9 * E.g) + E * (0.05 + 0.5 * fres);
  } else if (in.vGlass > 2.5) {
    // objective: you look into a black tube through multi-coated glass
    let t = 1.0 - ndv;
    let coat = mix(vec3f(0.16, 0.85, 0.42), vec3f(0.78, 0.22, 0.95), smoothstep(0.03, 0.55, t));
    let lr = length(in.vLocal.xy - U.uCenter.xy) / U.uObjR;
    let rv2 = reflect(d, normalize(n + f * 1.35));                        // ghost off the inner elements
    let E2 = envMap(vec3f(dot(rv2, rr), dot(rv2, uu), -dot(rv2, f)));
    col = vec3f(0.004, 0.005, 0.007) + E * coat * (0.05 + 0.8 * fres) + E2 * coat.zxy * 0.025 * (1.0 - lr * lr);
    col += coat * 0.01 * smoothstep(0.55, 1.0, lr);
    a = 1.0;
  } else if (fz > 0.0) {
    // looking down-range through the glass
${RET === 2 ? `
    if (in.vGlass < 0.5) {
      let e = vec3f(-dot(in.vC, rr), -dot(in.vC, uu), dot(in.vC, f));          // eye in the scope's frame, metres; e.z = behind the ocular
      let fs_ = 1.0 - smoothstep(U.uScope.z - 0.016, U.uScope.z, rad);         // field stop
      let bp = e.xy + ang * (e.z - U.uScope.x);                               // where this field angle's beam passes the eye
      let ep = 1.0 - smoothstep(U.uScope.y * 0.5, U.uScope.y, length(bp));    // exit pupil (scope shadow)
      var vis = fs_ * ep * step(0.0, e.z);
${noPortal ? `      vis = 0.0;
` : ''}      vis *= 1.0 - 0.32 * smoothstep(U.uScope.z * 0.62, U.uScope.z, rad);        // falloff towards the edge of the field
      let p = ang / U.uRet.x;
      // etched glass reticle
      let chev = min(seg(p, vec2f(0.0), vec2f(-0.0105, -0.0185)), seg(p, vec2f(0.0), vec2f(0.0105, -0.0185))) - 0.0016;
      let pa = atan2(p.x, -p.y); let pr = length(p); let g0 = 0.72;
      var shoe = abs(pr - 0.052) - 0.0024;
      if (abs(pa) < g0) { shoe = min(length(p - 0.052 * vec2f(sin(g0), -cos(g0))), length(p - 0.052 * vec2f(-sin(g0), -cos(g0)))) - 0.0024; }
      let lit = min(chev, shoe);
      var etch = seg(p, vec2f(0.0, -0.030), vec2f(0.0, -0.152)) - 0.0008;
      etch = min(etch, seg(p, vec2f(-0.020, -0.047), vec2f(0.020, -0.047)) - 0.0010);
      etch = min(etch, seg(p, vec2f(-0.016, -0.072), vec2f(0.016, -0.072)) - 0.0010);
      etch = min(etch, seg(p, vec2f(-0.0125, -0.100), vec2f(0.0125, -0.100)) - 0.0010);
      etch = min(etch, seg(p, vec2f(-0.0095, -0.131), vec2f(0.0095, -0.131)) - 0.0010);
      let q = abs(p);
      etch = min(etch, max(abs(q.y) - 0.0042 * smoothstep(0.098, 0.125, q.x) - 0.0006, 0.100 - q.x));      // side posts, tapered tips
      etch = min(etch, max(abs(p.x) - 0.0042 * smoothstep(0.168, 0.195, -p.y) - 0.0006, 0.170 + p.y));     // bottom post
      let w = px / U.uRet.x;
      let mEtch = 1.0 - smoothstep(-w, w, min(etch, lit));
      let mLit = 1.0 - smoothstep(-w, w, lit);
      let glow = exp(-max(lit, 0.0) / 0.0045) * 0.16;
      let clearA = U.uTint.a;
      a = 1.0 - vis * (1.0 - clearA) * (1.0 - 0.95 * mEtch);
      col = U.uTint.rgb * clearA * vis;
      col += U.uColor * U.uBright * U.uScope.w * vis * (mLit + glow * (1.0 - mLit));
      col += E * vec3f(0.55, 0.36, 0.8) * (0.006 + 0.5 * (1.0 - ndv) * (1.0 - ndv));   // coating sheen on the eyepiece
    } else` : ''}
    {
      a = U.uTint.a + 0.22 * fres;
      col = U.uTint.rgb * a + E * (0.004 + 0.34 * fres);
      if (in.vGlass < 0.5) {
${RET === 0 ? `
        let core = 1.0 - smoothstep(U.uRet.x - px, U.uRet.x + px, rad);
        let halo = 0.11 * exp(-rad * rad / (U.uRet.x * U.uRet.x * 14.0)) + 0.018 * exp(-rad / (U.uRet.x * 7.0));
        col += U.uColor * U.uBright * (core + halo);` : ''}${RET === 1 ? `
        let ring = abs(rad - U.uRet.x) - U.uRet.y;
        let q = abs(ang); let t = select(q.yx, q, q.x > q.y);
        let tick = max(t.y - U.uRet.y * 0.9, max(U.uRet.x - t.x, t.x - U.uRet.x - U.uRet.z));
        let m = 1.0 - smoothstep(-px, px, min(ring, tick));
        let core = 1.0 - smoothstep(U.uRet.w - px, U.uRet.w + px, rad);
        let sp = 0.74 + 0.5 * hash(floor(ang * 4200.0));                 // laser speckle
        let halo = 0.07 * exp(-max(min(ring, tick), 0.0) / (U.uRet.y * 3.0)) + 0.10 * exp(-rad * rad / (U.uRet.w * U.uRet.w * 12.0));
        col += U.uColor * U.uBright * ((m * 0.82 + core) * sp + halo);` : ''}
      }
    }
  } else {
    // from the muzzle side: the coating mirrors the world
    a = U.uCoat.a + (1.0 - U.uCoat.a) * fres;
    col = U.uCoat.rgb * (E * 0.9 + 0.035) * a;
  }
  return vec4f(col, a);
}
`;
  lensCodeCache.set(key, code);
  return code;
}

export function portWeaponLens(material) {
  if (!material?.isShaderMaterial) return material;
  const RET = Number(material.defines?.RET ?? 0);
  const noPortal = material.defines?.NO_PORTAL !== undefined;
  material.userData.wgslWorld = {
    code: buildLensWGSL(RET, noPortal),
    layout: LENS_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['aGlass', 'f32']],
    // The portal prism is an opaque-list draw (renderOrder -100) that still
    // blends; the others are double-sided premultiplied transparents.
    get phase() { return material.transparent ? 'transparent' : 'opaque'; },
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: PREMULTIPLIED,
      };
    },
    castShadow: false,
  };
  return material;
}

/* ================================================================
 * 3. Barrel heat glow (qJ)
 * ================================================================ */

const HEAT_LAYOUT = [
  ['uZ', 'vec2f'],
  ['uHeat', 'f32'],
];

export const weaponHeatWGSL = /* wgsl */`
${struct('HeatUniforms', HEAT_LAYOUT)}
@group(2) @binding(0) var<uniform> U: HeatUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vK: f32,
  @location(1) vN: vec3f,
  @location(2) vV: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
) -> VOut {
  var out: VOut;
  out.vK = clamp((U.uZ.x - position.z) / U.uZ.y, 0.0, 1.0);
  let mv = object.modelViewMatrix * vec4f(position, 1.0);
  out.vN = object.normalMatrix * normal;
  out.vV = -mv.xyz;
  out.position = frame.projectionMatrix * mv;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let f = 0.5 + 0.5 * abs(dot(normalize(in.vN), normalize(in.vV)));
  let k = smoothstep(0.1, 1.0, in.vK);
  let c = mix(vec3f(0.85, 0.05, 0.01), vec3f(2.4, 0.62, 0.1), k * U.uHeat) * U.uHeat * (0.16 + 0.84 * k) * f;
  return vec4f(c, 1.0);
}
`;

export function portWeaponHeat(material) {
  if (!material?.isShaderMaterial) return material;
  material.userData.wgslWorld = {
    code: weaponHeatWGSL,
    layout: HEAT_LAYOUT,
    uniforms: material.uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f']],
    phase: 'transparent',
    get state() {
      return { depthTest: true, depthWrite: false, cullMode: CULL[material.side] ?? 'back', blend: ADDITIVE };
    },
    castShadow: false,
  };
  return material;
}
