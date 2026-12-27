// The crust of salt and sinter on the mineral worlds, a hand away. What is laid down
// there swells as it dries and has nowhere to go: it breaks into plates a stride across,
// each bulging a little between seams that are deep and dark, and some of them break
// again. In parts it is powder, and hardly cracked at all.
//
// Laid out on the chart of the sand (sand-wgsl.js), like the snow whose place it takes:
// the same question, the same answer (snowLaid in snow-wgsl.js).
export const CRUST_WGSL = /* wgsl */`
// The nearest seam between plates: the way there on the lattice, how far off it is in cells, and two numbers of the plate's own
struct CrustPlate { way: vec2f, off: f32, own: vec2f }
fn crustPlate(cell: SandCell, salt: u32) -> CrustPlate {
  var points: array<vec2f, 9>; var best = 1e9; var mine = vec2f(0.0); var out: CrustPlate;
  for (var i = 0; i < 9; i++) {
    let o = vec2i(i % 3 - 1, i / 3 - 1); let h = sandChance((cell.id + o) & vec2i(cell.wrap), salt); let p = vec2f(o) + 0.12 + 0.76 * h.xy - cell.f;
    points[i] = p; let d = dot(p, p); if (d < best) { best = d; mine = p; out.own = h.zw; }
  }
  out.off = 1e9;
  for (var i = 0; i < 9; i++) {
    let b = points[i] - mine; let l = length(b); if (l < 1e-4) { continue; }
    let r = dot(points[i] + mine, b) / (2.0 * l); if (r < out.off) { out.off = r; out.way = b / l; }
  }
  return out;
}
fn crustLaid(spot: SandSpot, snow: SnowSpot) -> Snow {
  var out: Snow; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(max(max(a, b), 1e-5), 0.65);
  let land = sandWaves(sandWide(spot.at, tile, 16), 171u); let reach = sandWaves(sandWide(spot.at, tile, 4), 172u); var pace = vec3f(0.0); var lump = vec3f(0.0); var bit = vec3f(0.0);
  let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot); let bitK = sandShows(0.12, foot);
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 173u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 174u) * lumpK; }
  if (bitK > 0.0) { bit = sandWaves(sandCell(spot.at, tile, vec2i(4, 3), 2u), 175u) * bitK; }
  var slope = reach.xy / (4.0 * SAND_TILE) * 0.16 * sandShows(9.6, foot) + sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.045 + sandTurned(lump.xy, vec2i(5, 2), 0u) * 0.010 + sandTurned(bit.xy, vec2i(4, 3), 2u) * 0.0042;
  // ---- the plates. Their seams wander, and stand wider open here than there
  let much = smoothstep(-0.34, 0.12, land.z * 0.8 + reach.z * 0.7) * snow.deep; var shut = 0.0; var bulge = 1.0; var own = 0.5;
  let bigK = sandShows(0.62, foot); let at = spot.at + (vec2f(lump.z, lump.x * 0.18) * 0.16 + vec2f(bit.z, bit.y * 0.18) * 0.045) / SAND_TILE;
  if (much > 0.01 && bigK > 0.0) {
    let k = bigK * much; let p = crustPlate(sandCell(at, tile, vec2i(2, 1), 0u), 176u); let size = SAND_TILE / 2.2361; let r = max(p.off * size, 0.0); own = mix(0.5, p.own.x, k);
    let wide = 0.075 + 0.06 * p.own.y; let soft = sqrt(wide * wide + 0.30 * foot * foot); let e = exp(-r / soft); let tall = (0.030 + 0.045 * p.own.x) * (1.0 + 1.1 * lump.z);
    slope += sandTurned(-p.way * (tall / soft * e * (wide / soft) * size * k), vec2i(2, 1), 0u); bulge = 1.0 - e * k;
    let gape = 0.010 + 0.020 * saturate(0.5 + 1.6 * lump.z + 0.8 * bit.z); let g = sqrt(gape * gape + 0.25 * foot * foot); shut = exp(-r * r / (g * g)) * (gape / g) * k;
    let smallK = sandShows(0.20, foot) * k * smoothstep(0.30, 0.62, p.own.y + 0.5 * pace.z);
    if (smallK > 0.0) {
      let q = crustPlate(sandCell(at, tile, vec2i(5, 3), 0u), 177u); let s = SAND_TILE / 5.831; let d = max(q.off * s, 0.0); let w = sqrt(0.0016 + 0.30 * foot * foot); let f = exp(-d / w);
      slope += sandTurned(-q.way * (0.011 / w * f * (0.04 / w) * s * smallK), vec2i(5, 3), 0u); bulge *= 1.0 - 0.45 * f * smallK;
      let h = sqrt(0.000049 + 0.25 * foot * foot); shut = max(shut, 0.75 * exp(-d * d / (h * h)) * (0.007 / h) * smallK);
    }
  }
  // ---- crumbs and grains of it, coarser where it is broken
  let s0 = sandShows(0.0046, foot); let s1 = sandShows(0.013, foot); let s2 = sandShows(0.047, foot); var grain = 1.0;
  if (s2 > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(4, 5), 3u), 178u); slope += sandTurned(m.xy, vec2i(4, 5), 3u) * (0.0052 * s2); grain += 0.16 * m.z * s2; }
  if (s1 > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(5, 3), 5u), 179u); slope += sandTurned(m.xy, vec2i(5, 3), 5u) * (0.0019 * s1); grain += 0.14 * m.z * s1; }
  if (s0 > 0.0) { let m = sandWaves(sandCell(spot.at, tile, vec2i(7, 4), 6u), 180u); slope += sandTurned(m.xy, vec2i(7, 4), 6u) * (0.00055 * s0); grain += 0.10 * m.z * s0; }
  // ---- white where it was last wet, dull where dust has come to rest, and no light down in the seams
  let dust = saturate(0.45 + 0.9 * reach.z + 0.7 * pace.z + 0.8 * lump.z + 0.5 * bit.z - 0.35 * (own - 0.5));
  out.colour = snow.tone * grain * mix(1.13, 0.80, dust) * mix(vec3f(1.0), vec3f(1.05, 0.98, 0.87), dust) * (1.0 + 0.16 * (own - 0.5)) * mix(0.80, 1.0, bulge) * (1.0 - 0.72 * shut);
  out.sky = (1.0 - 0.75 * shut) * mix(0.72, 1.0, bulge); out.sun = 1.0 - shut * mix(0.95, 0.45, saturate(spot.sun.z)); out.spark = 0.0; out.slope = slope; out.rough = 0.88; return out;
}
`;
