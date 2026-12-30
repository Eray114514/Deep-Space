// Compress what light.py baked and install it: assets/station/<room>.glb and
// <room>-probe.hdr.   node tools/blender/tianque/interior/pack.mjs interior|hangar
import { copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder } from 'meshoptimizer';
import { NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
const room = process.argv[2] ?? 'interior';
const build = join(root, 'test-results/tianque', room, 'build');
const target = join(root, 'assets/station');
const LIMIT = 23 * 1024 * 1024;

await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).setVertexLayout(VertexLayout.SEPARATE);
const doc = await io.readBinary(readFileSync(join(build, room + '.raw.glb')));
// Slivers that rounding has closed draw nothing.
let closed = 0;
for (const mesh of doc.getRoot().listMeshes()) for (const primitive of mesh.listPrimitives()) {
  const index = primitive.getIndices(), at = index.getArray(), p = primitive.getAttribute('POSITION').getArray(), kept = [];
  for (let i = 0; i < at.length; i += 3) {
    const [a, b, c] = [at[i] * 3, at[i + 1] * 3, at[i + 2] * 3];
    const [ux, uy, uz, vx, vy, vz] = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2], p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    if (Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) > 1e-9) kept.push(at[i], at[i + 1], at[i + 2]);
    else closed++;
  }
  index.setArray(new at.constructor(kept));
}
if (closed) console.log('dropped', closed, 'closed slivers');
await doc.transform(reorder({ encoder: MeshoptEncoder, level: 'medium' }));
doc.createExtension(EXTMeshoptCompression).setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
const bytes = await io.writeBinary(doc);
if (bytes.byteLength > LIMIT) throw new Error(`${room}.glb is ${(bytes.byteLength / 2 ** 20).toFixed(1)} MiB, over the hosting limit`);
writeFileSync(join(target, room + '.glb'), bytes);
copyFileSync(join(build, room + '-probe.hdr'), join(target, room + '-probe.hdr'));
console.log('A01', room + '.glb', (bytes.byteLength / 2 ** 20).toFixed(2), 'MiB');
