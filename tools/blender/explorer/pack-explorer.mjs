// The arrays export.py wrote, as the GLB the game loads.
//   node tools/blender/explorer/pack-explorer.mjs <raw folder> <out.glb>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [folder, output] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const meta = JSON.parse(readFileSync(join(folder, 'meta.json')));
const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
const read = (name, part, type) => { const b = readFileSync(join(folder, `${name}-${part}.bin`)); return new type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
// positions to a sixteenth of a millimetre: no eye can tell, and they pack
const step = (a, k) => a.map((v) => Math.round(v * k) / k);
let triangles = 0;

// A shadow has only an outline: the same vertices, and the few triangles that
// keep it within some millimetres, however the joints are bent.
function shade(index, position, joints, weights) {
  const n = position.length / 3, first = new Map(), to = new Uint32Array(n), bend = new Float32Array(n * 4);
  const toss = (a) => { const x = Math.sin(a * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < n; i++) {
    const key = [position.subarray(i * 3, i * 3 + 3), joints.subarray(i * 4, i * 4 + 4), weights.subarray(i * 4, i * 4 + 4)].join();
    if (!first.has(key)) first.set(key, i);
    to[i] = first.get(key);
    for (let k = 0; k < 4; k++) for (let j = 0; j < 4; j++) bend[i * 4 + k] += weights[i * 4 + j] / 255 * toss(joints[i * 4 + j] * 4 + k);
  }
  const welded = Uint32Array.from(index, (i) => to[i]);
  const few = MeshoptSimplifier.simplifyWithAttributes(welded, position, 3, bend, 4, [.03, .03, .03, .03], null, 0, .004, ['ErrorAbsolute', 'Prune', 'Permissive'])[0];
  // in the order the card likes, and still by the numbers of the whole mesh
  const [remap] = MeshoptEncoder.reorderMesh(few, true, false), back = new Uint32Array(n);
  remap.forEach((to, from) => { if (to !== 0xffffffff) back[to] = from; });
  return few.map((i) => back[i]);
}
// From some metres off: the same vertices again, and of the triangles those that
// keep it within a pixel, with every seam of colour and crease where it was.
function distant(index, position, normal, joints, weights) {
  const n = position.length / 3, told = new Float32Array(n * 7), toss = (a) => { const x = Math.sin(a * 127.1 + 11.7) * 43758.5453; return x - Math.floor(x); };
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) told[i * 7 + k] = normal[i * 4 + k] / 32767;
    for (let k = 0; k < 4; k++) for (let j = 0; j < 4; j++) told[i * 7 + 3 + k] += weights[i * 4 + j] / 255 * toss(joints[i * 4 + j] * 4 + k);
  }
  const few = MeshoptSimplifier.simplifyWithAttributes(Uint32Array.from(index), position, 3, told, 7, [.004, .004, .004, .03, .03, .03, .03], null, 0, .0028, ['ErrorAbsolute', 'Prune'])[0];
  const [remap] = MeshoptEncoder.reorderMesh(few, true, false), back = new Uint32Array(n);
  remap.forEach((to, from) => { if (to !== 0xffffffff) back[to] = from; });
  return few.map((i) => back[i]);
}
for (const name of Object.keys(meta.sections)) {
  const part = (key, type) => read(name, key, type);
  const accessor = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
  const short = (n) => {
    const out = new Int16Array(n.length / 3 * 4);
    for (let i = 0; i < n.length / 3; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, n[i * 3 + k])) * 4095) * 8;
    return out;
  };
  // how the normal turns, of 2, and how far the cloth moves, of 20 mm, when the leg is bent
  const folded = (n) => Int16Array.from(n, (x, i) => Math.round(Math.max(-1, Math.min(1, x / (i % 4 === 3 ? .02 : 2))) * 1023) * 32);
  const index = part('index', Uint32Array);
  const primitive = doc.createPrimitive()
    .setIndices(accessor('SCALAR', index))
    .setAttribute('POSITION', accessor('VEC3', step(part('position', Float32Array), 16384)))
    .setAttribute('_NORMAL4', accessor('VEC4', short(part('normal', Float32Array)), true))
    .setAttribute('TEXCOORD_0', accessor('VEC2', step(part('uv', Float32Array), 8192)))
    .setAttribute('_KIND', accessor('VEC4', part('kind', Uint8Array), true))
    .setAttribute('_FOLD', accessor('VEC4', folded(part('fold', Float32Array)), true))
    .setAttribute('JOINTS_0', accessor('VEC4', part('joints', Uint8Array))).setAttribute('WEIGHTS_0', accessor('VEC4', part('weights', Uint8Array), true));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
  triangles += index.length / 3;
}
scene.setExtras({ bones: meta.bones });
// where the jets blow from, each looking along its -z, in the pose the suit is bound in
for (const { name, bone, at, way, radius } of meta.jets) {
  const [x, y, z] = way, k = 1 / Math.hypot(1 - z, x, y);
  // the shortest turn that takes -z to the way
  const turn = [y * k, -x * k, 0, (1 - z) * k];
  scene.addChild(doc.createNode(name).setTranslation(at).setRotation(turn).setExtras({ name, bone, radius }));
}
await doc.transform(reorder({ encoder: MeshoptEncoder }));
let shaded = 0, far = 0;
for (const node of scene.listChildren().filter((n) => n.getMesh())) {
  const full = node.getMesh().listPrimitives()[0], array = (key) => full.getAttribute(key)?.getArray();
  const over = (name, index) => {
    const outline = doc.createPrimitive().setIndices(doc.createAccessor().setType('SCALAR').setArray(index).setBuffer(buffer));
    for (const key of full.listSemantics()) outline.setAttribute(key, full.getAttribute(key));
    scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(outline)));
    return index.length / 3;
  };
  const index = full.getIndices().getArray();
  shaded += over(`${node.getName()}-shade`, shade(index, array('POSITION'), array('JOINTS_0'), array('WEIGHTS_0')));
  far += over(`${node.getName()}-far`, distant(index, array('POSITION'), array('_NORMAL4'), array('JOINTS_0'), array('WEIGHTS_0')));
}
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, doc);
console.log(output, triangles, 'triangles', shaded, 'in the shadow', far, 'from afar', (readFileSync(output).length / 1e6).toFixed(2), 'MB');
