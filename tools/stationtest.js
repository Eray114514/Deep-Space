// Standalone geometry and motion contracts. Checks final triangle positions
// rather than trusting that the authored envelope describes an empty hangar.
import assert from 'node:assert/strict';
import sharp from 'sharp';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { HALCYON, CHASE_MOUNT_Y, CHASE_MOUNT_Z } from '../src/halcyon/ship/ships/halcyon.js';
import { A01, B01, D04 } from '../src/station/port.js';
import { portPulseRange } from '../src/station/contact.js';
import { Departure, SAG, dockGuidance, hoverTime, landingPose, landingTrack, liftoffPose } from '../src/station/departure.js';
import { DRIVE, stoppingDistance } from '../src/flight-drive.js';
import { HomePort, TIANQUE, decodeStation, stationShell, stationTrim } from '../src/station/tianque.js';
import { readFile } from 'node:fs/promises';
import { TIME_SCALE } from '../src/astronomy.js';
import { Districts } from '../src/station/districts.js';
import { Fittings } from '../src/station/fittings.js';
import { FarLamps, farLit } from '../src/station/far-lamps.js';
import { PortSun, casterOrder, casterMask, deckRanges, deckMask } from '../src/station/sun.js';
import { fitCargo } from '../src/station/hangar.js';
import { StationArrival } from '../src/station/arrival.js';
import { createOutpostProps } from '../src/surface/props.js';
import { stationPanels } from './blender/station-panels.mjs';

const v = (...a) => new THREE.Vector3(...a);
// Exercise the real departure integrator across frame rates, camera
// distances and engine power. The browser test covers the actual camera.
for (const hz of [30,60,120]) {
  for (const [zoom,power,key] of [[0,1,'ShiftRight'],[1,1,'ShiftLeft'],[2,.65,'ShiftLeft']]) {
    const d = Object.assign(Object.create(Departure.prototype), {
      exitStick:new THREE.Vector2(), elapsed:hoverTime, speed:0, orbitPitch:0, orbitYaw:0,
      bay:A01, port:{padZ:-94,bay:A01}, view:{touchMove:{y:0}, isCockpit:()=>zoom===0, chaseZoom:zoom},
      ship:{parkedPosUniv:v(), parkedQuat:new THREE.Quaternion(), group:new THREE.Group(), gearOffsets:[0,0,0]},
      nav:{pos:v(), vel:v()}, moveHull(){}, pose:{}, trim:{pitch:0,roll:0,sway:0},
    });
    const distance = Math.max(58,33+CHASE_MOUNT_Z*zoom)+94;
    const time = Math.sqrt(2*distance/(DRIVE.boost*power));
    const input = {KeyW:true,[key]:true};
    let frames = 1;
    while (!d.advance(1/hz,input,power)) {
      assert.ok(++frames <= Math.ceil(time*hz)+1, 'no scripted speed plateau');
    }
    assert.ok(Math.abs(frames/hz-time)<1/hz+.0001);
    assert.ok(Math.abs(d.nav.vel.length()-frames/hz*DRIVE.boost*power)<.001);
    assert.equal(d.boost,1);
    assert.ok(d.port.departed);
  }
}

// A hull leaves from its berth and comes to rest on it: no jump at either end or on
// the way, whatever the drop from the lane, and the feet stay on the deck they carry.
for (const bay of [A01, D04]) {
  const { cabin, rise } = Object.assign(Object.create(Departure.prototype), { bay });
  assert.ok(rise > 5 && cabin + rise === 0, 'the berth lies under the lane');
  const run = (from, to, pose) => {
    let last = null; const dt = 1 / 60, highs = [];
    for (let t = from; t <= to; t += dt) {
      const p = pose(t);
      if (last != null) assert.ok(Math.abs(p.y - last) < 11.5 * dt, `the hull jumps at ${t.toFixed(2)} s`);
      last = p.y; highs.push(p.y);
      if (p.y < SAG - 1e-6) assert.ok(Math.abs(p.main + p.y) < .15, 'feet on the deck');
    }
    return highs;
  };
  const up = run(0, hoverTime, (t) => liftoffPose(rise, t, hoverTime, {}));
  assert.ok(Math.abs(up[0]) < 1e-6 && Math.abs(up.at(-1) - rise) < .05, 'from the deck to the lane');
  const down = run(-1, landingTrack(rise).duration, (t) => landingPose(rise, t, {}));
  assert.ok(Math.abs(down[0] - rise) < 1e-6 && Math.abs(down.at(-1)) < .02, 'from the lane to the deck');
  assert.ok(landingTrack(rise).impact < .7 && landingTrack(rise).duration < 13, 'gentle, and not for ever');
}

// A far caster in light-space Z can cross the same patch as a nearby fitting.
// Check each prefix, including a scaled box whose centre is outside the tile.
{
  const obj = new THREE.InstancedMesh(new THREE.BoxGeometry(), null, 6);
  const tiles = [null, v(0,0,4), v(0,0,12)];
  const packed = new Float32Array(96), order = new Uint32Array(6), counts = [];
  [22,3,14,0,9,47].forEach((x,i) => obj.setMatrixAt(i,
    new THREE.Matrix4().makeScale(i === 2 ? 5 : 1,1,1).setPosition(x,0,40000)));
  for (const fine of [false,true]) {
    obj.userData.detailLevel = fine ? 2 : 1;
    const n = casterOrder(obj,new THREE.Matrix4(),tiles,packed,order,counts);
    assert.deepEqual(counts,[fine ? 0 : 6,2,4]);
    const positions = Array.from({length:n},(_,i) => packed[16*i+12]);
    assert.deepEqual(positions.slice(0,2).sort((a,b)=>a-b),[0,3]);
    assert.deepEqual(positions.slice(2,4).sort((a,b)=>a-b),[9,14]);
    assert.deepEqual(positions.slice(4).sort((a,b)=>a-b),fine ? [] : [22,47]);
  }
  // Copies past the mark are too far off to shade the local maps.
  obj.userData.cast = 2;
  assert.equal(casterOrder(obj,new THREE.Matrix4(),tiles,packed,order,counts),1);
  obj.geometry.dispose();
  obj.dispose();
}
// Buildings, streets, girders and broad skins of the ring catalogue.
const TYPES = 43;
const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
const files = await Promise.all([...stationShell,...stationTrim].map(async name => {
  const file = await readFile(new URL('../assets/station/'+name+'.glb',import.meta.url));
  return file.buffer.slice(file.byteOffset,file.byteOffset+file.length);
}));
const frames = await decodeStation(files,material);
const {leaves,locks} = frames[1];
assert.equal(locks.length,2);
// The same chart classification feeds both ports. Splitting a rectangular
// panel diagonally must not put different seams on the two triangles.
{
  const classify = (name,w,h,shift=0,seals=true) => stationPanels(name,
    Float32Array.from([[0,0],[w,0],[w-shift,h],[0,h]].flatMap(([x,y])=>[x,y,0,0,0,1,x+800,y-900])),
    8,Uint32Array.of(0,1,2, 0,2,3),seals);
  for (const [name,w,h,flag] of [['Roof',2000,2,0],['Gate',30,14,-1],['Arm',160,70,1],
    ['DoorLower',160,70,0],['LeafL_Trim',160,70,0]]) {
    assert.deepEqual(classify(name,w,h),Int8Array.from([1,2,4,3],corner=>corner*flag));
  }
  assert.deepEqual(classify('Arm',160,70,40),new Int8Array(4).fill(5));
  assert.deepEqual(classify('Gate',30,14,6),new Int8Array(4));
  // Hulls cut into real sheets take no drawn seals.
  assert.deepEqual(classify('Arm',160,70,0,false),Int8Array.from([-1,-2,-4,-3]));
  const checkAxis = (mesh, axis) => {
    assert.equal(axis.itemSize,4);
    assert.equal(axis.normalized,true);
    assert.equal(axis.array.some((value,i)=>i%4===3 && value!==0),!/^(Leaf|Door)/.test(mesh.name),mesh.name);
    assert.ok(axis.array.every((value,i)=>i%4!==3 || (value>=-4 && value<=5)),mesh.name);
  };
  for (const mesh of [...leaves,...locks,frames[0].root.getObjectByName('Equator_Shell')]) {
    checkAxis(mesh,mesh.geometry.attributes.aAxis);
  }
  const gate = await readFile(new URL('../assets/zhenhai/zhenhai-gate.glb',import.meta.url));
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const { scene } = await loader.parseAsync(gate.buffer.slice(gate.byteOffset,gate.byteOffset+gate.length),'');
  for (const name of ['Gate','DoorUpper','DoorLower']) {
    const mesh = scene.getObjectByName(name);
    checkAxis(mesh,mesh.geometry.attributes._axis);
  }
}
// A broad highlight should reveal local scuffs without repeating the
// light and dark bands of the source plate across the whole wall.
{
  const image = await readFile(new URL('../assets/station/enamel.jpg',import.meta.url));
  const {data,info:{width,height}} = await sharp(image).extractChannel(2).raw().toBuffer({resolveWithObject:true});
  const rows = new Float64Array(height), columns = new Float64Array(width);
  let energy = 0;
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    const r = data[y*width+x];
    rows[y] += r/width;
    columns[x] += r/height;
    energy += r*r;
  }
  const mean = rows.reduce((a,b)=>a+b)/height;
  assert.ok(energy/data.length-mean*mean>20**2,'retain scanned roughness');
  for (const means of [rows,columns]) assert.ok(means.every(n=>Math.abs(n-mean)<4),'directional tiling');
}
const meshes = frames.flatMap(({root}) => root.children);
const catalogue=await readFile(new URL('../assets/station/districts.bin',import.meta.url));
const districts=new Districts(frames[1].templates,catalogue.buffer.slice(catalogue.byteOffset,catalogue.byteOffset+catalogue.length));
const places=await readFile(new URL('../assets/station/kit.bin',import.meta.url));
const fittings=new Fittings(frames[1].templates,places.buffer.slice(places.byteOffset,places.byteOffset+places.length));
// The points of light that stand in for the lamps from afar hold the light of
// just those lamps that make way for them, each on the frame it turns with.
{
  const table=await readFile(new URL('../assets/station/lamps.bin',import.meta.url));
  const lamps=new FarLamps(table.buffer.slice(table.byteOffset,table.byteOffset+table.length),{uniforms:{}});
  const held=lamps.frames.map(({geometry:{attributes:{position,aLamp}}})=>{
    let area=0;
    for (let i=0;i<position.count;i++) {
      assert.ok(Math.hypot(position.getX(i),position.getY(i),position.getZ(i))<54000);
      area+=aLamp.getW(i);
    }
    return area;
  });
  const lit=[0,0,0], [a,b,c]=[v(),v(),v()];
  let marked=0;
  for (const {name,geometry:{attributes:{position,aCoat},index}} of frames[1].root.children) {
    const frame=name.startsWith('Residence') ? 1 : name.startsWith('Train') ? 2 : 0;
    for (let i=0;i<index.count;i+=3) {
      const w=aCoat.getW(index.getX(i));
      if (w<-.5 && w>-11.4) assert.ok(!farLit.test(name),name);
      if (w>-40) continue;
      marked++;
      [a,b,c].forEach((p,k)=>p.fromBufferAttribute(position,index.getX(i+k)));
      lit[frame]+=b.sub(a).cross(c.sub(a)).length()/2;
    }
  }
  assert.ok(marked>10000);
  lit.forEach((area,i)=>assert.ok(Math.abs(held[i]/area-1)<.01,'run tools/blender/tianque/lamps.mjs: '+held[i]+' of '+area));
}
{
  const caster={geometry:{boundingBox:new THREE.Box3(v(-2,-.25,-.1),v(2,.25,.1))}};
  const transform=new THREE.Matrix4().makeRotationZ(Math.PI/2);
  const testTiles=[0,1,2].map(i=>new THREE.Vector4(0,0,[100,10,40][i],4096));
  const mask=(x,y)=>casterMask(caster,transform.setPosition(x,y,45000),testTiles);
  assert.equal(mask(0,0),2,'near map fully covers a distant caster');
  assert.equal(mask(0,11.9),6,'rotated tip in blend region casts on two maps');
  assert.equal(mask(11,0),4,'sideways miss in light space');
  assert.equal(mask(33,0),5,'keep both outer maps through transition');
  assert.equal(mask(44,0),1,'off-axis caster still reaches far map');
  // Exercise the real shadow camera fit without a GPU or a static copy
  // of the range formula. No district is active on a cold approach.
  const tiles=[new THREE.Vector4(0,0,47000,4096),new THREE.Vector4(),new THREE.Vector4()];
  const group=new THREE.Group(), gate=new THREE.Group();
  group.add(gate);
  const uniforms={lightView:{value:new THREE.Matrix4()},sun:{value:v(0,0,1)},up:{value:v(0,1,0)},midSun:{value:null}};
  const maps=[{},{},{}];
  const fit=camera=>{
    uniforms.midSun.value={};
    PortSun.prototype.draw.call({tiles,maps,depth:{draw(){}}},{
      group,material:{uniforms},services:{gates:[gate]},districts,
    },camera);
    assert.equal(uniforms.midSun.value,maps[2],'approach restores the district map');
  };
  gate.visible=false;
  fit();
  assert.ok(tiles[1].z<tiles[2].z && tiles[2].z<tiles[0].z);
  const camera=new THREE.PerspectiveCamera();
  for (const sign of [-1,1]) {
    camera.rotation.y=-sign*Math.PI/2;
    fit(camera);
    const lead=tiles[1].x*sign;
    assert.ok(lead>.5*tiles[1].z && lead<.76*tiles[1].z,'fine tile looks ahead without losing the eye');
  }
  assert.ok(2*tiles[1].z/tiles[1].w<.12,'fine tile resolves the thin handrails');
  gate.visible=true;
  gate.position.set(3800,0,0);
  fit();
  assert.ok(Math.abs(tiles[1].x)<1 && tiles[1].z<1300,'near map follows observer at the pier');
  gate.position.set(170,0,0);
  fit();
  assert.ok(Math.abs(tiles[1].x-170)<1 && tiles[1].z<200,'final approach resolves the gate');
}
const freight=await readFile(new URL('../assets/station/freight.bin',import.meta.url));
const freightShade={image:{width:512,height:1024,data:new Uint8Array(512*1024)}};
const cargo=fitCargo({uniforms:{freightShade:{value:freightShade}}},createOutpostProps({palette:'halcyon'}),freight);
assert.equal(cargo.geometry.attributes.position.count+freightShade.image.data.length,freight.length);
assert.ok(freight.some(v=>v<80) && freight.some(v=>v===255));
assert.ok(cargo.geometry.attributes.aCoat.array.every(Number.isFinite));
const plates=new Set();
const {aCoat,uv}=cargo.geometry.attributes;
for (let i=0;i<aCoat.count;i++) {
  if (aCoat.getW(i)!==19) continue;
  const u=uv.getX(i),v=uv.getY(i);
  assert.ok(u>0 && u<1 && v>0 && v<1);
  plates.add(Math.floor(u*2)+2*Math.floor(v*2));
}
assert.equal(plates.size,4,'each lift has its own registration');
for (let s=0;s<2;s++) {
  const mask=freightShade.image.data;
  assert.ok(mask.subarray((768+s*128)*512,(896+s*128)*512).some(x=>x>125));
  assert.ok(mask.subarray(0,768*512).some((x,i)=>x>215 && Math.floor((i%512)/256)===s));
}
cargo.geometry.dispose();
assert.equal(leaves.length,2);
assert.equal(frames[1].templates.filter(t=>t.name.startsWith('District')).length,3*TYPES);
// The orbital draw must be the same geometry seen at close range. The
// collision mesh keeps every triangle regardless of visual coverage.
{
  districts.update(v(60000,54000,-58000),.3);
  assert.ok(districts.batches.every(b=>!b.count));
  assert.ok(districts.decks.length>0);
  const tiles=[47000,168,1792].map(z=>new THREE.Vector4(0,0,z,3072));
  const light=new THREE.Matrix4().makeRotationX(.71);
  const m=new THREE.Matrix4(), local=new THREE.Matrix4();
  let total=0, mid=0;
  for (const deck of districts.decks) {
    const i=districts.batches.findIndex(b=>b.name.split(' / ')[0]===deck.name.split(' / ')[0] &&
      b.name.endsWith(deck.userData.rotor?'residence':'fixed'));
    assert.ok(i>=0 && deck.count>0);
    assert.equal(deck.geometry.index.count+districts.batches[i].geometry.index.count,
      districts.contactGeometry[i].index.count,deck.name);
    assert.equal(deck.rotation.y,deck.userData.rotor ? .3 : 0);
    deck.updateMatrix();
    const ranges=deckRanges(deck);
    m.multiplyMatrices(light,deck.matrix);
    deck.getMatrixAt(0,local);
    const anchor=v().setFromMatrixPosition(local).applyMatrix4(m);
    for (const tile of tiles.slice(1)) tile.setX(anchor.x).setY(anchor.y);
    assert.equal(deckMask(ranges,m,tiles),7);
    let cursor=0;
    for (const {start,end,mask} of ranges) {
      assert.equal(start,cursor);
      for (;cursor<end;cursor++) {
        deck.getMatrixAt(cursor,local);
        const individual=casterMask({geometry:deck.geometry},local.premultiply(m),tiles);
        assert.equal(individual & 6 & ~mask,0,'deck range lost a shadow caster');
      }
      if (mask & 4) mid+=(end-start)*deck.geometry.index.count/3;
    }
    assert.equal(cursor,deck.count);
    total+=deck.count*deck.geometry.index.count/3;
  }
  console.log('Orbital decks', {total,mid});
  assert.ok(mid<total);
}
// Through a lens the decks and the machinery leave out what it cannot see,
// and nothing else. The sun still gets every caster it had without one.
{
  const spin=.18, turn=new THREE.Matrix4().makeRotationY(spin), clip=new THREE.Matrix4(), frustum=new THREE.Frustum();
  const m=new THREE.Matrix4(), box=new THREE.Box3(), size=districts.batches.length/2;
  const lateral=(planes,b)=>planes.slice(0,4).every(({normal:n,constant})=>
    Math.max(n.x*b.min.x,n.x*b.max.x)+Math.max(n.y*b.min.y,n.y*b.max.y)+Math.max(n.z*b.min.z,n.z*b.max.z)+constant>=0);
  const key=(a,t)=>a[t+12]+' '+a[t+13]+' '+a[t+14]+' '+a[t]+' '+a[t+2]+' '+a[t+9];
  for (const [eye,aim] of [[v(2250,1080,15250),v(0,0,0)],[v(-1110,977,46630),v(60,288,43220)],[v(9000,1500,39200),v(14000,0,33800)],[v(95000,88000,-94500),v(0,-1800,0)]]) {
    const camera=new THREE.PerspectiveCamera(58,16/9,.1,1e6);
    camera.position.copy(eye);
    camera.lookAt(aim);
    camera.updateMatrixWorld();
    clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    districts.update(eye,spin);
    const whole=districts.batches.map(b=>new Set(Array.from({length:b.count},(_,i)=>key(b.instanceMatrix.array,i*16))));
    districts.update(eye,spin,1,clip);
    let kept=0, all=0;
    for (const deck of districts.decks) {
      frustum.setFromProjectionMatrix(deck.userData.rotor ? m.multiplyMatrices(clip,turn) : clip);
      const planes=frustum.planes.map(p=>p.clone()), shown=new Uint8Array(deck.count), {spans}=deck.userData;
      for (let i=0;i<spans.length;i+=2) shown.fill(1,spans[i],spans[i]+spans[i+1]);
      for (let i=0;i<deck.count;i++) {
        deck.getMatrixAt(i,m);
        if (!shown[i]) assert.ok(!lateral(planes,box.copy(deck.geometry.boundingBox).applyMatrix4(m)),deck.name+' is missing from the view');
      }
      const tris=deck.geometry.index.count/3;
      kept+=shown.reduce((a,b)=>a+b,0)*tris;
      all+=deck.count*tris;
    }
    let drawn=0, casters=0;
    for (const [i,b] of districts.batches.entries()) {
      frustum.setFromProjectionMatrix(i>=size ? m.multiplyMatrices(clip,turn) : clip);
      const planes=frustum.planes.map(p=>p.clone()), a=b.instanceMatrix.array, {cast}=b.userData, seen=new Set();
      if (!b.geometry.boundingBox) b.geometry.computeBoundingBox();
      for (let j=0;j<cast;j++) {
        const id=key(a,j*16);
        assert.ok(whole[i].has(id) && !seen.has(id),b.name+' holds a stray copy');
        seen.add(id);
        if (j<b.count) continue;
        m.fromArray(a,j*16);
        m.elements[15]=1;
        assert.ok(!lateral(planes,box.copy(b.geometry.boundingBox).applyMatrix4(m)),b.name+' is missing from the view');
      }
      if (b.userData.detailLevel<2) assert.equal(cast,whole[i].size,b.name+' lost a caster');
      drawn+=b.count;
      casters+=cast;
    }
    console.log('In view',eye.toArray(),{decks:Math.round(kept),of:Math.round(all),drawn,casters});
    assert.ok(eye.length()>100000 ? kept===all : kept<all && drawn<casters);
  }
  districts.update(v(60000,54000,-58000),.3);
  assert.ok(districts.decks.every(d=>!d.userData.spans));
}
// Traverse a single service panel on approach and departure. The three
// cumulative layers must already be fully visible at the old switching
// distances. The CPU contact transform never receives the GPU fade value.
{
  const probe=new Districts(frames[1].templates,new Float32Array([
    0,0,1,0,0,0,1,0,0,0,1,0,0,0,
  ]).buffer);
  const part=probe.cells[0].get(0).parts[0];
  for (const [layer,near,far] of [[0,21800,31700],[1,6850,11800],[2,2420,4800]]) {
    const b=probe.batches[layer];
    for (const dir of [1,-1]) {
      let prev=dir===1 ? 1 : 0;
      for (let k=0;k<=32;k++) {
        const t=dir===1 ? k/32 : 1-k/32;
        probe.update(v(0,part.radius+near+t*(far-near),0),0);
        const alpha=b.count ? b.instanceMatrix.array[15] : 0;
        assert.ok((prev-alpha)*dir>=0 && Math.abs(alpha-prev)<.05);
        assert.equal(part.matrix.elements[15],1);
        prev=alpha;
      }
      assert.ok(Math.abs(prev-(dir===1 ? 0 : 1))<1e-6);
    }
  }
  // Crossing the mounting plane must not remove an entire row in one frame.
  let prev=1;
  for (let k=0;k<=120;k++) {
    probe.update(v(6000,-k*25,0),0);
    const b=probe.batches[0];
    const alpha=b.count ? b.instanceMatrix.array[15] : 0;
    assert.ok(alpha<=prev && prev-alpha<.03);
    prev=alpha;
  }
  assert.equal(prev,0);
  probe.dispose();
}
// The return galleries project into the channel from both sides. Test
// all three levels of the actual instances against a shared flight lane.
const lane=new THREE.Box3(v(-72,-60,7200),v(72,60,23100));
// The skins lie on the tower wall where the lane ends.
const open=lane.clone();
open.min.z=8500;
for (let i=0;i<3;i++) {
  const rotate=new THREE.Matrix4().makeRotationY(-i*2*Math.PI/3);
  const m=new THREE.Matrix4();
  let locks=0;
  for (const cell of districts.cells[0].values()) for (const part of cell.parts) {
    if (part.offset<48) continue;
    m.multiplyMatrices(rotate,part.matrix);
    if (Math.abs(m.elements[12])>1000 || m.elements[14]<6600 || m.elements[14]>23700) continue;
    if (part.offset===57) locks++;
    for (let j=0;j<3;j++) {
      const g=districts.contactGeometry[part.offset+j];
      if (!g.boundingBox) g.computeBoundingBox();
      const placed=g.boundingBox.clone().applyMatrix4(m);
      assert.ok(!placed.intersectsBox(part.offset<69 ? lane : open),districts.batches[part.offset+j].name+' encroaches on transit lane '+i);
    }
  }
  assert.ok(locks>0,'missing inspection locks in transit lane '+i);
}
// Fly up to one fitting and away again. Every layer fades without a step.
{
  const bin=new ArrayBuffer(28);
  new Uint32Array(bin,0,1)[0]=1;
  new Int16Array(bin,16,4)[3]=32767;
  new Uint8Array(bin,24,4).set([0,0,100,0]);
  const single=new Fittings(frames[1].templates,bin);
  const [kind]=single.kinds;
  for (const [i,far] of kind.far.entries()) for (const dir of [1,-1]) {
    const batch=kind.batches[i];
    let prev=dir===1 ? 1 : 0;
    for (let k=0;k<=48;k++) {
      const t=dir===1 ? k/48 : 1-k/48;
      single.update(v(0,far*(.64+.38*t),0),0);
      const alpha=batch.count ? batch.instanceMatrix.array[15] : 0;
      assert.ok((prev-alpha)*dir>=-1e-6 && Math.abs(alpha-prev)<.05,batch.name+' steps');
      prev=alpha;
    }
    assert.equal(prev,dir===1 ? 0 : 1);
  }
  single.update(v(0,60,0),0);
  single.contacts(obj=>assert.ok(obj.position.length()<1e-6 && Math.abs(obj.scale.x-1)<1e-3));
  single.dispose();
}
const bounds = new THREE.Box3();
const seen = new Set();
const triangle = new THREE.Triangle();
for (const {root} of frames) {
  root.updateMatrixWorld();
  bounds.expandByObject(root,true);
}
console.log('Full span / m',bounds.getSize(v()).toArray());
assert.ok(bounds.max.z-bounds.min.z>79000);
assert.ok(bounds.max.z<46900,'exterior exceeds pulse departure corridor');
assert.ok(bounds.max.y-bounds.min.y>89000);
for (const {geometry:g,name} of meshes) {
  if (seen.has(g)) continue;
  seen.add(g);
  g.computeBoundingBox();
  for (const attr of Object.values(g.attributes)) {
    assert.ok(attr.array.every(Number.isFinite), name+' has a non-finite vertex');
  }
  const pos=g.attributes.position;
  const ix=g.index.array;
  for (let i=0;i<ix.length;i+=3) {
    triangle.setFromAttributeAndIndices(pos,ix[i],ix[i+1],ix[i+2]);
    assert.ok(triangle.getArea()>0, name+' degenerate triangle at '+i);
  }
}

// Transform the shell into the doorway's own axes. Coarse boxes only reject
// candidates. Overlap is tested against every actual triangle of both LODs.
function assertVacant(gate, volume, name) {
  const box = new THREE.Box3(v(...volume.min),v(...volume.max));
  const local = gate.matrixWorld.clone().invert();
  for (const {geometry:g,matrixWorld,name:part} of meshes) {
    // Pressure leaves are checked separately over the entire stroke.
    if (part.startsWith('Leaf')) continue;
    const m=local.clone().multiply(matrixWorld);
    if (!box.intersectsBox(g.boundingBox.clone().applyMatrix4(m))) continue;
    const pos=g.attributes.position, ix=g.index.array;
    for (let i=0;i<ix.length;i+=3) {
      triangle.setFromAttributeAndIndices(pos,ix[i],ix[i+1],ix[i+2]);
      for (const point of [triangle.a,triangle.b,triangle.c]) point.applyMatrix4(m);
      if (box.intersectsTriangle(triangle)) {
        assert.fail(`${gate.name} ${name} blocked by ${part} at ${triangle.getMidpoint(v()).toArray()}`);
      }
    }
  }
}

// The small works keep the same volumes clear, by the box of each part.
const corner=v(), placed=new THREE.Matrix4();
function eachFitting(gate,visit) {
  const local=gate.matrixWorld.clone().invert(), at=v();
  for (let i=0;i<fittings.kind.length;i++) {
    at.fromArray(fittings.matrices,i*16+12);
    if (at.distanceToSquared(gate.position)>8000**2) continue;
    placed.fromArray(fittings.matrices,i*16);
    for (const j of [3,7,11]) placed.elements[j]=0;
    const {batches,shape}=fittings.kinds[fittings.kind[i]];
    const {min,max}=(shape ?? batches[1].geometry).boundingBox;
    const points=[0,1,2,3,4,5,6,7].map(k=>v(k&1?max.x:min.x,k&2?max.y:min.y,k&4?max.z:min.z).applyMatrix4(placed).applyMatrix4(local));
    visit(points,batches[1].name);
  }
}
const length=HALCYON.dims.tailZ-HALCYON.dims.noseZ;
for (const bay of [A01,B01]) {
  const gate=frames[0].gates.find(obj=>obj.userData.bay===bay);
  assertVacant(gate,bay.hangar,'hangar');
  if (bay.freight) assertVacant(gate,bay.freight,'warehouse');
  const [w,h]=bay.aperture;
  assertVacant(gate,{min:[-w*.41,-h*.38,20],max:[w*.41,h*.38,6000]},'approach');
  if (bay===A01) {
    assertVacant(gate,{min:[-880,-880,310],max:[880,880,3600]},'pulse lane');
    // The capture cone, in steps.
    for (const z of [60,110,160,210,260]) assertVacant(gate,{min:[-.41*z,-.41*z,z],max:[.41*z,.41*z,z+50]},'capture cone');
  }
  const kept=[bay.hangar,bay.freight,{min:[-w*.41,-h*.38,20],max:[w*.41,h*.38,6000]}].filter(Boolean).map(q=>new THREE.Box3(v(...q.min),v(...q.max)));
  if (bay===A01) kept.push(new THREE.Box3(v(-880,-880,310),v(880,880,3600)));
  const reachBox=new THREE.Box3();
  eachFitting(gate,(points,name)=>{
    reachBox.setFromPoints(points);
    for (const q of kept) assert.ok(!reachBox.intersectsBox(q),`${bay.id}: ${name} at ${reachBox.getCenter(corner).toArray().map(Math.round)}`);
    if (bay===A01) for (const p of points) assert.ok(p.z<0 || p.z>380 || Math.hypot(p.x,p.y)>.58*p.z,name+' in the capture cone');
  });
  // Closed at this stage. Only its own shutter should be hit on centreline.
  const forward=v(0,0,1).applyQuaternion(gate.quaternion);
  const ray = new THREE.Raycaster(gate.position.clone().addScaledVector(forward,4000),forward.negate(),0,4100);
  const [hit] = ray.intersectObjects(meshes,false);
  assert.equal(hit?.object.userData.bay,bay);
  assert.ok(hit.distance>3980 && hit.distance<4000);
  if (bay===A01) {
    // Verify the exact swept passage using the final posed door, including
    // inner runners at the sill and both service sides of the lock.
    for (const [i,leaf] of [...leaves,...locks].entries()) {
      leaf.position.x=(i%2===0?-1:1)*(i<2?50.5:54.8);
      leaf.updateMatrixWorld();
      const box=new THREE.Box3().setFromObject(leaf,true);
      assert.ok(i%2===0?box.max.x<-48:box.min.x>48);
    }
    for (const x of [-21,0,21]) for (const y of [-7,0,7]) {
      ray.ray.origin.set(x,A01.y+y,A01.z+1000);
      assert.equal(ray.intersectObjects(meshes,false).filter(h=>h.distance<1130).length,0);
    }
    for (const leaf of [...leaves,...locks]) {
      leaf.position.x=0;
      leaf.updateMatrixWorld();
    }
  }
  const reserve=v(...bay.hangar.max).sub(v(...bay.hangar.min));
  const targetLength=length*(bay===A01 ? 1 : 4);
  // A square vehicle envelope can turn on the mid-deck, with room to spare.
  assert.ok(Math.min(reserve.x,reserve.z)>Math.SQRT2*targetLength+40);
  assert.ok(w*.82>targetLength);
  console.log(`${bay.id}: ${w} x ${h} m, clear ${reserve.toArray().join(' x ')} m, outbound 6 km`);
}
const passage=new THREE.Raycaster(v(20200,36000,0),v(0,-1,0),0,72000);
assert.equal(passage.intersectObjects(meshes,false).length,0,'open span between viaducts');

const planet = {
  posUniv:v(5e8,2e10,-9e8), R:1200000, frameOrientation:new THREE.Quaternion(),
  localPositionToWorld(p,out) { return out.copy(p).applyQuaternion(this.frameOrientation).add(this.posUniv); },
};
const port=new HomePort(planet,0);
// A cold flyby needs the silhouette and districts, not the A01 interior.
// Crossing the inner threshold and explicit prewarm must share one request.
{
  const cold=new HomePort(planet,0);
  const requests=[];
  cold.load=async trim=>{ requests.push(trim?'districts':'shell'); };
  cold.loadHall=async ()=>{ requests.push('deck'); };
  const approach=range=>cold.place(cold.posUniv.clone().add(v(range,0,0)),[]);
  approach(270000);
  approach(210000);
  assert.deepEqual(requests,['shell','districts']);
  approach(145000);
  approach(110000);
  assert.deepEqual(requests,['shell','districts','deck']);
  const pending=cold.ready;
  assert.equal(cold.prepare(),pending);
  await pending;
}
// Confirm the menu and the moving camera share a pose. Every frame of
// the orbit-to-gate handoff must be continuous, including wide windows.
for (const aspect of [9/16,16/9,21/9]) {
  const intro=new StationArrival(port,{style:{}},false);
  const nav={pos:v(),quat:new THREE.Quaternion(),vel:v()};
  intro.cut('orbit');
  intro.idle=14;
  intro.pose(nav,aspect);
  const prev=nav.quat.clone(),prevEye=nav.pos.clone();
  intro.start();
  const gate=v().copy(A01).applyQuaternion(port.group.quaternion).add(port.posUniv);
  for (let i=0;i<350 && intro.shot!=='threshold';i++) {
    intro.pose(nav,aspect);
    assert.ok(prev.angleTo(nav.quat)<.035);
    const range=prevEye.distanceTo(gate);
    assert.ok(nav.pos.distanceTo(prevEye)<range*.057);
    assert.ok(nav.pos.distanceTo(gate)<=range+.001);
    prev.copy(nav.quat);
    prevEye.copy(nav.pos);
    intro.present(1/60);
  }
  assert.equal(intro.shot,'threshold');
  assert.ok(prevEye.distanceTo(gate)<190 && prevEye.distanceTo(gate)>110);
  assert.equal(Number(intro.cover.style.opacity),1);
}
// The reduced-motion path stays stationary on the title and never needs
// a canvas readback. The change to the actual orbital clock must be hidden.
{
  const cover={width:1,height:1,style:{}};
  const intro=new StationArrival(port,cover,true);
  const nav={pos:v(),quat:new THREE.Quaternion(),vel:v()};
  intro.pose(nav,16/9);
  const start=nav.pos.clone();
  intro.start();
  for (let i=0;i<4;i++) {
    intro.tick(.071);
    intro.tick(.071);
    assert.equal(intro.pending,.1);
    intro.pose(nav,16/9);
    assert.ok(nav.pos.equals(start));
    intro.present(intro.pending);
  }
  assert.equal(intro.shot,'threshold');
  assert.equal(Number(cover.style.opacity),1);
  const crew={eye:v(0,-20.3,-205),pitch:.025,walk(){}};
  intro.enter(crew);
  for (let i=0;i<5;i++) {
    intro.settle(crew);
    assert.equal(crew.eye.z,-205);
    intro.present(.1);
  }
  assert.equal(intro.shot,'done');
  assert.equal(Number(cover.style.opacity),0);
}
port.structure=frames[0];
port.services=frames[1];
const value = x => ({value:x});
port.trimMaterial={uniforms:{layerCoverage:value(1)}};
port.material={uniforms:{up:value(v()),sun:value(v()),flux:value(v()),bounce:value(0),phase:value(0),shadowWeight:value(1),
  flightDeck:value(v()),gateLight:value(v()),warning:value(0),toHall:value(new THREE.Matrix4())}};
port.districts=districts;
port.fittings=fittings;
// The opening shot flies in from orbit without grazing anything, and has
// the lock in full view for the last few kilometres.
{
  const intro=new StationArrival(port,{style:{}},false);
  const nav={pos:v(),quat:new THREE.Quaternion(),vel:v()}, previous=v();
  intro.start();
  intro.pose(nav,16/9);
  previous.copy(nav.pos);
  port.group.visible=true;
  const target=v().copy(A01).add(v(0,0,2));
  let seen=0;
  for (let i=0;i<350 && intro.shot!=='threshold';i++) {
    const eye=port.localPoint(nav.pos,v());
    fittings.update(eye,0);
    districts.update(eye,0);
    assert.ok(!port.guardFlight(previous,{...nav,pos:nav.pos.clone(),vel:v()},true),'the opening shot grazes the port at '+eye.toArray().map(Math.round));
    const range=eye.distanceTo(target);
    if (range<5000 && i%9===0) {
      seen++;
      const ray=new THREE.Raycaster(eye,target.clone().sub(eye).normalize(),0,range-70);
      assert.deepEqual(ray.intersectObjects(meshes,false).map(h=>h.object.name),[],'the lock is hidden at '+eye.toArray().map(Math.round));
    }
    previous.copy(nav.pos);
    intro.present(1/60);
    intro.pose(nav,16/9);
  }
  assert.ok(seen>3);
}
// Cross the old 320 km cut in both directions. The second layer and its
// shadow must resolve together, including on a stationary optical zoom.
{
  const at=(range,zoom=1,camera=null,now=1000)=>{
    port.place(port.posUniv.clone().add(v(range,0,0)),[],zoom,camera,now);
    const coverage=port.trimMaterial.uniforms.layerCoverage.value;
    assert.equal(port.material.uniforms.shadowWeight.value,coverage);
    assert.equal(port.services.root.visible,coverage>0);
    assert.equal(districts.root.visible,coverage>0);
    return coverage;
  };
  for (const dir of [1,-1]) {
    let prev=dir===1 ? 1 : 0;
    for (let k=0;k<=40;k++) {
      const t=dir===1 ? k/40 : 1-k/40;
      const coverage=at(320000+85000*t);
      assert.ok((prev-coverage)*dir>=0 && Math.abs(coverage-prev)<.04);
      prev=coverage;
    }
    assert.equal(prev,dir===1 ? 0 : 1);
  }
  port.trimReadyAt=1000;
  assert.equal(at(250000),0);
  assert.equal(at(250000,1,null,1280),.5);
  assert.equal(at(250000,1,null,1560),1);
  delete port.trimReadyAt;
  assert.equal(at(725000,2),.5);
  assert.equal(port.orbitalShade,1,'ring occlusion persists as trim fades');
  assert.equal(at(725000,3),1);
  assert.equal(at(725000,1),0);
  assert.ok(port.orbitalShade>0 && port.orbitalShade<1);
  at(1200000);
  assert.equal(port.orbitalShade,0);
  at(72000);
  assert.equal(port.orbitalShade,0,'never replace the docking shadow map');
  const camera=new THREE.PerspectiveCamera(18,16/9,.1,1e6);
  camera.lookAt(v(1,0,0));
  at(410000,1,camera);
  assert.equal(port.orbitalShade,0,'a station behind the camera needs no orbital pass');
  const count=()=>districts.batches.reduce((n,b)=>n+b.count,0);
  const zoomEye=v(58600,54300,-58300).applyQuaternion(port.group.quaternion);
  const pos=zoomEye.clone().add(port.posUniv);
  const focus=()=>{
    port.place(pos,[],4,camera);
    for (const batch of districts.batches) assert.ok(batch.count<batch.instanceMatrix.count,batch.name);
    assert.equal(districts.near.length,0);
    return count();
  };
  camera.lookAt(zoomEye.clone().negate());
  const n=focus();
  assert.ok(n>0);
  camera.lookAt(zoomEye);
  assert.equal(focus(),0,'no zoom additions behind the camera');
  camera.lookAt(zoomEye.clone().negate());
  assert.equal(focus(),n,'reacquire without camera translation');
  port.place(pos,[]);
  assert.equal(count(),0);
}
// A saturated batch drops instances by insertion order. Check the headroom
// on a complete circuit of each rim, along the terminals and up the axis.
{
  const eyes=[v(2250,1080,15250),v(11550,1540,33340),v(20200,17800,13500),v(1200,700,46500),v(-4200,2600,41000),v(2600,3200,36000)];
  for (const [radius,height] of [[37640,260],[34800,1580],[23800,19000],[28600,-15300],[13100,-28900],[5100,0]]) {
    for (let k=0;k<36;k++) eyes.push(v(radius*Math.sin(k*Math.PI/18),height,radius*Math.cos(k*Math.PI/18)));
  }
  for (let y=-40000;y<=44000;y+=6000) eyes.push(v(11000,y,3000));
  const most=[0,0,0], full=new Set();
  let triangles=0;
  for (const [i,eye] of eyes.entries()) {
    districts.update(eye,.18);
    for (const batch of districts.batches) assert.ok(batch.count<batch.instanceMatrix.count,'saturated '+batch.name+' at '+eye.toArray());
    if (i<3) {
      const active=[0,0,0];
      for (const batch of districts.batches) active['BMF'.indexOf(batch.name.match(/\d+([BMF])/)[1])]+=batch.count;
      console.log('Active districts',eye.toArray(),active);
      assert.ok(active[0]>100 && active[1]>15);
    }
    fittings.update(eye,.18);
    const counts=[0,0,0];
    let drawn=0;
    for (const batch of fittings.batches) {
      counts[batch.userData.level]+=batch.count;
      drawn+=batch.count*batch.geometry.index.count/3;
      if (batch.count===batch.instanceMatrix.count && batch.count>fittings.slots[batch.userData.level]-1) full.add(batch.name);
    }
    counts.forEach((n,i)=>{ most[i]=Math.max(most[i],n); });
    triangles=Math.max(triangles,drawn);
  }
  console.log('Fittings, all directions',{standing:fittings.kind.length,most,triangles:Math.round(triangles)});
  assert.deepEqual([...full],[],'saturated batches');
  assert.ok(most[0]>3000 && most[1]>800);
}
const point=v(-34,204,43697);
const world=v();
for (const seconds of [0,20,60]) {
  planet.frameOrientation.setFromAxisAngle(v(0,1,0),seconds*.01);
  port.update(seconds*TIME_SCALE/3600);
  world.copy(point).applyQuaternion(port.group.quaternion).add(port.posUniv);
  port.place(world,[]);
  assert.ok(port.localPoint(world,v()).distanceTo(point)<.00001);
  assert.ok(Math.abs(port.posUniv.distanceTo(planet.posUniv)-TIANQUE.altitude-planet.R)<.00001);
  assert.ok(Math.abs(port.structure.rotor.rotation.y-.0185*seconds)<1e-8);
  assert.equal(port.structure.rotor.rotation.y,port.services.rotor.rotation.y);
  assert.ok(Math.abs(port.services.shuttle.rotation.y-.0074*seconds)<1e-8);
  assert.deepEqual(port.services.gates.map(g=>g.visible),[true,false]);
}
for (const z of [-205,-94,-5,9,142]) {
  const inside=z<0;
  const p=v(0,A01.y-16,A01.z+z).applyQuaternion(port.group.quaternion).add(port.posUniv);
  port.place(p,[]);
  assert.ok(port.structure.root.visible && port.structure.gates[0].visible);
  assert.equal(port.structure.rotor.visible,!inside);
  assert.ok(locks.every(o=>o.visible));
  for (const layer of [port.districts,port.fittings]) assert.equal(layer.root.visible,!inside);
  assert.equal(port.services.rotor.visible,!inside);
  assert.ok(leaves.every(o=>o.visible));
}
// The cam releases the bolts before breaking the seal. The return
// stroke must keep them out of the swept opening until the seam closes.
for (const phase of [0,.045,.5,1,.5,.045,0]) {
  port.aperture=phase;
  port.place(world,[]);
  for (const [i,leaf] of leaves.entries()) {
    const sign=i===0?-1:1;
    const dx=(locks[i].position.x-leaf.position.x)*sign;
    assert.ok(Math.abs(dx-(phase===0?0:4.3))<1e-6);
    assert.equal(leaf.position.z,locks[i].position.z);
    if (phase<=.045) assert.equal(Math.abs(leaf.position.x),0);
    if (phase===1) assert.equal(leaf.position.x*sign,50.5);
  }
}
// View from the inner sill at the side returns and chamfered corners.
// Check the shell alone, so lit strips cannot hide a missing wall.
{
  const shell=port.structure.gates[0];
  shell.updateWorldMatrix(true,false);
  for (const side of [-1,1]) for (const y of [-19,-12,0,12,19]) {
    const origin=v(0,y,-5).applyMatrix4(shell.matrixWorld);
    for (const z of [6,14,23]) {
      const dir=v(side*52,0,z+5).transformDirection(shell.matrixWorld);
      const ray=new THREE.Raycaster(origin,dir,0,65);
      assert.ok(ray.intersectObject(shell,false).length,'missing A01 jamb '+[side,y,z]);
    }
  }
}
const active=Array.from(port.districts.cells[0].values()).flatMap(c=>c.parts);
assert.ok(active.some(p=>p.offset===48),'orbital transfer equipment missing');
assert.ok(active.some(p=>p.offset===36),'outboard viaduct missing');
for (const cockpit of [true,false]) {
  const view={def:HALCYON,isCockpit:()=>cockpit};
  const mount=cockpit ? v(0,HALCYON.dims.eyeY,HALCYON.dims.eyeZ) : v(0,CHASE_MOUNT_Y,CHASE_MOUNT_Z);
  const sample=(x,z,speed,yaw=0)=>{
    const quat=port.group.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(v(0,1,0),yaw));
    const pos=v(x,A01.y,A01.z+z).applyQuaternion(port.group.quaternion).add(port.posUniv)
      .add(mount.clone().applyQuaternion(quat));
    return dockGuidance(port,{quat,pos,vel:v(0,0,speed)},view);
  };
  port.hall={};
  assert.equal(sample(0,110,0),'');
  assert.equal(sample(160,990,119),'');
  assert.ok(sample(0,450,121),'too fast');
  assert.ok(sample(0,450,0,Math.PI),'facing outbound');
  assert.ok(sample(0,-510,0),'behind bulkhead');
  assert.match(sample(96,110,0),/左移/);
  assert.match(sample(-96,110,0),/右移/);
  assert.equal(sample(310,610,0),'','room to recover on final');
  assert.equal(sample(0,2800,0),null);
  port.hall=null;
  assert.ok(sample(0,540,0),'missing hangar');
}
{
  const reach=(x,y,z,dx,dz,distance,cockpit=false,speed=0)=>{
    const pos=v(x,y,z).applyQuaternion(port.group.quaternion).add(port.posUniv);
    const direction=v(dx,0,dz).normalize().applyQuaternion(port.group.quaternion);
    const nav={pos,quat:new THREE.Quaternion().setFromUnitVectors(v(0,0,-1),direction),vel:direction.clone().multiplyScalar(speed)};
    return portPulseRange(port,nav,direction,distance,cockpit);
  };
  for (const cockpit of [true,false]) {
    const toDoor=z=>reach(0,A01.y,A01.z+z,0,-1,210000,cockpit);
    const stop=toDoor(45000);
    const fast = reach(0,A01.y,A01.z+45000,0,-1,210000,cockpit,360);
    assert.ok(Math.abs(stop-fast-360-stoppingDistance(360))<1, 'forward fold reserves reaction and braking distance');
    assert.equal(reach(0,A01.y,44100,0,1,16000,cockpit,360),16000);
    assert.ok(stop>44700 && stop<44930,'full port crossing stopped at '+stop);
    const close=toDoor(600);
    assert.ok(close>350 && close<530,'shorten rather than block '+close);
    assert.ok(Math.abs(reach(0,A01.y,A01.z+600,0,-1,close+40,cockpit)-close)<.02);
    assert.ok(toDoor(600-close)<.05);
    assert.equal(reach(0,A01.y,44100,0,1,16000,cockpit),16000);
    assert.equal(reach(12000,8000,-6000,0,1,16000,cockpit),16000);
    assert.equal(reach(56000,0,88000,0,-1,210000,cockpit),210000);
    assert.equal(reach(0,0,88000,0,-1,1000,cockpit),1000);
    const pier=reach(0,A01.y,44100,1,.05,4500,cockpit);
    assert.ok(pier>1800 && pier<3300,'outboard tower '+pier);
  }
}
for (const bay of [A01,B01]) {
  const gate=port.gatePose(bay.id);
  const toWorld = z => v(0,0,z).applyQuaternion(gate.quaternion)
    .add(gate.position).applyQuaternion(port.group.quaternion).add(port.posUniv);
  const rotation=port.group.quaternion.clone().multiply(gate.quaternion);
  for (const cockpit of [true,false]) {
    const nav = {pos:toWorld(-96),quat:rotation,vel:v(0,0,-410).applyQuaternion(rotation)};
    assert.ok(port.guardFlight(toWorld(230),nav,cockpit), 'failed to stop at '+bay.id);
    const resultingPosition=port.localPoint(nav.pos,v()).sub(gate.position).applyQuaternion(gate.quaternion.clone().invert());
    assert.ok(resultingPosition.z>(cockpit ? 12 : 62) && resultingPosition.z<115,
      bay.id+' camera at '+resultingPosition.toArray());
    assert.ok(nav.vel.length()<.1,'inward motion left after impact');
    nav.pos.copy(toWorld(300));
    assert.ok(!port.guardFlight(toWorld(225),nav,cockpit),'approach corridor blocked');
  }
}
console.log('Tianque / orbital frame, rotating habitat, freight, clearances and flight contact passed');
