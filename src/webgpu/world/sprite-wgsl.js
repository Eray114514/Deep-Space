// Line-for-line WGSL translation of three r185's SpriteMaterial program
// (sprite vert/frag: camera-facing quad from modelViewMatrix[3], per-object
// centre, rotation, optional size attenuation, map, alpha test, fog) for the
// WGSL world renderer. THREE.Sprite shares one interleaved quad (position,
// uv) across all sprites; the renderer draws it like a mesh that never casts
// a shadow (WebGLShadowMap skips sprites too).
import { worldMaterialPort } from '../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from './three-chunks-wgsl.js';

function spriteShader(textured, sizeAttenuation, alphaTest) {
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct SpriteUniforms {
  mapTransform: mat3x3f,
  diffuse: vec3f,
  opacity: f32,
  center: vec2f,
  rotation: f32,
  fog: f32,
  transparent: f32,
  alphaTest: f32,
}
@group(2) @binding(0) var<uniform> U: SpriteUniforms;
${textured ? `@group(2) @binding(1) var map: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;` : ''}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
  @location(1) vFogDepth: f32,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) uv: vec2f) -> VOut {
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  var mvPosition = object.modelViewMatrix[3];
  var scale = vec2f(length(object.modelMatrix[0].xyz), length(object.modelMatrix[1].xyz));
  ${sizeAttenuation ? '' : `if (isPerspectiveMatrix(frame.projectionMatrix)) {
    scale *= -mvPosition.z;
  }`}
  let alignedPosition = (position.xy - (U.center - vec2f(0.5))) * scale;
  var rotatedPosition: vec2f;
  rotatedPosition.x = cos(U.rotation) * alignedPosition.x - sin(U.rotation) * alignedPosition.y;
  rotatedPosition.y = sin(U.rotation) * alignedPosition.x + cos(U.rotation) * alignedPosition.y;
  mvPosition = vec4f(mvPosition.xy + rotatedPosition, mvPosition.zw);
  out.position = frame.projectionMatrix * mvPosition;
  out.vFogDepth = -mvPosition.z;
  return out;
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  ${textured ? `let sampledDiffuseColor = textureSample(map, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;` : ''}
  ${alphaTest ? `if (diffuseColor.a < U.alphaTest) {
    discard;
  }` : ''}
  let outgoingLight = diffuseColor.rgb;
  // opaque_fragment: without TRANSPARENT the alpha is forced to one.
  if (U.transparent < 0.5) {
    diffuseColor.a = 1.0;
  }
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
`;
}

const shaders = new Map();
function spriteVariant(textured, sizeAttenuation, alphaTest) {
  const key = `${Number(textured)}${Number(sizeAttenuation)}${Number(alphaTest)}`;
  if (!shaders.has(key)) shaders.set(key, spriteShader(textured, sizeAttenuation, alphaTest));
  return shaders.get(key);
}

const IDENTITY = new THREE.Matrix3();
const CENTER = new THREE.Vector2(0.5, 0.5);
const BLEND = {
  [THREE.NormalBlending]: 'alpha',
  // three's AdditiveBlending: blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
  [THREE.AdditiveBlending]: { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } },
};

/**
 * Draw a SpriteMaterial (on THREE.Sprite) through the WGSL world renderer:
 * colour, opacity, rotation, the sprite's centre, size attenuation, map,
 * alpha test and fog, with normal or additive blending. alphaMap and
 * premultiplied alpha are left to three.
 */
export const portSpriteMaterial = worldMaterialPort(function (material) {
  if (!material.isSpriteMaterial) throw new TypeError('portSpriteMaterial expects a SpriteMaterial');
  if (material.alphaMap || material.alphaHash || material.premultipliedAlpha
    || ![THREE.NoBlending, THREE.NormalBlending, THREE.AdditiveBlending].includes(material.blending)) return material;
  // WebGLRenderer sets `center` from the drawn sprite, not from the material.
  let center = CENTER;
  const onBeforeRender = material.onBeforeRender;
  material.onBeforeRender = function (renderer, scene, camera, geometry, object, group) {
    center = object.center ?? CENTER;
    return onBeforeRender.call(this, renderer, scene, camera, geometry, object, group);
  };
  const textured = () => Boolean(material.map);
  material.userData.wgslWorld = {
    get code() { return spriteVariant(textured(), material.sizeAttenuation, material.alphaTest > 0); },
    get version() { return Number(textured()) + 2 * Number(material.sizeAttenuation) + 4 * Number(material.alphaTest > 0); },
    castShadow: false,
    layout: [['mapTransform', 'mat3x3f'], ['diffuse', 'vec3f'], ['opacity', 'f32'], ['center', 'vec2f'],
      ['rotation', 'f32'], ['fog', 'f32'], ['transparent', 'f32'], ['alphaTest', 'f32']],
    uniforms: {
      map: { get value() { return material.map; } },
      mapTransform: { get value() {
        const map = material.map;
        if (!map) return IDENTITY;
        if (map.matrixAutoUpdate) map.updateMatrix();
        return map.matrix;
      } },
      diffuse: { get value() { return material.color; } },
      opacity: { get value() { return material.opacity; } },
      center: { get value() { return center; } },
      rotation: { get value() { return material.rotation; } },
      fog: { get value() { return material.fog ? 1 : 0; } },
      transparent: { get value() { return material.transparent ? 1 : 0; } },
      alphaTest: { get value() { return material.alphaTest; } },
    },
    get textures() { return textured() ? [{ binding: 1, uniform: 'map', sampler: { binding: 2 } }] : []; },
    attributes: [['position', 'vec3f'], ['uv', 'vec2f']],
    get phase() { return material.transparent ? 'transparent' : 'opaque'; },
    get state() {
      return {
        // Sprites face the camera; three keeps the material's side, but the
        // quad is always front-facing.
        cullMode: 'none',
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        blend: material.blending === THREE.NormalBlending
          ? (material.transparent ? 'alpha' : 'none') : (BLEND[material.blending] ?? 'none'),
      };
    },
  };
  return material;
});
