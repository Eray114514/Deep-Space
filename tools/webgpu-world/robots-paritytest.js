// World-material parity test for G17: Gull drone scan-beam cone ShaderMaterial
// (`u.cone` in src/surface/robots-engine.js, ported in
// src/webgpu/world/materials/robots-wgsl.js) on a fixed non-rest skinned pose.
// The disc cases draw the same rig's dark transparent lamp disc (`u.disc`,
// a double-sided MeshBasicMaterial, src/webgpu/world/basic-wgsl.js).
//   node tools/webgpu-world/robots-paritytest.js [case-substring]
import { runWorldParity, report } from './world-parity.js';

const robotView = `(() => {
  NMS.land(0, 0, 'meadow');
  NMS.setSunAltitude(28);
  const { surfaceGameplay } = NMS._internals;
  surfaceGameplay.outpostRobots?.ensureFleet?.();
})()`;

const selectRobotCone = ({ color = [1.0, 0.9, 0.74], gain = 0.085, yaw = 0.42, pitch = 0.35, part = 'cone' }) => `(scene, THREE) => {
  const { camera, surfaceGameplay } = NMS._internals;
  const fleet = surfaceGameplay.outpostRobots?.fleet;
  if (!fleet) throw new Error('robot fleet missing');

  // Find a live Gull rig's extra SkinnedMesh (groups: [disc, cone]) and clone
  // a single-material SkinnedMesh view of its cone group bound to the live
  // Gull skeleton, so world-parity captures and replays the exact live ShaderMaterial.
  let extraMesh = null;
  let coneMat = null;
  let gullGroup = null;
  scene.traverse((o) => {
    if (extraMesh || !o.isSkinnedMesh || !Array.isArray(o.material)) return;
    const idx = o.material.findIndex((m) => m?.isShaderMaterial && m.fragmentShader?.includes('uGain'));
    if (idx >= 0) {
      extraMesh = o;
      coneMat = o.material[idx];
      gullGroup = o.parent;
    }
  });
  if (!extraMesh || !coneMat) throw new Error('Gull scan cone SkinnedMesh not found');

  // Pin camera and Gull root in deterministic world-space coordinates so both
  // backends evaluate the exact same skinned bone matrices and view vectors.
  camera.position.set(0, 2.2, 7.5);
  camera.lookAt(0, -1.2, 0);
  camera.updateMatrixWorld(true);

  let host = scene.getObjectByName('__g17_cone_host');
  if (!host) {
    host = new THREE.Group();
    host.name = '__g17_cone_host';
    scene.add(host);
  }
  while (host.children.length) host.remove(host.children[0]);

  // Pose the live Gull rig deterministically (gimbal rotated away from rest).
  const root = new THREE.Group();
  root.position.set(0, 2.4, 0);
  root.rotation.set(0.08, -0.35, 0.05);
  host.add(root);

  const srcSkel = extraMesh.skeleton;
  const bones = srcSkel.bones.map((b) => {
    const nb = new THREE.Bone();
    nb.name = b.name;
    nb.position.copy(b.position);
    nb.rotation.set(0, 0, 0);
    nb.scale.setScalar(1);
    return nb;
  });
  srcSkel.bones.forEach((b, i) => {
    const pi = srcSkel.bones.indexOf(b.parent);
    if (pi >= 0) bones[pi].add(bones[i]);
    else root.add(bones[i]);
  });

  // Non-rest gimbal + lamp pose so skinning is actively exercised.
  const bBody = bones.find((b) => b.name === 'body');
  const bYaw = bones.find((b) => b.name === 'gimbalYaw');
  const bBall = bones.find((b) => b.name === 'ball');
  const bLamp = bones.find((b) => b.name === 'lamp');
  if (bBody) { bBody.position.set(0, 0, 0); bBody.rotation.set(0.12, 0.25, -0.1); }
  if (bYaw) bYaw.rotation.y = ${yaw};
  if (bBall) bBall.rotation.x = ${pitch};
  if (bLamp) bLamp.scale.set(1.0, 1.0, 1.0);

  const partMat = '${part}' === 'disc'
    ? extraMesh.material.find((m) => m?.isMeshBasicMaterial && m.transparent) : coneMat;
  if (!partMat) throw new Error('${part} material missing');
  const coneIdx = extraMesh.material.indexOf(partMat);
  const grp = extraMesh.geometry.groups.find((g) => g.materialIndex === coneIdx);
  const coneGeo = extraMesh.geometry.clone();
  coneGeo.clearGroups();
  coneGeo.setDrawRange(grp.start, grp.count);

  coneMat.uniforms.uColor.value.setRGB(${color[0]}, ${color[1]}, ${color[2]});
  coneMat.uniforms.uGain.value = ${gain};

  const coneMesh = new THREE.SkinnedMesh(coneGeo, partMat);
  coneMesh.name = '__g17_robot_cone';
  coneMesh.frustumCulled = false;
  coneMesh.castShadow = false;
  coneMesh.receiveShadow = false;
  root.add(coneMesh);

  const boneInverses = srcSkel.boneInverses.map((m) => m.clone());
  coneMesh.bind(new THREE.Skeleton(bones, boneInverses));
  host.updateMatrixWorld(true);
  coneMesh.skeleton.update();

  return [coneMesh];
}`;

const CASES = [
  {
    name: 'g17-robot-cone-patrol',
    view: robotView,
    settle: 3000,
    select: selectRobotCone({ color: [1.0, 0.9, 0.74], gain: 0.085, yaw: 0.42, pitch: 0.35 }),
  },
  {
    name: 'g17-robot-cone-alert',
    view: robotView,
    settle: 3000,
    select: selectRobotCone({ color: [1.0, 0.28, 0.14], gain: 0.22, yaw: -0.58, pitch: 0.62 }),
  },
  {
    name: 'robot-disc',
    view: robotView,
    settle: 3000,
    select: selectRobotCone({ yaw: 0.42, pitch: 0.35, part: 'disc' }),
  },
];

const only = process.argv[2];
let pass = true;
for (const c of CASES) {
  if (only && !c.name.includes(only)) continue;
  pass = report(await runWorldParity(c)) && pass;
}
console.log(pass ? 'robots parity: PASS' : 'robots parity: FAIL');
