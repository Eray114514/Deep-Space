// World-material parity: the planetary ring disc (createRingMaterial in
// src/rings.js, port src/webgpu/world/materials/planetary-ring-wgsl.js)
// through the capture-replay framework (world-parity.js).
//   node tools/webgpu-world/planetary-ring-paritytest.js [far|near]
// The home system has no ringed body, so both cases switch to MW-0002 (a real
// warp leaves the WebGPU transit pass erroring, unrelated to this material)
// and use its ringed gas giant:
//   far   camera 3 R above the sunlit side, whole ring oblique
//   near  camera 60 km above the ring plane inside the ring, looking across
//         it: close-approach micro-structure (nearFade, ringNoise, glints)
import { runWorldParity, report } from './world-parity.js';

const SETUP = `
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const T = NMS._THREE;
    const u = NMS._internals.universe;
    const star = u.nearStarsList.find((s) => s.id === 'MW-0002');
    NMS._internals.nav.pos.copy(star.pos).add(new T.Vector3(0, 0, 3e11));
    const sys = u.setSystem(star, false, { fadeInPlanets: false });
    await sleep(1000);
    const spec = sys.spec.bodies.find((b) => b.ringSystem?.present && !b.isMoon && (b.type === 'gasGiant' || b.type === 'iceGiant'));
    sys.buildBody(spec.bodyId);
    const i = sys.planets.findIndex((p) => p.bodyId === spec.bodyId);
    const p = sys.planets[i];`;

const CASES = {
  far: `(async () => {${SETUP}
    const dir = p.ringNormalLocal.clone().multiplyScalar(0.45).add(p.sunDirLocal.clone()).normalize();
    NMS.teleport(i, 3.0, { dir: dir.toArray() });
    await sleep(4000);
  })()`,
  near: `(async () => {${SETUP}
    const u0 = p.ring.material.uniforms;
    const right = u0.uRingRight.value.clone(), forward = u0.uRingForward.value.clone(), normal = u0.uRingNormal.value.clone();
    const local = right.clone().multiplyScalar(3.3e6).addScaledVector(normal, 6e4);
    NMS.teleport(i, local.length() / p.R - 1, { dir: local.clone().normalize().toArray() });
    const nav = NMS._internals.nav;
    const origin = p.localPositionToWorld(new T.Vector3(), new T.Vector3());
    const target = p.localPositionToWorld(right.clone().multiplyScalar(3.5e6).addScaledVector(forward, 1.2e6), new T.Vector3());
    const up = p.localPositionToWorld(normal.clone(), new T.Vector3()).sub(origin).normalize();
    nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(nav.pos, target, up));
    NMS._internals.ship?.shipQuat?.copy(nav.quat);
    await sleep(4000);
  })()`,
};

const select = `() => {
  const giant = NMS._internals.universe.system.planets.find((p) => p.isGasGiant && p.ring);
  if (!giant) throw new Error('no ringed giant in ' + NMS._internals.universe.system.star?.id);
  // The atmosphere sorts between the rear and front halves of the ring.
  const rear = giant.ring.mesh;
  return [rear, ...rear.children.filter(o => o.isMesh && o.visible)];
}`;

const only = process.argv[2];
let ok = true;
for (const [key, view] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({ name: `planetary-ring-${key}`, view, select, settle: 4000 });
  ok = report({ ...result, view: `MW-0002 ringed giant, ${key}` }) && ok;
}
if (!ok) process.exitCode = 1;
