// Shared first-person viewmodel building blocks:
//   - Real-time planetary sun/sky environment uniforms for optic glass
//   - Where the hands are on a tool, and what they do there
//   - Critically-damped spring & pose math utilities
import * as THREE from 'three';

const Vector3 = THREE.Vector3;
const Quat = THREE.Quaternion;
const Matrix4 = THREE.Matrix4;

// ------------------------------------------------------------ math & springs

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
export const lerp = (from, to, t) => from + (to - from) * t;
export const saturate = (value) => Math.min(1, Math.max(0, value));

export function smoothstep(edge0, edge1, value) {
  const eased = saturate((value - edge0) / (edge1 - edge0));
  return eased * eased * (3 - 2 * eased);
}

export function smootherstep(value) {
  const eased = saturate(value);
  return eased * eased * eased * (eased * (6 * eased - 15) + 10);
}

export const damp = (current, target, lambda, dt) =>
  target + (current - target) * Math.exp(-lambda * dt);

export const spring = (stiffness, damping) => ({ x: 0, v: 0, k: stiffness, c: damping });

export function stepSpring(state, target, dt) {
  const steps = dt > 0.012 ? Math.ceil(dt / 8e-3) : 1;
  const stepSize = dt / steps;
  for (let i = 0; i < steps; i++) {
    state.v += ((target - state.x) * state.k - state.v * state.c) * stepSize;
    state.x += state.v * stepSize;
  }
  return state.x;
}

export const quatEuler = (x, y, z, order = 'XYZ') =>
  new Quat().setFromEuler(new THREE.Euler(x, y, z, order));

export const triangleCount = (geometry) => {
  if (!geometry?.attributes?.position) return 0;
  return (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
};

// ------------------------------------------------ shared lens sun/sky

export const SHARED_LENS_SUN = {
  dir: new THREE.Vector3(0.916, 0.225, 0.331).normalize(),
  color: new THREE.Color(1, 0.72, 0.42),
  up: new THREE.Vector3(0, 1, 0),
};

// What is left of the brightness of anything that does not follow the light of the
// world, once the exposure has opened for the dark: lit reticles, stray light in glass.
export const SHARED_LENS_HELD = { value: 1 };

export const SHARED_LENS_SKY = {
  zenith: new THREE.Color(0.055, 0.085, 0.13),
  horizon: new THREE.Color(0.95, 0.55, 0.28),
  horizonAway: new THREE.Color(0.16, 0.22, 0.3),
};

function assignVec3(dest, source, normalizeVec = false) {
  if (!source) return;
  if (source.isVector3) dest.copy(source);
  else if (Array.isArray(source)) dest.set(source[0] ?? 0, source[1] ?? 0, source[2] ?? 0);
  else if (typeof source === 'object' && 'x' in source) dest.set(source.x, source.y, source.z);
  if (normalizeVec && dest.lengthSq() > 1e-10) dest.normalize();
}

function assignColor(dest, source) {
  if (source == null) return;
  if (source.isColor) dest.copy(source);
  else if (Array.isArray(source)) dest.setRGB(source[0] ?? 0, source[1] ?? 0, source[2] ?? 0);
  else dest.set(source);
}

export function setLensEnvironment({
  sunDir,
  sunColor,
  skyZenith,
  skyHorizon,
  skyHorizonAway,
  worldUp,
  held,
} = {}) {
  if (Number.isFinite(held)) SHARED_LENS_HELD.value = held;
  assignVec3(SHARED_LENS_SUN.dir, sunDir, true);
  assignColor(SHARED_LENS_SUN.color, sunColor);
  assignVec3(SHARED_LENS_SUN.up, worldUp, true);
  assignColor(SHARED_LENS_SKY.zenith, skyZenith);
  assignColor(SHARED_LENS_SKY.horizon, skyHorizon);
  assignColor(SHARED_LENS_SKY.horizonAway, skyHorizonAway);
}

// ------------------------------------------------ Hands

export function dirInFrame(quat, vector, mirror = false) {
  const local = new Vector3(vector[0], vector[1], vector[2]).normalize().applyQuaternion(quat.clone().invert());
  if (mirror) local.x *= -1;
  return [local.x, local.y, local.z];
}

// A hand on a tool is a node where the hand is, that says how its fingers lie and
// which way the arm goes from it. The arm itself is the explorer's own, put there by
// whoever has the suit: src/surface/explorer/tool-arm.js says what all this means.
function handNode(name, hand) {
  const group = new THREE.Group();
  group.name = name;
  group.userData.hand = hand;
  return group;
}

export function createRightHandRig({
  gripPos = [0, -0.1, 0.073],
  gripQuat = null,
  palmOffset = [6e-3, -0.031, -0.085],
  fingers = null,
  indexPoses = null,
  thumb = null,
  forearm = null,
} = {}) {
  const quat = gripQuat
    ? gripQuat.clone()
    : quatEuler(-0.24, 0, 0).multiply(quatEuler(0, 0, -Math.PI / 2));
  const [, ...others] = fingers || [null, [0.62, 1.72, 0.8, 0], [0.68, 1.7, 0.8, -0.03], [0.74, 1.66, 0.8, -0.09]];
  const [ready, pulled] = indexPoses || [[0.1, 0.16, 0.1, 0.05], [0.46, 1.15, 0.5, 0]];
  const round = thumb || [
    dirInFrame(quat, [-0.85, 0.05, -0.5]),
    dirInFrame(quat, [-0.6, -0.05, -0.8]),
    dirInFrame(quat, [-0.05, -0.2, -0.97]),
  ];
  const hand = {
    side: 1,
    open: { fingers: [ready, ...others], thumb: round },
    closed: { fingers: [pulled, ...others], thumb: round },
    pull: 0,
    forearm: forearm || dirInFrame(quat, [0.27, -0.44, 0.86]),
    upperArm: dirInFrame(quat, [-.16, -.18, .97]),
  };
  const group = handNode('fp-right-hand', hand);
  group.quaternion.copy(quat);
  const grip = Array.isArray(gripPos) ? new Vector3().fromArray(gripPos) : gripPos.clone();
  const offset = Array.isArray(palmOffset) ? new Vector3().fromArray(palmOffset) : palmOffset.clone();
  group.position.copy(grip).sub(offset.applyQuaternion(quat));
  return { group, setTriggerFinger(weight) { hand.pull = clamp(weight, 0, 1); }, gripQuat: quat };
}

export function createLeftHandRig({
  fingers = null,
  thumb = null,
  forearm = null,
  supportQuat = null,
} = {}) {
  const quat = supportQuat
    ? supportQuat.clone()
    : quatEuler(0, 0, Math.PI / 2).multiply(quatEuler(0.06, 0, 0));
  const group = handNode('fp-left-hand', {
    side: -1,
    open: {
      fingers: fingers || [
        [1.27, 1.42, 0.75, 0.02],
        [1.3, 1.45, 0.75, 0],
        [1.3, 1.45, 0.75, -0.02],
        [1.33, 1.45, 0.75, -0.05],
      ],
      thumb: thumb || [
        dirInFrame(quat, [0, 0.25, -0.97], true),
        dirInFrame(quat, [0.05, 0.1, -0.99], true),
        dirInFrame(quat, [0, 0, -1], true),
      ],
    },
    forearm: forearm || dirInFrame(quat, [-0.5, -0.35, 0.79], true),
    upperArm: dirInFrame(quat, [.24, -.10, .96], true),
  });
  return { group, supportQuat: quat };
}
