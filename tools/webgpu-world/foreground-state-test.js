import assert from 'node:assert/strict';
import { Group, PerspectiveCamera, Scene } from 'three';
import { WorldForegroundPass } from '../../src/webgpu/world/foreground.js';

const scene = new Scene(), worldOnly = new Group();
worldOnly.userData.worldLayerOnly = true;
scene.add(worldOnly);
const camera = new PerspectiveCamera(), weapon = new PerspectiveCamera(), rig = new PerspectiveCamera();
camera.layers.enable(2);
const initialMask = camera.layers.mask;
const trace = [];
let target = null;
const renderer = {
  autoClear: true,
  getRenderTarget: () => target,
  getActiveCubeFace: () => 0,
  getActiveMipmapLevel: () => 0,
  setRenderTarget: (t) => { target = t; },
  clearDepth: () => trace.push('clear'),
  _updateCamera() {},
  render: (_, view) => {
    assert.equal(worldOnly.visible, false);
    trace.push([view, Math.log2(view.layers.mask)]);
  },
};
const world = { beginLayer: (_, view) => trace.push(view.layers.mask), draw() {} };
const pass = new WorldForegroundPass(3);
pass.setLayers([3, 6, 7, 8]);
pass.setLayerCamera(7, weapon);
pass.setLayerCamera(8, rig);
const hdr = {};
const draw = () => pass.draw(renderer, scene, camera, world, hdr, hdr);
draw();
assert.deepEqual(trace, []);
pass.enabled = true;
draw();
assert.deepEqual(trace, ['clear', 8, [camera, 3], 64, [camera, 6], 'clear', 128, [weapon, 7], 'clear', 256, [rig, 8]]);
trace.length = 0;
pass.setLayerCamera(7, null);
pass.setLayers(7);
pass.clearDepth = false;
draw();
assert.deepEqual(trace, [128, [camera, 7]]);
trace.length = 0;
const beginLayer = world.beginLayer;
world.beginLayer = () => false;
pass.setLayers([3, 8]);
draw();
assert.deepEqual(trace, ['clear'], 'an empty layer only resets its independent depth');
assert.equal(rig.layers.mask, 1);
assert.equal(camera.layers.mask, initialMask);
world.beginLayer = beginLayer;
pass.setLayers(8);
renderer.render = () => { throw Error('interrupted draw'); };
assert.throws(draw, /interrupted draw/);
assert.equal(target, null);
assert.equal(renderer.autoClear, true);
assert.equal(worldOnly.visible, true);
assert.equal(camera.layers.mask, initialMask);
assert.equal(weapon.layers.mask, 1);
assert.equal(rig.layers.mask, 1);
console.log('Foreground layers, projection depth clears and interrupted draw restoration passed');
