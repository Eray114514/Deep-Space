import assert from 'node:assert/strict';
import { PlantUniforms } from '../src/webgpu/world/plant-uniforms.js';

globalThis.GPUBufferUsage ??= { UNIFORM: 1, COPY_DST: 2 };
let writes = 0, alive = 0;
const pages = new PlantUniforms({
  limits: { minUniformBufferOffsetAlignment: 256 },
  createBuffer({ size }) {
    alive++;
    return { data: new Uint32Array(size / 4), destroy() { alive--; } };
  },
  queue: {
    writeBuffer(buffer, offset, data, start, size) {
      writes++;
      buffer.data.set(new Uint32Array(data, start, size / 4), offset / 4);
    },
  },
});
const bank = Array.from({ length: 300 }, (_, i) => ({ words: new Uint32Array(480).fill(i + 1) }));
const upload = items => {
  for (const binding of items) pages.stage(binding, binding.words, 'opaque');
  pages.flush();
  for (const binding of items) {
    const { buffer, offset, size } = binding.plantSlot.resource;
    assert.equal(offset % 256, 0);
    assert.equal(size, binding.words.byteLength);
    assert.deepEqual(buffer.data.subarray(offset / 4, (offset + size) / 4), binding.words);
  }
};
const local = bank.slice(0, 100);
upload(local);
assert.equal(writes, 2);
pages.frame++;
upload(local.toReversed());
assert.equal(writes, 2);
local[35].words[4] = 128;
upload(local);
assert.equal(writes, 3);
const previous = local[0].plantSlot;
local[0].materialGroup = {};
pages.frame += 2;
upload(bank.slice(100, 200));
assert.ok(!previous.live);
pages.frame += 2;
upload(local);
assert.equal(local[0].materialGroup, null);
assert.equal(alive, 2);
pages.dispose();
assert.equal(alive, 0);
console.log('Plant uniform offsets, payloads, sparse writes and re-entry match.');
