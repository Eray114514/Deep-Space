// The floor of a wood, made here and not photographed: leaves of some years one over
// another, the last ones whole, curled and still of a colour, those below broken and
// dark, twigs that came down with them and the black earth they turn into. Under
// conifers it is needles instead.
//
// Laid out on the chart of the sand (sand-wgsl.js) and given back as earth is
// (soil-wgsl.js). It needs both, and the lanes of the meadow's floor (sod-wgsl.js).
export const LITTER_WGSL = /* wgsl */`
struct LitterSpot {
  tone: vec3f,                  // the colour of dead leaves here
  needles: f32,                 // how much of it is needles
  thick: f32,                   // 0 a few leaves on bare earth, 1 nothing but leaves
  wet: f32,
}
var<private> gLeafHere: f32;        // whether a leaf, a needle or a twig lies here
struct LitterLeaf { on: f32, who: vec4f, slope: vec2f, rib: f32, rim: f32, over: f32, high: f32 }
// The leaves of one size, one to a cell: the one that lies on top here
fn litterLeaves(at: vec2f, tile: vec2f, m: vec2i, k: u32, salt: u32, many: f32, pixel: f32, way: vec2f, run: f32) -> LitterLeaf {
  let cell = sandCell(at, tile, m, k); let size = SAND_TILE / (length(vec2f(m)) * f32(1u << k)); var out = LitterLeaf(0.0, vec4f(0.5), vec2f(0.0), 0.0, 0.0, 0.0, 0.0); let toSun = sandOnto(way, m); var top = -1.0;
  for (var i = 0; i < 4; i++) {
    let c = vec2i(i & 1, i >> 1u) + select(vec2i(0), vec2i(-1), cell.f < vec2f(0.5)); let id = (cell.id + c) & vec2i(cell.wrap); let h = sandChance(id, salt); if (h.w > many) { continue; }
    let own = sandChance(id, salt + 1u); let turn = 6.2831853 * h.z; let e = vec2f(cos(turn), sin(turn)); let long = mix(0.34, 0.60, own.x); let wide = long * mix(0.34, 0.62, own.y);
    let d0 = cell.f - vec2f(c) - 0.5 - (h.xy - 0.5) * 0.62; let rise = 0.05 + 0.16 * own.z;
    // whether it is here, and whether it stands between here and the sun
    var shape = vec2f(0.0); var u = 0.0; var v = 0.0; var w = 1.0;
    for (var s = 0; s < 2; s++) {
      let d = d0 + toSun * (f32(s) * rise * run); let x = dot(d, e) / long; let y = dot(d, vec2f(-e.y, e.x)) - (own.w - 0.5) * 0.30 * long * (x * x - 0.3); if (abs(x) >= 1.0) { continue; }
      // broadest a little below its middle, a point at one end and a stalk at the other; some are lobed, some torn
      let lobed = step(0.62, fract(own.y * 13.7)); let b = pow(max(1.0 - abs(x + 0.18 * (1.0 - x * x)), 0.0), 0.62) * (1.0 + lobed * (0.26 * cos(x * 11.0 + 2.0) - 0.16)); let edge = wide * b;
      let soft = max(pixel / size, 0.012) * select(1.0, 5.0, s == 1); let on = saturate((edge - abs(y)) / soft + 0.5) * min(1.0, 2.0 * edge / soft);
      if (s == 0) { shape.x = on; u = x; v = y; w = max(edge, 1e-3); } else { shape.y = on; }
    }
    out.over = max(out.over, shape.y);
    if (shape.x > 0.02 && h.w * 7.0 % 1.0 > top) {
      top = h.w * 7.0 % 1.0; let q = clamp(v / w, -1.0, 1.0); let curl = mix(-0.5, 1.3, own.z); let ribs = cos((u * 9.0 - abs(v) / wide * 3.4) * 6.2831853 * 0.5);
      let across = curl * q * 0.75 + sign(q) * 0.16 * smoothstep(0.0, 0.12, abs(q)) + 0.10 * ribs * sin(q * 6.0) * smoothstep(0.004, 0.0012, pixel); let along = (own.w - 0.5) * 1.1 * u + (h.x - 0.5) * 0.45;
      out.on = shape.x; out.who = vec4f(own.x, own.y, fract(own.z * 31.7), fract(h.z * 17.9)); out.slope = sandTurned(e * along + vec2f(-e.y, e.x) * (across + (h.y - 0.5) * 0.45), m, k) * size;
      out.rib = (1.0 - smoothstep(0.03, 0.10, abs(v) / wide + 0.02)) * smoothstep(0.006, 0.002, pixel) + 0.30 * smoothstep(0.75, 1.0, ribs) * smoothstep(0.003, 0.001, pixel); out.rim = smoothstep(0.62, 1.0, max(abs(q), abs(u))); out.high = rise * size * (0.5 + 0.5 * q * q);
    }
  }
  return out;
}
fn litterLaid(spot: SandSpot, lies: LitterSpot) -> Soil {
  var out: Soil; let tile = spot.tile; let a = length(spot.dx); let b = length(spot.dy); let long = max(max(a, b), 1e-5); let foot = pow(max(min(a, b), 1e-5), 0.35) * pow(long, 0.65);
  let reach = sandWaves(sandWide(spot.at, tile, 4), 402u) * sandShows(9.6, foot); var pace = vec3f(0.0); var lump = vec3f(0.0); var turn = vec3f(0.0); var fine = vec3f(0.0); var grain = vec3f(0.0);
  let paceK = sandShows(1.7, foot); let lumpK = sandShows(0.45, foot); let fineK = sandShows(0.10, foot); let grainK = sandShows(0.013, foot);
  if (paceK > 0.0) { pace = sandWaves(sandCell(spot.at, tile, vec2i(1, 1), 0u), 403u) * paceK; }
  if (lumpK > 0.0) { lump = sandWaves(sandCell(spot.at, tile, vec2i(5, 2), 0u), 404u) * lumpK; turn = sandWaves(sandCell(spot.at, tile, vec2i(3, -4), 0u), 406u) * lumpK; }
  if (fineK > 0.0) { fine = sandWaves(sandCell(spot.at, tile, vec2i(3, 5), 2u), 405u) * fineK; }
  if (grainK > 0.0) { grain = sandWaves(sandCell(spot.at, tile, vec2i(4, 11), 4u), 408u) * grainK; }
  let sunRun = max(length(spot.sun.xy), 0.02); let way = spot.sun.xy / sunRun; let run = min(1.0 / max(spot.sun.z / sunRun, 0.2), 3.0);
  let thick = saturate(lies.thick + 0.5 * reach.z + 0.6 * pace.z + 0.4 * (lump.z + turn.z)); let needles = saturate(lies.needles + 0.5 * lies.needles * (1.0 - lies.needles) * (reach.z + pace.z) * 4.0);
  var high = 0.03 * pace.z + 0.022 * lump.z + 0.01 * fine.z; var slope = reach.xy / (4.0 * SAND_TILE) * 0.10 + sandTurned(pace.xy, vec2i(1, 1), 0u) * 0.032 + sandTurned(lump.xy, vec2i(5, 2), 0u) * 0.020 + sandTurned(fine.xy, vec2i(3, 5), 2u) * 0.008 + sandTurned(grain.xy, vec2i(4, 11), 4u) * 0.0030;
  // ---- the black earth, and in it what cannot be told apart any more
  let humus = mix(spot.tone * 0.42, lies.tone * 0.30, 0.35 + 0.5 * thick) * (1.0 + 0.9 * grain.z + 0.7 * fine.z); var tone = humus; var sun = 0.62; var sky = 0.60; var gloss = 0.0; gLeafHere = 0.0;
  let mean = mix(lies.tone * mix(vec3f(0.74), vec3f(0.80, 0.72, 0.64), needles), humus * 1.2, 0.75 * smoothstep(0.75, 0.30, thick)); let leafK = sandShows(0.055, foot);
  if (leafK > 0.0) {
    // ---- leaves, the oldest first
    if (needles < 0.98) {
      for (var i = 0; i < 5; i++) {
        let layer = f32(i) * 0.25; var m = vec2i(17, 9); var k = 1u;
        switch i { case 0: { m = vec2i(29, -8); } case 1: { m = vec2i(-11, 24); } case 2: { m = vec2i(22, 13); } case 3: { m = vec2i(-19, -11); } default: { m = vec2i(6, 17); } }
        let l = litterLeaves(spot.at + vec2f(fine.z, -lump.z) * 0.006, tile, m, k, 411u + 2u * u32(i), mix(0.15 + 0.85 * thick, 0.05 + 0.55 * thick * thick, layer) * (1.0 - needles), long, way, run);
        sun *= 1.0 - 0.62 * l.over * leafK; sky *= 1.0 - 0.22 * l.over * leafK; let on = l.on * leafK; if (on <= 0.0) { continue; } gLeafHere = max(gLeafHere, on);
        // tan, grey where the rain has been at it, brown to nearly black below; now and then one just come down
        let age = saturate(l.who.x * 0.9 + 0.35 * (1.0 - layer) - 0.1); var leaf = lies.tone * mix(vec3f(1.62, 1.28, 0.98), vec3f(0.52, 0.42, 0.37), age); leaf = mix(leaf, vec3f(dot(leaf, vec3f(0.3, 0.6, 0.1))) * vec3f(1.12, 1.03, 0.92), 0.40 * step(0.6, l.who.z));
        leaf = mix(leaf, lies.tone * vec3f(2.5, 1.55, 0.62), step(0.93, l.who.w) * layer); leaf *= (1.0 - 0.20 * l.rim * l.who.y) * (1.0 + 0.28 * l.rib) * (1.0 + 0.5 * grain.z * (0.4 + age));
        tone = mix(tone, leaf, on); sun = mix(sun, mix(0.62, 1.0, layer), on); sky = mix(sky, mix(0.55, 1.0, layer), on); slope = mix(slope, slope * 0.4 + l.slope, on); high += 0.006 * on * layer; gloss = mix(gloss, 0.35 + 0.4 * (1.0 - age), on);
      }
    }
    // ---- needles, in all directions
    if (needles > 0.02) {
      let needleK = sandShows(0.0075, foot) * leafK; let red = lies.tone * vec3f(1.08, 0.98, 0.88);
      for (var i = 0; i < 5; i++) {
        let layer = f32(i) * 0.25; var m = vec2i(23, 7); switch i { case 0: { m = vec2i(-13, 21); } case 1: { m = vec2i(24, -5); } case 2: { m = vec2i(9, 22); } case 3: { m = vec2i(-20, -9); } default: { m = vec2i(17, 14); } }
        let l = sodLayer(spot.at + vec2f(lump.z, turn.z) * 0.10 + vec2f(fine.z, -fine.z) * 0.004, tile, m, 5u, 4u, 431u + 2u * u32(i), needles * mix(0.62, 0.30, layer), 0.30, long); sun *= 1.0 - 0.34 * l.over * needleK * needles; let on = l.on * needleK; if (on <= 0.0) { continue; } gLeafHere = max(gLeafHere, on);
        tone = mix(tone, red * mix(0.42, 1.90, l.who.z * l.who.z) * mix(vec3f(1.12, 0.98, 0.86), vec3f(0.86, 1.02, 1.22), l.who.y), on); sun = mix(sun, mix(0.6, 1.0, layer), on); sky = mix(sky, mix(0.6, 1.0, layer), on); gloss = mix(gloss, 0.5, on);
      }
      let far = needles * (1.0 - needleK); tone = mix(tone, red * 0.66 * (1.0 + 0.25 * fine.z + 0.6 * grain.z), far); sun = mix(sun, 0.78, far); sky = mix(sky, 0.80, far);
    }
    // ---- and twigs
    for (var i = 0; i < 2; i++) {
      let l = sodLayer(spot.at + vec2f(turn.z, lump.z) * 0.09 + vec2f(fine.z, -fine.z) * 0.016, tile, select(vec2i(14, -9), vec2i(5, 18), i == 1), 2u, 3u + u32(i), 451u + 2u * u32(i), 0.05 + 0.05 * needles, 0.060, long); sun *= 1.0 - 0.6 * l.over * leafK; let on = l.on * leafK; if (on <= 0.0) { continue; }
      tone = mix(tone, mix(vec3f(0.040, 0.030, 0.022), vec3f(0.115, 0.095, 0.072), l.who.z * l.who.z) * (1.0 + 0.6 * grain.z), on); sun = mix(sun, 1.0, on); sky = mix(sky, 1.0, on); slope = mix(slope, slope * 0.3 + sandTurned(vec2f(-0.9 * l.side, 0.0), select(vec2i(14, -9), vec2i(5, 18), i == 1), 2u) * 0.036, on); gloss *= 1.0 - on;
    }
  }
  // Further off single needles are gone, but not the cones, the bits of bark and
  // the small black holes between them.
  let chipK = sandShows(0.038, foot) * mix(1.0 - leafK, 1.0, needles); var chips = 0.0;
  if (chipK > 0.0) { let c = sandWaves(sandCell(spot.at + vec2f(fine.z, lump.z) * 0.02, tile, vec2i(9, -13), 2u), 407u); let bit = c.z + 0.45 * grain.z; chips = chipK * (0.36 * smoothstep(0.06, 0.40, bit) - 0.42 * smoothstep(0.14, 0.42, -bit)); }
  gLeafHere = mix(0.5, gLeafHere, leafK * (1.0 - needles * (1.0 - sandShows(0.0075, foot))));
  tone = mix(mean, tone, leafK) * (1.0 + 0.30 * reach.z + 0.30 * pace.z + 0.30 * (lump.z + turn.z) + 0.10 * fine.z) * (1.0 + chips); sun = mix(0.72, sun, leafK); sky = mix(0.78, sky, leafK);
  tone = mix(tone, tone * vec3f(0.55, 0.50, 0.46), 0.8 * lies.wet); out.colour = tone; out.sun = sun; out.sky = sky; out.slope = slope; out.high = high; out.rough = mix(mix(0.90, 0.70, gloss * leafK), mix(0.62, 0.34, gloss * leafK), lies.wet); return out;
}
`;
