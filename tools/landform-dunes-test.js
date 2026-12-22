import assert from 'node:assert/strict';
import { createDunes } from '../src/landform/dunes.js';
import { check } from './landform-check.mjs';

const R = 2e6, make = (steady, sand) => () => createDunes({ seed: 'test', R, steady, sand, share: 0.9 });
check('dunes: crescents', make(0.95, 0.35));
check('dunes: ridges along the wind', make(0.42, 0.6));
check('dunes: stars', make(0.05, 0.8));
const land = check('dunes: ridges across the wind', make(0.95, 0.85));

// lee faces stand at the angle of repose and no steeper, whatever the bend of the crest
const out = {}, e = 0.5 / R; let steep = 0, faces = 0, sum = 0, covered = 0; const n = 40000, turn = Math.PI * (3 - Math.sqrt(5));
const at = (x, y, z, o) => { const q = 1 / Math.sqrt(x * x + y * y + z * z); return land.sample(x * q, y * q, z * q, 0.4 * R / 60, o); }; // the dunes without their ripples
for (let i = 0; i < n; i++) {
  const y = 1 - 2 * (i + 0.5) / n, r = Math.sqrt(1 - y * y), x = r * Math.cos(turn * i), z = r * Math.sin(turn * i), h = at(x, y, z, out); covered += out.sand;
  if (out.slip < 0.99) continue;
  const ex = -z / r, ez = x / r, a = (at(x + ex * e, y, z + ez * e) - h) / 0.5, b = (at(x - y * ex * 0 + -y * x / r * e, y + r * e, z - y * z / r * e) - h) / 0.5,
    angle = Math.atan(Math.hypot(a, b)) * 180 / Math.PI;
  if (angle > 37) steep++; sum += angle; faces++;
}
assert.ok(faces > 200, 'there are lee faces'); assert.ok(sum / faces > 29 && sum / faces < 34, `lee faces stand at ${(sum / faces).toFixed(1)} degrees`);
assert.ok(steep < 0.03 * faces, `${(steep / faces).toFixed(3)} of them are steeper than 37`);
assert.ok(covered > 0.45 * n && covered < 0.9 * n, `sand covers ${(covered / n).toFixed(3)}`);
// bare rock where it is steep
assert.equal(land.sample(0.6, 0.48, 0.64, 1e12, out, { rise: 400, broad: 400, gx: 0.6, gy: 0, gz: 0 }), 0); assert.equal(out.rock, 1);
console.log('dunes: lee faces', (sum / faces).toFixed(1), 'degrees, steeper than 37 on', (steep / faces).toFixed(3), ', sand on', (covered / n).toFixed(3));
