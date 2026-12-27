// The terrain index may discard whole runs but never change the ordered
// caster list, including layers shared with the ship and grouped props.
import assert from 'node:assert/strict';
import * as THREE from 'three/webgpu';
import { ShadowTiles, WorldShadow } from '../src/webgpu/world/world-shadow.js';

globalThis.GPUTextureUsage ??= { TEXTURE_BINDING: 1, RENDER_ATTACHMENT: 2 };
const slice = new WorldShadow({
  createTexture: () => ({ createView() {} }),
  createSampler() {},
});
const root = new THREE.Group(), hull = new THREE.Group();
root.add(hull);
const material = new THREE.ShaderMaterial();
material.userData.wgslWorld = { terrainCaster: true, cascadeInvariant: true };
const terrain = new THREE.MeshStandardMaterial();
terrain.userData.wgslWorld = material.userData.wgslWorld;
const geometry = new THREE.BoxGeometry(1, 2, 1);
geometry.computeBoundingSphere();
geometry.isStreamedGrid = true;
const candidates = [];
for (let i = 0; i < 512; i++) {
  const mesh = new THREE.Mesh(geometry, i % 79 ? (i % 5 ? terrain : material) : Array(6).fill(material));
  mesh.position.set(i % 64 - 32, Math.floor(i / 64), -12);
  mesh.scale.set(1 + i % 3, 1, 1);
  mesh.castShadow = true;
  if (i % 53 === 0) mesh.frustumCulled = false;
  if (i % 43 === 0) mesh.userData.cascadeCasterMin = 10;
  if (i % 71 === 0) mesh.onBeforeShadow = () => {};
  if (i % 83 === 0) mesh.boundingSphere = geometry.boundingSphere.clone();
  mesh.userData.lodPeak = 1;
  mesh.userData.lodMorph = i / 512;
  (i % 97 ? root : hull).add(mesh);
  candidates.push(mesh);
}
const tiles = new ShadowTiles();
const read = index => {
  const casters = slice.gather(candidates, index);
  return {
    ids: casters.map(c => [c.mesh?.id ?? c.id, c.group?.materialIndex]),
    culled: slice.stats.culled,
    ground: slice.ground.map(v => v.id ?? v),
    versions: slice.terrainOnly ? slice.terrainVersions.slice() : [],
  };
};
for (let frame = 0; frame < 19; frame++) {
  root.rotation.y = frame * 0.024;
  root.position.x = frame - 6;
  root.updateMatrixWorld();
  candidates.pop();
  tiles.prepare(candidates, hull);
  assert.ok(tiles.count > 16);
  for (const width of [1, 3, 8, 24, 80]) {
    Object.assign(slice.camera, { left: -width, right: width, top: width, bottom: -width, near: 0.1, far: 100 });
    slice.camera.updateProjectionMatrix();
    slice.updateMatrices();
    slice.only = width === 1 ? hull : null;
    slice.skip = width === 1 ? null : hull;
    slice.sampleMatrix = !slice.only;
    slice.split = width;
    slice.outer = width > 3;
    slice.texel = width / 4;
    slice.treeReach = 0;
    slice.terrainOnly = width === 80;
    assert.deepEqual(read(tiles), read(null));
  }
}
console.log('Shadow tile selection, order, cull counts and morph tracking match.');
