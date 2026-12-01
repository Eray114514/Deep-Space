// Parity test for SkydiveRig (src/skydive-rig.js ->
// src/webgpu/world/materials/skydive-rig-wgsl.js) rendered through the
// registered SKYDIVE_RIG_LAYER foreground camera (`skydive-rig-view-camera`).
// Exercises every rigMaterial variant: SAIL (cloth + weave + backlit), GLOVE
// (morphTargetInfluences + sleeve bend + micro-weave + AO), DIAL (altimeter
// texture + glass Fresnel + night tritium), WEBBING (DoubleSide toggles with
// vertex colors, and instanced BoxGeometry straps using ShaderMaterial default
// color [1,1,1]), instanced suspension lines, and metallic rings / housing / needle.
import assert from 'node:assert/strict';
import { runWorldParity, report } from './world-parity.js';

const baseView = `(() => {
  NMS.setTimeFrozen(true);
  NMS.teleport(0, 0.13, { horizon: true, pitch: -0.27 });
})()`;

function makeSelect({
  phase, deployT, time, agl, brakeLeft, brakeRight, dive, airspeed, cloud,
  night, headPitch, headYaw, morphOverride = null,
}) {
  return `(scene, THREE) => {
    const { skydiveCtl, skydiveViewCamera, camera, universe } = NMS._internals;
    skydiveCtl.prepareRig();
    const rig = skydiveCtl.rig;
    const p = universe.system.planets[0];
    const camQ = camera.getWorldQuaternion(new THREE.Quaternion());
    // Orient rig deterministically relative to the live foreground camera so
    // both backends evaluate the exact same pose, morph weights, and instances.
    const headQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(${headPitch}, ${headYaw}, 0, 'YXZ'));
    const bodyWorldQ = camQ.clone().multiply(headQ.clone().invert());
    const invPlanet = p.frameOrientation.clone().invert();
    const bodyQuat = invPlanet.clone().multiply(bodyWorldQ);
    const camLocal = invPlanet.clone().multiply(camQ);
    const ctl = {
      planet: p,
      phase: ${JSON.stringify(phase)},
      deployT: ${deployT},
      time: ${time},
      agl: ${agl},
      brakeLeft: ${brakeLeft},
      brakeRight: ${brakeRight},
      dive: ${dive},
      airspeed: ${airspeed},
      cloud: ${cloud},
      collapse: 0,
      quat: camLocal,
      posLocal: new THREE.Vector3(0, p.R + ${agl}, 0),
    };
    const worldUp = new THREE.Vector3(0, 1, 0).applyQuaternion(bodyWorldQ).normalize();
    const sunDir = new THREE.Vector3(0.45, 0.72, -0.52).applyQuaternion(bodyWorldQ).normalize();
    const lightingFrame = {
      worldUp,
      sunDirectionWorld: sunDir,
      keyDirectionWorld: sunDir,
      keyColor: new THREE.Color(1.0, 0.92, 0.80),
      keyIntensity: ${night > 0.5 ? 0.55 : 2.3},
      skyZenith: new THREE.Color(0.20, 0.42, 0.84),
      skyHorizon: new THREE.Color(0.58, 0.74, 0.94),
      skyHorizonSun: new THREE.Color(0.90, 0.88, 0.95),
      groundBounce: new THREE.Color(0.16, 0.19, 0.13),
      night: ${night},
    };
    rig.root.position.set(0, 0, 0);
    rig.update(ctl, bodyQuat, 640 / 360, lightingFrame);
    ${morphOverride !== null ? `
    for (const n of ['jump-glove-left', 'jump-glove-right']) {
      const h = rig.root.getObjectByName(n);
      if (h?.morphTargetInfluences) h.morphTargetInfluences[0] = ${morphOverride};
    }` : ''}
    rig.root.updateMatrixWorld(true);
    skydiveViewCamera.updateMatrixWorld(true);
    const meshes = [];
    rig.root.traverseVisible((o) => { if (o.isMesh) meshes.push(o); });
    return meshes;
  }`;
}

const cases = [
  {
    name: 'skydive-rig-canopy',
    view: baseView,
    layerCamera: 'skydive-rig-view-camera',
    // Looking up into the inflated 9-cell sailcloth wing (SAIL), suspension
    // lines (InstancedMesh), and metal links.
    select: makeSelect({
      phase: 'canopy', deployT: 0.92, time: 3.4, agl: 2400,
      brakeLeft: 0.35, brakeRight: 0.15, dive: 0, airspeed: 14, cloud: 0.12,
      night: 0.0, headPitch: 1.05, headYaw: 0.0, morphOverride: 0.85,
    }),
  },
  {
    name: 'skydive-rig-harness',
    view: baseView,
    layerCamera: 'skydive-rig-view-camera',
    // Forward canopy view framing both morphed gloves (GLOVE), DoubleSide
    // steering toggles (WEBBING), instanced riser straps & lines, and rings.
    select: makeSelect({
      phase: 'canopy', deployT: 0.88, time: 3.4, agl: 2400,
      brakeLeft: 0.35, brakeRight: 0.15, dive: 0, airspeed: 14, cloud: 0.12,
      night: 0.0, headPitch: 0.36, headYaw: 0.08, morphOverride: 0.85,
    }),
  },
  {
    name: 'skydive-rig-altimeter-night',
    view: baseView,
    layerCamera: 'skydive-rig-view-camera',
    // Looking left/down at the left glove, bent sleeve, and wrist altimeter
    // (DIAL + glass Fresnel + night tritium glow + case + needle) in cloud.
    select: makeSelect({
      phase: 'canopy', deployT: 0.64, time: 1.85, agl: 4800,
      brakeLeft: 0.1, brakeRight: 0.4, dive: 0.2, airspeed: 32, cloud: 0.42,
      night: 0.85, headPitch: -0.34, headYaw: 0.38, morphOverride: 0.62,
    }),
  },
];

for (const cfg of cases) {
  const result = await runWorldParity({ ...cfg, width: 640, height: 360, settle: 1500 });
  report(result);
  assert.ok(result.stats[0].range > 0.1 && result.world.drawn >= 3,
    `${cfg.name}: skydive rig meshes must render non-zero signal`);
}
