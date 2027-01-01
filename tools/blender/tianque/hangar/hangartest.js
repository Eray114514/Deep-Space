// The rooms of A01 as they ship: hangar.glb and interior.glb together.
//   node tools/blender/tianque/hangar/hangartest.js   (from the repository root)
// Ways to walk and the ship's ascent stay clear, floors
// have no gap, and the dispatch display stands where the game points at it.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, Vector3, Triangle, Raycaster, DoubleSide } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { A01, DISPATCH } from '../../../../src/station/port.js';

const v = (...a) => new Vector3(...a);
const box = (low, high) => new Box3(v(...low), v(...high));
const zones = [
  ['stores walkway', box([-6.3,-21.96,-217], [6.3,-19.35,-188.1])],
  // between the desk and the rail of the pallet lane
  ['way to the dispatch desk', box([-10.45,-21.96,-188.6], [-5,-19.9,-187.9])],
  // the upper corners of the gate are cut at 45 degrees
  ['freight throat', box([-4.47,-21.96,-188.1], [4.47,-16,-178])],
  ['freight throat, top', box([-3.6,-16,-188.1], [3.6,-15.08,-178])],
  ['apron walkway', box([-57.9,-21.96,-175.9], [57.9,-19.48,-12])],
  ['ship and ascent', box([-28,-21.96,-146], [28,14,-1])],
];
// gear on the deck, which the walker is kept out of
const gear = A01.walk.blocks.map(({min,max}) => box([min[0],-22.1,min[1]],[max[0],-17,max[1]]));
const files = {
  hangar: { within: box([-67,-26,-185],[67,36,-.5]), meshes: ['Glass','Hall','LeafL','LeafR'] },
  // the tunnel the goods come through runs on behind the stores
  interior: { within: box([-22,-24,-256],[22,-9,-178]), meshes: ['Gate','Glass','LiftLow','LiftUp','Stores'] },
};
const SCREEN = 8;                                 // interior/finish.py
// The leaves are drawn shut. The ship passes them drawn apart, as tianque.js places them.
const OPEN = { LeafL: v(-50.5,0,-.43), LeafR: v(50.5,0,-.43) };
const triangle = new Triangle();
const meshes = [];
const glb = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const finishOf = (mesh, corner) => Math.round(mesh.geometry.attributes.color.getW(corner)*255) >> 4;
for (const [name, { within, meshes: names }] of Object.entries(files)) {
  const raw = await readFile(new URL('../../../../assets/station/'+name+'.glb', import.meta.url));
  const {scene} = await glb.parseAsync(raw.buffer.slice(raw.byteOffset,raw.byteOffset+raw.byteLength),'');
  scene.updateMatrixWorld(true);
  assert.deepEqual(scene.children.map(o => o.name).sort(), names);
  let faces = 0;
  for (const mesh of scene.children) {
    mesh.material.side = DoubleSide;
    mesh.userData.file = name;
    meshes.push(mesh);
    const g = mesh.geometry;
    const {color,position,normal} = g.attributes;
    assert.ok(color.normalized && color.itemSize===4 && position.count===color.count);
    assert.equal(g.attributes._light?.count, position.count, 'baked light of '+mesh.name);
    assert.ok(position.array.every(Number.isFinite) && normal.array.every(Number.isFinite));
    g.computeBoundingBox();
    assert.ok(within.containsBox(g.boundingBox), `${mesh.name} reaches ${JSON.stringify(g.boundingBox)}`);
    const ix = g.index.array;
    for (let i=0; i<ix.length; i+=3) {
      triangle.setFromAttributeAndIndices(position,ix[i],ix[i+1],ix[i+2]);
      assert.ok(triangle.getArea()>0,'degenerate triangle in '+name);
      if (OPEN[mesh.name]) for (const corner of [triangle.a,triangle.b,triangle.c]) corner.add(OPEN[mesh.name]);
      for (const [label,volume] of zones) {
        if (volume.intersectsTriangle(triangle) && !(label==='apron walkway' && gear.some(g => g.containsPoint(triangle.a) && g.containsPoint(triangle.b) && g.containsPoint(triangle.c)))) {
          assert.fail(label+' blocked in '+name+' by '+mesh.name+' near '+triangle.getMidpoint(v()).toArray().map(q=>q.toFixed(3)));
        }
      }
      faces++;
    }
  }
  console.log(name, faces, 'triangles');
}

const ray = new Raycaster();
const first = () => ray.intersectObjects(meshes,false)[0];
// The display the waypoint and the file key belong to: a live picture over
// its whole face, nothing before it.
for (const dx of [-.66,-.31,0,.32,.66]) {
  for (const dy of [-.36,0,.36]) {
    ray.set(v(DISPATCH.x+dx,DISPATCH.y+dy,DISPATCH.z-.6),v(0,0,1));
    const hit = first();
    assert.ok(hit && Math.abs(hit.point.z-DISPATCH.z)<.03, `dispatch display at ${dx}, ${dy}: ${hit?.point.z}`);
    assert.equal(finishOf(hit.object,hit.face.a), SCREEN, 'the display shows a picture');
  }
}
// Level footing from the stores through the gate and across the deck.
for (const x of [-3.6,0,3.6]) {
  for (const z of [-216.8,-205,-195.4,-189,-187.4,-186,-185,-184.11,-184.01,-183.99,
    -183.88,-182.8,-180.1,-179.5,-179.4,-179.3,-178.1,-142,-126.3,-118,-94,-62,-30,-7.3,-1.03]) {
    ray.set(v(x,-18,z),v(0,-1,0));
    const foot = first();
    assert.ok(foot && foot.distance>=3.96 && foot.distance<4.012,`floor near ${x}, ${z}: ${foot?.distance}`);
  }
  ray.set(v(x,-20.3,-205),v(0,0,1));
  assert.equal(ray.intersectObjects(meshes.filter(o => !OPEN[o.name]),false).length,0,'line of sight to A01');
}
// Nowhere within reach of the walker's eye may the floor be missing. Each
// triangle below the ceiling line marks the samples it lies under, which
// answers the same question as one ray per sample.
const across = 49, deep = 36, covered = new Uint8Array(across*deep);
const sampleX = i => -16.8+i*.7, sampleZ = j => -217+j*.9;
for (const mesh of meshes) {
  const p = mesh.geometry.attributes.position, ix = mesh.geometry.index.array;
  const a = v(), b = v(), c = v();
  for (let i=0; i<ix.length; i+=3) {
    a.fromBufferAttribute(p,ix[i]).applyMatrix4(mesh.matrixWorld);
    b.fromBufferAttribute(p,ix[i+1]).applyMatrix4(mesh.matrixWorld);
    c.fromBufferAttribute(p,ix[i+2]).applyMatrix4(mesh.matrixWorld);
    if (Math.max(a.y,b.y,c.y)>-12) continue;
    const i0 = Math.max(0,Math.ceil((Math.min(a.x,b.x,c.x)+16.8)/.7)), i1 = Math.min(across-1,Math.floor((Math.max(a.x,b.x,c.x)+16.8)/.7));
    const j0 = Math.max(0,Math.ceil((Math.min(a.z,b.z,c.z)+217)/.9)), j1 = Math.min(deep-1,Math.floor((Math.max(a.z,b.z,c.z)+217)/.9));
    for (let j=j0; j<=j1; j++) for (let k=i0; k<=i1; k++) {
      const x = sampleX(k), z = sampleZ(j);
      const e0 = (b.x-a.x)*(z-a.z)-(b.z-a.z)*(x-a.x), e1 = (c.x-b.x)*(z-b.z)-(c.z-b.z)*(x-b.x), e2 = (a.x-c.x)*(z-c.z)-(a.z-c.z)*(x-c.x);
      if ((e0>=0 && e1>=0 && e2>=0) || (e0<=0 && e1<=0 && e2<=0)) covered[j*across+k] = 1;
    }
  }
}
for (let j=0; j<deep; j++) for (let k=0; k<across; k++) {
  const x = sampleX(k), z = sampleZ(j);
  if (z>-187.4 && Math.abs(x)>4.5 && Math.abs(x)<7.4) continue;      // inside the lock columns
  assert.ok(covered[j*across+k],`hole in the floor at ${x.toFixed(1)}, ${z.toFixed(1)}`);
}
console.log('PASS hangar, stores, dispatch display, level path and unobstructed ascent.');
