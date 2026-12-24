// The skin of a reed (vegetation/procgen/reed-grower.js), for the shrubs' shader in ./scatter-wgsl.js. Its
// leaves and canes lie on the atlas' strip of bark and its heads are a spray of needles: none has a picture
// of its own. What a pixel is of goes by v, in whole turns of the atlas, which a sampler does not see:
//   16 + lot + 0.12 t          a leaf, t along it, and u in metres from its rib
//   -16 - 4 lot, -80 - 4 lot   a cane, green or last year's, and the turns of bark from its root
//   8 to 9                     a head
// (from 128 on it is a leaf of the forest floor: ./great-leaf-wgsl.js)
// Each part fades to its mean before it is finer than a pixel.
export const REED_SKIN_WGSL = /* wgsl */`
struct Reed { texel: vec4f, kind: i32, across: f32, through: f32, at: vec2f, dx: vec2f, dy: vec2f }
fn reedLot(a: f32, b: f32) -> f32 { return fract(sin(a * 12.9898 + b * 78.233) * 43758.5453); }
fn reedNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(reedLot(i.x, i.y), reedLot(i.x + 1.0, i.y), w.x), mix(reedLot(i.x, i.y + 1.0), reedLot(i.x + 1.0, i.y + 1.0), w.x), w.y);
}
// own: what the picture is multiplied by
fn reedOf(uv: vec2f, du: vec2f, dv: vec2f, picture: vec4f, own: vec3f) -> Reed {
  var reed: Reed; reed.texel = picture; reed.through = 1.0; reed.kind = select(select(select(0, 3, uv.y >= 7.9 && uv.y < 99.0), 1, uv.y >= 15.9 && uv.y < 99.0), 2, uv.y < -11.0);
  let lot = select(floor(uv.y) - 16.0, ceil((-uv.y - 16.0) / 4.0), reed.kind == 2);
  reed.at = vec2f((uv.x - 0.03125) / 0.2018, select((uv.y - 16.0 - lot) / 0.12, (uv.y + 15.95 + 4.0 * lot) * 2.0000, reed.kind == 2));
  let scale = vec2f(4.955, select(8.333, 2.0000, reed.kind == 2)); reed.dx = vec2f(du.x, dv.x) * scale; reed.dy = vec2f(du.y, dv.y) * scale;
  if (reed.kind == 0) { return reed; }
  let light = vec3f(0.25, 0.68, 0.07);
  if (reed.kind == 3) {
    // the needles of the spray are its hairs: no green in them, and the sun comes through
    reed.texel = vec4f(vec3f(1.04, 1.0, 0.93) * dot(picture.rgb, light), picture.a); reed.through = 1.12; return reed;
  }
  let strip = textureSampleLevel(mapTex, mapSampler, vec2f(0.03125, 0.37), 5.0).rgb; let base = own * strip; let glow = dot(base, light) * select(1.0, 2.6, reed.kind == 2);
  let near = max(abs(reed.dx) + abs(reed.dy), vec2f(0.00001)); var colour = base;
  if (reed.kind == 1) {
    let s = reed.at.x; let t = reed.at.y; let a = reedLot(lot, 3.0); let b = reedLot(lot, 7.0);
    // cords a millimetre and a half apart, a pale rib, and streaks between
    let fine = 1.0 - smoothstep(0.35, 1.0, near.x / 0.0016); let cords = cos(s * 3927.0); let wide = (0.5 + 0.5 * cos(s * 1386.0 + 0.7 * sin(s * 410.0 + lot))) * (1.0 - smoothstep(0.0012, 0.0036, near.x)); let rib = saturate((0.0010 - abs(s)) / max(near.x, 0.0004) + 0.5) * min(1.0, 0.0020 / near.x) * (1.0 - 0.8 * t);
    let streak = (reedNoise(vec2f(s * 620.0 + 13.0 * lot, t * 7.0 + 5.0 * lot)) - 0.5) * (1.0 - smoothstep(0.3, 1.2, near.x / 0.0016)); let cloud = reedNoise(vec2f(s * 60.0 + 3.0 * lot, t * 5.0 + 11.0 * lot)) - 0.5;
    let green = smoothstep(0.92, 1.12, base.g / max(base.r, 0.0001));
    colour = mix(base, glow * mix(vec3f(0.80, 1.10, 0.62), vec3f(1.10, 1.04, 0.42), a), 0.55 * green) * (1.0 + 0.20 * cords * fine + 0.26 * (wide - 0.4) + 0.55 * streak + 0.36 * cloud);
    // (what is dead has bleached: no gold is left in it)
    colour = mix(colour, dot(colour, light) * mix(vec3f(1.24, 1.02, 0.66), vec3f(1.10, 1.00, 0.80), a), 0.75 * (1.0 - green));
    // its tip dries, further down one leaf than another, with a yellow seam before the straw
    let far_ = 0.05 + 0.34 * b * b * b; let edge = t + 0.10 * streak + 0.16 * cloud;
    colour = mix(colour, glow * vec3f(1.62, 1.26, 0.40), 0.8 * green * smoothstep(1.0 - 1.7 * far_, 1.0 - 0.9 * far_, edge)); let dry = smoothstep(1.0 - 0.9 * far_, 1.0 - 0.6 * far_, edge); colour = mix(colour, glow * vec3f(1.55, 1.12, 0.62), dry);
    // spots of rust along the cords, on some
    let cell = vec2f(floor(s / 0.0032), floor(t * 55.0)); let rust = step(0.93, reedLot(cell.x + 17.0 * lot, cell.y)) * step(0.55, a) * (1.0 - smoothstep(0.2, 0.5, length((vec2f(s / 0.0032, t * 55.0) - cell - 0.5) * vec2f(1.0, 0.7)))) * (1.0 - smoothstep(0.3, 1.0, near.x / 0.0032));
    colour = mix(colour, glow * vec3f(0.90, 0.46, 0.20), 0.75 * rust) + glow * vec3f(0.55, 0.60, 0.34) * rib;
    colour = mix(colour, glow * vec3f(1.55, 1.42, 0.92), (1.0 - smoothstep(0.01, 0.07, t)));   // (pale where it leaves its sheath)
    reed.across = 0.62 * s / sqrt(s * s + 0.000004 + 2.0 * near.x * near.x) + 0.24 * sin(s * 3927.0) * fine + 0.16 * sin(s * 1386.0) * (1.0 - smoothstep(0.0012, 0.0036, near.x)); reed.through = 1.15 * (1.0 - 0.28 * cords * fine) * (1.12 - 0.3 * wide) * (1.0 - 0.5 * rib) * (1.0 + 0.5 * streak);
  } else {
    // a cane: a knot to every hand's breadth or two, out of each a sheath wrapped about it that ends in a pale collar
    let long = 0.17 + 0.05 * reedLot(lot, 1.0); let arc = reed.at.y; let f = fract(arc / long + reedLot(lot, 5.0)) * long; let knot = floor(arc / long + reedLot(lot, 5.0)); let own_ = reedLot(knot, lot); let end = long * (0.62 + 0.24 * own_);
    let soft = max(near.y, 0.0008); let ring = saturate((0.0022 - min(f, long - f)) / soft + 0.5) * min(1.0, 0.0044 / soft); let sheath = saturate((end - f) / soft + 0.5); let collar = saturate((0.0025 - abs(f - end + 0.0025)) / soft + 0.5) * min(1.0, 0.005 / soft); let under = smoothstep(end + 0.030, end, f) * (1.0 - sheath);
    let old = f32(lot > 15.5); let low = (1.0 - smoothstep(0.75, 1.7, arc + 0.3 * own_));
    let fibre = (reedNoise(vec2f(reed.at.x * 900.0, arc * 14.0 + 7.0 * lot)) - 0.5) * (1.0 - smoothstep(0.004, 0.03, near.y)); let grey = smoothstep(0.55, 0.85, reedNoise(vec2f(arc * 31.0, lot * 3.7 + reed.at.x * 200.0)));
    let straw = glow * mix(vec3f(1.32, 1.02, 0.52), vec3f(1.06, 0.98, 0.76), 0.6 * grey);
    let stem = glow * vec3f(1.02, 1.04, 0.42) * (0.92 - 0.2 * own_); let wrap = glow * mix(vec3f(1.02, 1.14, 0.44), vec3f(1.38, 1.12, 0.56), clamp(low + 0.5 * own_ - 0.2, 0.0, 1.0)) * (1.05 + 0.18 * f / end);
    colour = mix(mix(stem, wrap, sheath), straw, max(old, 0.85 * low)) * (1.0 + 0.5 * fibre);
    colour *= (1.0 - 0.42 * ring) * (1.0 - 0.28 * under); colour += glow * vec3f(0.55, 0.52, 0.34) * collar;
    // dark and green where the water has been at it
    colour = mix(colour, colour * vec3f(0.42, 0.44, 0.40), (1.0 - smoothstep(0.76, 0.98, arc + 0.09 * own_)));
    // (it stands 0.14 deep in the ground: for a hand over that the mud has dried on it, unevenly, and it is dark in there)
    let mud = 1.0 - smoothstep(0.17, 0.30, arc + 0.10 * (reedNoise(vec2f(reed.at.x * 700.0 + 3.0 * lot, arc * 30.0)) - 0.5) - 0.05 * own_);
    colour = mix(colour, glow * vec3f(0.34, 0.24, 0.16), 0.9 * mud);
    reed.through = 0.4;
  }
  reed.texel = vec4f(colour / max(own, vec3f(0.0001)), 1.0);
  return reed;
}
// The two halves of a leaf lean to one another, and its cords stand up from it.
fn reedNormal(normal: vec3f, reed: Reed, px: vec3f, py: vec3f) -> vec3f {
  if (reed.kind != 1) { return normal; }
  let way = (px * reed.dy.y - py * reed.dx.y) * sign(reed.dx.x * reed.dy.y - reed.dx.y * reed.dy.x);
  let flat_ = way - normal * dot(way, normal);
  return normalize(normal - flat_ * (reed.across * inverseSqrt(max(1e-22, dot(flat_, flat_)))));
}
`;
