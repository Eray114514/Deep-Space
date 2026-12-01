// World-material parity self-test: surface combat/FX particle ShaderMaterials
// (createParticleBatch: fx_lit and fx_add in src/surface/fx.js, ported in
// src/webgpu/world/materials/surface-fx-wgsl.js) through the capture-replay
// framework (world-parity.js).
//   node tools/webgpu-world/surface-fx-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

// Land on planet 0 meadow and freeze live fx.update so WebGL capture and
// WebGPU replay step the deterministic seeded particle pools by the exact same
// dt sequence in select().
const surfaceFxView = `(() => {
  NMS.land(0, 0, 'meadow');
  NMS.setSunAltitude(28);
  const { surfaceGameplay } = NMS._internals;
  const fx = surfaceGameplay.fx;
  if (!fx.__parityOrigUpdate) {
    fx.__parityOrigUpdate = fx.update.bind(fx);
    fx.update = () => {};
  }
})()`;

// Emit a deterministic explosion + tracer + spark burst in front of the camera
// (covering billboard smoke/fireball/flash mode 0, velocity-stretched sparks &
// tracers mode 1, surface-aligned shockwave ring mode 2, and both regular and
// hot-emissive lit branches), step twice with fixed dt, and return the chosen
// batch meshes in fixed order.
const selectFx = (names) => `(scene, THREE) => {
  const names = ${JSON.stringify(names)};
  const { camera, surfaceGameplay } = NMS._internals;
  const fx = surfaceGameplay.fx;
  const origUpdate = fx.__parityOrigUpdate || fx.update.bind(fx);
  // Pin camera to a deterministic world pose (planets rotate during startup so
  // WebGL and WebGPU boot at slightly different planet orientations) while
  // keeping all fx meshes, atlases, and emission APIs from the live game.
  camera.position.set(0, 0, 0);
  camera.quaternion.identity();
  camera.updateMatrixWorld(true);
  const camPos = new THREE.Vector3(0, 0, 0);
  const fwd = new THREE.Vector3(0, 0, -1);
  const right = new THREE.Vector3(1, 0, 0);
  const up = new THREE.Vector3(0, 1, 0);

  fx.clear();
  fx.wind.set(1.5, 0.2, -0.8);
  fx.setLighting({
    sunDir: new THREE.Vector3(0.45, 0.72, 0.52).normalize(),
    sunColor: new THREE.Color(1.0, 0.94, 0.84),
    skyColor: new THREE.Color(0.24, 0.32, 0.44),
    groundColor: new THREE.Color(0.11, 0.10, 0.09),
    up,
  });

  const blastPt = camPos.clone().addScaledVector(fwd, 5.2).addScaledVector(up, -0.5);
  fx.explosion(blastPt, 3.8);
  const sidePt = camPos.clone().addScaledVector(fwd, 4.4).addScaledVector(right, -1.6).addScaledVector(up, -0.2);
  fx.impact({ point: sidePt, normal: up, surface: 'concrete', scale: 1.8 });
  const sparkPt = camPos.clone().addScaledVector(fwd, 4.6).addScaledVector(right, 1.5).addScaledVector(up, -0.2);
  fx.sparks(sparkPt, up, 18);
  const splashPt = camPos.clone().addScaledVector(fwd, 5.0).addScaledVector(up, -1.1);
  fx.splash(splashPt, 1.8, up);
  fx.tracer(
    camPos.clone().addScaledVector(fwd, 2.2).addScaledVector(right, -1.6).addScaledVector(up, -0.15),
    camPos.clone().addScaledVector(fwd, 11.0).addScaledVector(right, 1.4).addScaledVector(up, 0.55),
    { speed: 240, width: 0.035, intensity: 18 },
  );

  // Single activation step (age -1 -> 0) populates all four instanced
  // attributes deterministically without invoking the elapsed-time turbulence
  // branch (WebGL and WebGPU boot in different wall-clock times, so fx's
  // internal elapsed counter differs across boots). Then stamp deterministic
  // non-zero age values into aMisc.z so the lit erosion path is also exercised.
  origUpdate(0.016, camPos);
  const byName = new Map();
  fx.root.traverse((o) => {
    if (!o.isMesh) return;
    if (o.name === 'fx_lit') {
      const misc = o.geometry.getAttribute('aMisc');
      for (let i = 0; i < o.geometry.instanceCount; i++) {
        misc.setZ(i, (i % 5) * 0.14);
      }
      misc.needsUpdate = true;
    }
    if (names.includes(o.name)) byName.set(o.name, o);
  });
  return names.map((n) => byName.get(n)).filter(Boolean);
}`;

const CASES = [
  {
    name: 'surface-fx-lit',
    view: surfaceFxView,
    settle: 3000,
    select: selectFx(['fx_lit']),
  },
  {
    name: 'surface-fx-add',
    view: surfaceFxView,
    settle: 3000,
    select: selectFx(['fx_add']),
  },
  {
    name: 'surface-fx-combined',
    view: surfaceFxView,
    settle: 3000,
    select: selectFx(['fx_lit', 'fx_add']),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'surface-fx parity: PASS' : 'surface-fx parity: FAIL');
