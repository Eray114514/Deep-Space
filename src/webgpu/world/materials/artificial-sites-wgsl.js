// Line-for-line WGSL translation of the civilization sites' lit material
// (src/artificial-sites.js: createPbrMaterial profiles patched by
// withRainWetness, cache key `...:rainwet-v1`): three r185's
// MeshStandardMaterial with the PMREM environment map (ENVMAP_TYPE_CUBE_UV)
// plus the rain-wetness patch of src/weather/wet-ground.js in its flat,
// world-space form (no vLocalPos / uRainUp / uRainOffset).
// Source: the program WebGL compiled at an outpost (MW-0019, mining outpost),
// preprocessed (test-results/webgpu-world/programs/artificial-*.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the PMREM chunks of
// ./three-extra-chunks-wgsl.js. Logarithmic depth lines are dropped (reversed
// depth, see ../wgsl-mesh.js).
//
// A material without an environment map compiles without USE_ENVMAP on WebGL;
// here `useEnvMap` selects that branch and a 1x1 black texture fills the slot.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './three-extra-chunks-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const SITE_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['uRainWet', 'f32'],
  ['uRainTime', 'f32'],
  ...ENVMAP_CUBE_UV_LAYOUT,
];

export const artificialSiteWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('ArtificialSiteUniforms', SITE_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ArtificialSiteUniforms;
@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

${ENVMAP_CUBE_UV_WGSL}

var<private> slRainWet: f32 = 0.0;
var<private> slRainPuddle: f32 = 0.0;
var<private> slRainDist: f32 = 0.0;
var<private> slRainUv: vec2f = vec2f(0.0);
var<private> slRainUp: vec3f = vec3f(0.0, 1.0, 0.0);
var<private> slRainTang: vec3f = vec3f(1.0, 0.0, 0.0);
var<private> slRainBitn: vec3f = vec3f(0.0, 0.0, 1.0);

fn rainHash3(p: vec2f) -> vec3f {
  var q = fract(vec3f(p.xyx) * vec3f(0.1031, 0.1030, 0.0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xxy + q.yzz) * q.zyx);
}

fn rainHash1(p: vec2f) -> f32 {
  var q = fract(vec3f(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

fn rainValueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  var f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(rainHash1(i), rainHash1(i + vec2f(1.0, 0.0)), f.x),
    mix(rainHash1(i + vec2f(0.0, 1.0)), rainHash1(i + vec2f(1.0, 1.0)), f.x),
    f.y
  );
}

// One sparse layer of rain rings: every cell gets a new
// drop (position, size, strength) each cycle, with a thin soft crest that
// fades as it expands. Returns a tangent-plane (x, y) slope contribution.
fn rainRippleLayer(p: vec2f, t: f32, cell: f32, seed: f32, rainAmount: f32) -> vec2f {
  let q = p / cell + seed * 17.3;
  let id = floor(q);
  let f = fract(q);
  let h0 = rainHash3(id + seed);
  let tt = t * (0.5 + 0.55 * h0.x) + h0.y * 9.0;
  let cyc = floor(tt);
  let life = fract(tt);
  let h = rainHash3(id + seed + cyc * 7.31);
  let hc = rainHash3(id.yx + cyc * 3.71 + seed * 5.0);
  let on = step(h.z, 0.16 + 0.5 * clamp(rainAmount, 0.0, 1.0));
  let rmax = mix(0.1, 0.36, h.x * h.x);
  let c = mix(vec2f(rmax + 0.05), vec2f(0.95 - rmax), hc.xy);
  let dv = (f - c) * cell;
  let d = length(dv);
  let r = life * rmax * cell;
  let w = 0.005 + 0.02 * life;
  let x = (d - r) / w;
  let ring = x * exp(-x * x) * 2.3;
  var amp = 1.0 - life;
  amp = amp * amp * on * mix(0.3, 1.0, h.y) * smoothstep(0.0, 0.06, life);
  return (dv / max(d, 1e-4)) * ring * amp;
}

fn rainRippleSlope(uv: vec2f, time: f32, strength: f32) -> vec2f {
  let s = clamp(strength, 0.0, 1.0);
  if (s <= 0.001) { return vec2f(0.0); }
  let gp2 = vec2f(0.8 * uv.x - 0.6 * uv.y, 0.6 * uv.x + 0.8 * uv.y);
  let r1 = rainRippleLayer(uv, time, 0.83, 1.0, s);
  let r2 = rainRippleLayer(gp2, time * 0.87, 1.31, 2.0, s);
  let r3 = rainRippleLayer(uv.yx, time * 1.13, 0.57, 3.0, s).yx;
  let rip = r1 + vec2f(0.8 * r2.x + 0.6 * r2.y, -0.6 * r2.x + 0.8 * r2.y) * 0.9 + r3 * 0.6;
  return rip * (0.3 + 0.7 * s) * 0.3;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vSlRainWorldPos: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
) -> VOut {
  var out: VOut;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  {
    let slRainWp = vec4f(transformed, 1.0);
    out.vSlRainWorldPos = (object.modelMatrix * slRainWp).xyz;
  }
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

  if (U.uRainWet > 0.001) {
    let slRainVN = normalize(in.vNormal);
    slRainUp = vec3f(0.0, 1.0, 0.0);
    let slRainWN = inverseTransformDirection(slRainVN, frame.viewMatrix);
    let slUpDot = clamp(dot(slRainWN, slRainUp), 0.0, 1.0);
    slRainTang = normalize(select(
      cross(vec3f(0.0, 1.0, 0.0), slRainUp),
      cross(slRainUp, vec3f(1.0, 0.0, 0.0)),
      abs(slRainUp.y) > 0.9));
    slRainBitn = cross(slRainUp, slRainTang);
    let slRainCoord = in.vSlRainWorldPos;
    slRainUv = vec2f(dot(slRainCoord, slRainTang), dot(slRainCoord, slRainBitn));
    slRainDist = length(in.vViewPosition);
    let slFlat = smoothstep(0.76, 0.96, slUpDot);
    let slN1 = rainValueNoise(slRainUv * 0.14 + 3.1);
    let slN2 = rainValueNoise(slRainUv * 0.53 + 17.7);
    let slN3 = rainValueNoise(slRainUv * 2.1 + 9.3);
    let slField = slN1 * 0.52 + slN2 * 0.31 + slN3 * 0.17;
    let wet = clamp(U.uRainWet * mix(0.42, 1.0, smoothstep(0.1, 0.85, slUpDot)) * (0.82 + 0.36 * slN1), 0.0, 1.0);
    let slDepth = slField - (0.64 - 0.24 * clamp(U.uRainWet, 0.0, 1.0));
    let puddle = smoothstep(0.0, 0.08, slDepth) * slFlat * smoothstep(0.08, 0.65, U.uRainWet);
    slRainWet = wet;
    slRainPuddle = puddle;
    let slLum = dot(diffuseColor.rgb, vec3f(0.299, 0.587, 0.114));
    diffuseColor = vec4f(mix(vec3f(slLum), diffuseColor.rgb, 1.0 + 0.16 * wet), diffuseColor.a);
    diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.58, wet), diffuseColor.a);
    diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.82, puddle), diffuseColor.a);
  }

  var roughnessFactor = U.roughness;

  if (U.uRainWet > 0.001) {
    let puddle = slRainPuddle;
    roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.38), slRainWet * 0.65);
    roughnessFactor = mix(roughnessFactor, 0.08, puddle);
  }

  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  let nonPerturbedNormal = normal;

  if (U.uRainWet > 0.001 && slRainPuddle > 0.002) {
    let slViewUp = normalize((frame.viewMatrix * vec4f(slRainUp, 0.0)).xyz);
    let slViewT = normalize((frame.viewMatrix * vec4f(slRainTang, 0.0)).xyz);
    let slViewB = normalize((frame.viewMatrix * vec4f(slRainBitn, 0.0)).xyz);
    normal = normalize(mix(normal, slViewUp, slRainPuddle * 0.88));
    let slRipFade = 1.0 - smoothstep(10.0, 34.0, slRainDist);
    if (slRipFade > 0.001) {
      let slRip = rainRippleSlope(slRainUv, U.uRainTime, U.uRainWet) * (slRipFade * slRainPuddle);
      normal = normalize(normal - slViewT * slRip.x - slViewB * slRip.y);
    }
  }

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
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

let blackEnvMap = null;
function fallbackEnvMap() {
  if (!blackEnvMap) {
    blackEnvMap = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    blackEnvMap.name = 'artificial-site-no-envmap';
    blackEnvMap.needsUpdate = true;
  }
  return blackEnvMap;
}

/**
 * Route a civilization-site MeshStandardMaterial (withRainWetness in
 * src/artificial-sites.js) through the WGSL world renderer. Built-ins follow
 * the material's properties each draw like WebGL's refreshUniforms*; the
 * rain uniforms are the patch's own (shared RAIN_WET_UNIFORMS), bound when
 * the WGSL renderer first compiles the material.
 */
export function portArtificialSiteMaterial(material) {
  if (!material?.isMeshStandardMaterial || material.isMeshPhysicalMaterial || material.transparent) return material;
  const emissive = new THREE.Color();
  // The texture WebGL would bind: a PMREM (CubeUVReflectionMapping) env map.
  const cubeUVEnvMap = () => (material.envMap?.mapping === THREE.CubeUVReflectionMapping ? material.envMap : null);
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    roughness: { get value() { return material.roughness; } },
    metalness: { get value() { return material.metalness; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    useEnvMap: { get value() { return cubeUVEnvMap() ? 1 : 0; } },
    envMap: { get value() { return cubeUVEnvMap() || fallbackEnvMap(); } },
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
    // Replaced by the patch's uniform objects in onCompile.
    uRainWet: { value: 0 },
    uRainTime: { value: 0 },
  };
  material.userData.wgslWorld = {
    code: artificialSiteWGSL,
    layout: SITE_LAYOUT,
    uniforms,
    attributes: [['position'], ['normal']],
    textures: [{ binding: 1, uniform: 'envMap', kind: '2d', sampler: { binding: 2 } }],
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
      uniforms.uRainWet = shader.uniforms.uRainWet;
      uniforms.uRainTime = shader.uniforms.uRainTime;
    },
  };
  return material;
}
