import assert from 'node:assert/strict';
import { WebGPUFramePacer } from '../src/webgpu/frame-pacer.js';

const fences = [];
const calls = [];
globalThis.requestAnimationFrame = callback => calls.push(callback);
const ticks = [];
const tick = ts => ticks.push(ts);
const pacer = new WebGPUFramePacer({
  onSubmittedWorkDone: () => new Promise((resolve, reject) => fences.push({ resolve, reject })),
});
for (let i = 0; i < 2; i++) {
  assert.ok(pacer.canSubmit());
  pacer.submittedFrame();
}
assert.equal(pacer.canSubmit(), false);
pacer.schedule(tick);
assert.equal(calls.length, 1, 'Reserve a refresh before the fence settles');
fences[0].resolve();
await Promise.resolve();
assert.equal(calls.length, 1, 'Do not schedule twice when the fence wins');
calls.shift()(16);
assert.deepEqual(ticks, [16]);
assert.ok(pacer.canSubmit());
pacer.submittedFrame();
assert.equal(pacer.canSubmit(), false);
pacer.schedule(tick);
calls.shift()(32);
assert.deepEqual(ticks, [16], 'An early refresh cannot advance simulation');
assert.equal(calls.length, 0, 'No polling while the queue is full');
fences[1].reject(new Error('device lost'));
fences[2].resolve();
await Promise.resolve();
await Promise.resolve();
assert.equal(calls.length, 0, 'Reuse the elapsed refresh when the queue drains');
assert.equal(ticks.length, 2, 'The failed fence and subsequent completion resume only once');
const late = ticks[1];
assert.ok(Number.isFinite(late));
pacer.schedule(tick);
assert.equal(calls.length, 1);
calls.shift()(64);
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
assert.equal(calls.length, 1);
fences[4].resolve();
await Promise.resolve();
assert.equal(calls.length, 1);
calls.shift()(80);
assert.deepEqual(ticks, [16, late, 64, 80]);

// The watchdog may be first even if the device has stalled. A later
// completion must not schedule an extra callback or bypass the queue bound.
for (let i = 0; i < 2; i++) pacer.submittedFrame();
pacer.schedule(tick);
pacer.wake();
calls.shift()(96);
assert.equal(pacer.canSubmit(), false);
fences[5].resolve();
fences[6].resolve();
await Promise.resolve();
assert.deepEqual(ticks, [16, late, 64, 80, 96]);
assert.equal(calls.length, 0);
// A hidden tab should wait for a real browser refresh even if the
// previous reservation elapsed before the visibility change.
for (let i = 0; i < 2; i++) pacer.submittedFrame();
pacer.schedule(tick);
calls.shift()(112);
globalThis.document = { hidden: true };
fences[7].resolve();
await Promise.resolve();
assert.deepEqual(calls, [tick]);
delete globalThis.document;
calls.shift()(128);
fences[8].resolve();
await Promise.resolve();
assert.deepEqual(ticks, [16, late, 64, 80, 96, 128]);
assert.equal(calls.length, 0);
console.log('WebGPU presentation queue bounded and released after device loss');
