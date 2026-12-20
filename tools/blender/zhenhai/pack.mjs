// Pack the Zhenhai dockyard streams from build.py into meshopt GLBs.
//   node tools/blender/zhenhai/pack.mjs [package ...]
// Corner layout from build.py (19 floats): position 3, normal 3, sheet uv 2,
// sheet axis 3, sqrt paint 3, finish kind 1, sky visibility 1, sqrt warm and
// cool flood 2, berth finish 1.
// Each assembly is cut into cells so positions fit 16-bit fixed point around
// the cell centre: 4 km cells at 1/8 m for the megastructure, 1 km cells at
// 1/32 m for the keeps a pilot flies along. The node's translation and
// scale restore station metres. Triangles too long for a cell keep float
// positions in a "span" mesh. Sheet coordinates are two 16-bit pairs: 512 m cells and
// 1/32 m fractions, or 1/16384 of a stencil chart. zhenhai.js rebuilds one
// float geometry per assembly from these.
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { Document, NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRMeshQuantization } from '@gltf-transform/extensions';
import { MeshoptEncoder } from 'meshoptimizer';
import { PNG } from 'pngjs';
import { stationPanels } from '../station-panels.mjs';

const dir = 'assets-src/zhenhai/build/';
const target = 'assets/zhenhai/';
const manifest = JSON.parse(readFileSync(dir + 'manifest.json', 'utf8'));
await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression, KHRMeshQuantization])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder })
  .setVertexLayout(VertexLayout.SEPARATE);
mkdirSync(target, { recursive: true });

// The crown, arms and hulls carry the silhouette. The keeps and gate come
// in with the approach. The gate is authored in berth coordinates.
export const packages = {
  crown: ['Crown', 'Sail', 'Vanes', 'Pylons'],
  arms: ['Arm0', 'Arm1', 'Arm2', 'Ties', 'Rail'],
  hulls: ['HullA', 'HullB', 'HullC', 'Cradles'],
  keeps: ['Keeps'],
  gate: ['Gate', 'DoorUpper', 'DoorLower'],
};
const STRIDE = 19;
// Cell edge, fixed-point steps per metre, longest triangle kept in a cell.
const FINE = [1024, 32, 400], COARSE = [4096, 8, 1600];
const grain = name => name === 'Keeps' ? FINE : COARSE;
let limit = 0;

function chunks(name, data, ix) {
  // Berth-local parts stay whole: they move as rigid leaves.
  const local = /^(Gate|Door)/.test(name);
  const [CELL, , SPAN] = grain(name);
  const groups = new Map();
  for (let t = 0; t < ix.length; t += 3) {
    let key = 'whole';
    if (!local) {
      const a = ix[t] * STRIDE, b = ix[t + 1] * STRIDE, c = ix[t + 2] * STRIDE;
      let long = false;
      const cell = [0, 0, 0];
      for (let j = 0; j < 3; j++) {
        const lo = Math.min(data[a + j], data[b + j], data[c + j]), hi = Math.max(data[a + j], data[b + j], data[c + j]);
        if (hi - lo > SPAN) long = true;
        cell[j] = Math.floor((data[a + j] + data[b + j] + data[c + j]) / 3 / CELL);
      }
      key = long ? 'span' : cell.join(',');
    }
    let g = groups.get(key);
    if (!g) groups.set(key, g = []);
    g.push(ix[t], ix[t + 1], ix[t + 2]);
  }
  return groups;
}

for (const [label, entries] of Object.entries(packages)) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(label)) continue;
  const present = entries.filter(name => manifest[name] && existsSync(dir + name + '.vtx'));
  if (!present.length) continue;
  const doc = new Document();
  const scene = doc.createScene('Zhenhai');
  const buf = doc.createBuffer();
  let triangles = 0, meshes = 0;
  for (const name of present) {
    const [count, faces] = manifest[name];
    const raw = readFileSync(dir + name + '.vtx');
    const data = new Float32Array(raw.buffer, raw.byteOffset, count * STRIDE);
    const bytes = readFileSync(dir + name + '.idx');
    const all = new Uint32Array(bytes.buffer, bytes.byteOffset, faces * 3);
    const panels = stationPanels(name, data, STRIDE, all);
    let part = 0;
    for (const [key, list] of chunks(name, data, all)) {
      const remap = new Map();
      const ids = [];
      const index = new Uint32Array(list.length);
      for (let i = 0; i < list.length; i++) {
        let id = remap.get(list[i]);
        if (id === undefined) { id = ids.length; remap.set(list[i], id); ids.push(list[i]); }
        index[i] = id;
      }
      const n = ids.length;
      const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
      for (const id of ids) for (let j = 0; j < 3; j++) {
        min[j] = Math.min(min[j], data[id * STRIDE + j]);
        max[j] = Math.max(max[j], data[id * STRIDE + j]);
      }
      const whole = key === 'whole', span = key === 'span';
      const centre = whole || span ? [0, 0, 0] : min.map((v, j) => Math.round((v + max[j]) / 2));
      const reach = Math.max(...min.map((v, j) => Math.max(Math.abs(v - centre[j]), Math.abs(max[j] - centre[j]))));
      const scale = span ? 1 : whole ? 64 : grain(name)[1];
      if (!span && reach * scale > 32700) throw new Error(name + ' ' + key + ' exceeds fixed-point range');
      const position = span ? new Float32Array(n * 3) : new Int16Array(n * 3);
      const uv = new Int16Array(n * 4), normal = new Int8Array(n * 4), axis = new Int8Array(n * 4);
      const coat = new Int16Array(n * 4), light = new Uint8Array(n * 4);
      ids.forEach((id, i) => {
        const o = id * STRIDE;
        const kind = data[o + 14];
        for (let j = 0; j < 3; j++) {
          position[i * 3 + j] = span ? data[o + j] : Math.round((data[o + j] - centre[j]) * scale);
          normal[i * 4 + j] = Math.round(data[o + 3 + j] * 127);
          axis[i * 4 + j] = Math.round(data[o + 8 + j] * 127);
          coat[i * 4 + j] = Math.round(Math.min(1, Math.max(0, data[o + 11 + j])) * 32767);
        }
        for (let j = 0; j < 2; j++) {
          const t = data[o + 6 + j];
          if (kind > 3.5) {
            uv[i * 4 + 2 + j] = Math.max(-32768, Math.min(32767, Math.round(t * 16384)));
          } else {
            const cell = Math.round(t / 512);
            uv[i * 4 + j] = cell;
            uv[i * 4 + 2 + j] = Math.round((t - cell * 512) * 32);
          }
        }
        coat[i * 4 + 3] = Math.round(kind * 1024);
        axis[i * 4 + 3] = panels[id];
        for (let j = 0; j < 4; j++) light[i * 4 + j] = Math.round(Math.min(1, Math.max(0, data[o + 15 + j])) * 255);
      });
      const prim = doc.createPrimitive();
      const put = (semantic, type, array, normalized = false) => prim.setAttribute(semantic,
        doc.createAccessor().setType(type).setBuffer(buf).setArray(array).setNormalized(normalized));
      put('POSITION', 'VEC3', position);
      put('_SHEET', 'VEC4', uv);
      put('_NORMAL', 'VEC4', normal, true);
      put('_AXIS', 'VEC4', axis, true);
      put('_COAT', 'VEC4', coat);
      put('_LIGHT', 'VEC4', light, true);
      prim.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buf)
        .setArray(n > 65535 ? index : Uint16Array.from(index)));
      const id = whole ? name : name + '_' + (key === 'span' ? 'span' : part++);
      scene.addChild(doc.createNode(id).setMesh(doc.createMesh(id).addPrimitive(prim))
        .setTranslation(centre).setScale([1 / scale, 1 / scale, 1 / scale]).setExtras({ assembly: name }));
      triangles += list.length / 3;
      meshes++;
    }
  }
  doc.createExtension(KHRMeshQuantization).setRequired(true);
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const binary = await io.writeBinary(doc);
  limit = Math.max(limit, binary.length);
  console.log(label, triangles, 'triangles', meshes, 'meshes', Math.round(binary.length / 1024), 'KiB');
  writeFileSync(target + 'zhenhai-' + label + '.glb', binary);
}
// Orbit-visible points of light: 11 floats each (position, facing, colour, size, kind).
if (existsSync(dir + 'sprites.bin')) writeFileSync(target + 'zhenhai-lights.bin', readFileSync(dir + 'sprites.bin'));
if (process.argv.length === 2 || process.argv.includes('gate')) {
  const data = readFileSync(dir + 'apron.rgb');
  if (data.length !== 1024 * 512 * 3) throw new Error('D04 apron bake size mismatch');
  writeFileSync(target + 'apron.png', PNG.sync.write({ data, width: 1024, height: 512 },
    { inputColorType: 2, colorType: 2, inputHasAlpha: false }));
}
if (limit > 23 * 1024 * 1024) throw new Error('A package exceeds the 23 MiB hosting margin: split it');
