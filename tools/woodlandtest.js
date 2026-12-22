// node tools/woodlandtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Grove, START, WIDTH, SIDE, grassStand, undergrowth } from '../src/vegetation/grove.js';
import { RootBanks, Drift } from '../src/vegetation/forest-details.js';
import { blowdown, forestRelief } from '../src/vegetation/woodland-pattern.js';
import { KINDS } from '../src/vegetation/tree-country.js';
import { vistaAxis } from '../src/vegetation/cell-sampling.js';
import { logSupport } from '../src/rock-placement.js';
import { weatherFilm } from '../src/weather/precipitation.js';

const V = THREE.Vector3;
const up = new V(0,1,0), eye = new V(0,1200000,0);
const collar = [-1.5,0,.45,.6,1].map(y => Array.from({ length:24 }, (_,i) => {
  const a = i*Math.PI/12, r = .47+Math.max(0,1-y)*(.4+.16*Math.cos(5*a));
  return [r*Math.cos(a),y,r*Math.sin(a)];
}));
const tree = { root:eye.clone().addScaledVector(up,-.25), up, species:0, variation:.8, height:1, width:1, yaw:1.73 };
const planet = {
  group:new THREE.Group(), R:eye.y, seaLevel:-20, intSeed:12904, fullMaxFreq:1,
  flora:{ trees:{ entries:[{ collar, kind:KINDS.indexOf('spruce'), height:32, width:10, trunkRadius:.47, bark:'pine', barkLayer:4 }] } },
  height:()=>0, landT:()=>.1, woodlandCover:()=>.83, landMoisture:()=>.51,
  lod:{ renderedRadiusAt(q,hit) { hit.normal.copy(q); hit.cellSize = 1; return eye.y; } },
};
const chart = { u:new V(1/1024,0,0),v:new V(0,0,1/1024),x:0,y:0,
  map:{ image:{ data:new Uint8Array(WIDTH*WIDTH*3) } } };
const data = chart.map.image.data;
const f = { planet };
const forest = { planet,field:{ cells:[{}],nearby:()=>[tree] }, density:1 };
const grove = new Grove();
const paint = () => grove.paint(chart,f,forest,[],eye);
const bed = p => Array.from(grove.sample(p,new Float32Array(4)));
const at = (x,z) => new V(x,eye.y,z);
paint();
// Both extremes occur across broad adjacent patches of the same planet.
let lawns = 0, drifts = 0;
for (let x=-500; x<500; x+=10) for (let z=-500; z<500; z+=10) {
  const block = [[0,0],[10,0],[0,10],[10,10]].map(([a,b])=>grassStand(x+a,eye.y,z+b,planet.intSeed));
  if (block.every(f=>f===1)) lawns++;
  if (block.every(f=>f===0)) drifts++;
}
assert.ok(lawns > 500 && drifts > 500);
const initial = data.slice();
const orig = bed(eye);
assert.ok(orig[0]>.92 && orig[1]>.62 && orig[2]<.01 && orig[3]>.85);
assert.ok(grove.conifer(eye)>.86);
assert.equal(data.slice(0,START).some(Boolean),false);
assert.ok(undergrowth(grove,eye,'lady_fern') > undergrowth(grove,eye,'field_poppy'));
const oldTile = grove.tiles.values().next().value;
chart.x = -8/1024;
paint();
assert.ok([...grove.tiles.values()].includes(oldTile));
assert.deepEqual(bed(eye),orig);
chart.x = 0;
paint();
assert.deepEqual(data,initial);
assert.deepEqual(bed(at(66,66)),[0,0,0,0]);
const tileCount = (SIDE/16)**2;
assert.equal(grove.tiles.size,tileCount);
assert.equal(grove.samples.size,17*17);
assert.equal(vistaAxis(planet,up,0,1),null);
const slope = { R:1200000, seaLevel:0, fullMaxFreq:1, height:q=>100-q.z*160000 };
const view = vistaAxis(slope,up,100,1);
assert.ok(view.along.z>.99);
assert.ok(Math.abs(view.across.dot(view.along))<1e-8);
assert.equal(vistaAxis(slope,up,100,2),null);
const box = { centre:at(12,5), x:new V(1,0,0), z:new V(0,0,1), hw:4, hd:3 };
f.camp = [box];
paint();
assert.equal(grove.prints.length,0);
box.entrance = true;
paint();
assert.equal(grove.prints.length,6);
assert.ok(bed(at(12,9))[2]>.82);
assert.ok(bed(at(12,13))[2]>.6);
assert.ok(bed(at(12,2))[1]>.64);
assert.ok(undergrowth(grove,at(12,9),'lady_fern') < .09);
f.camp = [];
paint();
assert.equal(grove.prints.length,0);
assert.deepEqual(data,initial);
const log = { asset:{ about:{ size:[4,1,.65] } }, quaternion:new THREE.Quaternion(), scale:1, root:at(1,.1) };
assert.ok(grove.intersectsTrunk(log));
log.root = at(1,2);
assert.ok(!grove.intersectsTrunk(log));
const roots = new RootBanks();
roots.update(grove,at(3,0),0);
assert.equal(roots.visible,1);
assert.ok(roots.contact.length > 10);
const geometry = roots.mesh.geometry;
const edge = tree.contacts.filter(c=>!c.height);
assert.equal(edge.length,24);
assert.ok(edge.every(c=>Math.abs(c.p.y-eye.y)<1e-5));
assert.ok(geometry.attributes.position.array.every(Number.isFinite));
assert.ok(geometry.index.array.every(i=>i<geometry.attributes.position.count));
assert.ok(roots.lift(roots.contact[0].p) > 0);
assert.equal(roots.lift(at(3,9)),0);
const drift = new Drift(planet,eye);
const floor = { origin:eye,centre:new V(),u:new V(1,0,0),tiles:[{ leaves:[{ point:eye,seed:123 }] }] };
drift.draw(floor,grove,planet.lod);
assert.ok(drift.meshes.some(m=>m.count > 0));
floor.tiles[0].leaves = edge.map(({p,column})=>({ point:p,seed:column,bank:true }));
drift.draw(floor,grove,planet.lod);
// the last mesh holds the needles, the others a kind of leaf each
assert.equal(drift.meshes.slice(0,-1).reduce((n,m)=>n+m.count,0),edge.length*5);
assert.ok(drift.meshes.every(m=>m.instanceMatrix.array.every(Number.isFinite)));
const dry = roots.mesh.material.color.r, dryLeaves = drift.materials.map(m=>m.color.r);
const film = weatherFilm.uFilm.value;
const initialWater = film.x;
film.x = 1;
roots.update(grove,at(3,0),0);
drift.draw(floor,grove,planet.lod);
assert.ok(roots.mesh.material.color.r < dry && roots.mesh.material.roughness < .5);
assert.ok(drift.materials.every((m,i)=>m.color.r < dryLeaves[i] && m.roughness < .5));
film.x = initialWater;
roots.update(grove,at(3,0),0);
assert.equal(roots.mesh.material.color.r,dry);
drift.clear();
roots.clear();
assert.equal(planet.group.children.length,0);

// Contact samples must follow the terrain, even on the downhill side.
planet.lod.renderedRadiusAt = (q,hit) => {
  hit.normal.set(-.31,1,.05).normalize();
  return eye.y/(q.y-.31*q.x+.05*q.z);
};
paint();
const slopeEdge = tree.contacts.filter(c=>!c.height);
assert.equal(slopeEdge.length,24);
assert.ok(slopeEdge.every(({p})=>Math.abs(p.y-eye.y-.31*p.x+.05*p.z)<1e-5));

assert.equal(logSupport([0,2,4,6,8],.5),null);
assert.equal(logSupport([0,.1,2,.1,0],.5),null);
assert.ok(logSupport([1.2,1.3,1.4,1.5,1.6],.5));
assert.ok(logSupport([.2,.18,-.21,-.5,-.4,-.3,-.08,.12,.17],.5,0)?.bridge);
assert.equal(logSupport([-.2,-.25,-.3,-.2,-.21],.5,0),null);
let accepted = 0;
for (let i=0; i<512; i++) {
  const x = i*13.7, y = 543.3, z = -i*.65;
  const storm = blowdown(x,y,z,22);
  assert.ok(storm>=0 && storm<=1);
  const relief = forestRelief(x,y,z,22);
  assert.ok(Math.abs(relief) <= .16);
  const profile = Array.from({length:9},(_,j)=>forestRelief(x+j*.5,y,z,22)+j*.05);
  const seat = logSupport(profile,.5);
  if (!seat) continue;
  accepted++;
  assert.ok(profile.every((h,j)=>h <= seat.height+seat.grade*.5*(j-4)+1e-8));
}
assert.ok(accepted>450);
console.log('PASS: stable forest tiles, canopy, camp, litter, root support and',accepted,'supported log profiles');
