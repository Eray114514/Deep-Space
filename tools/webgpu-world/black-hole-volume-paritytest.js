// World-material parity self-test: makeBlackHoleVolumeMaterial
// (src/black-hole-webgl.js, ported in black-hole-volume-wgsl.js) through the
// capture-replay framework (world-parity.js).
//
// Note: in the live world scene, BlackHole only registers in
// scene.userData.blackHoles (drawn by BlackHolePass); makeBlackHoleVolumeMaterial
// is instantiated by SystemView (src/sysview.js) in its own scene. Here we
// enter the Sagittarius A* black-hole system (universe.specialDestinations[0])
// and mount a volume mesh using that BlackHole's real physical parameters
// (rs, accretionRadius, spin, discTemperatureK, basis) so both backends test
// the exact ShaderMaterial / WGSL port at astrophysical scale.
//   node tools/webgpu-world/black-hole-volume-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const bhView = ({ elev, distMul, time }) => `(async () => {
  const { universe, nav, scene } = NMS._internals;
  const T = NMS._THREE;
  const { makeBlackHoleVolumeMaterial } = await import('/src/black-hole-webgl.js');
  const dest = universe.specialDestinations[0];
  universe.setSystem(dest, false, { fadeInPlanets: false });
  const bh = [...(scene.userData.blackHoles || [])][0];
  if (!bh) throw new Error('No BlackHole instance in black-hole system');
  const mat = makeBlackHoleVolumeMaterial({
    rs: bh.rs,
    outerRadius: bh.accretionRadius,
    spin: bh.spin,
    temperatureK: bh.discTemperatureK / 1.28,
    intensity: 0.96,
    discRight: bh.basis.right,
    discNormal: bh.basis.normal,
    discForward: bh.basis.forward,
  });
  mat.name = 'black-hole-volume';
  mat.uniforms.uTime.value = ${time};
  const mesh = new T.Mesh(new T.SphereGeometry(bh.accretionRadius * 1.24, 64, 48), mat);
  mesh.name = 'black-hole-volume-mesh';
  mesh.frustumCulled = false;
  bh.group.add(mesh);
  const dir = bh.basis.forward.clone().multiplyScalar(Math.cos(${elev}))
    .addScaledVector(bh.basis.normal, Math.sin(${elev})).normalize();
  nav.pos.copy(bh.posUniv).addScaledVector(dir, bh.accretionRadius * ${distMul});
  nav.vel.set(0, 0, 0);
  nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(nav.pos, bh.posUniv, bh.basis.normal));
})()`;

const select = `(scene, T) => {
  const meshes = [];
  scene.traverse((o) => {
    if (o.isMesh && o.name === 'black-hole-volume-mesh') {
      o.updateWorldMatrix(true, false);
      const pos = new T.Vector3();
      o.getWorldPosition(pos);
      o.material.uniforms.uCenterWorld.value.copy(pos);
      meshes.push(o);
    }
  });
  return meshes;
}`;

const CASES = [
  { name: 'black-hole-volume-oblique', view: bhView({ elev: 0.26, distMul: 2.3, time: 12.5 }), settle: 3000, select },
  { name: 'black-hole-volume-edgeon', view: bhView({ elev: 0.06, distMul: 2.0, time: 28.0 }), settle: 3000, select },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'black-hole-volume parity: PASS' : 'black-hole-volume parity: FAIL');
