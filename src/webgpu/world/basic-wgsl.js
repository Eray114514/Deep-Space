// Line-for-line WGSL translation of three r185's MeshBasicMaterial program
// (meshbasic vert/frag: colour, vertex/instance colours, opacity, fog and an
// optional map) for the WGSL world renderer. Unlit, so the only thing three's
// node version could disagree on is fog and blending, but a world mesh drawn
// by three also sorts and depth-tests apart from the WGSL world; keeping the
// prop emissives with the rest of the prop in one renderer avoids that.
import { worldMaterialPort } from '../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from './three-chunks-wgsl.js';

function basicShader(vertexColors, textured = false) {
  const first = 2 + Number(vertexColors) + Number(textured);
  const colorInput = vertexColors ? ', @location(2) tint: vec3f' : '';
  const uvInput = textured ? `, @location(${2 + Number(vertexColors)}) uv: vec2f` : '';
  const uvArg = textured ? 'uv' : 'vec2f(0.0)';
  const tint = vertexColors ? 'tint' : 'vec3f(1.0)';
  const matrixInputs = [0, 1, 2, 3].map(i => `@location(${first + i}) c${i}: vec4f`).join(', ');
  const vertexBody = /* wgsl */`var out: VOut;
  out.vColor = vertexTint;
  out.vMapUv = (U.mapTransform * vec3f(vertexUv, 1.0)).xy;
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vFogDepth = -mvPosition.z;
  return out;`;
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct BasicUniforms {
  mapTransform: mat3x3f,
  diffuse: vec3f,
  opacity: f32,
  fog: f32,
  transparent: f32,
}
@group(2) @binding(0) var<uniform> U: BasicUniforms;
${textured ? `@group(2) @binding(1) var map: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;` : ''}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vFogDepth: f32,
  @location(1) vColor: vec3f,
  @location(2) vMapUv: vec2f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f${colorInput}${uvInput}) -> VOut {
  let vertexTint = ${tint};
  let vertexUv = ${uvArg};
  var objectNormal = normal;
  var transformed = position;
  /* world_deform_vertex */
  ${vertexBody}
}

fn instanceVertex(position: vec3f, m: mat4x4f, color: vec3f, vertexUv: vec2f) -> VOut {
  let transformed = (m * vec4f(position, 1.0)).xyz;
  let vertexTint = color;
  ${vertexBody}
}

@vertex fn vsInstanced(@location(0) p: vec3f, @location(1) n: vec3f${colorInput}${uvInput},
    ${matrixInputs}) -> VOut {
  return instanceVertex(p, mat4x4f(c0, c1, c2, c3), ${tint}, ${uvArg});
}

@vertex fn vsInstancedColor(@location(0) p: vec3f, @location(1) n: vec3f${colorInput}${uvInput},
    ${matrixInputs}, @location(${first + 4}) color: vec3f) -> VOut {
  return instanceVertex(p, mat4x4f(c0, c1, c2, c3), color * ${tint}, ${uvArg});
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  ${textured ? `let sampledDiffuseColor = textureSample(map, mapSampler, in.vMapUv);
  diffuseColor *= sampledDiffuseColor;` : ''}
  diffuseColor = vec4f(diffuseColor.rgb * in.vColor, diffuseColor.a);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  reflectedLight.indirectDiffuse += vec3f(1.0);
  reflectedLight.indirectDiffuse *= diffuseColor.rgb;
  let outgoingLight = reflectedLight.indirectDiffuse;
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

const shaders = [basicShader(false), basicShader(true), basicShader(false, true), basicShader(true, true)];
const IDENTITY = new THREE.Matrix3();
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
const BLEND = {
  [THREE.NormalBlending]: 'alpha',
  // three's AdditiveBlending: blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
  [THREE.AdditiveBlending]: { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } },
};

/**
 * Draw an untextured MeshBasicMaterial through the WGSL world renderer.
 * Normal or additive blending and the colour map; alphaMap, envMap and the
 * other maps are not translated.
 */
export const portBasicMaterial = worldMaterialPort(function (material) {
  if (!material.isMeshBasicMaterial) throw new TypeError('portBasicMaterial expects a MeshBasicMaterial');
  // Leave textured or patched basics to three (or to their own ports).
  if (material.alphaMap || material.envMap || material.lightMap || material.aoMap
    || material.specularMap || material.alphaTest > 0 || material.wireframe || material.premultipliedAlpha
    || ![THREE.NoBlending, THREE.NormalBlending, THREE.AdditiveBlending].includes(material.blending)
    || material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return material;
  const textured = () => Boolean(material.map);
  const variant = () => Number(material.vertexColors) + 2 * Number(textured());
  material.userData.wgslWorld = {
    get code() { return shaders[variant()]; },
    get version() { return variant(); },
    deformation: true,
    instanceVertex: 'vsInstanced',
    instanceColorVertex: 'vsInstancedColor',
    layout: [['mapTransform', 'mat3x3f'], ['diffuse', 'vec3f'], ['opacity', 'f32'], ['fog', 'f32'], ['transparent', 'f32']],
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
      fog: { get value() { return material.fog ? 1 : 0; } },
      transparent: { get value() { return material.transparent ? 1 : 0; } },
    },
    get textures() { return textured() ? [{ binding: 1, uniform: 'map', sampler: { binding: 2 } }] : []; },
    get attributes() {
      return [['position', 'vec3f'], ['normal', 'vec3f'], ...(material.vertexColors ? [['color', 'vec3f']] : []),
        ...(textured() ? [['uv', 'vec2f']] : [])];
    },
    get phase() { return material.transparent ? 'transparent' : 'opaque'; },
    get state() {
      return {
        cullMode: CULL[material.side] ?? 'back',
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        // WebGLState: NormalBlending without transparent means no blending.
        blend: material.blending === THREE.NormalBlending
          ? (material.transparent ? 'alpha' : 'none') : (BLEND[material.blending] ?? 'none'),
        depthBias: material.polygonOffset ? -material.polygonOffsetUnits : 0,
        depthBiasSlopeScale: material.polygonOffset ? -material.polygonOffsetFactor : 0,
      };
    },
  };
  return material;
});
