import assert from 'node:assert/strict';
import { createCraters } from '../src/landform/craters.js';
import { check } from './landform-check.mjs';
import { Bare, bareSpec } from '../src/landform/bare.js';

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

// ---- where there is no air: old craters worn down among fresh ones, lava in flows, rays in pieces
const bare = (more) => new Bare(bareSpec({ seed: 'test', R: 338000, type: 'barren', isMoon: true, gravity: 0.16, formation: {}, ...more }));
const airless = check('craters: no air', () => createCraters({ seed: 'test', R: 338000, gravity: 0.16, lunar: true }), { budget: 210 });
const wear = (land) => { const list = []; for (const bed of land.layers.slice(0, 5)) for (let slot = 0; slot < bed.counts.length; slot++) for (let i = 0; i < bed.counts[slot]; i++) list.push(bed.data[(slot * 14 + i) * 30 + 12]); return list; };
const worn = wear(airless), plain = wear(moon), share = (list, f) => list.filter(f).length / list.length;
assert.ok(share(worn, (v) => v > 0.6) > 0.35 && share(worn, (v) => v < 0.3) > 0.03, 'most great craters are old, and some are not');
assert.ok(share(plain, (v) => v > 0.6) < share(worn, (v) => v > 0.6), 'they were all alike before');
{
  // reflectance as measured on the Moon: seas near 0.07, highlands about twice that, nothing near white
  const land = bare({ airless: true }), o = {}, c = {}, sea = [], high = [];
  for (let i = 0; i < 6000; i++) { const y = 1 - 2 * (i + 0.5) / 6000, r = Math.sqrt(1 - y * y); land.sample(r * Math.cos(turn * i), y, r * Math.sin(turn * i), 2e4, o); land.colour(o, c); (o.first > 0.9 ? sea : o.first < 0.1 ? high : []).push(c.g); }
  const mean = (a) => a.reduce((p, v) => p + v, 0) / a.length, most = Math.max(...sea, ...high);
  assert.ok(mean(sea) > 0.045 && mean(sea) < 0.09, `seas give back ${mean(sea).toFixed(3)}`); assert.ok(mean(high) > 0.10 && mean(high) < 0.17, `highlands give back ${mean(high).toFixed(3)}`);
  assert.ok(mean(high) / mean(sea) > 1.6, 'land and sea are told apart'); assert.ok(most < 0.40, `nothing is white: ${most.toFixed(3)}`);
  console.log('craters: seas', mean(sea).toFixed(3), 'highlands', mean(high).toFixed(3), 'most', most.toFixed(3));
}
