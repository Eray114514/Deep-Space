// Bare earth, made here and not photographed: clods, what crumbles off them, and
// between them stones that the rain has washed out. Where it lay wet and dried it
// closes to a crust that cracks; down a slope the water has cut runnels, and only
// what is too heavy for it stays. Stalks that broke off lie on it.
//
// Laid out on the same chart as the sand (sand-wgsl.js), which this needs, and like
// that closed after 1024 tiles.
export const SOIL_WGSL = /* wgsl */`
struct SoilSpot {
  wet: f32,                     // 0 dust, 1 soaked
  stony: f32,                   // how much of it is stones
  straw: f32,                   // how much has broken off what grows about it
  stone: vec3f,                 // the colour of the rock near by
}
struct Soil { colour: vec3f, rough: f32, slope: vec2f, sun: f32, sky: f32, high: f32 }
// Lumps of one size, no two alike, blunt blocks more than balls: the highest that is
// here, how it climbs, which it is, and what those about it take of sun and sky.
struct Lumps { high: f32, slope: vec2f, on: f32, who: vec4f, sun: f32, close: f32 }
fn soilLumps(at: vec2f, tile: vec2f, m: vec2i, k: u32, salt: u32, many: f32, tall: f32, way: vec2f, steep: f32, soft: f32, rag: f32) -> Lumps {
  let cell = sandCell(at, tile, m, k); let size = SAND_TILE / (length(vec2f(m)) * f32(1u << k)); let toSun = sandOnto(way, m);
  var out = Lumps(0.0, vec2f(0.0), 0.0, vec4f(0.5), 1.0, 0.0);
  for (var i = 0; i < 4; i++) {
    let c = vec2i(i & 1, i >> 1u) + select(vec2i(0), vec2i(-1), cell.f < vec2f(0.5)); let h = sandChance((cell.id + c) & vec2i(cell.wrap), salt);
    if (h.w > many) { continue; }
    let own = fract(h.w * 91.7); let r = mix(0.13, 0.48, own * own * own); let d = cell.f - vec2f(c) - 0.5 - (h.xy - 0.5) * (1.9 - 2.0 * r) * 0.5;
    let turn = 6.2831853 * h.z; let e = vec2f(cos(turn), sin(turn)); let wide = vec2f(r, r * (0.62 + 0.38 * fract(h.x * 53.1))); let u = vec2f(dot(d, e), dot(d, vec2f(-e.y, e.x))) / wide;
    // (between a circle and a block, and one shoulder of it knocked off)
    let v = u * (1.0 + 0.22 * vec2f(sign(u.x) * u.y, -sign(u.y) * u.x)); let round_ = length(v); let block = max(abs(v.x), abs(v.y)); let q = mix(round_, block, 0.34) * max(1.0 + rag * (1.0 + 0.6 * clamp(sign(v.x) * v.y, -1.0, 1.0)), 0.6);
    let own_ = tall * r * (0.55 + 0.75 * fract(h.y * 37.3)); let edge = 1.0 - smoothstep(1.0 - soft, 1.0, q);
    if (q < 1.0) {
      let q2 = q * q; let high = own_ * (1.0 - q2 * q2) * (1.0 + 0.25 * v.x);
      if (high > out.high) {
        let g = mix(v / max(round_, 1e-3), select(vec2f(0.0, sign(v.y)), vec2f(sign(v.x), 0.0), abs(v.x) > abs(v.y)), 0.34) / wide * (-4.0 * q2 * q * own_ * (1.0 + 0.25 * v.x)) + vec2f(0.25 * own_ * (1.0 - q2 * q2) / wide.x, 0.0);
        out.high = high; out.slope = sandTurned((e * g.x + vec2f(-e.y, e.x) * g.y) * size, m, k); out.on = edge; out.who = vec4f(own, h.x, h.y, h.z);
      }
    } else { out.close = max(out.close, (1.0 - smoothstep(1.0, 1.55, q)) * own_ / (tall * 0.4)); }
    // the shade it throws: how near to its middle the way to the sun leads past it
    let run = min(own_ / max(steep, 0.05), 1.3 * r); let past = clamp(-dot(d, toSun) / max(run, 1e-3), 0.0, 1.0); let miss = length(d + toSun * run * past) / r * (1.0 + 0.6 * rag);
    if (q >= 1.0) { out.sun = min(out.sun, mix(smoothstep(0.72, 1.06, miss), 1.0, 0.75 * past * past)); }
  }
  out.high *= size; return out;
}
// The cracks of a crust: how far to the nearest, in metres, and which plate this is.
fn soilCrack(at: vec2f, tile: vec2f, m: vec2i, k: u32, salt: u32) -> vec4f {
  let cell = sandCell(at, tile, m, k); let size = SAND_TILE / (length(vec2f(m)) * f32(1u << k)); var one = vec3f(9.0, 0.0, 0.0); var two = vec3f(9.0, 0.0, 0.0); var who = 0.0;
  for (var i = 0; i < 9; i++) {
    let c = vec2i(i % 3 - 1, i / 3 - 1); let h = sandChance((cell.id + c) & vec2i(cell.wrap), salt); let d = vec2f(c) + 0.14 + 0.72 * h.xy - cell.f; let l = dot(d, d);
    if (l < one.x) { two = one; one = vec3f(l, d); who = h.z; } else if (l < two.x) { two = vec3f(l, d); }
  }
  let across = two.yz - one.yz; let n = across / max(length(across), 1e-3); return vec4f(dot(0.5 * (one.yz + two.yz), n) * size, n, who);
}

fn soilLaid(spot: SandSpot, soil: SoilSpot) -> Soil {
  var out: Soil; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let land = sandWaves(sandWide(spot.at, tile, 16), 201u); let reach = sandWaves(sandWide(spot.at, tile, 4), 202u) * sandShows(9.6, foot); var pace = vec3f(0.0); var lump = vec3f(0.0); var fine = vec3f(0.0);
  let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot); let fineK = sandShows(0.10, foot);
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 203u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 204u) * lumpK; }
  if (fineK > 0.0) { fine = sandWaves(sandCell(spot.at, tile, vec2i(3, 5), 2u), 205u) * fineK; }
  let fallen = length(spot.down); let steepLand = smoothstep(0.10, 0.45, fallen);
  // ---- some of it is broken up and some has closed again
  let broken = smoothstep(-0.20, 0.24, 0.9 * reach.z + 0.8 * pace.z + 0.35 * lump.z + 0.10); let crust = (1.0 - broken) * (1.0 - steepLand) * (1.0 - 0.6 * soil.wet);
  let sunRun = max(length(spot.sun.xy), 0.02); let steep = max(spot.sun.z, 0.0) / sunRun; let way = spot.sun.xy / sunRun;
  let at = spot.at + vec2f(lump.z, -fine.z) * 0.012;
  var high = 0.022 * pace.z + 0.016 * lump.z + 0.007 * fine.z;
  var slope = reach.xy / (4.0 * SAND_TILE) * 0.10 + sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.030 + sandTurned(lump.xy, vec2i(5, 2), 0u) * 0.018 + sandTurned(fine.xy, vec2i(3, 5), 2u) * 0.0065;
  let gritK = sandShows(0.034, foot); let dustK = sandShows(0.013, foot); let flourK = sandShows(0.0052, foot); var grit = vec3f(0.0); var dust = vec3f(0.0); let rough_ = mix(0.45, 1.0, broken);
  if (gritK > 0.0) { grit = sandWaves(sandCell(spot.at, tile, vec2i(7, -5), 3u), 207u) * gritK; slope += sandTurned(grit.xy, vec2i(7, -5), 3u) * 0.0042 * rough_; high += 0.0042 * grit.z * rough_; }
  if (dustK > 0.0) { dust = sandWaves(sandCell(spot.at, tile, vec2i(4, 11), 4u), 208u) * dustK; slope += sandTurned(dust.xy, vec2i(4, 11), 4u) * 0.0021 * rough_; }
  if (flourK > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(-9, 7), 5u), 209u) * flourK; slope += sandTurned(m.xy, vec2i(-9, 7), 5u) * 0.0008 * rough_; dust.z += 0.6 * m.z; }
  let gather = saturate(0.55 + 1.7 * lump.z + 1.1 * pace.z + 0.5 * fine.z);
  var sun = 1.0; var close = 0.0; var top = 0.5 + 0.9 * lump.z + 0.8 * fine.z + 0.7 * grit.z + 0.6 * dust.z; var stoneOn = 0.0; var stoneTone = vec3f(0.0); var hue = 0.0; var lost = 0.0;
  // ---- water that runs off it
  if (fallen > 0.06) {
    let k = steepLand * sandShows(0.45, foot); lost += 0.03 * steepLand * (1.0 - k);
    if (k > 0.01) {
      let side = vec2f(-spot.down.y, spot.down.x) / fallen; let r = sandForks(at, tile, vec2i(2, 1), 0u, 206u, 1.4, 1.5, sandOnto(side, vec2i(2, 1)) * 1.25);
      let v = 0.5 + 0.5 * cos(6.2831853 * r.turns); let deep = 0.034 * k * r.whole * smoothstep(-0.10, 0.30, reach.z + 0.5 * land.z); high -= deep * v * v * v; slope += r.run * (deep * 3.0 * v * v * 0.5 * sin(6.2831853 * r.turns) * 6.2831853); close += 0.25 * deep / 0.034 * v * v * v; top -= 0.6 * v * v * deep / 0.034;
    }
  }
  // ---- clods, crumbs, dust
  let k0 = sandShows(0.10, foot); let k1 = sandShows(0.030, foot); let k2 = sandShows(0.0085, foot);
  let many = broken * 0.92;
  if (k0 > 0.0 && many > 0.02) {
    let c = soilLumps(at + vec2f(fine.z, lump.z) * 0.008, tile, vec2i(12, 7), 0u, 211u, 0.72 * many * gather, 0.48, way, steep, 0.45, 0.55 * fine.z + 0.5 * grit.z);
    high += c.high * k0; slope += c.slope * k0; sun *= mix(1.0, c.sun, k0); close = max(close, c.close * k0); top += (c.high / 0.045 - 0.10) * k0; hue += (c.who.y - 0.5) * c.on * k0;
  }
  if (k1 > 0.0) {
    let c = soilLumps(at, tile, vec2i(11, -17), 1u, 212u, (0.05 + 0.80 * broken) * gather, 0.62, way, steep, 0.45, 0.6 * grit.z + 0.45 * dust.z);
    high += c.high * k1; slope += c.slope * k1; sun *= mix(1.0, c.sun, k1); close = max(close, 0.8 * c.close * k1); top += (c.high / 0.028 - 0.10) * k1; hue += 0.8 * (c.who.y - 0.5) * c.on * k1;
  }
  if (k2 > 0.0) {
    let c = soilLumps(spot.at, tile, vec2i(9, 19), 3u, 213u, (0.12 + 0.75 * broken) * gather, 0.72, way, steep, 0.5, 0.7 * dust.z);
    high += c.high * k2; slope += c.slope * (0.85 * k2); sun *= mix(1.0, c.sun, 0.8 * k2); close = max(close, 0.5 * c.close * k2); top += (c.high / 0.007 - 0.15) * 0.6 * k2; hue += 0.8 * (c.who.z - 0.5) * c.on * k2;
  }
  lost += (0.30 * (1.0 - k2 * k2) + 0.25 * (1.0 - k1 * k1) * (0.3 + 0.7 * broken) + 0.22 * (1.0 - k0 * k0) * broken) * 0.12;
  // ---- cracks where it has closed
  let crackK = crust * sandShows(0.016, foot) * smoothstep(0.75, 0.25, soil.wet);
  if (crackK > 0.02) {
    let c = soilCrack(at + vec2f(fine.z, -lump.z) * 0.02, tile, vec2i(9, 5), 0u, 221u); let open = (0.0010 + 0.0075 * saturate(0.45 + 1.3 * lump.z + 0.8 * fine.z) * saturate(0.45 + 1.3 * lump.z + 0.8 * fine.z)) * smoothstep(0.1, 0.6, crackK) + 0.0005; let e = max(c.x + 0.0055 * grit.z + 0.0035 * dust.z, 0.0) / open; let dip = exp(-e * e);
    high -= 0.010 * dip * crackK; slope += sandTurned(c.yz, vec2i(9, 5), 0u) / (length(vec2f(9.0, 5.0)) / SAND_TILE) * (-0.55 * dip * e * crackK) ; close = max(close, 1.15 * dip * crackK); sun *= 1.0 - 0.8 * dip * crackK; top += (c.w - 0.5) * 0.5 * crackK + 0.22 * crackK;
  }
  // ---- stones, sunk in it by half
  for (var i = 0; i < 2; i++) {
    let big = i == 0; let k = sandShows(select(0.028, 0.085, big), foot); if (k <= 0.0 || soil.stony <= 0.0) { continue; }
    let much = soil.stony * select(0.80, 0.42, big) * saturate(0.55 + 1.5 * reach.z + 1.2 * pace.z + 0.5 * steepLand);
    let c = soilLumps(at, tile, select(vec2i(17, 4), vec2i(8, -5), big), select(1u, 0u, big), select(232u, 231u, big), much, 0.62, way, steep, 0.10, 0.34 * grit.z + 0.30 * fine.z);
    sun *= mix(1.0, c.sun, k); close = max(close, c.close * k);
    if (c.on > 0.0 && c.high > 0.0) {
      let on = saturate(c.on * 1.4) * k; let dusty = saturate(0.75 * (1.0 - smoothstep(0.25, 0.75, c.high / select(0.013, 0.027, big))) + 0.5 * grit.z + 0.12); stoneOn = max(stoneOn, on * (1.0 - dusty)); let facet = vec2f(step(0.0, fine.x + 0.4 * grit.x), step(0.0, fine.y - 0.4 * grit.y)) - 0.5; slope = mix(slope, c.slope * 0.9 + facet * 0.42 + sandTurned(grit.xy, vec2i(7, -5), 3u) * 0.0028 + sandTurned(dust.xy, vec2i(4, 11), 4u) * 0.0008, on); high += c.high * on;
      stoneTone = mix(stoneTone, soil.stone * (0.62 + 0.72 * c.who.y) * mix(vec3f(1.0), mix(vec3f(1.12, 0.98, 0.84), vec3f(0.92, 0.99, 1.08), c.who.z), 0.7) * (1.0 + 0.30 * fine.z + 0.35 * grit.z + 0.3 * dust.z), on);
    }
  }
  // ---- its colour: what holds the wet is dark, what stands out has dried
  let earth = mix(vec3f(1.0), vec3f(1.10, 0.99, 0.86), saturate(0.5 + 1.8 * land.z + 0.8 * reach.z)); let level = saturate(0.5 + 0.42 * (top - 0.5));
  var tone = spot.tone * earth * (1.0 + 0.36 * land.z + 0.46 * reach.z + 0.36 * pace.z) * mix(vec3f(0.70, 0.66, 0.62), vec3f(1.25, 1.25, 1.24), level) * (1.0 + 0.16 * hue);
  tone *= mix(1.0, 1.13, crust); let speck = sandShows(0.0030, foot);
  if (speck > 0.0) { let g = sandChance(sandCell(spot.at, tile, vec2i(7, 4), 7u).id, 241u); tone *= 1.0 + speck * (0.42 * (g.x - 0.5) + 0.8 * step(0.965, g.y) - 0.35 * step(0.95, g.z)); }
  // ---- stalks and leaves broken small
  let strawK = sandShows(0.006, foot) * soil.straw;
  if (strawK > 0.02) {
    for (var i = 0; i < 3; i++) {
      let m = select(select(vec2i(-13, 21), vec2i(19, 8), i == 1), vec2i(31, -12), i == 2); let cell = sandCell(at, tile, m, 0u); let h = sandChance(cell.id, u32(251 + i)); if (h.w > 0.60 * soil.straw * saturate(0.6 + 1.6 * pace.z + 1.2 * lump.z)) { continue; }
      let g = sandChance(cell.id, u32(261 + i)); let size = SAND_TILE / length(vec2f(m)); let turn = 6.2831853 * g.x; let e = vec2f(cos(turn), sin(turn)); let d = (cell.f - 0.5 - 0.16 * (h.xy - 0.5)) * size; let half = vec2f(size * mix(0.18, 0.42, g.y), mix(0.0007, 0.0020, g.z * g.z));
      let u = dot(d, e); let v = dot(d, vec2f(-e.y, e.x)) + 0.10 * half.x * (u * u / (half.x * half.x) - 0.3) * (g.w - 0.5) * 3.0; let soft = max(0.7 * long, 0.0004);
      let on = (1.0 - smoothstep(half.x - 0.002, half.x, abs(u))) * (1.0 - smoothstep(half.y - 0.5 * soft, half.y + 0.5 * soft, abs(v))) * min(1.0, 2.0 * half.y / soft) * strawK / max(soil.straw, 0.05);
      let shade_ = (1.0 - smoothstep(half.x, half.x * 1.05, abs(u))) * (1.0 - smoothstep(half.y, half.y * 2.6 + soft, abs(v + 0.0016))); close = max(close, 0.35 * shade_ * (1.0 - on) * strawK);
      tone = mix(tone, mix(vec3f(0.150, 0.098, 0.050), vec3f(0.42, 0.335, 0.19), h.z) * (0.7 + 0.5 * g.w), on); slope = mix(slope, slope * 0.4, on); stoneOn *= 1.0 - on;
    }
  }
  let damp = saturate(soil.wet * 1.25 + 0.55 * soil.wet * (0.5 - level) - 0.10 * hue); tone = mix(tone, tone * vec3f(0.50, 0.46, 0.42), damp);
  tone = mix(tone, stoneTone * mix(1.0, 0.70, damp), stoneOn);
  // what a pixel is too wide for stands in its own shade all the same
  let hidden = saturate(5.0 * lost) * mix(0.30, 0.12, saturate(steep)); sun *= 1.0 - hidden; close = saturate(close);
  out.sky = (1.0 - 0.46 * close) * (1.0 - 0.8 * hidden); out.sun = sun * (1.0 - 0.25 * close); out.slope = slope; out.high = high;
  out.colour = tone * (1.0 - 0.22 * close); out.rough = sqrt(sqrt(min(pow(mix(mix(0.95, 0.62, damp * damp), mix(0.78, 0.5, damp), stoneOn), 4.0) + 2.0 * lost * lost, 1.0)));
  return out;
}
`;
