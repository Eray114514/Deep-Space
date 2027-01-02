// A destination chosen by looking at it (src/sky-pick.js).   node tools/skypicktest.js
import assert from 'node:assert/strict';
import { PICK, Pointing, groundAlong, inSight } from '../src/sky-pick.js';

const way = (yaw, pitch = 0) => ({ x: Math.sin(yaw) * Math.cos(pitch), y: Math.sin(pitch), z: -Math.cos(yaw) * Math.cos(pitch) }), look = way(0);
// the nearest to the middle is meant, the others about it are pointed out, and what is far off is not
const sky = [{ id: 'a', way: way(.03) }, { id: 'b', way: way(-.012, .004) }, { id: 'c', way: way(.12, -.05) }, { id: 'far', way: way(.6) }, { id: 'behind', way: way(3.1) }];
let seen = inSight(sky, look); assert.equal(seen.chosen, 'b'); assert.deepEqual(seen.shown.map(({ id }) => id), ['b', 'a', 'c']);
assert.equal(inSight(sky, way(.3, .3)).chosen, null); assert.equal(inSight(Array.from({ length: 60 }, (_, i) => ({ id: i, way: way(i * .002) })), look).shown.length, PICK.most);
// between two it does not flicker
const pair = [{ id: 'l', way: way(-.01) }, { id: 'r', way: way(.01) }]; let chosen = null, changes = 0;
for (let t = 0; t < 400; t++) { const next = inSight(pair, way(.004 * Math.sin(t * .9) + .0005 * Math.sin(t * 7.1)), chosen).chosen; if (chosen !== null && next !== chosen) changes++; chosen = next; } assert.equal(changes, 0);
assert.equal(inSight(pair, way(.011), 'l').chosen, 'r', 'but it can be changed');
// a world that fills a good part of the view is meant anywhere on it; a star right before its disc is not
assert.equal(inSight([{ id: 'world', way: way(.25), wide: .24 }], look).chosen, 'world'); assert.equal(inSight([{ id: 'star', way: way(.001) }, { id: 'moon', way: way(.004), wide: .02 }], look).chosen, 'moon');

// on foot: only who stands still and looks; gone with a turn, or when something else comes up
const p = new Pointing(), run = (s, state) => { let on = false; for (let t = 0; t < s; t += 1 / 60) on = p.update(1 / 60, state); return on; };
assert.equal(run(.8, { free: true }), false); assert.equal(run(.2, { free: true }), true); assert.equal(run(3, { free: true, turned: .004 }), true, 'looking on slowly from one star to the next'); assert.equal(run(.5, { free: true, turned: .03 }), false, 'turning away');
assert.equal(run(2, { free: true, turned: .01 }), false, 'looking round'); run(1, { free: true }); assert.equal(run(.05, { free: false }), false);
// in the ship as long as the key is down, however one turns
assert.equal(run(.02, { held: true, turned: .2 }), true); assert.equal(run(2, { held: true, turned: .05 }), true); assert.equal(run(.02, { held: false, free: false }), false);

// the ground under a look: from orbit, from low over hills, past the edge of the world, and up
const R = 6e6, flat = () => R, hills = ({ x, z }) => R + 900 * Math.sin(x * 4000) * Math.cos(z * 3000), high = R + 1000, unit = (v) => { const n = Math.hypot(v.x, v.y, v.z); return { x: v.x / n, y: v.y / n, z: v.z / n }; };
const above = (h) => ({ x: 0, y: R + h, z: 0 }), down = { x: 0, y: -1, z: 0 };
assert.ok(Math.abs(groundAlong(above(4e5), down, flat, high) - 4e5) < 5); assert.equal(groundAlong(above(4e5), { x: 0, y: 1, z: 0 }, flat, high), null); assert.equal(groundAlong(above(4e5), { x: 1, y: 0, z: 0 }, flat, high), null, 'over the edge');
for (const slope of [-.9, -.5, -.2, -.08]) { const v = unit({ x: 1, y: slope, z: .3 }), from = above(2500), t = groundAlong(from, v, hills, high); assert.ok(t > 0, `${slope}`); const q = { x: from.x + v.x * t, y: from.y + v.y * t, z: from.z + v.z * t }; assert.ok(Math.abs(Math.hypot(q.x, q.y, q.z) - hills(unit(q))) < 8, `${slope}: ${Math.hypot(q.x, q.y, q.z) - hills(unit(q))}`); }
{ const t = groundAlong(above(4e5), unit({ x: 1, y: -.9, z: 0 }), flat, high); assert.ok(t > 4e5 && t < 7e5); }
console.log('PASS: what one looks at is where one goes');
