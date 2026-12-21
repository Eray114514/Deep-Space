// Execute the module worker with a real transfer list. Simulate delayed
// receipt and a planet change separately from the browser flight profile.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { RockField } from '../src/rock-field.js';
import { topAt } from '../src/rock-surface.js';
import { generateBlock } from '../src/rock-block.js';

const messages = [];
globalThis.self = {
  postMessage(data, transfer) {
    messages.push(structuredClone(data, { transfer }));
    assert.equal(data.about.grid.top.byteLength, 0);
  },
};
await import('../src/rock-block-worker.js');
const workers = [];
globalThis.Worker = class {
  constructor(url) {
    assert.ok(url.pathname.endsWith('rock-block-worker.js'));
    this.jobs = [];
    workers.push(this);
  }
  postMessage(job) { this.jobs.push(structuredClone(job)); }
  terminate() { this.closed = true; }
};

const field = new RockField();
field.set = { tint: 0, kin: 0 };
field.planet = { group: new THREE.Group(), intSeed: 77281, type: 'barren',
  crust: { sediment: .53, resistant: .45, strength: .29 } };
const first = field.startBlocks();
for (const data of workers[0].jobs) self.onmessage({ data });
assert.ok(messages[0].tile && messages[0].tile.tone.byteLength && messages[0].tile.bedded);
assert.equal(messages.filter(m => !!m.tile).length, 1);
assert.deepEqual(first.map(a => a.role), ['outcrop', 'ledge', 'boulder']);
field.startWorker = () => {};
await field.beginScans({ rocks: {} }, null, first);
for (const data of messages) workers[0].onmessage({ data });
assert.equal(field.roles.boulder[0].id, first[2].id);
assert.equal(field.decoded.length, 3);
while (field.decoded.length) {
  const block = field.decoded.shift();
  const expected = generateBlock(block, true);
  field.publishRock(block);
  assert.deepEqual(block.about.grid, expected.about.grid);
  assert.ok(topAt(block.about.grid, 0, 0) > 0);
  for (const [i, g] of block.geometries.entries()) {
    assert.deepEqual(g.index.array, expected.geometries[i].index.array);
    for (const [key, a] of Object.entries(g.attributes)) {
      assert.deepEqual(a.array, expected.geometries[i].attributes[key].array);
    }
  }
}
assert.equal(first[0].material.normalMap, first[2].material.normalMap);
assert.equal(field.pendingScans, 0);
assert.ok(workers[0].closed);
const planet = field.planet;
field.clear();
assert.equal(planet.group.children.length, 0);
field.set = { tint: 0 };
field.planet = planet;
planet.crust.molten = true;
const next = field.startBlocks();
assert.ok(next.every(b => b.id.startsWith('joint-')));
field.clear();
workers[1].onmessage({ data: { id: next[0].id } });
assert.ok(workers[1].closed && !field.decoded.length);
field.planet = planet;
field.set = {};
field.startBlocks();
workers[2].onerror({ preventDefault() {} });
assert.equal(field.decoded.length, 3);
assert.ok(field.decoded.every(a => a.procedural && !a.payload));
field.clear();
console.log('PASS worker transfers, landing ownership, contact heights and sync fallback');
