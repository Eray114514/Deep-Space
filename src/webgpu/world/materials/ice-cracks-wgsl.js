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
    let i = n * select(-1, 1, f.x > 0.5); let one = (cell + vec2i(i, 0)) & vec2i(wrap); let h = sandChance(one, salt); if (h.x >= share) { continue; } let half = 0.36 + 0.14 * h.y; let u = (f.y - 0.5 - (0.5 - half) * (2.0 * fract(h.x * 57.3) - 1.0)) / half; if (abs(u) >= 1.0) { continue; }
    let much = h.w * h.w * sqrt(h.w); if (much <= strong) { continue; } let e = fract(h.wyzw * vec4f(1.0, 71.3, 53.9, 61.7)); let tip = (1.0 - u * u) * min((share - h.x) * 20.0, 1.0); let slant = (e.w - 0.5) * 1.9; let toward = slant - go.x; let down = min(deep * (0.10 + 0.90 * much) * (0.4 + 0.6 * e.z), 0.45 * size.x / max(abs(toward), 0.05)) * smoothstep(0.0, 0.75, tip);
    let off = (f.x - f32(i) - 0.16 - 0.68 * h.z - 0.34 * (e.y - 0.5) * u - 0.16 * (e.z - 0.5) * u * u) * size.x; let side = off * select(1.0, -1.0, toward < 0.0); let room = 0.054 * size.x + 0.010 * much * thinner + 1.2 * clear;
    if (side >= -room && side <= room + abs(toward) * down) { id = one; strong = much; straight = off; most = down; lean = slant; ends = min(tip * 3.0, 1.0); age = e.z; }
  }
  if (strong < 0.0) { return was; } var out = was;
  // it runs straight from one break to the next, a little aside now and then
  let v = f.y * size.y / size.x; let off = straight - (0.085 * iceKink(v * 0.63, id, salt + 2u) + 0.022 * iceKink(v * 3.7, id, salt + 6u)) * size.x;
  let broad = (0.0007 + 0.011 * strong * thinner) * ends; if (abs(off) < 0.83 * broad + 1.1 * clear) { let wide = broad * (1.0 + 1.3 * iceKink(v * 9.0, id, salt + 7u)); out.line = max(out.line, (1.0 - smoothstep(0.5 * wide, 0.5 * wide + 1.1 * clear, abs(off))) * min(1.0, 1.5 * wide / clear) * (0.45 + 0.55 * age)); }
  let toward = lean - go.x; let z = off / select(toward, 1e-3, abs(toward) < 1e-3); if (z <= 0.0 || z >= most) { return out; }
  let reach = most * (0.25 + 0.55 * smoothstep(-0.25, 0.20, iceKink(v * 0.55, id, salt + 8u)) + 0.40 * (iceKink(v * 2.3, id, salt + 8u) + 0.5)); if (z >= reach) { return out; }
  // clouded in patches; ribs across it where it stopped and went on; and it closes lower down here than there
  let r = f.y * size.y + go.y * z; let scale = 1.0 / max(reach, 0.12); let soft = 1.0 - smoothstep(0.12, 0.5, foot * steep * scale * 3.0); var cloud = 0.5; var rib = 0.5; var fine = 0.5;
  if (soft > 0.0) { cloud = mix(0.5, iceFrost(vec2f(r * scale * 0.55, z * scale * 1.5 + 0.3 * r * scale), id, salt + 3u), soft); rib = mix(0.5, iceFrost(vec2f(r * scale * 2.3 + z * scale, z * scale * 9.0 - r * scale * 0.8), id, salt + 4u), soft); }
  if (soft > 0.4) { fine = mix(0.5, iceFrost(vec2f(r * scale * 11.0, z * scale * 14.0), id, salt + 5u), (soft - 0.4) / 0.6); }
  let shuts = 1.0 - smoothstep(0.30, 1.0, z / reach + 0.7 * (cloud - 0.5)); let face = abs(toward) / (sqrt(1.0 + lean * lean) * steep);
  let thick = (0.05 + 0.50 * strong + 0.12 * age) * (0.06 + 1.25 * smoothstep(0.34, 0.80, 0.60 * cloud + 0.25 * rib + 0.15 * fine)) * shuts;
  let dim = 0.80 * (1.0 - exp(-thick / max(face, 0.20))) * exp(-1.1 * z); out.low = (out.low * out.veil + z * dim) / max(out.veil + dim, 1e-4); out.veil = 1.0 - (1.0 - out.veil) * (1.0 - dim);
  return out;
}
// Gas that rose as it froze, held in it where it came to: flat pockets one frozen over the last, some hardly there and some as wide
// as a plate, no two as far apart. Each thins out towards its edge, and that is ragged and catches the light on one side only; it hides
// what is under it. p: where one looks in, metres; go: how far aside for each metre down; size: from one pile to the next; rich: how many there are
fn iceBubbles(cell: vec2i, f: vec2f, wrap: i32, size: f32, go: vec2f, rich: f32, foot: f32, salt: u32) -> f32 {
  let deep = array<f32, 8>(0.008, 0.021, 0.050, 0.058, 0.088, 0.119, 0.130, 0.158); let top = floor(f + go * (0.008 / size));
  // (where the look stays within one cell all the way down, and that holds none, there is nothing to see)
  if (rich <= 0.0 || (all(top == floor(f + go * (0.158 / size))) && sandChance((cell + vec2i(top)) & vec2i(wrap), salt).x >= rich)) { return 0.0; } var left = 1.0; var out = 0.0;
  for (var i = 0; i < 8; i++) {
    let z = deep[i]; let p = f + go * (z / size); let step_ = floor(p); let id = (cell + vec2i(step_)) & vec2i(wrap); let h = sandChance(id, salt); if (h.x >= rich) { continue; }
    let one = sandChance(id, salt + 2u + u32(i)); let grown = h.w * h.w * h.w * h.w; let r = size * (0.020 + 0.30 * grown) * (0.10 + 1.05 * one.x * one.x) * step(one.y, 0.80) * min((rich - h.x) * 8.0, 1.0); let told = smoothstep(0.45, 1.0, r / foot); if (told <= 0.0) { continue; }   // (none that is less than two pixels wide)
    let d = (p - step_ - 0.5 - (0.5 - 0.36 * grown) * 1.8 * (h.yz - 0.5)) * size - (0.10 * r + 0.045 * size * grown) * 2.0 * (one.zw - 0.5); let far_ = length(d) / r; if (far_ > 1.5 + foot / r) { continue; }
    // (three lobes run together, and torn along the edge)
    let large = smoothstep(0.006, 0.022, r); let turn = atan2(d.y, d.x); let torn = select(0.5, iceFrost(d / (0.30 * r) + 9.0, id, salt + 12u + u32(i)), large > 0.0) - 0.5; let l = far_ / (1.0 + large * (0.16 * sin(2.0 * turn + 40.0 * one.x) + 0.12 * sin(3.0 * turn + 40.0 * one.z) + 0.55 * torn));
    let soft = max(foot / r, 0.05); if (l > 1.0 + soft) { continue; } let within = 1.0 - smoothstep(1.0 - 0.3 * soft, 1.0 + soft, l);
    let thin = within * mix(0.78, 0.05 + 0.42 * (1.0 - smoothstep(0.15, 1.0, l)) * smoothstep(-0.30, 0.25, torn), large); let rim = smoothstep(0.78 - soft, 0.97, l) * within * smoothstep(-0.1, 0.9, dot(d / max(length(d), 1e-5), normalize(go + vec2f(1e-4, 0.0))) + 1.6 * torn);
    let seen = max(rim * 0.62, thin); out += left * seen * told * exp(-z * 5.0); left *= (1.0 - 0.8 * seen) * (1.0 - 0.40 * within);
  }
  return out;
}
// All the gas there is in clear ice. It came up here and there and not everywhere: so it lies in crowds, thick in the middle of
// each, with next to none between them. Most of it is no bigger than a pinhead and one in many as wide as a thumb; some froze in
// on their way up and stand as threads; and piles of flat ones besides (iceBubbles). What is less than two pixels wide is not
// drawn, but clouds the ice. at, tile: where one looks in, on the chart of the sand; run: how far aside for each metre down;
// rag: two finer clouds, which make its crowds ragged.
struct IceGas { seen: f32, low: f32, haze: f32 }   // what one sees of it, how far down that lies, and what only clouds the ice
// (its layers: how wide a cell is, how deep it lies, and how the lattice is turned)
const ICE_GAS = array<vec3f, 5>(vec3f(0.010401, 0.004, 0.277350), vec3f(0.020801, 0.016, 0.277350), vec3f(0.036380, 0.040, 0.242536), vec3f(0.018190, 0.080, 0.242536), vec3f(0.030000, 0.140, 0.200000));
const ICE_GAS_M = array<vec2i, 5>(vec2i(3, 2), vec2i(-2, 3), vec2i(1, 4), vec2i(4, -1), vec2i(3, -4)); const ICE_GAS_K = array<u32, 5>(6u, 5u, 4u, 5u, 4u);
// (two such clouds for one set of throws)
fn iceMurks(id: vec2i, f: vec2f, wrap: i32, salt: u32) -> vec2f {
  let w = f * f * f * (f * (f * 6.0 - 15.0) + 10.0); let a = sandChance(id, salt) - 0.5; let b = sandChance((id + vec2i(1, 0)) & vec2i(wrap), salt) - 0.5; let c = sandChance((id + vec2i(0, 1)) & vec2i(wrap), salt) - 0.5; let d = sandChance((id + vec2i(1, 1)) & vec2i(wrap), salt) - 0.5;
  let near = mix(a.xz * f.x + a.yw * f.y, b.xz * (f.x - 1.0) + b.yw * f.y, w.x); let far_ = mix(c.xz * f.x + c.yw * (f.y - 1.0), d.xz * (f.x - 1.0) + d.yw * (f.y - 1.0), w.x); return 0.5 + 2.0 * mix(near, far_, w.y);
}
fn iceGas(at: vec2f, tile: vec2f, run: vec2f, rag: vec2f, rich: f32, foot: f32, salt: u32) -> IceGas {
  var out = IceGas(0.0, 0.0, 0.0); if (rich < 0.06) { return out; }
  // (its edge is drawn aside, or it would follow the lattice)
  let a = sandCell(at + run * (0.05 / SAND_TILE) + 0.34 * rag, tile, vec2i(2, 1), 0u);
  let crowd = min(rich * smoothstep(0.50, 0.84, iceMurk(a.id, a.f, a.wrap, salt + 7u) + 0.55 * rag.x + 0.25 * rag.y), 1.0); if (crowd < 0.05) { return out; }
  out.haze = crowd * crowd * mix(0.25, 1.0, smoothstep(0.0008, 0.006, foot)); var left = 1.0;
  for (var i = 0u; i < 5u; i++) {
    let size = ICE_GAS[i].x; if (0.70 * size < foot) { continue; } let z = ICE_GAS[i].y; let m = ICE_GAS_M[i]; let k = ICE_GAS_K[i]; let c = sandCell(at + run * (z / SAND_TILE), tile, m, k); let h = sandChance(c.id, salt + 2u + i); let more = crowd * mix(crowd, 1.0, 0.3) * 0.95 - h.x; if (more <= 0.0) { continue; }
    let grown = h.y * h.y * h.y * h.y * h.y * h.y; let r = size * (0.035 + 0.30 * grown) * min(more * 8.0, 1.0); let told = smoothstep(0.9, 2.0, 2.0 * r / foot); if (told <= 0.0) { continue; }
    // (a thread goes straight down: from the side it is a stroke that points away)
    let go = vec2f(run.x * f32(m.x) - run.y * f32(m.y), run.x * f32(m.y) + run.y * f32(m.x)) * ICE_GAS[i].z; let steep = max(length(go), 0.05); let own = fract(h.zwy * vec3f(37.0, 53.0, 71.0)); let tall = step(own.x, 0.22) * min(r * (3.0 + 9.0 * own.y), 0.30 * size / steep);
    let q = (c.f - 0.5 - (0.30 - 0.6 * r / size) * 2.0 * (h.zw - 0.5)) * size; let d = q + go * clamp(-dot(q, go) / (steep * steep), 0.0, tall); let l = length(d) / r; let soft = max(foot / r, 0.12); if (l >= 1.0 + 0.5 * soft) { continue; }
    // it is hollow: clear in the middle and bright at the edge, once one is near enough to see it
    let whole = 1.0 - smoothstep(1.0 - 0.5 * soft, 1.0 + 0.5 * soft, l); let near = smoothstep(2.0, 5.0, r / foot); let seen = whole * told * mix(0.85, 0.14 + 0.86 * smoothstep(0.55, 0.92, l) * (0.72 + 0.28 * dot(d / max(length(d), 1e-6), go / steep)), near) * exp(-z / 0.11);
    out.low += left * seen * z; out.seen += left * seen; left *= 1.0 - seen;
  }
  let c = sandCell(at, tile, vec2i(2, 1), 2u); let pile = iceBubbles(c.id, c.f, c.wrap, SAND_TILE / 8.9443, vec2f(2.0 * run.x - run.y, run.x + 2.0 * run.y) / 2.2361, 0.62 * crowd, foot, salt + 8u);
  out.low = (out.low + left * pile * 0.05) / max(out.seen + left * pile, 1e-4); out.seen += left * pile; return out;
}
`;
