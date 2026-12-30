// The threads that make the ground, when the line drops just as their scripts are asked for: they are asked for
// again until they come, and what they were to do is done. A script that comes and fails is not.
import assert from 'node:assert/strict';
import { canonicalHomeBody } from './canonical-planet-fixture.js';
import { Vector3 } from 'three';
import { scriptBack, scriptLost } from '../src/worker-loss.js';
import { TerrainPrefetch } from '../src/terrain-prefetch.js';

const lost = () => ({ type: 'error', preventDefault() {} }), broken = () => ({ type: 'error', message: 'SyntaxError', preventDefault() {} });
const turn = () => new Promise((done) => setTimeout(done, 0));
assert.ok(scriptLost(lost())); assert.ok(!scriptLost(broken())); assert.ok(!scriptLost({ type: 'messageerror' }));

// The longer it goes on, the longer it is left alone
{
  const waits = [], { setTimeout: real } = globalThis, asked = [];
  globalThis.setTimeout = (done, ms) => { waits.push(ms); return real(done, 0); };
  try { for (const n of [0, 1, 3, 6, 40]) await scriptBack('x.js', n, async (url, { priority }) => asked.push([url, priority])); } finally { globalThis.setTimeout = real; }
  assert.deepEqual(waits, [250, 500, 2000, 15000, 15000]); assert.deepEqual(asked[0], ['x.js', 'high']);
  await assert.rejects(scriptBack('gone.js', 0, async () => { throw new Error('404'); }));
}

const { Planet } = await import('../src/planet.js');
const { spec, tuning } = canonicalHomeBody(), planet = new Planet({ ...spec, tuning, posUniv: new Vector3(), deferRoots: true });
function pool(options) {
  const hired = [], back = [], given = [];
  const it = new TerrainPrefetch({ threads: 12, ...options,
    spawn: () => { const worker = { postMessage(data) { for (const tile of [data].flat()) { given.push(tile); worker.got.push(tile); } }, terminate() { worker.gone = true; }, got: [] }; hired.push(worker); return worker; },
    back: (url, losses) => new Promise((done, fail) => back.push({ url: String(url), losses, done, fail })) });
  return { it, hired, back, given };
}
const { lod } = planet; lod.focused = true;
const queue = lod.roots.flatMap((root) => { if (!root.children) lod.createChildren(root); return root.children; });
assert.ok(queue.length >= 12);

// One of them does not come down: its tiles go back, and nobody is hired till the script can be had
{
  const { it, hired, back } = pool(); it.pump(queue);
  assert.ok(hired.length >= 3); const held = it.jobs.size, first = it.slots[0], theirs = [first.busy, first.next, ...first.line].filter(Boolean).length;
  first.worker.onerror(lost());
  assert.equal(it.failed, false); assert.ok(hired[0].gone); assert.equal(it.jobs.size, held - theirs, 'what it was given goes back');
  assert.equal(back.length, 1); assert.match(back[0].url, /terrain-grid-worker\.js/);
  const crew = hired.length; it.pump(queue); assert.equal(hired.length, crew, 'none is hired meanwhile');
  back[0].done(); await turn(); assert.equal(hired.length, crew + 1, 'and one as soon as it can be'); assert.equal(it.failed, false); it.stop();
}
// All of them, three times over: each time it is waited for longer, and then the ground is made after all
{
  const { it, hired, back } = pool(); it.pump(queue);
  for (let time = 0; time < 3; time++) {
    for (const slot of [...it.slots]) slot.worker.onerror(lost());
    assert.equal(it.slots.length, 0); assert.equal(it.jobs.size, 0); assert.equal(back.length, time + 1); assert.equal(back[time].losses, time);
    const crew = hired.length; it.pump(queue); assert.equal(hired.length, crew); assert.equal(it.delivering(lod), false, 'the page builds by itself till then');
    back[time].done(); await turn(); assert.ok(hired.length > crew);
  }
  const slot = it.slots[0]; slot.worker.onmessage({ data: { heights: new Float64Array(slot.busy.length), rim: slot.busy.rim ? new Float64Array(slot.busy.rim) : null,
    lowland: slot.busy.lowland ? new Float32Array(slot.busy.length) : null, extra: slot.busy.extra ? new Float32Array(slot.busy.length * 4) : null } });
  assert.equal(it.failed, false); assert.equal(it.losses, 0, 'one that works ends the count'); it.stop();
}
// What came and failed, and what is not there at all, is not asked for again
{
  const a = pool(); a.it.pump(queue); a.it.slots[0].worker.onerror(broken()); assert.ok(a.it.failed); assert.equal(a.back.length, 0);
  const b = pool(); b.it.pump(queue); b.it.slots[0].worker.onerror(lost()); b.back[0].fail(new Error('404')); await turn(); assert.ok(b.it.failed);
}

// The land itself, solved by two threads of its own
{
  const crew = [], real = globalThis.Worker, realFetch = globalThis.fetch; let asked = 0;
  globalThis.Worker = class { constructor() { crew.push(this); this.got = []; } postMessage(data) { this.got.push(data); } terminate() { this.gone = true; } };
  globalThis.fetch = async () => { asked++; return new Response('ok'); };
  try {
    const { requestLandform, landformReady } = await import('../src/landform/world.js'), some = { seed: 'loss-1' }, other = { seed: 'loss-2' }; let over = 0;
    const both = [requestLandform(some), requestLandform(other)]; for (const wait of both) wait.then(() => over++);
    assert.equal(crew.length, 2); crew[0].onerror(lost()); crew[1].onerror(lost()); await turn();
    assert.equal(over, 0, 'nobody is told to solve it on the page'); assert.equal(landformReady(some), false);
    await new Promise((done) => setTimeout(done, 1100)); assert.ok(asked >= 1); const anew = crew.slice(2); assert.equal(anew.length, 2);
    const jobs = anew.flatMap((w) => w.got.map((job) => [w, job])); assert.deepEqual(jobs.map(([, job]) => job.spec.seed).sort(), ['loss-1', 'loss-2'], 'each is asked for once more');
    for (const [w, job] of jobs) w.onmessage({ data: { id: job.id, map: {} } });
    await Promise.all(both); assert.ok(landformReady(some) && landformReady(other));
  } finally { globalThis.Worker = real; globalThis.fetch = realFetch; }
}
console.log('worker loss: ok');
