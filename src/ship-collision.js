// Parked-ship capsule collision in ship-local space.
//
// Builds a compact 2.5D height-interval grid lazily from the loaded HALCYON VII
// exterior meshes (hull + articulated wings), combines it with deployed landing
// gear struts and the articulated aft cargo ramp, and resolves walking capsules
// with smooth wall sliding, walkable top surfaces, overhead headroom/crouch
// capping, and seamless open-ramp boarding.

import * as THREE from 'three';
import { GEAR_GROUND_Y, GEAR_PADS } from './ship-landing.js';
import { RAMP_MAX_SWING, RAMP_RUNOUT, rampWalkHalfWidth } from './ship-view.js';
import { SHIP_LANDING_PROFILE } from './effects.js';

const GRID_STEP = 0.25;
const PLAYER_RADIUS = 0.46;
const HEAD_CLEARANCE = 0.14;
const MIN_CROUCH_CLEARANCE = 0.96;
const MAX_SUBSTEP_DIST = 0.18;
const MAX_RELAX_ITERS = 6;
const FLOOR_STEP_TOL = 0.24;
const FLOOR_SNAP_BELOW = 0.28;
const CEILING_ENTRY_TOL = 0.14;
const MANTLE_REACH = 1.12;
const GEAR_FOOT_FLOOR_PAD = 0.55;

const _invQuat = new THREE.Quaternion();
const _curr = new THREE.Vector3();
const _prev = new THREE.Vector3();
const _velLocal = new THREE.Vector3();
const _upDir = new THREE.Vector3();
const _mat = new THREE.Matrix4();
const _invRoot = new THREE.Matrix4();
const _box = new THREE.Box3();
const _v = new THREE.Vector3();

function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

// Rasterize all triangles of `node` into a 2D (x, z) -> [minY, maxY] grid.
// When `localToNode` is true, vertices are transformed into `node`'s own local
// frame so articulated parts (like sweeping wings) can be queried by inverse-
// rotating the player position without rebuilding the grid.
export function buildHeightGrid(node, { step = GRID_STEP, localToNode = false, relativeTo = null, pad = 0.5 } = {}) {
  if (!node) return null;
  const ref = localToNode ? node : (relativeTo || node);
  ref.updateMatrixWorld(true);
  node.updateMatrixWorld(true);
  _invRoot.copy(ref.matrixWorld).invert();

  // First pass: measure tight XZ bounds in grid space.
  let bMinX = Infinity, bMaxX = -Infinity;
  let bMinZ = Infinity, bMaxZ = -Infinity;
  let meshCount = 0;

  node.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const pos = obj.geometry.getAttribute('position');
    if (!pos || pos.count === 0) return;
    meshCount++;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    _mat.multiplyMatrices(_invRoot, obj.matrixWorld);
    _box.copy(obj.geometry.boundingBox).applyMatrix4(_mat);
    if (_box.min.x < bMinX) bMinX = _box.min.x;
    if (_box.max.x > bMaxX) bMaxX = _box.max.x;
    if (_box.min.z < bMinZ) bMinZ = _box.min.z;
    if (_box.max.z > bMaxZ) bMaxZ = _box.max.z;
  });

  if (!meshCount || !Number.isFinite(bMinX)) return null;

  const minX = Math.floor((bMinX - pad) / step) * step;
  const maxX = Math.ceil((bMaxX + pad) / step) * step;
  const minZ = Math.floor((bMinZ - pad) / step) * step;
  const maxZ = Math.ceil((bMaxZ + pad) / step) * step;
  const nx = Math.round((maxX - minX) / step) + 1;
  const nz = Math.round((maxZ - minZ) / step) + 1;
  const minY = new Float32Array(nx * nz);
  const maxY = new Float32Array(nx * nz);
  minY.fill(Infinity);
  maxY.fill(-Infinity);

  const invStep = 1 / step;
  const markCell = (ix, iz, lo, hi) => {
    if (ix < 0 || ix >= nx || iz < 0 || iz >= nz) return;
    const k = iz * nx + ix;
    if (lo < minY[k]) minY[k] = lo;
    if (hi > maxY[k]) maxY[k] = hi;
  };

  node.traverse((obj) => {
    if (!obj.isMesh || !obj.geometry) return;
    const g = obj.geometry;
    const pos = g.getAttribute('position');
    if (!pos || pos.count < 3) return;
    const idx = g.index;
    const idxArr = idx ? idx.array : null;
    const posArr = pos.array;
    const stride = pos.itemSize || 3;
    const count = idx ? idx.count : pos.count;
    _mat.multiplyMatrices(_invRoot, obj.matrixWorld);
    const e = _mat.elements;
    const isIdentity =
      Math.abs(e[0] - 1) < 1e-6 && Math.abs(e[5] - 1) < 1e-6 && Math.abs(e[10] - 1) < 1e-6 &&
      Math.abs(e[1]) < 1e-6 && Math.abs(e[2]) < 1e-6 && Math.abs(e[4]) < 1e-6 &&
      Math.abs(e[6]) < 1e-6 && Math.abs(e[8]) < 1e-6 && Math.abs(e[9]) < 1e-6 &&
      Math.abs(e[12]) < 1e-6 && Math.abs(e[13]) < 1e-6 && Math.abs(e[14]) < 1e-6;
    const m00 = e[0], m01 = e[4], m02 = e[8], m03 = e[12];
    const m10 = e[1], m11 = e[5], m12 = e[9], m13 = e[13];
    const m20 = e[2], m21 = e[6], m22 = e[10], m23 = e[14];

    for (let i = 0; i < count; i += 3) {
      const i0 = (idxArr ? idxArr[i] : i) * stride;
      const i1 = (idxArr ? idxArr[i + 1] : i + 1) * stride;
      const i2 = (idxArr ? idxArr[i + 2] : i + 2) * stride;
      let ax = posArr[i0], ay = posArr[i0 + 1], az = posArr[i0 + 2];
      let bx = posArr[i1], by = posArr[i1 + 1], bz = posArr[i1 + 2];
      let cx = posArr[i2], cy = posArr[i2 + 1], cz = posArr[i2 + 2];
      if (!isIdentity) {
        const tax = m00 * ax + m01 * ay + m02 * az + m03;
        const tay = m10 * ax + m11 * ay + m12 * az + m13;
        const taz = m20 * ax + m21 * ay + m22 * az + m23;
        ax = tax; ay = tay; az = taz;
        const tbx = m00 * bx + m01 * by + m02 * bz + m03;
        const tby = m10 * bx + m11 * by + m12 * bz + m13;
        const tbz = m20 * bx + m21 * by + m22 * bz + m23;
        bx = tbx; by = tby; bz = tbz;
        const tcx = m00 * cx + m01 * cy + m02 * cz + m03;
        const tcy = m10 * cx + m11 * cy + m12 * cz + m13;
        const tcz = m20 * cx + m21 * cy + m22 * cz + m23;
        cx = tcx; cy = tcy; cz = tcz;
      }

      const tMinX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
      const tMaxX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
      const tMinZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
      const tMaxZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
      const triMinY = ay < by ? (ay < cy ? ay : cy) : (by < cy ? by : cy);
      const triMaxY = ay > by ? (ay > cy ? ay : cy) : (by > cy ? by : cy);

      const ix0 = Math.max(0, Math.floor((tMinX - minX) * invStep));
      const ix1 = Math.min(nx - 1, Math.ceil((tMaxX - minX) * invStep));
      const iz0 = Math.max(0, Math.floor((tMinZ - minZ) * invStep));
      const iz1 = Math.min(nz - 1, Math.ceil((tMaxZ - minZ) * invStep));

      // Fast path for tiny bevel/detail triangles fitting inside a single cell.
      if (ix0 === ix1 && iz0 === iz1) {
        const k = iz0 * nx + ix0;
        if (triMinY < minY[k]) minY[k] = triMinY;
        if (triMaxY > maxY[k]) maxY[k] = triMaxY;
        continue;
      }

      // Always mark the three vertex cells so thin edges never vanish.
      markCell(Math.round((ax - minX) * invStep), Math.round((az - minZ) * invStep), ay, ay);
      markCell(Math.round((bx - minX) * invStep), Math.round((bz - minZ) * invStep), by, by);
      markCell(Math.round((cx - minX) * invStep), Math.round((cz - minZ) * invStep), cy, cy);

      const denom = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
      if (Math.abs(denom) < 1e-6) {
        // Near-vertical triangle: sample along the longest XZ span.
        const steps = Math.max(ix1 - ix0, iz1 - iz0, 1);
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const sx = ax + (bx - ax) * t;
          const sz = az + (bz - az) * t;
          markCell(Math.round((sx - minX) * invStep), Math.round((sz - minZ) * invStep), triMinY, triMaxY);
          const sx2 = ax + (cx - ax) * t;
          const sz2 = az + (cz - az) * t;
          markCell(Math.round((sx2 - minX) * invStep), Math.round((sz2 - minZ) * invStep), triMinY, triMaxY);
        }
        continue;
      }

      const invDenom = 1 / denom;
      for (let iz = iz0; iz <= iz1; iz++) {
        const pz = minZ + iz * step;
        const rowOff = iz * nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = minX + ix * step;
          const w0 = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) * invDenom;
          if (w0 < -0.025) continue;
          const w1 = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) * invDenom;
          if (w1 < -0.025) continue;
          const w2 = 1 - w0 - w1;
          if (w2 < -0.025) continue;
          const py = clamp(w0 * ay + w1 * by + w2 * cy, triMinY, triMaxY);
          const k = rowOff + ix;
          if (py < minY[k]) minY[k] = py;
          if (py > maxY[k]) maxY[k] = py;
        }
      }
    }
  });

  // Patch any isolated 1-cell pinhole surrounded by 4 solid cardinal neighbors.
  for (let iz = 1; iz < nz - 1; iz++) {
    const rowOff = iz * nx;
    for (let ix = 1; ix < nx - 1; ix++) {
      const k = rowOff + ix;
      if (minY[k] < Infinity) continue;
      const l = minY[k - 1], r = minY[k + 1], u = minY[k - nx], d = minY[k + nx];
      if (l < Infinity && r < Infinity && u < Infinity && d < Infinity) {
        minY[k] = Math.min(l, r, u, d);
        maxY[k] = Math.max(maxY[k - 1], maxY[k + 1], maxY[k - nx], maxY[k + nx]);
      }
    }
  }

  bridgeGrooves(minY, nx, nz, Math.ceil(2 * PLAYER_RADIUS / step));

  return { minX, minZ, maxX, maxZ, step, invStep, nx, nz, minY, maxY };
}

// Nobody fits into a groove narrower than their body, yet a crouching walker
// whose head just clears it slips in and sticks between its sides. Level such
// grooves in the underside with the higher side. `span` is in cells.
function bridgeGrooves(minY, nx, nz, span) {
  const low = minY.slice();
  const lowest = (k, d, n) => { let y = Infinity; for (let i = 1; i <= n; i++) y = Math.min(y, low[k + d * i]); return y; };
  for (let iz = span; iz < nz - span; iz++) {
    for (let ix = span; ix < nx - span; ix++) {
      const k = iz * nx + ix;
      if (low[k] === Infinity) continue;
      for (const d of [1, nx]) {
        for (let i = 1; i < span; i++) minY[k] = Math.min(minY[k], Math.max(lowest(k, -d, i), lowest(k, d, span - i)));
      }
    }
  }
}

function buildGearColliders(ext) {
  const specs = [
    { idx: 0, x0: GEAR_PADS[0][0] - 0.75, x1: GEAR_PADS[0][0] + 0.75, z0: GEAR_PADS[0][1] - 1.05, z1: GEAR_PADS[0][1] + 1.05, maxY: -0.45 },
    { idx: 1, x0: GEAR_PADS[1][0] - 0.75, x1: GEAR_PADS[1][0] + 0.75, z0: GEAR_PADS[1][1] - 1.05, z1: GEAR_PADS[1][1] + 1.05, maxY: -0.25 },
    { idx: 2, x0: GEAR_PADS[2][0] - 0.75, x1: GEAR_PADS[2][0] + 0.75, z0: GEAR_PADS[2][1] - 1.05, z1: GEAR_PADS[2][1] + 1.05, maxY: -0.25 },
  ];
  if (!ext?.gear?.length) return specs;
  // Refine gear XZ bounds in ship-local space (relative to ext.group) from the GLB meshes.
  const ref = ext.group || null;
  if (ref) {
    ref.updateMatrixWorld(true);
    _invRoot.copy(ref.matrixWorld).invert();
  } else {
    _invRoot.identity();
  }
  const out = [];
  for (let i = 0; i < Math.min(3, ext.gear.length); i++) {
    const leg = ext.gear[i];
    const fallback = specs[i];
    if (!leg) { out.push(fallback); continue; }
    // Measure gear bounds in deployed orientation (rotation = 0, deployedY).
    const savedRotX = leg.rotation.x, savedRotY = leg.rotation.y, savedRotZ = leg.rotation.z;
    const savedY = leg.position.y;
    const lower = leg.userData?.lower;
    const savedLowRot = lower ? lower.rotation.clone() : null;
    const savedLowY = lower ? lower.position.y : 0;
    leg.rotation.set(0, 0, 0);
    if (leg.userData?.deployedY !== undefined) leg.position.y = leg.userData.deployedY;
    if (lower) {
      if (lower.userData?.baseQuat) lower.quaternion.copy(lower.userData.baseQuat);
      if (lower.userData?.baseY !== undefined) lower.position.y = lower.userData.baseY;
    }
    leg.updateMatrixWorld(true);
    _box.makeEmpty();
    leg.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry) return;
      if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
      _mat.multiplyMatrices(_invRoot, obj.matrixWorld);
      const bb = obj.geometry.boundingBox;
      for (let corner = 0; corner < 8; corner++) {
        _v.set(
          corner & 1 ? bb.max.x : bb.min.x,
          corner & 2 ? bb.max.y : bb.min.y,
          corner & 4 ? bb.max.z : bb.min.z,
        ).applyMatrix4(_mat);
        _box.expandByPoint(_v);
      }
    });
    leg.rotation.set(savedRotX, savedRotY, savedRotZ);
    leg.position.y = savedY;
    if (lower) {
      lower.rotation.copy(savedLowRot);
      lower.position.y = savedLowY;
    }
    leg.updateMatrixWorld(true);
    if (_box.isEmpty()) {
      out.push(fallback);
    } else {
      out.push({
        idx: i,
        x0: _box.min.x,
        x1: _box.max.x,
        z0: _box.min.z,
        z1: _box.max.z,
        maxY: _box.max.y,
      });
    }
  }
  return out;
}

/**
 * Lazily build and cache the exact collision representation for a Ship instance
 * from its assembled GLB exterior meshes. Falls back to SHIP_LANDING_PROFILE
 * when no GLB hull is present (e.g. headless test doubles).
 */
export function getShipCollisionShape(ship) {
  const hullNode = ship?.ext?.hull || null;
  if (ship?._collisionShape && ship._collisionShape.hullNode === hullNode) {
    return ship._collisionShape;
  }
  const hullGrid = hullNode?.userData?.contactGrid ??
    (hullNode ? buildHeightGrid(hullNode, { step: GRID_STEP, relativeTo: ship.ext?.group || hullNode }) : null);
  const wings = [];
  if (hullGrid && Array.isArray(ship.ext?.wings)) {
    for (const wing of ship.ext.wings) {
      const grid = buildHeightGrid(wing, { step: GRID_STEP, localToNode: true, pad: 0.4 });
      if (grid) {
        wings.push({
          node: wing,
          pivotX: wing.position.x,
          pivotY: wing.position.y,
          pivotZ: wing.position.z,
          grid,
        });
      }
    }
  }
  const gear = buildGearColliders(ship?.ext);
  const shape = {
    hullNode,
    hullGrid,
    wings,
    gear,
    fallbackBoxes: SHIP_LANDING_PROFILE.colliders.map((c) => ({
      x0: c.center[0] - c.half[0],
      x1: c.center[0] + c.half[0],
      y0: c.center[1] - c.half[1],
      y1: c.center[1] + c.half[1],
      z0: c.center[2] - c.half[2],
      z1: c.center[2] + c.half[2],
    })),
  };
  if (ship) ship._collisionShape = shape;
  return shape;
}

// Reusable scratch array of active solid boxes/cells for the current query.
// Each entry: { x0, x1, z0, z1, minY, maxY, wingAngle, pivotX, pivotZ }
// For wing cells (wingAngle !== 0), (x0..z1) are in wing-local coordinates.
const _activeSolids = [];

function pushSolid(pool, count, x0, x1, z0, z1, minY, maxY, isWing = false, cosA = 1, sinA = 0, pivotX = 0, pivotZ = 0) {
  let item = pool[count];
  if (!item) {
    item = { x0: 0, x1: 0, z0: 0, z1: 0, minY: 0, maxY: 0, isWing: false, cosA: 1, sinA: 0, pivotX: 0, pivotZ: 0 };
    pool[count] = item;
  }
  item.x0 = x0; item.x1 = x1; item.z0 = z0; item.z1 = z1;
  item.minY = minY; item.maxY = maxY;
  item.isWing = isWing;
  item.cosA = cosA; item.sinA = sinA;
  item.pivotX = pivotX; item.pivotZ = pivotZ;
  return count + 1;
}

// Gather all ship solid cells/boxes within horizontal distance `queryRad` of `(qx, qz)`.
function gatherSolids(shape, ship, shipView, qx, qz, queryRad, { rampOpen, onOpenRamp, rampTip }) {
  let count = 0;
  const halfCell = (shape.hullGrid?.step ?? GRID_STEP) * 0.5;

  // 1. Main hull (GLB grid or analytical fallback)
  if (shape.hullGrid) {
    const g = shape.hullGrid;
    if (qx + queryRad >= g.minX && qx - queryRad <= g.maxX
        && qz + queryRad >= g.minZ && qz - queryRad <= g.maxZ) {
      const ix0 = Math.max(0, Math.floor((qx - queryRad - g.minX) * g.invStep));
      const ix1 = Math.min(g.nx - 1, Math.ceil((qx + queryRad - g.minX) * g.invStep));
      const iz0 = Math.max(0, Math.floor((qz - queryRad - g.minZ) * g.invStep));
      const iz1 = Math.min(g.nz - 1, Math.ceil((qz + queryRad - g.minZ) * g.invStep));
      for (let iz = iz0; iz <= iz1; iz++) {
        const cz = g.minZ + iz * g.step;
        const rowOff = iz * g.nx;
        for (let ix = ix0; ix <= ix1; ix++) {
          const k = rowOff + ix;
          const lo = g.minY[k];
          if (lo === Infinity) continue;
          const cx = g.minX + ix * g.step;
          count = pushSolid(_activeSolids, count,
            cx - halfCell, cx + halfCell, cz - halfCell, cz + halfCell,
            lo, g.maxY[k]);
        }
      }
    }
  } else {
    for (let i = 0; i < shape.fallbackBoxes.length; i++) {
      const b = shape.fallbackBoxes[i];
      if (qx + queryRad < b.x0 || qx - queryRad > b.x1 || qz + queryRad < b.z0 || qz - queryRad > b.z1) continue;
      count = pushSolid(_activeSolids, count, b.x0, b.x1, b.z0, b.z1, b.y0, b.y1);
    }
  }

  // 2. Articulated wings (transformed dynamically by current wing.rotation.y)
  for (let w = 0; w < shape.wings.length; w++) {
    const wing = shape.wings[w];
    const g = wing.grid;
    const angle = wing.node.rotation.y || 0;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const dx = qx - wing.pivotX;
    const dz = qz - wing.pivotZ;
    // Ship-local -> wing-local (inverse rotateY(angle))
    const wx = dx * cosA - dz * sinA;
    const wz = dx * sinA + dz * cosA;
    if (wx + queryRad < g.minX || wx - queryRad > g.maxX
        || wz + queryRad < g.minZ || wz - queryRad > g.maxZ) continue;
    const wh = g.step * 0.5;
    const ix0 = Math.max(0, Math.floor((wx - queryRad - g.minX) * g.invStep));
    const ix1 = Math.min(g.nx - 1, Math.ceil((wx + queryRad - g.minX) * g.invStep));
    const iz0 = Math.max(0, Math.floor((wz - queryRad - g.minZ) * g.invStep));
    const iz1 = Math.min(g.nz - 1, Math.ceil((wz + queryRad - g.minZ) * g.invStep));
    for (let iz = iz0; iz <= iz1; iz++) {
      const cz = g.minZ + iz * g.step;
      const rowOff = iz * g.nx;
      for (let ix = ix0; ix <= ix1; ix++) {
        const k = rowOff + ix;
        const lo = g.minY[k];
        if (lo === Infinity) continue;
        const cx = g.minX + ix * g.step;
        count = pushSolid(_activeSolids, count,
          cx - wh, cx + wh, cz - wh, cz + wh,
          lo + wing.pivotY, g.maxY[k] + wing.pivotY, true, cosA, sinA, wing.pivotX, wing.pivotZ);
      }
    }
  }

  // 3. Deployed landing gear (active when landed on ground, retracted in hover)
  const gearDeployed = !ship.hoverMode && (ship.gearT ?? 1) > 0.25;
  if (gearDeployed) {
    for (let i = 0; i < shape.gear.length; i++) {
      const g = shape.gear[i];
      if (qx + queryRad < g.x0 || qx - queryRad > g.x1 || qz + queryRad < g.z0 || qz - queryRad > g.z1) continue;
      const padOff = ship.gearOffsets?.[g.idx] || 0;
      const minY = GEAR_GROUND_Y + padOff - GEAR_FOOT_FLOOR_PAD;
      count = pushSolid(_activeSolids, count, g.x0, g.x1, g.z0, g.z1, minY, g.maxY);
    }
  }

  // 4. Aft cargo ramp slab (when closed/animating, or when walking outside an open ramp)
  const D = ship.def?.dims;
  const hingeZ = D?.rampHingeZ ?? 15.15;
  const hingeY = D?.rampHingeY ?? -0.06;
  const rootHalfW = D?.rampHalfW ?? 2.18;
  const tipHalfW = D?.rampTipHalfW ?? 2.38;
  const bulge = D?.rampBulge ?? 0.32;
  const thick = D?.rampThickness ?? 0.036;

  if (!onOpenRamp) {
    const tipZ = rampTip.z;
    const tipY = rampTip.y;
    const zEnd = rampOpen ? Math.max(hingeZ + 0.1, tipZ - 0.18) : tipZ;
    if (Math.abs(qx) <= tipHalfW + queryRad && qz + queryRad >= hingeZ && qz - queryRad <= zEnd) {
      const zSpan = Math.max(0.25, tipZ - hingeZ);
      const segs = 8;
      const segLen = (zEnd - hingeZ) / segs;
      for (let s = 0; s < segs; s++) {
        const sz0 = hingeZ + s * segLen;
        const sz1 = sz0 + segLen;
        if (qz + queryRad < sz0 || qz - queryRad > sz1) continue;
        const uMid = clamp(((sz0 + sz1) * 0.5 - hingeZ) / zSpan, 0, 1);
        const hw = rootHalfW + (tipHalfW - rootHalfW) * uMid;
        const u0 = clamp((sz0 - hingeZ) / zSpan, 0, 1);
        const u1 = clamp((sz1 - hingeZ) / zSpan, 0, 1);
        const y0 = hingeY + (tipY - hingeY) * u0;
        const y1 = hingeY + (tipY - hingeY) * u1;
        const slabThick = thick + bulge * Math.sin(Math.PI * uMid) + 0.08;
        const topY = Math.max(y0, y1) + 0.04;
        // When open (and player is beside/under the ramp), seal down to ground
        // under the raised ramp wedge so nobody can crawl under the hinge into the belly.
        const botY = rampOpen && sz1 < tipZ - 0.45
          ? GEAR_GROUND_Y - GEAR_FOOT_FLOOR_PAD
          : Math.min(y0, y1) - slabThick;
        count = pushSolid(_activeSolids, count, -hw, hw, sz0, sz1, botY, topY);
      }
    }
  }

  return count;
}

// A vehicle queries the two large grids directly. Give it the same gear and
// ramp, including the last bit of the toe a walker steps through to board.
export function shipAttachments(shape, ship, rampTip, out) {
  const count = gatherSolids({ gear: shape.gear, wings: [], fallbackBoxes: shape.hullGrid ? [] : shape.fallbackBoxes },
    ship, null, 0, 0, 32, { rampOpen: false, onOpenRamp: false, rampTip });
  for (let i = 0; i < count; i++) Object.assign(out[i] ??= {}, _activeSolids[i]);
  out.length = count;
}

// Compute distance & push vector from circle (px, pz, radius) to solid box `s`.
// Writes { overlap, pen, nx, nz, embedded } into `out`.
const _hit = { overlap: false, pen: 0, nx: 0, nz: 0, embedded: false };

function testCircleSolid(px, pz, radius, s, out = _hit) {
  let lx = px, lz = pz;
  if (s.isWing) {
    const dx = px - s.pivotX;
    const dz = pz - s.pivotZ;
    lx = dx * s.cosA - dz * s.sinA;
    lz = dx * s.sinA + dz * s.cosA;
  }
  const qx = clamp(lx, s.x0, s.x1);
  const qz = clamp(lz, s.z0, s.z1);
  const dx = lx - qx;
  const dz = lz - qz;
  const d2 = dx * dx + dz * dz;
  if (d2 >= radius * radius) {
    out.overlap = false;
    out.pen = 0;
    out.embedded = false;
    return false;
  }
  out.overlap = true;
  let nx, nz, pen;
  if (d2 > 1e-10) {
    const d = Math.sqrt(d2);
    nx = dx / d;
    nz = dz / d;
    pen = radius - d;
    out.embedded = false;
  } else {
    // Center is inside the box: push out along the shortest axis.
    const dLeft = lx - s.x0;
    const dRight = s.x1 - lx;
    const dBack = lz - s.z0;
    const dFront = s.z1 - lz;
    const m = Math.min(dLeft, dRight, dBack, dFront);
    if (m === dLeft) { nx = -1; nz = 0; }
    else if (m === dRight) { nx = 1; nz = 0; }
    else if (m === dBack) { nx = 0; nz = -1; }
    else { nx = 0; nz = 1; }
    pen = radius + m;
    out.embedded = true;
  }
  if (s.isWing) {
    // Rotate normal back from wing-local to ship-local (rotateY(+angle))
    const wnx = nx * s.cosA + nz * s.sinA;
    const wnz = -nx * s.sinA + nz * s.cosA;
    out.nx = wnx;
    out.nz = wnz;
  } else {
    out.nx = nx;
    out.nz = nz;
  }
  out.pen = pen;
  return true;
}

// Check whether any solid overlaps `(px, pz, radius)` in vertical range `[loY, hiY]`.
function hasSolidInRange(shape, ship, shipView, px, pz, radius, loY, hiY, rampCtx) {
  const count = gatherSolids(shape, ship, shipView, px, pz, radius + 0.1, rampCtx);
  for (let i = 0; i < count; i++) {
    const s = _activeSolids[i];
    if (hiY <= s.minY || loY >= s.maxY) continue;
    if (testCircleSolid(px, pz, radius, s)) return true;
  }
  return false;
}

// Emergency exterior escape if a teleport/spawn dropped the capsule center deep
// inside the solid hull. Searches outward along 16 rays to find the nearest clear spot.
function escapeEmbedded(shape, ship, shipView, x, z, feet, head, radius, rampCtx) {
  let bestDist = Infinity;
  let bestX = x, bestZ = z;
  const maxReach = 12.0;
  const step = 0.35;
  for (let a = 0; a < 16; a++) {
    const ang = (a / 16) * Math.PI * 2;
    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    for (let dist = step; dist <= maxReach; dist += step) {
      if (dist >= bestDist) break;
      const tx = x + dx * dist;
      const tz = z + dz * dist;
      if (!hasSolidInRange(shape, ship, shipView, tx, tz, radius, feet, head, rampCtx)) {
        bestDist = dist;
        bestX = tx;
        bestZ = tz;
        break;
      }
    }
  }
  return { x: bestX, z: bestZ, found: bestDist < Infinity };
}

/**
 * Resolve walking collision against the parked HALCYON VII hull, wings,
 * deployed landing gear, and aft cargo ramp.
 */
export function resolveParkedShipCollision(ship, shipView, controller, previousPosition, { recallInFlight = false } = {}) {
  if (recallInFlight || ship.orbitalStandby
      || controller.planet !== ship.parkedPlanet || !ship.parkedLocal
      || !ship.parkedLocalQuat || ship.parkAmt < 0.98) {
    ship.suppressHoverSway = false;
    return false;
  }

  _invQuat.copy(ship.parkedLocalQuat).invert();
  _curr.copy(controller.posLocal).sub(ship.parkedLocal).applyQuaternion(_invQuat);
  _prev.copy(previousPosition).sub(ship.parkedLocal).applyQuaternion(_invQuat);

  // Broad-phase reject well outside the full 37 m × 42 m wingspan/length envelope.
  if (Math.abs(_curr.x) > 21.0 && Math.abs(_prev.x) > 21.0) {
    ship.suppressHoverSway = false;
    return false;
  }
  if ((_curr.z < -23.0 && _prev.z < -23.0) || (_curr.z > 23.0 && _prev.z > 23.0)) {
    ship.suppressHoverSway = false;
    return false;
  }
  if (_curr.y - controller.eyeHeight > 6.5 && _prev.y - controller.eyeHeight > 6.5) {
    ship.suppressHoverSway = false;
    return false;
  }

  const shape = getShipCollisionShape(ship);
  const eyeHeight = controller.eyeHeight;
  const standEyeHeight = controller.standEyeHeight ?? eyeHeight;
  const rampOpen = shipView.rampWalkable(true);
  const rampTip = shipView.rampTipLocal();
  const hingeZ = ship.def?.dims?.rampHingeZ ?? 15.15;

  ship.suppressHoverSway = ship.hoverMode === 'extract'
    && Math.abs(_curr.x) < 2.6
    && _curr.z > hingeZ - 1
    && _curr.z < rampTip.z + 3.6;

  let resolved = false;
  let onShipSurface = false;
  let onOpenRamp = false;
  const origX = _curr.x;
  const origZ = _curr.z;

  // 1. Open cargo ramp: smooth walkable deck leading into/out of the hold.
  const rampWalkHalfW = rampWalkHalfWidth(ship.def?.dims);
  if (rampOpen
      && Math.abs(_curr.x) <= rampWalkHalfW + 0.20
      && _curr.z >= hingeZ - 0.7
      && _curr.z <= rampTip.z + RAMP_RUNOUT) {
    const deckY = shipView.rampFloorY(_curr.z, _curr.x);
    const prevDeckY = shipView.rampFloorY(_prev.z, _prev.x);
    const feet = _curr.y - eyeHeight;
    const prevFeet = _prev.y - eyeHeight;
    // A swimmer hauls out onto the slipway from wherever the swell has them.
    const stepUpTolerance = controller.swimming ? 1.6 : ship.hoverMode === 'extract' ? 0.98 : 0.78;
    if (feet <= deckY + 0.85
        && prevFeet >= Math.min(prevDeckY, rampTip.y) - stepUpTolerance
        && controller.vR <= 0.85) {
      onOpenRamp = true;
      onShipSurface = true;
      // The deck holds a walker to it, a step down included. A swimmer it only
      // ever lifts: over the sunk end of a slipway they stay afloat.
      if (controller.swimming ? feet <= deckY
        : feet <= deckY + 0.22 || Math.abs(prevFeet - prevDeckY) < 0.09) {
        _curr.y = deckY + eyeHeight;
        controller.vR = 0;
        controller.grounded = true;
        resolved = true;
      }
      if (_curr.z < rampTip.z - 0.12 && Math.abs(_curr.x) > rampWalkHalfW) {
        _curr.x = clamp(_curr.x, -rampWalkHalfW, rampWalkHalfW);
        resolved = true;
      }
    }
  }

  // 2. If the ramp is actively lowering while the player stands right beneath it,
  // gently push them aft (+Z) clear of the descending door.
  if (!rampOpen && shipView.rampTarget > 0.5 && (shipView.rampT ?? 0) > 0.05) {
    const tipHalfW = (ship.def?.dims?.rampTipHalfW ?? 2.38) + PLAYER_RADIUS;
    if (Math.abs(_curr.x) < tipHalfW && _curr.z >= hingeZ - 0.2 && _curr.z < rampTip.z + PLAYER_RADIUS) {
      const u = clamp((_curr.z - hingeZ) / Math.max(0.25, rampTip.z - hingeZ), 0, 1);
      const hingeY = ship.def?.dims?.rampHingeY ?? -0.06;
      const rampY = hingeY + (rampTip.y - hingeY) * u - (ship.def?.dims?.rampBulge ?? 0.32) * Math.sin(Math.PI * u) - 0.12;
      // A swimmer is low enough to slip under the door as it starts down, and
      // it is on its way into the water: keep them clear of it all the way.
      if (_curr.y + HEAD_CLEARANCE > rampY || controller.swimming) {
        _curr.z = Math.max(_curr.z, rampTip.z + PLAYER_RADIUS + 0.04);
        resolved = true;
      }
    }
  }

  // 3. Sub-stepped capsule resolution against hull, wings, gear, and ramp.
  const rampCtx = { rampOpen, onOpenRamp, rampTip };
  if (!onOpenRamp) {
    const moveDist = Math.hypot(_curr.x - _prev.x, _curr.z - _prev.z);
    const subSteps = Math.max(1, Math.min(8, Math.ceil(moveDist / MAX_SUBSTEP_DIST)));
    let stepPrevX = _prev.x;
    let stepPrevY = _prev.y;
    let stepPrevZ = _prev.z;
    const totalDx = _curr.x - _prev.x;
    const totalDy = _curr.y - _prev.y;
    const totalDz = _curr.z - _prev.z;
    let curX = _prev.x;
    let curY = _prev.y;
    let curZ = _prev.z;
    let minOverhead = Infinity;

    for (let stepIdx = 1; stepIdx <= subSteps; stepIdx++) {
      curX += totalDx / subSteps;
      curY += totalDy / subSteps;
      curZ += totalDz / subSteps;

      const count = gatherSolids(shape, ship, shipView, curX, curZ, PLAYER_RADIUS + 0.65, rampCtx);
      if (count === 0) {
        stepPrevX = curX; stepPrevY = curY; stepPrevZ = curZ;
        continue;
      }

      const prevFeet = stepPrevY - eyeHeight;
      const prevHead = stepPrevY + HEAD_CLEARANCE;
      let feet = curY - eyeHeight;
      let head = curY + HEAD_CLEARANCE;

      // 3a. Floor (standing / landing on top) and Ceiling (jumping under wing/overhang)
      let supportTop = -Infinity;
      let ceilingY = Infinity;
      let mantleTop = -Infinity;
      let hasBlockingWall = false;

      for (let i = 0; i < count; i++) {
        const s = _activeSolids[i];
        if (!testCircleSolid(curX, curZ, PLAYER_RADIUS, s)) continue;

        // Check floor support (player was already at or above this top surface)
        if (controller.vR <= 0.5 && prevFeet >= s.maxY - FLOOR_STEP_TOL && feet <= s.maxY + FLOOR_SNAP_BELOW) {
          if (s.maxY > supportTop) supportTop = s.maxY;
          continue;
        }

        // Track overhead clearance for any solid currently above our head
        if (s.minY >= head - 0.02) {
          if (s.minY < minOverhead) minOverhead = s.minY;
          continue;
        }

        // Player body vertically overlaps [s.minY, s.maxY]
        if (feet >= s.maxY - 0.04) continue;

        // Ceiling bonk: player is airborne/jumping upward into an overhang they
        // were already underneath (never compress a grounded walker into terrain).
        const wasUnderHoriz = testCircleSolid(stepPrevX, stepPrevZ, PLAYER_RADIUS + 0.02, s);
        if (wasUnderHoriz && !controller.grounded && prevHead <= s.minY + CEILING_ENTRY_TOL
            && (s.minY - feet) >= MIN_CROUCH_CLEARANCE) {
          if (s.minY < ceilingY) ceilingY = s.minY;
          if (s.minY < minOverhead) minOverhead = s.minY;
          continue;
        }

        // Mantle candidate when jumping upward next to a low ledge
        if (controller.vR > 0 && !wasUnderHoriz) {
          const reach = s.maxY - feet;
          if (reach >= 0 && reach <= MANTLE_REACH && s.maxY > mantleTop) {
            mantleTop = s.maxY;
          }
        }
        hasBlockingWall = true;
      }

      if (ceilingY < Infinity) {
        const cappedY = ceilingY - HEAD_CLEARANCE;
        if (curY > cappedY) {
          curY = cappedY;
          head = curY + HEAD_CLEARANCE;
          feet = curY - eyeHeight;
          if (controller.vR > 0) controller.vR = 0;
          resolved = true;
        }
      }

      if (supportTop > -Infinity) {
        curY = supportTop + eyeHeight;
        head = curY + HEAD_CLEARANCE;
        feet = curY - eyeHeight;
        controller.vR = 0;
        controller.grounded = true;
        onShipSurface = true;
        resolved = true;
        if (!hasBlockingWall) {
          stepPrevX = curX; stepPrevY = curY; stepPrevZ = curZ;
          continue;
        }
      }

      // 3b. Horizontal wall push-out (iterative circle-vs-solid relaxation)
      if (hasBlockingWall) {
        // Check mantle first: only if landing on top has clear standing headroom.
        if (mantleTop > -Infinity
            && !hasSolidInRange(shape, ship, shipView, curX, curZ, PLAYER_RADIUS * 0.9,
              mantleTop + 0.08, mantleTop + standEyeHeight + HEAD_CLEARANCE, rampCtx)) {
          curY = mantleTop + eyeHeight;
          controller.vR = 0;
          controller.grounded = true;
          onShipSurface = true;
          resolved = true;
          stepPrevX = curX; stepPrevY = curY; stepPrevZ = curZ;
          continue;
        }

        let stillEmbedded = false;
        for (let iter = 0; iter < MAX_RELAX_ITERS; iter++) {
          const iterCount = iter === 0
            ? count
            : gatherSolids(shape, ship, shipView, curX, curZ, PLAYER_RADIUS + 0.45, rampCtx);
          let bestPen = 0;
          let bestNx = 0;
          let bestNz = 0;
          stillEmbedded = false;

          for (let i = 0; i < iterCount; i++) {
            const s = _activeSolids[i];
            if (head <= s.minY + 0.01 || feet >= s.maxY - 0.04) continue;
            // Skip floors we were already above
            if (controller.vR <= 0.5 && prevFeet >= s.maxY - FLOOR_STEP_TOL) continue;
            if (!testCircleSolid(curX, curZ, PLAYER_RADIUS, s)) continue;

            if (_hit.embedded) stillEmbedded = true;
            if (_hit.pen > bestPen) {
              bestPen = _hit.pen;
              bestNx = _hit.nx;
              bestNz = _hit.nz;
            }
          }

          if (bestPen <= 1e-4) break;
          curX += bestNx * bestPen;
          curZ += bestNz * bestPen;
          resolved = true;
        }

        // If the capsule center was somehow embedded deep inside solid geometry,
        // escape to the nearest exterior point so the player can never get stuck.
        if (stillEmbedded && hasSolidInRange(shape, ship, shipView, curX, curZ, PLAYER_RADIUS * 0.92, feet + 0.04, head - 0.02, rampCtx)) {
          const esc = escapeEmbedded(shape, ship, shipView, curX, curZ, feet + 0.04, head - 0.02, PLAYER_RADIUS + 0.02, rampCtx);
          if (esc.found) {
            curX = esc.x;
            curZ = esc.z;
            resolved = true;
          }
        }
      }

      // Re-sample overhead ceiling at the resolved position so headroom capping stays exact.
      const postCount = gatherSolids(shape, ship, shipView, curX, curZ, PLAYER_RADIUS + 0.05, rampCtx);
      const postHead = curY + HEAD_CLEARANCE;
      for (let i = 0; i < postCount; i++) {
        const s = _activeSolids[i];
        if (s.minY < postHead - 0.04) continue;
        if (!testCircleSolid(curX, curZ, PLAYER_RADIUS, s)) continue;
        if (s.minY < minOverhead) minOverhead = s.minY;
      }

      stepPrevX = curX;
      stepPrevY = curY;
      stepPrevZ = curZ;
    }

    _curr.set(curX, curY, curZ);

    // Report overhead headroom to WalkControls so crouching under a wing/chine
    // overhang keeps the player safely crouched until they walk back into clear air.
    if (minOverhead < Infinity && 'headroomLimit' in controller) {
      const availableEye = minOverhead - (_curr.y - eyeHeight) - HEAD_CLEARANCE;
      if (availableEye < standEyeHeight) {
        controller.headroomLimit = Math.min(controller.headroomLimit, Math.max(0.8, availableEye));
      }
    }
  } else {
    // Even while walking on the open ramp, check overhead dorsal brow clearance.
    const count = gatherSolids(shape, ship, shipView, _curr.x, _curr.z, PLAYER_RADIUS, rampCtx);
    const feet = _curr.y - eyeHeight;
    const head = _curr.y + HEAD_CLEARANCE;
    let minOverhead = Infinity;
    for (let i = 0; i < count; i++) {
      const s = _activeSolids[i];
      if (s.minY >= head - 0.02 && testCircleSolid(_curr.x, _curr.z, PLAYER_RADIUS, s)) {
        if (s.minY < minOverhead) minOverhead = s.minY;
      }
    }
    if (minOverhead < Infinity && 'headroomLimit' in controller) {
      const availableEye = minOverhead - feet - HEAD_CLEARANCE;
      if (availableEye < standEyeHeight) {
        controller.headroomLimit = Math.min(controller.headroomLimit, Math.max(0.8, availableEye));
      }
    }
  }

  if (!resolved) return false;

  // Damp only the inward-normal component of horizontal velocity so sliding
  // along angled hull walls stays smooth without rubber-banding.
  const pushX = _curr.x - origX;
  const pushZ = _curr.z - origZ;
  const pushLen = Math.hypot(pushX, pushZ);
  if (pushLen > 1e-4 && controller.hSpeed) {
    const wnx = pushX / pushLen;
    const wnz = pushZ / pushLen;
    _velLocal.copy(controller.hSpeed).applyQuaternion(_invQuat);
    const vn = _velLocal.x * wnx + _velLocal.z * wnz;
    if (vn < 0) {
      _velLocal.x -= wnx * vn;
      _velLocal.z -= wnz * vn;
      controller.hSpeed.copy(_velLocal).applyQuaternion(ship.parkedLocalQuat);
    }
  }

  controller.posLocal.copy(_curr.applyQuaternion(ship.parkedLocalQuat)).add(ship.parkedLocal);

  // If grounded on terrain (not standing on the ship or ramp) and pushed sideways
  // on sloped terrain, keep feet flush with the planet surface.
  if (controller.grounded && !onShipSurface && pushLen > 1e-4 && controller.planet?.height) {
    const r = controller.posLocal.length();
    if (r > 1) {
      _upDir.copy(controller.posLocal).multiplyScalar(1 / r);
      const groundR = controller.planet.R + controller.planet.height(_upDir, controller.planet.fullMaxFreq) + controller.eyeHeight;
      controller.posLocal.copy(_upDir).multiplyScalar(groundR);
    }
  }

  return true;
}
