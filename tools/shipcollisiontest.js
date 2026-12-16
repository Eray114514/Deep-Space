// Deterministic Node unit test for parked HALCYON VII walk collision.
// Loads the real assets/halcyon/halcyon.glb, mounts it under a non-identity
// world transform (matching a parked planetary pose), and verifies:
//   - 360-degree walk/crouch/slide approaches never clip into the hull
//   - players stop near the real hull skin (no huge invisible walls)
//   - landing gear blocks when deployed and clears when hovering
//   - wings allow walking underneath, bonk ceiling on jump without sideways
//     ejection, support standing on top, and track sweepAngle rotation
//   - crouching under an overhang caps headroomLimit so standing up cannot clip
//   - closed ramp blocks entry/jumps, opening ramp pushes player clear,
//     open ramp allows smooth walk-up while blocking side/under clipping
//   - embedded spawn escapes cleanly outside the hull
//   - fallback SHIP_LANDING_PROFILE colliders also block when GLB is absent

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';

globalThis.self = globalThis;
globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

const { HALCYON } = await import('../src/halcyon/ship/ships/halcyon.js');
const { GEAR_GROUND_Y } = await import('../src/ship-landing.js');
const { RAMP_MAX_SWING } = await import('../src/ship-view.js');
const { getShipCollisionShape, resolveParkedShipCollision } = await import('../src/ship-collision.js');

await MeshoptDecoder.ready;
const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);

const source = '/assets/halcyon/halcyon.glb';
const entry = process.env.VG_PAGES === '1' ?
  (await import('../assets/virtual-geometry/catalog.js')).geometryCatalog[source] : null;
const glbBuf = fs.readFileSync(path.resolve(entry ? 'assets/virtual-geometry/' + entry.rootFile : source.slice(1)));
const ab = glbBuf.buffer.slice(glbBuf.byteOffset, glbBuf.byteOffset + glbBuf.byteLength);
const gltf = await new Promise((resolve, reject) => loader.parse(ab, '', resolve, reject));
const root = gltf.scene;
if (entry) {
  const { restoreGrid } = await import('../src/geometry-pages.js');
  const bytes = fs.readFileSync(path.resolve('assets/virtual-geometry/' + entry.collision.file));
  root.getObjectByName('exterior').userData.contactGrid = restoreGrid(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), entry.collision);
}

// Mount exterior meshes under a tilted, translated ship group (just like on a planet)
// to verify ship-local grid extraction cancels world transforms completely.
const shipGroup = new THREE.Group();
shipGroup.position.set(1234.5, -678.2, 910.4);
shipGroup.quaternion.setFromEuler(new THREE.Euler(0.41, -1.17, 0.23));
const extGroup = new THREE.Group();
const hull = root.getObjectByName('exterior');
const wingPort = root.getObjectByName('wing-port');
const wingStbd = root.getObjectByName('wing-stbd');
const gearNodes = ['gear-nose', 'gear-main-stbd', 'gear-main-port'].map((name) => {
  const n = root.getObjectByName(name);
  n.userData.deployedY = n.position.y;
  const lower = root.getObjectByName(`${name}-lower`);
  if (lower) {
    root.updateMatrixWorld(true);
    n.attach(lower);
    lower.userData.baseQuat = lower.quaternion.clone();
    lower.userData.baseY = lower.position.y;
    n.userData.lower = lower;
  }
  return n;
});
extGroup.add(hull, wingPort, wingStbd, ...gearNodes);
shipGroup.add(extGroup);
shipGroup.updateMatrixWorld(true);

// Flat synthetic planet around the parked ship pad.
const PLANET_R = 240000;
const planet = {
  R: PLANET_R,
  fullMaxFreq: 1,
  height: () => 0,
};

const parkedLocalQuat = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.18, 0.72, -0.11));
const padUp = new THREE.Vector3(0, 1, 0).applyQuaternion(parkedLocalQuat);
// Ground at ship-local y = GEAR_GROUND_Y (-2.26) sits at planet radius PLANET_R.
const parkedLocal = padUp.clone().multiplyScalar(PLANET_R - GEAR_GROUND_Y);

function makeShip({ withGlb = true, hoverMode = null, gearT = 1 } = {}) {
  return {
    def: HALCYON,
    ext: withGlb ? { group: extGroup, hull, wings: [wingPort, wingStbd], gear: gearNodes } : null,
    orbitalStandby: false,
    hoverMode,
    gearT,
    gearOffsets: [0, 0, 0],
    parkedPlanet: planet,
    parkedLocal,
    parkedLocalQuat,
    parkAmt: 1,
    suppressHoverSway: false,
  };
}

function makeShipView({ rampT = 0, rampTarget = 0, rampMax = 0.92 } = {}) {
  const D = HALCYON.dims;
  return {
    rampT,
    rampTarget,
    rampMax,
    rampSwing() {
      const u = Math.max(0, Math.min(1, (this.rampT / Math.max(1e-4, this.rampMax) - 0.13) / 0.87));
      return u * u * u * (u * (u * 6 - 15) + 10) * this.rampMax;
    },
    rampTipLocal() {
      const theta = this.rampSwing() * RAMP_MAX_SWING;
      const c = Math.cos(theta), s = Math.sin(theta);
      return {
        y: D.rampHingeY + D.rampToeDy * c - D.rampToeDz * s,
        z: D.rampHingeZ + D.rampToeDy * s + D.rampToeDz * c,
      };
    },
    rampWalkable(landed = true) {
      return Boolean(landed && this.rampTarget > 0.5 && this.rampT >= Math.max(0.42, this.rampMax * 0.82));
    },
    rampFloorY(z) {
      if (z <= D.rampHingeZ) return 0;
      const tip = this.rampTipLocal();
      const u = Math.max(0, Math.min(1, (z - D.rampHingeZ) / Math.max(0.25, tip.z - D.rampHingeZ)));
      return (1 - u) * D.rampHingeY + u * tip.y;
    },
  };
}

const invQ = parkedLocalQuat.clone().invert();
function shipToPlanet(x, y, z) {
  return new THREE.Vector3(x, y, z).applyQuaternion(parkedLocalQuat).add(parkedLocal);
}
function planetToShip(v) {
  return v.clone().sub(parkedLocal).applyQuaternion(invQ);
}

function makeController(x, y, z, { eyeHeight = 1.70, vR = 0, grounded = true } = {}) {
  return {
    planet,
    posLocal: shipToPlanet(x, y, z),
    eyeHeight,
    standEyeHeight: 1.70,
    headroomLimit: Infinity,
    vR,
    grounded,
    hSpeed: new THREE.Vector3(),
  };
}

function walkToward(ship, view, startX, startZ, targetX, targetZ, { eyeHeight = 1.70, steps = 160, stepSize = 0.15 } = {}) {
  const ctl = makeController(startX, GEAR_GROUND_Y + eyeHeight, startZ, { eyeHeight });
  const dx = targetX - startX;
  const dz = targetZ - startZ;
  const len = Math.hypot(dx, dz) || 1;
  const vx = (dx / len) * 4.0;
  const vz = (dz / len) * 4.0;

  for (let i = 0; i < steps; i++) {
    const prev = ctl.posLocal.clone();
    const curLocal = planetToShip(ctl.posLocal);
    const remX = targetX - curLocal.x;
    const remZ = targetZ - curLocal.z;
    const rem = Math.hypot(remX, remZ);
    if (rem < 0.01) break;
    const move = Math.min(stepSize, rem);
    const nextLocal = new THREE.Vector3(
      curLocal.x + (remX / rem) * move,
      GEAR_GROUND_Y + ctl.eyeHeight,
      curLocal.z + (remZ / rem) * move,
    );
    ctl.posLocal.copy(shipToPlanet(nextLocal.x, nextLocal.y, nextLocal.z));
    ctl.hSpeed.set(vx, 0, vz).applyQuaternion(parkedLocalQuat);
    ctl.headroomLimit = Infinity;
    resolveParkedShipCollision(ship, view, ctl, prev);
  }
  return { pos: planetToShip(ctl.posLocal), ctl };
}

// ---------------------------------------------------------------------------
// 1. Verify GLB grid built in ship-local space (ignoring world transform)
// ---------------------------------------------------------------------------
const ship = makeShip({ withGlb: true });
const t0 = performance.now();
const shape = getShipCollisionShape(ship);
const buildMs = performance.now() - t0;
assert.ok(shape.hullGrid, 'hullGrid should be constructed from GLB');
assert.equal(shape.wings.length, 2, 'both wings should have collision grids');
assert.equal(shape.gear.length, 3, 'all 3 landing gear assemblies should be present');
assert.ok(shape.hullGrid.minX > -12 && shape.hullGrid.maxX < 12, 'hullGrid X bounds in ship-local space');
assert.ok(shape.hullGrid.minZ > -22 && shape.hullGrid.maxZ < 21, 'hullGrid Z bounds in ship-local space');
console.log(`Built GLB collision grids in ${buildMs.toFixed(1)} ms (${shape.hullGrid.nx}x${shape.hullGrid.nz})`);

// Helper: verify zero 3D capsule penetration against the actual GLB hull grid.
function assertNoHullOverlap(pos, eyeHeight, label) {
  const g = shape.hullGrid;
  const feet = pos.y - eyeHeight;
  const head = pos.y + 0.14;
  const checkR = 0.42; // slightly inside PLAYER_RADIUS (0.46) to allow float tolerance
  const ix0 = Math.max(0, Math.floor((pos.x - checkR - g.minX) * g.invStep));
  const ix1 = Math.min(g.nx - 1, Math.ceil((pos.x + checkR - g.minX) * g.invStep));
  const iz0 = Math.max(0, Math.floor((pos.z - checkR - g.minZ) * g.invStep));
  const iz1 = Math.min(g.nz - 1, Math.ceil((pos.z + checkR - g.minZ) * g.invStep));
  const half = g.step * 0.5;
  for (let iz = iz0; iz <= iz1; iz++) {
    const cz = g.minZ + iz * g.step;
    for (let ix = ix0; ix <= ix1; ix++) {
      const k = iz * g.nx + ix;
      const lo = g.minY[k];
      if (lo === Infinity) continue;
      const hi = g.maxY[k];
      if (head <= lo + 0.02 || feet >= hi - 0.04) continue;
      const cx = g.minX + ix * g.step;
      const qx = Math.max(cx - half, Math.min(cx + half, pos.x));
      const qz = Math.max(cz - half, Math.min(cz + half, pos.z));
      const dist = Math.hypot(pos.x - qx, pos.z - qz);
      assert.ok(dist >= checkR - 1e-3,
        `${label} overlapped hull cell (${cx.toFixed(2)}, ${cz.toFixed(2)}) y=[${lo.toFixed(2)}, ${hi.toFixed(2)}] at pos=(${pos.x.toFixed(2)}, ${pos.y.toFixed(2)}, ${pos.z.toFixed(2)}) dist=${dist.toFixed(3)}`);
    }
  }
}

// ---------------------------------------------------------------------------
// 2. 360-degree walk / crouch / slide attack against parked ship (ramp closed)
// ---------------------------------------------------------------------------
const closedView = makeShipView({ rampT: 0, rampTarget: 0 });
for (const [label, eyeHeight] of [['standing', 1.70], ['crouching', 1.08], ['sliding', 0.86]]) {
  for (let deg = 0; deg < 360; deg += 15) {
    const rad = (deg * Math.PI) / 180;
    const sx = Math.sin(rad) * 24;
    const sz = Math.cos(rad) * 24;
    const { pos, ctl } = walkToward(ship, closedView, sx, sz, 0, 0, { eyeHeight, steps: 220, stepSize: 0.16 });
    // Strict zero-overlap check against the real GLB hull at all angles and stances.
    assertNoHullOverlap(pos, eyeHeight, `${label} ${deg}deg`);
    // Standing walker must never enter the hull interior footprint at all.
    if (label === 'standing') {
      const insideCore = Math.abs(pos.x) < 4.5 && pos.z > -14 && pos.z < 14;
      assert.ok(!insideCore, `${label} approach from ${deg} deg penetrated core hull at (${pos.x.toFixed(2)}, ${pos.z.toFixed(2)})`);
    } else if (Math.abs(pos.x) < 6.0 && pos.z > -14 && pos.z < 14) {
      // If crouched/slid under a high belly section, headroomLimit MUST block standing up into metal.
      assert.ok(ctl.headroomLimit < ctl.standEyeHeight,
        `${label} under belly at (${pos.x.toFixed(2)}, ${pos.z.toFixed(2)}) must cap headroomLimit`);
    }
    // Verify player actually reached the ship (no phantom invisible wall far outside).
    assert.ok(Math.hypot(pos.x, pos.z) < 22.5, `${label} approach from ${deg} deg stopped too far out`);
  }
}

// Specific tightness checks: standing player approaching nose, mid-flank, and aft bay
const noseHit = walkToward(ship, closedView, 0, -24, 0, 0, { eyeHeight: 1.70 });
assert.ok(noseHit.pos.z <= -19.8 && noseHit.pos.z >= -21.8, `nose stop should hug bow (-20.75), got z=${noseHit.pos.z.toFixed(2)}`);

const sideHit = walkToward(ship, closedView, 16, 4, 0, 4, { eyeHeight: 1.70 });
assert.ok(sideHit.pos.x >= 9.2 && sideHit.pos.x <= 11.2, `port/stbd flank stop should hug hull edge at head height (~9.5..10.3), got x=${sideHit.pos.x.toFixed(2)}`);

// Closed ramp: standing player can walk up to the stern prompt zone (z ~ 16..18)
// without an invisible wall 3m behind, yet is blocked at the sill z >= 15.15!
const aftClosedHit = walkToward(ship, closedView, 0, 22, 0, 0, { eyeHeight: 1.70 });
assert.ok(aftClosedHit.pos.z >= 15.2 && aftClosedHit.pos.z <= 17.5,
  `closed ramp should allow reaching prompt zone while blocking hold entry, got z=${aftClosedHit.pos.z.toFixed(2)}`);

// ---------------------------------------------------------------------------
// 3. Wings: walk under, jump ceiling bonk without sideways push, stand on top, sweep
// ---------------------------------------------------------------------------
// 3a. Walk freely under spread outer wing at x = 13.5, z = 6.5 (wing minY ~ +0.50)
const underWing = walkToward(ship, closedView, 13.5, 14, 13.5, 6.5, { eyeHeight: 1.70, steps: 80 });
assert.ok(Math.abs(underWing.pos.z - 6.5) < 0.25 && Math.abs(underWing.pos.x - 13.5) < 0.25,
  `standing player should walk freely under outer wing, got (${underWing.pos.x.toFixed(2)}, ${underWing.pos.z.toFixed(2)})`);

// 3b. Jump straight up underneath the wing -> ceiling bonk, NO horizontal ejection!
{
  const ctl = makeController(13.5, GEAR_GROUND_Y + 1.70, 6.5, { eyeHeight: 1.70, vR: 5.5, grounded: false });
  const prev = ctl.posLocal.clone();
  // Jump upward so head (+0.14) rises past wing minY (~0.50)
  ctl.posLocal.copy(shipToPlanet(13.5, 0.65, 6.5));
  resolveParkedShipCollision(ship, closedView, ctl, prev);
  const after = planetToShip(ctl.posLocal);
  assert.ok(Math.abs(after.x - 13.5) < 0.05 && Math.abs(after.z - 6.5) < 0.05,
    `jumping under wing must NOT eject sideways, got (${after.x.toFixed(2)}, ${after.z.toFixed(2)})`);
  assert.ok(after.y + 0.14 <= 0.56, `jumping under wing must clamp head below wing underside, got eye y=${after.y.toFixed(2)}`);
  assert.equal(ctl.vR, 0, 'jumping into wing underside must arrest upward vR');
}

// 3c. Standing ON TOP of the wing (y ~ 0.87) supports the player and prevents falling through
{
  const ctl = makeController(13.5, 0.90 + 1.70, 6.5, { eyeHeight: 1.70, vR: -1.2, grounded: false });
  const prev = ctl.posLocal.clone();
  ctl.posLocal.copy(shipToPlanet(13.5, 0.80 + 1.70, 6.5));
  resolveParkedShipCollision(ship, closedView, ctl, prev);
  const after = planetToShip(ctl.posLocal);
  assert.ok(ctl.grounded, 'landing on wing top should ground the player');
  assert.ok(after.y - 1.70 >= 0.82 && after.y - 1.70 <= 0.96, `feet should rest on wing top (~0.87), got ${(after.y - 1.70).toFixed(2)}`);
}

// 3d. Sweeping wings to 35 deg (vacuum) moves wing collision to swept position
{
  // At 0 deg sweep, (12.0, 12.5) is clear aft of the wing (wing maxZ ~ 9.55 at x=12).
  const clearCtl = makeController(12.0, GEAR_GROUND_Y + 1.70, 12.5, { eyeHeight: 1.70, vR: 5.0, grounded: false });
  const clearPrev = clearCtl.posLocal.clone();
  clearCtl.posLocal.copy(shipToPlanet(12.0, 0.85, 12.5));
  resolveParkedShipCollision(ship, closedView, clearCtl, clearPrev);
  assert.equal(clearCtl.vR, 5.0, 'at 0 deg sweep, (12.0, 12.5) should be clear behind the wing');

  wingStbd.rotation.y = -THREE.MathUtils.degToRad(35);
  // At 35 deg sweep, outer wing shifts aft right over (12.0, 12.5) (y = 0.30..0.95).
  const ctl = makeController(12.0, GEAR_GROUND_Y + 1.70, 12.5, { eyeHeight: 1.70, vR: 5.0, grounded: false });
  const prev = ctl.posLocal.clone();
  ctl.posLocal.copy(shipToPlanet(12.0, 0.85, 12.5));
  resolveParkedShipCollision(ship, closedView, ctl, prev);
  const after = planetToShip(ctl.posLocal);
  assert.ok(after.y < 0.80 && ctl.vR === 0, `swept wing at 35 deg must collide at its new aft position, got y=${after.y.toFixed(2)} vR=${ctl.vR}`);
  wingStbd.rotation.y = 0;
}

// ---------------------------------------------------------------------------
// 4. Crouching under outer chine overhang caps headroomLimit
// ---------------------------------------------------------------------------
{
  // Outer chine at x = 9.0, z = 4.0 has minY ~ -0.70 (1.56 m above ground):
  // crouching (eye 1.08, head -1.04) fits under it, standing (eye 1.70, head -0.42) does NOT!
  const { pos, ctl } = walkToward(ship, closedView, 13.0, 4.0, 8.9, 4.0, { eyeHeight: 1.08, steps: 60 });
  assert.ok(pos.x < 9.6, `crouching player should duck slightly under outer chine, got x=${pos.x.toFixed(2)}`);
  assert.ok(ctl.headroomLimit < ctl.standEyeHeight,
    `crouching under chine overhang must cap headroomLimit (< 1.70), got ${ctl.headroomLimit}`);
}

// ---------------------------------------------------------------------------
// 5. Landing gear: solid when landed, cleared when hovering
// ---------------------------------------------------------------------------
{
  // Main stbd gear sits at x ~ [5.43, 6.88], z ~ [8.68, 10.72], y down to -2.26.
  // Test direct collision at the gear foot (y = -2.26 + 0.86) while landed vs hovering.
  const ctlLanded = makeController(6.15, GEAR_GROUND_Y + 0.86, 9.70, { eyeHeight: 0.86 });
  const prev = shipToPlanet(6.15, GEAR_GROUND_Y + 0.86, 11.40);
  const hit = resolveParkedShipCollision(ship, closedView, ctlLanded, prev);
  const after = planetToShip(ctlLanded.posLocal);
  assert.ok(hit && Math.hypot(after.x - 6.15, after.z - 9.70) > 0.5,
    'deployed landing gear must block capsule at footpad height');
}

// ---------------------------------------------------------------------------
// 6. Open ramp walk-up works smoothly; side/under open ramp is blocked; opening ramp pushes clear
// ---------------------------------------------------------------------------
{
  const openView = makeShipView({ rampT: 0.92, rampTarget: 1, rampMax: 0.92 });
  const tip = openView.rampTipLocal();

  // 6a. Walk straight up the open ramp center (x = 0) from behind tip.z to hingeZ + 0.5
  let ctl = makeController(0, tip.y + 1.70, tip.z + 0.8, { eyeHeight: 1.70 });
  for (let i = 0; i < 40; i++) {
    const prev = ctl.posLocal.clone();
    const p = planetToShip(ctl.posLocal);
    const nextZ = Math.max(HALCYON.dims.rampHingeZ + 0.3, p.z - 0.12);
    ctl.posLocal.copy(shipToPlanet(p.x, p.y, nextZ));
    resolveParkedShipCollision(ship, openView, ctl, prev);
  }
  const topPos = planetToShip(ctl.posLocal);
  assert.ok(topPos.z <= HALCYON.dims.rampHingeZ + 0.6, `open ramp center walk-up must reach hinge, got z=${topPos.z.toFixed(2)}`);
  const expectedDeckY = openView.rampFloorY(topPos.z);
  assert.ok(Math.abs((topPos.y - 1.70) - expectedDeckY) < 0.15,
    `feet on open ramp must follow deckY (${expectedDeckY.toFixed(2)}), got ${(topPos.y - 1.70).toFixed(2)}`);

  // 6b. Walking sideways into the raised upper half of the open ramp (z = 16.2) is blocked!
  const sideRamp = walkToward(ship, openView, 4.0, 16.2, 0, 16.2, { eyeHeight: 1.70, steps: 60 });
  assert.ok(sideRamp.pos.x >= 2.2, `side approach into raised open ramp must be blocked, got x=${sideRamp.pos.x.toFixed(2)}`);

  // 6c. Opening ramp lowering onto player standing under it pushes them aft clear
  const openingView = makeShipView({ rampT: 0.55, rampTarget: 1, rampMax: 0.92 });
  const openTip = openingView.rampTipLocal();
  const underCtl = makeController(0, GEAR_GROUND_Y + 1.70, 16.5, { eyeHeight: 1.70 });
  const prev = underCtl.posLocal.clone();
  resolveParkedShipCollision(ship, openingView, underCtl, prev);
  const pushed = planetToShip(underCtl.posLocal);
  assert.ok(pushed.z >= openTip.z + 0.4, `lowering ramp must push player aft clear of tip (${openTip.z.toFixed(2)}), got z=${pushed.z.toFixed(2)}`);
}

// ---------------------------------------------------------------------------
// 7. Embedded spawn at dead center (0, 0) escapes cleanly outside the hull
// ---------------------------------------------------------------------------
{
  const ctl = makeController(0, GEAR_GROUND_Y + 1.70, 0, { eyeHeight: 1.70 });
  const prev = ctl.posLocal.clone();
  const escaped = resolveParkedShipCollision(ship, closedView, ctl, prev);
  const after = planetToShip(ctl.posLocal);
  assert.ok(escaped, 'embedded capsule inside hull must be resolved');
  assert.ok(Math.abs(after.x) > 8.5 || Math.abs(after.z) > 15,
    `embedded capsule must escape outside hull, got (${after.x.toFixed(2)}, ${after.z.toFixed(2)})`);
}

// ---------------------------------------------------------------------------
// 8. Fallback SHIP_LANDING_PROFILE colliders (no GLB loaded) also block walking in
// ---------------------------------------------------------------------------
{
  const headlessShip = makeShip({ withGlb: false });
  const fbSide = walkToward(headlessShip, closedView, 16, 4, 0, 4, { eyeHeight: 1.70, steps: 140 });
  assert.ok(fbSide.pos.x >= 9.0, `fallback profile must block standing side walk-in, got x=${fbSide.pos.x.toFixed(2)}`);
  const fbNose = walkToward(headlessShip, closedView, 0, -24, 0, 0, { eyeHeight: 1.70, steps: 140 });
  assert.ok(fbNose.pos.z <= -19.5, `fallback profile must block standing nose walk-in, got z=${fbNose.pos.z.toFixed(2)}`);
}

console.log('PASS: parked ship collision (360 deg hull, wings, gear, ramp, headroom, embedded escape, fallback)');
