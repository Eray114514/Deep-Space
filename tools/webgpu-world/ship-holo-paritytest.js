// World-material parity self-test: diegetic cockpit hologram material
// (holoMat / buildInstruments in src/halcyon/ship/cockpit/holo.js, ported in
// src/webgpu/world/materials/ship-holo-wgsl.js) through the capture-replay
// framework (world-parity.js).
//   node tools/webgpu-world/ship-holo-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

// holo.js is not currently mounted by model.js (halcyon.glb exposes
// mfd-attitude, pedestal, mfd-nav without an mfd-centre bay). The view script
// mounts buildInstruments() onto ship.int.cockpit.group with both an
// mfd-centre bay and a pedestal bay positioned directly above the flight-deck
// glareshield in front of the seated pilot camera so both holoMat instances
// (cyan tactical plot 0x7fe4ff + amber navigation solid 0xffc27a, distinct
// uColor / uScanH / uPower) fill the view through the single 'ship-holo' port.
const holoView = ({ mode, time, speed, throttle, closePose = null }) => `(async () => {
  const cfg = ${JSON.stringify({ mode, time, speed, throttle, closePose })};
  const { buildInstruments } = await import('/src/halcyon/ship/cockpit/holo.js');
  const { ship } = NMS._internals;
  const THREE = NMS._THREE;

  NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
  if (cfg.mode === 'cockpit') {
    NMS.shipViewDebug?.setViewMode?.('cockpit');
  } else {
    NMS.shipViewDebug?.setViewMode?.('chase');
  }

  const eyeY = ship.def.dims.eyeY;
  const eyeZ = ship.def.dims.eyeZ;
  const tilt = new THREE.Matrix4().makeRotationX(0.22);
  const bayAt = (x, y, z, role) => ({
    role,
    m: new THREE.Matrix4().makeTranslation(x, y, z).multiply(tilt),
    w: 0.28,
    h: 0.22,
    kind: 0,
  });
  const bays = [
    bayAt(-0.16, eyeY - 0.14, eyeZ - 0.72, 'mfd-centre'),
    bayAt(0.16, eyeY - 0.14, eyeZ - 0.72, 'pedestal'),
  ];
  const inst = buildInstruments(bays);
  const layer = ship.int.cockpit.group.layers.mask;
  inst.group.traverse((o) => { o.layers.mask = layer; });
  ship.int.cockpit.group.add(inst.group);
  inst.update(cfg.time, cfg.speed, cfg.throttle);
  window.__holoInstruments = inst;

  const original = ship.update.bind(ship);
  ship.update = (dt, nav, ...rest) => {
    original(dt, nav, ...rest);
    if (cfg.closePose) {
      const q = nav.quat;
      const Q = q.constructor, V = ship.group.position.constructor;
      const eye = new V(...cfg.closePose.eye), aim = new V(...cfg.closePose.aim);
      const localCamera = new THREE.Matrix4().lookAt(eye, aim, new V(0, 1, 0));
      const orient = new Q().setFromRotationMatrix(localCamera).invert();
      ship.group.quaternion.copy(q).multiply(orient);
      ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
    }
    inst.update(cfg.time, cfg.speed, cfg.throttle);
    ship.group.updateMatrixWorld(true);
  };
})()`;

const selectHolo = `(scene) => {
  const { camera } = NMS._internals;
  const inst = window.__holoInstruments;
  const meshes = [];
  if (inst) {
    inst.group.traverse((o) => {
      if (o.isMesh) {
        o.visible = true;
        camera.layers.mask |= o.layers.mask;
        meshes.push(o);
      }
    });
  }
  return meshes;
}`;

const CASES = [
  // Seated cockpit view looking straight across the glareshield at both holo bays.
  {
    name: 'ship-holo-cockpit',
    view: holoView({ mode: 'cockpit', time: 4.2, speed: 320, throttle: 0.85 }),
    settle: 3000,
    select: selectHolo,
  },
  // Close-up framing both cyan plot + amber solid at high pixel coverage.
  {
    name: 'ship-holo-closeup',
    view: holoView({
      mode: 'chase',
      time: 6.7,
      speed: 180,
      throttle: 0.45,
      closePose: { eye: [0.0, 2.56, -7.65], aim: [0.0, 2.46, -8.14] },
    }),
    settle: 3000,
    select: selectHolo,
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'ship-holo parity: PASS' : 'ship-holo parity: FAIL');
