// Dune grass, and the weed and the wood that the sea has left, from arm's length
// to a kilometre off (src/vegetation/shore-country.js lays them, shore-forms.js
// has the ribbons and the limbs they are made of).
//
// Going away a tuft loses ribbons and those that stay grow wider, so that it
// keeps its cover. The tufts of the finer lattices go in their turn, and those
// that stay spread out over the ground they stood on.
import * as THREE from 'three/webgpu';
import { worldMaterialPort } from '../../registry.js';
import { THREE_LIGHTING_WGSL } from '../three-chunks-wgsl.js';
import { GUST_WGSL } from '../grass-wind.js';
import { lightIsolation } from '../../../vegetation/woodland-view.js';
import { FAR_TINT_WGSL } from '../../../rock-lanes.js';
import { LOST } from '../../../rock-reach.js';
import { SHORE_RINGS } from '../../../vegetation/shore-country.js';
import { barkLibrary } from '../../../vegetation/bark-library.js';
import { WOOD_CHART_LAYOUT, WOOD_LIGHT_WGSL, WOOD_SUN_WGSL, woodChartBindings, woodChartTextures, woodChartWGSL, woodCharts } from '../../../vegetation/understorey-light.js';

const LAYOUT = [
  ['uScatterCam', 'vec3f'], ['uTime', 'f32'],
  ['uWind', 'vec4f'], ['uFilm', 'vec4f'], ['uClear', 'vec4f'],
  ['uWindAxis', 'vec3f'], ['uNow', 'f32'],
  ['uFoliageSunDir', 'vec3f'], ['uLost', 'f32'],
  ['uFoliageSunRadiance', 'vec3f'], ['uFrom', 'f32'],
  ['uFoliageSkyFill', 'vec3f'], ['uShare', 'f32'],
  ['uThere', 'vec3f'], ['uCrowd', 'f32'],
  ['uLift', 'f32'], ['uWood', 'f32'], ['uBroad', 'f32'], ['uFull', 'f32'],
  ...WOOD_CHART_LAYOUT, ['uBarkMean', 'vec3f'],
];
// how many places each lattice of tufts has for one of the widest
const GRASS = SHORE_RINGS.filter(({ shore }) => shore === 'grass'), PLACES = GRASS.map(({ lanes }) => (lanes / GRASS[0].lanes) ** 2);

const code = THREE_LIGHTING_WGSL + GUST_WGSL + /* wgsl */`
struct ShoreUniforms {
  ${LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: ShoreUniforms;
${woodChartBindings(2, 1)}@group(2) @binding(4) var barkColor: texture_2d_array<f32>;
@group(2) @binding(5) var barkSampler: sampler;
@group(2) @binding(6) var barkDetail: texture_2d_array<f32>;
@group(2) @binding(7) var barkDetailSampler: sampler;
${WOOD_LIGHT_WGSL}${WOOD_SUN_WGSL}${woodChartWGSL('U')}
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,                      // a: how green, for the light that comes through
  @location(5) vOpen: vec4f,                       // sun and sky that get in among the blades, how near the tip, and 1 for the shadow on the ground
  @location(6) vGrain: vec4f,                      // of wood: metres along it (below nothing, a broken end) and round it, one number of its own, and 1, or in a swamp 2 and how much of it moss has. Of a leaf: how far along it and across, -1 to 1, and one number of its own
  @location(7) vRound: vec4f,                      // the way round it, or across a ribbon, and half of how wide that is
  @location(8) vUp: vec4f,                         // away from the ground, and how closed the roof of a wood is over it
  @location(9) vGround: vec4f,                     // the ground a ribbon comes out of, and the metres over that
}

${FAR_TINT_WGSL}
fn soilOf(lane: f32) -> vec3f {
  let bits = u32(lane);
  let c = vec3f(f32(bits >> 16u), f32((bits >> 8u) & 255u), f32(bits & 255u)) / 255.0;
  return c * c;
}
// metres of water that stand over the root
fn underOf(lane: f32) -> f32 { return floor((lane - 1.0) / 16384.0) / 1023.0; }
fn slopeOf(lane: f32) -> vec2f {
  let bits = u32(max(lane - 1.0, 0.0));
  return vec2f(f32((bits >> 7u) & 127u) - 63.0, f32(bits & 127u) - 63.0) * 0.02;
}

// Not drawn, but at the place in the picture where it would have been: its
// motion is measured from there in the frame it comes in (temporal-material.js).
fn absent(at: vec4f) -> vec4f {
  let clip = frame.projectionMatrix * (object.modelViewMatrix * at);
  return vec4f(clip.xy, -clip.w, clip.w);
}

// For how many of the tufts round about each of those stands that are left.
fn standsFor(away: f32) -> f32 {
  let reach = max(vec3f(1.0), vec3f(${GRASS.map(({ reach }) => reach.toFixed(1)).join(', ')}) * (U.uLost / ${LOST.toFixed(1)}) * U.uThere);
  let there = 1.0 - smoothstep(0.78 * reach, 0.97 * reach, vec3f(away));
  return ${PLACES.reduce((a, b) => a + b).toFixed(1)} / (1.0 + ${PLACES[1].toFixed(1)} * there.y * there.y + ${PLACES[2].toFixed(1)} * there.z * there.z);
}

fn hashed(v: f32) -> f32 { return fract(sin(v * 12.9898) * 43758.5453); }

fn speck(cell: vec2f) -> f32 {
  let q = vec2u(vec2i(cell) + vec2i(32768));
  var h = (q.x * 0x9e3779b1u) ^ (q.y * 0x85ebca77u);
  h = (h ^ (h >> 15u)) * 0x2c1b3c6du;
  return f32((h ^ (h >> 13u)) & 0xffffu) / 65535.0;
}
// Smooth from cell to cell, and the way it climbs across the grain
fn fibre(at: vec2f) -> vec2f {
  let cell = floor(at);
  let f = at - cell;
  let u = f * f * (3.0 - 2.0 * f);
  let low = mix(speck(cell), speck(cell + vec2f(1.0, 0.0)), u.x);
  let high = mix(speck(cell + vec2f(0.0, 1.0)), speck(cell + 1.0), u.x);
  return vec2f(mix(low, high, u.y), (high - low) * 6.0 * f.y * (1.0 - f.y));
}

// One more layer of old leaves over those there are: x how pale the one on top is, y how far it
// is across that, -0.5 to 0.5, z how open to the light. many of them round a stool, all slanting one way.
fn strawOver(under: vec4f, x: f32, up: f32, many: f32, slant: f32, own: f32, pixel: f32) -> vec4f {
  let at = x * many + slant * up + 1.5 * (fibre(vec2f(x * many * 0.4 + own * 9.0, up * 17.0)).x - 0.5);
  let id = floor(at);
  let key = hashed((id - many * floor(id / many)) * 1.31 + own * 5.0);
  let f = at - id - 0.5;
  let wide = 0.24 + 0.22 * fract(key * 7.0);
  let soft = clamp(many * pixel, 0.03, 0.5);
  // (some are not there, and each ends somewhere)
  let there = f32(fract(key * 31.0) < 0.62) * smoothstep(0.0, 0.10, fract(up * 6.0 + key * 13.0));
  let on = (1.0 - smoothstep(wide - soft, wide + soft, abs(f))) * there;
  let dim = under.z * mix(1.0, 0.55, there * (1.0 - smoothstep(wide, wide + 0.30, abs(f))));   // in the shade of it
  return mix(vec4f(under.xy, dim, 0.0), vec4f(key, f / (2.0 * wide), 1.0 - 0.5 * smoothstep(0.55, 1.0, abs(f) / wide), 0.0), on);
}

fn shoreVertex(p: vec3f, n: vec3f, uv: vec2f, own: vec3f, foot: vec2f, m: mat4x4f, color: vec3f) -> VOut {
  var out: VOut;
  out.vGround = vec4f(0.0, 0.0, 0.0, 1.0);
  let root = m[3].xyz;
  let away = max(distance(root, U.uScatterCam), 0.01);
  let shadowMap = frame.isOrthographic > 0.5;
  let kind = floor(own.x);
  let rank = own.x - kind;
  // (a lattice goes out no further than it is all there: shore-field.js spreadShore)
  let lattice = -m[0].w * ${LOST.toFixed(1)};
  let rim = max(1.0, -m[0].w * U.uLost * select(select(1.0, U.uThere.y, abs(lattice - ${GRASS[1].reach.toFixed(1)}) < 1.0), U.uThere.z, abs(lattice - ${GRASS[2].reach.toFixed(1)}) < 1.0));
  var grown = (1.0 - smoothstep(0.78 * rim, 0.97 * rim, away)) * smoothstep(0.0, 0.8, U.uNow - color.y);
  // (nothing stands under a ship)
  if (U.uClear.w > 0.0) { grown *= smoothstep(0.85, 1.15, distance(root, U.uClear.xyz) / U.uClear.w); }
  let crowd = mix(1.0, standsFor(away), U.uCrowd);
  let keep = min(1.0, U.uFull * crowd / away);
  var some = 1.0 - smoothstep(keep, 1.25 * keep, rank);
  // Further off than this the shadow map is too coarse for a blade, and its shadow is drawn on the sand instead.
  let onSand = select(smoothstep(36.0, 52.0, away), smoothstep(84.0, 108.0, away), U.uWood > 0.5);
  let shade = kind == 3.0;
  let leaflet = kind == 5.0;
  let stool = kind == 6.0;
  let along = select(uv.x, fract(uv.x) / 0.999, leaflet);
  let sheath = kind == 8.0;
  let thatch = kind == 9.0;
  let skirt = kind == 7.0 || sheath || thatch;
  let odd = select(rank, 0.37, leaflet);   // (what is on one stalk moves as one)
  // (a stool is one thing and goes when it is no more than a dot, its old leaves when they are finer than a pixel)
  if (stool) { some = 1.0 - max(smoothstep(105.0, 155.0, away), smoothstep(1.4, 2.6, crowd)); }
  if (skirt) { some = 1.0 - smoothstep(13.0, 24.0, away); }
  if (shade) { some *= onSand; } else if (shadowMap && U.uLift + U.uWood > 0.5) { some *= 1.0 - onSand; }
  if (m[3].w == 0.0) { out.position = vec4f(0.0, 0.0, -1.0, 1.0); return out; }
  if (grown < 0.004 || some < 0.004 || (!shadowMap && away < U.uFrom) || (shadowMap && shade)) { out.position = absent(vec4f(root, 1.0)); return out; }

  let im = mat3x3f(m[0].xyz, m[1].xyz, m[2].xyz);
  let size = vec3f(length(im[0]), length(im[1]), length(im[2]));
  let axes = mat3x3f(im[0] / size.x, im[1] / size.y, im[2] / size.z);
  let slope = slopeOf(m[3].w);
  // one that stands for many spreads out over the ground they stood on
  let fan = 1.0 + 2.2 * (sqrt(crowd) - 1.0);
  var at = root;
  var local = vec3f(p.x + foot.x * (fan - 1.0), p.y, p.z + foot.y * (fan - 1.0)) * size;
  let left = min(U.uShare, min(1.0, 1.125 * keep));
  // (a blade is a few millimetres wide: from further off it is drawn broader, to be seen at all)
  // (a young leaf is flat, and those of marram are rolled up)
  let slim = mix(1.0, mix(/* slim */0.55, 1.0, smoothstep(1.5, 12.0, away)), U.uLift);
  let drawn = select(uv.y * size.x * some * grown * crowd / left * slim, 0.0, stool) / select(1.0, crowd / left, skirt);
  let hair = 1.0 * away / (frame.projectionMatrix[1][1] * frame.viewport.w) * f32(!shadowMap && !skirt && !leaflet && U.uLift > 0.5) * some * grown;
  let half = select(drawn, sign(drawn) * max(abs(drawn), hair), abs(uv.y) > 1e-5);
  // What stands in water has built itself up out of it: its leaves begin at the top of the stool
  // and are as much shorter, and those that hang down lie on the water or the mud.
  let under = underOf(m[3].w);
  let lift = min(under, 0.45 * size.y);
  if (shade) {
    if (lights.numDirectionalLights == 0u) { out.position = absent(vec4f(root, 1.0)); return out; }
    let view = object.modelViewMatrix;
    let sunward = lights.directionalLights[0].direction * mat3x3f(view[0].xyz, view[1].xyz, view[2].xyz) * axes;
    let climb = sunward.y - dot(slope, sunward.xz);
    let flat = length(sunward.xz);
    if (climb < 0.05) { out.position = absent(vec4f(root, 1.0)); return out; }
    let along = -sunward.xz / max(flat, 1e-3);
    let place = local.xz + along * (local.y * grown * min(flat / climb, 4.0)) + vec2f(-along.y, along.x) * half;
    at += axes * vec3f(place.x, dot(slope, place) + 0.04, place.y);
    out.vNormal = normalize(object.normalMatrix * (axes[1] - axes[0] * slope.x - axes[2] * slope.y));
    out.vColor = vec4f(soilOf(m[1].w), 0.0);
    out.vOpen = vec4f(0.0, 0.9, 0.0, 1.0);
  } else if (U.uWood > 0.5) {
    at += axes * (p * size * grown);
    let own2 = hashed(color.x * 0.001 + root.x * 0.37 + root.z * 0.11);
    out.vNormal = normalize(object.normalMatrix * (axes * (n / size)));
    // (a broken end has no way round it, but needs one that is a number)
    out.vRound = vec4f(normalize(object.normalMatrix * (axes * (cross(vec3f(foot.x, sqrt(max(0.0, 1.0 - dot(foot, foot))), foot.y), n) + vec3f(1e-4, 2e-4, -1e-4)))), 1.0);
    out.vGrain = vec4f(own.y * size.x, own.z * size.x, own2, 1.0);
    out.vColor = vec4f(farTint(color.x, color.z), 0.0);
    // (in a swamp: so many metres of it below the water, moss on its back and black to a hand over that)
    if (m[2].w < -0.5) {
      let over = p.y * size.y + m[2].w + 1.0; out.vGrain.w = 2.0 + smoothstep(0.1, 0.8, n.y) * smoothstep(0.03, 0.12, over); out.vColor = vec4f(out.vColor.rgb * mix(0.34, 1.0, smoothstep(0.01, 0.13, over)), 0.0);
    }
    // (sand and its own belly shut the light out from under it)
    let high = saturate(p.y * size.y / 0.30 + 0.5 * max(n.y, 0.0));
    out.vOpen = vec4f(1.0, mix(0.30, 1.0, high), 0.0, 0.0);
  } else {
    let bed = select(0.04 + dot(slope, local.xz), under, under > 0.0); let sinks = under > 0.0 && hashed(rank * 29.0) < 0.5;   // (in water one half of them, the other floats)
    if (stool) { local = vec3f(local.x * some, mix(-0.13, local.y + lift * saturate(1.0 + p.y / 0.10), some), local.z * some); }
    else if (U.uLift > 0.5) {
      local.y = lift + local.y * (1.0 - lift / size.y);
      // (and run on along it for as far as they would have gone down)
      if (along > 0.22 && !sheath) { let lies = bed + 0.003 + 0.016 * hashed(rank * 17.0 + 0.3); if (skirt && !(thatch && sinks)) { let out_ = p.xz - foot; local += vec3f(out_.x, 0.0, out_.y) * (min(max(lies - local.y, 0.0), 0.07) / max(length(out_), 0.02)); } local.y = max(local.y, lies); }
    }
    // (what comes up round the stool comes up from under the water, and what hangs down into it goes under)
    if (skirt && p.y < -0.02 && (along < 0.22 || (thatch && sinks))) { local.y = p.y + max(under, 0.0); }
    let over = local.y - bed;
    if (!stool && under <= 0.0) { out.vGround = vec4f(soilOf(m[1].w), over * select(1.0, 3.0, skirt && !sheath)); }
    local.y = local.y * grown + dot(slope, foot) * fan * size.x;
    at += axes * local;
    // the wind bends a blade most at its tip, and brings the tip down as it does
    let tall = max(p.y * size.y, 0.0);
    if (U.uLift > 0.5 && away < 400.0 && !stool) {
      let gust = gustAt(dot(root, vec3f(0.61, 0.53, 0.47)), U.uTime, vec4f(0.0), odd * 6.0, U.uWind.w);
      let push = (U.uWindAxis * (gust.x + 0.34 * U.uWind.z) + cross(axes[1], U.uWindAxis) * gust.y)
        * (0.62 * U.uWind.z * tall * along * (0.7 + 0.6 * hashed(odd * 97.0)));
      at += push - axes[1] * (0.5 * dot(push, push) / max(tall, 0.05));
    }
    // Ribbons turn their width to the eye before there are too few of them to show some of it whichever way one looks.
    // (a leaflet is as broad upward as it is not along the ground)
    var side = normalize(axes[0] * own.y + axes[2] * own.z + axes[1] * select(0.0, sqrt(max(0.0, 1.0 - own.y * own.y - own.z * own.z)), leaflet));
    var shown = 1.0;
    if (U.uLift > 0.5 && !stool) {
      let facing = normalize(cross(axes[1], at - U.uScatterCam + axes[0] * 0.001));
      let turned = smoothstep(16.0, 60.0, away);
      side = normalize(mix(side, facing * select(-1.0, 1.0, dot(side, facing) >= 0.0), turned));
      shown = mix(1.0, 0.66, turned);   // (standing any way they like they show two thirds of their width)
    }
    // (the stalk of a frond is round: a strip of it on edge would leave the leaflets in the air)
    if (leaflet && uv.x < 1.0) { let broadside = cross(cross(axes * n, side), at - U.uScatterCam); side = broadside * (select(-1.0, 1.0, dot(side, broadside) >= 0.0) / max(length(broadside), 0.00001)); }
    at += side * (half * shown);
    out.vGrain = vec4f(along, half, hashed(rank * 43.0 + 0.7), 0.0);
    out.vRound = vec4f(normalize(object.normalMatrix * side), max(abs(half), 1e-5));
    if (leaflet) { out.vGrain.w = -0.05 - 0.04 * floor(uv.x) / 64.0; }

    // ---- its colour, and how much of the light gets down to it
    let tint = farTint(color.x, color.z);
    let dry = saturate(m[2].w);
    let broad = U.uBroad > 0.5;
    let straw = select(vec3f(0.295, 0.228, 0.122), vec3f(0.135, 0.092, 0.028), broad);
    let far = smoothstep(18.0, 80.0, away);
    let mottle = mix(1.0 + select(0.56, 0.24, leaflet) * (hashed(rank * 61.0 + 3.0) - 0.5), 1.0, far);
    var green = 1.0;
    var albedo = tint;
    if (U.uLift > 0.5) {
      let leafy = U.uCrowd < 0.5;
      let dead = select(0.10 + 0.42 * dry, 0.02 + 0.10 * dry, broad);
      let still = select(select(f32(hashed(rank * 131.0 + 1.0) < dead), 1.0, kind > 0.5), 0.0, leaflet);
      let share = mix(still, dead + 0.06, far);
      albedo = mix(tint, straw * (0.7 + 0.3 * dot(tint, vec3f(3.0))), share);
      green = 1.0 - share;
      // pale sheaths at the foot, and tips the wind has burnt
      albedo = mix(albedo, straw * mix(vec3f(0.50, 0.40, 0.34), vec3f(0.9), far), (mix(0.72, 0.50, far) * (1.0 - smoothstep(0.0, 0.22, along)) + 0.30 * smoothstep(0.72, 1.0, along) * (0.4 + dry)) * select(1.0, 0.4, broad));
      if (skirt) { albedo = mix(vec3f(0.098, 0.064, 0.036), vec3f(0.310, 0.236, 0.132), pow(hashed(rank * 211.0 + 5.0), 1.6)) * select(1.0, 0.55, broad || leafy) * select(1.0, 1.45, under <= 0.0); green = 0.0; }
      if (sheath) { albedo = mix(straw * mix(vec3f(0.42, 0.33, 0.27), vec3f(0.80, 0.76, 0.66), hashed(rank * 77.0)), tint * 0.8, smoothstep(0.25, 0.9, along)); green = 0.5 * along; }
      if (kind == 2.0) { albedo = mix(albedo, vec3f(0.42, 0.345, 0.205), smoothstep(0.70, 0.82, along)); }
    } else if (kind > 0.5) {
      albedo = mix(tint, vec3f(0.150, 0.098, 0.058), mix(1.0, 0.3, far));
      green = 0.3;
    }
    out.vColor = vec4f(albedo * mottle, green);
    let high = saturate(p.y / max(0.05, mix(0.10, 0.62, U.uLift)));
    // (and beyond the shadow map the blades still stand in each other's shade)
    out.vOpen = vec4f(mix(0.34, 1.0, high) * (1.0 - 0.26 * onSand * U.uLift), mix(0.38, 1.0, high), along * U.uLift, 0.0);
    if (U.uLift > 0.5) {
      // Close by one sees in among them: black at the heart, and lighter up and outward
      let inside = 1.0 - saturate(length(p.xz) / (0.10 + 0.55 * max(p.y, 0.0)));
      let open = /* open */smoothstep(-0.03, 0.46, p.y + 0.10 - 0.16 * inside);
      out.vOpen = vec4f(mix(vec2f(mix(0.10, 1.06, open), mix(0.12, 1.06, open)), out.vOpen.xy, far), out.vOpen.zw);
      if (skirt && !sheath) { out.vOpen = vec4f(vec2f(mix(select(0.40, 0.62, under <= 0.0), 1.0, smoothstep(0.10, 0.26, length(p.xz)))), 0.5, 0.0); }
      if (thatch) { out.vGrain.w = select(-0.42, -0.38, under > 0.0 && hashed(rank * 29.0) < 0.5); }
      if (sheath) { out.vGrain.w = -0.3; out.vOpen = vec4f(out.vOpen.xy * 0.75, 0.2, 0.0); }
      // wet to a finger's breadth over the water
      if (under > 0.0) { out.vColor = vec4f(out.vColor.rgb * mix(0.34, 1.0, smoothstep(0.008, 0.040 + 0.03 * hashed(rank * 7.0), over)), out.vColor.a); }
    }
    if (stool) {
      out.vGrain = vec4f(along, over, hashed(root.x * 0.37 + root.z * 0.11 + color.x * 0.001), select(-1.0, -2.0, under > 0.0));
      out.vColor = vec4f(soilOf(m[1].w), 0.0);
      out.vOpen = vec4f(vec2f(mix(0.92, 0.20, smoothstep(0.40, 1.1, uv.y))), 0.0, 0.0);
    }
    // A tuft is lit as the round thing it is, each blade a little its own way,
    // and rolled in at its edges.
    let round = vec3f(0.62 * p.x, 0.62 + 0.3 * abs(n.y), 0.62 * p.z) + n * mix(select(0.38, 0.90, leaflet), 0.10, far) * f32(U.uLift > 0.5);
    let edge = side * (sign(uv.y) * mix(0.42, 0.0, far));
    out.vNormal = normalize(object.normalMatrix * (axes * mix(vec3f(n.x * 0.4, 1.0, n.z * 0.4), round, U.uLift) + edge));
    if (stool) { out.vNormal = normalize(object.normalMatrix * (axes * n)); }
  }
  out.vUp = vec4f(normalize(object.normalMatrix * axes[1]), 0.0);
  if (!shadowMap) { out.vUp.w = woodRoofAt(root - U.uScatterCam, U.uWoodStand.w); }
  let mv = object.modelViewMatrix * vec4f(at, 1.0);
  // (the ground far off is drawn too coarsely to hold a small thing: scatter-wgsl.js)
  out.position = frame.projectionMatrix * vec4f(mv.xyz * (1.0 - 0.02 * smoothstep(70.0, 220.0, away) * f32(!shadowMap)), 1.0);
  out.vViewPosition = -mv.xyz;
  out.vFogDepth = -mv.z;
  if (lights.numDirectionalShadows > 0u) {
    let shadowNormal = transformNormalByInverseViewMatrix(out.vNormal, frame.viewMatrix);
    out.vDirectionalShadowCoord0 = lights.directionalShadowMatrix[0]
      * (object.modelMatrix * vec4f(at, 1.0) + vec4f(shadowNormal * lights.directionalLightShadows[0].shadowNormalBias, 0.0));
  }
  return out;
}

@vertex fn vs(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) own: vec3f, @location(4) foot: vec2f,
    @location(5) c0: vec4f, @location(6) c1: vec4f, @location(7) c2: vec4f, @location(8) c3: vec4f, @location(9) color: vec3f) -> VOut {
  return shoreVertex(p, n, uv, own, foot, mat4x4f(c0, c1, c2, c3), color);
}
// The shadow map has no colours, and so not the time a tuft came: it has always stood there.
@vertex fn vsPlain(@location(0) p: vec3f, @location(1) n: vec3f, @location(2) uv: vec2f, @location(3) own: vec3f, @location(4) foot: vec2f,
    @location(5) c0: vec4f, @location(6) c1: vec4f, @location(7) c2: vec4f, @location(8) c3: vec4f) -> VOut {
  return shoreVertex(p, n, uv, own, foot, mat4x4f(c0, c1, c2, c3), vec3f(0.0, -1e6, 0.0));
}

@fragment fn fs(in: VOut) -> @location(0) vec4f {
  var normal = normalize(in.vNormal);
  let view = normalize(in.vViewPosition);
  let round = in.vRound.xyz;
  // How far across a ribbon, -1 to 1. (Both metres, and the one over the other here: a ribbon that
  // tapers is drawn in two triangles, and its rib would run in zigzags through them.)
  let across = clamp(in.vGrain.y / in.vRound.w, -1.0, 1.0);
  let acrossX = dpdx(across);
  let acrossY = dpdy(across);
  let alongX = dpdx(in.vGrain.w);
  let alongY = dpdy(in.vGrain.w);
  let wet = U.uFilm.x * (1.0 - smoothstep(22.0, 180.0, in.vFogDepth));
  // (of the leaves one ribbon of thatch is: how much in the shade the one here is, which it is, and how far across it)
  let thatch = in.vGrain.w < -0.35 && in.vGrain.w > -0.45;
  var lay = vec3f(1.0, 0.36, across);
  var outline = 1.0;   // of a broad leaf: how much of its ribbon is leaf here
  var gnawn = 0.0;
  /* thatch */
  /* cut */
  var albedo = in.vColor.rgb * (1.0 - 0.28 * wet);
  var sheen = 0.0;   // of a leaf's wax
  let leafX = dpdx(in.vGrain.y);
  let leafY = dpdy(in.vGrain.y);
  let grainX = dpdx(in.vGrain.x);
  let grainY = dpdy(in.vGrain.x);
  let fine = max(length(vec2f(grainX, leafX)), length(vec2f(grainY, leafY)));   // metres of wood to a pixel
  var solid = 0.0;
  if (in.vGrain.w < -0.5) {
    // A stool: leaves of many years fallen this way and that over one another, the last of
    // them still pale, black between them and rotten toward the water
    let up = in.vGrain.y;
    let own = in.vGrain.z;
    let pixel = abs(grainX) + abs(grainY);
    var lies = strawOver(vec4f(0.10, 0.0, 0.46, 0.0), in.vGrain.x, up, 139.0, 5.0, own, pixel);
    lies = strawOver(lies, in.vGrain.x, up, 101.0, -26.0, own + 1.7, pixel);
    lies = strawOver(lies, in.vGrain.x, up, 73.0, 31.0, own + 4.1, pixel);
    let hair = fibre(vec2f(in.vGrain.x * 420.0, up * 30.0)).x;
    // (in at the heart they are rotten, and would run together to a star)
    let heart = saturate((0.92 - in.vOpen.x) / 0.72);
    let near = (1.0 - smoothstep(0.004, 0.016, pixel)) * (1.0 - smoothstep(0.25, 0.75, heart));
    let sound = mix(0.36, lies.x, near);
    albedo = mix(vec3f(0.080, 0.054, 0.031), vec3f(0.262, 0.196, 0.112), sound) * (1.0 + 0.5 * (hair - 0.5) * near) * mix(1.0, lies.z, near) * select(1.0, 1.4, in.vGrain.w > -1.5);
    albedo *= mix(1.0, 0.25 + 0.9 * fibre(vec2f(in.vGrain.x * 19.0, heart * 7.0 + 30.0 * own)).x, smoothstep(0.25, 0.75, heart));
    let which = floor(in.vGrain.x * 61.0);
    let mine = hashed(which + own);
    let earth = (1.0 - smoothstep(0.002, 0.040, up + 0.035 * (mine - 0.5) + 0.02 * (hair - 0.5))) * select(0.0, 1.0, in.vGrain.w > -1.5);
    albedo = mix(albedo, in.vColor.rgb, earth);
    let damp = select(0.0, 1.0 - smoothstep(0.010, 0.040 + 0.03 * mine, up), in.vGrain.w < -1.5);
    albedo *= 1.0 - 0.86 * damp;
    normal = normalize(mix(normal + round * (1.2 * lies.y * near), in.vUp.xyz, earth));
    sheen = 0.05 * damp;
    solid = 1.0;
  } else if (in.vGrain.w > 1.5) {
    // In a swamp: old bark (a scan of oak's, a metre of it round and two along) where it
    // still holds, and where it has come away the wood under it, for which the same is
    // drawn out into fibres, split along the grain; moss on its back; and where it was
    // torn across, rotten to the heart.
    let end = in.vGrain.x < -0.5;
    let own = in.vGrain.z;
    let at = vec2f(max(in.vGrain.x, -0.5) + 31.0 * own, in.vGrain.y + 3.0 * own);
    let near = 1.0 - smoothstep(0.003, 0.010, fine);
    let mid = 1.0 - smoothstep(0.014, 0.05, fine);
    let scan = textureSampleGrad(barkColor, barkSampler, vec2f(at.y, 0.5 * at.x), 0, vec2f(leafX, 0.5 * grainX), vec2f(leafY, 0.5 * grainY));
    let lie = textureSampleGrad(barkDetail, barkDetailSampler, vec2f(at.y, 0.5 * at.x), 0, vec2f(leafX, 0.5 * grainX), vec2f(leafY, 0.5 * grainY));
    let fibres = textureSampleGrad(barkColor, barkSampler, vec2f(2.3 * at.y + 0.37 + 0.10 * sin(1.9 * at.x), 0.37 * at.x), 0, vec2f(2.3 * leafX, 0.37 * grainX), vec2f(2.3 * leafY, 0.37 * grainY)).rgb;
    let luma = vec3f(0.2126, 0.7152, 0.0722);
    let mean = max(dot(U.uBarkMean, luma), 1e-3);
    // (it has little left of the red of living bark)
    let husk = mix(vec3f(dot(scan.rgb, luma)), scan.rgb, 0.35) / mean;
    let strands = clamp(mix(vec3f(dot(fibres, luma)), fibres, 0.35) / mean, vec3f(0.25), vec3f(2.2));
    let hold = mix(0.32, 0.50, own);
    let torn = 0.54 * fibre(at * vec2f(0.62, 2.1)).x + 0.26 * fibre(at * vec2f(2.9, 7.7) + 5.1).x + 0.20 * mix(0.5, scan.a, mid);
    let soft = 0.008 + 0.9 * min(fine, 0.2);
    let bark = select(smoothstep(hold - soft, hold + soft, torn), 0.0, end);
    let under = smoothstep(hold - 0.075, hold - 0.010, torn) * (1.0 - bark) * mid;   // in the shade of its edge
    let furrow = 1.0 - smoothstep(0.22, 0.50, scan.a);
    let broad = fibre(at * vec2f(0.9, 17.0) + 7.3);
    let gape = fibre(at * vec2f(0.55, 26.0) + 41.7);
    let crack = smoothstep(0.72, 0.88, gape.x) * mid;
    let stain = fibre(at * vec2f(0.8, 2.3) + 90.0).x;
    let outer = in.vColor.rgb * vec3f(0.82, 0.74, 0.62) * husk * (0.35 + 0.65 * lie.a);
    // (a hair's breadth, for whoever stands over it)
    let hair = fibre(at * vec2f(6.5, 310.0) + 13.0);
    let over = 1.0 - smoothstep(0.0006, 0.0022, fine);
    let bare = in.vColor.rgb * mix(vec3f(1.12, 0.98, 0.80), vec3f(0.84, 0.62, 0.44), stain) * mix(vec3f(1.0), strands, 0.85) * (1.0 + 0.45 * (broad.x - 0.5) * mid + 0.40 * (hair.x - 0.5) * over) * (1.0 - 0.74 * crack);
    // (torn along its grain: threads that stand out of it and the dark between them)
    let spoke = -in.vGrain.x; let thread = fibre(vec2f(spoke * 71.0, in.vGrain.y * 11.0 + 5.0 * own)); let shred = fibre(vec2f(spoke * 19.0 + 3.0, in.vGrain.y * 5.0));
    let raw = (0.42 + 0.72 * mix(0.5, thread.x, mid)) * mix(0.45, 1.25, shred.x);
    let heart = mix(vec3f(0.052, 0.034, 0.022), vec3f(0.098, 0.074, 0.050), fibre(vec2f(in.vGrain.y * 9.0 + 40.0, 7.0 * own)).x) * (0.75 + 0.5 * fibre(vec2f(in.vGrain.y * 52.0, 7.0 * own)).x) * mix(0.10, 1.0, smoothstep(0.03, 0.17, in.vGrain.y));
    albedo = select(mix(bare, outer, bark) * (1.0 - 0.66 * under), heart * raw * dot(in.vColor.rgb, vec3f(5.0)), end) * (1.0 - 0.28 * wet);
    let lip = (smoothstep(hold - 0.05, hold, torn) - smoothstep(hold, hold + 0.05, torn)) * mid;
    let bumps = (lie.rg * 2.0 - 1.0) * (bark * mid);
    if (end) { normal = normalize(normal + 0.8 * (thread.y * mid + 0.6 * shred.y) * normalize(cross(normal, round) + vec3f(1e-4))); }
    if (!end) { normal = normalize(normal + round * (bumps.x - (0.40 * broad.y * mid + 0.9 * gape.y * crack) * (1.0 - bark) - 0.35 * hair.y * over - 0.5 * lip) + normalize(cross(normal, round)) * bumps.y); }
    // (each size of it turned its own way, and the larger pulled about by the lesser, or
    // the squares of the fields are seen)
    let turned = vec2f(0.80 * at.x + 0.60 * at.y, 0.60 * at.x - 0.80 * at.y);
    let aside = vec2f(0.53 * at.x - 0.85 * at.y, 0.85 * at.x + 0.53 * at.y);
    let lump = fibre(turned * 14.0 + 3.0);
    let crumb = fibre(aside * 41.0 + 71.0);
    let pulled = 0.13 * vec2f(lump.x - 0.5, crumb.x - 0.5) * mid;
    // (it lives in the furrows first, and ends in crumbs)
    let rug = select(1.0, 0.18, end) * saturate(in.vGrain.w - 2.0) * smoothstep(0.42, 0.56, 0.34 * fibre((at + pulled) * vec2f(1.7, 4.0) + 17.0).x + 0.20 * fibre((aside + pulled) * 9.0).x + 0.15 * lump.x + 0.13 * mix(0.5, crumb.x, near) + 0.18 * mix(0.5, 1.0 - scan.a, mid) + (0.05 + 0.07 * furrow) * bark);
    // (close by, shoots half a centimetre across that lean every way, light at their tips and dark between)
    let tuft = mix(fibre(turned * 59.0).x, fibre(aside * 170.0).x, 0.55 * over);
    let lean = 4.2 * (lump.x - 0.5) + 2.2 * (crumb.x - 0.5);
    let shoots = fibre(vec2f(at.x + lean * 0.06, at.y) * vec2f(62.0, 190.0) + 7.0);
    let tips = fibre((aside + 0.02 * vec2f(lean, -lean)) * vec2f(230.0, 88.0) + 29.0);
    let nap = near * mix(0.45, 1.15, tuft) * (0.62 * (shoots.x - 0.5) + 0.62 * (tips.x - 0.5));
    albedo = mix(albedo, mix(vec3f(0.024, 0.036, 0.010), vec3f(0.074, 0.085, 0.025), saturate(0.5 + 0.5 * (lump.x - 0.5) + 0.55 * (mix(0.5, tuft, near) - 0.5) + 0.45 * (mix(0.5, crumb.x, near) - 0.5) + 0.6 * (mix(0.5, scan.a, mid) - 0.5) + 0.7 * nap)) * (1.0 + 0.7 * nap) * (1.0 - 0.28 * wet), 0.95 * rug);
    normal = normalize(mix(normal, normalize(in.vNormal) - round * (0.6 * lump.y * mid + 0.7 * crumb.y * near + 0.3 * (shoots.y + tips.y) * near), rug));
  } else if (U.uBroad > 0.5 && in.vGrain.w < 0.5 && in.vOpen.w < 0.5 && !thatch) {
    // A broad leaf: a pale rib, its halves rising from that, and between the veins, which
    // run out from it and forward, the blade bulges a little
    let v = clamp(across / outline, -1.0, 1.0);
    let t = saturate((in.vGrain.x - 0.55) / 0.45);
    let wide = abs(acrossX) + abs(acrossY);
    let near = (1.0 - smoothstep(0.10, 0.50, wide)) * smoothstep(0.0, 0.04, t);
    let rib = 1.0 - smoothstep(0.03, 0.09 + wide, abs(v));
    let run = t * 9.0 - abs(v) * 2.1 + in.vGrain.z;
    let between = fract(run) - 0.5;
    let vein = smoothstep(0.36, 0.48, abs(between));
    let blotch = fibre(vec2f(t * 5.0 + 17.0 * in.vGrain.z, v * 2.3 + 9.0 * in.vGrain.z)).x;
    albedo *= mix(0.78, 1.26, in.vGrain.z) * mix(1.0, 0.80 + 0.40 * blotch, near);
    albedo = mix(albedo, albedo * vec3f(1.75, 1.50, 1.5), near * max(0.40 * vein, 0.95 * rib));
    // (its edge browns first, here and there, and most at the tip)
    let ends = fibre(vec2f(t * 6.0 + 61.0 * in.vGrain.z, sign(v) * 3.0 + 20.0)).x;
    let burnt = near * smoothstep(0.86, 1.02, abs(v) + 0.40 * smoothstep(0.72, 1.0, t) + 0.55 * (ends - 0.62)) * smoothstep(0.40, 0.8, in.vGrain.z);
    albedo = mix(albedo, albedo * vec3f(1.9, 1.35, 0.7), smoothstep(0.0, 0.5, burnt) * 0.7);
    albedo = mix(albedo, vec3f(0.098, 0.060, 0.024), max(smoothstep(0.35, 0.9, burnt), gnawn));
    let lie = normalize(cross(normal, round));
    normal = normalize(normal - round * (sign(v) * (0.34 - 0.30 * abs(v)) * (1.0 - rib) * smoothstep(0.0, 0.04, t)) + lie * (between * 0.32 * near * (1.0 - vein)));
    sheen = 1.0;
  } else if (in.vGrain.w > 0.5) {
    // Bleached to silver: the hard grain stands out in ribs along it, and where
    // it has dried it has long cracks. Broken ends show the rings.
    let ring = select(in.vGrain.y, in.vGrain.y * 2.0, in.vGrain.x < -0.5);
    let at = vec2f(max(in.vGrain.x, -0.5) + 31.0 * in.vGrain.z, ring + 3.0 * in.vGrain.z);
    let ribs = fibre(at * vec2f(1.6, 75.0));
    let broad = fibre(at * vec2f(0.9, 17.0) + 7.3);
    let gape = fibre(at * vec2f(0.55, 26.0) + 41.7);
    let near = 1.0 - smoothstep(0.004, 0.014, fine);
    let mid = 1.0 - smoothstep(0.018, 0.06, fine);
    let crack = smoothstep(0.76, 0.90, gape.x) * mid;
    let stain = fibre(at * vec2f(0.8, 2.3) + 90.0).x;
    albedo *= (1.0 + 0.34 * (ribs.x - 0.5) * near + 0.50 * (broad.x - 0.5) * mid) * (1.0 - 0.72 * crack) * (0.66 + 0.56 * stain);
    albedo = mix(albedo, albedo * vec3f(1.16, 1.0, 0.80), stain * 0.55);
    normal = normalize(normal - round * (0.55 * ribs.y * near + 0.42 * broad.y * mid + 0.9 * gape.y * crack));
  }
  if (thatch) { albedo *= mix(0.52, 1.60, lay.y * sqrt(lay.y)) * lay.x; }
  if (U.uLift > 0.5 && (U.uBroad < 0.5 || thatch) && solid < 0.5 && in.vOpen.w < 0.5) {
    // A narrow blade: folded along a pale rib, so that one half has the light, and lined along
    let v = lay.z;
    let wide = (abs(acrossX) + abs(acrossY)) * select(1.0, 4.0, thatch);
    let near = 1.0 - smoothstep(0.35, 1.0, wide);
    let rib = 1.0 - smoothstep(0.05, 0.16 + wide, abs(v));
    let lines = sin(v * 19.0 + 6.0 * in.vGrain.z) * (1.0 - smoothstep(0.08, 0.28, wide));
    // (three or four sheaths side by side, dark where they meet)
    if (in.vGrain.w < -0.2 && !thatch) { let one = fract(v * 1.7 + in.vGrain.z * 5.0); albedo *= 1.0 - 0.75 * smoothstep(0.24, 0.5, abs(one - 0.5)) * near; }
    albedo *= (1.0 + 0.10 * lines + 0.30 * rib * near - 0.04 * near) * mix(1.0, 0.80 + 0.40 * fibre(vec2f(in.vGrain.x * 9.0 + 31.0 * in.vGrain.z, v * 0.8 + 5.0)).x, near);
    normal = normalize(normal - round * ((select(0.46, 0.16, in.vGrain.w < -0.04 && in.vGrain.w > -0.1) * sign(v) * (1.0 - rib) + 0.42 * v) * near));
  }
  // Where it comes out of dry ground there is some of that on it, in grains
  if (in.vGround.w < 0.05) {
    let grains = 1.0 - smoothstep(0.0008, 0.0025, fine);
    let sandy = 1.0 - saturate(in.vGround.w / 0.034); let grain = mix(0.5, speck(floor(vec2f(in.vGrain.y, in.vGround.w) * 850.0 + 90.0 * in.vGrain.z)), grains);
    let dusted = smoothstep(grain - 0.12, grain + 0.12, 1.25 * sandy * sandy + 0.10 * sandy);
    // (and that is lit as the ground is, not as what stands in among leaves)
    albedo = mix(albedo, in.vGround.rgb * mix(1.0, 0.80 + 0.5 * fract(grain * 7.0), grains) / max(in.vOpen.y, 0.12), dusted); normal = normalize(mix(normal, in.vUp.xyz, 0.85 * dusted));
  }
  // What stands in a wood is lit by what its roof lets down
  var wood = WoodLight(vec3f(1.0), vec3f(0.0));
  let roof = in.vUp.w;
  if (roof > 0.002 && lights.numDirectionalLights > 0u) {
    let sunward = lights.directionalLights[0].direction;
    wood = woodLight(roof, leafGlowToward(dot(normal, in.vUp.xyz), dot(in.vUp.xyz, sunward), dot(normal, sunward)));
    wood.leaves *= sunOnRoof(in.vDirectionalShadowCoord0);
  }
  let gaps = woodSun(roof, flecksRun(in.vFogDepth));
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var i = 0u; i < lights.numPointLights; i++) {
    let light = getPointLightInfo(lights.pointLights[i], -in.vViewPosition);
    reflectedLight.directDiffuse += light.color * (mix(in.vOpen.x, 0.32, in.vOpen.w) * saturate(dot(normal, light.direction))) * BRDF_Lambert(albedo);   // (a second sun gets no further in among the leaves)
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let light = getDirectionalLightInfo(lights.directionalLights[i]);
    var lit = 1.0;
    if (i < lights.numDirectionalShadows) {
      let map0 = lights.directionalLightShadows[0];
      lit = select(1.0, getShadow(map0.shadowMapSize, map0.shadowIntensity, map0.shadowBias, map0.shadowRadius,
        in.vDirectionalShadowCoord0, fragCoordGL(in.position)), object.receiveShadow > 0.5);
    }
    lit *= gaps;
    // (a little of the sun comes round and through a blade onto the sand behind it)
    let sun = light.color * lit * mix(in.vOpen.x, 0.32, in.vOpen.w);
    reflectedLight.directDiffuse += sun * saturate(dot(normal, light.direction)) * BRDF_Lambert(albedo);
    if (sheen > 0.0) { reflectedLight.directSpecular += sun * saturate(dot(normal, light.direction)) * (0.12 * pow(saturate(dot(normal, normalize(light.direction + view))), 58.0)) * sheen; }
    if (i == 0u) {
      // and shines through the blades that stand against it, greener than it falls on them
      let against = pow(saturate(dot(-view, light.direction)), 2.4);
      // (a frond is of many small leaves: each as much as it is turned to the sun, or all of it glows alike)
      let leaflet = in.vGrain.w < -0.04 && in.vGrain.w > -0.1; let turned = select(1.0, 0.36 + 0.95 * abs(dot(normal, light.direction)), leaflet);
      let through = turned * albedo * mix(vec3f(0.80, 0.70, 0.46), select(vec3f(1.55, 1.32, 0.44), vec3f(1.30, 1.24, 0.62), leaflet), in.vColor.a);
      reflectedLight.directDiffuse += through * U.uFoliageSunRadiance * (lit * in.vOpen.x * (1.0 - in.vOpen.w) * (1.0 - solid) * (0.15 + 1.25 * against) * mix(0.32, 1.0, in.vOpen.z));
    }
  }
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], normal); }
  irradiance *= wood.sky;
  if (lights.numDirectionalLights > 0u) { irradiance += lights.directionalLights[0].color * wood.leaves; }
  reflectedLight.indirectDiffuse += irradiance * in.vOpen.y * BRDF_Lambert(albedo)
    + albedo * U.uFoliageSkyFill * wood.sky * (0.30 * mix(0.32, 1.0, in.vOpen.z) * in.vOpen.y * (1.0 - in.vOpen.w) * (1.0 - 0.7 * solid));
  if (sheen > 0.0) { reflectedLight.indirectSpecular += irradiance * RECIPROCAL_PI * in.vOpen.y * (0.008 + 0.09 * pow(1.0 - abs(dot(normal, view)), 5.0)) * sheen; }
  ${lightIsolation}
  return vec4f(applyFog(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + reflectedLight.directSpecular + reflectedLight.indirectSpecular, in.vFogDepth), 1.0);
}
`;

// A ribbon of thatch is two layers of leaves, each a little askew, that end where they like. Only
// the nearest mesh of what stands on a stool has this: a shader that throws points away cannot tell early that it is hidden.
const LAYER = /* wgsl */`
fn thatchLeaf(x: f32, t: f32, own: f32, many: f32, slant: f32, most: f32) -> vec4f {
  let a = x * many + slant * t * (0.4 + 0.6 * t) + 1.5 * (fibre(vec2f(x * 2.1 + own * 37.0, t * 1.9 + own * 11.0)).x - 0.5);
  let id = floor(a); let key = hashed(id * 1.31 + own * 47.0); let two = fract(key * 17.0); let three = fract(key * 71.0);
  let last = 0.46 + most * two;
  let wide = (0.20 + 0.26 * three) * (1.0 - 0.92 * smoothstep(last - 0.45, last, t));
  let f = a - id - 0.5 - (0.5 - wide) * 1.6 * (fract(key * 7.0) - 0.5) - 0.10 * sin(t * 6.0 + key * 30.0);
  return vec4f(f / wide, key, wide, f32(t < last && abs(f) < wide));
}
`;
const THATCH = /* wgsl */`if (thatch) {
    // (fewer and broader ones the further off: finer than a pixel the ribbon would show, square end and all)
    let sown = select(6.2, 4.0, U.uBroad > 0.5); let crowded = 0.5 * sown * (abs(acrossX) + abs(acrossY)); let merged = exp2(-clamp(ceil(log2(max(crowded, 0.001) / 0.42)), 0.0, 2.0)); let many = sown * merged;  let x = 0.5 * across + 0.5; let t = in.vGrain.x; let own = floor(in.vGrain.z * 2048.0 + 0.5) / 2048.0; let aslant = 3.2 * (hashed(own * 91.0) - 0.5);
    let most = 0.50;   // (every one of them is seen to end)
    let front = thatchLeaf(x, t, own, many, aslant, most); let back = thatchLeaf(x + 0.37, t, fract(own * 7.3 + 0.4), many * 0.83, -1.6 * sign(aslant) - 0.5 * aslant, most);
    let grain = crowded * merged;
    if (select(abs(across) - 1.0 + 0.95 * smoothstep(0.30, 1.0, t), 0.5 - front.w - back.w, grain < 0.8) > 0.0) { discard; }
    let far = smoothstep(0.35, 0.8, grain);
    lay = mix(select(vec3f(0.55 - 0.2 * back.z, back.y, back.x), vec3f(1.0, front.y, front.x), front.w > 0.5), vec3f(0.80, 0.36, 0.0), far);
  }`;

// The leaflets of a fern are cut nearly to the rib, into lobes that lean toward the tip. Only a
// fern's shader has this, for the same reason.
const CUT = /* wgsl */`let piece = (-in.vGrain.w - 0.05) / 0.04;
  let lobes = 12.0;
  let step = piece * lobes - 0.9 * abs(across) + select(0.0, 0.5, across > 0.0);
  let round2 = (2.0 * fract(step) - 1.0) / 0.74;
  let wideStep = lobes * (abs(alongX) + abs(alongY)) / 0.04;
  let cutting = 1.0 - smoothstep(0.35, 0.9, wideStep);
  let reach = 0.15 + 0.85 * sqrt(max(0.0, 1.0 - pow(abs(round2), 2.2)));
  if (piece > 0.004 && in.vGrain.w < -0.04 && in.vGrain.w > -0.095 && abs(across) > mix(0.66, reach * (1.0 - 0.14 * hashed(floor(step))), cutting)) { discard; }
  // (each lobe is a little leaf, that bulges)
  if (piece > 0.004 && in.vGrain.w < -0.04 && in.vGrain.w > -0.095) { normal = normalize(normal + normalize(cross(normal, round)) * (0.42 * clamp(round2, -1.0, 1.0) * cutting * smoothstep(0.12, 0.3, abs(across)))); lay.x = mix(1.0, 0.80 + 0.28 * abs(across), cutting); }`;

// A broad leaf is cut to its outline, for its ribbon is seen to have corners: that has eight steps, each
// ending where shore-forms.js `spare` says. Its edge waves, its halves are not alike, and things have eaten of some.
const OUTLINE = /* wgsl */`if (in.vGrain.x > 0.551 && in.vGrain.w > -0.1 && in.vOpen.w < 0.5) {
    let own = floor(in.vGrain.z * 2048.0 + 0.5) / 2048.0; let s = saturate((in.vGrain.x - 0.55) / 0.45); let row = min(floor(s * 8.0), 7.0);
    let chord = mix(select(spoonOf(row / 8.0) + 0.06, 0.056, row < 0.5), spoonOf((row + 1.0) / 8.0) + select(0.06, 0.0, row > 6.5), s * 8.0 - row);
    let part = sign(across) * (fract(own * 7.0) - 0.5);
    outline = clamp(max(spoonOf(s), select(0.0, 0.056, s < 0.5)) * (1.0 + 0.05 * part + 0.022 * sin(s * 21.0 + own * 40.0 + 2.0 * part) + 0.012 * sin(s * 47.0 + own * 90.0 + 5.0 * part)) / chord, 0.02, 1.0);
    let v = across / outline;
    var free = 1.0 - abs(v);
    if (fract(own * 19.0) < 0.32) {
      for (var i = 0; i < 3; i++) {
        let one = hashed(own * 31.0 + f32(i)); let two = hashed(one * 57.0); let size = 0.05 + 0.13 * two * two;
        let off = (vec2f(s, v) - vec2f(0.22 + 0.62 * one, select(1.0, 0.75 * two, i > 0) * select(-1.0, 1.0, fract(one * 9.0) < 0.5))) * vec2f(2.4, 1.0);
        let bite = length(off) - size * (1.0 + 0.22 * sin(3.0 * atan2(off.y, off.x) + one * 20.0));
        free = min(free, bite); gnawn = max(gnawn, 1.0 - smoothstep(0.012, 0.04, bite));
      }
    }
    if (free < 0.0 && s > 0.02) { discard; }
  }`;
const SPOON = /* wgsl */`fn spoonOf(s: f32) -> f32 { let t = saturate((0.45 * s - 0.01) / 0.44); return max(pow(max(sin(3.14159265 * pow(t, 0.8)), 0.0), 0.85), 0.0); }
`;

/**
 * Draw one mesh of a form. `share` is how many of its ribbons that has, `full` within
 * how many metres they are all there, and `from` how far off it begins; `crowd` marks what grows in the three
 * lattices, `lift` what stands up, `wood` the driftwood. `shared` are the
 * uniforms of all of them.
 */
export const portShoreMaterial = worldMaterialPort(function (material, { shared, share, full, from, crowd, lift, wood, broad = false, cut = false, thatch = false, stout = false }) {
  material.userData.wgslWorld = {
    code: (thatch ? code.replace('@fragment fn fs(', () => `${LAYER}@fragment fn fs(`).replace('/* thatch */', () => THATCH) : code).replace('/* cut */', () => (cut ? (broad ? OUTLINE : CUT) : '')).replace('@fragment fn fs(', () => (cut && broad ? SPOON : '') + '@fragment fn fs(').replace('/* slim */0.55', () => (stout ? '0.95' : '0.55')).replace('/* open */', () => (stout ? '0.55 + 0.45 * ' : '')),
    instanceVertex: 'vsPlain',
    instanceColorVertex: 'vs',
    layout: LAYOUT,
    uniforms: { ...shared, ...woodCharts.uniforms, uBarkColor: barkLibrary.color, uBarkDetail: barkLibrary.detail, uBarkMean: { value: barkLibrary.mean.value[0] }, uShare: { value: share }, uFrom: { value: from }, uCrowd: { value: Number(crowd) }, uLift: { value: lift }, uWood: { value: Number(wood) }, uBroad: { value: Number(broad) }, uFull: { value: full } },
    textures: [...woodChartTextures(1), { binding: 4, uniform: 'uBarkColor', kind: 'array', sampler: { binding: 5 } }, { binding: 6, uniform: 'uBarkDetail', kind: 'array', sampler: { binding: 7 } }],
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'], ['own', 'vec3f'], ['foot', 'vec2f']],
    phase: 'opaque',
    state: { cullMode: 'none', depthTest: true, depthWrite: true, blend: 'none' },
  };
  return material;
});
