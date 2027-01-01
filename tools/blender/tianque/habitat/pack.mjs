// Compress what build.py baked and install it: assets/station/habitat.glb, lift.glb
// and habitat-probe.jpg.   node tools/blender/tianque/habitat/pack.mjs [build folder] [target folder]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { MeshoptEncoder } from 'meshoptimizer';
import { NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..'), [from = 'test-results/habitat1/build', to = 'assets/station'] = process.argv.slice(2), build = join(root, from), target = join(root, to);
const LIMIT = { habitat: 18, lift: 5 };
await MeshoptEncoder.ready; mkdirSync(target, { recursive: true });
for (const name of ['habitat', 'lift']) {
  const raw = join(build, name + '.raw.glb'); if (!existsSync(raw)) continue;
  const io = new NodeIO().registerExtensions([EXTMeshoptCompression, KHRMeshQuantization]).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).setVertexLayout(VertexLayout.SEPARATE);
  const doc = await io.readBinary(readFileSync(raw));
  await doc.transform(reorder({ encoder: MeshoptEncoder, level: 'medium' }));
  doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const bytes = await io.writeBinary(doc), size = bytes.byteLength / 2 ** 20;
  let triangles = 0; for (const mesh of doc.getRoot().listMeshes()) for (const p of mesh.listPrimitives()) triangles += p.getIndices().getCount() / 3;
  if (size > LIMIT[name]) throw new Error(`${name}.glb is ${size.toFixed(1)} MiB, over ${LIMIT[name]}`);
  writeFileSync(join(target, name + '.glb'), bytes); console.log(name + '.glb', size.toFixed(2), 'MiB', triangles, 'triangles');
}
if (existsSync(join(build, 'habitat-probe.rgb'))) {
  const { size } = JSON.parse(readFileSync(join(build, 'habitat-probe.json'))), [width, height] = size;
  const { size: bytes } = await sharp(readFileSync(join(build, 'habitat-probe.rgb')), { raw: { width, height, channels: 3 } }).jpeg({ quality: 93, chromaSubsampling: '4:4:4', mozjpeg: true }).toFile(join(target, 'habitat-probe.jpg'));
  console.log('habitat-probe.jpg', (bytes / 1e6).toFixed(2), 'MB');
}
