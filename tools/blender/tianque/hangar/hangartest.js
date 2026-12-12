// Run from the repository root with node tools/blender/tianque/hangar/hangartest.js
// before assembling the opening sequence. No scene, HUD, or device needed.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, Vector3, Triangle, Raycaster } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const v = (...a) => new Vector3(...a);
const box = (low, high) => new Box3(v(...low), v(...high));
const zones = [
  ['stores walkway', box([-6.5,-21.96,-217], [6.5,-19.35,-188])],
  ['freight throat', box([-4.5,-21.96,-188], [4.5,-15.08,-178])],
  ['apron walkway', box([-37,-21.96,-178], [37,-19.48,-12])],
  ['ship and ascent', box([-28,-21.96,-146], [28,14,-1])],
];
for (const s of [-1,1]) {
  for (let i=0; i<4; i++) {
    const x = s*9.68, z = -192-i*6.28;
    zones.push(['cargo '+s+' / '+i, box([x-2.825,-21.96,z-2.725],[x+2.825,-18.65,z+2.725])]);
  }
}
const big = box([-67,-26,-185],[67,36,-1]);
const small = box([-128,-47,-332],[128,42,-184]);
const triangle = new Triangle();
const meshes = [];
const glb = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
for (const name of ['hangar','hangar-store']) {
  const raw = await readFile(new URL('../../../../assets/station/'+name+'.glb', import.meta.url));
  const {scene} = await glb.parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
  assert.deepEqual(scene.children.map(o=>o.material.name), ['Hangar','Deck','Emit']);
  scene.updateMatrixWorld(true);
  let faces = 0;
  for (const mesh of scene.children) {
    const g = mesh.geometry;
    meshes.push(mesh);
    assert.ok(mesh.matrixWorld.equals(scene.matrixWorld), 'unexpected local transform');
    const {color,position,normal} = g.attributes;
    assert.ok(color.normalized && color.itemSize===4 && position.count===color.count);
    assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
    g.computeBoundingBox();
    assert.ok((name==='hangar' ? big : small).containsBox(g.boundingBox));
    const ix = g.index.array;
    for (let i=0; i<ix.length; i+=3) {
      triangle.setFromAttributeAndIndices(position,ix[i],ix[i+1],ix[i+2]);
      assert.ok(triangle.getArea()>0,'degenerate triangle in '+name);
      for (const [label,volume] of zones) {
        if (volume.intersectsTriangle(triangle)) {
          assert.fail(label+' blocked in '+name+' by '+mesh.name+' near '+triangle.getMidpoint(v()).toArray());
        }
      }
      faces++;
    }
  }
  console.log(name, faces, 'triangles');
}
const ray = new Raycaster();
const decks = meshes.filter(m => m.material.name==='Deck');
// The live dispatch textures replace the two faceplates 23 mm in front of
// their baked glass. The full view must stay clear of knobs and trim.
for (const x of [-9.17,-14.83]) {
  for (const dx of [-.693,-.31,0,.32,.693]) {
    for (const dy of [-.385,0,.385]) {
      ray.set(v(x+dx,-20.01+dy,-187.15),v(0,0,1));
      const [glass] = ray.intersectObjects(meshes,false);
      assert.equal(glass?.object.material.name, 'Emit',
        `dispatch face at (${x+dx}, ${-20.01+dy}) occluded or missing at ${glass?.point.z}`);
      assert.ok(glass.point.z>=-186.785 && glass.point.z<=-186.773, 'dispatch glass depth');
    }
  }
}
for (const x of [-3.6,0,3.6]) {
  for (const z of [-216.8,-205,-195.4,-189,-185,-184.11,-184.01,-183.99,
    -183.88,-182.8,-178.1,-142,-126.3,-118,-94,-62,-30,-7.3,-1.03]) {
    ray.set(v(x,-18,z),v(0,-1,0));
    const [foot] = ray.intersectObjects(decks,false);
    assert.ok(foot && foot.distance>=3.975 && foot.distance<4.002,'floor gap near '+x+','+z);
  }
  ray.set(v(x,-20.3,-205),v(0,0,1));
  assert.equal(ray.intersectObjects(meshes,false).length,0,'line of sight to A01');
}
console.log('PASS hangar, warehouse, dispatch displays, pallet bays, level path and unobstructed ascent.');
