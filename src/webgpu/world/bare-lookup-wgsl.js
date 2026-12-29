// How a shader finds its texels among the pages of bare-pages.js. Reads the
// uniforms uBarePage (levels, radius, clock, texels to a pixel or 0 where there are none), uBareEye
// and uBareEyeCell (BarePages.look), and the maps uBareSlope, uBareTone, uBareTable.
import { PAGE, RIM, SLOT } from '../../landform/bare-page.js';

export const RING = 32;                           // pages of a level along each edge of a face the table can hold at once

export const BARE_LAYOUT = [['uBarePage', 'vec4f'], ['uBareEye', 'vec4f'], ['uBareEyeCell', 'vec4f']];

export const BARE_LOOKUP = /* wgsl */`
struct BareGround {
  slope: vec3f,      // rise a metre, along the ground
  tone: vec4f,       // brightness, bare rock, first and second material
  sky: f32,          // share of the sky the land round about leaves open
  near: vec4f, far: vec4f,   // sines of the horizon in eight directions, along the rows, columns and diagonals of the page
  row: vec3f, column: vec3f, // how far a direction runs along them
  whole: vec2i, rest: vec2f, face: i32,   // the place in texels of the finest level, whole ones and the rest
  du: vec3f, dv: vec3f,      // the way one such texel goes, about 1 long
  weight: f32,
}
struct BareTexels { slope: vec2f, tone: vec4f, a: vec4f, b: vec4f, age: f32 }

fn bareTurn(x: vec2f) -> vec2f {
  let a = abs(x); let high = a > vec2f(0.4142135623730950); let y = select(a, (a - 1.0) / (a + 1.0), high); let z = y * y;
  return sign(x) * (select(vec2f(0.0), vec2f(0.7853981633974483), high) + y + y * z * (((8.05374449538e-2 * z - 1.38776856032e-1) * z + 1.99777106478e-1) * z - 3.33329491539e-1));
}

// The page of one level at a point given in whole texels of the finest level and the rest.
fn bareTexels(level: i32, face: i32, whole: vec2i, rest: vec2f, dx: vec2f, dy: vec2f) -> BareTexels {
  let up = u32(i32(U.uBarePage.x) - 1 - level); let size = i32(${PAGE}u << up); let limit = vec2i(i32(1u << u32(level)) - 1);
  let c = clamp(vec2i(whole.x >> (up + ${Math.log2(PAGE)}u), whole.y >> (up + ${Math.log2(PAGE)}u)), vec2i(0), limit);
  let t = textureLoad(uBareTable, vec2i(face * ${RING} + (c.x & ${RING - 1}), level * ${RING} + (c.y & ${RING - 1})), 0).rg;
  if ((t.x & 1u) == 0u || (t.x >> 13u) != u32((c.x >> 5u) | ((c.y >> 5u) << 9u))) { return BareTexels(vec2f(0.0), vec4f(0.0), vec4f(0.0), vec4f(0.0), -1.0); }
  let slot = i32((t.x >> 1u) & 4095u); let wide = f32(textureDimensions(uBareSlope).x); let across_ = i32(wide) / ${SLOT}; let shrink = 1.0 / f32(1u << up);
  let p = clamp((vec2f(whole - c * size) + rest) * shrink, vec2f(-1.0), vec2f(${PAGE + 1}.0)); let uv = (vec2f(vec2i(slot % across_, slot / across_) * ${SLOT}) + ${RIM}.0 + p) / wide;
  let gx = dx * (shrink / wide); let gy = dy * (shrink / wide);
  return BareTexels(textureSampleGrad(uBareSlope, uBareSlopeSampler, uv, gx, gy).rg, textureSampleGrad(uBareTone, uBareToneSampler, uv, 0, gx, gy),
    textureSampleGrad(uBareTone, uBareToneSampler, uv, 1, gx, gy), textureSampleGrad(uBareTone, uBareToneSampler, uv, 2, gx, gy), clamp((U.uBarePage.z - f32(t.y) / 1000.0) / 0.35, 0.0, 1.0));
}
fn bareSine(x: vec4f) -> vec4f { let e = x * 2.0 - 1.0; return e * abs(e); }

// \`offset\` from the eye and \`d\` the direction from the middle of the world;
// \`px\` and \`py\` how far, in metres, the ground moves from this pixel to the next.
fn bareGround(offset: vec3f, d: vec3f, px: vec3f, py: vec3f) -> BareGround {
  var out: BareGround; out.weight = 0.0; out.sky = 1.0;
  let a = abs(d); var face = 0; var along: vec3f; var over: vec3f; var out_: vec3f;
  if (a.x >= a.y && a.x >= a.z) { face = select(1, 0, d.x > 0.0); let s = sign(d.x); out_ = vec3f(s, 0.0, 0.0); along = vec3f(0.0, 0.0, -s); over = vec3f(0.0, 1.0, 0.0); }
  else if (a.y >= a.z) { face = select(3, 2, d.y > 0.0); let s = sign(d.y); out_ = vec3f(0.0, s, 0.0); along = vec3f(1.0, 0.0, 0.0); over = vec3f(0.0, 0.0, -s); }
  else { face = select(5, 4, d.z > 0.0); let s = sign(d.z); out_ = vec3f(0.0, 0.0, s); along = vec3f(s, 0.0, 0.0); over = vec3f(0.0, 1.0, 0.0); }
  let w = dot(d, out_); let q = vec2f(dot(d, along), dot(d, over)) / w;
  out.row = (along - q.x * out_) / (1.0 + q.x * q.x); out.column = (over - q.y * out_) / (1.0 + q.y * q.y); if (U.uBarePage.w <= 0.0) { return out; }
  let up = normalize(d); let b1 = normalize(along - up * dot(up, along)); let b2 = cross(up, b1);
  let finest = ${PAGE}.0 * f32(1u << u32(U.uBarePage.x - 1.0)); var whole: vec2i; var rest: vec2f;
  if (f32(face) == U.uBareEye.x) {
    // counted from the eye: exact, and nothing is lost near it
    let o = dot(offset, out_); let e = U.uBareEye.yz; let step_ = (vec2f(dot(offset, along), dot(offset, over)) - e * o) / (U.uBareEye.w + o);
    let run = bareTurn(step_ / (1.0 + e * (e + step_))) * (0.6366197723675814 * finest) + U.uBareEyeCell.zw; let n = floor(run); whole = vec2i(U.uBareEyeCell.xy) + vec2i(n); rest = run - n;
  } else { let at = (bareTurn(q) * 0.6366197723675814 + 0.5) * finest; let n = floor(at); whole = vec2i(n); rest = at - n; }
  out.whole = whole; out.rest = rest; out.face = face; let lean = inverseSqrt(1.0 + dot(q, q));
  out.du = (along - up * dot(up, along)) * ((1.0 + q.x * q.x) * lean); out.dv = (over - up * dot(up, over)) * ((1.0 + q.y * q.y) * lean);
  // the pixel's footprint, in finest texels
  let k = 0.6366197723675814 * finest / ((1.0 + q * q) * w * U.uBarePage.y);
  let dx = (vec2f(dot(px, along), dot(px, over)) - q * dot(px, out_)) * k; let dy = (vec2f(dot(py, along), dot(py, over)) - q * dot(py, out_)) * k;
  let A = dot(dx, dx); let B = dot(dy, dy); let C = dot(dx, dy); let mean = 0.5 * (A + B); let spread = sqrt(max(0.0, mean * mean - A * B + C * C));
  let wide = sqrt(mean + spread); let thin = max(sqrt(max(mean - spread, 0.0)), wide / 4.0);
  let want = clamp(U.uBarePage.x - 1.0 - log2(max(thin, 1e-6)) + log2(U.uBarePage.w), 0.0, U.uBarePage.x); var level = min(i32(floor(want)), i32(U.uBarePage.x) - 1);
  var t = bareTexels(level, face, whole, rest, dx, dy); while (t.age < 0.0 && level > 0) { level--; t = bareTexels(level, face, whole, rest, dx, dy); }
  if (t.age < 0.0) { return out; }
  // each level comes in little by little over the whole way to the next: all at once, and the ground would clear and blur by turns as one flies down
  let ripe = t.age * select(1.0, fract(want), level == i32(floor(want)));
  if (ripe < 0.999 && level > 0) {
    let u = bareTexels(level - 1, face, whole, rest, dx, dy);
    if (u.age >= 0.0) { t.slope = mix(u.slope, t.slope, ripe); t.tone = mix(u.tone, t.tone, ripe); t.a = mix(u.a, t.a, ripe); t.b = mix(u.b, t.b, ripe); }
  }
  out.slope = b1 * t.slope.x + b2 * t.slope.y; out.tone = vec4f(t.tone.x * 2.0, t.tone.yzw); out.near = bareSine(t.a); out.far = bareSine(t.b);
  out.sky = 1.0 - 0.125 * (dot(max(out.near, vec4f(0.0)), vec4f(1.0)) + dot(max(out.far, vec4f(0.0)), vec4f(1.0))); out.weight = select(1.0, t.age, level == 0); return out;
}

fn bareHash(p: vec2i, key: i32) -> vec4f {
  var v = vec4u(vec2u(p), u32(key), 77u) * 1664525u + 1013904223u; v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v = v ^ (v >> vec4u(16u)); v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z; return vec4f(v >> vec4u(16u)) / 65536.0;
}

// How much of a star at direction \`sun\` clears the land round about.
fn bareSun(g: BareGround, up: vec3f, sun: vec3f, soft: f32) -> f32 {
  let turn = (atan2(dot(sun, g.column), dot(sun, g.row)) * 1.2732395447351628 + 8.0) % 8.0; let i = i32(floor(turn)) & 7; let j = (i + 1) & 7;
  let h = mix(select(g.far[i & 3], g.near[i & 3], i < 4), select(g.far[j & 3], g.near[j & 3], j < 4), fract(turn));
  return smoothstep(-soft, soft, dot(up, sun) - h);
}
`;
