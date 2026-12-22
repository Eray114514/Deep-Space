import assert from 'node:assert/strict';
import { createLava } from '../src/landform/lava.js';
import { check } from './landform-check.mjs';

const R = 1.5e6;
const land = check('lava: active world', () => createLava({ seed: 'test', R, activity: 0.8 }));
const cold = check('lava: cold plains', () => createLava({ seed: 'test', R, activity: 0, shields: 3, cones: 0 }));

// open lava is rare, young, and only where there is any activity
const n = 6000, out = {}, turn = Math.PI * (3 - Math.sqrt(5)); let hot = 0; const r1 = [0.6, 0.48, 0.64];
for (let i = 0; i < n; i++) {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y); land.sample(r * Math.cos(turn * i), y, r * Math.sin(turn * i), 1e12, out);
  if (out.glow > 0.3) { hot++; assert.ok(out.age < 0.4, 'what glows is young'); }
}
cold.sample(r1[0], r1[1], r1[2], 1e12, out); assert.equal(out.glow, 0, 'nothing glows on a dead world');
assert.ok(hot > 0 && hot < 0.08 * n, `${hot} of ${n} places glow`);
// summits fell in: the middle of the greatest shield lies below its rim
const a = land.shields,
  h = (t) => { const x = a[0] + a[3] * a[9] * t, y = a[1] + a[4] * a[9] * t, z = a[2] + a[5] * a[9] * t, q = 1 / Math.hypot(x, y, z); return land.sample(x * q, y * q, z * q, 2000); };
assert.ok(h(0) < h(0.2) - 300 && h(0.2) > h(0.6) + 1000, `rim ${h(0.2).toFixed(0)}, floor ${h(0).toFixed(0)}, flank ${h(0.6).toFixed(0)}`);
console.log('lava: glowing', (hot / n).toFixed(4), 'rim', h(0.2).toFixed(0), 'floor', h(0).toFixed(0), 'flank', h(0.6).toFixed(0));
