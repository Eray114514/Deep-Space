// Three planter variants share a generated 2048x1024 alpha/normal/roughness atlas.
import assert from 'node:assert/strict';
import { report, runWorldParity } from './world-parity.js';

const result = await runWorldParity({
  name: 'furniture-leaf-atlas', width: 640, height: 360, settle: 0,
  view: `(async () => {
    const T = NMS._THREE, { scene } = NMS._internals;
    const { createHabitatFurniture } = await import('/src/surface/furniture.js');
    const furniture = createHabitatFurniture({ detail: true });
    const leaves = new T.Group();
    leaves.name = 'parity-planter-leaves';
    scene.add(leaves);
    for (let variant = 0; variant < 3; variant++) {
      const plant = furniture.create('planter', { variant });
      plant.updateMatrixWorld(true);
      plant.traverse((o) => {
        if (!o.isMesh || o.material?.customProgramCacheKey?.() !== 'gh-leaf-atlas') return;
        const leaf = new T.Mesh(o.geometry, o.material);
        leaf.material.fog = false;
        leaf.applyMatrix4(o.matrixWorld);
        leaf.position.x += [-1.4, 0.6, 1.65][variant];
        leaf.layers.set(29);
        leaves.add(leaf);
      });
    }
    const sun = new T.DirectionalLight(0xffeed9, 2.3);
    sun.position.set(-2, 4, -1.5);
    const ambient = new T.HemisphereLight(0xdfeeff, 0xaaa384, 1.8);
    sun.layers.set(29);
    ambient.layers.set(29);
    scene.add(sun, ambient);
  })()`,
  select: `(scene) => {
    const { camera } = NMS._internals;
    camera.position.set(0, 1.7, 4.1);
    camera.lookAt(0, 1.2, 0);
    camera.fov = 43;
    camera.zoom = 1;
    camera.near = 0.05;
    camera.far = 16;
    camera.layers.set(29);
    camera.updateMatrixWorld(true);
    scene.background = null;
    const leaves = scene.getObjectByName('parity-planter-leaves');
    leaves.updateMatrixWorld(true);
    return leaves.children;
  }`,
});
assert.ok(result.meshes >= 3 && result.stats[1].range > 0.1, 'expected all three lit planter variants');
report({ ...result, view: 'three habitat planter variants, generated alpha and normal atlases' });
