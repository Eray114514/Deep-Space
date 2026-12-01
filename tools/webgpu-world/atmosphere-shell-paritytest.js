// World-material parity: the "Atmosphere physical shell" (src/atmosphere-webgl.js,
// port src/webgpu/world/materials/atmosphere-shell-wgsl.js) through the
// capture-replay framework (world-parity.js).
//   node tools/webgpu-world/atmosphere-shell-paritytest.js [far|limb|distant]
// far and limb switch to MW-0002 and use its ringed gas giant, whose haze is
// this material and is never hidden by the atmosphere pass (only a
// terrestrial active planet's shell is):
//   far      camera 3 R above the sunlit side, FrontSide shell (limb annulus)
//   limb     camera inside the haze at 0.04 R looking along the horizon, BackSide
//   distant  居里星 (home planet 2, not active) seen from 3 R above its moon
//            威德尔, drawn together with its root terrain and ocean chunks.
//            The GLSL shell has no log-depth chunks, so on WebGL its plain
//            depth loses against the log-depth planet body and the haze shows
//            only around the limb; this case keeps the WebGPU shell from
//            washing the disk out again (G22).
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

// Only the giant's haze: how many other bodies are built by now differs
// between the two boots.
const giantSelect = `() => {
  const giant = NMS._internals.universe.system.planets.find((p) => p.isGasGiant && p.ring);
  if (!giant) throw new Error('no ringed giant in ' + NMS._internals.universe.system.star?.id);
  return [giant.haze];
}`;

// Chunk builds are asynchronous, so both LODs are frozen at their six roots
// (always built) on both backends; the cloud decks stay out of the selection.
const DISTANT = 2;
const distantView = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  NMS.setTimeFrozen(true);
  NMS.setTime(0);
  const T = NMS._THREE;
  const { nav } = NMS._internals;
  const target = NMS._internals.universe.system.planets[${DISTANT}];
  NMS.teleport(3, 3.0, {});
  const look = () => {
    nav.quat.setFromRotationMatrix(new T.Matrix4().lookAt(nav.pos, target.posUniv, new T.Vector3(0, 1, 0)));
    NMS._internals.ship?.shipQuat?.copy(nav.quat);
  };
  for (const ms of [500, 1500, 3000]) { await sleep(ms); look(); }
  for (const lod of [target.lod, target.waterLod]) {
    lod.update = () => {};
    for (const root of lod.roots) {
      lod.hideSubtree(root);
      if (!root.mesh) lod.buildNodeMesh(root);
      lod.setMorph(root, 1);
      root.mesh.visible = true;
    }
  }
  await sleep(500);
})()`;
const distantSelect = `() => {
  const p = NMS._internals.universe.system.planets[${DISTANT}];
  if (!p.atmoMesh || !p.waterLod) throw new Error('planet ${DISTANT} lacks an atmosphere shell or ocean');
  return [...p.lod.roots.map((n) => n.mesh), ...p.waterLod.roots.map((n) => n.mesh), p.atmoMesh];
}`;

const CASES = {
  far: { view: giantView({ factor: 3.0 }), select: giantSelect, label: 'MW-0002 ringed giant, far' },
  limb: { view: giantView({ factor: 0.04, normalWeight: 0.3, horizon: true, pitch: 0.05 }), select: giantSelect, label: 'MW-0002 ringed giant, limb' },
  distant: { view: distantView, select: distantSelect, label: '居里星 from 威德尔 orbit, roots + ocean + shell' },
};

const only = process.argv[2];
let ok = true;
for (const [key, { view, select, label }] of Object.entries(CASES)) {
  if (only && only !== key) continue;
  const result = await runWorldParity({ name: `atmosphere-shell-${key}`, view, select, settle: 4000 });
  ok = report({ ...result, view: label }) && ok;
}
if (!ok) process.exitCode = 1;
