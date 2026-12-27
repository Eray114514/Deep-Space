// A wall of bedded sandstone. Everything is one relief, metres of rock standing out of
// or worn back from the face, and the light, the colour and the dark of the
// overhangs all come from it, so they agree with each other from the far side of a
// canyon down to the grains. The wall has its own chart: the way along it counted in
// texels of the page, and the height.
export const STRATA_WALL_WGSL = /* wgsl */`
struct Wall { tone: f32, shade: f32, stain: f32, slope: vec2f, open: f32, shelf: f32, out: f32 }
struct Relief { out: f32, tone: f32, shade: f32, stain: f32, hollow: f32, shelf: f32 }
struct Slab { own: vec4f, by: vec4f, edge: f32, at: vec2f }
// The dark beside a step: on the lower side only, as wide as the step is high, and never drawn finer than it can be seen.
// Most cracks are shut and show by nothing but the light on either side: an outline round every block would be a drawing of one.
fn stepDark(s: Slab, metres: f32, seen: f32) -> f32 {
  let high = s.by.z - s.own.z; let wide = metres * (0.05 + 0.16 * abs(high)); let drawn = max(wide, 1.6 * seen); let off = s.edge * metres * 0.6;
  return (1.5 * max(0.0, high - 0.42) + 0.40 * smoothstep(0.90, 0.98, fract((s.own.x + s.by.x) * 7.0))) * (1.0 - smoothstep(0.0, 1.0, off / drawn)) * wide / drawn;
}
// The wall breaks into slabs with curved edges: which one this is, which is next to it,
// how far off the crack between them is and where in the slab we stand, in cells.
fn slabAt(s: Spot, key: i32) -> Slab {
  var first = 9.0; var second = 9.0; var out: Slab; let corner = s.cell + vec2i(select(-1, 0, s.at.x > 0.5), select(-1, 0, s.at.y > 0.5)); let from_ = s.at + vec2f(s.cell - corner);
  for (var i = 0; i < 4; i++) {
    let c = vec2i(i & 1, i >> 1u); let h = bareHash(corner + c, key); let d = from_ - vec2f(c) - 0.24 - 0.52 * h.xy; let r = dot(d, d);
    if (r < first) { second = first; out.by = out.own; first = r; out.own = h; out.at = d; } else if (r < second) { second = r; out.by = h; }
  }
  out.edge = max(sqrt(second) - sqrt(first), 0.0); return out;
}
// How far a slab stands out, its rim worn round: to the mean height at the crack, so that one side of a step is lit and the other is not.
fn stepOut(s: Slab, metres: f32, tall: f32, lean: f32, seen: f32) -> f32 {
  let off = s.edge * metres * 0.6; let rim = max(metres * (0.05 + 0.10 * s.own.w), 2.5 * seen); return ((s.own.z - 0.5) * tall + dot(s.at, s.own.xw - 0.5) * lean) * smoothstep(0.0, 1.0, saturate(off / rim));
}
// Where in a pile of beds about tall metres thick this height lies: which bed, how far above its foot and below its top.
struct Bed { n: i32, low: f32, top: f32, own: vec4f, over: vec4f }
fn bedAt(high: f32, tall: f32, key: i32) -> Bed {
  let h = high / tall; var n = i32(floor(h)); if (h < bedEdge(n, key)) { n -= 1; } else if (h >= bedEdge(n + 1, key)) { n += 1; }
  return Bed(n, (h - bedEdge(n, key)) * tall, (bedEdge(n + 1, key) - h) * tall, bareHash(vec2i(n, key), 223), bareHash(vec2i(n + 1, key), 223));
}
fn alongBy(g: BareGround, texels: f32) -> BareGround { var o = g; let p = g.rest.x + texels; let n = floor(p); o.whole.x += i32(n); o.rest.x = p - n; return o; }
// g is the wall's chart, texel its cell in metres, high the height, seen what a pixel spans. A face leans back, and seldom squarely
// along that chart: down is how many texels it comes out for each metre down it, and in every bed what runs up the face starts anew
// from the middle of it, or it would lie aslant like brushed hair. lay is how the beds dip, which no chart may have its own idea of.
fn reliefAt(g: BareGround, lay: vec2f, down: f32, texel: f32, high: f32, seen: f32, key: i32) -> Relief {
  var o: Relief; let m = i32(round(log2(1.0 / texel)));      // 2^(k + m) texels are about 2^k metres
  let far_ = grain(spot(g, vec2i(6 + m, 5 + m), vec2f(0.0)), key); let mid = grain(spot(g, vec2i(3 + m, 3 + m), vec2f(0.0)), key + 1); let near_ = grain(spot(g, vec2i(1 + m, m), vec2f(0.0)), key + 2);
  // great formations: some stand as one wall, others are a stack of thin beds
  let pile = bedAt(high + 9.0 * lay.x + 0.8 * lay.y + 1.8 * (near_.x - 0.5), 46.0, key + 3); let gp = alongBy(g, 0.5 * down * (pile.low - pile.top)); let massive = smoothstep(0.30, 0.62, pile.own.x);
  let bed = bedAt(high + 1.6 * lay.y + 0.35 * near_.x, mix(3.4, 9.0, massive), key + 5); let leaf = bedAt(high + 0.5 * lay.y + 0.16 * near_.x, 0.62, key + 7); let gb = alongBy(g, 0.5 * down * (bed.low - bed.top));
  o.tone = 0.5 + 0.55 * (mix(pile.over.y, pile.own.y, smoothstep(0.0, 1.8, pile.top)) - 0.5) + 0.42 * (bed.own.y - 0.5) * (1.0 - 0.55 * massive); o.shade = 1.0;
  // a hard bed stands out, a soft one is worn back under it, and the edge between is round where it has weathered long
  let hardness = mix(bed.own.x, 0.5 + 0.5 * bed.own.x, massive); let deep = mix(1.5, 0.5, massive); let worn = 0.35 + 1.1 * mid.x;
  let lip = mix(0.16, 0.5, bed.own.z); o.out += deep * worn * (hardness - 0.5) * smoothstep(0.0, lip, bed.low) * smoothstep(0.0, 0.7 * lip, bed.top);
  let hung = max(0.0, bed.over.x - bed.own.x); o.hollow += 0.75 * hung * worn * (1.0 - massive * 0.6) * (1.0 - smoothstep(0.0, 1.5, bed.top)); o.shelf = max(0.0, bed.own.x - bed.over.x) * (1.0 - smoothstep(0.0, 0.6, bed.top)) * (1.0 - 0.7 * massive);
  let pileHung = max(0.0, pile.over.x - pile.own.x) * (1.0 - smoothstep(0.0, 7.0, pile.top)); o.hollow += 0.5 * pileHung; o.out -= 2.2 * pileHung;
  // slabs that have come away, tall ones out of a massive wall and blocks out of a bedded one
  let bend = vec2f(1.9 * (mid.x - 0.5) + 0.5 * (near_.x - 0.5), 2.4 * (far_.x - 0.5) + 0.8 * (near_.x - 0.5)) / texel;
  let great = slabAt(spot(gp, vec2i(4 + m, 5 + m), bend * 2.2), key + 11); let show1 = (1.0 - smoothstep(2.0, 7.0, seen)) * mix(0.35, 1.0, massive);
  o.out += show1 * stepOut(great, 16.0, 2.4, 2.8, seen); o.hollow += show1 * 1.3 * stepDark(great, 16.0, seen); o.shade *= 1.0 + show1 * 0.16 * (great.own.w - 0.5);
  let mids = slabAt(spot(gb, vec2i(2 + m, select(1, 3, massive > 0.5) + m), bend), key + 13); let show2 = (1.0 - smoothstep(0.5, 1.8, seen)) * mix(1.0, smoothstep(0.42, 0.62, far_.x + 0.3 * (great.own.x - 0.5)), massive);
  o.out += show2 * stepOut(mids, select(2.6, 5.0, massive > 0.5), 0.95, 0.9, seen); o.hollow += show2 * 1.3 * stepDark(mids, select(2.6, 5.0, massive > 0.5), seen); o.shade *= 1.0 + show2 * 0.18 * (mids.own.w - 0.5);
  if (seen < 0.35) {
    let bits = slabAt(spot(gb, vec2i(m, -1 + m), bend * 1.1), key + 15); let show3 = (1.0 - smoothstep(0.10, 0.35, seen)) * smoothstep(0.44, 0.80, 0.6 * mid.x + 0.4 * near_.x + 0.12 * (1.0 - massive));
    o.out += show3 * stepOut(bits, 0.7, 0.17, 0.24, max(seen, 0.03)); o.hollow += show3 * 0.35 * stepDark(bits, 0.7, seen);
  }
  // thin leaves in the soft beds; in the massive ones the slant laminae of the dunes they were
  let thinly = (1.0 - smoothstep(0.05, 0.22, seen)); if (thinly > 0.0) {
    let soft = (1.0 - massive) * smoothstep(0.65, 0.35, bed.own.x); o.out += thinly * soft * 0.22 * (leaf.own.x - 0.5) * smoothstep(0.0, 0.07, leaf.low) * smoothstep(0.0, 0.05, leaf.top); o.hollow += thinly * soft * 0.35 * max(0.0, leaf.over.x - leaf.own.x) * (1.0 - smoothstep(0.0, 0.14, leaf.top)); o.tone += thinly * soft * 0.16 * (leaf.own.y - 0.5);
    let set_ = bedAt(high + 1.1 * lay.y, 3.2, key + 17); let along = f32(gb.whole.x & 1023) * texel + gb.rest.x * texel; let lean = (set_.own.x - 0.5) * 1.1; let turn = (set_.low + along * lean + 0.5 * near_.x) / mix(0.14, 0.34, set_.own.y);
    let row = i32(floor(turn)); let f = turn - f32(row); let a = bareHash(vec2i(row, set_.n), key + 19); let b = bareHash(vec2i(row + 1, set_.n), key + 19); let lam = mix(a.x, b.x, smoothstep(0.6, 1.0, f)); let much = massive * thinly * smoothstep(0.35, 0.55, far_.x + 0.25 * set_.own.z);
    o.out += much * 0.035 * (lam - 0.5); o.tone += much * 0.20 * (lam - 0.5); o.shade *= 1.0 + much * 0.12 * (a.y - 0.5);
  }
  // honeycomb, where salt has eaten the face
  if (seen < 0.16) {
    let where_ = smoothstep(0.60, 0.72, 0.55 * mid.x + 0.45 * grain(spot(gb, vec2i(2 + m), vec2f(7.0, 3.0)), key + 21).x) * (1.0 - smoothstep(0.05, 0.16, seen));
    if (where_ > 0.01) { let c = slabAt(spot(gb, vec2i(-1 + m), vec2f(near_.y, near_.z) * 0.2), key + 23); let pit = where_ * step(0.35, c.own.z) * smoothstep(0.10, 0.34, c.edge); o.out -= 0.13 * pit * (0.4 + c.own.w); o.hollow += 0.65 * pit; }
  }
  // it is sand to the last
  if (seen < 0.5) {
    let a = grain(spot(gb, vec2i(-1 + m), vec2f(0.0)), key + 25).x - 0.5; let b = (grain(spot(gb, vec2i(-3 + m), vec2f(1.7, 0.4)), key + 26).x - 0.5) * (1.0 - smoothstep(0.03, 0.12, seen)); let c = (grain(spot(gb, vec2i(-5 + m), vec2f(0.3, 2.1)), key + 27).x - 0.5) * (1.0 - smoothstep(0.008, 0.03, seen));
    let k = 1.0 - smoothstep(0.12, 0.5, seen); o.out += k * (0.10 * a + 0.028 * b + 0.007 * c); o.shade *= 1.0 + k * (0.10 * a + 0.14 * b + 0.16 * c);
  }
  o.out += 0.5 * (near_.x - 0.5) * (1.0 - smoothstep(0.4, 1.5, seen)) + 1.3 * (mid.x - 0.5);
  // where water has run down it the wall is painted dark, from a lip downward
  let run0 = grain(spot(gp, vec2i(4 + m, 7 + m), vec2f(1.5 * (mid.x - 0.5) / texel, 0.0)), key + 28).x; let run1 = grain(spot(gp, vec2i(1 + m, 6 + m), vec2f(1.2 * (mid.x - 0.5) / texel, 0.0)), key + 29).x; let run2 = grain(spot(gp, vec2i(-1 + m, 5 + m), vec2f(0.5 * (mid.x - 0.5) / texel, 0.0)), key + 30).x; let fine_ = 1.0 - smoothstep(0.2, 0.7, seen);
  let wet = smoothstep(0.40, 0.68, far_.x * 0.5 + 0.5 * grain(spot(gp, vec2i(4 + m, 7 + m), vec2f(0.0)), key + 31).x); let below = exp(-pile.top / 26.0);
  o.stain = saturate(massive * (0.35 + 0.9 * below) * smoothstep(0.50, 0.76, mix(0.5, run0, 0.8) * 0.34 + mix(0.5, run1, 1.0 - smoothstep(0.7, 2.4, seen)) * 0.38 + mix(0.5, run2, fine_) * 0.22 + 0.22 * wet)) * (0.55 + 0.45 * smoothstep(-0.4, 0.5, o.out));
  return o;
}
fn strataWall(whole: i32, rest: f32, lay: vec2f, down: f32, texel: f32, high: f32, seen: f32, key: i32) -> Wall {
  var g: BareGround; g.whole = vec2i(whole, i32(floor(high / texel))); g.rest = vec2f(rest, fract(high / texel)); let step_ = max(0.012, 0.8 * seen);
  let a = reliefAt(g, lay, down, texel, high, seen, key); let b = reliefAt(alongBy(g, step_ / texel), lay, down, texel, high, seen, key);
  let up_ = high + step_; var over = alongBy(g, -down * step_); over.whole.y = i32(floor(up_ / texel)); over.rest.y = fract(up_ / texel); let c = reliefAt(over, lay, down, texel, up_, seen, key);
  var w: Wall; w.tone = a.tone; w.shade = a.shade; w.stain = a.stain; w.slope = clamp(vec2f(b.out - a.out, c.out - a.out) / step_, vec2f(-2.6), vec2f(2.6)); w.open = 1.0 - 0.86 * (1.0 - exp(-1.3 * a.hollow)); w.shelf = a.shelf; w.out = a.out; return w;
}
`;
