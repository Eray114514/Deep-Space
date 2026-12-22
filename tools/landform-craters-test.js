import assert from 'node:assert/strict';
import { createCraters } from '../src/landform/craters.js';
import { check } from './landform-check.mjs';

const moon = check('craters: airless moon', () => createCraters({ seed: 'test', R: 338000, gravity: 0.16 }), { budget: 170 });
check('craters: barren planet', () => createCraters({ seed: 'test', R: 1.6e6, gravity: 0.4, mare: 0.3 }), { budget: 170 });
check('craters: thin cover on another world', () => createCraters({ seed: 'test', R: 1.2e6, gravity: 0.4, density: 0.15, basins: 0, mare: 0, swell: 0, hills: 0, heroes: 1 }), { budget: 100 });

// no crater is dropped for want of room in the lists
for (const bed of [...moon.layers, ...moon.rays]) assert.ok(Math.max(...bed.counts) < 14, 'a block holds all its craters');

// the level of the lava can be handed to another copy, which then skips the search
const twin = createCraters({ seed: 'test', R: 338000, gravity: 0.16, tide: moon.tide });
assert.equal(twin.sample(0.6, 0.48, 0.64, 1e12), moon.sample(0.6, 0.48, 0.64, 1e12));
// it drowns the share asked for, and youth clears the ground
let wet = 0, rough = 0, clear = 0; const n = 4000, out = {}, turn = Math.PI * (3 - Math.sqrt(5));
for (let i = 0; i < n; i++) {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), x = r * Math.cos(turn * i), z = r * Math.sin(turn * i);
  const h = moon.sample(x, y, z, 1e12, out); wet += out.mare; rough += h * h; clear += moon.sample(x, y, z, 1e12, null, 1.1) ** 2;
}
assert.ok(Math.abs(wet / n - 0.17) < 0.05, `lava covers ${(wet / n).toFixed(3)}`);
assert.ok(clear < rough, 'renewed ground is calmer');
console.log('craters: lava covers', (wet / n).toFixed(3));
