// After a loss for want of memory the driver is given the large programs in turn, and
// the small ones at once. Over the title and the opening shot it is given few of any.
import assert from 'node:assert/strict';
import { leaseShaders, programsComing, shareThreads, takeTurns } from '../src/webgpu/shader-lease.js';

const making = [];
let modules = 0;
const start = (descriptor) => new Promise((resolve, reject) => making.push({ label: descriptor.label, resolve, reject }));
const device = {
  createShaderModule: () => ({ number: ++modules }),
  createRenderPipeline: (d) => d.label, createComputePipeline: (d) => d.label,
  createRenderPipelineAsync: start, createComputePipelineAsync: start,
};
const held = leaseShaders(device);
takeTurns(3);
const large = device.createShaderModule({ code: 'x'.repeat(200000) }), small = device.createShaderModule({ code: 'x' });
const ask = (label, module) => device.createRenderPipelineAsync({ label, vertex: { module }, fragment: { module } });
const settled = () => new Promise((go) => setImmediate(go));
const underway = () => making.map(({ label }) => label).join(' ');

const asked = ['a', 'b', 'c', 'd', 'e', 'f'].map((label) => ask(label, large));
asked.push(ask('s', small), device.createComputePipelineAsync({ label: 'k', compute: { module: large } }));
await settled();
assert.equal(underway(), 'a b c s', 'three large ones, and every small one');
assert.equal(programsComing.count, 8, 'those that wait are owed as well');
assert.equal(device.createRenderPipeline({ label: 'now', vertex: { module: large } }), 'now', 'one that is needed at once does not wait');

// One that fails lets the next through all the same.
const failed = assert.rejects(asked[1]);
making.splice(1, 1)[0].reject(new Error('no'));
await failed; await settled();
assert.equal(underway(), 'a c s d');

// One by one, once those underway are through.
takeTurns(1);
making.shift().resolve('A');
making.shift().resolve('C');
assert.equal(await asked[0], 'A');
await settled();
assert.equal(underway(), 's d', 'the next waits for the last of those underway');
for (const label of ['e', 'f', 'k']) {
  making.pop().resolve();
  await settled();
  assert.equal(underway(), 's ' + label);
}
for (const each of making.splice(0)) each.resolve();
await Promise.allSettled(asked);
await settled();
assert.equal(programsComing.count, 0);

// While the title is looked at, two at a time whatever their size; then all of them at once.
takeTurns(Infinity); shareThreads(2);
asked.push(...['m', 'n', 'o', 'p'].map((label) => ask(label, small)));
await settled();
assert.equal(underway(), 'm n', 'small ones leave threads for the page as well');
making.shift().resolve();
await settled();
assert.equal(underway(), 'n o');
shareThreads(Infinity);
await settled();
assert.equal(underway(), 'n o p');
for (const each of making.splice(0)) each.resolve();
await Promise.allSettled(asked);
await settled();
assert.equal(programsComing.count, 0);
assert.ok(held.size > 0 && modules === 2, 'a module is made once while it is wanted');
console.log('shader turns: large programs go through as many at a time as they are given');
process.exit(0);
