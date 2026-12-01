// Native WebGPU offscreen procedural texture baker for src/surface/materials.js.
// Replaces the GLSL RawShaderMaterial MRT + copy + normal-from-height passes
// using WgslPass, writing directly into Three.js RenderTargets (rgba8unorm-srgb
// for albedo, rgba8unorm for ORM and normal) and generating full mip chains via
// Three's WebGPU textureUtils.generateMipmaps.
import * as THREE from 'three/webgpu';
import { WgslPass } from '../post/wgsl-pass.js';
import {
  BAKE_UNIFORM_LAYOUT,
  COPY_UNIFORM_LAYOUT,
  NORMAL_UNIFORM_LAYOUT,
  COPY_WGSL,
  NORMAL_FROM_HEIGHT_WGSL,
  buildSurfaceBakeWGSL,
} from './surface-bake-wgsl.js';

export function createSurfaceBake(renderer) {
  if (!renderer?.backend?.isWebGPUBackend) return null;

  const bakePasses = new Map();
  let copyPass = null;
  let normalPass = null;

  function getBakePass(fnName) {
    let pass = bakePasses.get(fnName);
    if (!pass) {
      pass = new WgslPass(renderer, {
        label: `surface-bake:${fnName}`,
        code: buildSurfaceBakeWGSL(fnName),
        layout: BAKE_UNIFORM_LAYOUT,
        uniforms: {
          uP: { value: new THREE.Vector4() },
          uSeed: { value: 0 },
          uTexel: { value: 0 },
        },
        loadOp: 'clear',
        clearValue: [0, 0, 0, 0],
      });
      bakePasses.set(fnName, pass);
    }
    return pass;
  }

  function getCopyPass() {
    if (!copyPass) {
      copyPass = new WgslPass(renderer, {
        label: 'surface-bake:copy',
        code: COPY_WGSL,
        layout: COPY_UNIFORM_LAYOUT,
        uniforms: {
          tA: { value: null },
          uSq: { value: 0 },
        },
        textures: {
          1: { uniform: 'tA', kind: '2d', sampler: true },
        },
        loadOp: 'clear',
        clearValue: [0, 0, 0, 0],
      });
    }
    return copyPass;
  }

  function getNormalPass() {
    if (!normalPass) {
      normalPass = new WgslPass(renderer, {
        label: 'surface-bake:normal',
        code: NORMAL_FROM_HEIGHT_WGSL,
        layout: NORMAL_UNIFORM_LAYOUT,
        uniforms: {
          tH: { value: null },
          uK: { value: new THREE.Vector2() },
          uTexel: { value: 0 },
        },
        textures: {
          1: { uniform: 'tH', kind: '2d', sampler: true },
        },
        loadOp: 'clear',
        clearValue: [0, 0, 0, 0],
      });
    }
    return normalPass;
  }

  async function prepare(fnNames) {
    const passes = [getCopyPass(), getNormalPass()];
    const seen = new Set();
    for (const fnName of fnNames) {
      if (seen.has(fnName)) continue;
      seen.add(fnName);
      passes.push(getBakePass(fnName));
    }
    await Promise.all(passes.map((p) => p.checkCompilation()));
  }

  function bake(mrtTarget, albedoTarget, ormTarget, normalTarget, setDef, size, tile) {
    const bp = getBakePass(setDef.fn);
    const p = setDef.p || [];
    bp.uniforms.uP.value.set(p[0] || 0, p[1] || 0, p[2] || 0, p[3] || 0);
    bp.uniforms.uSeed.value = setDef.seed || 0;
    bp.uniforms.uTexel.value = 1 / size;
    bp.render(mrtTarget);

    const cp = getCopyPass();
    cp.uniforms.tA.value = mrtTarget.textures[0];
    cp.uniforms.uSq.value = 1;
    cp.render(albedoTarget);

    cp.uniforms.tA.value = mrtTarget.textures[1];
    cp.uniforms.uSq.value = 0;
    cp.render(ormTarget);

    const np = getNormalPass();
    np.uniforms.tH.value = mrtTarget.textures[2];
    np.uniforms.uTexel.value = 1 / size;
    np.uniforms.uK.value.set(setDef.bump * 1e-3 * size / tile[0], setDef.bump * 1e-3 * size / tile[1]);
    np.render(normalTarget);
  }

  function dispose() {
    for (const pass of bakePasses.values()) pass.dispose();
    bakePasses.clear();
    if (copyPass) {
      copyPass.dispose();
      copyPass = null;
    }
    if (normalPass) {
      normalPass.dispose();
      normalPass = null;
    }
  }

  return { bake, prepare, dispose };
}
