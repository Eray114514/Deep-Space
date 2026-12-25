// One account of the light in a wood, for everything that stands in it: the
// ground and its litter, grass, ferns, shrubs, stones, trunks and the crowns.
//
// `roof` is how closed the canopy is over a place, 0..1. Whoever asks reads it
// from the same two charts: the planting atlas (canopy-atlas.js) for the stand
// around the place and, within some fifty metres of the walker, the crowns
// right above it (grove.js).
//
// Three kinds of light come down through a roof. Sky, by the gaps between the
// crowns, greened by the leaves it brushes on its way. Sunlight that soaked
// through leaves, yellow-green, from every side. And the sun itself, in
// patches, which the shadow maps draw as far as they can tell a gap.
import * as THREE from 'three';
import { woodlandView } from './woodland-view.js';

// What a closed roof takes of the sky. A light meter on the floor of a dense
// wood reads a few hundredths of the open; but an eye in there opens until
// bark and litter show, and one exposure has to do for the wood and the meadow
// beside it.
const SKY_LOSS = [0.65, 0.60, 0.74];
// Light out of the leaves, as a share of the sun above them. A high sun lights
// the top of the roof and comes down through it onto whatever faces up; a low
// one shines in under the crowns and finds the stems standing square to it, and
// most of what gets that far still comes from where the sun is: lit alike from
// every side, trunks looked caught by a flash.
const GLOW = [0.95, 1.0, 0.50], GLOW_HIGH = 0.034, GLOW_LOW = 0.062;
// The share of the sun that comes down through a closed roof. Close by, the
// shadow maps draw the gaps, and all that is missing is the width of the sun:
// a gap smaller than its disc throws a soft dim patch, not a bright one. Far
// off nothing draws them, and this is all the sun there is.
const FLECKS_NEAR = 0.72, FLECKS = 0.16, FLECKS_RUN = [110, 380];
// The trunks of a wood are seen along it, through roof after roof, and stand up
// against its darkest part. What the maps still let through there, a crown being
// a few hundred cards to them, lit the hundredth trunk like the first: a fence of
// pale posts. So among trunks the maps are believed no further than this.
const STEMS_RUN = [45, 180];
// A tree hides the sky from its own foot even where it stands alone: so much of
// the roof is the crown right above, the rest is the stand.
const OWN_CROWN = 0.42;
// Crown area over ground in the atlas at which a stand begins to count, and is closed.
const STAND_OPEN = 0.07, STAND_CLOSED = 0.60;

// The same for what is lit from the processor: what a roof leaves of the open
// sky, a share for each channel.
export const skyUnder = (roof) => SKY_LOSS.map((loss) => 1 - loss * roof);

const f = (x) => x.toFixed(4), v3 = (a) => `vec3f(${a.map(f).join(', ')})`;
const felled = woodlandView === 'open' ? ' * 0.0' : '';

export const WOOD_LIGHT_WGSL = /* wgsl */`
struct WoodLight {
  sky: vec3f,      // what is left of the light of the open sky
  leaves: vec3f,   // times the colour of the sun: the light out of the leaves
}
// how much of a roof is still over a height in it (ht: 0 the ground, 1 the tops)
fn roofOver(roof: f32, ht: f32) -> f32 {
  let above = 1.0 - smoothstep(0.12, 0.88, ht);
  return roof * above * sqrt(above);
}
// the light out of the leaves of a closed roof on a surface (facing, sunUp: how far it and the sun stand toward the zenith,
// toward: how far it faces the sun)
fn leafGlowToward(facing: f32, sunUp: f32, toward: f32) -> f32 {
  return mix(${f(GLOW_LOW)} * (1.0 - 0.55 * abs(facing)) * (0.30 + 0.70 * saturate(0.35 + 0.65 * toward)), ${f(GLOW_HIGH)} * (0.62 + 0.38 * facing) * (1.0 + 0.6 * toward * (1.0 - abs(facing))), smoothstep(0.08, 0.62, sunUp))
    * smoothstep(-0.05, 0.03, sunUp);
}
fn leafGlow(facing: f32, sunUp: f32) -> f32 { return leafGlowToward(facing, sunUp, 0.2); }
fn woodLight(over: f32, glow: f32) -> WoodLight {
  return WoodLight(vec3f(1.0) - ${v3(SKY_LOSS)} * over, ${v3(GLOW)} * (over * glow));
}
// what is left of the sun itself, by how far the shadow maps have stopped telling the gaps from the crowns
fn woodSun(over: f32, run: f32) -> f32 { return 1.0 - over * mix(${f(1 - FLECKS_NEAR)}, ${f(1 - FLECKS)}, run); }
fn flecksRun(away: f32) -> f32 { return smoothstep(${FLECKS_RUN.map(f).join(', ')}, away); }
fn stemsRun(away: f32) -> f32 { return smoothstep(${STEMS_RUN.map(f).join(', ')}, away); }
fn standRoof(stand: f32) -> f32 { return smoothstep(${f(STAND_OPEN)}, ${f(STAND_CLOSED)}, stand)${felled}; }
// crown: the leaves right above the place, near: how far that is known
fn woodRoof(stand: f32, crown: f32, near: f32) -> f32 { return mix(stand, crown, ${f(OWN_CROWN)} * near)${felled}; }
`;

// The two charts, for a shader that has only a place to go by: `fromEye`, in
// planet axes. `otherwise` stands in for the atlas where there is none.
// u: the uniform block that holds WOOD_CHART_LAYOUT; then the names of the maps.
export const woodChartWGSL = (u, stand = 'woodStand', sampler = 'woodSampler', bed = 'woodBed') => /* wgsl */`
fn woodStandAt(fromEye: vec3f, otherwise: f32) -> f32 {
  if (${u}.uWoodStand.x <= 0.0) { return otherwise; }
  let p = vec4f(fromEye, 1.0);
  let at = vec2f(dot(${u}.uWoodStandU, p), dot(${u}.uWoodStandV, p));
  let known = ${u}.uWoodStand.x * (1.0 - smoothstep(0.80, 0.98, length(at - 0.5) * ${u}.uWoodStand.y));
  return mix(otherwise, standRoof(textureSampleLevel(${stand}, ${sampler}, at, 0.0).r), known);
}
fn woodRoofAt(fromEye: vec3f, otherwise: f32) -> f32 {
  let stand = woodStandAt(fromEye, otherwise);
  if (${u}.uWoodStand.z <= 0.0) { return stand; }
  // the last quarter of the third square of the shelter chart (scrub-contact.js)
  let p = vec4f(fromEye, 1.0);
  let bed = (vec2f(dot(${u}.uWoodBedU, p), dot(${u}.uWoodBedV, p)) - 0.5) * 4.0 + 0.25;
  let near = 1.0 - smoothstep(0.170, 0.246, max(abs(bed.x - 0.25), abs(bed.y - 0.25)));
  if (near <= 0.0) { return stand; }
  return woodRoof(stand, textureSampleLevel(${bed}, ${sampler}, vec2f(bed.x + 0.5, (bed.y + 2.5) / 3.0), 0.0).r, near);
}
`;
// Whether the sun reaches the leaves over a place at all, or a mountain stands
// before it: the outermost cascade holds nothing but the lie of the land
// (world-shadow.js). shadowCoord: the place as the cascades take it.
export const WOOD_SUN_WGSL = /* wgsl */`
fn sunOnRoof(shadowCoord: vec4f) -> f32 {
  if (lights.cascadeCount == 0u) { return 1.0; }
  let layer = lights.cascadeCount - 1u;
  let land = lights.cascadeParams[layer];   // y metres to a texel, z depth to a metre, w weight
  let at = (lights.cascadeMatrices[layer] * shadowCoord).xyz;
  if (land.y < 6.0 || any(at < vec3f(0.0)) || any(at > vec3f(1.0))) { return 1.0; }
  // The weight fades in over the first degrees of the sun, where the light slides
  // along the ground and stripes it. Crowns stand clear of the ground.
  return mix(1.0, textureSampleCompareLevel(directionalShadowMap, shadowSampler, vec2f(at.x, 1.0 - at.y), i32(layer),
    at.z - (12.0 + 2.0 * land.y) * land.z), min(1.0, 8.0 * land.w));
}
`;
export const WOOD_CHART_LAYOUT = [
  ['uWoodStandU', 'vec4f'], ['uWoodStandV', 'vec4f'], ['uWoodBedU', 'vec4f'], ['uWoodBedV', 'vec4f'],
  // x how far the atlas has come in, y one over its reach across the chart, z whether there is a near chart,
  // w how close the trees about the eye stand: for the first seconds in a place, before its atlas is drawn
  ['uWoodStand', 'vec4f'],
];
export const woodChartBindings = (group, binding) => /* wgsl */`
@group(${group}) @binding(${binding}) var woodStand: texture_2d<f32>;
@group(${group}) @binding(${binding + 1}) var woodSampler: sampler;
@group(${group}) @binding(${binding + 2}) var woodBed: texture_2d<f32>;
`;
export const woodChartTextures = (binding) => [
  { binding, uniform: 'woodStand', kind: '2d', texelData: true, sampler: { binding: binding + 1 } },
  { binding: binding + 2, uniform: 'woodBed', kind: '2d', texelData: true },
];

const blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
blank.minFilter = blank.magFilter = THREE.LinearFilter;
blank.needsUpdate = true;
const AXES = ['uWoodStandU', 'uWoodStandV', 'uWoodBedU', 'uWoodBedV'];
const turned = new THREE.Vector3();
export const woodChartUniforms = () => ({
  ...Object.fromEntries(WOOD_CHART_LAYOUT.map(([name]) => [name, { value: new THREE.Vector4() }])),
  woodStand: { value: blank }, woodBed: { value: blank },
});

// Lay out from an eye, in the planet's frame, the charts that the ground of the
// planet keeps (ground: its wgslWorld). A shader's floats can hold a place from
// there, not from the planet's centre.
export function layWoodCharts(u, ground, eye) {
  const stands = ground?.stands?.map ? ground.stands : null, scrub = ground?.scrub?.grove ? ground.scrub : null;
  const lay = (axis, from) => u[axis].value.copy(from).setW(from.w + turned.copy(from).dot(eye));
  if (stands) {
    lay('uWoodStandU', stands.u);
    lay('uWoodStandV', stands.v);
  }
  if (scrub) scrub.sync(eye, u.uWoodBedU.value, u.uWoodBedV.value);
  u.uWoodStand.value.set(stands ? stands.range.x : 0, stands ? 1 / (stands.range.y * stands.range.z) : 0, scrub ? 1 : 0, 0);
  u.woodStand.value = stands?.map ?? blank;
  u.woodBed.value = scrub?.map ?? blank;
}

// The charts of the planet underfoot, once a frame, and how crowded the nearest
// trees grew up. `uniforms` is for what is placed in the planet's axes, `world`
// for what only knows the scene's.
export const woodCharts = {
  uniforms: woodChartUniforms(),
  world: { ...woodChartUniforms(), uWoodUp: { value: new THREE.Vector3(0, 1, 0) } },

  update(planet, eye, crowd = 0) {
    const { uniforms: u, world: w } = this;
    layWoodCharts(u, planet?.terrainMaterial?.userData?.wgslWorld, eye);
    u.uWoodStand.value.w = crowd;
    for (const map of ['woodStand', 'woodBed']) w[map].value = u[map].value;
    w.uWoodStand.value.copy(u.uWoodStand.value);
    if (!planet) return;
    const turn = planet.group.quaternion;
    for (const axis of AXES) {
      const { x, y, z } = turned.copy(u[axis].value).applyQuaternion(turn);
      w[axis].value.set(x, y, z, u[axis].value.w);
    }
    w.uWoodUp.value.copy(eye).normalize().applyQuaternion(turn);
  },
};
