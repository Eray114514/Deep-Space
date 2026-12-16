// Node tests use real shipping GLBs. An optional third entry exercises the
// unmodified Blender exporter, shared meshes, pivots, and nonuniform scales.
// blender -b --factory-startup --python-exit-code 1 --python tools/blender/geometry_fixture.py -- test-results/vg-fixture/bearing.glb
// node tools/geometrypagetest.js test-results/vg-fixture/bearing.glb
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { PerspectiveCamera } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { packGeometry } from './pack-geometry.js';
import { bakeHullGrid } from './bake-virtual-geometry.js';
import { buildHeightGrid } from '../src/ship-collision.js';
import { GeometryPages, contactGeometry, geometryAsset, makePageGeometry, restoreGrid } from '../src/geometry-pages.js';
import { geometryCatalog } from '../src/geometry-catalog.js';
import { assetParts } from '../src/asset-parts.js';
import { decodeGeometryPage } from '../src/geometry-page-codec.js';

const dir = new URL('../assets/virtual-geometry/', import.meta.url);
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  .register(() => ({ name: 'geometry-only', loadTexture: () => Promise.resolve(null) }));
const read = async url => {
  const b = await readFile(url);
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength);
};
const load = async url => {
  const { scene } = await loader.parseAsync(await read(url), '');
  const list = [];
  scene.updateMatrixWorld(true);
  scene.traverse(o => { if (o.isMesh) list.push(o); });
  return list;
};
const exact = (a,b) => assert.ok(a.constructor === b.constructor &&
  Buffer.from(a.buffer,a.byteOffset,a.byteLength).equals(Buffer.from(b.buffer,b.byteOffset,b.byteLength)));

// Fingerprint every ordered triangle, independent of vertex numbering and
// triangle order. Include winding. Check geometry only for the depth proxy.
function fingerprint(meshes, positionsOnly) {
  let sum = 0, xor = 0, count = 0;
  for (const g of meshes) {
    const hashes = new Int32Array(g.attributes.position.count);
    const names = positionsOnly ? ['position'] : Object.keys(g.attributes).sort();
    for (const name of names) {
      const a = g.attributes[name];
      const data = new Uint8Array(a.array.buffer, a.array.byteOffset, a.array.byteLength);
      const n = data.length / a.count;
      for (let i = 0; i < hashes.length; i++) {
        let v = hashes[i];
        for (let j = 0; j < n; j++) v = Math.imul(v ^ data[i*n+j], 16777619);
        hashes[i] = v;
      }
    }
    const ids = g.index.array;
    for (let i = 0; i < ids.length; i += 3) {
      const a = hashes[ids[i]], b = hashes[ids[i+1]], c = hashes[ids[i+2]];
      // Meshopt may cyclically rotate the three corners.
      const hash = (x,y,z) => (Math.imul(x,131) ^ Math.imul(y,47) ^ z);
      const t = Math.min(hash(a,b,c), hash(b,c,a), hash(c,a,b));
      sum += t;
      xor ^= t;
      count++;
    }
  }
  return { sum, xor, count };
}

const entries = [
  [new URL('../assets/halcyon/halcyon.glb', import.meta.url), { models: ['exterior', 'interior', 'cockpit'] }],
  [new URL('../assets/station/a01.glb', import.meta.url), { mode: 'parts', keepContact: true, tolerance: 4 }],
];
if (process.argv[2]) entries.push([pathToFileURL(process.argv[2]), { tolerance: .04 }]);
for (const [source, options] of entries) {
  const out = source === entries[2]?.[0] ? new URL('../test-results/vg-fixture/', import.meta.url) : dir;
  const report = await packGeometry(source, out, options);
  assert.ok(report.groups.length && report.residentBytes < report.originalBytes);
  assert.deepEqual(await packGeometry(source, out, options), report);
  const old = await load(source);
  if (source === entries[0][0]) {
    const { scene } = await loader.parseAsync(await read(source), '');
    const hull = scene.getObjectByName('exterior');
    const collider = await bakeHullGrid(scene, dir);
    const frozen = restoreGrid(await read(new URL(collider.file,dir)), collider);
    assert.deepEqual(frozen, buildHeightGrid(hull, { relativeTo: hull.parent }));
    assert.throws(() => restoreGrid(new ArrayBuffer(16), collider));
  }
  const root = await load(new URL(report.rootFile, out));
  assert.equal(root.length, old.length);
  const seen = new Set(), proxies = new Map(), cache = new GeometryPages();
  const unpack = async (info, base) => {
    const bytes = await read(new URL(info.file, out));
    assert.throws(() => decodeGeometryPage(bytes.slice(0, 8), info.layout, MeshoptDecoder, base));
    return makePageGeometry(decodeGeometryPage(bytes, info.layout, MeshoptDecoder, base));
  };
  for (const [i, mesh] of root.entries()) {
    const g = mesh.geometry, ref = old[i].geometry, key = g.userData.geometryPage;
    assert.equal(mesh.parent.name, old[i].parent.name);
    assert.equal(mesh.material.name, old[i].material.name);
    assert.deepEqual(mesh.matrixWorld.elements, old[i].matrixWorld.elements);
    if (key == null) continue;
    const group = report.groups[key];
    if (group.proxy && !proxies.has(key)) proxies.set(key, await unpack(group.proxy));
    cache.bind(mesh, { report, proxies });
    if (seen.has(key)) continue;
    seen.add(key);
    const base = Object.fromEntries(Object.entries(g.attributes).map(([name,a]) => [name,a.array]));
    const pieces = [g];
    for (const info of group.details) {
      assert.ok(info.upload <= cache.upload && info.error > 0 && info.volume[3] > 0);
      const fine = await unpack(info, base);
      if (group.additive) pieces.push(fine);
      else {
        exact(fine.index.array, ref.index.array);
        for (const [name, a] of Object.entries(ref.attributes)) {
          exact(fine.attributes[name].array,a.array);
          assert.equal(fine.attributes[name].normalized, a.normalized);
        }
      }
    }
    if (group.additive) {
      assert.deepEqual(fingerprint(pieces, false), fingerprint([ref], false));
      assert.deepEqual(fingerprint([contactGeometry(mesh)], true), fingerprint([ref], true));
    }
  }
  assert.equal(seen.size, report.groups.length);
  assert.equal(cache.pages.size, report.groups.reduce((n, g) => n + g.details.length, 0));
  console.log('Verified', report.rootFile, seen.size, 'groups in', root.length, 'meshes');
  if (out === dir) {
    // Refuse a stale root even when it has a valid length. Exercise a
    // server with no range support and independently chunked fallback.
    const demo = '/assets/demo.glb', fetch = globalThis.fetch, warn = console.warn;
    const bytes = await read(new URL(report.rootFile,out));
    const text = [];
    geometryCatalog[demo] = { ...report, enabled:true };
    assetParts[demo] = [{url:'first',size:2,offset:0},{url:'second',size:1,offset:2}];
    const parts = {first:[1,2],second:[3]};
    try {
      console.warn = (...args) => text.push(args.join(' '));
      const fetches = [];
      globalThis.fetch = async url => {
        fetches.push(url);
        if (parts[url]) return new Response(Uint8Array.from(parts[url]));
        if (url.endsWith(report.rootFile)) return new Response(bytes);
        return new Response(await read(new URL(url.split('/').pop(),out)));
      };
      const ok = await geometryAsset(demo);
      assert.equal(ok.report.dependency,report.dependency);
      assert.ok(!fetches.includes('first'));
      new Uint8Array(bytes)[0] ^= 1;
      const fallback = await geometryAsset(demo);
      assert.deepEqual([...new Uint8Array(fallback.bytes)], [1,2,3]);
      assert.match(text.join(' '), /Stale or corrupt/);
      parts.first = [1];
      await assert.rejects(geometryAsset(demo), /Incomplete asset part/);

      // Optional corruption must never replace a good parent. Recover
      // from the same manifest after a fresh request and GPU re-upload.
      const [entry] = cache.pages.values();
      const contents = await read(new URL(entry.info.file,out));
      cache.fetchPage = async () => new Response(contents.slice(0,8));
      await cache.request(entry);
      assert.equal(cache.stats.errors,1);
      assert.ok(!entry.geometry && !entry.ready);
      assert.ok(entry.retry > performance.now());
      for (const n of entry.instances) assert.equal(n.mesh.geometry,n.root);
      cache.fetchPage = async () => new Response(contents);
      const view = new PerspectiveCamera(65,1,.01,1e6);
      view.position.copy(entry.sphere.center);
      for (const other of cache.pages.values()) other.retry=Infinity;
      for (let i=0;i<2;i++) {
        await cache.request(entry);
        assert.ok(entry.ready);
        entry.retry = 0;
        cache.update(view,1080,1000+i);
        assert.ok(entry.geometry);
        for (const n of entry.instances) {
          if (entry.additive) assert.equal(n.child.geometry,entry.geometry);
          else assert.equal(n.mesh.geometry,entry.geometry);
        }
        cache.evict(entry);
        assert.equal(cache.bytes,0);
        for (const n of entry.instances) assert.equal(n.mesh.geometry,n.root);
      }
    } finally {
      globalThis.fetch = fetch;
      console.warn = warn;
      delete geometryCatalog[demo];
      delete assetParts[demo];
    }
    continue;
  }

  // Deliberately force the continuous ring through multiple independent
  // pages. Verify the coarse/fine boundary on each patch, then reconstruct
  // one entire casting, including UV splits, tangents and face orientation.
  const limit = 300000;
  const split = await packGeometry(source,out,{ tolerance:.04, minimum:1000, maxUpload:limit });
  assert.ok(split.groups.length>1);
  const patches = await load(new URL(split.rootFile,out));
  const complete = [], visited = new Map();
  function border(g) {
    const edges = new Map(), index = g.index.array;
    for (let i=0; i<index.length; i+=3) {
      for (let j=0; j<3; j++) {
        const a = index[i+j], b = index[i+(j+1)%3];
        const id = Math.min(a,b)*g.attributes.position.count + Math.max(a,b);
        if (edges.has(id)) edges.delete(id);
        else edges.set(id,[a,b]);
      }
    }
    const pos = n => g.attributes.position.array.slice(3*n,3*n+3).join(',');
    return Array.from(edges.values(),([a,b]) => pos(a)+'>'+pos(b)).sort();
  }
  for (const mesh of patches) {
    const g = mesh.geometry, key = g.userData.geometryPage;
    if (key == null) continue;
    visited.set(key,(visited.get(key) || 0)+1);
    if (visited.get(key)>1) continue;
    const info = split.groups[key].details[0];
    assert.ok(info.upload<=limit);
    const base = Object.fromEntries(Object.entries(g.attributes).map(([name,a]) => [name,a.array]));
    const fine = await unpack(info,base);
    assert.deepEqual(border(g),border(fine));
    complete.push(fine);
  }
  assert.equal(visited.size,split.groups.length);
  for (const instances of visited.values()) assert.equal(instances,120);
  const reference = old.find(m => m.material.name==='Satin');
  assert.deepEqual(fingerprint(complete,false),fingerprint([reference.geometry],false));
  console.log('Verified locked cuts on',complete.length,'pages across 120 scaled castings');

  // With room for only one copy, the previously visible casting remains
  // near but must yield to the newly exposed one across a 180 degree turn.
  const [page] = cache.pages.values();
  const second = [...page.instances][0].mesh;
  const left = second.clone(false), right = second.clone(false);
  left.position.set(0,0,-8);
  right.position.set(0,0,8);
  const tiny = new GeometryPages({limit:page.info.upload, fetchPage:async () =>
    new Response(await read(new URL(page.info.file,out)))});
  tiny.bind(left, {report});
  tiny.bind(right, {report:{...report,dependency:'second'}});
  const eye = new PerspectiveCamera(55,16/9,.01,1e6);
  const loadVisible = async t => {
    tiny.update(eye,1080,t);
    while (tiny.pending) await new Promise(resolve => setImmediate(resolve));
    tiny.update(eye,1080,t+1);
    assert.equal(tiny.stats.deferred,1);
    assert.equal(tiny.stats.peak,tiny.limit);
  };
  await loadVisible(1);
  assert.notEqual(left.geometry,second.geometry);
  assert.equal(right.geometry,second.geometry);
  eye.rotation.y = Math.PI;
  await loadVisible(1200);
  assert.equal(left.geometry,second.geometry);
  assert.notEqual(right.geometry,second.geometry);
  assert.equal(tiny.stats.evictions,1);
  assert.equal(page.instances.size, 120);
  const camera = new PerspectiveCamera(55, 16/9, .01, 1e6);
  camera.position.z = 20;
  const buffer = await read(new URL(page.info.file, out));
  let requests = 0, release;
  cache.fetchPage = async () => {
    requests++;
    return { ok: true, arrayBuffer: async () => new Promise(resolve => { release = () => resolve(buffer); }) };
  };
  cache.update(camera, 1080, 1000);
  await new Promise(resolve => setImmediate(resolve));
  cache.update(camera, 1080, 1100);
  assert.equal(requests, 1);
  for (const n of page.instances) assert.equal(n.mesh.geometry, n.root);
  release();
  while (cache.pending) await new Promise(resolve => setImmediate(resolve));
  cache.update(camera, 1080, 1200);
  assert.ok(page.geometry);
  for (const n of page.instances) assert.equal(n.mesh.geometry, page.geometry);
  camera.position.z = 1e5;
  cache.update(camera, 1080, 2000);
  assert.ok(page.geometry);
  cache.update(camera, 1080, 35000);
  assert.equal(cache.bytes, 0);
  for (const n of page.instances) assert.equal(n.mesh.geometry, n.root);
  camera.position.z = 2;
  cache.update(camera, 1080, 36000);
  await new Promise(resolve => setImmediate(resolve));
  for (const n of [...page.instances]) n.root.dispose();
  release();
  while (cache.pending) await new Promise(resolve => setImmediate(resolve));
  assert.equal(cache.pages.size, 0);
  assert.equal(page.ready, null);
  console.log('Verified shared residency, late arrivals, return cache and eviction');
}
