// World-material parity for plain three materials that WebGPU used to leave
// to three's own node pipeline: the frontier-camp outpost props (src/surface/
// props.js with materials: null), their emissive lamps, decals and labels,
// the lite habitat furniture there (src/surface/furniture.js) and the cockpit
// lamps and displays that lose their patch in the second zone clone
// (src/effects.js). Ports: src/webgpu/world/standard-wgsl.js and basic-wgsl.js.
// Later additions: alpha-tested prop atlases (laptop, suitcase) with their
// shadow cut-out on the lite furniture, the emissive pavilion trim, the
// velvet sofa (MeshPhysicalMaterial sheen), surface-library labels and decals
// (the survey robots' name plates) and the bullet/scorch decal batch
// (fx_decals, RGBA vertex colours).
//   node tools/webgpu-world/plain-materials-paritytest.js [props|decals|emissive|furniture|cockpit|atlas|trim|velvet|labels|fx-decals ...]
// Camp cases land on the home meadow, step 26 m (12 m for the furniture
// close-ups) back from the camp origin with the local sun 38 degrees up and
// look at the camp; cockpit sits in the parked ship.
import { report, runWorldParity } from './world-parity.js';

const campAt = (distance) => `(async () => {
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
  const eyeDir = o.clone().addScaledVector(away, ${distance}).normalize();
  const eye = eyeDir.multiplyScalar(p.surfaceRadius(eyeDir) + 1.7);
  const look = o.clone().addScaledVector(up, 1.5).sub(eye).normalize();
  walkCtl.enter(p, eye, look);
  walkCtl.update(0.001);
  walkCtl.enter(p, eye, look);
  walkCtl.update(0.001);
})()`;
const camp = campAt(26);
const campNear = campAt(12);

// Every mesh under the camp whose material matches, in traversal order.
const inCamp = (test) => `(scene) => {
  const meshes = [];
  NMS._internals.surfaceGameplay.campRoot.traverseVisible((o) => {
    const m = o.material;
    if (o.isMesh && m && !Array.isArray(m) && (${test})) meshes.push(o);
  });
  return meshes;
}`;
// Same selection, with the camera moved to frame the meshes matching `focus`
// from above the sun-facing side (distance in metres from their centre).
const closeUp = (test, focus, distance) => `(scene, THREE) => {
  const meshes = (${inCamp(test)})(scene);
  const { camera, surfaceGameplay: g } = NMS._internals;
  const box = new THREE.Box3();
  for (const o of meshes) { const m = o.material; if (${focus}) box.expandByObject(o); }
  const center = box.getCenter(new THREE.Vector3());
  const up = g.campWorldAxes[1], x = g.campWorldAxes[0], z = g.campWorldAxes[2];
  const eye = center.clone().addScaledVector(x, ${distance} * 0.62).addScaledVector(z, ${distance} * 0.55)
    .addScaledVector(up, ${distance} * 0.56);
  camera.position.copy(camera.parent ? camera.parent.worldToLocal(eye.clone()) : eye);
  camera.up.copy(up);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);
  return meshes;
}`;
const PROP = `/_(industrial|frontier|halcyon)$/.test(m.name)`;
const LITE = `m.isMeshStandardMaterial && !m.isMeshPhysicalMaterial && m.name && !m.aoMap && !(m.alphaTest > 0) && !/_(industrial|frontier|halcyon)$|^(decal|label):|^emissive$/.test(m.name) && m.onBeforeCompile === NMS._THREE.Material.prototype.onBeforeCompile && !o.isInstancedMesh`;

// A fixed spread of surface-library labels and decals 3 m in front of the eye.
const LIBRARY = `(scene, THREE) => {
  const { camera, surfaceWeapons } = NMS._internals;
  const lib = surfaceWeapons.materials;
  let host = scene.getObjectByName('__plain_labels');
  if (!host) {
    host = new THREE.Group();
    host.name = '__plain_labels';
    scene.add(host);
    const items = [lib.label('SURVEY 07', { color: 'white', font: 'stencil', distress: 0.4 }),
      lib.label('K9 UNIT', { color: 'yellow', font: 'sans' }), lib.number(4),
      lib.decal('hazard_flammable'), lib.decal('scorch')].filter(Boolean);
    items.forEach((item, i) => {
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(0.9 * (item.aspect || 1), 0.9), item.material);
      plane.position.set(-1.6 + (i % 3) * 1.6, 0.55 - Math.floor(i / 3) * 1.1, -3.2);
      plane.rotation.set(0.1 * i - 0.2, 0.25 - 0.12 * i, 0);
      host.add(plane);
    });
  }
  host.position.copy(camera.getWorldPosition(new THREE.Vector3()));
  host.quaternion.copy(camera.getWorldQuaternion(new THREE.Quaternion()));
  host.updateMatrixWorld(true);
  return host.children.slice();
}`;

// Bullet, scorch and soot decals on the ground between the eye and the camp,
// added during the view (the game then publishes and fades them as usual).
// Camp-local frame: x/z on the pad plane, y up; the eye stands along (1, 0, 0.6).
const campDecals = `(async () => {
  await ${camp};
  const { surfaceGameplay: g } = NMS._internals;
  const THREE = NMS._THREE;
  const up = g.campWorldAxes[1].clone();
  // The shared FX random stream differs between boots: seed the decal picks.
  let seed = 0x2f6b1d;
  g.fx.decalBuffer.rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const kinds = ['bullet_metal', 'bullet_wood', 'bullet_concrete', 'scorch', 'soot', 'bullet_glass'];
  kinds.forEach((kind, i) => {
    const t = 9 + (i >> 1) * 1.6, w = i & 1 ? 0.8 : -0.8;
    const local = new THREE.Vector3(0.857 * t - 0.514 * w, 0.03, 0.514 * t + 0.857 * w);
    g.fx.decal(g.campRoot.localToWorld(local), up, kind, kind === 'scorch' ? 1.6 : 0.6);
  });
})()`;
// Look down on the spread from 2.6 m, slightly from the camp side.
const FX_DECALS = `(scene, THREE) => {
  const { camera, surfaceGameplay: g } = NMS._internals;
  const up = g.campWorldAxes[1];
  const center = g.campRoot.localToWorld(new THREE.Vector3(0.857 * 10.6, 0.03, 0.514 * 10.6));
  const eye = g.campRoot.localToWorld(new THREE.Vector3(0.857 * 12.4, 2.6, 0.514 * 12.4));
  camera.position.copy(camera.parent ? camera.parent.worldToLocal(eye.clone()) : eye);
  camera.up.copy(up);
  camera.lookAt(center);
  camera.updateMatrixWorld(true);
  // The batch stores world positions, and the floating origin differs between
  // the two boots. Re-express the vertices in the camp frame so the captured
  // mesh matrix (the WebGL camp matrix) places them consistently on replay.
  const decals = scene.getObjectByName('fx_decals');
  if (!decals.userData.__campFrame) {
    decals.userData.__campFrame = true;
    const inverse = g.campRoot.matrixWorld.clone().invert();
    const rotation = new THREE.Matrix3().setFromMatrix4(inverse);
    const { position, normal } = decals.geometry.attributes;
    const v = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      if (position.getX(i) === 0 && position.getY(i) === 0 && position.getZ(i) === 0) continue;
      v.fromBufferAttribute(position, i).applyMatrix4(inverse);
      position.setXYZ(i, v.x, v.y, v.z);
      v.fromBufferAttribute(normal, i).applyMatrix3(rotation).normalize();
      normal.setXYZ(i, v.x, v.y, v.z);
    }
    position.needsUpdate = normal.needsUpdate = true;
  }
  // The batch hangs off an identity group: keep the camp matrix through updates.
  decals.matrix.copy(decals.parent.matrixWorld).invert().multiply(g.campRoot.matrixWorld);
  decals.updateMatrixWorld(true);
  return [decals];
}`;

const CASES = {
  props: { view: camp, select: inCamp(`${PROP} && !m.transparent`) },
  decals: { view: camp, select: inCamp(`/^(decal|label):/.test(m.name)`) },
  emissive: { view: camp, select: inCamp(`m.isMeshBasicMaterial && m.name === 'emissive'`) },
  furniture: { view: camp, select: inCamp(LITE) },
  // Alpha-tested atlases with the lite furniture and props that receive their shadows.
  atlas: { view: campNear, select: closeUp(`m.alphaTest > 0 || (${LITE})`, `m.alphaTest > 0`, 2.2) },
  trim: { view: camp, select: inCamp(`m.isMeshStandardMaterial && m.color.getHex() === 0x4b3118`) },
  velvet: { view: campNear, select: closeUp(`m.isMeshPhysicalMaterial && m.sheen > 0`, `true`, 0.9) },
  labels: { view: camp, select: LIBRARY },
  'fx-decals': { view: campDecals, select: FX_DECALS },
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
