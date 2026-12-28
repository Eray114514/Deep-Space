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
// with the fist and the pointing finger beside it, and no finer than anyone will see.
const CUFF_END = .040;
function glove(target) {
  const [open, shut, point] = [
    { fingers: [[.08, .14, .08, .06], [.12, .17, .11, 0], [.15, .22, .15, -.04], [.2, .26, .17, -.11]], thumb: [[-.76, -.22, -.63], [-.3, -.35, -.88], [.04, -.41, -.91]] },
    { fingers: [[.66, 1.36, .76, .03], [.82, 1.51, .88, 0], [.89, 1.49, .9, -.03], [.95, 1.42, .94, -.05]], thumb: [[-.54, -.42, -.74], [.25, -.53, -.85], [.83, -.23, -.46]] },
    { fingers: [[.10, .13, .09, .02], [.80, 1.42, .84, 0], [.92, 1.46, .88, -.03], [.98, 1.40, .92, -.05]], thumb: [[-.50, -.38, -.78], [.30, -.42, -.86], [.85, -.16, -.50]] },
  ].map((pose) => buildHand({ mirror: false, gloveOnly: true, forearm: [0, 0, 1], ...pose }).fabric.attributes);
  const all = buildHand({ mirror: false, gloveOnly: true, forearm: [0, 0, 1], fingers: [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], thumb: [[-.76, -.22, -.63], [-.3, -.35, -.88], [.04, -.41, -.91]] }).fabric.index.array;
  // the cuff ends within the ring at the wrist, or it comes out beside it when the hand bends
  const index = [];
  for (let i = 0; i < all.length; i += 3) if ([0, 1, 2].some((k) => open.position.getZ(all[i + k]) < CUFF_END)) index.push(all[i], all[i + 1], all[i + 2]);
  const n = open.position.count, tone = (i) => open.color.getX(i), hint = new Float32Array(n * 10);
  for (let i = 0; i < n; i++) hint.set([open.normal.getX(i), open.normal.getY(i), open.normal.getZ(i), shut.position.getX(i) * 20, shut.position.getY(i) * 20, shut.position.getZ(i) * 20, point.position.getX(i) * 20, point.position.getY(i) * 20, point.position.getZ(i) * 20, Math.min(tone(i), 12) / 12], i * 10);
  const [kept] = MeshoptSimplifier.simplifyWithAttributes(new Uint32Array(index), new Float32Array(open.position.array), 3, hint, 10, [.6, .6, .6, .8, .8, .8, .8, .8, .8, .5], null, target * 3, .02);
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
  return { index: out, position: gather(open.position, 3), normal: gather(open.normal, 3), uv, kind, closed: gather(shut.position, 3), closedNormal: gather(shut.normal, 3), point: gather(point.position, 3), pointNormal: gather(point.normal, 3) };
}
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
  if (hand) primitive.setAttribute('_CLOSED', accessor('VEC3', step(hand.closed, 16384))).setAttribute('_CLOSED_NORMAL', accessor('VEC4', short(hand.closedNormal), true))
    .setAttribute('_POINT', accessor('VEC3', step(hand.point, 16384))).setAttribute('_POINT_NORMAL', accessor('VEC4', short(hand.pointNormal), true));
  else primitive.setAttribute('JOINTS_0', accessor('VEC4', part('joints', Uint8Array))).setAttribute('WEIGHTS_0', accessor('VEC4', part('weights', Uint8Array), true));
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(primitive)));
  triangles += index.length / 3;
}
scene.setExtras({ bones: meta.bones });
await doc.transform(reorder({ encoder: MeshoptEncoder }));
let shaded = 0;
for (const node of scene.listChildren()) {
  const full = node.getMesh().listPrimitives()[0], array = (key) => full.getAttribute(key)?.getArray();
  if (!array('JOINTS_0')) continue;
  const few = shade(full.getIndices().getArray(), array('POSITION'), array('JOINTS_0'), array('WEIGHTS_0'));
  const outline = doc.createPrimitive().setIndices(doc.createAccessor().setType('SCALAR').setArray(few).setBuffer(buffer));
  for (const key of full.listSemantics()) outline.setAttribute(key, full.getAttribute(key));
  scene.addChild(doc.createNode(`${node.getName()}-shade`).setMesh(doc.createMesh(`${node.getName()}-shade`).addPrimitive(outline)));
  shaded += few.length / 3;
}
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(output, doc);
console.log(output, triangles, 'triangles', shaded, 'in the shadow', (readFileSync(output).length / 1e6).toFixed(2), 'MB');
