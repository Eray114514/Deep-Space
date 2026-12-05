// World-material parity self-test: ship unlit transparent FX materials (the
// drive exhaust in src/halcyon/ship/exhaust.js and barrierMaterial in fx.js,
// with their WGSL pipelines in src/webgpu/world/materials/) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/ship-fx-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

// Ship-local { eye, aim } poses (same convention as DETAIL_VIEWS in
// tools/ship-shots.js) framing the drive exhaust and the cargo-ramp containment
// barrier squarely in view.
const POSES = {
  engines: { eye: [13.5, 3.4, 27.5], aim: [6.56, 1.25, 20.0] },
  rear34: { eye: [-13.0, 6.2, 32.5], aim: [0.0, 1.25, 19.8] },
  ramp: { eye: [-2.6, 2.15, 22.0], aim: [0, 1.35, 15.47] },
};

const shipView = (pose, fxState) => `(() => {
  const pose = ${JSON.stringify(pose)};
  const fx = ${JSON.stringify(fxState)};
  NMS.shipViewDebug?.setMode?.('chase');
  NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
  const { ship } = NMS._internals;
  const original = ship.update.bind(ship);
  ship.update = (dt, nav, ...rest) => {
    original(dt, nav, ...rest);
    const q = nav.quat;
    const Q = q.constructor, V = ship.group.position.constructor;
    if (pose.eye) {
      const eye = new V(...pose.eye), aim = new V(...pose.aim);
      const localCamera = new NMS._THREE.Matrix4().lookAt(eye, aim, new V(0, 1, 0));
      const orient = new Q().setFromRotationMatrix(localCamera).invert();
      ship.group.quaternion.copy(q).multiply(orient);
      ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
    } else {
      const rad = Math.PI / 180;
      const rel = new Q().setFromAxisAngle(new V(1, 0, 0), pose[1] * rad)
        .multiply(new Q().setFromAxisAngle(new V(0, 1, 0), pose[0] * rad))
        .multiply(new Q().setFromAxisAngle(new V(0, 0, 1), pose[2] * rad));
      ship.group.quaternion.copy(q).multiply(rel);
      ship.group.position.set(pose[4], pose[5], -pose[3]).applyQuaternion(q);
    }
    ship.group.updateMatrixWorld(true);
    // Hold the exhaust at one instant: fixed clock and scroll, zero time step.
    const rig = ship.ext.exhaust;
    rig.air = fx.air;
    rig.clock = fx.time;
    rig.phaseCoarse = 0.37;
    rig.phaseFine = 0.61;
    rig.phaseStreak = 0.13;
    rig.igniteAge = fx.ignite;
    rig.update(0, { power: fx.power, boost: fx.boost, surge: 0, air: fx.air, parked: false,
      deflectX: fx.deflect[0], deflectY: fx.deflect[1] });
    if (ship.int?.barrier) {
      ship.int.barrier.visible = fx.open > 0.01;
      ship.int.barrier.material.uniforms.uTime.value = fx.time;
      ship.int.barrier.material.uniforms.uOpen.value = fx.open;
    }
  };
})()`;

// Ship FX meshes live on SHIP_FOREGROUND_LAYER / SHIP_INTERIOR_LAYER; enable
// their layers on the main camera so world-parity-page captures and replays them.
const select = (which) => `(scene) => {
  const which = ${JSON.stringify(which)};
  const { ship, camera } = NMS._internals;
  const meshes = [];
  if (which.includes('exhaust')) {
    for (const p of ship.ext.exhaust.meshes) {
      p.visible = true;
      camera.layers.mask |= p.layers.mask;
      meshes.push(p);
    }
  }
  if (which.includes('barrier') && ship.int?.barrier) {
    ship.int.barrier.visible = true;
    camera.layers.mask |= ship.int.barrier.layers.mask;
    meshes.push(ship.int.barrier);
  }
  return meshes;
}`;

const CASES = [
  {
    name: 'ship-exhaust-vacuum-boost',
    view: shipView(POSES.engines, { time: 2.4, power: 1.45, boost: 0.72, air: 0, ignite: 10, deflect: [0.28, -0.18], open: 0 }),
    settle: 3000,
    select: select(['exhaust']),
  },
  {
    name: 'ship-exhaust-air-ignite',
    view: shipView(POSES.engines, { time: 2.4, power: 1.6, boost: 1, air: 1, ignite: 0.12, deflect: [0, 0], open: 0 }),
    settle: 3000,
    select: select(['exhaust']),
  },
  {
    name: 'ship-exhaust-rear34',
    view: shipView(POSES.rear34, { time: 4.1, power: 0.55, boost: 0, air: 0.4, ignite: 10, deflect: [-0.15, 0.12], open: 0 }),
    settle: 3000,
    select: select(['exhaust']),
  },
  {
    name: 'ship-barrier-ramp',
    view: shipView(POSES.ramp, { time: 3.7, power: 0.1, boost: 0, air: 0, ignite: 10, deflect: [0, 0], open: 1.0 }),
    settle: 3000,
    select: select(['barrier']),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'ship-fx parity: PASS' : 'ship-fx parity: FAIL');
