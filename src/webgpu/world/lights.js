// Scene lights, fog and the sun shadow for WGSL world materials (migration
// milestone C2, docs/engine-webgpu.md).
//
// Mirrors three r185's WebGLLights so a line-for-line translation of a lit
// WebGL program sees the same values: lights are gathered like
// WebGLRenderer.projectObject (visible subtree, light on a camera layer),
// sorted shadow casters first, colours are colour x intensity, directions
// and positions are in view space. three unrolls its light loops for the
// exact counts at compile time; the WGSL side loops to the `num*` counts
// instead, over fixed-capacity arrays.
//
// WGSL names follow the GLSL ones: `lights.directionalLights[i]`,
// `lights.pointLights[i]`, `lights.hemisphereLights[i]`,
// `lights.ambientLightColor`, `lights.directionalLightShadows[i]`,
// `lights.directionalShadowMatrix[i]`, `lights.fogColor` ... The one shadow
// map (the sun's) is `directionalShadowMap` with `shadowSampler`; sample it
// through shadowCompare(), which takes GL shadow coordinates unchanged.
import * as THREE from 'three/webgpu';

export const MAX_DIRECTIONAL = 4;
export const MAX_DIRECTIONAL_SHADOWS = 1;
export const MAX_POINT = 8;
export const MAX_HEMISPHERE = 2;
// A close slice, four object cascades, distant terrain and a first-person contact layer.
export const MAX_CASCADES = 7;
const identity = new THREE.Matrix4();

export const LIGHTS_WGSL = /* wgsl */`
struct DirectionalLight {
  direction: vec3f,
  color: vec3f,
}
struct DirectionalLightShadow {
  shadowIntensity: f32,
  shadowBias: f32,
  shadowNormalBias: f32,
  shadowRadius: f32,
  @size(16) shadowMapSize: vec2f,
}
struct PointLight {
  position: vec3f,
  color: vec3f,
  distance: f32,
  decay: f32,
}
struct HemisphereLight {
  direction: vec3f,
  skyColor: vec3f,
  groundColor: vec3f,
  horizon: vec3f,
  solar: vec3f,
  azimuth: vec3f,
}
struct Lights {
  ambientLightColor: vec3f,
  numDirectionalLights: u32,
  fogColor: vec3f,
  fogDensity: f32,
  numPointLights: u32,
  numHemisphereLights: u32,
  numDirectionalShadows: u32,
  // 0 none, 1 Fog (linear, fogNear/fogFar), 2 FogExp2 (fogDensity).
  fogType: u32,
  fogNear: f32,
  fogFar: f32,
  directionalLights: array<DirectionalLight, ${MAX_DIRECTIONAL}>,
  directionalLightShadows: array<DirectionalLightShadow, ${MAX_DIRECTIONAL_SHADOWS}>,
  directionalShadowMatrix: array<mat4x4f, ${MAX_DIRECTIONAL_SHADOWS}>,
  pointLights: array<PointLight, ${MAX_POINT}>,
  hemisphereLights: array<HemisphereLight, ${MAX_HEMISPHERE}>,
  cascadeMatrices: array<mat4x4f, ${MAX_CASCADES}>,
  // Radius in metres, texel width in metres, inverse depth range, strength.
  cascadeParams: array<vec4f, ${MAX_CASCADES}>,
  cascadeCount: u32,
  cascadeDebug: u32,
  contactLayer: u32,
  cascadeResolution: f32,
}
@group(0) @binding(1) var<uniform> lights: Lights;
@group(0) @binding(2) var directionalShadowMap: texture_depth_2d_array;
@group(0) @binding(3) var shadowSampler: sampler_comparison;
@group(0) @binding(4) var dfgLUT: texture_2d<f32>;
@group(0) @binding(5) var dfgSampler: sampler;

// GLSL texture(sampler2DShadow, vec3(uv, z)) on the sun shadow map, with uv
// and z in WebGL's shadow coordinates (directionalShadowMatrix is the GL
// one): WebGPU texture rows run top-down, so v is flipped here. Hardware
// 2x2 compare filtering, LEQUAL, clamp to edge, as WebGL's PCF map.
fn shadowCompare(uv: vec2f, z: f32) -> f32 {
  return textureSampleCompareLevel(directionalShadowMap, shadowSampler, vec2f(uv.x, 1.0 - uv.y), 0, z);
}
`;

// Byte offsets of the Lights members (WGSL uniform layout of the struct above).
const OFFSET = {
  ambient: 0, numDirectional: 12, fogColor: 16, fogDensity: 28,
  numPoint: 32, numHemisphere: 36, numDirectionalShadows: 40, fogType: 44,
  fogNear: 48, fogFar: 52,
  directional: 64, directionalStride: 32,
  directionalShadow: 64 + 32 * MAX_DIRECTIONAL, directionalShadowStride: 32,
};
OFFSET.shadowMatrix = OFFSET.directionalShadow + 32 * MAX_DIRECTIONAL_SHADOWS;
OFFSET.point = OFFSET.shadowMatrix + 64 * MAX_DIRECTIONAL_SHADOWS;
OFFSET.pointStride = 48;
OFFSET.hemisphere = OFFSET.point + 48 * MAX_POINT;
OFFSET.hemisphereStride = 96;
OFFSET.cascadeMatrices = OFFSET.hemisphere + OFFSET.hemisphereStride * MAX_HEMISPHERE;
OFFSET.cascadeParams = OFFSET.cascadeMatrices + 64 * MAX_CASCADES;
OFFSET.cascadeConfig = OFFSET.cascadeParams + 16 * MAX_CASCADES;
export const LIGHTS_BYTES = OFFSET.cascadeConfig + 16;

const byShadowCastingFirst = (a, b) => (b.castShadow ? 2 : 0) - (a.castShadow ? 2 : 0) + (b.map ? 1 : 0) - (a.map ? 1 : 0);
const _v = new THREE.Vector3();
const _rotation = new THREE.Matrix3();
const _t = new THREE.Vector3();
const _c = new THREE.Color();

export class WorldLights {
  constructor() {
    this.data = new ArrayBuffer(LIGHTS_BYTES);
    this.f32 = new Float32Array(this.data);
    this.u32 = new Uint32Array(this.data);
    /** The shadow-casting directional light whose map is bound, or null. */
    this.sun = null;
    this.warned = new Set();
  }

  #overflow(kind, count, max) {
    if (this.warned.has(kind)) return;
    this.warned.add(kind);
    console.warn(`WGSL world lights: ${count} ${kind} lights, only ${max} are passed to WGSL materials`);
  }

  /** Gather and pack the lights the WebGL renderer would use for this camera. */
  collect(scene, camera, list, borrowedSun = null) {
    list.sort(byShadowCastingFirst);
    if (borrowedSun) list.unshift(...list.splice(list.indexOf(borrowedSun), 1));

    const f = this.f32, u = this.u32;
    f.fill(0);
    const view = camera.matrixWorldInverse;
    let ambientR = 0, ambientG = 0, ambientB = 0;
    let dir = 0, dirShadows = 0, point = 0, hemi = 0;
    this.sun = null;
    for (const light of list) {
      const intensity = light.intensity;
      if (light.isAmbientLight) {
        ambientR += light.color.r * intensity;
        ambientG += light.color.g * intensity;
        ambientB += light.color.b * intensity;
      } else if (light.isDirectionalLight) {
        if (dir >= MAX_DIRECTIONAL) { this.#overflow('directional', dir + 1, MAX_DIRECTIONAL); continue; }
        const o = (OFFSET.directional + dir * OFFSET.directionalStride) / 4;
        _v.setFromMatrixPosition(light.matrixWorld);
        _t.setFromMatrixPosition(light.target.matrixWorld);
        _v.sub(_t).transformDirection(view);
        f[o] = _v.x; f[o + 1] = _v.y; f[o + 2] = _v.z;
        _c.copy(light.color).multiplyScalar(intensity);
        f[o + 4] = _c.r; f[o + 5] = _c.g; f[o + 6] = _c.b;
        if (light.castShadow || light === borrowedSun) {
          if (dirShadows >= MAX_DIRECTIONAL_SHADOWS || dir !== dirShadows) {
            this.#overflow('shadow-casting directional', dirShadows + 1, MAX_DIRECTIONAL_SHADOWS);
          } else {
            const shadow = light.shadow;
            const s = (OFFSET.directionalShadow + dirShadows * OFFSET.directionalShadowStride) / 4;
            f[s] = shadow.intensity;
            f[s + 1] = shadow.bias;
            f[s + 2] = shadow.normalBias;
            f[s + 3] = shadow.radius;
            f[s + 4] = shadow.mapSize.x;
            f[s + 5] = shadow.mapSize.y;
            // The GL-convention shadow matrix is written by WorldShadow once
            // it has placed the shadow camera (see writeShadowMatrix).
            this.sun = light;
            dirShadows++;
          }
        }
        dir++;
      } else if (light.isPointLight) {
        if (point >= MAX_POINT) { this.#overflow('point', point + 1, MAX_POINT); continue; }
        const o = (OFFSET.point + point * OFFSET.pointStride) / 4;
        _v.setFromMatrixPosition(light.matrixWorld).applyMatrix4(view);
        f[o] = _v.x; f[o + 1] = _v.y; f[o + 2] = _v.z;
        _c.copy(light.color).multiplyScalar(intensity);
        f[o + 4] = _c.r; f[o + 5] = _c.g; f[o + 6] = _c.b;
        f[o + 7] = light.distance;
        f[o + 8] = light.decay;
        point++;
      } else if (light.isHemisphereLight) {
        if (hemi >= MAX_HEMISPHERE) { this.#overflow('hemisphere', hemi + 1, MAX_HEMISPHERE); continue; }
        const o = (OFFSET.hemisphere + hemi * OFFSET.hemisphereStride) / 4;
        _v.setFromMatrixPosition(light.matrixWorld).transformDirection(view);
        f[o] = _v.x; f[o + 1] = _v.y; f[o + 2] = _v.z;
        _c.copy(light.color).multiplyScalar(intensity);
        f[o + 4] = _c.r; f[o + 5] = _c.g; f[o + 6] = _c.b;
        _c.copy(light.groundColor).multiplyScalar(intensity);
        f[o + 8] = _c.r; f[o + 9] = _c.g; f[o + 10] = _c.b;
        const sky = light.skyMoments;
        if (sky?.active && intensity > 0) {
          sky.horizon.toArray(f, o + 12);
          sky.solar.toArray(f, o + 16);
          _v.copy(sky.axis).applyMatrix3(_rotation.setFromMatrix4(view)).toArray(f, o + 20);
        }
        hemi++;
      } else if (light.isSpotLight || light.isRectAreaLight || light.isLightProbe) {
        this.#overflow(light.type, 1, 0);
      }
    }
    f[OFFSET.ambient / 4] = ambientR;
    f[OFFSET.ambient / 4 + 1] = ambientG;
    f[OFFSET.ambient / 4 + 2] = ambientB;
    u[OFFSET.numDirectional / 4] = dir;
    u[OFFSET.numPoint / 4] = point;
    u[OFFSET.numHemisphere / 4] = hemi;
    u[OFFSET.numDirectionalShadows / 4] = dirShadows;

    const fog = scene.fog;
    if (fog) {
      f[OFFSET.fogColor / 4] = fog.color.r;
      f[OFFSET.fogColor / 4 + 1] = fog.color.g;
      f[OFFSET.fogColor / 4 + 2] = fog.color.b;
      if (fog.isFogExp2) {
        u[OFFSET.fogType / 4] = 2;
        f[OFFSET.fogDensity / 4] = fog.density;
      } else {
        u[OFFSET.fogType / 4] = 1;
        f[OFFSET.fogNear / 4] = fog.near;
        f[OFFSET.fogFar / 4] = fog.far;
      }
    }
    return this;
  }

  /** directionalShadowMatrix[0] (GL convention, as WebGLShadowMap leaves it). */
  writeShadowMatrix(matrix) {
    this.f32.set(matrix.elements, OFFSET.shadowMatrix / 4);
  }

  writeShadow(shadow, contact = false) {
    if (!shadow.count) {
      this.writeShadowMatrix(shadow.glMatrix);
      return;
    }
    // The existing shadow varying now carries the camera-relative world point.
    // This also preserves two-sided receivers' separate front/back offsets.
    this.writeShadowMatrix(identity);
    const contactTexel = contact ? (shadow.contact.camera.right - shadow.contact.camera.left) / shadow.size[0] : 0;
    this.f32[OFFSET.directionalShadow / 4 + 2] = contact ? Math.min(0.004, contactTexel * 0.23) : 0.002;
    const config = OFFSET.cascadeConfig / 4;
    this.u32[config] = shadow.count;
    this.u32[config + 1] = shadow.debug || 0;
    this.f32[config + 3] = shadow.size[0];
    if (contact) {
      const i = shadow.contactIndex, slice = shadow.contact;
      this.u32[config + 2] = i;
      this.f32.set(slice.glMatrix.elements, OFFSET.cascadeMatrices / 4 + 16 * i);
      const cam = slice.camera;
      this.f32.set([cam.right, (cam.right - cam.left) / shadow.size[0], 1 / (cam.far - cam.near), 1],
        OFFSET.cascadeParams / 4 + 4 * i);
    }
    for (let i = 0; i < shadow.count; i++) {
      const slice = shadow.cascades[i];
      this.f32.set(slice.sampleMatrix.elements, OFFSET.cascadeMatrices / 4 + 16 * i);
      const weight = slice.weight * (contact ? shadow.light.shadow.cascades.blend ?? 1 : 1);
      this.f32.set([slice.split, slice.texel, 1 / (slice.camera.far - slice.camera.near), weight],
        OFFSET.cascadeParams / 4 + 4 * i);
    }
  }
}
