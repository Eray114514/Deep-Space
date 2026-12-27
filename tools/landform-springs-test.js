// The hot springs of src/landform/springs.js: the same place says the same, no pool is cut off by the
// edge of its cell, and the shader has the same numbers as the CPU.
import assert from 'node:assert/strict';
import { TerrainHeightField } from '../src/terrain-height-field.js';
import { position } from '../src/landform/lattice.js';
import { REGION, springAt, springCells, springPool, springsAbout } from '../src/landform/springs.js';
import { SPRINGS_WGSL } from '../src/webgpu/world/materials/springs-wgsl.js';

const R = 3.7e6, field = { R, fieldAt: TerrainHeightField.prototype.fieldAt }, n = springCells(R), edge = Math.PI / 2 * R / n, d = { x: 0, y: 0, z: 0 }, o = {}, q = {};
const at = (f, s, t) => { position(f, s / n, t / n, d); return springAt(field, d, o); };
let basins = 0, wide = 0, most = 0, water = 0, floor = 0, looked = 0;
for (let k = 0; k < 900; k++) {
  const f = k % 6, X = (k * 37 + 5) % (n / REGION), Y = (k * 71 + 13) % (n / REGION); at(f, X * REGION + 8, Y * REGION + 8); if (o.floor < 0.9) continue; basins++;
  for (let j = 0; j < 40; j++) { at(f, (X + 0.0125 + j / 40) * REGION, (Y + ((j * 17 + 0.5) % 40) / 40) * REGION); looked++; floor += o.floor; water += o.clear < 0; }
  for (let i = 0; i < REGION; i++) for (let j = 0; j < REGION; j++) {
    const x = X * REGION + i, y = Y * REGION + j, pool = springPool(R, f, x, y, q); if (!pool) continue; wide++; most = Math.max(most, pool.radius);
    springAt(field, pool, o); assert(o.clear < -0.5 * pool.radius, 'the middle of a pool is water'); assert(Math.abs(o.radius - pool.radius) < 1e-3);
    if (wide < 60) for (let e = 0; e < 40; e++) for (const [s, t] of [[x + 1e-4, y + (e + 0.5) / 40], [x + 1 - 1e-4, y + (e + 0.5) / 40], [x + (e + 0.5) / 40, y + 1e-4], [x + (e + 0.5) / 40, y + 1 - 1e-4]]) { at(f, s, t); assert(o.clear > 0, 'no pool runs into the next cell'); }
  }
}
assert(basins > 200 && basins < 500, `${basins} basins in 900 regions`); assert(wide / basins > 4 && wide / basins < 30, 'wide pools in a basin'); assert(most > 0.13 * edge && most < 0.156 * edge, `the widest is ${most} m`);
// the pools about a place are the ones of the cells about it, over the seams of the faces too
for (const [f, s, t] of [[1, 0.5, 0.31], [3, 0.0004, 0.6], [4, 0.72, 0.9997]]) {
  position(f, s, t, d); const all = springsAbout(R, d, 24); assert(all.length > 3, `${all.length} pools about ${f} ${s} ${t}`);
  for (const pool of all) { springAt(field, pool, o); assert(o.clear < 0); assert(Math.hypot(pool.x - d.x, pool.y - d.y, pool.z - d.z) * R < 26 * edge * 1.6); }
}
const flat = SPRINGS_WGSL.replace(/\s+/g, ' '); for (const text of ['0.030 + 0.125 * pow(own.y, 2.2)', '0.028 + 0.12 * pow(small.y, 2.4)', '3.0 + 2.6 * region.w', 'region.x > 0.34', '0.62 * smoothstep(0.0, 0.45']) assert(flat.includes(text), text);
console.log(`springs: ok, ${basins} basins in 900 regions, ${(wide / basins).toFixed(1)} wide pools in each, the widest ${Math.round(most)} m; sinter on ${(floor / looked).toFixed(2)} of a basin's country, water on ${(water / looked).toFixed(3)}`);
