// Controller aim assist on foot. A stick cannot flick the way a mouse does,
// so near a hostile target the look slows (friction) and raising the sights
// pulls part of the way onto the nearest one. Strength is a setting; zero
// turns both off. Targets come from the robots (pad.surfaces.aimTargets) as
// camera-space offsets.

import * as THREE from 'three';
import { gamePrefs } from './game-prefs.js';
import { pad } from './pad-state.js';

const RAD_PER_PX = 0.0024;
const MAX_RANGE = 160;
const SNAP_TIME = 0.13;
const points = Array.from({ length: 16 }, () => new THREE.Vector3());

let wasAiming = false;
let snap = null;

function strength() {
  return gamePrefs.get().controls.padAimAssist / 100;
}

// The target nearest the crosshair inside a cone (radians, widened for
// close targets so a body-sized area counts), or null.
function nearest(cone) {
  const source = pad.surfaces.aimTargets;
  if (!source || pad.surfaces.weapons?.usable?.() === false || pad.surfaces.weapons?.holstered?.()) return null;
  const count = source.directions(points);
  let best = null;
  for (let i = 0; i < count; i++) {
    const v = points[i];
    if (v.z > -0.5) continue;
    const dist = v.length();
    if (dist > MAX_RANGE) continue;
    const yaw = Math.atan2(v.x, -v.z);
    const pitch = Math.atan2(v.y, Math.hypot(v.x, v.z));
    const off = Math.hypot(yaw, pitch);
    const reach = Math.max(cone, Math.atan(1.2 / dist) * 1.5);
    if (off < reach && (!best || off < best.off)) best = { yaw, pitch, off, reach };
  }
  return best;
}

// Look-speed factor: down to half speed (at full strength) on a target.
export function aimAssistScale(walk, aiming) {
  const k = strength();
  if (!walk || !k) return 1;
  const t = nearest(aiming ? 0.075 : 0.05);
  if (!t) return 1;
  const close = Math.min(1, (1 - t.off / t.reach) * 1.6);
  return 1 - k * 0.5 * close;
}

// Extra look (pixels) this frame: raising the sights eases onto a target.
export function aimAssistPull(s, dt, aiming) {
  const k = strength();
  const raised = aiming && !wasAiming;
  wasAiming = aiming;
  if (!k || !aiming) { snap = null; return [0, 0]; }
  if (raised) {
    const t = nearest(0.16);
    snap = t ? { yaw: t.yaw * 0.85 * k, pitch: t.pitch * 0.85 * k, left: SNAP_TIME } : null;
  }
  if (!snap) return [0, 0];
  const step = Math.min(dt, snap.left) / SNAP_TIME;
  snap.left -= dt;
  const out = [snap.yaw * step / RAD_PER_PX, -snap.pitch * step / RAD_PER_PX];
  if (snap.left <= 0) snap = null;
  return out;
}
