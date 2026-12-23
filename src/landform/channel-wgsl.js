// channel.js on the GPU: the same courses, pools, beds and banks. Needs
// `world`, `noise` and `admit` of landform-wgsl.js.
import { BANKS, BREAKS, CASCADE, DEEP, DROPS, LAKES, LOOP, MARGIN, MARSH, MERGE, POOLS, RIFFLE, RIM, SLOPES, STAIR, VARIED } from './channel.js';

const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };

export const CHANNEL_WGSL = /* wgsl */`
fn bankHeight(half_: f32) -> f32 { return ${f(BANKS[0])} + ${f(BANKS[1])} * sqrt(half_); }
fn depthOf(half_: f32) -> f32 { return ${f(DEEP[0])} * pow(half_, ${f(DEEP[1])}); }

fn pond(w: f32, steep: f32, bed: f32, h: u32) -> f32 {
  if (!(bed > ${f(LAKES.above)}) || f32(h & 1023u) > ${f(LAKES.share * 1023)}) { return 0.0; }
  let a = min(min(${f(LAKES.floor)} * w, ${f(LAKES.drop)} / (steep + 1e-5)), ${f(LAKES.most)}) * (0.55 + 0.45 * f32((h >> 10u) & 1023u) / 1023.0);
  return select(0.0, a, a > 36.0);
}

const RIM: f32 = ${f(RIM)};
// How much of a marsh there may be at a node of the map that lies so high and whose
// river falls so steeply
fn boggy(bed: f32, steep: f32) -> f32 {
  return smoothstep(${f(MARSH.above[0])}, ${f(MARSH.above[1])}, bed) * (1.0 - smoothstep(${f(MARSH.below[0])}, ${f(MARSH.below[1])}, bed)) * (1.0 - smoothstep(${f(MARSH.steep[0])}, ${f(MARSH.steep[1])}, steep));
}
fn whole(marsh: f32) -> f32 { return smoothstep(0.0, 2.0 * RIM, marsh); }
fn floorOf(w: f32, marsh: f32) -> f32 { return max(w, 1.25 * marsh + 1.33 * RIM * whole(marsh)); }
fn inside(marsh: f32, vary: f32, off: f32) -> f32 { return marsh * clamp(vary, 0.45, 1.25) - RIM * (1.0 - whole(marsh)) - off; }

// The bends of one piece of a valley
struct Wind { len: f32, end: f32, lam: f32, k: f32, amp: f32, back: f32, taper: f32, merge: f32, k0: f32, k1: f32, p1: f32, p2: f32, p3: f32 }
fn windings(len: f32, half_: f32, room: f32, wild: f32, lean_: vec2f, seed: f32) -> Wind {
  var c: Wind; let lam = 2.0 * (half_ * mix(${f(RIFFLE[0])}, ${f(RIFFLE[1])}, wild) + ${f(RIFFLE[2])}); let belt = max(1.0, ${f(LOOP[2])} * room);
  let amp = min(mix(${f(LOOP[0])}, ${f(LOOP[1])}, wild) * lam, belt) * smoothstep(0.5, 1.2, len / lam) * (0.7 + 0.3 * cos(TAU * seed));
  c.len = len; c.end = len; c.lam = lam; c.k = TAU / lam; c.amp = amp; c.back = ${f(LOOP[3])} * smoothstep(0.08, 0.22, amp / lam) * lam / (2.0 * TAU); c.taper = min(0.5 * len, 0.8 * lam);
  c.k0 = lean_.x; c.k1 = lean_.y;
  c.merge = min(${f(MERGE)}, 1.0 + 2.0 * half_); c.p1 = TAU * seed; c.p2 = TAU * 7.0 * seed; c.p3 = TAU * 13.0 * seed;
  return c;
}

// The middle of the river so far along the piece: place, direction, how that
// turns; the bend it is in, how fast that goes by, and how much of it is left
// towards the ends of the piece
struct Course { at: vec2f, d: vec2f, dd: vec2f, s: f32, w: f32, phase: f32, rate: f32, sn: f32 }
fn course(c: Wind, s: f32) -> Course {
  let a = c.k * s; let u = a / ${f(VARIED[1])} + c.p2; let v = a / ${f(VARIED[3])} + c.p3; let phase = a + c.p1 + ${f(VARIED[0])} * sin(u); let rate = c.k * (1.0 + ${f(VARIED[0] / VARIED[1])} * cos(u));
  let left = c.len - s; let a0 = saturate(s / c.taper); let a1 = saturate(left / c.taper); let w0 = a0 * a0 * (3.0 - 2.0 * a0); let w1 = a1 * a1 * (3.0 - 2.0 * a1); let w = w0 * w1; let dw = 6.0 * (a0 * (1.0 - a0) * w1 - a1 * (1.0 - a1) * w0) / c.taper;
  let env = ${f(1 - VARIED[2])} + ${f(VARIED[2])} * sin(v); let amp = c.amp * w * env; let damp = c.amp * (dw * env + w * ${f(VARIED[2])} * cos(v) * c.k / ${f(VARIED[3])});
  let sn = sin(phase); let cs = cos(phase); let sn2 = 2.0 * sn * cs; let cs2 = cs * cs - sn * sn; let back = c.back * w;
  let t = s / c.len; let e = max(0.0, 1.0 - t); let g = min(1.0, t); let on = select(0.0, 1.0, t < 1.0);
  return Course(vec2f(s - back * sn2, c.k0 * s * e * e - c.k1 * left * g * g + amp * sn),
    vec2f(1.0 - c.back * dw * sn2 - 2.0 * back * rate * cs2, c.k0 * e * (1.0 - 3.0 * g) - c.k1 * g * (3.0 * e - 1.0) + damp * sn + amp * rate * cs),
    vec2f(4.0 * back * rate * rate * sn2, on * (c.k0 * (6.0 * g - 4.0) + c.k1 * (6.0 * g - 2.0)) / c.len - amp * rate * rate * sn),
    s, w, phase, rate, sn);
}
// How far along its course it comes nearest to a place; then how far along it
// does so again on the other arm of a bend, below zero if that is much further
// off, and from 0 to 1 how little that counts
fn nearest(c: Wind, q: vec2f) -> vec3f {
  var ways: array<f32, 3>; var places: array<f32, 3>; var left: array<f32, 3>; var own = 0; let starts = select(1, 3, c.amp > 0.1 * c.lam && abs(q.y) < c.amp + 40.0);
  for (var k = 0; k < starts; k++) {
    var s = clamp(q.x + select(select(0.0, 0.22, k == 1), -0.22, k == 2) * c.lam, 0.0, c.end); var best = 1e18;
    for (var i = 0; i < 4; i++) {
      let o = course(c, s); let e = q - o.at; let d = dot(e, e); let v = dot(o.d, o.d) + 1e-3; if (d < best) { best = d; places[k] = s; }
      let bent = clamp(1.0 - (o.d.x * o.dd.y - o.d.y * o.dd.x) * (o.d.x * e.y - o.d.y * e.x) / (v * v), 0.7, 3.0); let most = 0.12 * c.lam; let was = s; s = clamp(s + clamp(dot(e, o.d) / (v * bent), -most, most), 0.0, c.end); left[k] = abs(s - was); if (left[k] < 0.004) { break; }
    }
    ways[k] = sqrt(best); if (ways[k] < ways[own]) { own = k; }
  }
  var next = vec2f(-1.0, 1.0); for (var k = 0; k < starts; k++) { let more = (ways[k] - ways[own]) / c.merge + 50.0 * left[k] / c.lam; if (more < next.y && abs(places[k] - places[own]) > 0.01 * c.lam) { next = vec2f(places[k], more); } }
  return vec3f(places[own], next);
}
// How far the water has come down, as a share of the piece's fall, and how
// many times steeper than on average it is there
fn descent(c: Wind, o: Course, wild: f32, steps: f32) -> vec2f {
  let x = o.phase / 3.141592653589793 + 0.5; let g = x - floor(x); let r = mix(0.21, 0.14, wild); let t = saturate((g - 0.5 + r) / (2.0 * r)); let own = 0.76 * steps * o.w;
  return vec2f(saturate((o.s + own * (t * t * (3.0 - 2.0 * t) - g) * 0.5 * c.lam) / c.len), max(0.05, 1.0 + own * (3.0 * t * (1.0 - t) / r - 1.0) * o.rate / c.k));
}
// How white it is there
fn whitewater(c: Wind, o: Course, wild: f32, steps: f32, slope: f32, half_: f32, v: f32, stir: f32) -> f32 {
  const PI_ = 3.141592653589793; let lead = stir - half_ * ((0.7 + 0.5 * sin(0.61 * o.phase + c.p2)) * (1.0 - v * v) - 0.8 * v * sin(0.43 * o.phase + 1.9 * c.p2)); let own = 0.76 * steps * o.w; let r = mix(0.21, 0.14, wild); let apart = PI_ / o.rate; let x = (o.phase + o.rate * lead) / PI_ + 0.8 * r; let i = floor(x); let since = x - i;
  let drop = own * slope * apart * (0.62 + 0.38 * sin(2.4 * i + c.p2)); let steepest = slope * (1.0 + own * (0.75 / r - 1.0) * o.rate / c.k);
  let past = max(0.0, since - r * (1.2 + 0.6 * sin(3.7 * i + 2.3 * c.p2))) * apart / (4.0 + 1.8 * half_ * min(drop, 1.6));
  let gap = ${f(STAIR)} * half_ + 3.0; let q = (o.s + lead) / gap + 0.35 * sin(o.s / (2.7 * gap) + c.p2); let j = floor(q); let g = q - j;
  let stair = smoothstep(0.0, 0.16, g) * exp(-(4.4 + 1.8 * sin(3.3 * j + 2.9 * c.p2)) * max(0.0, g - 0.16)) * (0.52 + 0.48 * sin(5.1 * j + 1.7 * c.p2));
  return max(smoothstep(${f(BREAKS[0])}, ${f(BREAKS[1])}, steepest) * smoothstep(${f(DROPS[0])}, ${f(DROPS[1])}, drop) * smoothstep(0.0, 0.8 * r, since) * exp(-1.5 * past), stair * smoothstep(${f(CASCADE[0])}, ${f(CASCADE[1])}, slope * (1.0 - own)));
}
// Height of the bed or the bank over the water, so far from the middle and on
// that side of it
fn profile(off: f32, side: f32, half_: f32, bend: f32, pool: f32, bar: f32, edge: f32, wild: f32) -> f32 {
  let e = abs(off) - half_ - edge; let inner = bend * side;
  if (e < 0.0) { let v = min(1.0, -e / (half_ + edge)); return -depthOf(half_) * mix(${f(POOLS[0])}, ${f(POOLS[1])}, pool) * v * (2.0 - v) * max(0.07, 1.0 - 0.93 * inner * (1.0 - v)); }
  let rise = mix(${f(1 / SLOPES[0])}, ${f(MARGIN)}, wild);
  let high = bankHeight(half_); let wide = select(mix(rise, ${f(1 / SLOPES[1])}, -inner), mix(rise, min(${f(SLOPES[3])}, ${f(SLOPES[2])} * half_ * bar / high) + rise, inner), inner > 0.0); let rel = e / wide;
  return rel + max(0.0, rel - 1.2 * high) * max(0.0, 0.8 * wide - 1.0);
}
`;
