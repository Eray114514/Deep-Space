import { download, textureLoader } from '../binary-asset.js';
// Tianque A01: the stores with the pressure gate and the dispatch desk, and
// the flight deck beyond them.
//
// Geometry, light and the reflection probes come from
// tools/blender/tianque/interior and ../hangar (see their README). Every vertex
// carries the light of all the modelled lamps, so nothing here is a run time
// light. The material adds what a vertex cannot hold: the grain of each
// finish, reflections, the lit faces and the live displays; on the deck also
// the shadow of the ship and the daylight that comes in through the door.
//
// Everything is shaded in berth space: origin at the centre of the outer
// door, +Z out of the station, +Y up, metres. The floor lies at y = -22.
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { worldMaterialPort } from '../webgpu/registry.js';
import { stationAsset, parseStation } from './read-mesh.js';
import { SCREENS, drawScreens } from './tianque-screens.js';
import { tianqueWall } from './tianque-wall.js';
import { office } from './dispatch-office.js';

const ASSETS = '/assets/station/';
const SURFACING = '/assets/halcyon/surfacing/';
// From baked lamp radiance to the game's exposure.
const EXPOSURE = { rooms: 0.40, deck: 0.50 };
const CONTRAST = { rooms: 0.28, deck: 0.45 };

// The two halves differ in the room a reflection is looked up in and in what
// falls on the floor.
const wgsl = deck => /* wgsl */`
struct Hall {
  dials: vec4f,                              // exposure, seconds, display gain, contrast
  ${deck ? `flightDeck: vec3f,                       // door 0..1, z of the parked ship, her height
  gateLight: vec3f,                        // towards the sun
  flux: vec3f,
  warning: f32,` : ''}
}
@group(2) @binding(0) var<uniform> U: Hall;
@group(2) @binding(1) var coatMap: texture_2d<f32>;
@group(2) @binding(2) var tileSampler: sampler;
@group(2) @binding(3) var treadMap: texture_2d<f32>;
@group(2) @binding(4) var treadNormalMap: texture_2d<f32>;
@group(2) @binding(5) var grainMap: texture_2d<f32>;
@group(2) @binding(6) var probeMap: texture_2d<f32>;
@group(2) @binding(7) var probeSampler: sampler;
@group(2) @binding(8) var screenMap: texture_2d<f32>;
@group(2) @binding(9) var screenSampler: sampler;
@group(2) @binding(10) var wearMap: texture_2d<f32>;
${deck ? '@group(2) @binding(11) var shipMap: texture_2d<f32>;' : ''}
const ATLAS = vec2f(512.0, ${deck ? 512 : 1024}.0);

fn hash2(p: vec2f) -> f32 {
  var q = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i), hash2(i + vec2f(1.0, 0.0)), u.x), mix(hash2(i + vec2f(0.0, 1.0)), hash2(i + vec2f(1.0)), u.x), u.y);
}
fn fbm(p: vec2f) -> f32 {
  return (vnoise(p) * 0.5 + vnoise(p * 2.03 + vec2f(17.3, 9.1)) * 0.25 + vnoise(p * 4.11 + vec2f(3.7, 41.9)) * 0.125
    + vnoise(p * 8.27 + vec2f(71.2, 13.4)) * 0.0625) / 0.9375;
}
fn probeLevel(dir: vec3f, level: f32, room: f32) -> vec3f {
  let scale = exp2(-level);
  let w = 512.0 * scale;
  let h = 256.0 * scale;
  let u = atan2(dir.z, dir.x) * 0.15915494 + 0.5;
  let v = 0.5 - asin(clamp(dir.y, -1.0, 1.0)) * 0.31830989;
  let st = vec2f(clamp(u * w, 0.5, w - 0.5), room * 512.0 + 512.0 - 512.0 * scale + clamp(v * h, 0.5, h - 0.5));
  return textureSampleLevel(probeMap, probeSampler, st / ATLAS, 0.0).rgb;
}
fn probe(dir: vec3f, roughness: f32, room: f32) -> vec3f {
  // levels were filtered for roughness 0.06, 0.18, 0.35, 0.6 and 1
  let level = clamp((roughness - 0.06) / 0.12, 0.0, 1.0) + clamp((roughness - 0.18) / 0.17, 0.0, 1.0)
            + clamp((roughness - 0.35) / 0.25, 0.0, 1.0) + clamp((roughness - 0.6) / 0.4, 0.0, 1.0);
  let lo = floor(level);
  return mix(probeLevel(dir, lo, room), probeLevel(dir, min(lo + 1.0, 4.0), room), level - lo);
}
// Length of the stretch of a ray that lies inside a box.
fn within(eye: vec3f, dir: vec3f, range: f32, lo: vec3f, hi: vec3f) -> f32 {
  let safe = dir + (1.0 - abs(sign(dir))) * 1e-5;
  let a = (lo - eye) / safe;
  let b = (hi - eye) / safe;
  let near = min(a, b);
  let far = max(a, b);
  return max(min(min(far.x, far.y), min(far.z, range)) - max(max(near.x, near.y), max(near.z, 0.0)), 0.0);
}
${deck ? '' : `// Light of a lamp at c that the air along a ray sends back to the eye.
fn airlight(eye: vec3f, dir: vec3f, range: f32, c: vec3f) -> f32 {
  let d = c - eye;
  let t = dot(d, dir);
  let h = sqrt(max(dot(d, d) - t * t, 0.6));
  return atan2(range * h, h * h - (range - t) * t) / h;
}
// Rubber that the carriers left: two wheels along the lane on either side, and
// round the corner into each of the stands.
fn tracks(p: vec2f) -> f32 {
  let x = abs(p.x);
  let bay = floor((-188.86 - p.y) / 6.28);
  let along = -188.86 - 6.28 * (bay + 0.5) - p.y;
  let side = sign(p.x);
  let drift = (vnoise(vec2f(p.y * 0.23, side * 9.0)) - 0.5) * 0.5;
  let lane = abs(abs(x - 4.55 + drift) - 0.62);
  // it comes from the gate and turns away from it, or backs out towards it
  let turn = vec2f(x - 7.15, abs(along) * sign(hash2(vec2f(bay, side)) - 0.45) * sign(along) - 2.7);
  let wheel = abs(abs(length(turn) - 2.6) - 0.62);
  let bent = (1.0 - smoothstep(0.05, 0.15, wheel)) * step(turn.x, 0.0) * step(turn.y, 0.0) * step(0.3, hash2(vec2f(bay + 7.0, side)));
  let broken = smoothstep(0.30, 0.72, vnoise(vec2f(x * 9.0, p.y * 0.7)) * 0.6 + vnoise(p * 2.7) * 0.5);
  return max((1.0 - smoothstep(0.05, 0.17, lane)) * 0.75, bent) * broken * step(p.y, -186.6);
}`}
// What a reflected ray meets, taken from the probe through the walls of its room.
fn reflected(pos: vec3f, r: vec3f, roughness: f32, room: f32) -> vec3f {
  ${deck ? `let lo = vec3f(-61.0, -22.0, -177.5);
  let hi = vec3f(61.0, 29.0, -9.0);
  let eye = vec3f(0.0, -12.0, -94.0);` : `var lo = vec3f(-17.6, -22.0, -220.4);
  var hi = vec3f(17.6, -11.2, -186.5);
  var eye = vec3f(0.0, -19.6, -203.0);
  if (room > 0.5) {
    lo = vec3f(-4.7, -22.0, -187.4);
    hi = vec3f(4.7, -15.0, -178.3);
    eye = vec3f(0.0, -19.9, -183.6);
  }`}
  let origin = clamp(pos, lo + 0.03, hi - 0.03);
  let safe = r + (1.0 - abs(sign(r))) * 1e-5;
  let exits = max((hi - origin) / safe, (lo - origin) / safe);
  let hit = origin + r * min(exits.x, min(exits.y, exits.z));
  return probe(normalize(hit - eye), roughness, room);
}

struct Out {
  @builtin(position) position: vec4f,
  @location(0) pos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) eyeVec: vec3f,
  @location(3) base: vec4f,
  @location(4) lit: vec4f,
}
@vertex fn vs(@location(0) position: vec3f, @location(1) normal: vec3f, @location(2) base: vec4f, @location(3) lit: vec4f) -> Out {
  var out: Out;
  let mv = object.modelViewMatrix;
  var view = mv * vec4f(position, 1.0);
  // lettering lies a millimetre over its panel: draw it toward the eye along
  // the view ray, which moves depth and nothing else
  let id = floor(floor(base.a * 255.0 + 0.5) / 16.0);
  let decal = 1.0 - step(0.5, abs(id - 6.0));
  view = vec4f(view.xyz * (1.0 - decal * 0.0004) - normalize(view.xyz) * (decal * 0.002), 1.0);
  out.position = frame.projectionMatrix * view;
  let scale = dot(mv[0].xyz, mv[0].xyz);
  out.pos = position;
  out.nrm = normal;
  out.eyeVec = -vec3f(dot(mv[0].xyz, mv[3].xyz), dot(mv[1].xyz, mv[3].xyz), dot(mv[2].xyz, mv[3].xyz)) / scale - position;
  out.base = base;
  out.lit = lit;
  return out;
}

@fragment fn fs(i: Out) -> @location(0) vec4f {
  let pos = i.pos;
  let code = floor(i.base.a * 255.0 + 0.5);
  let id = floor(code / 16.0 + 0.001);
  let edge = (code - id * 16.0) / 15.0;
  let gain = U.dials.x;
  let range = length(i.eyeVec);
  let v = i.eyeVec / max(range, 0.001);
  var n = normalize(i.nrm);

  // maps are sampled unconditionally: WGSL wants uniform control flow
  let tri0 = pow(abs(n), vec3f(4.0));
  let tri = tri0 / (tri0.x + tri0.y + tri0.z);
  let grain = textureSample(grainMap, tileSampler, pos.zy * vec2f(0.37, 0.185)).rgb * tri.x
    + textureSample(grainMap, tileSampler, pos.xz * vec2f(0.37, 0.185)).rgb * tri.y
    + textureSample(grainMap, tileSampler, pos.xy * vec2f(0.37, 0.185)).rgb * tri.z;
  let floorUV = pos.xz * 1.35;
  let coat = textureSample(coatMap, tileSampler, floorUV).xyz * 2.0 - 1.0;
  let plate = textureSample(treadMap, tileSampler, pos.xz * 1.9).r;
  let plateN = textureSample(treadNormalMap, tileSampler, pos.xz * 1.9).xyz * 2.0 - 1.0;
  let picture = textureSample(screenMap, screenSampler, i.lit.xy).rgb;
  // a surface chart that follows the dominant axis, metres; its slope is asked
  // of the position, so that no seam shows where the axis changes
  let chart = select(select(pos.xy, pos.zy, tri.x > 0.5), pos.xz, tri.y > 0.5);
  let slopeX = dpdx(pos);
  let slopeY = dpdy(pos);
  let du = select(select(slopeX.xy, slopeX.zy, tri.x > 0.5), slopeX.xz, tri.y > 0.5);
  let dv = select(select(slopeY.xy, slopeY.zy, tri.x > 0.5), slopeY.xz, tri.y > 0.5);
  // traces of use at two scales that never repeat together: wipes, runs, scratches
  let turned = mat2x2f(0.829, 0.559, -0.559, 0.829);
  let broad = textureSampleGrad(wearMap, tileSampler, turned * chart * 0.087 + vec2f(0.31, 0.73), turned * du * 0.087, turned * dv * 0.087).rg;
  let worn = textureSampleGrad(wearMap, tileSampler, chart * vec2f(0.27, -0.27), du * vec2f(0.27, -0.27), dv * vec2f(0.27, -0.27)).rgb;
  let cuts = textureSampleGrad(wearMap, tileSampler, chart * 0.83 + vec2f(0.4, 0.1), du * 0.83, dv * 0.83).b;

  var albedo = i.base.rgb * i.base.rgb;
  var lamp = i.lit.rgb * i.lit.rgb * (16.0 * gain);
  let occlusion = i.lit.a;
  let up = smoothstep(0.8, 0.97, n.y);
  let cloudy = fbm(chart * 0.55 + vec2f(3.1, 7.7));
  let fine = fbm(chart * 7.0 + vec2f(40.0, 2.0));

  var roughness = 0.5;
  var metal = 0.0;
  var coated = 0.0;                          // clear lacquer over the paint
  if (id < 0.5) { roughness = 0.43; coated = 0.6; }
  else if (id < 1.5) { roughness = 0.46; coated = 0.35; }
  else if (id < 2.5) { roughness = 0.33; metal = 1.0; }
  else if (id < 3.5) { roughness = 0.20; metal = 1.0; }
  else if (id < 4.5) { roughness = 0.72; }
  else if (id < 5.5) { roughness = 0.31; coated = 0.8; }
  else if (id < 6.5) { roughness = 0.48; }
  else if (id < 7.5) { roughness = 0.10; }
  else if (id < 8.5) { roughness = 0.24; }          // etched against glare
  else if (id < 10.5) { roughness = 0.36; metal = 0.85; }
  else if (id < 11.5) { roughness = 0.70; }
  else if (id < 12.5) { roughness = 0.45; metal = 0.4; }
  else if (id < 13.5) { roughness = 0.05; }
  let isShell = step(id, 0.5);
  let isGraphite = 1.0 - step(0.5, abs(id - 1.0));
  let isMetal = 1.0 - step(0.6, abs(id - 2.5));
  let isDeck = 1.0 - step(0.5, abs(id - 5.0));
  let isPrint = 1.0 - step(0.5, abs(id - 6.0));
  let isGloss = 1.0 - step(0.6, abs(id - 7.5));
  let isTread = 1.0 - step(0.5, abs(id - 10.0));
  let isSoft = 1.0 - step(0.5, abs(id - 11.0));
  let painted = max(isShell, isGraphite);
  let ground = max(isDeck, isPrint * up);

  // ---- finishes: handling sheen, faint cloud, worn edges
  let near = 1.0 - smoothstep(3.0, 14.0, range);
  albedo *= 1.0 + (cloudy - 0.5) * (0.08 * painted + 0.03 * isDeck) + (grain.r - 0.5) * 0.10 * painted;
  roughness += painted * ((grain.r - 0.5) * 0.16 + (cloudy - 0.5) * 0.04) + isMetal * ((grain.r - 0.5) * 0.22 + (fine - 0.5) * 0.10);
  roughness += isGloss * (0.03 + 0.05 * smoothstep(0.5, 0.8, cloudy));
  ${deck ? '' : `// taken from a softer level: the sheen of a floor changes in clouds, not in crumbs
  let polish = textureSampleGrad(wearMap, tileSampler, chart * vec2f(0.19, -0.19) + vec2f(0.6, 0.2), du * 0.8 + 0.006, dv * 0.8 + 0.006).r * 0.6 + broad.r * 0.4 - 0.5;`}
  // What years of use lay over the coat. It is read from the way in, eighteen
  // metres off, so its tones are larger than a hand would notice.
  let wipe = worn.r * 0.55 + broad.r * 0.45 - 0.5;            // about -0.25..0.25
  let upright = 1.0 - smoothstep(0.35, 0.75, abs(n.y));
  let runs = (worn.g - 0.5) * upright;
  let corner = (1.0 - smoothstep(0.25, 0.85, occlusion)) * painted;
  let height = pos.y + 22.0;
  let kicked = (1.0 - smoothstep(0.12, 0.62, height)) * upright * painted * smoothstep(-0.05, 0.16, wipe);
  albedo *= 1.0 + painted * ${deck ? '(0.75 - 0.35 * isGraphite) * ' : ''}(0.24 * wipe + 0.26 * runs);
  albedo *= mix(vec3f(1.0), vec3f(0.70, 0.66, 0.60), clamp(corner * (0.55 + 1.6 * wipe), 0.0, 1.0));
  albedo *= 1.0 - 0.42 * kicked;
  roughness += painted * ((0.42 * wipe + 0.24 * runs)${deck ? ' * (0.70 - 0.45 * isGraphite)' : ''} + 0.12 * corner + 0.16 * kicked) + isMetal * 0.30 * wipe;
  // dust lies where nobody reaches
  let settled = painted * smoothstep(0.75, 0.97, n.y) * step(0.02, height) * clamp(0.55 + 1.5 * wipe, 0.0, 1.0);
  albedo = mix(albedo, vec3f(0.150, 0.145, 0.136), 0.45 * settled);
  roughness = mix(roughness, 0.80, 0.7 * settled);
  let scratch = max(grain.g * near, cuts * (1.0 - smoothstep(5.0, 18.0, range)));
  roughness = mix(roughness, 0.30, scratch * painted * 0.7);
  albedo = mix(albedo, albedo * 0.72, scratch * isMetal);
  // hands and trolleys take the coating off a proud edge, never all of it
  let rub = smoothstep(0.38, 0.72, edge * (0.45 + 0.9 * fine + 1.1 * wipe)) * painted * (0.35 + 0.65 * smoothstep(-19.2, -21.2, pos.y));
  albedo = mix(albedo, vec3f(0.36, 0.36, 0.37), rub * mix(0.45, 0.75, isGraphite));
  metal = mix(metal, 0.8, rub * 0.6);
  roughness = mix(roughness, 0.34, rub * 0.6);

  // ---- floor: sealed coating, a duller lane where people walk, fine aggregate
  let lane = exp(-pos.x * pos.x / 3.4)${deck ? ' * smoothstep(-122.0, -132.0, pos.z)' : ''};
  let wear = clamp(lane * 0.65 + (cloudy - 0.45) * 0.15, 0.0, 1.0);
  let sweep = fbm(vec2f(pos.x * 5.0, pos.z * 0.22));
  ${deck ? `roughness += ground * ((fine - 0.5) * 0.02 + (sweep - 0.5) * 0.03 + 0.06 * wear + 0.24 * wipe);
  albedo *= 1.0 + ground * (0.26 * wipe - 0.12 * (1.0 - occlusion));` : `// Varnish over dark paint: glossy where the sweeper polishes it, blind where
  // it is walked and driven on, and through to the primer in a few places.
  let rubber = tracks(pos.xz) * ground;
  let feet = exp(-pos.x * pos.x / 2.2);
  let blind = smoothstep(-0.20, 0.24, 0.8 * polish + 0.2 * wipe + 0.10 * (feet - 0.4) + 0.10 * (sweep - 0.5));
  let chipped = smoothstep(0.80, 0.86, vnoise(pos.xz * 15.0) * 0.72 + 0.36 * vnoise(pos.xz * 57.0))
    * smoothstep(0.66, 0.84, vnoise(pos.xz * 0.8 + vec2f(5.0, 11.0)));
  let corners = 1.0 - smoothstep(0.35, 0.95, occlusion);
  // the lines are paint as well, and lose more of it
  albedo = mix(albedo, vec3f(0.060, 0.063, 0.068), isPrint * up * clamp(0.18 + 1.5 * wipe + 0.35 * feet * blind + 0.5 * rubber + chipped, 0.0, 0.85));
  roughness = mix(roughness, mix(0.18, 0.39, blind), ground);
  albedo *= 1.0 + ground * (0.40 * wipe + 0.08 * blind);
  albedo = mix(albedo, vec3f(0.120, 0.115, 0.106), ground * corners * (0.28 + 0.8 * max(wipe, 0.0)));
  albedo = mix(albedo, vec3f(0.165, 0.168, 0.170), ground * chipped * 0.6);
  albedo *= 1.0 - 0.62 * rubber;
  roughness += ground * (0.22 * corners + 0.16 * chipped + 0.13 * rubber + 0.10 * cuts);
  albedo += ground * cuts * 0.045 * (1.0 - smoothstep(4.0, 12.0, range));`}
  albedo = mix(albedo, albedo * (0.55 + 0.5 * plate), isTread * up);

  ${deck ? `// The parked ship keeps the light of the roof off the deck under her. The
  // map is her plan, 64 m square; it blurs and fades as she lifts.
  let under = vec2f(pos.x, pos.z - U.flightDeck.y);
  let lift = max(U.flightDeck.z, 0.0);
  let plan = under / 64.0 + 0.5;
  let close = textureSampleLevel(shipMap, probeSampler, plan, 1.2 + lift * 0.215).r;
  let wide = textureSampleLevel(shipMap, probeSampler, plan, 4.2 + lift * 0.1).r;
  let shade = (0.46 * close + 0.40 * wide) * exp(-lift * 0.09) * max(ground, isTread * up) * step(pos.y, -21.8);
  let tyre = vec2f(abs(under.x) - 6.15, under.y + 9.7);
  let nose = vec2f(under.x, under.y - 7.6);
  let foot = 0.8 * exp(-min(dot(tyre, tyre), dot(nose, nose)) * 0.8 - lift * 2.0) * max(ground, isTread * up);
  lamp *= (1.0 - shade) * (1.0 - foot);` : ''}

  // ---- shading normal
  let peel = 1.0 - smoothstep(1.2, 4.5, range);
  let level0 = n;
  let e = 0.004;
  let q = chart * 420.0;
  let bumpU = (vnoise(q + vec2f(e * 420.0, 0.0)) - vnoise(q)) * peel * (0.014 * painted + 0.05 * isSoft);
  let bumpV = (vnoise(q + vec2f(0.0, e * 420.0)) - vnoise(q)) * peel * (0.014 * painted + 0.05 * isSoft);
  let across = select(select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), tri.x > 0.5), vec3f(1.0, 0.0, 0.0), tri.y > 0.5);
  let along = select(vec3f(0.0, 1.0, 0.0), vec3f(0.0, 0.0, 1.0), tri.y > 0.5);
  n = normalize(n + across * bumpU + along * bumpV);
  let grit = (1.0 - smoothstep(2.0, 11.0, range)) * ground * 0.32;
  n = normalize(n + vec3f(coat.x, 0.0, coat.y) * grit + vec3f(plateN.x, 0.0, plateN.y) * (0.8 * isTread * up));
  // no plate is perfectly flat: reflections bend slowly across the floor
  let slow = vec2f(vnoise(pos.xz * 0.35), vnoise(pos.xz * 0.35 + vec2f(31.0, 5.0))) - 0.5;
  n = normalize(n + vec3f(slow.x, 0.0, slow.y) * 0.004 * isDeck);
  // and sheet metal is drawn in a little between its frames
  let drawn = vec2f(vnoise(chart * 1.1 + vec2f(3.0, 60.0)), vnoise(chart * 1.1 + vec2f(47.0, 8.0))) - 0.5;
  n = normalize(n + (across * drawn.x + along * drawn.y) * 0.030 * isShell);
  let smoothed = normalize(mix(n, level0, 0.8 * ground));   // what the screen traces
  roughness = clamp(roughness, 0.05, 0.95);

  // ---- light
  let diffuse = albedo * (1.0 - metal) * lamp;
  let nv = clamp(dot(n, v), 0.0, 1.0);
  let r = reflect(-v, n);
  ${deck ? `var seen = reflected(pos, r, roughness, 0.0);
  // she stands in the way of what the deck under her would mirror
  seen *= 1.0 - 0.85 * min(1.0, shade * 1.5) * exp(-lift * 0.12);` : `let inGate = (1.0 - smoothstep(4.62, 4.9, abs(pos.x))) * smoothstep(-187.5, -186.6, pos.z);
  var seen = vec3f(0.0);
  if (inGate < 0.99) { seen += reflected(pos, r, roughness, 0.0) * (1.0 - inGate); }
  if (inGate > 0.01) { seen += reflected(pos, r, roughness, 1.0) * inGate; }`}
  seen *= gain;
  let level = dot(lamp, vec3f(0.2126, 0.7152, 0.0722));
  // where no lamp reaches, no lamp is seen either
  let reached = clamp(level / (0.55 * gain), 0.0, 1.0);
  let hidden = clamp(pow(nv + occlusion, exp2(-16.0 * roughness - 1.0)) - 1.0 + occlusion, 0.0, 1.0) * mix(0.22 + 0.78 * reached, 1.0, isGloss);
  let f0 = mix(vec3f(0.04 + 0.012 * coated), albedo, metal);
  let dfg = vec4f(-1.0, -0.0275, -0.572, 0.022) * roughness + vec4f(1.0, 0.0425, 1.04, -0.04);
  let a004 = min(dfg.x * dfg.x, exp2(-9.28 * nv)) * dfg.x + dfg.y;
  let brdf = f0 * (dfg.z - 1.04 * a004) + max(1.04 * a004 + dfg.w, 0.0);
  // low over the floor the far wall is racks and cases, which the probe,
  // taken from the middle of the room, does not know
  let specular = mix(seen, min(seen, vec3f(3.0 * gain)), isGloss) * brdf * hidden * (1.0 - ${deck ? '0.35' : '0.22'} * isDeck);
  var radiance = diffuse + specular;
  var alpha = 1.0;
  ${deck ? `// Daylight: project the point on the plane of the door along the sun, and
  // see whether it leaves through the part that stands open.
  let depth = -pos.z;
  let strike = pos.xy + U.gateLight.xy * (depth / max(0.002, U.gateLight.z));
  let open = 1.0 - smoothstep(-0.23, 0.23, abs(strike.x) - U.flightDeck.x * 50.5);
  let inside = min(22.0 - abs(strike.y), min(48.0 - abs(strike.x), 64.0 - abs(strike.y) - abs(strike.x)));
  let shaft = smoothstep(0.015, 0.064, U.gateLight.z) * smoothstep(0.0, 0.03, U.flightDeck.x) * open * smoothstep(-0.24, 0.24, inside);
  let h = normalize(v + U.gateLight);
  let gloss = pow(max(dot(n, h), 0.0), mix(220.0, 12.0, roughness)) * (1.0 - roughness) * 1.6;
  radiance += U.flux * shaft * (albedo * (1.0 - metal) * 2.4 + brdf * gloss) * max(dot(n, U.gateLight), 0.0);
  radiance += vec3f(0.06, 0.10, 0.16) * U.flightDeck.x * exp(-depth * 0.045) * occlusion * (albedo + brdf * 0.6) * (0.5 + 0.5 * n.z);` : ''}

  if (id > 7.5 && id < 8.5) {
    // display behind glass: the picture and the room on it
    radiance = picture * picture * (U.dials.z * i.lit.z * 4.0) + vec3f(0.0025) + min(seen, vec3f(1.6 * gain)) * brdf * 0.35;
  } else if (id > 8.5 && id < 9.5) {
    // the lens is brightest where the eye looks into it
    // and a coloured guide light stays dim enough to keep its colour
    let hue = min(i.base.r, i.base.b) / max(max(i.base.r, i.base.b), 0.001);
    radiance = i.base.rgb * (16.0 * gain * (0.62 + 0.38 * nv) * mix(0.30, 1.0, smoothstep(0.35, 0.8, hue)));
  } else if (id > 12.5 && id < 13.5) {
    let f = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
    radiance = seen * f + albedo * lamp * 0.2;
    alpha = clamp(0.10 + f, 0.0, 1.0);
  } else if (id > 13.5 && id < 14.5) {
    radiance = vec3f(0.0);
  } else if (id > 14.5) {
    ${deck ? `// amber is the state of the door
    let amber = step(i.base.b * 4.0, i.base.g) * step(i.base.g, i.base.r);
    radiance = i.base.rgb * (4.0 * gain) * mix(1.0, 0.12 + 1.6 * U.warning, amber);` : `radiance = i.base.rgb * (4.0 * gain);`}
  }
  ${deck ? `// The air of a hall this size can be seen: a thin haze in all of it, and the
  // light that falls from the roof onto the pad.
  let eye = pos + i.eyeVec;
  let hall = within(eye, -v, range, vec3f(-62.0, -22.0, -184.0), vec3f(62.0, 31.0, -1.0));
  let sealed = 1.0 - 0.8 * U.flightDeck.x;
  radiance += vec3f(0.80, 0.92, 1.0) * (0.00010 * hall * gain * sealed * alpha);
  // in slices, for it is densest under the lamps
  for (var j = 0; j < 4; j++) {
    let top = 30.0 - 13.0 * f32(j);
    let beam = within(eye, -v, range, vec3f(-26.0, top - 13.0, -133.0), vec3f(26.0, top, -55.0));
    radiance += vec3f(1.0, 0.98, 0.95) * (beam * gain * sealed * alpha * 0.00085 * exp2(-1.1 * f32(j)));
  }` : `// The stores have air as well. It shows round the lamps and before the gate:
  // for each of them the light thrown towards the eye from all along the ray.
  let eye = pos + i.eyeVec;
  var glow = vec3f(0.0);
  for (var j = 0; j < 4; j++) {
    let share = vec4f(1.0, 0.57, 0.37, 0.63)[j];
    let z = -193.0 - 6.0 * f32(j);
    glow += vec3f(0.80, 0.91, 1.0) * share * (airlight(eye, -v, range, vec3f(-3.74, -13.4, z)) + airlight(eye, -v, range, vec3f(3.74, -13.4, z)));
    glow += vec3f(1.0, 0.82, 0.62) * 0.45 * (airlight(eye, -v, range, vec3f(-10.87, -14.0, z)) + airlight(eye, -v, range, vec3f(10.87, -14.0, z)));
  }
  glow += vec3f(0.82, 0.93, 1.0) * 2.4 * airlight(eye, -v, range, vec3f(0.0, -17.5, -184.0));
  radiance += glow * (0.0085 * gain * alpha);`}
  // The game's print curve is made for sunlight and flattens a room under
  // lamps: spread its tones again round the middle, without touching hues.
  let tone = clamp(dot(radiance, vec3f(0.2126, 0.7152, 0.0722)), 0.002, 1.0);
  let print = pow(tone / 0.15, U.dials.w);
  radiance *= print;
  // The picture knows better than a probe what stands near: hand over what was
  // mirrored, for the screen trace to put the real thing in its place. The bounce
  // of the lamps is in the bake already, so a painted face goes on record black.
  if (id < 7.5 || (id > 9.5 && id < 12.5)) {
    // @lighting exportMaterial(normalize((object.modelViewMatrix * vec4f(smoothed, 0.0)).xyz), roughness + 0.10 * smoothstep(0.26, 0.40, roughness), metal, albedo * metal);
    // @lighting exportMade(true);
    // @lighting lightingEnvironment = packRadiance(specular * print);
  }
  return vec4f(radiance, alpha);
}`;

const code = { rooms: wgsl(false), deck: wgsl(true) };
const deckLayout = [['flightDeck', 'vec3f'], ['gateLight', 'vec3f'], ['flux', 'vec3f'], ['warning', 'f32']];

const port = worldMaterialPort((material, glazing, deck) => {
  material.userData.wgslWorld = {
    code: deck ? code.deck : code.rooms, layout: [['dials', 'vec4f'], ...(deck ? deckLayout : [])], uniforms: material.uniforms,
    attributes: [['position'], ['normal'], ['aBase'], ['aLight']],
    textures: [{ binding: 1, uniform: 'coatMap', sampler: { binding: 2 } },
      { binding: 3, uniform: 'treadMap' }, { binding: 4, uniform: 'treadNormalMap' }, { binding: 5, uniform: 'grainMap' },
      { binding: 6, uniform: 'probeMap', sampler: { binding: 7 } },
      { binding: 8, uniform: 'screenMap', sampler: { binding: 9 } }, { binding: 10, uniform: 'wearMap' }, ...(deck ? [{ binding: 11, uniform: 'shipMap' }] : [])],
    // These rooms surround the eye from the first frame on foot.
    phase: glazing ? 'transparent' : 'opaque', castShadow: false, firstDrawRequired: !glazing,
    state: { depthTest: true, depthWrite: !glazing, cullMode: 'none', blend: glazing ? 'alpha' : 'none' },
  };
  return material;
});

function tile(loader, name, folder = SURFACING) {
  const texture = loader.load(folder + name);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

async function loadProbe(name, options) {
  const url = URL.createObjectURL(await download(ASSETS + name + '-probe.hdr', { ...options, format: 'blob' }));
  const probe = await new HDRLoader().loadAsync(url).finally(() => URL.revokeObjectURL(url));
  probe.flipY = false;                       // the shader addresses rows directly
  probe.wrapS = probe.wrapT = THREE.ClampToEdgeWrapping;
  probe.minFilter = probe.magFilter = THREE.LinearFilter;
  probe.generateMipmaps = false;
  probe.needsUpdate = true;
  return probe;
}

async function loadScreens() {
  const canvas = document.createElement('canvas');
  [canvas.width, canvas.height] = SCREENS.size;
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false;
  texture.anisotropy = 8;
  const context = canvas.getContext('2d');
  context.fillStyle = '#04080c';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await document.fonts?.ready;
  drawScreens(context, {});
  return { texture, redraw(state) { drawScreens(context, state); texture.needsUpdate = true; } };
}

const inverse = new THREE.Quaternion();

// The gate and the floor of the stores are one mesh. The right end of its frame stands where the
// shaft of the lift is drawn: that much is a mesh of its own, and goes when the deck beyond does.
const SHAFT = { x: 4.9, z: -184.3 };
export function partHousing(geometry) {
  const { position } = geometry.attributes, from = geometry.index.array, stays = [], goes = [];
  for (let i = 0; i < from.length; i += 3) {
    const [a, b, c] = [from[i], from[i + 1], from[i + 2]], x = Math.max(position.getX(a), position.getX(b), position.getX(c));
    const into = x > SHAFT.x && x < 8 && Math.min(position.getZ(a), position.getZ(b), position.getZ(c)) > SHAFT.z;
    (into ? goes : stays).push(a, b, c);
  }
  const part = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(geometry.attributes)) part.setAttribute(name, attribute);
  part.setIndex(new THREE.BufferAttribute(new Uint32Array(goes), 1)); part.computeBoundingSphere();
  geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(stays), 1));
  return part;
}

// Behind the casting round the door of L1 (../../tools/blender/tianque/interior/lift.py), past the
// edges of its leaves: without it one looks in beside them, out of the stores.
export function liftReveal() {
  const [x0, x1, y0, y1, z0, z1] = [9.55 - .684, 9.55 + .684, -22.59, -22 + 2.234, -184.4025, -184.30], g = new THREE.BufferGeometry();
  const walls = [[x0, y0, x0, y1], [x0, y1, x1, y1], [x1, y1, x1, y0]], position = [], index = [];
  walls.forEach(([ax, ay, bx, by], i) => { position.push(ax, ay, z0, bx, by, z0, bx, by, z1, ax, ay, z1); index.push(...[0, 1, 2, 0, 2, 3].map((k) => i * 4 + k)); });
  const n = position.length / 3, all = (kind, four) => new THREE.BufferAttribute(new kind(Array.from({ length: n * four.length }, (_, i) => four[i % four.length])), four.length, true);
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3)); g.setAttribute('normal', all(Int8Array, [0, 0, -127]));
  g.setAttribute('aBase', all(Uint8Array, [0, 0, 0, 14 * 16])); g.setAttribute('aLight', all(Uint16Array, [0, 0, 0, 0]));      // (14: void, in finish.py)
  g.setIndex(index); return g;
}

/** `light`: the uniforms of the station's finish, for its sun and beacons. */
export async function loadTianqueRooms(options, light) {
  const [rooms, hangar, probeMap, deckProbe, screens] = await Promise.all([
    stationAsset(ASSETS + 'interior.glb', options).then(parseStation),
    stationAsset(ASSETS + 'hangar.glb', options).then(parseStation),
    loadProbe('interior', options), loadProbe('hangar', options), loadScreens(),
  ]);
  const loader = textureLoader(THREE.Texture, options);
  const textures = {
    coatMap: tile(loader, 'deck-coating-normal.jpg'), treadMap: tile(loader, 'tread-plate-detail.jpg'),
    treadNormalMap: tile(loader, 'tread-plate-normal.jpg'), grainMap: tile(loader, 'finish-grain.jpg'),
    wearMap: tile(loader, 'room-wear.jpg', ASSETS), probeMap, deckProbe, screenMap: screens.texture,
    shipMap: textureLoader(THREE.Texture, { show: false }).load(ASSETS + 'pad-shadow.png'),
  };
  textures.shipMap.flipY = false;
  textures.grainMap.wrapS = textures.grainMap.wrapT = THREE.MirroredRepeatWrapping;
  const uniforms = { dials: { value: new THREE.Vector4(EXPOSURE.rooms, 0, 1.1, CONTRAST.rooms) } };
  for (const [key, value] of Object.entries(textures)) uniforms[key] = { value };
  const flightDeck = new THREE.Vector3(0, -800, 0), gateLight = new THREE.Vector3();
  const outside = { ...uniforms, dials: { value: new THREE.Vector4(EXPOSURE.deck, 0, 1.1, CONTRAST.deck) }, probeMap: uniforms.deckProbe, flightDeck: { value: flightDeck }, gateLight: { value: gateLight },
    flux: light.flux, warning: light.warning };
  const make = (hall, glazing) => port(new THREE.ShaderMaterial({
    name: 'Tianque / A01 ' + (hall ? 'deck' : 'rooms') + (glazing ? ' glazing' : ''), uniforms: hall ? outside : uniforms,
    side: THREE.DoubleSide, transparent: glazing, depthWrite: !glazing,
  }), glazing, hall);
  const finishes = [make(false, false), make(false, true), make(true, false), make(true, true)];
  // Shader uniforms are not map properties: retire them with the material.
  finishes[0].addEventListener('dispose', () => { for (const texture of Object.values(textures)) texture.dispose(); });
  const meshes = [], leaves = [];
  for (const [hall, file] of [[false, rooms], [true, hangar]]) {
    for (const mesh of [...file.scene.children].filter(mesh => mesh.isMesh)) {
      const g = mesh.geometry, glazing = mesh.name === 'Glass';
      for (const [from, to] of [['color', 'aBase'], ['_light', 'aLight']]) {
        g.setAttribute(to, g.getAttribute(from));
        g.deleteAttribute(from);
      }
      mesh.material.dispose();
      mesh.material = finishes[2 * hall + glazing];
      if (glazing) mesh.renderOrder = 2;
      if (mesh.name === 'LeafL') leaves[0] = mesh;
      if (mesh.name === 'LeafR') leaves[1] = mesh;
      mesh.name = 'Tianque / A01 ' + mesh.name.toLowerCase();
      mesh.userData.hall = true;
      mesh.userData.deck = hall;               // what lies beyond the gate
      meshes.push(mesh);
    }
  }
  const add = (name, geometry, deck) => { const mesh = new THREE.Mesh(geometry, finishes[0]); mesh.name = 'Tianque / A01 ' + name; mesh.userData.hall = true; mesh.userData.deck = deck; meshes.push(mesh); };
  add('gate housing', partHousing(meshes.find(({ name }) => name.endsWith('A01 gate')).geometry), true);
  add('lift reveal', liftReveal(), false);
  // What hangs on the walls of the recess wears the same finish, with a canvas of its own behind the glass.
  const wall = tianqueWall(), hung = port(new THREE.ShaderMaterial({ name: 'Tianque / A01 wall', uniforms: { ...uniforms, screenMap: { value: wall.texture } }, side: THREE.DoubleSide }), false, false);
  const frames = Object.entries(wall.geometries).map(([slot, geometry]) => { const mesh = new THREE.Mesh(geometry, hung); mesh.name = 'Tianque / A01 wall ' + slot; mesh.userData.hall = true; mesh.userData.slot = slot; meshes.push(mesh); return mesh; });
  wall.changed = () => { for (const mesh of frames) mesh.visible = wall.shows(mesh.userData.slot); }; finishes.push(hung);
  hung.addEventListener('dispose', () => wall.texture.dispose());
  const detach = office.attach({ screens, wall });
  return {
    meshes, leaves, screens,
    /** `slide`: how far the leaves of the door stand open, 0..1. */
    update(berth, slide, sun) {
      flightDeck.set(slide, berth.padZ ?? -800, berth.lift || 0);
      gateLight.copy(sun).applyQuaternion(inverse.copy(berth.group.quaternion).invert());
    },
    dispose() {
      detach();
      for (const mesh of meshes) mesh.geometry.dispose();
      for (const finish of finishes) finish.dispose();
    },
  };
}
