// The ship's landing lamps: where they look, how bright they are for the picture there
// is, what they make of the air, and when they come on by themselves.
import assert from 'node:assert/strict';
import * as THREE from 'three';
const { lampDip, lampPower, lampAir, lampAim, lampShaft, ShipLights } = await import('../src/ship-lights.js');

// ahead at speed, down at the ground when slow and low, never past what their housing lets them
assert.ok(lampDip(30, 0) > lampDip(30, 60) && lampDip(30, 60) > lampDip(30, 300));
for (const h of [0, 1, 20, 400, 5000]) for (const v of [0, 10, 200, 2000]) assert.ok(lampDip(h, v) >= .035 && lampDip(h, v) <= 1.05);
// near ground needs less of them than far ground, and they have an end
assert.ok(lampPower(10, .5, 1) < lampPower(40, .5, 1) && lampPower(1e5, .1, .01) === lampPower(1e6, .1, .01));
// clear air hardly shows a beam, a cloud swallows it, space has none
const none = lampAir(0, 0, 0), clear = lampAir(1, 0, 0), cloud = lampAir(1, 1, 0), rain = lampAir(1, 0, 1);
assert.equal(none.scatter, 0); assert.equal(none.lost, 0);
assert.ok(clear.scatter < rain.scatter && rain.scatter < cloud.scatter && cloud.lost > 20 * clear.lost && cloud.forward > clear.forward);

const lamp = () => ({ pool: new THREE.PointLight(), sprite: new THREE.Sprite() });
const group = new THREE.Group(), ship = { group, ext: { approachLamps: [lamp(), lamp()] } }, lights = new ShipLights(new THREE.Scene());
for (const { pool, sprite } of ship.ext.approachLamps) group.add(pool, sprite);
const now = { ship, active: true, parked: false, hover: false, high: 100, speed: 30, up: new THREE.Vector3(0, 1, 0), far: () => 120, night: 1, air: 1, mist: 0, rain: 0, fog: 0, exposure: 1, place: new THREE.Vector3(), eye: new THREE.Vector3() };
const go = (change, seconds = 4) => { Object.assign(now, change); for (let t = 0; t < seconds; t += 1 / 60) lights.update(1 / 60, now); return ship.ext.approachLamps[0].pool.intensity; };
const night = go({}); assert.ok(night > 10, 'dark by night'); assert.ok(lights.way.y < -.05 && lights.way.z < -.5, 'looks elsewhere');
assert.ok(go({ high: 5000 }) === 0, 'burns high above, where it lights nothing');
assert.ok(go({ high: 100, night: 0 }) === 0, 'burns by day');
assert.ok(go({ hover: true }) < night, 'by day it outshines the sun');
go({ hover: false, night: 1 }); assert.ok(lights.on); lights.toggle(); assert.ok(go({}) === 0, 'cannot be put out'); lights.toggle(); assert.ok(go({}) > 10);
lights.toggle(); go({ night: 0 }); assert.ok(go({ night: 1 }) > 10, 'last night’s hand is still on the switch');
assert.ok(go({ active: false }) === 0);
// over a valley they turn down till they strike near ground, and come up again beyond it
go({ active: true, high: 60, night: 1, far: (way) => 200 / Math.max(.02, -way.y - .2) }, 6); assert.ok(lights.reach < lampAim(60) * 1.35, `shines ${lights.reach} m away`);
const down = -lights.way.y; go({ far: (way) => 60 / Math.max(.02, -way.y) }, 8); assert.ok(-lights.way.y < down - .1, 'stays turned down');
// the shaft in clear air is a fraction of what the ground shows, in a cloud no more than it
for (const [air, most] of [[clear, .05], [cloud, .5]]) for (const power of [50, 1e4, 2.4e6]) for (const near of [1, 10, 45]) for (const exposure of [.5, 8]) {
  const shown = lampShaft(power, air.scatter, near, exposure) * power * air.scatter * .06 * Math.PI / 2 / near * exposure; assert.ok(shown <= most, `the air shows ${shown}`);
}
go({ far: () => 120, high: 100, active: false });
// it does not jump
let last = go({ active: true }), worst = 0; for (let i = 0; i < 240; i++) { now.far = () => i % 60 < 30 ? 20 : 300; lights.update(1 / 60, now); const p = ship.ext.approachLamps[0].pool.intensity; worst = Math.max(worst, Math.abs(p - last) / Math.max(p, last)); last = p; }
assert.ok(worst < .12, `flares by ${worst} in a frame`);
console.log('ship lights ok', { night: Math.round(night), worst: +worst.toFixed(3) });
