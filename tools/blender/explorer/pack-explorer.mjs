// The arrays export.py wrote, as the GLB the game loads.
//   node tools/blender/explorer/pack-explorer.mjs <raw folder> <out.glb>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import { buildHand } from '../../../src/weapons/viewmodel-kit.js';
import { KIND } from './kind.mjs';

const [folder, output] = process.argv.slice(2);
await MeshoptDecoder.ready; await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
const meta = JSON.parse(readFileSync(join(folder, 'meta.json')));
const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
const read = (name, part, type) => { const b = readFileSync(join(folder, `${name}-${part}.bin`)); return new type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
// positions to a sixteenth of a millimetre: no eye can tell, and they pack
const step = (a, k) => a.map((v) => Math.round(v * k) / k);
let triangles = 0;

// The gloves are the ones the first-person tools are held in, so that a hand
// is the same from inside the helmet and from across a clearing: here open,
// with the fist beside it, and no finer than anyone will see.
function glove(target) {
  const [open, shut] = [
    { fingers: [[.08, .14, .08, .06], [.12, .17, .11, 0], [.15, .22, .15, -.04], [.2, .26, .17, -.11]], thumb: [[-.76, -.22, -.63], [-.3, -.35, -.88], [.04, -.41, -.91]] },
    { fingers: [[.66, 1.36, .76, .03], [.82, 1.51, .88, 0], [.89, 1.49, .9, -.03], [.95, 1.42, .94, -.05]], thumb: [[-.54, -.42, -.74], [.25, -.53, -.85], [.83, -.23, -.46]] },
  ].map((pose) => buildHand({ mirror: false, gloveOnly: true, forearm: [0, 0, 1], ...pose }).fabric.attributes);
  const index = buildHand({ mirror: false, gloveOnly: true, forearm: [0, 0, 1], fingers: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], thumb: [[-.76, -.22, -.63], [-.3, -.35, -.88], [.04, -.41, -.91]] }).fabric.index.array;
  const n = open.position.count, tone = (i) => open.color.getX(i), hint = new Float32Array(n * 7);
  for (let i = 0; i < n; i++) hint.set([open.normal.getX(i), open.normal.getY(i), open.normal.getZ(i), shut.position.getX(i) * 20, shut.position.getY(i) * 20, shut.position.getZ(i) * 20, Math.min(tone(i), 12) / 12], i * 7);
  const [kept] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(index), new Float32Array(open.position.array), 3, hint, 7, [.6, .6, .6, .8, .8, .8, .5], null, target * 3, .02);
  const to = new Int32Array(n).fill(-1), from = [];
  const out = kept.map((i) => (to[i] < 0 ? (to[i] = from.push(i) - 1) : to[i]));
  const gather = (a, k) => new Float32Array(from.flatMap((i) => [...a.array.slice(i * k, i * k + k)]));
  const kind = new Uint8Array(from.length * 4), byte = (v) => Math.min(255, Math.max(0, v));
  from.forEach((i, j) => {
    // the builder's shades are its seams, creases and pads
    kind.set([open.position.getZ(i) < .008 ? KIND.leather : KIND.weave, byte((tone(i) - 5.6) * 62), byte((4.2 - tone(i)) * 52), byte(120 + tone(i) * 26)], j * 4);
  });
  // no sewn line, and never on the ground
  const uv = new Float32Array(from.length * 2).map((_, i) => (i % 2 ? 300 : 1));
  return { index: out, position: gather(open.position, 3), normal: gather(open.normal, 3), uv, kind, closed: gather(shut.position, 3), closedNormal: gather(shut.normal, 3) };
}
for (const name of [...Object.keys(meta.sections), 'glove']) {
  const hand = name === 'glove' ? glove(9000) : null;
  const part = (key, type) => (hand ? hand[key] : read(name, key, type));
  const accessor = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
  const short = (n) => {
    const out = new Int16Array(n.length / 3 * 4);
    for (let i = 0; i < n.length / 3; i++) for (let k = 0; k < 3; k++) out[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, n[i * 3 + k])) * 32767 / 8) * 8;
    return out;
  };
  const index = part('index', Uint32Array);
  const primitive = doc.createPrimitive()
    .setIndices(accessor('SCALAR', index))
    .setAttribute('POSITION', accessor('VEC3', step(part('position', Float32Array), 16384)))
    .setAttribute('_NORMAL4', accessor('VEC4', short(part('normal', Float32Array)), true))
    .setAttribute('TEXCOORD_0', accessor('VEC2', step(part('uv', Float32Array), 8192)))
    .setAttribute('_KIND', accessor('VEC4', part('kind', Uint8Array), true));
  if (hand) primitive.setAttribute('_CLOSED', accessor('VEC3', step(hand.closed, 16384))).setAttribute('_CLOSED_NORMAL', accessor('VEC4', short(hand.closedNormal), true));
  else primitive.setAttribute('JOINTS_0', accessor('VEC4', part('joints', Uint8Array))).setAttribute('WEIGHTS_0', accessor('VEC4', part('weights', Uint8Array), true));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
  triangles += index.length / 3;
}
scene.setExtras({ bones: meta.bones });
await doc.transform(reorder({ encoder: MeshoptEncoder }));
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, doc);
console.log(output, triangles, 'triangles', (readFileSync(output).length / 1e6).toFixed(2), 'MB');
