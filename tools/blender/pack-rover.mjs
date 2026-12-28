// Weld, thin and compress what tools/blender/rover/export.py wrote.
//
//   node tools/blender/pack-rover.mjs argali|stork|slope
//
// Every large mesh also gets a `.far` copy for when it is a few dozen pixels high.
import { readFile } from 'node:fs/promises';
import { stat, mkdir } from 'node:fs/promises';
import { Document, NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS, EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { reorder } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const what = process.argv[2];
const raw = new URL(`../../test-results/rover/raw/${what}`, import.meta.url);
const head = JSON.parse(await readFile(new URL(raw + '.json'), 'utf8'));
const bin = await readFile(new URL(raw + '.bin'));
await MeshoptEncoder.ready;
await MeshoptSimplifier.ready;

const document = new Document();
document.createExtension(KHRMeshQuantization).setRequired(true);
const buffer = document.createBuffer();
const scene = document.createScene(what);
const { meshes, ...extras } = head;
scene.setExtras(extras);
const material = document.createMaterial('rover');

const GRID = 8192; // positions on an eighth of a millimetre: they pack better
const octets = (n) => Math.round(Math.max(-1, Math.min(1, n)) * 127);
const view = (T, offset, length) => new T(bin.buffer.slice(bin.byteOffset + offset, bin.byteOffset + offset + length * T.BYTES_PER_ELEMENT));

function weld(m) {
  const position = view(Float32Array, m.position, m.count * 3), normal = view(Float32Array, m.normal, m.count * 3);
  const paint = view(Uint8Array, m.paint, m.count * 4), glow = view(Uint8Array, m.glow, m.count * 4);
  const uv = m.uv === undefined ? null : view(Float32Array, m.uv, m.count * 2);
  const seen = new Map();
  const index = new Uint32Array(m.count), keep = [];
  for (let i = 0; i < m.count; i++) {
    const key = [
      Math.round(position[i * 3] * GRID), Math.round(position[i * 3 + 1] * GRID), Math.round(position[i * 3 + 2] * GRID),
      octets(normal[i * 3]) >> 1, octets(normal[i * 3 + 1]) >> 1, octets(normal[i * 3 + 2]) >> 1,
      // light and wear within a step or two of each other are one corner
      paint[i * 4] >> 1, paint[i * 4 + 1], paint[i * 4 + 2] >> 3, paint[i * 4 + 3] >> 3, uv ? uv[i * 2].toFixed(5) + uv[i * 2 + 1].toFixed(5) : 0,
    ].join();
    let at = seen.get(key);
    if (at === undefined) { at = keep.length; seen.set(key, at); keep.push(i); }
    index[i] = at;
  }
  const n = keep.length;
  const out = { position: new Float32Array(n * 3), normal: new Int8Array(n * 4), paint: new Uint8Array(n * 4), glow: new Uint8Array(n * 4), uv: uv && new Float32Array(n * 2) };
  keep.forEach((i, k) => {
    for (let c = 0; c < 3; c++) {
      out.position[k * 3 + c] = Math.round(position[i * 3 + c] * GRID) / GRID;
      out.normal[k * 4 + c] = octets(normal[i * 3 + c]);
    }
    for (let c = 0; c < 4; c++) { out.paint[k * 4 + c] = paint[i * 4 + c]; out.glow[k * 4 + c] = glow[i * 4 + c]; }
    if (uv) { out.uv[k * 2] = uv[i * 2]; out.uv[k * 2 + 1] = 1 - uv[i * 2 + 1]; }
  });
  // slivers that closed up on the grid
  const solid = [];
  for (let t = 0; t < m.count; t += 3) {
    const [a, b, c] = [index[t], index[t + 1], index[t + 2]];
    if (a !== b && b !== c && a !== c) solid.push(a, b, c);
  }
  out.index = new Uint32Array(solid);
  return out;
}

function pick(mesh, index) {
  const map = new Map(), order = [];
  const next = index.map((i) => { if (!map.has(i)) { map.set(i, order.length); order.push(i); } return map.get(i); });
  const take = (from, size) => { const to = new from.constructor(order.length * size); order.forEach((i, k) => { for (let c = 0; c < size; c++) to[k * size + c] = from[i * size + c]; }); return to; };
  return { position: take(mesh.position, 3), normal: take(mesh.normal, 4), paint: take(mesh.paint, 4), glow: take(mesh.glow, 4), uv: mesh.uv && take(mesh.uv, 2), index: Uint32Array.from(next) };
}

function far(mesh, share, error) {
  const weights = new Float32Array(mesh.normal.length / 4 * 4);
  for (let i = 0; i < weights.length; i += 4) {
    for (let c = 0; c < 3; c++) weights[i + c] = mesh.normal[i + c] / 127;
    weights[i + 3] = mesh.paint[i + 1] / 8; // hold the borders between finishes
  }
  const target = Math.max(60, Math.round(mesh.index.length * share / 3) * 3);
  const [index] = MeshoptSimplifier.simplifyWithAttributes(mesh.index, mesh.position, 3, weights, 4, [.25, .25, .25, .3], null, target, error, ['Prune', 'Permissive', 'ErrorAbsolute']);
  return pick(mesh, Array.from(index));
}

let total = 0;
function add(name, m) {
  const accessor = (array, type, normalized) => document.createAccessor().setArray(array).setType(type).setNormalized(normalized).setBuffer(buffer);
  const n = m.position.length / 3;
  const normal = new Int8Array(n * 3);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) normal[i * 3 + c] = m.normal[i * 4 + c];
  const primitive = document.createPrimitive().setMaterial(material)
    .setIndices(accessor(n < 65535 ? Uint16Array.from(m.index) : m.index, 'SCALAR', false))
    .setAttribute('POSITION', accessor(m.position, 'VEC3', false)).setAttribute('NORMAL', accessor(normal, 'VEC3', true))
    .setAttribute('_PAINT', accessor(m.paint, 'VEC4', true)).setAttribute('_GLOW', accessor(m.glow, 'VEC4', true));
  if (m.uv) primitive.setAttribute('TEXCOORD_0', accessor(m.uv, 'VEC2', false));
  scene.addChild(document.createNode(name).setMesh(document.createMesh(name).addPrimitive(primitive)));
  total += m.index.length / 3;
  console.log(name.padEnd(22), m.index.length / 3, 'triangles', n, 'corners');
}
// Inside a bell the fire is beyond any range the bake can hold: bright at the throat, and less of it at every hoop to the lip.
function throat({ position, normal, paint, glow }) {
  const plume = head.finishes.indexOf('plume');
  for (let i = 0; i * 4 < glow.length; i++) {
    const [x, y, z] = position.subarray(i * 3), r = Math.hypot(x, z);
    if (y < -.858 || y > -.43 || r > .346 || paint[i * 4 + 1] === plume) continue;
    if (r > .02 && (x * normal[i * 4] + z * normal[i * 4 + 2]) / r > 20) continue;      // the outside of it
    const t = (y + .858) / .42;
    glow[i * 4] = Math.round(255 * Math.sqrt(.03 + .97 * Math.max(0, t) ** 2.4));
  }
}

for (const m of meshes) {
  const mesh = weld(m);
  if (/^pod(\.fine)?$/.test(m.name)) throat(mesh);
  add(m.name, mesh);
  if (!m.name.includes('.') && !/cabin|needle|yoke/.test(m.name)) add(m.name + '.far', far(mesh, m.name === 'body' ? .10 : .14, .02));
}
await document.transform(reorder({ encoder: MeshoptEncoder }));
document.createExtension(EXTMeshoptCompression).setRequired(true).setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
await mkdir(new URL('../../assets/rover/', import.meta.url), { recursive: true });
const output = `assets/rover/${what}.glb`;
await new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder }).write(output, document);
console.log(output, total, 'triangles', ((await stat(output)).size / 1048576).toFixed(2), 'MB');
