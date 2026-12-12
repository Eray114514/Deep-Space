// Preserve authored positions, vertex colour precision and separate material draws.
// Only the binary stream is compressed. No decode matrices or per-node scaling.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { MeshoptEncoder } from 'meshoptimizer';
import { NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';

const [source, target] = process.argv.slice(2);
await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression])
  .registerDependencies({'meshopt.encoder':MeshoptEncoder})
  .setVertexLayout(VertexLayout.SEPARATE);
const gltf = await io.readBinary(readFileSync(source));
gltf.createExtension(EXTMeshoptCompression).setRequired(true)
  .setEncoderOptions({method:EXTMeshoptCompression.EncoderMethod.QUANTIZE});
const output = await io.writeBinary(gltf);
if (output.byteLength >= 23*1024*1024) throw Error('A01 package exceeds streaming limit');
console.log('A01 compressed bytes',output.byteLength);
writeFileSync(source+'.packed',output);
renameSync(source+'.packed',target);
