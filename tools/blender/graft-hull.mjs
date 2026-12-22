// Put a `build_halcyon.py --hull-only` export into a complete raw build.
//
//   node tools/blender/graft-hull.mjs <complete.raw.glb> <hull.raw.glb> <out.raw.glb>
//
// The cabins take most of the build and never see the outer skin. While the
// hull is being shaped, this replaces every node the hull export contains and
// keeps the rest. The canopy glass stays too: its edge distances come from the
// cockpit frame. A release still uses a complete build.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mergeDocuments, prune, unpartition } from '@gltf-transform/functions';

const [base, part, output] = process.argv.slice(2);
if (!output) {
  console.error('usage: node tools/blender/graft-hull.mjs <complete.raw.glb> <hull.raw.glb> <out.raw.glb>');
  process.exit(1);
}
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const document = await io.read(base);
const root = document.getRoot();
const scene = root.getDefaultScene() ?? root.listScenes()[0];
const materials = new Map(root.listMaterials().map(m => [m.getName(), m]));
const old = new Map(root.listNodes().map(n => [n.getName(), n]));
const map = mergeDocuments(document, await io.read(part));
const added = [...new Set(map.values())].filter(p => p.propertyType === 'Node');
let count = 0;
for (const node of added) {
  const mesh = node.getMesh();
  if (!mesh) { node.dispose(); continue; }        // markers do not move
  const before = old.get(node.getName());
  for (const primitive of mesh.listPrimitives()) {
    const name = primitive.getMaterial()?.getName();
    if (name === 'glass') primitive.dispose();
    else if (materials.has(name)) primitive.setMaterial(materials.get(name));
  }
  if (before) {
    for (const primitive of before.getMesh()?.listPrimitives() ?? [])
      if (primitive.getMaterial()?.getName() === 'glass') mesh.addPrimitive(primitive);
    before.setMesh(mesh).setTranslation(node.getTranslation())
      .setRotation(node.getRotation()).setScale(node.getScale());
    node.dispose();
  } else scene.addChild(node);
  count++;
}
for (const extra of root.listScenes()) if (extra !== scene) extra.dispose();
await document.transform(prune({ keepAttributes: true, keepLeaves: true }), unpartition());
await io.write(output, document);
console.log(`Grafted ${count} hull nodes`);
