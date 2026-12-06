// Line-for-line WGSL translation of the near-ground scatter materials in
// src/scatter.js: MeshLambertMaterial + applyWindSway(amount > 0,
// foliageLighting = true) for the shrub (`wind-sway-v9-physical-sss-sway-card`:
// atlas map, alphaTest 0.22) and the three grass LODs (`...-sway-leaf`: vertex
// colours only), plus the shrub's customDepthMaterial (MeshDepthMaterial with
// the same patch). Source: the programs WebGL compiles at the ground view,
// preprocessed (test-results/webgpu-world/programs/wind-sway-ground-{13,14,214}.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the Lambert and
// vegetation-disturbance chunks of ./farflora-wgsl.js, which match the
// compiled scatter code verbatim. Logarithmic depth lines are dropped
// (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Every scatter mesh is a THREE.InstancedMesh with instanceColor (scatter.js
//   calls setColorAt on each). Geometry inputs: card = position, normal, uv,
//   color; leaf = position, normal, color. The renderer appends instanceMatrix
//   (4 x vec4f) after them and, for `vsColor`, instanceColor as the next
//   location. `vs` (no instance colour) multiplies by 1.0, i.e. the program
//   without USE_INSTANCING_COLOR.
// - The patch's normals are not bent: vNormal comes from the authored normal.
//   vFoliageTip is taken before `transformed *= uGrow` and the wind.
// - DOUBLE_SIDED: three flips the normal by faceDirection, the patch flips it
//   back; both lines are kept.
// - Shadow pass: WebGL draws customDepthMaterial (same patch, map + alphaTest
//   0.22, which r185's WebGLShadowMap.getDepthMaterial overwrites with the
//   visible material's alphaTest: also 0.22). PCFShadowMap stores hardware
//   depth, so the RGBA depth packing is unused; `vs_shadow` / `fs_shadow`
//   repeat the deformation and the alpha test. Grass does not cast
//   (castShadow = false in scatter.js). customDistanceMaterial is only used by
//   point-light shadows, and no point light casts shadows at runtime.
// - uFoliageDay is declared by the patch but never read.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { DISTURBANCE_CAP } from '../../../vegetation/disturbance.js';
import { SURFACE_INTERACTION_CAP } from '../../../surface-interaction.js';
import { LAMBERT_PARS_WGSL, DISTURBANCE_WGSL } from './farflora-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const SCATTER_LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['alphaTest', 'f32'],
  ['fog', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['uTime', 'f32'],
  ['uGrow', 'f32'],
  ['uSway', 'f32'],
  ['uWindFlutterPhase', 'f32'],
  ['uWind', 'vec4f'],
  ['uWindPhase', 'vec4f'],
  ['uScatterCam', 'vec3f'],
  ['uScatterFade', 'vec2f'],
  ['uScatterBlend', 'vec2f'],
  ['uFoliageSunDir', 'vec3f'],
  ['uFoliageSunRadiance', 'vec3f'],
  ['uFoliageSkyFill', 'vec3f'],
  ['uBendPos', `array<vec4f, ${SURFACE_INTERACTION_CAP}>`],
  ['uBendData', `array<vec4f, ${SURFACE_INTERACTION_CAP}>`],
  ['uDistPos', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistData', `array<vec4f, ${DISTURBANCE_CAP}>`],
];

const PATCH_UNIFORM_KEYS = [
  'uTime', 'uGrow', 'uSway', 'uWindFlutterPhase', 'uWind', 'uWindPhase',
  'uScatterCam', 'uScatterFade', 'uScatterBlend', 'uFoliageSunDir', 'uFoliageSunRadiance', 'uFoliageSkyFill',
  'uBendPos', 'uBendData', 'uDistPos', 'uDistData',
];

const codeCache = new Map();

/** card: shrub (atlas map, alpha test, shadow caster); leaf: grass. */
export function buildScatterWGSL(card) {
  const cached = codeCache.get(card);
  if (cached) return cached;

  const uvInput = card ? '\n  @location(2) uv: vec2f,' : '';
  const colorLoc = card ? 3 : 2;
  const m0 = colorLoc + 1;
  const matrixInputs = [0, 1, 2, 3].map((i) => `  @location(${m0 + i}) im${i}: vec4f,`).join('\n');
  const uvArg = card ? 'uv, ' : '';
  const uvParam = card ? 'uv: vec2f, ' : '';

  const shadowCode = card ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
}

@vertex fn vs_shadow(
  @location(0) position: vec3f,
  @location(2) uv: vec2f,
${matrixInputs}
) -> ShadowVOut {
  let instanceMatrix = mat4x4f(vec4f(im0.xyz, 0.0), vec4f(im1.xyz, 0.0), vec4f(im2.xyz, 0.0), im3);
  var out: ShadowVOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  var transformed = windSway(vec3f(position), instanceMatrix);
  // one level of a plant casts its shadow at a time: the one that is more than half there
  let keep = scatterKeep(instanceMatrix, vec3f(im0.w, im1.w, im2.w));
  if (keep.x < 0.5 || keep.y <= 0.5 || keep.z > 0.5) { transformed = vec3f(0.0); }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  return out;
}

@fragment fn fs_shadow(in: ShadowVOut) {
  var diffuseColor = vec4f(1.0);
  let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;
  if (diffuseColor.a < U.alphaTest) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('ScatterUniforms', SCATTER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ScatterUniforms;
${card ? `@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;` : ''}

${DISTURBANCE_WGSL}

// Where a ship has landed, shrubs bend over about their stem. A meadow patch
// is many tufts side by side: turned as one body half of it would sink into
// the ground and half lift off it, so each blade is laid over where it
// stands. Normals stay as authored.
fn plantBend(position: vec3f, rest: vec3f, instanceMatrix: mat4x4f) -> vec3f {
  let ip = instanceMatrix[3].xyz;
  let r = fract((ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47) * 0.137);
  let rotation = mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
${card ? `  return plantBendMatrix(plantDisturbance(ip, normalize(instanceMatrix[1].xyz), r, 1.25, 1.0), rotation) * position;`
  : `  let bend = plantDisturbance(ip, normalize(instanceMatrix[1].xyz), r, 0.8, 1.0);
  if (bend.w < 1e-4) { return position; }
  var along = transpose(rotation) * bend.xyz;
  along.y = 0.0;
  let reach = length(along);
  if (reach < 1e-4) { return position; }
  along /= reach;
  // tufts do not fall quite the same way; read where the blade grows, not
  // where the wind has it now, so the lie does not shimmer
  let own = 0.5 * sin(rest.x * 9.0 + rest.z * 7.0 + r * 6.28);
  let angle = bend.w * (0.86 + 0.28 * own);
  let turn = own * 0.9;
  let way = vec2f(along.x * cos(turn) - along.z * sin(turn), along.x * sin(turn) + along.z * cos(turn));
  let rise = max(position.y, 0.0);
  return vec3f(position.x + way.x * rise * sin(angle), position.y - rise * (1.0 - cos(angle)),
    position.z + way.y * rise * sin(angle));`}
}

// How much of a plant this level of it shows. A plant drawn at several levels
// of detail changes from one to the next through the screen's own grain: over
// a band of distance the finer level thins out pixel by pixel as the coarser
// fills in through the same pixels, so nothing shrinks, grows or jumps.
//   x: come in, 0 not yet .. 1 wholly. The band it comes in over is the
//      instance's own (the bottom row of its matrix, which a rigid placement
//      leaves at zero: no band, wholly in).
//   y: still here, 1 wholly .. 0 gone, over the material's uScatterBlend.
//   z: arriving, 1 just set down in plain sight .. 0 settled.
fn scatterKeep(instanceMatrix: mat4x4f, own: vec3f) -> vec3f {
  let ip = instanceMatrix[3].xyz;
  let grain = fract((ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47 + U.uWindPhase.x) * 0.271) - 0.5;
  let sDist = distance(ip, U.uScatterCam);
  var keep = vec3f(1.0, 1.0, clamp(own.z, 0.0, 1.0));
  if (own.y > 0.0) { keep.x = smoothstep(own.x, own.y, sDist + grain * (own.y - own.x) * 0.48); }
  if (U.uScatterBlend.y > 0.0) {
    keep.y = 1.0 - smoothstep(U.uScatterBlend.x, U.uScatterBlend.y, sDist + grain * (U.uScatterBlend.y - U.uScatterBlend.x) * 0.48);
  }
  return keep;
}

// Interleaved gradient noise: the grain two levels of a plant are exchanged through.
fn scatterGrain(pixel: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}

// The applyWindSway begin_vertex block (USE_INSTANCING), shared by the colour
// program and the customDepthMaterial program.
fn windSway(position: vec3f, instanceMatrix: mat4x4f) -> vec3f {
  var transformed = position;
  {
    transformed *= U.uGrow;
    let ip = instanceMatrix[3].xyz;
    let ph = ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47;
    let crush = plantPadCrush(ip, normalize(instanceMatrix[1].xyz), fract(ph * 0.137),
      0.46, 0.58);
    let k = U.uSway * max(transformed.y, 0.0) * U.uWind.z * (1.0 - crush * 0.85);
    let gustEnvelope = 1.0 + U.uWind.w
      * (0.52 + 0.48 * sin(U.uTime * 0.23 + ph * 0.11 + U.uWindPhase.w));
    let along = (0.56 * sin(U.uTime * 0.82 + ph + U.uWindPhase.x)
      + 0.29 * sin(U.uTime * 1.9 + ph * 1.67 + U.uWindPhase.y)
      + 0.08 * sin(U.uTime * 7.6 + ph * 2.31 + U.uWindFlutterPhase)) * gustEnvelope
      + 0.34 * U.uWind.z;
    let across = 0.13 * sin(U.uTime * 3.4 + ph * 0.73 + U.uWindPhase.z) * gustEnvelope;
    transformed.x += (U.uWind.x * along - U.uWind.y * across) * k;
    transformed.z += (U.uWind.y * along + U.uWind.x * across) * k;
    var pressure = 0.0;
    for (var i = 0; i < ${SURFACE_INTERACTION_CAP}; i++) {
      let d = distance(ip, U.uBendPos[i].xyz);
      let recovery = exp(-U.uBendData[i].x);
      pressure = max(pressure, (1.0 - smoothstep(0.0, U.uBendPos[i].w, d))
        * U.uBendData[i].y * recovery);
    }
    let tip = smoothstep(0.0, 0.65, max(transformed.y, 0.0));
    transformed.x += sin(ph + U.uWindPhase.x) * pressure * tip * 0.7;
    transformed.z += cos(ph + U.uWindPhase.x) * pressure * tip * 0.7;
    transformed.y *= 1.0 - pressure * tip * 0.68;
    transformed = plantBend(transformed, position, instanceMatrix);
    var scatterScale = 1.0;
    if (U.uScatterFade.y > 0.0) {
      let sDist = distance(ip, U.uScatterCam);
      let sJitter = (fract((ph + U.uWindPhase.x) * 0.271) - 0.5) * (U.uScatterFade.y - U.uScatterFade.x) * 0.48;
      scatterScale = 1.0 - smoothstep(U.uScatterFade.x, U.uScatterFade.y, sDist + sJitter);
    }
    transformed *= (1.0 - crush${card ? '' : ' * 0.3'}) * scatterScale;
  }
  return transformed;
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,
  @location(5) vFoliageTip: f32,
  @location(6) vFoliageViewDir: vec3f,
${card ? '  @location(7) vMapUv: vec2f,' : ''}
  @location(8) vScatterKeep: vec3f,
}

fn scatterVertex(position: vec3f, normal: vec3f, ${uvParam}color: vec3f, placed: mat4x4f, instanceColor: vec3f) -> VOut {
  var out: VOut;
  let instanceMatrix = mat4x4f(vec4f(placed[0].xyz, 0.0), vec4f(placed[1].xyz, 0.0), vec4f(placed[2].xyz, 0.0), placed[3]);
  out.vScatterKeep = scatterKeep(instanceMatrix, vec3f(placed[0].w, placed[1].w, placed[2].w));
${card ? '  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;' : ''}
  out.vColor = vec4f(1.0);
  out.vColor = vec4f(out.vColor.rgb * color, out.vColor.a);
  out.vColor = vec4f(out.vColor.rgb * instanceColor.rgb, out.vColor.a);
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  let im = mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
  transformedNormal /= vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  transformedNormal = im * transformedNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  var transformed = vec3f(position);
  out.vFoliageTip = clamp(transformed.y * 2.2, 0.0, 1.0);
  transformed = windSway(transformed, instanceMatrix);
  // a level with no pixel of the plant to show is not drawn at all
  if (out.vScatterKeep.x <= 0.0 || out.vScatterKeep.y <= 0.0 || out.vScatterKeep.z >= 1.0) { transformed = vec3f(0.0); }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vFoliageViewDir = inverseTransformDirection(normalize(-mvPosition.xyz), frame.viewMatrix);
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = instanceMatrix * worldPosition;
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,${uvInput}
  @location(${colorLoc}) color: vec3f,
${matrixInputs}
) -> VOut {
  return scatterVertex(position, normal, ${uvArg}color, mat4x4f(im0, im1, im2, im3), vec3f(1.0));
}

@vertex fn vsColor(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,${uvInput}
  @location(${colorLoc}) color: vec3f,
${matrixInputs}
  @location(${m0 + 4}) instanceColor: vec3f,
) -> VOut {
  return scatterVertex(position, normal, ${uvArg}color, mat4x4f(im0, im1, im2, im3), instanceColor);
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  if (in.vScatterKeep.x < 1.0 || in.vScatterKeep.y < 1.0 || in.vScatterKeep.z > 0.0) {
    let grain = scatterGrain(floor(in.position.xy));
    if (grain >= in.vScatterKeep.y || grain < 1.0 - in.vScatterKeep.x
      || scatterGrain(floor(in.position.xy) + vec2f(37.0, 17.0)) < in.vScatterKeep.z) { discard; }
  }
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
${card ? `  let sampledDiffuseColor = textureSample(mapTex, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;` : ''}
  diffuseColor *= in.vColor;
${card ? '  if (diffuseColor.a < U.alphaTest) { discard; }' : ''}
  var specularStrength: f32;
  specularStrength = 1.0;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  var normal = normalize(in.vNormal);
  normal *= faceDirection;
  var nonPerturbedNormal = normal;
  normal *= faceDirection;
  nonPerturbedNormal = normal;
  var material: LambertMaterial;
  material.diffuseColor = diffuseColor.rgb;
  material.specularStrength = specularStrength;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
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
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  irradiance += iblIrradiance;
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  {
    let fView = normalize(in.vFoliageViewDir);
    let backScatter = pow(clamp(dot(fView, -U.uFoliageSunDir), 0.0, 1.0), 2.4);
    let tipW = mix(0.32, 1.0, in.vFoliageTip);
    // Match terrain sky-dome indirect fill smoothly across day, twilight, and night
    reflectedLight.indirectDiffuse += diffuseColor.rgb * U.uFoliageSkyFill * (0.30 * tipW);
    // Shadow-respecting threshold tuned for grazing 4-deg golden hour sunlight
    let directLuma = dot(reflectedLight.directDiffuse, vec3f(0.2126, 0.7152, 0.0722));
    let sunVis = smoothstep(0.0003, 0.010, directLuma);
    let sssTint = max(diffuseColor.rgb, vec3f(0.055, 0.085, 0.018)) * vec3f(1.55, 1.32, 0.44);
    reflectedLight.directDiffuse += sssTint * U.uFoliageSunRadiance
      * (0.20 + 1.15 * backScatter) * tipW * mix(0.24, 1.0, sunVis);
  }
  let outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
${shadowCode}`;

  codeCache.set(card, code);
  return code;
}

const identityMat3 = new THREE.Matrix3();

/**
 * Route a scatter MeshLambertMaterial patched by applyWindSway (src/scatter.js
 * shrub and grass LODs) through the WGSL world renderer. The variant follows
 * material.map, exactly like the patch's program key (card / leaf).
 */
export function portScatter(material) {
  if (!material?.isMeshLambertMaterial) return material;
  const card = Boolean(material.map);
  const emissive = new THREE.Color();
  const uniforms = {
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    alphaTest: { get value() { return material.alphaTest; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    mapTransform: {
      get value() {
        const m = material.map;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    map: { get value() { return material.map; } },
  };

  material.userData.wgslWorld = {
    code: buildScatterWGSL(card),
    layout: SCATTER_LAYOUT,
    uniforms,
    attributes: card
      ? [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'], ['color', 'vec3f']]
      : [['position', 'vec3f'], ['normal', 'vec3f'], ['color', 'vec3f']],
    instanceVertex: 'vs',
    instanceColorVertex: 'vsColor',
    textures: card ? [{ binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } }] : [],
    phase: 'opaque',
    // Grass meshes set castShadow = false themselves; the shrub casts with
    // its customDepthMaterial's deformation and alpha test.
    castShadow: card,
    ...(card ? { shadowVertex: 'vs_shadow', shadowEntry: 'fs_shadow' } : {}),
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
      for (const k of PATCH_UNIFORM_KEYS) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}
