// The yard's exterior, packed from what bake.py and dress.py left in
// assets-src/zhenhai/bake.
//   node tools/blender/zhenhai/pack.mjs [package ...] [kit] [bounds] [lamps]
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { packFittings, packLamps, packStation, store } from '../station-pack.mjs';

const dir = 'assets-src/zhenhai/bake/', target = 'assets/zhenhai/zhenhai-';
// Corners and triangles of every part, by the length of its streams.
const manifest = Object.fromEntries(readdirSync(dir).filter(name => name.endsWith('.vtx')).map(name => name.slice(0, -4))
  .map(name => [name, [statSync(dir + name + '.vtx').size / 60, statSync(dir + name + '.idx').size / 12]]));
const layer = suffix => (...names) => names.map(name => name + suffix).filter(name => manifest[name]);
const shell = layer('_Shell'), trim = layer('_Trim');
// Keep in step with yardShell and yardTrim in src/station/zhenhai.js.
export const packages = {
  frame: shell('Crown', 'Sail', 'Vanes', 'Pylons', 'Rail', 'Ties'),
  arms: shell('Arm0', 'Arm1', 'Arm2', 'Cradles', 'HullA', 'HullB', 'HullC'),
  harbour: shell('Keep0', 'Keep1', 'Keep2'),
  city: trim('Crown', 'Sail', 'Vanes', 'Pylons'),
  rail: trim('Rail', 'Ties'),
  ways: trim('Arm0', 'Arm1', 'Arm2'),
  ships: trim('Cradles', 'HullA', 'HullB', 'HullC'),
  berths: trim('Keep0', 'Keep1', 'Keep2', 'Gate', 'DoorUpper', 'DoorLower'),
};
const only = process.argv.slice(2), wanted = name => !only.length || only.includes(name);
for (const [label, entries] of Object.entries(packages)) {
  if (wanted(label)) await packStation(target + label + '.glb', 'Zhenhai', dir, manifest, entries, {
    // Pilots stand at the berth, and pass the rest of the yard under power.
    grain: name => /^(Gate|Door)/.test(name) ? [1024, 2048, 1024] : name.startsWith('Keep0') ? [128, 32, 512] : [16, 4, 256],
    // The harbour is cut into real sheets down to a few metres.
    seals: name => !/^(Keep|Gate|Door)/.test(name),
  });
}
if (wanted('kit')) packFittings(target + 'kit.bin', [[dir + 'Berth.kit', 0]]);
if (wanted('lamps')) await packLamps(target + 'lamps.bin', ['city', 'rail', 'ways', 'ships', 'berths'].map(name => target + name + '.glb'), name => /^(Gate|Door)/.test(name) ? null : 0);

// Boxes round what stands in every cell of two kilometres: six floats each.
// Autopilot and drive keep their distance from these, not from the hulls.
if (wanted('bounds')) {
  const CELL = 2000, cells = new Map();
  for (const name of [...packages.frame, ...packages.arms, ...packages.harbour]) {
    const read = suffix => { const raw = readFileSync(dir + name + suffix); return raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length); };
    const v = new Float32Array(read('.vtx')), ix = new Uint32Array(read('.idx'));
    for (let t = 0; t < ix.length; t += 3) {
      const p = [0, 1, 2].map(k => v.subarray(ix[t + k] * 15, ix[t + k] * 15 + 3));
      const key = [0, 1, 2].map(j => Math.floor((p[0][j] + p[1][j] + p[2][j]) / 3 / CELL)).join();
      let box = cells.get(key);
      if (!box) cells.set(key, box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
      for (const q of p) for (let j = 0; j < 3; j++) { box[j] = Math.min(box[j], q[j]); box[j + 3] = Math.max(box[j + 3], q[j]); }
    }
  }
  store(target + 'bounds.bin', Buffer.from(Float32Array.from([...cells.values()].flat()).buffer));
  console.log(target + 'bounds.bin', cells.size, 'cells');
}
