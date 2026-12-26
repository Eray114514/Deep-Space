// Moss, made here and not photographed: cushions grown into one another, pale and
// yellow where they reach up, dark in between, each a crowd of small stars; a few
// dead leaves and needles have come down on it.
//
// Laid out on the chart of the sand (sand-wgsl.js) and given back as earth is
// (soil-wgsl.js). It needs both, and the leaves of litter-wgsl.js.
export const MOSS_WGSL = /* wgsl */`
struct MossSpot { tone: vec3f, thick: f32, wet: f32, dead: vec3f }
// Stars of one size: how near the middle of one is, how it climbs, and which it is
fn mossStars(at: vec2f, tile: vec2f, m: vec2i, k: u32, salt: u32) -> vec4f {
  let cell = sandCell(at, tile, m, k); var near = vec3f(9.0, 0.0, 0.0); var who = 0.0;
  for (var i = 0; i < 4; i++) {
    let c = vec2i(i & 1, i >> 1u) + select(vec2i(0), vec2i(-1), cell.f < vec2f(0.5)); let h = sandChance((cell.id + c) & vec2i(cell.wrap), salt); let d = cell.f - vec2f(c) - 0.5 - (h.xy - 0.5) * 0.95;
    // (six small leaves round a tip)
    let l = length(d) * (1.0 + 0.30 * cos(6.0 * atan2(d.y, d.x) + 6.2831853 * h.z)) / mix(0.8, 1.25, h.w); if (l < near.x) { near = vec3f(l, d); who = h.z; }
  }
  return vec4f(near.x, near.yz, who);
}
fn mossLaid(spot: SandSpot, moss: MossSpot) -> Soil {
  var out: Soil; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let reach = sandWaves(sandWide(spot.at, tile, 4), 502u) * sandShows(9.6, foot); var pace = vec3f(0.0); var lump = vec3f(0.0); var turn = vec3f(0.0); var fist = vec3f(0.0); var fine = vec3f(0.0); var grain = vec3f(0.0);
  let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot); let fistK = sandShows(0.17, foot); let fineK = sandShows(0.07, foot); let grainK = sandShows(0.013, foot);
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 503u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 504u) * lumpK; turn = sandWaves(sandCell(spot.at, tile, vec2i(3, -4), 0u), 506u) * lumpK; }
  if (fistK > 0.0) { fist = sandWaves(sandCell(spot.at + vec2f(lump.z, turn.z) * 0.03, tile, vec2i(11, -8), 0u), 507u) * fistK; }
  if (fineK > 0.0) { fine = sandWaves(sandCell(spot.at + vec2f(turn.z, -lump.z) * 0.03, tile, vec2i(9, 14), 1u), 505u) * fineK; }
  if (grainK > 0.0) { grain = sandWaves(sandCell(spot.at, tile, vec2i(4, 11), 4u), 508u) * grainK; }
  let sunRun = max(length(spot.sun.xy), 0.02); let way = spot.sun.xy / sunRun; let steep = max(spot.sun.z, 0.0) / sunRun; let run = min(1.0 / max(steep, 0.2), 3.0);
  let thick = saturate(moss.thick + 0.5 * reach.z + 0.6 * pace.z + 0.6 * lump.z + 0.35 * fist.z);
  // ---- cushions, round on top, with a crease where two of them meet
  let round_ = lump.z + 0.75 * fist.z + 0.45 * fine.z; let crease = smoothstep(0.02, -0.34, round_); let bare = smoothstep(0.30, 0.14, thick + 0.25 * grain.z);
  var high = 0.03 * pace.z + 0.040 * lump.z + 0.026 * fist.z + 0.010 * fine.z;
  var slope = reach.xy / (4.0 * SAND_TILE) * 0.10 + sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.032 + sandTurned(lump.xy, vec2i(5, 2), 0u) * 0.036 + sandTurned(fist.xy, vec2i(11, -8), 0u) * 0.022 + sandTurned(fine.xy, vec2i(9, 14), 1u) * 0.0080;
  var tip = 0.55 + 0.85 * round_ + 0.35 * grain.z; var hue = pace.z + 0.8 * turn.z;
  // ---- the stars
  let starK = sandShows(0.0085, foot);
  if (starK > 0.0) {
    let s = mossStars(spot.at, tile, vec2i(19, 13), 4u, 511u); let t = mossStars(spot.at, tile, vec2i(-5, 24), 4u, 513u); let first = s.x < t.x + 0.10; let star = select(t, s, first); let m = select(vec2i(-5, 24), vec2i(19, 13), first);
    let over = 1.0 - smoothstep(0.0, 0.62, star.x); tip += starK * (0.75 * over - 0.34); hue += starK * 0.5 * (star.w - 0.5); slope += sandTurned(star.yz / max(length(star.yz), 1e-3) * (-0.85 * smoothstep(0.02, 0.3, star.x)) , m, 0u) / (length(vec2f(m)) / SAND_TILE) * starK; high += 0.003 * over * starK;
  }
  let up = saturate(tip); var tone = moss.tone * mix(vec3f(0.46, 0.54, 0.50), vec3f(1.40, 1.30, 0.98), up * up * (3.0 - 2.0 * up)) * mix(vec3f(0.90, 1.02, 1.08), vec3f(1.14, 1.0, 0.80), saturate(0.5 + 0.6 * hue));
  tone = mix(tone, mix(mix(spot.tone, dot(spot.tone, vec3f(0.3, 0.6, 0.1)) * vec3f(1.20, 0.98, 0.74), 0.7) * 0.45, moss.dead * 0.6, 0.4) * (1.0 + 0.9 * grain.z + 0.6 * fine.z), bare);
  // (the side of a cushion that is turned from the sun, and what lies between two)
  let into = dot(slope, -way) ; var sun = (1.0 - 0.38 * crease) * mix(0.92, 0.70 + 0.5 * up, starK); sun *= 1.0 - 0.35 * saturate(-into - 0.2) * (1.0 - 0.6 * saturate(steep)); var sky = (1.0 - 0.36 * crease) * mix(0.90, 0.68 + 0.4 * up, starK);
  // ---- what came down on it
  let leafK = sandShows(0.034, foot);
  if (leafK > 0.0) {
    for (var i = 0; i < 2; i++) {
      let l = litterLeaves(spot.at, tile, select(vec2i(22, 13), vec2i(-11, 24), i == 0), 1u, 521u + 2u * u32(i), 0.06 + 0.10 * bare, long, way, run); sun *= 1.0 - 0.6 * l.over * leafK; let on = l.on * leafK; if (on <= 0.0) { continue; }
      tone = mix(tone, moss.dead * mix(vec3f(1.62, 1.28, 0.98), vec3f(0.52, 0.42, 0.37), l.who.x) * (1.0 + 0.28 * l.rib), on); slope = mix(slope, slope * 0.3 + l.slope, on); sun = mix(sun, 1.0, on); sky = mix(sky, 1.0, on);
    }
  }
  tone *= 1.0 + 0.26 * reach.z + 0.26 * pace.z; tone = mix(tone, tone * vec3f(0.72, 0.76, 0.66), 0.7 * moss.wet); out.colour = tone; out.sun = saturate(sun); out.sky = saturate(sky); out.slope = slope; out.high = high; out.rough = mix(0.94, 0.66, moss.wet); return out;
}
`;
