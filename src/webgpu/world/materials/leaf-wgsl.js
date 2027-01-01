// How a real blade takes light (vegetation/procgen/leaf-form.js draws its maps).
//
// A leaf is a thin sheet with two faces. What strikes one face is partly sent
// back from it and partly let through to the other; the upper face has a
// waxy skin that mirrors sun and sky, the under face is paler and dull. The
// veins are thick, so they stand dark against the light and pale in it.
//
// The host supplies two functions of a direction in the space of the normals:
//   leafSky(n)        light of the surroundings on a white face turned to n
//   leafGlint(r, a)   what a face of roughness a mirrors from direction r
import * as THREE from 'three/webgpu';
import { EDGE_REACH, LEAF_SHAPES, SLOPE_REACH, TINT_REACH } from '../../../vegetation/procgen/leaf-form.js';
import { LEAF_TABLE_ROW } from '../../../vegetation/procgen/leaf-table.js';
import { leafMaps } from '../../../vegetation/leaf-maps.js';

// a shadow map wider than this many metres shows the shadows of cards
export const LEAF_SLICE = 60;

// what the skin of a leaf turns back of the sky, whatever its colour
const SKIN = '0.03';

export const LEAF_BLADE_WGSL = /* wgsl */`
struct Blade {
  slope: vec2f,      // swelling between the veins, across and along
  through: f32,      // share of its light the tissue lets through
  edge: f32,         // leaf lengths inside the outline
  tint: vec3f,       // colour against the mean of the blade
  rough: f32,
}
fn bladeTexel(relief: vec4f, tint: vec4f) -> Blade {
  return Blade((relief.xy - 0.5) * ${(2 * SLOPE_REACH).toFixed(3)}, relief.z, (relief.w - 0.5) * ${(2 * EDGE_REACH).toFixed(3)},
    tint.rgb * tint.rgb * ${TINT_REACH.toFixed(3)}, tint.a);
}
// The normal of the upper face: g its smooth normal, t the way of the midrib.
fn bladeNormal(g: vec3f, t: vec3f, slope: vec2f) -> vec3f {
  let along = normalize(t - g * dot(t, g));
  return normalize(g - cross(along, g) * slope.x - along * slope.y);
}
// Light let through is a deeper and yellower kind of the light sent back: it
// has crossed all of the tissue. Kept to the hue of the planet's leaves.
fn bladeGlow(tone: vec3f) -> vec3f {
  let top = max(max(tone.r, tone.g), max(tone.b, 1e-4));
  let hue = tone / top;
  let deep = pow(hue, vec3f(0.9, 1.0, 1.9));
  return deep * (top * 0.95 + 0.02);
}
fn bladeSpecular(n: vec3f, v: vec3f, l: vec3f, rough: f32) -> f32 {
  let h = normalize(v + l);
  let a = max(0.02, rough * rough);
  let a2 = a * a;
  let nl = max(dot(n, l), 0.0);
  let nv = max(dot(n, v), 0.03);
  let nh = max(dot(n, h), 0.0);
  let lh = max(dot(l, h), 0.0);
  let d = a2 / (3.14159 * pow(nh * nh * (a2 - 1.0) + 1.0, 2.0));
  let vis = 0.5 / max(1e-4, mix(2.0 * nl * nv, nl + nv, a));
  return d * vis * (0.035 + 0.965 * pow(1.0 - lh, 5.0)) * nl;
}
struct BladeLight {
  l: vec3f,          // toward the sun
  sun: vec3f,        // what a white sheet square to it would send back
  open: vec2f,       // sky seen from the upper face and from under it
  bounce: vec3f,     // light among the leaves, where the sky is covered
}
// what the face looked at sends back of the light that strikes it
fn bladeBody(front: bool, tone: vec3f, b: Blade) -> vec3f {
  let grey = dot(tone, vec3f(0.2126, 0.7152, 0.0722));
  let under = mix(vec3f(grey), tone, 0.8) * 1.28 + 0.005;
  return select(under * mix(vec3f(1.0), b.tint, 0.8), tone * b.tint, front);
}
// and what comes through it from the other
fn bladeSent(glow: vec3f, b: Blade) -> vec3f {
  return glow * b.through * b.through * 1.45 * mix(vec3f(1.0), b.tint, 0.6);
}
fn bladeShade(n0: vec3f, v: vec3f, front: bool, tone: vec3f, glow: vec3f, b: Blade, light: BladeLight) -> vec3f {
  let side = select(-1.0, 1.0, front);
  let n = n0 * side;
  let body = bladeBody(front, tone, b);
  let sent = bladeSent(glow, b);
  let c = dot(n0, light.l) * side;
  let seen = select(light.open.yx, light.open.xy, front);
  // the sun, on the face looked at or on the other
  var out = light.sun * (body * max(c, 0.0) + sent * max(-c, 0.0));
  // the skin: wax mirrors, down and hair do not
  let rough = select(max(b.rough, 0.78), b.rough, front);
  let wax = select(0.3, 0.65, front) * mix(1.0, 0.45, smoothstep(0.42, 0.6, b.rough));
  out += light.sun * 3.14159 * bladeSpecular(n, v, light.l, rough) * wax;
  let nv = clamp(dot(n, v), 0.0, 1.0);
  let env = 0.035 + max(0.0, 0.965 - rough) * pow(1.0 - nv, 5.0);
  out += leafGlint(reflect(-v, n), rough) * env * wax * seen.x * mix(1.0, 0.45, rough);
  // the sky on both faces, and the light of the other leaves where it is hidden
  let above = leafSky(n) * seen.x + light.bounce * (1.0 - seen.x);
  let behind = leafSky(-n) * seen.y + light.bounce * (1.0 - seen.y);
  // (and the skin sends back a few hundredths of any light as it came, so that
  // leaves in the shade are bluer than the leaf)
  return out + (body + ${SKIN}) * above + sent * behind;
}
`;

// What a season does to a leaf: caterpillars, rust, and drops of rain that stay on it.
// No two leaves of a kind have it alike and most have little of it, so it is worked
// out from the leaf's own lot, over the maps that many leaves share. It is there for
// an eye that is near: by `REACH` metres it has shrunk to nothing.
const WEAR = { from: '3.0', reach: '6.5' };
export const LEAF_WEAR_WGSL = /* wgsl */`
struct LeafWear {
  left: f32,         // blade lengths from what was eaten, below nothing where it was
  dead: f32,         // tissue that is brown
  pale: f32,         // and yellowing
  slope: vec2f,      // of the drops that lie on it, across and along
  drop: f32,
}
fn wearHash(p: vec2f, salt: f32) -> vec4f {
  var q = fract(vec4f(p.xyxy + vec4f(0.0, 17.3, 41.7, 5.9) + salt * vec4f(31.7, 57.1, 13.3, 91.9)) * vec4f(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
fn wearNoise(p: vec2f, salt: f32) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(wearHash(i, salt).x, wearHash(i + vec2f(1.0, 0.0), salt).x, u.x), mix(wearHash(i + vec2f(0.0, 1.0), salt).x, wearHash(i + vec2f(1.0, 1.0), salt).x, u.x), u.y);
}
// uv: over the map of the blade, both ways in lengths of it
fn leafWear(uv: vec2f, edge: f32, own: f32, away: f32, wet: f32) -> LeafWear {
  var out = LeafWear(1.0, 0.0, 0.0, vec2f(0.0), 0.0);
  let near = 1.0 - smoothstep(${WEAR.from}, ${WEAR.reach}, away);
  if (near <= 0.0) { return out; }
  let lots = wearHash(vec2f(own * 811.0, own * 293.0), 1.0);
  // one in three has been eaten at, one in four has rust
  let eaten = smoothstep(0.62, 1.0, lots.x) * near; let rust = smoothstep(0.7, 1.0, lots.y) * near;
  let ragged = (wearNoise(uv * 34.0, own) - 0.5) * 0.030 + (wearNoise(uv * 90.0, own) - 0.5) * 0.008;
  if (eaten > 0.0 || rust > 0.0) {
    let p = uv * 5.5; let home = floor(p);
    for (var k = 0; k < 9; k++) {
      let cell = home + vec2f(f32(k % 3) - 1.0, f32(k / 3) - 1.0); let h = wearHash(cell, own); let g = wearHash(cell + 71.0, own);
      let d = distance(p, cell + 0.15 + 0.7 * h.xy) / 5.5 + ragged;
      if (h.z < 0.42 * eaten) { out.left = min(out.left, d - (0.010 + 0.046 * g.x * g.x) * near); }
      if (h.w < 0.55 * rust) {
        let r = (0.006 + 0.030 * g.y * g.y) * near;
        out.dead = max(out.dead, 1.0 - smoothstep(r * 0.72, r, d)); out.pale = max(out.pale, 1.0 - smoothstep(r, r * 2.6 + 0.012, d));
      }
    }
    // a bite out of the margin, and another beside it
    let bite = (wearNoise(uv * 5.0 + 3.0, own + 0.37) - 0.60) * 0.42 * eaten;
    if (bite > 0.0) { out.left = min(out.left, edge - bite + ragged * 0.5); }
    // what was cut has dried along the cut
    out.dead = max(out.dead, 1.0 - smoothstep(0.004, 0.012 + 0.010 * lots.z, out.left)); out.pale = max(out.pale, 0.8 - 0.8 * smoothstep(0.008, 0.034, out.left));
  }
  // drops: many small, a few that ran together
  let drops = wet * near * (1.0 - smoothstep(1.4, 3.2, away));
  if (drops > 0.02) {
    for (var layer = 0; layer < 2; layer++) {
      let many = select(14.0, 32.0, layer == 0); let q = uv * many + 7.0 * f32(layer); let i = floor(q); let h = wearHash(i, own + 0.61 + f32(layer));
      if (h.z > select(0.4, 0.72, layer == 0) * drops) { continue; }
      let r = mix(0.10, select(0.30, 0.34, layer == 0), h.w); let c = q - i - (0.36 + 0.28 * h.xy); let d = length(c * vec2f(1.0, 0.92)) / r;
      if (d < 1.0 && edge > 0.2 * r / many) { out.slope = -c / r * (1.5 * d); out.drop = 1.0 - smoothstep(0.88, 1.0, d); }
    }
  }
  return out;
}
`;

// ---- The sprigs of a plant ----
// Whether the leaves of a sprig are real, d metres from the eye. Each changes at
// its own distance over the last fifth of the reach. The boughs in the shade
// (lots below 0) come apart nearer by, and their twigs (below -1), which stand
// about the middle of the bough and not in it, are there a step sooner. (A lot of 2: petals, always as they are.)
export const LEAF_REAL_WGSL = /* wgsl */`
fn leafIsReal(d: f32, lot: f32, reach: f32) -> bool {
  let to = select(reach, min(reach, 14.0) + select(0.0, 1.0, lot < -1.0), lot < 0.0);
  return lot < 1.0 && d < to * (0.8 + 0.2 * (lot - floor(lot)));
}
`;
// (the table of vegetation/procgen/leaf-table.js)
export const LEAF_TABLE_WGSL = /* wgsl */`
struct LeafSprig { base: vec3f, len: f32, axis: vec3f, hand: f32, face: vec3f, open: f32, tone: vec3f, lot: f32, out: vec3f }
fn leafTexelOf(id: i32, k: i32) -> vec4f { return textureLoad(leafTable, vec2i((id % ${LEAF_TABLE_ROW}) * 4 + k, id / ${LEAF_TABLE_ROW}), 0); }
fn leafSprig(id: i32) -> LeafSprig {
  let a = leafTexelOf(id, 0);
  let b = leafTexelOf(id, 1);
  let c = leafTexelOf(id, 2);
  let d = leafTexelOf(id, 3);
  let q = u32(c.w);
  let e = vec2f(f32((q >> 8u) & 255u), f32(q >> 16u)) / 127.5 - 1.0;
  var out = vec3f(e.x, 1.0 - abs(e.x) - abs(e.y), e.y);
  if (out.y < 0.0) { out = vec3f((1.0 - abs(e.y)) * select(-1.0, 1.0, e.x >= 0.0), out.y, (1.0 - abs(e.x)) * select(-1.0, 1.0, e.y >= 0.0)); }
  return LeafSprig(a.xyz, a.w, b.xyz, b.w, c.xyz, f32(q & 255u) / 255.0, d.xyz, d.w, normalize(out));
}
${LEAF_REAL_WGSL}`;
// The number of its sprig rides with every leaf in a lane its plant leaves
// free, over what little that lane carried (0 to 1).
export const LEAF_LANE_WGSL = /* wgsl */`
fn leafLane(id: u32, rest: f32) -> f32 { return f32(id) + 0.999 * clamp(rest, 0.0, 1.0); }
`;

// A leaf nods and rolls on its stalk, each in its own time.
export const LEAF_FLUTTER_WGSL = /* wgsl */`
fn leafFlutter(p: vec3f, hinge: vec4f, lot: f32, time: f32, wind: f32) -> vec3f {
  let own = fract(hinge.w * 7.13 + lot * 3.71);
  let t = time * (1.7 + 2.6 * own) + 40.0 * own;
  let swing = vec3f(sin(t) + 0.5 * sin(t * 2.17 + 1.0), 0.7 * sin(t * 1.37 + 2.0), sin(t * 0.83) * 0.6) * (0.018 + 0.2 * wind);
  let arm = p - hinge.xyz;
  return hinge.xyz + arm + cross(swing, arm);
}
`;

// ---- The material of a plant's real leaves ----
//
// scatter-wgsl.js and farflora-wgsl.js each build one, so that a leaf rides on
// its plant exactly as the card did that stood there. The host gives
//   head        its uniforms, its bindings and what moves the plant
//   clock       WGSL for the time and for the strength of the wind
//   leafPlace(at, s, im0..im3) -> vec4f          a place on the plant, in the view (w 0: not here)
//   leafStand(at, n, t, s, im0..im3) -> LeafStand   the same with all that light needs
//   leafLight(in, n, pixel) -> BladeLight        what falls on it, by leafShadow; sets the sky for leafSky
//   leafAir(in, shown) -> vec3f                  the air of the wood before it
// (metres over which the bough takes over; what of the sun and of the sky a
// leaf gets on its far side, and how much more on its near side)
const MASS = { from: '2.5', to: '10.0', sun: ['0.6', '0.7'], sky: ['0.55', '0.65'] };
const corner = '@location(0) position: vec3f, @location(1) normal: vec4f, @location(2) along: vec4f, @location(3) uv: vec2f, @location(4) hinge: vec4f, @location(5) kind: vec4u';
const inputs = [0, 1, 2, 3].map((i) => `@location(${6 + i}) im${i}: vec4f`).join(', ');
export function buildLeafWGSL({ head, clock, host }) {
  return /* wgsl */`${head}
@group(2) @binding(10) var leafTable: texture_2d<f32>;
/*maps*/@group(2) @binding(11) var leafRelief: texture_2d_array<f32>;
@group(2) @binding(12) var leafSampler: sampler;
@group(2) @binding(13) var leafTint: texture_2d_array<f32>;/*end*/
${LEAF_TABLE_WGSL}${LEAF_FLUTTER_WGSL}
struct LeafStand {
  place: vec4f,      // in the view; w 0 where there is nothing to draw
  normal: vec3f,     // of the upper face, in the view
  along: vec3f,      // the way of its midrib
  sunAt: vec4f,      // the place as the shadow maps take it
  tone: vec3f,       // the colour of the leaves of this plant's sprig
  snow: f32,         // the snow on the plant, 0 to 1
  wood: vec2f,       // the roof over the plant, how high up it this is
  up: vec3f,         // the way the plant stands, in the view
  out: vec3f,        // the way out of the bough this sprig is part of
}
struct LeafVOut {
  @builtin(position) position: vec4f,
  @location(0) place: vec3f,
  @location(1) normal: vec3f,
  @location(2) along: vec3f,
  @location(3) sunAt: vec4f,
  @location(4) uv: vec4f,                        // on the blade, then the wood of its stand
  @location(5) @interpolate(flat) tone: vec4f,   // its colour, how much sky its sprig has
  @location(6) @interpolate(flat) kind: vec2u,   // shape (255 twig, 254 stalk); age, and over that the snow, eight bits each
  @location(7) @interpolate(flat) own: vec4f,    // the way its plant stands, its own lot
  @location(8) open: vec2f,                      // sky over and under it here, past the leaves of its sprig
  @location(9) @interpolate(flat) mass: vec2f,   // how far its bough faces the sun here, and the sky
}
struct LeafPose { at: vec3f, normal: vec3f, along: vec3f }
fn leafPose(position: vec3f, normal: vec3f, along: vec3f, hinge: vec4f, s: LeafSprig) -> LeafPose {
  let p = leafFlutter(position, hinge, s.lot, ${clock.time}, ${clock.wind});
  let side = normalize(cross(s.axis, s.face));
  let across = side * sign(s.hand);
  return LeafPose(s.base + (side * (s.hand * p.x) + s.axis * p.y + s.face * p.z) * s.len,
    across * normal.x + s.axis * normal.y + s.face * normal.z, across * along.x + s.axis * along.y + s.face * along.z);
}
${LEAF_BLADE_WGSL}${LEAF_WEAR_WGSL}
var<private> skyShare: vec3f;    // of the light of the open sky, over pi
var<private> skyOver: vec3f;     // what else comes from above, and from below
var<private> skyUnder: vec3f;
var<private> skyUp: vec3f;       // the zenith, in the view
var<private> leafShade: f32;     // what the shadow maps leave of the sun
/*maps*/fn leafShadow(in: LeafVOut, pixel: vec2f) -> f32 {
  let map = lights.directionalLightShadows[0];
  return select(1.0, getShadow(map.shadowMapSize, map.shadowIntensity, map.shadowBias, map.shadowRadius, in.sunAt, pixel), object.receiveShadow > 0.5);
}/*else
// A flake is a few pixels wide and dozens of them lie behind each other: one look at the maps for each
// corner, a little to the side of it, and by each flake to another. Together they have a soft edge, as
// the many looks of getShadow give one surface. Where two maps give way to each other every flake
// keeps to one of them.
fn flakeTap(layer: u32, lot: f32, sunAt: vec4f, aside: vec2f) -> f32 {
  let params = lights.cascadeParams[layer];
  let fade = lights.cascadeFade[layer];
  let now = lot < fade.x;
  var at = lights.cascadeMatrices[layer] * sunAt;
  if (!now) { at = lights.cascadeFormer[layer] * sunAt; }
  if (any(at.xyz < vec3f(0.0)) || any(at.xyz > vec3f(1.0))) { return 1.0; }
  let z = at.z - (min(0.001, params.y * 0.1) + params.y * 0.7) * params.z;
  return mix(1.0, textureSampleCompareLevel(directionalShadowMap, shadowSampler, vec2f(at.x, 1.0 - at.y) + aside / lights.cascadeResolution,
    i32(select(u32(fade.y), layer, now)), z), params.w);
}
fn leafShadow(in: LeafVOut, pixel: vec2f) -> f32 {
  let d = length(in.sunAt.xyz);
  if (object.receiveShadow < 0.5 || lights.cascadeCount == 0u) { return 1.0; }
  let last = lights.cascadeCount - 1u;
  if (d >= lights.cascadeParams[last].x) { return 1.0; }
  let turn = 6.2831853 * in.own.w;
  let aside = vec2f(cos(turn), sin(turn)) * (0.3 + 0.9 * fract(in.own.w * 53.7));
  let radius = lights.cascadeParams[cascadeIndex(d)].x;
  let lot = fract(in.own.w * 17.3);
  let layer = cascadeIndex(d) + select(0u, 1u, lot < smoothstep(radius * 0.85, radius, d));
  var seen = 1.0;
  if (layer <= last) { seen = flakeTap(layer, lot, in.sunAt, aside); }
  if (lights.contactLayer > 0u) { seen = min(seen, flakeTap(lights.contactLayer, lot, in.sunAt, aside)); }
  return mix(1.0, seen, lights.directionalLightShadows[0].shadowIntensity);
}*/
fn leafSky(n: vec3f) -> vec3f {
  var e = getAmbientLightIrradiance(lights.ambientLightColor);
  for (var i = 0u; i < lights.numHemisphereLights; i++) { e += getHemisphereLightIrradiance(lights.hemisphereLights[i], n); }
  return e * skyShare + mix(skyUnder, skyOver, 0.5 + 0.5 * dot(n, skyUp));
}
// (what a leaf mirrors from the side is the next plant)
fn leafGlint(r: vec3f, rough: f32) -> vec3f { return leafSky(r) * smoothstep(-0.05, 0.75, dot(r, skyUp)); }
/*maps*/// a map read through cubic weights
fn leafSmooth(map: texture_2d_array<f32>, uv: vec2f, shape: i32) -> vec4f {
  let size = vec2f(textureDimensions(map));
  let p = uv * size - 0.5;
  let i = floor(p);
  let f = p - i;
  let g = 1.0 - f;
  let w0 = g * g * g / 6.0;
  let w1 = (4.0 - 6.0 * f * f + 3.0 * f * f * f) / 6.0;
  let w3 = f * f * f / 6.0;
  let a = w0 + w1;
  let b = 1.0 - a;
  let lo = (i - 0.5 + w1 / a) / size;
  let hi = (i + 1.5 + w3 / b) / size;
  return a.y * (a.x * textureSampleLevel(map, leafSampler, lo, shape, 0.0) + b.x * textureSampleLevel(map, leafSampler, vec2f(hi.x, lo.y), shape, 0.0))
    + b.y * (a.x * textureSampleLevel(map, leafSampler, vec2f(lo.x, hi.y), shape, 0.0) + b.x * textureSampleLevel(map, leafSampler, hi, shape, 0.0));
}/*end*/
${host}
// What comes nearer to the eye than a hand gives way straight ahead of it. It looks the same from there, but
// the near plane no longer cuts twigs and stalks open.
fn beforeEye(place: vec4f) -> vec4f {
  let far = length(place.xyz);
  return select(place, vec4f(place.xyz * (0.2 / max(far, 1e-3) + 0.4444), place.w), far < 0.36);
}
fn leafCorner(position: vec3f, normal: vec4f, along: vec4f, uv: vec2f, hinge: vec4f, kind: vec4u, im0: vec4f, im1: vec4f, im2: vec4f, im3: vec4f) -> LeafVOut {
  let s = leafSprig(i32(im0.w));
  let pose = leafPose(position, normal.xyz, along.xyz, hinge, s);
  let stand = leafStand(pose.at, pose.normal, pose.along, s, im0, im1, im2, im3);
  var out: LeafVOut;
  out.position = frame.projectionMatrix * beforeEye(stand.place);
  if (stand.place.w == 0.0) { out.position = vec4f(0.0); }
  out.place = -stand.place.xyz;
  out.normal = stand.normal;
  out.along = stand.along;
  out.sunAt = stand.sunAt;
  out.uv = vec4f(uv, stand.wood);
  out.tone = vec4f(stand.tone, s.open);
  out.kind = vec2u(kind.x, kind.y | (u32(255.0 * saturate(stand.snow)) << 8u));
  out.open = vec2f(kind.zw) / 255.0;
  out.own = vec4f(stand.up, fract(hinge.w + 7.31 * s.lot));
  out.mass = vec2f(dot(stand.out, lights.directionalLights[0].direction), dot(stand.out, stand.up));
  return out;
}
struct LeafSeen {
  face: vec3f, rough: f32,   // the face looked at
  body: vec3f,               // its colour
  light: vec3f,              // what it sends to the eye
}
fn leafSeen(in: LeafVOut, blade: Blade, wooden: bool, pixel: vec2f) -> LeafSeen {
  var b = blade;
  let v = select(normalize(in.place), vec3f(0.0, 0.0, 1.0), frame.isOrthographic > 0.5);
  let g = normalize(in.normal);
  let front = dot(g, v) > 0.0;
  let age = f32(in.kind.y & 255u) / 255.0;
  let wet = U.uFilm.x * (1.0 - smoothstep(22.0, 180.0, length(in.place)));
  // no two leaves are quite one green, and the youngest are the yellowest
  let hue = in.own.w - 0.5;
  var tone = in.tone.rgb * (1.0 + 0.34 * vec3f(hue * 0.7, hue * 0.4, -hue * 0.6)) * mix(vec3f(1.75, 1.35, 1.05), vec3f(1.0), smoothstep(0.1, 0.75, age));
  var n = g;
  if (wooden) {
    // the twig, and the stalk that is half leaf
    b = Blade(vec2f(0.0), 0.0, 1.0, vec3f(1.0), 0.8);
    let bark = vec3f(1.05, 0.74, 0.5) * (0.45 * dot(in.tone.rgb, vec3f(0.2126, 0.7152, 0.0722)) + 0.045);
    // (its bark: streaks along it, pale pores, and green on the side the rain comes to)
    let t = normalize(in.along); let level_ = normalize(cross(t, in.own.xyz) + vec3f(1e-5)); let rise = cross(level_, t);
    let turn = dot(g, level_) * 2.3 + dot(g, rise) * 1.1; let run = in.uv.y * 24.0; let near = 1.0 - smoothstep(1.2, 3.5, length(in.place));
    let streak = wearNoise(vec2f(turn * 5.0, run * 0.55), 3.0 + in.own.w); let fleck = wearNoise(vec2f(turn * 9.0, run * 4.0), 11.0 + in.own.w); let spot = smoothstep(0.70, 0.80, wearNoise(vec2f(turn * 4.0, run * 6.0), 23.0));
    let film = smoothstep(0.45, 0.75, 0.55 * dot(g, in.own.xyz) + 0.8 * fleck);
    let worn = mix(bark * (0.52 + 0.62 * streak + 0.42 * fleck), bark * vec3f(1.75, 1.7, 1.55), 0.7 * spot);
    tone = select(mix(bark, mix(worn, dot(bark, vec3f(0.33)) * vec3f(0.92, 1.12, 0.42), 0.55 * film), near), tone * vec3f(1.5, 1.12, 0.8), in.kind.x == 254u);
    n = select(normalize(g + near * (0.55 * (streak - 0.5) * level_ + 0.6 * (fleck - 0.5) * t + 0.35 * spot * rise)), g, in.kind.x == 254u);
  } else {
    n = bladeNormal(g, normalize(in.along), b.slope);
  }
  b.rough = min(b.rough, mix(b.rough, 0.24, 0.65 * wet));
  tone *= 1.0 - 0.28 * wet;
  let glow = bladeGlow(tone) * mix(1.25, 1.0, age);
  let look = front || wooden;
  let face = n * select(-1.0, 1.0, look);
  skyUp = in.own.xyz;
  var light = leafLight(in, face, pixel);
  light.open = in.open * mix(0.18, 1.0, pow(in.tone.w, 0.9));
  // deep in the plant the gaps are finer than the shadow maps
  light.sun *= mix(0.45, 1.0, smoothstep(0.05, 0.6, in.tone.w));
  // Some steps off no leaf is seen for itself, only the bough: that has a side
  // to the sun and one in its own shade, which the maps out there are too
  // coarse to draw.
  let off = smoothstep(${MASS.from}, ${MASS.to}, length(in.place));
  light.sun *= mix(1.0, ${MASS.sun[0]} + ${MASS.sun[1]} * clamp((in.mass.x + 0.35) / 1.35, 0.0, 1.0), off);
  light.open *= mix(1.0, ${MASS.sky[0]} + ${MASS.sky[1]} * (0.5 + 0.5 * in.mass.y), off);
  // what the leaves about it throw on it
  light.bounce = tone * vec3f(1.1, 1.2, 0.7) * (0.30 + 0.5 * in.tone.w) * (leafSky(skyUp) + light.bounce);
  var body = bladeBody(front, tone, b);
  var shown = bladeShade(select(n, face, wooden), v, look, tone, glow, b, light);
  let much = f32(in.kind.y >> 8u) / 255.0;
  if (much > 0.0) {
    // (it lies on the bough, over leaves and gaps alike: what faces the sky of one shows it)
    let lies = smoothstep(1.02 - 0.66 * much, 1.24 - 0.66 * much, 0.44 + 0.29 * in.mass.y + 0.44 * in.tone.w) * mix(0.34, 1.0, smoothstep(-0.10, 0.45, dot(g * select(-1.0, 1.0, front), in.own.xyz)));
    let white = vec3f(0.74, 0.79, 0.86); body = mix(body, white, lies);
    shown = mix(shown, white * (light.sun * saturate(0.25 + 0.75 * dot(in.own.xyz, light.l)) + light.open.x * leafSky(in.own.xyz)), lies);
  }
  for (var i = 0u; i < lights.numPointLights; i++) {
    let lamp = getPointLightInfo(lights.pointLights[i], -in.place);
    let c = dot(face, lamp.direction);
    shown += lamp.color * nearLamp(lights.pointLights[i], -in.place) * RECIPROCAL_PI * (body * max(c, 0.0) + bladeSent(glow, b) * max(-c, 0.0));
  }
  shown = leafAir(in, shown);
  if (U.fog > 0.5) { shown = applyFog(shown, in.place.z); }
  return LeafSeen(face, b.rough, body, shown);
}
//[blades
@vertex fn vs(${corner}, ${inputs}) -> LeafVOut { return leafCorner(position, normal, along, uv, hinge, kind, im0, im1, im2, im3); }
@diagnostic(off, derivative_uniformity)
@fragment fn fs(in: LeafVOut) -> @location(0) vec4f {
  let shape = i32(in.kind.x % ${LEAF_SHAPES}u);
  var relief = textureSample(leafRelief, leafSampler, in.uv.xy, shape);
  var tint = textureSample(leafTint, leafSampler, in.uv.xy, shape);
  // nearer than the maps are fine a slanting vein would have steps in it
  let coarse = 1.0 - smoothstep(0.4, 0.85, length(fwidth(in.uv.xy)) * f32(textureDimensions(leafRelief).x));
  if (coarse > 0.0) {
    relief = mix(relief, leafSmooth(leafRelief, in.uv.xy, shape), coarse);
    tint = mix(tint, leafSmooth(leafTint, in.uv.xy, shape), coarse);
  }
  let wooden = in.kind.x > 200u;
  var b = bladeTexel(relief, tint);
  if (!wooden && b.edge < -0.1 * fwidth(b.edge)) { discard; }
  if (!wooden) {
    let wear = leafWear(in.uv.xy * vec2f(f32(in.kind.x / ${LEAF_SHAPES}u) / 32.0, 1.0), b.edge, in.own.w, length(in.place), U.uFilm.x);
    if (wear.left < 0.0) { discard; }
    b.tint = mix(b.tint, b.tint * vec3f(1.95, 1.28, 0.55), 0.75 * wear.pale * (1.0 - wear.dead));
    b.tint = mix(b.tint, vec3f(1.5, 0.56, 0.42) * (0.35 + 0.5 * dot(b.tint, vec3f(0.33))), 0.92 * wear.dead);
    b.through *= 1.0 - 0.55 * wear.dead; b.rough = mix(b.rough, 0.85, wear.dead);
    if (wear.drop > 0.0) { b.slope = mix(b.slope, wear.slope, wear.drop); b.rough = mix(b.rough, 0.07, wear.drop); b.tint *= 1.0 - 0.18 * wear.drop; }
  }
  let seen = leafSeen(in, b, wooden, fragCoordGL(in.position));
  // @lighting exportMaterial(seen.face, seen.rough, 0.0, seen.body);
  return vec4f(seen.light, 1.0);
}
//blades]

struct LeafShadow {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) shape: u32,
}
@vertex fn vs_shadow(@location(0) position: vec3f, @location(3) uv: vec2f, @location(4) hinge: vec4f, @location(5) kind: vec4u, ${inputs}) -> LeafShadow {
  let s = leafSprig(i32(im0.w));
  let place = leafPlace(leafPose(position, vec3f(0.0), vec3f(0.0), hinge, s).at, s, im0, im1, im2, im3);
  return LeafShadow(select(frame.projectionMatrix * place, vec4f(0.0), place.w == 0.0), uv, kind.x);
}
@fragment fn fs_shadow(in: LeafShadow) {
  /*maps*/if (in.shape < 200u && textureSampleLevel(leafRelief, leafSampler, in.uv, i32(in.shape % ${LEAF_SHAPES}u), 3.0).w < 0.5) { discard; }/*end*/
}
`;
}

// The same for flakes (vegetation/procgen/leaf-sprig.js): of one even skin, with
// what the maps say of the kind in the place of its uv. Nothing of them is cut
// away, so that they hide each other before they are lit. A flake is a few
// pixels wide, and dozens of them may lie behind each other: the light is
// worked out at its corners, and a pixel has next to nothing to do.
const FLAKES_WGSL = /* wgsl */`
struct FlakeVOut {
  @builtin(position) position: vec4f,
  @location(0) light: vec3f,
  @location(1) face: vec3f,
  @location(2) @interpolate(flat) body: vec4f,   // its colour, how rough it is
}
@vertex fn vs(${corner}, ${inputs}) -> FlakeVOut {
  let at = leafCorner(position, normal, along, uv, hinge, kind, im0, im1, im2, im3);
  if (at.position.w == 0.0) { return FlakeVOut(vec4f(0.0), vec3f(0.0), vec3f(0.0), vec4f(0.0)); }
  // (it is as bent as the leaves it stands for: no flake flashes whole)
  let seen = leafSeen(at, Blade(vec2f(0.0), uv.x, 1.0, vec3f(1.0), max(uv.y, 0.56)), false, vec2f(0.0));
  return FlakeVOut(at.position, seen.light, seen.face, vec4f(seen.body, seen.rough));
}
@fragment fn fs(in: FlakeVOut) -> @location(0) vec4f {
  // @lighting exportMaterial(normalize(in.face), in.body.a, 0.0, in.body.rgb);
  return vec4f(in.light, 1.0);
}`;
const evenLeaves = new Map();
export function evenLeafWGSL(code) {
  if (!evenLeaves.has(code)) evenLeaves.set(code, code.replace(/\/\/\[blades[\s\S]*?\/\/blades\]/, () => FLAKES_WGSL)
    .replace(/\/\*maps\*\/[\s\S]*?\/\*(?:end\*\/|else([\s\S]*?)\*\/)/g, (_, instead) => instead ?? ''));
  return evenLeaves.get(code);
}

/** The material of the leaves that ride on the plants of `source`, a ported plant material. */
export function leafMaterial(source, code, textures) {
  const from = source.userData.wgslWorld;
  const material = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  material.name = `${source.name || 'plant'} leaves`;
  // everything that moves and lights the plant is read where the plant reads it
  const uniforms = Object.assign(Object.create(from.uniforms), {
    leafRelief: { get value() { return leafMaps(material.userData.leafKind).relief; } },
    leafTint: { get value() { return leafMaps(material.userData.leafKind).tint; } },
  });
  material.userData.wgslWorld = {
    code, layout: from.layout, uniforms,
    // All variants of this sprig read the same plant, textures and wind.
    // The eye updates reach once, outside the shadow cascade loop.
    bindingScope: from.bindingScope,
    cascadeInvariant: from.cascadeInvariant,
    attributes: [['position', 'vec3f'], ['normal', 'vec4f'], ['along', 'vec4f'], ['uv', 'vec2f'], ['hinge', 'vec4f'], ['kind', 'vec4u']],
    instanceVertex: 'vs',
    textures: [...textures,
      { binding: 10, uniform: 'leafTable', kind: '2d', sampleType: 'unfilterable-float', texelData: true },
      { binding: 11, uniform: 'leafRelief', kind: 'array', sampler: { binding: 12 } },
      { binding: 13, uniform: 'leafTint', kind: 'array' }],
    phase: 'opaque', castShadow: true, shadowVertex: 'vs_shadow', shadowEntry: 'fs_shadow', shadowLocations: [0, 3, 4, 5],
    state: { depthTest: true, depthWrite: true, cullMode: 'none', blend: 'none' },
    beforeBind: from.beforeBind,
  };
  // (and for the leaves too far off for maps)
  material.userData.flakes = () => {
    const even = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide }), port = material.userData.wgslWorld;
    even.name = `${material.name} far off`;
    even.userData.wgslWorld = { ...port, code: evenLeafWGSL(code), uniforms: Object.create(from.uniforms), textures: port.textures.filter(({ binding }) => binding !== 11 && binding !== 13) };
    return even;
  };
  return material;
}
