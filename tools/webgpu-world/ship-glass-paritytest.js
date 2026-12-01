// World-material parity self-test: HALCYON VII canopy & cabin inner glass
// (makeCanopyGlass in src/halcyon/ship/cockpit/glass.js, ported in
// src/webgpu/world/materials/ship-glass-wgsl.js) through the capture-replay
// framework (world-parity.js).
//   node tools/webgpu-world/ship-glass-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

// Ship poses:
// - canopy: exterior front-3/4 pose from tools/ship-shots.js ([yaw, pitch, roll, dist, right, up]),
//   showing both the main canopy (cockpit = true, uCockpitProbe) and side cabin windows
//   (cockpit = false, uCabinProbe) on `exterior_6`.
// - glazing: close-up ship-local { eye, aim } framing `canopy-glazing` (the sensor turret
//   optical lens mounted under the nose at [0, 0.14, -14], which shares glassMaterial with a
//   distinct matrixWorld).
const POSES = {
  canopy: [-150, 12, 0, 23, 2.5, -1.2],
  glazing: { eye: [0.0, 0.12, -15.35], aim: [0.0, 0.12, -14.55] },
};

const FIXED_TELEMETRY = {
  speed: 240,
  alt: 18500,
  heading: 127,
  pitch: 0.08,
  roll: -0.14,
  power: 0.65,
  hull: 1,
  shield: 0.88,
  fuel: 0.71,
  gun: 1,
  time: 0,
  atmosphere: 0.4,
  mode: 'flight',
};

const glassView = ({ mode, pose = null, aimSun = false, cabinLight = 1.0, roomGain = 0.5, sparkle = 1.0 }) => `(() => {
  const cfg = ${JSON.stringify({ mode, pose, aimSun, cabinLight, roomGain, sparkle })};
  const telemetry = ${JSON.stringify(FIXED_TELEMETRY)};
  const { ship, nav, universe } = NMS._internals;
  const THREE = NMS._THREE;

  NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
  NMS.shipViewDebug?.setViewMode?.(cfg.mode);

  const glassMat = ship.mats?.glass;
  const screenTex = glassMat?.uniforms?.uScreen?.value;
  if (screenTex?.userData?.redraw) {
    screenTex.userData.redraw(telemetry);
    screenTex.userData.redraw = () => {};
  }

  let sunQuat = null;
  if (cfg.aimSun) {
    const sunDir = universe.system.planets[0].sunDirWorld.clone().normalize();
    const up = Math.abs(sunDir.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const m = new THREE.Matrix4().lookAt(new THREE.Vector3(), sunDir, up);
    // Pitch ship nose slightly below the sun so the sun sits inside the upper windshield
    // and drives the forward-scattered scratch & dust halo (lobe * uSparkle > 0.002).
    sunQuat = new THREE.Quaternion().setFromRotationMatrix(m)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -0.12));
    nav.quat.copy(sunQuat);
    nav.vel.set(0, 0, 0);
  }

  const original = ship.update.bind(ship);
  ship.update = (dt, n, ...rest) => {
    if (sunQuat) {
      n.quat.copy(sunQuat);
      n.vel.set(0, 0, 0);
    }
    original(dt, n, ...rest);
    if (cfg.pose) {
      const q = n.quat;
      const Q = q.constructor, V = ship.group.position.constructor;
      if (cfg.pose.eye) {
        const eye = new V(...cfg.pose.eye), aim = new V(...cfg.pose.aim);
        const localCamera = new THREE.Matrix4().lookAt(eye, aim, new V(0, 1, 0));
        const orient = new Q().setFromRotationMatrix(localCamera).invert();
        ship.group.quaternion.copy(q).multiply(orient);
        ship.group.position.copy(eye).negate().applyQuaternion(ship.group.quaternion);
      } else {
        const rad = Math.PI / 180;
        const rel = new Q().setFromAxisAngle(new V(1, 0, 0), cfg.pose[1] * rad)
          .multiply(new Q().setFromAxisAngle(new V(0, 1, 0), cfg.pose[0] * rad))
          .multiply(new Q().setFromAxisAngle(new V(0, 0, 1), cfg.pose[2] * rad));
        ship.group.quaternion.copy(q).multiply(rel);
        ship.group.position.set(cfg.pose[4], cfg.pose[5], -cfg.pose[3]).applyQuaternion(q);
      }
      ship.group.updateMatrixWorld(true);
    }
    if (glassMat) {
      glassMat.uniforms.uCabinLight.value = cfg.cabinLight;
      glassMat.uniforms.uRoomGain.value = cfg.roomGain;
      glassMat.uniforms.uSparkle.value = cfg.sparkle;
    }
  };
})()`;

// Two meshes share glassMaterial (`exterior_6` and `canopy-glazing`) with
// different matrixWorld, so each parity case selects one mesh by name and
// enables its foreground layer on the main camera.
const selectGlassMesh = (meshName) => `(scene) => {
  const targetName = ${JSON.stringify(meshName)};
  const { ship, camera } = NMS._internals;
  const glassMat = ship.mats?.glass;
  const meshes = [];
  if (glassMat) {
    ship.group.traverse((o) => {
      if (o.isMesh && o.material === glassMat && o.name === targetName) {
        o.visible = true;
        camera.layers.mask |= o.layers.mask;
        meshes.push(o);
      }
    });
  }
  return meshes;
}`;

const CASES = [
  // Seated cockpit view looking forward into daytime sun: exercises uCockpitProbe
  // box projection, live uScreen attitude-display inner+ghost reflection, and the
  // forward-scattered sun halo (scratches + dust via lobe * uSparkle > 0.002).
  {
    name: 'ship-glass-cockpit-sun',
    view: glassView({ mode: 'cockpit', aimSun: true }),
    settle: 3500,
    select: selectGlassMesh('exterior_6'),
  },
  // Exterior canopy view (tools/ship-shots.js `canopy` pose) on `exterior_6`:
  // exercises both cockpit canopy and cabin windows (uCabinProbe).
  {
    name: 'ship-glass-canopy-ext',
    view: glassView({ mode: 'chase', pose: POSES.canopy }),
    settle: 3500,
    select: selectGlassMesh('exterior_6'),
  },
  // Second mesh sharing glassMaterial (`canopy-glazing`, sensor turret lens under
  // the nose) with its own matrixWorld and cabin-probe branch.
  {
    name: 'ship-glass-glazing',
    view: glassView({ mode: 'chase', pose: POSES.glazing }),
    settle: 3500,
    select: selectGlassMesh('canopy-glazing'),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'ship-glass parity: PASS' : 'ship-glass parity: FAIL');
