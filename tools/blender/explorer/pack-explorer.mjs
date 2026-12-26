// The arrays export.py wrote, as the GLB the game loads.
//   node tools/blender/explorer/pack-explorer.mjs <raw folder> <out.glb>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [folder, output] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const meta = JSON.parse(readFileSync(join(folder, 'meta.json')));
const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
const read = (name, part, type) => { const b = readFileSync(join(folder, `${name}-${part}.bin`)); return new type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
// positions to a sixteenth of a millimetre: no eye can tell, and they pack
const step = (a, k) => a.map((v) => Math.round(v * k) / k);
let triangles = 0;
for (const name of Object.keys(meta.sections)) {
  const accessor = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
  const n = read(name, 'normal', Float32Array), short = new Int16Array(n.length / 3 * 4);
  for (let i = 0; i < n.length / 3; i++) for (let k = 0; k < 3; k++) short[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, n[i * 3 + k])) * 32767 / 8) * 8;
  const index = read(name, 'index', Uint32Array);
  const primitive = doc.createPrimitive()
    .setIndices(accessor('SCALAR', index))
    .setAttribute('POSITION', accessor('VEC3', step(read(name, 'position', Float32Array), 16384)))
    .setAttribute('_NORMAL4', accessor('VEC4', short, true))
    .setAttribute('TEXCOORD_0', accessor('VEC2', step(read(name, 'uv', Float32Array), 8192)))
    .setAttribute('_KIND', accessor('VEC4', read(name, 'kind', Uint8Array), true))
    .setAttribute('JOINTS_0', accessor('VEC4', read(name, 'joints', Uint8Array)))
    .setAttribute('WEIGHTS_0', accessor('VEC4', read(name, 'weights', Uint8Array), true));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
  triangles += index.length / 3;
}
scene.setExtras({ bones: meta.bones });
await doc.transform(reorder({ encoder: MeshoptEncoder }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, doc);
console.log(output, triangles, 'triangles', (readFileSync(output).length / 1e6).toFixed(2), 'MB');
