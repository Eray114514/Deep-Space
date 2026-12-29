// Where snow gives out on rock and soil. It has a thickness there: it thins, runs out
// in tongues and holds longest in what lies low, down to the grain of the ground.
//
// All of it is asked of the chart (sand-wgsl.js), and its slope is worked out and not
// taken from the pixels beside: those of a height that has the scan of the rock in it
// make a band of specks, as wide as the snow takes to go, that jumps with every frame.
import { SAND_TILE } from './sand-wgsl.js';

export const SNOW_EDGE_WGSL = /* wgsl */`
struct SnowEdge { share: f32, slope: vec2f }
// lies: how far this is on the snow's side of where it ends, about half a unit to the metre;
// at, tile: the place on the chart; foot: how much of it a pixel takes, in metres
fn snowEdge(lies: f32, at: vec2f, tile: vec2f, foot: f32) -> SnowEdge {
  var x = lies; var g = vec2f(0.0); var lost = 0.0; let ways = array<vec2i, 6>(vec2i(2, 1), vec2i(5, 3), vec2i(4, -7), vec2i(5, 8), vec2i(9, 4), vec2i(7, -6)); let doubled = array<u32, 6>(0u, 0u, 1u, 2u, 3u, 4u); let much = array<f32, 6>(0.30, 0.24, 0.150, 0.085, 0.050, 0.028); let stands = array<f32, 6>(1.0, 1.0, 0.75, 0.42, 0.26, 0.16); var tilt = vec2f(0.0);
  // (its tongues lie down the slope and close up; the grain is where it is thinnest)
  for (var i = 0; i < 6; i++) {
    let size = ${SAND_TILE.toFixed(1)} / (length(vec2f(ways[i])) * f32(1u << doubled[i])); let seen = sandShows(size, foot); lost += much[i] * (1.0 - seen); if (seen <= 0.0) { continue; }
    let w = sandWaves(sandCell(at, tile, ways[i], doubled[i]), 731u + u32(i)); x += w.z * much[i] * 1.5 * seen; let s = sandTurned(w.xy, ways[i], doubled[i]) * (much[i] * 1.5 * seen); g += s; tilt += s * stands[i];
  }
  let soft = 0.014 + 0.75 * lost + 0.55 * foot * (length(g) + 0.5); var out: SnowEdge; out.share = smoothstep(-soft, soft, x);
  // a finger thick at the edge, and a hand a pace further in: it is steep only where it ends
  let thin = max(x, 0.0) + 0.10; tilt *= (0.0060 / (thin * thin)) * out.share; out.slope = tilt * min(1.0, 0.75 / max(length(tilt), 1e-4)); return out;
}
// Bark and needles that have come out of old snow under trees, a finger's breadth and less: how much of it they hide
fn snowLitter(at: vec2f, tile: vec2f, foot: f32, much: f32) -> f32 {
  var out = 0.0;
  for (var i = 0; i < 2; i++) {
    let m = select(vec2i(7, 4), vec2i(5, 8), i == 1); let k = select(3u, 4u, i == 1); let size = ${SAND_TILE.toFixed(1)} / (length(vec2f(m)) * f32(1u << k)); let cell = sandCell(at, tile, m, k); let h = sandChance(cell.id, 741u + u32(i));
    let turn = h.w * 6.2832; let d = cell.f - 0.5 - (h.yz - 0.5) * 0.5; let q = vec2f(d.x * cos(turn) + d.y * sin(turn), (d.y * cos(turn) - d.x * sin(turn)) * (1.6 + 3.0 * h.y)); let share = 0.34 * much; let edge = max(0.05, 0.7 * foot / size);
    out = max(out, mix(share * 0.12, step(h.x, share) * (1.0 - smoothstep(0.22 - edge, 0.22 + edge, length(q))), sandShows(size, foot)));
  }
  return out;
}
`;
