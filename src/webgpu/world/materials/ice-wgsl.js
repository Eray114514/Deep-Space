// What one sees in the clear ice over a river: the cracks that ran through it and froze shut, a
// few broad ones from bank to bank and more of them the finer they are; gas that rose from the bed
// while it froze, pile upon pile; small breaks that shut again at once; and under all that clouds, and the dark of the water. On top
// lies a film of hoar, and powder the wind has drawn out. The look is followed
// down into the ice (ice-cracks-wgsl.js), so what lies deep slides under what is on top.
//
// Lengths are metres; `run` is how far aside the look goes for each metre down; `px` and `py` are the
// ground from this pixel to the next, `size` the span of one. The cells are those of the sand (sand-wgsl.js).
import { ICE_CRACKS_WGSL } from './ice-cracks-wgsl.js';

export const ICE_WGSL = ICE_CRACKS_WGSL + /* wgsl */`
struct IceInside { line: f32, veil: f32, low: f32, gas: f32, sunk: f32, haze: f32, chip: f32, under: f32, deep: f32, rime: f32 }
// Stretches of a lattice, 2^n cells of it to either side
fn iceLie(c: SandCell, n: vec2u) -> SandCell { let g = vec2i(1) << n; return SandCell(c.id >> n, (vec2f(c.id & (g - 1)) + c.f) / vec2f(g), c.wrap >> n.x); }
// Where it holds air, or melted once and froze again with the snow in it: white in the thick of it, and thinning out to nothing. (Lattices
// that lie each its own way: one alone, or several that all lie alike, show for the squares they are.)
fn iceCloudy(chart: vec2f, tile: vec2f, run: vec2f, size: f32) -> f32 {
  let m = array<vec2i, 6>(vec2i(2, 1), vec2i(-1, 3), vec2i(3, -2), vec2i(1, 4), vec2i(-3, 2), vec2i(2, 5)); let wide = array<u32, 6>(3u, 1u, 0u, 0u, 0u, 0u); let k = array<u32, 6>(0u, 0u, 0u, 2u, 3u, 5u); var v = 0.0;
  for (var i = 0; i < 6; i++) {
    let across = SAND_TILE / length(vec2f(m[i])) * f32(1u << wide[i]) / f32(1u << k[i]); let show = 1.0 - smoothstep(0.25, 0.8, size / across); if (show <= 0.0) { continue; }
    let c = iceLie(sandCell(chart + run * (min(0.25 * across, 0.12) + 0.4 * across * v) / SAND_TILE, tile, m[i], k[i]), vec2u(wide[i])); v += show * array<f32, 6>(1.0, 0.62, 0.40, 0.20, 0.12, 0.07)[i] * (iceMurk(c.id, c.f, c.wrap, 651u + u32(i)) - 0.5);
  }
  let c = smoothstep(0.10, 0.80, v); return c * (1.25 - 0.25 * c);
}
// Small breaks that ran nowhere: hairs a pace long or less, any way at all, and beside some of them the flake that sprang loose, a film
// of air in feathers that dies out a few fingers further on. x: what one sees of them, y: how far down that lies. much: how many there are
fn iceChips(chart: vec2f, tile: vec2f, run: vec2f, much: f32, size: f32) -> vec2f {
  var seen = 0.0; var low = 0.0;
  for (var i = 0; i < 4; i++) {
    let m = array<vec2i, 4>(vec2i(5, 1), vec2i(-2, 7), vec2i(3, 4), vec2i(-5, 3))[i]; let across = array<f32, 4>(0.47068, 0.32967, 0.48, 0.41160)[i]; let n = array<u32, 4>(2u, 2u, 1u, 1u)[i]; let show = 1.0 - smoothstep(0.006, 0.022, size / across); if (show <= 0.0) { continue; }
    let z = array<f32, 4>(0.015, 0.070, 0.120, 0.040)[i]; let c = iceLie(sandCell(chart + run * (z / SAND_TILE), tile, m, 0u), vec2u(0u, n)); let h = sandChance(c.id, 631u + u32(i)); let share = much * array<f32, 4>(0.80, 0.62, 0.66, 0.58)[i]; if (h.x >= share) { continue; }
    let e = fract(h.yzwx * vec4f(57.0, 71.0, 43.0, 91.0)); let half = 0.16 + 0.33 * h.y * h.y; let u = (c.f.y - 0.5 - (0.5 - half) * (2.0 * h.z - 1.0)) / half; if (abs(u) >= 1.0) { continue; }
    let long = across * f32(1u << n); let tip = 1.0 - u * u; let to = c.f.x - 0.5 - 0.30 * (h.w - 0.5) - 0.44 * (e.x - 0.5) * u - 0.24 * (e.y - 0.5) * tip - 0.10 * iceKink(c.f.y * long * 7.0, c.id, 640u) - 0.02 * iceKink(c.f.y * long * 31.0, c.id, 641u);
    let aside = select(to, -to, h.w > 0.5) * across; let wide = (0.0003 + 0.0022 * e.z * e.z) * tip; var one = (1.0 - smoothstep(0.5 * wide, 0.5 * wide + 1.1 * size, abs(aside))) * min(1.0, 1.6 * wide / size + 0.10) * (0.35 + 0.65 * e.w);
    let ragged = saturate(1.9 * iceFrost(vec2f(c.f.y * long * 7.0, 0.0), c.id, 644u) - 0.45); let reach = across * (0.06 + 0.24 * e.y) * tip * ragged * smoothstep(0.50, 0.70, e.w); let s = aside / max(reach, 1e-4);
    if (s > 0.0 && s < 1.0 && reach > 2.0 * size) { let d = vec2f(c.f.y * long, aside); let ribs = iceFrost(vec2f(d.x + 1.5 * (e.z - 0.5) * d.y, 0.3 * d.y) * 26.0, c.id, 645u) + 0.6 * iceFrost(d * 85.0, c.id, 646u) - 0.30; one = max(one, (1.0 - s) * (0.10 + 0.55 * smoothstep(0.36, 0.80, ribs))); }
    one *= min((share - h.x) * 8.0, 1.0) * show * exp(-5.0 * z); low += (1.0 - seen) * one * z; seen += (1.0 - seen) * one;
  }
  return vec2f(seen, low / max(seen, 1e-4));
}
// Clouds, each lattice turned its own way and drawn aside by the one before; wide: how many cells of it to one of theirs, across and along
fn iceDrift(at: vec2f, tile: vec2f, size: f32, first: i32, last: i32, salt: u32) -> f32 {
  let m = array<vec2i, 8>(vec2i(1, 2), vec2i(3, -1), vec2i(2, 3), vec2i(2, 1), vec2i(5, 3), vec2i(7, 3), vec2i(5, 2), vec2i(4, 1)); let k = array<u32, 8>(0u, 0u, 1u, 0u, 0u, 1u, 3u, 5u); let n = array<vec2u, 8>(vec2u(1u, 1u), vec2u(0u), vec2u(0u), vec2u(0u, 2u), vec2u(0u, 2u), vec2u(0u, 2u), vec2u(0u, 1u), vec2u(0u));
  let across = array<f32, 8>(2.1466, 0.7589, 0.3328, 1.0733, 0.4116, 0.1576, 0.0557, 0.0182); let much = array<f32, 8>(0.95, 0.70, 0.58, 0.80, 0.80, 0.55, 0.32, 0.30); var v = 0.0;
  for (var i = first; i < last; i++) { let show = 1.0 - smoothstep(0.25, 0.8, size / across[i]); if (show <= 0.0) { continue; } let c = iceLie(sandCell(at + 0.25 * across[i] * v / SAND_TILE, tile, m[i], k[i]), n[i]); v += show * much[i] * (iceMurk(c.id, c.f, c.wrap, salt + u32(i)) - 0.5); }
  return v;
}
fn iceInside(plot: vec3f, chart: vec2f, tile: vec2f, run: vec2f, px: vec2f, py: vec2f, size: f32) -> IceInside {
  let sway = vec2f(terrainField(plot * 0.23 + 5.0) - 0.5, terrainField(plot * 0.23 + 31.0) - 0.5) * 1.5 + vec2f(terrainField(plot * 1.1 + 11.0) - 0.5, terrainField(plot * 1.1 + 23.0) - 0.5) * 0.10; let bent = chart + sway / SAND_TILE;
  // (it parted most where the water runs quickest, and hardly at all in the still reaches)
  let strained = smoothstep(0.36, 0.60, terrainField(plot * 0.17 + 77.0)); var s = IceSheets(0.0, 0.0, 0.0);
  let m = array<vec2i, 4>(vec2i(2, 1), vec2i(-1, 3), vec2i(3, -2), vec2i(1, 4)); let far_ = array<u32, 4>(3u, 2u, 1u, 0u);
  for (var i = 0; i < 4; i++) {
    let w = vec2f(m[i]) / length(vec2f(m[i])); let across = SAND_TILE / length(vec2f(m[i])) * f32(1u << far_[i]); let show = 1.0 - smoothstep(0.03, 0.10, size / across); if (show <= 0.0) { continue; }
    let c = iceLie(sandCell(bent, tile, m[i], 0u), vec2u(far_[i], far_[i] + 3u)); let n = vec2f(w.x, -w.y); let had = s;
    s = iceSheets(c.id, c.f, c.wrap, vec2f(across, 8.0 * across), vec2f(dot(run, n), dot(run, w.yx)), min(1.10 * across, 2.20), array<f32, 4>(1.0, 0.95, 0.85, 0.55)[i] * mix(0.65, 1.0, strained), max(0.75 * (abs(dot(px, n)) + abs(dot(py, n))), 0.3 * size), 611u + 9u * u32(i), had);
    s.line = mix(had.line, s.line, show); s.veil = mix(had.veil, s.veil, show);
  }
  var gas = IceGas(0.0, 0.0, 0.0); let rich = smoothstep(0.42, 0.62, terrainField(plot * 0.21 + 61.0)) * (1.0 - smoothstep(0.020, 0.050, size));
  if (rich >= 0.06) { let b = sandCell(chart + run * (0.05 / SAND_TILE), tile, vec2i(-2, 5), 0u); gas = iceGas(chart, tile, run, iceMurks(b.id, b.f, b.wrap, 681u) - 0.5, rich, size, 681u); }
  // under it all lie clouds, dim and green; and on top hoar, and powder in long feathers
  let under = iceDrift(chart + run * (0.42 / SAND_TILE), tile, size, 0, 3, 661u); let blown = iceDrift(chart, tile, size, 3, 8, 671u); let chips = iceChips(chart, tile, run, 0.55 + 0.45 * smoothstep(-0.2, 0.25, under), size);
  let film = 0.003 + 0.048 * smoothstep(-0.10, 0.45, blown); let powder = 0.70 * smoothstep(0.19, 0.58, blown + 0.30 * (strained - 0.5));
  return IceInside(s.line, 1.0 - pow(1.0 - s.veil, 3.6), s.low, gas.seen, gas.low, gas.haze, chips.x, chips.y, smoothstep(-0.30, 0.55, under), film + powder);   // (against the dark one sees even the thinnest)
}
`;
