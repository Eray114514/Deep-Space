// What the packers of both stations share: corner streams to meshopt GLBs, the
// table of small works and the table of far lamps.
// Preserve metres and the custom department/paint data at the vertex corners.
import { readFileSync, writeFileSync } from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { Document, NodeIO, VertexLayout } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer';
import { stationPanels } from './station-panels.mjs';

const CORNER = 15;
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready]);
/** Windows refuses to overwrite a file that another program has mapped. */
export function store(file, bytes) {
  for (let left = 40; ; left--) {
    try { return writeFileSync(file, bytes); }
    catch (e) { if (!left || !['UNKNOWN', 'EBUSY', 'EPERM'].includes(e.code)) throw e; }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
}

export const io = new NodeIO()
  .registerExtensions([EXTMeshoptCompression])
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder })
  .setVertexLayout(VertexLayout.SEPARATE);

const solid = (v, ix) => ix.filter((_, k) => {
  const [a, b, c] = [0, 1, 2].map(j => ix[k - k % 3 + j] * CORNER);
  const p = [0, 1, 2].map(j => v[b + j] - v[a + j]), q = [0, 1, 2].map(j => v[c + j] - v[a + j]);
  return Math.hypot(p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]) > 1e-7;
});

/** One GLB of several assemblies. `grain(name)`: steps per metre of places and of
 * sheet coordinates, and per unit of normals. `seals(name)`: takes the drawn
 * expansion seals of a hull not cut into sheets. */
export async function packStation(file, title, dir, manifest, entries, { grain, seals }) {
  const doc = new Document(), scene = doc.createScene(title), buf = doc.createBuffer();
  let triangles = 0;
  for (const name of entries) {
    const [count, faces] = manifest[name];
    const mesh = doc.createMesh(name), prim = doc.createPrimitive();
    const raw = readFileSync(dir + name + '.vtx');
    const data = new Float32Array(raw.buffer, raw.byteOffset, count * CORNER);
    const bytes = readFileSync(dir + name + '.idx');
    const ix = new Uint32Array(bytes.buffer, bytes.byteOffset, faces * 3);
    const panels = stationPanels(name, data, CORNER, ix, seals(name));
    const [grid, chart, turn] = grain(name);
    // Round to what can be seen, or the low bytes of every float are noise
    // that no codec removes. Slivers lost to it are dropped with their area.
    for (let i = 0; i < count * CORNER; i += CORNER) for (let j = 0; j < 3; j++) data[i + j] = Math.round(data[i + j] * grid) / grid;
    const whole = solid(data, ix);
    for (const [semantic, start, num] of [['POSITION', 0, 3], ['NORMAL', 3, 3], ['TEXCOORD_0', 6, 2], ['_AXIS', 8, 4], ['_COAT', 11, 4]]) {
      const dst = start === 11 ? new Int16Array(count * 4) : start === 8 ? new Int8Array(count * 4) : new Float32Array(count * num);
      for (let i = 0; i < count; i++) for (let j = 0; j < num; j++) {
        const value = data[i * CORNER + start + j];
        let encoded = value;
        if (start === 11) encoded = Math.round(j === 3 ? 1024 * value : 32767 * value);
        if (start === 8) encoded = j === 3 ? panels[i] : Math.round(value * 127);
        if (start === 6) encoded = Math.round(value * chart) / chart;
        if (start === 3) encoded = Math.round(value * turn) / turn;
        dst[i * num + j] = encoded;
      }
      prim.setAttribute(semantic, doc.createAccessor().setType('VEC' + num).setBuffer(buf).setArray(dst));
    }
    prim.setIndices(doc.createAccessor().setType('SCALAR').setBuffer(buf).setArray(count > 65535 ? whole : Uint16Array.from(whole)));
    mesh.addPrimitive(prim);
    scene.addChild(doc.createNode(name).setMesh(mesh));
    triangles += whole.length / 3;
  }
  doc.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const binary = await io.writeBinary(doc);
  console.log(file, triangles, 'triangles', Math.round(binary.length / 1024), 'KiB');
  store(file, binary);
}

/** Where every small part stands, 24 bytes each. `lists` are [.kit file, frame]; frame 0 is the fixed hull. */
export function packFittings(file, lists) {
  const rows = lists.flatMap(([path, frame]) => {
    const raw = readFileSync(path);
    const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
    return Array.from({ length: data.length / 12 }, (_, i) => ({ frame, data: data.subarray(i * 12, i * 12 + 12) }));
  });
  const n = rows.length, bytes = new ArrayBuffer(4 + n * 24);
  new Uint32Array(bytes, 0, 1)[0] = n;
  const place = new Float32Array(bytes, 4, n * 3), turn = new Int16Array(bytes, 4 + n * 12, n * 4), look = new Uint8Array(bytes, 4 + n * 20, n * 4);
  const m = new Matrix4(), q = new Quaternion(), x = new Vector3(), y = new Vector3(), z = new Vector3();
  rows.forEach(({ frame, data }, i) => {
    place.set(data.subarray(1, 4), i * 3);
    x.fromArray(data, 4); y.fromArray(data, 7); z.crossVectors(x, y);
    q.setFromRotationMatrix(m.makeBasis(x, y, z)).normalize();
    turn.set([q.x, q.y, q.z, q.w].map(v => Math.round(v * 32767)), i * 4);
    look.set([data[0], frame, Math.min(255, Math.round(data[10] * 100)), Math.min(255, Math.round(data[11] * 50))], i * 4);
  });
  store(file, new Uint8Array(bytes));
  console.log(file, n, 'fittings', Math.round(bytes.byteLength / 1024), 'KiB');
}

const CELL = 40; // metres: a long strip is a row of points this far apart

/** Where the lamps stand, how large they are and which way they face, for
 * src/station/far-lamps.js. Twelve floats a lamp: place, frame, facing times
 * area, area, paint, brightness. `frameOf(name)` is null for what is left out. */
export async function packLamps(file, sources, frameOf) {
  const rows = [];
  for (const source of sources) {
    const doc = await io.read(source);
    for (const node of doc.getRoot().listNodes()) {
      const name = node.getName(), frame = frameOf(name);
      if (frame === null) continue;
      const prim = node.getMesh().listPrimitives()[0];
      const [place, coat, index] = [prim.getAttribute('POSITION'), prim.getAttribute('_COAT'), prim.getIndices()].map(a => a.getArray());
      const cells = new Map();
      const corner = (v) => [place[v * 3], place[v * 3 + 1], place[v * 3 + 2]];
      const add = (tri, paint, power) => {
        const [a, b, c] = tri, p = b.map((x, i) => x - a[i]), q = c.map((x, i) => x - a[i]);
        const edges = [[a, b], [b, c], [c, a]].map(([s, t]) => Math.hypot(...s.map((x, i) => x - t[i])));
        const longest = edges.indexOf(Math.max(...edges));
        if (edges[longest] > CELL) {
          const [s, t, far] = [[a, b, c], [b, c, a], [c, a, b]][longest], mid = s.map((x, i) => (x + t[i]) / 2);
          add([s, mid, far], paint, power); add([mid, t, far], paint, power);
          return;
        }
        const n = [p[1] * q[2] - p[2] * q[1], p[2] * q[0] - p[0] * q[2], p[0] * q[1] - p[1] * q[0]].map(x => x / 2), area = Math.hypot(...n);
        const centre = a.map((x, i) => (x + b[i] + c[i]) / 3), key = centre.map(x => Math.floor(x / CELL)).join() + '/' + power;
        let cell = cells.get(key);
        if (!cell) cells.set(key, cell = { at: [0, 0, 0], n: [0, 0, 0], paint: [0, 0, 0], area: 0, power });
        for (let i = 0; i < 3; i++) { cell.at[i] += centre[i] * area; cell.n[i] += n[i]; cell.paint[i] += paint[i] * area; }
        cell.area += area;
      };
      for (let i = 0; i < index.length; i += 3) {
        const v = index[i], power = -coat[v * 4 + 3] / 1024;
        if (power > .5 && power < 11.5) add([0, 1, 2].map(k => corner(index[i + k])), [0, 1, 2].map(k => coat[v * 4 + k] / 32767), power);
      }
      let kept = 0;
      for (const { at, n, paint, area, power } of cells.values()) {
        if (area < 4) continue;
        rows.push([...at.map(x => x / area), frame, ...n, area, ...paint.map(x => x / area), power]); kept++;
      }
      console.log(name.padEnd(16), kept, 'lamps');
    }
  }
  store(file, Buffer.from(Float32Array.from(rows.flat()).buffer));
  console.log(file, rows.length, 'lamps');
}
