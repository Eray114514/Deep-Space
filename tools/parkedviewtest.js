// The parked ship from outside with a player at the mouse, in the open and in a
// wood: the view goes to its place alone, does not hop when first turned, and is
// never pulled back.
import assert from 'node:assert/strict';
import * as THREE from 'three';
const on = {}, listen = (type, fn) => (on[type] ??= []).push(fn), dom = { addEventListener: listen, setPointerCapture() {} };
globalThis.document = { addEventListener: listen, querySelector: () => dom, pointerLockElement: dom, body: {}, documentElement: {} };
globalThis.window ??= globalThis; globalThis.addEventListener ??= listen; globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { ShipView } = await import('../src/ship-view.js');
const { aroundParked } = await import('../src/landing-camera.js');
const V = THREE.Vector3, Q = THREE.Quaternion, DT = 1 / 32;
const setup = (home, post) => {
  const camera = { position: new V(), quaternion: new Q(), domElement: dom }, group = { position: new V(), quaternion: new Q() };
  const ship = { def: { dims: { eyeY: 1.5, eyeZ: -7.7, rampHingeZ: 15 }, rooms: [], blocks: [] }, group, ext: {}, parkedPosUniv: new V(), parkedQuat: new Q() };
  for (const k of Object.keys(on)) on[k].length = 0;
  const view = new ShipView(ship, camera), nav = { pos: new V(), quat: new Q() };
  view.groundClampedRampMax = () => 1; view.rampSwing = () => 0; view.pickParkedView = () => home;
  camera.position.copy(post); camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(post, new V(), new V(0, 1, 0)));
  nav.pos.copy(post); view.landingLens = -21; view.returnFromObserver(); view.landingLens = null;
  const step = (dx = 0, dy = 0) => {
    if (dx || dy) for (const fn of on.mousemove) fn({ movementX: dx, movementY: dy });
    const was = nav.pos.clone(); view.tick(DT, { nav, landed: true, seatedOnPad: true });
    camera.position.copy(nav.pos); camera.quaternion.copy(nav.quat); return nav.pos.distanceTo(was);
  };
  step(); return { view, nav, step };
};
const run = (s, seconds, dx = 0, dy = 0) => { let most = 0; for (let t = 0; t < seconds; t += DT) most = Math.max(most, s.step(dx, dy)); return most; };
for (const [name, home, post] of [['open', null, new V(33, 0.5, 28)], ['wood', { yaw: -0.7, pitch: -0.21, reach: 1 }, new V(-7, 60, 11)]]) {
  const rest = home ? aroundParked(home.yaw, home.pitch, home.reach, new V()) : new V(0, 7.9, 41.6);
  let s = setup(home, post); const fast = run(s, 6);
  assert.ok(s.nav.pos.distanceTo(rest) < 0.01, `${name}: left alone it goes to its place (${s.nav.pos.distanceTo(rest).toFixed(1)} m off)`);
  assert.ok(fast < 1.2, `${name}: at ${(fast / DT).toFixed(0)} m/s at most`);
  const hop = s.step(2, 0); assert.ok(hop < 0.3, `${name}: the first touch of the mouse does not make it hop (${hop.toFixed(2)} m)`);
  run(s, 1, 20, 0); const kept = s.nav.pos.clone(), yaw = s.view.parkedOrbitYaw; run(s, 10);
  assert.ok(s.nav.pos.distanceTo(kept) < 1e-6 && Math.abs(yaw) > 0.5, `${name}: turned, it stays turned`);
  s = setup(home, post); run(s, 1.5); const at = s.nav.pos.clone(); let most = 0;
  for (let k = 0; k < 4; k++) most = Math.max(most, s.step(9, 0));
  run(s, 1); const held = s.nav.pos.clone(); run(s, 10);
  assert.ok(most < 1.5 && s.nav.pos.distanceTo(held) < 1e-6 && held.distanceTo(at) < 9, `${name}: turned on the way it stops there (moved on ${held.distanceTo(at).toFixed(1)} m, then ${s.nav.pos.distanceTo(held).toFixed(3)} m)`);
  // and turned down again it comes back to the usual distance
  run(s, 40, 0, -1);
  const far = Math.hypot(s.nav.pos.x, s.nav.pos.z + 1.5);
  assert.ok(far > 34 && far < 46 && s.nav.pos.y < 3, `${name}: low again it stands ${far.toFixed(0)} m off`);
}
console.log('PASS parked view: goes to its place, does not hop, stays where it is turned');
