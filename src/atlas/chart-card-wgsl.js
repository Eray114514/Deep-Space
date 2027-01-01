// One more pass over a page of ground (ground-pages-wgsl.js): the part of a map that lies on it,
// how high the land is and what colour. The colours are those of land-look.js, term by term.
import { CLAY } from '../landform/palette.js';
import { GROUND_PASSES, FIELD, RIM } from '../webgpu/world/ground-pages-wgsl.js';

export const SHEET_WORDS = 24, LOOK_WORDS = 56;
const v3 = (c) => `vec3f(${c.map((x) => x.toFixed(6)).join(', ')})`;

export const CHART_PASS = /* wgsl */`
${GROUND_PASSES}
struct Sheet {
  here: vec4f,                    // its middle; w tangent of half its width
  east: vec4f, north: vec4f,      // w of east: metres to a pixel in the middle
  first: vec2i, size: vec2i,      // the pixels of this page
  across: i32, rows: i32, spare: vec2i,
}
struct Look {
  land: array<vec4f, 10>,         // landPalette of palette.js
  deep: vec4f, shoal: vec4f,      // the sea; w its level; w 1 for a world of minerals
  snow: vec4f,                    // latitude of the caps, the band the line frays in, 1 if any lies
  own: vec4f,
}
@group(1) @binding(0) var<uniform> sheet: Sheet;
@group(1) @binding(1) var<uniform> look: Look;
@group(1) @binding(2) var<storage, read_write> colours: array<u32>;
@group(1) @binding(3) var<storage, read_write> heights: array<f32>;

// terrainField of the ground's shader
fn latticeValue(at: vec3f) -> f32 { var p = fract(at * 0.1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
fn N(at: vec3f) -> f32 {
  let c = floor(at); let q = at - c; let w = q * q * q * (q * (q * 6.0 - 15.0) + 10.0); var on = array<f32, 2>(0.0, 0.0);
  for (var k = 0; k < 2; k++) {
    let z = f32(k); on[k] = mix(mix(latticeValue(c + vec3f(0.0, 0.0, z)), latticeValue(c + vec3f(1.0, 0.0, z)), w.x), mix(latticeValue(c + vec3f(0.0, 1.0, z)), latticeValue(c + vec3f(1.0, 1.0, z)), w.x), w.y);
  }
  return mix(on[0], on[1], w.z);
}

struct Lie { h: f32, crease: f32, rock: f32, river: f32, moist: f32, wood: f32, marsh: f32, tilt: f32 }
fn texelAt(p: vec2i) -> u32 { let c = clamp(p, vec2i(0), vec2i(${FIELD - 1})); return u32(c.y * ${FIELD} + c.x) * 3u; }
fn highAt(p: vec2f) -> f32 {
  let i = vec2i(floor(p)); let f = p - floor(p);
  return mix(mix(field[texelAt(i)].x, field[texelAt(i + vec2i(1, 0))].x, f.x), mix(field[texelAt(i + vec2i(0, 1))].x, field[texelAt(i + 1)].x, f.x), f.y);
}
fn lieAt(p: vec2f) -> Lie {
  let i = vec2i(floor(p)); let f = p - floor(p); var a = vec4f(0.0); var b = vec4f(0.0); var marsh = 0.0;
  for (var k = 0; k < 4; k++) {
    let o = texelAt(i + vec2i(k & 1, k >> 1u)); let w = select(1.0 - f.x, f.x, (k & 1) == 1) * select(1.0 - f.y, f.y, k > 1); var g = field[o];
    marsh += w * max(-g.z, 0.0); g.z = max(g.z, 0.0); g.w = clamp(g.w, -4000.0, 4000.0); a += w * g; b += w * field[o + 1u];
  }
  let rise = vec2f(highAt(p + vec2f(1.0, 0.0)) - highAt(p - vec2f(1.0, 0.0)), highAt(p + vec2f(0.0, 1.0)) - highAt(p - vec2f(0.0, 1.0))) / (2.0 * page.out_.w);
  return Lie(a.x, a.y, a.z, a.w, b.x, b.y, marsh, length(rise));
}

fn lineOf(y: f32) -> f32 { return world.cover.x * (1.0 - 0.65 * smoothstep(0.45, 0.95, y) - 0.33 * smoothstep(0.88, 0.99, y)); }
fn snowAt(d: vec3f, h: f32) -> f32 {
  let lat = beltAt(world.zone, d) + 0.06 * noise(2u, d * 2.0); let line = lineOf(lat); let band = look.snow.y;
  let polar = smoothstep(look.snow.x, look.snow.x + 0.07, lat); if (polar == 1.0 || h > line + 2.401 * band) { return 1.0; } if (h < line - 1.851 * band) { return polar; }
  let q = d * (world.R + h); let torn = h + band * (2.6 * (N(q * 0.00075 + 2.9) - 0.5) + 1.1 * (N(q.zxy * 0.0052) - 0.5));
  return max(smoothstep(line, line + band * 0.55, torn), polar);
}

const TURF = 0; const STRAW = 1; const HEATH = 2; const EARTH = 3; const DESERT = 4; const PALE = 5; const DARK = 6; const RUST = 7; const BEACH = 8;
fn land(i: i32) -> vec3f { return look.land[i].xyz; }

// LandLook.cover
fn living(d: vec3f, g: Lie, metres: f32) -> vec3f {
  let p = d * world.R; let shield = N(p * 0.0000031 + 2.1); let w = shield - 0.5; let province = N(p.yzx * 0.0000078 + w * vec3f(3.4, -2.6, 1.9) + 5.0);
  let high = g.h / lineOf(beltAt(world.zone, d)); let moist = g.moist - 0.1 * g.crease; let cold = smoothstep(0.74, 1.04, high); let bald = smoothstep(0.42, 0.90, high - 0.25 * moist);
  let wet = smoothstep(-0.2, 0.2, moist); let hold = (0.84 + 0.22 * wet) * (1.0 - bald) + 0.56 * bald;
  let rock = max(smoothstep(hold, hold + 0.36, g.tilt), g.rock * ((0.44 - 0.28 * wet) * (1.0 - bald) + 1.14 * bald));
  let green = smoothstep(-0.30, 0.34, moist); let bare = 1.0 - smoothstep(-0.74, -0.42, moist);
  var c = mix(land(STRAW), land(TURF), green) * (1.0 + (province - 0.5) * vec3f(0.48, 0.35, 0.16));
  // (a little of the weave of the meadows, that the plains are not one flat tint)
  let weave = (N(p.zxy * 0.000071 + 2.2 * w) - 0.5) * (1.0 - smoothstep(2600.0, 9000.0, metres)); c *= 1.0 + weave * vec3f(0.30, 0.22, 0.10);
  c = mix(c, land(HEATH) * 1.1 * (vec3f(1.18, 0.98, 0.82) * (1.0 - green) + vec3f(0.94, 1.08, 0.86) * green), 0.85 * smoothstep(0.52, 0.82, high));
  let far = 1.0 - smoothstep(9000.0, 26000.0, metres); let tract = province + 0.5 * far * (N(p.zxy * 0.000033 + province * 5.0) - 0.5) + 0.35 * weave;
  var soil = mix(land(EARTH), land(DESERT), 1.0 - smoothstep(-0.74, -0.48, moist));
  soil *= mix(vec3f(1.0), vec3f(1.20, 1.18, 1.12), smoothstep(0.55, 0.63, tract)); soil = mix(soil, mix(land(RUST), land(DARK), 0.35), 0.82 * (1.0 - smoothstep(0.37, 0.46, tract)));
  soil *= 1.0 + smoothstep(0.50, 0.72, shield) * vec3f(0.10, -0.16, -0.34);
  c = mix(c, soil, bare); let stone = mix(land(DARK), land(PALE), 0.5);
  c = mix(c, mix(stone, land(PALE), 0.35), (1.0 - rock) * cold * 0.55); c = mix(c, stone, rock);
  // a marsh is dark with its water
  return mix(c, c * vec3f(0.62, 0.66, 0.58), 0.7 * g.marsh);
}

fn fade(v: f32, lo: f32, hi: f32, metres: f32) -> f32 { return mix(v, 0.5, smoothstep(lo, hi, metres)) - 0.5; }
fn askew(p: vec3f) -> vec3f { return vec3f(dot(p, vec3f(0.36, 0.48, -0.8)), dot(p, vec3f(-0.8, 0.6, 0.0)), dot(p, vec3f(0.48, 0.64, 0.6))); }
fn aslant(p: vec3f) -> vec3f { return vec3f(dot(p, vec3f(0.6, 0.0, 0.8)), dot(p, vec3f(0.48, 0.8, -0.36)), dot(p, vec3f(-0.64, 0.6, 0.48))); }
fn patchy(s: vec3f, l: vec3f, k: f32, o: f32) -> f32 { return 0.5 + 0.66 * (N(s * k + o) + N(l * (1.31 * k) + o + 9.0) - 1.0); }

// mineralColourAt of palette.js
fn mineral(d: vec3f, g: Lie, metres: f32) -> vec3f {
  let P = d * world.R; let h = g.h; let tilt = g.tilt; let crease = clamp(g.crease, -1.0, 1.0); let own = look.own.xyz; let s = askew(P); let l = aslant(P);
  let turned_ = N(s * 0.0000137 + own.zxy) - 0.5; let shield = N(P * 0.0000031 + own.yzx + turned_ * vec3f(0.24, -0.24, 0.15)) - 0.5;
  let patch_ = 0.62 * (N(P.yzx * 0.0000078 + shield * vec3f(1.6, -1.3, 1.0) + own.zxy) - 0.5) + 0.5 * turned_; let q = patch_ * 1.4;
  let weave = fade(N(P.zxy * 0.000019 + q), 10000.0, 26000.0, metres); let r = weave * 1.7;
  let realm = N(d * 3.1 + own + vec3f(0.9 * shield, -0.7 * shield + 0.13 * patch_, -shield)) - 0.5; let clime = N(d * 1.27 + own.zxy + vec3f(0.5 * shield, -0.5 * shield, 0.08 * patch_)) - 0.5;
  let afield = smoothstep(1500.0, 6000.0, metres); let tall = afield * (clamp(h / 1500.0, 0.0, 1.6) - 0.5); let province = patch_ * (1.0 - 0.84 * afield); let belt = weave * (1.0 - 0.72 * afield);
  let district = fade(N(P.zxy * 0.000071 + r), 2600.0, 7000.0, metres); let vein = fade(N(P.yzx * 0.000063 + q + 17.7), 2900.0, 8000.0, metres);
  let a = fade(N(s * 0.00041 + 5.3), 500.0, 1500.0, metres); let e = fade(N(l * 0.00057 + a * 1.9 + 11.9), 360.0, 1100.0, metres);
  let b = fade(patchy(s, l, 0.0027, a * 1.6), 110.0, 420.0, metres); let c = fade(patchy(s, l, 0.017, b * 1.3), 12.0, 45.0, metres); let f = fade(N(s * 0.094 + c * 1.1), 2.0, 9.0, metres);
  let broken = b * 0.55 + c * 0.6 + f * 0.45; let far = smoothstep(400.0, 4000.0, metres); let soft = 0.07 * far + 0.05 * afield;
  let worn = 0.48 - 0.22 * tall + 0.5 * clime + 0.8 * realm + 0.8 * province + 0.4 * belt + 0.9 * district + 0.7 * a + 0.45 * broken;
  let high = smoothstep(350.0, 1300.0, h); let iron = 0.38 + 0.22 * high + 0.20 * tall - 0.6 * clime - 0.6 * realm + shield + 0.4 * belt + vein + 0.9 * e - 0.4 * broken - 0.08 * crease;
  // the hills
  let clay = land(PALE) * ${v3(CLAY)}; let W = vec4f(-soft, soft, 0.0, 0.0);
  var b1 = mix(land(HEATH), land(PALE), smoothstep(0.28 + W.x, 0.60 + W.y, worn)); b1 = mix(b1, clay, 0.85 * smoothstep(0.58 + W.x, 0.74 + W.y, worn) * (1.0 - smoothstep(0.42 + W.x, 0.56 + W.y, iron)));
  b1 = mix(b1, land(EARTH), 0.9 * smoothstep(0.46 + W.x, 0.60 + W.y, iron)); b1 = mix(b1, land(RUST), 0.85 * smoothstep(0.64 + W.x, 0.80 + W.y, iron)); b1 = mix(b1, land(DARK), 0.85 * (1.0 - smoothstep(0.14 + W.x, 0.27 + W.y, worn)));
  b1 = mix(b1, land(PALE), 0.24 * max(crease, 0.0)) * (1.0 - 0.24 * max(-crease, 0.0)) * (1.0 + 0.24 * c);
  // the plains
  let low = 1.0 - smoothstep(120.0, 800.0, h); let tract = 0.5 - 0.10 * tall - 0.45 * afield * shield - 0.7 * realm - (0.8 * patch_ - 0.4 * weave) * (1.0 - 0.95 * afield) + 0.8 * vein + 0.35 * a + 0.35 * broken;
  let brine = 0.17 - afield * (0.10 + 0.22 * (1.0 - low)) - 0.5 * shield + 0.4 * province + 0.3 * belt + 0.7 * district + 0.7 * a + 0.5 * broken + 0.50 * low + 0.12 * g.moist;
  var b2 = mix(land(DESERT), land(EARTH), 0.60 * smoothstep(0.40 + W.x, 0.68 + W.y, iron)); b2 = mix(b2, land(HEATH), 0.7 * (1.0 - smoothstep(0.30 + W.x, 0.52 + W.y, worn)));
  let salt = smoothstep(0.60 + W.x, 0.67 + W.y, brine); let flow = smoothstep(0.56 + W.x, 0.68 + W.y, tract);
  b2 = mix(b2, land(STRAW), (0.8 - 0.4 * far) * smoothstep(0.50 + W.x, 0.57 + W.y, brine) * (1.0 - smoothstep(0.62 + W.x, 0.68 + W.y, brine))); b2 = mix(b2, land(BEACH), 0.9 * salt); b2 = mix(b2, land(DARK), 0.92 * flow);
  let river = min(g.river, 9000.0); let spread = (1.0 - smoothstep(0.20, 1.0, river / (95.0 + 190.0 * saturate(0.5 + 1.7 * e + 0.9 * b)) + 0.9 * broken)) * (1.0 - far); let slime = 1.0 - smoothstep(6.0, 34.0, river + 40.0 * broken + metres * 0.5);
  b2 = mix(b2, mix(land(DARK), land(DESERT), clamp(0.30 + 0.9 * b + 0.5 * c, 0.0, 0.8)), 0.8 * spread); b2 = mix(b2, land(TURF), 0.8 * slime);
  b1 = mix(b2, b1, mix(smoothstep(0.05, 0.20, tilt + 0.10 * broken), 0.25 + 0.65 * smoothstep(150.0, 1500.0, h), far));
  // rock, in beds that lie tilted and bent
  let rock = max(smoothstep(0.66, 1.02, tilt + 0.5 * broken), mix(smoothstep(0.44, 0.78, g.rock * 0.8 + 0.6 * broken), 0.6 * g.rock, smoothstep(110.0, 420.0, metres)));
  let dip = 700.0 * (N(P * 0.000043 + 2.7) - 0.5) + 170.0 * a + 46.0 * b; let bed = (h + dip + dot(P, vec3f(0.031, -0.022, 0.026))) * 0.0061; let kind = fade(N(vec3f(bed, a * 1.7, 4.1)), 45.0, 170.0, metres) + 0.5;
  b1 = mix(b1, mix(mix(land(DARK), land(PALE), smoothstep(0.30, 0.62, kind)), land(RUST), 0.8 * smoothstep(0.55, 0.75, iron)) * (0.62 + 0.3 * kind), 0.8 * rock);
  // dust, in streaks as long as the winds that laid them
  if (afield > 0.0) {
    let lie = (P.y + 0.30 * P.x - 0.22 * P.z) * 0.0000155 + shield * 1.1 + realm * 1.6; let wide = fade(N(vec3f(d.x * 6.3 + own.x, lie, d.z * 6.3 + own.z)), 12000.0, 32000.0, metres); let thin = fade(N(vec3f(d.x * 13.0 + own.y, lie * 2.6 + 7.1, d.z * 13.0 + own.x)), 4500.0, 12000.0, metres);
    let streak = wide + 0.6 * thin; let blown = afield * smoothstep(-0.10, 0.14, 0.7 * clime - realm - 0.4 * tall); b1 = mix(b1, land(DESERT), 0.42 * blown * smoothstep(0.06, 0.36, streak)) * (1.0 - 0.18 * blown * smoothstep(0.06, 0.36, -streak));
  }
  // shores: rings of salt, sulphur and iron where the water has stood
  if (h < 14.0) {
    let ring = h + broken * 4.0; let flat_ = (1.0 - smoothstep(0.25, 0.5, tilt)) * min(1.0, 160.0 / metres);
    b1 = mix(b1, land(RUST), 0.75 * flat_ * (1.0 - smoothstep(6.0, 11.0, ring))); b1 = mix(b1, land(STRAW), flat_ * (1.0 - smoothstep(3.2, 5.0, ring))); b1 = mix(b1, land(BEACH), flat_ * (1.0 - smoothstep(1.6, 2.6, ring)));
  }
  let bar = (1.0 - smoothstep(4.0, 26.0, g.river)) * (1.0 - smoothstep(0.12, 0.45, tilt)) * (1.0 - smoothstep(12.0, 55.0, metres)); b1 = mix(b1, land(DARK), 0.6 * bar); return mix(b1, land(RUST), 0.8 * bar * (1.0 - smoothstep(1.0, 4.0, g.river)));
}

fn encoded(c: vec3f) -> vec3f { let v = max(c, vec3f(0.0)); return select(1.055 * pow(min(v, vec3f(1.0)), vec3f(1.0 / 2.4)) - 0.055, 12.92 * v, v <= vec3f(0.0031308)); }
fn sideOf(d: vec3f) -> i32 { let a = abs(d); if (a.x >= a.y && a.x >= a.z) { return select(1, 0, d.x > 0.0); } if (a.y >= a.z) { return select(3, 2, d.y > 0.0); } return select(5, 4, d.z > 0.0); }

@compute @workgroup_size(8, 8) fn paint(@builtin(global_invocation_id) id: vec3u) {
  let q = vec2i(id.xy); if (any(q >= sheet.size)) { return; }
  let at = sheet.first + q; let c = (vec2f(at) + 0.5 - 0.5 * vec2f(f32(sheet.across), f32(sheet.rows))) * (2.0 * sheet.here.w / f32(sheet.across));
  let d = normalize(sheet.here.xyz + c.x * sheet.east.xyz - c.y * sheet.north.xyz); if (sideOf(d) != page.face) { return; }
  let texel = across(d) * page.size - vec2f(page.first) - 0.5 + ${RIM + 1}.0; let g = lieAt(texel); let metres = page.out_.w; let o = u32(at.y * sheet.across + at.x);
  // Land that stands tall for being looked at from near is not to stand in needles.
  let h = 0.25 * (highAt(texel + vec2f(0.5, 0.5)) + highAt(texel + vec2f(-0.5, 0.5)) + highAt(texel + vec2f(0.5, -0.5)) + highAt(texel - vec2f(0.5, 0.5)));
  heights[o] = select(g.h, h, g.h > 0.0);
  if (g.h < look.deep.w) {
    let deep = 0.6 * exp(g.h / 55.0); colours[o] = pack4x8unorm(vec4f(encoded(mix(look.deep.xyz * 0.55, look.shoal.xyz * 0.8, deep)), 1.0)); return;
  }
  var ground_: vec3f; if (look.shoal.w > 0.0) { ground_ = mineral(d, g, metres); } else { ground_ = mix(living(d, g, metres), vec3f(0.020, 0.034, 0.012), 0.92 * g.wood); }
  if (look.snow.z > 0.0) { let by = min(900.0, 0.42 * g.tilt * metres) + 40.0; ground_ = mix(ground_, vec3f(0.80, 0.84, 0.88), 0.25 * (snowAt(d, g.h - by) + 2.0 * snowAt(d, g.h) + snowAt(d, g.h + by))); }
  // how far it is water: a river as much as it fills of the pixel
  colours[o] = pack4x8unorm(vec4f(encoded(ground_), 0.667 * max(0.0, 1.0 - max(0.0, g.river) / max(60.0, 0.6 * metres))));
}
`;
