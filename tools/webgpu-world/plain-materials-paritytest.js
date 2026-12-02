// World-material parity for plain three materials that WebGPU used to leave
// to three's own node pipeline: the frontier-camp outpost props (src/surface/
// props.js with materials: null), their emissive lamps, decals and labels,
// the lite habitat furniture there (src/surface/furniture.js) and the cockpit
// lamps and displays that lose their patch in the second zone clone
// (src/effects.js). Ports: src/webgpu/world/standard-wgsl.js and basic-wgsl.js.
//   node tools/webgpu-world/plain-materials-paritytest.js [props|decals|emissive|furniture|cockpit ...]
// Camp cases land on the home meadow, step 26 m back from the camp origin with
// the local sun 38 degrees up and look at the camp; cockpit sits in the parked ship.
import { report, runWorldParity } from './world-parity.js';

const camp = `(async () => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  NMS.land(0, 0, 'meadow');
  NMS.setLocalSunAltitude(0, 38);
  NMS.setTimeFrozen(true);
  await sleep(2500);
  const { surfaceGameplay: g, walkCtl } = NMS._internals;
  const p = NMS._planet(0);
  const o = g.campOriginLocal.clone();
  const up = o.clone().normalize();
  const away = g.campAxes[0].clone().addScaledVector(g.campAxes[2], 0.6).projectOnPlane(up).normalize();
  const eyeDir = o.clone().addScaledVector(away, 26).normalize();
  const eye = eyeDir.multiplyScalar(p.surfaceRadius(eyeDir) + 1.7);
  const look = o.clone().addScaledVector(up, 1.5).sub(eye).normalize();
  walkCtl.enter(p, eye, look);
  walkCtl.update(0.001);
  walkCtl.enter(p, eye, look);
  walkCtl.update(0.001);
})()`;

// Every mesh under the camp whose material matches, in traversal order.
const inCamp = (test) => `(scene) => {
  const meshes = [];
  NMS._internals.surfaceGameplay.campRoot.traverseVisible((o) => {
    const m = o.material;
    if (o.isMesh && m && !Array.isArray(m) && (${test})) meshes.push(o);
  });
  return meshes;
}`;
const PROP = `/_(industrial|frontier|halcyon)$/.test(m.name)`;
const LITE = `m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && m.name && !m.aoMap && !(m.alphaTest > 0) && !/_(industrial|frontier|halcyon)$|^(decal|label):|^emissive$/.test(m.name) && m.onBeforeCompile === NMS._THREE.Material.prototype.onBeforeCompile && !o.isInstancedMesh`;

const CASES = {
  props: { view: camp, select: inCamp(`${PROP} && !m.transparent`) },
  decals: { view: camp, select: inCamp(`/^(decal|label):/.test(m.name)`) },
  emissive: { view: camp, select: inCamp(`m.isMeshBasicMaterial && m.name === 'emissive'`) },
  furniture: { view: camp, select: inCamp(LITE) },
  cockpit: {
    view: `(async () => {
      NMS.teleport(0, 0.35); NMS.shipDistance(); NMS.shipViewDebug.setViewMode('cockpit');
      NMS.setTimeFrozen(true);
    })()`,
    select: `(scene) => {
      const { ship, camera } = NMS._internals;
      camera.layers.enable(6);
      const meshes = [];
      ship.int.cockpit.group.traverseVisible((o) => {
        if (o.isMesh && /^(btnWhite|lampWarm|screen-)/.test(o.material?.name || '')) meshes.push(o);
      });
      // The pages follow live telemetry: draw their idle state on both backends.
      for (const map of new Set(meshes.map((o) => o.material.map).filter(Boolean))) {
        map.userData.redraw?.({ time: 0, power: 0 });
      }
      return meshes;
    }`,
  },
};

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(CASES);
for (const name of names) {
  const c = CASES[name];
  if (!c) throw new Error('Unknown case ' + name);
  const result = await runWorldParity({ name: `plain-${name}`, view: c.view, select: c.select, settle: 7000 });
  report(result);
}
