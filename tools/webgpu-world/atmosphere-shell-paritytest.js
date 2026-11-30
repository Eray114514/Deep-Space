// World-material parity: the "Atmosphere physical shell" (src/atmosphere-webgl.js,
// port src/webgpu/world/materials/atmosphere-shell-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/atmosphere-shell-paritytest.js [far|limb]
// The home system has no giant, so both cases switch to MW-0002 and use its
// ringed gas giant, whose haze is this material and is never hidden by the
// atmosphere pass (only a terrestrial active planet's shell is):
//   far   camera 3 R above the sunlit side, FrontSide shell (limb annulus)
//   limb  camera inside the haze at 0.04 R looking along the horizon, BackSide
import { runWorldParity, report } from './world-parity.js';

export function giantView({ factor, normalWeight = 0.45, horizon = false, pitch = 0 }) {
  return `(async () => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Switch systems directly: a real warp leaves the WebGPU transit pass
    // erroring every frame afterwards (unrelated to this material).
    const u = NMS._internals.universe;
    const star = u.nearStarsList.find((s) => s.id === 'MW-0002');
    NMS._internals.nav.pos.copy(star.pos).add(new NMS._THREE.Vector3(0, 0, 3e11));
    const sys = u.setSystem(star, false, { fadeInPlanets: false });
    await sleep(1000);
    const spec = sys.spec.bodies.find((b) => b.ringSystem?.present && !b.isMoon && (b.type === 'gasGiant' || b.type === 'iceGiant'));
    sys.buildBody(spec.bodyId);
    const i = sys.planets.findIndex((p) => p.bodyId === spec.bodyId);
    const p = sys.planets[i];
    const dir = p.ringNormalLocal.clone().multiplyScalar(${normalWeight}).add(p.sunDirLocal.clone()).normalize();
    NMS.teleport(i, ${factor}, { dir: dir.toArray(), horizon: ${horizon}, pitch: ${pitch} });
    await sleep(4000);
  })()`;
}

const CASES = {
  far: giantView({ factor: 3.0 }),
  limb: giantView({ factor: 0.04, normalWeight: 0.3, horizon: true, pitch: 0.05 }),
};

// Only the giant's haze: how many other bodies are built by now differs
// between the two boots.
const select = `() => {
  const giant = NMS._internals.universe.system.planets.find((p) => p.isGasGiant && p.ring);
  if (!giant) throw new Error('no ringed giant in ' + NMS._internals.universe.system.star?.id);
  return [giant.haze];
}`;

const only = process.argv[2];
let ok = true;
for (const [key, view] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({ name: `atmosphere-shell-${key}`, view, select, settle: 4000 });
  ok = report({ ...result, view: `MW-0002 ringed giant, ${key}` }) && ok;
}
if (!ok) process.exitCode = 1;
