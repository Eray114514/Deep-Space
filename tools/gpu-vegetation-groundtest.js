// Real home-world soil under the captured meadow and forest. Revisit from a
// neighbouring stream anchor and compare bounded gameplay queries by identity.
import assert from 'node:assert/strict';
import { Vector3, Color, Group, Mesh, BoxGeometry } from 'three';
import { Planet } from '../src/planet.js';
import { CELL_FLOATS, SurfaceCells, discover } from '../src/vegetation/surface-cells.js';
import { createTreeProducer } from '../src/vegetation/tree-producer.js';
import { TreePrefetch } from '../src/vegetation/tree-prefetch.js';
import { fieldFootprints, excludedRoot } from '../src/vegetation/plant-footprints.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

const {spec,tuning}=canonicalHomeBody();
const planet=new Planet({...spec,tuning,posUniv:new Vector3(),deferRoots:true});
planet.flora={grassTint:new Color(1,1,1)};
// The height of a place is a sum over the streams and ridges round it, and which
// of them comes first depends on where was asked before: the last bit may differ.
function sameNumbers(a,b) {
  assert.equal(a.length,b.length);
  for (let i=0;i<a.length;i++) assert.ok(Object.is(a[i],b[i]) || Math.abs(a[i]-b[i])<1e-4,`value ${i}: ${a[i]} against ${b[i]}`);
}
function sameCells(a,b) {
  assert.deepEqual(a.cells.map(c=>c.seed),b.cells.map(c=>c.seed));
  sameNumbers(a.data,b.data);
}
// Two cells directly under the camera. The farther cell has a tall
// opposite corner and a root correction. Its trees must survive even
// when the ship is well above the near tier's range over the first cell.
{
  const field=new SurfaceCells(true,3800);
  field.origin.set(0,10000,0);
  field.data=new Float32Array(2*CELL_FLOATS);
  field.data[CELL_FLOATS+5]=50;
  field.data[CELL_FLOATS+9]=130;
  field.data[CELL_FLOATS+13]=60;
  field.contact=new Float32Array(1+2*field.stride**2);
  field.contact[0]=2;
  field.contact[field.contact.length-1]=120;
  const camera=new Vector3(0,10420,0);
  assert.ok(field.abovePlantRange(1,camera,70));
  assert.ok(!field.abovePlantRange(2,camera,70));
  assert.ok(field.abovePlantRange(1,camera,70));
  assert.ok(!field.outsideNearTrees(2,camera,70));
  field.data[CELL_FLOATS]=880;
  field.revision++;
  assert.ok(!field.abovePlantRange(2,camera,70));
  assert.ok(field.outsideNearTrees(2,camera,70));
  assert.ok(!field.outsideNearTrees(2,camera,850));
  camera.x=880;
  assert.ok(!field.outsideNearTrees(2,camera,70));
  field.contact.fill(0);
  field.soilRevision++;
  assert.ok(field.outsideNearTrees(2,camera,70));
  camera.x=0;
  camera.y=14700;
  assert.ok(field.abovePlantRange(2,camera,950));
  field.data[1]=4650;
  field.revision++;
  assert.ok(!field.abovePlantRange(1,camera,70));
}
{
  // A forward-predicted anchor can put nearby shadow casters late in the list.
  const field=new SurfaceCells(true,3800);
  field.origin.set(0,10000,0);
  field.planet={R:10000};
  field.cells=[{},{}];
  field.distances=[0,2900];
  field.publishedAnchor=field.origin.clone();
  field.data=new Float32Array(2*CELL_FLOATS);
  field.contact=new Float32Array(1);
  const camera=field.origin.clone();
  assert.equal(field.shadowPrefix(camera,1500),1);
  field.publishedAnchor.set(1700,9854,0);
  assert.equal(field.shadowPrefix(camera,1500),2);
  camera.y=13000;
  assert.equal(field.shadowPrefix(camera,1500),0);
}
{
  // A soil-only publication can lift an otherwise unreachable grass root.
  const field=new SurfaceCells(false,84);
  field.stride=30;
  field.origin.set(0,10000,0);
  field.data=new Float32Array(2*CELL_FLOATS);
  field.contact=new Float32Array(1+2*49);
  field.contact[0]=2;
  const camera=new Vector3(0,10075,0);
  assert.ok(field.abovePlantRange(2,camera,46.6));
  field.contact[98]=32;
  field.soilRevision++;
  assert.ok(!field.abovePlantRange(2,camera,46.6));
  assert.ok(field.abovePlantRange(1,camera,46.6));
}
const data=[];
// Flight prefetch must preserve both shrub placement and the per-lane
// heights of every occupied root, including empty cells between patches.
{
  const eye = new Vector3(853474.9674566303,-197711.81489069137,820468.3361982373);
  const sync = new SurfaceCells(false,520,true);
  const streamed = new SurfaceCells(false,520,true);
  streamed.shrubDensity = sync.shrubDensity = 1.75;
  sync.update(planet,eye,Infinity);
  streamed.update(planet,eye,0);
  assert.ok(streamed.job.scan && !streamed.job.plan);
  let discovery;
  do { discovery = streamed.job.scan.next(); } while (!discovery.done);
  streamed.job.scan = null;
  streamed.job.plan = discovery.value;
  assert.deepEqual(streamed.job.plan,discover(streamed.anchor.clone().normalize(),planet,streamed.size,streamed.radius+180));
  const replies=[];
  let produce;
  const worker = {
    postMessage(message) {
      const batch = structuredClone(message);
      if (batch.snapshot) produce = createTreeProducer(batch);
      else replies.push(structuredClone(produce(batch)));
    },
    terminate() {},
  };
  const pool = new TreePrefetch(streamed,planet,()=>worker);
  pool.pump(streamed.job,Infinity);
  while (replies.length) worker.onmessage({data:replies.shift()});
  assert.ok(streamed.cache.size>100 && sync.contact.length>1);
  streamed.update(planet,eye,Infinity);
  sameCells(streamed,sync);
  sameNumbers(streamed.contact,sync.contact);
  pool.stop();
}
// An incremental wide meadow must finish in exactly the same order as
// the synchronous discovery, including the distance tiebreaks.
{
  const eye = new Vector3(853474.9674566303,-197711.81489069137,820468.3361982373);
  const wide = new SurfaceCells(false,230);
  wide.contactReach = 0;
  wide.update(planet,eye,Infinity);
  const staged = new SurfaceCells(false,230);
  staged.contactReach = 0;
  staged.update(planet,eye,0,true);
  assert.ok(staged.job.scan && !staged.cells.length);
  staged.update(planet,eye,Infinity,true);
  sameCells(staged,wide);
  const records = new Set(staged.grassPlan);
  const old = staged.cache;
  for (let i=1;i<=wide.cache.size;i++) old.set(-i,null);
  staged.lastGround = null;
  staged.update(planet,eye.clone().setY(eye.y + 80),Infinity);
  assert.notEqual(staged.cache,old);
  assert.ok(!staged.cache.has(-1));
  assert.ok(staged.grassPlan.filter(cell=>records.has(cell)).length>0.95*records.size);
  assert.deepEqual(staged.grassPlan,discover(staged.anchor.clone().normalize(),planet,staged.size,staged.radius+36));
  wide.lastGround = null;
  eye.y += 80;
  wide.update(planet,eye,0);
  assert.ok(wide.job.scan);
  const plan = discover(wide.anchor.clone().normalize(),planet,wide.size,wide.radius+36);
  let result;
  do { result = wide.job.scan.next(); } while (!result.done);
  assert.deepEqual(result.value,plan);
  assert.deepEqual([...staged.cache.keys()],plan.map(c=>c.key));
  wide.job.scan=null;
  wide.job.plan=plan;
  wide.update(planet,eye,Infinity);
  sameCells(staged,wide);
}
for (const wood of [false,true]) {
  const normal=(wood ? new Vector3(0.642321,0.336336,0.688696)
    : new Vector3(853474.9674566303,-197711.81489069137,820468.3361982373)).normalize();
  const point=normal.clone().multiplyScalar(planet.R+planet.height(normal,planet.fullMaxFreq));
  const radius=wood ? 140 : 20;
  if (wood) {
    const kinds=[[5,1,1],[1,1,4],[1,3,1],[2,1,2]].map(share=>({share}));
    planet.flora.trees={kinds,rain:true,entries:kinds.map((_,kind)=>({kind,stages:7,variants:1}))};
  }
  const field=new SurfaceCells(wood,wood ? 700 : 78);
  // Each visit is a standing one. Two builds a moment apart would otherwise
  // read as a flight, and a field in flight is centred ahead of the camera.
  const build=p=>{field.lastGround=null;field.update(planet,p,Infinity);fieldFootprints(field);};
  const query=()=>field.nearby(point,radius,Number(wood),1);
  build(point);
  const first=query();
  assert.ok(first.length>30);
  if (wood) {
    // A turn beside a slope can bring a crown back into range without
    // changing the grid. No query may reject a real root in that radius.
    for (const height of [0,90,220,470]) for (const drift of [-180,0,180]) {
      const eye = point.clone().addScaledVector(normal,height);
      eye.x += drift;
      const nearest = Math.min(...first.map(tree=>tree.root.distanceTo(eye)));
      assert.ok(!field.outsideNearTrees(field.cells.length,eye,nearest));
    }
    // Simulate the worker boundary, including the structured clone of grove
    // bits in float slots, and compare the resulting draws and exact roots.
    const streamed=new SurfaceCells(true,field.radius);
    streamed.rootDensity=1.24;
    streamed.update(planet,point,0);
    const plan=discover(point.clone().normalize(),planet,streamed.size,field.radius+560);
    let sample;
    const replies=[];
    const worker={
      postMessage(message) {
        const batch=structuredClone(message);
        if (batch.snapshot) sample=createTreeProducer(batch);
        else replies.push(structuredClone(sample(batch)));
      },
      terminate() { this.closed=true; },
    };
    const pool=new TreePrefetch(streamed,planet,()=>worker);
    pool.pump(streamed.job,1356);
    assert.ok(replies.length>1);
    while (replies.length) worker.onmessage({data:replies.shift()});
    assert.equal(streamed.cache.size,plan.length-8);
    streamed.update(planet,point,Infinity);
    fieldFootprints(streamed);
    sameCells(streamed,field);
    for (const density of [1,streamed.rootDensity]) {
      assert.deepEqual(streamed.nearby(point,500,1,density),field.nearby(point,500,1,density));
    }
    assert.ok(streamed.contact.filter(Boolean).length<field.contact.filter(Boolean).length);
    // A replacement field may take several frames to plan. Neither a partial
    // ring nor a second cube face may change the draw order or the old field.
    const edge=new Vector3(1,-1,1).normalize().multiplyScalar(planet.R);
    const resident=streamed.cells;
    streamed.lastGround=null;
    streamed.anchor.copy(edge).multiplyScalar(1-400/planet.R);
    streamed.update(planet,edge,0);
    const scan=streamed.job.scan;
    let next, steps=0;
    do {
      next=scan.next();
      steps++;
      assert.equal(streamed.cells,resident);
    } while (!next.done);
    assert.ok(steps>2);
    const expected=discover(streamed.anchor.clone().normalize(),planet,streamed.size,field.radius+560);
    assert.equal(new Set(expected.map(c=>c.face)).size,3);
    assert.deepEqual(next.value,expected);
    streamed.cache.clear();
    streamed.job={plan,index:0};
    pool.pump(streamed.job,1356);
    streamed.job=null;
    while (replies.length) worker.onmessage({data:replies.shift()});
    assert.equal(streamed.cache.size,0);
    streamed.job={plan,index:0};
    streamed.update(planet,point.clone().negate(),0);
    assert.notEqual(streamed.job.plan,plan);
    assert.equal(streamed.cells.length,0);
    worker.onmessageerror();
    assert.ok(worker.closed);
  }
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
