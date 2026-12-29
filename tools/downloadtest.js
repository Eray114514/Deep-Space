// A virtual clock for the wire, a separate one for the twice-a-second HUD.
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { setImmediate } from 'node:timers/promises';

const events = new EventTarget();
globalThis.addEventListener = events.addEventListener.bind(events);
globalThis.location = new URL('https://game.example/');
const { download, NetworkWatch } = await import('../src/binary-asset.js');
const watch = new NetworkWatch();
const play = { playing: true, altitude: 0 };
const state = (now, online = true, scene = play) => watch.sample(scene, now, online).state;
const tick = async ms => { mock.timers.tick(ms); await setImmediate(); };
const wake = async () => { events.dispatchEvent(new Event('online')); await setImmediate(); };
mock.timers.enable({ apis: ['setTimeout'] });

assert.equal(state(0, false), 'ok');
let calls = 0;
const unavailable = async () => { calls++; throw new TypeError('network'); };
const quiet = new AbortController();
const speculative = download('/prime', { request: unavailable, show: false, signal: quiet.signal });
await tick(0);
assert.equal(state(20000, false), 'ok');
quiet.abort();
await assert.rejects(speculative, { name: 'AbortError' });
await wake();
assert.equal(calls, 1);

let connected = false;
const retry = download('/mesh', { request: async () => connected ? new Response('ok') : unavailable() });
await tick(0);
assert.equal(state(0, true, { playing: false }), 'ok');
assert.equal(state(1), 'ok');
await tick(990);
assert.equal(calls, 2);
await tick(300);
await tick(2500);
assert.equal(calls, 4);
assert.equal(state(3800), 'offline');
for (const delay of [5100, 10000, 18500, 19000]) await tick(delay);
assert.equal(calls, 8, 'a visible transfer survives a long outage');
connected = true;
await wake();
assert.equal(new TextDecoder().decode(await retry), 'ok');
assert.equal(state(4500), 'offline');
assert.equal(state(5200), 'back');
assert.equal(state(9400), 'ok');

const count = calls;
await assert.rejects(download('/gone', { request: async () => {
  calls++;
  return new Response(null, { status: 404 });
} }), { final: true, status: 404 });
await tick(90000);
assert.equal(calls, count + 1);
assert.equal(state(18000), 'ok');

const cancel = new AbortController();
const outside = download('https://assets.example/list', {
  request: unavailable, signal: cancel.signal, show: scene => scene.altitude < 100,
});
await tick(0);
for (let i = 0; i < 4; i++) await wake();
assert.equal(state(20000, true, { playing: true, altitude: 4000 }), 'ok');
assert.equal(state(30000), 'ok');
assert.equal(state(37999), 'ok');
assert.deepEqual(watch.sample(play, 38000, true), { state: 'slow', partial: true, remaining: null });
assert.equal(state(39000, false), 'offline');
cancel.abort();
await assert.rejects(outside, { name: 'AbortError' });
assert.equal(state(41000, false), 'ok');
assert.equal(state(42000), 'ok');

let writer, tries = 0;
const slow = download('/slow', { request: async () => {
  tries++;
  return new Response(new ReadableStream({ start(c) { writer = c; } }), { headers: { 'Content-Length': '12000000' } });
} });
await tick(0);
assert.equal(state(50000), 'ok');
await tick(25000);
writer.enqueue(new Uint8Array(2));
await tick(0);
await tick(24000);
assert.equal(tries, 1, 'a trickle resets the idle timer');
assert.deepEqual(watch.sample(play, 59000, true), { state: 'slow', partial: false, remaining: 12 });
await tick(6200);
await wake();
assert.equal(tries, 2, 'a dead body is retried');
writer.enqueue(Uint8Array.of(7));
writer.close();
assert.deepEqual([...new Uint8Array(await slow)], [7]);
assert.equal(state(62000), 'ok');

await tick(0);
const order = [], stops = [], controls = [];
const pending = Array.from({ length: 20 }, (_, i) => {
  const controller = new AbortController();
  controls.push(controller);
  return download('/item/' + i, { show: i === 19, signal: controller.signal,
    request: async (_, { signal }) => {
      order.push(i);
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        stops.push(() => resolve(new Response('done')));
      });
    },
  }).catch(error => assert.equal(error.name, 'AbortError'));
});
assert.equal(order.length, 16);
controls[17].abort();
stops[0]();
await tick(0);
assert.equal(order[16], 19);
for (const c of controls) c.abort();
await Promise.all(pending);
assert.ok(!order.includes(17));
assert.equal(state(99000, false), 'ok');
// The landing can be replaced while its worker is waiting for connectivity.
const { startPlacement } = await import('../src/surface-scan-library.js');
const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } });
const field = () => ({ token: 1, visit: { control: new AbortController() } });
const here = field(), retired = field(), replaced = field(), starts = [];
for (const f of [here, retired, replaced]) startPlacement(f, () => starts.push(f));
retired.visit.control.abort();
replaced.token++;
assert.deepEqual(starts, []);
navigator.onLine = true;
await wake();
await wake();
assert.deepEqual(starts, [here]);
assert.equal(here.dirty, true);
if (original) Object.defineProperty(globalThis, 'navigator', original);
else delete globalThis.navigator;
mock.timers.reset();
console.log('Download queue, idle timeout, recovery, visibility and network notices passed.');
