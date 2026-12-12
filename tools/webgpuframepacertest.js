import assert from 'node:assert/strict';
import { WebGPUFramePacer } from '../src/webgpu/frame-pacer.js';

const fences = [];
const calls = [];
globalThis.requestAnimationFrame = callback => calls.push(callback);
const tick = () => {};
const pacer = new WebGPUFramePacer({
  onSubmittedWorkDone: () => new Promise((resolve, reject) => fences.push({ resolve, reject })),
});
for (let i = 0; i < 2; i++) {
  assert.ok(pacer.canSubmit());
  pacer.submittedFrame();
}
assert.equal(pacer.canSubmit(), false);
pacer.schedule(tick);
assert.deepEqual(calls, []);
fences[0].resolve();
await Promise.resolve();
assert.deepEqual(calls, [tick]);
assert.ok(pacer.canSubmit());
pacer.submittedFrame();
assert.equal(pacer.canSubmit(), false);
pacer.schedule(tick);
fences[1].reject(new Error('device lost'));
fences[2].resolve();
await Promise.resolve();
assert.deepEqual(calls, [tick, tick]);
pacer.schedule(tick);
assert.equal(calls.length, 3);
assert.ok(pacer.canSubmit());
const { completionMs, idleMs, ...stats } = pacer.snapshot();
assert.equal(idleMs, 0);
assert.ok(completionMs >= 0);
assert.deepEqual(stats, { pending: 0, deferred: 2, submitted: 3, completed: 2, failures: 1 });
let idle = null;
globalThis.requestIdleCallback = fn => { idle = fn; return 0; };
globalThis.cancelIdleCallback = id => { assert.equal(id, 0); idle = null; };
const slices = [];
for (let i = 0; i < 2; i++) pacer.submittedFrame();
pacer.completionMs = 140;
pacer.schedule(tick, ms => { slices.push(ms); return true; });
idle({ timeRemaining: () => 10 });
idle({ timeRemaining: () => 3 });
assert.deepEqual(slices, [2.5, 1]);
assert.equal(typeof idle, 'function');
fences[3].resolve();
await Promise.resolve();
assert.equal(idle, null, 'A GPU completion must cancel outstanding speculative work');
assert.equal(calls.length, 4);
fences[4].resolve();
await Promise.resolve();
assert.equal(calls.length, 4);
console.log('WebGPU presentation queue bounded and released after device loss');
