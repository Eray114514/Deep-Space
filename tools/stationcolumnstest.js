// Run against a static build. Compare every restored view to the shipping
// meshopt decoder, including indices, float sign bits and unused padding.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { MeshoptDecoder } from 'meshoptimizer';
import { meshParts } from '../dist/src/station/mesh-parts.js';
import { readColumns } from '../src/station/mesh-columns.js';

await MeshoptDecoder.ready;
assert.ok(Object.keys(meshParts).length);
let tested = 0, bytes = 0;
for (const [path, parts] of Object.entries(meshParts)) {
  const b = await readFile('.' + path);
  const end = 20 + b.readUInt32LE(12);
  const original = JSON.parse(b.toString('utf8', 20, end));
  const packet = Buffer.concat(await Promise.all(parts.map(part => readFile('dist' + part.url))));
  const { doc, views } = await readColumns(packet);
  assert.deepEqual(doc.nodes, original.nodes);
  assert.deepEqual(doc.meshes, original.meshes);
  assert.deepEqual(doc.accessors, original.accessors);
  assert.equal(views.length, original.bufferViews.length);
  for (const [i, v] of original.bufferViews.entries()) {
    const x = v.extensions.EXT_meshopt_compression, at = end + 8 + (x.byteOffset || 0);
    const raw = new Uint8Array(v.byteLength);
    MeshoptDecoder.decodeGltfBuffer(raw, x.count, x.byteStride, b.subarray(at, at + x.byteLength), x.mode, x.filter);
    assert.ok(Buffer.from(views[i]).equals(raw), path + ' view ' + i);
    tested++;
  }
  bytes += packet.length;
  assert.ok(parts.every(part => part.size <= 4 * 1024 * 1024));
  if (path.endsWith('/crown.glb')) await assert.rejects(readColumns(packet.subarray(0, -4)));
}
console.log('Station views verified:', tested, 'bytes sent:', bytes);
