import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { chunkSlots } from '../src/webgpu/world/chunk-bundle.js';
import { orderTerrain, takeCoveredGround } from '../src/webgpu/world/draw-groups.js';
import { Planet } from '../src/planet.js';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { MaterialBaker, PAGE, SIDE, ROW, RATIO, LIGHT_SIDE, bakeHorizon, pageCount } from '../src/terrain-material-pages.js';
import { TerrainPageCache, requestedPages, writePageTag } from '../src/webgpu/world/terrain-page-cache.js';
import { canonicalHomeBody } from './canonical-planet-fixture.js';

// Slot reuse may change offsets only. Visibility changes, nested passes
// and multiple draws of a mesh must never alias object uniforms.
{
  const owner = {}, batch = { capacity: 6 };
  const [a,b,c,d] = Array.from({length:4},()=>({geometry:{isStreamedGrid:true}}));
  const read = items => Array.from(chunkSlots(owner,batch,items).subarray(0,items.length));
  assert.deepEqual(read([a,b,c]),[0,1,2]);
  assert.deepEqual(read([c,{},b,a]),[2,3,1,0]);
  assert.deepEqual(read([c,a]),[1,0]);
  assert.deepEqual(read([d,b,c,a,a]).sort(),[0,1,2,3,4]);
  const prior = batch.slots.slice();
  chunkSlots(owner,{capacity:2},[b,a]);
  assert.deepEqual(batch.slots,prior);
}

// Only terrain in a contiguous pass may reorder. Transparent or
// grouped draws and separate explicit layers are barriers.
{
  const material = { userData: { wgslWorld: { terrainCaster: true } } };
  const tile = (z, renderOrder = 0) => ({ material, renderOrder,
    matrixWorld: new Matrix4().makeTranslation(0, 0, z) });
  const a = tile(-100), b = tile(-20), c = tile(-8), d = tile(-3, 1);
  const marker = { material: {} };
  const items = [a,b,marker,c,d], scratch = [];
  orderTerrain(items, { matrixWorldInverse: new Matrix4() }, scratch);
  assert.deepEqual(items,[b,a,marker,c,d]);
  assert.equal(scratch.length,0);
}

// In a rebased view only nearby opaque ground moves after plant depth.
{
  const grid = x => ({ geometry: { isStreamedGrid: true }, matrixWorld: new Matrix4().makeTranslation(x,0,0),
    material: { userData: { wgslWorld: { terrainCaster: true } } } });
  const eye = { matrixWorld: new Matrix4().makeTranslation(1000,0,0) };
  const a = grid(10), b = grid(1100), c = grid(1020), d = grid(1030);
  c.renderOrder = 1;
  d.material.userData.wgslWorld.terrainCaster = false;
  const items = [a,b,c,d];
  const plants = [{ userData: { vegetationKind: 'grassNear' }, material: { userData: { wgslWorld: {} } } }];
  assert.equal(takeCoveredGround(items, [], eye), null);
  d.material.userData.wgslWorld.state = { blend: 'alpha' };
  assert.equal(takeCoveredGround(items, plants, eye), null);
  assert.deepEqual(items,[a,b,c,d]);
  d.material.userData.wgslWorld.state = { blend: 'none' };
  assert.deepEqual(takeCoveredGround(items, plants, eye),[b]);
  assert.deepEqual(items,[a,c,d]);
}

const { spec, tuning } = canonicalHomeBody();
const planet = new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
const field = TerrainHeightField.fromSnapshot(planet.createGridSnapshot());
const baker = new MaterialBaker(field);
const eye = new Vector3(0.680532468164023, -0.262278011918867, 0.6841679649314705)
  .normalize().multiplyScalar(planet.R + 3200);
const count = pageCount(field.R);
const request = requestedPages(eye, count, true);
const coarse = request[0];
assert.equal(coarse.mip, 1);
// A leading point can reorder the fringe, never evict a page that would
// otherwise cover the eye or prefer finer pages over their parent mip.
const lead = eye.clone().add(new Vector3(700, 500, -700));
const moving = requestedPages(eye, count, true, lead);
assert.deepEqual(new Set(moving.map(p => p.key)), new Set(request.map(p => p.key)));
assert.equal(moving[0].key, coarse.key);
assert.notDeepEqual(moving.map(p => p.key), request.map(p => p.key));
assert.deepEqual(moving.map(p => p.mip), request.map(p => p.mip));
const base = { face: coarse.face, x: coarse.x*RATIO, y: coarse.y*RATIO, mip: 0 };
const a = baker.bake(base);
const east = baker.bake({ ...base, x: base.x + 1 });
const north = baker.bake({ ...base, y: base.y + 1 });
const parent = baker.bake(coarse);
// Check the light lattice separately from the colour gutters. Adjacent
// pages share both the first ray and its thousands-of-metres hinterland.
const next = baker.bake({ ...coarse, x: coarse.x + 1 });
for (let j = 0; j < SIDE; j++) {
  const k = 4*(j*ROW+3*SIDE);
  const border = k + (LIGHT_SIDE-1)*4;
  assert.deepEqual(parent.subarray(border,border+4), next.subarray(k,k+4));
}
const rays = new Uint8Array(8);
const relief = (x,y) => ({ x: x/10000, y: y/10000, z: 1, h: y===0 && x===12 ? 1207 : 0 });
bakeHorizon(relief,0,0,1000000,rays,0,4);
assert.equal(rays[0],180, '45 degree eastern skyline');
assert.ok(rays.slice(1).every(v=>v===0), 'open sky elsewhere');
bakeHorizon(relief,0,0,20000000,rays,0,4);
assert.equal(rays[0],13, 'same wall subtends a lower angle farther away');
const tag = new Uint8Array(4);
for (const x of [0,15,16,255,256,4096,65535]) for (const y of [0,16,912,61440,65535]) {
  writePageTag(tag,0,x,y,159);
  assert.equal(tag[3],160);
  assert.equal((x & 15) + 16*(tag[0] + (tag[2]&15)*256), x);
  assert.equal((y & 15) + 16*(tag[1] + (tag[2]>>4)*256), y);
}
const offset = (x, y, p, c) => 4*(y*ROW + p*SIDE + x) + c;
assert.deepEqual(a, new MaterialBaker(field).bake(base), 'generation order independent');
for (let p = 0; p < 3; p++) for (let c = 0; c < 4; c++) {
  for (let k = 0; k < SIDE; k++) for (let i = 0; i < 2; i++) {
    assert.equal(a[offset(PAGE+i,k,p,c)], east[offset(i,k,p,c)]);
    assert.equal(a[offset(k,PAGE+i,p,c)], north[offset(k,i,p,c)]);
  }
  for (let y = 0; y < PAGE/RATIO; y++) for (let x = 0; x < PAGE/RATIO; x++) {
    let sum = 0;
    for (let v = 1; v <= RATIO; v++) for (let u = 1; u <= RATIO; u++) {
      sum += a[offset(x*RATIO+u,y*RATIO+v,p,c)];
    }
    assert.ok(Math.abs(parent[offset(x+1,y+1,p,c)] - sum/(RATIO*RATIO)) <= 1, 'mip conserves material moments');
  }
}
const seam = requestedPages(new Vector3(1,0,1), count, true);
assert.deepEqual([...new Set(seam.map(p => p.face))].sort(), [0,4]);
assert.equal(new Set(seam.map(p => p.key)).size, seam.length);
assert.ok(seam.length <= 136);

const originalWorker = globalThis.Worker;
try {
  globalThis.Worker = class {
    postMessage({ page }) { this.page = page; }
    terminate() { this.closed = true; }
  };
  const cache = new TerrainPageCache(planet);
  const settle = () => {
    for (let i = 0; i < 200 && cache.busy; i++) {
      cache.worker.onmessage({ data: a });
      cache.update(eye);
    }
    assert.equal(cache.busy, null);
    assert.ok(cache.entries.size <= 160);
    assert.ok([...cache.wanted].every(key => cache.entries.has(key)));
    assert.equal(new Set([...cache.entries.values()].map(e => e.slot)).size, cache.entries.size);
  };
  cache.update(eye);
  const stale = cache.busy.key;
  eye.negate();
  cache.update(eye);
  settle();
  assert.ok(!cache.entries.has(stale), 'late response cannot occupy a slot on another hemisphere');
  eye.negate();
  cache.update(eye);
  settle();
  const version = cache.map.version;
  assert.equal(cache.map.userData.uploadRegions.version, version);
  const worker = cache.worker;
  cache.update(null);
  assert.equal(cache.entries.size, 0);
  assert.ok(worker.closed && !cache.map && cache.params.x === 0);
  cache.update(eye);
  cache.worker.onmessage({ data: null });
  assert.ok(cache.failed && !cache.map && cache.params.x === 0);
} finally {
  if (originalWorker) globalThis.Worker = originalWorker;
  else delete globalThis.Worker;
}
console.log('PASS: material mip energy, exact gutters, cross-face demand, bounded residency and stale worker rejection');
