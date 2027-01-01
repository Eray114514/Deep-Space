// Weld, thin and compress what tools/blender/ibex/export.py wrote.
//
//   node tools/blender/ibex/pack.mjs
//
// Every piece also gets a `.far` copy for when the whole of it is some dozens of pixels high.
import { readFile, stat, mkdir } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const raw = new URL('../../../test-results/ibex1/raw/ibex', import.meta.url);
const head = JSON.parse(await readFile(new URL(raw + '.json'), 'utf8')), bin = await readFile(new URL(raw + '.bin'));
await MeshoptEncoder.ready; await MeshoptSimplifier.ready;
const document = new Document(); document.createExtension(KHRMeshQuantization).setRequired(true);
const buffer = document.createBuffer(), scene = document.createScene('ibex'), { meshes, ...extras } = head; scene.setExtras(extras);
const material = document.createMaterial('ibex');

const GRID = 16384;                       // positions on a sixteenth of a millimetre: they pack better, and a bolt stays round
const octets = (n) => Math.round(Math.max(-1, Math.min(1, n)) * 127);
const view = (T, offset, length) => new T(bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + length * T.BYTES_PER_ELEMENT));

function weld(m) {
  const position = view(Float32Array, m.position, m.count * 3), normal = view(Float32Array, m.normal, m.count * 3), paint = view(Uint8Array, m.paint, m.count * 4), glow = view(Uint8Array, m.glow, m.count * 4);
  const seen = new Map(), index = new Uint32Array(m.count), keep = [];
  for (let i = 0; i < m.count; i++) {
    // light and wear within a step or two of each other are one corner
    const key = [0, 1, 2].map((c) => Math.round(position[i * 3 + c] * GRID)).concat([0, 1, 2].map((c) => octets(normal[i * 3 + c]) >> 2), paint[i * 4] >> 1, paint[i * 4 + 1], paint[i * 4 + 2] >> 3, paint[i * 4 + 3] >> 4).join();
    let at = seen.get(key); if (at === undefined) { at = keep.length; seen.set(key, at); keep.push(i); } index[i] = at;
  }
  const n = keep.length, out = { position: new Float32Array(n * 3), normal: new Int8Array(n * 4), paint: new Uint8Array(n * 4), glow: new Uint8Array(n * 4) };
  keep.forEach((i, k) => { for (let c = 0; c < 3; c++) { out.position[k * 3 + c] = Math.round(position[i * 3 + c] * GRID) / GRID; out.normal[k * 4 + c] = octets(normal[i * 3 + c]); } for (let c = 0; c < 4; c++) { out.paint[k * 4 + c] = paint[i * 4 + c]; out.glow[k * 4 + c] = glow[i * 4 + c]; } });
  const solid = []; for (let t = 0; t < m.count; t += 3) { const [a, b, c] = [index[t], index[t + 1], index[t + 2]]; if (a !== b && b !== c && a !== c) solid.push(a, b, c); }
  out.index = new Uint32Array(solid); return out;
}
function pick(mesh, index) {
  const map = new Map(), order = [], next = index.map((i) => { if (!map.has(i)) { map.set(i, order.length); order.push(i); } return map.get(i); });
  const take = (from, size) => { const to = new from.constructor(order.length * size); order.forEach((i, k) => { for (let c = 0; c < size; c++) to[k * size + c] = from[i * size + c]; }); return to; };
  return { position: take(mesh.position, 3), normal: take(mesh.normal, 4), paint: take(mesh.paint, 4), glow: take(mesh.glow, 4), index: Uint32Array.from(next) };
}
function far(mesh, share, error) {
  const weights = new Float32Array(mesh.normal.length);
  for (let i = 0; i < weights.length; i += 4) { for (let c = 0; c < 3; c++) weights[i + c] = mesh.normal[i + c] / 127; weights[i + 3] = mesh.paint[i + 1] / 8; }
  const [index] = MeshoptSimplifier.simplifyWithAttributes(mesh.index, mesh.position, 3, weights, 4, [.25, .25, .25, .3], null, Math.max(60, Math.round(mesh.index.length * share / 3) * 3), error, ['Prune', 'Permissive', 'ErrorAbsolute']);
  return pick(mesh, Array.from(index));
}
const drawn = {}, count = (part) => head.places.filter((p) => p.part === part).length;
function add(name, m) {
  const accessor = (array, type, normalized) => document.createAccessor().setArray(array).setType(type).setNormalized(normalized).setBuffer(buffer), n = m.position.length / 3, normal = new Int8Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) normal[i * 3 + c] = m.normal[i * 4 + c];
  const primitive = document.createPrimitive().setMaterial(material).setIndices(accessor(n < 65535 ? Uint16Array.from(m.index) : m.index, 'SCALAR', false))
    .setAttribute('POSITION', accessor(m.position, 'VEC3', false)).setAttribute('NORMAL', accessor(normal, 'VEC3', true)).setAttribute('_PAINT', accessor(m.paint, 'VEC4', true)).setAttribute('_GLOW', accessor(m.glow, 'VEC4', true));
  scene.addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)));
  const level = name.endsWith('.far') ? 'far' : 'near'; drawn[level] = (drawn[level] || 0) + m.index.length / 3 * count(name.split('.')[0]);
  console.log(name.padEnd(18), m.index.length / 3, 'triangles', n, 'corners');
}
for (const m of meshes) { const mesh = weld(m); add(m.name, mesh); if (!m.name.includes('.')) add(m.name + '.far', far(mesh, m.name === 'wheel' ? .07 : .10, .012)); }
await document.transform(reorder({ encoder: MeshoptEncoder }));
document.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await mkdir(new URL('../../../assets/ibex/', import.meta.url), { recursive: true });
const output = 'assets/ibex/ibex.glb';
await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(output, document);
console.log(output, 'drawn', drawn, ((await stat(output)).size / 1048576).toFixed(2), 'MB');
