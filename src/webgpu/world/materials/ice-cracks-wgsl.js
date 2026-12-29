// What parts in ice, and froze shut again. A crack runs on far longer than it is wide and
// goes down as a sheet, seldom upright: from above it is a thin bright line, and from the
// side the sheet itself, ribbed and frosted here and clear there, that dims as it goes
// down. Most are hairs and a few are broad, and each family of them has its own way and age.
//
// The look is followed into the ice to where it meets each sheet, so they slide over one
// another as one walks by. Whoever uses it brings the lattices (sand-wgsl.js).
export const ICE_CRACKS_WGSL = /* wgsl */`
struct IceSheets { line: f32, veil: f32, low: f32 }   // the lines on top, what is seen of the sheets under them, and how far down that is
// Clouds without a grain, 0 to 1. (Slopes at the corners of the lattice, not heights: heights show for the squares they stand on.)
fn iceMurk(id: vec2i, f: vec2f, wrap: i32, salt: u32) -> f32 {
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let a = dot(sandChance(id, salt).xy - 0.5, f); let b = dot(sandChance((id + vec2i(1, 0)) & vec2i(wrap), salt).xy - 0.5, f - vec2f(1.0, 0.0));
  let c = dot(sandChance((id + vec2i(0, 1)) & vec2i(wrap), salt).xy - 0.5, f - vec2f(0.0, 1.0)); let d = dot(sandChance((id + vec2i(1, 1)) & vec2i(wrap), salt).xy - 0.5, f - 1.0);
  return 0.5 + 2.0 * mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
fn iceFrost(p: vec2f, own: vec2i, salt: u32) -> f32 { let c = floor(p); return iceMurk(vec2i(c) + own * vec2i(7919, 15485863), p - c, -1, salt); }
// (straight from one break to the next: it tears, and does not flow)
fn iceKink(x: f32, own: vec2i, salt: u32) -> f32 { let c = floor(x); let i = vec2i(i32(c), 0) + own * vec2i(7919, 15485863); return mix(sandChance(i, salt).y, sandChance(i + vec2i(1, 0), salt).y, x - c) - 0.5; }
// One family. cell, f: which stretch of ground this is, across the cracks and along them, and where in it; wrap: where such
// stretches begin again (-1: never); size: how large one is, metres; go: how far aside the look goes for each metre down, across
// and along; deep: how far down the largest reach; share: how many of the stretches hold one; foot: metres to the pixel
fn iceSheets(cell: vec2i, f: vec2f, wrap: i32, size: vec2f, go: vec2f, deep: f32, share: f32, foot: f32, salt: u32, was: IceSheets) -> IceSheets {
  let clear = max(foot, 0.0012); let steep = sqrt(1.0 + dot(go, go)); let thinner = min(size.x, 3.0);
  // which of the two one could see from here, wherever it may turn (none is seen from further than that, see most): the broader if both
  var id = cell; var strong = -1.0; var straight = 0.0; var most = 0.0; var lean = 0.0; var ends = 0.0; var age = 0.0;
  for (var n = 0; n < 2; n++) {
    let i = n * select(-1, 1, f.x > 0.5); let one = (cell + vec2i(i, 0)) & vec2i(wrap); let h = sandChance(one, salt); let e = fract(h.wyzw * vec4f(1.0, 71.3, 53.9, 61.7));
    let half = 0.36 + 0.14 * h.y; let u = (f.y - 0.5 - (0.5 - half) * (2.0 * fract(h.x * 57.3) - 1.0)) / half; let tip = max(1.0 - u * u, 0.0) * min((share - h.x) * 20.0, 1.0);
    let much = e.x * e.x * sqrt(e.x); let slant = (e.w - 0.5) * 1.9; let toward = slant - go.x; let down = min(deep * (0.10 + 0.90 * much) * (0.4 + 0.6 * e.z), 0.45 * size.x / max(abs(toward), 0.05)) * smoothstep(0.0, 0.75, tip);
    let off = (f.x - f32(i) - 0.16 - 0.68 * h.z - 0.34 * (e.y - 0.5) * u - 0.16 * (e.z - 0.5) * u * u) * size.x; let side = off * select(1.0, -1.0, toward < 0.0); let room = 0.054 * size.x + 0.010 * much * thinner + 1.2 * clear;
    if (tip > 0.0 && side >= -room && side <= room + abs(toward) * down && much > strong) { id = one; strong = much; straight = off; most = down; lean = slant; ends = min(tip * 3.0, 1.0); age = e.z; }
  }
  if (strong < 0.0) { return was; } var out = was;
  // it runs straight from one break to the next, a little aside now and then
  let v = f.y * size.y / size.x; let off = straight - (0.085 * iceKink(v * 0.63, id, salt + 2u) + 0.022 * iceKink(v * 3.7, id, salt + 6u)) * size.x;
  let wide = (0.0007 + 0.011 * strong * thinner) * ends * (1.0 + 1.3 * iceKink(v * 9.0, id, salt + 7u)); out.line = max(out.line, (1.0 - smoothstep(0.5 * wide, 0.5 * wide + 1.1 * clear, abs(off))) * min(1.0, 1.5 * wide / clear) * (0.45 + 0.55 * age));
  let toward = lean - go.x; let z = off / select(toward, 1e-3, abs(toward) < 1e-3); if (z <= 0.0 || z >= most) { return out; }
  let reach = most * (0.25 + 0.55 * smoothstep(-0.25, 0.20, iceKink(v * 0.55, id, salt + 8u)) + 0.40 * (iceKink(v * 2.3, id, salt + 8u) + 0.5)); if (z >= reach) { return out; }
  // clouded in patches; ribs across it where it stopped and went on; and it closes lower down here than there
  let r = f.y * size.y + go.y * z; let scale = 1.0 / max(reach, 0.12); let soft = 1.0 - smoothstep(0.12, 0.5, foot * steep * scale * 3.0); var cloud = 0.5; var rib = 0.5; var fine = 0.5;
  if (soft > 0.0) { cloud = mix(0.5, iceFrost(vec2f(r * scale * 0.55, z * scale * 1.5 + 0.3 * r * scale), id, salt + 3u), soft); rib = mix(0.5, iceFrost(vec2f(r * scale * 2.3 + z * scale, z * scale * 9.0 - r * scale * 0.8), id, salt + 4u), soft); fine = mix(0.5, iceFrost(vec2f(r * scale * 11.0, z * scale * 14.0), id, salt + 5u), soft * soft); }
  let shuts = 1.0 - smoothstep(0.30, 1.0, z / reach + 0.7 * (cloud - 0.5)); let face = abs(toward) / (sqrt(1.0 + lean * lean) * steep);
  let thick = (0.05 + 0.50 * strong + 0.12 * age) * (0.06 + 1.25 * smoothstep(0.34, 0.80, 0.60 * cloud + 0.25 * rib + 0.15 * fine)) * shuts;
  let dim = 0.80 * (1.0 - exp(-thick / max(face, 0.20))) * exp(-1.1 * z); out.low = (out.low * out.veil + z * dim) / max(out.veil + dim, 1e-4); out.veil = 1.0 - (1.0 - out.veil) * (1.0 - dim);
  return out;
}
// Gas that rose as it froze, held in it where it came to: a pile of flat bubbles, one frozen over the last, none as wide as the
// next and each a little aside of it; most are small. Bright along the edge that turns to one, and it hides what is under it. p: where one looks in,
// metres; go: how far aside for each metre down; size: from one pile to the next; rich: how many there are
fn iceBubbles(cell: vec2i, f: vec2f, wrap: i32, size: f32, go: vec2f, rich: f32, foot: f32, salt: u32) -> f32 {
  if (rich <= 0.0) { return 0.0; } var left = 1.0; var out = 0.0; let level = 0.028;
  for (var i = 0; i < 7; i++) {
    let z = 0.010 + level * f32(i); let p = f + go * (z / size); let step_ = floor(p); let id = (cell + vec2i(step_)) & vec2i(wrap); let h = sandChance(id, salt); if (h.x > rich) { continue; }
    let own = sandChance(id, salt + 1u + u32(i)); let grown = h.w * h.w * h.w * h.w; let r = size * (0.022 + 0.30 * grown) * (0.35 + 0.75 * own.x) * step(own.y, 0.82); if (r <= 0.0) { continue; }
    let d = (p - step_ - 0.5 - (0.5 - 0.36 * grown) * 1.8 * (h.yz - 0.5)) * size - 0.30 * r * (own.zw - 0.5); let turn = atan2(d.y, d.x); let l = length(d) / (r * (1.0 + 0.11 * sin(2.0 * turn + 40.0 * own.x) + 0.08 * sin(3.0 * turn + 40.0 * own.z) + 0.04 * sin(7.0 * turn + 40.0 * own.w)));
    let soft = max(foot / r, 0.05); if (l > 1.0 + soft) { continue; }
    let within = 1.0 - smoothstep(1.0 - 0.3 * soft, 1.0 + soft, l); let rim = smoothstep(0.80 - soft, 0.99, l) * within * (0.50 + 0.50 * dot(d / max(length(d), 1e-5), normalize(go + vec2f(1e-4, 0.0))));
    // (its roof is rimed here and clear there; a small one is white all through)
    let film = within * mix(0.75, 0.06 + 0.26 * smoothstep(0.3, 0.8, iceFrost(d / (0.45 * r) + 9.0, id, salt + 9u + u32(i))), smoothstep(0.008, 0.030, r));
    let seen = max(rim * 0.80, film); out += left * seen * exp(-z * 5.0); left *= (1.0 - 0.8 * seen) * (1.0 - 0.55 * within);
  }
  return out;
}
`;
