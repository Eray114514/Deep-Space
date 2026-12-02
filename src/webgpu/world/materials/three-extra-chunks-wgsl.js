// Line-for-line WGSL translations of three r185 shader chunks that the shared
// lighting library (../three-chunks-wgsl.js) does not carry, for WGSL world
// material ports. Same rules as that library: names kept, no overloading,
// `out` -> return value, `inout` -> ptr<function, T>.
// Source: the programs WebGL compiled (tools/webgpu-world capture tools).
import * as THREE from 'three/webgpu';

// cube_uv_reflection_fragment + envmap_physical_pars_fragment (ENVMAP_TYPE_CUBE_UV,
// ENVMAP_MODE_REFLECTION): PMREM image-based lighting.
//
// The including material declares, at module scope:
//   @group(2) @binding(n) var envMap: texture_2d<f32>;
//   @group(2) @binding(m) var envMapSampler: sampler;
// and puts ENVMAP_CUBE_UV_LAYOUT in its uniform struct U (the CUBEUV_* defines
// WebGL derives from the env map's height become uniforms, filled by
// envMapCubeUVUniforms). sampler2D arguments become a texture plus sampler.
export const ENVMAP_CUBE_UV_LAYOUT = [
  ['envMapRotation', 'mat3x3f'],
  ['envMapIntensity', 'f32'],
  ['CUBEUV_TEXEL_WIDTH', 'f32'],
  ['CUBEUV_TEXEL_HEIGHT', 'f32'],
  ['CUBEUV_MAX_MIP', 'f32'],
];

export const ENVMAP_CUBE_UV_WGSL = /* wgsl */`
const cubeUV_minMipLevel: f32 = 4.0;
const cubeUV_minTileSize: f32 = 16.0;
fn getFace(direction: vec3f) -> f32 {
  let absDirection = abs(direction);
  var face = -1.0;
  if (absDirection.x > absDirection.z) {
    if (absDirection.x > absDirection.y) {
      face = select(3.0, 0.0, direction.x > 0.0);
    } else {
      face = select(4.0, 1.0, direction.y > 0.0);
    }
  } else {
    if (absDirection.z > absDirection.y) {
      face = select(5.0, 2.0, direction.z > 0.0);
    } else {
      face = select(4.0, 1.0, direction.y > 0.0);
    }
  }
  return face;
}
fn getUV(direction: vec3f, face: f32) -> vec2f {
  var uv: vec2f;
  if (face == 0.0) {
    uv = vec2f(direction.z, direction.y) / abs(direction.x);
  } else if (face == 1.0) {
    uv = vec2f(-direction.x, -direction.z) / abs(direction.y);
  } else if (face == 2.0) {
    uv = vec2f(-direction.x, direction.y) / abs(direction.z);
  } else if (face == 3.0) {
    uv = vec2f(-direction.z, direction.y) / abs(direction.x);
  } else if (face == 4.0) {
    uv = vec2f(-direction.x, direction.z) / abs(direction.y);
  } else {
    uv = vec2f(direction.x, direction.y) / abs(direction.z);
  }
  return 0.5 * (uv + 1.0);
}
fn bilinearCubeUV(envMap: texture_2d<f32>, envMapSampler: sampler, direction: vec3f, mipIntIn: f32) -> vec3f {
  var mipInt = mipIntIn;
  var face = getFace(direction);
  let filterInt = max(cubeUV_minMipLevel - mipInt, 0.0);
  mipInt = max(mipInt, cubeUV_minMipLevel);
  let faceSize = exp2(mipInt);
  var uv = getUV(direction, face) * (faceSize - 2.0) + 1.0;
  if (face > 2.0) {
    uv.y += faceSize;
    face -= 3.0;
  }
  uv.x += face * faceSize;
  uv.x += filterInt * 3.0 * cubeUV_minTileSize;
  uv.y += 4.0 * (exp2(U.CUBEUV_MAX_MIP) - faceSize);
  uv.x *= U.CUBEUV_TEXEL_WIDTH;
  uv.y *= U.CUBEUV_TEXEL_HEIGHT;
  return textureSampleGrad(envMap, envMapSampler, uv, vec2f(0.0), vec2f(0.0)).rgb;
}
const cubeUV_r0: f32 = 1.0;
const cubeUV_m0: f32 = -2.0;
const cubeUV_r1: f32 = 0.8;
const cubeUV_m1: f32 = -1.0;
const cubeUV_r4: f32 = 0.4;
const cubeUV_m4: f32 = 2.0;
const cubeUV_r5: f32 = 0.305;
const cubeUV_m5: f32 = 3.0;
const cubeUV_r6: f32 = 0.21;
const cubeUV_m6: f32 = 4.0;
fn roughnessToMip(roughness: f32) -> f32 {
  var mip = 0.0;
  if (roughness >= cubeUV_r1) {
    mip = (cubeUV_r0 - roughness) * (cubeUV_m1 - cubeUV_m0) / (cubeUV_r0 - cubeUV_r1) + cubeUV_m0;
  } else if (roughness >= cubeUV_r4) {
    mip = (cubeUV_r1 - roughness) * (cubeUV_m4 - cubeUV_m1) / (cubeUV_r1 - cubeUV_r4) + cubeUV_m1;
  } else if (roughness >= cubeUV_r5) {
    mip = (cubeUV_r4 - roughness) * (cubeUV_m5 - cubeUV_m4) / (cubeUV_r4 - cubeUV_r5) + cubeUV_m4;
  } else if (roughness >= cubeUV_r6) {
    mip = (cubeUV_r5 - roughness) * (cubeUV_m6 - cubeUV_m5) / (cubeUV_r5 - cubeUV_r6) + cubeUV_m5;
  } else {
    mip = -2.0 * log2(1.16 * roughness);
  }
  return mip;
}
fn textureCubeUV(envMap: texture_2d<f32>, envMapSampler: sampler, sampleDir: vec3f, roughness: f32) -> vec4f {
  let mip = clamp(roughnessToMip(roughness), cubeUV_m0, U.CUBEUV_MAX_MIP);
  let mipF = fract(mip);
  let mipInt = floor(mip);
  let color0 = bilinearCubeUV(envMap, envMapSampler, sampleDir, mipInt);
  if (mipF == 0.0) {
    return vec4f(color0, 1.0);
  } else {
    let color1 = bilinearCubeUV(envMap, envMapSampler, sampleDir, mipInt + 1.0);
    return vec4f(mix(color0, color1, mipF), 1.0);
  }
}
fn getIBLIrradiance(normal: vec3f) -> vec3f {
  let worldNormal = transformNormalByInverseViewMatrix(normal, frame.viewMatrix);
  let envMapColor = textureCubeUV(envMap, envMapSampler, U.envMapRotation * worldNormal, 1.0);
  return PI * envMapColor.rgb * U.envMapIntensity;
}
fn getIBLRadiance(viewDir: vec3f, normal: vec3f, roughness: f32) -> vec3f {
  var reflectVec = reflect(-viewDir, normal);
  reflectVec = normalize(mix(reflectVec, normal, pow4(roughness)));
  reflectVec = transformDirectionByInverseViewMatrix(reflectVec, frame.viewMatrix);
  let envMapColor = textureCubeUV(envMap, envMapSampler, U.envMapRotation * reflectVec, roughness);
  return envMapColor.rgb * U.envMapIntensity;
}
`;

const _flipY = new THREE.Matrix3().set(1, 0, 0, 0, -1, 0, 0, 0, 1);
const _m1 = new THREE.Matrix4();
const _flipX = new THREE.Matrix3().set(-1, 0, 0, 0, 1, 0, 0, 0, 1);

/**
 * Uniform getters for ENVMAP_CUBE_UV_LAYOUT, as WebGL's refreshUniformsCommon /
 * refreshUniformsStandard and the CUBEUV_* defines of WebGLProgram
 * (generateCubeUVSize) derive them from `envMap()` (the texture WebGL binds,
 * a PMREM in CubeUVReflectionMapping) and the material.
 */
export function envMapCubeUVUniforms(material, envMap = () => material.envMap) {
  const rotation = new THREE.Matrix3();
  const size = () => {
    const imageHeight = envMap()?.image?.height;
    if (!imageHeight) return { texelWidth: 0, texelHeight: 0, maxMip: 0 };
    const maxMip = Math.log2(imageHeight) - 2;
    const texelHeight = 1.0 / imageHeight;
    const texelWidth = 1.0 / (3 * Math.max(Math.pow(2, maxMip), 7 * 16));
    return { texelWidth, texelHeight, maxMip };
  };
  return {
    envMapRotation: {
      get value() {
        const env = envMap();
        // note: since the matrix is orthonormal, transpose() in lieu of invert()
        rotation.setFromMatrix4(_m1.makeRotationFromEuler(material.envMapRotation)).transpose();
        if (env?.isCubeTexture && env.isRenderTargetTexture === false) rotation.premultiply(_flipX);
        // The WebGPU PMREM target stores Y inverted. Invert the final lookup
        // direction, after the material rotation, so a rotated envMap samples
        // what WebGL samples. (PMREMNode inverts before rotating, which only
        // agrees with WebGL when the rotation is identity.)
        if (env?.isRenderTargetTexture) rotation.premultiply(_flipY);
        return rotation;
      },
    },
    envMapIntensity: { get value() { return material.envMapIntensity; } },
    CUBEUV_TEXEL_WIDTH: { get value() { return size().texelWidth; } },
    CUBEUV_TEXEL_HEIGHT: { get value() { return size().texelHeight; } },
    CUBEUV_MAX_MIP: { get value() { return size().maxMip; } },
  };
}
