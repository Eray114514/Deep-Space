import assert from 'node:assert/strict';
import { createIce } from '../src/landform/ice.js';
import { check } from './landform-check.mjs';

const R = 1.3e6;
check('ice: young, ridged shell', () => createIce({ seed: 'test', R, activity: 1, age: 0.08 }), { budget: 170 });
check('ice: sheet with rock through it', () => createIce({ seed: 'test', R, activity: 0.35, cover: 0.4, age: 0.12, plains: 0.1 }), { budget: 160 });
check('ice: ranges in chains, glaciers, a rift, layered poles', () => createIce({ seed: 'test', R, activity: 0.35, cover: 0.4, age: 0.12, plains: 0, craters: 0, chains: 7, tongues: 0.8, rifts: 2, caps: 0.42, drifts: 2.2 }), { budget: 160 });
check('ice: cracks side by side', () => createIce({ seed: 'test', R, activity: 0.5, age: 0.45, plains: 0, stripes: 5, renewed: 0.55, arcs: 40, drifts: 1.2 }), { budget: 160 });
check('ice: one great plain and a dark girdle', () => createIce({ seed: 'test', R, activity: 0.15, cover: 0.7, age: 0.55, plains: 0.075, basin: 0.44, belt: 1, renewed: 0.72, peaks: 3200, rifts: 1, caps: 0.3 }), { budget: 160 });
const old = check('ice: old, cratered shell', () => createIce({ seed: 'test', R, activity: 0.3, age: 0.9, plains: 0.2 }), { budget: 160 });

// what the parameters promise: share of the globe under level ice, and dirtier old ground
const n = 4000, out = {}, turn = Math.PI * (3 - Math.sqrt(5)); let level = 0, dark = 0;
for (let i = 0; i < n; i++) {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y); old.sample(r * Math.cos(turn * i), y, r * Math.sin(turn * i), 1e12, out);
  if (out.albedo > 1.1) level++; if (out.albedo < 0.8) dark++;
}
assert.ok(Math.abs(level / n - 0.2) < 0.08, `level ice covers ${(level / n).toFixed(3)}`);
assert.ok(dark / n > 0.3, `old ground covers ${(dark / n).toFixed(3)}`);
console.log('ice: level', (level / n).toFixed(3), 'old', (dark / n).toFixed(3));
