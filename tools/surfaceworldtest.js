// Pure-Node verification suite for surface outpost & world systems:
//   1. src/surface/furniture.js     — 44 procedural furniture/habitation props & materials
//   2. src/surface/destructibles.js — shattering Voronoi glass panes & Verlet physics props
//   3. src/surface/k9-and-body.js   — SurveyK9, ColonistRig
//   4. src/surface/explorer/        — the player's own body and suit

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { createHabitatMaterials, createHabitatFurniture } from '../src/surface/furniture.js';
import { OutpostDestructibles } from '../src/surface/destructibles.js';
import { SurveyK9, ColonistRig } from '../src/surface/k9-and-body.js';
import { FirstPersonBody } from '../src/surface/explorer/body.js';
import { explorerModel } from '../src/surface/explorer/model.js';
import { Jumper } from '../src/skydive/jumper.js';
import { BEATS } from '../src/skydive/opening.js';
import { PACE } from '../src/locomotion.js';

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
// 3. SurveyK9, ColonistRig & the player's body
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

// The suit and its gloves come as files: hand them over as the page would get them.
const suitBytes = readFileSync(new URL('../assets/explorer/explorer.glb', import.meta.url));
globalThis.fetch = async (path) => new Response(readFileSync(new URL('../assets/explorer/' + path.split('?')[0].split('/').at(-1), import.meta.url)));
const explorer = new FirstPersonBody({ groundHeight: slopedGround });
await explorer.ready;

const suitParts = await explorerModel();
test('Explorer suit: one skeleton, sound weights, and within its budget', () => {
  const sections = [explorer.mesh, explorer.arms, explorer.upper, explorer.pack];
  assert.ok(explorer.loaded && suitBytes.length < 5e6, `suit is ${(suitBytes.length / 1e6).toFixed(2)} MB`);
  assert.ok(explorer.triangles > 1e5 && explorer.triangles < 3.4e5, `${explorer.triangles} triangles`);
  for (const mesh of sections) {
    assert.ok(mesh.isSkinnedMesh && mesh.skeleton === explorer.skeleton && mesh.geometry.index.count > 0);
    const { position, normal, skinWeight, skinIndex } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) {
        const w = skinWeight.getComponent(i, k);
        assert.ok(w >= 0 && skinIndex.getComponent(i, k) < explorer.skeleton.bones.length);
        sum += w;
      }
      const at = Math.hypot(position.getX(i), position.getY(i) - .95, position.getZ(i));
      if (!(Math.abs(sum - 1) < .02 && at < 1.4 && Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < .5)) {
        assert.fail(`${mesh.name} vertex ${i}: weights ${sum}, ${at.toFixed(2)} m from the middle`);
      }
    }
  }
  for (const name of ['lower', 'arms', 'upper', 'pack']) {
    const full = suitParts[name], shade = suitParts[`${name}-shade`], far = suitParts[`${name}-far`];
    assert.ok(far.attributes.position === full.attributes.position && far.attributes.skinWeight === full.attributes.skinWeight, `${name} from afar has its own copy of the vertices`);
    // the shadow's outline is held a little under the cloth, so it needs vertices of its own: few of them
    assert.ok(shade.attributes.position.count < full.attributes.position.count / 5, `the shadow of ${name} keeps ${shade.attributes.position.count} vertices`);
    const [outer, inner] = [full, shade].map(({ attributes: { position } }) => new THREE.Box3().setFromBufferAttribute(position));
    // (in the grooves of a sole, under is out: by as much as it is held in)
    assert.ok(outer.expandByScalar(.004).containsBox(inner), `the shadow of ${name} reaches out of the suit`);
    assert.ok(shade.index.count > 300 && shade.index.count < full.index.count / 5, `${name} casts ${shade.index.count / 3} triangles`);
  }
  // the trousers know how they lie on a bent leg, and nothing else moves with one
  const folds = (g) => { const f = g.attributes.fold; let most = 0; for (let i = 0; i < f.count; i++) most = Math.max(most, Math.abs(f.getW(i))); return most; };
  assert.ok(folds(suitParts.lower) > .2 && folds(suitParts.arms) === 0 && folds(suitParts.pack) === 0, 'only the trousers fold as a leg bends');
  for (const glove of explorer.hands.gloves) {
    const { attributes: { position, skinIndex, skinWeight }, index } = glove.geometry;
    assertFiniteArray(position.array, 'glove');
    assert.ok(index.count / 3 > 8000 && index.count / 3 < 16000, `a glove of ${index.count / 3} triangles`);
    for (let i = 0; i < position.count; i++) {
      let sum = 0;
      for (let k = 0; k < 4; k++) { sum += skinWeight.getComponent(i, k); assert.ok(skinIndex.getComponent(i, k) < glove.skeleton.bones.length); }
      assert.ok(Math.abs(sum - 1) < .02, `glove vertex ${i}: weights ${sum}`);
    }
  }
});

test('Explorer keeps its feet, whatever it does and wherever up is', () => {
  const fp = new FirstPersonBody({ groundHeight: () => 0 });
  const up = new THREE.Vector3(0.31, 0.91, -0.27).normalize(), level = new THREE.Vector3(0, 1, 0);
  const pos = new THREE.Vector3(10, 4, -5), step = new THREE.Vector3();
  const { at } = fp.rig, dt = 1 / 60, was = [0, 1].map(() => new THREE.Vector3());
  let vy = 0, height = 0, slip = 0, counted = 0;
  for (let n = 0; n < 600; n++) {
    const t = n * dt;
    const run = t > 3 && t < 6, jump = Math.abs(t - 6.5) < dt / 2, crouch = t > 8;
    const speed = t < .5 ? 0 : run ? 5.6 : crouch ? 1.2 : 2.1;
    if (jump) vy = 4.2;
    if (vy || height > 0) { vy -= 9.8 * dt; height = Math.max(0, height + vy * dt); if (!height) vy = 0; }
    const velocity = step.set(0, 0, -speed).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(level, up)).clone();
    pos.addScaledVector(velocity, dt);
    fp.update(dt, {
      state: 'walk', pos, up, velocity, yaw: 0, onGround: height === 0, vy, sprint: run, crouch,
      groundHeight: () => -height,
    });
    assertFiniteObject3D(fp.root, `stride at ${t.toFixed(2)} s`);
    for (let i = 0; i < 2; i++) {
      const hip = at.hip[i], knee = at.knee[i], ankle = at.ankle[i];
      assert.ok(ankle.y > -height + .03, `foot ${i} is ${ankle.y.toFixed(3)} m up at ${t.toFixed(2)} s`);
      // ahead of the line from hip to ankle, or the knee is bent backwards
      const k = (knee.y - ankle.y) / (hip.y - ankle.y);
      assert.ok(knee.z < THREE.MathUtils.lerp(ankle.z, hip.z, k) + .015, `knee ${i} turns back at ${t.toFixed(2)} s`);
      const boot = fp.gait.boots[i];
      // flat on the ground, between the heel coming down and leaving it
      const flat = run ? boot.stood > .04 && boot.stood < .09 : boot.stood > .16 && boot.stood < .26;
      if (height === 0 && !boot.swing && flat) { slip += Math.hypot(ankle.x - was[i].x, ankle.z - was[i].z - speed * dt); counted++; }
      was[i].copy(ankle);
    }
  }
  assert.ok(counted > 80 && slip / counted < .002, `${counted} frames: planted feet slide ${(slip / counted * 1000).toFixed(1)} mm a frame`);
  assert.ok(new THREE.Vector3(0, 1, 0).applyQuaternion(fp.root.quaternion).distanceTo(up) < 1e-4, 'the body stands along the local up');
  fp.dispose();
});

// A ship or a berth points anywhere, and tells the body its place and its pace in its own frame.
const aboard = (fp, { frame = new THREE.Quaternion(), pitch = 0, fov = 62, external = false, seconds = 2.4, pace, each }) => {
  const dt = 1 / 60, eye = new THREE.Object3D(), place = new THREE.Vector3(), velocity = new THREE.Vector3(), origin = new THREE.Vector3(2.5, -1.2, -4);
  fp.update(dt, { state: 'fly' });
  for (let n = 0; n < seconds / dt; n++) {
    const t = n * dt;
    const [x, z] = pace(t);
    velocity.x = THREE.MathUtils.damp(velocity.x, x, PACE.response, dt);
    velocity.z = THREE.MathUtils.damp(velocity.z, z, PACE.response, dt);
    place.addScaledVector(velocity, dt);
    fp.update(dt, {
      state: 'shipwalk', external, frameQuat: frame, frameOrigin: origin, localPos: place, velocity, eyeHeight: 1.7,
      yaw: 0, pitch, fov, onGround: true, sprint: true, groundHeight: () => 0,
    });
    eye.position.copy(place).setY(1.7).applyQuaternion(frame).add(origin);
    eye.quaternion.copy(frame).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), pitch));
    each(t, eye);
  }
};

test('Explorer runs aboard as on open ground, whichever way the ship is parked', () => {
  const paces = { ahead: [0, -5.6], back: [0, 4.2], left: [-4.6, 0], right: [4.6, 0] };
  for (const [name, going] of Object.entries(paces)) {
    const joints = [0, 2.1, -1.3, Math.PI].map((turn) => {
      const seen = [], fp = new FirstPersonBody({ groundHeight: () => 0 }), { at } = fp.rig;
      aboard(fp, {
        frame: new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), turn), external: true,
        pace: (t) => (t < .4 ? [0, 0] : going),
        each: (t) => {
          if (t > 1) assert.ok(at.pelvis.y > .74, `running ${name}, the hips are at ${at.pelvis.y.toFixed(2)} m, ${t.toFixed(2)} s, ship turned ${turn}`);
          seen.push(...[at.pelvis, at.head, ...at.knee, ...at.ankle].flatMap((v) => v.toArray()));
        },
      });
      fp.dispose();
      return seen;
    });
    for (const turned of joints.slice(1)) {
      const off = Math.max(...turned.map((v, i) => Math.abs(v - joints[0][i])));
      assert.ok(off < 1e-3, `running ${name} in a turned ship, a joint is ${off.toFixed(3)} m from where it is otherwise`);
    }
  }
  // About turn at a run: a boot left behind lets go, and nobody sits down
  const fp = new FirstPersonBody({ groundHeight: () => 0 }), { at } = fp.rig;
  let low = 9;
  aboard(fp, { external: true, pace: (t) => [0, t < 1.2 ? -5.6 : 4.2], each: (t) => { if (t > 1) low = Math.min(low, at.pelvis.y); } });
  assert.ok(low > .55, `turning about, the hips come down to ${low.toFixed(2)} m`);
  fp.dispose();
});

test('Explorer looking straight down never sees where the suit is open', () => {
  const fp = explorer;
  // The edges of the cloth that the collar and the shoulder caps cover for everyone else
  const open = [];
  for (const mesh of [fp.mesh, fp.arms]) {
    const { position, kind } = mesh.geometry.attributes, index = mesh.geometry.index.array;
    const first = new Map(), same = new Int32Array(position.count), edges = new Map();
    for (let i = 0; i < position.count; i++) {
      const key = [position.getX(i), position.getY(i), position.getZ(i)].map((n) => Math.round(n * 2e4)).join();
      if (!first.has(key)) first.set(key, i);
      same[i] = first.get(key);
    }
    for (let i = 0; i < index.length; i++) {
      const a = same[index[i]], b = same[index[i % 3 === 2 ? i - 2 : i + 1]];
      if (a !== b) { const key = Math.min(a, b) * 1e6 + Math.max(a, b); edges.set(key, (edges.get(key) || 0) + 1); }
    }
    const rim = new Set([...edges].filter(([, n]) => n === 1).flatMap(([key]) => [Math.floor(key / 1e6), key % 1e6]));
    for (const i of rim) if (position.getY(i) > 1.395 && Math.abs(position.getX(i)) < .33 && Math.round(kind.getX(i) * 255) === 9) open.push([mesh, i]);
  }
  assert.ok(open.length > 40, `${open.length} points round the opening`);
  const v = new THREE.Vector3(), inverse = new THREE.Matrix4();
  const frame = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), 2.1);
  const paces = {
    standing: () => [0, 0], running: (t) => (t < .4 ? [0, 0] : [0, -5.6]), stopping: (t) => [0, t < 1.4 ? -5.6 : 0],
    left: () => [-4.6, 0], right: () => [4.6, 0], back: () => [0, 4.2], about: (t) => [0, t < 1.2 ? -5.6 : 4.2],
  };
  for (const fov of [62, 78]) {
    const half = Math.tan(fov * Math.PI / 360);
    for (const [name, pace] of Object.entries(paces)) {
      let n = 0;
      aboard(fp, { frame, fov, pitch: -1.45, pace, each: (t, eye) => {
        if (t < .5 || n++ % 3) return;
        fp.root.updateMatrixWorld(true); fp.skeleton.update(); eye.updateMatrixWorld(true);
        inverse.copy(eye.matrixWorld).invert();
        for (const [mesh, i] of open) {
          v.fromBufferAttribute(mesh.geometry.attributes.position, i);
          mesh.applyBoneTransform(i, v).applyMatrix4(mesh.matrixWorld).applyMatrix4(inverse);
          assert.ok(-v.z < .02 || Math.abs(v.x) > -v.z * half * 2.4 || v.y < v.z * half, `${name}, ${t.toFixed(2)} s, ${fov} degrees: the opening is ${(v.y / (-v.z * half)).toFixed(2)} in the picture`);
        }
      } });
    }
  }
});

test('Explorer across perspectives, cockpit and harness poses', () => {
  const fp = explorer;
  const planetUp = new THREE.Vector3(0.31, 0.91, -0.27).normalize();
  const pos = new THREE.Vector3(10, 4, -5);
  const drawn = (mesh) => mesh.visible && mesh.layers.isEnabled(0);
  fp.update(1 / 60, { state: 'walk', pos, up: planetUp, pitch: -.55 });
  assert.ok(fp.upper.visible && !drawn(fp.upper), 'the camera never sees the inside of its own helmet, the ground has its shadow');
  assert.ok(drawn(fp.arms) && fp.hands.gloves.every(drawn));
  fp.update(1 / 60, { state: 'walk', pos, up: planetUp, external: true, hasScope: true, ads: 1 });
  assert.ok([fp.mesh, fp.arms, fp.upper, fp.pack].every(drawn) && fp.root.visible);
  fp.update(1 / 60, { state: 'walk', pos, up: planetUp, foregroundArms: true });
  assert.ok(!drawn(fp.arms) && !fp.hands.gloves.some(drawn));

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
  const closed = (hand) => hand.pose[5] + hand.pose[6];        // the middle finger's first two joints
  assert.ok(closed(fp.hands.bones[1]) > 1.6, 'right hand grasps the stick');
  assert.ok(closed(fp.hands.bones[0]) < 1.2, 'left hand rests on the keypad');
  const { at } = fp.rig;
  for (const [i, wrist] of at.wrist.entries()) {
    const hand = fp.hands.gloves[i];
    const seal = new THREE.Vector3(0, 0, .022).applyQuaternion(hand.quaternion).add(hand.position);
    assert.ok(seal.distanceTo(wrist) < .001, 'wrist stays attached to the sleeve');
    assert.ok(Math.abs(wrist.x) > .3 && wrist.y > .7 && wrist.y < .9);
  }
  assert.ok(at.pelvis.y > .5 && at.pelvis.y < .72, `seated pelvis height above deck: ${at.pelvis.y}`);
  assert.ok(at.knee[0].z < -.35 && at.knee[0].z > -.65, `seated knee over the edge of the pan: ${at.knee[0].z}`);
  assert.ok(at.ankle[0].y > .05 && at.ankle[0].y < .25, `seated foot by the pedals: ${at.ankle[0].y}`);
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
  assert.ok(at.knee[0].z > 0 || at.pelvis.y > .65, 'turned rise transition moves legs toward cabin');
  assertFiniteObject3D(fp.root, 'FirstPersonBody.seatTransition');

  // Worn under the harness it takes the jumper's pose, eye at the origin, and puts its hands where the jumper's are.
  const jumper = new Jumper(), wrist = new THREE.Vector3();
  for (const external of [true, false]) for (const pull of [-1, BEATS.grip, BEATS.throw, BEATS.stretch, BEATS.slips[1], BEATS.toggles[0], BEATS.toggles[1], 8]) {
    const hanging = pull > BEATS.stretch + .5;
    jumper.update({ pull, time: 2, torso: hanging ? 0 : -1.1, legs: 0, external, brakeLeft: pull > 5 ? 1 : 0, brakeRight: 0, toward: new THREE.Vector3(0, 1, 0) });
    fp.update(1 / 60, {
      state: 'skydive', external, armLayer: 8,
      localPos: [0, -1.7, 0], frameOrigin: shipOrigin, frameQuat: shipQuat,
      dive: jumper,
    });
    const when = `${external ? 'from outside' : 'from the eye'}, ${pull} s after the pull`;
    assert.ok(at.head.y > 1.45 && at.head.y < 1.85, `head at harness eye level ${when}: ${at.head.y}`);
    assert.ok(fp.root.visible && (fp.upper.visible || !external));
    assert.ok(fp.arms.layers.isEnabled(8) && !fp.arms.layers.isEnabled(0), `the arms are drawn with the harness ${when}`);
    if (pull >= BEATS.toggles[1]) for (let i = 0; i < 2; i++) {
      const off = wrist.copy(jumper.grips[i].p).setY(jumper.grips[i].p.y + 1.7).distanceTo(at.wrist[i]);
      assert.ok(off < .02, `hand ${i} is ${(off * 100).toFixed(1)} cm from its loop ${when}`);
    }
    assertFiniteObject3D(fp.root, `under the harness ${when}`);
  }

  fp.setLayer(0);
  fp.setLighting({ indoor: false });
  for (let i = 0; i < 6; i++) fp.update(1 / 60, { state: 'walk', pos, up: planetUp });
  fp.setLighting({ indoor: false, land: new THREE.Color(.8, .84, .88), share: new THREE.Color(8, 8, 8) });
  for (let i = 0; i < 6; i++) fp.update(1 / 60, { state: 'walk', pos, up: planetUp });
  const { share } = fp.light;
  assert.ok(share.value.r > 1 && share.value.r < 4, `stepping onto snow the light from below comes up by degrees: ${share.value.r}`);
  for (let i = 0; i < 240; i++) fp.update(1 / 60, { state: 'walk', pos, up: planetUp });
  assert.ok(share.value.r > 7.9, `and all the way: ${share.value.r}`);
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
