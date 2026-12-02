// Bake an asymmetric latitude gradient on each backend, then reflect it on
// a smooth metal sphere. Flipping the wrong axis swaps its bright poles.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { envMapCubeUVUniforms } from '../../src/webgpu/world/materials/three-extra-chunks-wgsl.js';
import { report, runWorldParity } from './world-parity.js';

// Order matters when the axes are tilted. WebGL rotates the lookup into the
// unflipped PMREM; the GPU-baked target stores Y inverted, so the flip comes
// after the inverse material rotation (PMREMNode flips first, which differs).
const tilted = new THREE.MeshStandardMaterial();
tilted.envMapRotation.set(0.35, -0.75, 0.21);
const inverse = new THREE.Quaternion().setFromEuler(tilted.envMapRotation).invert();
for (const isRenderTargetTexture of [true, false]) {
  const direction = new THREE.Vector3(0.2, 0.7, -0.4);
  const expected = direction.clone().applyQuaternion(inverse);
  if (isRenderTargetTexture) expected.y *= -1;
  const uniforms = envMapCubeUVUniforms(tilted, () => ({ isRenderTargetTexture }));
  assert.ok(direction.applyMatrix3(uniforms.envMapRotation.value).distanceTo(expected) < 1e-12);
}

const result = await runWorldParity({
  name: 'pmrem-mirror', width: 320, height: 240, settle: 0,
  view: `(async () => {
    const T = NMS._THREE;
    const { renderer, scene } = NMS._internals;
    const { getSharedPmremGenerator } = await import('/src/shared-pmrem.js');
    const { webgpuPort } = await import('/src/webgpu/registry.js');
    const w = 512, h = 256, data = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      data.set([y, 32, 255 - y, 255], (y * w + x) * 4);
    }
    const source = new T.DataTexture(data, w, h);
    source.mapping = T.EquirectangularReflectionMapping;
    source.minFilter = source.magFilter = T.LinearFilter;
    source.needsUpdate = true;
    const target = getSharedPmremGenerator(renderer).fromEquirectangular(source);
    if (!target.texture.isRenderTargetTexture) throw new Error('expected GPU-baked PMREM');
    const material = new T.MeshStandardMaterial({ metalness: 1, roughness: 0.05, envMap: target.texture, fog: false });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uRainWet = { value: 0 };
      shader.uniforms.uRainTime = { value: 0 };
    };
    webgpuPort('artificial-site-pbr')?.(material);
    const copy = material.clone();
    copy.onBeforeCompile = material.onBeforeCompile;
    // A tilted rotation, as the ship gives its interior probes every frame.
    copy.envMapRotation.set(0.35, -0.75, 0.21);
    material.envMap = null;
    const mirror = new T.Mesh(new T.SphereGeometry(1, 96, 64), copy);
    mirror.name = 'pmrem-mirror';
    mirror.layers.set(29);
    scene.add(mirror);
  })()`,
  select: `(scene) => {
    const { camera } = NMS._internals;
    camera.position.set(0, 0, 3);
    camera.quaternion.identity();
    camera.fov = 49;
    camera.zoom = 1;
    camera.near = 0.1;
    camera.far = 10;
    camera.layers.set(29);
    camera.updateMatrixWorld(true);
    scene.background = null;
    return [scene.getObjectByName('pmrem-mirror')];
  }`,
});
assert.ok(result.stats[0].range > 0.75 && result.stats[2].range > 0.75, 'both reflected poles must be visible');
report({ ...result, view: 'latitude gradient reflected by a mirror sphere' });
