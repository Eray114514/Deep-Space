import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { SurfaceCells, CELL_FLOATS } from '../src/vegetation/surface-cells.js';
import { aggregateCanopy } from '../src/vegetation/canopy-sampling.js';
import { CanopyAtlas } from '../src/vegetation/canopy-atlas.js';
import { RAIN_STEPS } from '../src/vegetation/cell-sampling.js';
import { STOREY_CUTS, STOREY_FIRST } from '../src/vegetation/tree-country.js';

const entries = [0,1,2,3].map(kind => ({
  kind, stages:7, variants:1, tone:kind/4, width:13+kind, height:18+kind*4,
}));
const f = new SurfaceCells(true,4400);
const p = f.planet = { type:'lush', R:640000, terrainMaterial:{userData:{wgslWorld:{}}},
  flora:{trees:{entries}} };
const desc = p.terrainMaterial.userData.wgslWorld;
const centre = new Vector3(0,0,p.R);
f.origin.copy(centre);
f.publishedAnchor = centre.clone();
f.ground = centre.clone();
f.camera = centre.clone();
f.distances = [0];
f.cells = [{seed:0xffe00005}];
const d = f.data = new Float32Array(CELL_FLOATS);
const words = new Uint32Array(d.buffer);
words[3] = f.cells[0].seed;
words[7] = words[11] = 0xffffffff;
d[4] = d[9] = 96;
d[15] = 0.62;
d[18] = 1;
d[19] = 0.85;
d[21] = 0.3;
d[22] = 0.5;
d[23] = 0.75;
const params = { cells:d, entries, density:1.2, size:32, pitch:12, u:[1/12,0,0,8], v:[0,1/12,0,8] };
const generated = aggregateCanopy(params);
const actual = f.nearby(centre,250,1,params.density);
assert.ok(actual.length > 10);
assert.equal(generated.planted, actual.length);
assert.deepEqual(aggregateCanopy(params), generated);
for (const {root} of actual) {
  const x = 8+Math.floor(root.x/12), y = 8+Math.floor(root.y/12);
  const i = 4*(32*y+x);
  assert.ok(generated.pixels[i] && generated.pixels[i+1]);
}
assert.equal(generated.pixels[4*(32*20+20)],0);
assert.ok(aggregateCanopy({...params, entries:entries.map(e=>({...e,height:e.height/2}))})
  .pixels.some((v,i)=>i%4===1 && v<generated.pixels[i]));
const boxes = new Float32Array([48,48,0,200,1,0,0,60,0,1,0,60]);
assert.equal(aggregateCanopy({...params,boxes,count:1}).planted,0);
assert.equal(aggregateCanopy({...params,density:0}).planted,0);

// Fully tropical lanes must use the rain palette and preserve stage widths.
const tropical = d.slice();
// all of its places the rainforest's, each storey with the first of its kinds alone (tree-country.js)
tropical[23] = RAIN_STEPS + STOREY_CUTS.flat().reduce((sum,[bit,parts])=>sum+parts*2**bit,0);
const rainforest = STOREY_FIRST.map((kind,i)=>({...entries[i], kind, width:24}));
const wet = aggregateCanopy({...params,cells:tropical,entries:[...entries,...rainforest]});
assert.equal(wet.planted,generated.planted);
assert.ok(wet.pixels.every((v,i)=>i%4!==3 || v===wet.pixels[i-3]));
assert.ok(wet.pixels.some((v,i)=>i%4===0 && v>generated.pixels[i]));
assert.ok(generated.pixels.every((v,i)=>i%4!==3 || !v));

// No cold partial field or stale worker answer may cover the destination.
const jobs = [];
const worker = { postMessage: job => jobs.push(job), terminate() { this.stopped = true; } };
const atlas = new CanopyAtlas(()=>worker);
f.initial = true;
atlas.update(f,1.2,0);
assert.equal(jobs.length,0);
f.initial = false;
atlas.update(f,1.2,0);
atlas.update(f,1.2,1200);
assert.equal(jobs.length,1);
assert.equal(new Uint32Array(jobs[0].cells.buffer)[3], f.cells[0].seed);
worker.onmessage({data:aggregateCanopy(jobs[0])});
assert.equal(desc.stands,atlas);
assert.equal(atlas.planted,actual.length);
const map = atlas.map;
const before = map.image.data;
f.ground.x = f.publishedAnchor.x = 600;
atlas.update(f,1.2,1600);
assert.equal(jobs.length,2);
worker.onmessage({data:aggregateCanopy(jobs[1])});
assert.equal(atlas.map,map);
const after = map.image.data;
// A 600 m pan only shifts the window by 30 texels.
for (let i=0;i<before.length;i++) if (before[i]) assert.equal(before[i],after[i-30*4]);
f.ground.x = f.publishedAnchor.x = 1400;
atlas.update(f,1.2,3000);
f.ground.x = 12000;
worker.onmessage({data:aggregateCanopy(jobs[2])});
assert.equal(map.image.data,after);
atlas.clear();
worker.onmessage({data:generated});
assert.ok(worker.stopped && !desc.stands && !atlas.map);
// A tree that cannot be named is left out by itself, and said once.
const odd = d.slice(); odd[19] = NaN;
const lame = aggregateCanopy({...params,cells:odd,entries:entries.map(e=>({...e,variants:3}))});
assert.ok(lame.stray && lame.planted < generated.planted && lame.pixels.every(Number.isFinite));
assert.equal(generated.stray,null);

// A thread that breaks down is replaced, after a longer wait each time.
f.ground.copy(f.publishedAnchor);
const made = [], warn = console.warn; console.warn = () => {};
const brittle = new CanopyAtlas(()=>{ const w = { postMessage(job) { this.job = job; }, terminate() {} }; made.push(w); return w; });
brittle.update(f,1.2,10000); made[0].onerror({ message:'broke' });
assert.ok(!brittle.pending && !brittle.failed);
brittle.update(f,1.2,11000); assert.equal(made.length,1);
brittle.update(f,1.2,12100); assert.equal(made.length,2);
made[1].onerror({ message:'broke' });
brittle.update(f,1.2,14200); assert.equal(made.length,2);
brittle.update(f,1.2,16200); assert.equal(made.length,3);
made[2].onmessage({ data:aggregateCanopy(made[2].job) });
assert.ok(brittle.map && desc.stands === brittle && !brittle.fails);
brittle.clear(); console.warn = warn;
const fallback = new CanopyAtlas(()=>{throw Error('Worker unavailable');});
f.ground.copy(f.publishedAnchor);
fallback.update(f,1.2,4000);
assert.ok(fallback.failed && !desc.stands && !fallback.map);
console.log('Canopy planting parity, colour/height moments, clearings, rebase and cancellation passed.');
