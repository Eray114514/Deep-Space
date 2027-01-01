// The plants that are drawn from voxels (../voxel-trees.js) in the light of
// those that are drawn as meshes: what becomes of a tree on its way from its
// placement to its voxels, and the material of the one draw over the whole
// screen that shades them, with the depth, the motion and the surface that
// every other material leaves too.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { FEATURE, voxelReadWGSL } from '../voxel-trees-wgsl.js';
import { SCRUB_TONE_WGSL } from '../../../vegetation/scrub-country.js';
import { TREE_LOD } from '../../../vegetation/tree-lod.js';
import { FARFLORA_LAYOUT, LAMBERT_PARS_WGSL, LEAN_WGSL, LIGHT_WGSL, TONE_WGSL, farFloraUniforms, struct } from './farflora-wgsl.js';
import { TREE_STRIKE_WGSL } from './tree-strike-wgsl.js';

export const PLANT_VOXELS_LAYOUT = [
  ...FARFLORA_LAYOUT,
  // what is lost of uTreeOrigin in a float: a tree moves by less than that from one frame to the next
  ['uOriginRest', 'vec3f'],
];
const UNIFORMS_WGSL = /* wgsl */`
${struct('PlantVoxelUniforms', PLANT_VOXELS_LAYOUT)}
@group(2) @binding(0) var<uniform> U: PlantVoxelUniforms;
`;

/** For claimWGSL (../voxel-trees-wgsl.js): the colour, the lean and the fall that the vertex shader of the meshes gives a tree. */
export const GROW_WGSL = /* wgsl */`
${UNIFORMS_WGSL}
@group(2) @binding(1) var uStrikes: texture_2d<f32>;
fn glslMod2(x: vec2f, y: f32) -> vec2f { return x - y * floor(x / y); }
${TREE_STRIKE_WGSL}${LEAN_WGSL}${TONE_WGSL}${SCRUB_TONE_WGSL}
fn growPlant(plant: ptr<function, Plant>, lane: f32, pack: u32) {
  let own = packs[pack].kind; let scrub = own.z > 0.5; let sun = look.size.w > 0.5;
  let rand = (*plant).rand; let base = (*plant).root; let root = U.uTreeOrigin.xyz + base; let far = distance(base, U.uCamL);
  let scale = length((*plant).y); let tall = scale * packs[pack].origin.w; let up = (*plant).y / max(scale, 1e-6);
  let stand = leafTone(root, rand); (*plant).tone = stand * ownTone(rand);
  if (scrub) {
    // (in the place of how crowded it stands, how dry it is for a hazel, all of that for a reed, and nothing for the other kinds)
    (*plant).tone = scrubTone(stand, select(select((*plant).cover, -1.0, (*plant).cover < 0.002), -2.0, (*plant).cover > 0.998), rand) * ownTone(rand); (*plant).cover = 0.0;
  } else {
    (*plant).tone *= 1.0 + districtShare(root, tall, (*plant).cover, far) * DISTRICT;
    if (sun) {
      // too far from the eye to cast: what the ground there has of its shade is painted (plant-shade-wgsl.js)
      (*plant).there = step(far, ${TREE_LOD.shadowReach - TREE_LOD.shadowFade}.0 + ${TREE_LOD.shadowFade}.0 * rand);
    } else if (kind.shift.w > 1.0) {
      // it grows out from the thick of the crown behind the leaves of the mesh that is on its way out
      let begins = kind.shift.w * (1.0 + (rand - 0.5) * 0.30); let lodD = far / clamp(U.uTreeLod.z * tall, ${TREE_LOD.min}, ${TREE_LOD.max});
      (*plant).there = smoothstep(0.0, 0.35, smoothstep(begins * ${TREE_LOD.band}, begins, lodD));
    }
  }
  if (lane < 0.0) {
    let s = struckTree(-floor(-lane * 0.25));
    if (s.row >= 0) {
      let wide = 0.5 * length((*plant).x) * max(packs[pack].box.x, packs[pack].box.z);
      (*plant).root = base + s.shift + up * (0.18 * wide * s.settle); (*plant).x = turnBy(s.turn, (*plant).x); (*plant).y = turnBy(s.turn, (*plant).y); return;
    }
  }
  let ax = normalize((*plant).x); let az = cross(ax, up);
  (*plant).bend = vec2f(dot(ax, U.uTreeWindAxis), dot(az, U.uTreeWindAxis)) * windLean(packs[pack].origin.w, own.y, base, rand, 0.0, select(1.0, 0.0, sun));
}
`;

const READ = { group: 2, binding: 1 }, READ_WGSL = voxelReadWGSL(READ);
export const PLANT_VOXELS_WGSL = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${UNIFORMS_WGSL}
${READ_WGSL}
var<private> shown: Voxel;
var<private> sunLocal: vec3f;   // the ways to the sun and to the eye, in the frame of the plants
var<private> eyeLocal: vec3f;
var<private> sunWorld: vec3f;

// What a cascade says of a place lift metres nearer to the sun (cascadeSample, for what has no plane of its own)
fn voxelMap(layer: u32, shadowCoord: vec4f, lift: f32) -> f32 {
  let now = voxelTap(lights.cascadeMatrices[layer], lights.cascadeParams[layer], layer, shadowCoord, lift); let fade = lights.cascadeFade[layer];
  if (fade.x >= 1.0) { return now; }
  return mix(voxelTap(lights.cascadeFormer[layer], lights.cascadeParams[layer], u32(fade.y), shadowCoord, lift), now, fade.x);
}
fn voxelTap(matrix: mat4x4f, params: vec4f, layer: u32, shadowCoord: vec4f, lift: f32) -> f32 {
  let at = (matrix * vec4f(shadowCoord.xyz + sunWorld * lift, 1.0)).xyz;
  if (any(at < vec3f(0.0)) || any(at > vec3f(1.0))) { return 1.0; }
  let z = at.z - (min(0.001, params.y * 0.1) + params.y * 0.18) * params.z;
  return mix(1.0, textureSampleCompareLevel(directionalShadowMap, shadowSampler, vec2f(at.x, 1.0 - at.y), i32(layer), z), params.w);
}
// The nearest of its leaves to the sun is a little nearer than its middle.
fn leavesMap(layer: u32, shadowCoord: vec4f) -> f32 { return voxelMap(layer, shadowCoord, voxelLift(shown, lights.cascadeParams[layer].y)); }
fn treeShadow(shadowCoord: vec4f, fragCoord: vec2f) -> f32 {
  var map = 1.0; var texel = 1e3;
  if (lights.cascadeCount > 0u) {
    let last = lights.cascadeCount - 1u; let away = length(shadowCoord.xyz);
    if (away < lights.cascadeParams[last].x) {
      let layer = cascadeIndex(away); let radius = lights.cascadeParams[layer].x; let over = smoothstep(radius * 0.85, radius, away);
      map = leavesMap(layer, shadowCoord); texel = lights.cascadeParams[layer].y;
      if (over > 0.0) {
        if (layer < last) { map = mix(map, leavesMap(layer + 1u, shadowCoord), over); texel = mix(texel, lights.cascadeParams[layer + 1u].y, over); }
        else { map = mix(map, 1.0, over); texel = mix(texel, 1e3, over); }
      }
    }
    if (lights.contactLayer > 0u) { map = min(map, voxelMap(lights.contactLayer, shadowCoord, 0.0)); }
    map = mix(1.0, map, lights.directionalLightShadows[0].shadowIntensity);
  }
  // (whoever looks along the light sees no shade of leaves, but that of a mountain)
  return min(voxelShade(shown, sunLocal, eyeLocal, map, texel, length(shadowCoord.xyz)), sunOnRoof(shadowCoord));
}
${LIGHT_WGSL}

struct VOut { @builtin(position) position: vec4f }
@vertex fn vs(@location(0) position: vec3f) -> VOut { return VOut(vec4f(position.xy, 0.5, 1.0)); }

struct WindowDepthColor { @location(0) color: vec4f, @builtin(frag_depth) depth: f32 }
@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: VOut) -> WindowDepthColor {
  let cell = voxelIn(vec2u(in.position.xy), 0u);
  if (cell.y == 0u) { discard; }
  shown = voxelNamed(cell.x);
  let depth = bitcast<f32>(cell.y); let own = voxelPacks[shown.pack]; let away = object.modelViewMatrix * vec4f(shown.place, 1.0);
  let turn = mat3x3f(object.modelViewMatrix[0].xyz, object.modelViewMatrix[1].xyz, object.modelViewMatrix[2].xyz);
  let toEye = select(normalize(-away.xyz), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  eyeLocal = toEye * turn;
  var shadowCoord = vec4f(0.0, 0.0, 0.0, 1.0);
  if (lights.numDirectionalLights > 0u) {
    let sun = lights.directionalLights[0].direction; sunLocal = sun * turn;
    sunWorld = sun * mat3x3f(frame.viewMatrix[0].xyz, frame.viewMatrix[1].xyz, frame.viewMatrix[2].xyz);
  }
  if (lights.numDirectionalShadows > 0u) { shadowCoord = lights.directionalShadowMatrix[0] * (object.modelMatrix * vec4f(shown.place, 1.0)); }
  // as long as the leaves in it agree on it, but never nothing
  let normal = object.normalMatrix * (shown.normal + shown.axes[1] * 0.02);
  let up = normalize(U.uTreeOrigin.xyz + vec3f(0.0, 1e-4, 0.0));
  let upK = saturate(dot(shown.normal, up) * 0.5 + 0.5) * (0.72 + 0.28 * smoothstep(0.0, 2.2, shown.above));
  // What stands together in a voxel shades itself a little more than its mean says, the more so seen from above, and shows
  // less of what a low sun sends through a crown from behind: measured beside the nearest mesh, with the sun all round.
  let against = (1.0 - smoothstep(-0.6, 0.1, dot(sunLocal, eyeLocal))) * (1.0 - smoothstep(0.35, 0.85, dot(sunLocal, up)));
  let above = smoothstep(0.35, 0.9, dot(eyeLocal, up));
  var albedo = shown.color * mix(own.paint.rgb, shown.tone, shown.leaf) * U.diffuse * (0.97 + 0.08 * against + 0.07 * above);
  // Wood under the leaves of its own crown has little of the sky. Leaves have that shade in their colour already.
  let under = (1.0 - shown.leaf) * (1.0 - voxelOpen(shown, up));
  let open = mix(1.0, saturate(dot(shown.color, vec3f(0.2126, 0.7152, 0.0722)) * own.paint.w), shown.leaf);
  var snow = 0.0;
  if (own.kind.z < 0.5) {
    snow = snowLies(boughSnow(U.uTreeOrigin.xyz + shown.root, shown.rand), upK, open, open, shown.leaf, boughsSeen(eyeLocal, up));
    albedo = mix(albedo, SNOW_ALBEDO * mix(1.0, 0.55 + 0.45 * open, shown.leaf), snow);
  }
  var color = lightTree(TreeSurface(albedo, normal, 0.96, 1.0 - 0.38 * under, shown.leaf, shown.roof, shown.high / max(own.kind.x, 1e-3), upK, 1.0, open, snow),
    away.xyz, toEye, shadowCoord, fragCoordGL(in.position)) + U.emissive;
  if (U.fog > 0.5) { color = applyFog(color, -away.z); }
  /* @motion
  let moved = shown.place + (MaterialPairData.current.uTreeOrigin.xyz - MaterialPairData.previous.uTreeOrigin.xyz) + (MaterialPairData.current.uOriginRest - MaterialPairData.previous.uOriginRest);
  let then = CameraPairData.previous.projectionMatrix * (ObjectPairData.previous.modelViewMatrix * vec4f(moved, 1.0));
  // a pixel goes the way its voxel goes, wherever on the voxel it lies
  let here = frame.projectionMatrix * away;
  let off = in.position.xy / frame.viewport.zw * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0) - here.xy / here.w;
  motionClip = vec4f(then.xy + off * then.w, then.zw);
  motionSurface = vec3f(depth, 0.0, 0.0);
  */
  return WindowDepthColor(vec4f(color, 1.0), depth);
}
`;

/** The material of the draw over the whole screen. `fieldUniforms`: those that the field shares among its trees, and its lens in uTreeLod. */
export function portPlantVoxels(material, fieldUniforms) {
  const uniforms = farFloraUniforms(material, fieldUniforms), rest = new THREE.Vector3();
  uniforms.uOriginRest = { get value() { const o = uniforms.uTreeOrigin.value; return rest.set(o.x - Math.fround(o.x), o.y - Math.fround(o.y), o.z - Math.fround(o.z)); } };
  material.name = 'plant voxels';
  material.userData.wgslWorld = {
    code: PLANT_VOXELS_WGSL, adapt: (code, device) => (device.features.has(FEATURE) ? code : code.replace(READ_WGSL, voxelReadWGSL(READ, false))),
    layout: PLANT_VOXELS_LAYOUT, uniforms, attributes: [['position', 'vec3f']],
    // the lists of the view that has just been made of them (VegetationVisibility.prepare)
    buffers: { binding: 1, count: (device) => (device.features.has(FEATURE) ? 6 : 7), of: (world) => world.vegetation?.visibility?.voxels?.buffers },
    phase: 'opaque', castShadow: false,
    state: { depthTest: true, depthWrite: true, cullMode: 'none', blend: 'none' },
  };
  return material;
}
