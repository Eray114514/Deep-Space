// Parity test for the UnderwaterSystem ShaderMaterials (src/underwater.js ->
// src/webgpu/world/materials/underwater-wgsl.js): the god-ray shafts
// (shaftMat), the marine snow / micro-bubble point sprites (snowMat) and the
// surface spray point sprites (sprayMat).
//   node tools/webgpu-world/underwater-paritytest.js [name-substring]
import assert from 'node:assert/strict';
import { runWorldParity, report } from './world-parity.js';
import { oceanView } from './ocean-views.js';

const diveView = `(() => {
  const { universe } = NMS._internals;
  NMS.setTimeFrozen(true);
  for (let i = 0; i < universe.system.planets.length; i++) {
    if (NMS.dive(i)) break;
  }
})()`;

const makeSelect = ({ time, strength, color, tilt }) => `(scene, THREE) => {
  const { underwaterEffects, camera } = NMS._internals;
  const { shaftGroup, shaftMesh, shaftMat } = underwaterEffects;
  shaftGroup.visible = true;
  shaftMesh.visible = true;
  const up = new THREE.Vector3(0, 1, 0);
  const axis = new THREE.Vector3(${tilt[0]}, ${tilt[1]}, ${tilt[2]}).normalize();
  const camQ = camera.getWorldQuaternion(new THREE.Quaternion());
  shaftGroup.position.set(0, 0, 0);
  shaftGroup.quaternion.copy(camQ).multiply(new THREE.Quaternion().setFromUnitVectors(up, axis));
  shaftGroup.updateMatrixWorld(true);
  shaftMat.uniforms.uTime.value = ${time};
  shaftMat.uniforms.uStrength.value = ${strength};
  shaftMat.uniforms.uColor.value.setRGB(${color[0]}, ${color[1]}, ${color[2]});
  return [shaftMesh];
}`;

// Marine snow: the seeded point cloud is static; every animated input is a
// uniform, fixed here. The wrap basis follows the camera so the cube fills
// the view (the game uses the planet up, which only rotates the cloud).
const makeSnowSelect = ({ time, scroll, opacity, color, biolum, pixelRatio }) => `(scene, THREE) => {
  const { underwaterEffects, camera } = NMS._internals;
  const { snowPoints, snowMat } = underwaterEffects;
  snowPoints.visible = true;
  snowPoints.updateMatrixWorld(true);
  const m = camera.matrixWorld;
  const u = snowMat.uniforms;
  u.uRight.value.setFromMatrixColumn(m, 0).normalize();
  u.uUp.value.setFromMatrixColumn(m, 1).normalize();
  u.uForward.value.setFromMatrixColumn(m, 2).normalize();
  u.uTime.value = ${time};
  u.uScroll.value.set(${scroll.join(', ')});
  u.uOpacity.value = ${opacity};
  u.uColor.value.setRGB(${color.join(', ')});
  u.uBiolumColor.value.setRGB(0.04, 0.94, 0.80);
  u.uBiolumGlow.value = ${biolum};
  u.uPixelRatio.value = ${pixelRatio};
  return [snowPoints];
}`;

// Spray: the CPU simulation owns position/aLife/aSize. Write a fixed burst in
// front of the camera instead (an LCG, not Math.random), including dead slots
// (aLife 0, point size 0) and droplets close enough to hit the 42 px clamp.
const makeSpraySelect = ({ seed, color, pixelRatio }) => `(scene, THREE) => {
  const { underwaterEffects, camera } = NMS._internals;
  const { sprayPoints, sprayMat } = underwaterEffects;
  sprayPoints.visible = true;
  sprayPoints.updateMatrixWorld(true);
  const g = sprayPoints.geometry;
  const pos = g.attributes.position, life = g.attributes.aLife, size = g.attributes.aSize;
  let s = ${seed} >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const m = camera.matrixWorld;
  const eye = new THREE.Vector3().setFromMatrixPosition(m);
  const right = new THREE.Vector3().setFromMatrixColumn(m, 0).normalize();
  const up = new THREE.Vector3().setFromMatrixColumn(m, 1).normalize();
  const ahead = new THREE.Vector3().setFromMatrixColumn(m, 2).normalize().negate();
  const toLocal = sprayPoints.matrixWorld.clone().invert();
  const p = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    const d = i % 23 === 0 ? 0.7 + rnd() * 0.5 : 1.5 + rnd() * 16;
    p.copy(eye).addScaledVector(ahead, d)
      .addScaledVector(right, (rnd() - 0.5) * d * 1.1)
      .addScaledVector(up, (rnd() - 0.45) * d * 0.6)
      .applyMatrix4(toLocal);
    pos.setXYZ(i, p.x, p.y, p.z);
    life.setX(i, i % 9 === 4 ? 0 : Math.sin((0.04 + rnd() * 0.92) * Math.PI));
    size.setX(i, (2.2 + rnd() * 3.8) * (0.65 + rnd() * 0.65));
  }
  pos.needsUpdate = true;
  life.needsUpdate = true;
  size.needsUpdate = true;
  sprayMat.uniforms.uColor.value.setRGB(${color.join(', ')});
  sprayMat.uniforms.uPixelRatio.value = ${pixelRatio};
  return [sprayPoints];
}`;

const cases = [
  {
    name: 'underwater-shafts-day',
    view: diveView,
    select: makeSelect({ time: 4.25, strength: 0.92, color: [0.32, 0.82, 0.92], tilt: [0.22, 0.95, -0.20] }),
    signal: (s) => s[2].range > 0.002 && s[3].range > 0.05,
  },
  {
    name: 'underwater-shafts-deep',
    view: diveView,
    select: makeSelect({ time: 17.6, strength: 0.55, color: [0.18, 0.54, 0.78], tilt: [-0.30, 0.91, 0.28] }),
    signal: (s) => s[2].range > 0.002 && s[3].range > 0.05,
  },
  {
    name: 'underwater-snow-day',
    view: diveView,
    select: makeSnowSelect({ time: 6.3, scroll: [3.1, 7.4, 11.9], opacity: 0.85, color: [0.45, 0.86, 0.98], biolum: 0, pixelRatio: 1 }),
    signal: (s) => s[2].range > 0.05 && s[3].range > 0.1,
  },
  {
    name: 'underwater-snow-biolum',
    view: diveView,
    select: makeSnowSelect({ time: 23.7, scroll: [17.2, 2.6, 30.4], opacity: 0.92, color: [0.12, 0.30, 0.42], biolum: 0.9, pixelRatio: 2 }),
    signal: (s) => s[1].range > 0.05 && s[3].range > 0.1,
  },
  {
    name: 'underwater-spray-surface',
    view: oceanView('sea'),
    select: makeSpraySelect({ seed: 20260, color: [0.84, 0.91, 0.96], pixelRatio: 1 }),
    signal: (s) => s[0].range > 0.3 && s[3].range > 0.3,
  },
];

const only = process.argv[2];
for (const cfg of cases.filter((c) => !only || c.name.includes(only))) {
  const result = await runWorldParity({ name: cfg.name, view: cfg.view, select: cfg.select, width: 640, height: 360, settle: 2000 });
  report(result);
  assert.ok(cfg.signal(result.stats), `${cfg.name}: must render non-zero signal`);
}
