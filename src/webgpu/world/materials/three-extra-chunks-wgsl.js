// Native r188 PMREM cubemaps. Mip zero is sharp and the last prefiltered
// level carries diffuse irradiance. The hardware interpolates both faces and
// mip levels. Keep the explicit LOD even in divergent material branches.
import * as THREE from 'three/webgpu';

export const PMREM_LAYOUT = [
  ['envMapRotation', 'mat3x3f'],
  ['envMapIntensity', 'f32'],
  ['envMaxLod', 'f32'],
];

export const PMREM_WGSL = /* wgsl */`
fn samplePMREM(env: texture_cube<f32>, smp: sampler, direction: vec3f, roughness: f32) -> vec4f {
  let r = clamp(roughness, 0.0, 1.0);
  return textureSampleLevel(env, smp, direction, U.envMaxLod * r * (2.0 - r));
}
fn getIBLIrradiance(normal: vec3f) -> vec3f {
  let worldNormal = transformNormalByInverseViewMatrix(normal, frame.viewMatrix);
  let envMapColor = samplePMREM(envMap, envMapSampler, U.envMapRotation * worldNormal, 1.0);
  return PI * envMapColor.rgb * U.envMapIntensity;
}
fn getIBLRadiance(viewDir: vec3f, normal: vec3f, roughness: f32) -> vec3f {
  var reflectVec = reflect(-viewDir, normal);
  reflectVec = normalize(mix(reflectVec, normal, pow4(roughness)));
  reflectVec = transformDirectionByInverseViewMatrix(reflectVec, frame.viewMatrix);
  let envMapColor = samplePMREM(envMap, envMapSampler, U.envMapRotation * reflectVec, roughness);
  return envMapColor.rgb * U.envMapIntensity;
}
`;

const _m1 = new THREE.Matrix4();
const _flipX = new THREE.Matrix3().set(-1, 0, 0, 0, 1, 0, 0, 0, 1);

export function pmremUniforms(material, envMap) {
  const rotation = new THREE.Matrix3();
  return {
    envMapRotation: {
      get value() {
        // Match CubeTextureNode.setupUV on WebGPU, after material rotation.
        return rotation.setFromMatrix4(_m1.makeRotationFromEuler(material.envMapRotation))
          .transpose().premultiply(_flipX);
      },
    },
    envMapIntensity: { get value() { return material.envMapIntensity; } },
    envMaxLod: {
      get value() {
        const texture = envMap();
        if (!texture) return -1;
        const levels = texture.isCompressedCubeTexture ? texture.image[0].mipmaps : texture.mipmaps;
        return Math.max(0, levels.length - 1);
      },
    },
  };
}
