// What one sees in the clear ice over a river: the cracks that ran through it and froze shut, a
// few broad ones from bank to bank and more of them the finer they are; gas that rose from the bed
// while it froze, pile upon pile; and under all that the dark of the water. The look is followed
// down into the ice (ice-cracks-wgsl.js), so what lies deep slides under what is on top.
//
// Lengths are metres; `run` is how far aside the look goes for each metre down; `px` and `py` are the
// ground from this pixel to the next, `size` the span of one. The cells are those of the sand (sand-wgsl.js).
import { ICE_CRACKS_WGSL } from './ice-cracks-wgsl.js';

export const ICE_WGSL = ICE_CRACKS_WGSL + /* wgsl */`
struct IceInside { line: f32, veil: f32, low: f32, gas: f32 }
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
  let rich = smoothstep(0.50, 0.66, terrainField(plot * 0.21 + 61.0)); let told = 1.0 - smoothstep(0.008, 0.028, size); var gas = 0.05 * rich * (1.0 - told);
  if (told > 0.0) {
    let c = sandCell(chart, tile, vec2i(2, 1), 2u); gas += told * iceBubbles(c.id, c.f, c.wrap, SAND_TILE / 8.9443, vec2f(2.0 * run.x - run.y, run.x + 2.0 * run.y) / 2.2361, 0.42 * rich * smoothstep(0.42, 0.62, terrainField(plot * 0.9 + 41.0)), size, 681u);
    // and beads of it, most of them no bigger than a pinhead, where a string of them rose
    let strung = smoothstep(0.50, 0.72, 0.65 * terrainField(plot * 1.9 + 83.0) + 0.35 * terrainField(plot * 6.1 + 19.0));
    for (var i = 0u; i < 3u; i++) {
      let z = 0.025 + 0.075 * f32(i); let b = sandCell(chart + run * (z / SAND_TILE), tile, array<vec2i, 3>(vec2i(3, 2), vec2i(-2, 3), vec2i(1, 4))[i], 3u); let h = sandChance(b.id, 201u + i); if (h.z > 0.015 + (0.06 + 0.40 * rich) * strung * strung) { continue; }
      let wide = 0.0008 + 0.0046 * pow(h.w, 4.0); let d = length(b.f - 0.5 - 0.88 * (h.xy - 0.5)) * (SAND_TILE / 30.0);
      gas += told * (0.28 + 0.50 * fract(h.z * 37.0)) * (1.0 - smoothstep(wide, wide + size, d)) * min(1.0, 2.0 * wide / size) * exp(-z / 0.24);
    }
  }
  return IceInside(s.line, 1.0 - pow(1.0 - s.veil, 3.6), s.low, min(gas, 1.0));   // (against the dark one sees even the thinnest)
}
`;
