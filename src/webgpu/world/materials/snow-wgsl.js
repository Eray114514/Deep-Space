// Snow, made here and not photographed. Where it fell and nothing has touched it since it is
// smooth: long low swells, and the grain of the crystals. Only where the wind has free run, on a
// crest, a pass or an open plain of ice, is it packed hard and then eaten away again: what is left
// are broken plates, each with a low torn lip towards the wind and a long back away from it.
// Under trees it is soft and pitted by what drops from them. Light goes some way through it, so
// that no hollow is dark, only bluer. Here and there one crystal in a thousand
// happens to throw the sun at the eye.
//
// Laid out on the same chart as the sand (sand-wgsl.js), which this needs, and like
// that closed after 1024 tiles.
export const SNOW_WGSL = /* wgsl */`
struct SnowSpot {
  calm: f32,                    // 1 under trees, where no wind comes; 0 in the open; -1 where it carves
  deep: f32,                    // 0 at the edge of it, 1 where it lies whole
  tone: vec3f,
}
struct Snow { colour: vec3f, rough: f32, slope: vec2f, sun: f32, sky: f32, spark: f32 }
// Slopes at the corners of a lattice and not heights: those are level along its lines, and a low sun would show
// them. From -0.5 to 0.5, and how it climbs from cell to cell in xy
fn snowRoll(cell: SandCell, salt: u32) -> vec3f {
  let wrap = vec2i(cell.wrap); let a = sandChance(cell.id, salt).xy - 0.5; let b = sandChance((cell.id + vec2i(1, 0)) & wrap, salt).xy - 0.5;
  let c = sandChance((cell.id + vec2i(0, 1)) & wrap, salt).xy - 0.5; let d = sandChance((cell.id + vec2i(1, 1)) & wrap, salt).xy - 0.5;
  let f = cell.f; let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let v = 30.0 * f * f * (1.0 - f) * (1.0 - f);
  let va = dot(a, f); let vb = dot(b, f - vec2f(1.0, 0.0)); let vc = dot(c, f - vec2f(0.0, 1.0)); let vd = dot(d, f - 1.0);
  return vec3f(mix(mix(a, b, w.x), mix(c, d, w.x), w.y) + v * vec2f(mix(vb - va, vd - vc, w.y), mix(vc - va, vd - vb, w.x)), mix(mix(va, vb, w.x), mix(vc, vd, w.x), w.y)) * 1.4;
}
// A lattice stretched along the wind: a and b are how many cells to a tile, along it and across
fn snowCell(at: vec2f, tile: vec2f, a: vec2i, b: vec2i) -> SandCell {
  let p = vec2f(dot(at, vec2f(a)), dot(at, vec2f(b))); let c = floor(p); let t = vec2i(tile);
  return SandCell((vec2i(c) + vec2i(t.x * a.x + t.y * a.y, t.x * b.x + t.y * b.y)) & vec2i(1023), p - c, 1023);
}
// What the wind has left of a hard crust. f: how well it has held here, and rise: where it held better, by the
// metre; wind: the way that blows; much: how much is left standing, 0 to 1; tall: how high, in metres; fine: metres to a
// pixel. It is short and steep where it meets the wind and runs out behind to nothing, and lies in two beds.
struct SnowCut { slope: vec2f, low: f32 }
fn snowCut(f: f32, rise: vec2f, wind: vec2f, much: f32, tall: f32, fine: f32) -> SnowCut {
  let steep = max(length(rise), 1e-3); let edge = max(mix(0.46, 0.15, smoothstep(-0.2, 0.7, dot(rise, wind) / steep)), 1.3 * fine * steep);
  let held = f - mix(0.50, -0.25, much); let u = saturate(held / edge); let v = saturate((held - 0.22) / edge); let whole = smoothstep(0.15, 0.45, much);   // (no crumb of it lies alone)
  return SnowCut(rise * (whole * tall * 6.0 * (0.6 * u * (1.0 - u) + 0.4 * v * (1.0 - v)) / edge), whole * (1.0 - u) * smoothstep(-0.22, 0.0, held));
}
const SNOW_LONG = array<vec2i, 3>(vec2i(1, 1), vec2i(3, 2), vec2i(6, 7)); const SNOW_WIDE = array<vec2i, 3>(vec2i(-2, 2), vec2i(-4, 4), vec2i(-11, 10)); const SNOW_WIND = vec2f(0.70710678, 0.70710678);

fn snowLaid(spot: SandSpot, snow: SnowSpot) -> Snow {
  var out: Snow; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let calm = saturate(snow.calm);
  // ---- how it lies: swells, a hill's breadth and some paces across, then a pace and half of one
  let land = snowRoll(sandWide(spot.at, tile, 16), 141u); let reachK = sandShows(9.6, foot); let strideK = sandShows(3.4, foot); let paceK = sandShows(1.1, foot); let lumpK = sandShows(0.38, foot);
  var reach = vec3f(0.0); var stride = vec3f(0.0); var pace = vec3f(0.0); var lump = vec3f(0.0);
  if (reachK > 0.0) { reach = snowRoll(sandWide(spot.at, tile, 4), 142u) * reachK; }
  if (strideK > 0.0) { stride = snowRoll(sandWide(vec2f(spot.at.y, spot.at.x), vec2f(tile.y, tile.x), 2), 144u) * strideK; }
  if (paceK > 0.0) { pace = snowRoll(sandCell(spot.at, tile, vec2i(2, 1), 0u), 143u) * paceK; }
  if (lumpK > 0.0) { lump = snowRoll(sandCell(spot.at, tile, vec2i(5, 2), 0u), 154u) * lumpK; }
  // (on a slope it creeps and slides, and is smoother for it)
  let fall_ = length(spot.down); let hangs = smoothstep(0.30, 0.70, fall_);
  // (thin snow still shows the lie of what is under it; a shallow thing in it is lit from within, and a low sun does not make a hole of it)
  let soft = mix(0.55, 1.0, smoothstep(0.04, 0.45, spot.sun.z));
  var slope = land.xy / (16.0 * SAND_TILE) * 1.1 + reach.xy / (4.0 * SAND_TILE) * mix(0.50, 0.34, hangs) + stride.yx / (2.0 * SAND_TILE) * mix(0.15, 0.08, hangs)
    + (sandTurned(pace.xy, vec2i(2, 1), 0u) * mix(mix(0.022, 0.012, hangs), 0.060, calm) + sandTurned(lump.xy, vec2i(5, 2), 0u) * mix(mix(0.0030, 0.0022, hangs), 0.014, calm)) * soft;
  // ---- where the wind has had it
  let open = saturate(-snow.calm) * snow.deep * (1.0 - smoothstep(0.24, 0.50, fall_ + 0.4 * dot(spot.down, SNOW_WIND))); let much = 0.9 * open * smoothstep(-0.30, 0.30, land.z + 0.9 * reach.z + 0.5 * stride.z + 0.1); var cut = 0.0;
  let bigK = sandShows(0.50, foot);
  if (much > 0.15 && bigK > 0.0) {
    let at = spot.at + vec2f(-0.7, 0.7) * (0.23 * reach.z + 0.21 * stride.z + 0.042 * pace.z); var f = 0.0; var rise = vec2f(0.0);
    for (var i = 0; i < 3; i++) {
      let show = select(1.0, sandShows(0.12, foot), i == 2); if (show <= 0.0) { continue; }
      let r = snowRoll(snowCell(at + vec2f(0.3 * f), tile, SNOW_LONG[i], SNOW_WIDE[i]), 111u + u32(i)) * (show * select(select(0.24, 0.55, i == 1), 1.0, i == 0)); f += r.z; rise += (r.x * vec2f(SNOW_LONG[i]) + r.y * vec2f(SNOW_WIDE[i])) / SAND_TILE;
    }
    let c = snowCut(f, rise, SNOW_WIND, 0.8 * much - 0.07, 0.032, foot); slope += c.slope * bigK; cut = c.low * bigK;
  }
  let lost = much * 0.022 * (1.0 - bigK * bigK);
  // ---- its own grain: crystals lying as they fell, never quite smooth
  let s0 = sandShows(0.0046, foot); let s1 = sandShows(0.013, foot); let s2 = sandShows(0.047, foot); let s3 = sandShows(0.14, foot); var grain = 1.0;
  if (s0 > 0.0) { let m = snowRoll(sandCell(spot.at, tile, vec2i(7, 4), 6u), 155u); slope += sandTurned(m.xy, vec2i(7, 4), 6u) * (0.00036 * s0 * soft); grain += 0.07 * m.z * s0; }
  if (s1 > 0.0) { let m = snowRoll(sandCell(spot.at, tile, vec2i(5, 3), 5u), 152u); slope += sandTurned(m.xy, vec2i(5, 3), 5u) * (mix(0.00085, 0.0016, calm) * s1 * soft); grain += 0.05 * m.z * s1; }
  if (s2 > 0.0) { let m = snowRoll(sandCell(spot.at, tile, vec2i(4, 5), 3u), 153u); slope += sandTurned(m.xy, vec2i(4, 5), 3u) * (mix(0.0014, 0.0045, calm) * s2 * soft); grain += 0.03 * m.z * s2; }
  if (s3 > 0.0) { let m = snowRoll(sandCell(spot.at, tile, vec2i(5, -3), 1u), 156u); slope += sandTurned(m.xy, vec2i(5, -3), 1u) * (mix(0.0022, 0.0060, calm) * s3 * soft); }
  // ---- crystals: one lattice as fine as the pixels are, and the next one fading in
  var spark = 0.0;
  if (spot.sun.z > 0.0 && foot < 0.05) {
    let level = clamp(log2(0.17 / foot), 0.0, 9.0); let k = u32(floor(level)); let toHalf = normalize(spot.sun + spot.eye); let facing = toHalf.xy / max(toHalf.z, 0.15) + slope;
    for (var i = 0u; i < 2u; i++) {
      let cell = sandCell(spot.at, tile, vec2i(7, 4), min(k + i, 9u)); let h = sandChance(cell.id, 161u + k + i); let lean = (h.xy - 0.5) * 1.5 - facing; let on = 1.0 - smoothstep(0.02, 0.085, length(lean));
      let d = cell.f - 0.5; spark += on * (0.3 + 0.7 * h.z) * (1.0 - smoothstep(0.12, 0.45, length(d))) * select(1.0 - fract(level), fract(level), i == 1u);
    }
    spark *= 16.0 * min(1.0, 0.010 / foot);
  }
  // ---- light that went in comes out bluer, and most where little falls in from above
  let sunk = saturate(0.30 - 0.5 * pace.z - 0.8 * reach.z - 0.5 * stride.z) * 0.55 + 0.35 * cut;
  out.colour = snow.tone * grain * (1.0 + 0.07 * land.z + 0.05 * reach.z) * mix(vec3f(1.0), vec3f(0.86, 0.94, 1.0), saturate(sunk));
  out.sky = 1.0 - 0.16 * saturate(sunk) - 0.08 * cut; out.sun = 1.0; out.spark = spark;
  out.slope = slope; let rough = mix(0.58, 0.72, calm); out.rough = sqrt(sqrt(min(rough * rough * rough * rough + lost, 1.0)));
  return out;
}
`;
