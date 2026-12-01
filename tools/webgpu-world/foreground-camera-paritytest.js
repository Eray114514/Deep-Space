// The patch lies inside the world camera's near plane and is visible only
// on the rig's layer. Exercise the registered camera on both backends.
import assert from 'node:assert/strict';
import { report, runWorldParity } from './world-parity.js';

const result = await runWorldParity({
  name: 'foreground-skydive-camera', layerCamera: 'skydive-rig-view-camera',
  width: 320, height: 180, settle: 0,
  view: `(async () => {
    const T = NMS._THREE;
    const { skydiveViewCamera, renderer } = NMS._internals;
    const m = new T.MeshStandardMaterial({ color: 0, emissive: 0xd78152, fog: false });
    if (renderer.isWebGPURenderer) {
      (await import('/src/webgpu/world/standard-wgsl.js')).portStandardMaterial(m);
    }
    const patch = new T.Mesh(new T.PlaneGeometry(0.018, 0.012), m);
    patch.layers.set(8);
    patch.name = 'parity-camera-patch';
    patch.position.set(0.002, 0.001, -0.024);
    // Disable CPU culling so the GPU must clip this plane at the rig's near.
    const clipped = new T.Mesh(patch.geometry, m);
    clipped.name = 'parity-camera-near-clip';
    clipped.layers.set(8);
    clipped.frustumCulled = false;
    clipped.position.z = -0.004;
    skydiveViewCamera.add(patch, clipped);
    skydiveViewCamera.updateWorldMatrix(true, true);
  })()`,
  select: "(scene) => ['parity-camera-patch', 'parity-camera-near-clip'].map((name) => scene.getObjectByName(name))",
});
assert.ok(result.stats[0].range > 0.5 && result.world.drawn === 2, 'near-field patch must draw');
report(result);
