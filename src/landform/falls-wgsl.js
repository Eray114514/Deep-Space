// falls.js on the GPU: the same falls, gorges and pools. Needs `hash3` of
// landform-wgsl.js.
import { FALL_SALT, FOAM, GORGE, LEDGES, POOL, RIM, RUBBLE, RUSH, SHELF, STEP, WALLS, WORN } from './falls.js';

const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };

export const FALLS_WGSL = /* wgsl */`
struct Fall { at: f32, end: f32, high: f32, a: f32, b: f32, c: f32 }
fn fallFrom(id: u32, len: f32, end: f32, drop: f32, half_: f32, bed: f32, quiet: bool) -> Fall {
  var F: Fall; if (quiet || half_ > ${f(STEP.wide)} || half_ < 2.0 || drop * end / len < ${f(STEP.falls)} || drop < ${f(STEP.steep)} * len || bed - drop < ${f(STEP.over)}) { return F; }
  let h = hash3(id, ${FALL_SALT}u, world.salt); let g = hash3(id, ${FALL_SALT + 1}u, world.salt); if (f32(h & 1023u) > ${f(STEP.share * 1023)}) { return F; }
  let at = end * mix(${f(STEP.at[0])}, ${f(STEP.at[1])}, f32((h >> 10u) & 1023u) / 1023.0); let u = f32((h >> 20u) & 1023u) / 1023.0; let high = min(mix(${f(STEP.high[0])}, ${f(STEP.high[1])}, u * (0.4 + 0.6 * u)), ${f(STEP.takes)} * drop * (end - at) / len);
  if (high < ${f(STEP.least)}) { return F; }
  return Fall(at, end, high, f32(g & 1023u) / 1023.0, f32((g >> 10u) & 1023u) / 1023.0, f32((g >> 20u) & 1023u) / 1023.0);
}
fn gorgeOf(F: Fall, half_: f32) -> f32 { return min(${f(GORGE.wide[0])} + ${f(GORGE.wide[1])} * half_ + ${f(GORGE.wide[2])} * F.high, ${f(GORGE.most / GORGE.opens)}); }
fn poolOf(F: Fall, half_: f32) -> f32 { return min(${f(POOL[0])} * F.high + ${f(POOL[1])} * half_, gorgeOf(F, half_) - 5.0); }
struct Gorge { cut: f32, bare: f32, out_: f32, half_: f32, white: f32, lift: f32, rush: f32 }
fn gorge(F: Fall, down: f32, off: f32, left: f32, half_: f32, e: vec3f) -> Gorge {
  let far = abs(off); let W = gorgeOf(F, half_); let ahead = max(down, 0.0); let wide = W * mix(${f(GORGE.opens)}, 1.0, exp(-ahead / ${f(GORGE.after)})); let worn = smoothstep(${f(WORN[0])}, ${f(WORN[1])}, ahead);
  let from_ = down - F.high / ${f(WALLS[0])}; let basin = poolOf(F, half_); let long = ${f(POOL[2])} * basin; let t0 = saturate(from_ / long); var water = half_; if (from_ > -4.0 && from_ < long) { water = max(half_, basin * sqrt(1.0 - t0 * t0)); } let aside = smoothstep(0.8 * half_, half_ + 9.0, far);
  var o = Gorge(0.0, 0.0, 99.0, half_, 0.0, 0.0, 0.0); if (left <= 0.0) { return o; }
  let v = clamp(off / half_, -1.0, 1.0); let before = ${f(RUSH.from[0])} + ${f(RUSH.from[1])} * half_;
  if (down > -before - 20.0 && down < 8.0) { let near = down + 0.42 * half_ * (v * v - 0.6) + 6.0 * e.y + 3.0 * e.z; o.rush = smoothstep(-before, 0.0, near) * (1.0 - smoothstep(3.0, 8.0, down)); o.white = ${f(RUSH.white)} * smoothstep(-0.72 * before, 1.0, near) * (1.0 - smoothstep(3.0, 8.0, down)); }
  let head = down - (0.16 + 0.2 * F.a) * W * (off / W) * (off / W); let side = wide - far; let q = 0.4 * W; let k = saturate(0.5 + 0.5 * (side - head) / q);
  let d = mix(side, head, k) - q * k * (1.0 - k) + (7.0 * e.x + 5.0 * e.y + 2.2 * e.z) * (0.16 + 0.84 * aside); if (d <= -${f(RIM)}) { return o; }
  o.bare = smoothstep(-${f(RIM)}, -0.6, d) * (1.0 - 0.6 * worn); if (d <= 0.0) { return o; }
  let high = F.high * left; let run = max(high / mix(mix(${f(WALLS[0])}, ${f(WALLS[1])}, aside), ${f(WALLS[2])}, worn), 2.5); let t = saturate(d / run); let a = TAU * max(1.0, floor(high / ${f(LEDGES)} + 0.5)); let p = 6.2832 * F.b;
  let stepped = t - 0.82 * aside / a * (sin(a * t + p) - sin(p)); let heap = ${f(RUBBLE)} * (0.6 + 0.8 * F.c) * smoothstep(1.0, 16.0, far - water);
  o.cut = high * (stepped * (1.0 - heap) + heap * smoothstep(0.0, 1.0, (d - 0.7 * run) / (1.7 * heap * high + 1.0)));
  o.bare *= 1.0 - smoothstep(1.0, 1.25, d / run);
  let out = d - run + 1.2 - ${f(1.2 + SHELF)} * aside; o.lift = max(0.0, 0.3 * min(d - 0.4, -out)); o.out_ = select(out, 99.0, d < 0.4); o.half_ = max(half_, min(water, far + 2.4 * out));
  let r = length(vec2f((from_ - 0.12 * basin) / (0.55 * basin), off / (half_ + 0.35 * basin)));
  o.white = max(max(o.white, 1.0 - smoothstep(0.7, 1.5, r)), 0.80 * (1.0 - smoothstep(0.0, ${f(FOAM)} * basin, from_)) * smoothstep(-2.0, 4.0, from_));
  return o;
}
`;
