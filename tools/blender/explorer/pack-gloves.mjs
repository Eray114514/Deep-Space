// The arrays and the page gloves.py wrote, as what the game loads.
//   node tools/blender/explorer/pack-gloves.mjs <raw folder> <out folder>
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [folder, output] = process.argv.slice(2);
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
mkdirSync(output, { recursive: true });
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
const read = (name, type) => { const b = readFileSync(join(folder, `${name}.bin`)); return new type(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength)); };
let index = read('index', Uint32Array);
const [remap, count] = MeshoptEncoder.reorderMesh(index, true, true);
const sorted = (a, k) => { const out = new a.constructor(count * k); remap.forEach((to, from) => { if (to !== 0xffffffff) for (let j = 0; j < k; j++) out[to * k + j] = a[from * k + j]; }); return out; };
const step = (a, k) => a.map((v) => Math.round(v * k) / k);
const position = step(sorted(read('position', Float32Array), 3), 65536), normal = sorted(read('normal', Float32Array), 3);
const uv = step(sorted(read('uv', Float32Array), 2), 16384), joints = sorted(read('joints', Uint8Array), 4), weights = sorted(read('weights', Uint8Array), 4);
const lean = new Int16Array(count * 4);
for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) lean[i * 4 + k] = Math.round(Math.max(-1, Math.min(1, normal[i * 3 + k])) * 4095) * 8;

const doc = new Document(), buffer = doc.createBuffer(), scene = doc.createScene();
const accessor = (type, array, normalized = false) => doc.createAccessor().setType(type).setArray(array).setNormalized(normalized).setBuffer(buffer);
const of = { POSITION: accessor('VEC3', position), _NORMAL4: accessor('VEC4', lean, true), TEXCOORD_0: accessor('VEC2', uv), JOINTS_0: accessor('VEC4', joints), WEIGHTS_0: accessor('VEC4', weights, true) };
// what bends it counts as shape: a joint keeps the rings of triangles it needs
const hint = new Float32Array(count * 9);
for (let i = 0; i < count; i++) {
  hint.set(normal.subarray(i * 3, i * 3 + 3), i * 9);
  hint.set(uv.subarray(i * 2, i * 2 + 2), i * 9 + 3);
  for (let j = 0; j < 4; j++) { const b = joints[i * 4 + j], w = weights[i * 4 + j] / 255; if (b) { const k = (b - 1) % 6, d = Math.floor((b - 1) / 6); hint[i * 9 + 5] += w * (k + 1) / 6; hint[i * 9 + 6] += w * Math.sin(d * 2.4); hint[i * 9 + 7] += w * Math.cos(d * 2.4); } }
}
const fewer = (tris, k) => MeshoptSimplifier.simplifyWithAttributes(index, position, 3, hint, 9, [.25 * k, .25 * k, .25 * k, .6, .6, .5, .2, .2, 0], null, tris * 3, .05, [])[0];
const levels = { near: index, far: fewer(5200, 1) };
{
  // a shadow has only an outline, and no pattern to keep whole
  const first = new Map(), weld = new Uint32Array(count);
  for (let i = 0; i < count; i++) { const key = position.subarray(i * 3, i * 3 + 3).join(); if (!first.has(key)) first.set(key, i); weld[i] = first.get(key); }
  levels.shade = MeshoptSimplifier.simplifyWithAttributes(index.map((i) => weld[i]), position, 3, hint, 9, [0, 0, 0, 0, 0, .3, .1, .1, 0], null, 1600 * 3, .08, ['Permissive', 'Prune'])[0];
}
for (const [name, list] of Object.entries(levels)) {
  const p = doc.createPrimitive().setIndices(accessor('SCALAR', new Uint32Array(list)));
  for (const [key, a] of Object.entries(of)) p.setAttribute(key, a);
  scene.addChild(doc.createNode(name).setMesh(doc.createMesh(name).addPrimitive(p)));
  console.log(name, list.length / 3, 'triangles');
}
doc.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await io.write(join(output, 'gloves.glb'), doc);

// nine to a texel: colour, then the way it leans and its roughness, then how open it lies, metal, cloth
const page = readFileSync(join(folder, 'page.bin')), size = Math.sqrt(page.length / 9);
let bytes = readFileSync(join(output, 'gloves.glb')).length;
for (const [name, from, quality] of [['colour', 0, 88], ['lean', 3, 92], ['rest', 6, 84]]) {
  const raw = Buffer.alloc(size * size * 3);
  for (let i = 0; i < size * size; i++) for (let c = 0; c < 3; c++) raw[i * 3 + c] = page[i * 9 + from + c];
  bytes += (await sharp(raw, { raw: { width: size, height: size, channels: 3 } }).webp({ quality, smartSubsample: true }).toFile(join(output, `glove-${name}.webp`))).size;
}
console.log(count, 'points', size, 'texels', (bytes / 1e6).toFixed(2), 'MB');
