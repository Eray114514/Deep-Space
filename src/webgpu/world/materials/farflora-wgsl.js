import { woodlandView, localAir, lightIsolation, woodlandLight } from '../../../vegetation/woodland-view.js';
import { BARK_SKIN, BARK_SKIN_WGSL, skinCube } from './bark-skin-wgsl.js';
import { CANE_WGSL } from './cane-wgsl.js';
import { WOOD_LIGHT_WGSL, WOOD_SUN_WGSL } from '../../../vegetation/understorey-light.js';
import { BOUGH_SNOW_WGSL } from './bough-snow-wgsl.js';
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
//   derivatives, so the meshes carry no tangents. Near the eye the bark has a
//   depth (BARK_RELIEF_WGSL). The foot of a trunk takes the colour of the
//   ground it stands in, and moss.
// - Foliage (u >= 0) is the sprig atlas, alpha-tested. Sunlight wraps round a
//   crown and comes through leaves that have the sun behind them.
// - A tree in a wood stands under a roof, its own crown and its neighbours':
//   understorey-light.js has the light under it, the same for all that grows there.
//
// Notes kept from the translation:
// - Each FarFlora mesh is a THREE.InstancedMesh with per-instance Float32
//   attributes `aRand` (@location(4)) and `aBorn` (@location(5));
//   WgslWorldRenderer appends `instanceMatrix` as 4 vec4f columns at
//   @location(6..9). A tree planted by the GPU field (gpuOwner) is never
//   revealed over time, and its aBorn carries how crowded it grew up instead:
//   -100 - crowd. The free lane of its third axis has the roof over its foot.
// - `shadowVertex: 'vs_shadow'` and `shadowEntry: 'fs_shadow'` match the
//   depthOnly vertex deformation (no leaf flutter, deterministic 0.88 midpoint
//   handoff, far-tier lower-trunk stem padding) and the alpha-test discard.
// - `smoothstep(5.5, 0.8, ...)` (edge0 > edge1) is `glslSmoothstep` here.
// - `@diagnostic(off, derivative_uniformity)` is on `fs` because the ordered
//   dither discard precedes the texture samples.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { SCAR_CAP, SCAR_PATCH_RES, SCAR_PATCH_HALF, vegetationDisturbance } from '../../../vegetation/disturbance.js';
import { IN_CAB_WGSL, SPLINTER_WGSL, STRIKE_LAYOUT, TREE_STRIKE_WGSL } from './tree-strike-wgsl.js';
import './tree-debris-wgsl.js';
import { GROVE_SPREAD } from '../../../vegetation/surface-cells.js';
import { SCRUB_TONE_WGSL } from '../../../vegetation/scrub-country.js';
import { TREE_LOD } from '../../../vegetation/tree-lod.js';
import { FOOT_LANE_WGSL } from '../../../vegetation/tree-lanes.js';
import { IMPOSTOR_GRID, IMPOSTOR_SPAN } from '../../../vegetation/tree-picture.js';
import { STANDS } from '../../../vegetation/tree-impostor.js';
import { CROWN_FAR, CROWN_NEAR, STAND_TONE_WGSL } from '../../../vegetation/stand-tone.js';
import { EARTH, TORN } from '../../../vegetation/procgen/root-plate.js';
import { ROPE } from '../../../vegetation/procgen/trunk-dress.js';
import { BARKS, EARTH_SCAN } from '../../../vegetation/bark-catalog.js';
import { ATLAS_SIZE, ATLAS_TALL, LEAF_SLOTS } from '../../../vegetation/tree-atlas.js';
import { LEAF_STAND_IN_WGSL } from './leaf-stand-in-wgsl.js';
import { LEAF_SLICE, LEAF_TABLE_WGSL, buildLeafWGSL, leafMaterial } from './leaf-wgsl.js';

export const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

// How much of a crown, seen along the light, lets the sun straight through:
// the level of a smooth noise above which a leaf casts no shadow (0.62 is
// a little over a quarter of the crown).
export const SUN_GAP = 0.62;
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

export const FARFLORA_LAYOUT = [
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
  ['uMossShown', 'f32'],
  // where this level begins and ends (metres, for the reference tree) and the lens over the reference height (tree-lod.js)
  ['uTreeLod', 'vec4f'],
  // the pictures of a species' trees (treeImpostors in tree-impostor.js)
  ['uPictureStages', 'vec3f'],
  ['uPictureSize', 'vec2f'],
  ['uPictureStand', `array<vec4f, ${STANDS * 2}>`],
  ['uCrownShade', 'f32'],
  // one over the brightness of this tree's leaves where nothing shades them
  ['uLeafOpen', 'f32'],
  // 1 until the picture of its leaves is on the graphics card (tree-atlas.js)
  ['uLeafWait', 'f32'],
  // how far up its foot the water stands, metres, round a tree of the swamps; 0 for one of dry land
  ['uTreeWater', 'f32'],
  // how high the plates of its buttresses stand, metres as it grew; 0 for a tree without
  ['uTreeFoot', 'f32'],
  // 1 where the wood is canes of bamboo (cane-wgsl.js)
  ['uTreeCane', 'f32'],
  // how much of the stand colours this world takes, and the heights between which its woods turn grey
  ['uStandTone', 'vec3f'],
  // the snow line, one over the breadth of its hem, the latitude of the polar cap, 1 where there is snow (bough-snow-wgsl.js)
  ['uTreeSnow', 'vec4f'], ['uTreeBelts', 'vec4f'],
  ['uTreeOrigin', 'vec4f'],
  // where real leaves stand for the cards (leaf-sprigs.js): x out to how many
  // metres (0: nowhere), y the same in the shadow maps, z and w which vertices
  // of the mesh belong to cards
  ['uLeafReach', 'vec4f'],
  ...STRIKE_LAYOUT,
];

const PATCH_UNIFORM_KEYS = [
  'uCamL', 'uAltK', 'uTreeTime', 'uRevealTime',
  'uTreeWind', 'uTreeWindAxis', 'uTreeWindPhase', 'uTreeSunDir',
  'uTreeSunColor', 'uTreeSkyColor', 'uTreeGroundColor', 'uTreeEnvParams',
  'uBark', 'uBarkMean', 'uTreeSize', 'uTreeFloor', 'uTreeMoss', 'uMossShown', 'uTreeLod',
  'uPictureStages', 'uPictureSize', 'uPictureStand', 'uCrownShade', 'uLeafOpen', 'uLeafWait', 'uTreeWater', 'uTreeFoot', 'uTreeCane', 'uStandTone', 'uTreeSnow', 'uTreeBelts', 'uTreeOrigin',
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
      let tipZ = select(-1.0, 1.0, sz > 0.0) * (1.0 - smoothstep(0.0, 5.0, penZ));
      let out2 = normalize(vec2f(signX, tipZ * 0.45));
      return vec3f(out2.x, out2.y, -penX);
    }
    let outZ = select(-1.0, 1.0, dzAft > dzNose);
    let out2 = normalize(vec2f(signX * 0.25 * (1.0 - smoothstep(0.0, 4.5, penX)), outZ));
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

// Wind. A tree bends as a whole, most toward its top and by a share of its
// own height, so a tall tree leans further but no more steeply than a short
// one, and what the bend takes sideways it gives up in height: the stem keeps
// its length. On that, each limb rides its own slower swing, and (outside the
// shadow pass, where it would make the shade crawl) the leaves flutter.
// `local` is the vertex in the tree's own metres, `leaf` 1 on foliage.
export const LEAN_WGSL = /* wgsl */`
// how far the wind takes the top of a tree of that height, in its own metres; bends: how readily (uTreeSize)
fn windLean(height: f32, bends: f32, treeBase: vec3f, aRand: f32, crush: f32, flutter: f32) -> f32 {
  let basePhase = treeBase.x * 0.37 + treeBase.z * 0.29;
  let p1 = basePhase + U.uTreeWindPhase.x + aRand * 6.283185;
  let p2 = basePhase * 1.67 + U.uTreeWindPhase.y + aRand * 10.4929;
  let sway = (0.62 * sin(U.uTreeTime * 0.85 + p1) + 0.26 * sin(U.uTreeTime * 1.95 + p2) * flutter) * (0.35 + U.uTreeWind.w) + 0.36;
  let strength = U.uTreeWind.z * (1.0 - crush);
  return height * (0.006 * smoothstep(0.0, 0.28, strength) + 0.021 * strength) * bends * sway;
}
`;
const WIND_WGSL = LEAN_WGSL + /* wgsl */`
fn treeWind(local: vec3f, treeBase: vec3f, aRand: f32, crush: f32, leaf: f32, flutter: f32, flow: vec2f) -> vec3f {
  let height = max(U.uTreeSize.x, 1.0);
  let lift = max(local.y, 0.0);
  let t = min(lift / height, 1.25);
  let gust = 0.35 + U.uTreeWind.w;
  let strength = U.uTreeWind.z * (1.0 - crush);
  let breeze = smoothstep(0.0, 0.28, strength);
  let reach = windLean(height, U.uTreeSize.y, treeBase, aRand, crush, flutter) * pow(t, 2.2);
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

// The foot of a tree meets the hill it stands on. What the ground does across
// the flare and the roots the wood does too, less and less up the bole.
// `climb` is how the ground rises along the tree's x and z, `across` the
// place about the stem in metres, `high` metres above the soil at the stem.
const SLOPE_WGSL = /* wgsl */`
fn groundClimb(lane: f32) -> vec2f {
  if (lane < 4096.0) { return vec2f(0.0); }
  let x = floor((lane - 4096.0) / 2048.0);
  return (vec2f(x, lane - 4096.0 - x * 2048.0) / 2046.0 - 0.5) * ${(2 * TREE_LOD.climb).toFixed(1)};
}
fn footLift(climb: vec2f, across: vec2f, high: f32) -> f32 {
  return dot(climb, across) * (1.0 - smoothstep(0.0, 2.4, high));
}
`;

// A tree blown over stands its plate of earth and roots up behind it, a mesh
// of its own (root-plate.js) that wears this material too.
const ROOT_PLATE_WGSL = /* wgsl */`
const ROPE = ${ROPE}.0;
const TORN = ${TORN}.0;      // the first of its texture coordinates, and the first that are earth
const EARTH = ${EARTH}.0;
fn uprooted(s: Struck) -> bool { return s.kind == 2 && s.fell > 0.02; }
// The wood that goes on down under a standing tree ends in the plate instead.
fn rootsHeld(at: vec3f, s: Struck) -> f32 {
  let held = 0.15 - 0.35 * max(0.0, 1.0 - length(at.xz) / (0.5 + 3.9 * U.uTreeSize.z));
  return mix(at.y, max(at.y, held), smoothstep(0.02, 0.1, s.fell));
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

export const TONE_WGSL = /* wgsl */`
${STAND_TONE_WGSL}${BOUGH_SNOW_WGSL}
// the leaves of the tree rooted there (planet frame), beside the colour of its species
fn leafTone(root: vec3f, rand: f32) -> vec3f {
  let high = smoothstep(U.uStandTone.y, U.uStandTone.z, length(root) - U.uTreeOrigin.w);
  // (needles that stay on in the cold go dark)
  return standTone(root, high, U.uStandTone.x) * treeTone(rand, U.uStandTone.x) * mix(vec3f(1.0), vec3f(0.66, 0.64, 0.74), boughSnow(root, rand));
}
// and beside those of its stand
fn ownTone(rand: f32) -> vec3f {
  let rA = rand - 0.5;
  let rB = fract(rand * 13.73) - 0.5;
  return vec3f(1.0 + rA * 0.14 + rB * 0.12, 1.0 + rB * 0.14, 1.0 - rA * 0.12 + rB * 0.10);
}
// Height and exposure in a stand vary together. Across a valley the difference
// shows between the warmer emergent tops and cool crowns tucked underneath: how
// much of DISTRICT the colour of a tree that tall and that far off has.
const DISTRICT = vec3f(1.12, 1.0, 0.76);
fn districtShare(root: vec3f, tall: f32, cover: f32, far: f32) -> f32 {
  let p = root * 0.0071;
  let fold = sin(p + p.yzx*0.64 + sin(p.zxy*1.83));
  let district = dot(fold,vec3f(0.32,0.42,0.26));
  let sunlit = smoothstep(10.0,31.0,tall + district*9.0);
  return smoothstep(400.0,990.0,far)*cover * (0.32*sunlit - 0.22 + district*0.14);
}
`;

// How much of the sun the shadow maps leave to a surface of a tree.
const MAP_SHADE_WGSL = /* wgsl */`
@diagnostic(off, derivative_uniformity)
fn treeShadow(shadowCoord: vec4f, fragCoord: vec2f) -> f32 {
  let map = lights.directionalLightShadows[0];
  return getShadow(map.shadowMapSize, map.shadowIntensity, map.shadowBias, map.shadowRadius, shadowCoord, fragCoord);
}
`;

// How a tree is lit, whether it is drawn as a mesh, as a picture of one or from
// voxels (plant-voxels-wgsl.js, which has a treeShadow of its own).
export const LIGHT_WGSL = /* wgsl */`
${woodlandLight}
${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${TONE_WGSL}
struct TreeSurface {
  albedo: vec3f,
  normal: vec3f,      // in view space
  roughness: f32,
  occlusion: f32,
  leaf: f32,          // 1 on foliage, 0 on wood
  roof: f32,          // how closed the wood is over the tree's foot
  ht: f32,            // height as a share of the tree's
  upK: f32,           // how far the surface faces the sky, less at the foot of the trunk
  transmission: f32,
  open: f32,          // leaves: how far out in the crown, 1 where nothing stands over them (their colour has that shade already);
                      // bark: how much of the sun its ridges let past
  snow: f32,          // how much of the surface snow covers: the albedo has it, and no light comes through
}
// The air of a wood before what stands in it. It is lit through its leaves, dim
// and green. Open sky in it outshone the bark behind: every trunk past thirty
// metres was the same pale blue. The mist belongs to wet weather.
// (ray: from the eye, as the shadow maps take it; toward: how far it goes to the sun)
fn woodAir(light: vec3f, ray: vec3f, range: f32, roof: f32, ht: f32, toward: f32, shade: f32) -> vec3f {
  ${localAir ? `let layer = smoothstep(6.0,77.0,range) * (1.0-smoothstep(130.0,360.0,range))
    * roof * (1.0-smoothstep(0.25,1.05,ht));
  let shaft = shade * toward*toward*toward*toward;
  let veil = U.uTreeSkyColor * U.uTreeEnvParams.y * vec3f(0.36,0.42,0.34)
    + U.uTreeSunColor * U.uTreeEnvParams.x * (0.013 + 0.25*shaft);
  return mix(light,veil,layer*(0.05 + 0.197*U.uFilm.x))
    + woodlandLight(ray,roof*(1.0-smoothstep(0.31,1.0,ht)),toward);` : 'return light;'}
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
  let diffuseColor = vec4f(s.albedo, 1.0);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  var material: LambertMaterial;
  material.diffuseColor = diffuseColor.rgb * (1.0 - water * mix(0.38,0.22,leafK));
  material.specularStrength = roughness;

  // How much of the wood is still over this part of the tree: ht is 0 at the
  // root, 1 at the top (of the canopy round the tree, where that is not its own
  // height: U.uTreeLod.w, for a rainforest's emergents and its palms).
  let ht = min(s.ht / select(1.0, U.uTreeLod.w, U.uTreeLod.w > 0.0), 1.0);
  // (the drift against a stem lies open to the sky, whatever the bark over it does)
  let upK = max(s.upK, 0.85 * s.snow * (1.0 - leafK));
  let up = normalize(object.normalMatrix * (U.uTreeOrigin.xyz + vec3f(0.0, 1e-4, 0.0)));
  let over = roofOver(s.roof, ht);
  var wood = woodLight(over, leafGlowToward(dot(s.normal, up), dot(up, lights.directionalLights[0].direction), dot(s.normal, lights.directionalLights[0].direction)));
  // (laden leaves let less through, and snow shows what does as it shows it on the ground: grey)
  wood.leaves = mix(wood.leaves, vec3f(0.5 * dot(wood.leaves, vec3f(0.3, 0.6, 0.1))), 0.9 * s.snow);

  let geometryNormal = s.normal;
  let geometryClearcoatNormal = vec3f(0.0);
  var directLight: IncidentLight;
  var sunSpecular = vec3f(0.0);
  // (whatever gets through or round the leaves, none comes from behind a mountain)
  let risen = sunAbove(dot(up, lights.directionalLights[0].direction));
  let day = risen * select(1.0, sunOnRoof(shadowCoord), lights.numDirectionalShadows > 0u);
  var sunSide = 0.0;
  var sunShade = 0.0;
  var forwardSun = 0.0;
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    directLight.color *= sunsAbove(pointLight, dot(up, directLight.direction)) * nearLamp(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    directLight.color *= risen;
    var shade = 1.0;
    if (i < lights.numDirectionalShadows) {
      shade = select(1.0, treeShadow(shadowCoord, fragCoord), directLight.visible && object.receiveShadow > 0.5);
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
      if (!isLeaf) { past = max(past, stemsRun(length(geometryPosition))); }
      let shadeFrom = mix(0.4, 0.8, smoothstep(0.2, 0.85, U.uCrownShade));
      let below = 1.0 - smoothstep(shadeFrom, min(shadeFrom + 0.5, 1.0), ht);
      shade *= woodSun(s.roof * below, past);
    }
    let nl = dot(geometryNormal, directLight.direction);
    if (i == 0u) {
      sunSide = nl;
      forwardSun = saturate(dot(-geometryViewDir,directLight.direction));
      sunShade = shade;
    }
    if (isLeaf) {
      // A crown is not a solid: light wraps round it, and a leaf with the sun
      // behind it glows with what comes through, yellower than what it reflects.
      // The depth of a crown is dark for want of sky; the sun that does get
      // in there is as bright as outside.
      let wrapped = saturate((nl + 0.25) / 1.25) * (1.0 + 0.6 * (1.0 - s.open));
      let lit = directLight.color * shade;
      reflectedLight.directDiffuse += lit * wrapped * BRDF_Lambert(material.diffuseColor);
      let against = pow(saturate(dot(-geometryViewDir, directLight.direction)), 3.0);
      // A sprig at arm's length glows whole. A crown across a valley is many
      // leaves deep: what comes through the first is lost in the next, and
      // only its rim lights up.
      let through = (0.18 * saturate(0.5 - nl) + mix(2.6, 0.85, deep) * against) * mix(0.55, 1.0, upK)
        * mix(s.open * s.open, 1.0, deep) * (1.0 - s.snow);
      reflectedLight.directDiffuse += directLight.color * mix(shade, day, mix(0.13, 0.05, deep)) * through * s.transmission
        * BRDF_Lambert(material.diffuseColor * vec3f(1.34, 1.26, 0.42));
      if (roughness < 0.95) {
        let halfDir = normalize(directLight.direction + geometryViewDir);
        sunSpecular += lit * saturate(nl) * pow(saturate(dot(geometryNormal, halfDir)), 21.0)
          * (0.95 - roughness) * (0.13 + water * 0.18);
      }
    } else {
      // sunlight does not reach the bottom of a crack as it reaches the ridge beside it
      directLight.color *= shade * s.open * mix(1.0, occlusion, 0.55);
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
  // ground lie that way too. A trunk in shade still has a light side, and the
  // more so under a roof, where what comes in low comes from the lit side of the
  // stand: evenly lit all round, a smooth bole was a slab.
  irradiance *= wood.sky * (1.0 + mix(mix(0.3, 0.58, over), 0.16, leafK) * sunSide);
  if (over > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * day * wood.leaves;
  }
  // (round what lies under snow the ground is white as well, not turf)
  irradiance = mix(irradiance, vec3f(0.93, 1.0, 1.10) * dot(irradiance, vec3f(0.2126, 0.7152, 0.0722)), 0.85 * s.snow);
  irradiance *= occlusion;
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  {
    // the inside and underside of a crown are in its own shade
    let crownAo = mix(mix(0.70, 0.44, deep), mix(1.12, 0.98, deep), upK) * mix(1.0 - 0.28 * leafK, 1.0, s.open);
    reflectedLight.indirectDiffuse *= crownAo;
    // light from the ground below, as much of it as the wood lets down there, and the sky above
    let envFillCol = mix(mix(U.uTreeGroundColor, 0.7 * U.uTreeSkyColor, s.snow) * (1.0 - 0.7 * s.roof), U.uTreeSkyColor * mix(wood.sky, vec3f(dot(wood.sky, vec3f(0.3, 0.6, 0.1))), s.snow), mix(0.35, 0.88, upK));
    let bounceGain = mix(0.32, 0.44, leafK) * U.uTreeEnvParams.y * crownAo * occlusion;
    reflectedLight.indirectDiffuse += diffuseColor.rgb * envFillCol * bounceGain;
    // the underside of a crown is lit through the leaves over it
    let underCanopy = (1.0 - upK) * leafK;
    let canopyTrans = diffuseColor.rgb * vec3f(1.18, 1.34, 0.68)
      * (U.uTreeSkyColor * (0.30 * U.uTreeEnvParams.y) + U.uTreeSunColor * (0.22 * U.uTreeEnvParams.x * day));
    reflectedLight.indirectDiffuse += canopyTrans * (mix(0.24, 0.0, deep) + 0.7 * underCanopy) * leafK * (1.0 - 0.6 * over) * (1.0 - s.snow);
  }
  ${lightIsolation}
  let light = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse${woodlandView === 'ambient' ? '' : ' + sunSpecular'};
  return woodAir(light, shadowCoord.xyz, length(geometryPosition), s.roof, ht, forwardSun, sunShade);
}
`;

const DITHER_WGSL = /* wgsl */`
fn treeDither(p: vec2f) -> f32 {
  // Evaluate the same stationary grain in both passes. Avoid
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
export const PICTURE_WGSL = /* wgsl */`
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

// Which tree of its species a tree is, in uPictureStand. Whoever placed it
// left its stage and its own lot in the free lane of its place
// (vegetation-cull-wgsl.js), and the meshes are dealt out by the same two.
fn pictureStand(kin: f32) -> u32 {
  let stage = u32(kin);
  let n = vec3u(U.uPictureStages);
  let first = select(select(0u, n.x, stage == 1u), n.x + n.y, stage > 1u);
  let count = select(select(n.x, n.y, stage == 1u), n.z, stage > 1u);
  return 2u * (first + min(u32(fract(kin) * f32(count)), count - 1u));
}

struct Card {
  local: vec3f,     // this corner from the middle of the pictured sphere, in the metres the tree was grown in
  place: vec3f,     // the corner in the frame of the mesh
  views: vec4f,     // the two views on the diagonal of the square the direction falls in
  third: vec2f,     // and the one beside it
  weights: vec3f,
  axisX: vec4f,     // the tree's own x axis, w its width with the crown's spread
  axisY: vec4f,     // its up, w its height
  sheet: vec3f,     // the corner of its views in the texture, and the share of a view a metre takes
  ball: vec2f,      // the middle and the radius of the pictured sphere, in metres of the world
  tall: f32,        // how tall it stands, in metres
  cover: f32,       // how crowded it grew up (a shrub, OF_SCRUB: how dry its country is; 1: a reed)
  crown: vec2f,     // how high the middle of its leaves is and how far they reach from the stem, in metres
}
fn treeCard(corner: vec2f, instanceMatrix: mat4x4f, aRand: f32, aBorn: f32) -> Card {
  var card: Card;
  let packed = -aBorn - 100.0;
  let gone = floor(packed * 0.5 + 0.001);
  card.cover = clamp(packed - 2.0 * gone, 0.0, 1.0);
  // Among the last of them, over ground that wears them already, a tree draws
  // in to its foot and is gone: no size of dither is small enough for a crown
  // of eight pixels.
  let presence = 1.0 - gone / 31.0;
  // (a tree that was struck has its row of the table above that)
  let lane = instanceMatrix[3].w;
  let struckAt = floor(-lane * 0.25);
  let stand = pictureStand(select(lane, -lane - 4.0 * struckAt, lane < 0.0));
  let struck = struckTree(select(0.0, -struckAt, lane < 0.0));
  let sheet = U.uPictureStand[stand];
  let ball = U.uPictureStand[stand + 1u];
  let scaleX = length(instanceMatrix[0].xyz) * presence;
  let scaleY = length(instanceMatrix[1].xyz) * presence;
  let width = scaleX * sheet.z;
  let height = scaleY * sheet.w;
  card.sheet = vec3f(sheet.xy, ${IMPOSTOR_SPAN.toFixed(5)} / ball.y);
  card.ball = vec2f(ball.x * height, ball.y * width);
  card.tall = scaleY * U.uTreeSize.x;
  var ax = normalize(instanceMatrix[0].xyz);
  let ayOrig = normalize(instanceMatrix[1].xyz);
  var ay = ayOrig;
  var az = normalize(instanceMatrix[2].xyz);
  // the crown's spread in a closed wood, taken as the whole tree's: nobody sees the trunk from here
  let spread = width * (1.0 + ${(GROVE_SPREAD * 0.94).toFixed(3)} * select(card.cover, 0.0, OF_SCRUB));
  let treeBase = instanceMatrix[3].xyz;
  var basePos = treeBase;
  var fallenK = 0.0;
  if (struck.row >= 0) {
    fallenK = struck.settle;
    basePos += struck.shift;
    ax = turnBy(struck.turn, ax);
    ay = turnBy(struck.turn, ay);
    az = turnBy(struck.turn, az);
  }
  card.crown = vec2f((ball.x + ball.w) * height, ball.y * ball.z * spread);
  card.axisX = vec4f(ax, spread);
  card.axisY = vec4f(ay, height);
  let middle = basePos + ay * card.ball.x + ayOrig * (0.18 * card.ball.y * fallenK);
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
  let reach = min(1.0, ball.z * 1.12 + 0.04);
  let rise = min(1.0, sqrt(max(0.0, 1.0 - dir.y * dir.y)) + reach * dir.y);
  card.local = (right * (corner.x * reach) + up * (corner.y * rise)) * (ball.y * g);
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
  card.local += dir * (dir.y * ball.w);
  return card;
}

// where in the texture a point of the card falls in one view: xy the place, z below 0 outside the view
fn pictureAt(sheet: vec3f, view: vec2f, q: vec3f) -> vec3f {
  let dir = hemiDirection(view / (VIEWS - 1.0));
  let right = viewRight(dir);
  let up = cross(dir, right);
  let at = vec2f(dot(q, right), dot(q, up)) * sheet.z + 0.5;
  let uv = sheet.xy + (view + clamp(at, vec2f(0.008), vec2f(0.992))) * (U.uPictureSize / VIEWS);
  return vec3f(uv, min(min(at.x, at.y), 1.0 - max(at.x, at.y)));
}
// how fast that place moves across the screen, for choosing a mip level
fn pictureStep(sheet: vec3f, view: vec2f, qd: vec3f) -> vec2f {
  let dir = hemiDirection(view / (VIEWS - 1.0));
  let right = viewRight(dir);
  return vec2f(dot(qd, right), dot(qd, cross(dir, right))) * sheet.z * (U.uPictureSize / VIEWS);
}
fn pictureNormal(e: vec2f) -> vec3f {
  let p = e * 2.0 - 1.0;
  let z = 1.0 - abs(p.x) - abs(p.y);
  let t = max(-z, 0.0);
  return vec3f(p.x + select(t, -t, p.x >= 0.0), p.y + select(t, -t, p.y >= 0.0), z);
}
`;

// ---- How often the bark goes round ----
//
// A bole has as many turns of bark as fit round it above its foot. On plates and
// swollen feet that draws the bark out several times over, and there it goes
// round two, four or eight times as often (whole turns meet at the seam).
const BARK_TURNS_WGSL = /* wgsl */`
struct BarkTurns { often: f32, other: f32, share: f32 }   // the nearest such number, the next one to it, and how much of that
@diagnostic(off, derivative_uniformity)
fn barkTurns(place: vec3f, normal: vec3f, uvX: vec2f, uvY: vec2f) -> BarkTurns {
  let posX = dpdx(place);
  let posY = -dpdy(place);
  let crossY = cross(posY, normal);
  let across = length(crossY * uvX.x + cross(normal, posX) * uvY.x) / max(abs(dot(posX, crossY)), 1e-14);
  let drawn = clamp(-log2(max(across * U.uBark.z, 1e-4)), 0.0, 3.0);
  let near = floor(drawn + 0.5);
  let off = drawn - near;
  return BarkTurns(exp2(near), select(0.5, 2.0, off > 0.0), smoothstep(0.3, 0.7, abs(off)));
}
`;

// ---- The bark of a buttress ----
//
// A plate of wood as wide as a door has no way round it that a scan could follow: drawn
// round with the bole, one crack of it is a hand wide, and it changes its size from one
// triangle to the next. Beside such a tree its bark lies in planes of the space the tree
// grew in, square to where the wood faces, and runs up it. Where two planes meet, the bark
// that stands out further there shows, as it does between two that grew into each other.
const BARK_PLATE_WGSL = /* wgsl */`
struct BarkSpot { uv: vec2f, x: vec2f, y: vec2f, plane: i32 }     // plane 0: as the mesh has it
struct BarkLie { first: i32, second: i32, both: f32 }
// grain: which way the wood faces in that space, w how far up the plates; px and py how p runs over the screen
fn barkLie(p: vec3f, grain: vec4f, px: vec3f, py: vec3f, seed: f32) -> BarkLie {
  if (U.uTreeFoot <= 0.0 || grain.w > 1.3) { return BarkLie(0, 0, 0.0); }
  let rag = skinNoise(p * vec3f(5.5, 5.5, 5.5) + seed * 53.0);
  let foot = 1.0 - smoothstep(0.78, 1.12, grain.w + 0.24 * (rag.w - 0.5));
  // (along the edge of a plate the corners' normals look past it: no bark lies in a plane that its faces stand across)
  let across = cross(px, py); let face = abs(across) / max(length(across), 1e-12);
  let n = abs(normalize(grain.xyz)) * (0.15 + 0.85 * smoothstep(vec3f(0.2), vec3f(0.42), face)); let way = abs(p.xz) / max(length(p.xz), 1e-3);
  // (on its back the bark runs out along the root)
  let much = array<f32, 5>(1.0 - foot, foot * (n.x + 0.16 * rag.x), foot * (n.z + 0.16 * rag.z), foot * (n.y * way.x - 0.04), foot * (n.y * way.y - 0.04));
  var lie = BarkLie(0, 0, 0.0); var most = -1.0; var next = -1.0;
  for (var i = 0; i < 5; i++) {
    if (much[i] > most) { next = most; lie.second = lie.first; most = much[i]; lie.first = i; }
    else if (much[i] > next) { next = much[i]; lie.second = i; }
  }
  lie.both = 1.0 - smoothstep(0.0, 0.24, most - next);
  return lie;
}
fn barkFlat(plane: i32, p: vec3f) -> vec2f {
  var at = p.zy;
  switch plane { case 2: { at = p.xy; } case 3: { at = p.zx; } case 4: { at = p.xz; } default: {} }
  return at / U.uBark.zw;
}
fn barkSpot(plane: i32, p: vec3f, grain: vec3f, px: vec3f, py: vec3f) -> BarkSpot {
  // (the two sides of a plate are not one bark seen twice)
  let side = select(vec2f(0.0), vec2f(0.29, 0.61), select(select(grain.y, grain.z, plane == 2), grain.x, plane == 1) < 0.0) + 0.37 * f32(plane);
  return BarkSpot(barkFlat(plane, p) + side, barkFlat(plane, px), barkFlat(plane, py), plane);
}
`;

// ---- Bark with a depth, on the trees within a few strides ----
//
// The mesh is the outside of the bark. A line of sight goes on into it until it
// meets the height of the scan, over a stem that curves away beneath it. One
// that comes out again has passed between two ridges: the outline of the stem
// is cut there, in the depth pass and in the colour pass alike.
const BARK_RELIEF_WGSL = /* wgsl */`
// where the top of each bark lies in its height map, one over how far down it goes from there,
// and one over how open to the sky it is
const BARK_SPAN = array<vec3f, ${BARKS.length + 1}>(${[...BARKS.map(({ span: [low, high], open }) => [high, 1 / (high - low), 1 / open]), [1, 1, 1]].map((v) => `vec3f(${v.map((n) => n.toFixed(4)).join(', ')})`).join(', ')});
struct BarkView {
  along: vec3f,     // which way u and v run over the stem
  up: vec3f,
  fall: f32,        // how fast it turns away under a line of sight, one over metres: below 0 in a hollow
  deep: f32,        // of the cracks, in metres
  level: f32,       // of the scan, for a walk through it
  px: f32,          // metres of bark a pixel covers
  whole: bool,      // whether no outline can lie here for its cracks to cut
}
struct BarkHit { uv: vec2f, depth: f32, hit: bool }
fn barkClose(dist: f32) -> f32 { return (1.0 - smoothstep(9.0, 16.0, dist)) * step(1e-4, U.uBark.y); }
@diagnostic(off, derivative_uniformity)
fn barkView(place: vec3f, normal: vec3f, uvX: vec2f, uvY: vec2f, close: f32, toEye: vec3f) -> BarkView {
  let posX = dpdx(place);
  let posY = -dpdy(place);
  let turnX = dpdx(normal);
  let turnY = -dpdy(normal);
  let bend = max(length(turnX) / max(length(posX), 1e-6), length(turnY) / max(length(posY), 1e-6));
  let crossY = cross(posY, normal);
  let crossX = cross(normal, posX);
  let size = vec2f(textureDimensions(barkColor));
  var view: BarkView;
  view.along = normalize(crossY * uvX.x + crossX * uvY.x + vec3f(1e-9, 0.0, 0.0));
  view.up = normalize(crossY * uvX.y + crossX * uvY.y + vec3f(0.0, 1e-9, 0.0));
  // (how many pixels a metre toward the eye is, over the bark, and how the normal turns along it)
  let square = dot(posX, crossY);
  view.fall = 0.0;
  if (abs(square) > 1e-14) { view.fall = clamp(dot(toEye, turnX * dot(toEye, crossY) + turnY * dot(toEye, crossX)) / square, -6.0, 14.0); }
  view.deep = min(U.uBark.y / BARK_SPAN[i32(U.uBark.x + 0.5)].y, min(0.05, 0.09 / max(bend, 0.05))) * close;
  let texels = max(1e-9, min(dot(uvX * size, uvX * size), dot(uvY * size, uvY * size)));
  view.level = max(0.0, 0.5 * log2(texels));
  view.px = sqrt(texels) * U.uBark.z / size.x;
  let face = cross(posX, posY);
  // (where the mesh itself lies open to the eye; where it hardly turns away, with more of the stem
  // behind it; and on a stem or a flute no thicker than an arm, which they would cut in two)
  view.whole = abs(dot(face, toEye)) > 0.38 * length(face) || view.fall < 0.6 || view.fall > 6.2;
  return view;
}
fn barkDepth(uv: vec2f, level: f32) -> f32 {
  let layer = i32(U.uBark.x + 0.5); let span = BARK_SPAN[layer];
  return saturate((span.x - textureSampleLevel(barkColor, barkSampler, uv, layer, level).a) * span.y);
}
fn barkHit(view: BarkView, toEye: vec3f, normal: vec3f, barkUv: vec2f) -> BarkHit {
  let into = dot(toEye, normal);
  if (into <= 0.0) { return BarkHit(barkUv, 0.0, false); }
  let deep = view.deep * mix(mix(0.38, 0.12, smoothstep(3.0, 7.0, view.fall)), 1.0, smoothstep(0.04, 0.4, into));
  let run = vec2f(dot(toEye, view.along), dot(toEye, view.up)) / U.uBark.zw;
  let fall = view.fall;
  let spare = into * into - 2.0 * fall * deep;
  let bottom = 2.0 * deep / (into + sqrt(max(spare, 0.0)));
  let reach = min(0.4, select(2.0 * into / max(fall, 1e-4), bottom, spare > 0.0));
  // (near enough together to meet every ridge a finger wide: along the skin that takes many)
  let steps = clamp(ceil(reach * sqrt(max(0.0, 1.0 - into * into)) / max(0.0065, 1.5 * view.px)), 6.0, 30.0);
  var last = vec2f(0.0);       // how far along the sight, and how far the bark still lay under it
  last.y = barkDepth(barkUv, view.level) * deep;
  for (var i = 1.0; i <= steps; i += 1.0) {
    let far = reach * i / steps;
    let depth = into * far - 0.5 * fall * far * far;
    let left = barkDepth(barkUv - run * far, view.level) * deep - depth;
    if (left <= 0.0) {
      // (twice more between the two, for the edge of a scale)
      var under = vec2f(far, left);
      for (var k = 0; k < 2; k++) {
        let there = mix(last.x, under.x, last.y / max(last.y - under.y, 1e-6));
        let still = barkDepth(barkUv - run * there, view.level) * deep - (into * there - 0.5 * fall * there * there);
        if (still > 0.0) { last = vec2f(there, still); } else { under = vec2f(there, still); }
      }
      let there = mix(last.x, under.x, last.y / max(last.y - under.y, 1e-6));
      return BarkHit(barkUv - run * there, into * there - 0.5 * fall * there * there, true);
    }
    last = vec2f(far, left);
  }
  // (out on the other side: the place it came nearest to the stem)
  if (spare <= 0.0) { return BarkHit(barkUv - 0.5 * run * reach, 0.0, false); }
  return BarkHit(barkUv - run * reach, deep, true);
}
// How much of the sky a place in the bark sees, by how far it lies under what is within an inch of it.
// (what it takes from the bark as a whole is given back: a bole gets no darker as one walks up to it)
fn barkSky(view: BarkView, at: BarkHit, close: f32) -> f32 {
  let here = barkDepth(at.uv, view.level); let inch = log2(0.022 * f32(textureDimensions(barkColor).x) / U.uBark.z);
  let round = barkDepth(at.uv, max(view.level, inch)); let wide = barkDepth(at.uv, max(view.level, inch + 1.6));
  // (from further off than its cracks can be told apart it is all one)
  let told = saturate(0.5 * (inch + 1.0 - view.level));
  let under = 0.62 * max(0.0, here - round) + 0.38 * max(0.0, here - wide) + 0.10 * here;
  return mix(1.0, BARK_SPAN[i32(U.uBark.x + 0.5)].z / (1.0 + 5.5 * under), told * close * smoothstep(0.002, 0.012, view.deep));
}
// how much of the sun gets past the ridges to a place that deep in the bark
fn barkSun(view: BarkView, sun: vec3f, normal: vec3f, at: BarkHit) -> f32 {
  let rise = dot(sun, normal);
  if (rise <= 0.0 || view.deep <= 0.0) { return 1.0; }
  let run = vec2f(dot(sun, view.along), dot(sun, view.up)) / U.uBark.zw;
  let reach = at.depth / max(rise, 0.2);
  var over = 0.0;
  for (var i = 1; i <= 5; i++) {
    let far = reach * f32(i) * 0.18;
    over = max(over, at.depth - rise * far - barkDepth(at.uv + run * far, view.level) * view.deep);
  }
  return 1.0 - smoothstep(0.04, 0.34, over / view.deep);
}
`;

const pictureCodeCache = new Map();

function buildTreePictureWGSL(tier) {
  const key = (tier.shadow ? 'shadow' : 'plain') + (tier.scrub ? '|scrub' : '');
  const cached = pictureCodeCache.get(key);
  if (cached) return cached;
  const sample = (name, texture, sampler, view) => /* wgsl */`
  let ${name}At = pictureAt(in.vSheet.xyz, ${view}, in.vLocal);
  var ${name} = textureSampleGrad(${texture}, ${sampler}, ${name}At.xy, pictureStep(in.vSheet.xyz, ${view}, qx), pictureStep(in.vSheet.xyz, ${view}, qy));`;
  const shadowCode = tier.shadow ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vLocal: vec3f,
  @location(1) vViews: vec4f,
  @location(2) vThird: vec2f,
  @location(3) vWeights: vec3f,
  @location(4) @interpolate(flat) vSheet: vec4f,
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
  out.vSheet = vec4f(card.sheet, card.tall);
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
@group(2) @binding(5) var uStrikes: texture_2d<f32>;

fn glslMod2(x: vec2f, y: f32) -> vec2f {
  return x - y * floor(x / y);
}

${TREE_STRIKE_WGSL}
${MAP_SHADE_WGSL}${LIGHT_WGSL}
${DITHER_WGSL}
${SCRUB_TONE_WGSL}const OF_SCRUB = ${Boolean(tier.scrub)};
${FOOT_LANE_WGSL}${PICTURE_WGSL}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vLocal: vec3f,
  // w: from how far up the trunk stands in the shade of its own crown, of the whole height
  @location(2) vFogDepth: vec4f,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vViews: vec4f,
  // the third view, then the tree's own random number and the roof over its foot
  @location(5) vThird: vec4f,
  // the weights of the three views, then how much of the tree is to be drawn
  @location(6) vWeights: vec4f,
  @location(7) vAxisX: vec4f,
  @location(8) vAxisY: vec4f,
  @location(9) @interpolate(flat) vLeafTone: vec4f,      // (w: the snow on it)
  // where its pictures are (Card.sheet), and how tall it stands
  @location(10) @interpolate(flat) vSheet: vec4f,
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
  let sunRise = clamp(dot(lights.directionalLights[0].direction
    * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz), normalize(root + vec3f(0.0, 1e-4, 0.0))), 0.0, 0.98);
  let ownShade = 2.0 * card.crown.x - card.tall - card.crown.y * sunRise / sqrt(1.0 - sunRise * sunRise);
  out.vFogDepth = vec4f(-mvPosition.z, length(root) - U.uTreeOrigin.w
    + card.ball.x, districtShare(root, card.tall, select(card.cover, 0.0, OF_SCRUB), length(mvPosition.xyz)), ownShade / card.tall);
  out.vLeafTone = vec4f(leafTone(root, aRand), select(boughSnow(root, aRand), 0.0, OF_SCRUB));
  if (OF_SCRUB) { out.vLeafTone = vec4f(scrubTone(out.vLeafTone.xyz, select(select(card.cover, -1.0, card.cover < 0.002), -2.0, card.cover > 0.998), aRand), 0.0); }
  out.vLocal = card.local;
  out.vSheet = vec4f(card.sheet, card.tall);
  out.vViews = card.views;
  out.vThird = vec4f(card.third, aRand, footRoof(im2.w));
  out.vAxisX = card.axisX;
  out.vAxisY = card.axisY;
  // it comes in from the meshes as they go out, by how tall the tree stands on the screen
  let d = distance(instanceMatrix[3].xyz, U.uCamL);
  let jitter = 1.0 + (aRand - 0.5) * 0.30;
  let lodD = d / clamp(U.uTreeLod.z * card.tall, ${TREE_LOD.min}, ${TREE_LOD.max});
  out.vWeights = vec4f(card.weights,
    smoothstep(U.uTreeLod.x * jitter * ${TREE_LOD.band}, U.uTreeLod.x * jitter, lodD));
  // A card has no depth for its own shadow to fall across: it asks the
  // shadow map from the sunward face of its crown, where only another tree
  // can shade it.
  let worldPosition = object.modelMatrix * vec4f(card.place, 1.0);
  if (lights.numDirectionalShadows > 0u) {
    let sunWorld = lights.directionalLights[0].direction
      * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0]
      * (worldPosition + vec4f(sunWorld * (card.ball.y * 0.75), 0.0));
  }
  return out;
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let qx = dpdx(in.vLocal);
  let qy = dpdy(in.vLocal);
  let viewA = round(in.vViews.xy);
  let viewB = round(in.vThird.xy);
  let viewC = round(in.vViews.zw);${sample('a', 'pictureColor', 'pictureSampler', 'viewA')}${sample('b', 'pictureColor', 'pictureSampler', 'viewB')}${sample('c', 'pictureColor', 'pictureSampler', 'viewC')}
  let w = vec3f(a.a * step(0.0, aAt.z), b.a * step(0.0, bAt.z), c.a * step(0.0, cAt.z)) * in.vWeights.xyz;
  let cover = w.x + w.y + w.z;
  // Coming in, it grows out from the thick of the crown, behind the leaves of
  // the mesh that is on its way out.
  if (cover < mix(1.01, 0.5, smoothstep(0.0, 0.35, in.vWeights.w))) { discard; }
  let share = w / cover;
  let detailA = textureSampleGrad(pictureDetail, pictureDetailSampler, aAt.xy, pictureStep(in.vSheet.xyz, viewA, qx), pictureStep(in.vSheet.xyz, viewA, qy));
  let detailB = textureSampleGrad(pictureDetail, pictureDetailSampler, bAt.xy, pictureStep(in.vSheet.xyz, viewB, qx), pictureStep(in.vSheet.xyz, viewB, qy));
  let detailC = textureSampleGrad(pictureDetail, pictureDetailSampler, cAt.xy, pictureStep(in.vSheet.xyz, viewC, qx), pictureStep(in.vSheet.xyz, viewC, qy));
  let detail = detailA * share.x + detailB * share.y + detailC * share.z;
  // The pictures hold wood as the mesh's vertex colours do, a near neutral
  // reflectance: the hue of the bark, and what its cracks take from the
  // light, come from the scan (fs of the meshes has the same in full).
  let bark = U.uBarkMean / max(dot(U.uBarkMean, vec3f(0.2126, 0.7152, 0.0722)), 1e-3) * 0.8;
  let painted = a.rgb * share.x + b.rgb * share.y + c.rgb * share.z;
  var albedo = painted * U.diffuse
    * mix(bark, in.vLeafTone.xyz, detail.a)
    * (vec3f(1.0) + in.vFogDepth.z*DISTRICT) * ownTone(in.vThird.z);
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
    * (0.72 + 0.28 * smoothstep(0.0, 2.2, ht * in.vSheet.w));
  let geometryPosition = -in.vViewPosition;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  // (under the leaves, where most of the sky is hidden too)
  let shaded = (1.0 - detail.a) * smoothstep(in.vFogDepth.w, in.vFogDepth.w + 0.12, ht);
  let depth = saturate(dot(painted, vec3f(0.2126, 0.7152, 0.0722)) * U.uLeafOpen);
  let snow = snowLies(in.vLeafTone.w, upK, depth, depth, detail.a, boughsSeen(geometryViewDir, normalize(object.normalMatrix * worldUp)));
  albedo = mix(albedo, SNOW_ALBEDO * mix(1.0, 0.55 + 0.45 * depth, detail.a), snow);
  let outgoingLight = lightTree(TreeSurface(albedo, normal, 0.96, 1.0 - 0.38 * shaded, detail.a, in.vThird.w, ht, upK, 1.0, 1.0 - 0.74 * shaded, snow),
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

// Whether the leaves this card is the picture of stand here themselves.
const treeCardWGSL = (corners) => /* wgsl */`
fn cardIsLeaves(vertex: u32, reach: f32, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> bool {
  if (U.uLeafReach.x <= 0.0 || f32(vertex) < U.uLeafReach.z || f32(vertex) >= U.uLeafReach.w ||
    distance(im3.xyz, U.uCamL) > reach + 1.4 * U.uTreeSize.x * length(im1.xyz)) { return false; }
  let s = leafSprig((i32(vertex) - i32(U.uLeafReach.z)) / ${corners});
  let at = crownSpread(s.base + s.axis * (0.5 * s.len), clamp(-im1.w - 100.0, 0.0, 1.0));
  return leafIsReal(distance(im3.xyz + im0.xyz * at.x + im1.xyz * at.y + im2.xyz * at.z, U.uCamL), s.lot, reach);
}
// The boughs in the shade stay pictures long after the sprigs round them have
// come apart into leaves, and a picture wears the shade of a whole crown: among
// leaves lit one by one it was a scrap of black paper. There it is lit as they are.
fn boughAmongLeaves(vertex: u32, reach: f32, open: f32, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> f32 {
  if (reach <= 0.0 || f32(vertex) < U.uLeafReach.z || f32(vertex) >= U.uLeafReach.w) { return 1.0; }
  let s = leafSprig((i32(vertex) - i32(U.uLeafReach.z)) / ${corners});
  if (s.lot >= 0.0) { return 1.0; }
  let away = distance(im3.xyz + im0.xyz * s.base.x + im1.xyz * s.base.y + im2.xyz * s.base.z, U.uCamL);
  return mix(clamp(0.72 / max(open, 0.05), 1.0, 2.4), 1.0, smoothstep(0.7 * reach, reach, away));
}
`;

// The sprigs of a tree as real leaves (leaf-wgsl.js). They bend, swing and
// fall with the tree's cards, and change to its next level when those do.
const treeLeafWGSL = (vertexCode) => buildLeafWGSL({
  clock: { time: 'U.uTreeTime', wind: 'U.uTreeWind.z' },
  head: THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('FarFloraUniforms', FARFLORA_LAYOUT)}
@group(2) @binding(0) var<uniform> U: FarFloraUniforms;
@group(2) @binding(7) var uStrikes: texture_2d<f32>;
${TREE_STRIKE_WGSL}${IN_CAB_WGSL}${WIND_WGSL}${SPREAD_WGSL}${SLOPE_WGSL}${ROOT_PLATE_WGSL}${MAP_SHADE_WGSL}${LIGHT_WGSL}
${vertexCode}`,
  host: /* wgsl */`
struct LeafAt { at: vec3f, cut: f32 }
fn leafAt(at: vec3f, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> LeafAt {
  let scale = max(vec3f(length(im0.xyz), length(im1.xyz), length(im2.xyz)), vec3f(1e-4));
  let ax = im0.xyz / scale.x;
  let ay = im1.xyz / scale.y;
  let az = im2.xyz / scale.z;
  let rand = fract(im0.w) / 0.999;
  let struck = struckTree(im3.w);
  var p = crownSpread(at, clamp(-im1.w - 100.0, 0.0, 1.0));
  p = treeWind(p, im3.xyz, rand, struck.fell * 0.88, 1.0, 0.0, vec2f(dot(ax, U.uTreeWindAxis), dot(az, U.uTreeWindAxis)));
  p.y += (footLift(groundClimb(struck.climb) * (1.0 - struck.fell), p.xz * scale.xz, p.y * scale.y - 0.25) - 0.22 * boughSnow(U.uTreeOrigin.xyz + im3.xyz, rand) * (1.0 - struck.fell)) / scale.y;
  let def = placeVertex(struck, im3.xyz, ax, ay, az, scale, p, vec3f(0.0, 1.0, 0.0), at, 1.0, 0.0, rand);
  return LeafAt(im3.xyz + def.at, def.cut);
}
// Whether a sprig is left out, for the ship or the car is where it grows. That is asked of its two
// ends and holds for all of it: a leaf of which one corner only is left out is drawn right across the view.
fn nearRooms(im3: vec4f) -> bool { return im3.w < 0.0 || (U.uHullAt.w > 0.5 && distance(im3.xyz, U.uHullAt.xyz) < 50.0); }
fn sprigGone(s: LeafSprig, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> bool {
  let foot = leafAt(s.base, im0, im1, im2, im3); let tip = leafAt(s.base + s.axis * s.len, im0, im1, im2, im3);
  return min(foot.cut, tip.cut) < 0.0 || withinRooms(foot.at) || withinRooms(tip.at);
}
fn leafPlace(at: vec3f, s: LeafSprig, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> vec4f {
  if (nearRooms(im3) && sprigGone(s, im0, im1, im2, im3)) { return vec4f(0.0); }
  return object.modelViewMatrix * vec4f(leafAt(at, im0, im1, im2, im3).at, 1.0);
}
fn leafStand(at: vec3f, n: vec3f, t: vec3f, s: LeafSprig, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> LeafStand {
  let v = treeVertex(at, n, vec2f(0.5), s.tone, fract(im0.w) / 0.999, im1.w, im0, im1, im2, im3);
  var out: LeafStand;
  var place = -v.vViewPosition;
  var here = v.vTreeFade.x > 0.5 && v.vTreeFade.y > 0.5;
  if (nearRooms(im3)) {
    // What lies crushed, or is pushed along a hull, moves each point by its own
    // way: a leaf is carried by its twig, and is no longer than it grew.
    let foot = -treeVertex(s.base, n, vec2f(0.5), s.tone, fract(im0.w) / 0.999, im1.w, im0, im1, im2, im3).vViewPosition;
    let long = length((at - s.base) * vec3f(length(im0.xyz), length(im1.xyz), length(im2.xyz)));
    place = foot + (place - foot) * min(1.0, long / max(length(place - foot), 1e-4));
    here = here && !sprigGone(s, im0, im1, im2, im3);
  }
  out.place = vec4f(place, select(0.0, 1.0, here));
  out.normal = v.vNormal;
  out.along = normalize(object.normalMatrix * (im0.xyz * t.x + im1.xyz * t.y + im2.xyz * t.z));
  let rA = v.vTreeSeed.x - 0.5;
  let rB = fract(v.vTreeSeed.x * 13.73) - 0.5;
  out.tone = v.vColor * vec3f(1.0 + rA * 0.14 + rB * 0.12, 1.0 + rB * 0.14, 1.0 - rA * 0.12 + rB * 0.10);
  out.wood = v.vTreeStand.yz;
  out.snow = v.vTreeSeed.y;
  out.up = normalize(object.normalMatrix * im1.xyz);
  out.out = normalize(object.normalMatrix * (im0.xyz * s.out.x + im1.xyz * s.out.y + im2.xyz * s.out.z));
  if (lights.numDirectionalShadows > 0u) {
    // whichever face the sun is on, the leaf is not in its own shadow
    let turned = select(-2.0, 0.0, dot(v.vNormal, lights.directionalLights[0].direction) > 0.0);
    let off = transformNormalByInverseViewMatrix(v.vNormal, frame.viewMatrix) * (turned * lights.directionalLightShadows[0].shadowNormalBias);
    out.sunAt = v.vDirectionalShadowCoord0 + lights.directionalShadowMatrix[0] * vec4f(off, 0.0);
  }
  return out;
}
fn leafLight(in: LeafVOut, n: vec3f, pixel: vec2f) -> BladeLight {
  let sun = lights.directionalLights[0];
  let roof = in.uv.z;
  let ht = min(in.uv.w / select(1.0, U.uTreeLod.w, U.uTreeLod.w > 0.0), 1.0);
  let over = roofOver(roof, ht);
  let wood = woodLight(over, leafGlowToward(dot(n, skyUp), dot(skyUp, sun.direction), dot(n, sun.direction)));
  let risen = sunAbove(dot(skyUp, sun.direction));
  let through = sun.color * risen * select(1.0, sunOnRoof(in.sunAt), lights.numDirectionalShadows > 0u) * RECIPROCAL_PI;
  skyShare = wood.sky * RECIPROCAL_PI;
  // light from the ground below, as much of it as the wood lets down there, and the sky above
  let ground = U.uTreeGroundColor * (1.0 - 0.7 * roof);
  let sky = U.uTreeSkyColor * wood.sky;
  skyOver = mix(ground, sky, 0.88) * (0.44 * U.uTreeEnvParams.y) + through * wood.leaves;
  skyUnder = mix(ground, sky, 0.35) * (0.44 * U.uTreeEnvParams.y) + through * wood.leaves;
  var light: BladeLight;
  light.l = sun.direction;
  let shadeFrom = mix(0.4, 0.8, smoothstep(0.2, 0.85, U.uCrownShade));
  let below = 1.0 - smoothstep(shadeFrom, min(shadeFrom + 0.5, 1.0), ht);
  leafShade = leafShadow(in, pixel) * woodSun(roof * below, 0.0);
  light.sun = sun.color * risen * RECIPROCAL_PI * leafShade;
  light.bounce = through * (1.0 - 0.8 * over) * saturate(dot(skyUp, sun.direction)) * 0.5;
  return light;
}
fn leafAir(in: LeafVOut, shown: vec3f) -> vec3f {
  let range = length(in.place);
  let ht = min(in.uv.w / select(1.0, U.uTreeLod.w, U.uTreeLod.w > 0.0), 1.0);
  return woodAir(shown, in.sunAt.xyz, range, in.uv.z, ht, saturate(dot(-in.place, lights.directionalLights[0].direction) / max(range, 1e-4)), leafShade);
}`,
});

// how many vertices a card has on the levels whose cards are all sprigs
const CORNERS = { near: 6, mid: 4 };
const givesWay = (tier) => Boolean(tier.gpuOwner && CORNERS[tier.name]);

const tierCodeCache = new Map();

export function buildFarFloraWGSL(tier, leaves = false) {
  // the furthest level of a field the GPU plants is drawn from pictures
  if (tier.name === 'horizon' && tier.gpuOwner) return buildTreePictureWGSL(tier);
  const key = `${tier.name}|${tier.lo}|${tier.hi}|${tier.shadow ? 1 : 0}|${Boolean(tier.gpuOwner)}${leaves ? '|leaves' : ''}`;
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
    struck.fell * 0.88, step(0.0, uv.x), ${flutter}, vec2f(dot(ax,U.uTreeWindAxis),dot(az,U.uTreeWindAxis)));`);

  const vertexCode = /* wgsl */`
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
  // the tree's own random number, the snow on it, the card's own number
  @location(8) @interpolate(flat) vTreeSeed: vec3f,
  @location(9) @interpolate(flat) vTreeDist: f32,
  // x metres above the ground at the root, y the roof over the tree's foot, z height as a share of the tree's
  // w is the vertex's sky exposure including root occlusion.
  @location(10) vTreeStand: vec4f,
  // metres inside what is left of a broken tree, 1000 on a whole one
  @location(11) vCut: f32,
  ${tier.name === 'near' ? `// where on the tree, in metres, as it grew; the way its wood faces there, and w how far up its plates
  // (w: how much taller it stands than it grew, its bark is no coarser for that; the
  // motion pass and the facing make sixteen of these fourteen, and there may be no more)
  @location(12) vBole: vec4f,
  @location(13) vGrain: vec4f,` : ''}
}

// A vertex of a tree, from its root: as it stands, or as it was struck.
fn placeVertex(struck: Struck, base: vec3f, ax: vec3f, ay: vec3f, az: vec3f, scale: vec3f, local: vec3f, normal: vec3f,
    grown: vec3f, leaf: f32, flutter: f32, rand: f32) -> TreeDeform {
  let p = ax * (local.x * scale.x) + ay * (local.y * scale.y) + az * (local.z * scale.z);
  let n = normalize(ax * (normal.x / scale.x) + ay * (normal.y / scale.y) + az * (normal.z / scale.z));
  let high = grown.y * scale.y;
  let arm = length(grown.xz) * scale.x;
  if (struck.row < 0) {
    var stands = washVertex(base, ay, p, n, high, arm, leaf, flutter, rand, U.uTreeSize.x * scale.y, U.uTreeSize.z * scale.x);
    // (a limb of one that nothing has struck can reach a ship as well)
    let core = (1.0 - leaf) * clamp(0.3 * U.uTreeSize.z * scale.x * (1.0 - arm / (0.36 * U.uTreeSize.x * scale.y)), 0.03, 0.3);
    let aside = offShip(base + stands.at - stands.normal * core, core, leaf);
    stands.at += aside.xyz; stands.cut = aside.w;
    return stands;
  }
  return struckVertex(struck, base, ay, p, n, high, arm, leaf, flutter, rand);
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
  let treeBase = im3.xyz;
  let scaleX = max(length(im0.xyz), 1e-4);
  let scaleY = max(length(im1.xyz), 1e-4);
  let scaleZ = max(length(im2.xyz), 1e-4);
  let scale = vec3f(scaleX, scaleY, scaleZ);
  let ax = im0.xyz / scaleX;
  let ay = im1.xyz / scaleY;
  let az = im2.xyz / scaleZ;
  let struck = struckTree(im3.w);
  out.vColor = color * select(vec3f(1.0), leafTone(U.uTreeOrigin.xyz + treeBase, aRand), uv.x >= 0.0);
  let d = distance(treeBase, U.uCamL);
  let jitter = 1.0 + (aRand - 0.5) * 0.30;
  let lo = ${lo} * jitter;
  let hi = ${hi} * jitter;
  let tileReveal = smoothstep(0.0, 0.65, U.uRevealTime - aBorn);
  out.vTreeUv = uv;
  ${tier.name === 'near' ? 'out.vBole = vec4f(position * scale, max(scaleY, 1.0)); out.vGrain = vec4f(normalize(normal / scale), select(9.0, position.y / max(U.uTreeFoot, 1e-3), U.uTreeFoot > 0.0 && (uv.x > ROPE || uv.x < TORN)));' : ''}
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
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
  // Two levels of a tree hand over a card at a time. A card of the next level
  // is one of this one's grown larger, of the same hue, and the hue gives it its
  // turn: one goes as the other comes, and no pixel is shared by a dither,
  // which the temporal filter kept as a lattice drawn into the crown.
  let hue = color.rb / max(color.g, 1e-5);
  let turn = select(0.5, fract(dot(hue, vec2f(211.7, 97.3))), uv.x >= 0.0);
  let handedOver = ${hasHi ? `turn < smoothstep(U.uTreeLod.y * jitter * ${TREE_LOD.band}, U.uTreeLod.y * jitter, lodD)` : 'false'};
  let lost = struck.row >= 0 && uv.x >= 0.0 && fract(turn * 7.31) < struck.loss;
  let toCome = ${hasLo ? `turn >= smoothstep(U.uTreeLod.x * jitter * ${TREE_LOD.band}, U.uTreeLod.x * jitter, lodD)` : 'false'};
  out.vTreeFade = vec2f(select(1.0, 0.0, handedOver || lost), select(1.0, 0.0, toCome));` : ''}
  let treeView = object.modelViewMatrix * vec4f(treeBase, 1.0);
  if (frame.isOrthographic <= 0.5 && treeView.z > 55.0) { g = 0.0; }
  // the tree is planted a hand under the ground it was given
  // (a leaf card has its place in the crown there instead: its colour over that of one in full light)
  out.vTreeStand = vec4f(select(position.y * scaleY - 0.25, dot(color, vec3f(0.2126, 0.7152, 0.0722)) * U.uLeafOpen, uv.x >= 0.0), im2.w,
    clamp(position.y / max(U.uTreeSize.x, 1.0), 0.0, 1.0), 0.0);
  var transformed = vec3f(position);
  ${tier.name === 'near' ? 'if (uv.x < 0.0 && uv.x >= TORN && uprooted(struck)) { transformed.y = rootsHeld(transformed, struck); }' : ''}
  ${tier.gpuOwner ? 'transformed = crownSpread(transformed, clamp(-aBorn - 100.0, 0.0, 1.0));' : ''}
  ${wind('1.0')}
  var facing = normal;
  ${tier.gpuOwner ? `let climb = groundClimb(struck.climb) * (1.0 - struck.fell);
  let buried = boughSnow(U.uTreeOrigin.xyz + treeBase, aRand) * (1.0 - struck.fell);
  let onSlope = (footLift(climb, transformed.xz * vec2f(scaleX, scaleZ), transformed.y * scaleY - 0.25) - footUnder(buried, select(vec2f(0.0), transformed.xz * vec2f(scaleX, scaleZ), uv.x < 0.0), transformed.y * scaleY - 0.25)) / scaleY;
  transformed.y += onSlope;
  if (uv.x < 0.0) {
    let lean = climb * (1.0 - smoothstep(0.0, 2.4, position.y * scaleY - 0.25));
    facing = normalize(vec3f(normal.x - lean.x * normal.y, normal.y, normal.z - lean.y * normal.y));
  }` : ''}
  ${tier.name === 'near' ? 'var' : 'let'} def = placeVertex(struck, treeBase, ax, ay, az, scale, transformed, facing, position, step(0.0, uv.x), 1.0, aRand);
  out.vCut = def.cut;
  // what has come down lies under those that still stand, if in a gap of its own making
  if (struck.row >= 0) { out.vTreeStand.z = mix(out.vTreeStand.z, clamp(dot(def.at, ay) / max(U.uTreeSize.x * scaleY, 1.0), 0.0, 1.0), 0.6); }
  ${tier.name === 'near' ? `// a root end that hangs free sags, by what its normal is over the length of one
  if (uv.x < TORN) { def.at -= ay * (max(length(normal) - 1.0, 0.0) * smoothstep(0.3, 1.0, struck.fell)); }` : ''}
  let meshPos = treeBase + def.at * g;
  out.vTreeHeight = length(U.uTreeOrigin.xyz + meshPos) - U.uTreeOrigin.w;
  let transformedNormal = normalize(object.normalMatrix * def.normal);
  out.vNormal = transformedNormal;
  let upFactor = clamp(dot(def.normal, ay) * 0.5 + 0.5, 0.0, 1.0);
  let trunkRootAo = smoothstep(0.0, 2.2, max(position.y * scaleY, 0.0));
  out.vTreeSeed = vec3f(aRand, boughSnow(U.uTreeOrigin.xyz + treeBase, aRand), ${tier.gpuOwner ? 'fract(turn * 5.77)' : '0.5'});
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
`;
  if (leaves) {
    const code = treeLeafWGSL(vertexCode);
    tierCodeCache.set(key, code);
    return code;
  }
  // the cards of the nearer levels give way to the leaves they are pictures of
  const gives = givesWay(tier);
  const vertexIndex = gives ? '\n  @builtin(vertex_index) vertex: u32,' : '';
  const shadowCode = tier.shadow ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
  @location(1) vGap: vec2f,
  @location(2) vCut: vec2f,
}

@vertex fn vs_shadow(${vertexIndex}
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
  let scale = vec3f(scaleX, scaleY, scaleZ);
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
  let struck = struckTree(im3.w);
  ${tier.name === 'near' ? `if (uv.x < 0.0 && uv.x >= TORN && uprooted(struck)) { transformed.y = rootsHeld(transformed, struck); }` : ''}
  ${tier.gpuOwner ? 'transformed = crownSpread(transformed, clamp(-aBorn - 100.0, 0.0, 1.0));' : ''}
  ${wind('0.0')}
  ${tier.gpuOwner ? `transformed.y += (footLift(groundClimb(struck.climb) * (1.0 - struck.fell), transformed.xz * vec2f(scaleX, scaleZ), transformed.y * scaleY - 0.25)
    - footUnder(boughSnow(U.uTreeOrigin.xyz + treeBase, aRand) * (1.0 - struck.fell), select(vec2f(0.0), transformed.xz * vec2f(scaleX, scaleZ), uv.x < 0.0), transformed.y * scaleY - 0.25)) / scaleY;` : ''}
${isFar ? /* wgsl */`  let stemMask = glslSmoothstep(5.5, 0.8, max(transformed.y, 0.0)) * step(length(transformed.xz), 0.75) * step(uv.x, 0.0);
  if (stemMask > 0.001) {
    var radialXZ = vec2f(1.0, 0.0);
    if (length(transformed.xz) > 1e-4) { radialXZ = normalize(transformed.xz); }
    transformed.xz += radialXZ * (0.48 * stemMask);
  }` : ''}
  let def = placeVertex(struck, treeBase, ax, ay, az, scale, transformed, vec3f(0.0, 1.0, 0.0), position, step(0.0, uv.x), 0.0, aRand);
  out.vCut = vec2f(def.cut, uv.x);
  let meshPos = treeBase + def.at * g;
  out.vGap = (object.modelViewMatrix * vec4f(def.at, 0.0)).xy * 0.75 + vec2f(61.0, 37.0) * aRand;
  let mvPosition = object.modelViewMatrix * vec4f(meshPos, 1.0);
  out.position = frame.projectionMatrix * mvPosition;
${gives ? '  if (2.0 < ' + LEAF_SLICE + '.0 * frame.projectionMatrix[0][0] && cardIsLeaves(vertex, U.uLeafReach.y, im0, im1, im2, im3)) { out.position = vec4f(0.0); }\n' : ''}  return out;
}

@fragment fn fs_shadow(in: ShadowVOut) {
  // Wood is solid; a leaf card is cut to its picture. A crown is not a lid:
  // here and there the sun comes down through it, in shafts a stride wide
  // that fall as flecks on the floor of a wood whose crowns have closed.
  let alpha = leafTexel(in.vMapUv, 1e3).a;
  if (in.vMapUv.x >= 0.0 && (alpha < U.alphaTest || barkNoise(in.vGap) > ${SUN_GAP})) { discard; }
  if (in.vCut.x < 1.0 && tornOff(in.vCut.x, in.vCut.y)) { discard; }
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
@group(2) @binding(7) var uStrikes: texture_2d<f32>;
${tier.name === 'near' ? '@group(2) @binding(8) var leafDetail: texture_2d<f32>;\n@group(2) @binding(9) var skinCube: texture_3d<f32>;\n@group(2) @binding(11) var skinCubeSampler: sampler;' : ''}
${gives ? '@group(2) @binding(10) var leafTable: texture_2d<f32>;' : ''}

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

${TREE_STRIKE_WGSL}
${SPLINTER_WGSL}${IN_CAB_WGSL}
${WIND_WGSL}
${SPREAD_WGSL}${SLOPE_WGSL}${tier.name === 'near' ? ROOT_PLATE_WGSL : ''}
${MAP_SHADE_WGSL}${LIGHT_WGSL}

${DITHER_WGSL}
${LEAF_STAND_IN_WGSL}
// The sprig's own picture, or, until that has come, what stands in for it. That has no
// twig to its leaves, and right before the eye it is left out.
@diagnostic(off, derivative_uniformity)
fn leafTexel(uv: vec2f, away: f32) -> vec4f {
  if (U.uLeafWait > 0.5) {
    let leaves = standIn(uv);
    return vec4f(leaves.rgb, leaves.a * smoothstep(3.0, 6.0, away));
  }
  return textureSample(mapTex, mapSampler, uv);
}
// smooth noise over a tiling surface coordinate, for moss and soil on bark
fn barkHash(p: vec2f) -> f32 {
  return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453);
}
${CANE_WGSL}
fn barkNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(barkHash(i), barkHash(i + vec2f(1.0, 0.0)), u.x),
    mix(barkHash(i + vec2f(0.0, 1.0)), barkHash(i + vec2f(1.0, 1.0)), u.x), u.y);
}

${vertexCode}
${gives ? LEAF_TABLE_WGSL + treeCardWGSL(CORNERS[tier.name]) : ''}
@vertex fn vs(${vertexIndex}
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
  ${gives ? `var out = treeVertex(position, normal, uv, color, aRand, aBorn, im0, im1, im2, im3);
  if (cardIsLeaves(vertex, U.uLeafReach.x, im0, im1, im2, im3)) { out.position = vec4f(0.0); }
  out.vColor *= boughAmongLeaves(vertex, U.uLeafReach.x, out.vTreeStand.x, im0, im1, im2, im3);
  return out;` : 'return treeVertex(position, normal, uv, color, aRand, aBorn, im0, im1, im2, im3);'}
}

struct CrownCoverage {
  @invariant @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) fade: vec2f,
  @location(2) tree: vec2f,
  @location(3) @interpolate(flat) distanceToEye: f32,
  @location(4) place: vec3f,
  @location(5) normal: vec3f,
  @location(6) cut: f32,
  ${tier.name === 'near' ? '@location(7) bole: vec3f, @location(8) grain: vec4f, @location(9) @interpolate(flat) seed: f32, @location(10) @interpolate(flat) taller: f32,' : ''}
}
${BARK_TURNS_WGSL}
${tier.name === 'near' ? BARK_RELIEF_WGSL + BARK_SKIN_WGSL + BARK_PLATE_WGSL : ''}

@vertex fn crownVertex(${vertexIndex}
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec3f,
  @location(6) im0: vec4f,
  @location(7) im1: vec4f,
  @location(8) im2: vec4f,
  @location(9) im3: vec4f,
) -> CrownCoverage {
  // GPU placements alias variation and birth to the first two matrix lanes.
  // The colour of a card says which level it is on.
  ${gives ? 'var' : 'let'} v = treeVertex(position, normal, uv, color, im0.w, im1.w, im0, im1, im2, im3);
${gives ? '  if (cardIsLeaves(vertex, U.uLeafReach.x, im0, im1, im2, im3)) { v.position = vec4f(0.0); }\n' : ''}  return CrownCoverage(v.position, v.vMapUv, v.vTreeFade, v.vTreeUv, v.vTreeDist, v.vViewPosition, v.vNormal, v.vCut${tier.name === 'near' ? ', v.vBole.xyz, v.vGrain, v.vTreeSeed.x, v.vBole.w' : ''});
}

// a direction of the bole's own space in the view: how the same step across the screen goes in both tells how one is turned to the other
fn fromBole(way: vec3f, boleX: vec3f, boleY: vec3f, viewX: vec3f, viewY: vec3f) -> vec3f {
  let n = cross(boleX, boleY); let size = max(dot(n, n), 1e-24);
  return viewX * (dot(way, cross(boleY, n)) / size) + viewY * (dot(way, cross(n, boleX)) / size) + normalize(cross(viewX, viewY) + vec3f(0.0, 1e-20, 0.0)) * (dot(way, n) / sqrt(size));
}
fn treeCoverage(pixel: vec4f, fade: vec2f) {
  if (fade.x < 0.999 || fade.y < 0.999) {
    let n = treeDither(fragCoordGL(pixel));
    if (n > fade.x || n <= 1.0 - fade.y) { discard; }
  }
}

// A card seen from its edge is a streak no leaf ever made: it goes before that.
@diagnostic(off, derivative_uniformity)
fn cardEdge(place: vec3f) -> f32 {
  let face = cross(dpdx(place), dpdy(place));
  let square = dot(face, place);
  return smoothstep(0.05, 0.24, abs(square) * inverseSqrt(max(1e-20, dot(face, face) * dot(place, place))));
}

// Passing through a crown can put a single sprig over the entire lens. One that
// comes that near draws in to its twig and is gone before it is met: its leaves
// stay whole to the last. (Thinned by a dither, the dozens of them round a lens
// inside a crown were a lattice.) Gives where to read its picture, z of 0 where
// nothing is left of it. The trunk, the rest of the crown and all cast shadows
// stay as they are.
@diagnostic(off, derivative_uniformity)
fn sprigAt(uv: vec2f, place: vec3f) -> vec3f {
  let uvX = dpdx(uv);
  let uvY = dpdy(uv);
  let atX = dpdx(place);
  let atY = dpdy(place);
  let det = uvX.x * uvY.y - uvX.y * uvY.x;
  if (abs(place.z) > 2.2 || det == 0.0 || frame.isOrthographic > 0.5) { return vec3f(uv, 1.0); }
  // the plane of the card, from how place and picture change across the screen
  let across = (atX * uvY.y - atY * uvX.y) / det;
  let along = (atY * uvX.x - atX * uvY.x) / det;
  let cells = vec2f(${ATLAS_SIZE * LEAF_SLOTS / ATLAS_TALL}.0, ${LEAF_SLOTS}.0);
  let foot = (floor(uv * cells) + vec2f(0.5, 0.0)) / cells;
  let stalk = place + across * (foot.x - uv.x) + along * (foot.y - uv.y);
  let half = along * (0.5 / cells.y);
  let size = smoothstep(0.1, 0.75, length(stalk + half) - 0.8 * length(half));
  if (size < 0.08) { return vec3f(uv, 0.0); }
  let at = (uv - foot) / size;
  return vec3f(foot + at, select(0.0, 1.0, abs(at.x) * cells.x < 0.5 && at.y * cells.y < 1.0));
}

// Keep the same mip-dependent silhouette in both passes. Gently lower the
// foliage cutoff at distance to preserve crown volume.
fn leafCoverage(alpha: f32, dist: f32, edge: f32) {
  if (alpha * edge < U.alphaTest * mix(1.0, 0.72, smoothstep(55.0, 260.0, dist))) { discard; }
}

@diagnostic(off, derivative_uniformity)
@fragment fn treeDepth(in: CrownCoverage, @builtin(front_facing) frontFacing: bool) {
  let edge = cardEdge(in.place);
  let sprig = sprigAt(in.uv, in.place);
  treeCoverage(in.position, in.fade);
  if ((in.cut < 1.0 && tornOff(in.cut, in.tree.x)) || inCab(in.place)) { discard; }
  if (in.tree.x >= 0.0) {
    leafCoverage(U.opacity * leafTexel(sprig.xy, length(in.place)).a * sprig.z, in.distanceToEye, edge);
  }${tier.name === 'near' ? ` else {
    let close = select(barkClose(in.distanceToEye), 0.0, U.uTreeCane > 0.0);
    if (close > 0.0 && in.tree.x >= TORN && (!frontFacing || in.cut > 6.0)) {
      let normal = normalize(in.normal);
      var barkUv = vec2f(-in.tree.x - 1.0, in.tree.y * in.taller);
      var uvX = dpdx(barkUv);
      var uvY = -dpdy(barkUv);      // up the screen, for a right-handed frame
      let often = vec2f(barkTurns(-in.place, normal, uvX, uvY).often, 1.0);
      barkUv *= often;
      uvX *= often;
      uvY *= often;
      let boleX = dpdx(in.bole); let boleY = -dpdy(in.bole);
      let lie = barkLie(in.bole, in.grain, boleX, boleY, in.seed);
      if (lie.first > 0) { let spot = barkSpot(lie.first, in.bole, in.grain.xyz, boleX, boleY); barkUv = spot.uv; uvX = spot.x; uvY = spot.y; }
      let toEye = select(normalize(in.place), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
      let view = barkView(-in.place, normal, uvX, uvY, close, toEye);
      if (!view.whole && !barkHit(view, toEye, normal, barkUv).hit) { discard; }
    }
  }` : ''}
}

@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let edge = cardEdge(in.vViewPosition);
  let sprig = sprigAt(in.vMapUv, in.vViewPosition);
  treeCoverage(in.position, in.vTreeFade);
  if ((in.vCut < 1.0 && tornOff(in.vCut, in.vTreeUv.x)) || inCab(in.vViewPosition)) { discard; }
  let isLeaf = in.vTreeUv.x >= 0.0;
  let leafK = select(0.0, 1.0, isLeaf);
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  let totalEmissiveRadiance = U.emissive;
  // Foliage normals describe the crown as one rounded volume and are not
  // flipped on back faces; bark's are perturbed by its normal map below.
  var normal = normalize(in.vNormal);
  let cardFace = normalize(cross(dpdx(in.vViewPosition), -dpdy(in.vViewPosition)) + vec3f(0.0, 0.0, 1e-12));
  var roughness = 0.96;
  var transmission = 1.0;
  var occlusion = 1.0;
  var open = saturate(in.vTreeStand.x);
  let geometryPosition = -in.vViewPosition;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let rB = fract(in.vTreeSeed.x * 13.73) - 0.5;
  if (isLeaf) {
${tier.name === 'near' ? `    // Derivatives must be taken before the alpha test discards
    // neighbours at a leaf edge. Fade subpixel and grazing details
    // before sampling the extra map.
    let uv = vec2f(2.0 * sprig.x - 1.0, sprig.y);
    let dx = dpdx(uv);
    let dy = dpdy(uv);
    let px = dpdx(geometryPosition);
    let py = dpdy(geometryPosition);
    let close = 1.0 - smoothstep(8.0, 29.0, length(geometryPosition));
    let focus = close * (1.0 - smoothstep(0.005, 0.023, max(length(dx), length(dy))));` : ''}
    diffuseColor *= leafTexel(sprig.xy, length(in.vViewPosition));
    diffuseColor *= vec4f(in.vColor, sprig.z);
    diffuseColor = vec4f(diffuseColor.rgb * ownTone(in.vTreeSeed.x), diffuseColor.a);
    leafCoverage(diffuseColor.a, in.vTreeDist, edge);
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
    open = 1.0;
    // of the plate of a tree blown over: a root, or earth
    let torn = ${tier.name === 'near' ? 'in.vTreeUv.x < TORN' : 'false'};
    // inside a broken stem: the wood itself (stems are wound with their front inward)
    // (never the plate: that is earth, wherever it ends)
    let heart = frontFacing && !torn && in.vCut < 6.0;
    if (heart) { normal = -normal; }
    let earth = ${tier.name === 'near' ? 'in.vTreeUv.x < EARTH' : 'false'};
    let layer = select(i32(U.uBark.x + 0.5), ${EARTH_SCAN.layer}, earth);
    var barkUv = vec2f(-in.vTreeUv.x - 1.0, in.vTreeUv.y${tier.name === 'near' ? ' * in.vBole.w' : ''});
    var uvX = dpdx(barkUv);
    var uvY = -dpdy(barkUv);
    var turns = barkTurns(geometryPosition, normal, uvX, uvY);
    barkUv.x *= turns.often;
    uvX.x *= turns.often;
    uvY.x *= turns.often;
${tier.name === 'near' ? `    let boleX = dpdx(in.vBole.xyz); let boleY = -dpdy(in.vBole.xyz);
    var lie = barkLie(in.vBole.xyz, in.vGrain, boleX, boleY, in.vTreeSeed.x);
    if (torn || heart) { lie = BarkLie(0, 0, 0.0); }
    // the bark here, and the one it gives way to
    var here = BarkSpot(barkUv, uvX, uvY, 0); var there = here;
    if (lie.first > 0) { here = barkSpot(lie.first, in.vBole.xyz, in.vGrain.xyz, boleX, boleY); }
    if (lie.second > 0) { there = barkSpot(lie.second, in.vBole.xyz, in.vGrain.xyz, boleX, boleY); }` : ''}
    // The surface's own tangent frame, from how position and bark coordinate
    // change across the screen. Its rows run down: taken as they come they
    // turn the frame round, and every ridge of the bark into a groove.
    let posX = dpdx(geometryPosition);
    let posY = -dpdy(geometryPosition);
    let crossY = cross(posY, normal);
    let crossX = cross(normal, posX);
    var tangent = crossY * uvX.x + crossX * uvY.x;
    var bitangent = crossY * uvX.y + crossX * uvY.y;
    let frameScale = max(dot(tangent, tangent), dot(bitangent, bitangent));
    let frameNorm = select(0.0, inverseSqrt(frameScale), frameScale > 0.0);
    tangent *= frameNorm;
    bitangent *= frameNorm;
    var uv = barkUv;
${tier.name === 'near' ? `    let close = select(barkClose(in.vTreeDist), 0.0, torn || heart || U.uTreeCane > 0.0);
    let skinNear = select(1.0 - smoothstep(${BARK_SKIN.from}.0, ${BARK_SKIN.to}.0, in.vTreeDist), 0.0, torn || heart || U.uTreeCane > 0.0);
    // (one that is as good as flat has no ridges to be parted along: there one bark fades into the other)
    let flat_ = layer >= ${BARKS.findIndex((bark) => bark.grown)}; var fade = 0.0;
    var other = vec2f(0.0); var both = 0.0; var sky = 1.0;
    if (lie.first > 0 || lie.both > 0.0) {
      both = lie.both;
      if (flat_) { fade = 0.5 * smoothstep(0.35, 1.0, both); }
      if (close > 0.0 && both > 0.0 && !flat_) {
        // (each at the fineness it is seen at)
        let scan = vec2f(textureDimensions(barkColor)); let level = max(0.0, 0.5 * log2(max(1e-9, min(dot(here.x * scan, here.x * scan), dot(here.y * scan, here.y * scan)))));
        if (barkDepth(there.uv, level) + 1.0 - both < barkDepth(here.uv, level)) { let was = here; here = there; there = was; }
      }
      barkUv = here.uv; uv = here.uv; uvX = here.x; uvY = here.y;
      if (here.plane > 0) { turns = BarkTurns(1.0, 1.0, 0.0); }
      other = there.uv - here.uv;
    } else if (skinNear > 0.0) {
      // (patches of a metre or so)
      let which = skinNoise(in.vBole.xyz * vec3f(1.25, 0.9, 1.25) + in.vTreeSeed.x * 53.0).w - 0.5;
      other = select(vec2f(0.37, 0.43), vec2f(-0.37, -0.43), which > 0.0);
      if (which > 0.0) { barkUv += vec2f(0.37, 0.43); uv = barkUv; }
      both = 1.0 - smoothstep(0.0, 0.05, abs(which));
      if (flat_) { fade = 0.5 * both; }
    }
    if (close > 0.0) {
      let view = barkView(geometryPosition, normal, uvX, uvY, close, geometryViewDir);
      // (what is drawn by a rule has lines a texel wide: seen larger than that they would run in steps)
      if (flat_ && view.px < 0.0012) { let frayed = skinNoise(in.vBole.xyz * 290.0).xyz + 0.6 * skinNoise(in.vBole.xyz * 610.0).xyz; barkUv += (1.0 - smoothstep(0.0005, 0.0012, view.px)) * 0.0011 * frayed.xy / U.uBark.zw; }
      // (where a line of sight comes out again the depth pass has cut the outline already)
      // Two barks grown into each other: the one that stands out further shows, and each sinks away from where they meet.
      if (both > 0.0 && !flat_ && lie.both <= 0.0 && lie.first == 0 && barkDepth(barkUv + other, view.level) + 1.0 - both < barkDepth(barkUv, view.level)) { barkUv += other; other = -other; }
      let at = barkHit(view, geometryViewDir, normal, barkUv);
      uv = mix(at.uv, barkUv, 2.0 * fade);
      open = mix(barkSun(view, lights.directionalLights[0].direction, normal, at), 1.0, 2.0 * fade);
      sky = mix(barkSky(view, at, close), 1.0, 2.0 * fade);
    }` : '    let close = 0.0;'}
    var colour = textureSampleGrad(barkColor, barkSampler, uv, layer, uvX, uvY);
    var detail = textureSampleGrad(barkDetail, barkDetailSampler, uv, layer, uvX, uvY);
    if (turns.share > 0.0) {
      let other = vec2f(turns.other, 1.0);
      colour = mix(colour, textureSampleGrad(barkColor, barkSampler, uv * other, layer, uvX * other, uvY * other), turns.share);
      detail = mix(detail, textureSampleGrad(barkDetail, barkDetailSampler, uv * other, layer, uvX * other, uvY * other), turns.share);
    }
${tier.name === 'near' ? `    both = max(both * 0.5 * (1.0 - close), fade);
    if (both > 0.0) {
      let plates = lie.first > 0 || lie.both > 0.0; let otherX = select(uvX, there.x, plates); let otherY = select(uvY, there.y, plates);
      colour = mix(colour, textureSampleGrad(barkColor, barkSampler, uv + other, layer, otherX, otherY), both);
      detail = mix(detail, textureSampleGrad(barkDetail, barkDetailSampler, uv + other, layer, otherX, otherY), both);
    }` : ''}
    let lumaW = vec3f(0.2126, 0.7152, 0.0722);
    var albedo = colour.rgb / max(dot(U.uBarkMean, lumaW), 1e-3) * in.vColor.rgb
      * vec3f(1.0 + rB * 0.10, 1.0 + rB * 0.08, 1.0 + rB * 0.06);
    roughness = detail.b;
    occlusion = detail.a${tier.name === 'near' ? ' * sky' : ''};
    ${tier.name === 'near' ? 'var skinSlope = vec3f(0.0); var skinTilt = vec3f(0.0); var skinRough = 0.0;' : ''}
    var caneSlope = 0.0;
    if (torn) {
      // the soil of this ground, and what of it sticks to the roots
      let soil = U.uTreeFloor * vec3f(1.2, 1.0, 0.86);
      var wet = 0.0;
      let clods = barkNoise(barkUv * 4.7 + in.vTreeSeed.x * 31.0) * 0.6 + barkNoise(barkUv * 13.0) * 0.4;
      if (earth) {
        // (of the scan mostly how light it is: its own brown over the soil's
        // comes out orange. Damp and dark in places, crumbling dry in others.)
        let crumbs = max(dot(colour.rgb, lumaW), 1e-3);
        let damp = smoothstep(0.3, 0.62, 0.62 * barkNoise(barkUv * 1.9 + in.vTreeSeed.x * 13.0) + 0.38 * clods);
        albedo = soil * in.vColor.rgb * mix(vec3f(1.0), colour.rgb / crumbs, 0.3)
          * pow(crumbs / ${EARTH_SCAN.luma}, 1.6) * mix(1.02, 0.4, damp) * (0.55 + 0.75 * clods);
        // its rim and its upper side are what grew there: black humus, and moss and turf over it (olive, as barkSkin has it)
        let turf = (1.0 - smoothstep(0.84, 0.98, in.vColor.r / max(in.vColor.g, 1e-4))) * step(in.vColor.b, in.vColor.g);
        let crumb = barkNoise(barkUv * 31.0);
        albedo = mix(albedo, mix(soil * 0.4, mix(vec3f(0.92, 1.08, 0.38) * dot(U.uTreeMoss.rgb, lumaW), U.uTreeMoss.rgb, 0.4) * 0.6, smoothstep(0.5, 0.72, 0.6 * clods + 0.4 * crumb)) * (0.35 + in.vColor.g) * (0.4 + crumb)
          * mix(1.0, crumbs / ${EARTH_SCAN.luma}, 0.8), turf);
        wet = damp * (1.0 - turf);
      } else {
        albedo = mix(albedo, soil * (0.5 + 1.1 * colour.a), 0.7 * smoothstep(0.3, 0.62, clods));
      }
      roughness = 0.97 - 0.3 * wet;
    } else if (U.uTreeCane > 0.0) {
${tier.name === 'near' ? `      let fibre = 0.65 * skinNoise(in.vBole.xyz * vec3f(74.0, 1.7, 74.0)).w + 0.35 * skinNoise(in.vBole.xyz * vec3f(190.0, 9.0, 190.0)).w;
      let blotch = 0.6 * skinNoise(in.vBole.xyz * vec3f(9.0, 5.0, 9.0)).w + 0.4 * skinNoise(in.vBole.xyz * vec3f(31.0, 17.0, 31.0)).w;` : '      let fibre = 0.5; let blotch = barkNoise(barkUv * vec2f(6.0, 9.0));'}
      let spot = caneRound(vec2f(fract(-in.vTreeUv.x), in.vTreeUv.y), posX, crossX, crossY, vec4f(uvX / vec2f(turns.often, ${tier.name === 'near' ? 'in.vBole.w' : '1.0'}), uvY / vec2f(turns.often, ${tier.name === 'near' ? 'in.vBole.w' : '1.0'})), normal, geometryViewDir);
      let cane = caneSkin(spot.y, length(vec2f(dpdx(in.vTreeUv.y), dpdy(in.vTreeUv.y))), fract(spot.x), in.vColor.rgb * vec3f(1.0 + rB * 0.10, 1.0 + rB * 0.08, 1.0 + rB * 0.06), fibre, blotch, in.vTreeSeed.x, in.vTreeStand.x);
      albedo = cane.albedo; roughness = mix(cane.rough, 0.22, 0.5 * U.uFilm.x); occlusion = cane.shade; caneSlope = cane.slope;
      // earth splashed up its foot, and green in the damp of the first joints
      let soil = 1.0 - smoothstep(-0.02, 0.16 + 0.22 * blotch, in.vTreeStand.x);
      albedo = mix(albedo, U.uTreeMoss.rgb * (0.5 + 0.9 * fibre), 0.6 * U.uTreeMoss.a * smoothstep(0.46, 0.62, blotch) * (1.0 - smoothstep(0.2, 1.3, in.vTreeStand.x)));
      albedo = mix(albedo, U.uTreeFloor * (0.7 + 0.6 * fibre), 0.8 * soil); roughness = mix(roughness, 0.95, soil); occlusion *= mix(0.72, 1.0, smoothstep(0.0, 0.3, in.vTreeStand.x));
    } else {
      // The foot of the trunk: soil and litter reach up it, further in the
      // cracks, and moss grows on the first metres where the wood is damp.
      let above = in.vTreeStand.x;
      // Cross the main grain with a finer sample of the same bark scan.
      // Whole wraps on U keep the secondary sample continuous at the seam.
      let weave = mat2x2f(vec2f(3.0,1.0), vec2f(-.83,2.1));
      let grain = textureSampleGrad(barkColor,barkSampler,weave*uv+in.vTreeSeed.x*17.0,layer,weave*uvX,weave*uvY);
      let flakes = saturate(.53*grain.a+.24*colour.a+.23*detail.a+.27*(detail.g-.5));
      let warp = vec2f(grain.a,colour.a)*.087+detail.xy*.045;
      var broad = barkNoise((barkUv+warp)*vec2f(1.7,2.3)+in.vTreeSeed.x*91.0);
      var patches = barkNoise((barkUv+warp)*vec2f(5.0,9.0)+in.vTreeSeed.x*37.0);
${tier.name === 'near' ? '      if (U.uTreeFoot > 0.0) { broad = skinNoise(in.vBole.xyz * 1.6 + 0.2 * vec3f(warp, 0.0) + in.vTreeSeed.x * 91.0).w; patches = skinNoise(in.vBole.xyz * 5.1 + 0.6 * vec3f(warp, 0.0) + in.vTreeSeed.x * 37.0).w; }\n' : ''}      let soil = select(1.0-smoothstep(-.05,.38,above+(flakes-.55)*.51+(patches-.5)*.24), 0.0, U.uTreeWater > 0.0);
      let outward = transformNormalByInverseViewMatrix(normal,frame.viewMatrix);
      let aspect = outward.y*sign(U.uTreeOrigin.y);
      let damp = saturate(.47+.38*aspect+.21*U.uFilm.x+.22*(broad-.5));
      let colonies = smoothstep(.66,.84,.21*patches+.63*flakes+.16*broad+.09*damp)
        * (1.0-smoothstep(2.4,6.8,above)) * (1.0-soil) * close${tier.name === 'near' ? ' * (1.0 - skinNear)' : ''};
      let fissure = smoothstep(.48,.83,1.0-colour.a) * (.44+.56*broad);
      albedo *= (1.0-(.37+.23*U.uFilm.x)*fissure) * (1.0+close*.52*(grain.a-.5)${tier.name === 'near' ? ' * (1.0 - 2.0 * fade)' : ''});
      albedo = mix(albedo,albedo*vec3f(1.11,1.23,.84)+vec3f(.047,.054,.023)*grain.a,colonies*.74);
${tier.name === 'near' ? `      if (skinNear > 0.0) {
        let step = max(length(posX), length(posY));
        let skin = barkSkin(in.vBole.xyz, albedo, saturate(1.0 - (BARK_SPAN[layer].x - colour.a) * BARK_SPAN[layer].y), above, in.vTreeSeed.x, mossDamp(mossSide(aspect, transformNormalByInverseViewMatrix(fromBole(normalize(vec3f(in.vBole.x, 1e-4, in.vBole.z)), boleX, boleY, posX, posY), frame.viewMatrix).y * sign(U.uTreeOrigin.y), U.uTreeFoot, above), U.uFilm.x, mossBroad(in.vBole.xyz, in.vTreeSeed.x)),
          mossShelf(dot(outward, normalize(U.uTreeOrigin.xyz + vec3f(0.0, 1e-4, 0.0))), above), step, skinNear, U.uMossShown * (1.0 - smoothstep(0.8, 4.0, in.vTreeDist)), normalize(cross(boleX, boleY) + vec3f(0.0, 1e-20, 0.0)));
        albedo = skin.albedo; skinSlope = skin.slope; occlusion *= skin.shade; skinRough = skin.rough;
      }` : ''}
      let moss = ${tier.name === 'near' ? '(1.0 - skinNear) * ' : ''}U.uTreeMoss.a*(.41+.67*damp)*(1.0-soil)*(1.0-smoothstep(.22,1.7+1.4*broad,above))
        * smoothstep(.5,.8,broad*.39+patches*.21+flakes*.46);
      albedo = mix(albedo,U.uTreeMoss.rgb*(.25+1.17*flakes),moss*.71);
      albedo = mix(albedo,U.uTreeFloor*(.6+.81*flakes),soil*.66);
      occlusion *= mix(.78,1.0,smoothstep(.0,.32,above));
      // What comes to a stem in the shade comes mostly from where the sun is, off leaves and ground
      // as much as from the sky: without a light side and a dark one it stood there like a board.
      let zenith = normalize(object.normalMatrix * (U.uTreeOrigin.xyz + vec3f(0.0, 1e-4, 0.0)));
      let sunward = lights.directionalLights[0].direction - zenith * dot(zenith, lights.directionalLights[0].direction);
      occlusion *= 1.0 + 0.30 * dot(normal, sunward) / max(length(sunward), 0.2);
      roughness = mix(roughness, 0.97, max(colonies, max(soil, ${tier.name === 'near' ? 'max(moss, skinRough)' : 'moss'})));
      if (U.uTreeWater > 0.0) {
        // What stands in a swamp is soaked black a hand's breadth over the water,
        // further up in its cracks, and wears the silt of the last flood over that.
        let over = above - U.uTreeWater - (0.5 - flakes) * 0.13 - (patches - 0.5) * 0.10;
        let soaked = 1.0 - smoothstep(0.015, 0.13, over); let silt = (1.0 - smoothstep(0.30, 0.62, over + 0.25 * (broad - 0.5))) * (1.0 - soaked);
        albedo = mix(albedo, vec3f(0.066, 0.058, 0.042) * (0.35 + 1.1 * flakes), 0.50 * silt * close);
        albedo *= 1.0 - 0.66 * soaked; roughness = mix(roughness, 0.30, 0.85 * soaked);
      }
    }
    // fresh wood, pale and stringy, at a break and just inside it
    let raw = select(max(select(0.0, 1.0, heart), 1.0 - smoothstep(0.02, 0.16, in.vCut - splinter(in.vTreeUv.x))), 0.0, torn);
    if (raw > 0.0) {
      let grain = barkNoise(vec2f(barkUv.x * 46.0, barkUv.y * 2.6)) * 0.6 + barkNoise(vec2f(barkUv.x * 131.0, barkUv.y * 7.0)) * 0.4;
      albedo = mix(albedo, mix(vec3f(0.3, 0.185, 0.09), vec3f(0.62, 0.45, 0.26), grain), raw);
      roughness = mix(roughness, 0.9, raw);
      occlusion *= mix(1.0, select(1.0, 0.45 + 0.55 * exp(-max(in.vCut, 0.0) * 1.8), heart), raw);
    }
    diffuseColor = vec4f(albedo * U.diffuse, 1.0);
    // the normal map; OpenGL green points up the image, against v
    let bump = mix(0.55, 1.0, 1.0 - smoothstep(30.0, 90.0, in.vTreeDist));
    var slope = (detail.xy * 2.0 - 1.0) * vec2f(1.0, -1.0) * (bump * select(1.0, 2.0, earth)) * step(1e-4, frameScale);
    if (U.uTreeCane > 0.0 && !torn && !heart) { slope = vec2f(0.0, -clamp(caneSlope, -0.75, 0.75)) * step(1e-4, frameScale); }
${tier.name === 'near' ? `    if (skinNear > 0.0) {
      // (its slope is that of a height in the tree's own space: across the screen it is what that space does there)
      let rise = vec2f(dot(skinSlope, dpdx(in.vBole.xyz)), -dot(skinSlope, dpdy(in.vBole.xyz)));
      let area = dot(posX, crossY);
      skinTilt = (crossY * rise.x + crossX * rise.y) / select(max(area, 1e-10), min(area, -1e-10), area < 0.0);
      skinTilt *= min(1.0, 0.9 / max(length(skinTilt), 1e-4));
    }` : ''}
    normal = normalize(tangent * slope.x + bitangent * slope.y + normal * sqrt(max(1.0 - dot(slope, slope), 0.04))${tier.name === 'near' ? ' - skinTilt' : ''});
  }
  var snow = 0.0;
  if (in.vTreeSeed.y > 0.0) {
    // (cards are wound either way: which side of one is seen is told by how it lies on the screen)
    let sky = normalize(object.normalMatrix * (U.uTreeOrigin.xyz + vec3f(0.0, 1e-4, 0.0)));
    snow = snowLies(in.vTreeSeed.y, in.vTreeStand.w, open, select(0.5, onSprig(in.vMapUv * vec2f(${ATLAS_SIZE * LEAF_SLOTS / ATLAS_TALL}.0, ${LEAF_SLOTS}.0), in.vTreeSeed.z), isLeaf), leafK, mix(0.34, 1.0, smoothstep(-0.25, 0.20, dot(cardFace, sky))));
    // what drifts against the foot of a stem
    if (!isLeaf) { snow = max(snow, smoothstep(0.0, 0.5, in.vTreeSeed.y) * (1.0 - smoothstep(0.24, 0.44, in.vTreeStand.x + 0.10 * dot(normal, sky)))); normal = normalize(mix(normal, normalize(in.vNormal), 0.85 * snow)); occlusion = mix(occlusion, 1.0, 0.7 * snow); }
  }
  diffuseColor = vec4f(mix(diffuseColor.rgb, SNOW_ALBEDO * mix(1.0, 0.55 + 0.45 * open, leafK), snow), diffuseColor.a);
  let outgoingLight = lightTree(TreeSurface(diffuseColor.rgb, normal, mix(roughness, 0.96, snow), occlusion, leafK,
    in.vTreeStand.y, in.vTreeStand.z, in.vTreeStand.w, transmission, open, snow), geometryPosition, geometryViewDir,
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

// What FARFLORA_LAYOUT is filled from: a material's own settings, the field's
// uniforms and what the wind and the ship do to its trees.
export function farFloraUniforms(material, fieldUniforms) {
  const emissive = new THREE.Color();
  const { trees } = vegetationDisturbance;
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
    skinCube: { get value() { return skinCube(); } },
    // (leaf-sprigs.js sets both when it has leaves for this tree)
    uLeafReach: { value: new THREE.Vector4(0, 0, 0, 0) },
    leafTable: { value: null },
    uTreeSnow: { value: new THREE.Vector4(1e9, 0, 9, 0) }, uTreeBelts: { value: new THREE.Vector4(1, 0, 1, 0) },
    ...(fieldUniforms || {}),
    uStrikes: { get value() { return trees.texture; } },
    uStrikeTurn: { get value() { return trees.turn.value; } },
    uHullAt: { get value() { return trees.hullRelative(uniforms.uTreeOrigin.value); } },
    uHullTurn: { get value() { return trees.hullTurn; } },
    uCarAt: { get value() { return trees.carRelative(uniforms.uTreeOrigin.value); } },
    uCarTurn: { get value() { return trees.carTurn; } },
    uDownwash: { get value() { return uniforms.uDistPos.value[SCAR_CAP]; } },
    uDownwashPush: { get value() { return uniforms.uDistData.value[SCAR_CAP].y; } },
  };
  return uniforms;
}

/**
 * Route a FarFlora tree-field MeshLambertMaterial (applyTreeField in
 * src/farflora.js) through the WGSL world renderer. `fieldUniforms` are the
 * field's shared uniforms and this tree's own (its bark, its size).
 */
export function portFarFlora(material, tier, fieldUniforms) {
  if (!material?.isMeshLambertMaterial || !tier) return material;
  const uniforms = farFloraUniforms(material, fieldUniforms);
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
      { binding: 5, uniform: 'uStrikes', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
    ] : [
      { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
      { binding: 3, uniform: 'uBarkColor', kind: 'array', sampler: { binding: 4 } },
      { binding: 5, uniform: 'uBarkDetail', kind: 'array', sampler: { binding: 6 } },
      { binding: 7, uniform: 'uStrikes', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
      ...(tier.name === 'near' ? [{ binding: 8, uniform: 'leafDetail', kind: '2d' }, { binding: 9, uniform: 'skinCube', kind: '3d', sampler: { binding: 11 } }] : []),
      ...(givesWay(tier) ? [{ binding: 10, uniform: 'leafTable', kind: '2d', sampleType: 'unfilterable-float', texelData: true }] : []),
    ],
    // the same tree with the real leaves of its sprigs, for leaf-sprigs.js
    leaves: givesWay(tier) ? () => leafMaterial(material, buildFarFloraWGSL(tier, true), [
      { binding: 7, uniform: 'uStrikes', kind: '2d', sampleType: 'unfilterable-float', texelData: true }]) : null,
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
