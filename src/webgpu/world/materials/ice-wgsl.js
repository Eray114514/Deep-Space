// What one sees in the clear ice over a river. It is broken into plates: a
// break is a sheet that stands in the ice, seldom upright, and is seen as a
// line where it comes out on top and as a veil below that. Gas that rose from
// the bed while it froze lies in it plate under plate. All of it is met by
// following the look down into the ice, so it moves as one walks by.
//
// Lengths are metres; `run` is how far aside the look goes for each metre down.
// The cells are those of the sand (sand-wgsl.js).
export const ICE_WGSL = /* wgsl */`
struct IceInside { line: f32, veil: f32, gas: f32 }
// The breaks between plates about \`cell\` wide: the lines on top, and what is seen of the sheets under them.
fn iceBreaks(at: SandCell, cell: f32, run: vec2f, deep: f32, size: f32, broad: f32, salt: u32) -> vec2f {
  var best = 9.0; var home = vec2f(0.0); var mine = vec2i(0);
  for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
    let o = vec2i(i, j); let h = sandChance((at.id + o) & vec2i(at.wrap), salt); let s = vec2f(o) + 0.5 + 0.76 * (h.xy - 0.5) - at.f; let d = dot(s, s);
    if (d < best) { best = d; home = s; mine = o; }
  } }
  let go = run / cell; var line = 0.0; var left = 1.0; var from_ = 0.0;
  for (var hop = 0; hop < 2; hop++) {
    var first = deep; var next = home; var nextOf = mine; var own = vec4f(0.0); var along = 0.0; var facing = 1.0; let a = (at.id + mine) & vec2i(at.wrap);
    for (var j = -1; j <= 1; j++) { for (var i = -1; i <= 1; i++) {
      if (i == 0 && j == 0) { continue; }
      let o = mine + vec2i(i, j); let b = (at.id + o) & vec2i(at.wrap); let h = sandChance(b, salt); let s = vec2f(o) + 0.5 + 0.76 * (h.xy - 0.5) - at.f;
      let n = normalize(s - home); let mid = 0.5 * (s + home); let d = dot(mid, n);
      let e = sandChance(vec2i(a.x + b.x + 3 * a.y * b.y, a.y + b.y + 5 * a.x * b.x), salt + 1u);
      if (hop == 0) { let wide = broad * mix(0.10, 1.0, e.y * e.y * e.y); line = max(line, (1.0 - smoothstep(wide, wide + size, d * cell)) * min(1.0, 1.6 * wide / size) * (0.35 + 0.65 * e.w)); }
      let lean = select(-1.0, 1.0, n.x + 0.001 * n.y > 0.0) * (e.x - 0.5) * 1.3 / cell; let toward = dot(go, n) - lean;
      if (toward > 1e-4) { let z = d / toward; if (z > from_ + 1e-4 && z < first) { first = z; next = s; nextOf = o; own = e; along = dot(go * z - mid, vec2f(-n.y, n.x)) * cell; facing = toward * cell / sqrt(1.0 + dot(run, run)); } }
    } }
    if (first >= deep) { break; }
    // (it did not part all at once: patches of it are clear, others full of ribs, and it closes further down)
    let patch_ = smoothstep(0.34, 0.66, terrainField(vec3f(along * 1.9, first * 2.6, own.z * 91.0))); let ribs = terrainField(vec3f(along * 13.0 + first * 9.0, first * 21.0 - along * 3.0, own.w * 57.0));
    let thick = (0.14 + 0.60 * own.w) * (0.10 + 0.90 * patch_) * (0.45 + 1.1 * ribs) * (1.0 - smoothstep(0.35 * deep, deep, first)) * exp(-first / 0.35);
    left *= pow(1.0 - min(thick, 0.95), 0.55 / max(facing, 0.22));
    from_ = first; home = next; mine = nextOf;
  }
  return vec2f(line, 1.0 - left);
}
fn iceInside(plot: vec3f, chart: vec2f, tile: vec2f, run: vec2f, size: f32) -> IceInside {
  let sway = vec2f(terrainField(plot * 0.9 + 5.0) - 0.5, terrainField(plot * 0.9 + 31.0) - 0.5) * 0.62 + vec2f(terrainField(plot * 5.3 + 11.0) - 0.5, terrainField(plot * 5.3 + 23.0) - 0.5) * 0.07;
  // (they gape in places, and are a hair elsewhere; what fell into them is not white all along)
  let gape = terrainField(plot * 3.7 + 53.0); let open = 0.12 + 1.15 * smoothstep(0.40, 0.72, gape); let filled = 0.42 + 0.58 * smoothstep(0.32, 0.62, terrainField(plot * 8.3 + 71.0));
  let bent = chart + sway / SAND_TILE; let large = iceBreaks(sandWide(bent, tile, 2), 2.0 * SAND_TILE, run, 0.62, size, 0.013 * open, 611u);
  let some = 0.25 + 0.75 * smoothstep(0.36, 0.52, terrainField(plot * 0.23 + 47.0)); let often = smoothstep(0.44, 0.60, terrainField(plot * 0.17 + 77.0)); var small = vec2f(0.0);
  let middle = some * iceBreaks(sandCell(bent, tile, vec2i(1, 1), 0u), SAND_TILE / 1.4142, vec2f(run.x - run.y, run.x + run.y) * 0.70711, 0.40, size, 0.0065 * open, 631u);
  if (often > 0.0) { small = often * iceBreaks(sandCell(bent, tile, vec2i(1, 0), 2u), SAND_TILE / 4.0, run, 0.16, size, 0.0030, 621u); }
  var gas = 0.0; var left = 1.0; let rich = smoothstep(0.46, 0.62, terrainField(plot * 0.21 + 61.0));
  let apart = 1.0 - smoothstep(0.08, 0.22, size); gas = 0.045 * rich * (1.0 - apart);
  if (rich * apart > 0.0) {
    for (var i = 0u; i < 7u; i++) {
      let z = 0.018 + 0.052 * f32(i); let c = sandCell(chart + run * (z / SAND_TILE), tile, vec2i(2, 1), 1u); let h = sandChance(c.id, 181u); if (h.z > 0.85 * rich) { continue; }
      let own = sandChance(c.id, 190u + i); let wide = (0.008 + 0.070 * h.w * h.w * h.w) * (0.45 + 0.85 * own.x) * step(own.y, 0.80);
      let d = length(c.f - 0.5 - 0.55 * (h.xy - 0.5) - 0.045 * (own.zw - 0.5)) * (SAND_TILE / 4.4721) * (0.82 + 0.36 * terrainField(plot * 21.0 + f32(i) * 7.0));
      let plate = (1.0 - smoothstep(wide - 0.004 - 0.5 * size, wide + 0.5 * size, d)) * (0.30 + 0.45 * smoothstep(0.60, 1.0, d / max(wide, 1e-3)) + 0.22 * terrainField(plot * 47.0 + f32(i) * 13.0)); gas += apart * left * plate * exp(-z / 0.24); left *= 1.0 - plate;
    }
  }
  // and beads of it, most of them no bigger than a pinhead, where a string of them rose
  let strung = smoothstep(0.50, 0.72, 0.65 * terrainField(plot * 1.9 + 83.0) + 0.35 * terrainField(plot * 6.1 + 19.0));
  let told = 1.0 - smoothstep(0.012, 0.035, size);
  for (var i = 0u; i < 3u && told > 0.0; i++) {
    let z = 0.025 + 0.075 * f32(i); let c = sandCell(chart + run * (z / SAND_TILE), tile, vec2i(3, 2), 3u); let h = sandChance(c.id, 201u + i); if (h.z > 0.03 + (0.12 + 0.60 * rich) * strung) { continue; }
    let wide = 0.0008 + 0.0046 * pow(h.w, 4.0); let d = length(c.f - 0.5 - 0.7 * (h.xy - 0.5)) * (SAND_TILE / 28.844);
    gas += told * left * (0.28 + 0.50 * fract(h.z * 37.0)) * (1.0 - smoothstep(wide, wide + size, d)) * min(1.0, 2.0 * wide / size) * exp(-z / 0.24);
  }
  return IceInside(filled * max(large.x, max(0.85 * middle.x, 0.7 * small.x)), 1.0 - (1.0 - large.y) * (1.0 - middle.y) * (1.0 - 0.8 * small.y), min(gas, 1.0));
}
`;
