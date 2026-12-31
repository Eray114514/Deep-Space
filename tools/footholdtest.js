// What a slope leaves to whoever walks on it: node tools/footholdtest.js [-v]
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.window ??= globalThis; globalThis.addEventListener ??= () => {}; globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
globalThis.document ??= { addEventListener() {}, createElement: () => ({ getContext: () => null, style: {} }), body: { classList: { contains: () => false } } };
const { WalkControls, keys } = await import('../src/controls.js');

const V = THREE.Vector3, R = 300000, DT = 1 / 60, loud = process.argv.includes('-v');
// A world that is level but for what `land` makes of it: metres ahead of the place where they stand.
const world = (land, gravity = 9.8) => ({ R, gravity, fullMaxFreq: 1, type: 'desert', height: (d) => land(Math.atan2(d.z, d.y) * R, Math.atan2(d.x, d.y) * R), surfaceRadius(d) { return R + this.height(d); } });
const hold = (...codes) => { for (const c of ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ShiftLeft']) keys[c] = codes.includes(c); };
function go(land, seconds, held, { from = 0, gravity = 9.8, each } = {}) {
  const walk = new WalkControls({ addEventListener() {}, requestPointerLock() {} }), planet = world(land, gravity), dir = new V(0, 1, from / R).normalize();
  hold(); walk.enter(planet, dir.clone().multiplyScalar(R + planet.height(dir) + walk.standEyeHeight), new V(0, 0, 1)); for (let i = 0; i < 20; i++) walk.update(DT);
  const at = () => ({ z: Math.atan2(walk.posLocal.z, walk.posLocal.y) * R, x: Math.atan2(walk.posLocal.x, walk.posLocal.y) * R, high: walk.posLocal.length() - R - walk.eyeHeight }), start = at(); let up = -Infinity, air = 0;
  const steps = Math.round(seconds / DT); for (let i = 0; i < steps; i++) { hold(...(typeof held === 'function' ? held(i * DT, walk) : held)); walk.update(DT); up = Math.max(up, at().high - start.high); if (!walk.grounded) air++; each?.(walk, at()); }
  hold(); const end = at(), out = { along: end.z - start.z, aside: end.x - start.x, climbed: end.high - start.high, up, air: air / steps, walk }; if (loud) console.log({ ...out, walk: undefined }); return out;
}
const slope = (degrees, from = 0) => (z) => Math.max(0, z - from) * Math.tan(degrees * Math.PI / 180), W = ['KeyW'], RUN = ['KeyW', 'ShiftLeft'];

const level = go(() => 0, 4, W), fast = go(() => 0, 4, RUN); assert.ok(level.along > 5 && fast.along > 1.5 * level.along, 'on the level they walk and run');
const easy = go(slope(15, -9), 4, W); assert.ok(easy.along > .93 * level.along, 'a gentle hill costs next to nothing');
const hill = go(slope(32, -9), 4, W); assert.ok(hill.along > .78 * level.along && hill.along < .95 * level.along && hill.air === 0, 'a hill is walked up, a little slower');
const scramble = go(slope(47, -9), 4, W); assert.ok(scramble.along > .15 * level.along && scramble.along < .65 * level.along, 'a steep one is a scramble');
for (const degrees of [58, 66, 75, 84]) for (const held of [W, RUN]) {
  const face = go(slope(degrees, 1.2), 5, held); assert.ok(face.up < 1.4, `no way up ${degrees} degrees: ${face.up.toFixed(2)} m`);
  const hops = go(slope(degrees, 1.2), 8, (t) => [...held, ...(t % .7 < .1 ? ['Space'] : [])], { each: (w) => { w.jets.charge = 0; } }); assert.ok(hops.up < 3.2, `nor by hopping at it: ${hops.up.toFixed(2)} m`);
}
const slid = go(slope(62, -40), 3, []); assert.ok(slid.climbed < -4, `it lets go of them: ${slid.climbed.toFixed(1)} m`);
const rests = go(slope(40, -40), 3, []); assert.ok(Math.abs(rests.climbed) < .05, 'and on forty degrees they stand');
const over = go(slope(38, -40), 4, ['KeyD']); assert.ok(Math.abs(over.aside) > .9 * level.along && Math.abs(over.climbed) < 1, 'across a hill as on the level');
const down = go((z) => -.62 * z, 4, W); assert.ok(down.along > .95 * level.along && down.air === 0, 'down it with the feet on the ground');
for (const [high, name] of [[.3, 'a ledge'], [.45, 'a step to the knee']]) { const step = go((z) => (z > 2 ? high : 0), 4, W); assert.ok(step.along > .9 * level.along && step.climbed > high - .01, `${name} is stepped up`); }
const bank = go((z) => (z > 2 ? 1.15 : 0), 3, (t) => (t > .5 && t < .62 ? [...W, 'Space'] : W)); assert.ok(bank.climbed > 1.1, 'a bank is jumped');
const wall = go((z) => (z > 2 ? 60 : 0), 4, RUN); assert.ok(wall.climbed < .1 && wall.along < 2.1, 'a wall stops them');
const pack = go(slope(70, 1.2), 2.6, (t) => (t > .3 ? [...W, 'Space'] : W)); assert.ok(pack.up > 8, `the pack still takes them up: ${pack.up.toFixed(1)} m`);
const moon = go(slope(62, -40), 3, [], { gravity: 1.6 }); assert.ok(moon.climbed < -2 && moon.climbed > slid.climbed, 'slower where things weigh less');
console.log('foothold ok');
