// What grows on the skin of trees and stones: where moss is strewn (src/vegetation/moss-beds.js)
// and where ferns and climbers sit (src/vegetation/epiphytes.js). No browser.
//   node tools/skingrowthtest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BED_SPAN, BED_WORDS, mossiness, placeOf } from '../src/vegetation/moss-beds.js';
import { workSkin } from '../src/vegetation/skin.js';
import { epiphytesOf, ridersOf } from '../src/vegetation/epiphytes.js';
import { mossShare } from '../src/webgpu/world/moss-shoots-wgsl.js';

const meshOf = (g, u) => ({ position: { array: g.attributes.position.array, size: 3 }, normal: { array: g.attributes.normal.array, size: 3 }, uv: { array: Float32Array.from({ length: g.attributes.uv.array.length }, (_, i) => (i % 2 ? g.attributes.uv.array[i] : u)), size: 2 }, index: g.index.array });

// A ball of one metre: as many places to a square metre as were asked for, each of them on it and facing out
const ball = meshOf(new THREE.SphereGeometry(1, 96, 64), 0.5), how = { scale: [1, 1, 1], per: 2600, most: 1e6 };
const bed = workSkin({ mesh: ball, what: 'bed', how }), again = workSkin({ mesh: ball, what: 'bed', how });
assert.deepEqual(bed.words, again.words, 'the same skin is strewn in the same way');
assert.equal(bed.words.length, BED_WORDS * bed.count); assert.equal(bed.patches.reduce((n, p) => n + p.count, 0), bed.count);
const area = [0.4, 1].map((s) => 4 * Math.PI * s);      // (what is over one's head has fewer; this ball is all below that)
assert.ok(Math.abs(bed.count / (area[1] * 2600) - 1) < 0.02, `${bed.count} places on ${area[1].toFixed(1)} square metres`);
for (const p of bed.patches) {
  assert.ok(p.r <= BED_SPAN * Math.sqrt(3) + 1e-6);
  for (let i = p.first; i < p.first + p.count; i += 37) {
    const { at, face } = placeOf(bed.words, i), v = new THREE.Vector3(p.x + at[0], p.y + at[1], p.z + at[2]);
    assert.ok(Math.abs(v.length() - 1) < 0.003, 'a place lies on the skin'); assert.ok(v.normalize().dot(new THREE.Vector3(...face)) > 0.995, 'and faces away from it');
  }
}
// the first tenth of a patch is spread over all of it, so that a thinned sward has the same outline
const big = bed.patches.reduce((a, b) => (b.count > a.count ? b : a)), mean = (n) => { const m = new THREE.Vector3(); for (let i = 0; i < n; i++) m.add(new THREE.Vector3(...placeOf(bed.words, big.first + i).at)); return m.divideScalar(n); };
assert.ok(mean(Math.floor(big.count / 10)).distanceTo(mean(big.count)) < 0.09, 'a patch thins out evenly');

const rule = { full: 0.95, power: 1.6, fade: 4.8, end: 8 }; let last = 1;
for (let d = 0; d <= 8.001; d += 0.05) { const s = mossShare(d, rule); assert.ok(s <= last + 1e-9 && s >= 0); last = s; }
assert.ok(last < 1e-6, 'none are left where they end'); assert.equal(mossiness(120, 120, 120), 0); assert.equal(mossiness(70, 120, 40), 1);

// A stem of bark, eight metres high
const stem = meshOf(new THREE.CylinderGeometry(0.4, 0.5, 8, 48, 80, true).translate(0, 4, 0), -1), bark = workSkin({ mesh: stem, what: 'cloud', how: {} });
assert.ok(bark.count > 1000); const wet = { rain: 1, damp: 1, wood: 1, warm: 1 }, cool = { ...wet, rain: 0 }; const kinds = new Set();
const HANGS = [0.77, 1.23, 1.67, 1.93];     // metres: how long each hank of roots is, as it was grown
const grown = (seed, air, kind = 'kapok') => epiphytesOf(bark, { kind, radius: 0.45, wide: 1, tall: 1, seed }, air);
for (let seed = 1; seed < 60; seed++) for (const air of [wet, cool]) {
  const list = grown(seed, air); assert.deepEqual(list.map((o) => o.at.toArray()), grown(seed, air).map((o) => o.at.toArray()), 'a tree always bears the same');
  for (const { kind, at, variant, size, y } of list) {
    kinds.add(kind); const r = Math.hypot(at.x, at.z), skin = 0.5 - 0.1 * at.y / 8;
    assert.ok(Math.abs(r - skin) < 0.14, `${kind} sits ${(r - skin).toFixed(2)} m off its bark`); assert.ok(at.y > -0.2 && at.y < 9.6);
    if (kind === 'air_roots') { assert.ok(y.y < -0.99 * size, 'roots hang straight down'); assert.ok(at.y - HANGS[variant] * size > 0.2, 'and end over the ground'); }
  }
}
assert.deepEqual([...kinds].sort(), ['air_roots', 'ivy', 'nest_fern', 'polypody', 'shingle_plant']);
for (let seed = 1; seed < 30; seed++) assert.equal(grown(seed, wet, 'bamboo').length, 0, 'nothing takes hold on bamboo');
assert.equal(grown(3, { rain: 0, damp: 0, wood: 0, warm: 0 }).length, 0, 'nor where it is dry');

// The leaves over it, a hundred times its bark, take no moss from it
const crown = meshOf(new THREE.SphereGeometry(8, 64, 48).translate(0, 12, 0), 0.5), both = (k) => Float32Array.from([...stem[k].array, ...crown[k].array]), points = stem.position.array.length / 3;
const leafy = { position: { array: both('position'), size: 3 }, normal: { array: both('normal'), size: 3 }, uv: { array: both('uv'), size: 2 }, index: Uint32Array.from([...stem.index, ...Array.from(crown.index, (i) => i + points)]) };
const mossy = [stem, leafy].map((mesh) => workSkin({ mesh, what: 'bed', how: { scale: [1, 1, 1], per: 5000, most: 60000, from: -0.4, to: 4.4, wood: true } }).count);
assert.equal(mossy[1], mossy[0]); assert.ok(mossy[0] > 40000 && mossy[0] < 62000, `${mossy[0]} places on its foot`);

// A log: all of it on the upper side
const log = workSkin({ mesh: meshOf(new THREE.CylinderGeometry(0.4, 0.4, 5, 32, 40).rotateZ(Math.PI / 2), 0.5), what: 'cloud', how: { scan: true } }), up = new THREE.Vector3(0, 1, 0); let riders = 0;
for (let seed = 1; seed < 40; seed++) for (const { at } of ridersOf(log, { scale: [1, 1, 1], up, moss: 1, log: true, seed }, wet)) { riders++; assert.ok(at.y > 0, 'nothing hangs below a log'); }
assert.ok(riders > 40);
console.log(`PASS: ${bed.count} places of moss on a ball, ${riders} plants on 39 logs, and what grows on a tree stays on its bark`);
