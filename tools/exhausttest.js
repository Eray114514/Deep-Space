// Contract checks for the HALCYON VII drive exhaust that need no browser:
// the measured slit geometry, the state mapping and the single shader source
// that both backends run.   node tools/exhausttest.js
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createReactionJets } from '../src/halcyon/ship/reaction-jets.js';
import { CHEVRON, EXHAUST_SHAPE, PROXY_STATIONS, exhaustBounds, exhaustLook } from '../src/halcyon/ship/exhaust-shape.js';
import { EXHAUST_CORE, EXHAUST_LAYOUT, EXHAUST_SHAPE_FN, toGLSL } from '../src/halcyon/ship/exhaust-shader.js';

// ---- the chevron passes through the slit faces measured off the hull mesh
const chevron = (x) => Math.min(...CHEVRON.map(([z0, slope, x0]) => z0 + slope * (x - x0)));
for (const [x, z] of [[-1.32, -0.85], [-0.68, -0.31], [0.31, 0], [1.0, -0.23], [1.32, -0.33]]) {
  assert.ok(Math.abs(chevron(x) - z) < 0.02, `slit face at x=${x}: ${chevron(x).toFixed(3)} vs ${z}`);
}
const { rowPitch, rowRake, inboardDrop, outboardDrop, halfWidth, sheetSigma } = EXHAUST_SHAPE;
const edgeDrop = Math.max(inboardDrop * (halfWidth - 0.68), outboardDrop * (halfWidth - 0.31));
assert.ok(EXHAUST_SHAPE.nearZ < chevron(-halfWidth) - rowPitch * rowRake - EXHAUST_SHAPE.capInset,
  'the frustum starts upstream of the deepest, lowest slit face');
assert.ok(EXHAUST_SHAPE.nearHalfY >= rowPitch + edgeDrop + 3 * sheetSigma,
  'the lowest injector and the initial sheet thickness fit inside the proxy');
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
    assert.ok(now.coreLength > 0 && now.bodyLength > 0 && now.cellLength > 0 && now.ceiling > 0 && now.coolCeiling > 0);
    if (previous) {
      for (const key of ['length', 'coreLength', 'coreGain', 'bodyGain', 'light', 'slitGlow']) {
        assert.ok(now[key] >= previous[key], `${key} grows with thrust (air ${air}, thrust ${thrust})`);
      }
    }
    previous = now;
  }
}
for (const thrust of [0, 0.25, 0.6, 1]) {
  const vacuum = look(thrust, 0, 0), air = look(thrust, 0, 1);
  assert.ok(vacuum.spreadBody > air.spreadBody && vacuum.spreadSide > air.spreadSide, 'vacuum fans out wider');
  assert.ok(vacuum.length > air.length, 'vacuum reaches further');
  assert.equal(vacuum.shock, 0, 'no standing shocks without ambient pressure');
  assert.ok(air.turbulence > vacuum.turbulence, 'air roughens the flow');
}
assert.ok(look(1, 1, 1).shock > 0.9 && look(0.1, 0, 1).shock === 0, 'shocks need thrust as well as air');

// ---- the frustum always holds the plume it is asked to draw
for (const air of [0, 1]) {
  for (const thrust of [0, 0.3, 1]) {
    const now = look(thrust, thrust, air);
    const box = exhaustBounds(now, 2, -1.5, 0, {});
    const sigma = now.bodySigma + now.spreadBody * now.length;
    assert.ok(box.farY >= 3 * sigma + 1.5, 'three sigma of the envelope plus the bend fits in height');
    assert.ok(box.farX >= EXHAUST_SHAPE.halfWidth + now.spreadSide * now.length + 2, 'the fanned slit plus the bend fits in width');
    assert.ok(exhaustBounds(now, 0, 0, 0.6, {}).farY > exhaustBounds(now, 0, 0, 0, {}).farY || box.farY === EXHAUST_SHAPE.nearHalfY);
    assert.ok(box.endY > 1.5 && box.endY <= box.farY, 'the tapered end still holds the bent core');
  }
}

// ---- one shader source, two dialects
const wgsl = EXHAUST_SHAPE_FN + EXHAUST_CORE;
const glsl = toGLSL(wgsl);
assert.ok(!/\b(let|var|fn)\b|\bvec[234]f\b|\bf32\b|\bi32\b|\bU\./.test(glsl), 'no WGSL left in the GLSL translation');
const balance = (text, open, close) => text.split(open).length - text.split(close).length;
for (const text of [wgsl, glsl]) {
  assert.equal(balance(text, '{', '}'), 0, 'braces balance');
  assert.equal(balance(text, '(', ')'), 0, 'parentheses balance');
}
for (const [name, type] of EXHAUST_LAYOUT) {
  assert.equal(type, 'vec4f', `${name} is a vec4f, so both backends pack it identically`);
  assert.ok(wgsl.includes(`U.${name}`), `${name} is read by the shader`);
}
// every `let` in the shared source is typed: the translator relies on it
assert.ok(!/\b(?:let|var)\s+\w+\s*=/.test(wgsl), 'every binding in the shared source carries its type');
assert.ok(/for \(int i = 0; i < STEPS; i\+\+\)/.test(glsl), 'the march loop translated');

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
