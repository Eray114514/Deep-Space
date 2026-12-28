// The face of the leaves as long as a man (vegetation/procgen/blade-grower.js), for the shrubs' shader in
// ./scatter-wgsl.js. No picture is as fine as that near the eye, so it is worked out: the rib, the cords or
// the nerves that leave it, the swell of the blade between them, dry margins, spots, what grows on an old
// one, and how much of the sky lies in its wax. What a leaf is goes by v, in whole turns of the atlas:
//   128 + 32 kind + lot + 0.3 + 0.6 t    t along it, below 0 in the lobes behind the stalk
// and u goes across the strip of bark, 1 at the margin where the leaf is broadest. kind: 0 banana, 1 taro,
// 2 ginger. The mesh is a little wider than the leaf, which is cut to its outline here (blade-grower.js SHAPES).
// Each part fades to its mean before it is finer than a pixel.
export const GREAT_LEAF_WGSL = /* wgsl */`
struct GreatLeaf { kind: i32, free: f32, texel: vec3f, slope: vec2f, through: f32, gloss: f32, dx: vec2f, dy: vec2f }
fn leafLine(d: f32, w: f32, foot: f32) -> f32 { return saturate((w - d) / foot + 0.5) * min(1.0, 2.0 * w / foot); }
// how far from the rib a leaf ends, and how far from it the notch between its lobes is
fn leafReach(kind: i32, t: f32) -> vec2f {
  if (kind == 1) {
    if (t < 0.0) { return vec2f(0.52 + 0.48 * sqrt(max(0.0, 1.0 - t * t / 0.1296)), 0.52 * pow(min(1.0, -t / 0.36), 0.8)); }
    return vec2f(pow(max(0.0, 1.0 - t), 0.8) * (1.0 + 0.62 * t), 0.0);
  }
  let g = kind == 2;
  return vec2f(pow(saturate(t / select(0.10, 0.24, g)), select(0.6, 0.7, g)) * pow(max(0.0, 1.0 - pow(saturate((t - select(0.68, 0.34, g)) / select(0.32, 0.66, g)), select(2.3, 2.1, g))), select(0.6, 0.94, g)), 0.0);
}
// own: what the picture is multiplied by. under: 1 where the eye is on its lower side
fn greatLeafOf(uv: vec2f, du: vec2f, dv: vec2f, own: vec3f, under: f32) -> GreatLeaf {
  var it: GreatLeaf; it.through = 1.0; it.free = 1.0; it.kind = select(-1, i32(floor((uv.y - 128.0) / 32.0)), uv.y > 99.0);
  if (it.kind < 0) { return it; }
  let lot = floor(uv.y) - 128.0 - 32.0 * f32(it.kind); let t = (fract(uv.y) - 0.3) / 0.6; let s = (uv.x - 0.03125) / 0.027;
  it.dx = vec2f(du.x / 0.027, dv.x / 0.6); it.dy = vec2f(du.y / 0.027, dv.y / 0.6);
  let ends = leafReach(it.kind, t); let wide_ = max(ends.x - ends.y, 0.02); let x = saturate((abs(s) - ends.y) / wide_);
  it.free = min(ends.x - abs(s), select(1.0, abs(s) - ends.y, t < 0.0));
  let foot = max(abs(it.dx) + abs(it.dy), vec2f(0.00001)) * vec2f(1.0 / wide_, 1.0);
  // the same in metres, for what is as long as it is broad
  let q = vec2f(s, t) * select(select(vec2f(0.345, 2.3), vec2f(0.456, 1.2), it.kind == 1), vec2f(0.108, 0.86), it.kind == 2); let fine_ = max(length(vec2f(it.dx.x * q.x / select(s, 1.0, abs(s) < 0.001), it.dx.y * 1.2)), 0.0001);
  let a = reedLot(lot, 3.0 + f32(it.kind)); let b = reedLot(lot, 7.0); let c = reedLot(lot, 11.0); let hand = sign(s);
  let light = vec3f(0.25, 0.68, 0.07); let strip = textureSampleLevel(mapTex, mapSampler, vec2f(0.03125, 0.37), 5.0).rgb;
  let base = own * strip; let glow = dot(base, light); let green = smoothstep(0.92, 1.12, base.g / max(base.r, 0.0001));
  // broad unevenness, not the same on both halves
  let place = vec2f(s * 1.3 + 31.0 * lot, t * 5.0 + 17.0 * a); let cloud = reedNoise(place) - 0.5; let fleck = reedNoise(place * 5.3 + 9.0) - 0.5;
  var colour = base * mix(vec3f(0.90, 0.97, 0.80), vec3f(1.12, 1.03, 1.10), a) * (1.0 + 0.30 * cloud + 0.14 * fleck);
  // the leaf buckles a little everywhere: no two hands' breadths of it give the sky back alike
  var slope = vec2f(reedNoise(place * vec2f(1.7, 2.1) + 3.0) - 0.5, reedNoise(place * vec2f(1.3, 3.2) + 41.0) - 0.5) * 0.34;
  var pale = 0.0; var vein = 0.0; var through = 1.0;
  let broad = select(select(0.055, 0.028, it.kind == 1), 0.060, it.kind == 2) * (1.0 - 0.72 * saturate(t)) * smoothstep(-0.02, 0.02, t);
  let rib = leafLine(x, broad, foot.x);
  if (it.kind == 1) {
    // nerves the breadth of a finger apart at the rib, that fork before they reach the seam along the margin; a net between them
    let back = saturate(-t * 40.0); let main = leafLine(abs(x - 0.44 - 0.2 * t), 0.020, foot.x) * back;
    let p = select((t - 0.34 * x + 0.05 * x * x) * 6.5, (-t - 0.42 * abs(x - 0.44)) * 9.0, t < 0.0) + 0.3 * b; let row = fract(p + 0.5) - 0.5; let f = foot.y * 7.5 + foot.x * 2.6;
    let side = leafLine(abs(row), 0.050 * (1.0 - 0.5 * x), f); let fork = leafLine(abs(abs(row) - 0.36 * smoothstep(0.45, 1.0, x)), 0.018, f) * smoothstep(0.42, 0.55, x);
    let seam = leafLine(abs(x - 0.955), 0.008, foot.x); let near = 1.0 - smoothstep(0.02, 0.09, f);
    let net = abs(fract(x * 15.0 + 1.6 * fleck + 0.5 * floor(p + 0.5)) - 0.5); let mesh_ = leafLine(net, 0.05, foot.x * 15.0 + 0.02) * near * (0.5 + 0.5 * step(0.03, abs(row)));
    vein = max(max(side, main), max(0.7 * fork, 0.6 * seam)); pale = 0.55 * vein + 0.16 * mesh_;
    let swell = 1.0 - smoothstep(0.15, 0.5, f);
    slope += vec2f(0.10 * hand * cos(net * 6.2832) * near, 0.52 * sin(row * 6.2832) * swell);
    colour *= 1.0 + 0.16 * (cos(row * 6.2832) * -0.5 + 0.1) * swell; through = 1.0 - 0.34 * vein - 0.12 * mesh_;
  } else {
    // cords: of a banana square to the rib, of a ginger all but along it
    let lean = select(vec2f(0.045, 0.055), vec2f(0.50, 0.10), it.kind == 2); let count = select(vec2f(44.0, 210.0), vec2f(26.0, 105.0), it.kind == 2);
    let waver = reedNoise(vec2f(x * 5.0 + 13.0 * lot, t * 7.0 + 3.0 * hand)) - 0.5; let p = t - lean.x * x - lean.y * x * x + 0.006 * waver; let f = foot.y + foot.x * (lean.x + 2.0 * lean.y * x);
    let wide = 1.0 - smoothstep(0.25, 0.7, f * count.x); let fine = 1.0 - smoothstep(0.25, 0.7, f * count.y); let turn = p * count.x + 0.55 * fleck + 0.8 * cloud;
    let some = 0.35 + 1.1 * reedNoise(vec2f(p * count.y * 0.23 + 7.0 * lot, x * 1.5 + 9.0 * hand)); let swell = cos(turn * 6.2832); let cord = cos(p * count.y * 6.2832) * some; let streak = reedNoise(vec2f(p * count.y * 0.31 + 5.0 * lot, x * 2.0 + 3.0 * hand)) - 0.5;
    colour *= 1.0 + 0.09 * swell * wide + 0.08 * cord * fine + 0.30 * streak * (1.0 - smoothstep(0.4, 1.4, f * count.y * 0.31));
    let across = select(vec2f(-0.05 * hand, 1.0), vec2f(-0.93 * hand, 0.36), it.kind == 2);
    slope += across * (0.20 * sin(turn * 6.2832) * wide + 0.13 * some * sin(p * count.y * 6.2832) * fine); through = 1.0 + 0.14 * swell * wide + 0.13 * cord * fine + 0.4 * streak;
  }
  // the rib stands proud below and lies in a groove above
  let near = x / max(broad, 0.004); slope.x += hand * 0.9 * near * exp(-0.9 * near * near) * (1.0 - smoothstep(0.4, 1.2, foot.x / max(broad, 0.004))) * select(-1.0, 1.0, under > 0.5);
  colour = mix(colour, glow * vec3f(1.42, 1.50, 0.62), clamp(max(0.62 * rib, pale), 0.0, 0.8) * green);
  // where it has aged: yellow, then brown, from the margin in along what runs to it, more on one leaf than another
  let worn = b * b * (0.35 + 0.65 * c); let edge = x + 0.20 * cloud + 0.11 * fleck + 0.10 * smoothstep(0.75, 1.0, t);
  let yellow = smoothstep(1.02 - 0.34 * worn, 1.08 - 0.20 * worn, edge) * green; let brown = smoothstep(1.05 - 0.22 * worn, 1.07 - 0.19 * worn, edge);
  colour = mix(colour, glow * vec3f(1.95, 1.38, 0.30), 0.62 * yellow); colour = mix(colour, glow * vec3f(1.12, 0.74, 0.40) * (1.0 + 0.9 * fleck), brown);
  // spots with a dark heart and a yellow ring
  let grid = q * vec2f(15.0, 11.0) + 0.37 * lot; let cell = floor(grid); let at = fract(grid) - vec2f(0.3 + 0.4 * reedLot(cell.x, cell.y), 0.3 + 0.4 * reedLot(cell.y, cell.x + 5.0));
  let size = 0.14 * pow(reedLot(cell.x + 3.0, cell.y + lot), 2.4) * step(0.86 - 0.42 * c * c, reedLot(cell.x - 7.0, cell.y + 2.0 * lot)); let far_ = length(at * vec2f(1.0, 0.8)) + 0.05 * fleck; let blur = 0.03 + 13.0 * fine_;
  let ring = saturate((size * 1.6 - far_) / blur + 0.5) * step(0.004, size); let heart = saturate((size - far_) / blur + 0.5) * step(0.004, size);
  colour = mix(colour, glow * vec3f(1.55, 1.20, 0.34), 0.45 * ring); colour = mix(colour, glow * vec3f(0.62, 0.40, 0.24), 0.85 * heart);
  // on old ones a grey film of moss and lichen along the rib, in crumbs, and close by a dust that has no edge
  let turned = vec2f(0.8 * q.x - 0.6 * q.y, 0.6 * q.x + 0.8 * q.y); let dust = (reedNoise(turned * 1450.0) - 0.5) * (1.0 - smoothstep(0.0003, 0.0009, fine_)); let crumbs = smoothstep(0.52, 0.90, 0.52 * reedNoise(turned * 210.0 + lot) + 0.48 * reedNoise(turned * 610.0) + 0.42 * dust + 0.5 * (reedNoise(turned * 23.0 + 5.0 * lot) - 0.5) + 0.20 * c * (1.0 - x) - 0.06) * (1.0 + 0.9 * dust) * (1.0 - smoothstep(0.0015, 0.005, fine_)) * step(0.55, c);
  colour = mix(colour, glow * vec3f(1.22, 1.30, 0.86), 0.34 * crumbs * (1.0 - under));
  // the lower side is dull and pale, with a bloom on it
  colour = mix(colour, mix(colour, vec3f(0.92, 1.12, 0.60) * glow, 0.36) * 1.10, under * green);
  // (what is dead is straw, in long stripes, and has lost its wax)
  let straw = reedNoise(vec2f(t * 60.0 + 3.0 * lot, x * 3.0)); colour = mix(glow * mix(vec3f(1.45, 0.96, 0.50), vec3f(0.80, 0.56, 0.38), straw), colour, green);
  it.gloss = mix(0.10, mix(1.0, 0.16, under), green) * (1.0 - 0.8 * max(brown, heart)) * (1.0 - 0.6 * crumbs) * (0.72 + 0.5 * reedNoise(place * vec2f(2.0, 4.0) + 77.0));
  it.through = mix(0.55, through * (1.0 - 0.55 * rib) * (1.0 + 0.35 * yellow), green) * (1.0 - 0.75 * max(brown, heart)) * (1.0 - 0.3 * crumbs);
  it.slope = slope; it.texel = colour / max(own, vec3f(0.0001));
  return it;
}
fn greatLeafNormal(normal: vec3f, it: GreatLeaf, px: vec3f, py: vec3f) -> vec3f {
  let hand = sign(it.dx.x * it.dy.y - it.dx.y * it.dy.x); let u = (px * it.dy.y - py * it.dx.y) * hand; let v = (py * it.dx.x - px * it.dy.x) * hand;
  let a = u - normal * dot(u, normal); let b = v - normal * dot(v, normal);
  return normalize(normal - a * (it.slope.x * inverseSqrt(max(1e-22, dot(a, a)))) - b * (it.slope.y * inverseSqrt(max(1e-22, dot(b, b)))));
}
// What the wax gives back: the sun, sharp, and the sky through the holes in the crowns above.
// (smooth: the normal without its cords, of which wax gives back only half)
fn greatLeafShine(it: GreatLeaf, smooth_: vec3f, normal: vec3f, eye: vec3f, sun: vec3f, up: vec3f, sky: vec3f, wet: f32, sunlight: vec3f) -> vec3f {
  let m = normalize(smooth_ + 0.5 * (normal - smooth_)); let n = select(-m, m, dot(m, eye) > 0.0); let nv = saturate(dot(n, eye)); let grazing = pow(1.0 - nv, 5.0);
  let h = normalize(eye + sun + vec3f(0.00001)); let nh = saturate(dot(n, h)); let lit = saturate(dot(n, sun) * 4.0) * saturate(dot(n, sun));
  let r = reflect(-eye, n); let open = smoothstep(-0.25, 0.75, dot(r, up)); let holes = 0.55 + 0.9 * smoothstep(0.25, 0.80, reedNoise(r.xy * 2.6 + r.z * 1.7 + 20.0));
  let gloss = it.gloss * (1.0 + 0.8 * wet);
  return sunlight * (gloss * lit * (0.30 * pow(nh, 90.0) + 0.045 * pow(nh, 14.0))) + sky * (gloss * open * holes * (0.016 + 0.17 * grazing) * vec3f(0.80, 1.0, 0.72));
}
`;
