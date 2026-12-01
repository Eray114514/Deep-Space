import assert from 'node:assert/strict';
import * as THREE from 'three';
import { registerWebGPUPort, resolveWorldMaterial, webgpuPort } from '../../src/webgpu/registry.js';
import { portStandardMaterial } from '../../src/webgpu/world/standard-wgsl.js';
import { portFurnitureSurface } from '../../src/webgpu/world/materials/furniture-wgsl.js';
import { portSpaceRadiance } from '../../src/webgpu/world/space-radiance-wgsl.js';

import { applyDetailShader } from '../../src/weapons/viewmodel-kit.js';
import { portViewmodelDetail } from '../../src/webgpu/world/materials/viewmodel-wgsl.js';

const source = new THREE.MeshPhysicalMaterial();
source.userData.description = { parts: ['visor'] };
source.userData.weather = { rain: { value: 0.4 } };
source.userData.shader = { material: source };
Object.defineProperty(source, 'live', { value: new THREE.Vector2(2, 4), configurable: true });
registerWebGPUPort('clone-probe', (material, variant) => {
  material.userData.wgslWorld = {
    variant,
    get state() { return material.depthWrite; },
    uniforms: { roughness: { get value() { return material.roughness; } } },
    onCompile: (mat, shader) => mat.onBeforeCompile(shader),
  };
  return material;
}, { userData: ['weather'], properties: ['live'] });
webgpuPort('clone-probe')(source, 7);
source.userData.wgslWorld.compiled = true;
for (const dest of [source.clone(), new THREE.MeshPhysicalMaterial().copy(source), source.clone().clone()]) {
  const descriptor = dest.userData.wgslWorld;
  assert.equal(Object.keys(dest.userData).includes('wgslWorld'), false);
  assert.equal(descriptor.variant, 7);
  assert.equal(descriptor.compiled, undefined);
  assert.equal(dest.userData.shader, undefined);
  assert.notEqual(descriptor, source.userData.wgslWorld);
  dest.roughness = 0.37;
  dest.depthWrite = false;
  assert.equal(descriptor.uniforms.roughness.value, 0.37);
  assert.equal(descriptor.state, false);
  assert.equal(source.userData.wgslWorld.uniforms.roughness.value, 1);
  assert.equal(dest.userData.weather, source.userData.weather);
  assert.equal(dest.live, source.live);
  assert.notEqual(dest.userData.description.parts, source.userData.description.parts);
  assert.equal(dest.onBeforeCompile, THREE.Material.prototype.onBeforeCompile);
  dest.copy(new THREE.MeshPhysicalMaterial());
  assert.equal(dest.userData.wgslWorld, undefined);
}

// A patched source cloned by three loses each own hook. copy() into an
// already patched receiver retains the receiver's hooks and GLSL program.
const patched = source.clone();
patched.onBeforeCompile = function (shader) { shader.visor = this.color; };
patched.customProgramCacheKey = () => 'visor';
patched.onBeforeRender = function () { this.opacity = 0.67; };
webgpuPort('clone-probe')(patched, 8);
const nativeClone = patched.clone();
assert.equal(nativeClone.userData.wgslWorld, undefined);
for (const hook of ['onBeforeCompile', 'onBeforeRender', 'customProgramCacheKey']) {
  assert.equal(nativeClone[hook], THREE.Material.prototype[hook]);
}
nativeClone.onBeforeCompile = patched.onBeforeCompile;
assert.equal(resolveWorldMaterial(nativeClone).variant, 8);
const patchedDest = new THREE.MeshPhysicalMaterial();
patchedDest.onBeforeCompile = shader => { shader.tint = 'receiver'; };
patchedDest.customProgramCacheKey = () => 'receiver';
const compile = patchedDest.onBeforeCompile;
webgpuPort('clone-probe')(patchedDest, 9);
patchedDest.copy(patched);
assert.equal(patchedDest.customProgramCacheKey(), 'receiver');
assert.equal(patchedDest.onBeforeCompile, compile);
assert.equal(patchedDest.userData.wgslWorld.variant, 9);
const shader = {};
patchedDest.userData.wgslWorld.onCompile(patchedDest, shader);
assert.deepEqual(shader, { tint: 'receiver' });

// STRIX 9 and M12 hardware clones a detail material, replaces userData, then
// applies kind -1. Compare both generated GL shaders as well as the WGSL kind.
function hardware() {
  const parent = applyDetailShader(new THREE.MeshStandardMaterial(), 1);
  const piece = parent.clone();
  piece.userData = { base: 2, wear: 3 };
  applyDetailShader(piece, -1);
  const program = { ...THREE.ShaderLib.standard, uniforms: {} };
  piece.onBeforeCompile(program);
  return { piece, program };
}
const reference = hardware();
registerWebGPUPort('viewmodel-detail', portViewmodelDetail);
const actual = hardware();
assert.equal(actual.program.vertexShader, reference.program.vertexShader);
assert.equal(actual.program.fragmentShader, reference.program.fragmentShader);
assert.equal(actual.piece.customProgramCacheKey(), reference.piece.customProgramCacheKey());
assert.equal(actual.program.vertexShader.match(/varying vec3 vVmObjP;/g).length, 1);
assert.equal(actual.piece.userData.wgslWorld.uniforms.uVmDetailKind.value, -1);
assert.equal(actual.program.uniforms.uVmDetailKind.value, -1);

const velvet = new THREE.MeshPhysicalMaterial({ sheen: 0.6 });
Object.defineProperty(velvet, 'ghUniforms', {
  configurable: true, value: { ghP: { value: new THREE.Vector4(1, 2, 3, 4) } },
});
velvet.defines.HAB_DETAIL = '';
portFurnitureSurface(velvet);
const swatch = velvet.clone();
swatch.sheen = 0.8;
swatch.sheenColor.setRGB(1, 0.5, 0.25);
const swatchPort = swatch.userData.wgslWorld;
swatchPort.onCompile(swatch);
assert.equal(swatchPort.uniforms.ghP, velvet.ghUniforms.ghP);
assert.deepEqual(swatchPort.uniforms.sheenColor.value.toArray(), [0.8, 0.4, 0.2]);
assert.ok(swatch.userData.shader);
assert.equal(velvet.userData.shader, undefined);

const shaderMat = new THREE.ShaderMaterial({ uniforms: { uDim: { value: 1 } } });
portSpaceRadiance({ material: shaderMat });
const shaderClone = shaderMat.clone();
shaderClone.uniforms.uDim.value = 0.25;
assert.equal(shaderClone.userData.wgslWorld.uniforms.uDim.value, 0.25);
assert.equal(shaderMat.uniforms.uDim.value, 1);
const standard = portStandardMaterial(new THREE.MeshStandardMaterial()).clone();
assert.equal(standard.userData.wgslWorld.uniforms.diffuse.value, standard.color);
console.log('WGSL registry clone, copy, repeated clone and destination replacement passed');
