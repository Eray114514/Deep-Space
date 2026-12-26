// The floor of a meadow, made here and not photographed: short leaves lying over
// one another in layers, each layer its own way and all of them bent round as the
// sward has been laid, what has died of them matted below, and the earth where it
// is thin. The grass that stands up out of it is planted; this is what one sees
// between that.
//
// Laid out on the chart of the sand (sand-wgsl.js) and given back as earth is
// (soil-wgsl.js), both of which this needs, and like them closed after 1024 tiles.
export const SOD_WGSL = /* wgsl */`
struct SodSpot {
  live: vec3f,                  // the colour of what is green
  dead: vec3f,                  // and of what has dried
  dry: f32,                     // how much of it has
  thick: f32,                   // 0 bare ground with a few leaves on it, 1 a closed turf
  wet: f32,
}
// A layer of leaves side by side, each in a lane of its own and the next one along it a
// little further on: whether one is here, how far up it, on which side of its middle.
struct SodLeaf { on: f32, up: f32, side: f32, who: vec4f, over: f32 }
fn sodLayer(at: vec2f, tile: vec2f, m: vec2i, k: u32, long: u32, salt: u32, many: f32, broad: f32, pixel: f32) -> SodLeaf {
  let cell = sandCell(at, tile, m, k); let lane = sandChance(vec2i(cell.id.x, 7), salt); let size = SAND_TILE / (length(vec2f(m)) * f32(1u << k));
  let run = cell.id.y + i32(lane.x * f32(1u << long)); let n = (run & cell.wrap) >> long; let t0 = (f32(run & ((1 << long) - 1)) + cell.f.y) / f32(1u << long);
  let h = sandChance(vec2i(cell.id.x, n), salt + 1u); var out = SodLeaf(0.0, 0.0, 0.0, h, 0.0); if (h.x > many) { return out; }
  let t = select(t0, 1.0 - t0, h.y > 0.72); let reach = mix(0.55, 1.0, fract(h.x * 57.3)); let u = t / reach; if (u >= 1.0) { return out; }
  let mid = 0.5 + (h.z - 0.5) * 0.34 + (h.w - 0.5) * 0.36 * (u - 0.4); let v = (cell.f.x - mid) * size; let w = size * broad * mix(0.65, 1.15, lane.y) * pow(1.0 - u, 0.6) * smoothstep(-0.06, 0.16, u);
  let soft = max(pixel, 0.00025); out.on = saturate((w - abs(v)) / soft + 0.5) * min(1.0, 2.0 * w / soft); out.up = u; out.side = clamp(v / max(w, 1e-5), -1.0, 1.0);
  out.over = 1.0 - smoothstep(0.7, 2.4, abs(v + 0.5 * w) / max(w, 1e-5)); return out;
}

const SOD_LAYERS = 6;
fn sodLaid(spot: SandSpot, sod: SodSpot) -> Soil {
  var out: Soil; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let land = sandWaves(sandWide(spot.at, tile, 16), 301u); let reach = sandWaves(sandWide(spot.at, tile, 4), 302u) * sandShows(9.6, foot); var pace = vec3f(0.0); var lump = vec3f(0.0); var fine = vec3f(0.0); var turn = vec3f(0.0);
  let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot); let fineK = sandShows(0.10, foot);
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 303u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 304u) * lumpK; turn = sandWaves(sandCell(spot.at, tile, vec2i(3, -4), 0u), 306u) * lumpK; }
  if (fineK > 0.0) { fine = sandWaves(sandCell(spot.at, tile, vec2i(3, 5), 2u), 305u) * fineK; }
  let sunRun = max(length(spot.sun.xy), 0.02); let way = spot.sun.xy / sunRun; let steep = max(spot.sun.z, 0.0) / sunRun;
  // ---- where it is thick, where it has died back, and how it swells
  let thick = saturate(sod.thick + 0.45 * reach.z + 0.65 * pace.z + 0.45 * (lump.z + turn.z) + 0.45 * fine.z); let dry = saturate(sod.dry + 0.4 * land.z + 0.5 * reach.z + 0.55 * pace.z + 0.4 * turn.z);
  let swell = 0.6 * (lump.z + turn.z) + 0.6 * fine.z; let gap = smoothstep(0.34, 0.12, thick);
  var high = 0.03 * pace.z + 0.030 * lump.z + 0.012 * fine.z;
  var slope = reach.xy / (4.0 * SAND_TILE) * 0.12 + sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.036 + sandTurned(lump.xy, vec2i(5, 2), 0u) * 0.030 + sandTurned(fine.xy, vec2i(3, 5), 2u) * 0.010;
  // ---- from the bottom up: earth, the mat of what has died, then the leaves
  let grainK = sandShows(0.013, foot); var grain = vec3f(0.0); if (grainK > 0.0) { grain = sandWaves(sandCell(spot.at, tile, vec2i(4, 11), 4u), 308u) * grainK; }
  let earth = spot.tone * (0.70 + 0.75 * grain.z + 0.5 * fine.z); let mat_ = mix(sod.dead * mix(0.36, 0.52, dry), sod.live * 0.42, 0.55 * (1.0 - dry)) * (0.9 + 0.7 * fine.z + 0.6 * grain.z);
  var tone = mix(mat_, earth, gap); var sun = mix(0.42, 0.90, gap); var sky = mix(0.40, 0.80, gap); var lies = vec2f(0.0); var gloss = 0.0;
  let leafK = sandShows(0.011, foot);
  // (from some steps off one sees them by the handful)
  let handK = sandShows(0.026, foot) * (1.0 - 0.8 * leafK); var hands = 0.0;
  if (handK > 0.0) {
    for (var i = 0; i < 3; i++) {
      let m = select(select(vec2i(17, -10), vec2i(-6, 19), i == 1), vec2i(21, 8), i == 2);
      let h = sodLayer(spot.at + vec2f(lump.z, turn.z) * 0.085, tile, m, select(3u, 4u, i > 0), select(2u, 3u, i > 0), 351u + 2u * u32(i), select(0.62, 0.40, i > 0), 0.58, long); let lit = 0.42 + 0.8 * h.up + 0.9 * (h.who.z - 0.5);
      hands = mix(hands * (1.0 - 0.35 * h.over), lit, h.on);
      slope += sandTurned(vec2f(0.45 * h.side * h.on, 0.0), m, 0u) * (SAND_TILE / length(vec2f(m)) * 0.20 * handK);
    }
    hands = (hands - 0.55) * handK;
  }
  if (leafK > 0.0) {
    for (var i = 0; i < SOD_LAYERS; i++) {
      let layer = f32(i) / f32(SOD_LAYERS - 1); let bent = 0.6 + 0.5 * layer;
      // (all the ways there are, and no two layers next to each other alike)
      var m = vec2i(23, 7); var k = 5u; var run = 4u;
      switch i { case 0: { m = vec2i(-13, 21); } case 1: { m = vec2i(23, 6); } case 2: { m = vec2i(9, 22); run = 5u; } case 3: { m = vec2i(15, 16); k = 4u; } case 4: { m = vec2i(21, -6); k = 4u; } default: { m = vec2i(5, -19); k = 4u; } }
      // (pushed about by the lie of the sward, a layer runs round in curves)
      let push = vec2f(lump.z, turn.z) * (0.085 * bent) + vec2f(fine.z, -fine.z) * (0.006 * bent) + vec2f(turn.z, -lump.z) * (0.03 * bent * (f32(i & 1) - 0.5));
      let leaf = sodLayer(spot.at + push, tile, m, k, run, 331u + 2u * u32(i), mix(0.10 + 0.90 * thick, 0.08 + 0.62 * thick * (1.0 + swell), layer), 0.44, long);
      let shut = leaf.over * leafK * mix(0.22, 0.42, layer); sun *= 1.0 - shut; sky *= 1.0 - 0.75 * shut;
      let on = leaf.on * leafK; if (on <= 0.0) { continue; }
      let withered = step(mix(0.30, 0.94, layer) * (1.0 - 0.92 * dry), leaf.who.w); let tip = smoothstep(0.55, 1.0, leaf.up + 0.35 * (leaf.who.y - 0.5));
      var blade = mix(sod.live * mix(vec3f(0.72, 0.80, 0.86), vec3f(1.42, 1.24, 0.84), leaf.who.z), sod.dead * mix(0.62, 1.20, leaf.who.z), max(withered, 0.45 * tip));
      blade *= (0.78 + 0.50 * leaf.up) * (0.84 + 0.16 * smoothstep(0.06, 0.40, abs(leaf.side)));   // (the furrow down its middle)
      tone = mix(tone, blade, on); sun = mix(sun, mix(0.50, 1.0, layer), on); sky = mix(sky, mix(0.50, 1.0, layer), on);
      // a leaf arches over, and its two halves stand to each other as a gutter
      let along = normalize(vec2f(f32(m.y) * -1.0, f32(m.x)) * vec2f(-1.0, 1.0)); let across = vec2f(along.y, -along.x);
      lies = mix(lies, along * ((leaf.up - 0.45) * -0.9) + across * (0.50 * leaf.side + 0.5 * (leaf.who.x - 0.5)), on); gloss = mix(gloss, 1.0 - withered, on); high += 0.003 * on * layer;
    }
    slope += lies * leafK;
  }
  // ---- what a pixel is too wide for goes together into its mean
  let mean = mix(mix(sod.live, sod.dead, saturate(0.18 + 0.75 * dry)) * 0.80, earth * 0.9, gap); tone = mix(mean, tone, leafK) * (1.0 + 0.40 * hands + (0.50 * grain.z + 0.10 * fine.z) * (1.0 - leafK)); sun = mix(0.70, saturate(1.18 * sun), leafK); sky = mix(0.76, saturate(1.12 * sky), leafK);
  tone *= (1.0 + 0.30 * land.z + 0.34 * reach.z + 0.30 * pace.z + 0.30 * swell) * mix(vec3f(1.0), vec3f(1.10, 1.0, 0.84), saturate(0.5 + 1.6 * reach.z + pace.z) * 0.6);
  sun *= 1.0 - saturate(0.35 - 0.8 * swell) * 0.5 * (1.0 - 0.6 * saturate(steep));
  tone = mix(tone, tone * vec3f(0.62, 0.64, 0.60), sod.wet * 0.7); out.colour = tone; out.sun = sun; out.sky = sky; out.slope = slope; out.high = high;
  out.rough = mix(mix(0.92, 0.80, sod.wet), mix(0.60, 0.42, sod.wet), gloss * leafK); return out;
}
`;
