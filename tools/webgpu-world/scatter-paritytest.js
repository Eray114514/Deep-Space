// World-material parity self-test: near-ground scatter (src/scatter.js: shrub
// and grass LOD InstancedMeshes, MeshLambertMaterial + applyWindSway; shrub
// customDepthMaterial shadow casting), ported in
// src/webgpu/world/materials/scatter-wgsl.js, through the capture-replay
// framework (world-parity.js).
//   node tools/webgpu-world/scatter-paritytest.js [case-substring] [--raw]
//
// Determinism: both backends lock adaptive quality at stage 0 (same grass
// density), land at the same meadow spot and wait for the scatter ring to
// finish, so instanceMatrix / instanceColor are identical (placement is a
// pure function of the planet seed and the camera's cell). Wind time, gusts,
// footstep pressure and one landing-scar disturbance record are fixed in the
// selector; capture() records them and replay() applies them.
//
// flora.trees.atlas uses anisotropy 4 at runtime. As in farflora-paritytest.js,
// both backends swap the shrub map for an anisotropy-1 copy by default, since
// D3D11 (ANGLE) and D3D12 (Dawn) pick different anisotropic taps on grazing
// cards and flip binary alpha-test pixels. --raw keeps the original atlas.
import { runWorldParity, report } from './world-parity.js';

const raw = process.argv.includes('--raw') || Boolean(process.env.SCATTER_RAW);

const meadowView = ({ sunDeg, faceSun = false }) => `(async () => {
  NMS.setAdaptiveQualityLocked(true);
  NMS.resetAdaptiveQuality();
  // land() picks the spot from the sun direction: fix the clock first.
  NMS.setTime(10);
  NMS.land(0, 0, 'meadow');
  NMS.setSunAltitude(0, ${sunDeg}, { faceSun: ${faceSun} });
  const THREE = NMS._THREE;
  const planet = NMS._internals.universe.system.planets[0];
  const shrub = planet.group.getObjectByName('scatter:shrub');
  if (${!raw} && shrub && !shrub.material.map.userData.parityIso) {
    const old = shrub.material.map;
    const fresh = new THREE.DataTexture(new Uint8Array(old.image.data), old.image.width, old.image.height, THREE.RGBAFormat);
    fresh.colorSpace = old.colorSpace;
    fresh.wrapS = old.wrapS; fresh.wrapT = old.wrapT;
    fresh.magFilter = old.magFilter; fresh.minFilter = old.minFilter;
    fresh.generateMipmaps = true; fresh.anisotropy = 1; fresh.needsUpdate = true;
    fresh.userData.parityIso = true;
    shrub.material.map = fresh;
    shrub.customDepthMaterial.map = fresh;
  }
  // The quality profile follows the adapter name, which differs per backend
  // (WebGL: ultra, WebGPU: balanced), and sets the ring radius and grass
  // density. Reach the game's Scatter through its update(), pin both to the
  // balanced values, rebuild the ring synchronously and freeze it.
  const { Scatter } = await import('/src/scatter.js');
  const update = Scatter.prototype.update;
  let scatter = null, args = null;
  Scatter.prototype.update = function (...a) {
    if (!scatter && a[0]) { scatter = this; args = [a[0], a[1].clone(), a[2]]; }
    return update.apply(this, a);
  };
  for (let i = 0; i < 400 && !scatter; i++) await new Promise((r) => setTimeout(r, 25));
  Scatter.prototype.update = update;
  if (!scatter) throw new Error('scatter-paritytest: the game never updated its Scatter');
  scatter.update = () => {};
  scatter.range = 5;
  scatter.grassDensity = 0.82;
  scatter.cellCache.clear();
  scatter.job = null;
  scatter.wantJob = null;
  scatter.lastKey = '';
  update.call(scatter, args[0], args[1], args[2], Infinity);
  if (scatter.job || scatter.wantJob) update.call(scatter, args[0], args[1], args[2], Infinity);
  window.__scatterParity = scatter.debugStats();
})()`;

// kinds: scatter mesh names; aim: 'shrub' looks at the nearest shrub from
// \`dist\` metres, otherwise the camera stays at the walker's eye and turns.
const selectScatter = ({ kinds, aim = null, dist = 6, height = 1.7, pitch = -0.3, toSun = false, side = false, ground = false,
  disturbance = false, pressure = false }) => `(scene, THREE) => {
  const { camera, universe, renderer } = NMS._internals;
  const planet = universe.system.planets[0];
  planet.group.updateMatrixWorld(true);
  const mPlanet = planet.group.matrixWorld;
  const rotPlanet = new THREE.Matrix4().extractRotation(mPlanet);
  const invPlanet = mPlanet.clone().invert();
  const meshes = ${JSON.stringify(kinds)}.map((k) => planet.group.getObjectByName('scatter:' + k));
  if (meshes.some((m) => !m || m.count === 0)) throw new Error('scatter-paritytest: empty scatter mesh ' + ${JSON.stringify(kinds)});
  const origin = meshes[0].position;
  const eyeL = camera.getWorldPosition(new THREE.Vector3()).applyMatrix4(invPlanet);
  const upAt = (p) => p.clone().normalize();
  const frame = (u) => {
    const e = Math.abs(u.y) < 0.93 ? new THREE.Vector3(-u.z, 0, u.x).normalize() : new THREE.Vector3(1, 0, 0).projectOnPlane(u).normalize();
    return [e, new THREE.Vector3().crossVectors(u, e)];
  };
  // Horizontal heading: toward (or away from) the sun at the eye.
  const sunL = planet.sunDirLocal.clone().normalize();
  let camL, lookL, upL = upAt(eyeL);
  const horiz = (u, v) => v.clone().addScaledVector(u, -v.dot(u)).normalize();
  if (${JSON.stringify(aim)} === 'shrub') {
    const shrub = planet.group.getObjectByName('scatter:shrub');
    const m = shrub.instanceMatrix.array;
    let best = null, bestD = Infinity;
    for (let i = 0; i < shrub.count; i++) {
      const p = new THREE.Vector3(m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14]).add(shrub.position);
      const d = p.distanceTo(eyeL);
      if (d > 2.5 && d < bestD) { bestD = d; best = p; }
    }
    if (!best) throw new Error('scatter-paritytest: no shrub in the ring');
    upL = upAt(best);
    const sunH = horiz(upL, sunL);
    // Look at the shrub with the sun behind the camera (ahead with toSun,
    // from the side with side, so its shadow falls across the view).
    const back = ${toSun} ? sunH.clone().negate() : ${side} ? sunH.clone().applyAxisAngle(upL, Math.PI / 2) : sunH.clone();
    camL = best.clone().addScaledVector(back, ${dist}).addScaledVector(upL, ${height});
    lookL = best.clone().addScaledVector(upL, 0.6);
    window.__scatterShrub = best.toArray();
  } else {
    const sunH = horiz(upL, sunL);
    const heading = ${toSun} ? sunH : sunH.clone().negate().applyAxisAngle(upL, 0.6);
    camL = eyeL.clone();
    lookL = eyeL.clone().addScaledVector(heading, Math.cos(${pitch}) * 10).addScaledVector(upL, Math.sin(${pitch}) * 10);
  }
  const camW = camL.clone().applyMatrix4(mPlanet);
  camera.position.copy(camW);
  camera.up.copy(upL.clone().applyMatrix4(rotPlanet).normalize());
  camera.lookAt(lookL.clone().applyMatrix4(mPlanet));
  camera.updateMatrixWorld(true);

  // WebGL keeps the patch uniforms in the compiled program's uniform set;
  // expose them where capture() reads (the WebGPU port's onCompile does the same).
  for (const m of meshes) {
    m.visible = true;
    m.receiveShadow = true;
    m.updateMatrixWorld(true);
    if (!renderer.isWebGPURenderer) {
      const uniforms = renderer.properties.get(m.material).uniforms;
      if (!uniforms?.uScatterCam) throw new Error('scatter-paritytest: ' + m.name + ' has not been compiled on WebGL');
      m.material.userData.shader = { uniforms };
    }
  }
  const u = meshes[0].material.userData.shader?.uniforms;
  if (u) {
    // Deterministic wind and interaction state (shared uniform objects).
    u.uTime.value = 37.25;
    u.uGrow.value = 1;
    u.uWind.value.set(0.8, 0.6, 1.1, 0.55);
    u.uScatterCam.value.copy(camL).sub(origin);
    for (let i = 0; i < u.uDistPos.value.length; i++) {
      u.uDistPos.value[i].set(1e9, 1e9, 1e9, 1);
      u.uDistData.value[i].set(0, 0, 0, 0);
    }
    for (let i = 0; i < u.uBendPos.value.length; i++) {
      u.uBendPos.value[i].set(1e9, 1e9, 1e9, 1);
      u.uBendData.value[i].set(99, 0, 1, 0);
    }
    const [e1] = frame(upL);
    const fwd = horiz(upL, lookL.clone().sub(camL));
    if (${disturbance}) {
      // A landing scar 7 m ahead and to the side: flattened and crushed plants.
      const c = camL.clone().addScaledVector(fwd, 7).addScaledVector(e1, 2).sub(origin);
      u.uDistPos.value[0].set(c.x, c.y, c.z, 4.5);
      u.uDistData.value[0].set(0.7, 0.35, 0, 0);
    }
    if (${pressure}) {
      // A fresh footstep 2.5 m ahead.
      const c = camL.clone().addScaledVector(fwd, 2.5).addScaledVector(upL, -${height}).sub(origin);
      u.uBendPos.value[0].set(c.x, c.y, c.z, 1.6);
      u.uBendData.value[0].set(0.3, 0.9, 1, 0);
    }
  }

  const targets = [...meshes];
  if (${ground}) {
    let plane = planet.group.getObjectByName('__scatter_parity_ground');
    if (!plane) {
      const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.42, 0.46, 0.34), roughness: 0.92, metalness: 0 });
      mat.name = 'scatter-parity-ground';
      if (renderer.isWebGPURenderer) window.__scatterPortStandard(mat);
      plane = new THREE.Mesh(new THREE.PlaneGeometry(60, 60, 1, 1), mat);
      plane.name = '__scatter_parity_ground';
      plane.castShadow = false;
      plane.receiveShadow = true;
      planet.group.add(plane);
    }
    const base = new THREE.Vector3().fromArray(window.__scatterShrub);
    const gu = upAt(base);
    const [ge1, ge2] = frame(gu);
    plane.position.copy(base).addScaledVector(gu, -0.05);
    plane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(ge1, ge2, gu));
    plane.visible = true;
    plane.updateMatrixWorld(true);
    targets.push(plane);
  }
  return targets;
}`;

const withStandardPort = (view) => `(async () => {
  if (NMS._internals.renderer.isWebGPURenderer) {
    window.__scatterPortStandard = (await import('/src/webgpu/world/standard-wgsl.js')).portStandardMaterial;
  }
  await ${view};
})()`;

const CASES = [
  {
    name: 'scatter-grass-day',
    view: meadowView({ sunDeg: 48 }),
    select: selectScatter({ kinds: ['grassNear', 'grassMid', 'grassFar'], pitch: -0.32, pressure: true, disturbance: true }),
  },
  {
    name: 'scatter-backlit-low-sun',
    view: meadowView({ sunDeg: 6, faceSun: true }),
    select: selectScatter({ kinds: ['shrub', 'grassNear', 'grassMid', 'grassFar'], aim: 'shrub', dist: 7, height: 1.4, toSun: true }),
  },
  {
    name: 'scatter-shrub-ground-shadow',
    view: withStandardPort(meadowView({ sunDeg: 26 })),
    select: selectScatter({ kinds: ['shrub'], aim: 'shrub', dist: 6, height: 3.4, side: true, ground: true }),
  },
];

const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  const r = await runWorldParity({ settle: 1500, ...c });
  r.view = c.name;
  pass = report(r) && pass;
}
console.log(pass ? 'scatter parity: PASS' : 'scatter parity: FAIL');
