// Line-for-line WGSL translation of three r185's MeshBasicMaterial program
// (meshbasic vert/frag without maps: colour, vertex/instance colours,
// opacity, fog) for the WGSL world renderer. Unlit, so the only thing three's
// node version could disagree on is fog and blending, but a world mesh drawn
// by three also sorts and depth-tests apart from the WGSL world; keeping the
// prop emissives with the rest of the prop in one renderer avoids that.
import { worldMaterialPort } from '../registry.js';
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from './three-chunks-wgsl.js';

function basicShader(vertexColors) {
  const first = vertexColors ? 3 : 2;
  const colorInput = vertexColors ? ', @location(2) tint: vec3f' : '';
  const tint = vertexColors ? 'tint' : 'vec3f(1.0)';
  const matrixInputs = [0, 1, 2, 3].map(i => `@location(${first + i}) c${i}: vec4f`).join(', ');
  const vertexBody = /* wgsl */`var out: VOut;
  out.vColor = vertexTint;
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
  out.vFogDepth = -mvPosition.z;
  return out;`;
  return THREE_LIGHTING_WGSL + /* wgsl */`
struct BasicUniforms {
  diffuse: vec3f,
  opacity: f32,
  fog: f32,
  transparent: f32,
}
@group(2) @binding(0) var<uniform> U: BasicUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vFogDepth: f32,
  @location(1) vColor: vec3f,
}

@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f${colorInput}) -> VOut {
  let vertexTint = ${tint};
  var objectNormal = normal;
  var transformed = position;
  /* world_deform_vertex */
  ${vertexBody}
}

fn instanceVertex(position: vec3f, m: mat4x4f, color: vec3f) -> VOut {
  let transformed = (m * vec4f(position, 1.0)).xyz;
  let vertexTint = color;
  ${vertexBody}
}

@vertex fn vsInstanced(@location(0) p: vec3f, @location(1) n: vec3f${colorInput},
    ${matrixInputs}) -> VOut {
  return instanceVertex(p, mat4x4f(c0, c1, c2, c3), ${tint});
}

@vertex fn vsInstancedColor(@location(0) p: vec3f, @location(1) n: vec3f${colorInput},
    ${matrixInputs}, @location(${first + 4}) color: vec3f) -> VOut {
  return instanceVertex(p, mat4x4f(c0, c1, c2, c3), color * ${tint});
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var diffuseColor = vec4f(U.diffuse * in.vColor, U.opacity);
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

const shaders = [basicShader(false), basicShader(true)];
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };
const BLEND = {
  [THREE.NormalBlending]: 'alpha',
  // three's AdditiveBlending: blendFuncSeparate(SRC_ALPHA, ONE, ONE, ONE).
  [THREE.AdditiveBlending]: { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } },
};

/**
 * Draw an untextured MeshBasicMaterial through the WGSL world renderer.
 * Normal or additive blending; maps, alphaMap and envMap are not translated.
 */
export const portBasicMaterial = worldMaterialPort(function (material) {
  if (!material.isMeshBasicMaterial) throw new TypeError('portBasicMaterial expects a MeshBasicMaterial');
  // Leave textured or patched basics to three (or to their own ports).
  if (material.map || material.alphaMap || material.envMap || material.lightMap || material.aoMap
    || material.specularMap || material.alphaTest > 0 || material.wireframe || material.premultipliedAlpha
    || ![THREE.NoBlending, THREE.NormalBlending, THREE.AdditiveBlending].includes(material.blending)
    || material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile) return material;
  material.userData.wgslWorld = {
    get code() { return shaders[Number(material.vertexColors)]; },
    get version() { return Number(material.vertexColors); },
    deformation: true,
    instanceVertex: 'vsInstanced',
    instanceColorVertex: 'vsInstancedColor',
    layout: [['diffuse', 'vec3f'], ['opacity', 'f32'], ['fog', 'f32'], ['transparent', 'f32']],
    uniforms: {
      diffuse: { get value() { return material.color; } },
      opacity: { get value() { return material.opacity; } },
      fog: { get value() { return material.fog ? 1 : 0; } },
      transparent: { get value() { return material.transparent ? 1 : 0; } },
    },
    textures: [],
    get attributes() {
      return [['position', 'vec3f'], ['normal', 'vec3f'], ...(material.vertexColors ? [['color', 'vec3f']] : [])];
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
