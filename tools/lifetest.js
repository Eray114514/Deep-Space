import assert from 'node:assert/strict';
import { Vector3, Group, PerspectiveCamera, Quaternion } from 'three';
import { birdModel, birds } from '../src/life/bird-model.js';
import { roostPose, stepAt } from '../src/life/roost.js';
import { insectModel } from '../src/life/insect-model.js';
import { insectMotion } from '../src/life/insects.js';
import { PlanetLife, lifeOptions } from '../src/life/index.js';

const close = (x,y) => assert.ok(Math.abs(x-y)<1e-7, x+' != '+y);
for (let s=0; s<2; s++) {
  for (let i=0; i<=700; i++) {
    const n = i/100;
    const foot = stepAt(n,s);
    const pose = roostPose(4+n*0.38,34);
    close(pose.along+(s ? pose.rz : pose.lz),foot.z*0.103);
    close(pose.high+(s ? pose.ry : pose.ly),0.202+foot.lift);
    if (foot.lift<1e-10 && i%100!==0) close(foot.z,stepAt(n-0.01,s).z);
    assert.ok(foot.lift<1e-10 || stepAt(n,1-s).lift<1e-10);
  }
  close(stepAt(7,s).z,6);
}
for (const seam of [-0.01,0,4,6.66,34,34.4,39.1]) {
  const a=roostPose(seam-1e-6,34), b=roostPose(seam+1e-6,34);
  for (const key of ['along','high','legs','wing','alpha','yaw','pitch','lz','rz']) assert.ok(Math.abs(a[key]-b[key])<0.001,key);
}
for (const spec of birds) {
  let triangles = 0;
  for (const detail of [0,1,2]) {
    const shape = birdModel(spec, detail);
    assert.ok(shape.index.count/3>triangles);
    triangles = shape.index.count/3;
    for (const stream of Object.values(shape.attributes)) {
      assert.equal(stream.count, shape.attributes.position.count);
      assert.ok(stream.array.every(Number.isFinite));
    }
    assert.ok(shape.index.array.every(i=>i<shape.attributes.position.count));
    shape.dispose();
  }
}
for (const dragon of [false,true]) {
  const mesh = insectModel(dragon);
  assert.ok(mesh.index.array.every(i=>i<mesh.attributes.position.count));
  assert.equal(mesh.attributes.detail.count,mesh.attributes.position.count);
  for (const stream of Object.values(mesh.attributes)) assert.ok(stream.array.every(Number.isFinite));
  assert.equal(insectMotion(dragon,2,1.3,1),insectMotion(dragon,2,1.3,1));
  assert.notEqual(insectMotion(dragon,2,1.3,1),insectMotion(dragon,2,1.3,0));
}
const p = {
  seed: 'tidal-test', R: 2.5e6, seaLevel: 0, atmoDensity: 1, type:'lush', liquid:'water', hasLiquid:true,
  frameOrientation:new Quaternion(), sunDirLocal:new Vector3(0,1,0),
  worldPositionToLocal:(x,out)=>out.copy(x),worldOffsetToLocal:(x,out)=>out.copy(x),
  height:()=>4, landT:()=>0, landMoisture:()=>0.5, woodlandCover:()=>0,
};
const scene = new Group(), camera = new PerspectiveCamera(), ship = new Group();
ship.visible = false;
const life = new PlanetLife(scene,'birds'), eye = new Vector3(0,p.R+6,0);
const sample = (seconds, storm=0) => {
  life.update(p,2,{storm},seconds/60,eye,camera,ship,0,true,true);
  return life.root.visible ? life.root.children.filter(x=>x.visible).map(obj=>{
    const g = obj.geometry;
    return Object.values(g.attributes).filter(a=>a.isInstancedBufferAttribute).map(a=>a.array.slice(0,g.instanceCount*a.itemSize));
  }) : [];
};
const reference = sample(10);
assert.ok(reference.length>0);
assert.deepEqual(reference,sample(10));
assert.notDeepEqual(reference,sample(10.05));
for (let j=0;j<=240;j++) sample(j/24);
assert.deepEqual(reference,sample(10));
assert.deepEqual(sample(10,1),[]);
p.sunDirLocal.negate();
assert.deepEqual(sample(10),[]);
p.sunDirLocal.negate();
p.atmoDensity = 0;
assert.deepEqual(sample(10),[]);
assert.equal(lifeOptions('0').has('birds'),false);
assert.ok(lifeOptions(null).has('birds'));
console.log('life: mesh streams, planted feet, motion seams, fixed steps, visibility and freeze passed');
