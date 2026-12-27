// The ground of a frozen world, made here and not photographed: hard blue ice one looks
// some way into, the snow the wind has laid over it, the cracks that opened in it and
// those that healed, and the rock that stands out of it.
//
// Ice that has lain for long is clear, and takes the red out of the light that goes
// through it; what is young or lies on top is white with air. A crack that froze shut
// is a sheet of small bubbles standing in it at a slant: from above a white line, and
// from the side a veil that goes down from it. One that gapes shows its walls, the bluer
// the further down. None runs on for ever and few meet, or they would make it a field of
// dried mud.
//
// Whoever uses it brings BareGround, bareHash, Spot, grain and lumps (bare-ground-wgsl.js) and
// the lattices of the sand (sand-wgsl.js), which the snow is laid on.
import { SNOW_WGSL } from './snow-wgsl.js';

export const ICE_WGSL = SNOW_WGSL + /* wgsl */`
struct IceIn {
  ground: BareGround, offset: vec3f, px: vec3f, py: vec3f, up: vec3f, sun: vec3f,
  away: f32, texel: f32, steep: f32, drift: f32, high: f32,       // (how high it lies, in metres)
  base: vec3f, rock: vec3f, first: vec3f, second: vec3f,          // the four colours of the world
  at: vec2f, tile: vec2f, chartX: vec3f, chartY: vec3f,           // the chart of the sand and the snow
}
struct IceOut { colour: vec3f, rough: f32, slope: vec3f, sky: f32, sun: f32, spark: f32, wrap: f32, glow: vec3f, hard: f32, rock: f32 }

// A lattice turned by whole numbers and 2^k of the finest texels to a cell, each way its own
fn iceSpot(g: BareGround, m: vec2i, k: vec2i, shift: vec2f) -> Spot {
  var t = g; t.whole = vec2i(g.whole.x * m.x + g.whole.y * m.y, g.whole.y * m.x - g.whole.x * m.y); t.rest = vec2f(g.rest.x * f32(m.x) + g.rest.y * f32(m.y), g.rest.y * f32(m.x) - g.rest.x * f32(m.y)); return spot(t, k, shift);
}
// how something rises along such a lattice, back on the ground and by the metre
fn iceTurned(d: vec2f, m: vec2i, k: vec2i, texel: f32) -> vec2f { let e = d / (vec2f(exp2(f32(k.x)), exp2(f32(k.y))) * texel); return vec2f(e.x * f32(m.x) - e.y * f32(m.y), e.x * f32(m.y) + e.y * f32(m.x)); }
fn iceShows(size: f32, foot: f32) -> f32 { return 1.0 - smoothstep(0.28, 0.9, foot / size); }

// Cracks side by side, one to a cell and each with a length of its own. How far off the one
// here is, in metres and to which side; how wide it stands open where it is widest, as a share;
// its number; and how it runs on.
struct IceCrack { off: f32, wide: f32, id: f32, run: f32, lean: f32 }
fn iceCrack(s: Spot, key: i32, across: f32, share: f32, skew: f32) -> IceCrack {
  let h = bareHash(s.cell, key); if (h.x > share) { return IceCrack(1e3, 0.0, 0.0, 0.0, 0.0); }
  let half = 0.26 + 0.24 * h.y; let mid = 0.5 + (0.5 - half) * (2.0 * h.z - 1.0); let u = (s.at.y - mid) / half; if (abs(u) >= 1.0) { return IceCrack(1e3, 0.0, 0.0, 0.0, 0.0); }
  let turn = fract(h.w * 37.3) - 0.5;    // each lies a little its own way, and none quite straight
  return IceCrack((s.at.x - 0.36 - 0.28 * h.w - skew * turn * u - skew * 0.5 * (fract(h.z * 71.9) - 0.5) * (u * u - 0.33)) * across, sqrt(1.0 - u * u), fract(h.x * 91.7), u, fract(h.y * 53.1) * 1.6 - 0.8);
}

fn iceBand(h: f32, metres: f32, key: i32) -> f32 { let at = h / metres; let i = i32(floor(at)); let f = at - floor(at); return mix(bareHash(vec2i(i, 7), key).x, bareHash(vec2i(i + 1, 7), key).x, smoothstep(0.15, 0.85, f)); }

// Rock breaks into blocks, each with a face of its own: how that leans, how dark it is, and how far off its nearest edge lies
fn iceBlock(s: Spot, key: i32) -> vec4f {
  var best = 9.0; var next_ = 9.0; var id = vec4f(0.5);
  for (var i = 0; i < 9; i++) { let o = vec2i(i % 3 - 1, i / 3 - 1); let h = bareHash(s.cell + o, key); let d = abs(s.at - vec2f(o) - 0.15 - 0.7 * h.xy); let l = max(d.x, d.y) + 0.35 * min(d.x, d.y); if (l < best) { next_ = best; best = l; id = h; } else if (l < next_) { next_ = l; } }
  return vec4f(fract(id.z * 7.31) - 0.5, fract(id.w * 5.17) - 0.5, id.z, next_ - best);
}

const ICE_WIND = vec2i(5, 3);   // the way the wind blows, and the ways the ice has parted
fn iceGround(q: IceIn) -> IceOut {
  var out: IceOut; let g = q.ground; let tone = g.tone; let texel = q.texel; let key = g.face * 64; let a = length(q.px); let b = length(q.py); let long = max(max(a, b), 1e-4); let foot = pow(max(min(a, b), 1e-4), 0.35) * pow(long, 0.65);
  let ray = normalize(q.offset); let eye = vec3f(dot(ray, g.du), dot(ray, g.dv), -max(-dot(ray, q.up), 0.06)); let sun = vec3f(dot(q.sun, g.du), dot(q.sun, g.dv), dot(q.sun, q.up)); let level = 1.0 - smoothstep(0.30, 0.85, q.steep);
  let light = tone.x; let stain = tone.z; var slope = vec2f(0.0);
  // (where the fourth colour is no blue it is clean frost, and lies on top)
  let clean = 1.0 - smoothstep(0.22, 0.42, 1.0 - min(q.second.r, q.second.b) / max(q.second.b, 0.01)); let blue = tone.w * (1.0 - clean); let frost = tone.w * clean;
  // ---- how deep the snow lies: long drifts with the wind, the small upon the great
  var deep = 0.58 - 1.15 * blue - 0.55 * smoothstep(0.35, 0.9, q.steep); var run = vec2f(0.0); var sway = 0.0; var last = 0.0; var swell = 0.5;
  for (var i = 0; i < 7; i++) {
    let k = 10 - 2 * i; let size = texel * exp2(f32(k)) / 5.83; let show = iceShows(size * 1.4, foot); if (show <= 0.0) { continue; }
    let much = array<f32, 7>(0.36, 0.32, 0.26, 0.20, 0.15, 0.10, 0.06)[i]; let v = grain(iceSpot(g, ICE_WIND, vec2i(k + 2, k), vec2f(0.0, sway * exp2(f32(k)) * 0.6)), key + 1 + i);
    deep += (v.x - 0.5) * 2.0 * much * show * (1.0 - 0.5 * smoothstep(0.18, 0.55, stain)); let lean = iceTurned(v.yz, ICE_WIND, vec2i(k + 2, k), texel); if (i > 1) { let crest = v.x - 0.5; run += lean * (much * show * min(0.5, 0.35 * size) * (0.35 - 1.5 * clamp(crest * 14.0, -1.0, 1.0))); }   // (a drift has an edge along its back)
    sway = v.x - 0.5; last = v.x; if (i == 2) { swell = v.x; }
  }
  let edge = clamp(0.05 + 0.25 * foot, 0.05, 0.6); var snowy = max(smoothstep(-edge, edge, deep), q.drift);
  // (where its own rim is too fine to see it is thin all over)
  slope += run * 0.30 * smoothstep(-0.1, 0.25, deep) * (1.0 - smoothstep(0.5, 1.4, deep));
  // ---- rock, and what lies on its ledges
  var rock = tone.y * mix(0.35, 1.0, smoothstep(0.25, 0.62, q.steep));     // (snow stays where it is not steep)
  if (rock > 0.01) {
    let p = lumps(spot(g, vec2i(5), vec2f(3.1, 1.7)), key + 20).x * iceShows(32.0 * texel, foot); let r = lumps(spot(g, vec2i(3), vec2f(0.4, 5.2)), key + 21).x * iceShows(8.0 * texel, foot); let s = lumps(spot(g, vec2i(1), vec2f(2.4, 0.9)), key + 22).x * iceShows(2.0 * texel, foot); let u = lumps(spot(g, vec2i(-1), vec2f(1.4, 6.9)), key + 23).x * iceShows(0.5 * texel, foot);
    let sure = 0.55 / (1.0 + 6.0 * smoothstep(2.0, 60.0, foot)) ; let w = rock + 0.55 * p + 0.42 * r + 0.30 * s + 0.2 * u - 0.5; rock = mix(rock, smoothstep(-0.10, 0.10, w), iceShows(32.0 * texel, foot));
    snowy *= 1.0 - rock;
  }
  // ---- the ice itself
  var clear = vec3f(0.0); var colour = vec3f(0.0); var rough = 0.30; var sky = 1.0; var lit = 1.0; var glow = vec3f(0.0); let bare = (1.0 - snowy) * (1.0 - rock);
  let milk = mix(q.base, vec3f(0.62, 0.68, 0.72), 0.55); let body = q.second * vec3f(0.80, 0.90, 1.00);
  if (bare > 0.01) {
    var hard = vec2f(0.0);
    // layers it was laid down in, white with air and clear by turns, tilted and squeezed since
    let bend = grain(spot(g, vec2i(5), vec2f(0.0)), key + 30); let bend2 = grain(spot(g, vec2i(2), vec2f(0.0)), key + 31); let warp = vec2f(bend.x - 0.5, bend2.x - 0.5);
    let bandA = grain(iceSpot(g, vec2i(2, -7), vec2i(4, 9), vec2f(60.0 * warp.x + 12.0 * warp.y, 0.0)), key + 32).x; let bandB = grain(iceSpot(g, vec2i(2, -7), vec2i(2, 8), vec2f(60.0 * warp.x + 12.0 * warp.y, 0.0)), key + 33).x;
    var white = 0.34 + 0.55 * (bandA - 0.5) * iceShows(2.2 * texel, foot) + 0.40 * (bandB - 0.5) * iceShows(0.55 * texel, foot) - 0.35 * (blue - 0.4);
    // where it breaks off, the years lie one on another: pale, blue, and now and then a grey one with ash in it
    let wall = smoothstep(0.55, 1.0, q.steep); var ash = 0.0;
    if (wall > 0.01) {
      let h = q.high + 9.0 * warp.x + 1.6 * warp.y; let spans = foot * q.steep; var years = 0.0;
      for (var i = 0; i < 4; i++) { let metres = array<f32, 4>(47.0, 13.0, 3.7, 0.9)[i]; let show = 1.0 - smoothstep(0.15, 0.6, spans / metres); if (show <= 0.0) { break; } let v = iceBand(h, metres, 90 + i) - 0.5; years += v * array<f32, 4>(0.75, 0.75, 0.6, 0.4)[i] * show; if (i > 0) { ash = max(ash, smoothstep(0.36, 0.48, v) * show * array<f32, 4>(0.0, 0.55, 0.65, 0.5)[i]); } }
      white = mix(white, 0.42 + years, wall); ash *= wall;
    }
    // refracted, one looks more steeply down than one stands
    let bent = eye.xy / 1.31; let down = bent / sqrt(max(1.0 - dot(bent, bent), 0.05)); var veil = 0.0; var gape = 0.0; var walls = vec3f(0.0); var lip = 0.0;
    // ---- healed cracks, a dozen metres long, two, and a hand
    let m = array<vec2i, 7>(vec2i(3, 1), vec2i(-1, 4), vec2i(5, -3), vec2i(4, 3), vec2i(-3, 5), vec2i(2, 7), vec2i(-5, 1)); let kk = array<i32, 7>(4, 3, 4, 1, 1, -1, -2);
    for (var i = 0; i < 7; i++) {
      let mm = m[i]; let cells = exp2(f32(kk[i])) / length(vec2f(mm)) * texel; let show = iceShows(cells * 0.5, foot); if (show <= 0.0) { continue; }
      let c = iceCrack(iceSpot(g, mm, vec2i(kk[i], kk[i] + select(2, 1, i > 2)), vec2f(warp.x * 9.0 + warp.y * 1.6, warp.y * 2.0) * exp2(f32(kk[i]) * 0.5)), key + 40 + i, cells, select(0.62, select(0.55, 0.30, i > 4) * smoothstep(0.52, 0.80, select(bend.x, bend2.x, i > 4)), i > 2), 0.56); if (c.wide <= 0.0) { continue; }
      let n = vec2f(f32(mm.x), f32(mm.y)) / length(vec2f(mm)); let toward = c.lean - dot(down, n); let z = c.off / select(toward, 1e-3, abs(toward) < 1e-3); let reach = cells * 0.45 * (0.3 + 0.7 * c.id) * c.wide;
      if (z > 0.0 && z < reach) { let fade = 1.0 - z / reach; veil = max(veil, fade * fade * (0.18 + 0.5 * c.id * c.id) * show * (0.7 + 0.6 * bend2.x)); }
      let line = max(0.0035 * (0.5 + c.id) * min(cells, 2.0), 0.5 * foot); veil = max(veil, (1.0 - smoothstep(0.3, 1.2, abs(c.off) / line)) * min(1.0, 0.0035 * min(cells, 2.0) / line * 1.6 + 0.12) * c.wide * show * select(1.0, 0.5, i > 4));
    }
    // ---- and those that gape: lens after lens, side by side, blue in the depth
    for (var i = 0; i < 2; i++) {
      let mm = select(vec2i(2, 5), vec2i(3, 4), i == 1); let k = select(6, 3, i == 1); let cells = exp2(f32(k)) / length(vec2f(mm)) * texel; let most = cells * select(0.045, 0.028, i == 1); if (iceShows(cells, foot) <= 0.0) { continue; }
      let c = iceCrack(iceSpot(g, mm, vec2i(k, k + 2), vec2f(warp.x * 26.0 + warp.y * 5.0, 0.0)), key + 50 + i, cells, 0.34, 0.3); if (c.wide <= 0.0) { continue; }
      let n = vec2f(f32(mm.x), f32(mm.y)) / length(vec2f(mm)); let half = most * (0.35 + 0.65 * c.id) * c.wide * (0.75 + 0.5 * bend2.x); let soft = max(0.5 * foot, 0.004); let on = (1.0 - smoothstep(half - soft, half + soft, abs(c.off))) * min(1.0, half / soft);
      let across = dot(eye.xy, n) / -eye.z; let z = max(half - c.off * sign(across), 0.0) / max(abs(across), 0.08); let toSun = dot(sun.xy, n); let shine = 2.0 * half * max(sun.z, 0.0) / max(abs(toSun), 0.05) * step(0.0, -toSun * across);
      let deepest = exp(-z / vec3f(0.35, 1.1, 1.9)); let wall = mix(body * 0.10, vec3f(0.55, 0.80, 0.92), deepest) * (0.45 + 0.9 * (1.0 - smoothstep(0.7 * shine, shine + 0.02, z)) * step(0.001, shine));
      if (on > gape) { gape = on; walls = wall * mix(1.0, 0.25, 1.0 - exp(-z * 0.5)); } let brow = smoothstep(half + 0.10 * cells, half, abs(c.off)) * (1.0 - on) * c.wide; lip = max(lip, brow); hard += n * (sign(c.off) * brow * -0.18);
    }
    // ---- the sun has eaten it out in cups, each with a sharp rim
    let cup = iceShows(0.26, foot) * step(0.40, bend.x);
    if (cup > 0.0) {
      let s = spot(g, vec2i(-2), vec2f(0.7 * bend2.y, 0.7 * bend2.z)); var best = 9.0; var next_ = 9.0; var to = vec2f(0.0);
      for (var i = 0; i < 9; i++) { let o = vec2i(i % 3 - 1, i / 3 - 1); let h = bareHash(s.cell + o, key + 60); let d = s.at - vec2f(o) - 0.15 - 0.7 * h.xy; let l = dot(d, d) * (0.8 + 0.5 * h.z); if (l < best) { next_ = best; best = l; to = d; } else if (l < next_) { next_ = l; } }
      hard += to * (0.17 * cup * smoothstep(0.40, 0.85, bend.x) * smoothstep(0.0, 0.16, next_ - best));
    }
    let pock = lumps(spot(g, vec2i(-5), vec2f(0.0)), key + 61); hard += pock.yz * (0.035 * iceShows(0.035, foot));
    white += 0.3 * lip;
    // bubbles, for as long as one can be told from the next
    let near = iceShows(0.012, foot); if (near > 0.0) { let s = spot(g, vec2i(-6), down * (0.03 / texel)); let h = bareHash(s.cell, key + 62); white += near * 0.55 * step(h.x, 0.30 * saturate(white + 0.2)) * (1.0 - smoothstep(0.10, 0.32, length(s.at - 0.3 - 0.4 * h.yz) * (0.6 + h.w))); }
    clear = mix(body, milk, saturate(white)); clear = mix(clear, vec3f(0.80, 0.88, 0.92), saturate(veil)); clear = mix(clear, q.first, max(stain * 0.75, 0.6 * ash));
    clear = mix(clear, walls, gape); sky = mix(1.0, 0.75, gape * bare); rough = mix(mix(0.16, 0.34, saturate(white)), 0.9, gape); glow = mix(body * 0.55, vec3f(0.0), max(gape, saturate(white))) * bare;
    slope = mix(slope, slope - hard, bare); lit = mix(1.0, 0.35, gape * bare);
  }
  // ---- the snow on it
  var white = vec3f(0.0); var snowRough = 0.7; var made = vec2f(0.0); let fell = mix(mix(mix(q.base, vec3f(0.76, 0.79, 0.82), 0.40), mix(q.second, vec3f(0.80, 0.83, 0.86), 0.4), frost), q.first * 1.1, 0.85 * max(stain - 0.16 * (1.0 - smoothstep(0.2, 0.6, stain)), 0.0));
  if (snowy > 0.01) {
    let thick = smoothstep(0.05, 0.6, deep);
    var spotted: SandSpot; spotted.at = q.at; spotted.tile = q.tile; spotted.dx = vec2f(dot(q.px, q.chartX), dot(q.px, q.chartY)) / SAND_TILE; spotted.dy = vec2f(dot(q.py, q.chartX), dot(q.py, q.chartY)) / SAND_TILE; spotted.sun = vec3f(dot(q.sun, q.chartX), dot(q.sun, q.chartY), sun.z); spotted.eye = vec3f(-dot(ray, q.chartX), -dot(ray, q.chartY), -eye.z); spotted.away = q.away;
    white = fell; let close_ = 1.0 - smoothstep(40.0, 110.0, q.away);
    // (under a low sun light that went in comes out on the dark side too: every dimple would else be a black hole)
    // ridges the wind has cut in it, a stride long and a dozen, by the field and not everywhere
    var high = 0.0; var made2 = vec2f(0.0);
    for (var i = 0; i < 2; i++) {
      let k = select(vec2i(4, 2), vec2i(6, 4), i == 0); let cells = exp2(f32(k.y)) / 5.83 * texel; let show = iceShows(cells * 0.7, foot); if (show <= 0.0) { continue; }
      let s = iceSpot(g, ICE_WIND, k, vec2f(0.0, 3.0 * sway)); let much = 0.8 * thick * smoothstep(0.38, 0.72, swell); let t = snowTongues(SandCell(s.cell, s.at, 0x7fffffff), 201u + u32(i), much); let tall = cells * 0.16; made2 += iceTurned(vec2f(min(t.x, 0.9), t.y), ICE_WIND, k, texel) * (tall * show * smoothstep(0.0, 0.05, t.z) * smoothstep(0.08, 0.30, much));
      // (its nose is blunt, or from the air each would be a black dot, and a row of them a track)
      high = max(high, t.z * show);
    }
    slope += made2 * snowy;
    if (close_ > 0.0) { let s = snowLaid(spotted, SnowSpot(0.0, thick, fell)); made = s.slope * (close_ * mix(0.62, 1.0, smoothstep(0.12, 0.50, sun.z))); white = mix(white, s.colour, close_); snowRough = mix(0.7, s.rough, close_); out.spark = s.spark * snowy * (1.0 - smoothstep(25.0, 60.0, q.away)) * iceShows(0.05, foot); sky *= mix(1.0, s.sky, snowy * close_); lit *= mix(1.0, s.sun, snowy * close_); }
    white *= mix(vec3f(0.93, 0.97, 1.0), vec3f(1.02, 1.01, 1.0), smoothstep(0.0, 0.5, high)); let under = mix(mix(body, milk, 0.34), clear, smoothstep(0.01, 0.2, bare)); white = mix(under * 0.4 + white * 0.6, white, smoothstep(0.0, 0.25, deep));
  }
  // ---- stone
  var stone = q.rock * 0.8;
  if (rock > 0.01) {
    var v = 0.0; var bump = vec2f(0.0); let rag = vec2f(grain(spot(g, vec2i(2), vec2f(0.6, 0.1)), key + 78).x, grain(spot(g, vec2i(1), vec2f(0.2, 0.9)), key + 79).x) - 0.5;
    for (var i = 0; i < 6; i++) { let k = 6 - 2 * i; let size = texel * exp2(f32(k)); let show = iceShows(size * 0.8, foot); if (show <= 0.0) { continue; } let p = lumps(spot(g, vec2i(k), vec2f(0.37, 0.71) * f32(k * k + 3) + 1.5 * rag), key + 70 + i); let r = 1.0 - 2.2 * abs(p.x); v += r * show * 0.20; bump += p.yz * sign(-p.x) * (0.24 * show * (0.4 + 0.6 * f32(i) / 5.0)); }
    // blocks upon blocks, split along the beds and across them
    var joint = 0.0; let mm = array<vec2i, 4>(vec2i(3, 2), vec2i(2, -5), vec2i(1, 3), vec2i(4, -1)); let kb = array<vec2i, 4>(vec2i(7, 7), vec2i(6, 7), vec2i(3, 2), vec2i(2, 2));
    for (var i = 0; i < 4; i++) {
      let size = exp2(f32(kb[i].x)) / length(vec2f(mm[i])) * texel; let show = iceShows(size * 0.7, foot); if (show <= 0.0) { continue; }
      let c = iceBlock(iceSpot(g, mm[i], kb[i], vec2f(3.0 * sway + 0.34 * rag.x, 2.0 * last + 0.34 * rag.y)), key + 80 + i); bump += c.xy * (0.95 * show); v += (c.z - 0.5) * 0.24 * show; joint = max(joint, (1.0 - smoothstep(0.02, 0.05 + 0.8 * foot / size, c.w)) * show * smoothstep(0.55, 0.95, c.z) * smoothstep(-0.1, 0.3, rag.x + rag.y));
    }
    v -= 0.5 * joint;
    // in beds, some dark and some pale
    let bedding = (iceBand(q.high + 6.0 * sway, 31.0, 95) - 0.5) * (1.0 - smoothstep(5.0, 20.0, foot * q.steep)) + 0.8 * (iceBand(q.high + 3.0 * last, 7.0, 96) - 0.5) * (1.0 - smoothstep(1.2, 4.5, foot * q.steep));
    stone *= clamp(1.0 + v + 0.7 * bedding, 0.40, 1.7) * mix(vec3f(0.95, 1.0, 1.06), vec3f(1.07, 1.0, 0.91), saturate(0.5 + bedding)); slope += bump * rock * vec2f(1.0); rough = mix(rough, 0.85, rock);
  }
  colour = mix(mix(clear, white, snowy), stone, rock);
  out.colour = colour * light; out.rough = mix(mix(rough, snowRough, snowy), 0.88, rock); out.sky = sky; out.sun = lit; out.wrap = 0.35 * bare + 0.12 * snowy; out.glow = glow * light; out.hard = bare; out.rock = rock;
  let laid = made * snowy; let onto = q.chartX * laid.x + q.chartY * laid.y; out.slope = g.du * (slope.x) + g.dv * (slope.y) + onto; return out;
}
`;
export const ICE_LAB = ICE_WGSL;
