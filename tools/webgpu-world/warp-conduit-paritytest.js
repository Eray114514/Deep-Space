// World-material parity self-test: WarpConduit default-quality materials
// (conduit-volume and conduit-stars, warp-conduit-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/warp-conduit-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const WARP_VIEW = 'NMS.warpToStar()';

// WarpConduit meshes live on SHIP_FOREGROUND_LAYER (layer 3), so the selector
// enables their layer on the main camera (which world-parity-page.js records
// and replays) and keeps the selected meshes visible on both backends.
const select = (names, override = null) => `(scene) => {
  const names = ${JSON.stringify(names)};
  const override = ${JSON.stringify(override)};
  const wc = NMS._internals.warpConduit;
  const meshes = [];
  if (wc) {
    wc.group.visible = true;
    const cam = NMS._internals.camera;
    if (override) {
      wc.group.position.copy(cam.position);
      wc.group.quaternion.copy(cam.quaternion);
      wc.group.updateMatrixWorld(true);
      wc.shared.uEnter.value = override.enter;
      wc.shared.uExit.value = override.exit;
      wc.shared.uBend.value.set(override.bend[0], override.bend[1]);
      wc.fogDrift.value = override.drift;
      wc.starMaterial.uniforms.uTravel.value = override.travel;
      wc.starMaterial.uniforms.uStreak.value = override.streak;
      wc.starMaterial.uniforms.uGain.value = override.gain;
    }
    for (const m of [wc.fog, wc.stars]) {
      if (m && names.includes(m.material?.name)) {
        m.visible = true;
        cam.layers.mask |= m.layers.mask;
        meshes.push(m);
      }
    }
  }
  return meshes;
}`;

const CASES = [
  // Mid-warp live conduit volume from NMS.warpToStar() (full formation + wisps + throat glow).
  { name: 'conduit-volume', view: WARP_VIEW, settle: 5500, select: select(['conduit-volume']) },
  // Entry-ramp live star streaks from NMS.warpToStar().
  { name: 'conduit-stars', view: WARP_VIEW, settle: 2500, select: select(['conduit-stars']) },
  // Mid-entry combined pass: exercises formation front, bend, wisp peel, star
  // absorption/flare, and alpha + premultiplied-additive blending together.
  {
    name: 'conduit-combined',
    view: WARP_VIEW,
    settle: 2500,
    select: select(['conduit-volume', 'conduit-stars'], {
      enter: 0.58, exit: 0.0, bend: [0.09, -0.06], drift: 0.63,
      travel: 1850, streak: 420, gain: 1.1,
    }),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'warp-conduit parity: PASS' : 'warp-conduit parity: FAIL');
