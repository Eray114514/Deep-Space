import assert from 'node:assert/strict';
import { createStrata } from '../src/landform/strata.js';
import { createDesert } from '../src/landform/desert.js';
import { check } from './landform-check.mjs';

const R = 4e5, beds = check('pans: among beds of rock', () => createStrata({ seed: 'test', R, pans: 0.6, brine: 0.6 }), { budget: 260, step: 60 });
// (blocks of rock stand out by different amounts: a joint between two is a step)
check('pans: between dunes', () => createDesert({ seed: 'test', R: 1.2e6, pans: 0.6, brine: 0.6 }), { budget: 400, step: 60 });

// Salt lies level, brine to a millimetre, and nowhere else are both of the other colours at once.
const out = {}, n = 30000, turn = Math.PI * (3 - Math.sqrt(5)), see = 0.4 * R / 4; let salt = 0, wet = 0, slope = 0, brim = 0, both = 0;
for (let i = 0; i < n; i++) {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), x = r * Math.cos(turn * i), z = r * Math.sin(turn * i), h = beds.sample(x, y, z, see, out);
  if (!(out.salt > 0)) both = Math.max(both, out.pale + out.green);
  if (!(out.salt > 0.995)) continue;
  salt++; let deep = out.wet > 0.995; wet += deep; const e = 20 / R, tilt = Math.abs(beds.sample(x - z / r * e, y, z + x / r * e, see, out) - h) / 20;
  if (!(out.salt > 0.995)) continue;                                      // (past the shore)
  deep &&= out.wet > 0.995;
  slope = Math.max(slope, tilt); if (deep) brim = Math.max(brim, tilt);
}
assert.ok(salt > 0.004 * n && salt < 0.06 * n, `salt on ${(salt / n).toFixed(4)}`); assert.ok(wet > 0.1 * salt, `${wet} of ${salt} under brine`);
assert.ok(slope < 0.03, `salt slopes ${slope.toFixed(4)}`); assert.ok(brim < 1e-3, `brine slopes ${brim.toFixed(5)}`); assert.ok(both < 1.03, `${both.toFixed(2)} of both colours without salt`);
console.log('pans: salt on', (salt / n).toFixed(4), ', brine on', (wet / salt).toFixed(2), 'of it, slope at most', slope.toFixed(4));
