// fire-hill.js on the GPU: the same volcano from the same numbers. Needs `noise` and `admit` of landform-wgsl.js.
import { BARE, FOOT, RIBS, ROUGH, TONGUES, VENTS } from './fire-hill.js';

const f = (x) => { const s = String(+x); return /[.e]/.test(s) ? s : s + '.0'; };
const pairs = (list) => `array<vec2f, ${list.length}>(${list.map((w) => `vec2f(${f(w[0])}, ${f(w[1])})`).join(', ')})`;

export const FIRE_HILL_WGSL = /* wgsl */`
struct Heap { rise: f32, bare: f32, rib: f32, climb: vec2f }
fn heapNoise(at: vec2f, long: f32, a: f32, key: f32) -> f32 { return noise(0u, vec3f(at.x / long + a, at.y / long, key)); }
// at: metres over the ground from the middle, east and north
fn heapAt(at: vec2f, see: f32) -> Heap {
  var o = Heap(0.0, 0.0, 0.0, vec2f(0.0)); let R = world.R; let W = world.hill[0]; let X = world.hill[1]; let B = world.hill[2]; let high = W.x; let l = W.y; let mouth = W.z; let key = X.y * 0.37; if (dot(at, at) >= ${f(FOOT * FOOT)}) { return o; }
  let r0 = length(at) + 1e-3; let far = smoothstep(0.0, 2600.0, r0); let bent = far * (0.055 * heapNoise(at, 5600.0, 3.0, key) + 0.030 * heapNoise(at, 1900.0, 11.0, key)); let blunt = 0.45 * R / see; let r = sqrt(r0 * r0 + blunt * blunt) * (1.0 + bent); let q = max(0.0, r - mouth);
  let a = 0.80 * exp(-q / l); let b = 0.20 * exp(-q / (3.2 * l)); let k = high / (1.0 - X.z); var h = max(0.0, k * (a + b - X.z)); if (h <= 0.0) { return o; }
  o.climb = at * (-k * (a + b / 3.2) / (l * r0)); let up = h / high; let solid = 1.0 - smoothstep(0.55, 0.9, r0 / ${f(FOOT)});
  let t = r / mouth; let ring = exp(-((t - 1.05) / 0.5) * ((t - 1.05) / 0.5)); h += ring * (26.0 * heapNoise(at, 420.0, 21.0, key) + 11.0 * heapNoise(at, 130.0, 5.0, key)) * admit(R / 420.0, see); let pit = 1.0 - smoothstep(0.30, 1.0, t); h -= W.w * pit * admit(R / (2.0 * mouth), see);
  let whole = smoothstep(1.1 * mouth, 4.2 * mouth, r0) * solid; let turn = atan2(at.y, at.x) + far * (330.0 * heapNoise(at, 3100.0, 31.0, key) + 60.0 * heapNoise(at, 900.0, 41.0, key)) / (r0 + 900.0); var rib = 0.0; var weigh = 1.0; let steep = smoothstep(0.16, 0.50, up); const RIBS = ${pairs(RIBS)};
  for (var i = 0; i < ${RIBS.length}; i++) {
    let wide = RIBS[i].x; let lod = admit(R / wide, see) * whole; if (lod <= 0.0) { break; } let n = f32(i);
    let often = log2(max(8.0, 6.2832 * r0 / wide)); let step_ = floor(often); let s = 0.5 * exp2(step_) * (turn + 1.7 * n); let c = mix(abs(sin(s)), abs(sin(2.0 * s)), smoothstep(0.2, 0.8, often - step_)) - 0.62; var much = lod;
    if (i == 0) { much *= 0.25 + 1.45 * smoothstep(-0.35, 0.5, heapNoise(at, wide * 2.9, 51.0, key)) * mix(1.25, 0.9, steep); } else { much *= mix(0.06, 0.55, steep) + 1.05 * smoothstep(-0.15 + 0.45 * (1.0 - steep), 0.65, heapNoise(at, wide * 3.4, 51.0 + 9.0 * n, key)) * mix(0.35, 1.0, steep); }
    h += much * RIBS[i].y * c; rib += weigh * c * 1.9 * lod; weigh *= 0.6;
  }
  o.rib = rib; const ROUGH = ${pairs(ROUGH)};
  for (var i = 0; i < ${ROUGH.length}; i++) { let lod = admit(R / ROUGH[i].x, see); if (lod <= 0.0) { break; } h += lod * ROUGH[i].y * smoothstep(0.0, 0.05, up) * heapNoise(at, ROUGH[i].x, 71.0, key) * (1.0 - 0.6 * pit); }
  { let d = length(at - B.xy) / B.z * (1.0 + 0.16 * heapNoise(at, 380.0, 81.0, key)); if (d < 2.0) { let e = (d - 1.12) / 0.26; h += B.w * (0.22 * exp(-e * e) - (1.0 - smoothstep(0.25, 1.05, d))) * admit(R / (2.0 * B.z), see); } }
  var fresh = 0.0; for (var i = 0; i < ${TONGUES}; i++) {
    let P = world.hill[3 + 2 * i]; let Q = world.hill[4 + 2 * i]; let p = at - P.xy; let along = dot(p, P.zw); if (along < -300.0 || along > Q.x + 300.0) { continue; }
    let wide = Q.y * (0.55 + 0.75 * saturate(along / Q.x)); let side = dot(p, vec2f(-P.w, P.z)) - 1.1 * Q.y * noise(0u, vec3f(along / 1500.0, 9.5, Q.w)); let e = abs(side) / wide * (1.0 + 0.22 * heapNoise(at, 210.0, 91.0, key)); if (e > 1.3) { continue; }
    let on = smoothstep(-250.0, 500.0, along) * (1.0 - smoothstep(Q.x - 420.0, Q.x + 120.0, along + 160.0 * heapNoise(at, 260.0, 17.0, key))) * admit(R / (2.0 * wide), see); let body = 1.0 - smoothstep(0.76, 1.06, e); let g = (e - 0.80) / 0.13; h += on * Q.z * (0.78 * body + 0.34 * exp(-g * g)); fresh = max(fresh, on * body);
  }
  for (var i = 0; i < ${VENTS}; i++) { let P = world.hill[${3 + 2 * TONGUES} + i]; let d = length(at - P.xy) / P.z * (1.0 + 0.10 * heapNoise(at, 240.0, 61.0, key)); if (d < 1.15) { h += P.w * admit(R / (2.0 * P.z), see) * (min(1.0, 1.38 * (1.0 - smoothstep(0.0, 1.15, d))) - 0.62 * (1.0 - smoothstep(0.06, 0.34, d))); } }
  o.bare = max(smoothstep(${f(BARE[0])}, ${f(BARE[1])}, up + 0.07 * heapNoise(at, 1300.0, 13.0, key) + 0.05 * heapNoise(at, 300.0, 7.0, key) + 0.05 * rib) * (1.0 - 0.88 * smoothstep(0.04, 0.24, up - X.w)), 0.35 * fresh * smoothstep(0.06, 0.2, up)); o.rise = max(0.0, h); return o;
}
`;
