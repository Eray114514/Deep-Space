// Ship view & interior controller — the HALCYON's first-person & parked-view layer.
//
// The cockpit view, walking about inside, getting in and out of the seat, and
// the ramp. The camera (nav) is the flight body and the ship is a
// camera-relative model; the two are bridged with a ship-local camera pose:
//
//     nav  = anchor ∘ localCam        (anchor = the hull's universe pose)
//
// In cockpit view nav is primary (flight physics integrates it) and the
// anchor is derived; in interior-walk and parked states the anchor is primary
// (locked to the planet pad when landed, or derived from the airborne helm) and nav is
// derived. Both directions use the same identity, so mode handoffs are
// continuous by construction.

import * as THREE from 'three';
import { copyFlightPose } from './autopilot.js';
import { keys } from './controls.js';
import { gamePrefs } from './game-prefs.js';
import { movementIntent, stepDistance, PACE } from './locomotion.js';
import { CHASE_MOUNT_Y, CHASE_MOUNT_Z } from './halcyon/ship/ships/halcyon.js';
import { aroundParked, comeDown, liftOverGround, swingAround, turnTo } from './landing-camera.js';
import { SEAT_FREE, seatClearAt, seatPace, seatReach, seatRiseAt, seatSlideAt, seatTurnAt, seatedEye, SEAT_PHASE, SEAT_SLIDE } from './seat-move.js';
import { t } from './i18n/index.js';
import { jumpWords } from './skydive/air.js';

// Ship-local height the ramp of a floating hull lowers to (the gear plane).
const FLOAT_RAMP_FLOOR_Y = -2.26;
export { CHASE_MOUNT_Y, CHASE_MOUNT_Z };

const clamp = THREE.MathUtils.clamp;
const { lerp, smoothstep } = THREE.MathUtils;
const damp = (a, b, l, dt) => THREE.MathUtils.lerp(a, b, 1 - Math.exp(-l * dt));
const TWO_PI = Math.PI * 2;
const wrapAnglePi = (a) => ((((a + Math.PI) % TWO_PI) + TWO_PI) % TWO_PI) - Math.PI;
// A port approach flies itself but the pilot stays in the chair. Recall and
// orbital standby run while walking or skydiving, with an empty flight deck.
export function pilotAtControls(state, shipwalk) {
  return !shipwalk && (state === 'space' || state === 'warp'
    || state === 'landing' || state === 'landed' || state === 'takeoff');
}
/** eye height while standing/walking, matched to WalkControls.eyeHeight (1.7 m) */
export const SHIP_WALK_EYE_HEIGHT = PACE.eye;
/** maximum cargo-ramp swing (rad); ground contact limits the rotation from the aft-belly closed pose */
export const RAMP_MAX_SWING = 1.40;
// The aft door is a pressure door weighing tonnes: the seal bleeds down and
// the latches withdraw before anything moves, and the stroke takes seconds.
export const RAMP_TRAVEL_SECONDS = 5.2;
// Length of the last supported stride between the ramp lip and terrain.
export const RAMP_RUNOUT = 1.1;
export const RAMP_SEAL_DWELL = 0.13;
/** unified in-flight free-look tuning constants */
export const FREE_LOOK_CONFIG = {
  cockpitYawMax: 1.58,          // ~90.5 deg: full side-window & console sweep without staring into headrest
  cockpitPitchMax: 1.1,
  cockpitPitchMin: -1.1,        // full straight-down look at seated legs & rudder pedals
  cockpitSidePitchStart: 0.4,   // yaw (rad) where chin-to-shoulder pitch taper begins
  cockpitSidePitchMin: -0.45,   // downward pitch limit at full sideways head turn
  cockpitSensitivity: 0.003,
  chasePitchMin: -1.31,        // -75 deg
  chasePitchMax: 1.36,         // +78 deg
  chaseYawSensitivity: 0.0032,
  chasePitchSensitivity: 0.0028,
  zoomMin: 0.55,
  zoomMax: 2.2,
  zoomWheelSensitivity: 0.0012,
  recenterRate: 10,            // critically damped return, 96% in half a second
  doubleTapMs: 300,
};

/** Ergonomic seated cockpit downward pitch limit: full down-look forward, tapering smoothly near max side yaw. */
export function cockpitPitchMin(yaw = 0) {
  const k = smoothstep(Math.abs(Number(yaw) || 0), FREE_LOOK_CONFIG.cockpitSidePitchStart, FREE_LOOK_CONFIG.cockpitYawMax);
  return THREE.MathUtils.lerp(FREE_LOOK_CONFIG.cockpitPitchMin, FREE_LOOK_CONFIG.cockpitSidePitchMin, k);
}
/** mouse-wheel optical FOV zoom (first-person) & chase distance zoom (third-person) */
export const VIEW_ZOOM_CONFIG = {
  fpMin: 1.0,                  // 1.0x normal view floor (no wide-angle overshoot)
  fpMax: 4.5,                  // 4.5x magnification (~16-18 deg FOV in cockpit/cabin)
  fpWheelSensitivity: 0.0016,
  fpResponse: 14.0,
  fpMinLookScale: 0.22,
  chaseMin: 0.55,
  chaseMax: 2.2,
  chaseWheelSensitivity: 0.0012,
  chaseResponse: 18.0,
  chaseDetent: 0.045,
  maxWheelDelta: 240,
  mmbClickMaxMs: 320,
  mmbClickMaxMove: 14,
};

/** Apply true optical magnification (constant screen-space focal scale) to a vertical FOV in degrees. */
export function applyOpticalZoomFov(baseFovDeg, zoom = 1) {
  const z = Math.max(1, Number(zoom) || 1);
  if (z <= 1.0001) return baseFovDeg;
  const halfRad = THREE.MathUtils.degToRad(clamp(baseFovDeg, 5, 130) * 0.5);
  return THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(halfRad) / z));
}
/** elastic third-person chase camera lag & acceleration surge */
export const CHASE_CAMERA_CONFIG = {
  yawLagGain: .093, yawLagMax: .085,
  pitchLagGain: .072, pitchLagMax: .07,
  rollLagGain: .079, rollLagMax: .09,
  rotLagResponse: 7.4,
  followOrbit: .68,           // rotate most of the arm with the lens
  boostPullBack: .85,
  entryPullBack: 6.5,         // room round her for the fire of an entry
  boostKickPullBack: .95,
  throttlePullBack: .3,
  brakePushIn: .3,
  strafeOffset: .73,
  offsetResponse: 4.1,
};

/* walkable region, inset by the player radius */
const PR = 0.26;
// One capsule clearance on both sides of the boarding line. Keep the line
// inboard of the lip so a foot straddling it cannot alternate controllers.
export function rampWalkHalfWidth(dims) {
  const rail = (dims?.rampHalfW ?? 2.18) - 0.10;
  const opening = dims?.rampPortal?.[0]?.[0] ?? rail;
  return Math.max(0.8, Math.min(rail, opening) - PR);
}
const BOARD_INSET = 0.41;

function isRampThresholdBlock(b) {
  return b.gate === true;
}
function walkVolumes(def) {
  return {
    threshold: (def.dims?.rampHingeZ ?? Infinity) - 0.75,
    walk: (def.rooms || []).map((r) => ({ x0: r.x0 + PR, x1: r.x1 - PR, z0: r.z0 + PR, z1: r.z1 - PR })),
    block: (def.blocks || []).filter((b) => !isRampThresholdBlock(b))
      .map((b) => ({ x0: b.x0 - PR, x1: b.x1 + PR, z0: b.z0 - PR, z1: b.z1 + PR })),
    rampGate: (def.blocks || []).filter(isRampThresholdBlock)
      .map((b) => ({ x0: b.x0 - PR, x1: b.x1 + PR, z0: b.z0 - PR, z1: b.z1 + PR })),
  };
}
function walkableIn(V, x, z, allowRampExit = false, rampHalfW = 1.42, rampMaxZ = 6.0) {
  let inside = false;
  for (const r of V.walk) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) { inside = true; break; }
  if (!inside && allowRampExit && Math.abs(x) <= rampHalfW && z > V.threshold && z < rampMaxZ) {
    inside = true;
  }
  if (!inside) return false;
  for (const b of V.block) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return false;
  if (!allowRampExit) {
    for (const b of V.rampGate) if (x > b.x0 && x < b.x1 && z > b.z0 && z < b.z1) return false;
  }
  return true;
}

/**
 * Whether the pressure door lets somebody step from z0 to (x, z). `way` is
 * { z: its plane, clear: half the gap between the leaves }: until there is room for
 * the shoulders nobody gets into the doorway, however fast, and whoever stands in
 * it already may leave it.
 */
const DOOR_HALF = 0.10, SHOULDER = 0.24;
export function doorLets(way, z0, x, z) {
  if (!way) return true;
  const near = DOOR_HALF + PR, from = z0 - way.z, to = z - way.z;
  if (Math.abs(to) >= near && from * to > 0) return true;           // short of it, or past it
  if (Math.abs(x) + SHOULDER <= way.clear) return true;
  return Math.abs(from) < near && from * to > 0 && Math.abs(to) >= Math.abs(from);
}

const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3(), _before = new THREE.Vector3(), _eye = { ahead: 0, up: 0, pitch: 0 };
const _yAxis = new THREE.Vector3(0, 1, 0);
const _levelUp = new THREE.Vector3();
const _levelAxis = new THREE.Vector3();
const _rampInverse = new THREE.Quaternion();
const _levelInv = new THREE.Quaternion();
const _levelQ = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _qi = new THREE.Quaternion();
const _qt = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _e = new THREE.Euler();
const _e2 = new THREE.Euler();
const _targetP = new THREE.Vector3();
const _targetQ = new THREE.Quaternion();

/** cameraWorld = hullWorld * cameraLocal, so hullWorld = cameraWorld * cameraLocal^-1. */
export function solveHullQuaternion(cameraWorld, cameraLocal, target = new THREE.Quaternion()) {
  return target.copy(cameraWorld).multiply(_qt.copy(cameraLocal).invert()).normalize();
}

export function cockpitShakeAmplitude(drive, atmosphere) {
  return clamp(drive, 0, 1) * (0.00016 + clamp(atmosphere, 0, 1) * 0.00335);
}

const smootherstep01 = (t) => {
  const x = clamp(t, 0, 1);
  return x * x * x * (x * (x * 6 - 15) + 10);
};

/**
 * The ramp is the aft pressure door, and one motion. Its inner face (a node
 * of its own, lit with the hold) turns with it, and each actuator stays
 * pinned at both ends: the body hangs from a trunnion on the bay wall, the
 * rod's eye rides the ramp, and both are aimed along the line between them.
 */
function driveRamp(ext, angle) {
  const pivot = ext?.rampPivot;
  if (!pivot) return;
  pivot.rotation.x = angle;
  if (ext.rampLiner) ext.rampLiner.rotation.x = angle;
  const c = Math.cos(angle), s = Math.sin(angle);
  for (const { body, rod } of ext.rampStruts || []) {
    const foot = rod.userData.closedFoot ??= { y: rod.position.y - pivot.position.y, z: rod.position.z - pivot.position.z };
    rod.position.y = pivot.position.y + foot.y * c - foot.z * s;
    rod.position.z = pivot.position.z + foot.y * s + foot.z * c;
    const closed = Math.atan2(pivot.position.z + foot.z - body.position.z, pivot.position.y + foot.y - body.position.y);
    const aim = Math.atan2(rod.position.z - body.position.z, rod.position.y - body.position.y) - closed;
    body.rotation.x = aim;
    rod.rotation.x = aim;
  }
}

/**
 * Sample the actual GLB ramp underside envelope in rampPivot-local space so
 * terrain clamping tracks the curved outer belly and 0.42 m toe plate.
 */
function buildGlbRampEnvelope(rampPivot, uY, uZ, nY, nZ) {
  if (!rampPivot) return null;
  const bins = new Map();
  const tipCols = new Map();
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const stack = [];
  let meshCount = 0;

  const collect = (node) => {
    if (!node.visible) return;
    if (node !== rampPivot) {
      node.updateMatrix();
      m.multiplyMatrices(stack[stack.length - 1], node.matrix);
      stack.push(m.clone());
    } else {
      stack.push(new THREE.Matrix4());
    }
    if (node.isMesh && !node.userData?.ignoreRampEnvelope) {
      const pos = node.geometry?.getAttribute?.('position');
      if (pos) {
        meshCount++;
        const mat = stack[stack.length - 1];
        for (let i = 0; i < pos.count; i++) {
          v.fromBufferAttribute(pos, i).applyMatrix4(mat);
          const s = v.y * uY + v.z * uZ;
          if (s < 0.15) continue;
          const dOut = v.y * nY + v.z * nZ;
          const ix = Math.round(v.x * 4);
          const is = Math.round(s * 4);
          const key = `${ix},${is}`;
          const cur = bins.get(key);
          if (!cur || dOut > cur.dOut) {
            bins.set(key, { x: v.x, dy: v.y, dz: v.z, s, dOut });
          }
          const tipCur = tipCols.get(ix);
          if (!tipCur || s > tipCur.s || (Math.abs(s - tipCur.s) < 1e-4 && dOut > tipCur.dOut)) {
            tipCols.set(ix, { x: v.x, dy: v.y, dz: v.z, s, dOut });
          }
        }
      }
    }
    for (const child of node.children || []) collect(child);
    stack.pop();
  };

  collect(rampPivot);
  if (!meshCount || !bins.size) return null;
  const pts = [...bins.values()];
  for (const tip of tipCols.values()) {
    if (!pts.some((p) => Math.abs(p.x - tip.x) < 1e-4 && Math.abs(p.dy - tip.dy) < 1e-4 && Math.abs(p.dz - tip.dz) < 1e-4)) {
      pts.push(tip);
    }
  }
  pts.sort((a, b) => (b.s * 0.6 + b.dOut * 0.8) - (a.s * 0.6 + a.dOut * 0.8));
  return pts;
}

/** Parametric fallback underside envelope when no GLB ramp mesh is mounted. */
function buildAnalyticRampEnvelope(D, uY, uZ, nY, nZ) {
  const mainDy = (D.rampTopY ?? 2.22) - D.rampHingeY;
  const mainDz = (D.rampTopZ ?? 18.25) - D.rampHingeZ;
  const mainLen = Math.hypot(mainDy, mainDz) || 3.848;
  const rootW = D.rampHalfW ?? 2.18;
  const tipW = D.rampTipHalfW ?? 2.38;
  const maxBulge = D.rampBulge ?? 0.32;
  const thick = D.rampThickness ?? 0.036;
  const toeLen = D.rampToeLen ?? 0.42;
  const pts = [];

  for (let i = 1; i <= 8; i++) {
    const u = i / 8;
    const s = mainLen * u;
    const hw = rootW + (tipW - rootW) * u;
    const dOut = thick + maxBulge * Math.sin(Math.PI * u);
    const dy = s * uY + dOut * nY;
    const dz = s * uZ + dOut * nZ;
    for (const fx of [-1, -0.5, 0, 0.5, 1]) {
      pts.push({ x: fx * hw, dy, dz, s, dOut });
    }
  }
  for (const s of [mainLen + toeLen * 0.5, mainLen + toeLen]) {
    const dy = s * uY + thick * nY;
    const dz = s * uZ + thick * nZ;
    for (const fx of [-1, -0.5, 0, 0.5, 1]) {
      pts.push({ x: fx * tipW, dy, dz, s, dOut: thick });
    }
  }
  pts.sort((a, b) => (b.s * 0.6 + b.dOut * 0.8) - (a.s * 0.6 + a.dOut * 0.8));
  return pts;
}

export class ShipView {
  /**
   * @param {import('./effects.js').Ship} ship
   * @param {THREE.PerspectiveCamera} camera
   */
  constructor(ship, camera) {
    this.ship = ship;
    this.camera = camera;
    this.def = ship.def;
    this.vol = walkVolumes(this.def);
    this.onHint = null;            // optional (text) => void
    this.onStep = null;            // optional () => void (metal deck footstep)

    /* view mode: 'chase' (third person, 深空's own) | 'cockpit' */
    this.viewMode = 'chase';
    /* interior walk active — the camera is a person inside the hull */
    this.shipwalk = false;
    /* seated in a parked hull on a landing pad */
    this.parkedSeated = false;
    /* V-toggle group-pose blend in flight, 1 = settled */
    this.viewBlend = 1;
    this.viewBlendFrom = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    /* V-toggle ship-local camera blend while parked / taking off, 1 = settled */
    this.parkedCamBlend = 1;
    this.parkedCamFrom = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.parkedOrbitYaw = 0;
    this.parkedOrbitPitch = 0;
    /* share of the usual distance, and the place it rests at where the one
       astern is among leaves: (from) => { yaw, pitch, reach } or null */
    this.parkedReach = 1;
    this.parkedHome = null;
    this.pickParkedView = null;

    /* sit / stand camera move: seatT reaches 1 when it is over */
    this.seatT = 1;
    // the head as it was at the start of it (pitch, yaw, roll), where it was turned since, and how long the way there takes
    this.seatHead = new THREE.Vector3();
    this.seatLook = { yaw: 0, pitch: 0 };
    this.seatReach = 1;
    this.nod = 0;                  // of the head bent to get up, while it is lifted again
    this.seatArrived = null;       // 'walk' | 'cockpit'
    this.seatFrom = { p: new THREE.Vector3(), q: new THREE.Quaternion() };
    this.seatTo = { p: new THREE.Vector3(), q: new THREE.Quaternion() };

    /* interior walk state (ship-local) */
    this.walkPos = new THREE.Vector3(0, 0, -6.4);
    this.walkVelocity = new THREE.Vector3();
    this.running = false;
    this.walkYaw = Math.PI;
    this.walkPitch = 0;
    this.rollCarry = 0;
    this.eyeOffset = 0;
    this.stepPhase = 0;
    this.pendingSurfaceExit = false;
    this.rampPush = 0;

    /* unified flight free-look (Z / MMB in chase & cockpit; RMB also works in cockpit) */
    this.freeYaw = 0;
    this.freePitch = 0;
    this.returnTime = 0;
    this._fpZoom = 1;
    this.fpZoomTarget = 1;
    this._chaseZoom = 1;
    this.chaseZoomTarget = 1;
    this.rmb = false;
    this.mmb = false;
    this._mmbDown = null;
    this.freeLookKey = false;
    this.freeLookLocked = false;
    this._lastFreeLookTapMs = 0;
    this._freeLookDrag = null;
    this.canFreeLook = () => true;
    this.handsOff = () => false;     // nobody steers: the mouse looks about
    this.levelling = () => 0;        // how far the eye behind her is turned towards the horizon, rad
    this.levelled = 0;
    this.canResetZoom = () => true;
    this.angVel = new THREE.Vector3();
    this.prevQuat = new THREE.Quaternion();
    /* elastic chase camera lag & acceleration surge */
    this.chaseLagYaw = 0;
    this.chaseLagPitch = 0;
    this.chaseLagRoll = 0;
    this.chaseSurgeZ = 0;
    this.chaseStrafeX = 0;
    /* scripted landing / hover-entry camera handoff overrides */
    this.landingFovBlend = null;
    this.suppressCockpitSway = false;
    /* lens of the camera watching from outside, degrees off the base field of
       view, and its walk back to the chase position (landing-camera.js) */
    this.landingLens = null;
    this.returnLens = null;
    this.returnSpan = 3.4;
    this.returnDown = false;
    this.returnHeld = false;       // the player has turned the view on its way back
    this.turnedBy = 0;

    /* cargo ramp */
    this.rampT = 0;
    this.rampTarget = 0;
    this.rampMax = 1;

    /* hull anchor while the interior owns the camera */
    this.helm = null;
    this.anchorPos = new THREE.Vector3();
    this.anchorQuat = new THREE.Quaternion();

    this.t = 0;
    this.reach = null;
    this.bind();
  }

  bind() {
    const dom = this.camera.domElement ?? document.querySelector('canvas');
    document.addEventListener('mousemove', (e) => {
      if (this._mmbDown) {
        if (document.pointerLockElement === dom) {
          this._mmbDown.move += Math.abs(e.movementX || 0) + Math.abs(e.movementY || 0);
        } else {
          this._mmbDown.move += Math.abs(e.clientX - this._mmbDown.x) + Math.abs(e.clientY - this._mmbDown.y);
          this._mmbDown.x = e.clientX;
          this._mmbDown.y = e.clientY;
        }
      }
      if (document.pointerLockElement === dom) {
        if (this.shipwalk) {
          this.lookOnDeck(e.movementX, e.movementY);
        } else if (this.freeLookActive()) {
          this.applyFreeLookDelta(e.movementX, e.movementY);
        } else if (this.parkedSeated && this.viewMode === 'chase') {
          this.turnParkedView(e.movementX, e.movementY);
        }
        return;
      }
      if (typeof window !== 'undefined' && window.NMS_NOLOCK && this.freeLookActive()) {
        const dx = this._freeLookDrag ? e.clientX - this._freeLookDrag.x : (e.movementX || 0);
        const dy = this._freeLookDrag ? e.clientY - this._freeLookDrag.y : (e.movementY || 0);
        this._freeLookDrag = { x: e.clientX, y: e.clientY };
        if (dx || dy) this.applyFreeLookDelta(dx, dy);
      }
    });
    // Flight consumes pointerdown (preventDefault suppresses compatibility
    // mousedown). Capture the same physical event before its flight handler;
    // otherwise cockpit free-look silently becomes mouse boost.
    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      const onCanvas = e.target === dom || document.pointerLockElement === dom;
      if (!onCanvas) return;
      if (e.button === 2) {
        this.rmb = true;
        if (document.pointerLockElement !== dom) this._freeLookDrag = { x: e.clientX, y: e.clientY };
      } else if (e.button === 1) {
        e.preventDefault();
        const mmbCanFreeLook = !this.shipwalk && !(this.parkedSeated && !this.isCockpit()) && this.canFreeLook();
        if (!mmbCanFreeLook) {
          if (this.canResetZoom()) this.resetZoom();
          return;
        }
        if (this.freeLookLocked) this.freeLookLocked = false;
        this.mmb = true;
        this._mmbDown = {
          time: typeof performance !== 'undefined' ? performance.now() : Date.now(),
          move: 0,
          x: e.clientX,
          y: e.clientY,
        };
        if (document.pointerLockElement !== dom) this._freeLookDrag = { x: e.clientX, y: e.clientY };
      }
    }, true);
    document.addEventListener('pointerup', (e) => {
      if (e.button === 2 || !(e.buttons & 2)) this.rmb = false;
      if (e.button === 1 || !(e.buttons & 4)) {
        if (this._mmbDown) {
          const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
          const isClick = (now - this._mmbDown.time) <= VIEW_ZOOM_CONFIG.mmbClickMaxMs
            && this._mmbDown.move <= VIEW_ZOOM_CONFIG.mmbClickMaxMove;
          this._mmbDown = null;
          if (isClick && this.canResetZoom()) this.resetZoom();
        }
        this.mmb = false;
      }
      if (!this.freeLookActive()) this._freeLookDrag = null;
    }, true);
    dom.addEventListener('auxclick', (e) => {
      if (e.button === 1) e.preventDefault();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'KeyZ' || e.repeat || e.altKey || e.ctrlKey || e.metaKey) return;
      const tag = e.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (this.shipwalk || (this.parkedSeated && !this.isCockpit()) || !this.canFreeLook()) return;
      if (this.freeLookLocked) {
        this.freeLookLocked = false;
        this.freeLookKey = false;
        this._lastFreeLookTapMs = 0;
        this._freeLookDrag = null;
        return;
      }
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (now - this._lastFreeLookTapMs <= FREE_LOOK_CONFIG.doubleTapMs) {
        this.freeLookLocked = true;
        this.freeLookKey = true;
        this._lastFreeLookTapMs = 0;
      } else {
        this.freeLookKey = true;
        this._lastFreeLookTapMs = now;
      }
    });
    window.addEventListener('keyup', (e) => {
      if (e.code !== 'KeyZ') return;
      this.freeLookKey = false;
      if (!this.freeLookActive()) this._freeLookDrag = null;
    });
    document.addEventListener('pointercancel', () => { this.clearFreeLook(); }, true);
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== dom) this.clearFreeLook();
    });
    window.addEventListener('blur', () => { this.clearFreeLook(); });
  }

  get fpZoom() { return this._fpZoom; }
  set fpZoom(v) {
    const clamped = clamp(Number(v) || 1, VIEW_ZOOM_CONFIG.fpMin, VIEW_ZOOM_CONFIG.fpMax);
    this._fpZoom = clamped;
    this.fpZoomTarget = clamped;
  }

  get chaseZoom() { return this._chaseZoom; }
  set chaseZoom(v) {
    const clamped = clamp(Number(v) || 1, VIEW_ZOOM_CONFIG.chaseMin, VIEW_ZOOM_CONFIG.chaseMax);
    this._chaseZoom = clamped;
    this.chaseZoomTarget = clamped;
  }

  /** Mouse-look sensitivity multiplier that tracks optical magnification 1:1. */
  fpLookScale() {
    if (this._fpZoom <= 1.001) return 1;
    return clamp(1 / this._fpZoom, VIEW_ZOOM_CONFIG.fpMinLookScale, 1);
  }

  isFirstPersonZoomed() {
    return this._fpZoom > 1.015 || this.fpZoomTarget > 1.015;
  }

  isChaseZoomed() {
    return Math.abs(this._chaseZoom - 1) > 0.015 || Math.abs(this.chaseZoomTarget - 1) > 0.015;
  }

  resetZoom({ immediate = false } = {}) {
    this.fpZoomTarget = 1;
    this.chaseZoomTarget = 1;
    this.onResetZoom?.();
    if (immediate) {
      this._fpZoom = 1;
      this._chaseZoom = 1;
    }
  }

  lookOnDeck(dx, dy) {
    const scale = 0.0024 * this.fpLookScale();
    if (this.seatT < 1) {
      // Getting up or sitting down the head is still one's own, as far as it goes round on the shoulders.
      const { seatLook: look } = this;
      look.yaw = clamp(look.yaw - dx * scale, -1.25, 1.25);
      look.pitch = clamp(look.pitch - dy * scale, -.75, .95);
      return;
    }
    this.walkYaw -= dx * scale;
    this.walkPitch = clamp(this.walkPitch - dy * scale, -1.45, 1.45);
  }

  isCockpit() { return this.viewMode === 'cockpit' && !this.shipwalk && !this.outside; }
  ownsCamera() { return this.shipwalk || this.viewMode === 'cockpit' && !this.outside; }
  /** RMB means free look in the cockpit, so it must not also read as boost. */
  rmbLookActive() { return this.isCockpit() && this.rmb; }

  /** True whenever free-look owns mouse motion (cockpit RMB/Z/MMB or chase Z/MMB). */
  freeLookActive() {
    if (this.shipwalk || !this.canFreeLook()) return false;
    if (this.handsOff?.() && (this.isCockpit() || this.viewMode === 'chase' && !this.parkedSeated)) return true;
    if (this.isCockpit()) return this.rmb || this.mmb || this.freeLookKey || this.freeLookLocked;
    if (this.viewMode === 'chase' && !this.parkedSeated) {
      return this.mmb || this.freeLookKey || this.freeLookLocked;
    }
    return false;
  }

  /** True while chase orbit free-look is active or visibly recentering to neutral. */
  chaseLookActive() {
    return this.viewMode === 'chase' && !this.shipwalk && !this.parkedSeated && (
      this.mmb || this.freeLookKey || this.freeLookLocked || this.handsOff?.()
      || Math.hypot(this.freeYaw, this.freePitch) > 0.02
    );
  }

  applyFreeLookDelta(dx, dy) {
    if (this.isCockpit()) {
      const s = FREE_LOOK_CONFIG.cockpitSensitivity * this.fpLookScale();
      this.freeYaw = clamp(this.freeYaw - dx * s, -FREE_LOOK_CONFIG.cockpitYawMax, FREE_LOOK_CONFIG.cockpitYawMax);
      this.freePitch = clamp(this.freePitch - dy * s, cockpitPitchMin(this.freeYaw), FREE_LOOK_CONFIG.cockpitPitchMax);
    } else if (this.viewMode === 'chase' && !this.shipwalk && !this.parkedSeated) {
      this.freeYaw = wrapAnglePi(this.freeYaw - dx * FREE_LOOK_CONFIG.chaseYawSensitivity);
      this.freePitch = clamp(
        this.freePitch - dy * FREE_LOOK_CONFIG.chasePitchSensitivity,
        FREE_LOOK_CONFIG.chasePitchMin,
        FREE_LOOK_CONFIG.chasePitchMax,
      );
    }
  }

  /**
   * Mouse-wheel view zoom:
   * - First-person ('fp', cockpit, shipwalk, walk, skydive): optical FOV magnification (1.0x..4.5x)
   * - Third-person ('chase', flight or parked): camera arm distance (0.55x..2.2x) with 1.0x detent
   */
  consumeWheel(e, { mode = 'auto' } = {}) {
    const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 120 : 1;
    const raw = clamp((e.deltaY || 0) * unit, -VIEW_ZOOM_CONFIG.maxWheelDelta, VIEW_ZOOM_CONFIG.maxWheelDelta);
    if (Math.abs(raw) < 1e-4) return false;
    const targetMode = mode === 'auto'
      ? ((this.shipwalk || this.isCockpit()) ? 'fp' : 'chase')
      : mode;
    if (targetMode === 'fp') {
      let next = clamp(
        this.fpZoomTarget * Math.exp(-raw * VIEW_ZOOM_CONFIG.fpWheelSensitivity),
        VIEW_ZOOM_CONFIG.fpMin,
        VIEW_ZOOM_CONFIG.fpMax,
      );
      if (raw > 0 && next < 1.025) next = 1;
      this.fpZoomTarget = next;
      return true;
    }
    if (targetMode === 'chase') {
      const prev = this.chaseZoomTarget;
      let next = clamp(
        prev * Math.exp(raw * VIEW_ZOOM_CONFIG.chaseWheelSensitivity),
        VIEW_ZOOM_CONFIG.chaseMin,
        VIEW_ZOOM_CONFIG.chaseMax,
      );
      const detent = VIEW_ZOOM_CONFIG.chaseDetent;
      if (Math.abs(prev - 1) > 1e-4 && (
        (prev > 1 && next <= 1 + detent) || (prev < 1 && next >= 1 - detent)
      )) {
        next = 1;
      }
      this.chaseZoomTarget = next;
      return true;
    }
    return false;
  }

  /** Legacy alias kept for compatibility with external callers/tests. */
  consumeFreeLookWheel(e) {
    return this.consumeWheel(e);
  }

  clearFreeLook({ resetAngles = false, resetZoom = false } = {}) {
    this.rmb = false;
    this.mmb = false;
    this._mmbDown = null;
    this.freeLookKey = false;
    this.freeLookLocked = false;
    this.returnTime = 0;
    this._freeLookDrag = null;
    if (resetAngles) {
      this.freeYaw = 0;
      this.freePitch = 0;
      this.chaseLagYaw = 0;
      this.chaseLagPitch = 0;
      this.chaseLagRoll = 0;
      this.chaseSurgeZ = 0;
      this.chaseStrafeX = 0;
    }
    if (resetZoom) {
      this.resetZoom({ immediate: true });
    }
  }

  setHint(text) { this.onHint?.(text); }

  resetLookSway(quat = null) {
    this.angVel.set(0, 0, 0);
    this.chaseLagYaw = 0;
    this.chaseLagPitch = 0;
    this.chaseLagRoll = 0;
    this.chaseSurgeZ = 0;
    this.chaseStrafeX = 0;
    if (quat) this.prevQuat.copy(quat);
  }

  /* ---- view switching ------------------------------------------------ */

  /** Current camera pose expressed in the ship's own local frame. */
  captureShipLocalCamera(outP = new THREE.Vector3(), outQ = new THREE.Quaternion()) {
    const inv = _qi.copy(this.ship.group.quaternion).invert();
    outP.copy(this.camera.position).sub(this.ship.group.position).applyQuaternion(inv);
    outQ.copy(inv).multiply(this.camera.quaternion).normalize();
    return { p: outP, q: outQ };
  }

  toggleView({ scriptedHull = false } = {}) {
    if (this.shipwalk) return;
    // V selects a camera mount. Interpolating between these mounts crosses
    // the rear bulkhead before reaching the pilot's eye.
    this.viewBlend = 1;
    this.parkedCamBlend = 1;
    this.returnLens = null;
    this.returnHeld = false;
    this.viewMode = this.viewMode === 'cockpit' ? 'chase' : 'cockpit';
    this.clearFreeLook({ resetAngles: true, resetZoom: true });
    if (this.viewMode !== 'cockpit' && (this.parkedSeated || scriptedHull)) this.restParkedView();
  }

  /** The parked hull from outside, before anybody turns the view: from astern, in a wood from where it can be seen. */
  restParkedView(from = null) {
    const home = this.parkedHome = this.pickParkedView?.(from) ?? null;
    this.parkedOrbitYaw = home?.yaw ?? 0;
    this.parkedOrbitPitch = home?.pitch ?? 0;
    this.parkedReach = home?.reach ?? 1;
    return home;
  }

  /** The player turns that view. One still on its way there stops where it is: from now on it is theirs. */
  turnParkedView(dx, dy) {
    if (this.returnLens !== null && !this.returnHeld && (this.turnedBy += Math.abs(dx) + Math.abs(dy)) > 24) {
      this.returnLens = this.fovOffset();
      const { yaw, pitch, zoom } = turnTo(this.captureShipLocalCamera(this.parkedCamFrom.p, this.parkedCamFrom.q).p);
      this.parkedOrbitYaw = yaw;
      this.parkedOrbitPitch = pitch;
      this.parkedReach = zoom / this._chaseZoom;
      this.returnHeld = true;
      this.returnDown = false;
      this.returnSpan = 0.6;
      this.parkedCamBlend = 0;
    }
    const was = this.parkedOrbitPitch, way = (this.parkedHome?.pitch ?? 0) - was;
    this.parkedOrbitYaw = clamp(this.parkedOrbitYaw - dx * 0.0024, -2.8, 2.8);
    this.parkedOrbitPitch = clamp(was + dy * 0.0020, Math.min(-0.24, was), Math.max(1.2, was));
    // Turned back towards the resting height it comes back to that distance too.
    const share = (this.parkedOrbitPitch - was) / way;
    if (share > 0) this.parkedReach += ((this.parkedHome?.reach ?? 1) - this.parkedReach) * Math.min(1, share);
  }

  /** After a landing watched from outside: from there round to the chase position. */
  returnFromObserver() {
    const { p } = this.captureShipLocalCamera(this.parkedCamFrom.p, this.parkedCamFrom.q);
    const home = this.restParkedView(p);
    this.returnLens = this.landingLens ?? -10;
    this.returnHeld = false;
    this.turnedBy = 0;
    // Down through the trees is a long way.
    this.returnDown = Boolean(home) && home.pitch < 0 && p.y > 20;
    this.returnSpan = this.returnDown ? 5.0 : 3.4;
    this.parkedCamBlend = 0;
  }

  /** Cinematics like star-map fly-to own the camera: back to chase. */
  forceChase() {
    this.clearFreeLook({ resetAngles: true, resetZoom: true });
    if (this.viewMode === 'cockpit') {
      this.viewMode = 'chase';
      this.viewBlend = 1;
      this.parkedCamBlend = 1;
    }
  }

  /* ---- ramp geometry ------------------------------------------------- */

  rampTipAt(swingFraction = this.rampT) {
    const D = this.def.dims;
    if (!D) return { y: -1.5, z: 19.15 };
    const dy = D.rampToeDy ?? (D.rampTopY - D.rampHingeY);
    const dz = D.rampToeDz ?? (D.rampTopZ - D.rampHingeZ);
    const theta = clamp(swingFraction, 0, 1) * RAMP_MAX_SWING;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    return {
      y: D.rampHingeY + dy * c - dz * s,
      z: D.rampHingeZ + dy * s + dz * c,
    };
  }

  /** 0 in the cabin .. 1 at the foot of the open ramp. */
  outOfDoor() {
    const D = this.def.dims;
    if (!D || !this.shipwalk || !(this.rampT > 0.01)) return 0;
    return smoothstep(this.walkPos.z, D.rampHingeZ - 0.6, this.rampTipLocal().z - 0.3);
  }

  rampSwing() {
    const max = Math.max(1e-4, this.rampMax ?? 1);
    const u = clamp((this.rampT / max - RAMP_SEAL_DWELL) / (1 - RAMP_SEAL_DWELL), 0, 1);
    return smootherstep01(u) * max;
  }

  rampTipLocal() {
    return this.rampTipAt(this.rampSwing());
  }

  rampOpenThreshold() {
    return Math.max(0.42, (this.rampMax ?? 1) * 0.82);
  }

  rampWalkable(landed = true) {
    return Boolean((landed || this.spaceBeyond?.()) && this.rampTarget > 0.5 && this.rampT >= this.rampOpenThreshold());
  }

  canBoardRamp(x, z) {
    return this.rampWalkable(true) && Math.abs(x) <= rampWalkHalfWidth(this.def.dims)
      && z > this.vol.threshold && z < this.rampTipLocal().z - BOARD_INSET;
  }

  // Closing removes the whole sloped floor from the walkable area. Wait
  // until the capsule clears the closed gate or steps past the lower lip.
  rampOccupied(p) {
    const D = this.def.dims;
    return this.rampWalkable() && p.z > (this.vol.rampGate[0]?.z0 ?? D.rampHingeZ - PR)
      && Math.abs(p.x) < (D.rampTipHalfW ?? D.rampHalfW) + PR && p.z < this.rampTipLocal().z + PR;
  }

  // The boots feel the steel lips. The eye follows the average slope over
  // one walking stride, even when sprinting or reversing. Round the two
  // plane intersections in space so there is no spring lag at a stop.
  rampEyeLift(x, z, padY = null) {
    const D = this.def.dims;
    if (!this.rampWalkable() || z < D.rampHingeZ - 1 || Math.abs(x) > rampWalkHalfWidth(D)) return 0;
    const tip = this.rampTipLocal();
    const slope = (D.rampHingeY - tip.y) / Math.max(0.25, tip.z - D.rampHingeZ);
    if (slope < 0.15) return 0;
    const half = 0.5 * stepDistance(false, false) * slope;
    const line = D.rampHingeY - (z - D.rampHingeZ) * slope;
    if (z < D.rampHingeZ + 1) {
      const arc = Math.max(0, half - Math.abs(line)) ** 2 / (4 * half);
      return Math.min(0, line) - arc - (z <= D.rampHingeZ ? 0 : line);
    }
    if (padY == null || Math.abs(tip.y - padY) > 0.1) return 0;
    const arc = Math.max(0, half - Math.abs(line - padY)) ** 2 / (4 * half);
    return Math.max(padY, line) + arc - (z < tip.z ? line : padY);
  }

  rampFloorY(z, x = 0) {
    const D = this.def.dims;
    if (!D) return 0;
    if (z <= D.rampHingeZ) return clamp((D.stairBaseZ - z) / (D.stairBaseZ - D.stairTopZ), 0, 1) * D.seatY;
    const tip = this.rampTipLocal();
    const overhang = z - tip.z;
    const { parkedPlanet, parkedLocal, parkedLocalQuat, hoverMode } = this.ship;
    if (overhang > 0 && parkedPlanet && parkedLocal && parkedLocalQuat && hoverMode !== 'high') {
      // The collision capsule straddles the last tread. Use the same slope
      // on the exit frame and on the surface, even with a long frame.
      _v4.set(x, tip.y, z).applyQuaternion(parkedLocalQuat).add(parkedLocal).normalize();
      const terrainR = parkedPlanet.surfaceRadius(_v4);
      const terrainY = _v4.multiplyScalar(terrainR).sub(parkedLocal).applyQuaternion(_rampInverse.copy(parkedLocalQuat).invert()).y;
      if (Math.abs(tip.y - terrainY) < .8) {
        return tip.y + (terrainY - tip.y) * Math.min(1, overhang / RAMP_RUNOUT);
      }
    }
    const u = clamp((z - D.rampHingeZ) / Math.max(0.25, tip.z - D.rampHingeZ), 0, 1);
    return (1 - u) * D.rampHingeY + u * tip.y;
  }

  toggleRamp(p = this.shipwalk ? this.walkPos : null) {
    if (p && this.rampOccupied(p)) return true;
    this.reach = { start: this.t };
    this.rampTarget = this.rampTarget > 0.5 ? 0 : 1;
    // In vacuum the containment field holds the hold's air (Ship.updateEngineFx); the cue says so.
    this.ship.emit?.(this.rampTarget > 0.5 ? 'ramp-open' : 'ramp-close', [0, 1.2, this.def.dims.rampHingeZ],
      { field: (this.ship.parkAmt ?? 0) < 0.8 });
    return this.rampTarget > 0.5;
  }

  /* ---- F interactions ------------------------------------------------ */

  /** F in the pilot's seat (or parked chase view): stand up and step back. */
  standUp(nav, { landed = false } = {}) {
    if (this.shipwalk) return false;
    if (!landed && !this.isCockpit()) return false;
    const seatZ = this.def.dims?.seatZ ?? -7.35;
    const x = 0.0, z = seatZ + 1.14;
    const fromChase = this.viewMode === 'chase';
    if (landed && this.ship.parkedPosUniv) {
      this.anchorPos.copy(this.ship.parkedPosUniv);
      this.anchorQuat.copy(this.ship.parkedQuat);
    } else {
      this.helm = { pos: nav.pos.clone(), quat: nav.quat.clone(), vel: nav.vel.clone() };
      this.syncAnchor(nav);
    }
    this.prevQuat.copy(this.anchorQuat);
    this.parkedSeated = false;
    this.parkedCamBlend = 1;
    this.viewMode = 'cockpit';
    this.shipwalk = true;
    this.walkPos.set(x, 0, z);
    this.walkYaw = Math.PI;
    this.walkPitch = -0.04;
    this.rollCarry = this.nod = 0;
    this.eyeOffset = 0;
    this.pendingSurfaceExit = false;
    this.beginSeatMove(nav, this.walkPose(x, z, Math.PI, -0.04), 'walk');
    if (fromChase) { this.seatFrom = this.seatedPose(); this.seatHead.set(0, 0, 0); }
    return true;
  }

  /**
   * F inside the hull: sit down near the seat, toggle the cargo ramp, or use
   * nearby cabin fixtures.
   */
  interact(nav) {
    if (!this.shipwalk || this.seatT < 1) return false;
    const p = this.walkPos;
    const seatZ = this.def.dims?.seatZ ?? -7.35;
    const dSeat = Math.hypot(p.x, p.z - seatZ);
    if (dSeat < 1.9 && p.z < -5.5) {
      this.beginSeatMove(nav, this.seatedPose(), 'cockpit');
      return true;
    }
    if (p.z > this.def.dims.rampControlZ) {
      this.toggleRamp();
      return true;
    }
    const near = this.nearestInteractable();
    if (near) {
      this.reach = { start: this.t, x: near.x, z: near.z };
      near.act();
      return true;
    }
    return false;
  }

  /** True when the hull is parked under planetary gravity (tilted to terrain). */
  hasSurfaceGravity(landed = null, planet = null) {
    const isLanded = landed ?? (Boolean(this.ship.parkedPosUniv) && (this.ship.parkAmt ?? 0) > 0.98);
    const body = planet ?? this.ship.parkedPlanet;
    return Boolean(isLanded && body && this.ship.parkedLocal && this.ship.parkedLocalQuat);
  }

  /**
   * Minimal-twist ship-local rotation aligning the ship's deck normal (+Y) to
   * local planet gravity (+radial). Identity in space, hangar, or level pads.
   */
  walkLevelQuat(out = new THREE.Quaternion(), { landed = null, planet = null } = {}) {
    if (!this.hasSurfaceGravity(landed, planet)) return out.identity();
    _levelUp.copy(this.ship.parkedLocal).normalize();
    _levelInv.copy(this.ship.parkedLocalQuat).invert();
    _levelUp.applyQuaternion(_levelInv).normalize();
    if (_levelUp.y > 0.9999999) return out.identity();
    if (_levelUp.y < -0.9999999) return out.setFromAxisAngle(_levelAxis.set(1, 0, 0), Math.PI);
    return out.setFromUnitVectors(_yAxis, _levelUp).normalize();
  }

  /** World/local camera reference frame for standing interior walk. */
  walkFrameQuat(baseQuat = this.anchorQuat, out = new THREE.Quaternion(), opts) {
    this.walkLevelQuat(_levelQ, opts);
    return out.copy(baseQuat).multiply(_levelQ).normalize();
  }

  /** the interactable the walker is facing (or standing right beside) within reach */
  nearestInteractable() {
    const p = this.walkPos;
    this.walkLevelQuat(_levelQ);
    _q.setFromEuler(_e.set(this.walkPitch, this.walkYaw, 0, 'YXZ')).premultiply(_levelQ).normalize();
    _v.set(0, 0, -1).applyQuaternion(_q).normalize();
    const hl = Math.hypot(_v.x, _v.z);
    const fx = hl > 1e-4 ? _v.x / hl : -Math.sin(this.walkYaw);
    const fz = hl > 1e-4 ? _v.z / hl : -Math.cos(this.walkYaw);
    let best = null, bestScore = Infinity;
    for (const item of this.ship.interactables || []) {
      const dx = item.x - p.x;
      const dz = item.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d >= item.reach) continue;
      const dot = d > 1e-4 ? (dx * fx + dz * fz) / d : 1;
      // The cabin dial faces the field bay. Don't operate it through the
      // bulkhead, and favour a direct look at it over an adjacent locker.
      if (item.faceZ) {
        if (dz * item.faceZ >= 0 || dot < 0.82) continue;
        const dy = item.y - (SHIP_WALK_EYE_HEIGHT + this.rampFloorY(p.z, p.x));
        const aim = (dx * _v.x + dy * _v.y + dz * _v.z) / Math.max(1e-4, Math.hypot(dx, dy, dz));
        if (aim > 0.94) return item;
        if (aim < 0.72) continue;
      }
      // Distant fixtures (e.g. lockers viewed comfortably from mid-aisle) must lie in front of the gaze.
      if (d > 1.05 && dot < 0.35) continue;
      const score = d - Math.max(0, dot) * 1.15;
      if (score < bestScore) { best = item; bestScore = score; }
    }
    return best;
  }

  /** the ship-local camera pose the cockpit view settles at */
  seatedPose() {
    const D = this.def.dims;
    return {
      p: new THREE.Vector3(0, D?.eyeY ?? 1.50, D?.eyeZ ?? -7.70),
      q: new THREE.Quaternion(),
    };
  }

  /** the ship-local chase pose behind a parked ship (matches flight formation) */
  parkedChasePose(planet = null) {
    const yaw = this.parkedOrbitYaw;
    const pitch = this.parkedOrbitPitch;
    // Low among the stems it must not be wound in as far as the tail.
    const zoom = Math.max(this._chaseZoom * this.parkedReach, this.parkedHome ? Math.min(0.78, this.parkedReach) : 0);
    const localP = new THREE.Vector3(0, CHASE_MOUNT_Y, CHASE_MOUNT_Z).multiplyScalar(zoom);
    const localQ = new THREE.Quaternion();
    // The chase position at rest is not on the circle it is turned along: over to that without a jump.
    const turned = this.parkedHome || this.returnHeld ? 1 : smoothstep(Math.hypot(yaw, pitch), 0, 0.35);
    if (turned > 0) {
      aroundParked(yaw, pitch, zoom, _v3);
      _m.lookAt(_v3, _v2.set(0, 1.2, -5.5), _v.set(0, 1, 0));
      localQ.slerp(_q2.setFromRotationMatrix(_m), turned);
      localP.lerp(_v3, turned);
    }
    if (planet && this.ship.parkedPosUniv) {
      _v2.copy(localP).applyQuaternion(this.ship.parkedQuat).add(this.ship.parkedPosUniv);
      const dir = planet.worldPositionToLocal(_v2, _v);
      const r = dir.length();
      dir.divideScalar(Math.max(r, 1));
      const minR = planet.surfaceRadius(dir) + 2.2;
      if (r < minR) localP.y += (minR - r);
    }
    return { p: localP, q: localQ };
  }

  /** Solve current ship-local camera pose during parked/takeoff view blends. */
  evalParkedCameraLocal(planet = null, outP = new THREE.Vector3(), outQ = new THREE.Quaternion()) {
    const target = this.viewMode === 'cockpit' ? this.seatedPose() : this.parkedChasePose(planet);
    if (this.parkedCamBlend < 1) {
      const e = smootherstep01(this.parkedCamBlend);
      if (this.returnLens !== null) {
        (this.returnDown ? comeDown : swingAround)(this.parkedCamFrom, target, e, outP, outQ);
        if (planet) liftOverGround(planet, this.ship, outP, 2.0);
      } else {
        outP.lerpVectors(this.parkedCamFrom.p, target.p, e);
        outQ.slerpQuaternions(this.parkedCamFrom.q, target.q, e);
      }
    } else {
      outP.copy(target.p);
      outQ.copy(target.q);
    }
    return { p: outP, q: outQ };
  }

  /** the ship-local camera pose the walk view settles at, for a given stance */
  walkPose(x, z, yaw, pitch) {
    const q = this.walkLevelQuat(new THREE.Quaternion());
    q.multiply(_qt.setFromEuler(_e.set(pitch, yaw, 0, 'YXZ'))).normalize();
    return {
      p: new THREE.Vector3(x, SHIP_WALK_EYE_HEIGHT + this.rampFloorY(z, x), z),
      q,
    };
  }

  /**
   * Start the sit / stand move. The mode switches immediately — flight input,
   * the HUD and the walk collision all belong to the destination the moment
   * the player commits — and only the camera is interpolated.
   */
  beginSeatMove(nav, to, arrived) {
    const sitting = arrived === 'cockpit';
    this.walkVelocity.set(0, 0, 0);
    this.running = false;
    this.stepPhase = 0;
    this.resetZoom();
    this.captureShipLocalCamera(this.seatFrom.p, this.seatFrom.q);
    this.seatTo = to;
    this.seatArrived = arrived;
    this.seatT = 0;
    // Which way the head was: that is let go of, and what is looked at meanwhile is kept
    this.seatHead.set(this.walkPitch + this.nod, this.walkYaw, this.rollCarry);
    if (!sitting) { _e.setFromQuaternion(this.seatFrom.q, 'YXZ'); this.seatHead.set(_e.x, _e.y, _e.z); }
    this.seatLook.yaw = this.seatLook.pitch = 0;
    const { x, z } = this.seatFrom.p, before = this.beforeSeat(_v);
    this.seatReach = seatReach(Math.hypot(x - before.x, z - before.z), wrapAnglePi(Math.PI - this.seatHead.y));
  }

  /** How far out of the chair: 0 at the controls, 1 standing where one was or will be. */
  seatPhase() { return this.seatArrived === 'walk' ? this.seatT : 1 - this.seatT; }

  /** Where the eye of whoever stands before the chair, turned round to face the cabin, is. */
  beforeSeat(out) {
    const eye = seatedEye(SEAT_PHASE.rise, 0, 0, true, _eye);
    return out.set(0, this.def.dims.seatY + eye.up, this.seatColumn() + SEAT_SLIDE + eye.ahead);
  }

  seatColumn() { return this.ship.int?.cockpit?.seat?.userData?.drivingZ ?? -7.10; }

  evalSeatMove(outP, outQ) {
    const leaving = this.seatArrived === 'walk', phase = this.seatPhase();
    const { seatHead: head, seatLook: look } = this, rise = seatRiseAt(phase), clear = seatClearAt(phase);
    let yaw, pitch, roll, level;
    if (clear > 0) {
      // On the way there: round whatever of the chair is between, and the back turned to it
      const from = this.seatFrom.p, to = this.beforeSeat(_v4), near = smootherstep01(1 - clear), far = 1 - near;
      const side = (from.x < 0 ? -1 : 1) * Math.max(Math.abs(from.x), from.z < to.z - .1 ? .85 : 0), bend = 2 * far * near;
      outP.set(far * far * from.x + bend * side * .7, lerp(from.y, to.y, near), far * far * from.z + bend * Math.max(from.z, to.z + .12) + near * near * to.z);
      yaw = head.y + wrapAnglePi(Math.PI - head.y) * near;
      pitch = lerp(head.x, seatedEye(phase, 0, 0, false, _eye).pitch, near) - .30 * Math.sin(Math.PI * near);
      roll = head.z * far;
      level = 1;
    } else {
      // In it one rides it back and is carried round with it, and then gets up out of it
      const at = leaving ? this.seatFrom.p : this.seatTo.p, column = this.seatColumn(), { seatY } = this.def.dims;
      const eye = seatedEye(phase, column - at.z, at.y - seatY, leaving, _eye), slide = seatSlideAt(phase), angle = Math.PI * seatTurnAt(phase);
      const aside = at.x * (1 - slide), kept = leaving ? 1 - smootherstep01(clamp(phase / (SEAT_PHASE.slide * 1.3), 0, 1)) : 0;
      outP.set(aside * Math.cos(angle) - eye.ahead * Math.sin(angle), seatY + eye.up, column + slide * SEAT_SLIDE - aside * Math.sin(angle) - eye.ahead * Math.cos(angle));
      yaw = angle + head.y * kept; pitch = eye.pitch + head.x * kept; roll = head.z * kept;
      level = smoothstep(rise, 0, SEAT_FREE);
    }
    outQ.setFromEuler(_e.set(clamp(pitch + look.pitch, -1.4, 1.2), yaw + look.yaw, roll, 'YXZ'));
    if (level > 0 && this.hasSurfaceGravity()) {
      this.walkLevelQuat(_levelQ);
      outQ.premultiply(_qt.identity().slerp(_levelQ, level)).normalize();
    }
  }

  /**
   * On the feet and out of the chair: whoever wants to walk already does, from where the head
   * is and as fast as it went; what is left of getting up is let go of on the way.
   */
  outOfSeat(eye, before, dt) {
    const { x, y, z } = eye, own = -.04 + this.seatLook.pitch;
    this.walkPos.set(x, 0, z);
    this.eyeOffset = y - SHIP_WALK_EYE_HEIGHT - this.rampFloorY(z, x);
    this.walkYaw = Math.PI + this.seatLook.yaw;
    this.walkPitch = clamp(own, -1.45, 1.45);
    this.nod = seatedEye(this.seatPhase(), 0, 0, true, _eye).pitch + this.seatLook.pitch - this.walkPitch;
    this.rollCarry = 0;
    this.walkVelocity.set(0, 0, dt > 1e-4 ? clamp((z - before.z) / dt, 0, .8) : 0);
    this.seatT = 1;
  }

  /** Boarding hands over a parked anchor and a spawn stance inside the hold. */
  enterShipwalk(anchorPos, anchorQuat, { x = 0, z = this.def.dims.holdEndZ - 1.6, yaw = 0, pitch = 0 } = {}) {
    this.resetZoom();
    this.shipwalk = true;
    this.parkedSeated = false;
    this.anchorPos.copy(anchorPos);
    this.anchorQuat.copy(anchorQuat);
    this.walkPos.set(x, 0, z);
    this.walkYaw = yaw;
    this.walkPitch = pitch;
    this.rollCarry = this.nod = 0;
    this.eyeOffset = 0;
    this.walkVelocity.set(0, 0, 0);
    this.running = false;
    this.stepPhase = 0;
    this.pendingSurfaceExit = false;
    this.seatT = 1;
  }

  /** The berth already walks in ship axes. Terrain supplies the same stride in that frame. */
  enterFromRamp(anchorPos, anchorQuat, { x = 0, z = this.def.dims.rampTopZ, yaw = 0, pitch = 0, roll = 0, eyeOffset = 0,
    velocity = this.walkVelocity, stepPhase = this.stepPhase, running = this.running } = {}) {
    this.shipwalk = true;
    this.parkedSeated = false;
    this.anchorPos.copy(anchorPos);
    this.anchorQuat.copy(anchorQuat);
    this.walkPos.set(x, 0, z);
    this.walkYaw = yaw;
    this.walkPitch = pitch;
    this.rollCarry = roll;
    this.nod = 0;
    this.eyeOffset = eyeOffset;
    this.walkVelocity.set(velocity?.x || 0, 0, velocity?.z || 0);
    this.running = running;
    this.stepPhase = stepPhase;
    this.pendingSurfaceExit = false;
    this.seatT = 1;
  }

  /** Sitting back down hands the camera back to cockpit controls. */
  releaseToCockpit() {
    this.resetZoom();
    this.shipwalk = false;
    this.viewMode = 'cockpit';
    this.parkedCamBlend = 1;
    this.freeYaw = 0;
    this.freePitch = 0;
  }

  openRamp() { this.rampTarget = 1; }
  closeRamp() { this.rampTarget = 0; }

  rampOpen() { return this.rampT > 0.5; }

  /* ---- per-frame ------------------------------------------------------ */

  /**
   * Early in the frame, before the camera is applied: animates the interior
   * state and — while the interior or parked seat owns the camera — exports nav.
   * @param {number} dt
   * @param {{ nav: object, landed: boolean, seatedOnPad?: boolean, planet?: object }} ctx
   */
  tick(dt, ctx) {
    const { nav, landed, seatedOnPad = false, planet = null } = ctx;
    this.t += dt;
    if (this.reach && this.t - this.reach.start >= .58) this.reach = null;
    this.parkedSeated = Boolean(seatedOnPad);

    if (dt > 0) {
      this._fpZoom = damp(this._fpZoom, this.fpZoomTarget, VIEW_ZOOM_CONFIG.fpResponse, dt);
      if (Math.abs(this._fpZoom - this.fpZoomTarget) < 5e-4) this._fpZoom = this.fpZoomTarget;
      this._chaseZoom = damp(this._chaseZoom, this.chaseZoomTarget, VIEW_ZOOM_CONFIG.chaseResponse, dt);
      if (Math.abs(this._chaseZoom - this.chaseZoomTarget) < 5e-4) this._chaseZoom = this.chaseZoomTarget;
    }

    if (this.helm) this.syncAnchor(nav);
    // Keep the hull anchor glued to the rotating/orbiting planet pad.
    if (landed && this.ship.parkedPosUniv) {
      this.anchorPos.copy(this.ship.parkedPosUniv);
      this.anchorQuat.copy(this.ship.parkedQuat);
    }

    // smoothed hull angular velocity, for the cockpit's rotational sway
    if (seatedOnPad) {
      this.angVel.set(0, 0, 0);
      this.prevQuat.copy(nav.quat);
    } else {
      // Camera sway belongs to the pilot's local axes. A yaw after a
      // ninety-degree roll should still move the head horizontally.
      _qi.copy(this.prevQuat).invert().multiply(nav.quat);
      _e.setFromQuaternion(_qi, 'YXZ');
      const invDt = 1 / Math.max(dt, 1e-4);
      if (Math.abs(_qi.w) < Math.cos(.15)) this.angVel.setScalar(0);
      else {
        this.angVel.x = damp(this.angVel.x, clamp(_e.x * invDt,-1.2,1.2), 8, dt);
        this.angVel.y = damp(this.angVel.y, clamp(_e.y * invDt,-1.2,1.2), 8, dt);
        this.angVel.z = damp(this.angVel.z, clamp(_e.z * invDt,-1.5,1.5), 8, dt);
      }
      this.prevQuat.copy(nav.quat);
    }

    /* ramp: S-curve hydraulic actuator, with a planet-local ground clamp while parked */
    // (on its way down the ramp already stops where the ground at the pad will stop it)
    const limit = landed || this.ship.parkedLocal ? this.groundClampedRampMax() : 1;
    // Streaming a different terrain mesh can change the clearance estimate
    // even while the ship is stationary. Don't jerk the deck under the pilot.
    const trackingGround = landed && !this.ship.hoverMode && this.rampTarget > .5
      && this.rampT >= this.rampMax - .002;
    this.rampMax = trackingGround ? damp(this.rampMax, limit, 2, dt) : limit;
    const target = Math.min(this.rampTarget, this.rampMax);
    const step = dt / RAMP_TRAVEL_SECONDS;
    if (this.rampT < target) this.rampT = Math.min(target, this.rampT + step);
    else if (this.rampT > target) this.rampT = Math.max(target, this.rampT - step);
    const swing = this.rampSwing();
    driveRamp(this.ship.ext, swing * RAMP_MAX_SWING);
    this.ship.rampT = swing;
    this.ship.rampMoving = Math.abs(this.rampT - target) > 1e-4;

    if (this.parkedCamBlend < 1) {
      this.parkedCamBlend = Math.min(1, this.parkedCamBlend + dt / (this.returnLens === null ? 0.70 : this.returnSpan));
      if (this.parkedCamBlend >= 1) this.returnLens = null;
    }

    this.levelled += ((this.levelling?.() ?? 0) - this.levelled) * (1 - Math.exp(-1.1 * dt));
    if (Math.abs(this.levelled) < 1e-4) this.levelled = 0;
    if (!this.shipwalk) {
      // Exact critically damped return from rest. Ease into the orbit
      // instead of snapping through the first few degrees on release.
      if (this.freeLookActive()) this.returnTime = 0;
      else {
        const rate = FREE_LOOK_CONFIG.recenterRate;
        const t = this.returnTime;
        const fraction = Math.exp(-rate * dt) * (1 + rate * (t + dt)) / (1 + rate * t);
        this.returnTime = Math.min(2, t + dt);
        this.freeYaw *= fraction;
        this.freePitch *= fraction;
        if (Math.abs(this.freeYaw) < 1e-4) this.freeYaw = 0;
        if (Math.abs(this.freePitch) < 1e-4) this.freePitch = 0;
      }
      if (seatedOnPad && this.ship.parkedPosUniv) {
        this.evalParkedCameraLocal(planet, _v, _q);
        nav.pos.copy(this.ship.parkedPosUniv).add(_v.applyQuaternion(this.ship.parkedQuat));
        nav.quat.copy(this.ship.parkedQuat).multiply(_q);
      }
      return;
    }

    /* --- the sit / stand move: input locked for its duration ------------- */
    if (this.seatT < 1) {
      const leaving = this.seatArrived === 'walk', before = _before;
      this.evalSeatMove(before, _q);
      this.seatT = Math.min(1, this.seatT + dt * seatPace(this.seatPhase(), leaving, this.seatReach));
      const up = leaving ? seatRiseAt(this.seatT) : 0, done = leaving ? up >= 1 || (up >= SEAT_FREE && movementIntent(keys).moving) : this.seatT >= 1;
      if (done && leaving) this.seatT = Math.min(this.seatT, SEAT_PHASE.rise);
      this.evalSeatMove(_v, _q);
      if (done) {
        if (leaving) this.outOfSeat(_v, before, dt);
        else {
          const { yaw, pitch } = this.seatLook;
          this.releaseToCockpit();
          this.freeYaw = yaw; this.freePitch = pitch; this.returnTime = 0;
          if (this.helm) {
            copyFlightPose(nav, this.helm);
            this.helm = null;
            this.prevQuat.copy(nav.quat);
            this.angVel.setScalar(0);
            return;
          }
        }
      }
      nav.pos.copy(this.anchorPos).add(_v.applyQuaternion(this.anchorQuat));
      nav.quat.copy(this.anchorQuat).multiply(_q);
      return;
    }

    /* --- standing: walk input, then export the stance --------------------- */
    // On the boarding frame the previous floor has already moved the
    // capsule and supplied the exact pose, including any terrain tilt.
    if (!ctx.boardedViaRamp) {
      this.walk(dt, landed);
      this.rollCarry = damp(this.rollCarry, 0, 10, dt);
      this.eyeOffset = damp(this.eyeOffset, 0, 8, dt);
      this.nod = damp(this.nod, 0, 4.5, dt);
    }

    const p = this.walkPos;
    const rampY = this.rampFloorY(p.z, p.x);
    const tip = this.rampTipLocal();
    const jumpRamp = this.ship.hoverMode === 'high' && this.rampWalkable(landed);
    const lip = tip.z - .72;
    this.rampPush = jumpRamp ? smoothstep(p.z, lip - 1.65, lip) : 0;
    const plant = jumpRamp ? smoothstep(p.z, lip - 1.05, lip - .32) : 0;
    const drive = jumpRamp ? smoothstep(p.z, lip - .32, lip) : 0;
    const crouch = plant * (1 - drive);
    _v.set(p.x, SHIP_WALK_EYE_HEIGHT + rampY + this.eyeOffset - .17 * crouch + .065 * drive, p.z);
    this.walkLevelQuat(_levelQ, { landed, planet });
    _q.setFromEuler(_e.set(this.walkPitch + this.nod - .13 * crouch + .035 * drive, this.walkYaw, this.rollCarry, 'YXZ'));
    _q.premultiply(_levelQ).normalize();
    nav.pos.copy(this.anchorPos).add(_v.applyQuaternion(this.anchorQuat));
    nav.quat.copy(this.anchorQuat).multiply(_q);

    if (this.rampWalkable(landed) && p.z > (jumpRamp ? lip : tip.z)) {
      this.pendingSurfaceExit = true;
    }
  }

  // Both the berth and the ship use this stride in hull axes. Between these
  // two calls each floor constrains the requested displacement to its plan.
  beginDeckStep(dt, input, yaw, landed) {
    const { forward: f, side: s, scale, run, moving } = movementIntent(input);
    this.running = run && moving;
    const dirX = Math.sin(yaw), dirZ = Math.cos(yaw);
    let fwdX = -dirX, fwdZ = -dirZ;
    let sideX = dirZ, sideZ = -dirX;
    if (this.hasSurfaceGravity(landed)) {
      this.walkLevelQuat(_levelQ, { landed });
      _v.set(-dirX, 0, -dirZ).applyQuaternion(_levelQ);
      const fl = Math.hypot(_v.x, _v.z);
      if (fl > 1e-4) { fwdX = _v.x / fl; fwdZ = _v.z / fl; }
      _v.set(dirZ, 0, -dirX).applyQuaternion(_levelQ);
      const sl = Math.hypot(_v.x, _v.z);
      if (sl > 1e-4) { sideX = _v.x / sl; sideZ = _v.z / sl; }
    }
    const velocity = this.walkVelocity;
    velocity.x = damp(velocity.x, (fwdX * f + sideX * s) * scale, PACE.response, dt);
    velocity.z = damp(velocity.z, (fwdZ * f + sideZ * s) * scale, PACE.response, dt);
    return velocity;
  }

  finishDeckStep(dt, dx, dz, surface) {
    if (dt <= 0) return;
    this.walkVelocity.set(dx / dt, 0, dz / dt);
    if (!surface) return; // airborne
    const moved = Math.hypot(dx, dz);
    const speed = moved / dt;
    if (speed > 0.45) {
      this.stepPhase += moved / stepDistance(this.running, false);
      if (this.stepPhase >= 1) {
        this.stepPhase %= 1;
        this.onStep?.({ running: this.running, speed, surface });
      }
    } else if (speed < 0.12) {
      this.stepPhase = Math.min(this.stepPhase, 0.65);
    }
  }

  /** WASD + Shift sprint with room collision, wall sliding and open-ramp walkout. */
  walk(dt, landed = false) {
    if (this.seatT < 1 || dt <= 0) return;
    const velocity = this.beginDeckStep(dt, keys, this.walkYaw, landed);
    const dx = velocity.x * dt, dz = velocity.z * dt;
    const p = this.walkPos;
    const x = p.x, z = p.z;
    const allowRamp = this.rampWalkable(landed);
    const D = this.def.dims;
    const rampHalfW = rampWalkHalfWidth(D);
    const rampMaxZ = allowRamp ? this.rampTipLocal().z + RAMP_RUNOUT : 6.0;
    const free = (tx, tz) => walkableIn(this.vol, tx, tz, allowRamp, rampHalfW, rampMaxZ) && doorLets(this.ship.doorway, z, tx, tz);
    if (free(p.x + dx, p.z + dz)) { p.x += dx; p.z += dz; }
    else if (free(p.x + dx, p.z)) p.x += dx;
    else if (free(p.x, p.z + dz)) p.z += dz;
    this.finishDeckStep(dt, p.x - x, p.z - z, p.z >= (D?.holdStartZ ?? 5.4) ? 'metal' : 'deck');
  }

  // The walker owns nav.pos and nav.quat. Velocity is always the ship's.
  syncAnchor(nav) {
    const { eyeY = 1.50, eyeZ = -7.70 } = this.def.dims;
    this.anchorQuat.copy(this.helm.quat);
    this.anchorPos.set(0, -eyeY, -eyeZ).applyQuaternion(this.anchorQuat).add(this.helm.pos);
    nav.vel.copy(this.helm.vel);
  }

  /* ---- camera & hull pose --------------------------------------------- */

  /**
   * Cockpit-only camera dressing: free look plus throttle shake
   * and rotational sway. Applied after main.js copies nav.quat.
   */
  applyCockpitLook(camera, drive, atmosphere = 0) {
    if (!this.isCockpit() || this.suppressCockpitSway) return;
    const blendWeight = this.parkedCamBlend < 1 ? smootherstep01(this.parkedCamBlend) : 1;
    const gust = gamePrefs.get().game.cameraShake
      ? (this.buffet || 0) * 0.0025 * blendWeight / Math.max(1, this._fpZoom) : 0;
    const shake = gamePrefs.get().game.cameraShake
      ? cockpitShakeAmplitude(drive, atmosphere) * blendWeight / Math.sqrt(Math.max(1, this._fpZoom)) : 0;
    const inEnvelope = Math.abs(this.freeYaw) <= FREE_LOOK_CONFIG.cockpitYawMax + 1e-4
      && this.freePitch >= cockpitPitchMin(this.freeYaw) - 1e-4
      && this.freePitch <= FREE_LOOK_CONFIG.cockpitPitchMax + 1e-4;
    let lookY = (this.freeYaw - this.angVel.y * .029) * blendWeight;
    let lookX = (this.freePitch - this.angVel.x * .022) * blendWeight;
    // What the ship does to whoever sits in her (ship-weight.js).
    const { weight } = this.ship, felt = weight && gamePrefs.get().game.cameraShake ? blendWeight / Math.max(1, this._fpZoom) : 0;
    if (felt) camera.position.add(_v.set(weight.headX.x, weight.headY.x, weight.headZ.x).multiplyScalar(felt).applyQuaternion(camera.quaternion));
    if (inEnvelope) {
      lookY = clamp(lookY, -FREE_LOOK_CONFIG.cockpitYawMax, FREE_LOOK_CONFIG.cockpitYawMax);
      lookX = clamp(lookX, cockpitPitchMin(lookY), FREE_LOOK_CONFIG.cockpitPitchMax);
    }
    _e.set(
      lookX + (felt && weight.nod.x * felt) + gust * (Math.sin(this.t * 6.7) + 0.3 * Math.sin(this.t * 39)) + Math.sin(this.t * 21) * shake * .39,
      lookY + Math.sin(this.t * 28) * shake * .29,
      (felt && weight.tilt.x * felt) - this.angVel.z * .028 * blendWeight + gust * Math.sin(this.t * 4.3),
      'YXZ',
    );
    _q.setFromEuler(_e);
    camera.quaternion.multiply(_q);
  }

  /**
   * Third-person chase camera: combines elastic rotational lag + acceleration
   * surge (so the 36 m hull visibly leads turns, banks, and surges ahead on
   * boost) with spherical free-look orbit around ship.group.position.
   * Applied after Ship.update and ground clearance have finalized ship.group.
   */
  applyChaseCamera(camera, nav, {
    dt = 0,
    stationFraming = 0,
    skim = 0,
    planet = null,
    nearestAlt = Infinity,
    state = 'space',
    angVel = null,
    boost = 0,
    boostKick = 0,
    heat = 0,
    throttle = 0,
    strafe = 0,
  } = {}) {
    const inChaseFlight = state === 'space' && this.viewMode === 'chase' && !this.shipwalk
      && !this.parkedSeated && !this.ship.landingPose;
    if (!inChaseFlight) {
      if (dt > 0) {
        this.chaseLagYaw = damp(this.chaseLagYaw, 0, 8, dt);
        this.chaseLagPitch = damp(this.chaseLagPitch, 0, 8, dt);
        this.chaseLagRoll = damp(this.chaseLagRoll, 0, 8, dt);
        this.chaseSurgeZ = damp(this.chaseSurgeZ, 0, 8, dt);
        this.chaseStrafeX = damp(this.chaseStrafeX, 0, 8, dt);
      }
      return;
    }

    const C = CHASE_CAMERA_CONFIG;
    if (dt > 0) {
      const targetYaw = angVel ? clamp(-angVel.y * C.yawLagGain, -C.yawLagMax, C.yawLagMax) : 0;
      const targetPitch = angVel ? clamp(-angVel.x * C.pitchLagGain, -C.pitchLagMax, C.pitchLagMax) : 0;
      const targetRoll = angVel ? clamp(-angVel.z * C.rollLagGain, -C.rollLagMax, C.rollLagMax) : 0;
      // Reveal the outboard spray fans during a fast low pass. Keep the
      // pilot's aim fixed and return framing control to manual zoom/orbit.
      const waterPull = smoothstep(skim, 0.02, 0.69) * 17
        * (1 - smoothstep(Math.abs(this.chaseZoom - 1), 0, 0.28));
      const targetSurgeZ = boost * C.boostPullBack + waterPull
        + boostKick * C.boostKickPullBack
        + heat * C.entryPullBack
        + Math.max(0, throttle) * C.throttlePullBack
        - Math.max(0, -throttle) * C.brakePushIn;
      const targetStrafeX = -strafe * C.strafeOffset;

      this.chaseLagYaw = damp(this.chaseLagYaw, targetYaw, C.rotLagResponse, dt);
      this.chaseLagPitch = damp(this.chaseLagPitch, targetPitch, C.rotLagResponse, dt);
      this.chaseLagRoll = damp(this.chaseLagRoll, targetRoll, C.rotLagResponse, dt);
      const released = this.ship.formationTime > 1 && this.ship.flightFormationBlend < 1;   // just out of a hangar
      this.chaseSurgeZ = damp(this.chaseSurgeZ, targetSurgeZ, released ? 1.3 : C.offsetResponse, dt);
      this.chaseStrafeX = damp(this.chaseStrafeX, targetStrafeX, C.offsetResponse, dt);

      if (Math.abs(this.chaseLagYaw) < 1e-5) this.chaseLagYaw = 0;
      if (Math.abs(this.chaseLagPitch) < 1e-5) this.chaseLagPitch = 0;
      if (Math.abs(this.chaseLagRoll) < 1e-5) this.chaseLagRoll = 0;
      if (Math.abs(this.chaseSurgeZ) < 1e-4) this.chaseSurgeZ = 0;
      if (Math.abs(this.chaseStrafeX) < 1e-4) this.chaseStrafeX = 0;
    }

    const orbitActive = this.chaseLookActive()
      || Math.abs(this.freeYaw) > 1e-4
      || Math.abs(this.freePitch) > 1e-4 || !!this.levelled;
    const hasZoom = Math.abs(this._chaseZoom - 1) > 1e-4;
    const hasElastic = Math.abs(this.chaseLagYaw) > 1e-5
      || Math.abs(this.chaseLagPitch) > 1e-5
      || Math.abs(this.chaseLagRoll) > 1e-5
      || Math.abs(this.chaseSurgeZ) > 1e-4
      || Math.abs(this.chaseStrafeX) > 1e-4;
    if (!orbitActive && !hasZoom && !hasElastic) return;

    const orbitAngle = Math.hypot(this.freeYaw, this.freePitch);
    const elasticRotWeight = 1 - smoothstep(orbitAngle, 0.05, 0.35);
    const elasticPosWeight = 1 - smoothstep(orbitAngle, 0.25, 1.1);

    const pivot = _v3.copy(this.ship.group.position);
    _qi.copy(nav.quat).invert();
    // Neutral chase arm from ship pivot to camera in nav-local space.
    _v.copy(pivot).negate().applyQuaternion(_qi);
    _v.x += this.chaseStrafeX * elasticPosWeight;
    _v.z += this.chaseSurgeZ * elasticPosWeight;
    // At the rearward end of an inspection orbit, leave the departure
    // gate visible past the nose. Keep tight zoom and narrow screens centred.
    if (stationFraming > 0) {
      const wide = stationFraming * smoothstep(this.chaseZoom, .75, 1.0) * smoothstep(camera.aspect, 1, 1.60);
      const shift = wide * smoothstep(Math.abs(this.freeYaw), 1.56, 2.95);
      // In profile the wings otherwise conceal the entire equatorial ring.
      const profile = wide * Math.sin(this.freeYaw)**2;
      _v.x += 12.5 * shift;
      _v.y += 3.8 * shift + 8.6 * profile;
      _v.z += 6 * shift + 9 * profile;
    }
    _v.multiplyScalar(this.chaseZoom);

    // Follow the turn around the hull. Turning only the lens would
    // slide the whole ship across the frame on each small correction.
    const follow = C.followOrbit * elasticRotWeight;
    _q2.setFromEuler(_e2.set(this.chaseLagPitch * follow, this.chaseLagYaw * follow, 0, 'YXZ'));
    _v.applyQuaternion(_q2);
    _q.setFromEuler(_e.set(this.freePitch, this.freeYaw, 0, 'YXZ'));
    if (this.levelled) _q.premultiply(_q2.setFromEuler(_e2.set(this.levelled, 0, 0, 'YXZ')));
    _v.applyQuaternion(_q).applyQuaternion(nav.quat).add(pivot);
    camera.position.copy(_v);

    // Apply orbit rotation, then trailing elastic lag (faded out while orbiting)
    // so during active flight the ship visibly leads turns across the frame.
    camera.quaternion.copy(nav.quat).multiply(_q);
    if (elasticRotWeight > 1e-4 && (this.chaseLagYaw || this.chaseLagPitch || this.chaseLagRoll)) {
      _q2.setFromEuler(_e2.set(
        this.chaseLagPitch * elasticRotWeight,
        this.chaseLagYaw * elasticRotWeight,
        this.chaseLagRoll * elasticRotWeight,
        'YXZ',
      ));
      camera.quaternion.multiply(_q2);
    }
    camera.quaternion.normalize();

    // Prevent the orbited/elastic chase camera from clipping below terrain.
    if (planet && !planet.isGasGiant && nearestAlt < 180) {
      _v2.copy(nav.pos).add(camera.position);
      planet.worldPositionToLocal(_v2, _v);
      const r = _v.length();
      if (r > 1) {
        _v4.copy(_v).multiplyScalar(1 / r);
        const minR = planet.surfaceRadius(_v4) + 2.5;
        if (r < minR) {
          _v4.multiplyScalar(minR);
          planet.localPositionToWorld(_v4, _v2);
          camera.position.copy(_v2).sub(nav.pos);
        }
      }
    }
  }

  /** Use the final lens, including tracking shots and photo mode. */
  syncCanopyCoat(outputHeight) {
    const coat = this.ship.mats?.glassCoat;
    if (!coat) return;
    _qi.copy(this.ship.group.quaternion).invert();
    _v.copy(this.camera.position).sub(this.ship.group.position).applyQuaternion(_qi);
    const D = this.def.dims;
    const eyeY = D?.eyeY ?? 1.50;
    const eyeZ = D?.eyeZ ?? -7.70;
    const dist = Math.hypot(_v.x, _v.y - (eyeY - 0.12), (_v.z - eyeZ) * 0.62);
    const fade = smoothstep(dist, 1.35, 3.4);
    coat.opacity = 0.80 * fade;
    coat.visible = coat.opacity > 0.01;
    coat.depthWrite = fade > 0.99;
    const back = this.ship.mats.glassBack;
    if (back) {
      back.opacity = coat.opacity;
      back.visible = coat.visible;
    }
    // How much of the flight deck this camera can see through the panes: none
    // from astern, where the glass is an edge-on mirror, all of it abeam and
    // from the bow. The frame draws the interior behind the glass while this
    // is above zero and the coat cross-fades from its baked stand-in.
    const cx = Math.abs(_v.x), cy = _v.y - 2.8, cz = _v.z + 8.0;
    // The two ends of the stair are 1.6 m apart. A ray through both
    // openings must stay within their projected width at the eye.
    const ahead = (D?.bulkheadZ ?? -4.85) - _v.z;
    this.throughStairs = ahead > 0 && cx < 1.2 + 1.6 * ahead;
    const range = Math.hypot(cx, cy, cz) || 1;
    const facing = Math.max(cx * 0.90 + cy * 0.40 - cz * 0.15, cy * 0.50 - cz * 0.87) / range;
    // At the far end of this blend a helmet is one pixel wide. Finish before
    // chooseHull retires the deck, even on approach with a long lens.
    const focal = .5 * outputHeight * this.camera.projectionMatrix.elements[5];
    const far = Math.max(135, .33 * focal);
    const sight = Math.max(1 - fade, smoothstep(facing, .10, .25));
    this.canopyReveal = sight * (1 - smoothstep(range, .70 * far, far));
  }

  /**
   * After Ship.update has written its formation/parked pose: when the first
   * person owns the view in free flight, re-place the hull from nav ∘ localCam⁻¹.
   * When parked or riding a landing/liftoff trajectory, the hull's world pose
   * is already authoritative.
   */
  applyShipPose(dt, nav, state = 'space') {
    const g = this.ship.group;
    if (this.ship.orbitalStandby && !this.ship.landingPose) return;
    if (state === 'spacewalk') {
      this.viewBlend = 1;
      g.position.copy(this.anchorPos).sub(nav.pos); g.quaternion.copy(this.anchorQuat);
      return;
    }
    const scriptedOrParked = !!this.ship.landingPose
      || state === 'landing' || state === 'takeoff' || state === 'landed'
      || state === 'walk' || state === 'skydive' || state === 'boarding'
      || (this.shipwalk && !!this.ship.parkedPosUniv && this.ship.parkAmt > 0.98);
    if (scriptedOrParked) {
      if (!this.ship.landingPose
        && (state === 'landed' || state === 'boarding'
          || (state === 'walk' && (!this.ship.hoverMode || this.ship.suppressHoverSway))
          || (this.shipwalk && this.ship.parkAmt > 0.98))
        && this.ship.parkedPosUniv) {
        g.position.copy(this.ship.parkedPosUniv).sub(nav.pos);
        g.quaternion.copy(this.ship.parkedQuat);
      }
      return;
    }

    const ownsCamera = this.ownsCamera();
    const transitioning = this.viewBlend < 1;
    if (!ownsCamera && !transitioning) return;

    if (ownsCamera) {
      if (this.shipwalk) {
        if (this.seatT < 1) {
          this.evalSeatMove(_v, _q);
        } else {
          const p = this.walkPos;
          _v.set(p.x, SHIP_WALK_EYE_HEIGHT + this.rampFloorY(p.z) + this.eyeOffset, p.z);
          _q.setFromEuler(_e.set(this.walkPitch + this.nod, this.walkYaw, this.rollCarry, 'YXZ'));
        }
      } else {
        const D = this.def.dims;
        _v.set(0, D?.eyeY ?? 1.50, D?.eyeZ ?? -7.70);
        _q.identity();
      }

      solveHullQuaternion(nav.quat, _q, _targetQ);
      _targetP.copy(_v).applyQuaternion(_targetQ).negate();
    } else {
      _targetP.copy(g.position);
      _targetQ.copy(g.quaternion);
    }

    if (transitioning) {
      this.viewBlend = Math.min(1, this.viewBlend + dt / 0.72);
      const e = smootherstep01(this.viewBlend);
      g.quaternion.slerpQuaternions(this.viewBlendFrom.q, _targetQ, e);
      g.position.lerpVectors(this.viewBlendFrom.p, _targetP, e);
      return;
    }
    g.quaternion.copy(_targetQ);
    g.position.copy(_targetP);
  }

  /** Both walking modes use BASE_FOV. */
  fovOffset() {
    const CHASE_FOV = -10;
    const COCKPIT_FOV = 4;
    if (this.shipwalk) {
      if (this.seatT < 1) {
        return COCKPIT_FOV * (1 - smoothstep(this.seatPhase(), 0, SEAT_PHASE.turn + (SEAT_PHASE.rise - SEAT_PHASE.turn) * SEAT_FREE));
      }
      return 0;
    }
    if (this.landingFovBlend !== null) {
      return THREE.MathUtils.lerp(CHASE_FOV, COCKPIT_FOV, clamp(this.landingFovBlend, 0, 1));
    }
    if (this.landingLens !== null) return this.landingLens;
    if (this.parkedCamBlend < 1) {
      const e = smootherstep01(this.parkedCamBlend);
      if (this.returnLens !== null) return THREE.MathUtils.lerp(this.returnLens, CHASE_FOV, e);
      return this.viewMode === 'cockpit'
        ? THREE.MathUtils.lerp(CHASE_FOV, COCKPIT_FOV, e)
        : THREE.MathUtils.lerp(COCKPIT_FOV, CHASE_FOV, e);
    }
    if (this.viewBlend < 1) {
      const e = smootherstep01(this.viewBlend);
      return this.isCockpit()
        ? THREE.MathUtils.lerp(CHASE_FOV, COCKPIT_FOV, e)
        : THREE.MathUtils.lerp(COCKPIT_FOV, CHASE_FOV, e);
    }
    if (this.isCockpit()) return COCKPIT_FOV;
    return CHASE_FOV;
  }

  /* ---- prompts --------------------------------------------------------- */

  /** Contextual interaction prompt for the HUD ('' when none). */
  interactPrompt(landed) {
    if (!this.shipwalk || this.seatT < 1) return '';
    const p = this.walkPos;
    const seatZ = this.def.dims?.seatZ ?? -7.35;
    const dSeat = Math.hypot(p.x, p.z - seatZ);
    if (dSeat < 1.9 && p.z < -5.5) return t('cabin.sit');
    if (p.z > this.def.dims.rampControlZ) {
      if (this.rampOccupied(p)) return '';
      if (this.ship.hoverMode === 'high') {
        if (this.rampTarget > 0.5) {
          return this.rampWalkable(true)
            ? t(jumpWords('cabin.jumpReady', this.ship.parkedPlanet))
            : t('prompt.rampOpening');
        }
        return t(jumpWords('cabin.openJump', this.ship.parkedPlanet));
      }
      if (landed) {
        if (this.rampTarget > 0.5) {
          if (!this.rampWalkable(true)) return t('prompt.rampOpening');
          return Math.cos(this.walkYaw) < -.2 ? t(this.ship.hoverMode ? 'cabin.dropOut' : 'cabin.walkOut') : t('cabin.closeRamp');
        }
        return t('prompt.openRamp');
      }
      if (this.rampTarget > 0.5 && Math.cos(this.walkYaw) < -.2 && this.rampWalkable(false)) return t('cabin.stepOutside');
      return this.rampTarget > 0.5 ? t('cabin.closeRamp') : t('prompt.openRamp');
    }
    const near = this.nearestInteractable();
    return near ? near.prompt() : '';
  }

  /* ---- ramp ground clamp ------------------------------------------------ */

  /**
   * While landed, keep the entire underside envelope of the single-piece aft
   * ramp (curved belly bulge + 0.42 m toe plate from the actual GLB mesh)
   * flush above the terrain (both analytic height and displayed quadtree mesh).
   */
  groundClampedRampMax() {
    if (this.stationRampLimit!=null) return this.stationRampLimit;
    if (this.ship.hoverMode === 'high') return 0.57;
    const planet = this.ship.parkedPlanet;
    const D = this.def.dims;
    if (!planet || !this.ship.parkedLocal || !this.ship.parkedLocalQuat || !D) return 1;
    const pivot = this.ship.ext?.rampPivot || null;
    const now = this.t;
    const deficit = planet.lod?.groundLodDeficit ?? 0;
    const cacheWindow = deficit > 0 ? 0.12 : 0.35;
    if (this._rampClampAt !== undefined && now - this._rampClampAt < cacheWindow
      && this._rampClampVal !== undefined
      && this._rampClampMode === this.ship.hoverMode
      && this._rampClampAfloat === this.ship.afloat
      && this._rampClampPlanet === planet
      && this._rampClampPad === this.ship.parkedLocal
      && this._rampClampDeficit === deficit
      && this._rampEnvelopePivot === pivot) return this._rampClampVal;
    this._rampClampAt = now;
    this._rampClampMode = this.ship.hoverMode;
    this._rampClampAfloat = this.ship.afloat;
    this._rampClampPlanet = planet;
    this._rampClampPad = this.ship.parkedLocal;
    this._rampClampDeficit = deficit;

    if (!this._rampEnvelope || this._rampEnvelopePivot !== pivot) {
      const mainDy = (D.rampTopY ?? 2.22) - D.rampHingeY;
      const mainDz = (D.rampTopZ ?? 18.25) - D.rampHingeZ;
      const mainLen = Math.hypot(mainDy, mainDz) || 1;
      const uY = mainDy / mainLen;
      const uZ = mainDz / mainLen;
      const nY = -uZ;
      const nZ = uY;
      const glbEnvelope = buildGlbRampEnvelope(pivot, uY, uZ, nY, nZ);
      this._rampEnvelope = glbEnvelope || buildAnalyticRampEnvelope(D, uY, uZ, nY, nZ);
      this._rampEnvelopeFromGlb = Boolean(glbEnvelope);
      this._rampEnvelopePivot = pivot;
    }

    const clearance = this.ship.hoverMode === 'extract' ? 0.08 : 0.015;
    const hingeX = this._rampEnvelopeFromGlb && pivot ? pivot.position.x : 0;
    const hingeY = this._rampEnvelopeFromGlb && pivot ? pivot.position.y : D.rampHingeY;
    const hingeZ = this._rampEnvelopeFromGlb && pivot ? pivot.position.z : D.rampHingeZ;
    const q = this.ship.parkedLocalQuat;
    const pad = this.ship.parkedLocal;
    const lod = planet.lod;
    const hasRenderedRadius = typeof lod?.renderedRadiusAt === 'function';
    const envelope = this._rampEnvelope;
    // Afloat there is no ground to stop on: the ramp lowers to where the
    // gear would stand, a slipway reaching about a swimmer's depth of water.
    const afloat = Boolean(this.ship.afloat);

    // The ground itself does not change under a parked ship, only the mesh that
    // is drawn of it: each point of each angle is asked for once.
    const place = [pad.x, pad.y, pad.z, q.x, q.y, q.z, q.w, hingeX, hingeY, hingeZ, planet.fullMaxFreq].join();
    if (this._rampGroundAt !== place || this._rampGroundPlanet !== planet || this._rampGroundEnvelope !== envelope) {
      this._rampGroundAt = place;
      this._rampGroundPlanet = planet;
      this._rampGroundEnvelope = envelope;
      this._rampGround = new Map();
    }

    const swingClear = (t) => {
      let ground = this._rampGround.get(t);
      if (!ground) this._rampGround.set(t, ground = new Float64Array(envelope.length).fill(NaN));
      const theta = clamp(t, 0, 1) * RAMP_MAX_SWING;
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      for (let i = 0; i < envelope.length; i++) {
        const pt = envelope[i];
        const sy = hingeY + pt.dy * c - pt.dz * s;
        const sz = hingeZ + pt.dy * s + pt.dz * c;
        if (afloat) {
          if (sy < FLOAT_RAMP_FLOOR_Y) return false;
          continue;
        }
        _v.set(hingeX + pt.x, sy, sz).applyQuaternion(q).add(pad);
        const dist = _v.length();
        _v2.copy(_v).multiplyScalar(1 / Math.max(dist, 1));
        let groundR = ground[i];
        if (Number.isNaN(groundR)) groundR = ground[i] = planet.surfaceRadius(_v2);
        if (hasRenderedRadius) {
          const meshR = lod.renderedRadiusAt(_v2);
          if (Number.isFinite(meshR) && meshR > groundR) groundR = meshR;
        }
        if (dist < groundR + clearance) return false;
      }
      return true;
    };

    let best = 0;
    if (swingClear(1)) {
      best = 1;
    } else if (swingClear(0)) {
      let lo = 0;
      let hi = 1;
      for (let i = 0; i < 12; i++) {
        const mid = (lo + hi) * 0.5;
        if (swingClear(mid)) lo = mid;
        else hi = mid;
      }
      best = lo;
    }
    this._rampClampVal = best;
    return best;
  }
}
