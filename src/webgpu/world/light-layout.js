// How the scene lights lie in their buffer (lights.js fills it), for every pass
// that binds it. The WebGL build reaches this file on its way to the post passes
// and must not load three/webgpu, so it imports nothing.
export const MAX_DIRECTIONAL = 4;
export const MAX_DIRECTIONAL_SHADOWS = 1;
export const MAX_POINT = 8;
export const MAX_HEMISPHERE = 2;
// A close slice, four object cascades, distant terrain, a first-person contact layer and the ship.
export const MAX_CASCADES = 8;

export const LIGHT_STRUCTS_WGSL = /* wgsl */`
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
  withSun: f32,      // of a second sun close by the first: how much of its light is told of in the first's, and has its shadows
  color: vec3f,
  distance: f32,
  decay: f32,
  coneX: f32,        // the way a lamp with a cone looks, in view axes, as long as 1 + the cosine of its half angle; 0: it shines all round
  coneY: f32,
  coneZ: f32,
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
  sunSpread: f32,    // metres an edge of shade widens to each side, for a metre between it and its caster
  shadowTurn: f32,   // moves the taps about from frame to frame
  deckLight: vec4f,  // what the clouds overhead give level ground, and how much of the clear sky they hide
  // The same slices as drawn one step of the sun before (world-shadow.js), how far
  // each has given way to the new one, and the layer it lies in.
  cascadeFormer: array<mat4x4f, ${MAX_CASCADES}>,
  cascadeFade: array<vec4f, ${MAX_CASCADES}>,
}
`;

// Byte offsets of the Lights members (WGSL uniform layout of the struct above).
export const LIGHTS_OFFSET = {
  ambient: 0, numDirectional: 12, fogColor: 16, fogDensity: 28,
  numPoint: 32, numHemisphere: 36, numDirectionalShadows: 40, fogType: 44,
  fogNear: 48, fogFar: 52,
  directional: 64, directionalStride: 32,
  directionalShadow: 64 + 32 * MAX_DIRECTIONAL, directionalShadowStride: 32,
};
LIGHTS_OFFSET.shadowMatrix = LIGHTS_OFFSET.directionalShadow + 32 * MAX_DIRECTIONAL_SHADOWS;
LIGHTS_OFFSET.point = LIGHTS_OFFSET.shadowMatrix + 64 * MAX_DIRECTIONAL_SHADOWS;
LIGHTS_OFFSET.pointStride = 48;
LIGHTS_OFFSET.hemisphere = LIGHTS_OFFSET.point + 48 * MAX_POINT;
LIGHTS_OFFSET.hemisphereStride = 96;
LIGHTS_OFFSET.cascadeMatrices = LIGHTS_OFFSET.hemisphere + LIGHTS_OFFSET.hemisphereStride * MAX_HEMISPHERE;
LIGHTS_OFFSET.cascadeParams = LIGHTS_OFFSET.cascadeMatrices + 64 * MAX_CASCADES;
LIGHTS_OFFSET.cascadeConfig = LIGHTS_OFFSET.cascadeParams + 16 * MAX_CASCADES;
LIGHTS_OFFSET.deckLight = LIGHTS_OFFSET.cascadeConfig + 32;
LIGHTS_OFFSET.cascadeFormer = LIGHTS_OFFSET.deckLight + 16;
LIGHTS_OFFSET.cascadeFade = LIGHTS_OFFSET.cascadeFormer + 64 * MAX_CASCADES;
export const LIGHTS_BYTES = LIGHTS_OFFSET.cascadeFade + 16 * MAX_CASCADES;
