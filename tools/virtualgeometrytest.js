import assert from 'node:assert/strict';
import { BufferGeometry, Float32BufferAttribute, Mesh, PerspectiveCamera, TorusGeometry, Vector3 } from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { bakeClusters } from './bake-virtual-geometry.js';
import { clusterCandidate, clusterKey, clusterWords, panelMetrics, unpackClusters } from '../src/geometry-clusters.js';
import { clusterView, fullyInside } from '../src/webgpu/world/rigid-clusters.js';

// The narrow return shares an edge with a 10 m² panel. A second panel at
// the same position with split vertices belongs to a different UV chart.
const panel = new BufferGeometry();
panel.setAttribute('position', new Float32BufferAttribute([
  0,0,0, 10,0,0, 0,2,0, 1,2,0, 0,0,0, 1,0,0, 0,0,1,
],3));
panel.setIndex([0,1,2, 1,3,2, 4,5,6]);
const {panels, area, top} = panelMetrics(panel);
assert.deepEqual(Array.from(panels, id=>area[id]), [11,11,.5]);
assert.deepEqual(Array.from(panels, id=>top[id]), [2,2,0]);

// A model unknown to either asset loader, including an open UV seam.
const mesh = new Mesh(new TorusGeometry(5, 0.3, 128, 256));
const g = mesh.geometry;
assert.ok(clusterCandidate(mesh));
const key = await clusterKey(g);
const original = g.index.array.slice();
const { bytes, clusters, triangles, coarse } = await bakeClusters(g);
assert.ok(clusters > 1 && coarse < triangles);
assert.deepEqual(g.index.array, original);
assert.equal(await clusterKey(g), key);
assert.deepEqual((await bakeClusters(g)).bytes, bytes);
await MeshoptDecoder.ready;
const page = Uint8Array.from(bytes).buffer;
const { records, indices } = unpackClusters(page, g, MeshoptDecoder);
const floats = new Float32Array(records.buffer, records.byteOffset, records.length);
const order = data => {
  const keys = [];
  for (let i = 0; i < data.length; i += 3) keys.push(data[i] + ',' + data[i+1] + ',' + data[i+2]);
  return keys.sort();
};
const full = [], point = new Vector3(), centre = new Vector3();
let threeLevels = 0;
for (let k = 0; k < records.length; k += clusterWords) {
  centre.fromArray(floats, k);
  const start = records[k+4], end = start + records[k+5];
  const fine = indices.subarray(start, end);
  full.push(...fine);
  for (const id of fine) {
    point.fromBufferAttribute(g.attributes.position, id);
    assert.ok(point.distanceTo(centre) <= floats[k+3]);
  }
  if (records[k+6] && records[k+8]) threeLevels++;
  const boundary = stream => {
    const edges = new Set();
    for (let j = 0; j < stream.length; j++) {
      const a = stream[j], b = stream[j % 3 === 2 ? j-2 : j+1];
      if (!edges.delete(b + ',' + a)) edges.add(a + ',' + b);
    }
    return edges;
  };
  let offset = end;
  for (const slot of [6, 8]) {
    if (!records[k+slot]) continue;
    const low = indices.subarray(offset, offset + records[k+slot]);
    assert.deepEqual(boundary(low), boundary(fine), 'Mixed-resolution boundary changed');
    assert.ok(low.every(index => fine.includes(index)));
    offset += low.length;
  }
}
assert.ok(threeLevels > 0);
assert.deepEqual(order(full), order(original));
assert.throws(() => unpackClusters(page.slice(0, 20), g, MeshoptDecoder));
records[4] = indices.length;
assert.throws(() => unpackClusters(page, g, MeshoptDecoder), /range/);
g.attributes.position.array[0] += 1;
assert.notEqual(await clusterKey(g), key);

const camera = new PerspectiveCamera(65, 16/9, 0.1, 2000);
mesh.position.z = -60;
mesh.rotation.y = 1.24;
mesh.scale.set(1, 2, 0.5);
mesh.updateMatrixWorld();
const view = new Float32Array(24);
clusterView(view, mesh, camera, 1600, 900);
g.computeBoundingBox();
assert.ok(fullyInside(view, g.boundingBox));
for (let i = 0; i < 4; i++) assert.ok(view[4*i+3] > 6);
assert.equal(view[19], 60);
const before = view[21];
camera.zoom = 3;
camera.updateProjectionMatrix();
mesh.position.x = 100;
mesh.updateMatrixWorld();
clusterView(view, mesh, camera, 1600, 900);
assert.ok(view[7] < -6 && Math.abs(view[21] / before - 3) < 1e-5);
assert.ok(!fullyInside(view, g.boundingBox));
console.log('PASS: independent mesh, full topology, locked borders, culling, zoom and page validation',
  { clusters, triangles, coarse });
