// Shared first-person viewmodel building blocks for the surface arsenal:
//   - Real-time planetary sun/sky environment uniforms for optic glass
//   - Micro-detail & rain-bead PBR shader patcher (chainable on existing shaders)
//   - Where the hands are on a tool, and what they do there
//   - Volumetric/starburst muzzle flash (`buildMuzzleFlash`)
//   - Parallax-free reflex/holo/chevron/microdot lens (`buildOpticLens`)
//   - Live magnified scope ocular display (`buildMagnifiedScopeDisplay`)
//   - Critically-damped spring & pose math utilities
import * as THREE from 'three';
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
