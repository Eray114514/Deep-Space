import assert from 'node:assert/strict';
import { Color, DataUtils, HemisphereLight, Vector3 } from 'three';
import { approachExposure, exposureBias, measureRadiance } from '../src/webgpu/post/glare/exposure-meter.js';
import { orientSkyLight, shapeDaylightFill } from '../src/webgpu/world/daylight-fill.js';

const h = DataUtils.toHalfFloat;
const data = new Uint16Array(64).fill(0x7e00);
// Two rows of three RGBA16F texels padded for copyTextureToBuffer.
for (const row of [0, 32]) {
  for (const dx of [0, 4, 8]) data.set([h(1), h(1), h(1), h(0.125)], row + dx);
}
const sample = () => measureRadiance(data, 3, 2, 32);
assert.equal(sample().stellar, 1);
assert.ok(Math.abs(sample().scene - 0.125) < 1e-12);
data[7] = h(0.5);
const centre = sample();
data[7] = h(0.125);
data[3] = h(0.5);
assert.ok(centre.scene > sample().scene);
assert.equal(centre.stellar, sample().stellar);
data[3] = 0x7e00;
assert.ok(Math.abs(sample().scene - 0.125) < 1e-12);
assert.equal(exposureBias(0.18, 1, 1), 0);
assert.equal(exposureBias(0, 1, 1), 0);
assert.equal(exposureBias(0.01, 1, 0), 0);
assert.equal(exposureBias(0.01, 1, 1), 0.38);
assert.ok(Math.abs(exposureBias(0.01, 1, 0.6) - 0.432) < 1e-8);
assert.equal(exposureBias(4, 1, 1), -0.42);
assert.equal(exposureBias(0.09, 2, 1), 0);
for (const target of [0.38, -0.42]) {
  const settle = fps => Array.from({ length: fps }).reduce(v => approachExposure(v, target, 1 / fps), 0);
  assert.ok(Math.abs(settle(120) - settle(20)) < 1e-10);
  assert.ok(Math.abs(settle(60)) < Math.abs(target));
  assert.equal(approachExposure(0, target, 10), approachExposure(0, target, 0.1));
}
const hemi = new HemisphereLight();
for (const up of [new Vector3(0, -1, 0), new Vector3(1, 0, 0), new Vector3(-1, 2, -3).normalize()]) {
  const frame = {
    day: 1, night: 0, atmosphere: 1, worldUp: up.clone().multiplyScalar(0.99),
    skyHorizon: new Color(0.6, 0.6, 0.6), skyHorizonSun: new Color(1, 0.5, 0.3),
    skyZenith: new Color(0.2, 0.3, 0.5), sunDirectionWorld: new Vector3(1, 0, 0),
  };
  orientSkyLight(hemi, frame);
  shapeDaylightFill(hemi, frame);
  assert.ok(hemi.position.distanceTo(up) < 1e-12);
  assert.ok(Math.abs(hemi.skyMoments.axis.dot(up)) < 1e-12);
  assert.ok(hemi.skyMoments.horizon.r > 0 && hemi.skyMoments.solar.r > 0);
  if (up.x === 1) assert.equal(hemi.skyMoments.axis.length(), 0);
}
orientSkyLight(hemi, null);
assert.deepEqual(hemi.position.toArray(), [0, 1, 0]);
assert.equal(hemi.skyMoments.active, false);
console.log('Exposure response, frame-rate invariance and planetary sky direction passed');
