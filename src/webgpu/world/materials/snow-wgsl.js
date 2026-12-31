// Snow, made here and not photographed. Wind carves what has fallen into tongues:
// each stands up steep against it at the nose and runs out behind to nothing. In
// between it is packed smooth, or lies in low ripples; under trees no wind comes and
// it is soft and pitted by what drops from them. Light goes some way through it, so
// that no hollow is dark, only bluer. Here and there one crystal in a thousand
// happens to throw the sun at the eye.
//
// Laid out on the same chart as the sand (sand-wgsl.js), which this needs, and like
// that closed after 1024 tiles.
export const SNOW_WGSL = /* wgsl */`
struct SnowSpot {
  calm: f32,                    // 1 under trees, where no wind comes
  deep: f32,                    // 0 at the edge of it, 1 where it lies whole
  tone: vec3f,
}
struct Snow { colour: vec3f, rough: f32, slope: vec2f, sun: f32, sky: f32, spark: f32 }
// A lattice stretched along the wind: a and b are how many cells to a tile, along it and across
fn snowCell(at: vec2f, tile: vec2f, a: vec2i, b: vec2i) -> SandCell {
  let p = vec2f(dot(at, vec2f(a)), dot(at, vec2f(b))); let c = floor(p); let t = vec2i(tile);
  return SandCell((vec2i(c) + vec2i(t.x * a.x + t.y * a.y, t.x * b.x + t.y * b.y)) & vec2i(1023), p - c, 1023);
}
// The highest of the tongues that reach here, 0 to 1, and in xy how it climbs along the lattice.
// Every lane of them begins somewhere else, or they would stand in rows like the scales of a fish.
fn snowTongues(cell: SandCell, salt: u32, much: f32) -> vec3f {
  var out = vec3f(0.0);
  for (var i = 0; i < 6; i++) {
    let lane = (cell.id.y + i % 3 - 1) & cell.wrap; let x = cell.f.x + f32((lane * (lane * 167 + 397)) & 1023) / 1024.0; let into = floor(x);
    let h = sandChance(vec2i((cell.id.x + i32(into) + i / 3 - 1) & cell.wrap, lane), salt);
    let size = (0.30 + 0.70 * h.z) * smoothstep(0.0, 0.45, much - 0.95 * h.w); if (size <= 0.0) { continue; }
    let long = 0.50 + 0.80 * h.z; let d = vec2f(x - into, cell.f.y) - vec2f(f32(i / 3 - 1), f32(i % 3 - 1)) - vec2f(0.12 + 0.55 * h.x, 0.18 + 0.64 * h.y); let u = d.x / long; if (u <= -0.09 || u >= 1.0) { continue; }
    let left = 1.0 - u; let taper = sqrt(max(left, 0.02)); let half = (0.36 + 0.34 * h.w) * (0.30 + 0.70 * taper); let v = d.y / half; let r = sqrt(v * v + 0.018); if (r >= 1.0) { continue; }
    // (its flanks are hollow, its back is a blunt edge)
    let e = 1.0 - r; let across = e * (0.45 + 0.55 * e); let dAcross = -(0.45 + 1.10 * e) * v / r;
    let s = saturate((u + 0.09) / 0.17); let nose = s * s * (3.0 - 2.0 * s); let dNose = 6.0 * s * (1.0 - s) / 0.17; let back = left * (0.35 + 0.65 * left); let dBack = -(0.35 + 1.30 * left);
    let high = size * nose * back * across; if (high <= out.z) { continue; }
    let dv = v * (0.36 + 0.34 * h.w) * 0.35 / (taper * half);   // (it narrows)
    out = vec3f(size * ((dNose * back + nose * dBack) * across + nose * back * dAcross * dv) / long, size * nose * back * dAcross / half, high);
  }
  return out;
}
const SNOW_LONG = vec2i(1, 1); const SNOW_WIDE = vec2i(-3, 3); const SNOW_LONG2 = vec2i(4, 3); const SNOW_WIDE2 = vec2i(-9, 12);
fn snowHeight(at: vec2f, tile: vec2f, much: f32) -> f32 { return 0.085 * snowTongues(snowCell(at, tile, SNOW_LONG, SNOW_WIDE), 111u, much).z; }

fn snowLaid(spot: SandSpot, snow: SnowSpot) -> Snow {
  var out: Snow; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let land = sandWaves(sandWide(spot.at, tile, 16), 141u); let reach = sandWaves(sandWide(spot.at, tile, 4), 142u) * sandShows(9.6, foot); var pace = vec3f(0.0); var lump = vec3f(0.0);
  let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot);
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 143u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 154u) * lumpK; }
  // (on a steep slope it slides before the wind can carve it)
  let fall_ = length(spot.down); let hangs = smoothstep(0.48, 0.76, fall_); let wind = (1.0 - snow.calm) * snow.deep * (1.0 - hangs);
  var slope = reach.xy / (4.0 * SAND_TILE) * 0.55 + sandTurned(pace.xy, vec2i(1, 1), 0u) * mix(0.050, 0.085, snow.calm) + sandTurned(lump.xy, vec2i(5, 2), 0u) * mix(mix(0.004, 0.009, hangs), 0.016, snow.calm);
  // ---- the tongues: fields of them, and between these swept places
  let much = wind * smoothstep(-0.22, 0.26, land.z * 0.8 + reach.z * 0.9); let bigK = sandShows(0.50, foot); let smallK = sandShows(0.14, foot); let at = spot.at + vec2f(-0.7, 0.7) * (0.10 * pace.z + 0.03 * lump.z);
  // (from further off its nose is blunter, or each would be a white dot in the sun, and all of them rows of dots)
  let blunt = mix(9.0, 1.1, smoothstep(0.012, 0.045, min(a, b) * SAND_TILE)); var high = 0.0; var lost = 0.0;
  if (much > 0.01) {
    if (bigK > 0.0) { let t = snowTongues(snowCell(at, tile, SNOW_LONG, SNOW_WIDE), 111u, much); high = 0.085 * t.z; slope += (min(t.x, blunt) * vec2f(SNOW_LONG) + t.y * vec2f(SNOW_WIDE)) * (0.085 / SAND_TILE * bigK); }
    if (smallK > 0.0) { let t = snowTongues(snowCell(at, tile, SNOW_LONG2, SNOW_WIDE2), 112u, much * 0.9); high += 0.013 * t.z; slope += (t.x * vec2f(SNOW_LONG2) + t.y * vec2f(SNOW_WIDE2)) * (0.013 / SAND_TILE * smallK); }
    lost = much * (0.030 * (1.0 - bigK * bigK) + 0.012 * (1.0 - smallK * smallK));
  }
  // ---- low ripples across the wind, in patches between those, where it lies nearly level. None of
  // them runs far, and one gives out where the next goes on: whole slopes of them look combed.
  let patch_ = smoothstep(0.02, 0.30, 0.8 * reach.z + 0.45 * land.z + 0.35 * pace.z) * smoothstep(-0.12, 0.22, lump.z + 0.5 * pace.z);
  let rippleHigh = 0.0050 * (1.0 - snow.calm) * snow.deep * (1.0 - smoothstep(0.18, 0.42, fall_)) * saturate(1.0 - 1.6 * much) * patch_; let rippleK = sandShows(0.10, foot);
  if (rippleHigh > 0.0003 && rippleK > 0.0) { let r = sandRipples(spot.at, tile, 1.0, 0.0); let c = sandCrest(r.turns, 0.0); high += rippleHigh * r.whole * c.x * rippleK; slope += r.run * (rippleHigh * r.whole * c.y * rippleK); }
  // ---- who stands in whose light
  let sunRun = max(length(spot.sun.xy), 0.02); let steep = spot.sun.z / sunRun; let way = spot.sun.xy / sunRun; var lit = 1.0;
  if (much > 0.05 && bigK > 0.0 && steep > 0.0 && steep < 0.9) {
    let from_ = 0.085 * snowTongues(snowCell(at, tile, SNOW_LONG, SNOW_WIDE), 111u, much).z; let end = min(0.075 / max(steep, 0.05), 1.3);
    for (var i = 1; i <= 4; i++) { let d = end * f32(i * i) / 16.0; lit = min(lit, 1.0 - saturate((snowHeight(at + way * (d / SAND_TILE), tile, much) - from_ - steep * d) / (0.004 + 0.05 * d))); }
    lit = mix(1.0, lit, bigK);
  }
  // ---- its own grain: a crust that is never quite smooth
  let s0 = sandShows(0.0046, foot); let s1 = sandShows(0.013, foot); let s2 = sandShows(0.047, foot); var grain = 1.0;
  if (s0 > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(7, 4), 6u), 155u); slope += sandTurned(m.xy, vec2i(7, 4), 6u) * (0.00032 * s0); grain += 0.05 * m.z * s0; }
  if (s1 > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(5, 3), 5u), 152u); slope += sandTurned(m.xy, vec2i(5, 3), 5u) * (mix(0.00070, 0.0014, snow.calm) * s1); grain += 0.04 * m.z * s1; }
  if (s2 > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(4, 5), 3u), 153u); slope += sandTurned(m.xy, vec2i(4, 5), 3u) * (mix(0.0016, 0.0045, snow.calm) * s2); }
  // ---- crystals: one lattice as fine as the pixels are, and the next one fading in
  var spark = 0.0;
  if (spot.sun.z > 0.0 && foot < 0.05) {
    let level = clamp(log2(0.17 / foot), 0.0, 9.0); let k = u32(floor(level)); let toHalf = normalize(spot.sun + spot.eye); let facing = toHalf.xy / max(toHalf.z, 0.15) + slope;
    for (var i = 0u; i < 2u; i++) {
      let cell = sandCell(spot.at, tile, vec2i(7, 4), min(k + i, 9u)); let h = sandChance(cell.id, 161u + k + i); let lean = (h.xy - 0.5) * 1.5 - facing; let on = 1.0 - smoothstep(0.02, 0.085, length(lean));
      let d = cell.f - 0.5; spark += on * (0.3 + 0.7 * h.z) * (1.0 - smoothstep(0.12, 0.45, length(d))) * select(1.0 - fract(level), fract(level), i == 1u);
    }
    spark *= 16.0 * min(1.0, 0.010 / foot) * lit;
  }
  // ---- light that went in comes out bluer, and most where little falls in from above
  let sunk = saturate(0.55 - 0.9 * pace.z - 1.4 * reach.z) * 0.5 + much * bigK * (1.0 - smoothstep(0.0, 0.020, high)) * 0.6;
  out.colour = snow.tone * grain * (1.0 + 0.05 * land.z) * mix(vec3f(1.0), vec3f(0.86, 0.94, 1.0), saturate(sunk));
  out.sky = 1.0 - 0.16 * saturate(sunk); out.sun = mix(0.10, 1.0, lit); out.spark = spark;
  out.slope = slope; let rough = mix(0.56, 0.72, snow.calm); out.rough = sqrt(sqrt(min(rough * rough * rough * rough + lost, 1.0)));
  return out;
}
`;
