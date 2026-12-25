// The dust of a world without air from some fifty metres to a hundred kilometres off.
//
// The pages of such a world (landform/bare-page.js) know its craters from about three
// texels across, and most of those are worn to nothing: between the few sharp ones the
// ground was as smooth as clay. But ground that has been struck for four thousand
// million years has been struck at every size down to the pixel. So it is here: old
// shallow hollows from three pixels wide to some thirty, now and then one that is still
// sharp and has thrown pale dust about it; between them a low unevenness; and over all
// of it patches, hundreds of metres to tens of kilometres wide, some paler than others.
// Every cell of it, 2^k of the finest texels wide, keeps its place on the ground; as the
// eye comes nearer the widest are given up and finer ones come in below.
//
// How steep: the Moon's highlands lean some eight degrees from one step of twenty metres
// to the next and five over a kilometre, its lava plains a third of that.
//
// Whoever uses it brings BareGround, bareHash, Spot, spot and lumps (bare-ground-wgsl.js).
export const FAR_DUST_WGSL = /* wgsl */`
struct FarDust { slope: vec2f, shade: f32, open: f32 }   // metres it climbs in one along du and dv; how light it is; the sky it sees
// Hollows, one to a cell at most: in xy how they climb, in z how deep one is in one, in w how much pale dust lies there.
fn struck(g: BareGround, s: Spot, key: i32, share: f32) -> vec4f {
  let corner = vec2i(floor(s.at - 0.5)); var out = vec4f(0.0);
  for (var i = 0; i < 4; i++) {
    let at = corner + vec2i(i & 1, i >> 1u); let h = bareHash(s.cell + at, key); if (h.x > share) { continue; }
    let e = s.at - vec2f(at) - 0.22 - 0.56 * h.yz; let wide = 0.10 + 0.25 * h.w * h.w; let r = length(e.x * g.du + e.y * g.dv) / wide; if (r >= 2.6) { continue; }
    // most are old, and no more than a dent; one in twelve stands as it fell
    let life = fract(h.x * 97.0); let young = smoothstep(0.90, 0.97, life); let edge = 1.0 - smoothstep(0.50, 0.71, max(abs(e.x), abs(e.y)));
    let bowl = mix((0.10 + 0.26 * life) * r * (1.0 - smoothstep(0.55, 1.35, r)) * 1.5, 0.78 * r * (1.0 - smoothstep(0.84, 1.04, r)), young); let lip = 0.17 * young * smoothstep(0.92, 1.06, r) * (1.0 - smoothstep(1.06, 1.9, r));
    out += vec4f(e / max(length(e), 1e-4) * (bowl - lip), max(0.0, 1.0 - r) * mix(0.3, 1.0, young), young * (1.0 - smoothstep(0.7, 2.6, r)) * (0.4 + 0.6 * h.w)) * edge;
  }
  return out;
}
// spans: metres in a pixel; away: to the eye; lava: the share of it that lies on lava; wide: texels along a face of the cube.
// The cells of one face know nothing of the next, so each size fades out a cell before the edge, or a line would run there.
fn farDust(g: BareGround, texel: f32, spans: f32, away: f32, key: i32, lava: f32, wide: i32) -> FarDust {
  var out = FarDust(vec2f(0.0), 1.0, 1.0); let far = smoothstep(50.0, 400.0, away); if (far <= 0.0) { return out; }
  let first = max(i32(ceil(log2(2.0 * spans / texel))), 0); var high = 0.0; var pale = 0.0; var low = 0.0;
  let margin = f32(min(min(g.whole.x, wide - 1 - g.whole.x), min(g.whole.y, wide - 1 - g.whole.y)));
  // ground of one make and age beside ground of another
  for (var i = 0; i < 3; i++) {
    let k = 8 + 3 * i; let cell = texel * exp2(f32(k)); let shown = (1.0 - smoothstep(0.12, 0.45, spans / cell)) * smoothstep(0.0, 1.0, margin / exp2(f32(k))); if (shown <= 0.0) { continue; }
    let p = lumps(spot(g, vec2i(k), vec2f(0.31, 0.77) + 1.7 * high), key + 1 + i).x; high += p * shown; pale += p * shown * select(0.24, 0.14, i == 2);
  }
  let rough = mix(1.0, 0.38, lava) * clamp(1.0 + 0.7 * high, 0.45, 1.6);
  for (var k = first; k < min(first + 4, 13); k++) {
    let cell = texel * exp2(f32(k)); let shown = (1.0 - smoothstep(0.20, 0.50, spans / cell)) * (1.0 - smoothstep(9.0, 16.0, cell / spans)) * smoothstep(0.0, 1.0, margin / exp2(f32(k))); if (shown <= 0.0) { continue; }
    let p = lumps(spot(g, vec2i(k), vec2f(0.37, 0.71) * f32(k * k + 3)), key + 4 + k); out.slope += p.yz * (0.030 * shown * rough); pale += 0.05 * p.x * shown;
  }
  for (var k = first + 1; k < min(first + 5, 13); k++) {
    let cell = texel * exp2(f32(k)); let shown = (1.0 - smoothstep(0.09, 0.24, spans / cell)) * (1.0 - smoothstep(34.0, 60.0, cell / spans)) * smoothstep(0.0, 1.0, margin / exp2(f32(k))); if (shown <= 0.0) { continue; }
    let p = struck(g, spot(g, vec2i(k), vec2f(0.19, 0.53) * f32(k)), key + 20 + k, mix(0.80, 0.55, lava)); out.slope += p.xy * (shown * mix(1.0, 0.8, lava)); low += p.z * shown; pale += (0.26 * p.w - 0.05 * p.z) * shown;
  }
  out.slope *= far; out.open = 1.0 - 0.16 * min(low, 1.0) * far; out.shade = max(1.0 + pale * far * mix(1.0, 0.75, lava), 0.5);
  return out;
}
`;
