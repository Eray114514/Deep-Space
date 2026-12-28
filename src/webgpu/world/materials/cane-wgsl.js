// The skin of a cane of bamboo, worked out where it is looked at: no scan of a bark is like it.
//
// Joints stand a forearm apart. At each is the thin scar that the sheath of the shoot left,
// a finger's breadth over that a low swelling, and under it a cuff of white wax. Between
// them the cane is smooth, waxed and finely lined, and it goes blotched as it ages.
import { CANE_SIDES, CANE_TURNS } from '../../../vegetation/procgen/cane-grower.js';

// metres from joint to joint, and joints to a turn of the strip
const REACH = 0.36, JOINTS = 1.75;

export const CANE_WGSL = /* wgsl */`
struct Cane { albedo: vec3f, rough: f32, slope: f32, shade: f32 }
fn caneLot(p: vec2f) -> vec4f { var q = fract(p.xyxy * vec4f(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
// a bell of height one, w metres wide, and wider and lower where a pixel is
fn caneBell(s: f32, w: f32, px: f32) -> f32 { let wide = sqrt(w * w + px * px); let k = s / wide; return exp(-k * k) * w / wide; }
// (round: how many cells to a turn, so that it closes)
fn caneGrain(p: vec2f, round: f32) -> f32 {
  let i = floor(p); let f = p - i; let u = f * f * (3.0 - 2.0 * f); let a = i.x - round * floor(i.x / round); let b = select(a + 1.0, 0.0, a + 1.0 >= round);
  return mix(mix(caneLot(vec2f(a, i.y)).x, caneLot(vec2f(b, i.y)).x, u.x), mix(caneLot(vec2f(a, i.y + 1.0)).x, caneLot(vec2f(b, i.y + 1.0)).x, u.x), u.y);
}
// Its mesh has ${CANE_SIDES} flat sides, and a ring drawn on those is a polygon. What the eye would meet
// is the round cane over them, a little sooner: (how far round it, how far up) there.
// d: how those two run over the screen, along the ways that posX, crossX and crossY belong to
fn caneRound(at: vec2f, posX: vec3f, crossX: vec3f, crossY: vec3f, d: vec4f, normal: vec3f, eye: vec3f) -> vec2f {
  let area = dot(posX, crossY); if (abs(area) < 1e-12) { return at; }
  let along = (crossY * d.x + crossX * d.z) / area; let side = fract(at.x * ${CANE_SIDES}.0);
  // (up it is square to that. Its strip runs into the thousands, too coarse a number to have a slope from pixel to pixel)
  let square = cross(normal, along); let up = square * (select(-1.0, 1.0, dot(square, (crossY * d.y + crossX * d.w) / area) >= 0.0) / (${(JOINTS * REACH).toFixed(3)} * max(length(square), 1e-6)));
  let over = ${(4 * (1 - Math.cos(Math.PI / CANE_SIDES)) / (2 * Math.PI)).toFixed(5)} * side * (1.0 - side) / max(length(along), 1e-3) / max(dot(normal, eye), 0.3);
  return at + over * vec2f(dot(along, eye), dot(up, eye));
}
// v: along its strip, dv what a pixel takes of it; around: 0 to 1; base its own colour, fibre and blotch noise (0 to 1),
// above: metres over the ground
fn caneSkin(v: f32, dv: f32, around: f32, tint: vec3f, fibre: f32, blotch: f32, seed: f32, above: f32) -> Cane {
  let own = floor((v + 8.0) / ${CANE_TURNS}.0); let lot = caneLot(vec2f(own * 7.13 + 2.0, seed * 173.0));
  // (the first joints over the ground are close together)
  let rate = ${JOINTS.toFixed(2)} * (0.86 + 0.28 * lot.x); let y = (v - ${CANE_TURNS}.0 * own) * rate + 9.0 + lot.y; let px = 0.6 * dv * rate * ${REACH};
  let joint = floor(y); let over = (y - joint) * ${REACH}; let under = ${REACH} - over; let s = select(over, -under, under < over);
  let which = caneLot(vec2f(own * 7.13 + 2.0 + joint * 0.37, joint * 3.1 + seed * 91.0));
  let pale = saturate(tint.r / max(tint.g, 1e-4) - 0.55);     // how old it is, by its colour
  // (under the roof of a wood, where the eye is wide open, a cane no greener than a bark is a white post)
  let base = tint * mix(vec3f(0.62, 0.74, 0.52), vec3f(0.86, 0.80, 0.68), saturate(1.8 * pale));
  var out: Cane;
  let far = saturate(px / 0.02);
  // lines of its fibres, and one length of it is never quite as the next
  out.albedo = mix(base, vec3f(dot(base, vec3f(0.2126, 0.7152, 0.0722))) * vec3f(1.02, 1.0, 0.80), 0.24) * (0.80 + 0.40 * mix(fibre, 0.5, far)) * (0.90 + 0.20 * which.x) * mix(vec3f(1.0), vec3f(1.10, 1.0, 0.86), which.y * 0.6);
  // close to, a thread to every millimetre of it, each of them broken off here and there, and a peppering of mould
  let close = 1.0 - smoothstep(0.0004, 0.0014, px); var ribs = 0.0;
  if (close > 0.0) {
    let thread_ = caneGrain(vec2f(around * 190.0, y * 5.0 + 13.0 * lot.z), 190.0) - 0.5; let hair = caneGrain(vec2f(around * 420.0, y * 17.0 + 31.0), 420.0) - 0.5;
    ribs = close * (0.34 * thread_ + 0.20 * hair); out.albedo *= 1.0 + ribs;
    let cell = vec2f(around * 90.0, y * 130.0); let dot_ = caneLot(floor(cell) + vec2f(3.0, 57.0)); let off = (fract(cell) - 0.3 - 0.4 * dot_.xy) * vec2f(1.0, 0.8);
    let crowd = smoothstep(0.42, 0.70, blotch); out.albedo *= 1.0 - close * 0.62 * step(1.0 - 0.10 - 0.42 * crowd * (0.4 + saturate(pale)), dot_.z) * (1.0 - smoothstep(0.05, 0.10 + 0.20 * dot_.w, length(off)));
  }
  // sunk and sooty blotches, more of them on an old one, and grey crusts
  let stain = smoothstep(0.54 - 0.12 * saturate(pale), 0.72, blotch) * mix(1.0, 0.4, far);
  out.albedo = mix(out.albedo, out.albedo * vec3f(0.42, 0.44, 0.50), 0.55 * stain);
  let crust = smoothstep(0.60, 0.68, 1.0 - blotch + 0.22 * (fibre - 0.5)) * saturate(0.45 + pale);
  out.albedo = mix(out.albedo, vec3f(0.19, 0.21, 0.165) * (0.7 + 0.6 * fibre), 0.42 * crust);
  // wax: a cuff under each joint, rubbed off in places
  let below = -s; let wax = select(0.0, exp(-max(below - 0.004, 0.0) / (0.018 + 0.022 * which.z)), s < 0.0) * (0.35 + 0.65 * smoothstep(0.35, 0.6, fibre + 0.3 * which.w)) * (1.0 - 0.6 * saturate(pale));
  out.albedo = mix(out.albedo, vec3f(0.26, 0.31, 0.235), 0.62 * wax);
  // the swelling, a little yellower, and the scar: a dark thread on a brown lip
  let swell = caneBell(s - 0.0115, 0.0068, px); let lip = caneBell(s, 0.0026, px); let thread = caneBell(s - 0.0036, 0.0016, px);
  out.albedo = mix(out.albedo, out.albedo * vec3f(1.35, 1.22, 0.95), swell);
  out.albedo = mix(out.albedo, vec3f(0.17, 0.115, 0.055) * (0.6 + 0.8 * fibre), 0.85 * lip); out.albedo *= 1.0 - 0.75 * thread;
  let calm = 1.0 / (1.0 + (px / 0.004) * (px / 0.004));
  out.slope = calm * (-2.0 * (s - 0.0115) / (0.0068 * 0.0068) * 0.0042 * swell - 2.0 * s / (0.0026 * 0.0026) * 0.0016 * lip);
  out.shade = 1.0 - 0.45 * thread - 0.22 * caneBell(s + 0.006, 0.006, px);
  // On some of the lower joints the sheath of the shoot is still there: a dry husk that wraps the cane and runs out to a point
  let turn = abs(fract(around - which.w + 0.5) - 0.5) * 2.0; let high = ${REACH} * (0.42 + 0.34 * which.y);
  let husk = high * (1.0 - pow(turn, 1.6) * 1.12) + 0.004 * (fibre - 0.5) - over;
  if (which.z > 0.84 + 0.05 * above && husk > -0.012) {
    let on = smoothstep(-px, px + 0.0004, husk); let stripes = (0.72 + 0.56 * fibre) * (1.0 + 1.5 * ribs);
    out.albedo = mix(out.albedo * (1.0 - 0.5 * smoothstep(-0.012, 0.0, husk)), mix(vec3f(0.235, 0.180, 0.092), vec3f(0.095, 0.066, 0.034), smoothstep(0.38, 0.66, blotch)) * stripes * (0.72 + 0.28 * smoothstep(0.0, 0.02, husk)), on);
    out.rough = mix(0.36, 0.82, on); out.slope *= 1.0 - 0.7 * on; out.shade = mix(out.shade, 1.0, on);
    out.rough = max(out.rough, 0.75 * lip); return out;
  }
  out.rough = max(mix(mix(0.33, 0.50, saturate(pale)) + 0.10 * (1.0 - fibre) + 0.25 * max(stain, crust), 0.82, wax), 0.8 * lip);
  return out;
}
`;
