import { RING_PROFILE_GLSL } from './ring-optics.js';
import { PROFILE_SIZE, ringProfile, sampleRingProfileCPU } from './ring-profile.js';
import { SIZES, STREAKS } from './ring-rocks.js';
import * as THREE from 'three';
import { makeRng, strHash32 } from './rng.js';
import { RingDebrisField } from './ring-debris.js';
import { webgpuPort } from './webgpu/registry.js';

export { RingDebrisField, sampleRingProfileCPU };

const _yAxis = new THREE.Vector3(0, 1, 0);
const _xAxis = new THREE.Vector3(1, 0, 0);
const _zAxis = new THREE.Vector3(0, 0, 1);
const _right = new THREE.Vector3();
const _forward = new THREE.Vector3();
const _normal = new THREE.Vector3();

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / Math.max(edge1 - edge0, 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

// Deterministic ring parameters resolved from astronomy.js `ringSystem` (or a
// reproducible fallback for standalone body fixtures without an astronomy spec).
export function resolveRingSpec(body) {
  const R = Math.max(1, Number(body?.R || body?.radius) || 1e6);
  const sys = body?.ringSystem || null;
  const seedStr = `${body?.seed || 'ring'}:ring-profile:v2`;
  const rand = makeRng(seedStr);
  const seedHash = (strHash32(seedStr) % 10000) / 10000;

  let present = false;
  if (sys && typeof sys.present === 'boolean') {
    present = !body?.isMoon && sys.present;
  } else if (!body?.isMoon) {
    const giant = body?.type === 'gasGiant' || body?.type === 'iceGiant';
    present = rand() < (giant ? 0.58 : 0.24);
  }
  if (!present) {
    return {
      present: false,
      innerR: 0,
      outerR: 0,
      innerRadiusRatio: 0,
      outerRadiusRatio: 0,
      opticalDepth: 0,
      iceFraction: 0.5,
      gaps: [0.42, 0.74],
      seed: seedHash,
      source: 'none',
    };
  }

  const giant = body?.type === 'gasGiant' || body?.type === 'iceGiant';
  const innerRatio = (sys?.innerRadiusRatio > 1.05)
    ? sys.innerRadiusRatio
    : (giant ? 1.34 + rand() * 0.22 : 1.48 + rand() * 0.28);
  const outerRatio = (sys?.outerRadiusRatio > innerRatio + 0.15)
    ? sys.outerRadiusRatio
    : (innerRatio + (giant ? 0.82 + rand() * 0.92 : 0.56 + rand() * 0.62));
  const opticalDepth = (sys?.opticalDepth > 0)
    ? clamp(sys.opticalDepth, 0.2, 0.98)
    : clamp(0.36 + rand() * 0.52, 0.24, 0.94);
  const iceFraction = Number.isFinite(sys?.iceFraction)
    ? clamp(sys.iceFraction, 0.05, 0.98)
    : (body?.type === 'iceGiant' || body?.type === 'ice'
      ? clamp(0.68 + rand() * 0.28, 0.05, 0.98)
      : body?.type === 'gasGiant'
        ? clamp(0.45 + rand() * 0.42, 0.05, 0.98)
        : clamp(0.18 + rand() * 0.56, 0.05, 0.98));

  const rawGaps = Array.isArray(sys?.gaps) && sys.gaps.length >= 2
    ? [clamp(sys.gaps[0], 0.24, 0.58), clamp(sys.gaps[1], 0.60, 0.89)]
    : [0.36 + rand() * 0.14, 0.66 + rand() * 0.18];
  rawGaps.sort((a, b) => a - b);

  return {
    present: true,
    innerR: R * innerRatio,
    outerR: R * outerRatio,
    innerRadiusRatio: innerRatio,
    outerRadiusRatio: outerRatio,
    opticalDepth,
    iceFraction,
    gaps: rawGaps,
    seed: seedHash,
    source: sys?.source || 'tidal-disruption',
  };
}

// Shared GLSL radial optical depth + ring shadow ray-plane test.
// Used by ring rendering, planet terrain/ocean (surface-atmosphere.js),
// gas giant bands (gas-giant-webgl.js), and clouds (clouds-webgl.js / lite-cloud-pass.js).
export { RING_PROFILE_GLSL };

export const RING_SHADOW_GLSL = /* glsl */`
uniform float uRingShadowEnabled;
uniform vec3 uRingNormal;
uniform vec4 uRingParams; // x: innerR, y: outerR, z: opticalDepth, w: seed
uniform vec3 uRingGaps;   // x: gap1, y: gap2, z: iceFraction

// Single-tap penumbra-smoothed ring optical depth for planet/ocean/cloud/gas-giant
// shadow receivers (avoids 3x FXC AST inlining across every surface shader).
float ringShadowTransmission(vec3 localPos, vec3 lightDir) {
  if (uRingShadowEnabled < 0.5) return 1.0;
  float denom = dot(lightDir, uRingNormal);
  if (abs(denom) < 1e-4) return 1.0;
  float t = -dot(localPos, uRingNormal) / denom;
  if (t <= 0.0) return 1.0;
  vec3 hit = localPos + lightDir * t;
  float r = length(hit);
  float span = max(uRingParams.y - uRingParams.x, 1.0);
  float u = (r - uRingParams.x) / span;
  if (u < -0.025 || u > 1.025) return 1.0;
  float penU = clamp(t * 0.0045 / span, 0.004, 0.022);
  float innerEdge = smoothstep(-penU, 0.045 + penU, u);
  float mainOuterEdge = 1.0 - smoothstep(0.905 - penU, 0.942 + penU, u);
  float crepe = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.19, 0.24, u)) * 0.28;
  float bRing = smoothstep(0.17, 0.24, u) * (1.0 - smoothstep(uRingGaps.x - 0.028 - penU, uRingGaps.x, u)) * 0.96;
  float aRing = smoothstep(uRingGaps.x + 0.012, uRingGaps.x + 0.048 + penU, u) * mainOuterEdge * 0.72;
  float df = (u - 0.968) / (0.0075 + penU * 0.7);
  float fRing = exp(-df * df) * 0.52;
  float s1 = uRingParams.w * 62.8318;
  float r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
  float r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
  float ringlets = 0.74 + 0.22 * r1 + 0.14 * r2 * (1.0 - smoothstep(0.006, 0.022, penU));
  float d1 = (u - uRingGaps.x) / (0.028 + penU * 0.85);
  float cassiniGap = 1.0 - 0.93 * exp(-d1 * d1);
  float d2 = (u - uRingGaps.y) / (0.011 + penU * 0.85);
  float enckeGap = 1.0 - 0.88 * exp(-d2 * d2);
  float density = ((crepe + bRing + aRing) * ringlets * cassiniGap * enckeGap + fRing) * innerEdge;
  float tau = clamp(density * (0.48 + uRingParams.z * 0.92), 0.0, 1.35);
  float softEdge = smoothstep(-0.02, 0.01, u) * (1.0 - smoothstep(0.99, 1.02, u));
  float slant = clamp(1.0 / max(abs(denom), 0.28), 1.0, 2.2);
  float trans = clamp(exp(-tau * 1.18 * slant), 0.14, 1.0);
  return mix(1.0, trans, softEdge);
}
`;

export function ringShadowUniforms() {
  return {
    uRingShadowEnabled: { value: 0 },
    uRingNormal: { value: new THREE.Vector3(0, 1, 0) },
    uRingParams: { value: new THREE.Vector4(1, 2, 0, 0) },
    uRingGaps: { value: new THREE.Vector3(0.44, 0.76, 0.55) },
  };
}

export function bindRingShadow(uniforms, body) {
  if (!uniforms?.uRingShadowEnabled) return;
  const spec = body?.ringSpec;
  if (!spec?.present || !body?.ringMesh) {
    uniforms.uRingShadowEnabled.value = 0;
    return;
  }
  uniforms.uRingShadowEnabled.value = 1;
  if (body.ringNormalLocal) {
    uniforms.uRingNormal.value.copy(body.ringNormalLocal);
  } else {
    uniforms.uRingNormal.value.set(0, 1, 0);
  }
  uniforms.uRingParams.value.set(spec.innerR, spec.outerR, spec.opticalDepth, spec.seed);
  uniforms.uRingGaps.value.set(spec.gaps[0], spec.gaps[1], spec.iceFraction);
}

// Compute exact orthonormal planet-local basis matching `axisQuat * rotX(+PI/2)`:
// mesh-local +X -> axisQuat * (1, 0, 0), mesh-local +Y -> axisQuat * (0, 0, 1),
// ring plane normal -> axisQuat * (0, 1, 0).
function ringBasisFromQuat(axisQuat) {
  if (axisQuat) {
    _normal.copy(_yAxis).applyQuaternion(axisQuat).normalize();
    _right.copy(_xAxis).applyQuaternion(axisQuat).normalize();
    _forward.copy(_zAxis).applyQuaternion(axisQuat).normalize();
  } else {
    _normal.set(0, 1, 0);
    _right.set(1, 0, 0);
    _forward.set(0, 0, 1);
  }
  return {
    normal: _normal.clone(),
    right: _right.clone(),
    forward: _forward.clone(),
  };
}

// The lanes of ring-profile.js as a picture, each row half as fine as the one above it.
const LEVELS = 12;
function laneMap(spec) {
  const texels = new Float32Array(PROFILE_SIZE * LEVELS * 4);
  texels.set(ringProfile(spec));
  for (let level = 1, n = PROFILE_SIZE / 2; level < LEVELS; level++, n /= 2) {
    const above = (level - 1) * PROFILE_SIZE * 4, here = level * PROFILE_SIZE * 4;
    for (let i = 0; i < n * 4; i += 4) for (let c = 0; c < 4; c++) {
      texels[here + i + c] = .5 * (texels[above + i * 2 + c] + texels[above + i * 2 + 4 + c]);
    }
  }
  const map = new THREE.DataTexture(texels, PROFILE_SIZE, LEVELS, THREE.RGBAFormat, THREE.FloatType);
  map.minFilter = map.magFilter = THREE.NearestFilter;
  map.needsUpdate = true;
  return map;
}

export function createRingMaterial(spec, {
  planetRadius = 1e6,
  planetTint = null,
  atmoColor = null,
  hasAtmosphere = true,
  axisQuat = null,
} = {}) {
  const basis = ringBasisFromQuat(axisQuat);
  const tint = planetTint ?? new THREE.Color(0.82, 0.78, 0.72);
  const rim = new THREE.Color(1.0, 0.42, 0.14).lerp(atmoColor ?? new THREE.Color(1, .5, .2), .25);
  const vec = (x = 0, y = 0, z = 0, w = 0) => ({ value: new THREE.Vector4(x, y, z, w) });
  const uniforms = {
    ringMap: { value: laneMap(spec) },
    uSpan: vec(spec.innerR, spec.outerR, planetRadius, 1 / (spec.outerR - spec.innerR)),
    uEye: vec(planetRadius * 4, planetRadius, 1, 0),
    uSlab: vec(0, 1, 0, 0),
    uSunA: vec(1, 0, 0, .005), uFluxA: vec(1, .97, .92), uSunB: vec(0, 1, 0, .005), uFluxB: vec(),
    uShine: vec(tint.r, tint.g, tint.b, hasAtmosphere ? 1 : 0),
    uMoved: vec(), uRim: vec(rim.r, rim.g, rim.b, 0),
    uStreak: { value: new Float32Array(STREAKS.length * 4) }, uStreakAt: { value: new Int32Array(STREAKS.length * 4) },
    uCell: { value: new Float32Array(SIZES.length * 4) }, uCellAt: { value: new Int32Array(SIZES.length * 4) },
    uArc: { value: 0 },
    // The ring's own axes and the stars in the planet's frame: RingDebrisField.frame turns them.
    uRingNormal: { value: basis.normal }, uRingRight: { value: basis.right }, uRingForward: { value: basis.forward },
    uStarDir0: { value: new THREE.Vector3(0.7, 0.4, 0.58).normalize() }, uStarDir1: { value: new THREE.Vector3(0, 1, 0) },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  material.forceSinglePass = true;
  material.userData.ringSpec = spec;
  material.userData.baseOpacity = 1.0;
  material.addEventListener('dispose', () => uniforms.ringMap.value.dispose());
  webgpuPort('planetary-ring')?.(material);
  return material;
}

// High-level factory attaching both the procedural shader ring disc and the
// close-approach 3D ice debris field to any Planet or GasGiant.
export function buildPlanetaryRing(body, {
  axisQuat = null,
  planetTint = null,
  atmoColor = null,
  hasAtmosphere = true,
  segments = 640,
} = {}) {
  const spec = resolveRingSpec(body);
  if (!spec.present) return null;
  const R = Math.max(1, Number(body?.R || body?.radius) || 1e6);
  const geo = new THREE.RingGeometry(spec.innerR, spec.outerR, segments, 8);
  const material = createRingMaterial(spec, {
    planetRadius: R,
    planetTint,
    atmoColor,
    hasAtmosphere,
    axisQuat,
  });
  const mesh = new THREE.Mesh(geo, material);
  if (axisQuat) {
    mesh.quaternion.copy(axisQuat);
    mesh.rotateX(Math.PI / 2);
  } else {
    mesh.rotation.x = Math.PI / 2;
  }
  // A glassy limb has no single depth. Draw the rear arc before the
  // atmosphere and the front arc after it. The two passes share the
  // buffers, program and all uniforms except the clipping sign.
  mesh.renderOrder = body.isGasGiant ? .5 : 2;
  mesh.frustumCulled = false;
  let front = null;
  if (body.isGasGiant) {
    const near = new THREE.ShaderMaterial({
      uniforms: { ...material.uniforms, uArc: { value: 1 } },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    near.forceSinglePass = true;
    webgpuPort('planetary-ring')?.(near);
    front = new THREE.Mesh(geo, near);
    front.renderOrder = 3;
    front.frustumCulled = front.visible = false;
    mesh.add(front);
  }

  const basis = ringBasisFromQuat(axisQuat);
  const debris = new RingDebrisField(spec, { axisQuat, uniforms: material.uniforms });
  return {
    spec,
    mesh,
    material,
    debris,
    normalLocal: basis.normal,
    setStellarLights(stellarLightField, fallbackSunDirLocal) {
      const u = material.uniforms, sources = stellarLightField?.sources;
      const shine = (source, dir, sun, flux) => {
        const c = source?.colorValue, energy = source ? source.irradianceFraction ?? 1 : 0;
        if (source?.localDirection) dir.value.copy(source.localDirection);
        sun.value.w = source ? (source.radius || 0) / (source.distance || 1) : 0;
        flux.value.set((c?.r ?? 1) * energy, (c?.g ?? 1) * energy, (c?.b ?? 1) * energy, energy);
      };
      if (sources?.length) {
        shine(sources[0], u.uStarDir0, u.uSunA, u.uFluxA);
        shine(sources[1], u.uStarDir1, u.uSunB, u.uFluxB);
      } else if (fallbackSunDirLocal) {
        u.uStarDir0.value.copy(fallbackSunDirLocal).normalize();
        u.uSunA.value.w = .005;
        u.uFluxA.value.set(1, .97, .92, 1); u.uFluxB.value.set(0, 0, 0, 0);
      }
    },
    setOpacity(opacity) {
      material.uniforms.uSlab.value.y = clamp(opacity, 0, 1);
    },
    update(camLocal, dt = 0) {
      material.uniforms.uSlab.value.z += dt;
      if (camLocal) {
        if (front) {
          // Inside the opening every fragment is behind the atmosphere.
          const height = camLocal.dot(basis.normal);
          front.visible = camLocal.lengthSq() - height * height > spec.innerR * spec.innerR;
          material.uniforms.uArc.value = front.visible ? -1 : 0;
        }
        debris.update(camLocal);
      } else debris.mesh.visible = false;
    },
    dispose() {
      geo.dispose();
      front?.material.dispose();
      material.dispose();
      debris.dispose();
    },
  };
}
