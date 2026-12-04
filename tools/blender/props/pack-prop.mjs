// Pack one raw prop export into the shipped GLB.
//
//   node tools/blender/props/pack-prop.mjs <raw.glb> <out.glb>
//
// Same toolchain as tools/blender/pack-ship.mjs (dedup, weld, meshopt), with
// two deliberate choices:
//   - POSITION stays float.  Quantising it makes gltf-transform move each mesh
//     onto a new unnamed child node, which would leave body / arm-1 / display
//     as empty nodes and break the name contract the game reads.
//   - materials are never merged: the game keys on their names, and
//     screen-emissive has to stay its own material.
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { dedup, prune, quantize, reorder, weld } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node tools/blender/props/pack-prop.mjs <raw.glb> <out.glb>');
  process.exit(1);
}
await MeshoptDecoder.ready;
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const document = await io.read(input);
await document.transform(
  dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.MESH, PropertyType.TEXTURE] }),
  quantize({ pattern: /^(NORMAL|TEXCOORD_\d+|COLOR_\d+|_\w+)$/, quantizeNormal: 10, quantizeTexcoord: 14 }),
  weld(),
  // keepLeaves: the mount / grip / hinge markers are empty leaf nodes
  prune({ keepAttributes: true, keepLeaves: true }),
  reorder({ encoder: MeshoptEncoder }),
);
document.createExtension(EXTMeshoptCompression)
  .setRequired(true)
  .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, document);
const root = document.getRoot();
let triangles = 0;
for (const mesh of root.listMeshes()) {
  for (const primitive of mesh.listPrimitives()) triangles += (primitive.getIndices()?.getCount() ?? 0) / 3;
}
console.log(`packed ${output}: ${root.listNodes().length} nodes, ${root.listMaterials().length} materials, ${triangles} triangles`);
