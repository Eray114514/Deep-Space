import { report, runWorldParity } from './world-parity.js';
import assert from 'node:assert/strict';

// Sight liner, rubber switches and other unpatched vertex-coloured PAC-9 fittings.
const result = await runWorldParity({
  name: 'foreground-pac9-matte', layerCamera: 'weapon-view-camera',
  view: `(async () => {
    NMS.land(0, 0, 'meadow');
    NMS.setLocalSunAltitude(0, 38);
    while (NMS.surfaceWeaponState().equip !== 'ready') await new Promise(requestAnimationFrame);
  })()`,
  select: `() => {
    const meshes = [];
    NMS._internals.surfaceWeapons.models[0].group.traverse(o => {
      if (o.material?.name === 'pac9_matte') meshes.push(o);
    });
    return meshes;
  }`,
});
assert.ok(result.world.drawn > 0 && result.stats[0].range > 0.02);
assert.ok(report(result));
