import { woodlandView, localAir, lightIsolation, woodlandLight } from '../../../vegetation/woodland-view.js';
import { weatherFilm } from '../../../weather/precipitation.js';
// WGSL for the tree field (src/farflora.js): one material per tree and level
// of detail (horizon, far, mid, near), and its shadow pass.
//
// It began as a line-for-line translation of applyTreeField's patched
// MeshLambertMaterial and still shares its level hand-over, reveal and
// disturbance arithmetic with that GLSL (the WebGL fallback). The surface
// itself is now this file's own:
//
// - Wood (u < 0) wears the scanned bark of src/vegetation/bark-library.js:
//   albedo, a tangent normal, roughness, occlusion and height from two texture
//   arrays, tiled round the stem. The tangent frame comes from screen
//   derivatives, so the meshes carry no tangents. Near the eye the bark is
//   shifted along the view ray by its height (one parallax step). The foot of
//   a trunk takes the colour of the ground it stands in, and moss.
// - Foliage (u >= 0) is the sprig atlas, alpha-tested. Sunlight wraps round a
//   crown and comes through leaves that have the sun behind them.
// - A tree in a wood stands under a canopy: the sky reaches less of it the
//   lower down, what reaches it is green, and past the shadow maps the sun is
//   dimmed by the same roof (vTreeStand, from the cover the field planted it in).
//
// Notes kept from the translation:
// - Each FarFlora mesh is a THREE.InstancedMesh with per-instance Float32
//   attributes `aRand` (@location(4)) and `aBorn` (@location(5));
//   WgslWorldRenderer appends `instanceMatrix` as 4 vec4f columns at
//   @location(6..9). A tree planted by the GPU field (gpuOwner) is never
//   revealed over time, and its aBorn carries how closed the wood is where it
//   stands instead: -100 - cover.
// - `shadowVertex: 'vs_shadow'` and `shadowEntry: 'fs_shadow'` match the
//   depthOnly vertex deformation (no leaf flutter, deterministic 0.88 midpoint
//   handoff, far-tier lower-trunk stem padding) and the alpha-test discard.
// - `smoothstep(5.5, 0.8, ...)` (edge0 > edge1) is `glslSmoothstep` here.
// - `@diagnostic(off, derivative_uniformity)` is on `fs` because the ordered
//   dither discard precedes the texture samples.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { DISTURBANCE_CAP, SCAR_CAP, SCAR_PATCH_RES, SCAR_PATCH_HALF, scarSpan } from '../../../vegetation/disturbance.js';
import { GROVE_SPREAD } from '../../../vegetation/surface-cells.js';
import { TREE_LOD } from '../../../vegetation/tree-lod.js';
import { IMPOSTOR_GRID } from '../../../vegetation/tree-impostor.js';
import { CROWN_DEPTH, CROWN_FAR, CROWN_NEAR, STAND_TONE_WGSL } from '../../../vegetation/stand-tone.js';

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

// How much of a crown, seen along the light, lets the sun straight through:
// the level of a smooth noise above which a leaf casts no shadow (0.62 is
// a little over a quarter of the crown).
const SUN_GAP = 0.62;
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const FARFLORA_LAYOUT = [
  ['uFilm', 'vec4f'],
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['alphaTest', 'f32'],
  ['fog', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['uCamL', 'vec3f'],
  ['uAltK', 'f32'],
  ['uTreeTime', 'f32'],
  ['uRevealTime', 'f32'],
  ['uTreeWind', 'vec4f'],
  ['uTreeWindAxis', 'vec3f'],
  ['uTreeWindPhase', 'vec2f'],
  ['uTreeSunDir', 'vec3f'],
  ['uTreeSunColor', 'vec3f'],
  ['uTreeSkyColor', 'vec3f'],
  ['uTreeGroundColor', 'vec3f'],
  ['uTreeEnvParams', 'vec2f'],
  // x layer of the bark arrays, y relief in metres, zw metres one repeat covers around and along
  ['uBark', 'vec4f'],
  ['uBarkMean', 'vec3f'],
  // x height of the tree as grown, y how readily it bends
  ['uTreeSize', 'vec4f'],
  // the ground a wood stands in, and the moss on the feet of its trees (a = how much)
  ['uTreeFloor', 'vec3f'],
  ['uTreeMoss', 'vec4f'],
  // where this level begins and ends (metres, for the reference tree) and the lens over the reference height (tree-lod.js)
  ['uTreeLod', 'vec4f'],
  // a tree drawn as its pictures (tree-impostor.js): their corner and size in the texture,
  // then the height of the middle of the pictured sphere, its radius, the share of a picture a metre takes,
  // and how far the tree reaches from its stem over that radius
  ['uImpostor', 'vec4f'],
  ['uImpostorBall', 'vec4f'],
  ['uCrownShade', 'f32'],
  ['uCrownOffset', 'f32'],
  // how much of the stand colours this world takes, and the heights between which its woods turn grey
  ['uStandTone', 'vec3f'],
  ['uScarCount', 'i32'],
  ['uTreeOrigin', 'vec4f'],
  ['uDistPos', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistData', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistFwd', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistRight', `array<vec4f, ${DISTURBANCE_CAP}>`],
];

const PATCH_UNIFORM_KEYS = [
  'uCamL', 'uAltK', 'uTreeTime', 'uRevealTime',
  'uTreeWind', 'uTreeWindAxis', 'uTreeWindPhase', 'uTreeSunDir',
  'uTreeSunColor', 'uTreeSkyColor', 'uTreeGroundColor', 'uTreeEnvParams',
  'uBark', 'uBarkMean', 'uTreeSize', 'uTreeFloor', 'uTreeMoss', 'uTreeLod', 'uImpostor', 'uImpostorBall',
  'uCrownShade', 'uCrownOffset', 'uStandTone', 'uTreeOrigin',
  'uDistPos', 'uDistData', 'uDistFwd', 'uDistRight', 'uDistTerrain',
];

// three r185 lights_lambert_pars_fragment (candidate to lift to three-chunks-wgsl.js).
export const LAMBERT_PARS_WGSL = /* wgsl */`
struct LambertMaterial {
  diffuseColor: vec3f,
  specularStrength: f32,
}
fn RE_Direct_Lambert(directLight: IncidentLight, geometryPosition: vec3f, geometryNormal: vec3f,
    geometryViewDir: vec3f, geometryClearcoatNormal: vec3f, material: LambertMaterial,
    reflectedLight: ptr<function, ReflectedLight>) {
  let dotNL = saturate(dot(geometryNormal, directLight.direction));
  let irradiance = dotNL * directLight.color;
  (*reflectedLight).directDiffuse += irradiance * BRDF_Lambert(material.diffuseColor);
}
fn RE_IndirectDiffuse_Lambert(irradiance: vec3f, geometryPosition: vec3f, geometryNormal: vec3f,
    geometryViewDir: vec3f, geometryClearcoatNormal: vec3f, material: LambertMaterial,
    reflectedLight: ptr<function, ReflectedLight>) {
  // @lighting exportMaterial(geometryNormal, material.specularStrength, 0.0, material.diffuseColor);
  var diffuse = irradiance * BRDF_Lambert(material.diffuseColor);
  // @lighting diffuse *= 1.0-localFillShare(geometryPosition);
  (*reflectedLight).indirectDiffuse += diffuse;
}
`;

// Shared vegetation disturbance primitives (also imported by scatter-wgsl.js).
// Mirrors src/vegetation/disturbance.js: oriented Halcyon hull + ramp footprint,
// organic ragged clearing rim, CPU TerrainHeightField patch sampler, and
// gravity pendulum with two damped ground rebounds.
export const DISTURBANCE_WGSL = /* wgsl */`
fn distShipHalfWidth(sz: f32) -> f32 {
  let noseToCabin = mix(3.8, 5.2, smoothstep(-22.0, -10.0, sz));
  let mainBody = mix(noseToCabin, 9.2, smoothstep(-8.5, -3.5, sz));
  let wingAdd = 4.6 * smoothstep(2.5, 6.0, sz) * (1.0 - smoothstep(14.0, 17.5, sz));
  return mix(mainBody + wingAdd, 4.4, smoothstep(18.5, 21.5, sz));
}

// Returns vec3f(outX, outZ, signedDist) in scar-local (right, aft) coordinates.
// signedDist < 0 means strictly inside the ship hull, wing or open ramp envelope.
fn distShipFootprint(sx: f32, sz: f32, r: f32) -> vec3f {
  let zMin = -22.2;
  let zMax = 24.8;
  let cz = clamp(sz, zMin, zMax);
  let hw = distShipHalfWidth(cz);
  let signX = select(-1.0, 1.0, sx > 0.08 || (abs(sx) <= 0.08 && r >= 0.5));
  let dx = abs(sx) - hw;
  let dzNose = zMin - sz;
  let dzAft = sz - zMax;
  let dz = max(dzNose, dzAft);
  if (dx < 0.0 && dz < 0.0) {
    let penX = -dx;
    let penZ = -dz;
    if (penX <= penZ + 1.5) {
      let tipZ = select(-1.0, 1.0, sz > 0.0) * smoothstep(5.0, 0.0, penZ);
      let out2 = normalize(vec2f(signX, tipZ * 0.45));
      return vec3f(out2.x, out2.y, -penX);
    }
    let outZ = select(-1.0, 1.0, dzAft > dzNose);
    let out2 = normalize(vec2f(signX * 0.25 * smoothstep(4.5, 0.0, penX), outZ));
    return vec3f(out2.x, out2.y, -penZ);
  }
  let ox = max(dx, 0.0) * signX;
  let oz = select(0.0, select(-1.0, 1.0, dzAft > dzNose) * dz, dz > 0.0);
  let dist = length(vec2f(ox, oz));
  let dir = select(vec2f(signX, 0.0), vec2f(ox, oz) / max(dist, 1e-4), dist > 1e-3);
  return vec3f(dir.x, dir.y, dist);
}

fn distScarRagged(sx: f32, sz: f32, seed: f32, r: f32) -> f32 {
  let phi = atan2(sz, sx);
  let s = seed * 6.2831853;
  return 1.0
    + 0.22 * sin(phi * 2.0 + s * 1.3)
    + 0.16 * sin(phi * 3.0 - s * 2.7 + 1.1)
    + 0.11 * cos(phi * 5.0 + s * 4.1 - 0.6)
    + 0.18 * (r - 0.5);
}

// Manual bilinear sample of scar idx's baked CPU TerrainHeightField RGBA32F patch:
// x = h_rel (metres above scar center tangent plane), y = dh/dsx, z = dh/dsz, w = valid.
fn distSampleTerrain(idx: i32, sx: f32, sz: f32) -> vec4f {
  let res = ${SCAR_PATCH_RES}.0;
  let u = clamp((sx / ${SCAR_PATCH_HALF}.0) * 0.5 + 0.5, 0.0, 1.0) * (res - 1.0);
  let v = clamp((sz / ${SCAR_PATCH_HALF}.0) * 0.5 + 0.5, 0.0, 1.0) * (res - 1.0);
  let ix0 = min(${SCAR_PATCH_RES - 2}, i32(floor(u)));
  let iz0 = min(${SCAR_PATCH_RES - 2}, i32(floor(v)));
  let fx = u - f32(ix0);
  let fz = v - f32(iz0);
  let rowBase = idx * ${SCAR_PATCH_RES};
  let t00 = textureLoad(uDistTerrain, vec2i(ix0, rowBase + iz0), 0);
  let t10 = textureLoad(uDistTerrain, vec2i(ix0 + 1, rowBase + iz0), 0);
  let t01 = textureLoad(uDistTerrain, vec2i(ix0, rowBase + iz0 + 1), 0);
  let t11 = textureLoad(uDistTerrain, vec2i(ix0 + 1, rowBase + iz0 + 1), 0);
  return mix(mix(t00, t10, fx), mix(t01, t11, fx), fz);
}

// Gravity pendulum with slow creaking start, accelerating drop, two damped bounces,
// and post-impact shudder. Returns vec4f(fallFrac, rebound, shudder, settled).
fn distPendulum(u: f32, r: f32) -> vec4f {
  if (u <= 0.0) { return vec4f(0.0); }
  if (u < 1.0) {
    let f = u * u * (0.28 + 0.72 * u);
    return vec4f(f, 0.0, 0.0, 0.0);
  }
  let v = u - 1.0;
  var rebound = 0.0;
  if (v < 0.28) {
    let b1 = v / 0.28;
    rebound = (0.068 + 0.032 * r) * 4.0 * b1 * (1.0 - b1);
  } else if (v < 0.46) {
    let b2 = (v - 0.28) / 0.18;
    rebound = (0.022 + 0.012 * r) * 4.0 * b2 * (1.0 - b2);
  }
  let shudder = sin(v * 32.0 + r * 6.2831853) * exp(-v * 5.8);
  return vec4f(1.0 - rebound, rebound, shudder, clamp(v / 0.46, 0.0, 1.0));
}

fn distAxisAngle(axis: vec3f, angle: f32) -> mat3x3f {
  let c = cos(angle);
  let s = sin(angle);
  let t = 1.0 - c;
  return mat3x3f(
    t * axis.x * axis.x + c,          t * axis.x * axis.y + s * axis.z, t * axis.x * axis.z - s * axis.y,
    t * axis.x * axis.y - s * axis.z, t * axis.y * axis.y + c,          t * axis.y * axis.z + s * axis.x,
    t * axis.x * axis.z + s * axis.y, t * axis.y * axis.z - s * axis.x, t * axis.z * axis.z + c);
}
`;

// Tree-specific physics: archetypes (sapling whip-bend / medium uproot + rootplate
// heave / ancient veteran bend), oriented ship hull & ramp clearance slide, CPU
// terrain slope resting angle, and per-vertex ground squash & lateral branch splay.
const TREE_FALL_WGSL = /* wgsl */`
struct TreeFallState {
  scarIdx: i32,
  archetype: i32,       // 0 = none/downwash, 1 = standing veteran/rim, 2 = sapling bend, 3 = uproot fall
  fallFrac: f32,        // 0..1 pendulum progress (includes bounces)
  rebound: f32,         // current bounce amplitude
  shudder: f32,         // post-impact crown shudder (-1..1)
  restAngle: f32,       // terrain-conforming resting fall angle (rad from vertical)
  preBend: f32,         // elastic cantilever lean before/during blast (rad)
  liveBlast: f32,       // active wind blast intensity (0..1) for high-freq thrashing
  rootLift: f32,        // trunk base resting elevation above ground
  fallDir: vec3f,       // horizontal unit fall / lean direction in mesh space
  baseSlideWorld: vec3f,// outward terrain-following base displacement (hull/ramp clear)
  scarUp: vec3f,
  scarFwd: vec3f,
  scarRight: vec3f,
  hasPatch: f32,
  hullClear: f32,
  realHeight: f32,
  realRadius: f32,
}

fn evalTreeFall(treeBase: vec3f, upW: vec3f, scaleX: f32, scaleY: f32, aRand: f32, isImpostor: bool) -> TreeFallState {
  var st: TreeFallState;
  st.scarIdx = -1;
  st.archetype = 0;
  st.fallFrac = 0.0;
  st.rebound = 0.0;
  st.shudder = 0.0;
  st.restAngle = 1.5708;
  st.preBend = 0.0;
  st.liveBlast = 0.0;
  st.rootLift = 0.0;
  st.fallDir = vec3f(1.0, 0.0, 0.0);
  st.baseSlideWorld = vec3f(0.0);
  st.scarUp = upW;
  st.scarFwd = vec3f(0.0, 0.0, -1.0);
  st.scarRight = vec3f(1.0, 0.0, 0.0);
  st.hasPatch = 0.0;
  st.hullClear = 0.0;
  let realHeight = max(U.uTreeSize.x * scaleY, 2.0);
  var realRadius = max(U.uTreeSize.z * scaleX, 0.04);
  if (isImpostor) {
    realRadius = max(U.uTreeSize.z * scaleX * clamp((scaleY / max(scaleX, 0.1)) * 1.15 - 0.15, 0.45, 1.0), 0.04);
  }
  st.realHeight = realHeight;
  st.realRadius = realRadius;
  let isSapling = (realRadius < 0.21) || (realHeight < 13.0);

  var bestScore = 0.0;
  // 1. Evaluate landing scars
  for (var i = 0; i < U.uScarCount; i++) {
    let fell = U.uDistData[i].x;
    let blast = U.uDistData[i].y;
    let age = U.uDistData[i].z;
    if (fell <= 1e-4 && blast <= 1e-4 && age <= 1e-4) { continue; }
    let off = treeBase - U.uDistPos[i].xyz;
    let radius = U.uDistPos[i].w;
    let maxCheck = radius + 46.0;
    if (dot(off, off) > maxCheck * maxCheck) { continue; }
    let fwd = U.uDistFwd[i].xyz;
    let right = U.uDistRight[i].xyz;
    let upS = normalize(cross(right, fwd));
    let sx = dot(off, right);
    let sz = -dot(off, fwd);
    let hasHull = U.uDistRight[i].w > 0.5;
    var fp: vec3f;
    if (hasHull) {
      fp = distShipFootprint(sx, sz, aRand);
    } else {
      let d2 = length(vec2f(sx, sz));
      let o2 = select(vec2f(1.0, 0.0), vec2f(sx, sz) / max(d2, 1e-4), d2 > 1e-3);
      fp = vec3f(o2.x, o2.y, d2);
    }
    let shipDist = fp.z;
    let ragged = distScarRagged(sx, sz, U.uDistData[i].w, aRand);
    let outerReach = radius * 0.66 * ragged;
    if (shipDist > outerReach + 18.0) { continue; }

    let isVeteran = (!isSapling) && (realRadius > 0.52) && (shipDist > 6.5);
    let willFall = (!isVeteran) && (shipDist < outerReach);
    let blastK = blast * (1.0 - smoothstep(0.0, outerReach + 18.0, max(shipDist, 0.0)));
    let worldOut = normalize(right * fp.x - fwd * fp.y);

    if (!willFall) {
      let rimFade = 1.0 - smoothstep(outerReach * 0.45, outerReach + 15.0, shipDist);
      let permLean = select(0.08, 0.14, isVeteran) * (0.65 + 0.55 * aRand) * rimFade * smoothstep(0.0, 1.4, age);
      let dynBend = blastK * select(0.28, 0.36, isVeteran) * (0.8 + 0.4 * aRand);
      let score = permLean + dynBend;
      if (score > bestScore) {
        bestScore = score;
        st.scarIdx = i;
        st.archetype = 1;
        st.fallFrac = 0.0;
        st.rebound = 0.0;
        st.shudder = 0.0;
        st.preBend = permLean + dynBend;
        st.liveBlast = blastK;
        st.fallDir = worldOut;
        st.baseSlideWorld = vec3f(0.0);
        st.scarUp = upS;
        st.scarFwd = fwd;
        st.scarRight = right;
        st.hasPatch = U.uDistFwd[i].w;
        st.hullClear = U.uDistRight[i].w;
      }
      continue;
    }

    let clearMargin = select(0.0, 2.2 + 1.4 * aRand, hasHull);
    let slideDist = select(0.0, clearMargin - shipDist, hasHull && shipDist < clearMargin);
    let devScale = smoothstep(3.5, 10.0, shipDist);
    let yawDev = (aRand * 2.0 - 1.0) * mix(0.10, 0.42, devScale);
    let cs = cos(yawDev);
    let sn = sin(yawDev);
    let dx = fp.x * cs - fp.y * sn;
    let dz = fp.x * sn + fp.y * cs;
    let fallDir = normalize(right * dx - fwd * dz);

    let sx1 = sx + fp.x * slideDist;
    let sz1 = sz + fp.y * slideDist;
    let hasPatch = U.uDistFwd[i].w > 0.5;
    var h0 = 0.0;
    var h1 = 0.0;
    // Exact resting trunk centerline height after pivoting around (0.64*R, 0.18*R)
    let baseH = select(clamp(realRadius * 0.82, 0.12, 0.44), 0.18, isSapling);
    var restAngle = 1.5708;
    if (hasPatch) {
      h0 = distSampleTerrain(i, sx, sz).x;
      h1 = distSampleTerrain(i, sx1, sz1).x;
      let probeD = max(4.0, realHeight * 0.45);
      let rawSlope = clamp((distSampleTerrain(i, sx1 + dx * probeD, sz1 + dz * probeD).x - h1) / probeD, -0.75, 0.75);
      let cosA = inverseSqrt(1.0 + rawSlope * rawSlope);
      var minTheta = 2.45;
      let d1 = max(2.0, realHeight * 0.26) * cosA;
      let d2 = max(3.5, realHeight * 0.52) * cosA;
      let d3 = max(5.0, realHeight * 0.80) * cosA;
      let dh1 = distSampleTerrain(i, sx1 + dx * d1, sz1 + dz * d1).x - h1 + clamp(realRadius * 0.78, 0.10, 0.42) - baseH;
      let dh2 = distSampleTerrain(i, sx1 + dx * d2, sz1 + dz * d2).x - h1 + clamp(realRadius * 0.66, 0.10, 0.36) - baseH;
      let dh3 = distSampleTerrain(i, sx1 + dx * d3, sz1 + dz * d3).x - h1 + clamp(realRadius * 0.54, 0.10, 0.30) - baseH;
      minTheta = min(minTheta, atan2(d1, dh1));
      minTheta = min(minTheta, atan2(d2, dh2));
      minTheta = min(minTheta, atan2(d3, dh3));
      restAngle = clamp(minTheta, 0.85, 2.25);
    }

    let isInner = shipDist < clearMargin;
    let tFail = select(0.35 + 0.036 * max(shipDist, 0.0) + 0.42 * aRand, 0.12 + 0.16 * aRand, isInner);
    let hScale = clamp(realHeight / 28.0, 0.5, 1.3);
    let fallDur = select(1.05, 0.85, isInner) + 0.28 * hScale;
    let u = (age - tFail) / fallDur;
    let pend = distPendulum(u, aRand);
    let preT = clamp(age / max(tFail, 0.04), 0.0, 1.0);
    let prePeak = select(0.22 + 0.14 * aRand, 0.42 + 0.14 * aRand, isInner);
    let preBend = (smoothstep(0.0, 1.0, preT) * prePeak + blastK * 0.18)
      * (1.0 - smoothstep(0.0, 0.36, u));
    let slideT = smoothstep(0.0, 0.65, u);
    let baseSlide = (right * fp.x - fwd * fp.y) * (slideDist * slideT) + upS * ((h1 - h0) * slideT);
    let score = 2.0 + pend.x + preBend;
    if (score > bestScore) {
      bestScore = score;
      st.scarIdx = i;
      st.archetype = select(3, 2, isSapling);
      st.fallFrac = pend.x;
      st.rebound = pend.y;
      st.shudder = pend.z;
      st.restAngle = restAngle;
      st.preBend = preBend;
      st.liveBlast = blastK * (1.0 - pend.w * 0.85);
      st.rootLift = 0.0;
      st.fallDir = fallDir;
      st.baseSlideWorld = baseSlide;
      st.scarUp = upS;
      st.scarFwd = fwd;
      st.scarRight = right;
      st.hasPatch = U.uDistFwd[i].w;
      st.hullClear = U.uDistRight[i].w;
    }
  }

  // 2. Transient hover / takeoff / low-flight downwash (last slot)
  let dwPush = U.uDistData[${SCAR_CAP}].y;
  if (dwPush > 1e-4 && st.fallFrac < 0.5) {
    var dOff = treeBase - U.uDistPos[${SCAR_CAP}].xyz;
    dOff -= upW * dot(dOff, upW);
    let dLen = length(dOff);
    let dRad = max(U.uDistPos[${SCAR_CAP}].w, 1.0);
    let w = dwPush * (1.0 - smoothstep(0.0, dRad, dLen));
    if (w > 1e-4) {
      let dDir = select(vec3f(1.0, 0.0, 0.0), dOff / max(dLen, 1e-4), dLen > 1e-3);
      let washLean = w * select(0.32, 0.52, isSapling) * (0.85 + 0.3 * aRand);
      if (st.archetype == 0 || washLean > st.preBend) {
        if (st.archetype == 0) { st.archetype = 1; st.fallDir = dDir; }
        st.preBend = max(st.preBend, washLean);
        st.liveBlast = max(st.liveBlast, w);
      }
    }
  }
  return st;
}

struct TreeDeform {
  worldPos: vec3f,
  worldNormal: vec3f,
}

fn deformTreeVertex(
  localPos: vec3f,
  localNorm: vec3f,
  rawY: f32,
  isLeaf: f32,
  treeBase: vec3f,
  ax: vec3f,
  ay: vec3f,
  az: vec3f,
  scaleX: f32,
  scaleY: f32,
  scaleZ: f32,
  aRand: f32,
  flutter: f32,
  tf: TreeFallState,
) -> TreeDeform {
  var lp = localPos;
  var ln = localNorm;
  let isWood = isLeaf < 0.5;
  // Uprooted trees: fold the deep underground root cylinder into a compact,
  // lumpy earthen rootplate disc (~0.42 m thick) with gnarled radial root
  // lobes and outward-facing soil normals (never a giant dark cone).
  if (tf.archetype == 3 && isWood && rawY < 0.45 && tf.fallFrac > 0.02) {
    let upK = smoothstep(0.04, 0.52, tf.fallFrac);
    let phi = atan2(lp.z, lp.x);
    let lobe = 0.92
      + 0.22 * sin(phi * 3.0 + aRand * 13.7)
      + 0.15 * cos(phi * 5.0 - aRand * 9.3)
      + 0.08 * sin(phi * 7.0 + aRand * 21.1);
    let underW = smoothstep(0.30, -0.22, rawY);
    let capW = smoothstep(-0.70, -1.58, rawY);
    let radial = mix(1.0, (0.94 + 0.16 * lobe) * mix(1.0, 0.24, capW), upK * underW);
    lp.x *= radial;
    lp.z *= radial;
    if (rawY < 0.0) {
      let compactY = -0.26 * (1.0 - exp(rawY * 1.9)) - 0.09 * lobe * smoothstep(-0.15, -1.25, rawY);
      lp.y = mix(lp.y, compactY, upK);
    }
    if (rawY < -0.40) {
      let capNorm = normalize(vec3f(ln.x * 0.35, -0.92, ln.z * 0.35));
      ln = normalize(mix(ln, capNorm, upK * smoothstep(-0.40, -1.10, rawY)));
    }
  }

  var pW = ax * (lp.x * scaleX) + ay * (lp.y * scaleY) + az * (lp.z * scaleZ);
  var nW = normalize(ax * (ln.x / scaleX) + ay * (ln.y / scaleY) + az * (ln.z / scaleZ));
  if (tf.archetype == 0) {
    return TreeDeform(treeBase + pW, nW);
  }

  let hW = max(lp.y * scaleY, 0.0);
  let ht = clamp(hW / tf.realHeight, 0.0, 1.25);
  let rotAxis = normalize(cross(ay, tf.fallDir));
  let sideAxis = normalize(cross(tf.fallDir, ay));

  // Turbulent crown whip & branch thrash during active downwash or ground impact shudder
  let gustPhase = U.uTreeTime * (4.2 + 2.4 * fract(aRand * 7.13)) + dot(treeBase, vec3f(0.23, 0.17, 0.31)) + aRand * 6.283;
  let thrash = tf.liveBlast * (0.55 * sin(gustPhase) + 0.35 * sin(gustPhase * 2.13 + hW * 0.4)) * flutter;
  let impactWhip = tf.shudder * (0.048 + 0.040 * isLeaf) * smoothstep(0.12, 0.85, ht);

  if (tf.archetype == 1) {
    // Standing ancient veteran / rim / downwash: progressive arc-length cantilever bend
    let bendA = (tf.preBend + thrash * 0.14) * pow(ht, 1.45);
    let rMat = distAxisAngle(rotAxis, bendA);
    let sideOff = pW - ay * dot(pW, ay);
    let bentCenter = tf.fallDir * (hW * sin(bendA * 0.65)) + ay * (hW * cos(bendA * 0.65));
    let leafJitter = sideAxis * (thrash * 0.22 * pow(ht, 1.3) * (0.4 + 0.6 * isLeaf));
    pW = select(pW, bentCenter + rMat * sideOff + leafJitter, rawY > 0.0);
    nW = select(nW, rMat * nW, rawY > 0.0);
    return TreeDeform(treeBase + pW, normalize(nW));
  }

  if (tf.archetype == 2) {
    // Thin sapling: supple continuous whip-bend low near the root collar so it lays flat along the ground
    let totalA = clamp(tf.restAngle * tf.fallFrac + (tf.preBend + thrash * 0.12) * (1.0 - tf.fallFrac * 0.8) + impactWhip, 0.0, 2.35);
    let lBend = clamp(tf.realHeight * 0.14, 0.55, 1.35);
    if (rawY > 0.0 && totalA > 1e-4) {
      let sideOff = pW - ay * hW;
      let aLoc = totalA * min(hW / lBend, 1.0);
      var cFwd = 0.0;
      var cUp = hW;
      if (hW <= lBend) {
        let rArc = lBend / totalA;
        cFwd = rArc * (1.0 - cos(aLoc));
        cUp = rArc * sin(aLoc);
      } else {
        let rArc = lBend / totalA;
        cFwd = rArc * (1.0 - cos(totalA)) + (hW - lBend) * sin(totalA);
        cUp = rArc * sin(totalA) + (hW - lBend) * cos(totalA);
      }
      let rLoc = distAxisAngle(rotAxis, aLoc);
      pW = tf.fallDir * cFwd + ay * cUp + rLoc * sideOff;
      nW = rLoc * nW;
    }
    pW += tf.baseSlideWorld;
  } else {
    // Medium / hull tree: progressive pre-yield flex -> uproot with rootplate heave -> gravity pendulum + bounces
    let flexA = (tf.preBend + thrash * 0.11 + impactWhip) * pow(ht, 1.5);
    if (rawY > 0.0 && abs(flexA) > 1e-4) {
      let flexMat = distAxisAngle(rotAxis, flexA);
      let sideOff = pW - ay * hW;
      pW = tf.fallDir * (hW * sin(flexA * 0.6)) + ay * (hW * cos(flexA * 0.6)) + flexMat * sideOff;
      nW = flexMat * nW;
    }
    let theta = tf.restAngle * tf.fallFrac;
    if (theta > 1e-4) {
      // Pivot at the forward root-edge so ship-facing rootplate heaves out of the soil
      // while the resting trunk belly sits flush on the terrain surface (center ~0.82*R).
      let pivotW = tf.fallDir * (tf.realRadius * 0.64) + ay * (tf.realRadius * 0.18);
      let fallMat = distAxisAngle(rotAxis, theta);
      pW = pivotW + fallMat * (pW - pivotW);
      nW = fallMat * nW;
    }
    pW += tf.baseSlideWorld;
  }

  // Per-vertex terrain surface conformation: underside limbs compress & splay onto the slope,
  // upper crown slumps slightly on ground contact, and stray twigs never intrude inside the hull/ramp.
  if (tf.scarIdx >= 0 && tf.fallFrac > 0.22 && rawY * scaleY > 0.08) {
    let squashW = smoothstep(0.22, 0.86, tf.fallFrac);
    let scarPos = U.uDistPos[tf.scarIdx].xyz;
    var vOff = (treeBase + pW) - scarPos;
    let vx = dot(vOff, tf.scarRight);
    let vz = -dot(vOff, tf.scarFwd);
    let vy = dot(vOff, tf.scarUp);
    if (tf.hasPatch > 0.5) {
      let hGround = distSampleTerrain(tf.scarIdx, vx, vz).x;
      let above = vy - hGround;
      let minAbove = select(0.08, clamp(tf.realRadius * 0.42, 0.08, 0.24), isWood);
      if (above < minAbove) {
        let pen = minAbove - above;
        let targetY = hGround + minAbove + 0.10 * log(1.0 + pen * 1.6);
        pW += tf.scarUp * ((targetY - vy) * squashW);
        // Splay crushed underside branches outward laterally from trunk axis
        let baseRel = (treeBase + tf.baseSlideWorld) - scarPos;
        let latDir = normalize(cross(tf.scarUp, tf.fallDir));
        let latSigned = dot(vOff - baseRel, latDir);
        let latSign = select(-1.0, 1.0, latSigned >= 0.0);
        pW += latDir * (latSign * min(pen * 0.24, 1.25) * squashW);
      } else if (isWood && rawY * scaleY > 1.2 && above > tf.realRadius * 1.65) {
        // Settle fallen trunk gently across mild terrain hollows without rubbery bending
        let settleDrop = min((above - tf.realRadius * 1.35) * 0.35, 0.55) * squashW * (1.0 - min(tf.rebound * 5.0, 0.8));
        pW -= tf.scarUp * settleDrop;
      } else if (above > 1.6 && (isLeaf > 0.5 || rawY > U.uTreeSize.x * 0.28)) {
        // Gentle gravity slump of high fallen crown mass onto the forest floor
        let slump = (above - 1.4) * 0.22 * squashW * (1.0 - min(tf.rebound * 5.0, 0.7));
        pW -= tf.scarUp * slump;
      }
    }
    // Bulletproof hull/ramp envelope guard: push any stray overhanging twig clear of hull & ramp
    if (tf.hullClear > 0.5) {
      let vOff2 = (treeBase + pW) - scarPos;
      let vx2 = dot(vOff2, tf.scarRight);
      let vz2 = -dot(vOff2, tf.scarFwd);
      let vfp = distShipFootprint(vx2, vz2, aRand);
      if (vfp.z < 0.75) {
        let push = (0.75 - vfp.z) * squashW;
        pW += (tf.scarRight * vfp.x - tf.scarFwd * vfp.y) * push;
      }
    }
  }
  return TreeDeform(treeBase + pW, normalize(nW));
}
`;

// Wind. A tree bends as a whole, most toward its top and by a share of its
// own height, so a tall tree leans further but no more steeply than a short
// one, and what the bend takes sideways it gives up in height: the stem keeps
// its length. On that, each limb rides its own slower swing, and (outside the
// shadow pass, where it would make the shade crawl) the leaves flutter.
// `local` is the vertex in the tree's own metres, `leaf` 1 on foliage.
const WIND_WGSL = /* wgsl */`
fn treeWind(local: vec3f, treeBase: vec3f, aRand: f32, crush: f32, leaf: f32, flutter: f32, flow: vec2f) -> vec3f {
  let height = max(U.uTreeSize.x, 1.0);
  let lift = max(local.y, 0.0);
  let t = min(lift / height, 1.25);
  let basePhase = treeBase.x * 0.37 + treeBase.z * 0.29;
  let p1 = basePhase + U.uTreeWindPhase.x + aRand * 6.283185;
  let p2 = basePhase * 1.67 + U.uTreeWindPhase.y + aRand * 10.4929;
  let gust = 0.35 + U.uTreeWind.w;
  let sway = (0.62 * sin(U.uTreeTime * 0.85 + p1) + 0.26 * sin(U.uTreeTime * 1.95 + p2) * flutter) * gust + 0.36;
  let strength = U.uTreeWind.z * (1.0 - crush);
  let breeze = smoothstep(0.0, 0.28, strength);
  let reach = height * (0.006 * breeze + 0.021 * strength) * U.uTreeSize.y * sway * pow(t, 2.2);
  var out = local;
  out.x += flow.x * reach;
  out.z += flow.y * reach;
  out.y -= reach * reach / max(2.0 * lift, 1.0);
  // limbs: the further from the stem, the more a limb swings on its own
  let arm = length(local.xz);
  let limb = smoothstep(0.4, 3.5, arm) * min(1.0, lift / 3.0);
  let q = dot(local, vec3f(0.31, 0.17, 0.23)) + aRand * 17.0;
  let swing = sin(U.uTreeTime * 1.3 + q) * gust;
  let limbReach = (0.015 * breeze + 0.075 * strength) * limb;
  out.x += flow.x * swing * limbReach;
  out.z += flow.y * swing * limbReach;
  out.y += cos(U.uTreeTime * 1.1 + q * 1.3) * limbReach * 0.45;
  // leaves
  let f = leaf * flutter * (0.006 * breeze + 0.022 * strength);
  let s = U.uTreeTime * (3.1 + 2.0 * fract(aRand * 5.3)) + dot(local, vec3f(2.3, 3.1, 2.7));
  out += vec3f(sin(s), cos(s * 1.31), sin(s * 0.83 + 1.7)) * f;
  return out;
}
`;

// In a closed wood a crown reaches for the gaps beside it: the crown is
// spread about the stem, most where it is widest, and the trunk and its roots
// stay as they were grown. `cover` is how closed the wood is where the tree
// stands (GROVE_SPREAD at 1).
const SPREAD_WGSL = /* wgsl */`
fn crownSpread(local: vec3f, cover: f32) -> vec3f {
  let k = 1.0 + ${GROVE_SPREAD} * cover * smoothstep(0.12, 0.42, local.y / max(U.uTreeSize.x, 1.0));
  return vec3f(local.x * k, local.y, local.z * k);
}
`;

// How a tree is lit, whether it is drawn as a mesh or as a picture of one.
const LIGHT_WGSL = /* wgsl */`
${woodlandLight}
${STAND_TONE_WGSL}
// the leaves of the tree rooted there (planet frame), beside the colour of its species
fn leafTone(root: vec3f, rand: f32) -> vec3f {
  let high = smoothstep(U.uStandTone.y, U.uStandTone.z, length(root) - U.uTreeOrigin.w);
  return standTone(root, high, U.uStandTone.x) * treeTone(rand, U.uStandTone.x);
}
struct TreeSurface {
  albedo: vec3f,
  normal: vec3f,      // in view space
  roughness: f32,
  occlusion: f32,
  leaf: f32,          // 1 on foliage, 0 on wood
  cover: f32,         // how closed the wood is where the tree stands
  ht: f32,            // height as a share of the tree's
  upK: f32,           // how far the surface faces the sky, less at the foot of the trunk
  transmission: f32,
}
@diagnostic(off, derivative_uniformity)
fn lightTree(s: TreeSurface, geometryPosition: vec3f, geometryViewDir: vec3f, shadowCoord: vec4f, fragCoord: vec2f) -> vec3f {
  let isLeaf = s.leaf > 0.5;
  let leafK = s.leaf;
  let water = U.uFilm.x * (1.0 - smoothstep(45.0,480.0,length(geometryPosition)))
    * mix(0.54,1.0,saturate(s.upK));
  let roughness = max(0.15,s.roughness * (1.0 - water * 0.59));
  let occlusion = s.occlusion;
  // how far leaves have run together into a crown
  let deep = smoothstep(${CROWN_NEAR}.0, ${CROWN_FAR}.0, length(geometryPosition)) * leafK;
  let diffuseColor = vec4f(s.albedo * mix(1.0, ${CROWN_DEPTH}, deep), 1.0);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var material: LambertMaterial;
  material.diffuseColor = diffuseColor.rgb * (1.0 - water * mix(0.38,0.22,leafK));
  material.specularStrength = roughness;

  // Where the tree stands. Inside a wood the canopy is a roof: the foot of a
  // trunk sees a fifth of the sky a treetop does, and what does come down has
  // been through leaves and is green. ht is 0 at the root, 1 at the top.
  let cover = s.cover;
  // (measured against the canopy round the tree, where that is not its own
  // height: U.uTreeLod.w, for a rainforest's emergents and its palms)
  let ht = min(s.ht / select(1.0, U.uTreeLod.w, U.uTreeLod.w > 0.0), 1.0);
  let upK = s.upK;
  let skyOpen = mix(1.0, mix(0.45, 1.0, smoothstep(0.14, 0.93, ht)), cover * ${woodlandView === 'open' ? '0.0' : '1.0'});
  let underLeaves = cover * (1.0 - skyOpen);
  let leafFilter = mix(vec3f(1.0), vec3f(0.74, 1.0, 0.5), underLeaves);

  let geometryNormal = s.normal;
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  var sunSpecular = vec3f(0.0);
  var sunSide = 0.0;
  var shaft = 0.0;
  var forwardSun = 0.0;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    var shade = 1.0;
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      shade = select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, shadowCoord, fragCoord),
        directLight.visible && object.receiveShadow > 0.5);
      // Past the reach of the shadow maps, and past where trees cast into
      // them at all, the canopy still stands over the lower wood: there its
      // shade is a share of the sun, not a pattern. The lower the sun, the
      // further up a crown its neighbours' shade climbs (U.uCrownShade),
      // till only the tops are lit.
      var past = 1.0;
      if (lights.cascadeCount > 0u) {
        let reach = lights.cascadeParams[lights.cascadeCount - 1u].x;
        past = smoothstep(reach * 0.7, reach, length(shadowCoord.xyz));
      }
      past = max(past, smoothstep(${TREE_LOD.shadowReach - TREE_LOD.shadowFade}.0, ${TREE_LOD.shadowReach}.0, length(geometryPosition)));
      let shadeFrom = mix(0.4, 0.8, smoothstep(0.2, 0.85, U.uCrownShade));
      shade *= mix(1.0, mix(0.22, 1.0, smoothstep(shadeFrom, min(shadeFrom + 0.5, 1.0), ht)), cover * past);
    }
    let nl = dot(geometryNormal, directLight.direction);
    if (i == 0u) {
      sunSide = nl;
      let toward = saturate(dot(-geometryViewDir,directLight.direction));
      forwardSun = toward;
      shaft = shade * toward*toward*toward*toward;
    }
    if (isLeaf) {
      // A crown is not a solid: light wraps round it, and a leaf with the sun
      // behind it glows with what comes through, yellower than what it reflects.
      let wrapped = saturate((nl + 0.25) / 1.25);
      let lit = directLight.color * shade;
      reflectedLight.directDiffuse += lit * wrapped * BRDF_Lambert(material.diffuseColor);
      let against = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0);
      // A sprig at arm's length glows whole. A crown across a valley is many
      // leaves deep: what comes through the first is lost in the next, and
      // only its rim lights up.
      let through = (0.18 * saturate(0.5 - nl) + mix(1.5, 0.85, deep) * against) * mix(0.55, 1.0, upK);
      reflectedLight.directDiffuse += directLight.color * mix(shade, 1.0, mix(0.16, 0.06, deep)) * through * s.transmission
        * BRDF_Lambert(material.diffuseColor * vec3f(1.34, 1.26, 0.42));
      if (roughness < 0.95) {
        let halfDir = normalize(directLight.direction + geometryViewDir);
        sunSpecular += lit * saturate(nl) * pow(saturate(dot(geometryNormal, halfDir)), 21.0)
          * (0.95 - roughness) * (0.13 + water * 0.18);
      }
    } else {
      // sunlight does not reach the bottom of a crack as it reaches the ridge beside it
      directLight.color *= shade * mix(1.0, occlusion, 0.55);
      RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
      // the dull sheen of bark
      let halfDir = normalize(directLight.direction + geometryViewDir);
      let gloss = 1.0 - roughness;
      sunSpecular += directLight.color * saturate(nl)
        * pow(saturate(dot(geometryNormal, halfDir)), 4.0 + 60.0 * gloss * gloss) * (0.02 + 0.25 * gloss * gloss);
    }
  }
  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  irradiance += iblIrradiance;
  // The sky is not even: it is brighter round the sun, and sunlit leaves and
  // ground lie that way too. A trunk in shade still has a light side.
  irradiance *= occlusion * skyOpen * leafFilter * (1.0 + mix(0.3, 0.16, leafK) * sunSide);
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  {
    // the inside and underside of a crown are in its own shade
    let crownAo = mix(mix(0.70, 0.44, deep), mix(1.12, 0.98, deep), upK);
    reflectedLight.indirectDiffuse *= crownAo;
    // light from the ground below and the sky above
    let envFillCol = mix(U.uTreeGroundColor * mix(1.0, 0.6, cover), U.uTreeSkyColor * skyOpen, mix(0.35, 0.88, upK));
    // Broad ground bounce on the vertical bole. Keep bark crevices dark
    // while revealing the ridges on the side facing away from the sun.
    let barkFill = cover * (1.0 - smoothstep(0.15, 0.72, ht)) * (1.0 - leafK);
    let bounceGain = (mix(0.32, 0.44, leafK) + 0.36 * barkFill) * U.uTreeEnvParams.y * crownAo * occlusion;
    reflectedLight.indirectDiffuse += diffuseColor.rgb * envFillCol * leafFilter * bounceGain;
    // the underside of a crown is lit through the leaves over it
    let underCanopy = (1.0 - upK) * leafK;
    let canopyTrans = diffuseColor.rgb * vec3f(1.18, 1.34, 0.68)
      * (U.uTreeSkyColor * (0.30 * U.uTreeEnvParams.y) + U.uTreeSunColor * (0.22 * U.uTreeEnvParams.x));
    reflectedLight.indirectDiffuse += canopyTrans * (mix(0.24, 0.0, deep) + 0.7 * underCanopy) * leafK * mix(1.0, 0.7, underLeaves);
  }
  // A low, warm reflection from exposed litter hits the shaded flanks.
  let foot = (1.0-smoothstep(0.04,0.44,ht)) * cover * occlusion;
  reflectedLight.indirectDiffuse += diffuseColor.rgb * U.uTreeGroundColor *
    vec3f(0.52,0.28,0.11) * U.uTreeEnvParams.y * foot * (0.65-0.35*sunSide);
  ${lightIsolation}
  var light = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse${woodlandView === 'ambient' ? '' : ' + sunSpecular'};
  ${localAir ? `
  let range = length(geometryPosition);
  let layer = smoothstep(6.0,77.0,range) * (1.0-smoothstep(130.0,360.0,range))
    * cover * (1.0-smoothstep(0.25,1.05,ht));
  let veil = U.uTreeSkyColor * U.uTreeEnvParams.y * vec3f(0.36,0.42,0.34)
    + U.uTreeSunColor * U.uTreeEnvParams.x * (0.013 + 0.25*shaft);
  // The air of a wood is lit through its leaves, dim and green. Open sky in
  // it outshone the bark behind: every trunk past thirty metres was the
  // same pale blue. The mist belongs to wet weather.
  light = mix(light,veil,layer*(0.05 + 0.197*U.uFilm.x))
    + woodlandLight(shadowCoord.xyz,cover*(1.0-smoothstep(0.31,1.0,ht)),forwardSun);
  ` : ''}
  return light;
}
`;

const DITHER_WGSL = /* wgsl */`
fn treeDither(p: vec2f) -> f32 {
  // Both mesh and impostor evaluate the same stationary grain. Avoid
  // changing a sixteenth of the entire silhouette at each threshold.
  return max(0.000001, fract(52.9829189 * fract(dot(floor(p), vec2f(0.06711056, 0.00583715)))));
}
`;

// ---- A tree as its pictures (the furthest level of a GPU-planted field) ----
//
// One card a tree, turned to face whoever looks: the eye, or the sun when it
// is a shadow being cast. The three pictures taken from nearest that
// direction (../../../vegetation/tree-impostor.js) are laid on it, each
// projected as it was taken, and mixed; their normals, turned into the tree's
// place in the world, are lit exactly as a mesh's are.
const PICTURE_WGSL = /* wgsl */`
const VIEWS = ${IMPOSTOR_GRID}.0;

// where on the unfolded hemisphere a direction lies, and back (tree-impostor.js hemiDirection)
fn hemiCoord(dir: vec3f) -> vec2f {
  let d = dir / (abs(dir.x) + abs(dir.y) + abs(dir.z));
  return vec2f(d.x + d.z, d.x - d.z) * 0.5 + 0.5;
}
fn hemiDirection(at: vec2f) -> vec3f {
  let p = at * 2.0 - 1.0;
  let x = (p.x + p.y) * 0.5;
  let z = (p.x - p.y) * 0.5;
  return normalize(vec3f(x, 1.0 - abs(x) - abs(z), z));
}
fn viewRight(dir: vec3f) -> vec3f {
  if (abs(dir.y) > 0.999) { return vec3f(1.0, 0.0, 0.0); }
  return normalize(vec3f(dir.z, 0.0, -dir.x));
}

struct Card {
  local: vec3f,     // this corner from the middle of the pictured sphere, in the metres the tree was grown in
  place: vec3f,     // the corner in the frame of the mesh
  views: vec4f,     // the two views on the diagonal of the square the direction falls in
  third: vec2f,     // and the one beside it
  weights: vec3f,
  axisX: vec4f,     // the tree's own x axis, w its width with the crown's spread
  axisY: vec4f,     // its up, w its height
  cover: f32,
  presence: f32,    // 1 unless the tree is fading out with distance
}
fn treeCard(corner: vec2f, instanceMatrix: mat4x4f, aRand: f32, aBorn: f32) -> Card {
  var card: Card;
  let packed = -aBorn - 100.0;
  let gone = floor(packed * 0.5 + 0.001);
  card.cover = clamp(packed - 2.0 * gone, 0.0, 1.0);
  card.presence = 1.0 - gone / 31.0;
  let width = length(instanceMatrix[0].xyz);
  let height = length(instanceMatrix[1].xyz);
  var ax = instanceMatrix[0].xyz / width;
  let ayOrig = instanceMatrix[1].xyz / height;
  var ay = ayOrig;
  var az = instanceMatrix[2].xyz / width;
  // the crown's spread in a closed wood, taken as the whole tree's: nobody sees the trunk from here
  let spread = width * (1.0 + ${(GROVE_SPREAD * 0.94).toFixed(3)} * card.cover);
  let treeBase = instanceMatrix[3].xyz;
  let tf = evalTreeFall(treeBase, ayOrig, width, height, aRand, true);
  var basePos = treeBase;
  var tiltAngle = 0.0;
  var fallenK = 0.0;
  if (tf.archetype >= 2 && tf.fallFrac > 0.005) {
    tiltAngle = tf.restAngle * tf.fallFrac;
    fallenK = tf.fallFrac;
    basePos = treeBase + tf.baseSlideWorld + ayOrig * (tf.rootLift * tf.fallFrac);
  } else if (tf.archetype == 1 && tf.preBend > 0.005) {
    tiltAngle = tf.preBend * 0.7;
  }
  if (tiltAngle > 1e-4) {
    let rMat = distAxisAngle(normalize(cross(ayOrig, tf.fallDir)), tiltAngle);
    ax = rMat * ax;
    ay = rMat * ay;
    az = rMat * az;
  }
  card.axisX = vec4f(ax, spread);
  card.axisY = vec4f(ay, height);
  let middle = basePos + ay * (U.uImpostorBall.x * height)
    + ayOrig * (0.18 * U.uImpostorBall.y * width * sin(min(tiltAngle, 1.5708)) * fallenK);
  // toward whoever looks, in the frame of the mesh
  let turn = mat3x3f(object.modelViewMatrix[0].xyz, object.modelViewMatrix[1].xyz, object.modelViewMatrix[2].xyz);
  var toEye = vec3f(0.0, 0.0, 1.0) * turn;
  if (frame.isOrthographic <= 0.5) { toEye = (-object.modelViewMatrix[3].xyz) * turn - middle; }
  var dir = normalize(vec3f(dot(toEye, ax) / spread, dot(toEye, ay) / height, dot(toEye, az) / spread));
  dir.y = max(select(dir.y, abs(dir.y), fallenK > 0.3), 0.02);
  dir = normalize(dir);
  let grid = hemiCoord(dir) * (VIEWS - 1.0);
  let square = min(floor(grid), vec2f(VIEWS - 2.0));
  let f = grid - square;
  card.views = vec4f(square, square + 1.0);
  card.third = square + select(vec2f(0.0, 1.0), vec2f(1.0, 0.0), f.x > f.y);
  card.weights = vec3f(1.0 - max(f.x, f.y), abs(f.x - f.y), min(f.x, f.y));
  var g = 1.0;
  let treeView = object.modelViewMatrix * vec4f(basePos, 1.0);
  if (frame.isOrthographic <= 0.5 && treeView.z > 55.0) { g = 0.0; }
  let right = viewRight(dir);
  let up = cross(dir, right);
  // The card is cut to the tree, not to the sphere its pictures were taken
  // round: as wide as the crown reaches, and as tall as the tree stands seen
  // from there. Overhead that is a fifth of the pixels to look up and throw away.
  let reach = min(1.0, U.uImpostorBall.w * 1.12 + 0.04);
  let rise = min(1.0, sqrt(max(0.0, 1.0 - dir.y * dir.y)) + reach * dir.y);
  card.local = (right * (corner.x * reach) + up * (corner.y * rise)) * (U.uImpostorBall.y * g);
  var place = middle + ax * (card.local.x * spread) + ay * (card.local.y * height) + az * (card.local.z * spread);
  // Compress vertical thickness of a fallen impostor crown to match the ground-squashed mesh
  if (fallenK > 0.1) {
    let dv = dot(place - middle, ayOrig);
    place -= ayOrig * (dv * 0.28 * fallenK);
  }
  card.place = place;
  // The atlas looks through the centre of the bounding sphere. For a
  // downward ray the leafy mass is closer than that plane. Reproject all
  // three views at the crown centroid along the same ray. Leave raster
  // depth and the trunk at grazing angles alone. Shared by sun and eye.
  card.local += dir * (dir.y * U.uCrownOffset);
  return card;
}

// where in the texture a point of the card falls in one view: xy the place, z below 0 outside the view
fn pictureAt(view: vec2f, q: vec3f) -> vec3f {
  let dir = hemiDirection(view / (VIEWS - 1.0));
  let right = viewRight(dir);
  let up = cross(dir, right);
  let at = vec2f(dot(q, right), dot(q, up)) * U.uImpostorBall.z + 0.5;
  let uv = U.uImpostor.xy + (view + clamp(at, vec2f(0.008), vec2f(0.992))) * (U.uImpostor.zw / VIEWS);
  return vec3f(uv, min(min(at.x, at.y), 1.0 - max(at.x, at.y)));
}
// how fast that place moves across the screen, for choosing a mip level
fn pictureStep(view: vec2f, qd: vec3f) -> vec2f {
  let dir = hemiDirection(view / (VIEWS - 1.0));
  let right = viewRight(dir);
  return vec2f(dot(qd, right), dot(qd, cross(dir, right))) * U.uImpostorBall.z * (U.uImpostor.zw / VIEWS);
}
fn pictureNormal(e: vec2f) -> vec3f {
  let p = e * 2.0 - 1.0;
  let z = 1.0 - abs(p.x) - abs(p.y);
  let t = max(-z, 0.0);
  return vec3f(p.x + select(t, -t, p.x >= 0.0), p.y + select(t, -t, p.y >= 0.0), z);
}
`;

const pictureCodeCache = new Map();

function buildTreePictureWGSL(tier) {
  const key = tier.shadow ? 'shadow' : 'plain';
  const cached = pictureCodeCache.get(key);
  if (cached) return cached;
  const sample = (name, texture, sampler, view) => /* wgsl */`
  let ${name}At = pictureAt(${view}, in.vLocal);
  var ${name} = textureSampleGrad(${texture}, ${sampler}, ${name}At.xy, pictureStep(${view}, qx), pictureStep(${view}, qy));`;
  const shadowCode = tier.shadow ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vLocal: vec3f,
  @location(1) vViews: vec4f,
  @location(2) vThird: vec2f,
  @location(3) vWeights: vec3f,
}

@vertex fn vs_shadow(
  @location(0) position: vec3f,
  @location(4) aRand: f32,
  @location(5) aBorn: f32,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> ShadowVOut {
  let card = treeCard(position.xy, mat4x4f(im0, im1, im2, im3), aRand, aBorn);
  var out: ShadowVOut;
  out.position = frame.projectionMatrix * (object.modelViewMatrix * vec4f(card.place, 1.0));
  // too far from the eye to cast: the ground there is canopy already
  if (distance(im3.xyz, U.uCamL) > ${TREE_LOD.shadowReach - TREE_LOD.shadowFade}.0 + ${TREE_LOD.shadowFade}.0 * aRand) {
    out.position = vec4f(2.0, 2.0, 2.0, 1.0);
  }
  out.vLocal = card.local;
  out.vViews = card.views;
  out.vThird = card.third;
  out.vWeights = card.weights;
  return out;
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs_shadow(in: ShadowVOut) {
  let qx = dpdx(in.vLocal);
  let qy = dpdy(in.vLocal);
  let viewA = round(in.vViews.xy);
  let viewB = round(in.vThird);
  let viewC = round(in.vViews.zw);${sample('a', 'pictureColor', 'pictureSampler', 'viewA')}${sample('b', 'pictureColor', 'pictureSampler', 'viewB')}${sample('c', 'pictureColor', 'pictureSampler', 'viewC')}
  let cover = a.a * step(0.0, aAt.z) * in.vWeights.x + b.a * step(0.0, bAt.z) * in.vWeights.y
    + c.a * step(0.0, cAt.z) * in.vWeights.z;
  if (cover < 0.5) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('FarFloraUniforms', FARFLORA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FarFloraUniforms;
@group(2) @binding(1) var pictureColor: texture_2d<f32>;
@group(2) @binding(2) var pictureSampler: sampler;
@group(2) @binding(3) var pictureDetail: texture_2d<f32>;
@group(2) @binding(4) var pictureDetailSampler: sampler;
@group(2) @binding(5) var uDistTerrain: texture_2d<f32>;

fn glslMod2(x: vec2f, y: f32) -> vec2f {
  return x - y * floor(x / y);
}

${DISTURBANCE_WGSL}
${TREE_FALL_WGSL}
${LIGHT_WGSL}
${DITHER_WGSL}
${PICTURE_WGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vLocal: vec3f,
  @location(2) vFogDepth: vec3f,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vViews: vec4f,
  // the third view, then the tree's own random number and how closed the wood is round it
  @location(5) vThird: vec4f,
  // the weights of the three views, then how much of the tree is to be drawn
  @location(6) vWeights: vec4f,
  @location(7) vAxisX: vec4f,
  @location(8) vAxisY: vec4f,
  @location(9) @interpolate(flat) vLeafTone: vec3f,
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(4) aRand: f32,
  @location(5) aBorn: f32,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> VOut {
  let instanceMatrix = mat4x4f(im0, im1, im2, im3);
  let card = treeCard(position.xy, instanceMatrix, aRand, aBorn);
  var out: VOut;
  let mvPosition = object.modelViewMatrix * vec4f(card.place, 1.0);
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  // how far off, and how high the middle of the tree stands above the planet's datum
  let root = U.uTreeOrigin.xyz + instanceMatrix[3].xyz;
  // Height and exposure in a stand vary together. Preserve the difference
  // between the warmer emergent tops and cool crowns tucked underneath.
  let height = U.uTreeSize.x * card.axisY.w;
  let p = root * 0.0071;
  let fold = sin(p + p.yzx*0.64 + sin(p.zxy*1.83));
  let district = dot(fold,vec3f(0.32,0.42,0.26));
  let sunlit = smoothstep(10.0,31.0,height + district*9.0);
  let edge = smoothstep(400.0,990.0,length(mvPosition.xyz))*card.cover;
  out.vFogDepth = vec3f(-mvPosition.z, length(root) - U.uTreeOrigin.w
    + U.uImpostorBall.x * card.axisY.w, edge*(0.32*sunlit - 0.22 + district*0.14));
  out.vLeafTone = leafTone(root, aRand);
  out.vLocal = card.local;
  out.vViews = card.views;
  out.vThird = vec4f(card.third, aRand, card.cover);
  out.vAxisX = card.axisX;
  out.vAxisY = card.axisY;
  // it comes in from the meshes as they go out, by how tall the tree stands on the screen
  let d = distance(instanceMatrix[3].xyz, U.uCamL);
  let jitter = 1.0 + (aRand - 0.5) * 0.30;
  let lodD = d / clamp(U.uTreeLod.z * U.uTreeSize.x * card.axisY.w, ${TREE_LOD.min}, ${TREE_LOD.max});
  out.vWeights = vec4f(card.weights,
    smoothstep(U.uTreeLod.x * jitter * ${TREE_LOD.band}, U.uTreeLod.x * jitter, lodD) * card.presence);
  // A card has no depth for its own shadow to fall across: it asks the
  // shadow map from the sunward face of its crown, where only another tree
  // can shade it.
  let worldPosition = object.modelMatrix * vec4f(card.place, 1.0);
  if (lights.numDirectionalShadows > 0u) {
    let sunWorld = lights.directionalLights[0].direction
      * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0]
      * (worldPosition + vec4f(sunWorld * (U.uImpostorBall.y * card.axisX.w * 0.75), 0.0));
  }
  return out;
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  if (in.vWeights.w < 0.999) {
    if (treeDither(fragCoordGL(in.position)) <= 1.0 - in.vWeights.w) { discard; }
  }
  let qx = dpdx(in.vLocal);
  let qy = dpdy(in.vLocal);
  let viewA = round(in.vViews.xy);
  let viewB = round(in.vThird.xy);
  let viewC = round(in.vViews.zw);${sample('a', 'pictureColor', 'pictureSampler', 'viewA')}${sample('b', 'pictureColor', 'pictureSampler', 'viewB')}${sample('c', 'pictureColor', 'pictureSampler', 'viewC')}
  let w = vec3f(a.a * step(0.0, aAt.z), b.a * step(0.0, bAt.z), c.a * step(0.0, cAt.z)) * in.vWeights.xyz;
  let cover = w.x + w.y + w.z;
  if (cover < 0.5) { discard; }
  let share = w / cover;
  let detailA = textureSampleGrad(pictureDetail, pictureDetailSampler, aAt.xy, pictureStep(viewA, qx), pictureStep(viewA, qy));
  let detailB = textureSampleGrad(pictureDetail, pictureDetailSampler, bAt.xy, pictureStep(viewB, qx), pictureStep(viewB, qy));
  let detailC = textureSampleGrad(pictureDetail, pictureDetailSampler, cAt.xy, pictureStep(viewC, qx), pictureStep(viewC, qy));
  let rA = in.vThird.z - 0.5;
  let rB = fract(in.vThird.z * 13.73) - 0.5;
  let detail = detailA * share.x + detailB * share.y + detailC * share.z;
  // The pictures hold wood as the mesh's vertex colours do, a near neutral
  // reflectance: the hue of the bark, and what its cracks take from the
  // light, come from the scan (fs of the meshes has the same in full).
  let bark = U.uBarkMean / max(dot(U.uBarkMean, vec3f(0.2126, 0.7152, 0.0722)), 1e-3) * 0.8;
  let albedo = (a.rgb * share.x + b.rgb * share.y + c.rgb * share.z) * U.diffuse
    * mix(bark, in.vLeafTone, detail.a)
    * (vec3f(1.0) + in.vFogDepth.z*vec3f(1.12,1.0,0.76))
    * vec3f(1.0 + rA * 0.14 + rB * 0.12, 1.0 + rB * 0.14, 1.0 - rA * 0.12 + rB * 0.10);
  // Octahedral decoding leaves a direction with L1 length one. Normalize
  // before blending so diagonal leaf normals get the same vote as axial ones.
  let own = normalize(pictureNormal(detailA.xy)) * share.x + normalize(pictureNormal(detailB.xy)) * share.y
    + normalize(pictureNormal(detailC.xy)) * share.z;
  // the normal out of the tree's own frame into the mesh's, across its stretch
  let ax = in.vAxisX.xyz;
  let ay = in.vAxisY.xyz;
  let az = cross(ax, ay);
  let placed = normalize(ax * (own.x / in.vAxisX.w) + ay * (own.y / in.vAxisY.w) + az * (own.z / in.vAxisX.w));
  let normal = normalize(object.normalMatrix * placed);
  let ht = detail.b;
  let worldUp = normalize(U.uTreeOrigin.xyz + vec3f(0.0, 1e-4, 0.0));
  let upK = clamp(dot(placed, worldUp) * 0.5 + 0.5, 0.0, 1.0)
    * (0.72 + 0.28 * smoothstep(0.0, 2.2, ht * U.uTreeSize.x * in.vAxisY.w));
  let geometryPosition = -in.vViewPosition;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let outgoingLight = lightTree(TreeSurface(albedo, normal, 0.96, 1.0, detail.a, in.vThird.w, ht, upK, 1.0),
    geometryPosition, geometryViewDir, in.vDirectionalShadowCoord0, fragCoordGL(in.position)) + U.emissive;
  var fragColor = vec4f(outgoingLight, 1.0);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth.x), fragColor.a);
  }
  return fragColor;
}
${shadowCode}`;
  pictureCodeCache.set(key, code);
  return code;
}

const tierCodeCache = new Map();

export function buildFarFloraWGSL(tier) {
  // the furthest level of a field the GPU plants is drawn from pictures
  if (tier.name === 'horizon' && tier.gpuOwner) return buildTreePictureWGSL(tier);
  const key = `${tier.name}|${tier.lo}|${tier.hi}|${tier.shadow ? 1 : 0}|${Boolean(tier.gpuOwner)}`;
  const cached = tierCodeCache.get(key);
  if (cached) return cached;

  const lo = tier.lo.toFixed(1);
  const hi = Number.isFinite(tier.hi) ? tier.hi.toFixed(1) : '1.0e9';
  const hasHi = Number.isFinite(tier.hi);
  const hasLo = tier.lo > 0;
  const isHorizon = tier.name === 'horizon';
  const isFar = tier.name === 'far';
  // the horizon level stands still; leaves only flutter where they can be seen to
  const wind = (flutter) => (isHorizon ? '' : `transformed = treeWind(transformed, treeBase, aRand,
    tf.fallFrac * 0.88, step(0.0, uv.x), ${flutter}, vec2f(dot(ax,U.uTreeWindAxis),dot(az,U.uTreeWindAxis)));`);

  const shadowCode = tier.shadow ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
  @location(1) vGap: vec2f,
}

@vertex fn vs_shadow(
  @location(0) position: vec3f,
  @location(2) uv: vec2f,
  @location(4) aRand: f32,
  @location(5) aBorn: f32,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> ShadowVOut {
  let instanceMatrix = mat4x4f(im0, im1, im2, im3);
  var out: ShadowVOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  let treeBase = instanceMatrix[3].xyz;
  let scaleX = max(length(im0.xyz), 1e-4);
  let scaleY = max(length(im1.xyz), 1e-4);
  let scaleZ = max(length(im2.xyz), 1e-4);
  let ax = im0.xyz / scaleX;
  let ay = im1.xyz / scaleY;
  let az = im2.xyz / scaleZ;
  var transformed = vec3f(position);
  let d = distance(treeBase, U.uCamL);
  let jitter = 1.0 + (aRand - 0.5) * 0.30;
  let lo = ${lo} * jitter;
  let hi = ${hi} * jitter;
  let tileReveal = smoothstep(0.0, 0.65, U.uRevealTime - aBorn);
  var g = U.uAltK * ${hasLo ? 'step(lo * 0.88, d)' : '1.0'} * ${hasHi ? 'step(d, hi * 0.88)' : '1.0'} * step(0.35, tileReveal);
  ${tier.gpuOwner ? 'g = 1.0;' : ''}
  let treeView = object.modelViewMatrix * vec4f(treeBase, 1.0);
  if (frame.isOrthographic <= 0.5 && treeView.z > 55.0) { g = 0.0; }
  let tf = evalTreeFall(treeBase, ay, scaleX, scaleY, aRand, false);
  ${tier.gpuOwner ? 'transformed = crownSpread(transformed, clamp(-aBorn - 100.0, 0.0, 1.0));' : ''}
  ${wind('0.0')}
${isFar ? /* wgsl */`  let stemMask = glslSmoothstep(5.5, 0.8, max(transformed.y, 0.0)) * step(length(transformed.xz), 0.75) * step(uv.x, 0.0);
  if (stemMask > 0.001) {
    var radialXZ = vec2f(1.0, 0.0);
    if (length(transformed.xz) > 1e-4) { radialXZ = normalize(transformed.xz); }
    transformed.xz += radialXZ * (0.48 * stemMask);
  }` : ''}
  let def = deformTreeVertex(transformed, vec3f(0.0, 1.0, 0.0), position.y, step(0.0, uv.x),
    treeBase, ax, ay, az, scaleX, scaleY, scaleZ, aRand, 0.0, tf);
  let meshPos = treeBase + (def.worldPos - treeBase) * g;
  out.vGap = (object.modelViewMatrix * vec4f(def.worldPos - treeBase, 0.0)).xy * 0.75 + vec2f(61.0, 37.0) * aRand;
  let mvPosition = object.modelViewMatrix * vec4f(meshPos, 1.0);
  out.position = frame.projectionMatrix * mvPosition;
  return out;
}

@fragment fn fs_shadow(in: ShadowVOut) {
  // Wood is solid; a leaf card is cut to its picture. A crown is not a lid:
  // here and there the sun comes down through it, in shafts a stride wide
  // that fall as flecks on the floor of a wood whose crowns have closed.
  let alpha = textureSample(mapTex, mapSampler, in.vMapUv).a;
  if (in.vMapUv.x >= 0.0 && (alpha < U.alphaTest || barkNoise(in.vGap) > ${SUN_GAP})) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('FarFloraUniforms', FARFLORA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FarFloraUniforms;
@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;
@group(2) @binding(3) var barkColor: texture_2d_array<f32>;
@group(2) @binding(4) var barkSampler: sampler;
@group(2) @binding(5) var barkDetail: texture_2d_array<f32>;
@group(2) @binding(6) var barkDetailSampler: sampler;
@group(2) @binding(7) var uDistTerrain: texture_2d<f32>;
${tier.name === 'near' ? '@group(2) @binding(8) var leafDetail: texture_2d<f32>;' : ''}

fn glslSmoothstep(edge0: f32, edge1: f32, x: f32) -> f32 {
  let t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn glslMod2(x: vec2f, y: f32) -> vec2f {
  return x - y * floor(x / y);
}

fn horizonKeep(d: f32) -> f32 {
  return mix(1.0, 0.12, smoothstep(1100.0, 4400.0, d));
}

${DISTURBANCE_WGSL}
${TREE_FALL_WGSL}
${WIND_WGSL}
${SPREAD_WGSL}
${LIGHT_WGSL}

${DITHER_WGSL}
// smooth noise over a tiling surface coordinate, for moss and soil on bark
fn barkHash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}
fn barkNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(barkHash(i), barkHash(i + vec2f(1.0, 0.0)), u.x),
    mix(barkHash(i + vec2f(0.0, 1.0)), barkHash(i + vec2f(1.0, 1.0)), u.x), u.y);
}

struct VOut {
  @invariant @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vTreeHeight: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vMapUv: vec2f,
  @location(5) vColor: vec3f,
  @location(6) @interpolate(flat) vTreeFade: vec2f,
  @location(7) vTreeUv: vec2f,
  @location(8) @interpolate(flat) vTreeSeed: f32,
  @location(9) @interpolate(flat) vTreeDist: f32,
  // x metres above the ground at the root, y how closed the wood is here, z height as a share of the tree's
  // w is the vertex's sky exposure including root occlusion.
  @location(10) vTreeStand: vec4f,
}

// Coverage needs exactly the same deformed position as the colour pass.
// Keep one implementation so wind, disturbance and LOD cannot diverge.
fn treeVertex(
  position: vec3f,
  normal: vec3f,
  uv: vec2f,
  color: vec3f,
  aRand: f32,
  aBorn: f32,
  im0: vec4f,
  im1: vec4f,
  im2: vec4f,
  im3: vec4f,
) -> VOut {
  var out: VOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
  let treeBase = im3.xyz;
  out.vColor = color * select(vec3f(1.0), leafTone(U.uTreeOrigin.xyz + treeBase, aRand), uv.x >= 0.0);
  let scaleX = max(length(im0.xyz), 1e-4);
  let scaleY = max(length(im1.xyz), 1e-4);
  let scaleZ = max(length(im2.xyz), 1e-4);
  let ax = im0.xyz / scaleX;
  let ay = im1.xyz / scaleY;
  let az = im2.xyz / scaleZ;
  let d = distance(treeBase, U.uCamL);
  let jitter = 1.0 + (aRand - 0.5) * 0.30;
  let lo = ${lo} * jitter;
  let hi = ${hi} * jitter;
  let tileReveal = smoothstep(0.0, 0.65, U.uRevealTime - aBorn);
  out.vTreeUv = uv;
  out.vTreeDist = d;
  out.vTreeFade = vec2f(${hasHi ? '1.0 - smoothstep(hi * 0.76, hi, d)' : '1.0'} * tileReveal, ${hasLo ? 'smoothstep(lo * 0.76, lo, d)' : '1.0'});
  var g = U.uAltK * ${hasLo ? 'step(lo * 0.76, d)' : '1.0'} * ${hasHi ? 'step(d, hi)' : '1.0'} * (0.86 + 0.14 * tileReveal);
${isHorizon ? /* wgsl */`  let r2 = fract(aRand * 7.13);
  let rim = 4400.0 * (0.72 + 0.28 * r2);
  g *= 1.0 - smoothstep(rim * 0.82, rim, d);
  let keep = horizonKeep(d);
  g *= 1.0 - smoothstep(keep - 0.07, keep, r2);` : ''}
  ${tier.gpuOwner ? /* wgsl */`g = 1.0;
  // by how tall the tree stands on the screen, as the field chose its level
  let lodD = d / clamp(U.uTreeLod.z * U.uTreeSize.x * scaleY, ${TREE_LOD.min}, ${TREE_LOD.max});
  out.vTreeFade = vec2f(${hasHi ? `1.0 - smoothstep(U.uTreeLod.y * jitter * ${TREE_LOD.band}, U.uTreeLod.y * jitter, lodD)` : '1.0'},
    ${hasLo ? `smoothstep(U.uTreeLod.x * jitter * ${TREE_LOD.band}, U.uTreeLod.x * jitter, lodD)` : '1.0'});` : ''}
  let treeView = object.modelViewMatrix * vec4f(treeBase, 1.0);
  if (frame.isOrthographic <= 0.5 && treeView.z > 55.0) { g = 0.0; }
  // the tree is planted a hand under the ground it was given
  out.vTreeStand = vec4f(position.y * scaleY - 0.25, clamp(-aBorn - 100.0, 0.0, 1.0),
    clamp(position.y / max(U.uTreeSize.x, 1.0), 0.0, 1.0), 0.0);
  let tf = evalTreeFall(treeBase, ay, scaleX, scaleY, aRand, false);
  var transformed = vec3f(position);
  ${tier.gpuOwner ? 'transformed = crownSpread(transformed, out.vTreeStand.y);' : ''}
  ${wind('1.0')}
  let def = deformTreeVertex(transformed, normal, position.y, step(0.0, uv.x),
    treeBase, ax, ay, az, scaleX, scaleY, scaleZ, aRand, 1.0, tf);
  let meshPos = treeBase + (def.worldPos - treeBase) * g;
  out.vTreeHeight = length(U.uTreeOrigin.xyz + meshPos) - U.uTreeOrigin.w;
  let transformedNormal = normalize(object.normalMatrix * def.worldNormal);
  out.vNormal = transformedNormal;
  let upFactor = clamp(dot(def.worldNormal, ay) * 0.5 + 0.5, 0.0, 1.0);
  let trunkRootAo = smoothstep(0.0, 2.2, max(position.y * scaleY, 0.0));
  out.vTreeSeed = aRand;
  out.vTreeStand.w = upFactor * (0.72 + 0.28 * trunkRootAo);
  let mvPosition = object.modelViewMatrix * vec4f(meshPos, 1.0);
  out.position = frame.projectionMatrix * mvPosition;
  out.vViewPosition = -mvPosition.xyz;
  let worldPosition = object.modelMatrix * vec4f(meshPos, 1.0);
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  return out;
}

@vertex fn vs(
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec3f,
  @location(4) aRand: f32,
  @location(5) aBorn: f32,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> VOut {
  return treeVertex(position, normal, uv, color, aRand, aBorn, im0, im1, im2, im3);
}

struct CrownCoverage {
  @invariant @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) fade: vec2f,
  @location(2) leafX: f32,
  @location(3) @interpolate(flat) distanceToEye: f32,
}

@vertex fn crownVertex(
  @location(0) position: vec3f,
  @location(2) uv: vec2f,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> CrownCoverage {
  // GPU placements alias variation and birth to the first two matrix lanes.
  // Normal and colour have no effect on position or coverage.
  let v = treeVertex(position, vec3f(0, 1, 0), uv, vec3f(1), im0.w, im1.w, im0, im1, im2, im3);
  return CrownCoverage(v.position, v.vMapUv, v.vTreeFade, v.vTreeUv.x, v.vTreeDist);
}

fn treeCoverage(pixel: vec4f, fade: vec2f) {
  if (fade.x < 0.999 || fade.y < 0.999) {
    let n = treeDither(fragCoordGL(pixel));
    if (n > fade.x || n <= 1.0 - fade.y) { discard; }
  }
}

// Keep the same mip-dependent silhouette in both passes. Gently lower the
// foliage cutoff at distance to preserve crown volume.
fn leafCoverage(alpha: f32, dist: f32, pixel: vec4f) {
  if (alpha < U.alphaTest * mix(1.0, 0.72, smoothstep(55.0, 260.0, dist))) { discard; }
  // Passing through a crown can put a single leaf card over the entire
  // lens. Thin just that near slice in colour and depth. Keep the trunk,
  // the rest of the crown and all cast shadows in their original places.
  // Fragment position.w is reciprocal clip w on the perspective camera.
  if (pixel.w > 0.625 && frame.isOrthographic < 0.5) {
    let coverage = smoothstep(0.42, 1.6, 1.0 / pixel.w);
    if (treeDither(fragCoordGL(pixel)) > coverage) { discard; }
  }
}

@diagnostic(off, derivative_uniformity)
@fragment fn treeDepth(in: CrownCoverage) {
  treeCoverage(in.position, in.fade);
  if (in.leafX >= 0.0) {
    leafCoverage(U.opacity * textureSample(mapTex, mapSampler, in.uv).a, in.distanceToEye, in.position);
  }
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  treeCoverage(in.position, in.vTreeFade);
  let isLeaf = in.vTreeUv.x >= 0.0;
  let leafK = select(0.0, 1.0, isLeaf);
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  let totalEmissiveRadiance = U.emissive;
  // Foliage normals describe the crown as one rounded volume and are not
  // flipped on back faces; bark's are perturbed by its normal map below.
  var normal = normalize(in.vNormal);
  var roughness = 0.96;
  var transmission = 1.0;
  var occlusion = 1.0;
  let geometryPosition = -in.vViewPosition;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let rA = in.vTreeSeed - 0.5;
  let rB = fract(in.vTreeSeed * 13.73) - 0.5;
  if (isLeaf) {
${tier.name === 'near' ? `    // Derivatives must be taken before the alpha test discards
    // neighbours at a leaf edge. Fade subpixel and grazing details
    // before sampling the extra map.
    let uv = vec2f(2.0 * in.vMapUv.x - 1.0, in.vMapUv.y);
    let dx = dpdx(uv);
    let dy = dpdy(uv);
    let px = dpdx(geometryPosition);
    let py = dpdy(geometryPosition);
    let close = 1.0 - smoothstep(8.0, 29.0, length(geometryPosition));
    let focus = close * (1.0 - smoothstep(0.005, 0.023, max(length(dx), length(dy))));` : ''}
    diffuseColor *= textureSample(mapTex, mapSampler, in.vMapUv);
    diffuseColor *= vec4f(in.vColor, 1.0);
    diffuseColor = vec4f(diffuseColor.rgb
      * vec3f(1.0 + rA * 0.14 + rB * 0.12, 1.0 + rB * 0.14, 1.0 - rA * 0.12 + rB * 0.10), diffuseColor.a);
    leafCoverage(diffuseColor.a, in.vTreeDist, in.position);
${tier.name === 'near' ? `    // Resolve the fold in the sprig's own frame, including mirrored sides.
    if (focus > 0.0) {
      let leaf = textureSampleGrad(leafDetail, mapSampler, uv, dx, dy);
      let tx = px * dy.y - py * dx.y;
      let ty = py * dx.x - px * dy.x;
      let hand = sign(dx.x * dy.y - dx.y * dy.x);
      let slope = 2.0 * leaf.rg - vec2f(leaf.a);
      let tilt = tx * (slope.x * inverseSqrt(max(1e-22, dot(tx, tx))))
               + ty * (slope.y * inverseSqrt(max(1e-22, dot(ty, ty))));
      normal = normalize(normal + hand * focus * (tilt - normal * dot(tilt, normal)));
      transmission += focus * (1.52 * leaf.b - leaf.a);
      roughness -= focus * (0.37 * leaf.a - 0.1 * leaf.b);
    }` : ''}
  } else {
    let layer = i32(U.uBark.x + 0.5);
    let barkUv = vec2f(-in.vTreeUv.x - 1.0, in.vTreeUv.y);
    let uvX = dpdx(barkUv);
    let uvY = dpdy(barkUv);
    // the surface's own tangent frame, from how position and bark coordinate change across the screen
    let posX = dpdx(geometryPosition);
    let posY = dpdy(geometryPosition);
    let crossY = cross(posY, normal);
    let crossX = cross(normal, posX);
    var tangent = crossY * uvX.x + crossX * uvY.x;
    var bitangent = crossY * uvX.y + crossX * uvY.y;
    let frameScale = max(dot(tangent, tangent), dot(bitangent, bitangent));
    let frameNorm = select(0.0, inverseSqrt(frameScale), frameScale > 0.0);
    tangent *= frameNorm;
    bitangent *= frameNorm;
    // one parallax step: the bark sinks away from the eye by its own depth
    let close = (1.0 - smoothstep(10.0, 18.0, in.vTreeDist)) * step(1e-4, U.uBark.y);
    var uv = barkUv;
    if (close > 0.0) {
      let depth = 1.0 - textureSampleGrad(barkColor, barkSampler, barkUv, layer, uvX, uvY).a;
      let slant = vec3f(dot(geometryViewDir, tangent), dot(geometryViewDir, bitangent), dot(geometryViewDir, normal));
      uv -= slant.xy / max(slant.z, 0.4) * (depth * U.uBark.y * close) / U.uBark.zw;
    }
    let colour = textureSampleGrad(barkColor, barkSampler, uv, layer, uvX, uvY);
    let detail = textureSampleGrad(barkDetail, barkDetailSampler, uv, layer, uvX, uvY);
    let lumaW = vec3f(0.2126, 0.7152, 0.0722);
    var albedo = colour.rgb / max(dot(U.uBarkMean, lumaW), 1e-3) * in.vColor.rgb
      * vec3f(1.0 + rB * 0.10, 1.0 + rB * 0.08, 1.0 + rB * 0.06);
    roughness = detail.b;
    occlusion = detail.a;
    // The foot of the trunk: soil and litter reach up it, further in the
    // cracks, and moss grows on the first metres where the wood is damp.
    let above = in.vTreeStand.x;
    // Cross the main grain with a finer sample of the same bark scan.
    // Whole wraps on U keep the secondary sample continuous at the seam.
    let weave = mat2x2f(vec2f(3.0,1.0), vec2f(-.83,2.1));
    let grain = textureSampleGrad(barkColor,barkSampler,weave*uv+in.vTreeSeed*17.0,layer,weave*uvX,weave*uvY);
    let flakes = saturate(.53*grain.a+.24*colour.a+.23*detail.a+.27*(detail.g-.5));
    let warp = vec2f(grain.a,colour.a)*.087+detail.xy*.045;
    let broad = barkNoise((barkUv+warp)*vec2f(1.7,2.3)+in.vTreeSeed*91.0);
    let patches = barkNoise((barkUv+warp)*vec2f(5.0,9.0)+in.vTreeSeed*37.0);
    let soil = 1.0-smoothstep(-.05,.38,above+(flakes-.55)*.51+(patches-.5)*.24);
    let outward = transformNormalByInverseViewMatrix(normal,frame.viewMatrix);
    let aspect = outward.y*sign(U.uTreeOrigin.y);
    let damp = saturate(.47+.38*aspect+.21*U.uFilm.x+.22*(broad-.5));
    let colonies = smoothstep(.66,.84,.21*patches+.63*flakes+.16*broad+.09*damp)
      * (1.0-smoothstep(2.4,6.8,above)) * (1.0-soil) * close;
    let fissure = smoothstep(.48,.83,1.0-colour.a) * (.44+.56*broad);
    albedo *= (1.0-(.37+.23*U.uFilm.x)*fissure) * (1.0+close*.52*(grain.a-.5));
    albedo = mix(albedo,albedo*vec3f(1.11,1.23,.84)+vec3f(.047,.054,.023)*grain.a,colonies*.74);
    let moss = U.uTreeMoss.a*(.41+.67*damp)*(1.0-soil)*(1.0-smoothstep(.22,1.7+1.4*broad,above))
      * smoothstep(.5,.8,broad*.39+patches*.21+flakes*.46);
    albedo = mix(albedo,U.uTreeMoss.rgb*(.25+1.17*flakes),moss*.71);
    albedo = mix(albedo,U.uTreeFloor*(.6+.81*flakes),soil*.66);
    occlusion *= mix(.78,1.0,smoothstep(.0,.32,above));
    let rootMask = 1.0 - smoothstep(-0.32, 0.06, above);
    var rootBump = vec2f(0.0);
    if (rootMask > 0.01) {
      let clod = barkNoise(barkUv * vec2f(14.0, 18.0) + in.vTreeSeed * 53.0);
      let fiber = barkNoise(barkUv * vec2f(29.0, 9.0) - in.vTreeSeed * 17.0);
      let earthCol = U.uTreeFloor * (0.34 + 0.56 * clod);
      let rootWood = vec3f(0.23, 0.14, 0.075) * (0.55 + 0.85 * fiber);
      let rootMix = mix(earthCol, rootWood, smoothstep(0.54, 0.80, fiber * 0.7 + colour.a * 0.3));
      albedo = mix(albedo, rootMix, rootMask * 0.82);
      occlusion *= mix(1.0, 0.52 + 0.48 * clod, rootMask);
      rootBump = (vec2f(clod, fiber) - 0.5) * (0.72 * rootMask);
    }
    roughness = mix(roughness, 0.97, max(colonies,max(soil, max(moss, rootMask))));
    diffuseColor = vec4f(albedo * U.diffuse, 1.0);
    // the normal map; OpenGL green points up the image, against v
    let bump = mix(0.55, 1.0, 1.0 - smoothstep(30.0, 90.0, in.vTreeDist));
    let slope = ((detail.xy * 2.0 - 1.0) * vec2f(1.0, -1.0) * bump + rootBump) * step(1e-4, frameScale);
    normal = normalize(tangent * slope.x + bitangent * slope.y + normal * sqrt(max(1.0 - dot(slope, slope), 0.04)));
  }
  let outgoingLight = lightTree(TreeSurface(diffuseColor.rgb, normal, roughness, occlusion, leafK,
    in.vTreeStand.y, in.vTreeStand.z, in.vTreeStand.w, transmission), geometryPosition, geometryViewDir,
    in.vDirectionalShadowCoord0, fragCoordGL(in.position)) + totalEmissiveRadiance;
  var fragColor = vec4f(outgoingLight, 1.0);
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vViewPosition.z), fragColor.a);
  }
  return fragColor;
}
${shadowCode}`;

  tierCodeCache.set(key, code);
  return code;
}

const identityMat3 = new THREE.Matrix3();

/**
 * Route a FarFlora tree-field MeshLambertMaterial (applyTreeField in
 * src/farflora.js) through the WGSL world renderer. `fieldUniforms` are the
 * field's shared uniforms and this tree's own (its bark, its size).
 */
export function portFarFlora(material, tier, fieldUniforms) {
  if (!material?.isMeshLambertMaterial || !tier) return material;
  const emissive = new THREE.Color();
  const uniforms = {
    uFilm: weatherFilm.uFilm,
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    alphaTest: { get value() { return material.alphaTest; } },
    fog: { get value() { return material.fog ? 1 : 0; } },
    mapTransform: {
      get value() {
        const m = material.map;
        if (!m) return identityMat3;
        if (m.matrixAutoUpdate) m.updateMatrix();
        return m.matrix;
      },
    },
    map: { get value() { return material.map; } },
    leafDetail: { get value() { return material.map?.userData.leafDetail; } },
    ...(fieldUniforms || {}),
    uScarCount: { get value() { return scarSpan(uniforms.uDistData?.value); } },
  };

  material.userData.wgslWorld = {
    code: buildFarFloraWGSL(tier),
    // Only close crowns have enough overlapping foliage to repay another draw.
    depthVertex: 'crownVertex',
    depthEntry: tier.gpuOwner && (tier.name === 'near' || tier.name === 'mid') ? 'treeDepth' : null,
    cascadeInvariant: Boolean(tier.gpuOwner),
    // Alias aRand and aBorn to the unused w components of the first two
    // columns. CPU-authored trees still supply the original vertex streams.
    instanceAliases: tier.gpuOwner ? [
      { shaderLocation: 4, offset: 12, format: 'float32' },
      { shaderLocation: 5, offset: 28, format: 'float32' },
    ] : null,
    layout: FARFLORA_LAYOUT,
    uniforms,
    attributes: [
      ['position', 'vec3f'],
      ['normal', 'vec3f'],
      ['uv', 'vec2f'],
      ['color', 'vec3f'],
      ['aRand', 'f32'],
      ['aBorn', 'f32'],
    ],
    textures: tier.name === 'horizon' && tier.gpuOwner ? [
      { binding: 1, uniform: 'uImpostorColor', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uImpostorDetail', kind: '2d', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uDistTerrain', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
    ] : [
      { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uBarkColor', kind: 'array', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uBarkDetail', kind: 'array', sampler: { binding: 6 } },
      { binding: 7, uniform: 'uDistTerrain', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
      ...(tier.name === 'near' ? [{ binding: 8, uniform: 'leafDetail', kind: '2d' }] : []),
    ],
    phase: 'opaque',
    castShadow: Boolean(tier.shadow),
    ...(tier.shadow ? { shadowVertex: 'vs_shadow', shadowEntry: 'fs_shadow',
      shadowLocations: tier.name === 'horizon' && tier.gpuOwner ? [0, 4, 5] : [0, 2, 4, 5] } : {}),
    get state() {
      return {
        depthTest: material.depthTest !== false,
        depthWrite: material.depthWrite !== false,
        cullMode: CULL[material.side] ?? 'back',
        blend: 'none',
      };
    },
    onCompile(mat, renderer) {
      const shader = runOnBeforeCompile(mat, renderer);
      mat.userData.shader = shader;
      for (const k of PATCH_UNIFORM_KEYS) {
        if (shader.uniforms[k]) uniforms[k] = shader.uniforms[k];
      }
    },
  };
  return material;
}
