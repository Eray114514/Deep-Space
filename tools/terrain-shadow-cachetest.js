import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WorldShadow } from '../src/webgpu/world/world-shadow.js';

// Exercise the same caster collector and invalidation as an outer cascade,
// without allocating the device depth array or a second game instance.
const shadow = Object.assign(Object.create(WorldShadow.prototype), {
  terrainOnly: true, casters: [], terrainVersions: [], ground: [], stats: {}, frustum: new THREE.Frustum(),
});
const parent = new THREE.Group();
const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial());
mesh.castShadow = true;
mesh.frustumCulled = false;
mesh.material.userData.wgslWorld = { terrainCaster: true };
const blend = new THREE.BufferAttribute(new Float32Array(4), 1);
mesh.geometry.setAttribute('aLodMorph', blend);
parent.add(mesh);
shadow.gather([mesh]);
assert.equal(shadow.casters.length, 1);
assert.ok(!shadow.terrainChanged());
blend.needsUpdate = true;
assert.ok(shadow.terrainChanged());
shadow.gather([mesh]);
assert.ok(!shadow.terrainChanged());
mesh.visible = false;
assert.ok(shadow.terrainChanged());
mesh.visible = true;
parent.remove(mesh);
assert.ok(shadow.terrainChanged());
shadow.gather([]);
assert.ok(!shadow.terrainChanged());
assert.equal(shadow.terrainVersions.length, 0);

// A layer that has all else in it waits its turn, unless the ground under it has
// moved by more than its texels hide.
Object.assign(shadow, { terrainOnly: false, sampleMatrix: new THREE.Matrix4(), texel: 0.5, split: 500, treeReach: 0 });
Object.assign(mesh.userData, { lodMorph: 1, lodPeak: 2 });
parent.add(mesh);
shadow.gather([mesh]);
assert.ok(!shadow.groundMoved());
mesh.userData.lodMorph = 0.95;
assert.ok(!shadow.groundMoved());
mesh.userData.lodMorph = 0.85;
assert.ok(shadow.groundMoved());
shadow.gather([mesh]);
assert.ok(!shadow.groundMoved());
mesh.visible = false;
assert.ok(shadow.groundMoved());
mesh.visible = true;
mesh.userData.lodPeak = undefined;
shadow.gather([mesh]);
mesh.userData.lodMorph = 0;
assert.ok(!shadow.groundMoved());
console.log('PASS terrain shadow refresh on morph, replacement, eviction and cache reuse.');
