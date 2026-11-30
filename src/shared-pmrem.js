import * as THREE from 'three';

const sharedGenerators = new WeakMap();

export function getSharedPmremGenerator(renderer) {
  if (!renderer) return null;
  let pmrem = sharedGenerators.get(renderer);
  if (!pmrem) {
    // The WebGPU renderer carries its node-based generator (renderer-runtime.js);
    // its shader compile is asynchronous.
    const Generator = renderer.PMREMGeneratorClass || THREE.PMREMGenerator;
    pmrem = new Generator(renderer);
    const compiling = pmrem.compileEquirectangularShader();
    if (compiling && typeof compiling.catch === 'function') compiling.catch(() => {});
    sharedGenerators.set(renderer, pmrem);
    const canvas = renderer.domElement;
    if (canvas && typeof canvas.addEventListener === 'function') {
      canvas.addEventListener('webglcontextlost', () => {
        sharedGenerators.delete(renderer);
      }, { once: true });
    }
  }
  return pmrem;
}

export function isSharedPmremGenerator(renderer, generator) {
  return Boolean(renderer && generator && sharedGenerators.get(renderer) === generator);
}
