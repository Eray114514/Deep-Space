// Planter atlas patch in TD (src/surface/furniture.js), including roughness
// stored in normal-map alpha and three's A2C alpha-test fragment.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { ENVMAP_CUBE_UV_LAYOUT, ENVMAP_CUBE_UV_WGSL, envMapCubeUVUniforms } from './three-extra-chunks-wgsl.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const LAYOUT = [
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['roughness', 'f32'],
  ['metalness', 'f32'],
  ['fog', 'f32'],
  ['useEnvMap', 'f32'],
  ['alphaTest', 'f32'],
  ['normalScale', 'vec2f'],
  ['mapTransform', 'mat3x3f'],
  ['normalMapTransform', 'mat3x3f'],
  ...ENVMAP_CUBE_UV_LAYOUT,
];

export const furnitureLeafWGSL = THREE_LIGHTING_WGSL + /* wgsl */`
${struct('LeafUniforms', LAYOUT)}
@group(2) @binding(0) var<uniform> U: LeafUniforms;
@group(2) @binding(1) var envMap: texture_2d<f32>;
@group(2) @binding(2) var envMapSampler: sampler;

@group(2) @binding(3) var mapTex: texture_2d<f32>;
@group(2) @binding(4) var mapSampler: sampler;
@group(2) @binding(5) var normalMap: texture_2d<f32>;
@group(2) @binding(6) var normalSampler: sampler;

${ENVMAP_CUBE_UV_WGSL}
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


fn RE_Direct_Leaf(mapY: f32, directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f, geometryViewDir: vec3f,
    geometryClearcoatNormal: vec3f, material: PhysicalMaterial, reflectedLight: ptr<function, ReflectedLight>) {
  RE_Direct(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
  let back = saturate(dot(-geometryNormal, directLight.direction));
  let dc = material.diffuseColor;
  let green = saturate((dc.g - max(dc.r, dc.b)) / max(dc.g, 0.001) * 4.0);
  let tint = mix(vec3f(1.0, 0.82, 0.55), vec3f(0.95, 1.0, 0.3), green);
  (*reflectedLight).directDiffuse += back * directLight.color * dc * tint * (0.62 * RECIPROCAL_PI) * step(0.126, mapY);
}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) mapUv: vec2f,
  @location(5) normalUv: vec2f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
) -> VOut {
  var out: VOut;
  out.mapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  out.normalUv = (U.normalMapTransform * vec3f(uv, 1.0)).xy;
  let objectNormal = vec3f(normal);
  var transformedNormal = objectNormal;
  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  let transformed = vec3f(position);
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

// WebGLShadowMap uses an ordinary alpha-tested depth material for A2C leaves.
@fragment fn fsShadow(in: VOut) {
  if (textureSample(mapTex, mapSampler, in.mapUv).a < 0.5) { discard; }
}

@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  // ANGLE takes the coarse horizontal gradient on the quad's first GL row.
  // That is the lower row of the same 2x2 quad in WebGPU framebuffer space.
  let upperRow = (u32(in.position.y) & 1u) == 0u;
  let rowDx = dpdxFine(in.mapUv);
  let uvDx = rowDx + select(vec2f(0.0), dpdyFine(rowDx), upperRow);
  let uvDy = dpdyCoarse(in.mapUv);
  var diffuseColor = vec4f(U.diffuse, U.opacity) * textureSampleGrad(mapTex, mapSampler, in.mapUv, uvDx, uvDy);
  let dx = uvDx * vec2f(2048.0, 1024.0);
  let dy = uvDy * vec2f(2048.0, 1024.0);
  diffuseColor.a *= 1.0 + max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy)))) * 0.3;
  if (frontFacing && in.mapUv.y > 0.126) {
    let tint = dot(diffuseColor.rgb, vec3f(0.3, 0.6, 0.1)) * vec3f(1.05, 1.12, 0.9) + 0.012;
    diffuseColor = vec4f(mix(diffuseColor.rgb, tint, 0.35), diffuseColor.a);
  }
  let alphaDx = dpdxFine(diffuseColor.a);
  let width = abs(alphaDx + select(0.0, dpdyFine(alphaDx), upperRow)) + abs(dpdyCoarse(diffuseColor.a));
  let coverage = select(select(0.0, 1.0, diffuseColor.a > U.alphaTest),
    smoothstep(U.alphaTest, U.alphaTest + width, diffuseColor.a), width > 0.0);
  let texNormal = textureSample(normalMap, normalSampler, in.normalUv);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;

  let roughnessFactor = U.roughness * texNormal.a;
  let metalnessFactor = U.metalness;
  let faceDirection = select(-1.0, 1.0, frontFacing);
  let nonPerturbedNormal = normalize(in.vNormal) * faceDirection;
  var tbn = getTangentFrame(-in.vViewPosition, nonPerturbedNormal, in.normalUv);
  tbn[0] *= faceDirection;
  tbn[1] *= faceDirection;
  let mapN = texNormal.xyz * 2.0 - 1.0;
  let normal = normalize(tbn * vec3f(mapN.xy * U.normalScale, mapN.z));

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
    RE_Direct_Leaf(in.mapUv.y, directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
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
    RE_Direct_Leaf(in.mapUv.y, directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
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
  if (coverage == 0.0) { discard; }
  var fragColor = vec4f(outgoingLight, coverage);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;

function transform(map) {
  if (map.matrixAutoUpdate) map.updateMatrix();
  return map.matrix;
}

export function portFurnitureLeaf(material) {
  if (!material?.isMeshStandardMaterial) return material;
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
    alphaTest: { get value() { return material.alphaTest; } },
    normalScale: { get value() { return material.normalScale; } },
    mapTransform: { get value() { return transform(material.map); } },
    normalMapTransform: { get value() { return transform(material.normalMap); } },
    map: { get value() { return material.map; } },
    normalMap: { get value() { return material.normalMap; } },
    envMap: { get value() { return cubeUVEnvMap(); } },
    ...envMapCubeUVUniforms(material, cubeUVEnvMap),
  };
  material.userData.wgslWorld = {
    code: furnitureLeafWGSL,
    shadowEntry: 'fsShadow',
    layout: LAYOUT,
    uniforms,
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f']],
    textures: [
      { binding: 1, uniform: 'envMap', sampler: { binding: 2 } },
      { binding: 3, uniform: 'map', sampler: { binding: 4 } },
      { binding: 5, uniform: 'normalMap', sampler: { binding: 6 } },
    ],
    phase: 'opaque',
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: 'none',
        blend: 'none',
      };
    },
  };
  return material;
}
