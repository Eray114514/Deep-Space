// Pure-Node verification suite for surface outpost & world systems:
//   1. src/surface/furniture.js     — 44 procedural furniture/habitation props & materials
//   2. src/surface/destructibles.js — shattering Voronoi glass panes & Verlet physics props
//   3. src/surface/k9-and-body.js   — SurveyK9, ColonistRig, FirstPersonBody

import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createHabitatMaterials, createHabitatFurniture } from '../src/surface/furniture.js';
import { OutpostDestructibles } from '../src/surface/destructibles.js';
import { SurveyK9, ColonistRig, FirstPersonBody } from '../src/surface/k9-and-body.js';

let failures = 0;
const test = (name, work) => {
  try {
    work();
    console.log(`✓ ${name}`);
  } catch (error) {
    failures++;
    console.log(`✗ ${name}\n  ${error.stack}`);
  }
};

function assertFiniteArray(arr, label) {
  for (let i = 0; i < arr.length; i++) {
    if (!Number.isFinite(arr[i])) {
      throw new Error(`${label} contains non-finite value at index ${i}: ${arr[i]}`);
    }
  }
}

function assertFiniteObject3D(root, label) {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    assertFiniteArray(obj.matrix.elements, `${label}:${obj.name || obj.type}.matrix`);
    assertFiniteArray(obj.matrixWorld.elements, `${label}:${obj.name || obj.type}.matrixWorld`);
    if (obj.isSkinnedMesh && obj.skeleton) {
      for (let i = 0; i < obj.skeleton.bones.length; i++) {
        const b = obj.skeleton.bones[i];
        assertFiniteArray(b.matrix.elements, `${label}:bone[${i}].matrix`);
        assertFiniteArray(b.matrixWorld.elements, `${label}:bone[${i}].matrixWorld`);
      }
    }
  });
}

const REQUIRED_PROPS = [
  'sofa', 'armchair', 'loungeChair', 'diningChair', 'barStool', 'officeChair',
  'coffeeTable', 'sideTable', 'diningTable', 'conferenceTable', 'desk', 'nightstand',
  'tv', 'painting', 'rug', 'books', 'laptop', 'receptionBell',
  'floorLamp', 'tableLamp', 'pendantLamp', 'wallSconce', 'chandelier', 'exitSign',
  'planter', 'vase', 'piano', 'speaker', 'elevatorDoor', 'luggageCart', 'suitcase',
  'cushion', 'sunLounger', 'parasol', 'bed', 'kitchenCounter', 'stove', 'fridge',
  'shelfRack', 'pot', 'extinguisher', 'serviceTrolley', 'trashBin', 'wetFloorSign',
];

const slopedGround = (x, z) => Math.sin(x * 0.18) * 0.14 + Math.cos(z * 0.14) * 0.1;

// -----------------------------------------------------------------------------
// 1. Furniture & Material Library
// -----------------------------------------------------------------------------

let sharedMaterials = null;
let sharedFurniture = null;

test('createHabitatMaterials builds procedural materials & signage safely in pure Node', () => {
  assert.equal(typeof document, 'undefined', 'test runs in pure Node without DOM');
  sharedMaterials = createHabitatMaterials({ anisotropy: 4, detail: true });
  assert.ok(sharedMaterials.names.length >= 45, `expected >=45 materials, got ${sharedMaterials.names.length}`);
  for (const key of ['marbleFloor', 'walnut', 'brass', 'velvetTeal', 'leatherTan', 'onyx', 'steel']) {
    assert.ok(sharedMaterials[key]?.isMaterial, `missing material ${key}`);
  }
  const sign = sharedMaterials.makeSign('OUTPOST 04', { w: 0.8, h: 0.2 });
  assert.ok(sign.isMesh && sign.material.map?.isTexture, 'makeSign returns textured Mesh');
});

test('createHabitatFurniture builds all 44 procedural items with >0 tris, valid bounds, and non-NaN geometry', () => {
  sharedFurniture = createHabitatFurniture({ materials: sharedMaterials, anisotropy: 4 });
  for (const req of REQUIRED_PROPS) {
    assert.ok(sharedFurniture.names.includes(req), `missing expected furniture item "${req}"`);
  }
  assert.ok(sharedFurniture.names.length >= 42, `expected >=42 furniture items, got ${sharedFurniture.names.length}`);

  const box = new THREE.Box3();
  const boxSize = new THREE.Vector3();
  let totalTriangles = 0;

  for (const name of sharedFurniture.names) {
    const group = sharedFurniture.create(name);
    assert.ok(group instanceof THREE.Group, `${name} is not a THREE.Group`);
    assert.equal(group.castShadow, true, `${name} group.castShadow should be true`);
    assert.equal(group.receiveShadow, true, `${name} group.receiveShadow should be true`);
    assert.equal(group.userData.propName, name, `${name} userData.propName mismatch`);
    assert.equal(typeof group.userData.surface, 'string', `${name} missing userData.surface`);
    assert.equal(typeof group.userData.dynamic, 'boolean', `${name} missing boolean userData.dynamic`);
    assert.ok(
      Array.isArray(group.userData.size) &&
      group.userData.size.length === 3 &&
      group.userData.size.every((v) => Number.isFinite(v) && v > 0),
      `${name} invalid userData.size: ${JSON.stringify(group.userData.size)}`
    );

    let propTris = 0;
    group.traverse((child) => {
      if (child.isMesh) {
        const pos = child.geometry.attributes.position;
        const nrm = child.geometry.attributes.normal;
        assert.ok(pos && pos.count > 0, `${name} mesh has empty positions`);
        assert.ok(nrm && nrm.count === pos.count, `${name} mesh missing matching normals`);
        assertFiniteArray(pos.array, `${name}.position`);
        assertFiniteArray(nrm.array, `${name}.normal`);
        propTris += child.geometry.index ? child.geometry.index.count / 3 : pos.count / 3;
      }
    });
    assert.ok(propTris > 0, `${name} produced 0 triangles`);
    totalTriangles += propTris;

    box.setFromObject(group);
    assert.ok(!box.isEmpty(), `${name} bounding box is empty`);
    box.getSize(boxSize);
    assert.ok(boxSize.x > 0 && boxSize.y > 0 && boxSize.z > 0, `${name} degenerate bounding size`);
  }

  assert.ok(totalTriangles > 100000, `expected rich procedural mesh detail, got ${totalTriangles} triangles`);
});

// -----------------------------------------------------------------------------
// 2. OutpostDestructibles (Glass Panes, Shards & Verlet Physics Props)
// -----------------------------------------------------------------------------

test('OutpostDestructibles raycasts, cracks & shatters glass into tumbling shards, knocks/explodes props, and steps 60 frames cleanly', () => {
  const root = new THREE.Group();
  const audioEvents = [];
  const fxEvents = [];
  const destructibles = new OutpostDestructibles({
    root,
    groundHeight: slopedGround,
    onAudio: (ev) => audioEvents.push(ev.event),
    onFx: (ev) => fxEvents.push(ev.event),
    seed: 2026,
  });

  // Add two architectural glass panes (one straight, one yaw-rotated near explosive extinguisher)
  const mainPane = destructibles.addGlassPane({
    center: [0, 1.3, -4],
    width: 2.2,
    height: 2.0,
    yaw: 0,
    hp: 35,
  });
  const sidePane = destructibles.addGlassPane({
    center: [4.2, 1.3, -3.5],
    width: 1.8,
    height: 1.8,
    yaw: 0.45,
    hp: 35,
  });

  // Add physics props: laptop (knockable), trashBin (knockable), extinguisher (explosive)
  const laptopMesh = sharedFurniture.create('laptop');
  const laptopProp = destructibles.addPhysicsProp(laptopMesh, {
    pos: [-2.5, slopedGround(-2.5, -3) + 0.02, -3],
    yaw: 0.3,
    mass: 1.5,
    breakable: false,
    surface: 'metal',
  });

  const extinguisherMesh = sharedFurniture.create('extinguisher');
  const extinguisherProp = destructibles.addPhysicsProp(extinguisherMesh, {
    pos: [3.2, slopedGround(3.2, -3) + 0.02, -3],
    yaw: -0.2,
    mass: 6,
    explosive: true,
    hp: 24,
    surface: 'metal',
  });

  const breakableLaptop = destructibles.addPhysicsProp(sharedFurniture.create('laptop'), {
    pos: [2.4, slopedGround(2.4, -3.2) + 0.02, -3.2],
    mass: 1.5,
    breakable: true,
    surface: 'plastic',
  });

  // 1) Raycast & crack glass pane on first shot, shatter on second shot
  const glassHit1 = destructibles.raycast([0, 1.3, 0], [0, 0, -1], 20);
  assert.ok(glassHit1 && glassHit1.kind === 'glass', 'expected raycast to hit main glass pane');
  assert.equal(glassHit1.surface, 'glass');
  assert.ok(Math.abs(glassHit1.dist - 4.0) < 1e-3, `unexpected glass hit dist ${glassHit1.dist}`);

  const res1 = destructibles.damageAt(glassHit1, 18, [0, 0, -1], 6);
  assert.equal(res1.cracked, true, 'first shot should crack glass pane');
  assert.equal(res1.shattered, false, '18 dmg against 35 hp should not full-shatter yet');
  assert.ok(destructibles.activeShards > 0, 'chipping hole in glass spawns initial shards');

  const glassHit2 = destructibles.raycast([0.45, 1.5, 0], [0, 0, -1], 20);
  assert.ok(glassHit2 && glassHit2.kind === 'glass', 'second off-center raycast hits intact glass region');
  const res2 = destructibles.damageAt(glassHit2, 25, [0, 0, -1], 8);
  assert.equal(res2.shattered, true, 'cumulative damage >= 35 shatters glass pane');
  assert.ok(destructibles.activeShards >= 10, `expected cascading glass shards, got ${destructibles.activeShards}`);

  // 2) Raycast & shoot laptop prop -> wakes and flies/spins under bullet impulse
  const laptopStartPos = laptopProp.obj.position.clone();
  const laptopHit = destructibles.raycast([-2.5, laptopProp.cy, 0], [0, 0, -1], 20);
  assert.ok(laptopHit && laptopHit.kind === 'prop' && laptopHit.target === laptopProp, 'expected raycast to hit laptop prop');
  destructibles.damageAt(laptopHit, 20, [0, 0.15, -1], 7);
  assert.equal(laptopProp.sleeping, false, 'shot physics prop wakes up');

  // 3) Raycast & shoot pressurized extinguisher -> explodes, spawns debris chunks, breaks nearby prop & shatters sidePane!
  const extHit = destructibles.raycast([3.2, extinguisherProp.cy, 0], [0, 0, -1], 20);
  assert.ok(extHit && extHit.kind === 'prop' && extHit.target === extinguisherProp, 'expected raycast to hit extinguisher');
  const extRes = destructibles.damageAt(extHit, 30, [0, 0, -1], 8);
  assert.equal(extRes.exploded, true, 'extinguisher should detonate when hp reaches 0');
  assert.ok(destructibles.activeChunks >= 20, 'explosion spawns 3D instanced debris chunks');
  assert.equal(breakableLaptop.broken, true, 'nearby breakable laptop shattered by blast');
  assert.equal(sidePane.shattered, true, 'nearby rotated glass pane shattered by extinguisher blast');

  // 4) Step simulation over 60 frames and verify non-NaN state everywhere
  for (let step = 0; step < 60; step++) {
    destructibles.update(1 / 60);
  }

  assert.ok(
    laptopProp.obj.position.distanceTo(laptopStartPos) > 0.15,
    'knocked laptop should travel under Verlet physics'
  );
  assertFiniteObject3D(root, 'OutpostDestructibles.root');
  assertFiniteArray(destructibles._shardPosAttr.array, 'glassShards.position');
  assertFiniteArray(destructibles._shardNrmAttr.array, 'glassShards.normal');
  assertFiniteArray(destructibles.chunkMesh.instanceMatrix.array, 'debrisChunks.instanceMatrix');
  assert.ok(audioEvents.includes('glassShatter') && audioEvents.includes('propExplode'), 'audio callbacks fired');
  assert.ok(fxEvents.includes('explosion'), 'fx callbacks fired');

  destructibles.clear();
  assert.equal(destructibles.panes.length, 0);
  assert.equal(destructibles.props.length, 0);
  assert.equal(destructibles.activeShards, 0);
  destructibles.dispose();
});

// -----------------------------------------------------------------------------
// 3. SurveyK9, ColonistRig & FirstPersonBody
// -----------------------------------------------------------------------------

test('SurveyK9 instantiates halcyon & rogue variants, raycasts head weakpoint, barks, walks/trots/gallops over 60 steps without NaN', () => {
  const k9 = new SurveyK9({
    variant: 'halcyon',
    position: [0, 0, 0],
    yaw: 0,
    hp: 180,
    groundHeight: slopedGround,
    seed: 7,
  });
  const rogue = new SurveyK9({
    variant: 'rogue',
    position: [4, 0, 2],
    yaw: Math.PI * 0.5,
    hp: 180,
    groundHeight: slopedGround,
    seed: 19,
  });

  assert.ok(k9.mesh.isSkinnedMesh && k9.skeleton instanceof THREE.Skeleton, 'K9 has SkinnedMesh + Skeleton');
  assert.ok(k9.visorMesh?.isSkinnedMesh, 'K9 has glowing visor SkinnedMesh');
  assert.equal(k9.legs.length, 4, 'K9 has 4 articulated 3-joint legs');
  assert.ok(k9.core && k9.neck && k9.head && k9.jaw && k9.ears.length === 2, 'K9 exposes core/neck/head/jaw/ears');
  assert.ok(k9.triangles > 15000, `expected detailed K9 mesh, got ${k9.triangles} triangles`);

  // Raycast K9 head weakpoint from directly in front (-Z -> +Z)
  const headCenter = new THREE.Vector3().addVectors(k9.hitboxes.head.a, k9.hitboxes.head.b).multiplyScalar(0.5);
  const headOrigin = headCenter.clone().add(new THREE.Vector3(0, 0, -1.0));
  const headHit = k9.raycast(headOrigin, [0, 0, 1], 5);
  assert.ok(headHit && headHit.part === 'head' && headHit.weakpoint === true, 'front raycast hits K9 head weakpoint');

  // Trigger bark jaw animation + 60 steps of locomotion across sloped terrain
  const barkDur = k9.bark();
  assert.ok(barkDur > 0, 'bark() returns positive duration');

  const seenGaits = new Set();
  for (let i = 0; i < 60; i++) {
    k9.update(1 / 60, {
      targetPos: [0, 0, -14],
      groundHeight: slopedGround,
      lookAt: [1.5, 1.4, -16],
    });
    rogue.update(1 / 60, {
      targetPos: [6, 0, 2],
      groundHeight: slopedGround,
      speed: 1.5,
    });
    seenGaits.add(k9.gait);
  }

  assert.ok(
    seenGaits.has('walk') || seenGaits.has('trot') || seenGaits.has('gallop'),
    `expected K9 locomotion gait, saw: ${[...seenGaits].join(', ')}`
  );
  assertFiniteObject3D(k9.root, 'SurveyK9.halcyon');
  assertFiniteObject3D(rogue.root, 'SurveyK9.rogue');

  // Damage & death animation
  const dmg1 = k9.damage(60, { hitDir: [0, 0, 1] });
  assert.equal(dmg1.hp, 120);
  assert.equal(dmg1.alive, true);
  const dmg2 = k9.damage(200, { hitDir: [0, 0, 1] });
  assert.equal(dmg2.alive, false);
  assert.equal(dmg2.killed, true);
  for (let i = 0; i < 20; i++) k9.update(1 / 60);
  assertFiniteObject3D(k9.root, 'SurveyK9.dead');

  k9.dispose();
  rogue.dispose();
});

test('ColonistRig instantiates explorer, engineer & security palettes and animates idle/walk/patrol/crouch over 60 steps', () => {
  const roles = ['explorer', 'engineer', 'security'];
  const poses = ['idle', 'walk', 'patrol', 'crouch'];

  for (let r = 0; r < roles.length; r++) {
    const rig = new ColonistRig({
      role: roles[r],
      position: [r * 2, 0, 0],
      yaw: 0.25 * r,
      pose: 'idle',
      groundHeight: slopedGround,
      seed: 100 + r,
    });

    assert.ok(rig.body.isSkinnedMesh && rig.skeleton instanceof THREE.Skeleton);
    assert.ok(rig.triangles > 20000, `ColonistRig ${roles[r]} triangles: ${rig.triangles}`);
    assert.equal(rig.hitboxes.length, 3, 'ColonistRig exposes head/torso/legs hitboxes');

    for (let step = 0; step < 60; step++) {
      const pose = poses[Math.floor(step / 15) % poses.length];
      rig.update(1 / 60, {
        pose,
        targetPos: pose === 'walk' ? [r * 2, 0, -6] : null,
        lookAt: [0, 1.6, -8],
        groundHeight: slopedGround,
      });
    }

    assertFiniteObject3D(rig.root, `ColonistRig.${roles[r]}`);
    for (const hb of rig.hitboxes) {
      assertFiniteArray(hb.a.toArray(), `ColonistRig.${roles[r]}.hitbox.${hb.part}.a`);
      assertFiniteArray(hb.b.toArray(), `ColonistRig.${roles[r]}.hitbox.${hb.part}.b`);
    }
    rig.dispose();
  }
});

test('Explorer shares one skeleton across perspectives, locomotion, cockpit and harness poses', () => {
  const fp = new FirstPersonBody({
    groundHeight: slopedGround,
  });

  assert.ok(fp.mesh.isSkinnedMesh && fp.skeleton instanceof THREE.Skeleton);
  // Compare the first-person cut with the same suit, independently of NPC detail.
  const sections = [fp.mesh, fp.arms, fp.upper];
  const fullTris = sections.reduce((sum, mesh) => sum + mesh.geometry.index.count / 3, 0);
  assert.ok(fp.triangles > 10000 && fp.triangles < fullTris - 8000);
  const { position, normal, skinWeight, skinIndex, aux2 } = fp.mesh.geometry.attributes;
  const centreSeam = new Map();
  assertFiniteArray(position.array, 'suit vertices');
  assertFiniteArray(normal.array, 'suit normals');
  for (let i = 0; i < skinWeight.count; i++) {
    let sum = 0;
    for (let j = 0; j < skinWeight.itemSize; j++) {
      const w = skinWeight.getComponent(i, j);
      assert.ok(w >= 0 && w <= 1 && skinIndex.getComponent(i, j) < fp.skeleton.bones.length);
      sum += w;
    }
    assert.ok(Math.abs(sum - 1) < 1e-5, 'suit vertex must follow the skeleton');
    // Both halves of the trouser rise must coincide and follow the same
    // bone, including when a single knee is raised.
    const y = position.getY(i);
    if (aux2.getY(i) < 0 && Math.abs(position.getX(i)) < 1e-6 && y > .85 && y < 1.05) {
      const key = [Math.round(y * 1e5), Math.round(position.getZ(i) * 1e5), skinIndex.getX(i)].join('/');
      assert.equal(skinWeight.getX(i), 1);
      centreSeam.set(key, (centreSeam.get(key) || 0) + 1);
    }
  }
  assert.ok(centreSeam.size > 2 && [...centreSeam.values()].every(count => count % 2 === 0),
    'centre seam closes from front to back');
  for (const mesh of sections) {
    assert.equal(mesh.skeleton, fp.skeleton);
    assert.equal(mesh.geometry.attributes.position, fp.mesh.geometry.attributes.position);
    assert.ok(mesh.geometry.index.count > 0);
  }
  for (const glove of fp.hands.gloves) {
    const g = glove.geometry;
    assert.equal(g.morphAttributes.position[0].count, g.attributes.position.count);
    assertFiniteArray(g.morphAttributes.position[0].array, 'curled glove');
    assertFiniteArray(g.morphAttributes.normal[0].array, 'curled glove normals');
  }

  // Tilted spherical-planet local surface normal
  const planetUp = new THREE.Vector3(0.31, 0.91, -0.27).normalize();
  const pos = new THREE.Vector3(10, 4, -5);

  for (let step = 0; step < 60; step++) {
    const sprint = step >= 15 && step < 30;
    const airborne = step >= 30 && step < 40;
    const crouch = step >= 40 && step < 50;
    const slide = step >= 50;
    const speed = slide ? 6.5 : sprint ? 5.8 : crouch ? 1.8 : 3.2;
    pos.z -= speed * (1 / 60);

    fp.update(1 / 60, {
      state: 'walk',
      pos,
      yaw: 0.35,
      pitch: -0.55,
      up: planetUp,
      onGround: !airborne,
      vy: airborne ? 2.4 - (step - 30) * 0.5 : 0,
      sprint,
      crouch,
      slide,
      groundHeight: slopedGround,
    });
  }

  assert.equal(fp.root.visible, true, 'FirstPersonBody visible while walking on foot');
  assert.equal(fp.upper.visible, false, 'the camera never sees the inside of its own helmet');
  assert.equal(fp.arms.visible, true);
  const rootUp = new THREE.Vector3(0, 1, 0).applyQuaternion(fp.root.quaternion);
  assert.ok(rootUp.distanceTo(planetUp) < 1e-4, 'FirstPersonBody +Y aligns with planet local up normal');
  assertFiniteObject3D(fp.root, 'FirstPersonBody');
  fp.update(1 / 60, { state: 'walk', pos, up: planetUp, external: true, hasScope: true, ads: 1 });
  assert.ok(sections.every(section => section.visible) && fp.root.visible);
  fp.update(1 / 60, { state: 'walk', pos, up: planetUp, foregroundArms: true });
  assert.ok(!fp.arms.visible && fp.hands.gloves.every(hand => !hand.visible));

  // Auto-hide gates: cockpit, skydiving, non-walk flight state, magnified scope ADS
  fp.update(1 / 60, { state: 'walk', pos, inCockpit: true });
  assert.equal(fp.root.visible, false, 'hides inside cockpit seat');

  fp.update(1 / 60, { state: 'walk', pos, skydiving: true });
  assert.equal(fp.root.visible, false, 'hides while skydiving');

  fp.update(1 / 60, { state: 'fly', pos });
  assert.equal(fp.root.visible, false, 'hides when game state !== walk');

  fp.update(1 / 60, { state: 'walk', pos, ads: 0.75, hasScope: true });
  assert.equal(fp.root.visible, false, 'hides when zoomed into magnified scope (ads > 0.6 && hasScope)');

  fp.update(1 / 60, { state: 'walk', pos, ads: 0.75, hasScope: false });
  assert.equal(fp.root.visible, true, 'stays visible during iron-sight/reflex ADS without magnified scope');

  // Ship-local interior walking (`shipwalk`) & seated cockpit (`seatPose` + `seatBlend`)
  const shipOrigin = new THREE.Vector3(2.5, -1.2, -4.0);
  const shipQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.12, -0.45, 0.08, 'YXZ'));
  const shipFloor = (_x, z) => (z < -4.96 ? 1.058 : z < -3.34 ? 1.058 * ((-3.34 - z) / 1.62) : 0);

  fp.setLayer(6);
  assert.equal(fp.mesh.layers.isEnabled(6), true, 'setLayer moves skinned mesh onto SHIP_INTERIOR_LAYER');
  assert.equal(fp.mesh.layers.isEnabled(0), false, 'setLayer clears previous layer');
  fp.setLighting({ indoor: true, cabinLight: 1, daylight: 0.8, inCockpit: true });

  for (let step = 0; step < 30; step++) {
    const z = -2.0 - step * 0.1;
    const fy = shipFloor(0, z);
    fp.update(1 / 60, {
      state: 'shipwalk',
      frameQuat: shipQuat,
      frameOrigin: shipOrigin,
      localPos: [0, fy, z],
      eyeHeight: 1.7,
      yaw: 0,
      pitch: -0.9,
      onGround: true,
      groundHeight: shipFloor,
    });
  }
  assert.equal(fp.root.visible, true, 'FirstPersonBody visible during shipwalk');
  assertFiniteObject3D(fp.root, 'FirstPersonBody.shipwalk');

  // Seated in command seat (driving pose)
  fp.update(1 / 60, {
    state: 'seated',
    frameQuat: shipQuat,
    frameOrigin: shipOrigin,
    localPos: [0, 1.058, -7.10],
    yaw: 0,
    pitch: -1.05,
    seatPose: {
      pivot: [0, 1.04, -7.10],
      yaw: 0,
      slide: 0,
      turn: 0,
      rudder: 0.4,
      floorY: 1.058,
      blend: 1,
    },
  });
  assert.equal(fp.root.visible, true, 'FirstPersonBody visible when seated in command seat');
  assert.equal(fp.wSeat, 1, 'wSeat equals 1 when fully seated');
  assert.ok(fp.hands.gloves[1].morphTargetInfluences[0] > .85, 'right hand grasps the stick');
  assert.ok(fp.hands.gloves[0].morphTargetInfluences[0] < .15, 'left hand rests on the keypad');
  for (const [i, joint] of [6, 9].entries()) {
    const wrist = new THREE.Vector3().fromArray(fp.joints, joint * 3);
    const hand = fp.hands.gloves[i];
    const seal = new THREE.Vector3(0, 0, .022).applyQuaternion(hand.quaternion).add(hand.position);
    assert.ok(seal.distanceTo(wrist) < .001, 'wrist stays attached to the sleeve');
    assert.ok(Math.abs(wrist.x) > .3 && wrist.y > .7 && wrist.y < .9);
  }
  // In local joints array (relative to localPos = [0, 1.058, -7.10]):
  // pelvis sits ~0.60m above floor, knees extend forward (-Z) ~0.40-0.55m, feet sit near floor
  const pelvisRelY = fp.joints[3 * 3 + 1];
  const lKneeRelZ = fp.joints[11 * 3 + 2];
  const lFootRelY = fp.joints[12 * 3 + 1];
  assert.ok(pelvisRelY > 0.50 && pelvisRelY < 0.72, `seated pelvis height above deck sensible: ${pelvisRelY}`);
  assert.ok(lKneeRelZ < -0.35 && lKneeRelZ > -0.65, `seated knee extends forward over seat pan: ${lKneeRelZ}`);
  assert.ok(lFootRelY > 0.05 && lFootRelY < 0.25, `seated foot sits above deck near pedals: ${lFootRelY}`);
  assertFiniteObject3D(fp.root, 'FirstPersonBody.seated');

  // Mid sit/stand transition: swiveling & rising out of turned seat
  fp.update(1 / 60, {
    state: 'shipwalk',
    frameQuat: shipQuat,
    frameOrigin: shipOrigin,
    localPos: [0, 1.058, -6.15],
    eyeHeight: 1.58,
    yaw: Math.PI,
    pitch: -0.4,
    onGround: true,
    groundHeight: shipFloor,
    seatPose: {
      pivot: [0, 1.04, -6.62],
      yaw: Math.PI,
      slide: 1,
      turn: 1,
      floorY: 1.058,
      blend: 0.5,
    },
  });
  assert.equal(fp.root.visible, true, 'FirstPersonBody visible during seat stand/sit transition');
  assert.ok(fp.joints[11 * 3 + 2] > 0.0 || fp.joints[3 * 3 + 1] > 0.65, 'turned rise transition moves legs toward cabin');
  assertFiniteObject3D(fp.root, 'FirstPersonBody.seatTransition');

  for (const deployT of [0, .35, .57, .81, 1]) {
    const hands = [-1, 1].map(side => ({
      position: new THREE.Vector3(side * .31, -.05, -.39),
      quaternion: new THREE.Quaternion(),
      morphTargetInfluences: [deployT],
    }));
    fp.update(1 / 60, {
      state: 'skydive', external: true,
      localPos: [0, -1.7, 0], frameOrigin: shipOrigin, frameQuat: shipQuat,
      dive: { deployT, hands },
    });
    assert.ok(fp.joints[1] > 1.45 && fp.joints[1] < 1.85, 'head at harness eye level');
    assert.ok(fp.upper.visible && fp.root.visible);
    assertFiniteObject3D(fp.root, 'parachute deployment');
  }

  fp.setLayer(0);
  fp.setLighting({ indoor: false });
  fp.dispose();
});

// Cleanup shared furniture & materials
if (sharedFurniture) sharedFurniture.dispose();
if (sharedMaterials) sharedMaterials.dispose();

if (failures > 0) {
  console.error(`\n${failures} test(s) failed.`);
  process.exit(1);
} else {
  console.log('\nPASS: all surface world tests passed.');
}
