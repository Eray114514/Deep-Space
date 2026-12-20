// Compress the raw hangar GLB written by bake.py into streaming packages.
//
//   node tools/blender/zhenhai/hangar/pack.mjs
//
// Positions stay 32 bit floats and every baked channel keeps its authored
// precision: only the binary stream is compressed (meshopt, no filters). When
// one file would pass the 23 MiB hosting limit the nodes are spread over
// hangar-a.glb, hangar-b.glb, ... and src/station/zhenhai-hall.js loads the
// list from hangar.json.
import { mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MeshoptEncoder } from 'meshoptimizer';
import { NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { prune, reorder } from '@gltf-transform/functions';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../../../..');
const source = process.argv[2] || join(root, 'test-results/zhenhai/hangar/build/hangar.raw.glb');
const target = join(root, 'assets/zhenhai');
const LIMIT = 22 * 1024 * 1024;

await MeshoptEncoder.ready;
const io = () => new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
  .setVertexLayout(VertexLayout.SEPARATE);

async function pack(keep) {
  const doc = await io().readBinary(readFileSync(source));
  const scene = doc.getRoot().listScenes()[0];
  for (const node of scene.listChildren()) {
    if (!keep.includes(node.getName())) node.dispose();
  }
  await doc.transform(prune(), reorder({ encoder: MeshoptEncoder, level: 'medium' }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  return io().writeBinary(doc);
}

const probe = await io().readBinary(readFileSync(source));
const root0 = probe.getRoot();
const names = root0.listScenes()[0].listChildren().map(node => node.getName());
const extras = root0.getAsset().extras || {};
let triangles = 0;
const weight = {};
for (const node of root0.listScenes()[0].listChildren()) {
  const count = node.getMesh().listPrimitives().reduce((sum, p) => sum + p.getIndices().getCount() / 3, 0);
  weight[node.getName()] = count;
  triangles += count;
}

// Greedy split: start with everything in one file, add files until each fits.
let groups = [names];
let outputs = [];
for (let parts = 1; parts <= 6; parts++) {
  groups = Array.from({ length: parts }, () => []);
  const load = new Array(parts).fill(0);
  for (const name of [...names].sort((a, b) => weight[b] - weight[a])) {
    const i = load.indexOf(Math.min(...load));
    groups[i].push(name);
    load[i] += weight[name];
  }
  outputs = [];
  for (const group of groups) outputs.push(await pack(group));
  if (outputs.every(bytes => bytes.byteLength < LIMIT)) break;
  if (parts === 6) throw new Error('D04 hangar does not fit in six packages');
}

mkdirSync(target, { recursive: true });
for (const file of readdirSync(target)) {
  if (/^hangar(-[a-f])?\.glb$/.test(file)) unlinkSync(join(target, file));
}
const files = [];
outputs.forEach((bytes, i) => {
  const file = outputs.length === 1 ? 'hangar.glb' : `hangar-${'abcdef'[i]}.glb`;
  writeFileSync(join(target, file), bytes);
  files.push({ file, bytes: bytes.byteLength, nodes: groups[i].sort() });
  console.log('D04', file, (bytes.byteLength / 2 ** 20).toFixed(2), 'MiB', groups[i].sort().join(' '));
});
const manifest = {
  files: files.map(entry => entry.file),
  triangles,
  range: extras.range,
  beaconRange: extras.beaconRange,
  fillRange: extras.fillRange,
  finishes: extras.finishes
};
writeFileSync(join(target, 'hangar.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log('D04 total', (files.reduce((sum, entry) => sum + entry.bytes, 0) / 2 ** 20).toFixed(2), 'MiB,', triangles, 'triangles');
