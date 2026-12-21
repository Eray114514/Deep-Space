// Reproduce a line across the Lovelace walk camera at 62 degrees vertical FOV.
// Check the four warped relief bands against a double-precision height probe.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { regolithShader, terrainFieldShader } from '../src/regolith-shader.js';

const fract = x => x - Math.floor(x);
const mix = (a, b, t) => a + (b - a) * t;
function hash(x, y, z) {
  const [a, b, c] = [x, y, z].map(n => fract(n * .1031));
  const d = a * (b + 33.33) + b * (c + 33.33) + c * (a + 33.33);
  return fract((a + b + 2 * d) * (c + d));
}
function field(p) {
  const [i, j, k] = p.map(Math.floor);
  const f = p.map(fract);
  const [x, y, z] = f.map(t => t ** 3 * (t * (t * 6 - 15) + 10));
  const dx = (b, c) => hash(i + 1, b, c) - hash(i, b, c);
  const col = (b, c) => hash(i, b, c) + dx(b, c) * x;
  const row = c => mix(col(j, c), col(j + 1, c), y);
  const rowDx = c => mix(dx(j, c), dx(j + 1, c), y);
  const rowDy = c => col(j + 1, c) - col(j, c);
  const g = [mix(rowDx(k), rowDx(k + 1), z), mix(rowDy(k), rowDy(k + 1), z), row(k + 1) - row(k)];
  return { h: mix(row(k), row(k + 1), z), g: g.map((a, n) => a * 30 * f[n] ** 2 * (1 - f[n]) ** 2) };
}
function relief({ x, y, z }) {
  const a = field([z, x, y].map(v => v * .00041 + 5.3));
  const b = field([x, y, z].map(v => v * .0019 + a.h * 2));
  const c = field([y, z, x].map(v => v * .0083 + b.h * 1.5));
  const d = field([x, y, z].map(v => v * .034 + 1.7));
  const sum = g => g[0] + g[1] + g[2];
  const slope = [0, 1, 2].map(n => {
    const da = a.g[(n + 1) % 3] * .00041;
    const db = b.g[n] * .0019 + da * 2 * sum(b.g);
    const dc = c.g[(n + 2) % 3] * .0083 + db * 1.5 * sum(c.g);
    return da * 164 + db * 42 + dc * 11 + d.g[n] * .034 * 2.1;
  });
  return { h: a.h * 164 + b.h * 42 + c.h * 11 + d.h * 2.1, slope: new Vector3(...slope) };
}

const root = new Vector3(171725.5449037399, 316555.06094119593, 472150.4090659162);
const right = new Vector3(.87299722, -.48763422, .00941894).normalize();
const pixel = 2 * 4.2 * Math.tan(31 * Math.PI / 180) / 768;
const rounded = p => new Vector3(...p.toArray().map(Math.fround));
const points = 256;
let old = 0, current = 0, maxError = 0;
for (let i = 0; i < points; i++) {
  const point = root.clone().addScaledVector(right, pixel * i);
  const next = point.clone().addScaledVector(right, pixel);
  const reference = (relief(next).h - relief(point).h) / pixel;
  const mid = point.clone().lerp(next, .5);
  maxError = Math.max(maxError, Math.abs(reference - relief(mid).slope.dot(right)));
  const here = relief(rounded(point));
  old += ((relief(rounded(next)).h - here.h) / pixel - reference) ** 2;
  current += (here.slope.dot(right) - reference) ** 2;
}
const oldRms = Math.sqrt(old / points), rms = Math.sqrt(current / points);
assert.ok(maxError < 1e-6, 'analytical slope must follow the original height field');
assert.ok(oldRms > .01 && rms < oldRms * .02, 'planet-scale f32 steps must not dominate the surface normal');

for (const wgsl of [true, false]) {
  const path = wgsl ? '../src/webgpu/world/materials/terrain-wgsl.js' : '../src/shaders-webgl.js';
  const code = readFileSync(new URL(path, import.meta.url), 'utf8');
  assert.equal(terrainFieldShader(wgsl).match(/terrainHash\(/g).length, 8);
  assert.equal(code.match(/terrainFieldGradient\(vLocalPos/g).length, 4);
  assert.match(regolithShader(wgsl), /gRockSlope = /);
  assert.match(code, /dot\(dx, gRockSlope\)/);
  assert.doesNotMatch(code + regolithShader(wgsl), /d(?:F|p)d[xy]\(vLocalPos\)/);
}
console.log({ pixel, maxError, oldRms, rms });
