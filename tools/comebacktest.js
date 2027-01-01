// A page that is loaded again only to be drawn otherwise begins where the last one stood
// (src/come-back.js): the same spot of the same world, which has turned on meanwhile, the same way
// round, the ship beside it; and the note is good for once, and not for long.
//   node tools/comebacktest.js
import assert from 'node:assert/strict';
import { Object3D, Quaternion, Vector3 } from 'three';
import { berthOf, leaveNote, recall, takeNote, whereabouts } from '../src/come-back.js';

const V = Vector3, Q = Quaternion, near = (a, b, d, what) => assert.ok(a.distanceTo(b) < d, `${what}: ${a.distanceTo(b)}`), turned = (a, b, what) => assert.ok(a.angleTo(b) < 1e-6, what);
const store = (() => { const kept = new Map(); return { getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => kept.set(k, String(v)), removeItem: (k) => kept.delete(k) }; })();
function world(pos, turn) {
  const frameOrientation = turn.clone().normalize(), back = frameOrientation.clone().invert(), posUniv = pos.clone();
  return { bodyId: 'planet-3-moon-0', R: 4.2e6, frameOrientation, posUniv, localPositionToWorld: (v, out) => out.copy(v).applyQuaternion(frameOrientation).add(posUniv), worldPositionToLocal: (v, out) => out.copy(v).sub(posUniv).applyQuaternion(back) };
}
const then = world(new V(3.1e11, -2e9, 7.7e10), new Q(.2, .5, -.1, .8)), now = world(new V(3.4e11, 1e9, 2.2e10), new Q(-.4, .1, .6, .3));
const spot = new V(-.23, -.228, .946).setLength(then.R + 812.4), face = new Q(.1, -.7, .2, .6).normalize(), pad = new V(-.23001, -.228, .946).setLength(then.R + 815), lies = new Q(.5, .1, -.3, .7).normalize();
const at = (w, v) => w.localPositionToWorld(v, new V()), held = (w, q) => w.frameOrientation.clone().multiply(q);
function game(more = {}) {
  const ship = { parkedPlanet: then, parkedLocal: pad.clone(), parkedLocalQuat: lies.clone(), gearOffsets: [.1, -.2, .05], hoverMode: null, afloat: false, orbitalStandby: false, group: new Object3D(), ...more.ship };
  const view = { viewMode: 'cockpit', rampTarget: 1, walkPos: new V(.4, 0, 3.2), walkYaw: 1.1, walkPitch: -.2, ...more.view };
  return { system: { star: { id: 'MW-0000' } }, hours: 1234.5, state: 'walk', nav: { pos: at(then, spot), quat: held(then, face), vel: new V(3, 4, 5) }, walker: { planet: then }, departure: null, near: then, moving: false, ...more, ship, view };
}
const over = (note) => { assert.ok(leaveNote(note, store, 1e6)); return takeNote(store, 1e6 + 9000); };

// on foot, with the ship close by
let note = over(whereabouts(game())), back = recall(note, now);
assert.equal(note.place, 'foot'); assert.equal(note.hours, 1234.5); assert.equal(takeNote(store, 1e6 + 9000), null, 'a note is read once');
near(back.pos, at(now, spot), .01, 'the spot'); turned(back.quat, held(now, face), 'the way one looks'); near(back.look, new V(0, 0, -1).applyQuaternion(face), 1e-6, 'and over that world');
let berth = berthOf(note, now); near(berth.padLocal, pad, .01, 'the pad'); near(berth.padUniv, at(now, pad), .01, 'the pad out there'); turned(berth.parkedWorldQuat, held(now, lies), 'the ship on it'); assert.deepEqual(berth.gearOffsets, [.1, -.2, .05]);
// the ship waiting overhead: none beside one
note = over(whereabouts(game({ ship: { parkedLocal: null, parkedLocalQuat: null, orbitalStandby: true } }))); assert.equal(note.place, 'foot'); assert.equal(note.ship, undefined);
// in the cabin, and in the seat
note = over(whereabouts(game({ state: 'shipwalk', walker: {} }))); assert.equal(note.place, 'aboard'); assert.deepEqual(note.deck, { x: .4, z: 3.2, yaw: 1.1, pitch: -.2 });
note = over(whereabouts(game({ state: 'landed', walker: {}, view: { viewMode: 'chase' } }))); assert.equal(note.place, 'aboard'); assert.equal(note.seat, true); assert.equal(note.inCockpit, false);
// flying: on she flies, and not if something flew her
const flying = { state: 'space', walker: {}, ship: { parkedPlanet: null, parkedLocal: null, parkedLocalQuat: null } };
note = over(whereabouts(game(flying))); back = recall(note, now); assert.equal(note.place, 'flight'); assert.ok(Math.abs(back.vel.length() - Math.hypot(3, 4, 5)) < 1e-9);
near(back.vel, new V(3, 4, 5).applyQuaternion(then.frameOrientation.clone().invert()).applyQuaternion(now.frameOrientation), 1e-9, 'her way through the air');
assert.equal(recall(over(whereabouts(game({ ...flying, moving: true }))), now).vel.length(), 0);
// hanging over a slope with the ramp down she hangs there
note = over(whereabouts(game({ state: 'landed', walker: {}, ship: { hoverMode: 'extract' } }))); assert.equal(note.place, 'flight'); assert.equal(note.ship, undefined);
// in port: in bed, in the lift, on the deck, aboard, and on the way out (that begins again on the deck)
const port = (stay) => ({ site: { id: 'tianque' }, stay }), dep = (more = {}) => ({ port: port(more.stay), eye: new V(1, 2, -200), yaw: .3, pitch: -.1, launching: false, returning: false, ...more });
note = over(whereabouts(game({ state: 'hangar', departure: dep({ stay: { inside: true, whereabouts: () => ({ bed: true }) } }) }))); assert.deepEqual([note.place, note.port, note.room], ['port', 'tianque', { bed: true }]);
note = over(whereabouts(game({ state: 'hangar', departure: dep({ stay: { inside: false } }) }))); assert.deepEqual(note.eye, [1, 2, -200]);
note = over(whereabouts(game({ state: 'shipwalk', departure: dep() }))); assert.equal(note.deck.yaw, 1.1);
note = over(whereabouts(game({ state: 'takeoff', departure: dep({ launching: true }) }))); assert.deepEqual([note.place, note.eye, note.seat], ['port', undefined, undefined]);
// nowhere to go back to, and notes that are no good
assert.equal(whereabouts(game({ state: 'warp', walker: {}, ship: { parkedPlanet: null } })), null); assert.equal(whereabouts(game({ system: null })), null); assert.equal(leaveNote(null, store), false);
leaveNote(whereabouts(game()), store, 1e6); assert.equal(takeNote(store, 1e6 + 6 * 60e3), null, 'an old one is not'); assert.equal(takeNote(store, 1e6), null, 'and is thrown away');
for (const bad of ['{', '{}', JSON.stringify({ written: 1e6, hours: 3, system: 'x', place: 'foot', body: 'y', at: [1, 2], turn: [0, 0, 0, 1] }), JSON.stringify({ written: 1e6, hours: null, system: 'x', place: 'port', port: 'z' })]) { store.setItem('deep-space-come-back', bad); assert.equal(takeNote(store, 1e6), null, bad); }
console.log('PASS: a page drawn otherwise begins where the last one stood');
