// Contract checks for the HALCYON VII drive exhaust that need no browser:
// the measured slit geometry, the state mapping, what the cells do when she
// starts, throttles and stops, and the shader source.   node tools/exhausttest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createReactionJets } from '../src/halcyon/ship/reaction-jets.js';
import { CELLS, COUNT, DEPTH, DriveCells, RATE, WIDTH, flowAt } from '../src/halcyon/ship/exhaust-cells.js';
import { CHEVRON, EXHAUST_SHAPE, PROXY_STATIONS, exhaustBounds, exhaustLook } from '../src/halcyon/ship/exhaust-shape.js';
import { EXHAUST_CORE, EXHAUST_LAYOUT, EXHAUST_SHAPE_FN } from '../src/halcyon/ship/exhaust-shader.js';

// ---- the chevron passes through the slit faces measured off the hull mesh
const chevron = (x) => Math.min(...CHEVRON.map(([z0, slope, x0]) => z0 + slope * (x - x0)));
for (const [x, z] of [[-1.32, -0.85], [-0.68, -0.31], [0.31, 0], [1.0, -0.23], [1.32, -0.33]]) {
  assert.ok(Math.abs(chevron(x) - z) < 0.02, `slit face at x=${x}: ${chevron(x).toFixed(3)} vs ${z}`);
}
const { rowPitch, rowRake, inboardDrop, outboardDrop, halfWidth, bellHalf } = EXHAUST_SHAPE;
const edgeDrop = Math.max(inboardDrop * (halfWidth - 0.68), outboardDrop * (halfWidth - 0.31));
assert.ok(EXHAUST_SHAPE.nearZ < chevron(-halfWidth) - rowPitch * rowRake,
  'the frustum starts upstream of the deepest, lowest slit face');
assert.ok(EXHAUST_SHAPE.nearHalfY >= rowPitch + edgeDrop + bellHalf, 'the lowest bell fits inside the proxy');
assert.ok(EXHAUST_SHAPE.guide + (CELLS - 1) * EXHAUST_SHAPE.cell - halfWidth < .01, 'six cells fill a slit');
assert.equal(PROXY_STATIONS[0], -1);
assert.equal(PROXY_STATIONS.at(-1), 1);
assert.ok(PROXY_STATIONS.every((u, i) => i === 0 || u > PROXY_STATIONS[i - 1]), 'proxy stations ascend');

// ---- state mapping: finite, positive, and it responds the right way round
const look = (thrust, boost, air) => exhaustLook(thrust, boost, air, {});
for (const air of [0, 0.5, 1]) {
  let previous = null;
  for (let i = 0; i <= 20; i++) {
    const thrust = i / 20;
    const now = look(thrust, thrust > 0.6 ? 1 : 0, air);
    for (const [key, value] of Object.entries(now)) {
      assert.ok(Number.isFinite(value) && value >= 0, `${key} at thrust ${thrust}, air ${air}: ${value}`);
    }
    assert.ok(now.jetLength > 0 && now.bodyLength > 0 && now.cellLength > 0 && now.speed > 0);
    // the history outlasts the longest plume, or its end would repeat the oldest moment
    assert.ok(now.length * .75 / now.speed < DEPTH / RATE, `${now.length.toFixed(1)} m at ${now.speed.toFixed(0)} m/s is kept`);
    if (previous) {
      for (const key of ['length', 'jetLength', 'bodyLength', 'light']) {
        assert.ok(now[key] >= previous[key], `${key} grows with thrust (air ${air}, thrust ${thrust})`);
      }
    }
    previous = now;
  }
}
for (const thrust of [0, 0.25, 0.6, 1]) {
  const vacuum = look(thrust, 0, 0), air = look(thrust, 0, 1);
  assert.ok(vacuum.spreadBody < air.spreadBody && vacuum.spreadSide < air.spreadSide, 'held by its own field, it does not spread in vacuum');
  assert.ok(vacuum.fan > air.fan, 'though each jet opens past its lips');
  assert.ok(vacuum.length < 6, 'and is a tongue at the lips, not a pair of beams');
  assert.ok(vacuum.shock <= air.shock && vacuum.lattice < air.lattice && vacuum.cellLength > air.cellLength, 'its shocks are fainter and further apart');
  assert.ok(air.turbulence > vacuum.turbulence, 'air roughens the flow');
}
assert.ok(look(1, 1, 1).shock > 0.9 && look(0.02, 0, 1).shock === 0, 'shocks need thrust');

// ---- the frustum always holds the plume it is asked to draw
for (const air of [0, 1]) {
  for (const thrust of [0, 0.3, 1]) {
    const now = look(thrust, thrust, air);
    const box = exhaustBounds(now, 2, -1.5, 0, {});
    const half = rowPitch + bellHalf + now.spreadBody * now.length;
    assert.ok(box.farY >= half + 1.5, 'the stream plus the bend fits in height');
    assert.ok(box.farX >= halfWidth + now.spreadSide * now.length + 2, 'the fanned slit plus the bend fits in width');
    assert.ok(box.endY > 1.5 && box.endY <= box.farY, 'the tapered end still holds the bent core');
  }
}

// ---- the cells
{
  const drive = new DriveCells(7), dt = 1 / 60;
  const run = (seconds, lit, thrust, each) => { for (let i = 0; i < Math.round(seconds * 60); i++) { drive.step(dt, lit, thrust); each?.(i * dt); } };
  const row = (moment) => Array.from({ length: COUNT }, (_, i) => drive.flow[(moment * WIDTH + i) * 4]);
  run(2, false, 0);
  assert.equal(drive.mean + drive.metal + drive.spark, 0, 'cold and dark on the pad');
  let sparked = false, some = 0, first = null, all = null;
  run(1.5, true, 0, (t) => {
    const lit = drive.cells.filter(c => c.level > .05).length;
    if (!lit && drive.spark > .05) sparked = true;
    if (lit && first === null) first = t;
    if (lit > 3 && lit < COUNT - 3) some++;
    if (lit === COUNT && all === null) all = t;
  });
  assert.ok(sparked, 'the igniters tick before anything burns');
  assert.ok(first > .1 && all > first + .1 && all < 1, `the cells take one after another, ${first?.toFixed(2)} to ${all?.toFixed(2)} s`);
  assert.ok(some >= 6, 'for a while only some of them burn');
  assert.ok(Math.abs(drive.mean - flowAt(0)) < .04, 'then she idles');
  // a push runs down the plume: the slits have it before the gas further aft
  run(.1, true, 1);
  const near = row(0).reduce((a, b) => a + b) / COUNT, far = row(DEPTH - 1).reduce((a, b) => a + b) / COUNT;
  assert.ok(near > 2 * far, 'the front of a push is on its way aft');
  let peak = 0; run(.6, true, 1, () => { peak = Math.max(peak, drive.mean); });
  run(2, true, 1);
  assert.ok(peak > drive.mean * 1.08 && peak < drive.mean * 2, 'it overshoots, and settles');
  assert.ok(drive.metal > .6, 'the bells get hot');
  const hot = drive.metal;
  let tail = false; run(.5, false, 1, () => { if (row(0).every(v => v < .15) && row(30).some(v => v > .5)) tail = true; });
  assert.ok(tail, 'a shutdown lets go of the tail');
  run(1, false, 0);
  assert.ok(drive.mean < 1e-3, 'she is out'); assert.ok(drive.metal > hot * .4, 'and the metal still glows');
  run(60, false, 0);
  assert.ok(drive.metal < .02, 'until it is cold');
  const again = new DriveCells(7), twice = new DriveCells(7);
  for (let i = 0; i < 100; i++) { again.step(dt, true, .3); twice.step(dt, true, .3); }
  assert.deepEqual(again.flow, twice.flow, 'the same start every time');
  // a long frame is not a burst of work, and a stopped clock changes nothing
  const before = again.flow.slice(); again.step(0, true, .3); assert.deepEqual(again.flow, before);
  again.settle(.3); assert.ok(again.metal > .5 && Math.abs(again.mean - flowAt(.3)) < .06, 'met in flight she has been burning for a while');
}

// ---- shader source
const wgsl = EXHAUST_SHAPE_FN + EXHAUST_CORE;
const balance = (text, open, close) => text.split(open).length - text.split(close).length;
assert.equal(balance(wgsl, '{', '}'), 0, 'braces balance');
assert.equal(balance(wgsl, '(', ')'), 0, 'parentheses balance');
for (const [name, type] of EXHAUST_LAYOUT) {
  assert.equal(type, 'vec4f', `${name} is a vec4f, so it packs without padding`);
}

// The rig consumes body rates, not steering direction. Spin up and arrest
// must light opposite diagonals, with no firing during a steady rotation.
{
  const root = new THREE.Group();
  for (const side of ['port','stbd']) {
    for (const kind of ['brake','fore','aft','up-fore','up-aft','down-fore','down-aft']) {
      const marker = new THREE.Object3D();
      marker.name = 'rcs-' + kind + '-' + side;
      marker.position.set(side === 'port' ? -5 : 5,0,kind.endsWith('aft') ? 14 : -11);
      marker.scale.setScalar(.16);
      root.add(marker);
    }
  }
  const rig = createReactionJets(root,new THREE.Group());
  const tick = (input,active=true) => {
    rig.update(1/60,input,active);
    return rig.jets.filter(j => j.level > .1).map(j => j.name.slice(4)).sort();
  };
  assert.deepEqual(tick({}),[]);
  assert.deepEqual(tick({angVelY:.06}),['aft-port','fore-stbd']);
  for (let i=0;i<30;i++) tick({angVelY:.06});
  assert.equal(rig.mesh.count,0);
  assert.deepEqual(tick({}),['aft-stbd','fore-port']);
  assert.deepEqual(tick({},false),[]);
  assert.deepEqual(tick({strafe:1}),['aft-port','fore-port']);
  tick({},false);
  assert.deepEqual(tick({throttle:-1}),['brake-port','brake-stbd']);
  assert.equal(rig.forward,0);
  tick({},false);
  tick({});
  assert.deepEqual(tick({angVelZ:.1}),['down-aft-stbd','down-fore-stbd','up-aft-port','up-fore-port']);
  tick({},false);
  tick({berthSpeed:0},false);
  assert.deepEqual(tick({berthSpeed:-1},false),['brake-port','brake-stbd']);
  tick({berthSpeed:-.4},false);
  assert.ok(rig.forward>.9);
  tick({},false);
  assert.deepEqual(tick({lift:1}),['down-aft-port','down-aft-stbd','down-fore-port','down-fore-stbd']);
  tick({},false);
  assert.deepEqual(tick({lift:-1}),['up-aft-port','up-aft-stbd','up-fore-port','up-fore-stbd']);
}
console.log('exhaust contract: PASS');
