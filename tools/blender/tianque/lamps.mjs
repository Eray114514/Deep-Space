// Where the lamps of the great assemblies stand, how large they are and which way
// they face: assets/station/lamps.bin, for src/station/far-lamps.js. Run after
// pack.mjs, whose files it reads. Twelve floats a lamp: place, frame (0 fixed,
// 1 residence, 2 train), facing times area, area, paint, brightness.
import { writeFileSync } from 'node:fs';
import { NodeIO } from '@gltf-transform/core';
import { EXTMeshoptCompression } from '@gltf-transform/extensions';
import { MeshoptDecoder } from 'meshoptimizer';
import { farLit } from '../../../src/station/far-lamps.js';

const CELL = 40; // metres: a long strip is a row of points this far apart
const COLUMNS = 12;
await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions([EXTMeshoptCompression]).registerDependencies({ 'meshopt.decoder': MeshoptDecoder });
const rows = [];
for (const file of ['interchange', 'commercial', 'residential', 'industrial', 'terminals']) {
  const doc = await io.read(`assets/station/${file}.glb`);
  for (const node of doc.getRoot().listNodes()) {
    const name = node.getName();
    if (!farLit.test(name)) throw new Error('unknown assembly ' + name);
    const frame = name.startsWith('Residence') ? 1 : name.startsWith('Train') ? 2 : 0;
    const prim = node.getMesh().listPrimitives()[0];
    const [place, coat, index] = [prim.getAttribute('POSITION'), prim.getAttribute('_COAT').getArray(), prim.getIndices().getArray()].map(a => a.getArray?.() ?? a);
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
if (rows.some(r => r.length !== COLUMNS)) throw new Error('row width');
writeFileSync('assets/station/lamps.bin', Buffer.from(Float32Array.from(rows.flat()).buffer));
console.log(rows.length, 'lamps', Math.round(rows.length * COLUMNS * 4 / 1024), 'KiB');
