// Uniforms of an onBeforeCompile-patched three material, for its WGSL port.
//
// The game's patches create most of their uniforms inside onBeforeCompile
// (`shader.uniforms.uX = { value }`), often from planet state that is only
// final at first render, and the rest of the game later reaches them through
// `material.userData.shader.uniforms`. On WebGPU three never compiles the
// material, so the port runs the same onBeforeCompile on a stand-in shader
// built from three's ShaderLib, at the WGSL renderer's first draw (see
// `onCompile` in wgsl-mesh.js): the patch fills in its uniforms and stores the
// stand-in where the game looks for it, so both sides share the same uniform
// objects and no WebGL source changes.
import { ShaderLib, UniformsUtils } from 'three';

const SHADER_LIB = {
  MeshBasicMaterial: 'basic',
  MeshLambertMaterial: 'lambert',
  MeshPhongMaterial: 'phong',
  MeshStandardMaterial: 'standard',
  MeshPhysicalMaterial: 'physical',
  MeshDepthMaterial: 'depth',
  MeshDistanceMaterial: 'distance',
  MeshNormalMaterial: 'normal',
  MeshMatcapMaterial: 'matcap',
  MeshToonMaterial: 'toon',
  PointsMaterial: 'points',
  LineBasicMaterial: 'basic',
  SpriteMaterial: 'sprite',
};

/**
 * Run material.onBeforeCompile on a stand-in shader and return it: its
 * `uniforms` hold three's built-in uniforms (cloned defaults, which the port
 * must refresh from the material like WebGL's refreshUniforms*) plus every
 * uniform the patch added; vertexShader / fragmentShader hold the patched
 * GLSL text for reference.
 */
export function runOnBeforeCompile(material, renderer = null) {
  const libName = SHADER_LIB[material.type];
  const lib = libName && ShaderLib[libName];
  if (!lib) throw new TypeError(`runOnBeforeCompile: no ShaderLib entry for ${material.type}`);
  const shader = {
    shaderID: libName,
    shaderType: material.type,
    shaderName: material.name || material.type,
    uniforms: UniformsUtils.clone(lib.uniforms),
    vertexShader: lib.vertexShader,
    fragmentShader: lib.fragmentShader,
    defines: { ...(material.defines || {}) },
  };
  material.onBeforeCompile(shader, renderer);
  return shader;
}
