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
import { FULL } from '../../../vegetation/shore-forms.js';
import { SHORE_RINGS } from '../../../vegetation/shore-country.js';

const LAYOUT = [
  ['uScatterCam', 'vec3f'], ['uTime', 'f32'],
  ['uWind', 'vec4f'], ['uFilm', 'vec4f'], ['uClear', 'vec4f'],
  ['uWindAxis', 'vec3f'], ['uNow', 'f32'],
  ['uFoliageSunDir', 'vec3f'], ['uLost', 'f32'],
  ['uFoliageSunRadiance', 'vec3f'], ['uFrom', 'f32'],
  ['uFoliageSkyFill', 'vec3f'], ['uShare', 'f32'],
  ['uThere', 'vec3f'], ['uCrowd', 'f32'],
  ['uLift', 'f32'], ['uWood', 'f32'],
];
// how many places each lattice of tufts has for one of the widest
const GRASS = SHORE_RINGS.filter(({ shore }) => shore === 'grass'), PLACES = GRASS.map(({ lanes }) => (lanes / GRASS[0].lanes) ** 2);

const code = THREE_LIGHTING_WGSL + GUST_WGSL + /* wgsl */`
struct ShoreUniforms {
  ${LAYOUT.map(([name, type]) => name + ': ' + type + ',').join('\n  ')}
}
@group(2) @binding(0) var<uniform> U: ShoreUniforms;

struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vViewPosition: vec3f,
  @location(1) vNormal: vec3f,
  @location(2) vFogDepth: f32,
  @location(3) vDirectionalShadowCoord0: vec4f,
  @location(4) vColor: vec4f,                      // a: how green, for the light that comes through
  @location(5) vOpen: vec4f,                       // sun and sky that get in among the blades, how near the tip, and 1 for the shadow on the ground
  @location(6) vGrain: vec4f,                      // of wood: metres along it (below nothing, a broken end) and round it, one number of its own, and 1
  @location(7) vRound: vec3f,                      // the way round it
}

${FAR_TINT_WGSL}
fn soilOf(lane: f32) -> vec3f {
  let bits = u32(lane);
  let c = vec3f(f32(bits >> 16u), f32((bits >> 8u) & 255u), f32(bits & 255u)) / 255.0;
  return c * c;
}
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

fn shoreVertex(p: vec3f, n: vec3f, uv: vec2f, own: vec3f, foot: vec2f, m: mat4x4f, color: vec3f) -> VOut {
  var out: VOut;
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
  let keep = min(1.0, ${FULL.toFixed(1)} * crowd / away);
  var some = 1.0 - smoothstep(keep, 1.25 * keep, rank);
  // Further off than this the shadow map is too coarse for a blade, and its shadow is drawn on the sand instead.
  let onSand = select(smoothstep(36.0, 52.0, away), smoothstep(84.0, 108.0, away), U.uWood > 0.5);
  let shade = kind == 3.0;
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
  let slim = mix(1.0, mix(0.55, 1.0, smoothstep(1.5, 12.0, away)), U.uLift);
  let half = uv.y * size.x * some * grown * crowd / left * slim;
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
    out.vRound = normalize(object.normalMatrix * (axes * cross(vec3f(foot.x, sqrt(max(0.0, 1.0 - dot(foot, foot))), foot.y), n)));
    out.vGrain = vec4f(own.y * size.x, own.z * size.x, own2, 1.0);
    out.vColor = vec4f(farTint(color.x, color.z), 0.0);
    // (sand and its own belly shut the light out from under it)
    let high = saturate(p.y * size.y / 0.30 + 0.5 * max(n.y, 0.0));
    out.vOpen = vec4f(1.0, mix(0.30, 1.0, high), 0.0, 0.0);
  } else {
    local.y = local.y * grown + dot(slope, foot) * fan * size.x;
    at += axes * local;
    // the wind bends a blade most at its tip, and brings the tip down as it does
    let tall = max(p.y * size.y, 0.0);
    if (U.uLift > 0.5 && away < 400.0) {
      let gust = gustAt(dot(root, vec3f(0.61, 0.53, 0.47)), U.uTime, vec4f(0.0), rank * 6.0, U.uWind.w);
      let push = (U.uWindAxis * (gust.x + 0.34 * U.uWind.z) + cross(axes[1], U.uWindAxis) * gust.y)
        * (0.62 * U.uWind.z * tall * uv.x * (0.7 + 0.6 * hashed(rank * 97.0)));
      at += push - axes[1] * (0.5 * dot(push, push) / max(tall, 0.05));
    }
    // Ribbons turn their width to the eye before there are too few of them to show some of it whichever way one looks.
    var side = normalize(axes[0] * own.y + axes[2] * own.z);
    var shown = 1.0;
    if (U.uLift > 0.5) {
      let facing = normalize(cross(axes[1], at - U.uScatterCam + axes[0] * 0.001));
      let turned = smoothstep(16.0, 60.0, away);
      side = normalize(mix(side, facing * select(-1.0, 1.0, dot(side, facing) >= 0.0), turned));
      shown = mix(1.0, 0.66, turned);   // (standing any way they like they show two thirds of their width)
    }
    at += side * (half * shown);

    // ---- its colour, and how much of the light gets down to it
    let tint = farTint(color.x, color.z);
    let dry = saturate(m[2].w);
    let straw = vec3f(0.295, 0.228, 0.122);
    let far = smoothstep(18.0, 80.0, away);
    let mottle = mix(0.72 + 0.56 * hashed(rank * 61.0 + 3.0), 1.0, far);
    var green = 1.0;
    var albedo = tint;
    if (U.uLift > 0.5) {
      let dead = 0.10 + 0.42 * dry;
      let still = select(f32(hashed(rank * 131.0 + 1.0) < dead), 1.0, kind > 0.5);
      let share = mix(still, dead + 0.06, far);
      albedo = mix(tint, straw * (0.7 + 0.3 * dot(tint, vec3f(3.0))), share);
      green = 1.0 - share;
      // pale sheaths at the foot, and tips the wind has burnt
      albedo = mix(albedo, straw * 0.9, 0.50 * (1.0 - smoothstep(0.0, 0.22, uv.x)) + 0.30 * smoothstep(0.72, 1.0, uv.x) * (0.4 + dry));
      if (kind > 1.5) { albedo = mix(albedo, vec3f(0.42, 0.345, 0.205), smoothstep(0.70, 0.82, uv.x)); }
    } else if (kind > 0.5) {
      albedo = mix(tint, vec3f(0.150, 0.098, 0.058), mix(1.0, 0.3, far));
      green = 0.3;
    }
    out.vColor = vec4f(albedo * mottle, green);
    let high = saturate(p.y / max(0.05, mix(0.10, 0.62, U.uLift)));
    // (and beyond the shadow map the blades still stand in each other's shade)
    out.vOpen = vec4f(mix(0.34, 1.0, high) * (1.0 - 0.26 * onSand * U.uLift), mix(0.38, 1.0, high), uv.x * U.uLift, 0.0);
    // A tuft is lit as the round thing it is, each blade a little its own way,
    // and rolled in at its edges.
    let round = vec3f(0.62 * p.x, 0.62 + 0.3 * abs(n.y), 0.62 * p.z) + n * mix(0.38, 0.10, far) * f32(U.uLift > 0.5);
    let edge = side * (sign(uv.y) * mix(0.42, 0.0, far));
    out.vNormal = normalize(object.normalMatrix * (axes * mix(vec3f(n.x * 0.4, 1.0, n.z * 0.4), round, U.uLift) + edge));
  }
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
  let wet = U.uFilm.x * (1.0 - smoothstep(22.0, 180.0, in.vFogDepth));
  var albedo = in.vColor.rgb * (1.0 - 0.28 * wet);
  let fine = max(length(dpdx(in.vGrain.xy)), length(dpdy(in.vGrain.xy)));   // metres of wood to a pixel
  if (in.vGrain.w > 0.5) {
    // Bleached to silver: the hard grain stands out in ribs along it, and where
    // it has dried it has long cracks. Broken ends show the rings.
    let across = select(in.vGrain.y, in.vGrain.y * 2.0, in.vGrain.x < -0.5);
    let at = vec2f(max(in.vGrain.x, -0.5) + 31.0 * in.vGrain.z, across + 3.0 * in.vGrain.z);
    let ribs = fibre(at * vec2f(1.6, 75.0));
    let broad = fibre(at * vec2f(0.9, 17.0) + 7.3);
    let gape = fibre(at * vec2f(0.55, 26.0) + 41.7);
    let near = 1.0 - smoothstep(0.004, 0.014, fine);
    let mid = 1.0 - smoothstep(0.018, 0.06, fine);
    let crack = smoothstep(0.76, 0.90, gape.x) * mid;
    let stain = fibre(at * vec2f(0.8, 2.3) + 90.0).x;
    albedo *= (1.0 + 0.34 * (ribs.x - 0.5) * near + 0.50 * (broad.x - 0.5) * mid) * (1.0 - 0.72 * crack) * (0.66 + 0.56 * stain);
    albedo = mix(albedo, albedo * vec3f(1.16, 1.0, 0.80), stain * 0.55);
    normal = normalize(normal - in.vRound * (0.55 * ribs.y * near + 0.42 * broad.y * mid + 0.9 * gape.y * crack));
  }
  var reflectedLight = ReflectedLight(vec3f(0.0), vec3f(0.0), vec3f(0.0), vec3f(0.0));
  for (var i = 0u; i < lights.numPointLights; i++) {
    let light = getPointLightInfo(lights.pointLights[i], -in.vViewPosition);
    reflectedLight.directDiffuse += light.color * saturate(dot(normal, light.direction)) * BRDF_Lambert(albedo);
  }
  for (var i = 0u; i < lights.numDirectionalLights; i++) {
    let light = getDirectionalLightInfo(lights.directionalLights[i]);
    var lit = 1.0;
    if (i < lights.numDirectionalShadows) {
      let map0 = lights.directionalLightShadows[0];
      lit = select(1.0, getShadow(map0.shadowMapSize, map0.shadowIntensity, map0.shadowBias, map0.shadowRadius,
        in.vDirectionalShadowCoord0, fragCoordGL(in.position)), object.receiveShadow > 0.5);
    }
    // (a little of the sun comes round and through a blade onto the sand behind it)
    let sun = light.color * lit * mix(in.vOpen.x, 0.32, in.vOpen.w);
    reflectedLight.directDiffuse += sun * saturate(dot(normal, light.direction)) * BRDF_Lambert(albedo);
    if (i == 0u) {
      // and shines through the blades that stand against it, greener than it falls on them
      let against = pow(saturate(dot(-view, light.direction)), 2.4);
      let through = albedo * mix(vec3f(0.80, 0.70, 0.46), vec3f(1.55, 1.32, 0.44), in.vColor.a);
      reflectedLight.directDiffuse += through * U.uFoliageSunRadiance * (lit * in.vOpen.x * (1.0 - in.vOpen.w) * (0.15 + 1.25 * against) * mix(0.32, 1.0, in.vOpen.z));
    }
  }
  var irradiance = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { irradiance += getHemisphereLightIrradiance(lights.hemisphereLights[i], normal); }
  reflectedLight.indirectDiffuse += irradiance * in.vOpen.y * BRDF_Lambert(albedo)
    + albedo * U.uFoliageSkyFill * (0.30 * mix(0.32, 1.0, in.vOpen.z) * in.vOpen.y * (1.0 - in.vOpen.w));
  ${lightIsolation}
  return vec4f(applyFog(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, in.vFogDepth), 1.0);
}
`;

/**
 * Draw one mesh of a form. `share` is how many of its ribbons that has and
 * `from` how far off it begins; `crowd` marks what grows in the three
 * lattices, `lift` what stands up, `wood` the driftwood. `shared` are the
 * uniforms of all of them.
 */
export const portShoreMaterial = worldMaterialPort(function (material, { shared, share, from, crowd, lift, wood }) {
  material.userData.wgslWorld = {
    code,
    instanceVertex: 'vsPlain',
    instanceColorVertex: 'vs',
    layout: LAYOUT,
    uniforms: { ...shared, uShare: { value: share }, uFrom: { value: from }, uCrowd: { value: Number(crowd) }, uLift: { value: lift }, uWood: { value: Number(wood) } },
    textures: [],
    attributes: [['position', 'vec3f'], ['normal', 'vec3f'], ['uv', 'vec2f'], ['own', 'vec3f'], ['foot', 'vec2f']],
    phase: 'opaque',
    state: { cullMode: 'none', depthTest: true, depthWrite: true, blend: 'none' },
  };
  return material;
});
