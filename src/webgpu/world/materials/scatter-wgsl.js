import { GREAT_LEAF_WGSL } from './great-leaf-wgsl.js';
import { REED_SKIN_WGSL } from './reed-wgsl.js';
import { lightIsolation } from '../../../vegetation/woodland-view.js';
import { weatherFilm } from '../../../weather/precipitation.js';
// Line-for-line WGSL translation of the near-ground scatter materials in
// src/scatter.js: MeshLambertMaterial + applyWindSway(amount > 0,
// foliageLighting = true) for the shrub (`wind-sway-v9-physical-sss-sway-card`:
// atlas map, alphaTest 0.22) and the three grass LODs (`...-sway-leaf`: vertex
// colours only), plus the shrub's customDepthMaterial (MeshDepthMaterial with
// the same patch). Source: the programs WebGL compiles at the ground view,
// preprocessed (test-results/webgpu-world/programs/wind-sway-ground-{13,14,214}.active.*).
// Reuses THREE_LIGHTING_WGSL (../three-chunks-wgsl.js) and the Lambert and
// vegetation-disturbance chunks of ./farflora-wgsl.js, which match the
// compiled scatter code verbatim. Logarithmic depth lines are dropped
// (reversed depth, see ../wgsl-mesh.js).
//
// Translation notes:
// - Every scatter mesh is a THREE.InstancedMesh with instanceColor (scatter.js
//   calls setColorAt on each). Geometry inputs: card = position, normal, uv,
//   color; leaf = position, normal, color, plus the same three attributes for
//   the next shape where a meadow level reduces. The renderer appends instanceMatrix
//   (4 x vec4f) after them and, for `vsColor`, instanceColor as the next
//   location. `vs` (no instance colour) multiplies by 1.0, i.e. the program
//   without USE_INSTANCING_COLOR.
// - The patch's normals are not bent: vNormal comes from the authored normal.
//   vFoliageTip is taken before `transformed *= uGrow` and the wind.
// - DOUBLE_SIDED: three flips the normal by faceDirection, the patch flips it
//   back; both lines are kept.
// - Shadow pass: WebGL draws customDepthMaterial (same patch, map + alphaTest
//   0.22, which r185's WebGLShadowMap.getDepthMaterial overwrites with the
//   visible material's alphaTest: also 0.22). PCFShadowMap stores hardware
//   depth, so the RGBA depth packing is unused; `vs_shadow` / `fs_shadow`
//   repeat the deformation and the alpha test. Grass does not cast
//   (castShadow = false in scatter.js). customDistanceMaterial is only used by
//   point-light shadows, and no point light casts shadows at runtime.
// - uFoliageDay is declared by the patch but never read.
import * as THREE from 'three/webgpu';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { runOnBeforeCompile } from '../patch-uniforms.js';
import { DISTURBANCE_CAP, scarSpan } from '../../../vegetation/disturbance.js';
import { GUST_WGSL } from '../grass-wind.js';
import { SURFACE_INTERACTION_CAP } from '../../../surface-interaction.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';
import { SLOT_SHRUB } from '../../../vegetation/tree-atlas.js';
import { LEAF_STAND_IN_WGSL } from './leaf-stand-in-wgsl.js';
import { LAMBERT_PARS_WGSL } from './farflora-wgsl.js';
import { SHIP_WASH_WGSL } from '../ship-wash-wgsl.js';
import { CARD_HEAD, CARD_MODELS, CARD_ROW } from '../../../plant-cards.js';
import { SILK_WGSL } from '../plume-sward-wgsl.js';
import { BAND_COLOUR_WGSL, BAND_FRAGMENT_WGSL, BAND_VARYINGS_WGSL, BAND_VERTEX_WGSL, BLADE_THROUGH, GRASS_LIE_WGSL, SWARD_BAND_WGSL } from '../sward-band-wgsl.js';
import { LEAF_TABLE_WGSL, buildLeafWGSL, leafMaterial } from './leaf-wgsl.js';
import { HAND_ATTRIBUTES, HAND_FRAGMENT_WGSL, HAND_SHADE_WGSL, HAND_VARYINGS_WGSL, HAND_VERTEX_WGSL } from '../hand-blades-wgsl.js';

const LEAF_SKIN = 0.03;

const struct = (name, layout) => `struct ${name} {\n${layout.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;

const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const SCATTER_LAYOUT = [
  ['uFilm', 'vec4f'],
  ['diffuse', 'vec3f'],
  ['opacity', 'f32'],
  ['emissive', 'vec3f'],
  ['alphaTest', 'f32'],
  ['fog', 'f32'],
  ['mapTransform', 'mat3x3f'],
  ['uTime', 'f32'],
  ['uGrow', 'f32'],
  ['uSway', 'f32'],
  ['uWindFlutterPhase', 'f32'],
  ['uWind', 'vec4f'],
  ['uWindAxis', 'vec3f'],
  ['uWindPhase', 'vec4f'],
  ['uScatterCam', 'vec3f'],
  ['uScatterFade', 'vec2f'],
  ['uScatterBlend', 'vec2f'],
  ['uTuftFill', 'vec4f'],
  ['uFoliageSunDir', 'vec3f'],
  ['uFernEnd', 'f32'],
  ['uCoarse', 'f32'],
  // how much of a mirror the skin of its leaves is, 0 to 1
  ['uGloss', 'f32'],
  // 1 until the pictures of the shrub's sprigs are on the graphics card (tree-atlas.js)
  ['uLeafWait', 'f32'],
  ['uFoliageSunRadiance', 'vec3f'],
  ['uFoliageSkyFill', 'vec3f'],
  ['uScarCount', 'i32'],
  ['uLeafReach', 'vec4f'],
  ...WOOD_CHART_LAYOUT,
  ['uBendPos', `array<vec4f, ${SURFACE_INTERACTION_CAP}>`],
  ['uPressure', `array<vec4f, ${Math.ceil(SURFACE_INTERACTION_CAP / 4)}>`],
  ['uDistPos', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistData', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistFwd', `array<vec4f, ${DISTURBANCE_CAP}>`],
  ['uDistRight', `array<vec4f, ${DISTURBANCE_CAP}>`],
];

const PATCH_UNIFORM_KEYS = [
  'uTime', 'uGrow', 'uSway', 'uWindFlutterPhase', 'uWind', 'uWindAxis', 'uWindPhase',
  'uScatterCam', 'uScatterFade', 'uScatterBlend', 'uFoliageSunDir', 'uFoliageSunRadiance', 'uFoliageSkyFill',
  'uBendPos', 'uBendData', 'uDistPos', 'uDistData', 'uDistFwd', 'uDistRight', 'uWash',
];

const codeCache = new Map();

// The shrub's sprigs as real leaves (leaf-wgsl.js): moved by the same wind and
// the same feet as its cards, lit by the same sun, sky and wood.
const leafShader = (motion) => buildLeafWGSL({
  clock: { time: 'U.uTime', wind: 'U.uWind.z' },
  head: THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('ScatterUniforms', SCATTER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ScatterUniforms;
@group(2) @binding(3) var uDistTerrain: texture_2d<f32>;
${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${woodChartBindings(2, 4)}${woodChartWGSL('U')}
${SHIP_WASH_WGSL}
${motion}`,
  host: /* wgsl */`
fn leafPlace(at: vec3f, s: LeafSprig, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> vec4f {
  let m = mat4x4f(vec4f(im0.xyz, 0.0), vec4f(im1.xyz, 0.0), vec4f(im2.xyz, 0.0), vec4f(im3.xyz, 1.0));
  sprigFoot = vec4f(s.base, s.len); let to = windSway(at, m);
  return select(object.modelViewMatrix * (m * vec4f(to, 1.0)), vec4f(0.0), crushed);
}
fn leafStand(at: vec3f, n: vec3f, t: vec3f, s: LeafSprig, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> LeafStand {
  var out: LeafStand;
  out.place = leafPlace(at, s, im0, im1, im2, im3);
  let size = vec3f(dot(im0.xyz, im0.xyz), dot(im1.xyz, im1.xyz), dot(im2.xyz, im2.xyz));
  out.normal = normalize(object.normalMatrix * (mat3x3f(im0.xyz, im1.xyz, im2.xyz) * (n / size)));
  out.along = normalize(object.normalMatrix * (mat3x3f(im0.xyz, im1.xyz, im2.xyz) * t));
  out.tone = s.tone * vec3f(im1.w, im2.w, im3.w);      // (choose in leaf-sprigs-wgsl.js)
  out.wood = vec2f(woodRoofAt(im3.xyz - U.uScatterCam, U.uWoodStand.w), saturate(at.y * 2.2));
  out.up = normalize(object.normalMatrix * im1.xyz);
  out.out = normalize(object.normalMatrix * (mat3x3f(im0.xyz, im1.xyz, im2.xyz) * s.out));
  if (lights.numDirectionalShadows > 0u) {
    // whichever face the sun is on, the leaf is not in its own shadow
    let lit = out.normal * select(-1.0, 1.0, dot(out.normal, lights.directionalLights[0].direction) > 0.0);
    let off = transformNormalByInverseViewMatrix(lit, frame.viewMatrix) * lights.directionalLightShadows[0].shadowNormalBias;
    let inWorld = object.modelMatrix * vec4f(im3.xyz + mat3x3f(im0.xyz, im1.xyz, im2.xyz) * windSway(at, mat4x4f(im0, im1, im2, im3)), 1.0);
    out.sunAt = lights.directionalShadowMatrix[0] * (inWorld + vec4f(off, 0.0));
  }
  return out;
}
fn leafLight(in: LeafVOut, n: vec3f, pixel: vec2f) -> BladeLight {
  let sun = lights.directionalLights[0];
  let roof = in.uv.z;
  let wood = woodLight(roof, leafGlowToward(dot(n, skyUp), dot(skyUp, sun.direction), dot(n, sun.direction)));
  let through = sun.color * sunOnRoof(in.sunAt) * RECIPROCAL_PI;
  skyShare = wood.sky * RECIPROCAL_PI;
  skyOver = U.uFoliageSkyFill * wood.sky * 0.30 + through * wood.leaves;
  skyUnder = skyOver;
  var light: BladeLight;
  light.l = sun.direction;
  leafShade = leafShadow(in, pixel);
  light.sun = sun.color * RECIPROCAL_PI * leafShade * woodSun(roof, flecksRun(in.place.z));
  light.bounce = through * (1.0 - 0.8 * roof) * saturate(dot(skyUp, sun.direction)) * 0.5;
  return light;
}
fn leafAir(in: LeafVOut, shown: vec3f) -> vec3f { return shown; }`,
});

/** card: shrub (atlas map, alpha test, shadow caster); leaf: grass. */
export function buildScatterWGSL(card, morph = false, fern = false, patchWind = false, sprig = false, leaves = false, band = false, hand = 0, beyond = false) {
  const key = beyond ? 'beyond' : hand ? 'hand' + hand : band ? 'band' : leaves ? 'leaves' : sprig ? 'sprig' : patchWind ? (morph ? 'patchMorph' : 'patch') : fern ? 'fern' : morph ? 'meadow' : card ? 'card' : 'leaf';
  const cached = codeCache.get(key);
  if (cached) return cached;
  const keep = (code) => { codeCache.set(key, code); return code; };

  const uvInput = card ? '\n  @location(2) uv: vec2f,' : '';
  const colorLoc = card ? 3 : 2;
  const m0 = colorLoc + 1 + (morph ? 3 : 0) + (hand ? 1 : 0);
  const targets = morph ? `
  @location(3) lodPosition: vec4f,
  @location(4) lodNormal: vec4f,
  @location(5) lodColor: vec3f,${hand ? '\n  @location(6) bladeSide: vec4f,' : ''}` : '';
  const vertexArgs = hand ? 'handPosition(position, lodPosition, lodNormal.w, im0.w, im1), lodNormal.xyz, lodNormal.w, lodColor' : morph
    ? 'meadowPosition(position, lodPosition, im0.w, im1), mix(normal, lodNormal.xyz, im0.w), lodNormal.w, mix(color, lodColor, im0.w)'
    : card ? 'position, normal, uv, color' : 'position, normal, color';
  const handArgs = (tint) => `, handPosition(position, lodPosition, lodNormal.w, im0.w, im1), normal, bladeSide, color, lodNormal.w, mat4x4f(im0, im1, im2, im3), ${tint})`;
  const matrixInputs = [0, 1, 2, 3].map((i) => `  @location(${m0 + i}) im${i}: vec4f,`).join('\n');
  const vertexIndex = sprig ? '  @builtin(vertex_index) vertex: u32,\n' : '';
  const returns = sprig ? 'sprigFoot = cardFoot(vertex); var out = ' : hand ? 'return handLeaf(' : 'return ';
  const ends = hand ? '' : sprig ? '\n  if (crushed || cardIsLeaves(vertex, mat4x4f(im0, im1, im2, vec4f(im3.xyz, 1.0)))) { out.position = vec4f(0.0); }\n  return out;' : '';
  const uvParam = card ? 'uv: vec2f, ' : morph ? 'leafCode: f32, ' : '';

  // what the wind, a ship and passing feet do to a plant: its cards and its real leaves alike
  const swayed = beyond ? 'cardSway' : 'U.uSway';
  const motionCode = /* wgsl */`${beyond ? '\nvar<private> cardSway: f32;' : ''}
// What the ship does to this plant (ship-wash-wgsl.js), once windSway has asked.
var<private> washed: ShipWash;
// The foot of the sprig a vertex belongs to and how long that is, in the plant's own measure; 0 where it
// has none. A sprig goes where its foot goes, all of it: moved corner by corner, each to the room
// there is just there, its leaves were drawn out to ribbons at the edge of a hull.
var<private> sprigFoot: vec4f;
var<private> crushed: bool;   // no room for it: the hull or the ramp stands on that place

// Laid over by it. Nothing is squashed: a stem bows along its length, and what a hull
// leaves no room for goes out sideways. Normals stay as authored, or a bowed blade would
// shade black. rest: where the vertex stands in still air, in metres of the plant's own axes.
fn shipBend(position: vec3f, rest: vec3f, m: mat4x4f, r: f32) -> vec3f {
  let w = washed;
  if (!washTouches(w) || position.y <= 0.0) { return position; }
  let size = max(vec3f(length(m[0].xyz), length(m[1].xyz), length(m[2].xyz)), vec3f(1e-4));
  let rot = mat3x3f(m[0].xyz / size.x, m[1].xyz / size.y, m[2].xyz / size.z);
  let high = position.y * size.y;
  // each stem has a stiffness and a mind of its own
  let own = sin(rest.x * 4.1 + rest.z * 3.3 + r * 6.283); let mind = sin(rest.z * 4.7 - rest.x * 3.7 + r * 11.9);
${card ? `  let tall = 1.25 * size.y;
  let gives = mix(0.62, 0.32, smoothstep(0.5, 2.4, tall)) * (0.30 + 0.70 * smoothstep(0.0, 0.9, high / tall));
  let whip = w.shake * (0.075 * sin(U.uTime * 15.0 + own * 4.0 + r * 40.0) + 0.045 * sin(U.uTime * 27.0 + mind * 5.0 + r * 17.0)) * smoothstep(0.1, 1.0, high / tall);
  // (wood that a hull has stood on does not get up again)
  var over = transpose(rot) * (w.way * (w.lean * gives * (1.0 + 0.18 * own) + whip) + w.aside * (w.bowed * smoothstep(0.7, 1.7, tall) * (0.72 + 0.16 * mind)));
  over.y = 0.0;
  let angle = min(length(over), 1.35); let way = select(vec3f(1.0, 0.0, 0.0), over / max(length(over), 1e-5), angle > 1e-5);`
  : `  let whip = w.shake * (0.13 * sin(U.uTime * 23.0 + own * 3.0 + r * 40.0) + 0.08 * sin(U.uTime * 41.0 + mind * 4.0 + r * 17.0));
  let most = clamp(w.lean * (1.0 + 0.22 * own) + whip, 0.0, 1.5);
  let angle = most * (0.5 + 0.5 * smoothstep(0.0, 0.45, high));
  var along = transpose(rot) * w.way; along.y = 0.0; along /= max(length(along), 1e-5);
  let turn = 0.34 * mind + 0.8 * whip;
  let way = vec3f(along.x * cos(turn) - along.z * sin(turn), 0.0, along.x * sin(turn) + along.z * cos(turn));`}
  var out = way * (sin(angle) * high); var up = cos(angle) * high;
  let astray = 6.283 * fract(r * 5.3 + 0.21 * own + 0.17 * mind); let splay = vec3f(cos(astray), 0.0, sin(astray));
  if (w.press > 0.0) { let left = washRoom(up, mix(9.0, 0.05, sqrt(w.press))); out += splay * (0.8 * (up - left)); up = left; }
  if (w.under > 0.5) {
    let foot = m[3].xyz; let there = shipRoom(foot);
    let past = up - washRoom(up, there);
    out += (transpose(rot) * w.aside * ${card ? '0.62' : '0.45'} + splay * 0.35 + way * (0.5 * saturate(w.lean))) * past;
    // (and there it has what room there is, less what the leaves of a sprig stand up from its foot)
    let room = shipRoom(foot + rot * (vec3f(position.x, 0.0, position.z) * size + out)); let spare = 0.6 * sprigFoot.w * size.y;
    crushed = sprigFoot.w > 0.0 && room < spare + 0.05;
    up = washRoom(up, max(room - spare, 0.03));
  }
  return vec3f(position.x + out.x / size.x, up / size.y, position.z + out.z / size.z);
}

// How much of a plant this level of it shows. A plant drawn at several levels
// of detail changes from one to the next in pieces of its leaves: over a band
// of distance the finer level thins out piece by piece as the coarser fills in,
// so nothing shrinks, grows or jumps.
//   x: come in, 0 not yet .. 1 wholly. The band it comes in over is the
//      instance's own (the bottom row of its matrix, which a rigid placement
//      leaves at zero: no band, wholly in).
//   y: still here, 1 wholly .. 0 gone, over the material's uScatterBlend,
//      over which the coarser of two materials (uCoarse) comes in.
//   z: arriving, 1 just set down in plain sight .. 0 settled.
fn scatterKeep(instanceMatrix: mat4x4f, own: vec3f) -> vec3f {
  let ip = instanceMatrix[3].xyz;
  // uWindPhase.x wraps at 2 pi on render-origin changes. Keep each plant's
  // handover distance fixed when the field recentres under a walking player.
  let grain = fract((ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47 + U.uWindPhase.x) * 0.159154943) - 0.5;
  let sDist = distance(ip, U.uScatterCam);
  var keep = vec3f(1.0, 1.0, clamp(own.z, 0.0, 1.0));
  if (own.y > 0.0) { keep.x = smoothstep(own.x, own.y, sDist + grain * (own.y - own.x) * 0.48); }
  if (U.uScatterBlend.y > 0.0) {
    let over = smoothstep(U.uScatterBlend.x, U.uScatterBlend.y, sDist + grain * (U.uScatterBlend.y - U.uScatterBlend.x) * 0.48);
    if (U.uCoarse > 0.5) { keep.x = over; } else { keep.y = 1.0 - over; }
  }
  return keep;
}

// Interleaved gradient noise: the grain two levels of a plant are exchanged through.
fn scatterGrain(pixel: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715))));
}
${card ? `
// Which piece of a plant goes when. The pieces keep their place on its leaves, and are some pixels
// across: through a grain that belongs to the screen a shrub that is flown past changed every one of
// its pixels with every picture, and glittered. texel: where in the picture; across: texels to a pixel.
fn plantLot(texel: vec2f, across: f32, turn: f32) -> f32 {
  let p = texel / exp2(ceil(log2(max(5.0 * across, 12.0)))); let at = floor(p); let f = smoothstep(vec2f(0.0), vec2f(1.0), p - at);
  let n = mix(mix(scatterGrain(at), scatterGrain(at + vec2f(1.0, 0.0)), f.x), mix(scatterGrain(at + vec2f(0.0, 1.0)), scatterGrain(at + vec2f(1.0)), f.x), f.y);
  return clamp(smoothstep(0.12, 0.88, 0.6 * n + 0.4 * turn), 0.001, 0.999);
}
` : ''}
${fern ? `// Spread young upright fronds between older arching ones. Continuous
// angular lobes keep the two sides of a pinna attached to its stem. Use
// the plant's axes, independent of world rebasing and mesh simplification.
struct Frond { p: vec3f, n: vec3f, age: f32 }
fn fernPose(p: vec3f, n: vec3f, m: mat4x4f) -> Frond {
  let r2 = dot(p.xz, p.xz);
  let dir = p.xz * inverseSqrt(r2 + 0.003);
  let lobes = vec2f(dir.x * dir.x - dir.y * dir.y, 2.0 * dir.x * dir.y);
  let span = max(length(m[0].xyz), 0.001);
  let seed = m[0].xyz / span;
  let seedPlane = vec2f(seed.x - 0.62 * seed.y, seed.z + 0.74 * seed.y);
  // Double the angle in object space so the long fronds of neighbouring
  // plants do not line up when their instance rotations are applied.
  let axis = vec2f(seedPlane.x * seedPlane.x - seedPlane.y * seedPlane.y,
    2.0 * seedPlane.x * seedPlane.y) / (dot(seedPlane, seedPlane) + 0.06);
  // Combine a dominant fan with smaller gaps between sprays. Azimuth
  // alone would rotate the same two equally bent halves on every plant.
  // The axis lengths encode the specimen's growth habit across mesh LODs.
  let shape = length(m[1].xyz) / span;
  let upright = smoothstep(0.60, 1.28, shape);
  let fan = dot(dir, vec2f(axis.y, -axis.x));
  let triples = vec2f(lobes.x * dir.x - lobes.y * dir.y, lobes.x * dir.y + lobes.y * dir.x);
  let spray = dot(triples, axis.yx);
  let phase = mix(dot(lobes, axis), spray, 0.28 + 0.56 * upright);
  let fade = smoothstep(0.44 * U.uFernEnd, U.uFernEnd, distance(m[3].xyz, U.uScatterCam));
  let reach = smoothstep(0.002, 0.145, r2) * (1.0 - fade);
  let age = clamp(1.09 * phase + 0.62 * fan + 0.18 - 0.44 * upright, -1.0, 1.0) * reach;
  let curl = ((lobes.x * axis.y - lobes.y * axis.x) * 0.14 + spray * 0.09) * reach;
  // The middle of a frond arches over, while the oldest tips droop.
  // The deformation and the tint both vanish before the picture handoff.
  let tip = smoothstep(0.095, 0.44, r2);
  let arch = reach * (0.18 - tip * (0.34 - 0.14 * upright));
  let bend = clamp(arch - 0.4 * age, -0.54 * max(p.y, 0.0) * inverseSqrt(r2 + 0.003), 0.51);
  let cosine = 1.0 - 0.5 * bend * bend;
  let radial = dot(p.xz, dir);
  let extension = 1.0 + reach * (0.14 * fan - 0.09 * spray);
  let xz = extension * (p.xz + dir * ((cosine - 1.0) * radial - bend * p.y) + curl * vec2f(-p.z, p.x));
  let nxz = (n.xz + dir * ((cosine - 1.0) * dot(n.xz, dir) - bend * n.y) + curl * vec2f(-n.z, n.x)) / extension;
  return Frond(vec3f(xz.x, cosine * p.y + bend * radial, xz.y),
    vec3f(nxz.x, cosine * n.y + bend * dot(n.xz, dir), nxz.y), age);
}` : ''}

// The applyWindSway begin_vertex block (USE_INSTANCING), shared by the colour
// program and the customDepthMaterial program.
${patchWind ? '' : GUST_WGSL}
// Convert planet-local flow to each randomly yawed plant before bending it.
// The normal, colour and shadow passes must use this same shear.
fn plantWind(m: mat4x4f, gust: vec2f) -> vec2f {
  let axis = vec2f(dot(U.uWindAxis, normalize(m[0].xyz)), dot(U.uWindAxis, normalize(m[2].xyz)));
  return axis * gust.x + vec2f(-axis.y,axis.x) * gust.y;
}
fn windSway(position: vec3f, instanceMatrix: mat4x4f${patchWind ? ', gust: vec2f' : ''}) -> vec3f {
  var transformed = position;
  {
    transformed *= U.uGrow;
    let ip = instanceMatrix[3].xyz;
    let ph = ip.x * 0.61 + ip.y * 0.53 + ip.z * 0.47;
    let own = fract((ph + U.uWindPhase.x) * 0.159154943);
    washed = shipWash(ip, own);
    let h = max(transformed.y, 0.0);
    let k = ${swayed} * h * (U.uWind.z * (1.0 - 0.9 * max(washed.press, washed.shake)));
    ${patchWind ? '' : 'let gust = gustAt(ph, U.uTime, U.uWindPhase, U.uWindFlutterPhase, U.uWind.w);'}
    let along = gust.x${patchWind ? '' : ' + 0.34 * U.uWind.z'};
    let across = gust.y;
    ${card ? 'let flex = k;' : `// Anchor the stem and let the tip lag a gust. All three meadow
    // levels evaluate the same field on the already morphed positions.
    let flex = k * (0.27 + 1.14 * smoothstep(0.0, 0.37, h));`}
    let lean = plantWind(instanceMatrix, vec2f(along, across)) * flex;
    transformed.x += lean.x;
    transformed.z += lean.y;
    var pressure = 0.0;
    for (var i = 0; i < ${SURFACE_INTERACTION_CAP}; i++) {
      let strength = U.uPressure[i / 4][i % 4];
      if (strength <= 0.0) { continue; }
      let d = distance(ip, U.uBendPos[i].xyz);
      pressure = max(pressure, (1.0 - smoothstep(0.0, U.uBendPos[i].w, d)) * strength);
    }
    let tip = smoothstep(0.0, 0.65, max(transformed.y, 0.0));
    transformed.x += sin(ph + U.uWindPhase.x) * pressure * tip * 0.7;
    transformed.z += cos(ph + U.uWindPhase.x) * pressure * tip * 0.7;
    transformed.y *= 1.0 - pressure * tip * 0.68;
    if (sprigFoot.w > 0.0 && washTouches(washed)) {
      let stood = sprigFoot.xyz * U.uGrow; transformed += shipBend(stood, sprigFoot.xyz, instanceMatrix, own) - stood;
    } else { transformed = shipBend(transformed, position, instanceMatrix, own); }
    var scatterScale = 1.0;
    if (U.uScatterFade.y > 0.0) {
      let sDist = distance(ip, U.uScatterCam);
      let sJitter = (fract((ph + U.uWindPhase.x) * 0.271) - 0.5) * (U.uScatterFade.y - U.uScatterFade.x) * 0.48;
      scatterScale = 1.0 - smoothstep(U.uScatterFade.x, U.uScatterFade.y, sDist + sJitter);
    }
    transformed *= scatterScale;
  }
  return transformed;
}
`;
  if (leaves) return keep(leafShader(motionCode));
  const shadowCode = card && !beyond ? /* wgsl */`
struct ShadowVOut {
  @builtin(position) position: vec4f,
  @location(0) vMapUv: vec2f,
}

@vertex fn vs_shadow(
${vertexIndex}  @location(0) position: vec3f,
  @location(2) uv: vec2f,
${matrixInputs}
) -> ShadowVOut {
  let instanceMatrix = mat4x4f(vec4f(im0.xyz, 0.0), vec4f(im1.xyz, 0.0), vec4f(im2.xyz, 0.0), im3);
  var out: ShadowVOut;
  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;
${sprig ? '  sprigFoot = cardFoot(vertex);\n' : ''}  var transformed = windSway(${fern ? 'fernPose(position, vec3f(0.0), instanceMatrix).p' : 'vec3f(position)'}, instanceMatrix);
  // one level of a plant casts its shadow at a time: the one that is more than half there
  let keep = scatterKeep(instanceMatrix, vec3f(im0.w, im1.w, im2.w));
  if (keep.x < 0.5 || keep.y <= 0.5 || keep.z > 0.5) { transformed = vec3f(0.0); }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  out.position = frame.projectionMatrix * mvPosition;
${sprig ? '  if (crushed || (2.0 < U.uLeafReach.y * frame.projectionMatrix[0][0] && cardIsLeaves(vertex, instanceMatrix))) { out.position = vec4f(0.0); }\n' : ''}  return out;
}

@fragment fn fs_shadow(in: ShadowVOut) {
  var diffuseColor = vec4f(1.0);
  let sampledDiffuseColor = ${sprig ? 'sprigTexel(in.vMapUv, 1e3)' : 'textureSample(mapTex, mapSampler, in.vMapUv)'};
  diffuseColor *= sampledDiffuseColor;
  if (diffuseColor.a < U.alphaTest) { discard; }
}
` : '';

  const code = THREE_LIGHTING_WGSL + LAMBERT_PARS_WGSL + /* wgsl */`
${struct('ScatterUniforms', SCATTER_LAYOUT)}
@group(2) @binding(0) var<uniform> U: ScatterUniforms;
${card ? `@group(2) @binding(1) var mapTex: texture_2d<f32>;
@group(2) @binding(2) var mapSampler: sampler;` : ''}${sprig ? '\n@group(2) @binding(15) var leafDetail: texture_2d<f32>;\n@group(2) @binding(10) var leafTable: texture_2d<f32>;' : ''}
${beyond ? '@group(2) @binding(10) var cardTable: texture_2d<f32>;\n' : ''}@group(2) @binding(3) var uDistTerrain: texture_2d<f32>;
${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${patchWind ? '' : woodChartBindings(2, 4) + woodChartWGSL('U')}
${SHIP_WASH_WGSL}${patchWind ? SILK_WGSL + GRASS_LIE_WGSL : ''}

${motionCode}

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,
  @location(5) vFoliageTip: f32,
  @location(6) vFoliageViewDir: vec3f,
${card || morph ? '  @location(7) vMapUv: vec2f,' : ''}
  @location(8) vScatterKeep: vec3f,
  // the roof of the wood over the plant, and the share of its leaves' light this side of a leaf sees
  @location(9) vWood: ${patchWind && !band ? 'vec3f' : 'vec2f'},${band ? BAND_VARYINGS_WGSL : hand ? HAND_VARYINGS_WGSL : ''}${card ? '\n  @location(10) vTurn: f32,   // when this corner of it changes levels (plantLot)' : ''}
}

${sprig ? LEAF_TABLE_WGSL + /* wgsl */`
fn cardFoot(vertex: u32) -> vec4f {
  if (U.uLeafReach.x <= 0.0 || f32(vertex) < U.uLeafReach.z || f32(vertex) >= U.uLeafReach.w) { return vec4f(0.0); }
  let s = leafSprig((i32(vertex) - i32(U.uLeafReach.z)) / 6); return vec4f(s.base, s.len);
}
// Whether the leaves this card is the picture of stand here themselves.
fn cardIsLeaves(vertex: u32, m: mat4x4f) -> bool {
  if (U.uLeafReach.x <= 0.0 || f32(vertex) < U.uLeafReach.z || f32(vertex) >= U.uLeafReach.w ||
    distance(m[3].xyz, U.uScatterCam) > U.uLeafReach.x + 3.0 * length(m[1].xyz)) { return false; }
  let s = leafSprig((i32(vertex) - i32(U.uLeafReach.z)) / 6);
  return leafIsReal(distance((m * vec4f(s.base + s.axis * (0.5 * s.len), 1.0)).xyz, U.uScatterCam), s.lot, U.uLeafReach.x);
}
` : ''}${morph ? `// im1.w carries the local wear of this patch. A runner grows in
// sheltered grass, dry stems collect in openings. Neither grows waist-high
// with the main canopy. Their endpoint is always the same point at the root.
fn meadowPosition(p: vec3f, endpoint: vec4f, morph: f32, up: vec4f) -> vec3f {
  if (endpoint.w == 0.0) { return mix(p, endpoint.xyz, morph); }
  if (endpoint.w == 2.0) {
    // The rosette occupies the exposed shelf even where the neighbouring
    // grass is cropped close. Keep its relief independent of grass height.
    let size = mix(0.82, 1.17, up.w);
    let leaf = mix(endpoint.xyz, p, (1.0 - morph) * size);
    return vec3f(leaf.x, leaf.y * (0.89 / max(0.35, length(up.xyz))), leaf.z);
  }
  let wear = select(up.w, 1.0 - up.w, endpoint.w > 0.0);
  let t = abs(endpoint.w);
  let spread = smoothstep(t - 0.16, t + 0.16, wear);
  let local = mix(endpoint.xyz, p, (1.0 - morph) * spread);
  return vec3f(local.x, local.y * (0.72 / max(0.35, length(up.xyz))), local.z);
}` : ''}
${hand ? HAND_VERTEX_WGSL + HAND_SHADE_WGSL : ''}
${patchWind && !band ? /* wgsl */`
// Where silver grass runs out into short grass it stands lower, and few of those plants have come into head: one by one, by
// how tall each is (goes by its width, which it keeps wherever the origin is and at every level).
fn barren(placed: mat4x4f) -> bool { return fract(length(placed[0].xyz) * 191.7) > smoothstep(0.56, 0.86, length(placed[1].xyz)); }
` : ''}
${band ? SWARD_BAND_WGSL + BAND_VERTEX_WGSL : /* wgsl */`fn scatterVertex(position: vec3f, normal: vec3f, ${uvParam}color: vec3f, placed: mat4x4f, instanceColor: vec3f${patchWind ? ', fade: f32' : ''}) -> VOut {
  var out: VOut;
  let instanceMatrix = mat4x4f(vec4f(placed[0].xyz, 0.0), vec4f(placed[1].xyz, 0.0), vec4f(placed[2].xyz, 0.0), ${patchWind ? 'vec4f(placed[3].xyz, 1.0)' : 'placed[3]'});
  out.vScatterKeep = ${card ? 'scatterKeep(instanceMatrix, vec3f(placed[0].w, placed[1].w, placed[2].w))' : patchWind ? 'vec3f(1.0, 1.0, fract(fade))' : 'vec3f(1.0, 1.0, placed[2].w)'};
${card ? '  out.vMapUv = (U.mapTransform * vec3f(uv, 1.0)).xy;\n  out.vTurn = scatterGrain(floor(position.xz * 311.0 + position.y * vec2f(173.0, 97.0)));' : ''}
${morph ? `  let row = floor(leafCode / 256.0);
  out.vMapUv = (vec2f(leafCode - row * 256.0, row) - vec2f(127.0, 1.0)) / 127.0;${patchWind ? `
  // (the heads of the middle level lose their soft edges on the way to the far one)
  if (row > 299.0${hand ? ' && row < 799.0' : ''}) { out.vMapUv.x *= 1.0 - placed[0].w; }` : ''}` : ''}
  out.vColor = vec4f(1.0);
${patchWind ? `  // The heads of silver grass say by a colour below zero that they are silk
  // (procgen/plume-grass.js). It is their own whatever the ground is, times what
  // the plant brings along. In alpha, over 1: how squarely the sun meets their hairs.
  let silk = color.r < 0.0;
  out.vColor = vec4f(abs(color) * select(instanceColor.rgb, vec3f(placed[1].w), silk),
    1.0 + select(0.0, fibreLight(normalize(placed[1].xyz), U.uFoliageSunDir), silk));` : `  out.vColor = vec4f(out.vColor.rgb * color, out.vColor.a);
  out.vColor = vec4f(out.vColor.rgb * instanceColor.rgb, out.vColor.a);`}
${fern ? `  let frond = fernPose(position, normal, instanceMatrix);
  out.vColor *= vec4f(1.0 + vec3f(0.19, -0.14, -0.29) * max(frond.age, 0.0)
    + vec3f(0.15, 0.22, 0.08) * max(-frond.age, 0.0), 1.0);
  let objectNormal = frond.n;` : '  let objectNormal = vec3f(normal);'}
  var transformedNormal = objectNormal;
${patchWind ? `  // Inverse transpose of the local wind shear. Keep the root
  // still while the lit face rolls over with the tip.
  let gust = vec2f(placed[2].w, placed[3].w);
  let lean = plantWind(instanceMatrix, gust)
    * U.uSway * U.uWind.z * (1.41 * smoothstep(0.0,0.37,position.y));
  transformedNormal.y -= dot(lean,objectNormal.xz);` : ''}
  let im = mat3x3f(instanceMatrix[0].xyz, instanceMatrix[1].xyz, instanceMatrix[2].xyz);
${patchWind ? `  // A patch lies along its slope by leaning its sides, not by turning: its
  // tops face the way the ground does, and a hill keeps its light and dark.
  transformedNormal = mat3x3f(cross(im[1], im[2]), cross(im[2], im[0]), cross(im[0], im[1])) * transformedNormal;` : `  transformedNormal /= vec3f(dot(im[0], im[0]), dot(im[1], im[1]), dot(im[2], im[2]));
  transformedNormal = im * transformedNormal;`}
${patchWind ? '  transformedNormal = normalize(transformedNormal) + grassLie(fade, placed) * swardSlant(dot(normalize(placed[1].xyz), U.uFoliageSunDir));\n' : ''}  transformedNormal = object.normalMatrix * transformedNormal;
  out.vNormal = normalize(transformedNormal);
  // (planted by the GPU, a tuft brings the roof along: vegetation-cull-wgsl.js)
  let up = normalize(object.normalMatrix * instanceMatrix[1].xyz);
  out.vWood = ${patchWind ? 'vec3f' : 'vec2f'}(${patchWind ? 'grassRoof(fade)' : 'woodRoofAt(instanceMatrix[3].xyz - U.uScatterCam, U.uWoodStand.w)'},
    leafGlowToward(dot(out.vNormal, up), dot(up, lights.directionalLights[0].direction), dot(out.vNormal, lights.directionalLights[0].direction))${patchWind ? ',\n    position.y * length(placed[1].xyz)' : ''});
  var transformed = ${fern ? 'frond.p' : 'vec3f(position)'};
  out.vFoliageTip = clamp(transformed.y * 2.2, 0.0, 1.0);
${!card ? `  // A low runner can emerge into the sun only a few cm above
  // the soil. Preserve dark roots and share this response across LODs.
  out.vFoliageTip = mix(out.vFoliageTip, smoothstep(0.012, 0.15, transformed.y), 0.43);` : ''}
  transformed = windSway(transformed, instanceMatrix${patchWind ? ', vec2f(placed[2].w, placed[3].w)' : ''});
  if (washed.lean > 0.02) {
    let shows = ${card ? '0.5' : '1.0'} * sin(min(2.0 * washed.lean, 2.2));
    out.vNormal = normalize(out.vNormal - (0.42 * shows) * (object.normalMatrix * washed.way));
    out.vColor = vec4f(out.vColor.rgb * (1.0 + 0.20 * shows), out.vColor.a);
  }
  // a level with no pixel of the plant to show is not drawn at all
  if (out.vScatterKeep.x <= 0.0 || out.vScatterKeep.y <= 0.0 || out.vScatterKeep.z >= 1.0${patchWind ? ' || (silk && (placed[1].w <= 0.0 || barren(placed)))' : ''}) { transformed = vec3f(0.0); }
  var mvPosition = vec4f(transformed, 1.0);
  mvPosition = instanceMatrix * mvPosition;
  mvPosition = object.modelViewMatrix * mvPosition;
  // Far off the terrain is a mesh of wide triangles, and what is rooted on the
  // ground they stand for may lie under one. Bring it forward along the line
  // of sight by what that mesh may be out: it keeps its place on the screen.
  let ahead = 1.0 - 0.02 * smoothstep(70.0, 220.0, -mvPosition.z);
  out.position = frame.projectionMatrix * vec4f(mvPosition.xyz * ahead, 1.0);
  out.vFoliageViewDir = inverseTransformDirection(normalize(-mvPosition.xyz), frame.viewMatrix);
  out.vViewPosition = -mvPosition.xyz;
  var worldPosition = vec4f(transformed, 1.0);
  worldPosition = instanceMatrix * worldPosition;
  worldPosition = object.modelMatrix * worldPosition;
  let shadowWorldNormal = transformNormalByInverseViewMatrix(transformedNormal, frame.viewMatrix);
  if (lights.numDirectionalShadows > 0u) {
    let shadowWorldPosition = worldPosition + vec4f(shadowWorldNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0] * shadowWorldPosition;
  }
  out.vFogDepth = -mvPosition.z;
  return out;
}`}

${beyond ? /* wgsl */`
// A plant beyond the CPU's: so many cards of its model out of the table of plant-cards.js.
// position: which card, and which corner of it. The bottom row of its matrix, as SHOW_PASS in
// distant-ground-plants-wgsl.js writes it: the roof of the wood over it; which model, and how
// far it is from having come in; its colour.
fn cardTexel(i: i32) -> vec4f { return textureLoad(cardTable, vec2i(i % ${CARD_ROW}, i / ${CARD_ROW}), 0); }
@vertex fn vs(@location(0) position: vec3f, @location(1) im0: vec4f, @location(2) im1: vec4f, @location(3) im2: vec4f, @location(4) im3: vec4f) -> VOut {
  let model = i32(floor(im2.w)) * ${CARD_HEAD}; let head = cardTexel(model); let bands = cardTexel(model + 1);
  let placed = mat4x4f(vec4f(im0.xyz, bands.x), vec4f(im1.xyz, bands.y), vec4f(im2.xyz, fract(im2.w) / 0.98), vec4f(im3.xyz, 1.0));
  var gone = position.x >= head.y; var over = 0.0;
  if (bands.w > 0.0) { over = scatterKeep(placed, vec3f(bands.zw, 0.0)).x; gone = gone || over >= 1.0; }
  if (gone || scatterKeep(placed, vec3f(bands.xy, 0.0)).x <= 0.0) { var none: VOut; none.position = vec4f(0.0); return none; }
  let o = ${CARD_MODELS * CARD_HEAD} + (i32(head.x) + i32(position.x)) * 8 + i32(position.y) * 2; let place = cardTexel(o); let face = cardTexel(o + 1);
  let blue = floor(im3.w / 65536.0); let green = floor((im3.w - 65536.0 * blue) / 256.0); cardSway = head.z;
  var out = scatterVertex(place.xyz, face.xyz, vec2f(place.w, face.w), cardTexel(model + 2).rgb, placed, vec3f(im3.w - 65536.0 * blue - 256.0 * green, green, blue) / 127.5);
  out.vScatterKeep.y = 1.0 - over; out.vWood.x = woodRoofAt(im3.xyz - U.uScatterCam, im0.w); return out;
}` : /* wgsl */`@vertex fn vs(
${vertexIndex}  @location(0) position: vec3f,
  @location(1) normal: vec3f,${uvInput}
  @location(${colorLoc}) color: vec${hand ? 4 : 3}f,${targets}
${matrixInputs}
) -> VOut {
  ${returns}scatterVertex(${vertexArgs}, mat4x4f(im0, im1, im2, im3), vec3f(1.0)${patchWind ? ', 0.0' : ''})${hand ? handArgs('vec3f(1.0)') : ''};${ends}
}

@vertex fn vsColor(
${vertexIndex}  @location(0) position: vec3f,
  @location(1) normal: vec3f,${uvInput}
  @location(${colorLoc}) color: vec${hand ? 4 : 3}f,${targets}
${matrixInputs}
  @location(${m0 + 4}) instanceColor: ${patchWind ? 'vec4f' : 'vec3f'},
) -> VOut {
  ${returns}scatterVertex(${vertexArgs}, mat4x4f(im0, im1, im2, im3), ${patchWind ? 'instanceColor.rgb, instanceColor.a' : 'instanceColor'})${hand ? handArgs('instanceColor.rgb') : ''};${ends}
}`}

${sprig ? REED_SKIN_WGSL + GREAT_LEAF_WGSL : ''}${sprig ? `${LEAF_STAND_IN_WGSL}
// The sprig's own picture, or, until that has come, what stands in for it.
fn sprigTexel(uv: vec2f, away: f32) -> vec4f {
  if (U.uLeafWait > 0.5) {
    let leaves = standIn(uv);
    return vec4f(leaves.rgb, leaves.a * smoothstep(1.5, 3.0, away));
  }
  return textureSample(mapTex, mapSampler, uv);
}
@diagnostic(off, derivative_uniformity)
` : ''}${band ? '@diagnostic(off, derivative_uniformity) ' : ''}@fragment fn fs(in: VOut) -> @location(0) vec4f {${band ? BAND_FRAGMENT_WGSL : ''}
${sprig ? `  // (derivatives come before the first discard)
  let sprigUv = vec2f(2.0 * in.vMapUv.x - 1.0, in.vMapUv.y);
  let sprigX = dpdx(sprigUv);
  let sprigY = dpdy(sprigUv);
  let sprigPx = dpdx(-in.vViewPosition);
  let sprigPy = dpdy(-in.vViewPosition);` : ''}
${fern ? `  let uvX = dpdx(in.vMapUv);
  let uvY = dpdy(in.vMapUv);` : ''}
${card ? /* wgsl */`  let lotTexel = in.vMapUv * vec2f(textureDimensions(mapTex));
  let lotAcross = max(length(dpdx(lotTexel)), length(dpdy(lotTexel)));
  if (in.vScatterKeep.x < 1.0 || in.vScatterKeep.y < 1.0 || in.vScatterKeep.z > 0.0) {
    let lot = plantLot(lotTexel, lotAcross, in.vTurn);
    if (lot >= in.vScatterKeep.y || lot < 1.0 - in.vScatterKeep.x || 1.0 - lot < in.vScatterKeep.z) { discard; }
  }` : hand === 1 ? '' : /* wgsl */`  if (in.vScatterKeep.x < 1.0 || in.vScatterKeep.y < 1.0 || in.vScatterKeep.z > 0.0) {
    let grain = scatterGrain(floor(in.position.xy));
    if (grain >= in.vScatterKeep.y || grain < 1.0 - in.vScatterKeep.x
      || scatterGrain(floor(in.position.xy) + vec2f(37.0, 17.0)) < in.vScatterKeep.z) { discard; }
  }`}
  var diffuseColor = vec4f(U.diffuse, U.opacity);
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  let totalEmissiveRadiance = U.emissive;
${card ? `  ${sprig ? 'var' : 'let'} sampledDiffuseColor = ${sprig ? 'sprigTexel(in.vMapUv, length(in.vViewPosition))' : 'textureSample(mapTex, mapSampler, in.vMapUv)'};
  ${sprig ? 'let reed = reedOf(in.vMapUv, 0.5 * vec2f(sprigX.x, sprigY.x), vec2f(sprigX.y, sprigY.y), sampledDiffuseColor, diffuseColor.rgb * in.vColor.rgb);\n  sampledDiffuseColor = reed.texel;\n  let great = greatLeafOf(in.vMapUv, 0.5 * vec2f(sprigX.x, sprigY.x), vec2f(sprigX.y, sprigY.y), diffuseColor.rgb * in.vColor.rgb, select(1.0, 0.0, dot(in.vNormal, in.vViewPosition) > 0.0));\n  if (great.free < 0.0) { discard; }\n  if (great.kind >= 0) { sampledDiffuseColor = vec4f(great.texel, 1.0); }\n  ' : ''}diffuseColor *= vec4f(mix(sampledDiffuseColor.rgb, U.uTuftFill.rgb, U.uTuftFill.a), sampledDiffuseColor.a);${sprig || fern ? '' : `
  // A white petal stands so far above the leaves round it that the film would keep nothing of it but its
  // outline: its folds and veins are drawn deeper, the more so where it is pressed to its stalk.
  let petal = smoothstep(0.24, 0.40, min(sampledDiffuseColor.r, min(sampledDiffuseColor.g, 1.12 * sampledDiffuseColor.b)));
  diffuseColor = vec4f(diffuseColor.rgb * mix(1.0, 0.70 * pow(max(sampledDiffuseColor.g, 0.50) / 0.66, 2.1), petal), diffuseColor.a);`}` : ''}
  diffuseColor *= in.vColor;${band ? BAND_COLOUR_WGSL : ''}
${patchWind && !band && !hand ? `  var footed = 0.0;
  // (vWood.z: metres over the ground. The last of a blade stands in it, no two pixels to the same depth,
  // and over a few fingers it goes from earth and dead sheath into the leaf)
  if (in.vWood.z < 0.075 && in.vFogDepth < 14.0) {
    let close = 1.0 - smoothstep(7.0, 14.0, in.vFogDepth); if (in.vWood.z < 0.014 * close * scatterGrain(floor(in.position.xy) + vec2f(5.0, 29.0))) { discard; }
    let bury = close * (1.0 - smoothstep(0.004, 0.075, in.vWood.z)); let light = dot(diffuseColor.rgb, vec3f(0.2126, 0.7152, 0.0722));
    diffuseColor = vec4f(mix(diffuseColor.rgb, vec3f(1.42, 1.02, 0.55) * (light * (1.0 + 2.0 * bury)), 0.85 * bury), diffuseColor.a); footed = bury;
  }
` : ''}${morph ? `  // Evaluate fine venation only while resolvable. Measure the footprint
  // before branching so derivatives stay uniform at the leaf silhouette.
  let uv = in.vMapUv;
  let footprint = fwidth(uv);
  ${hand === 2 ? `if (uv.y > 6.25) {
    // a branch of a head within reach, on its way to a strand of the near mesh
    let t = (uv.y * 127.0 - 799.0) / 200.0; let show = -in.vFace.w; let spikes = silkSpikes(uv.x, t, in.vSide.w, footprint * vec2f(1.0, 0.635));
    let old = silkHair(uv.x, t, footprint * vec2f(1.0, 0.635));
    if (mix(old, spikes.x, show) < mix(scatterGrain(floor(in.position.xy) + vec2f(11.0, 43.0)), silkLot(uv.x, t, in.vSide.w), step(0.5, show))) { discard; }
    let tone = mix(vec3f(0.98, 0.80, 0.62) * (0.70 + 0.55 * fract(in.vSide.w * 7.3)), vec3f(1.55, 1.52, 1.46), saturate(spikes.y * 2.5)) * (1.0 - 0.42 * spikes.z);
    diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(mix(0.62, 1.22, smoothstep(0.0, 0.6, abs(uv.x)))), tone, show), diffuseColor.a);
  } else ` : ''}${patchWind && hand !== 1 ? `if (uv.y > 1.2${hand ? ' && uv.y < 2.9' : ''}) {
    // a strand of a head: hairs off a thread, which is the darker for being thick. From farther
    // off it is soft at its edges: a few broad ones stand for all there, and would be a fork
    let whole = smoothstep(7.0, 12.0, in.vFogDepth);
    let hair = mix(silkHair(uv.x, (uv.y * 127.0 - select(199.0, 299.0, uv.y > 2.2)) / 50.0, footprint * vec2f(1.0, 2.54)), saturate(1.25 - 1.15 * abs(uv.x)), whole);
    if (hair < scatterGrain(floor(in.position.xy) + vec2f(11.0, 43.0))) { discard; }
    diffuseColor = vec4f(diffuseColor.rgb * mix(mix(0.62, 1.22, smoothstep(0.0, 0.6, abs(uv.x))), 1.0, whole), diffuseColor.a);
  } else ` : ''}if (uv.y >= 0.0${hand ? ' && uv.y < 1.2' : ''} && in.vFogDepth < 6.0) {
    let x = abs(uv.x);
    let rib = 1.0 - smoothstep(0.015, 0.052 + footprint.x, x);
    let run = uv.y * 6.8 - x * (1.43 - 0.52 * uv.y) - x * x * 0.26;
    let vein = 1.0 - smoothstep(0.012, 0.095, abs(fract(run + 0.5) - 0.5));
    let detail = 1.0 - smoothstep(2.2, 6.0, in.vFogDepth);
    let mid = rib * (1.0 - smoothstep(0.08, 0.48, footprint.x));
    let side = vein * (1.0 - smoothstep(0.018, 0.09, footprint.y)) * (1.0 - x);
    let tint = vec3f(0.83, 0.91, 0.86) + vec3f(0.40, 0.35, 0.19) * (mid + 0.55 * side)
      + vec3f(0.28, 0.19, 0.10) * smoothstep(0.63, 1.0, x);
    diffuseColor = vec4f(diffuseColor.rgb * mix(vec3f(1.0), tint, detail), diffuseColor.a);
  }` : ''}
${card && !sprig ? `  // What is finer than a texel shows as so many pixels of it, not as nothing or as a sheet without
  // a gap in it: which, goes with the place in the picture, so that they stay where they are on the plant
  let texel = in.vMapUv * vec2f(textureDimensions(mapTex)); let across = max(length(dpdx(texel)), length(dpdy(texel)));
  let dice = 0.04 + 0.92 * scatterGrain(floor(texel / exp2(floor(log2(max(across, 1.0))))));
  if (diffuseColor.a < ${beyond ? 'dice' : 'mix(U.alphaTest, dice, smoothstep(1.6, 3.6, across))'}) { discard; }`
  : card ? '  if (diffuseColor.a < U.alphaTest) { discard; }' : ''}
${fern ? `  // Local contrast follows the actual pinnae and ribs in the scan.
  // Discard the wide sample near gaps so it cannot draw a bright outline.
  let resolved = 1.0 - smoothstep(2.4, 7.5, length(in.vViewPosition));
  var ridge = 0.0;
  if (resolved > 0.0) {
    let wide = textureSampleGrad(mapTex, mapSampler, in.vMapUv, uvX * 4.0, uvY * 4.0);
    let delta = (sampledDiffuseColor.g - wide.g) / max(0.038, wide.g);
    ridge = clamp(delta, -0.55, 0.64) * smoothstep(0.45, 0.9, wide.a) * resolved;
    diffuseColor = vec4f(diffuseColor.rgb * (1.0 + ridge * 0.71), diffuseColor.a);
  }` : ''}
  var specularStrength: f32;
  specularStrength = 1.0;
  // Both sides use the same bent normal for the broad diffuse lobe. A
  // frond turning edge-on must not switch which side sees the sky.
  ${sprig ? 'var' : 'let'} normal = normalize(in.vNormal${band ? ' + in.vBandSide.xyz * clamp(-0.35 * seen.tilt, -0.6, 0.6) + 0.30 * normalize(in.vViewPosition)' : ''});
${sprig ? `  // Each leaf of the scan turns its own way and lets its own share through,
  // as on the trees (fs in farflora-wgsl.js).
  var translucent = 1.0;
  let focus = (1.0 - smoothstep(8.0, 29.0, in.vFogDepth)) * (1.0 - smoothstep(0.005, 0.023, max(length(sprigX), length(sprigY)))) * step(0.5, in.vMapUv.x);
  if (focus > 0.0) {
    let leaf = textureSampleGrad(leafDetail, mapSampler, sprigUv, sprigX, sprigY);
    let tx = sprigPx * sprigY.y - sprigPy * sprigX.y;
    let ty = sprigPy * sprigX.x - sprigPx * sprigY.x;
    let hand = sign(sprigX.x * sprigY.y - sprigX.y * sprigY.x);
    let slope = 2.0 * leaf.rg - vec2f(leaf.a);
    let tilt = tx * (slope.x * inverseSqrt(max(1e-22, dot(tx, tx)))) + ty * (slope.y * inverseSqrt(max(1e-22, dot(ty, ty))));
    normal = normalize(normal + hand * focus * (tilt - normal * dot(tilt, normal)));
    translucent += focus * (1.52 * leaf.b - leaf.a);
  }
  if (reed.kind > 0) { normal = reedNormal(normal, reed, sprigPx, sprigPy); translucent *= reed.through; }
  if (great.kind >= 0) { normal = greatLeafNormal(normal, great, sprigPx, sprigPy); translucent *= great.through; }` : ''}
  var material: LambertMaterial;
  let moisture = U.uFilm.x * (1.0 - smoothstep(22.0,180.0,in.vFogDepth));
  material.diffuseColor = diffuseColor.rgb * (1.0 - 0.28 * moisture);
  material.specularStrength = specularStrength;

  let geometryPosition = -in.vViewPosition;
  let geometryNormal = normal;
  let geometryViewDir = select(normalize(in.vViewPosition), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let geometryClearcoatNormal = vec3f(0.0);
  let wood = woodLight(in.vWood.x, in.vWood.y);
  var directLight: IncidentLight;
  var sunShadow = 1.0;
  let zenith = lights.hemisphereLights[0].direction; let risen = sunAbove(dot(zenith, lights.directionalLights[0].direction));
  for (var i = 0u; i < lights.numPointLights; i++) {
    let pointLight = lights.pointLights[i];
    directLight = getPointLightInfo(pointLight, geometryPosition);
    directLight.color *= sunsAbove(pointLight, dot(zenith, directLight.direction)) * nearLamp(pointLight, geometryPosition);
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let directionalLight = lights.directionalLights[i];
    directLight = getDirectionalLightInfo(directionalLight);
    if (i < lights.numDirectionalShadows) {
      let directionalLightShadow = lights.directionalLightShadows[0];
      let visibility = select(1.0, getShadow(directionalLightShadow.shadowMapSize, directionalLightShadow.shadowIntensity,
        directionalLightShadow.shadowBias, directionalLightShadow.shadowRadius, in.vDirectionalShadowCoord0, fragCoordGL(in.position)),
        directLight.visible && object.receiveShadow > 0.5) * woodSun(in.vWood.x, flecksRun(in.vFogDepth)) * risen;
      directLight.color *= visibility;
      if (i == 0u) { sunShadow = visibility; }
    }
    RE_Direct_Lambert(directLight, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
  }
${hand ? '  let beside = reflectedLight.directDiffuse - material.diffuseColor * lights.directionalLights[0].color * (RECIPROCAL_PI * sunShadow * saturate(dot(normal, lights.directionalLights[0].direction)));\n' : ''}  let iblIrradiance = vec3f(0.0);
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) {
    irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], geometryNormal);
  }
  irradiance = (irradiance + iblIrradiance) * wood.sky${card && !sprig ? ' * mix(0.6, 1.12, in.vFoliageTip)' : ''};   // (a frond's foot stands in the shade of the rest)
  if (in.vWood.x > 0.01 && lights.numDirectionalLights > 0u) {
    irradiance += lights.directionalLights[0].color * (risen * sunOnRoof(in.vDirectionalShadowCoord0)) * wood.leaves;
  }
  RE_IndirectDiffuse_Lambert(irradiance, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, &reflectedLight);
${card ? `  // A scan is the colour inside a leaf. Its skin turns back a few hundredths of
  // whatever light there is, uncoloured: without that, shade is raw pigment.
  // In a wood that is other leaves, but for the gaps between them: a face that looks up
  // at one is all but white with it, the next one deep green. All of it the blue of the
  // sky would drown a dark leaf, all of it green would lay one tint over everything.
  let under = saturate(in.vWood.x * 1.6);
  let mirror = reflect(-geometryViewDir, normalize(mix(normalize(in.vNormal), normal, 0.3)));   // (the leaf as it lies, not every furrow of it)
  let gap = smoothstep(-0.1, 0.75, dot(mirror, lights.hemisphereLights[0].direction))
    * smoothstep(0.42, 0.78, 0.5 + 0.5 * sin(5.0 * mirror.x + 2.0 * sin(3.7 * mirror.y)) * sin(4.3 * mirror.z + 3.0 * mirror.y));
  let skin = ${LEAF_SKIN} * mix(vec3f(0.90, 0.95, 0.76), mix(vec3f(0.52, 0.66, 0.34), vec3f(1.55, 1.62, 1.42), gap), under);
  reflectedLight.indirectDiffuse += irradiance * (RECIPROCAL_PI * skin);` : ''}
  {
    let fView = normalize(in.vFoliageViewDir);
    let backScatter = pow(clamp(dot(fView, -U.uFoliageSunDir), 0.0, 1.0), 2.4);
    let tipW = mix(0.32, 1.0, ${band ? 'bandTip' : 'in.vFoliageTip'});
    let skyFill = U.uFoliageSkyFill * wood.sky;
    // Match terrain sky-dome indirect fill smoothly across day, twilight, and night
    reflectedLight.indirectDiffuse += ${card ? '(diffuseColor.rgb + skin)' : 'diffuseColor.rgb'} * skyFill * (0.30 * tipW);
    // Shadow-respecting threshold tuned for grazing 4-deg golden hour sunlight
    let directLuma = dot(reflectedLight.directDiffuse, vec3f(0.2126, 0.7152, 0.0722));
    let sunVis = smoothstep(0.0003, 0.010, directLuma);
${card ? `    // Retain the scan's small dark markings. Transmitted sunlight follows
    // canopy visibility even when the viewer is facing into the light.
    let sssTint = diffuseColor.rgb * ${sprig ? 'select(vec3f(1.27, 1.22, 0.68), vec3f(1.10, 1.05, 0.90), reed.kind == 3)' : fern ? 'vec3f(1.27, 1.22, 0.68)' : 'mix(vec3f(1.27, 1.22, 0.68), vec3f(0.95, 0.93, 0.80), petal)'};
    let through = (${sprig ? '0.2' : '0.13'} + 1.08 * backScatter) * tipW * mix(0.6, 1.0, sunVis)${fern ? ' * (1.0 - 0.72 * ridge)' : sprig ? ' * translucent' : ''};
    let localSun = (frame.viewMatrix * vec4f(U.uFoliageSunDir, 0.0)).xyz;
    let h = normalize(geometryViewDir + localSun + vec3f(0.00001));
    let sheen = pow(saturate(dot(normal, h)), 22.0) * saturate(dot(normal, localSun));
    let film = sheen * tipW * (0.018 + 0.104 * moisture + 0.029 * (1.0 - abs(dot(geometryViewDir, normal))));
    reflectedLight.directDiffuse += (sssTint * through + vec3f(film)) * U.uFoliageSunRadiance * sunShadow;${sprig ? `
    if (great.kind >= 0) {
      reflectedLight.directDiffuse += greatLeafShine(great, normalize(in.vNormal), normal, geometryViewDir, localSun, lights.hemisphereLights[0].direction,
        irradiance * RECIPROCAL_PI * mix(vec3f(1.0), vec3f(0.92, 1.0, 0.74), saturate(in.vWood.x * 1.6)), moisture, U.uFoliageSunRadiance * sunShadow);
    }` : beyond || fern ? '' : `
    if (U.uGloss > 0.0) {
      // A hard leaf is waxed: a narrow glint of the sun, the brighter of the sky from the side. What has died is dull.
      let live = U.uGloss * smoothstep(0.95, 1.5, diffuseColor.g / max(diffuseColor.r, 1e-4)) * (1.0 + 0.8 * moisture);
      // (its veins and the tissue swelling between them turn the glint: the picture of the leaf has them, light on dark)
      let px = dpdx(in.vViewPosition); let py = dpdy(in.vViewPosition); let ux = dpdx(in.vMapUv); let uy = dpdy(in.vMapUv);
      let texel = 1.0 / vec2f(textureDimensions(mapTex)); let far = max(texel, 0.7 * vec2f(length(vec2f(ux.x, uy.x)), length(vec2f(ux.y, uy.y)))); let luma = vec3f(0.2126, 0.7152, 0.0722);
      let here = dot(textureSampleGrad(mapTex, mapSampler, in.vMapUv, ux, uy).rgb, luma);
      let rises = vec2f(dot(textureSampleGrad(mapTex, mapSampler, in.vMapUv + vec2f(far.x, 0.0), ux, uy).rgb, luma), dot(textureSampleGrad(mapTex, mapSampler, in.vMapUv + vec2f(0.0, far.y), ux, uy).rgb, luma)) - here;
      let cx = cross(py, normal); let cy = cross(normal, px); let area = dot(px, cx); let over = 1.0 / select(max(area, 1e-10), min(area, -1e-10), area < 0.0);
      let rise = over * ((cx * ux.x + cy * uy.x) * (rises.x / far.x) + (cx * ux.y + cy * uy.y) * (rises.y / far.y)) / max(here, 0.004);
      let bent = normalize(normal + rise * (0.0009 / max(1.0, 0.0009 * length(rise) / 0.30)));
      let skinward = select(-bent, bent, dot(bent, geometryViewDir) > 0.0); let half_ = saturate(dot(skinward, h)); let facing = saturate(dot(skinward, localSun));
      let aside = pow(1.0 - saturate(dot(skinward, geometryViewDir)), 5.0); let open = smoothstep(-0.25, 0.75, dot(reflect(-geometryViewDir, skinward), lights.hemisphereLights[0].direction));
      reflectedLight.directDiffuse += U.uFoliageSunRadiance * sunShadow * (live * facing * saturate(4.0 * facing) * (0.11 * pow(half_, 60.0) + 0.012 * pow(half_, 14.0)));
      reflectedLight.indirectDiffuse += irradiance * RECIPROCAL_PI * mix(vec3f(1.0), vec3f(0.92, 1.0, 0.74), under) * (live * open * (0.010 + 0.13 * aside));
    }`}` :
    `    // a dead blade lets less through than a live one, and does not turn it gold
    let live = smoothstep(0.90, 1.32, diffuseColor.g / max(diffuseColor.r, 1e-4));
    let sssTint = diffuseColor.rgb * ${BLADE_THROUGH};
    let through = sssTint * ((0.17 + 1.38 * backScatter) * tipW);
    reflectedLight.directDiffuse += ${band ? 'select(through, diffuseColor.rgb * silkThrough(dot(fView, -U.uFoliageSunDir)) * (in.vBandHead.y * mix(0.80, 1.45, seen.pale)), bandSilk)' : patchWind ? 'select(through, diffuseColor.rgb * silkThrough(dot(fView, -U.uFoliageSunDir)) * (in.vColor.a - 1.0), in.vColor.a > 1.01)' : 'through'} * U.uFoliageSunRadiance
      * mix(0.56, 1.0, sunVis) * sunShadow;`}
${morph ? `    // Broad glints across the curved shoulders, with a quiet sky
    // reflection on the side turned away from the sun.
    let sun = (frame.viewMatrix * vec4f(U.uFoliageSunDir, 0.0)).xyz;
    let h = normalize(geometryViewDir + sun + vec3f(0.00001));
    let halfDot = saturate(dot(normal, h));
    let q = halfDot * halfDot * halfDot;
    let glint = q * q * q * q * saturate(dot(normal, sun));
    let edge = 1.0 - abs(dot(geometryViewDir, normal));
    let surface = in.vFoliageTip * (1.0 - smoothstep(6.0, 16.0, length(in.vViewPosition)));
    reflectedLight.directDiffuse += U.uFoliageSunRadiance * ((0.009 + 0.084 * moisture) * surface * glint * sunShadow);
    reflectedLight.indirectDiffuse += skyFill * (0.007 * surface * edge * edge);` : ''}
  }
${patchWind && !band && !hand ? `  // (the foot of it lies open to the light that the ground about it has, or it stands there as a black peg)
  if (footed > 0.0) { let first = lights.directionalLights[0]; reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, diffuseColor.rgb * first.color * (RECIPROCAL_PI * sunShadow * saturate(dot(lights.hemisphereLights[0].direction, first.direction))), 0.75 * footed); }
` : ''}${hand ? HAND_FRAGMENT_WGSL : ''}  ${lightIsolation}
  let outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;
  diffuseColor.a = 1.0;
  var fragColor = vec4f(outgoingLight, diffuseColor.a);
  // linearToOutputTexel: identity into the linear HDR frame target.
  if (U.fog > 0.5) {
    fragColor = vec4f(applyFog(fragColor.rgb, in.vFogDepth), fragColor.a);
  }
  return fragColor;
}
${shadowCode}`;

  return keep(code);
}

const identityMat3 = new THREE.Matrix3();

/**
 * Route a scatter MeshLambertMaterial patched by applyWindSway (src/scatter.js
 * shrub and grass LODs) through the WGSL world renderer. The variant follows
 * material.map, exactly like the patch's program key (card / leaf).
 */
export function portScatter(material, beforeBind = null) {
  if (!material?.isMeshLambertMaterial) return material;
  const card = Boolean(material.map);
  // the cards of plants that the graphics card has sown (distant-ground-plants.js): { table }
  const beyond = material.userData.beyond;
  const band = !card && Boolean(material.userData.swardBand);
  // the leaves within reach: 1, or 2 where heads of silver grass are among them. Without
  // those not a pixel of them is discarded, and what they hide is not shaded.
  const hand = card ? 0 : material.userData.handBlades || 0;
  const morph = !card && material.userData.meadowMorph;
  // (a shrub wears the scanned sprigs of the trees: tree-atlas.js)
  const sprig = card && Boolean(material.map.userData.leafDetail);
  const emissive = new THREE.Color();
  const pressure = new Float32Array(4 * Math.ceil(SURFACE_INTERACTION_CAP / 4));
  const uniforms = {
    uFilm: weatherFilm.uFilm,
    uScarCount: { get value() { return scarSpan(uniforms.uDistData?.value); } },
    // Footfall recovery is uniform across all plants, including the previous
    // view used for motion vectors. Only its spatial falloff varies.
    uPressure: { get value() {
      const data = uniforms.uBendData?.value;
      for (let i = 0; i < pressure.length; i++) {
        const d = data?.[i];
        pressure[i] = d?.y ? d.y * Math.exp(-d.x) : 0;
      }
      return pressure;
    } },
    diffuse: { get value() { return material.color; } },
    opacity: { get value() { return material.opacity; } },
    emissive: { get value() { return emissive.copy(material.emissive).multiplyScalar(material.emissiveIntensity); } },
    alphaTest: { get value() { return material.alphaTest; } },
    uTuftFill: { value: material.userData.tuftFill || new THREE.Vector4(0, 0, 0, 0) },
    uFernEnd: { value: material.userData.fernEnd || 0 },
    uCoarse: { value: material.userData.coarse ? 1 : 0 },
    uGloss: { value: material.userData.gloss || 0 },
    ...woodCharts.uniforms,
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
    uLeafWait: { get value() { return material.map?.userData.waiting?.[material.userData.leafSlot ?? SLOT_SHRUB] ?? 0; } },
    // (leaf-sprigs.js sets both when it has leaves for this plant)
    uLeafReach: { value: new THREE.Vector4(0, 0, 0, 0) },
    leafTable: { value: null },
    ...(beyond ? { cardTable: { get value() { return beyond.table; } }, uCamL: { get value() { return uniforms.uScatterCam?.value ?? material.userData.beyond.eye; } } } : {}),
  };

  material.userData.wgslWorld = {
    patchWind: material.userData.patchWind,
    code: buildScatterWGSL(card, morph, Boolean(material.userData.fernEnd), material.userData.patchWind, sprig, false, band, hand, Boolean(beyond)),
    // Scanned understory uses one plant frame throughout a synchronous
    // cascade draw. Each slice still culls and binds its own instances.
    cascadeInvariant: card && Boolean(beforeBind),
    beforeBind,
    layout: SCATTER_LAYOUT,
    uniforms,
    attributes: beyond ? [['position', 'vec3f']] : card
      ? [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'], ['color', 'vec3f']]
      : [['position', 'vec3f'], ['normal', 'vec3f'], ['color', hand ? 'vec4f' : 'vec3f'],
        ...(morph ? [['lodPosition', 'vec4f'], ['lodNormal', 'vec4f'], ['lodColor', 'vec3f']] : []), ...(hand ? HAND_ATTRIBUTES : [])],
    instanceVertex: 'vs',
    ...(beyond ? {} : { instanceColorVertex: 'vsColor' }),
    textures: card
      ? [
          { binding: 1, uniform: 'map', kind: '2d', sampler: { binding: 2 } },
          { binding: 3, uniform: 'uWash', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
          ...woodChartTextures(4),
          ...(beyond ? [{ binding: 10, uniform: 'cardTable', kind: '2d', sampleType: 'unfilterable-float', texelData: true }] : []),
          ...(sprig ? [{ binding: 15, uniform: 'leafDetail', kind: '2d' },
            { binding: 10, uniform: 'leafTable', kind: '2d', sampleType: 'unfilterable-float', texelData: true }] : []),
        ]
      : [
          { binding: 3, uniform: 'uWash', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
          ...(material.userData.patchWind ? [] : woodChartTextures(4)),
        ],
    // the same plant with the real leaves of its sprigs, for leaf-sprigs.js
    leaves: sprig ? () => leafMaterial(material, buildScatterWGSL(true, false, false, false, true, true), [
      { binding: 3, uniform: 'uWash', kind: '2d', sampleType: 'unfilterable-float', texelData: true }, ...woodChartTextures(4)]) : null,
    phase: 'opaque',
    // Grass meshes set castShadow = false themselves; the shrub casts with
    // its customDepthMaterial's deformation and alpha test.
    castShadow: card && !beyond,
    ...(card && !beyond ? { shadowVertex: 'vs_shadow', shadowEntry: 'fs_shadow', shadowLocations: [0, 2] } : {}),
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
