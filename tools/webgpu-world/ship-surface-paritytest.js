import assert from 'node:assert/strict';
import { report, runWorldParity } from './world-parity.js';
import { makeSynthEnv } from './synthetic-pmrem.js';

// Use the assembled ship's own geometry, finishes, paint and baked lighting.
// Pose the fixtures in ship coordinates. A deterministic PMREM cube drives
// the box-projected and exterior lookups independent of the live game clock.
async function buildShipView(kind, createProbe) {
  const T = NMS._THREE;
  const { ship, scene } = NMS._internals;
  const { shipAmbient, shipEngine } = await import('/src/halcyon/ship/surfaces.js');
  const { probeFrame, PROBE_ZONES } = await import('/src/halcyon/gfx/probe-parallax.js');
  const root = kind === 'cockpit' ? ship.int.cockpit.group : kind === 'cabin' ? ship.int.group : ship.ext.group;
  ship.group.updateWorldMatrix(true, true);
  const inverse = ship.group.matrixWorld.clone().invert();
  const layer = 29;
  const meshes = [];
  const env = createProbe(T);
  root.traverse((o) => {
    if (!o.isMesh || Array.isArray(o.material)) return;
    // Both hull LODs are attached at boot. Never superimpose the distant
    // proxy over the production mesh, even when the real ship is hidden.
    for (let ancestor = o; ancestor; ancestor = ancestor.parent) {
      if (ancestor === ship.ext.farHull) return;
      if (kind === 'cabin' && ancestor === ship.int.cockpit.group) return;
    }
    const m = o.material;
    const key = m.customProgramCacheKey?.() || '';
    // Surface revisions and probe suffixes change independently of the
    // material family. Require a real finish, even if a lamp also matches.
    const match = kind === 'coat' ? m === ship.mats.glassCoat :
      key.includes('halcyon-surface-') || key.includes('halcyon-lamp-');
    if (!match) return;
    const mesh = new T.Mesh(o.geometry, m);
    mesh.name = o.name;
    mesh.matrixAutoUpdate = false;
    mesh.matrix.multiplyMatrices(inverse, o.matrixWorld);
    mesh.layers.set(layer);
    mesh.renderOrder = o.renderOrder;
    scene.add(mesh);
    mesh.updateMatrixWorld(true);
    meshes.push(mesh);
  });
  if (kind !== 'coat' && !meshes.some(mesh => mesh.material.userData.cockpitWindowUniform)) {
    throw new Error('No HALCYON surface finishes in ' + kind);
  }
  const lamp = new T.DirectionalLight(0xffe6cc, 1.8);
  lamp.position.set(-6, 10, -8);
  lamp.layers.set(layer);
  scene.add(lamp, lamp.target);
  const hemi = new T.HemisphereLight(0xc8dfff, 0x645640, 0.65);
  hemi.layers.set(layer);
  scene.add(hemi);
  window.shipGate = () => {
    scene.background = null;
    scene.environment = null;
    if (scene.fog?.isFogExp2) scene.fog.density = 0;
    const { camera } = NMS._internals;
    camera.layers.set(layer);
    camera.up.set(0, 1, 0);
    if (kind === 'cockpit') {
      camera.position.fromArray(PROBE_ZONES.cockpit.center);
      camera.lookAt(0, 1.94, -10.65);
      camera.fov = 65;
    } else if (kind === 'cabin') {
      camera.position.fromArray(PROBE_ZONES.cabin.center);
      camera.lookAt(0.55, 1.25, 4.0);
      camera.fov = 70;
    } else {
      camera.position.set(-17, 11, -29);
      camera.lookAt(0, 1, -1);
      camera.fov = kind === 'coat' ? 32 : 52;
    }
    camera.near = 0.05;
    camera.far = 150;
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld(true);
    shipAmbient.uShipHemiUp.value.set(0, 1, 0);
    shipAmbient.uShipHemiSky.value.setRGB(0.18, 0.24, 0.38);
    shipAmbient.uShipHemiGround.value.setRGB(0.10, 0.085, 0.06);
    shipAmbient.uShipWinSky.value.setRGB(0.21, 0.30, 0.36);
    shipAmbient.uShipPlanetColor.value.setRGB(0.12, 0.16, 0.24);
    shipAmbient.uShipPlanetFill.value.setRGB(0.016, 0.022, 0.031);
    shipAmbient.uHullAir.value = 0;
    shipAmbient.uShipSunColor.value.setRGB(0.85, 0.75, 0.60);
    shipAmbient.uShipPlanetDirWorld.value.set(0, -0.6, -0.8);
    shipAmbient.uShipSunDirWorld.value.set(-0.4, 0.8, -0.447).normalize();
    shipAmbient.uShipUpWorld.value.set(0, 1, 0);
    shipAmbient.uShipFwdWorld.value.set(0, 0, -1);
    shipAmbient.uShipPlanetCos.value = 0.6;
    shipEngine.uShipEnginePower.value = 0.65;
    shipEngine.uShipTime.value = 2;
    probeFrame.uWorldToShip.value.identity();
    for (const mesh of meshes) {
      mesh.material.envMap = env;
      mesh.material.envMapIntensity = 1;
      mesh.material.envMapRotation.set(0, 0, 0);
      if (mesh.material.userData.interiorIndirectScale) mesh.material.userData.interiorIndirectScale.value = 1;
    }
    return meshes;
  };
}

for (const kind of ['exterior', 'cockpit', 'cabin', 'coat']) {
  if (process.argv[2] && process.argv[2] !== kind) continue;
  const result = await runWorldParity({
    name: 'ship-surface-' + kind,
    query: '&vgpages=0', // Same source geometry regardless of asynchronous page arrival.
    view: `(${buildShipView})(${JSON.stringify(kind)}, ${makeSynthEnv})`,
    select: '() => window.shipGate()',
    width: 480, height: 320, settle: 0,
  });
  report({ ...result, view: kind });
  assert.ok(result.meshes > 0 && result.stats[0].range > 0.02, 'ship surfaces must be visible');
}
