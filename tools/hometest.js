// A morning at Tianque without a browser: out of bed, along the corridor, down in the lift, out on
// the deck of A01, back up again and to bed. The walker takes real steps against the plan of the
// rooms; only the pictures are left out.   node tools/hometest.js
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Euler, Group, Quaternion, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { HomeStay, L1 } from '../src/station/home.js';
import { TIMES } from '../src/station/habitat/ride.js';

const planOf = async (name) => { const raw = readFileSync(new URL(`../${process.env.HABITAT ?? 'assets/station'}/${name}.glb`, import.meta.url)); return (await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parseAsync(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength), '')).scene.userData; }, plan = await planOf('habitat'), car = await planOf('lift');
const said = [], home = { root: new Group(), lift: new Group(), walk: { ...plan.walk, ...car.walk }, bent: plan.bent, blocks: plan.blocks, state: { sun: { direction: new Vector3(), colour: { setRGB() { return this; }, multiplyScalar() {} }, strength: 0 } }, now: {}, set(c) { Object.assign(this.now, c); }, update() {}, dispose() {}, page: { redraw(p) { home.paged = p; } }, photographs: { async hang(list) { home.hung = list; } } };
const value = (v) => ({ value: v }), deck = { name: 'A01 deck', visible: true, userData: { deck: true } }, port = { rooms: { meshes: [deck] }, group: new Group(), posUniv: new Vector3(1000, 2000, 3000), planet: { posUniv: new Vector3(1000, -4e6, 3000) }, bay: { id: 'A01' }, material: { uniforms: { sun: value(new Vector3(.5, .4, .7).normalize()), flux: value(new Vector3(1.4, 1.4, 1.4)), up: value(new Vector3(0, 1, 0)) } }, gatePose: () => ({ quaternion: new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), .7), position: new Vector3(40, 5, 90) }) };
port.group.quaternion.setFromEuler(new Euler(.2, 1.1, -.3));
let left = 0, slept = 0, sat = 0, jumps = 0; const stay = new HomeStay(port, home, { sound: (kind) => said.push(kind), left: () => left++, sleep: () => slept++, changed: () => jumps++, seated: () => sat++, photos: async () => [{ id: 1 }], plate: () => ({ name: 'x' }) });
const crew = { bay: { sill: -22 }, eye: new Vector3(0, -20.34, -205), bodyPos: new Vector3(), velocity: new Vector3(), nav: { pos: new Vector3(), quat: new Quaternion() }, stand: -113, yaw: 0, pitch: 0, walked: 0, view: { walkVelocity: new Vector3(), beginDeckStep(dt, keys, yaw) { const s = keys.KeyW ? 1.9 : 0; this.walkVelocity.set(-Math.sin(yaw) * s, 0, -Math.cos(yaw) * s); }, finishDeckStep(dt, dx, dz) { if (dt > 0) this.walkVelocity.set(dx / dt, 0, dz / dt); } }, walk() { this.walked++; } };
const DT = 1 / 60, W = { KeyW: true }, last = new Vector3(), turn = new Quaternion(); let seen = null, clock = 0;
// (one step; the eye goes on without a leap, except where the lift passes from the one place to the other)
const step = (keys = {}) => {
  const before = jumps; if (stay.inside) stay.walk(DT, keys, crew); else { stay.idle(DT, crew); if (keys.KeyW) { const s = 1.9 * DT; crew.eye.x -= Math.sin(crew.yaw) * s; crew.eye.z -= Math.cos(crew.yaw) * s; } if (stay.board(crew)) stay.walk(0, {}, crew); } clock += DT;
  if (stay.inside) { const moved = seen ? crew.nav.pos.distanceTo(last) : 0, swung = seen ? crew.nav.quat.angleTo(turn) : 0; if (jumps === before && seen === 'in') assert.ok(moved < .08 && (!stay.bed || swung < .12), `a leap of ${moved.toFixed(3)} m, ${swung.toFixed(3)} rad at ${clock.toFixed(2)} s`); last.copy(crew.nav.pos); turn.copy(crew.nav.quat); seen = 'in'; } else seen = null;
};
const wait = (s) => { for (let t = 0; t < s; t += DT) step(); }, until = (what, fn, s = 30, keys) => { for (let t = 0; t < s; t += DT) { if (fn()) return; step(keys); } assert.fail(`in vain: ${what}`); };
const to = (x, z) => { for (let t = 0; t < 12; t += DT) { const dx = stay.at.x - x, dz = stay.at.z - z; if (Math.hypot(dx, dz) < .08) return; crew.yaw = Math.atan2(dx, dz); step(W); } assert.fail(`did not get to ${x}, ${z}, but stands at ${stay.at.x.toFixed(2)}, ${stay.at.z.toFixed(2)}`); };

stay.first = true; stay.liedown(crew, { night: 2.6 }); assert.ok(stay.away && port.away && stay.lying); assert.equal(home.now.shade, 0); wait(1.5); assert.equal(stay.offer(), null, 'too dark to get up'); step(W); assert.equal(stay.bed.stage, 'lying');
// flat on one's back: up is where the ceiling is
{ const up = new Vector3(0, 0, -1).applyQuaternion(crew.nav.quat).applyQuaternion(stay.quaternion(new Quaternion()).invert()); assert.ok(up.y > .7, `looks up: ${up.y}`); assert.ok(up.z < -.4, `and to the window: ${up.z}`); }
stay.light(); wait(1); assert.ok(stay.lamps.bed > .7 && stay.lamps.ceiling === 0); wait(6); assert.ok(home.now.shade > .8); assert.ok(said.includes('shade') && said.includes('lamp')); assert.equal(stay.offer().id, 'rise');
stay.offer().do(crew); until('on the edge of the bed', () => stay.seated, 4); assert.equal(sat, 1); assert.equal(stay.offer(), null, 'not at once'); wait(1.2); assert.equal(stay.offer().id, 'stand');
// sitting, one looks about, and the arms are there
{ const f = stay.bodyFrame(crew.nav.pos); assert.ok(!f.hidden && f.mount.pose === stay.rising.pose && f.space === 'mount'); { const eye = f.head.eye.clone().applyQuaternion(f.quat).add(f.origin); assert.ok(eye.length() < 1e-6, `the eye is where the head is: ${eye.length()}`); } assert.ok(stay.lamps.ceiling === 0 && stay.lamps.bed > .5); crew.yaw = 0; seen = null; step(); assert.ok(crew.yaw >= Math.PI - 1.75); crew.yaw = Math.PI; crew.pitch = -.06; seen = null; step(); }
stay.offer().do(); until('up', () => !stay.lying, 4); assert.equal(stay.bodyFrame(crew.nav.pos).mount, null); { const ahead = new Vector3(0, 0, -1).applyQuaternion(crew.nav.quat).applyQuaternion(stay.quaternion(new Quaternion()).invert()); assert.ok(ahead.z > .9, 'faces the door'); } wait(4); assert.ok(stay.lamps.ceiling > .9);
const low = new Vector3(); stay.toWorld(low.set(0, 0, 0), low); assert.ok(home.state.sun.strength > 0);
assert.ok(stay.cabin); to(4.4, -3.7); until('the door opens', () => stay.doors.cabin === 1, 3); to(4.4, -1.3); assert.ok(!stay.cabin); to(2.4, -1.25); until('and shuts', () => stay.doors.cabin === 0, 4); assert.ok(said.includes('cabin-open') && said.includes('cabin-shut'));
to(0, -1.25); assert.equal(stay.offer().id, 'call'); { crew.yaw = Math.PI; const z = stay.at.z; for (let t = 0; t < 1.5; t += DT) step(W); assert.ok(stay.at.z < .1 && stay.at.z >= z, 'not through a shut door'); } stay.offer().do(); until('the lift is open', () => stay.doors.landing === 1, 4);
to(0, 1.3); assert.equal(stay.offer().id, 'down'); stay.offer().do(); const t0 = clock; assert.equal(stay.offer(), null); until('it is down', () => stay.car === 'a01' && stay.doors.landing === 1, 30); assert.equal(jumps, 1); assert.equal(stay.place, 'a01'); assert.ok(!port.away); const took = clock - t0; assert.ok(took > TIMES.ride + 3 && took < TIMES.ride + 9, `${took.toFixed(1)} s`);
crew.yaw = 0; until('out on the deck', () => !stay.inside, 4, W); assert.equal(left, 1); assert.ok(Math.abs(crew.eye.x - L1.x) < .4 && crew.eye.z < L1.z && crew.eye.z > L1.z - .6, `${crew.eye.toArray()}`); assert.ok(Math.abs(crew.yaw + Math.PI) < 1e-6);
// with its doors open the shaft stands where the flight deck is: one sees the one or the other, and out on the deck always the deck
for (const [x, z, seen, where] of [[5, -150, true, 'on the deck'], [-40, -120, true, 'far out on it'], [4.2, -184, true, 'in the gate'], [5, -183, true, 'just past it'], [1, -200, true, 'before the gate'], [L1.x, L1.z - 1.2, false, 'before the lift']]) { crew.eye.set(x, -20.34, z); step({}); assert.equal(deck.visible, seen, `the flight deck, ${where}`); }
// its doors shut behind one, it is sent for again, and takes one home
crew.eye.set(0, -20.34, -190); until('they shut', () => stay.doors.landing === 0, 8); assert.equal(stay.offerBelow(crew.eye), null); crew.eye.set(L1.x, -20.34, L1.z - 1.2); assert.equal(stay.offerBelow(crew.eye).id, 'call'); stay.offerBelow(crew.eye).do(); until('open', () => stay.doors.landing === 1, 4); crew.yaw = Math.PI; until('in the car', () => stay.inside, 3, W); to(0, 1.3); assert.equal(stay.offer().id, 'up'); stay.offer().do(); until('up', () => stay.car === 'ring' && stay.doors.landing === 1, 30); assert.ok(stay.away && port.away); assert.equal(jumps, 2);
to(0, -1.25); to(4.4, -1.3); until('the door', () => stay.doors.cabin === 1, 3); to(4.4, -3.7); to(4.15, -4.75); assert.equal(stay.offer()?.id, 'sleep'); stay.offer().do(); assert.equal(slept, 1); seen = null; stay.first = false; seen = null; stay.liedown(crew, { night: .8 }); wait(1); assert.ok(stay.lying); wait(6); stay.offer().do(crew); until('up in one go', () => !stay.lying, 6); assert.equal(sat, 1); seen = null; stay.liedown(crew, { night: .8 }); wait(1);
// a page that begins again in here: where one stood, by day; in the car with its doors open; and in bed
{ const was = stay.ring.quaternion.clone(); for (const room of [{ place: 'ring', at: [4.4, -3.7] }, { place: 'ring', at: [0, 1.2] }, { place: 'a01', at: [0, 1.2] }]) {
  stay.ring.quaternion.identity(); stay.putBack(crew, room); assert.ok(stay.inside && !stay.lying && stay.shade === 1); assert.ok(stay.ring.quaternion.angleTo(was) < 1e-6, 'the ring over its world'); assert.deepEqual(stay.whereabouts(), room); assert.equal(stay.place, room.place); if (room.at[1] > 1) { assert.equal(stay.doors.landing, 1); assert.equal(stay.offer().id, room.place === 'ring' ? 'down' : 'up'); } seen = null; wait(.2);
}
stay.putBack(crew, { bed: true }); assert.ok(stay.lying); assert.deepEqual(stay.whereabouts(), { bed: true }); stay.bed = null;
// one comes to the port from another star and goes up for the first time: the world is below the window
const fresh = new HomeStay(port, home, { sound() {}, left() {}, changed() {} }); fresh.summon(); for (let t = 0; t < 12 && !(fresh.car === 'a01' && fresh.doors.landing === 1); t += DT) fresh.idle(DT, crew); crew.eye.set(L1.x, -20.34, L1.z + 1); assert.ok(fresh.board(crew)); fresh.at.z = 1.2; fresh.go(); for (let t = 0; t < 40 && fresh.ride; t += DT) fresh.walk(DT, {}, crew); assert.equal(fresh.place, 'ring'); assert.ok(fresh.ring.quaternion.angleTo(was) < 1e-6, 'and turned to it'); port.stay = stay; }
// left waiting above, it comes down when it is called from below
stay.inside = false; port.away = false; stay.bed = null; stay.car = 'ring'; stay.summon(); until('it comes', () => stay.car === 'a01' && stay.doors.landing === 1, 12);
await new Promise((done) => setTimeout(done, 5)); assert.equal(home.hung.length, 1); assert.ok(home.now.metres < 70);
console.log(`home: ok   (down in ${took.toFixed(1)} s, ${clock.toFixed(0)} s of a morning)`);
