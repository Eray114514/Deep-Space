// Line-for-line WGSL translation of the procedural surface texture baker
// (BAKE_VERT, BAKE_FRAG_HEAD, BAKE_FRAG_TAIL, all 27 SET_SHADERS, COPY_FRAG,
// NORMAL_FROM_HEIGHT_FRAG in src/surface/materials.js).
//
// Orientation note:
// - Fullscreen triangle vertex shader maps WebGPU pixel (x, y) (y = 0 at top)
//   to vUv = ((x + 0.5) / D, (y + 0.5) / D), matching WebGL's pixel (x, y)
//   (y = 0 at bottom) and surface-material-wgsl.js's direct textureSample(uv)
//   convention, as well as NORMAL_FROM_HEIGHT_FRAG's +v = row y+1 derivative.
// - GLSL smoothstep(edge0, edge1, x) is called with edge0 > edge1 in many
//   recipes (and with dynamic order in concrete's pore2); WGSL's built-in
//   smoothstep rejects edge0 >= edge1, so `sstep` reproduces ANGLE/D3D11's
//   `clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)` cubic directly.
// - GLSL `mod(x, y)` is floored modulo (`x - y * floor(x / y)`), not WGSL's
//   truncated `%`; `glMod` / `glMod2` preserve negative-coordinate wrapping
//   in Voronoi/scratch neighborhood loops.

export const BAKE_UNIFORM_LAYOUT = [
  ['uP', 'vec4f'],
  ['uSeed', 'f32'],
  ['uTexel', 'f32'],
];

export const COPY_UNIFORM_LAYOUT = [
  ['uSq', 'f32'],
];

export const NORMAL_UNIFORM_LAYOUT = [
  ['uK', 'vec2f'],
  ['uTexel', 'f32'],
];

const FULLSCREEN_VERT_WGSL = /* wgsl */`
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) vUv: vec2f,
}

@vertex fn vs(@builtin(vertex_index) vi: u32) -> VOut {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  var out: VOut;
  out.position = vec4f(p.x * 2.0 - 1.0, 1.0 - p.y * 2.0, 0.0, 1.0);
  out.vUv = p;
  return out;
}
`;

export const BAKE_HEAD_WGSL = FULLSCREEN_VERT_WGSL + /* wgsl */`
struct BakeUniforms {
  uP: vec4f,
  uSeed: f32,
  uTexel: f32,
}

struct BakeOut {
  @location(0) o0: vec4f,
  @location(1) o1: vec4f,
  @location(2) o2: vec4f,
}

@group(0) @binding(0) var<uniform> U: BakeUniforms;

const TAU: f32 = 6.28318530718;

fn sat(x: f32) -> f32 {
  return clamp(x, 0.0, 1.0);
}

fn sstep(edge0: f32, edge1: f32, x: f32) -> f32 {
  let t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

fn glMod(x: f32, y: f32) -> f32 {
  return x - y * floor(x / y);
}

fn glMod2(x: vec2f, y: vec2f) -> vec2f {
  return x - y * floor(x / y);
}

fn ov(nt: ptr<function, vec3f>, ta: ptr<function, f32>, D: vec3f, k: f32) {
  let k_ = sat(k);
  *nt = mix(*nt, D, k_);
  *ta = mix(*ta, 0.0, k_);
}

fn L(r: f32, g: f32, b: f32) -> vec3f {
  return pow(vec3f(r, g, b), vec3f(2.2));
}

fn pcg3(v_in: vec3u) -> vec3u {
  var v = v_in * 1664525u + vec3u(1013904223u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  v ^= v >> vec3u(16u);
  v.x += v.y * v.z;
  v.y += v.z * v.x;
  v.z += v.x * v.y;
  return v;
}

fn h3(c_in: vec2f, per: vec2f, s: f32) -> vec3f {
  let pi = vec2i(floor(per + vec2f(0.5)));
  let ci = ((vec2i(floor(c_in + vec2f(0.5))) % pi) + pi) % pi;
  return vec3f(pcg3(vec3u(u32(ci.x), u32(ci.y), u32(s + U.uSeed)))) * (1.0 / 4294967296.0);
}

fn gn(p: vec2f, per: vec2f, s: f32) -> f32 {
  let i = floor(p);
  let f = p - i;
  let u = f * f * f * (f * (f * 6.0 - vec2f(15.0)) + vec2f(10.0));
  let a = dot(h3(i, per, s).xy * 2.0 - vec2f(1.0), f);
  let b = dot(h3(i + vec2f(1.0, 0.0), per, s).xy * 2.0 - vec2f(1.0), f - vec2f(1.0, 0.0));
  let c = dot(h3(i + vec2f(0.0, 1.0), per, s).xy * 2.0 - vec2f(1.0), f - vec2f(0.0, 1.0));
  let d = dot(h3(i + vec2f(1.0, 1.0), per, s).xy * 2.0 - vec2f(1.0), f - vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// fractal noise, ~0..1 centred on 0.5 (std ~0.18)
fn fbm(uv: vec2f, f_in: vec2f, oct: i32, s: f32) -> f32 {
  var a: f32 = 0.5;
  var v: f32 = 0.0;
  var t: f32 = 0.0;
  var f = f_in;
  for (var i: i32 = 0; i < oct; i++) {
    v += a * gn(uv * f, f, s + f32(i) * 7.0);
    t += a;
    a *= 0.5;
    f *= 2.0;
  }
  return sat(v / t * 1.8 + 0.5);
}

// voronoi: x = F1, y = F2, z = cell random, w = second cell random
fn vor(p: vec2f, per: vec2f, s: f32) -> vec4f {
  let i = floor(p);
  let f = p - i;
  var d1: f32 = 9.0;
  var d2: f32 = 9.0;
  var id = vec2f(0.0);
  for (var y: i32 = -1; y <= 1; y++) {
    for (var x: i32 = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let r = h3(i + o, per, s);
      let d = o + r.xy - f;
      let dd = dot(d, d);
      if (dd < d1) {
        d2 = d1;
        d1 = dd;
        id = vec2f(r.z, fract(r.z * 37.0 + r.x * 11.0));
      } else if (dd < d2) {
        d2 = dd;
      }
    }
  }
  return vec4f(sqrt(d1), sqrt(d2), id);
}

// scattered straight scratches: f cells per tile, w half-width (cells), base angle + spread, density 0..1
fn scr(uv: vec2f, f: f32, s: f32, w: f32, ang: f32, spread: f32, dens: f32) -> f32 {
  let p = uv * f;
  let i = floor(p);
  let fr = p - i;
  var m: f32 = 0.0;
  for (var y: i32 = -1; y <= 1; y++) {
    for (var x: i32 = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let r = h3(i + o, vec2f(f), s);
      let r2 = h3(i + o, vec2f(f), s + 31.0);
      let c = o + r.xy - fr;
      let a = ang + (r.z - 0.5) * spread;
      let dir = vec2f(cos(a), sin(a));
      let al = dot(c, dir);
      let ac = dot(c, vec2f(-dir.y, dir.x));
      let len = 0.15 + r2.x * 0.8;
      m = max(m, sstep(w, w * 0.3, abs(ac)) * sstep(len, len * 0.7, abs(al)) * step(r2.y, dens) * (0.35 + 0.65 * r2.z));
    }
  }
  return m;
}

fn emit(c: vec3f, a: f32, h: f32, ao: f32, r: f32, m: f32) -> BakeOut {
  var out: BakeOut;
  out.o0 = vec4f(sqrt(clamp(c, vec3f(0.0), vec3f(1.0))), sat(a));
  out.o1 = vec4f(sat(ao), clamp(r, 0.03, 1.0), sat(m), 1.0);
  let hh = sat(h) * 255.0;
  let fl = floor(hh);
  out.o2 = vec4f(fl / 255.0, hh - fl, 0.0, 1.0);
  return out;
}

// soft, grainy rust patch mask: f = patch frequency, th = threshold (higher = rarer)
fn rustMask(uv: vec2f, f: vec2f, th: f32, s: f32) -> f32 {
  let n = fbm(uv, f, 5, s);
  let g = fbm(uv, f * 14.0, 3, s + 50.0);
  return sstep(th, th + 0.14, n + (g - 0.5) * 0.3) * (0.5 + 0.5 * g);
}

// ---- shared paint damage model ----
fn chipsF(uv: vec2f, f: vec2f, s: f32, dens: f32, rmax: f32) -> f32 {
  let v = vor(uv * f, f, s);
  let e = fbm(uv, f * 3.0, 3, s + 3.0) - 0.5;
  let r = rmax * (0.25 + 0.75 * v.w);
  return step(v.z, dens) * sstep(r, r * 0.55, v.x + e * 0.6);
}

// chip: 0 = intact paint .. 1 = through to substrate; stain: thin oxide halo; run: rust run below damage (-V is down)
fn paintDmg(uv: vec2f, amt: f32, chip: ptr<function, f32>, stain: ptr<function, f32>, run: ptr<function, f32>) {
  let wearN = fbm(uv, vec2f(3.0), 6, 21.0);
  let zone = sstep(0.58, 0.82, fbm(uv, vec2f(2.0), 3, 22.0));
  let dn = (0.012 + 0.085 * zone) * (0.5 + amt);
  let c1 = chipsF(uv, vec2f(20.0, 11.0), 23.0, dn, 0.24);
  let c2 = chipsF(uv, vec2f(64.0, 40.0), 24.0, dn * 1.6, 0.34);
  let th = 0.925 - 0.06 * amt;
  let c3 = sstep(th, th + 0.03, wearN + (fbm(uv, vec2f(40.0), 3, 25.0) - 0.5) * 0.12);
  let s1 = scr(uv, 5.0, 26.0, 0.0035, 0.0, 0.4, 0.2 + 0.25 * amt);
  let s2 = scr(uv, 16.0, 27.0, 0.009, 1.57, 0.5, 0.12 + 0.2 * amt);
  let sbreak = sstep(0.4, 0.65, fbm(uv, vec2f(50.0), 2, 28.0));
  *chip = sat(max(max(c1, c2), max(c3, max(s1, s2) * sbreak)));
  let v = vor(uv * vec2f(20.0, 11.0), vec2f(20.0, 11.0), 23.0);
  let b1 = step(v.z, dn) * sstep(0.42, 0.14, v.x) * (0.3 + 0.7 * v.w);
  let bn = fbm(uv, vec2f(36.0), 4, 29.0);
  *stain = sat(max(b1 * sstep(0.4, 0.7, bn) * 0.8, sstep(th - 0.03, th + 0.02, wearN) * sstep(0.4, 0.7, bn) * 0.7));
  let streak = fbm(uv, vec2f(120.0, 1.0), 3, 30.0);
  var rr: f32 = 0.0;
  for (var i: i32 = 1; i <= 4; i++) {
    let q = uv + vec2f(0.0, f32(i) * 0.034);
    let src = max(chipsF(q, vec2f(20.0, 11.0), 23.0, dn, 0.24), sstep(th, th + 0.03, fbm(q, vec2f(3.0), 6, 21.0)));
    rr = max(rr, src * (1.0 - f32(i) / 5.0));
  }
  *run = rr * sstep(0.5, 0.78, streak);
}
`;

export const BAKE_TAIL_WGSL = /* wgsl */`
@fragment fn fs(in_: VOut) -> BakeOut {
  return surf(in_.vUv);
}
`;

// Shared paint weathering body (`n3` in src/surface/materials.js)
const PAINT_BODY_WGSL = /* wgsl */`
  let fine = fbm(uv, vec2f(260.0), 2, 1.0);
  let mid = fbm(uv, vec2f(16.0), 4, 2.0);
  let big = fbm(uv, vec2f(2.0), 4, 3.0);
  let chalk = sstep(0.3, 0.8, fbm(uv, vec2f(1.0, 2.0), 4, 4.0));
  let dirt = sstep(0.42, 0.85, fbm(uv, vec2f(3.0, 2.0), 5, 5.0));
  let vs1 = fbm(uv, vec2f(70.0, 1.0), 3, 6.0);
  let vs2 = fbm(uv, vec2f(22.0, 1.0), 3, 16.0);
  let vs3 = fbm(uv, vec2f(9.0, 2.0), 3, 17.0);
  let steel = sstep(0.55, 0.8, chip);
  let primer = sstep(0.15, 0.4, chip) * (1.0 - steel);
  let rustN = fbm(uv, vec2f(60.0), 4, 7.0);
  let fresh = steel * sstep(0.78, 0.86, fbm(uv, vec2f(25.0), 3, 8.0));
  var rustC = mix(L(0.2, 0.135, 0.105), L(0.36, 0.23, 0.15), rustN);
  rustC = mix(rustC, L(0.5, 0.33, 0.18), sstep(0.7, 0.95, fbm(uv, vec2f(120.0), 2, 9.0)) * 0.5);
  var nt = vec3f(0.0);
  var ta = shade * (0.9 + 0.2 * (mid - 0.5) + 0.2 * (big - 0.5));
  let df = sat(dirt * 0.3 + sstep(0.55, 0.85, vs1) * 0.3 * (0.4 + dirt) + sstep(0.55, 0.8, vs2) * 0.38 * (0.3 + dirt) + sstep(0.5, 0.8, vs3) * 0.2);
  let clean = sstep(0.6, 0.85, 1.0 - vs2) * 0.5;
  let rs = sat(stain * 0.7 + run * 0.85);
  ta *= 1.0 + clean * 0.08 - chalk * 0.06;
  ov(&nt, &ta, vec3f(0.72), chalk * 0.075 + clean * 0.02);
  ov(&nt, &ta, L(0.24, 0.22, 0.19), df * 0.42);
  ov(&nt, &ta, mix(L(0.3, 0.2, 0.14), L(0.44, 0.28, 0.16), rustN), rs * 0.5);
  ov(&nt, &ta, mix(L(0.5, 0.25, 0.2), L(0.55, 0.54, 0.5), 0.35), primer);
  ov(&nt, &ta, rustC, steel);
  ov(&nt, &ta, L(0.55, 0.55, 0.57), fresh);
  var h = 0.62 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.04;
  h = mix(h, 0.5, primer);
  h = mix(h, 0.36 + rustN * 0.14, steel);
  h += rs * 0.02 * rustN;
  var r = baseR + chalk * 0.26 + df * 0.3 - clean * 0.06 + (mid - 0.5) * 0.14 + (big - 0.5) * 0.1;
  r = mix(r, 0.75, primer);
  r = mix(r, 0.92, steel);
  r = mix(r, 0.35, fresh);
  r = mix(r, 0.72, rs * 0.6);
  let m = fresh * 0.95 + (steel - fresh) * 0.15;
  let ao = 1.0 - steel * 0.25 - primer * 0.1;
`;

export const SET_SHADERS_WGSL = {
  asphalt: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let a = vor(uv * 110.0, vec2f(110.0), 1.0);
  let b = vor(uv * 230.0 + vec2f(3.0), vec2f(230.0), 2.0);
  let big = fbm(uv, vec2f(3.0), 4, 5.0);
  let mid = fbm(uv, vec2f(24.0), 4, 6.0);
  let fine = fbm(uv, vec2f(300.0), 2, 7.0);
  let jag = fbm(uv, vec2f(420.0), 2, 8.0) - 0.5;
  let sa = sstep(0.46, 0.3, a.x + jag * 0.3 - (a.y - a.x) * 0.2 + (1.0 - a.w) * 0.12) * step(a.z, 0.62);
  let sb = sstep(0.46, 0.3, b.x + jag * 0.2 + (1.0 - b.w) * 0.15) * step(b.z, 0.85);
  var h = max(sa * (0.45 + 0.55 * a.w), sb * 0.5 * (0.5 + 0.5 * b.w));
  h = h * 0.6 + fine * 0.3 + mid * 0.1;
  let wearK = sstep(0.3, 0.7, big);
  let stone = sat(max(sa, sb * 0.8));
  var stA = mix(L(0.28, 0.28, 0.29), L(0.45, 0.43, 0.41), a.w);
  stA = mix(stA, L(0.42, 0.35, 0.28), step(0.9, a.z * 0.5 + a.w * 0.6));
  let stB = mix(L(0.26, 0.26, 0.28), L(0.44, 0.43, 0.42), b.w);
  var col = L(0.13, 0.13, 0.135) * (0.8 + 0.4 * mid);
  col = mix(col, stB, sb * 0.7 * (0.45 + 0.55 * wearK));
  col = mix(col, stA, sa * (0.5 + 0.45 * wearK));
  col *= 0.8 + 0.4 * big;
  let cn = fbm(uv + vec2f(0.13, 0.4), vec2f(2.0), 3, 9.0);
  let band = sstep(0.016, 0.009, abs(cn - 0.5) + (fbm(uv, vec2f(70.0), 2, 13.0) - 0.5) * 0.008) * sstep(0.4, 0.6, fbm(uv, vec2f(2.0), 2, 12.0));
  col = mix(col, L(0.075, 0.075, 0.08), band * 0.93);
  h = mix(h, 0.74 + fine * 0.05 + sa * 0.04, band * 0.88);
  var r = mix(0.93, 0.74, stone * (0.4 + 0.6 * wearK));
  r = mix(r, 0.36, band);
  let oil = sstep(0.72, 0.86, fbm(uv + vec2f(0.5), vec2f(5.0), 4, 14.0));
  col *= 1.0 - oil * 0.45;
  r = mix(r, 0.5, oil * 0.6);
  return emit(col, 1.0, h, mix(0.55, 1.0, sstep(0.0, 0.6, h)), r, 0.0);
}
`,

  concrete: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let big = fbm(uv, vec2f(2.0), 5, 1.0);
  let mid = fbm(uv, vec2f(12.0), 5, 2.0);
  let fine = fbm(uv, vec2f(180.0), 3, 3.0);
  let form = fbm(uv, vec2f(2.0, 7.0), 5, 4.0);
  let po = vor(uv * 70.0, vec2f(70.0), 5.0);
  let pore = step(po.z, 0.35) * sstep(0.16 * po.w + 0.03, 0.02, po.x);
  let po2 = vor(uv * 260.0, vec2f(260.0), 6.0);
  let pore2 = step(po2.z, 0.5) * sstep(0.3 * po2.w, 0.05, po2.x);
  let wu = uv + (vec2f(fbm(uv, vec2f(6.0), 3, 7.0), fbm(uv, vec2f(6.0), 3, 8.0)) - vec2f(0.5)) * 0.12 + (vec2f(fbm(uv, vec2f(48.0), 3, 17.0), fbm(uv, vec2f(48.0), 3, 18.0)) - vec2f(0.5)) * 0.022;
  let cr = vor(wu * 3.0, vec2f(3.0), 9.0);
  let crack = sstep(0.0045, 0.0012, cr.y - cr.x) * sstep(0.45, 0.6, fbm(uv, vec2f(3.0), 2, 10.0));
  let chip = sstep(0.83, 0.87, fbm(uv, vec2f(7.0), 4, 11.0) + (fine - 0.5) * 0.08 + (mid - 0.5) * 0.06);
  let ag = vor(uv * 140.0, vec2f(140.0), 12.0);
  let stone = sstep(0.5, 0.3, ag.x) * step(ag.z, 0.6);
  let dj = min(uv, vec2f(1.0) - uv);
  let jd = min(dj.x, dj.y);
  let joint = sstep(0.0022, 0.0012, jd);
  let jstain = sstep(0.07, 0.0, jd + (mid - 0.5) * 0.04);
  var h = 0.6 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.12 + (form - 0.5) * 0.06;
  h -= pore * 0.35 + pore2 * 0.08 + crack * 0.2;
  h = mix(h, 0.42 + stone * 0.12 + fine * 0.08, chip);
  h = mix(h, 0.05, joint);
  var col = L(0.53, 0.52, 0.49) * (0.72 + 0.4 * big + 0.22 * (mid - 0.5) + 0.08 * (form - 0.5));
  col *= mix(vec3f(1.04, 1.0, 0.94), vec3f(0.95, 1.0, 1.05), fbm(uv, vec2f(3.0), 3, 13.0));
  let st = sstep(0.55, 0.8, fbm(uv, vec2f(4.0), 5, 14.0));
  col *= 1.0 - st * 0.3;
  let ef = sstep(0.66, 0.85, fbm(uv, vec2f(5.0), 4, 15.0)) * sat(fine * 1.6 - 0.2);
  col = mix(col, L(0.68, 0.67, 0.64), ef * 0.22);
  col *= 1.0 - pore * 0.5 - pore2 * 0.2 - crack * 0.6;
  var agc = mix(L(0.38, 0.37, 0.35), L(0.54, 0.52, 0.47), ag.w);
  agc = mix(agc, L(0.46, 0.41, 0.34), step(0.45, ag.z));
  col = mix(col, mix(L(0.4, 0.39, 0.37) * (0.8 + 0.4 * fine), agc, stone * 0.8), chip);
  col *= 1.0 - jstain * 0.25;
  col = mix(col, L(0.1, 0.1, 0.1), joint);
  var r = 0.82 + (mid - 0.5) * 0.2 - (form - 0.5) * 0.15;
  r = mix(r, 0.95, chip);
  r = mix(r, 0.62, st * 0.3);
  let ao = 1.0 - pore * 0.5 - crack * 0.5 - joint * 0.6 - chip * 0.15;
  let pa = sstep(0.40, 0.47, fbm(uv, vec2f(9.0), 5, 16.0) + (mid - 0.5) * 0.2) * (1.0 - chip) * (1.0 - crack) * (1.0 - pore);
  return emit(col, pa, h, ao, r, 0.0);
}
`,

  brick: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let rows: f32 = 24.0;
  let cols: f32 = 8.0;
  let y = uv.y * rows;
  let row = floor(y);
  let x = uv.x * cols + 0.5 * glMod(row, 2.0);
  let cl = floor(x);
  let f = vec2f(fract(x), fract(y));
  let id = h3(vec2f(cl, row), vec2f(cols, rows), 1.0);
  let ed = fbm(uv, vec2f(60.0), 3, 2.0);
  let d = min(f, vec2f(1.0) - f) * vec2f(225.0, 75.0);
  let mort = 5.0 + (ed - 0.5) * 5.0;
  let dm = min(d.x, d.y);
  let brick = sstep(mort, mort + 3.0, dm);
  let fine = fbm(uv, vec2f(200.0), 3, 3.0);
  let mid = fbm(uv, vec2f(30.0), 4, 4.0);
  var c = mix(L(0.52, 0.27, 0.2), L(0.42, 0.2, 0.15), id.x);
  c = mix(c, L(0.3, 0.17, 0.15), sstep(0.75, 1.0, id.y));
  c = mix(c, L(0.58, 0.38, 0.26), sstep(0.85, 1.0, id.z));
  c *= (0.8 + 0.4 * mid) * (0.9 + 0.2 * fine);
  let pit = sstep(0.7, 0.8, fbm(uv, vec2f(90.0), 3, 5.0));
  c *= 1.0 - pit * 0.35;
  let mc = L(0.5, 0.48, 0.44) * (0.75 + 0.5 * fine);
  let soot = sstep(0.5, 0.8, fbm(uv, vec2f(3.0), 4, 6.0));
  var col = mix(mc, c, brick) * (1.0 - soot * 0.35);
  let ef = sstep(0.7, 0.85, fbm(uv, vec2f(5.0), 4, 7.0)) * brick;
  col = mix(col, L(0.7, 0.68, 0.64), ef * 0.3);
  let h = mix(0.25 + fine * 0.1, 0.7 + (mid - 0.5) * 0.15 + (fine - 0.5) * 0.1 - pit * 0.2 + (id.x - 0.5) * 0.12, brick);
  return emit(col, 1.0, h, mix(0.6, 1.0, brick) * (1.0 - pit * 0.3), mix(0.95, 0.86 + (mid - 0.5) * 0.15, brick), 0.0);
}
`,

  epoxy: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let big = fbm(uv, vec2f(3.0), 5, 1.0);
  let mid = fbm(uv, vec2f(20.0), 4, 2.0);
  let fine = fbm(uv, vec2f(250.0), 2, 3.0);
  let mott = fbm(uv, vec2f(9.0), 5, 11.0);
  var col = L(0.41, 0.445, 0.435) * (0.78 + 0.3 * big + 0.22 * (mott - 0.5));
  col *= mix(vec3f(1.03, 1.0, 0.97), vec3f(0.95, 1.0, 1.03), fbm(uv, vec2f(2.0), 3, 19.0));
  let ag = vor(uv * 180.0, vec2f(180.0), 12.0);
  col *= 1.0 + (ag.w - 0.5) * 0.14 * sstep(0.5, 0.2, ag.x);
  let gloss = sstep(0.35, 0.62, fbm(uv, vec2f(5.0), 5, 4.0));
  let lane = sstep(0.35, 0.65, fbm(uv, vec2f(1.0, 3.0), 3, 13.0));
  let worn = sat(1.0 - gloss * 0.85 + lane * 0.45 - 0.15);
  let sc1 = scr(uv, 14.0, 5.0, 0.012, 0.5, 6.3, 0.7);
  let sc2 = scr(uv, 40.0, 6.0, 0.02, 0.0, 6.3, 0.5);
  let t1 = abs(uv.y - 0.31 - 0.06 * sin(uv.x * TAU));
  let t2 = abs(uv.x - 0.62 - 0.09 * sin(uv.y * TAU + 1.0));
  let t3 = abs(uv.y - 0.74 - 0.1 * sin(uv.x * TAU * 2.0 + 2.0));
  let t4 = abs(uv.x - 0.2 - 0.05 * sin(uv.y * TAU + 4.0));
  let tread = 0.6 + 0.4 * sin((uv.x + uv.y) * TAU * 90.0);
  var tm = sstep(0.022, 0.016, t1) * sstep(0.35, 0.6, fbm(uv, vec2f(8.0), 3, 7.0))
         + sstep(0.02, 0.014, t2) * sstep(0.4, 0.65, fbm(uv, vec2f(6.0), 3, 8.0))
         + sstep(0.026, 0.018, t3) * sstep(0.45, 0.7, fbm(uv, vec2f(5.0), 3, 14.0))
         + sstep(0.018, 0.012, t4) * sstep(0.4, 0.65, fbm(uv, vec2f(7.0), 3, 15.0));
  tm = sat(tm * tread);
  col = mix(col, L(0.1, 0.1, 0.105), tm * 0.75);
  col *= 1.0 - worn * 0.1;
  col = mix(col, col * 1.25, sc1 * 0.4);
  let dirt = sstep(0.55, 0.85, fbm(uv, vec2f(2.0), 4, 9.0));
  col = mix(col, L(0.3, 0.29, 0.26), dirt * 0.3);
  var r = mix(0.1, 0.52, worn) + sc1 * 0.2 + sc2 * 0.15 + tm * 0.3 + dirt * 0.2 + (mid - 0.5) * 0.12 + (mott - 0.5) * 0.1;
  var h = 0.5 + (fine - 0.5) * 0.05 + (mid - 0.5) * 0.06 - sc1 * 0.2 - sc2 * 0.08 + tm * 0.05 + (gloss - 0.5) * 0.03;
  let chip = sstep(0.87, 0.9, fbm(uv, vec2f(14.0), 5, 10.0) + (fine - 0.5) * 0.06);
  col = mix(col, L(0.44, 0.44, 0.43) * (0.75 + 0.5 * fine), chip);
  h -= chip * 0.3;
  r = mix(r, 0.85, chip);
  return emit(col, 1.0, h, 1.0 - chip * 0.2, r, 0.0);
}
`,

  paint: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  var chip: f32 = 0.0;
  var stain: f32 = 0.0;
  var run: f32 = 0.0;
  paintDmg(uv, U.uP.x, &chip, &stain, &run);
  let shade: f32 = 0.8;
  let baseR: f32 = 0.40;
  ${PAINT_BODY_WGSL}
  return emit(nt, ta, h, ao, r, m);
}
`,

  hazard: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  var chip: f32 = 0.0;
  var stain: f32 = 0.0;
  var run: f32 = 0.0;
  paintDmg(uv, 1.4, &chip, &stain, &run);
  let shade: f32 = 1.0;
  let baseR: f32 = 0.5;
  ${PAINT_BODY_WGSL}
  let s = fract((uv.x + uv.y) * 5.0);
  let yel = sstep(0.244, 0.256, abs(s - 0.5) + (fbm(uv, vec2f(80.0), 2, 41.0) - 0.5) * 0.02);
  let pc = mix(L(0.1, 0.1, 0.11), L(0.86, 0.66, 0.1), yel);
  return emit(nt + pc * ta, 1.0, h, ao, r, m);
}
`,

  hull: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let ry = uv.y * 2.0;
  let row = floor(ry);
  let fy = fract(ry);
  let sx = fract(uv.x + 0.5 * glMod(row, 2.0));
  let dh = min(fy, 1.0 - fy) * 2.0;
  let dv = min(sx, 1.0 - sx) * 4.0;
  let dseam = min(dh, dv);
  let wn = fbm(uv, vec2f(200.0), 2, 1.0);
  let bead = sstep(0.012, 0.004, dseam + (wn - 0.5) * 0.004);
  let ripple = 0.75 + 0.25 * sin((uv.x + uv.y) * TAU * 400.0);
  let dish = cos(uv.x * TAU * 8.0) * 0.5 + 0.5;
  let big = fbm(uv, vec2f(2.0), 4, 2.0);
  let mid = fbm(uv, vec2f(14.0), 4, 3.0);
  let fine = fbm(uv, vec2f(220.0), 2, 4.0);
  let roller = fbm(uv, vec2f(120.0, 30.0), 3, 5.0);
  let seamK = sstep(0.12, 0.0, dseam);
  let pit = fbm(uv, vec2f(70.0), 4, 7.0);
  var rust = sstep(0.72, 0.79, fbm(uv, vec2f(10.0), 5, 6.0) + seamK * 0.2);
  rust *= sstep(0.3, 0.5, pit + rust * 0.3);
  let streak = fbm(uv, vec2f(110.0, 1.0), 3, 8.0);
  var wp: f32 = 0.0;
  for (var i: i32 = 1; i <= 4; i++) {
    let q = uv + vec2f(0.0, f32(i) * 0.03);
    let qy = fract(q.y * 2.0);
    let qs = sstep(0.02, 0.0, min(qy, 1.0 - qy) * 2.0);
    let qr = sstep(0.72, 0.79, fbm(q, vec2f(10.0), 5, 6.0));
    wp = max(wp, max(qs * 0.7, qr) * (1.0 - f32(i) / 5.0));
  }
  let weep = wp * sstep(0.4, 0.75, streak);
  let salt = sstep(0.6, 0.85, fbm(uv, vec2f(3.0, 9.0), 4, 9.0));
  var nt = vec3f(0.0);
  var ta = 0.82 * (0.88 + 0.2 * (big - 0.5) + 0.14 * (mid - 0.5) + 0.08 * (roller - 0.5));
  ov(&nt, &ta, vec3f(0.6), salt * 0.025 * (0.5 + roller));
  ov(&nt, &ta, L(0.45, 0.27, 0.14), weep * 0.7);
  ov(&nt, &ta, mix(L(0.25, 0.16, 0.11), L(0.5, 0.31, 0.17), pit), rust);
  let h = 0.5 + (roller - 0.5) * 0.05 + (fine - 0.5) * 0.03 + bead * 0.35 * ripple + (dish - 0.5) * 0.1 - rust * 0.08 * (1.0 - pit);
  var r = 0.5 + (mid - 0.5) * 0.15 + salt * 0.2;
  r = mix(r, 0.9, rust);
  r = mix(r, 0.7, weep * 0.5);
  return emit(nt, ta, h, 1.0 - rust * 0.2 - sstep(0.03, 0.012, dseam) * (1.0 - bead) * 0.3, r, rust * 0.1);
}
`,

  galv: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let wu = uv + (vec2f(fbm(uv, vec2f(8.0), 2, 1.0), fbm(uv, vec2f(8.0), 2, 2.0)) - vec2f(0.5)) * 0.03;
  let a = vor(wu * 22.0, vec2f(22.0), 3.0);
  let b = vor(wu * 50.0 + vec2f(1.5), vec2f(50.0), 4.0);
  let sp = mix(a.w, b.w, 0.35);
  let edge = sstep(0.0, 0.08, a.y - a.x);
  let big = fbm(uv, vec2f(2.0), 4, 5.0);
  let fine = fbm(uv, vec2f(200.0), 2, 6.0);
  let mid = fbm(uv, vec2f(20.0), 4, 7.0);
  var col = vec3f(0.56, 0.58, 0.6) * (0.72 + 0.4 * sp) * (0.92 + 0.16 * big);
  let wr = sstep(0.55, 0.85, fbm(uv, vec2f(6.0), 5, 8.0)) * (0.4 + 0.6 * fbm(uv, vec2f(90.0), 3, 10.0));
  col = mix(col, L(0.74, 0.74, 0.72), wr * 0.4);
  let rs = rustMask(uv, vec2f(9.0), 0.8, 9.0);
  col = mix(col, L(0.42, 0.27, 0.16) * (0.7 + 0.6 * fine), rs);
  var r = 0.3 + 0.28 * sp + (mid - 0.5) * 0.15 + wr * 0.3;
  r = mix(r, 0.9, rs);
  let h = 0.5 + (sp - 0.5) * 0.08 * edge + (fine - 0.5) * 0.04 + wr * 0.05 * fine - (1.0 - edge) * 0.03;
  return emit(col, 1.0, h, 1.0, r, 1.0 - wr * 0.45 - rs * 0.9);
}
`,

  metal: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let big = fbm(uv, vec2f(2.0), 5, 1.0);
  let mid = fbm(uv, vec2f(18.0), 4, 2.0);
  let fine = fbm(uv, vec2f(240.0), 2, 3.0);
  let smudge = fbm(uv, vec2f(5.0, 7.0), 5, 4.0);
  let s1 = scr(uv, 9.0, 5.0, 0.006, 0.2, 6.3, 0.6);
  let s2 = scr(uv, 30.0, 6.0, 0.012, 1.0, 6.3, 0.5);
  let s3 = scr(uv, 70.0, 7.0, 0.03, 2.0, 6.3, 0.4);
  let sc = sat(max(s1, max(s2 * 0.8, s3 * 0.5)));
  let rust = rustMask(uv, vec2f(12.0), 0.74, 8.0) * U.uP.x;
  let scale_ = sstep(0.4, 0.7, fbm(uv, vec2f(7.0), 4, 10.0));
  var nt = vec3f(0.0);
  var ta = 0.95 * (0.85 + 0.2 * (big - 0.5) + 0.16 * (mid - 0.5)) * (1.0 - scale_ * 0.18);
  ov(&nt, &ta, vec3f(0.55, 0.56, 0.58), sc * 0.3);
  ov(&nt, &ta, mix(L(0.27, 0.17, 0.12), L(0.5, 0.31, 0.17), fbm(uv, vec2f(90.0), 3, 11.0)), rust);
  var r = 0.42 + (smudge - 0.5) * 0.3 + (mid - 0.5) * 0.1 - sc * 0.15 + scale_ * 0.08;
  r = mix(r, 0.9, rust);
  let h = 0.5 + (fine - 0.5) * 0.04 + (mid - 0.5) * 0.04 - sc * 0.12 + rust * 0.08 * fine;
  return emit(nt, ta, h, 1.0 - rust * 0.2, r, 1.0 - rust * 0.85);
}
`,

  brushed: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let l1 = fbm(uv, vec2f(2.0, 300.0), 3, 1.0);
  let l2 = fbm(uv, vec2f(6.0, 120.0), 3, 2.0);
  let l3 = fbm(uv, vec2f(1.0, 500.0), 2, 12.0);
  let big = fbm(uv, vec2f(3.0), 4, 3.0);
  let smudge = fbm(uv, vec2f(6.0), 5, 4.0);
  let sc = scr(uv, 12.0, 5.0, 0.008, 0.6, 6.3, 0.4);
  let tar = sstep(0.45, 0.9, fbm(uv, vec2f(5.0), 5, 6.0));
  var nt = vec3f(0.0);
  var ta = 0.95 * (0.82 + 0.16 * (l1 - 0.5) + 0.14 * (l2 - 0.5) + 0.1 * (big - 0.5)) * (1.0 - tar * 0.13);
  ov(&nt, &ta, vec3f(0.7), sc * 0.2);
  let r = 0.3 + (l1 - 0.5) * 0.2 + (smudge - 0.5) * 0.2 + tar * 0.18 - sc * 0.08;
  let h = 0.5 + (l1 - 0.5) * 0.2 + (l3 - 0.5) * 0.2 + (l2 - 0.5) * 0.1 - sc * 0.2;
  return emit(nt, ta, h, 1.0, r, 1.0);
}
`,

  rust: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let wu = uv + (vec2f(fbm(uv, vec2f(5.0), 3, 1.0), fbm(uv, vec2f(5.0), 3, 2.0)) - vec2f(0.5)) * 0.08;
  let n = fbm(wu, vec2f(6.0), 7, 3.0);
  let fl = fbm(wu, vec2f(11.0), 6, 4.0);
  let tf = fract(fl * 4.0);
  let layer = floor(fl * 4.0) / 4.0 + sstep(0.0, 0.45, tf) * 0.25;
  let flakeEdge = sstep(0.1, 0.0, tf) * sstep(0.4, 0.6, fbm(uv, vec2f(9.0), 3, 14.0));
  let pv = vor(uv * 70.0, vec2f(70.0), 5.0);
  let pit = step(pv.z, 0.5) * sstep(0.35 * pv.w + 0.05, 0.03, pv.x);
  let pv2 = vor(uv * 190.0, vec2f(190.0), 15.0);
  let speck = sstep(0.35, 0.1, pv2.x) * step(pv2.z, 0.4);
  let grain = fbm(uv, vec2f(220.0), 3, 6.0);
  let scaleI = sstep(0.75, 0.8, fbm(wu, vec2f(4.0), 5, 7.0) + (grain - 0.5) * 0.1);
  var h = 0.25 + layer * 0.4 + (n - 0.5) * 0.3 + (grain - 0.5) * 0.14 - pit * 0.2 + speck * 0.04;
  h = mix(h, 0.8 + (grain - 0.5) * 0.04, scaleI);
  let t = sat(layer * 0.5 + n * 0.55 + (grain - 0.5) * 0.35);
  var c = mix(L(0.26, 0.17, 0.13), L(0.4, 0.25, 0.16), sstep(0.25, 0.6, t));
  let bloom = sstep(0.55, 0.85, fbm(uv, vec2f(7.0), 5, 8.0));
  c = mix(c, L(0.55, 0.34, 0.17), bloom * (0.35 + 0.65 * sstep(0.4, 0.7, t)));
  c = mix(c, L(0.62, 0.45, 0.25), sstep(0.7, 0.95, fbm(uv, vec2f(34.0), 4, 18.0)) * 0.4);
  c = mix(c, L(0.2, 0.14, 0.12), sat(flakeEdge * 0.6 + pit * 0.7));
  c *= (0.8 + 0.4 * grain) * (0.9 + 0.2 * speck);
  let streak = fbm(uv, vec2f(60.0, 2.0), 3, 9.0);
  c = mix(c, L(0.5, 0.31, 0.17), sstep(0.55, 0.8, streak) * 0.2);
  c = mix(c, L(0.3, 0.3, 0.33) * (0.8 + 0.4 * grain), scaleI);
  var r = 0.9 + (grain - 0.5) * 0.15 - bloom * 0.06;
  r = mix(r, 0.55, scaleI);
  return emit(c, 1.0, h, 1.0 - pit * 0.4 - flakeEdge * 0.25, r, scaleI * 0.35);
}
`,

  diamond: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let p = uv * 12.0;
  let i = floor(p);
  let q = fract(p) - vec2f(0.5);
  let par = glMod(i.x + i.y, 2.0);
  let d = select(vec2f(q.x - q.y, q.x + q.y), vec2f(q.x + q.y, q.x - q.y), par < 0.5) * 0.7071;
  let e = length(d * vec2f(1.0 / 0.46, 1.0 / 0.13));
  let loz = sstep(1.0, 0.55, e);
  let top = sstep(0.75, 0.4, e);
  let big = fbm(uv, vec2f(2.0), 4, 1.0);
  let mid = fbm(uv, vec2f(16.0), 4, 2.0);
  let fine = fbm(uv, vec2f(200.0), 2, 3.0);
  let wear = sstep(0.3, 0.7, big);
  let grime = (1.0 - loz) * sstep(0.3, 0.65, fbm(uv, vec2f(8.0), 4, 4.0));
  let sc = scr(uv, 20.0, 5.0, 0.02, 0.0, 6.3, 0.5);
  var col = vec3f(0.42, 0.43, 0.45) * (0.85 + 0.3 * (mid - 0.5));
  col = mix(col, vec3f(0.68, 0.69, 0.7), top * (0.4 + 0.6 * wear));
  col = mix(col, L(0.22, 0.19, 0.16), grime * 0.8);
  let rust = sstep(0.7, 0.86, fbm(uv, vec2f(10.0), 5, 6.0) + (fine - 0.5) * 0.12) * (1.0 - top) * (0.6 + 0.4 * fine);
  col = mix(col, L(0.42, 0.27, 0.16) * (0.7 + 0.6 * fine), rust);
  var r = 0.5 + (mid - 0.5) * 0.15;
  r = mix(r, 0.22, top * (0.4 + 0.6 * wear));
  r = mix(r, 0.85, grime);
  r = mix(r, 0.9, rust);
  r -= sc * 0.1;
  let h = 0.2 + loz * 0.7 + (fine - 0.5) * 0.03 - sc * 0.03 * top;
  return emit(col, 1.0, h, mix(1.0, 0.6, sstep(1.5, 1.0, e) * (1.0 - loz)), r, 1.0 - grime * 0.8 - rust * 0.9);
}
`,

  corrugated: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let w = uv.x * 10.0;
  let cz = 0.5 + 0.5 * cos(w * TAU);
  let big = fbm(uv, vec2f(2.0), 4, 1.0);
  let fine = fbm(uv, vec2f(160.0, 480.0), 2, 3.0);
  let streak = fbm(uv, vec2f(40.0, 1.0), 3, 6.0);
  let streak2 = fbm(uv, vec2f(10.0, 1.0), 3, 16.0);
  let lapV = sstep(0.004, 0.0015, abs(uv.y - 0.012) * 2.286);
  let lapZone = sstep(0.32, 0.0, (uv.y - 0.012) * 2.286) * step(0.012, uv.y);
  let fi = floor(w + 0.5);
  let onC = step(glMod(fi, 5.0), 0.5);
  let fd = length(vec2f((w - fi) / 10.0 * 0.762, (uv.y - 0.5) * 2.286));
  let fast = onC * sstep(0.008, 0.006, fd);
  let washer = onC * sstep(0.014, 0.011, fd) * (1.0 - fast);
  let rg = fbm(uv, vec2f(90.0, 270.0), 3, 15.0);
  let which = sstep(0.45, 0.7, fbm(uv, vec2f(3.0, 1.0), 3, 5.0));
  let rust = sstep(0.5, 0.95, lapZone * which * (0.55 + 0.9 * streak) + (rg - 0.5) * 0.22) * (0.5 + 0.5 * rg);
  var col = vec3f(0.43, 0.47, 0.52) * (0.9 + 0.2 * (big - 0.5)) * (0.95 + 0.1 * (streak2 - 0.5));
  col = mix(col, vec3f(0.6, 0.62, 0.64), sstep(0.6, 0.9, streak) * 0.12);
  let dirtV = (1.0 - cz) * sstep(0.4, 0.75, fbm(uv, vec2f(3.0, 2.0), 4, 7.0)) * 0.5;
  col = mix(col, L(0.25, 0.24, 0.22), dirtV * 0.6);
  col = mix(col, mix(L(0.24, 0.16, 0.12), L(0.42, 0.28, 0.17), rg), rust);
  col = mix(col, vec3f(0.5, 0.52, 0.54), fast);
  col *= 1.0 - washer * 0.4;
  col *= 1.0 - lapV * 0.5;
  let h = cz * 0.9 + (fine - 0.5) * 0.008 + fast * 0.05 - lapV * 0.03;
  var r = 0.5 + (streak2 - 0.5) * 0.14 + (big - 0.5) * 0.12;
  r = mix(r, 0.8, dirtV);
  r = mix(r, 0.92, rust);
  return emit(col, 1.0, h, mix(0.72, 1.0, sstep(0.0, 0.6, cz)) * (1.0 - lapV * 0.4), r, 0.72 * (1.0 - rust * 0.9) * (1.0 - dirtV * 0.6));
}
`,

  chainlink: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let n: f32 = 7.0;
  let a = (uv.x + uv.y) * n;
  let b = (uv.x - uv.y) * n;
  let da = abs(fract(a) - 0.5);
  let db = abs(fract(b) - 0.5);
  let rw: f32 = 0.044;
  let over = select(-1.0, 1.0, glMod(floor(a) + floor(b), 2.0) < 0.5);
  let pa = sqrt(max(0.0, 1.0 - (da / rw) * (da / rw)));
  let pb = sqrt(max(0.0, 1.0 - (db / rw) * (db / rw)));
  let za = over * cos((fract(b) - 0.5) * 3.14159);
  let zb = -over * cos((fract(a) - 0.5) * 3.14159);
  let ha = select(0.0, 0.45 + 0.2 * za + 0.3 * pa, da < rw);
  let hb = select(0.0, 0.45 + 0.2 * zb + 0.3 * pb, db < rw);
  let px = U.uTexel * n * 1.41421;
  let alpha = max(sstep(rw + px * 0.5, rw - px * 0.5, da), sstep(rw + px * 0.5, rw - px * 0.5, db));
  let fine = fbm(uv, vec2f(120.0), 3, 1.0);
  var col = vec3f(0.6, 0.62, 0.64) * (0.8 + 0.3 * fine);
  let rust = sstep(0.62, 0.75, fbm(uv, vec2f(9.0), 4, 3.0));
  col = mix(col, L(0.42, 0.26, 0.15), rust * 0.8);
  return emit(col, alpha, max(ha, hb), 1.0, mix(0.4 + 0.2 * fine, 0.9, rust), 1.0 - rust * 0.9);
}
`,

  gunmetal: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let fine = fbm(uv, vec2f(160.0), 3, 1.0);
  let mid = fbm(uv, vec2f(12.0), 4, 2.0);
  let big = fbm(uv, vec2f(2.0), 4, 3.0);
  let g = vor(uv * 200.0, vec2f(200.0), 4.0);
  let wear = sstep(0.66, 0.92, fbm(uv, vec2f(4.0), 5, 5.0) + (fine - 0.5) * 0.1) * U.uP.x;
  let s1 = scr(uv, 8.0, 6.0, 0.005, 0.3, 6.3, 0.3);
  let s2 = scr(uv, 24.0, 7.0, 0.011, 1.2, 6.3, 0.32);
  let s3 = scr(uv, 60.0, 8.0, 0.03, 0.0, 6.3, 0.3);
  let sc = sat(max(s1 * U.uP.x, max(s2 * 0.8, s3 * 0.6)));
  let bright = sat(wear * 0.22 + sc * (0.3 + 0.4 * U.uP.x));
  let oil = sstep(0.4, 0.75, fbm(uv, vec2f(3.0, 5.0), 4, 9.0));
  var nt = vec3f(0.0);
  var ta = 0.9 * (0.8 + 0.25 * (mid - 0.5) + 0.2 * (g.w - 0.5) + 0.15 * (big - 0.5));
  ov(&nt, &ta, vec3f(0.42, 0.42, 0.44), bright * 0.6);
  var r = 0.58 + (g.w - 0.5) * 0.12 + (mid - 0.5) * 0.1 - oil * 0.14 - wear * 0.14;
  r = mix(r, 0.3, bright * 0.8);
  let h = 0.5 + (g.x - 0.5) * 0.12 + (fine - 0.5) * 0.1 - sc * 0.25 - wear * 0.05;
  return emit(nt, ta, h, 1.0 - sc * 0.1, r, mix(0.75, 1.0, bright));
}
`,

  polymer: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let g = vor(uv * 40.0, vec2f(40.0), 1.0);
  let g2 = vor(uv * 90.0 + vec2f(0.5), vec2f(90.0), 2.0);
  let fine = fbm(uv, vec2f(120.0), 2, 3.0);
  let big = fbm(uv, vec2f(3.0), 4, 4.0);
  let stip = sstep(0.6, 0.1, g.x) * (0.5 + 0.5 * g.w) * 0.7 + sstep(0.6, 0.1, g2.x) * 0.3;
  let scuff = sstep(0.62, 0.8, fbm(uv, vec2f(4.0), 5, 5.0));
  let sc = scr(uv, 10.0, 6.0, 0.01, 0.5, 6.3, 0.4);
  var nt = vec3f(0.0);
  var ta = 0.92 * (0.9 + 0.12 * (big - 0.5) + 0.08 * (fine - 0.5));
  ov(&nt, &ta, vec3f(0.45), sc * 0.25 + scuff * 0.06);
  let h = 0.3 + stip * 0.6 * (1.0 - scuff * 0.6) + (fine - 0.5) * 0.05 - sc * 0.2;
  let r = 0.62 + (stip - 0.5) * 0.1 + (big - 0.5) * 0.1 - scuff * 0.22 + sc * 0.1;
  return emit(nt, ta, h, 0.8 + 0.2 * stip, r, 0.0);
}
`,

  carbon: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let p = uv * 12.0;
  let i = floor(p);
  let q = fract(p);
  let warpTop = step(glMod(i.x - i.y + 400.0, 4.0), 1.5);
  let prof = select(sin(q.y * 3.14159), sin(q.x * 3.14159), warpTop > 0.5);
  var fib: f32;
  if (warpTop > 0.5) {
    fib = fbm(uv, vec2f(240.0, 12.0), 2, 1.0);
  } else {
    fib = fbm(uv, vec2f(12.0, 240.0), 2, 5.0);
  }
  let h = 0.35 + 0.5 * pow(prof, 0.6) + (fib - 0.5) * 0.12;
  let col = vec3f(0.035, 0.036, 0.04) * (0.7 + 0.6 * fib) * select(0.8, 1.0, warpTop > 0.5);
  let big = fbm(uv, vec2f(2.0), 3, 2.0);
  return emit(col, 1.0, h, 0.6 + 0.4 * prof, 0.32 + (fib - 0.5) * 0.2 + (big - 0.5) * 0.1, 0.0);
}
`,

  fabric: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let f: f32 = 36.0;
  let p = uv * f;
  let i = floor(p);
  let q = fract(p);
  let top = glMod(i.x + i.y, 2.0);
  let pw = sin(q.x * 3.14159);
  let pf = sin(q.y * 3.14159);
  let h = select(pf * (0.6 + 0.4 * pw) * 0.85, pw * (0.6 + 0.4 * pf), top > 0.5);
  let fz = fbm(uv, vec2f(150.0), 3, 1.0);
  let big = fbm(uv, vec2f(2.0), 4, 2.0);
  let thr = h3(vec2f(select(i.y, i.x, top > 0.5), top), vec2f(f), 3.0).x;
  let ta = 0.9 * (0.55 + 0.45 * h) * (0.85 + 0.2 * (thr - 0.5) + 0.2 * (fz - 0.5) + 0.2 * (big - 0.5));
  return emit(vec3f(0.0), ta, 0.2 + h * 0.7 + (fz - 0.5) * 0.15, 0.5 + 0.5 * h, 0.92, 0.0);
}
`,

  armor: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  var chip: f32 = 0.0;
  var stain: f32 = 0.0;
  var run: f32 = 0.0;
  paintDmg(uv, 0.5, &chip, &stain, &run);
  let fine = fbm(uv, vec2f(200.0), 2, 1.0);
  let mid = fbm(uv, vec2f(14.0), 4, 2.0);
  let big = fbm(uv, vec2f(2.0), 4, 3.0);
  let grime = sstep(0.45, 0.8, fbm(uv, vec2f(3.0, 4.0), 5, 4.0));
  let sc = scr(uv, 14.0, 5.0, 0.008, 0.4, 6.3, 0.5);
  let sub = sstep(0.5, 0.75, chip);
  let prim = sstep(0.15, 0.4, chip) * (1.0 - sub);
  var nt = vec3f(0.0);
  var ta = 0.85 * (0.92 + 0.14 * (mid - 0.5) + 0.1 * (big - 0.5));
  ov(&nt, &ta, L(0.2, 0.18, 0.15), grime * 0.07 * (0.5 + fine));
  ov(&nt, &ta, vec3f(0.55), sc * 0.3);
  ov(&nt, &ta, L(0.5, 0.5, 0.47), prim);
  let wv = fbm(uv, vec2f(160.0, 8.0), 2, 6.0);
  ov(&nt, &ta, L(0.4, 0.38, 0.33) * (0.6 + 0.8 * wv), sub);
  let h = 0.6 + (fine - 0.5) * 0.04 + (mid - 0.5) * 0.03 - prim * 0.1 - sub * 0.25 - sc * 0.08;
  var r = 0.36 + (mid - 0.5) * 0.1 + grime * 0.1 + sc * 0.15;
  r = mix(r, 0.6, prim);
  r = mix(r, 0.75, sub);
  return emit(nt, ta, h, 1.0 - sub * 0.2, r, 0.0);
}
`,

  wood: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let kv = vor(uv * vec2f(2.0, 4.0), vec2f(2.0, 4.0), 1.0);
  let isK = step(kv.z, 0.3);
  let knot = isK * sstep(0.2, 0.0, length(kv.x * vec2f(1.0)));
  let core = isK * sstep(0.05, 0.03, kv.x);
  let wob = fbm(uv, vec2f(1.0, 3.0), 3, 2.0);
  let ring = fract(uv.y * 44.0 + (wob - 0.5) * 2.4 + knot * knot * 4.0 + (fbm(uv, vec2f(4.0, 30.0), 2, 12.0) - 0.5) * 0.35);
  let late = sstep(0.5, 0.92, ring) * (1.0 - sstep(0.92, 1.0, ring));
  let fib = fbm(uv, vec2f(3.0, 260.0), 3, 3.0);
  let fib2 = fbm(uv, vec2f(8.0, 90.0), 3, 4.0);
  let saw = 0.5 + 0.5 * sin((uv.x + 0.02 * sin(uv.y * TAU * 2.0)) * TAU * 240.0);
  let sawK = sstep(0.35, 0.7, fbm(uv, vec2f(3.0), 3, 5.0));
  let grey = sstep(0.2, 0.68, fbm(uv, vec2f(2.0, 3.0), 5, 6.0));
  let crack = sstep(0.84, 0.87, fbm(uv, vec2f(2.0, 110.0), 3, 7.0)) * sstep(0.45, 0.65, fbm(uv, vec2f(5.0, 3.0), 3, 8.0));
  let early = L(0.58, 0.49, 0.38);
  let lateC = L(0.36, 0.28, 0.2);
  let bigv = fbm(uv, vec2f(1.0, 2.0), 3, 21.0);
  var col = mix(early, lateC, late * 0.9) * (0.85 + 0.6 * (fib - 0.5) + 0.4 * (fib2 - 0.5)) * (0.78 + 0.44 * bigv);
  col = mix(col, lateC * 0.8, knot * 0.5);
  col = mix(col, L(0.28, 0.17, 0.09), core);
  col = mix(col, L(0.47, 0.465, 0.45) * (0.7 + 0.6 * fib) * (1.0 - late * 0.3), grey * 0.82);
  let dirt = sstep(0.55, 0.85, fbm(uv, vec2f(4.0), 5, 9.0));
  col *= 1.0 - dirt * 0.35;
  col *= 1.0 - crack * 0.55;
  let h = 0.5 + (fib - 0.5) * 0.4 + (late - 0.5) * 0.2 - (saw - 0.5) * 0.12 * sawK + (fib2 - 0.5) * 0.15 - crack * 0.3 + core * 0.05;
  return emit(col, 1.0, h, 1.0 - crack * 0.5, 0.82 + (fib - 0.5) * 0.15 + grey * 0.08 - core * 0.15, 0.0);
}
`,

  plastic: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let fine = fbm(uv, vec2f(220.0), 3, 1.0);
  let mid = fbm(uv, vec2f(14.0), 4, 2.0);
  let big = fbm(uv, vec2f(2.0), 4, 3.0);
  let scuff = sstep(0.55, 0.75, fbm(uv, vec2f(5.0, 8.0), 5, 4.0));
  let s1 = scr(uv, 7.0, 5.0, 0.005, 0.2, 6.3, 0.35);
  let s2 = scr(uv, 22.0, 6.0, 0.012, 1.0, 6.3, 0.3);
  let s3 = scr(uv, 50.0, 7.0, 0.03, 2.0, 6.3, 0.25);
  let sc = sat(max(s1, max(s2 * 0.8, s3 * 0.5)));
  let dirt = sstep(0.5, 0.85, fbm(uv, vec2f(3.0), 5, 8.0));
  var nt = vec3f(0.0);
  var ta = 0.9 * (0.92 + 0.1 * (mid - 0.5) + 0.1 * (big - 0.5));
  ov(&nt, &ta, vec3f(0.6), sc * 0.22 + scuff * 0.03 * fine);
  ov(&nt, &ta, L(0.25, 0.22, 0.18), dirt * 0.4);
  let h = 0.5 + (fine - 0.5) * 0.12 + (mid - 0.5) * 0.04 - sc * 0.25;
  return emit(nt, ta, h, 1.0, 0.42 + (fine - 0.5) * 0.08 + scuff * 0.2 + sc * 0.2 + dirt * 0.2, 0.0);
}
`,

  tarp: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let wu = uv + (vec2f(fbm(uv, vec2f(2.0), 3, 1.0), fbm(uv, vec2f(2.0), 3, 2.0)) - vec2f(0.5)) * 0.12;
  var f1 = 1.0 - abs(gn(wu * vec2f(2.0, 7.0), vec2f(2.0, 7.0), 3.0)) * 2.4;
  var f2 = 1.0 - abs(gn(wu * vec2f(5.0, 13.0) + vec2f(2.0), vec2f(5.0, 13.0), 4.0)) * 2.4;
  f1 = sstep(0.0, 1.0, sat(f1));
  f2 = sstep(0.2, 1.0, sat(f2));
  let bill = fbm(wu, vec2f(2.0, 3.0), 3, 5.0);
  let scrim = max(sstep(0.42, 0.5, abs(fract(uv.x * 200.0) - 0.5)), sstep(0.42, 0.5, abs(fract(uv.y * 200.0) - 0.5)));
  let fine = fbm(uv, vec2f(240.0), 2, 6.0);
  let mid = fbm(uv, vec2f(14.0), 4, 7.0);
  let h = 0.25 + bill * 0.35 + f1 * 0.22 + f2 * 0.07 + scrim * 0.02 + (fine - 0.5) * 0.012;
  let dirt = sstep(0.5, 0.85, fbm(uv, vec2f(4.0), 5, 8.0) + (0.5 - f1) * 0.08);
  var nt = vec3f(0.0);
  var ta = 0.9 * (0.88 + 0.14 * (mid - 0.5)) * (1.0 - scrim * 0.06);
  ov(&nt, &ta, vec3f(0.5), sstep(0.85, 1.0, f1) * 0.03);
  ov(&nt, &ta, L(0.3, 0.27, 0.22), dirt * 0.3);
  return emit(nt, ta, h, 0.9 + 0.1 * sstep(0.1, 0.7, f1), 0.48 + (mid - 0.5) * 0.15 + dirt * 0.25, 0.0);
}
`,

  cardboard: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let fl = 0.5 + 0.5 * cos(uv.y * TAU * 140.0);
  let fib = fbm(uv, vec2f(40.0, 160.0), 3, 1.0);
  let fine = fbm(uv, vec2f(250.0), 2, 2.0);
  let big = fbm(uv, vec2f(2.0), 4, 3.0);
  let sn = fbm(uv, vec2f(3.0), 5, 4.0);
  let damp = sstep(0.62, 0.72, sn);
  let tide = sstep(0.61, 0.64, sn) * (1.0 - sstep(0.64, 0.7, sn));
  let crease = sstep(0.012, 0.004, abs(fbm(uv, vec2f(2.0), 2, 5.0) - 0.5)) * sstep(0.5, 0.7, fbm(uv, vec2f(3.0), 2, 6.0));
  var col = L(0.66, 0.52, 0.36) * (0.85 + 0.2 * (fib - 0.5) + 0.12 * (fine - 0.5) + 0.2 * (big - 0.5)) * (0.97 + 0.06 * fl);
  col *= (1.0 - damp * 0.3) * (1.0 - tide * 0.18);
  col = mix(col, col * 1.25, crease * 0.5);
  col *= 1.0 - sstep(0.8, 0.9, fbm(uv, vec2f(120.0), 2, 7.0)) * 0.2;
  let h = 0.5 + (fl - 0.5) * 0.12 + (fib - 0.5) * 0.15 + (fine - 0.5) * 0.08 - crease * 0.3 + damp * 0.2 * (fbm(uv, vec2f(20.0), 3, 8.0) - 0.5);
  return emit(col, 1.0, h, 1.0 - crease * 0.3, 0.9 - damp * 0.2 + (fib - 0.5) * 0.1, 0.0);
}
`,

  rope: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let a = (uv.x + uv.y) * 4.0;
  let prof = sin(fract(a) * 3.14159);
  let fib = fbm(uv, vec2f(60.0), 3, 1.0);
  let yarn = 0.5 + 0.5 * sin((uv.x - uv.y) * 4.0 * TAU * 5.0 + 2.0 * sin(a * TAU));
  let h = pow(prof, 0.7) * 0.8 + yarn * 0.1 + (fib - 0.5) * 0.15;
  var col = L(0.66, 0.6, 0.46) * (0.6 + 0.4 * prof) * (0.85 + 0.3 * (fib - 0.5)) * (0.92 + 0.16 * yarn);
  let dirt = sstep(0.4, 0.8, fbm(uv, vec2f(3.0), 4, 2.0));
  col = mix(col, L(0.25, 0.22, 0.18), dirt * 0.5 * (1.0 - prof * 0.5));
  return emit(col, 1.0, h, 0.45 + 0.55 * prof, 0.95, 0.0);
}
`,

  tire: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let sv = fract(uv.y + 0.5) - 0.5;
  let v = abs(sv) * 2.0;
  let u = uv.x;
  let zig = 0.03 * abs(fract(u * 10.0) - 0.5) * 2.0;
  let g1 = sstep(0.035, 0.02, abs(v - 0.36 - zig));
  let g0 = sstep(0.03, 0.018, abs(v - zig * 0.5));
  let lat = sstep(0.06, 0.03, abs(fract(u * 10.0 + v * 1.2 * sign(sv)) - 0.5)) * step(0.4, v) * step(v, 0.8);
  let sipe = sstep(0.012, 0.005, abs(fract(u * 20.0 + v * 0.8) - 0.5)) * step(0.05, v) * step(v, 0.33);
  let groove = sat(max(max(g0, g1), max(lat, sipe * 0.6)));
  let side = sstep(0.84, 0.9, v);
  let rib = (0.5 + 0.5 * cos(v * TAU * 14.0)) * side;
  let fine = fbm(uv, vec2f(200.0, 120.0), 3, 1.0);
  let mid = fbm(uv, vec2f(10.0, 6.0), 4, 2.0);
  let h = (1.0 - groove) * (1.0 - side) * 0.8 + side * (0.35 + rib * 0.1) + (fine - 0.5) * 0.04;
  let dust = sstep(0.4, 0.75, fbm(uv, vec2f(4.0, 3.0), 5, 3.0));
  var col = vec3f(0.022) * (0.8 + 0.5 * (mid - 0.5));
  col = mix(col, L(0.22, 0.2, 0.17), dust * 0.25 + groove * (1.0 - side) * 0.2);
  return emit(col, 1.0, h, 1.0 - groove * 0.5 * (1.0 - side), 0.85 + (fine - 0.5) * 0.1 - side * 0.1, 0.0);
}
`,

  glass: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let d = U.uP.x;
  let big = fbm(uv, vec2f(2.0), 5, 1.0);
  let mid = fbm(uv, vec2f(12.0), 4, 2.0);
  let fine = fbm(uv, vec2f(200.0), 2, 3.0);
  var dust = sat(sstep(0.75 - 0.45 * d, 0.95 - 0.3 * d, big * 0.7 + mid * 0.3) + fine * 0.15 * d);
  let st2 = fbm(uv, vec2f(120.0, 3.0), 2, 5.0);
  let trail = sstep(0.62, 0.72, fbm(uv, vec2f(50.0, 1.0), 2, 4.0)) * sstep(0.3, 0.6, fbm(uv, vec2f(50.0, 2.0), 2, 6.0));
  let dv = vor(uv * 60.0, vec2f(60.0), 7.0);
  let drop = step(dv.z, 0.45) * sstep(0.32 * dv.w + 0.06, 0.0, dv.x);
  let dv2 = vor(uv * 150.0, vec2f(150.0), 8.0);
  let drop2 = step(dv2.z, 0.5) * sstep(0.3 * dv2.w + 0.05, 0.0, dv2.x);
  dust *= 1.0 - trail * 0.7;
  let col = mix(L(0.5, 0.6, 0.62) * 0.25, L(0.5, 0.47, 0.4), dust);
  let alpha = mix(0.16, 0.55 + 0.35 * d, dust) + drop * 0.08 + (st2 - 0.5) * 0.05 * d;
  let h = 0.3 + drop * 0.5 + drop2 * 0.15 + trail * 0.06 * st2;
  var r = mix(0.03, 0.55, dust);
  r = mix(r, 0.03, sat(drop * 2.0));
  return emit(col, alpha, h, 1.0, r, 0.0);
}
`,

  water: /* wgsl */`
fn surf(uv: vec2f) -> BakeOut {
  let a = fbm(uv, vec2f(6.0, 10.0), 4, 1.0);
  let b = fbm(uv + vec2f(0.3), vec2f(20.0, 30.0), 3, 2.0);
  return emit(L(0.1, 0.16, 0.18) * 0.5, 1.0, 0.5 + (a - 0.5) * 0.6 + (b - 0.5) * 0.2, 1.0, 0.06, 0.0);
}
`,
};

export function buildSurfaceBakeWGSL(fnName) {
  const body = SET_SHADERS_WGSL[fnName];
  if (!body) throw new Error(`surface-bake: unknown texture recipe "${fnName}"`);
  return BAKE_HEAD_WGSL + body + BAKE_TAIL_WGSL;
}

export const COPY_WGSL = FULLSCREEN_VERT_WGSL + /* wgsl */`
struct CopyUniforms {
  uSq: f32,
}

@group(0) @binding(0) var<uniform> U: CopyUniforms;
@group(0) @binding(1) var tA: texture_2d<f32>;
@group(0) @binding(2) var tASampler: sampler;

@fragment fn fs(in_: VOut) -> @location(0) vec4f {
  let t = textureSample(tA, tASampler, in_.vUv);
  return select(t, vec4f(t.rgb * t.rgb, t.a), U.uSq > 0.5);
}
`;

export const NORMAL_FROM_HEIGHT_WGSL = FULLSCREEN_VERT_WGSL + /* wgsl */`
struct NormalUniforms {
  uK: vec2f,
  uTexel: f32,
}

@group(0) @binding(0) var<uniform> U: NormalUniforms;
@group(0) @binding(1) var tH: texture_2d<f32>;
@group(0) @binding(2) var tHSampler: sampler;

fn H(uv: vec2f) -> f32 {
  let t = textureSample(tH, tHSampler, uv);
  return t.r + t.g / 255.0;
}

@fragment fn fs(in_: VOut) -> @location(0) vec4f {
  let e = vec2f(U.uTexel, 0.0);
  let l = H(in_.vUv - e.xy);
  let r = H(in_.vUv + e.xy);
  let d = H(in_.vUv - e.yx);
  let u = H(in_.vUv + e.yx);
  let ld = H(in_.vUv - e.xx);
  let rd = H(in_.vUv + vec2f(e.x, -e.x));
  let lu = H(in_.vUv + vec2f(-e.x, e.x));
  let ru = H(in_.vUv + e.xx);
  let gx = (r - l) * 0.5 + (ru + rd - lu - ld) * 0.25;
  let gy = (u - d) * 0.5 + (ru + lu - rd - ld) * 0.25;
  let n = normalize(vec3f(-gx * U.uK.x, -gy * U.uK.y, 1.0));
  return vec4f(n * 0.5 + vec3f(0.5), 1.0);
}
`;
