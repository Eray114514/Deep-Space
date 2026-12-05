// Real home-world soil under the captured meadow and forest. Revisit from a
// neighbouring stream anchor and compare bounded gameplay queries by identity.
import assert from 'node:assert/strict';
import { Vector3, Color, Group, Mesh, BoxGeometry } from 'three';
import { Planet } from '../src/planet.js';
import { SurfaceCells } from '../src/vegetation/surface-cells.js';
import { fieldFootprints, excludedRoot } from '../src/vegetation/plant-footprints.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

const {spec,tuning}=canonicalHomeBody();
const planet=new Planet({...spec,tuning,posUniv:new Vector3(),deferRoots:true});
planet.flora={grassTint:new Color(1,1,1)};
const data=[];
for (const wood of [false,true]) {
  const normal=(wood ? new Vector3(0.7340454700367439,-0.2613807969566355,0.6267833173440799)
    : new Vector3(853474.9674566303,-197711.81489069137,820468.3361982373)).normalize();
  const point=normal.clone().multiplyScalar(planet.R+planet.height(normal,planet.fullMaxFreq));
  const radius=wood ? 140 : 20;
  const field=new SurfaceCells(wood,wood ? 700 : 78);
  // Each visit is a standing one. Two builds a moment apart would otherwise
  // read as a flight, and a field in flight is centred ahead of the camera.
  const build=p=>{field.lastGround=null;field.update(planet,p,Infinity);fieldFootprints(field);};
  const query=()=>field.nearby(point,radius,Number(wood),1);
  build(point);
  const first=query();
  assert.ok(first.length>30);
  const errors=first.map(p=>{
    const height=planet.height(p.root.clone().normalize(),planet.fullMaxFreq);
    return Math.abs(p.root.length()-planet.R-height+(wood ? 0.25 : 0));
  }).sort((a,b)=>a-b);
  assert.ok(errors.at(-1)<(wood ? 0.001 : 0.04),'Root contact on the home-world fixture');
  const east=new Vector3(-normal.z,0,normal.x).normalize();
  build(point.clone().addScaledVector(east,wood ? 315 : 22));
  const second=new Map(query().map(p=>[p.id,p]));
  assert.equal(first.length,second.size);
  const maxRebase=Math.max(...first.map(p=>p.root.distanceTo(second.get(p.id).root)));
  assert.ok(maxRebase<0.002);
  data.push({kind:wood ? 'trees' : 'tufts',samples:errors.length,medianContactM:errors[errors.length>>1],
    p95ContactM:errors[Math.floor(0.95*errors.length)],maxContactM:errors.at(-1),maxRebaseM:maxRebase});
}
planet.dispose();
const city=new Group(); city.position.y=1000000;
const lot={planet:{civilizationSite:{anchor:'surface'},civilizationVisual:city},origin:city.position,radius:100,revision:0};
fieldFootprints(lot);
assert.equal(lot.boxCount,0);
const tower=new Mesh(new BoxGeometry(12,300,6)); tower.position.set(12,150,0); tower.rotation.y=0.76;
city.add(tower); fieldFootprints(lot);
assert.equal(lot.boxCount,1);
assert.ok(excludedRoot(lot.boxData,lot.boxCount,new Vector3(12,0,0),0));
assert.ok(!excludedRoot(lot.boxData,lot.boxCount,new Vector3(0,0,0),0));
tower.geometry.dispose(); tower.material.dispose();
console.log(JSON.stringify(data,null,2));
