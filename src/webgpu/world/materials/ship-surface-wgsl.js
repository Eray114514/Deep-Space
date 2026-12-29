import { materialBudget } from '../material-budget.js';
import { compactShipFragment } from './ship-compact-wgsl.js';
import { weatherFilm } from '../../../weather/precipitation.js';
import { paneWater } from '../../../weather/glazing.js';
// HALCYON GLB material library. The authored finish chunks are evaluated at
// the same stages as their ShaderLib.physical counterparts in ship/surfaces.js.
import * as THREE from 'three/webgpu';
import { finishTexture, shipAmbient, shipEngine } from '../../../halcyon/ship/surfaces.js';
import { exteriorFinish, berthFunctions } from '../../../halcyon/ship/exterior-light.js';
import { skinFunctions } from '../../../halcyon/ship/skin.js';
import { PROBE_ZONES, probeFrame } from '../../../halcyon/gfx/probe-parallax.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { TANGENT_FRAME_WGSL } from '../standard-wgsl.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { PMREM_LAYOUT, PMREM_WGSL, pmremUniforms } from './three-extra-chunks-wgsl.js';
import { GLASS_COAT, LAMP_GAIN, SHIP_FUNCTIONS, shipFinish } from './ship-finish-chunks.js';

const layout = [
  ['finishPaint', 'vec4f'], ['finishAlloy', 'vec4f'], ['finishSurface', 'vec4f'],
  ['uGlassWet','vec4f'], ['uMist','vec4f'], ['uStrikeDir','vec3f'], ['uRainBody','vec4f'], ['uFilm','vec4f'],
  ['diffuse', 'vec3f'], ['opacity', 'f32'], ['emissive', 'vec3f'], ['roughness', 'f32'],
  ['metalness', 'f32'], ['clearcoat', 'f32'], ['clearcoatRoughness', 'f32'], ['fog', 'f32'],
  ['useEnv', 'f32'], ['hasMap', 'f32'], ['hasEmissiveMap', 'f32'], ['doubleSide', 'f32'],
  ['zone', 'f32'], ['roofed', 'f32'], ['boxCenter', 'vec3f'], ['boxMin', 'vec3f'], ['boxMax', 'vec3f'],
  ['uWorldToShip', 'mat4x4f'], ['uCabinIndirect', 'f32'], ['uShipCockpitWindow', 'f32'],
  ['normalScale', 'vec2f'], ['mapTransform', 'mat3x3f'], ['emissiveTransform', 'mat3x3f'], ['normalTransform', 'mat3x3f'],
  ...Object.entries(shipAmbient).map(([k, u]) => [k, typeof u.value === 'number' ? 'f32' : 'vec3f']),
  ['uShipTime', 'f32'], ['uShipEnginePower', 'f32'], ['uGlassInterior', 'f32'], ['uGlassBack', 'f32'], ...PMREM_LAYOUT,
];

const probe = /* wgsl */`
// Match the exterior-only sky/planet overlap correction in surfaces.js.
fn hullBounce(c: vec3f, gain: f32, tint: f32) -> vec3f {
  let y = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  let cool = smoothstep(0.0, 0.24 * y + 0.0001, max(c.b, c.g) - c.r);
  return mix(c, vec3f(y), tint * cool) * mix(1.0, gain, U.uHullAir);
}
// What hullBounce and exteriorFinish leave of the skylight at a baked occlusion.
fn hullSky(shut: f32) -> f32 {
  return mix(1.0, 0.78, U.uHullAir) * (1.0 - 0.40 * shut) * (1.0 - 0.72 * smoothstep(0.66, 0.94, shut));
}
fn probeLocalDir(world: vec3f) -> vec3f {
  return normalize((U.uWorldToShip * vec4f(world, 0)).xyz);
}
fn shipIrradiance(n: vec3f) -> vec3f {
  if (U.zone == 0) { return getIBLIrradiance(n); }
  let dir = probeLocalDir(transformNormalByInverseViewMatrix(n, frame.viewMatrix));
  return PI * samplePMREM(envMap, envMapSampler, U.envMapRotation * dir, 1.0).rgb * U.envMapIntensity;
}
// Under the coaming nothing mirrors the sky: baked view through the glazing.
var<private> windowView: f32 = 1.0;
fn shipRadiance(view: vec3f, n: vec3f, rough: f32, worldPos: vec3f) -> vec3f {
  if (U.zone == 0) { return getIBLRadiance(view, n, rough); }
  let ray = normalize(mix(reflect(-view, n), n, pow4(rough)));
  let worldDir = transformDirectionByInverseViewMatrix(ray, frame.viewMatrix);
  let shipDir = probeLocalDir(worldDir);
  let p = clamp((U.uWorldToShip * vec4f(worldPos, 1)).xyz, U.boxMin + 0.01, U.boxMax - 0.01);
  let wall = select(U.boxMin, U.boxMax, shipDir >= vec3f(0));
  let safe = max(abs(shipDir), vec3f(1e-4)) * select(vec3f(-1), vec3f(1), shipDir >= vec3f(0));
  let t = max((wall - p) / safe, vec3f(0));
  let hit = p + shipDir * min(t.x, min(t.y, t.z));
  let boxed = normalize(hit - U.boxCenter);
  let sampleDir = normalize(mix(boxed, shipDir, rough * rough));
  let room = samplePMREM(envMap, envMapSampler, U.envMapRotation * sampleDir, rough).rgb * U.envMapIntensity;
  let escape = select(0.0, smoothstep(-0.34, -0.20, sampleDir.y) * (1.0 - smoothstep(0.10, 0.40, sampleDir.z)), U.zone == 2);
  let outside = escape*(1.0 - rough * 0.6) * windowView;
  let soft = 0.006 + rough * rough * 0.5;
  let exterior = mix(U.uShipWinSky, U.uShipPlanetColor, smoothstep(U.uShipPlanetCos - soft, U.uShipPlanetCos + soft, dot(worldDir, U.uShipPlanetDirWorld)));
  return room * (1.0 - 0.85 * outside) + exterior * outside;
}
`;

function shipBindings(spec, glass, normalMap) {
  return /* wgsl */`
struct ShipUniforms { ${layout.map(([n,t]) => n+': '+t+', ').join('\n')} }
@group(2) @binding(0) var<uniform> U: ShipUniforms;
@group(2) @binding(1) var envMap: texture_cube<f32>;
@group(2) @binding(2) var envMapSampler: sampler;
@group(2) @binding(3) var mapTex: texture_2d<f32>;
@group(2) @binding(4) var mapSampler: sampler;
@group(2) @binding(5) var emissiveTex: texture_2d<f32>;
@group(2) @binding(6) var emissiveSampler: sampler;
${normalMap ? `@group(2) @binding(7) var embossed: texture_2d<f32>;
@group(2) @binding(8) var embossedSampler: sampler;
${TANGENT_FRAME_WGSL}` : ''}
${glass ? `@group(2) @binding(9) var cockpitPano: texture_2d<f32>;
@group(2) @binding(10) var cockpitPanoSampler: sampler;` : ''}
${spec?.contact ? `@group(2) @binding(11) var finishTex: texture_2d<f32>;
@group(2) @binding(12) var finishSampler: sampler;` : ''}
${PMREM_WGSL}
`;
}
const shipVertex = /* wgsl */`
struct Out {
  @builtin(position) clip: vec4f,
  @location(0) viewPos: vec3f,
  @location(1) normal: vec3f,
  @location(2) paint: vec4f,
  @location(3) pos: vec3f,
  @location(4) objNormal: vec3f,
  @location(5) uv: vec2f,
  @location(6) world: vec3f,
  @location(7) baked: vec3f,
  @location(8) shadow: vec4f,
}
@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f,
              @location(3) paint: vec4f, @location(4) baked: vec3f) -> Out {
  var o: Out;
  let mv = object.modelViewMatrix * vec4f(p, 1);
  let transformedNormal = object.normalMatrix * n;
  let wp = object.modelMatrix * vec4f(p, 1);
  o.clip = frame.projectionMatrix * mv;
  o.viewPos = -mv.xyz;
  o.normal = normalize(transformedNormal);
  o.paint = paint;
  o.pos = p;
  o.objNormal = n;
  o.uv = uv;
  o.baked = baked;
  o.world = wp.xyz;
  if (lights.numDirectionalShadows > 0u) {
    let nWorld = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
    o.shadow = lights.directionalShadowMatrix[0] * (wp + vec4f(nWorld * lights.directionalLightShadows[0].shadowNormalBias, 0));
  }
  return o;
}
`;

function build(spec, lamp, glass, normalMap) {
  const chunks = spec ? shipFinish(spec) : {};
  return THREE_LIGHTING_WGSL + /* wgsl */`
// ANGLE takes the coarse horizontal gradient on the lower framebuffer
// row of each 2x2 quad in GL coordinates.
var<private> upperRow: bool;
fn shipDx(v: vec3f) -> vec3f {
  let dx = dpdxFine(v);
  return dx + select(vec3f(0), dpdyFine(dx), upperRow);
}
fn shipHeightDx(v: f32) -> f32 {
  let dx = dpdxFine(v);
  return dx + select(0.0, dpdyFine(dx), upperRow);
}
${shipBindings(spec, glass, normalMap)}
${probe}
${glass || (spec && !spec.interior) ? berthFunctions(true) : ''}
${spec ? SHIP_FUNCTIONS : ''}
${spec && !spec.interior ? skinFunctions(true) : ''}
${shipVertex}
fn clearcoatDirect(light: IncidentLight, view: vec3f, n: vec3f, rough: f32) -> vec3f {
  var coat: PhysicalMaterial;
  coat.roughness = rough;
  coat.specularColorBlended = vec3f(0.04);
  coat.specularF90 = 1.0;
  return (saturate(dot(n, light.direction)) * light.color) * BRDF_GGX(light.direction, view, n, coat);
}
${paneWater}
@fragment fn fs(i: Out, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  upperRow = (u32(i.clip.y) & 1u) == 0u;
  if (U.zone == 2) { windowView = smoothstep(0.0, 0.30, 1.0 - i.paint.b); }
  let vShipPaint = i.paint.rgb;
  let vShipWear = i.paint.a;
  let vShipPos = i.pos;
  let vShipNrm = i.objNormal;
  let vShipUv = i.uv;
  let vViewPosition = i.viewPos;
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  if (U.hasMap > 0.5) { diffuseColor *= textureSample(mapTex, mapSampler, (U.mapTransform * vec3f(i.uv, 1)).xy); }
  var shipFootprint: f32;
  var shipPanelBump: f32;
  var shipSlope: vec3f;
  var shipGroove: f32;
  var shipBreakup: f32;
  var shipChip: f32;
  var finishRough = 0.0;
  ${chunks.color_fragment || ''}
  var roughnessFactor = U.roughness;
  var metalnessFactor = U.metalness;
  ${chunks.roughnessmap_fragment || ''}
  ${chunks.metalnessmap_fragment || ''}
  var normal = normalize(i.normal) * select(1.0, -1.0, U.doubleSide > 0.5 && !front);
  var nonPerturbedNormal = normal;
  ${chunks.normal_fragment_begin || ''}
  ${normalMap ? `let normalUv = (U.normalTransform * vec3f(i.uv, 1)).xy;
  let embossedN = textureSample(embossed, embossedSampler, normalUv).xyz * 2.0 - 1.0;
  let tbn = getTangentFrame(-vViewPosition, normal, normalUv);
  normal = normalize(tbn * vec3f(embossedN.xy * U.normalScale, embossedN.z));` : ''}
  ${chunks.normal_fragment_maps || ''}
  var totalEmissiveRadiance = U.emissive;
  if (U.hasEmissiveMap > 0.5) {
    totalEmissiveRadiance *= textureSample(emissiveTex, emissiveSampler, (U.emissiveTransform * vec3f(i.uv, 1)).xy).rgb;
  }
  ${chunks.emissivemap_fragment || ''}
  ${lamp ? `let vShipLampPos = i.pos;
  var emissiveGain = 1.0; ${LAMP_GAIN[lamp] || ''} totalEmissiveRadiance *= emissiveGain;` : ''}
  ${spec && !spec.interior ? `
  if (U.uGlassWet.x > 0.001) {
    let facing = max(0.0,-dot(normalize(vShipNrm),U.uRainBody.xyz));
    let wet = U.uGlassWet.x * smoothstep(-0.15,0.55,facing);
    let stream = sin(dot(vShipPos,vec3f(67.0,0.0,39.0)) + 1.8 * sin(7.5 * vShipPos.y - U.uGlassWet.z));
    let water = wet * (0.84 + 0.16 * stream);
    roughnessFactor *= 1.0 - 0.59 * water;
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 - 0.23 * water), diffuseColor.a);
  }` : ''}
  var material: PhysicalMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.diffuseContribution = diffuseColor.rgb * (1.0 - metalnessFactor);
  material.metalness = metalnessFactor;
  let dxy = max(abs(shipDx(nonPerturbedNormal)), abs(dpdyCoarse(nonPerturbedNormal)));
  let geometryRoughness = max(max(dxy.x, dxy.y), dxy.z);
  material.roughness = min(max(roughnessFactor, 0.045) + geometryRoughness, 1.0);
  material.specularColor = vec3f(0.04);
  material.specularColorBlended = mix(material.specularColor, diffuseColor.rgb, metalnessFactor);
  material.specularF90 = 1.0;
  var clearcoatRoughness = min(max(U.clearcoatRoughness, 0.045) + geometryRoughness, 1.0);
  ${chunks.lights_physical_fragment || ''}
  let geometryPosition = -vViewPosition;
  let geometryViewDir = select(normalize(vViewPosition), vec3f(0, 0, 1), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = nonPerturbedNormal;
  material.dfg = dfgSample(vec2f(material.roughness, saturate(dot(normal, geometryViewDir))));
  var reflectedLight: ReflectedLight;
  var clearcoatSpecularDirect = vec3f(0);
  var clearcoatSpecularIndirect = vec3f(0);
  for (var j = 0u; j < lights.numPointLights + lights.numDirectionalLights; j++) {
    var light: IncidentLight;
    if (j < lights.numPointLights) {
      light = getPointLightInfo(lights.pointLights[j], geometryPosition);
    } else {
      let d = j - lights.numPointLights;
      light = getDirectionalLightInfo(lights.directionalLights[d]);
      if (d < lights.numDirectionalShadows && light.visible && object.receiveShadow > 0.5) {
        let s = lights.directionalLightShadows[0];
        light.color *= getShadow(s.shadowMapSize, s.shadowIntensity, s.shadowBias, s.shadowRadius, i.shadow, fragCoordGL(i.clip));
      }
    }
    RE_Direct(light, geometryPosition, normal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
    if (U.clearcoat > 0) { clearcoatSpecularDirect += clearcoatDirect(light, geometryViewDir, geometryClearcoatNormal, clearcoatRoughness); }
  }
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var j = 0u; j < lights.numHemisphereLights; j++) { irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[j], normal); }
  var ibl = vec3f(0);
  var radiance = vec3f(0);
  var coatRadiance = getIndirectLightRadiance(geometryViewDir, geometryClearcoatNormal, clearcoatRoughness);
  if (U.useEnv > 0.5) {
    ibl = shipIrradiance(normal)${spec?.coated ? ' * U.finishSurface.w' : ''};
    radiance = shipRadiance(geometryViewDir, normal, material.roughness, i.world);
    if (U.clearcoat > 0) { coatRadiance += shipRadiance(geometryViewDir, geometryClearcoatNormal, clearcoatRoughness, i.world); }
  }
  RE_Indirect(irradiance, ibl, radiance, geometryPosition, normal, geometryViewDir, normal, material, 1.0, &reflectedLight);
  clearcoatSpecularIndirect += coatRadiance*EnvironmentBRDF(geometryClearcoatNormal, geometryViewDir, vec3f(0.04), 1.0, clearcoatRoughness);
  reflectedLight.indirectDiffuse += material.diffuseContribution * i.baked * U.uCabinIndirect;
  // @lighting exportMade(U.roofed > 0.5);
  var glassOut = vec4f(0);
  ${chunks.lights_fragment_end || (glass ? GLASS_COAT : '')}
  ${spec?.interior ? `
  if (U.uShipCockpitWindow > 0.5) {
    reflectedLight.indirectDiffuse = hullBounce(reflectedLight.indirectDiffuse, 1.0, 0.74);
    reflectedLight.indirectSpecular = hullBounce(reflectedLight.indirectSpecular, 1.0, 0.66);
  }` : ''}
  ${spec && !spec.interior ? `
  let mirrored = max(reflectedLight.indirectSpecular, vec3f(1e-5));
  reflectedLight.indirectDiffuse = hullBounce(reflectedLight.indirectDiffuse, 0.78, 0.82);
  reflectedLight.indirectSpecular = hullBounce(reflectedLight.indirectSpecular, 0.56, 0.80);
  clearcoatSpecularIndirect = hullBounce(clearcoatSpecularIndirect, 0.72, 0.62);
  ${exteriorFinish(true, !!spec.coat)}
  // Later passes take the skylight (sky-share.js) and the probe's reflection
  // (reflection-wgsl.js) off again, to put what is near in their place. The paint
  // greys both and the bake dims them: on record goes what is left. If more blue
  // is taken off than there is, metal turns red.
  // @lighting exportMaterial(normal, material.roughness, material.metalness, material.diffuseColor * hullSky(vShipPaint.b));
  // @lighting exportMade(false);
  // @lighting lightingEnvironment = packRadiance(unpackRadiance(lightingEnvironment) * reflectedLight.indirectSpecular / mirrored * (1.0 - U.clearcoat * F_Schlick(vec3f(0.04), 1.0, saturate(dot(geometryClearcoatNormal, geometryViewDir))).x));` : ''}
  var outgoing = (reflectedLight.directDiffuse+reflectedLight.indirectDiffuse)
    +(reflectedLight.directSpecular + reflectedLight.indirectSpecular) + totalEmissiveRadiance;
  if (U.clearcoat > 0) {
    let Fcc = F_Schlick(vec3f(0.04), 1.0, saturate(dot(geometryClearcoatNormal, geometryViewDir)));
    outgoing = outgoing * (1.0 - U.clearcoat * Fcc) + (clearcoatSpecularDirect + clearcoatSpecularIndirect) * U.clearcoat;
  }
  ${glass ? `
  if (U.uGlassWet.x > 0.001) {
    let drop = paneFilm(vShipPos,normalize(vShipNrm),length(fwidth(vShipPos)),U.uGlassWet,U.uRainBody.xyz);
    glassOut += vec4f((min(U.uShipWinSky,vec3f(1.0)) + vec3f(0.04)) *
      (drop.z * max(0.0,0.25 - drop.y) + 0.06 * drop.w) * U.opacity,0.0);
  }` : ''}
  ${!spec?.interior ? `
  if (U.uMist.a > 0.001 || U.uFilm.w > 0.001) {
    let wisps = 0.92 + 0.14 * sin(0.67 * vShipPos.z - U.uFilm.z * 1.8 + sin(vShipPos.x * 0.74));
    let mist = 1.0 - exp(-max(0.0,length(vViewPosition) - 2.0) * U.uMist.w * wisps * 0.033);
    let air = max(vec3f(0.007),U.uMist.rgb * 0.61) + vec3f(0.12,0.17,0.26) * U.uFilm.w;
    if (U.uFilm.w > 0.0) {
      let towardStrike = (frame.viewMatrix * vec4f(U.uStrikeDir,0.0)).xyz;
      let energy = vec3f(0.91,1.12,1.55) * U.uFilm.w;
      let halfRay = normalize(geometryViewDir + towardStrike + vec3f(0.0001));
      let shine = pow(saturate(dot(normal,halfRay)),mix(86.0,12.0,material.roughness));
      let facing = saturate(dot(normal,towardStrike));
      outgoing += energy * ((0.15 + 1.54 * facing) * diffuseColor.rgb + 0.46 * shine * facing);
    }
    outgoing = mix(outgoing,air,mist);
    glassOut = vec4f(mix(glassOut.rgb,air * glassOut.a,mist),glassOut.a);
  }` : ''}
  if (U.fog > 0.5) { outgoing = applyFog(outgoing, vViewPosition.z); }
  return ${glass ? 'glassOut' : 'vec4f(outgoing, 1.0)'};
}`;
}

const origin = new THREE.Vector3();
const boxes = Object.fromEntries(Object.entries(PROBE_ZONES).map(([key,z]) => [key, {
  center: new THREE.Vector3(...z.center), min: new THREE.Vector3(...z.min), max: new THREE.Vector3(...z.max),
}]));
const identity = new THREE.Matrix3();

function transform(texture) {
  if (!texture) return identity;
  if (texture.matrixAutoUpdate) texture.updateMatrix();
  return texture.matrix;
}

// Finishes with the same relief share a program. Keep the four decimal
// places previously baked into the shader, including for the exposed metal.
function finishUniforms(spec) {
  const values = (...v) => ({ value: new THREE.Vector4(...v.map(x => Number((x ?? 0).toFixed(4)))) });
  const s = spec ?? {};
  return {
    finishPaint: values(s.tint, s.grime, s.tile ? 2 / s.tile : 0, (s.wear || 0) * (s.interior ? 0.44 : 0.62)),
    finishAlloy: values(...(s.bare || [0.56, 0.58, 0.62]), s.bareMetal),
    finishSurface: values(s.rough, (s.noise || 0) * 2, s.temper, s.coated ? s.diffuseEnvironment / s.environment : 1),
  };
}

export function portShipSurface(material, spec = null, lamp = null, glass = false) {
  // Interior zone creation may clone a previously patched material. Its
  // JSON metadata survives even when the GLSL patch itself did not.
  let zone, cabinIndirect;
  const box = () => boxes[zone];
  const env = () => material.envMap?.isPMREMTexture ? material.envMap : null;
  const envUniforms = pmremUniforms(material, env);
  // Probe directions are already in ship space. Only the PMREM convention
  // applies there, regardless of the exterior material rotation.
  const probeUniforms = pmremUniforms({ envMapRotation: new THREE.Euler() }, env);
  const emissive = new THREE.Color();
  let full, compact;
  const normalMap = !!material.normalMap;
  material.userData.wgslWorld = {
    get version() { return Number(!glass && materialBudget.compact); },
    get code() {
      if (!glass && materialBudget.compact) {
        return compact ??= THREE_LIGHTING_WGSL + shipBindings(null, false, normalMap) + shipVertex + compactShipFragment(normalMap);
      }
      return full ??= build(spec, lamp, glass, normalMap);
    },
    layout, bindingScope: 'pass',
    rigidDepth: !glass,
    onCompile(mat, renderer) {
      const { uniforms } = runOnBeforeCompile(mat, renderer);
      zone = uniforms.uWorldToShip ? mat.userData.probeParallax : null;
      cabinIndirect = uniforms.uCabinIndirect;
    },
    uniforms: {
      normalScale: { get value() { return material.normalScale; } },
      normalMap: { get value() { return material.normalMap; } },
      ...finishUniforms(spec), ...weatherFilm, ...shipAmbient, ...shipEngine, ...probeFrame, ...envUniforms,
      ...(spec?.contact ? { finishGrain: { value: finishTexture() } } : {}),
      envMapRotation: { get value() { return (box() ? probeUniforms : envUniforms).envMapRotation.value; } },
      diffuse: { get value() { return material.color; } },
      opacity: { get value() { return material.opacity; } },
      emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
      roughness: { get value() { return material.roughness; } },
      metalness: { get value() { return material.metalness; } },
      clearcoat: { get value() { return material.clearcoat || 0; } },
      clearcoatRoughness: { get value() { return material.clearcoatRoughness || 0; } },
      fog: { get value() { return Number(material.fog); } },
      useEnv: { get value() { return Number(!!env()); } },
      envMap: { get value() { return env(); } },
      hasMap: { get value() { return Number(!!material.map); } },
      hasEmissiveMap: { get value() { return Number(!!material.emissiveMap); } },
      map: { get value() { return material.map; } },
      emissiveMap: { get value() { return material.emissiveMap; } },
      mapTransform: { get value() { return transform(material.map); } },
      emissiveTransform: { get value() { return transform(material.emissiveMap); } },
      normalTransform: { get value() { return transform(material.normalMap); } },
      doubleSide: { get value() { return Number(material.side === THREE.DoubleSide); } },
      zone: { get value() { return zone === 'cockpit' ? 2 : Number(!!box()); } },
      roofed: { get value() { return Number(!!material.userData.roofed); } },
      boxCenter: { get value() { return box()?.center || origin; } },
      boxMin: { get value() { return box()?.min || origin; } },
      boxMax: { get value() { return box()?.max || origin; } },
      uCabinIndirect: { get value() { return cabinIndirect?.value ?? 0; } },
      uShipCockpitWindow: { get value() { return material.userData.cockpitWindowUniform?.value ?? 0; } },
      uGlassInterior: { get value() { return material.userData.glassInterior?.value ?? 0; } },
      uGlassBack: { get value() { return material.userData.glassBack?.value ?? 0; } },
      cockpitPano: { get value() { return material.userData.cockpitPanorama ?? null; } },
    },
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'],
      ['aPaint', 'vec4f'], ['aCabinIrradiance', 'vec3f']],
    textures: [
      { binding: 1, uniform: 'envMap', kind: 'cube', sampler: { binding: 2 } },
      { binding: 3, uniform: 'map', sampler: { binding: 4 } },
      { binding: 5, uniform: 'emissiveMap', sampler: { binding: 6 } },
      ...(material.normalMap ? [{ binding: 7, uniform: 'normalMap', sampler: { binding: 8 } }] : []),
      ...(glass ? [{ binding: 9, uniform: 'cockpitPano', sampler: { binding: 10 } }] : []),
      ...(spec?.contact ? [{ binding: 11, uniform: 'finishGrain', sampler: { binding: 12 } }] : []),
    ],
    phase: glass ? 'transparent' : 'opaque',
    get state() {
      return {
        cullMode: material.side === THREE.DoubleSide ? 'none' : material.side === THREE.BackSide ? 'front' : 'back',
        blend: glass ? 'premultiplied' : 'none',
        depthWrite: material.depthWrite,
        depthTest: material.depthTest,
        // Colour targets use reversed depth, so pulling a decal forward
        // takes the opposite sign from WebGL's conventional depth buffer.
        depthBias: material.polygonOffset ? -material.polygonOffsetUnits : 0,
        depthBiasSlopeScale: material.polygonOffset ? -material.polygonOffsetFactor : 0,
      };
    },
  };
  return material;
}
