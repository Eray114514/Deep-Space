import { gunzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { decodeBird } from '../src/life/feather-loader.js';
import { Patches } from '../src/life/field.js';
import assert from 'node:assert/strict';
import { Vector3, Group, PerspectiveCamera, Quaternion } from 'three';
import { encodePair } from '../src/life/bird-draw.js';
import { birds } from '../src/life/bird-model.js';
import { Roost, lyingDown, roostPose, stepAt } from '../src/life/roost.js';
import { restPoint } from '../src/life/perches.js';
import { insectMotion } from '../src/life/insects.js';
import { parhelion } from '../src/life/optics.js';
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
// During a long stay the second bout of grooming can overlap launch.
assert.ok(roostPose(31.8,34).yaw>1.8);
for (const stay of [34,36.75,52.5]) {
  const poised = roostPose(stay-.1,stay);
  close(poised.yaw,0);
  assert.ok(Math.abs(poised.pitch)<.09);
}
const startled = roostPose(11,39,11);
close(startled.yaw,roostPose(11,39).yaw);
close(roostPose(11.34,39,11).yaw,0);
// Landing pad with crossfall and a small rise between the first and last
// step. Verify the foot offsets submitted to the shader, including stance.
for (const kind of [0,3,4]) {
  const roost = new Roost(), pole = new Vector3(0,1,0), R = 2500000;
  const site = { kind, axis:pole, origin:pole.clone().multiplyScalar(R), dir:new Vector3(0,0,1),
    stay:36, period:62, phase:0, bank:0.16, slope:0.048, top:0 };
  roost.patches.around = ()=>[site];
  const terrain = (x,z)=>0.16*x+0.048*z+0.008*Math.sin(z*12.7);
  let shift = 0;
  const p = { R, fullMaxFreq:4000, height:(v,frequency)=>{
    assert.equal(frequency,4000);
    return terrain(v.x*R,v.z*R);
  } };
  const eye = site.origin.clone().add(new Vector3(0,0,1));
  const models = [];
  let touches = 0;
  models[kind] = { spec:birds[kind], emit:(position,size,...pose)=>{
    close(pose[14],Math.atan(p.lod ? 0.073 : site.slope));
    close(pose[15],Math.atan(p.lod ? 0.12 : site.bank));
    for (const leg of [0,1]) {
      const along = pose[9+leg*2], lift = pose[10+leg*2];
      if (stepAt(phase,leg).lift>1e-8) continue;
      const x = size*(leg ? 0.037 : -0.037);
      const z = position.z+eye.z+size*(along+0.004+(kind===0 ? 0 : kind===3 ? -0.094 : -0.025));
      const y = position.y+size*(lift-0.201);
      const target = terrain(x,z)+shift+(p.lod ? 0.025*z-0.04*x : 0);
      assert.ok(Math.abs(y-target)<1e-6,JSON.stringify({kind,leg,phase,y,target,along,lift}));
      touches++;
    }
  } };
  let phase=0;
  for (let frame=0;frame<169;frame++) {
    // A tile replaces the fallback, then morphs while the same foot is planted.
    if (frame===61) p.lod = { renderedRadiusAt:(dir,sample)=>{
      sample.normal.set(-0.12,1,-0.073).normalize();
      return R+terrain(dir.x*R,dir.z*R)+shift+(0.025*dir.z-0.04*dir.x)*R;
    } };
    shift = Math.min(1,Math.max(0,(frame-88)/9))*0.024;
    phase=frame/24;
    roost.update({p,eye,height:1,t:4+phase*0.38,dt:0.016,focal:0.9,observer:true,sees:()=>true},1,models);
  }
  assert.ok(touches>=169);
}
// Ducks swim on open water and stand, walk or lie on water that the frost has shut.
{
  const R = 2500000, axis = new Vector3(0,1,0), plant = new Roost().patches.plant;
  const lake = (snow,capLat = 0.9)=>({ R, seaLevel:0, fullMaxFreq:4000, snowWeightAt:()=>snow, beltAt:()=>0.8, pal:{ capLat }, height:()=>40 });
  const land = (p,key)=>plant(p,{ key, axis, east:new Vector3(1,0,0), north:new Vector3(0,0,1), h:40, top:40, water:40, shore:40, river:-1, wet:true, marsh:0, wood:0, steep:0 });
  let lying = 0, stay = 0;
  for (let key=1;key<=60;key++) {
    const open = land(lake(0),key), shut = land(lake(1),key);
    assert.ok(open.swim && !open.lies); assert.equal(land(lake(1,0.6),key),undefined);
    if (!shut) continue;
    assert.ok(!shut.swim); stay++;
    if (!shut.lies) continue;
    lying++;
    shut.threat = null;
    assert.equal(lyingDown(shut,4),0); assert.equal(lyingDown(shut,shut.stay),0); assert.equal(lyingDown(shut,20),1);
    for (let age=0;age<shut.stay;age+=0.05) assert.ok(Math.abs(lyingDown(shut,age+0.05)-lyingDown(shut,age))<0.07);
    shut.threat = 20; close(lyingDown(shut,20),1); assert.equal(lyingDown(shut,20.44),0);
  }
  assert.ok(lying>5 && stay>lying && stay<45);
}
for (const seam of [-0.01,0,4,6.66,34,34.4,39.1]) {
  const a=roostPose(seam-1e-6,34), b=roostPose(seam+1e-6,34);
  for (const key of ['along','high','legs','wing','alpha','yaw','pitch','lz','rz']) assert.ok(Math.abs(a[key]-b[key])<0.001,key);
}
let bytes = 0;
for (const spec of birds) {
  let triangles = 0;
  for (const detail of [0,1,2]) {
    const file = readFileSync(new URL('../assets/life/'+spec.name+'-'+detail+'.bin',import.meta.url));
    bytes += file.byteLength;
    const blob = gunzipSync(file);
    const mesh = decodeBird(blob.buffer.slice(blob.byteOffset,blob.byteOffset+blob.byteLength));
    assert.ok(mesh.index.length/3>triangles);
    triangles = mesh.index.length/3;
    const count = mesh.position.length/3;
    assert.ok(mesh.index.every(i=>i<count));
    for (const key of ['position','normal','folded','foldNormal','tint','surface']) {
      assert.equal(mesh[key].length, count*(key==='surface' ? 4 : 3));
      assert.ok(mesh[key].every(Number.isFinite));
    }
    for (let i=0; i<count; i++) {
      const tag = mesh.surface[i*4+2];
      if (tag>=9 && tag<=16) {
        assert.ok(Math.hypot(...mesh.foldNormal.subarray(3*i,3*i+3))>0.97);
        assert.ok(Math.abs(mesh.folded[i*3])<0.24);
      }
    }
  }
}
for (const dragon of [false,true]) {
  for (const part of ['','-wings']) for (const level of [0,1]) {
    const name = (dragon ? 'dragonfly' : 'butterfly')+part+'-'+level;
    const file = readFileSync(new URL('../assets/life/'+name+'.bin',import.meta.url));
    bytes += file.byteLength;
    const blob = gunzipSync(file);
    const mesh = decodeBird(blob.buffer.slice(blob.byteOffset,blob.byteOffset+blob.byteLength));
    assert.ok(mesh.index.every(i=>i<mesh.position.length/3));
    assert.ok(mesh.position.every(v=>Number.isFinite(v) && Math.abs(v)<0.4));
    assert.equal(mesh.surface.length,mesh.position.length/3*4);
  }
  assert.equal(insectMotion(dragon,2,1.3,1),insectMotion(dragon,2,1.3,1));
  assert.notEqual(insectMotion(dragon,2,1.3,1),insectMotion(dragon,2,1.3,0));
}
assert.ok(bytes<=25000000);
{
  const values = [0,.24,.055];
  const dummy = { count:1, getX:()=>.73, getY:()=>.18 };
  const host = { name:'plant:white_windflower:0:0', material:{userData:{}},position:new Vector3(3,5,7),
    geometry:{attributes:{uv:dummy, normal:{ getX:()=>0, getY:()=>1, getZ:()=>0 },
      position:{count:1,getX:()=>values[0],getY:()=>values[1],getZ:()=>values[2]}}},
    instanceMatrix:{array:[1,0,0,2,0,1,0,3,0,0,1,0,1,2,3,1]} };
  const point = new Vector3();
  const inspection = { remaining:0, pending:false };
  assert.ok(!restPoint(host,0,point,inspection));
  assert.equal(inspection.pending,true);
  inspection.remaining = 1;
  assert.ok(restPoint(host,0,point,inspection));
  assert.equal(inspection.remaining,0);
  assert.ok(restPoint(host,0,point));
  close(point.y,7.24);
  close(point.z,10.055);
  host.instanceMatrix.array[11]=0.5;
  assert.ok(!restPoint(host,0,point));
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
// Browser mesh loading is asynchronous. Exercise the exact matrix stream
// and slot reuse in Node with a scene object in place of each uploaded mesh.
for (const batch of life.layers.birds.batch) {
  batch.levels = [0,1,2].map(()=>{
    const mesh = new Group();
    mesh.boundingSphere = { radius:0 };
    mesh.instanceMatrix = { array:new Float32Array(96*16) };
    mesh.material = { uniforms:{ up:{ value:{ set() {} } } } };
    mesh.visible = false;
    life.root.add(mesh);
    return { mesh, slots:new Map(), ids:[], seen:new Int32Array(96).fill(-1) };
  });
}
const sample = (seconds, storm=0) => {
  life.update(p,2,{storm},seconds/60,eye,camera,ship,0,true,true,false,null,null,{});
  return life.root.visible ? life.root.children.filter(x=>x.visible).map(obj=>{
    return Array.from({length:obj.count},(_,i)=>obj.instanceMatrix.array.slice(i*16,16+i*16))
      .filter(a=>a[3]!==0).sort((a,b)=>a[0]-b[0]);
  }) : [];
};
// Every quantised pair must survive its trip through one f32 instance lane.
for (const x of [0,.101,.5,.834,1]) for (const y of [0,.12,.5,1]) {
  const packed = Math.fround(encodePair(x,y));
  assert.equal(packed%4096,Math.round(x*4095));
  assert.equal(Math.floor(packed/4096),Math.round(y*4095));
}
{
  const gull = life.layers.birds.batch[0];
  const up = new Vector3(0,1,0), dir = new Vector3(1,0,0);
  for (const [d,levels] of [[1,[2]],[4.3,[1,2]],[7,[1]],[16.5,[0,1]],[40,[0]]]) {
    gull.emit(new Vector3(0,0,-d),1,dir,0,0.2,0.7,1,1,0,0,0,0,0,0,0,'fixed');
    gull.finish(up);
    const active = gull.levels.flatMap((l,i)=>l.mesh.visible ? [i] : []);
    assert.deepEqual(active,levels);
    if (active.length===2) {
      const pair = active.map(i=>gull.levels[i].mesh.instanceMatrix.array[11]);
      close(pair[0],-.5);
      close(pair[1],.5);
    }
  }
  gull.finish(up);
  assert.ok(gull.levels.every(l=>l.mesh.count===0));
}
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
assert.equal(lifeOptions('0').size,0);
const isolated = new PlanetLife(new Group(),'gull, butterfly, snow,halo');
assert.deepEqual([...isolated.enabled].sort(),['air','birds','butterfly','gull','halo','insects','sky','snow']);
assert.equal(isolated.layers.birds.batch.filter(Boolean).length,1);
assert.ok(isolated.layers.insects.adults[0] && !isolated.layers.insects.adults[1]);
assert.ok(!isolated.layers.air.enabled.has('sand'));
assert.ok(!isolated.night);
assert.equal(lifeOptions('birds,insects,air,sky').size,23);
assert.ok(lifeOptions(null).has('goose'));
const goose = new PlanetLife(new Group(),'goose');
assert.deepEqual(Object.keys(goose.layers), ['goose']);
assert.equal(goose.root.children.length,0);
// The search radius is horizontal. The same corridor must exist above sea
// level and a high plateau, even when today's flock is still out of view.
const corridor = goose.layers.goose;
const high = { p:{ seed:'pass', R:2500000 }, up:new Vector3(0,1,0), sun:0.12 };
let active = 0;
for (let t=0;t<6300;t+=15) {
  high.t = t;
  const found = [150,2950].map(alt=>{
    corridor.hide();
    high.eye = high.up.clone().multiplyScalar(high.p.R+alt);
    corridor.seek(high);
    return Boolean(corridor.task);
  });
  assert.equal(found[0],found[1]);
  if (found[0]) active++;
}
assert.ok(active>0 && active<420);
corridor.hide();
let previousCount = 0;
for (let lod=0; lod<3; lod++) {
  const blob = gunzipSync(readFileSync(new URL('../assets/life/goose-'+lod+'.bin',import.meta.url)));
  const mesh = decodeBird(blob.buffer.slice(blob.byteOffset,blob.byteOffset+blob.byteLength));
  assert.ok(mesh.index.length>previousCount && mesh.index.length%3===0);
  assert.ok(mesh.index.every(i=>i<mesh.position.length/3));
  assert.ok(mesh.position.every(Number.isFinite));
  assert.equal(mesh.surface.length*3,mesh.position.length*4);
  let min = Infinity, max = -Infinity;
  for (let j=0;j<mesh.position.length;j+=3) {
    min = Math.min(min,mesh.position[j]);
    max = Math.max(max,mesh.position[j]);
  }
  assert.ok(max-min>1.47 && max-min<1.63);
  previousCount = mesh.index.length;
}
for (let i=0;i<3;i++) bytes += readFileSync(new URL('../assets/life/goose-'+i+'.bin',import.meta.url)).byteLength;
assert.ok(bytes<=25000000);
assert.throws(()=>decodeBird(new ArrayBuffer(16)));
let probes = 0;
const sites = new Patches('strand',17,51,(_,s)=>{ probes++; return s.key; });
const state = { p, up: new Vector3(0,1,0) };
sites.around(state);
assert.ok(probes<=2);
for (let j=0;j<40;j++) sites.around(state);
const photo = new Patches('strand',17,51,(_,s)=>s.key);
assert.equal(photo.around({ ...state, observer:true, probeAge:1 }).length,0);
assert.equal(photo.around({ ...state, observer:true, probeAge:3 }).length,1);
for (let age=4;age<64;age++) photo.around({ ...state, observer:true, probeAge:age });
assert.deepEqual(photo.items.slice().sort(),sites.items.slice().sort());
const eager = new Patches('strand',17,51,(_,s)=>s.key);
assert.deepEqual(sites.items.slice().sort(),eager.around({ ...state,capture:{} }).slice().sort());
isolated.update(p,2,{temperatureK:298},1,eye,camera,ship,0,true,true);
isolated.update(p,2,{storm:1},2,eye,camera,ship,0,true,true);
const defaults = lifeOptions(null);
assert.ok(defaults.has('birds') && defaults.has('seeds') && defaults.has('leaves'));
assert.ok(!defaults.has('sand') && !defaults.has('snow'));
assert.ok(!defaults.has('tit') && !defaults.has('swallow'));
for (const name of ['goose','gull','eagle','mallard']) assert.ok(defaults.has(name));
for (const name of ['tit','swallow']) assert.ok(lifeOptions('birds').has(name));
assert.ok(lifeOptions('air').has('snow') && lifeOptions('all').has('sand'));
// A startled mallard used to move several metres in one frame when the
// last wing joint unfolded. Check the actual per-instance world positions.
p.atmoDensity = 1;
const flight = life.layers.birds;
flight.planet = p;
flight.last.copy(eye);
flight.event = {
  start:0, wet:true, slope:0.38, members:[{ x:0, y:0, z:0, lag:0, phase:0, weight:1 }],
  origin:eye.clone().add(new Vector3(0,-2,-29)), heading:new Vector3(0,0,-1), side:new Vector3(1,0,0),
};
life.previous = 0.6;
let previous = null;
for (let frame=37;frame<144;frame++) {
  life.update(p,2,{storm:0},frame/3600,eye,camera,ship,0,true);
  const draw = flight.batch[3].levels.find(b=>b.mesh.visible);
  assert.ok(draw);
  const at = new Vector3().fromArray(draw.mesh.instanceMatrix.array);
  if (previous) assert.ok(previous.distanceTo(at)<0.42, 'discontinuous take-off');
  previous = at;
}
// The optics gates are independent of frame rate and of all wildlife.
p.atmoDensity = 1;
p.cloudBands = [{}];
p.seed = 'MILKY-038:p:0,0,0:0';
const world = new Group();
const effects = new PlanetLife(world,'sky');
camera.aspect = 16/9;
camera.fov = 64;
const fair = { fixture:'test', coverage:0.31, highMask:0.71, highType:0.25, cloudBaseMeters:1700 };
const wet = { ...fair,precipitationKind:'rain',precipitation:0.26 };
const optics = (mu,w,alt=43,side=1) => {
  p.sunDirLocal.set(0,mu,side*Math.sqrt(1-mu*mu));
  eye.set(0,p.R+alt,0);
  camera.lookAt(0,side===1 ? -mu : mu,-Math.sqrt(1-mu*mu));
  effects.update(p,alt,w,0.5,eye,camera,ship,0,false,true);
  return effects.optics.active;
};
assert.ok(Math.abs(parhelion(0)*180/Math.PI-22)<0.4);
assert.ok(parhelion(0.35)>parhelion(0));
assert.equal(optics(0.21,wet),1);
assert.equal(optics(0.21,{...wet,coverage:1}),0);
assert.equal(optics(0.21,{...wet,precipitationKind:'snow'}),0);
assert.equal(optics(0.72,wet),0);
assert.equal(optics(0.21,wet,2300),0);
assert.equal(optics(0.3,fair,20,-1),2);
assert.equal(optics(0.3,{...fair,highMask:0.04},20,-1),0);
assert.equal(optics(0.75,{...fair,coverage:0.91},5600),4);
assert.equal(optics(0.75,fair,5600),0);
p.sunDirLocal.set(0,-1,0);
effects.update(p,43,fair,0.5,eye,camera,ship,0,false,true);
assert.ok(effects.night.curtain.visible);
const power = p.aurora.x;
effects.update(p,43,{ ...fair, coverage:1 },0.5,eye,camera,ship,0,false,true);
assert.equal(effects.night.curtain.visible,false);
assert.equal(p.aurora.x,0);
effects.update(p,43,fair,0.5,eye,camera,ship,0,false,true);
close(p.aurora.x,power);
effects.update(null,0,null,0.5,eye,camera,ship,0,false);
assert.equal(p.aurora.x,0);
assert.equal(effects.root.visible,false);
const air = new PlanetLife(world,'air,insects');
p.sunDirLocal.set(0,0.17,-0.985).normalize();
eye.set(0,p.R+5.6,0);
p.snowWeightAt=()=>0;
camera.lookAt(0,0,-1);
const pollen = (speed,t=6.4) => {
  air.update(p,1.6,{ ...fair, wind:new Vector3(speed,0,0) },t/60,eye,camera,ship,0,true,true,false,null,null,{});
  const draw=air.layers.air.draw;
  return draw.mesh.visible ? draw.streams[0].array.slice(0,draw.mesh.geometry.instanceCount*4) : [];
};
assert.equal(pollen(0).length,0);
const tuft=pollen(2);
assert.ok(tuft.length>0);
assert.deepEqual(pollen(2),tuft);
assert.notDeepEqual(pollen(2,7.3),tuft);
console.log('life: mesh streams, planted feet, motion seams, fixed steps, optics, wind, visibility and freeze passed');
