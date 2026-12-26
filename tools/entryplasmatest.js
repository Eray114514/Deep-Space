// The air found round a hull (src/entry-plasma.js): node tools/entryplasmatest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { entryField, entrySparks, plasmaSource, PLASMA_LAYOUT } from '../src/entry-plasma.js';
import { hullDistanceSource } from '../src/voyage-shell.js';

// A plain body, blunt at the bow: 5 m across, 3 m high, 38 m long.
const hull = (x, y, z) => {
  const k = Math.hypot(x / 5, y / 3, (z + 3) / 19);
  return k * (k - 1) / Math.max(1e-6, Math.hypot(x / 25, y / 9, (z + 3) / 361));
};
const { flow, heat } = entryField(hull);
const { width: nx, height: ny, depth: nz } = flow.image;
const value = THREE.DataUtils.fromHalfFloat, cell = .5;
const at = (x, y, z) => 4 * ((Math.round((z + 27) / cell - .5) * ny + Math.round((y + 13) / cell - .5)) * nx + Math.round(x / cell - .5));

assert.equal(heat.image.data.length, nx * ny * nz * 4);
let low = Infinity, high = 0;
for (let i = 2; i < flow.image.data.length; i += 4) { const g = value(flow.image.data[i]); assert.ok(Number.isFinite(g)); low = Math.min(low, g); high = Math.max(high, g); }
assert.ok(low >= 0 && high <= 1.3 && high > .15, `glow ${low}..${high}`);

const glow = (...p) => value(flow.image.data[at(...p) + 2]), met = (...p) => heat.image.data[at(...p)] / 255;
assert.ok(glow(.25, .25, -26.5) < .001, 'nothing glows ahead of her');
assert.ok(met(.25, -.25, -22.25) > .8, 'the bow meets the air squarely');
assert.ok(met(.25, 3.75, 12.25) < .05, 'her lee side does not');
assert.ok(glow(.25, -3.75, 8.25) > glow(.25, 3.75, 8.25), 'the belly carries more heat than the back');
assert.ok(glow(.25, 0.25, 26.25) > .01, 'and a sheet of it goes on behind her');
assert.ok(value(flow.image.data[at(.25, .25, -26.25) + 3]) > 0 && value(flow.image.data[at(.25, .25, 0.25) + 3]) < 0, 'the shock lies ahead of the bow, round the hull');

const seeds = entrySparks(hull, 120);
assert.equal(seeds.length, 360);
for (let i = 0; i < seeds.length; i += 3) assert.ok(hull(...seeds.slice(i, i + 3)) <= .35 && seeds[i + 2] < 0, 'sparks come off the skin that faces the air');
assert.deepEqual(entrySparks(hull, 120), seeds);

const code = plasmaSource(hullDistanceSource);
for (const [, name] of code.matchAll(/U\.(\w+)/g)) assert.ok(PLASMA_LAYOUT.some(([field]) => field === name), name);
for (const word of ['from', 'active', 'pass', 'move', 'target', 'ref', 'self', 'final']) assert.ok(!new RegExp(`(let|var) ${word}\\b`).test(code), `"${word}" is reserved in WGSL`);
console.log(`Entry plasma: ${nx}x${ny}x${nz}, glow up to ${high.toFixed(2)}, 120 sparks.`);
