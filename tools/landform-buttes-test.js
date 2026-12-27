import assert from 'node:assert/strict';
import { createStrata } from '../src/landform/strata.js';
import { check } from './landform-check.mjs';

// A world all over with them, and nothing else that stands up.
const R = 6e5, calm = { seed: 'test', R, pans: 0, necks: 0, domes: 0, canyons: 0, craters: 0, ridges: 0 }, make = () => createStrata({ ...calm, buttes: 1 }), bare = createStrata({ ...calm, buttes: 0 });
// (a block that has broken off at a joint leaves a step as high as itself)
const land = check('buttes', make, { budget: 260, step: 170 });

const out = {}, n = 60000, turn = Math.PI * (3 - Math.sqrt(5)), see = 0.4 * R / 4; let rock = 0, stone = 0, top = 0, under = 0, high = 0;
for (let i = 0; i < n; i++) {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), x = r * Math.cos(turn * i), z = r * Math.sin(turn * i), h = land.sample(x, y, z, see, out) - bare.sample(x, y, z, see);
  under = Math.min(under, h); top = Math.max(top, h); if (h > 0.55 * 200) { rock++; high += out.rock > 0.4; } else if (h > 20) stone += out.rock > 0.1;
}
assert.ok(rock > 0.004 * n && rock < 0.08 * n, `rock stands on ${(rock / n).toFixed(4)}`); assert.ok(high > 0.9 * rock, `${high} of ${rock} high places are rock`);
assert.ok(top > 180 && top < 420, `the highest is ${top.toFixed(0)} m`); assert.ok(under > -30, `ground sinks ${under.toFixed(1)} m`); assert.ok(stone > 0.01 * n, 'no skirts');
console.log('buttes: rock stands on', (rock / n).toFixed(4), 'of the ground, up to', top.toFixed(0), 'm');
