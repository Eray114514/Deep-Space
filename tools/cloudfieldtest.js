// Check the procedural volumes and the weather seen by ground lighting
// without relying on the player's current quality or GPU.
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { buildLiteCloudNoise, buildLiteCloudDetailNoise } from '../src/cloud/lite-cloud-noise.js';
import { LiteCloudPassWebGPU } from '../src/webgpu/post/cloud/lite-cloud-pass.js';

for (const build of [buildLiteCloudNoise, buildLiteCloudDetailNoise]) {
  const n = 17;
  const data = build(n);
  assert.equal(data.length, n ** 3 * 4);
  assert.deepEqual(build(n), data);
  // The channels contain anisotropic bands. Compare the same two faces
  // at increasing resolutions, so a band crossing the seam is legitimate.
  const finer = build(n * 2);
  const wrapError = (bytes, size, axis, channel) => {
    const stride = size ** axis;
    let sum = 0;
    for (let i = channel; i < bytes.length; i += 4) {
      if (Math.floor((i >> 2) / stride) % size) continue;
      sum += Math.abs(bytes[i] - bytes[i + 4 * (size - 1) * stride]);
    }
    return sum / (size * size);
  };
  for (let channel = 0; channel < 4; channel++) {
    const values = data.filter((_, i) => i % 4 === channel);
    assert.ok(Math.max(...values) - Math.min(...values) > 200, 'empty noise channel');
    for (let axis = 0; axis < 3; axis++) {
      const coarse = wrapError(data, n, axis, channel);
      assert.ok(wrapError(finer, n * 2, axis, channel) < coarse * 0.85 + 1,
        `${build.name} channel ${channel} seam along axis ${axis}`);
    }
  }
}

const atlas = data => ({ userData: { weatherAtlas: { width: 1, height: 1, data, scale: 1 } } });
const noise = new Uint8Array([0, 0, 153, 0]);
const pass = Object.create(LiteCloudPassWebGPU.prototype);
pass.activePlanet = {
  R: 1200000, cloudShadowTex: atlas([0.5, 0, 0, 0]), cloudWeatherHiTex: atlas([0, 0, 0, 0.75]),
};
pass.marchUniforms = {
  uNoise: { value: { image: { width: 1, data: noise } } },
  uLiftBase: { value: 1800 }, uShellDepth: { value: 11000 },
};
const up = new Vector3(1, -2, 0.2);
for (const alpha of [0, 85, 255]) {
  noise[3] = alpha;
  const { cover, cloudBaseAlt } = pass.weatherSampleAt(up);
  const breakup = 0.5 * 0.6 + 0.32 * alpha / 255;
  const expected = 0.5 * 1.04 + (breakup - 0.48) * 0.78 * 0.74 - 0.035;
  assert.ok(Math.abs(cover - expected) < 1e-6);
  assert.equal(cloudBaseAlt, 3000);
}
pass.activePlanet.cloudShadowTex = atlas([0, 0, 0, 0]);
assert.equal(pass.weatherSampleAt(up).cover, 0);
console.log('Cloud volumes, wrap boundaries and ground weather sampling passed.');
