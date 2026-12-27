// Shared first-person viewmodel building blocks for the surface arsenal:
//   - Real-time planetary sun/sky environment uniforms for optic glass
//   - Micro-detail & rain-bead PBR shader patcher (chainable on existing shaders)
//   - Articulated gloved hands (`buildHand`) + right/left hand rig helpers
//   - Volumetric/starburst muzzle flash (`buildMuzzleFlash`)
//   - Parallax-free reflex/holo/chevron/microdot lens (`buildOpticLens`)
//   - Live magnified scope ocular display (`buildMagnifiedScopeDisplay`)
//   - Critically-damped spring & pose math utilities
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { webgpuPort } from '../webgpu/registry.js';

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

export function countObjectTriangles(root) {
  let total = 0;
  root.traverse((object) => {
    if (object.isMesh && object.geometry) total += triangleCount(object.geometry);
  });
  return Math.round(total);
}

// ------------------------------------------------ shared lens sun/sky & rain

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

export const SHARED_RAIN_WETNESS = { value: 0 };

// Patch a MeshStandardMaterial / MeshPhysicalMaterial with procedural
// micro-detail (kind 0 = anodised, 1 = machined steel, 2 = polymer, -1 = wetness
// & rain beads only, preserving existing wear/camo shaders). Safe to chain onto
// materials that already define `onBeforeCompile`.
export function applyDetailShader(material, kind = 0, wetUniform = SHARED_RAIN_WETNESS) {
  if (!material || (!material.isMeshStandardMaterial && !material.isMeshPhysicalMaterial)) {
    return material;
  }
  if (material.userData?._vmDetailPatched) {
    material.userData._vmWetUniform = wetUniform;
    return material;
  }
  const prevCompile = material.onBeforeCompile;
  const prevCacheKey = typeof material.customProgramCacheKey === 'function'
    ? material.customProgramCacheKey.bind(material)
    : null;
  material.userData = material.userData || {};
  material.userData._vmDetailPatched = true;
  material.userData._vmWetUniform = wetUniform;

  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile && prevCompile !== THREE.Material.prototype.onBeforeCompile) {
      prevCompile(shader, renderer);
    }
    shader.uniforms.uVmDetailKind = { value: kind };
    shader.uniforms.uRain = material.userData._vmWetUniform || wetUniform;
    shader.uniforms.uVmWorldUp = { value: SHARED_LENS_SUN.up };
  };
  material.customProgramCacheKey = () => {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|vm-detail-${kind}`;
  };
  webgpuPort('viewmodel-detail')?.(material, kind, wetUniform, Boolean(prevCompile && prevCompile !== THREE.Material.prototype.onBeforeCompile));
  return material;
}

// ------------------------------------------------ Viewmodel base materials

export const VIEWMODEL_BASE_COLOURS = {
  brass: () => new THREE.MeshStandardMaterial({
    color: 0xc29a45, roughness: 0.42, metalness: 1, vertexColors: true,
  }),
  glove_fabric: () => new THREE.MeshStandardMaterial({
    color: new THREE.Color(0x23262a).multiplyScalar(0.5), roughness: 0.93, metalness: 0, vertexColors: true,
  }),
  anodized_black: () => {
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.034, 0.037, 0.043), roughness: 0.34, metalness: 0.62, vertexColors: true,
    });
    return applyDetailShader(material, 0);
  },
  gunmetal: () => {
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.042, 0.044, 0.048), roughness: 0.44, metalness: 0.76, vertexColors: true,
    });
    return applyDetailShader(material, 1);
  },
  polymer: () => {
    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(0.028, 0.030, 0.033), roughness: 0.56, metalness: 0.04, vertexColors: true,
    });
    return applyDetailShader(material, 2);
  },
};

// ------------------------------------------------ Articulated gloved hands
// Procedural glove geometry, with a shared wrist, forearm and elbow for every pose.

function mergeColored(list) {
  const valid = list.filter(Boolean).map((geometry) => {
    if (!geometry.attributes.uv) {
      geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count * 2), 2));
    }
    if (!geometry.attributes.normal) geometry.computeVertexNormals();
    return geometry;
  });
  if (!valid.length) return new THREE.BufferGeometry();
  const hasColor = valid.some((geometry) => geometry.attributes.color);
  const cleaned = valid.map((geometry) => {
    if (hasColor && !geometry.attributes.color) {
      const white = new Float32Array(geometry.attributes.position.count * 3).fill(1);
      geometry.setAttribute('color', new THREE.BufferAttribute(white, 3));
    }
    for (const attribute of Object.keys(geometry.attributes)) {
      if (!['position', 'normal', 'uv', 'color'].includes(attribute)) geometry.deleteAttribute(attribute);
    }
    return geometry;
  });
  const allIndexed = cleaned.every((geometry) => geometry.index);
  const allNonIndexed = cleaned.every((geometry) => !geometry.index);
  const normalized = allIndexed || allNonIndexed
    ? cleaned
    : cleaned.map((geometry) => (geometry.index ? geometry.toNonIndexed() : geometry));
  return mergeGeometries(normalized, false) || new THREE.BufferGeometry();
}

// Linear colour over a dark woven base. Suede palms, dark gussets and
// a single light, bonded insert across the metacarpals.
const BACK_SHADE = [5.4, 5.45, 5.1], PAD_SHADE = [4.1, 4.12, 3.9], SEAM_SHADE = [2.4, 2.45, 2.46];
const PALM_SHADE = [7.2, 6.7, 5.7], GUSSET_SHADE = [3.3, 3.4, 3.38], DARK_SHADE = [1.4, 1.5, 1.55];
const PALE_SHADE = [31, 30, 25], WELT_SHADE = [8.6, 8.6, 7.9], BAND_SHADE = [2.6, 2.65, 2.7];
const ORANGE_SHADE = [38, 9.5, 1.6], SLEEVE_SHADE = [4.2, 4.56, 4.85];
var clampUnit = (value) => (value < 0 ? 0 : value > 1 ? 1 : value);
var rampStep = (edge0, edge1, value) => ((value = clampUnit((value - edge0) / (edge1 - edge0))), value * value * (3 - 2 * value));
var signedPow = (value, power) => Math.sign(value) * Math.pow(Math.abs(value), power);
var hashNoise = (seed) => {
  let hashed = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return hashed - Math.floor(hashed);
};
var scratchPoint = new Vector3(), FINGER_AXIS = new Vector3(0, 0, -1);

class RingStrip {
  constructor(sides) {
    this.N = sides; this.P = []; this.C = []; this.weld = [];
  }
  v(point, color, shade = 1) {
    this.P.push(point.x, point.y, point.z);
    this.C.push(color[0] * shade, color[1] * shade, color[2] * shade);
  }
  rings() {
    return this.P.length / 3 / this.N;
  }
  collapse() {
    this.weld.push(this.rings() - 1);
  }
  geo(flip = false) {
    let sides = this.N, ringCount = this.rings(), indices = [];
    for (let ring = 0; ring < ringCount - 1; ring++) {
      for (let i = 0; i < sides; i++) {
        let here = ring * sides + i, next = ring * sides + (i + 1) % sides, above = here + sides, aboveNext = next + sides;
        flip ? indices.push(here, next, above, next, aboveNext, above) : indices.push(here, above, next, next, above, aboveNext);
      }
    }
    let geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(this.C, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(this.P.length / 3 * 2), 2));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    let normals = geometry.attributes.normal;
    for (let ring of this.weld) {
      let nx = 0, ny = 0, nz = 0;
      for (let i = 0; i < sides; i++) {
        nx += normals.getX(ring * sides + i); ny += normals.getY(ring * sides + i); nz += normals.getZ(ring * sides + i);
      }
      let length = Math.hypot(nx, ny, nz) || 1;
      for (let i = 0; i < sides; i++) normals.setXYZ(ring * sides + i, nx / length, ny / length, nz / length);
    }
    return geometry;
  }
}

function gridSurface(columns, rows, pointAt) {
  let positions = [], colors = [], indices = [], width = columns.length, height = rows.length;
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      let color = pointAt(columns[column], rows[row], scratchPoint);
      positions.push(scratchPoint.x, scratchPoint.y, scratchPoint.z);
      colors.push(color[0], color[1], color[2]);
    }
  }
  for (let row = 0; row < height - 1; row++) {
    for (let column = 0; column < width - 1; column++) {
      let here = row * width + column, right = here + 1, above = here + width, aboveRight = above + 1;
      indices.push(here, right, above, right, aboveRight, above);
    }
  }
  let geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(positions.length / 3 * 2), 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

var GRID_STEPS = [-1, -0.9, -0.5, 0, 0.5, 0.9, 1];
var gridEdge = (step) => (Math.abs(step) > 0.95 ? -1 : Math.abs(step) > 0.8 ? 0.82 : 1);

function gloveStrap(centerX, centerZ, halfWidth, halfLength, rise, color, surfaceY, warp = null, underside = false, columns = GRID_STEPS, rows = GRID_STEPS) {
  return gridSurface(columns, rows, (across, run, out) => {
    let px = centerX + across * halfWidth, pz = centerZ + (underside ? run : -run) * halfLength, edge = Math.min(gridEdge(across), gridEdge(run)), py = surfaceY(px, pz) + (edge < 0 ? -22e-4 : rise * edge);
    out.set(px, underside ? -py : py, pz);
    if (warp) warp(out);
    let tint = typeof color === 'function' ? color(across, run) : color, shade = edge < 0 ? 0.5 : edge < 1 ? 0.8 : 1;
    return [tint[0] * shade, tint[1] * shade, tint[2] * shade];
  });
}

export const HAND_FINGERS = [
  { base: [-0.031, 0, -0.094], len: [0.044, 0.026, 0.022], rad: [96e-4, 9e-3, 83e-4, 76e-4] },
  { base: [-0.0105, 1e-3, -0.099], len: [0.049, 0.03, 0.023], rad: [97e-4, 91e-4, 84e-4, 77e-4] },
  { base: [0.0105, 0, -0.095], len: [0.045, 0.028, 0.022], rad: [94e-4, 88e-4, 81e-4, 74e-4] },
  { base: [0.03, -2e-3, -0.086], len: [0.035, 0.021, 0.02], rad: [84e-4, 78e-4, 72e-4, 66e-4] },
];

var SECTION_ANGLES = [12, 34, 44, 68, 90, 112, 136, 146, 168, 192, 220, 245, 270, 295, 320, 348].map((degrees) => degrees * Math.PI / 180);
const SECTION_COUNT = SECTION_ANGLES.length, PAD_SWELL = .00055, FINGER_BUMP = [.1, .10, .068];
const digitStations = [.10, .14, .17, .20, .24, .28, .34, .41, .5, .59, .66, .72, .76, .80, .83, .86, .90];

function buildDigit(spec) {
  let strip = new RingStrip(SECTION_COUNT), { base: base, qs: quats, len: lengths, rad: radii } = spec, pads = spec.pads || [1, 1, 0], patchJoint = spec.patchJ ?? 1, bump = spec.bump || FINGER_BUMP, tipWidth = spec.tipW || 1, tipHeight = spec.tipH || 1, joints = [], axes = [], cursor = base.clone();
  for (let bone = 0; bone < 3; bone++) {
    joints.push(cursor.clone());
    axes.push(FINGER_AXIS.clone().applyQuaternion(quats[bone + 1]));
    cursor.addScaledVector(axes[bone], lengths[bone]);
  }
  let rootAxis = FINGER_AXIS.clone().applyQuaternion(quats[0]), axisBefore = (joint) => (joint ? axes[joint - 1] : rootAxis);
  let jointNormals = [0, 1, 2].map((joint) => new Vector3().addVectors(axisBefore(joint), axes[joint]).normalize());
  let jointSide = (point, joint) => (point.x - joints[joint].x) * jointNormals[joint].x + (point.y - joints[joint].y) * jointNormals[joint].y + (point.z - joints[joint].z) * jointNormals[joint].z;
  let clipAhead = (point, joint) => {
    let side = jointSide(point, joint);
    if (side > 0) point.addScaledVector(axisBefore(joint), -side / axisBefore(joint).dot(jointNormals[joint]));
  };
  let clipBehind = (point, joint) => {
    let side = jointSide(point, joint);
    if (side < 0) point.addScaledVector(axes[joint], -side / axes[joint].dot(jointNormals[joint]));
  };
  let vertex = new Vector3(), rotation = new Quat();
  let addRing = (quat, center, radius, style) => {
    let backScale = style.kD || 1, palmScale = style.kP || 1, occlusion = style.ao || 1;
    for (let slot = 0; slot < SECTION_COUNT; slot++) {
      let cosine = Math.cos(SECTION_ANGLES[slot]), sine = Math.sin(SECTION_ANGLES[slot]), onBack = slot >= 1 && slot <= 7, onPad = slot >= 2 && slot <= 6;
      let px = radius * cosine, py = sine > 0 ? radius * 0.96 * sine * (onPad ? backScale : 1 + (backScale - 1) * 0.4) : radius * 0.98 * sine * palmScale;
      if (style.pad && onPad) { px += cosine * PAD_SWELL * style.pad; py += sine * PAD_SWELL * style.pad; }
      // Raised welt on each side, gathered fabric under the flexion crease.
      if (slot === 0 || slot === 8) px += cosine * .00063 * Math.min(1, radius / .005);
      if (sine < 0 && style.fold) py -= sine * .00065 * style.fold;
      if (sine > 0 && style.gather) {
        const crease = Math.sin(style.gather * 28 + .9 * Math.sin(2 * SECTION_ANGLES[slot]) + spec.base.x * 121);
        const pleat = Math.sin(44 * style.gather + 1.7 * cosine + spec.base.z * 50);
        const tension = rampStep(.55, .91, style.gather) + rampStep(.38, .11, style.gather);
        py += sine * (.0006 * pleat + .00027 * crease - .00027) * tension;
      }
      px *= style.wx || 1; py *= style.wy || 1;
      vertex.set(px, py, 0).applyQuaternion(quat).add(center);
      if (style.a >= 0) clipAhead(vertex, style.a);
      if (style.b >= 0) clipBehind(vertex, style.b);
      let tone = onBack ? BACK_SHADE : slot >= 10 && slot <= 14 ? PALM_SHADE : GUSSET_SHADE, shade = occlusion;
      // Continuous leather over the joints, gussets down the sides.
      if (style.pad && onPad) shade *= 1 + .36 * style.pad;
      if (style.gather && sine > 0) shade *= 1 + .14 * Math.cos(44 * style.gather + 1.7 * cosine + spec.base.z * 50);
      if (slot === 1 || slot === 7) shade *= .64;
      if (style.patch && onPad) shade *= .96;
      if (style.saddle && slot >= 8) tone = PALM_SHADE;
      if (slot === 0 || slot === 8) tone = WELT_SHADE;
      if (slot === 9 || slot === 15) shade *= .66;
      if (slot >= 9) shade *= style.aoP || 1;
      if (slot === 7 && style.stitch) tone = WELT_SHADE;
      strip.v(vertex, tone, shade);
    }
  };
  const thumb = !!spec.saddle;
  const root = joints[0].clone().addScaledVector(rootAxis, -(spec.rootBack ?? .012));
  addRing(quats[0], scratchPoint.copy(root).addScaledVector(rootAxis, -.002), 1e-5, { a: 0, b: -1, ao: .5 });
  strip.collapse();
  addRing(quats[0], root, radii[0] * (spec.rootK || 1), { a: 0, b: -1, ao: spec.rootAo || .5, saddle: thumb });
  if (thumb) {
    // Smooth saddle from the palm into the thumb. No joint plane at its
    // root. A straight cut there produces a visible notch in opposition.
    const tipEnd = joints[0].clone().addScaledVector(axes[0], lengths[0] * .64);
    const curve = new THREE.QuadraticBezierCurve3(root, joints[0], tipEnd);
    for (let j = 1; j <= 13; j++) {
      const step = j / 13;
      const radius = radii[0] * (.67 + .36 * Math.sin(Math.PI * step) + .135 * step);
      rotation.slerpQuaternions(quats[0], quats[1], step);
      addRing(rotation, curve.getPoint(step, scratchPoint), radius, { a: -1, b: -1, saddle: true,
        gather: step * .4, ao: .96 + .049 * Math.sin(step * 14) });
    }
  }
  for (let bone = 0; bone < 3; bone++) {
    for (let step = 0; step <= 6 && !(thumb && bone === 0); step++) {
      const blend = step / 6;
      rotation.slerpQuaternions(quats[bone], quats[bone + 1], blend);
      addRing(rotation, scratchPoint.copy(joints[bone]).addScaledVector(step < 3 ? axisBefore(bone) : axes[bone], (blend - .5) * .0035), radii[bone], {
        a: blend < 0.5 ? bone : -1, b: blend < 0.5 ? -1 : bone,
        kD: 1 + bump[bone] * Math.sin(Math.PI * blend),
        patch: bone === patchJoint, saddle: spec.saddle && bone < 2,
        wx: bone === 2 ? 1 + (tipWidth - 1) * 0.5 : 1, wy: bone === 2 ? 1 + (tipHeight - 1) * 0.5 : 1,
        ao: bone === 0 && !spec.rootAo ? .72 + .28 * blend : 1, aoP: .88 - .21 * Math.sin(Math.PI * blend),
      });
    }
    if (bone < 2) {
      for (const blend of digitStations) {
        if (thumb && bone === 0 && blend < .65) continue;
        const flare = bone === 0 ? .15 * (1 - rampStep(.1, .72, blend)) : 0;
        const radius = (radii[bone] + (radii[bone + 1] - radii[bone]) * blend) * (1 + flare - .034 * Math.sin(Math.PI * blend));
        const padWeight = rampStep(.21, .3, blend) * rampStep(.79, .7, blend);
        addRing(quats[bone + 1], scratchPoint.copy(joints[bone]).addScaledVector(axes[bone], lengths[bone] * blend), radius, {
          a: bone + 1, b: bone, pad: pads[bone] && padWeight,
          fold: blend === .17 || blend === .83, gather: blend, stitch: blend === .34 || blend === .66,
          saddle: spec.saddle && bone === 0, ao: bone === 0 && !spec.rootAo ? 0.86 + 0.14 * rampStep(0, 0.5, blend) : 1,
        });
      }
    } else {
      let tipRadius = radii[3], tipReach = lengths[2] - tipRadius;
      addRing(quats[3], scratchPoint.copy(joints[2]).addScaledVector(axes[2], lengths[2] * 0.2), radii[2] * 0.97, { a: -1, b: 2, stitch: 1, wx: tipWidth, wy: tipHeight });
      addRing(quats[3], scratchPoint.copy(joints[2]).addScaledVector(axes[2], lengths[2] * 0.42), (radii[2] + tipRadius) * 0.5, { a: -1, b: 2, kP: 1.08, wx: tipWidth, wy: tipHeight });
      for (let angle of [0, 0.6, 1.05, 1.36]) {
        addRing(quats[3], scratchPoint.copy(joints[2]).addScaledVector(axes[2], tipReach + tipRadius * 1.08 * Math.sin(angle)), tipRadius * Math.cos(angle), { a: -1, b: -1, kP: 1.06, wx: tipWidth, wy: tipHeight });
      }
      addRing(quats[3], scratchPoint.copy(joints[2]).addScaledVector(axes[2], tipReach + tipRadius * 1.08), 1e-5, { a: -1, b: -1 });
      strip.collapse();
    }
  }
  return strip.geo();
}

var quatYaw = (angle) => new Quat().setFromAxisAngle(new Vector3(0, 1, 0), angle);
var quatPitch = (angle) => new Quat().setFromAxisAngle(new Vector3(1, 0, 0), angle);

function buildFinger(finger, pose) {
  let quats = [quatYaw(pose[3] || 0)];
  for (let joint = 0; joint < 3; joint++) quats.push(quats[joint].clone().multiply(quatPitch(-pose[joint])));
  return buildDigit({ base: new Vector3(finger.base[0], finger.base[1], finger.base[2]), qs: quats, len: finger.len, rad: finger.rad });
}

function thumbFrame(direction, sideHint) {
  let back = direction.clone().negate(), side = new Vector3().crossVectors(sideHint, back);
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize();
  let upAxis = new Vector3().crossVectors(back, side);
  return new Quat().setFromRotationMatrix(new Matrix4().makeBasis(side, upAxis, back));
}

function buildThumb(directions) {
  let axes = directions.map((axis) => new Vector3(axis[0], axis[1], axis[2]).normalize()), sideHint = new Vector3(-0.72, 0.69, 0), quats = [], spread = axes[2].clone().sub(axes[0]);
  if (spread.length() > 0.12) sideHint.multiplyScalar(0.25).addScaledVector(spread.normalize(), -1);
  for (let joint = 0; joint < 3; joint++) quats.push(thumbFrame(axes[joint], sideHint));
  quats.unshift(thumbFrame(new Vector3(-.75, -.17, -.64).normalize(), sideHint));
  return buildDigit({
    base: new Vector3(-0.028, -7e-3, -0.014), qs: quats, len: [0.044, 0.031, 0.026], rad: [0.0165, 0.0118, 0.011, 0.01],
    pads: [0, 1, 0], patchJ: 2, bump: [0, .13, .08], tipW: 1.12, tipH: 0.86, saddle: 1, rootBack: .023, rootK: .67, rootAo: 1,
  });
}

var PALM_BASE_Z = 6e-3;
var knuckleLineZ = (px) => -0.0975 + 0.0125 * Math.pow((px + 8e-3) / 0.04, 2);
var palmFrontZ = (px) => knuckleLineZ(px) + 6e-3;
var palmHalfWidth = (along) => 0.029 + 0.014 * rampStep(0.05, 0.85, along);
var palmTopHeight = (along) => 0.0185 - 65e-4 * rampStep(0.1, 1, along);
var palmUnderDepth = (along) => 0.0185 + 3e-3 * Math.sin(Math.PI * clampUnit(along * 1.6)) - 55e-4 * rampStep(0.3, 1, along);

function palmBackHeight(px, pz) {
  let along = clampUnit((PALM_BASE_Z - pz) / (PALM_BASE_Z - palmFrontZ(px))), across = Math.min(0.999, Math.abs(px / palmHalfWidth(along)));
  return palmTopHeight(along) * Math.pow(1 - Math.pow(across, 2.5), 0.4);
}

function buildPalm() {
  const strip = new RingStrip(64), point = new Vector3();
  const sections = Array.from({ length: 65 }, (_, j) => [j / 64, 0, 1, 1]);
  sections.push([1, -.005, .80, 1], [1, -.009, .45, .985], [1, -.0105, .04, .97]);
  for (let [along, zShift, heightScale, widthScale] of sections) {
    let halfWidth = palmHalfWidth(along) * widthScale, topHeight = palmTopHeight(along) * heightScale, underDepth = palmUnderDepth(along) * heightScale;
    for (let slot = 0; slot < strip.N; slot++) {
      let angle = (slot + 0.5) / strip.N * Math.PI * 2, cosine = Math.cos(angle), sine = Math.sin(angle);
      let px = halfWidth * signedPow(cosine, 0.8), py = sine >= 0 ? topHeight * signedPow(sine, 0.8) : underDepth * signedPow(sine, 0.8) * (1 + 0.14 * Math.max(0, px / halfWidth) * Math.sin(Math.PI * along));
      let tone = sine > .3 ? BACK_SHADE : sine < -.3 ? PALM_SHADE : GUSSET_SHADE, shade = 1;
      if (sine < 0) {
        // A broad thumb pad and a smaller heel flank the hollow of the
        // palm. Shallow diagonal ribs follow the natural gripping crease.
        const lateral = px / halfWidth;
        const heel = Math.exp(-(((px + .019) / .014) ** 2 + ((along - .34) / .29) ** 2));
        const outer = Math.exp(-(((lateral - .54) / .33) ** 2 + ((along - .33) / .21) ** 2));
        const line = along - .55 - .10 * lateral - .08 * lateral ** 2;
        const groove = Math.exp(-((line / .043) ** 2));
        const press = rampStep(.04, .15, line) * rampStep(.39, .31, line) * rampStep(.91, .61, Math.abs(lateral));
        const ribWave = .5 - .5 * Math.cos(103 * line);
        const sink = Math.sin(Math.PI * along) * rampStep(0, .48, -sine);
        py -= (.004 * heel + .0026 * outer - .0015 * groove - .0014 * (1 - Math.abs(lateral))
          + press * (.0011 + .0013 * ribWave)) * sink;
        shade *= .78 + .23 * heel + .26 * outer - .33 * groove - .25 * press * (1 - ribWave);
        if (outer > .45 || press > .36) tone = PAD_SHADE;
        if (outer > .33 && outer < .49) shade *= .58;
      }
      point.set(px, py, PALM_BASE_Z + (palmFrontZ(px) - PALM_BASE_Z) * along + zShift);
      if (along < .25) shade *= .81 + .19 * along / .25;
      if (zShift < 0) { tone = GUSSET_SHADE; shade = 0.7 + zShift * 30; }
      strip.v(point, tone, shade);
    }
  }
  // Close the palm behind the four finger roots. Splayed fingers must not
  // expose an open slit when viewed along the fingertips.
  for (let slot = 0; slot < strip.N; slot++) strip.v(point.set(0, 0, -.09), GUSSET_SHADE, .55);
  strip.collapse();
  return strip.geo();
}

function buildThumbWeb(thumbDir) {
  let strip = new RingStrip(24), point = new Vector3(), onThumb = new Vector3(), onEdge = new Vector3(), chord = new Vector3(), normal = new Vector3();
  // A soft saddle with a concave free edge. A straight loft from the
  // index to the thumb produces a flat triangular web when the hand opens.
  const base = new Vector3(-.028, -.007, -.014);
  const hollow = new Vector3(-.039, -.004, -.035);
  const root = new Vector3(-.022, -.003, -.017);
  const edge = new Vector3(-.036, -.002, -.082);
  const distal = base.clone().addScaledVector(thumbDir, .043);
  const middle = new Vector3(), tangent = new Vector3();
  for (let step = 0; step <= 22; step++) {
    const run = .01 + .99 * step / 22;
    const remain = 1 - run;
    // One edge travels with the metacarpal, the other dives into the
    // palm. Shorten the web as the thumb folds beneath the fingers.
    onThumb.copy(root).lerp(distal, run);
    onEdge.copy(root).lerp(edge, run);
    chord.subVectors(onThumb, onEdge).normalize();
    middle.copy(onThumb).lerp(onEdge, .5);
    tangent.subVectors(middle, root);
    normal.crossVectors(chord, tangent).normalize();
    if (normal.y < 0) normal.negate();
    const length = onThumb.distanceTo(onEdge) * .52 + .008 * remain;
    const thickness = .0138 * (1 - .51 * run);
    for (let slot = 0; slot < strip.N; slot++) {
      const theta = Math.PI * 2 * slot / strip.N;
      const along = Math.cos(theta), height = Math.sin(theta);
      point.copy(middle).addScaledVector(chord, length * along);
      const curve = (1 - along * along) * run * run * .90;
      point.lerp(hollow, curve);
      point.addScaledVector(normal, height * thickness * (1 - .36 * curve) * Math.sin(Math.PI * Math.pow(run, 1.5)) ** .32);
      if (step === 0) point.copy(root);
      strip.v(point, height < 0 ? PALM_SHADE : BACK_SHADE, .86 + .09 * Math.cos(13 * run - along));
    }
  }
  let geometry = strip.geo(), positions = geometry.attributes.position, indices = geometry.index.array, volume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    onThumb.fromBufferAttribute(positions, indices[i]);
    onEdge.fromBufferAttribute(positions, indices[i + 1]);
    point.fromBufferAttribute(positions, indices[i + 2]);
    volume += onThumb.dot(onEdge.cross(point));
  }
  if (volume < 0) {
    for (let i = 0; i < indices.length; i += 3) {
      let swap = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = swap;
    }
    geometry.computeVertexNormals();
  }
  return geometry;
}

function mirrorGeometry(geometry) {
  geometry.scale(-1, 1, 1);
  if (!geometry.index) {
    let count = geometry.attributes.position.count, indices = new Uint32Array(count);
    for (let i = 0; i < count; i++) indices[i] = i;
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  }
  let indices = geometry.index.array;
  for (let i = 0; i < indices.length; i += 3) {
    let swap = indices[i + 1]; indices[i + 1] = indices[i + 2]; indices[i + 2] = swap;
  }
  return geometry;
}

export function buildHand(opts) {
  let parts = [], debug = opts.debugParts || null;
  let add = (name, geometry) => { parts.push(geometry); if (debug) debug.push([name, geometry]); return geometry; };
  add('palm', buildPalm());
  // A single shaped back wraps the knuckles and blends into the gauntlet.
  // Piping, topstitching and the bonded scuff panel share vertices.
  const stations = Array.from({ length: 89 }, (_, j) => j / 88);
  const cuts = Array.from({ length: 65 }, (_, j) => j / 32 - 1);
  add('dorsal', gridSurface(cuts, stations, (across, run, out) => {
    const side = Math.abs(across);
    const px = across * (.025 + .016 * rampStep(.04, .80, run) - .005 * rampStep(.78, 1, run))
      - .0015 * (1 - run) - .005 * Math.max(0, -across) * Math.sin(Math.PI * 1.45 * run);
    const along = run + (.016 * across + .07 * (run - .5) * side ** 3) * Math.sin(run * Math.PI);
    // Scallop the seam between the four roots. Curl the leading edge down
    // into the bend instead of leaving a straight flap above a closed fist.
    let weight = 0, bend = 0, root = 0, peak = 0;
    for (const [j, { base }] of HAND_FINGERS.entries()) {
      const falloff = Math.exp(-(((px - base[0]) / .0076) ** 2));
      const pose = j === 0 && opts.indexPoses ? opts.indexPoses[0] : opts.fingers[j];
      weight += falloff;
      root += base[2] * falloff;
      bend += pose[0] * falloff;
      peak = Math.max(peak, falloff);
    }
    const curl = rampStep(.05, 1.15, bend / weight);
    const seam = root / weight + .002 - peak * (.010 - .004 * curl);
    const profile = knuckleLineZ(px) - .009 + .004 * across ** 4;
    const front = profile + (seam - profile) * rampStep(.67, 1, run);
    const pz = .004 + along * (front - .004) + .005 * Math.sin(Math.PI * run) * across * across;
    const edge = Math.min(run, 1 - run, (1 - side) * .45);
    let knuckles = 0;
    for (const { base } of HAND_FINGERS) {
      knuckles += Math.exp(-(((px - base[0]) / .009) ** 2 + ((run - .86) / .16) ** 2));
    }
    // The saddle narrows at the wrist and follows the line of the
    // metacarpals. Sink a double seam into the leather on either side.
    const topEdge = .718 + .055 * across - .087 * across * across;
    const bottom = .16 + .061 * side ** 2 + .019 * across;
    const margin = Math.min(topEdge - run, run - bottom, (.58 + .14 * run - Math.abs(across - .06)) * .34);
    const insert = rampStep(-.02, .036, margin);
    const piping = Math.exp(-(((margin - .023) / .012) ** 2));
    const stitch = Math.exp(-((margin / .011) ** 2));
    const pull = run + .052 * across + .027 * Math.sin(4 * across + 3.2 * run);
    const gather = Math.sin(97 * pull + 1.1 * Math.cos(7 * across)) * Math.exp(-(((pull - .167) / .12) ** 2));
    const crease = Math.sin(56 * run + 6.4 * across + Math.sin(across * 7) + .83 * Math.cos(run * 21 - across * 4))
      * (1 - .88 * insert) * (.69 + .31 * Math.sin(17 * run + 4 * across));
    const dart = run - .71 - .12 * across + .036 * Math.sin(5 * across);
    const joint = Math.exp(-((dart / .029) ** 2)) - .8 * Math.exp(-(((dart + .036) / .022) ** 2));
    const crown = .0019 + .0035 * knuckles + .0011 * insert + .00042 * piping - .0005 * stitch
      + .00081 * gather + .00085 * joint * (1 - .48 * curl) + .00079 * crease;
    const turn = rampStep(.8, 1, run);
    const py = palmBackHeight(px, pz) + crown * rampStep(0, .09, edge) - .005 * (1 - rampStep(0, .06, edge))
      - turn * (.002 + .0048 * curl + .003 * (1 - peak));
    out.set(px, py, pz);
    if (edge < .02) return run > .9 ? PAD_SHADE : SEAM_SHADE;
    const stitchRun = Math.abs(across - .06) > .53 && run < topEdge - .044 && run > bottom + .036 ? run : px * 10;
    const thread = piping * (Math.cos(139 * stitchRun) > -.26 ? 1 : .15);
    const wear = 1 + .067 * Math.cos(43 * across + 17 * run) * Math.sin(87 * run + across) + .1 * joint;
    const padWeight = insert * rampStep(.26, .56, run) * (1 - rampStep(.68, .75, run));
    const value = (4.6 + insert * 1.7 + padWeight * 1.25 + knuckles * .6 + .95 * crease + .8 * gather)
      * (1 - .58 * stitch) * wear + 4.3 * thread;
    // Keep the HALCYON rescue stripe in the binding, clear of the flexion line.
    if (margin > .022 && run < bottom + .057 && across > -.47 && across < -.05) return [28, 8.6, 2.3];
    if (margin > .022 && run < bottom + .057 && across > .04 && across < .18) return [22, 23, 21];
    return [value * (1 + .11 * insert), value, value * (1 - .11 * insert)];
  }));
  // Finger roots overlap the same palm in the open and closed meshes.

  let indexGeos = [];
  for (let finger = 0; finger < 4; finger++) {
    if (finger === 0 && opts.indexPoses) {
      for (let pose of opts.indexPoses) indexGeos.push(buildFinger(HAND_FINGERS[0], pose));
      continue;
    }
    add('finger' + finger, buildFinger(HAND_FINGERS[finger], opts.fingers[finger]));
  }
  add('thumb', buildThumb(opts.thumb));
  add('web', buildThumbWeb(new Vector3(opts.thumb[0][0], opts.thumb[0][1], opts.thumb[0][2]).normalize()));

  let forearmDir = new Vector3(opts.forearm[0], opts.forearm[1], opts.forearm[2]).normalize();
  const wristZ = 0.022;
  // Distances are in metres. A longer sleeve continues up the upper arm.
  const elbowZ = wristZ + 0.245;
  const elbowBlend = 0.034;
  const upperArmDir = new Vector3().fromArray(opts.upperArm ?? [0, -.25, .97]).normalize();
  const center = new Vector3(), tangent = new Vector3(), sectionQ = new Quat();
  let forearmQ = new Quat().setFromUnitVectors(new Vector3(0, 0, 1), forearmDir), identQ = new Quat(), tmpQ = new Quat();
  let bendWrist = (point) => {
    tmpQ.slerpQuaternions(identQ, forearmQ, rampStep(2e-3, 0.042, point.z));
    point.z -= wristZ; point.applyQuaternion(tmpQ); point.z += wristZ;
    return point;
  };
  {
    let strip = new RingStrip(40), point = new Vector3();
    const profile = [
      [-.012, -.003, SEAM_SHADE, .68], [-.009, .0014, PAD_SHADE, .74], [-.007, .002, BACK_SHADE, 1],
      [-.003, .0025, BACK_SHADE, .87], [.001, .002, SEAM_SHADE, .95], [.004, .0028, PAD_SHADE, .82],
      [.007, .0031, BACK_SHADE, .89], [.010, .0019, PAD_SHADE, .7], [.012, .003, BAND_SHADE, 1.2],
      [.0305, .0032, BAND_SHADE, 1.2], [.032, .002, WELT_SHADE, .7], [.04, .002, WELT_SHADE, 1],
      [.054, .0024, WELT_SHADE, 1], [.058, .0026, PALE_SHADE, .7], [.058, -.004, WELT_SHADE, .4],
    ];
    for (let [py, swell, tone, shade] of profile) {
      for (let seg = 0; seg < strip.N; seg++) {
        let angle = (seg + 0.5) / strip.N * Math.PI * 2, sine = Math.sin(angle);
        const crimp = py < .012 ? .0011 * Math.sin(5 * angle + py * 560) + .0005 * Math.sin(13 * angle - py * 165) : 0;
        strip.v(bendWrist(point.set((0.0296 + swell + crimp) * signedPow(Math.cos(angle), 0.8), (sine >= 0 ? 0.0185 + swell : 0.0204 + swell) * signedPow(sine, 0.8), py)), tone, shade);
      }
    }
    add('cuff', strip.geo(true));
  }
  // A soft hook-and-loop closure wraps the wrist. Its folded edge ends
  // on the thumb side so the tail stays clear of the pressure lock.
  const strapCuts = Array.from({ length: 37 }, (_, j) => j / 18 - 1);
  add('strapTab', gridSurface(strapCuts, strapCuts, (across, run, out) => {
    const px = .0235 * across - .003;
    const pz = .0215 - .0076 * run * (1 - .26 * across ** 6) - .0017 * across;
    const edge = Math.max(Math.abs(run), Math.abs(across));
    const height = .0217 * (1 - (Math.abs(px) / .0328) ** 2.5) ** .4;
    const rimWeight = Math.exp(-(((edge - .81) / .069) ** 2));
    out.set(px, height + .0015 + .0005 * rimWeight - .003 * rampStep(.85, 1, edge), pz);
    bendWrist(out);
    if (edge > .9) return SEAM_SHADE;
    if (rimWeight > .4 && (Math.round(18 * (across + run)) % 3)) return WELT_SHADE;
    if (across < -.53 && Math.abs(run) < .51) return across < -.68 ? ORANGE_SHADE : PALE_SHADE;
    return PAD_SHADE;
  }));
  add('pullTab', gloveStrap(3e-3, 4e-3, 65e-4, 0.0115, 22e-4, ORANGE_SHADE, () => 0.022, bendWrist, true));
  const cuff = new RingStrip(48);
  for (const [z, ringRadius, color] of [
    [.031, .024, BAND_SHADE], [.032, .034, BAND_SHADE], [.034, .036, WELT_SHADE], [.037, .0365, PALE_SHADE],
    [.04, .0365, PALE_SHADE], [.041, .035, BAND_SHADE], [.043, .035, BAND_SHADE], [.044, .037, ORANGE_SHADE],
    [.049, .038, ORANGE_SHADE], [.05, .038, WELT_SHADE], [.056, .0385, BAND_SHADE], [.059, .039, WELT_SHADE],
    [.064, .039, WELT_SHADE], [.067, .036, BAND_SHADE], [.075, .035, BAND_SHADE], [.079, .032, BAND_SHADE],
  ]) {
    for (let i = 0; i < cuff.N; i++) {
      const angle = i * Math.PI * 2 / cuff.N;
      const latch = i % 12 < 3 && z > .041 && z < .059;
      const radius = ringRadius + (latch ? .0013 : 0);
      cuff.v(bendWrist(scratchPoint.set(radius * Math.cos(angle), radius * .85 * Math.sin(angle), z)), latch ? SEAM_SHADE : color, color === ORANGE_SHADE ? .58 : .87);
    }
  }
  add('pressure-lock', cuff.geo(true));
  const gloveCount = parts.reduce((total, geometry) => total + geometry.index.count, 0);
  if (!opts.gloveOnly) {
    let angles = [];
    for (let i = 0; i < 24; i++) {
      angles.push(i * 15);
      if (i === 4 || i === 16) angles.push(i * 15 + 11.5);
      if (i === 5 || i === 17) angles.push(i * 15 + 3.5);
    }
    angles.sort((a, b) => a - b);
    let sides = angles.length, seamA = angles.indexOf(75), seamB = angles.indexOf(255), strip = new RingStrip(sides), point = new Vector3(), sleeveEnd = wristZ + (opts.sleeve ?? 0.34);
    // Integrate the two segment directions through a rounded elbow. Rotate
    // each cross-section with the tangent so a bent sleeve retains its volume.
    const poseSection = (z) => {
      const blend = clampUnit((z - elbowZ + elbowBlend) / (2 * elbowBlend));
      const upper = Math.max(0, z - elbowZ - elbowBlend) + elbowBlend * blend * blend;
      center.copy(forearmDir).multiplyScalar(z - wristZ - upper).addScaledVector(upperArmDir, upper);
      center.z += wristZ;
      tangent.copy(forearmDir).lerp(upperArmDir, blend).normalize();
      sectionQ.setFromUnitVectors(forearmDir, tangent).multiply(forearmQ);
    };
    let rings = [[.061, 0], [.063, 1], [.065, 2], [.067, 3], [.069, 3], [.071, 4], [.073, 5]];
    let bandStations = [0.1415, 0.143, 0.157, 0.1582, 0.1662, 0.1674, 0.181, 0.1825], stations = bandStations.slice(), stationCount = Math.ceil((sleeveEnd - 0.074) / .0038);
    for (let i = 0; i <= stationCount; i++) {
      let pz = 0.074 + (sleeveEnd - 0.074) * i / stationCount;
      if (!bandStations.some((station) => Math.abs(station - pz) < 16e-4)) stations.push(pz);
    }
    stations.sort((a, b) => a - b);
    for (let pz of stations) rings.push([pz, 6]);
    let vertexIndex = 0;
    for (let [pz, kind] of rings) {
      poseSection(pz);
      for (let slot = 0; slot < sides; slot++) {
        let angle = angles[slot] * Math.PI / 180, radius, shade = 1, tone = SLEEVE_SHADE;
        if (kind === 0) { radius = 0.0292; shade = 0.4; }
        else if (kind === 1) { radius = .034; shade = .48; }
        else if (kind === 2) { radius = .036; shade = .56; }
        else if (kind === 3) {
          let ripple = Math.cos(angle * 12);
          radius = 0.0368 + 12e-4 * ripple; shade = 0.62 + 0.26 * ripple;
        } else if (kind === 4) { radius = 0.0356; shade = 0.55; }
        else if (kind === 5) { radius = 0.038; shade = 0.9; }
        else {
          let progress = clampUnit((pz - 0.0685) / (elbowZ - 0.0685));
          let weightA = 48e-4 * Math.exp(-Math.pow((progress - 0.13) / 0.11, 2));
          let weightB = 48e-4 * rampStep(0.62, 0.85, progress);
          // Past the elbow, tension smooths the outside panel. Keep shallow
          // fabric folds on the inside instead of ridges around a whole arm.
          if (opts.shoulderSocket) weightB *= .12 + .38 * (.5 + .5 * Math.sin(angle - .7));
          let foldA = Math.pow(Math.abs(Math.sin(Math.PI * pz / 0.027 + 1.7 * Math.sin(angle + 0.5) + 0.8 * Math.sin(2 * angle + 1.3))), 0.6) * 2 - 1.25;
          let foldB = Math.pow(Math.abs(Math.sin(Math.PI * pz / 0.034 + 1.9 * Math.sin(angle - 0.8) + 0.7 * Math.sin(2 * angle))), 0.6) * 2 - 1.25;
          let weave = Math.sin(pz * 40 + 2 * Math.sin(angle * 2 + 1)) + 0.6 * Math.sin(3 * angle + pz * 25);
          const muscle = .011 * Math.exp(-Math.pow((pz - .183) / .068, 2));
          const upperArm = .017 * rampStep(elbowZ - .012, elbowZ + .095, pz);
          radius = .0375 + muscle + upperArm + .003 * progress + weightA * foldA + weightB * foldB + .0016 * weave;
          shade = 0.78 + 0.26 * rampStep(-1.1, 0.5, (weightA * foldA + weightB * foldB) / (weightA + weightB + 8e-4)) + 0.04 * weave;
          if (opts.shoulderSocket) shade += (.90 - shade) * .55 * progress;
          const tension = Math.exp(-(((pz - .117) / .037) ** 2));
          const bend = .58 * Math.sin(209 * pz + 4.1 * Math.sin(angle + pz * 9))
            + .42 * Math.cos(147 * pz + 5.2 * Math.cos(angle));
          // Short asymmetric folds pull away from the watch and the
          // high-visibility band. The back of the forearm stays taut.
          const draw = pz + .021 * Math.cos(angle - .42) + .009 * Math.sin(3 * angle + 11 * pz);
          const tuck = Math.exp(-(((draw - .203) / .011) ** 2))
            - .64 * Math.exp(-(((draw - .214) / .007) ** 2));
          const crease = Math.exp(-(((draw - .126) / .009) ** 2))
            - .8 * Math.exp(-(((draw - .134) / .006) ** 2));
          const strain = tuck * (.56 + .44 * Math.sin(2 * angle)) + crease * (.71 - .29 * Math.sin(angle));
          radius += .0023 * bend * tension + .0042 * strain;
          shade *= (1 + .22 * bend * tension + .26 * strain) * (1 + .11 * Math.sin(angle * 2 - .7));
          let jitter = hashNoise(vertexIndex);
          if (pz > .1425 && pz < .1815) {
            const seam = pz < .147 || pz > .178;
            radius += seam ? .001 : .0024;
            tone = seam ? BAND_SHADE : pz > .1575 && pz < .167 ? (slot < 8 ? ORANGE_SHADE : PALE_SHADE) : SEAM_SHADE;
            shade *= .78 + .3 * jitter;
          }
        }
        if (kind > 0) {
          if (slot === seamA || slot === seamB) { radius += 19e-4; shade *= 1.3; }
          else if (Math.abs(slot - seamA) === 1 || Math.abs(slot - seamB) === 1) shade *= 0.52;
        }
        point.set(Math.cos(angle) * radius, Math.sin(angle) * radius * 0.84, 0).applyQuaternion(sectionQ).add(center);
        strip.v(point, tone, shade);
        vertexIndex++;
      }
    }
    poseSection(sleeveEnd + .006);
    for (let pz = 0; pz < sides; pz++) strip.v(center, SLEEVE_SHADE, 0.3);
    strip.collapse();
    const sleeve = strip.geo(true);
    if (opts.shoulderSocket) {
      // A posed sleeve uses the authored longitudinal station of each ring.
      // The other glove parts keep zero here and remain rigid.
      for (const part of parts) part.attributes.uv?.array.fill(0);
      for (let i = 0; i < sleeve.attributes.uv.count; i++) {
        const z = rings[Math.floor(i / sides)]?.[0] ?? sleeveEnd + .006;
        sleeve.attributes.uv.setX(i, z - wristZ);
      }
      opts.shoulderSocket.copy(center);
      if (opts.mirror) opts.shoulderSocket.x *= -1;
    }
    add('sleeve', sleeve);
  }

  let hand = {
    fabric: mergeColored(parts),
    rubber: null,
    index: indexGeos.length ? indexGeos : null,
    knuckle: HAND_FINGERS[0].base.slice(),
  };
  hand.fabric.userData.gloveCount = gloveCount;
  if (opts.mirror) {
    mirrorGeometry(hand.fabric);
    if (hand.index) hand.index.forEach(mirrorGeometry);
    hand.knuckle[0] *= -1;
  }
  return hand;
}

export function dirInFrame(quat, vector, mirror = false) {
  const local = new Vector3(vector[0], vector[1], vector[2]).normalize().applyQuaternion(quat.clone().invert());
  if (mirror) local.x *= -1;
  return [local.x, local.y, local.z];
}

function makeViewMesh(geometry, material, name = '') {
  const mesh = new THREE.Mesh(geometry, material);
  if (name) mesh.name = name;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.frustumCulled = false;
  return mesh;
}

export function createRightHandRig({
  gripPos = [0, -0.1, 0.073],
  gripQuat = null,
  palmOffset = [6e-3, -0.031, -0.085],
  fingers = null,
  indexPoses = null,
  thumb = null,
  forearm = null,
  sleeve = 0.34,
  gloveMaterial = null,
} = {}) {
  const quat = gripQuat
    ? gripQuat.clone()
    : quatEuler(-0.24, 0, 0).multiply(quatEuler(0, 0, -Math.PI / 2));
  const material = gloveMaterial || applyDetailShader(VIEWMODEL_BASE_COLOURS.glove_fabric(), 2);
  const hand = buildHand({
    mirror: false,
    fingers: fingers || [null, [0.62, 1.72, 0.8, 0], [0.68, 1.7, 0.8, -0.03], [0.74, 1.66, 0.8, -0.09]],
    indexPoses: indexPoses || [[0.1, 0.16, 0.1, 0.05], [0.46, 1.15, 0.5, 0]],
    thumb: thumb || [
      dirInFrame(quat, [-0.85, 0.05, -0.5]),
      dirInFrame(quat, [-0.6, -0.05, -0.8]),
      dirInFrame(quat, [-0.05, -0.2, -0.97]),
    ],
    forearm: forearm || dirInFrame(quat, [0.27, -0.44, 0.86]),
    upperArm: dirInFrame(quat, [-.16, -.18, .97]),
    sleeve,
  });

  const group = new THREE.Group();
  group.name = 'fp-right-hand';
  group.quaternion.copy(quat);
  const grip = Array.isArray(gripPos) ? new Vector3().fromArray(gripPos) : gripPos.clone();
  const offset = Array.isArray(palmOffset) ? new Vector3().fromArray(palmOffset) : palmOffset.clone();
  group.position.copy(grip).sub(offset.applyQuaternion(quat));

  const fabricMesh = makeViewMesh(hand.fabric, material, 'fp-right-glove');
  const triggerFingerMesh = makeViewMesh(hand.index[0].clone(), material, 'fp-trigger-finger');
  group.add(fabricMesh, triggerFingerMesh);

  const restAttr = hand.index[0].attributes;
  const pullAttr = hand.index[1].attributes;
  let shownWeight = -1;

  function setTriggerFinger(weight) {
    const clamped = clamp(weight, 0, 1);
    if (Math.abs(clamped - shownWeight) < 4e-3) return;
    shownWeight = clamped;
    const positions = triggerFingerMesh.geometry.attributes.position;
    const normals = triggerFingerMesh.geometry.attributes.normal;
    const restPos = restAttr.position.array, pullPos = pullAttr.position.array;
    const restNormal = restAttr.normal.array, pullNormal = pullAttr.normal.array;
    for (let i = 0; i < restPos.length; i++) {
      positions.array[i] = restPos[i] + (pullPos[i] - restPos[i]) * clamped;
      normals.array[i] = restNormal[i] + (pullNormal[i] - restNormal[i]) * clamped;
    }
    positions.needsUpdate = true;
    normals.needsUpdate = true;
  }
  setTriggerFinger(0);

  const tris = Math.round(triangleCount(hand.fabric) + triangleCount(hand.index[0]));
  return { group, setTriggerFinger, tris, fabricMesh, triggerFingerMesh, gripQuat: quat };
}

export function createLeftHandRig({
  fingers = null,
  thumb = null,
  forearm = null,
  sleeve = 0.34,
  supportQuat = null,
  gloveMaterial = null,
} = {}) {
  const quat = supportQuat
    ? supportQuat.clone()
    : quatEuler(0, 0, Math.PI / 2).multiply(quatEuler(0.06, 0, 0));
  const material = gloveMaterial || applyDetailShader(VIEWMODEL_BASE_COLOURS.glove_fabric(), 2);
  const hand = buildHand({
    mirror: true,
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
    forearm: forearm || dirInFrame(quat, [-0.5, -0.35, 0.79], true),
    upperArm: dirInFrame(quat, [.24, -.10, .96], true),
    sleeve,
  });

  const group = new THREE.Group();
  group.name = 'fp-left-hand';
  const fabricMesh = makeViewMesh(hand.fabric, material, 'fp-left-glove');
  group.add(fabricMesh);
  const tris = Math.round(triangleCount(hand.fabric));
  return { group, tris, fabricMesh, supportQuat: quat };
}

// ------------------------------------------------ muzzle flash

export function buildMuzzleFlash({ suppressed = false } = {}) {
  const positions = [], uvData = [], types = [], indices = [];
  const quad = (a, b, c, d, type) => {
    const base = positions.length / 3;
    for (const corner of [a, b, c, d]) positions.push(corner[0], corner[1], corner[2]);
    uvData.push(0, 0, 1, 0, 1, 1, 0, 1);
    for (let k = 0; k < 4; k++) types.push(type);
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  };
  const scale = suppressed ? 0.52 : 1;
  const farSize = 0.13 * scale, nearSize = 0.13 * 0.7 * scale;
  quad([-farSize, -farSize, -0.03 * scale], [farSize, -farSize, -0.03 * scale], [farSize, farSize, -0.03 * scale], [-farSize, farSize, -0.03 * scale], 0);
  quad([-nearSize, -nearSize, -0.09 * scale], [nearSize, -nearSize, -0.09 * scale], [nearSize, nearSize, -0.09 * scale], [-nearSize, nearSize, -0.09 * scale], 0);
  const jetRadius = 0.065 * scale, jetLength = (suppressed ? 0.22 : 0.34);
  quad([-jetRadius, 0, 0.01], [jetRadius, 0, 0.01], [jetRadius, 0, -jetLength], [-jetRadius, 0, -jetLength], 1);
  quad([0, -jetRadius, 0.01], [0, jetRadius, 0.01], [0, jetRadius, -jetLength], [0, -jetRadius, -jetLength], 1);
  const sideLength = 0.17 * scale, sideWidth = 0.05 * scale, sideLift = 0.035 * scale;
  quad([-sideLength, -sideWidth, sideLift], [sideLength, -sideWidth, sideLift], [sideLength, sideWidth, sideLift], [-sideLength, sideWidth, sideLift], 2);
  quad([-sideLength, 0, sideLift + sideWidth], [sideLength, 0, sideLift + sideWidth], [sideLength, 0, sideLift - sideWidth], [-sideLength, 0, sideLift - sideWidth], 2);
  const coreSize = 0.05 * scale, rearSize = 0.03 * (suppressed ? 0.85 : 1);
  quad([-coreSize, -coreSize, -0.01], [coreSize, -coreSize, -0.01], [coreSize, coreSize, -0.01], [-coreSize, coreSize, -0.01], 3);
  quad([-rearSize, -rearSize, 0.02], [rearSize, -rearSize, 0.02], [rearSize, rearSize, 0.02], [-rearSize, rearSize, 0.02], 4);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvData, 2));
  geometry.setAttribute('aType', new THREE.Float32BufferAttribute(types, 1));
  geometry.setIndex(indices);

  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uSeed: { value: 0 },
      uInt: { value: 0 },
      uHeat: { value: 0 },
      uJet: { value: suppressed ? 0.18 : 1 },
    },
  });
  webgpuPort('viewmodel-muzzle-flash')?.(material, suppressed);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = suppressed ? 'muzzle-flash-suppressed' : 'muzzle-flash';
  mesh.renderOrder = 10;
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------ reflex / holo optic lens

export function rectWindowPoly(centerX, centerY, width, height, chamfer = 0.0022) {
  const halfWidth = width * 0.5, halfHeight = height * 0.5;
  const cut = Math.min(chamfer, halfWidth * 0.45, halfHeight * 0.45);
  return [
    [centerX - halfWidth + cut, centerY - halfHeight],
    [centerX + halfWidth - cut, centerY - halfHeight],
    [centerX + halfWidth, centerY - halfHeight + cut],
    [centerX + halfWidth, centerY + halfHeight - cut],
    [centerX + halfWidth - cut, centerY + halfHeight],
    [centerX - halfWidth + cut, centerY + halfHeight],
    [centerX - halfWidth, centerY + halfHeight - cut],
    [centerX - halfWidth, centerY - halfHeight + cut],
  ];
}

const RETICLE_MODES = { dot: 0, holo: 1, chevron: 2, microdot: 3 };

// Build a parallax-free collimator / holographic optic glass window at local `z = zPos`
// whose dichroic coating dynamically reflects `SHARED_LENS_SUN` and `SHARED_LENS_SKY`.
export function buildOpticLens(
  windowPoly,
  zPos = 0,
  { reticle = 'dot', color = [1, 0.16, 0.08], brightness = 7.2, tilt = 0.1 } = {}
) {
  const shape = new THREE.Shape();
  windowPoly.forEach((point, index) => (index ? shape.lineTo(point[0], point[1]) : shape.moveTo(point[0], point[1])));
  shape.closePath();
  const geometry = new THREE.ShapeGeometry(shape);
  geometry.translate(0, 0, zPos);

  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const point of windowPoly) {
    minX = Math.min(minX, point[0]); maxX = Math.max(maxX, point[0]);
    minY = Math.min(minY, point[1]); maxY = Math.max(maxY, point[1]);
  }
  const posAttr = geometry.attributes.position;
  const uvAttr = geometry.attributes.uv;
  const spanX = Math.max(1e-5, maxX - minX);
  const spanY = Math.max(1e-5, maxY - minY);
  for (let i = 0; i < posAttr.count; i++) {
    uvAttr.setXY(i, (posAttr.getX(i) - minX) / spanX, (posAttr.getY(i) - minY) / spanY);
  }

  const mode = RETICLE_MODES[reticle] ?? 0;
  const retColor = new THREE.Color(color[0] ?? 1, color[1] ?? 0.16, color[2] ?? 0.08);
  const material = new THREE.ShaderMaterial({
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    uniforms: {
      uBright: { value: brightness },
      uReticleMode: { value: mode },
      uRetCol: { value: retColor },
      uTilt: { value: tilt },
      uSun: { value: SHARED_LENS_SUN.dir },
      uSunCol: { value: SHARED_LENS_SUN.color },
      uUp: { value: SHARED_LENS_SUN.up },
      uZen: { value: SHARED_LENS_SKY.zenith },
      uHor: { value: SHARED_LENS_SKY.horizon },
      uHorAway: { value: SHARED_LENS_SKY.horizonAway },
      uHeld: SHARED_LENS_HELD,
    },
  });
  webgpuPort('viewmodel-optic-lens')?.(material);

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = `optic-lens-${reticle}`;
  mesh.renderOrder = 5;
  mesh.frustumCulled = false;
  return mesh;
}

// ------------------------------------------------ magnified scope display

// Build an ocular `opticGlass` mesh + front `objective` Object3D compatible with
// `SurfaceWeapons.renderScopeView(renderer)`:
//   - `opticGlass.material.uniforms`: `tScope`, `eyeBox`, `ads`, `uEyeOffset`, ...
//   - `opticGlass.material.map`: getter/setter directly backed by `uniforms.tScope.value`
//     so `lens.material.map = scopeTarget.texture` and `lens.material?.map === scopeTarget.texture`
//     work seamlessly alongside `uniforms.tScope.value`.
//   - `objective`: `THREE.Object3D` placed at the front of the scope pointing down `-Z`.
export function buildMagnifiedScopeDisplay({
  radius = 0.017,
  z = 0.02,
  y = 0,
  objectiveZ = -0.048,
  objectiveY = null,
  reticleColor = [1, 0.22, 0.12],
} = {}) {
  const geometry = new THREE.CircleGeometry(radius, 48);
  const uniforms = {
    tScope: { value: null },
    uHasScope: { value: 0 },
    eyeBox: { value: 1 },
    ads: { value: 0 },
    uEyeOffset: { value: new THREE.Vector2(0, 0) },
    uRetCol: { value: new THREE.Color(reticleColor[0] ?? 1, reticleColor[1] ?? 0.22, reticleColor[2] ?? 0.12) },
    uSun: { value: SHARED_LENS_SUN.dir },
    uSunCol: { value: SHARED_LENS_SUN.color },
    uUp: { value: SHARED_LENS_SUN.up },
    uZen: { value: SHARED_LENS_SKY.zenith },
    uHor: { value: SHARED_LENS_SKY.horizon },
    uHorAway: { value: SHARED_LENS_SKY.horizonAway },
  };

  const material = new THREE.ShaderMaterial({
    transparent: false,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms,
  });
  webgpuPort('viewmodel-scope-display')?.(material);

  // Alias `material.map` <-> `uniforms.tScope.value` so both SurfaceWeapons's
  // `lens.material.map` contract and direct `uniforms.tScope` updates stay in sync.
  Object.defineProperty(material, 'map', {
    get() {
      return uniforms.tScope.value;
    },
    set(texture) {
      uniforms.tScope.value = texture || null;
      uniforms.uHasScope.value = texture ? 1 : 0;
    },
    enumerable: true,
    configurable: true,
  });

  const opticGlass = new THREE.Mesh(geometry, material);
  opticGlass.name = 'optic-glass';
  opticGlass.position.set(0, y, z);
  opticGlass.renderOrder = 6;
  opticGlass.frustumCulled = false;
  opticGlass.onBeforeRender = () => {
    uniforms.uHasScope.value = uniforms.tScope.value ? 1 : 0;
  };

  const objective = new THREE.Object3D();
  objective.name = 'scope-objective';
  objective.position.set(0, objectiveY ?? y, objectiveZ);

  return {
    opticGlass,
    objective,
    uniforms,
    update({ ads = 0, eyeBox = 1, eyeOffsetX = 0, eyeOffsetY = 0 } = {}) {
      uniforms.ads.value = clamp(ads, 0, 1);
      uniforms.eyeBox.value = clamp(eyeBox, 0, 1);
      uniforms.uEyeOffset.value.set(eyeOffsetX, eyeOffsetY);
      uniforms.uHasScope.value = uniforms.tScope.value ? 1 : 0;
    },
  };
}
