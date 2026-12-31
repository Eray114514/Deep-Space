import { DEPTH, REACH, ROCK_STREAKS, SIZES, SKEW, STREAKS } from './ring-rocks.js';
import { PROFILE_SIZE } from './ring-profile.js';

// The planet charts (sysview.js) still draw their small rings with this short formula.
export const RING_PROFILE_GLSL = /* glsl */`
float ringOpticalDensityAt(float u, float seed, vec2 gaps, float opticalDepth) {
  if (u <= 0.001 || u >= 0.999) return 0.0;
  float innerEdge = smoothstep(0.0, 0.045, u);
  float mainOuterEdge = 1.0 - smoothstep(0.905, 0.942, u);
  float crepe = smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.19, 0.24, u)) * 0.28;
  float bRing = smoothstep(0.17, 0.24, u) * (1.0 - smoothstep(gaps.x - 0.028, gaps.x - 0.004, u)) * 0.96;
  float aRing = smoothstep(gaps.x + 0.018, gaps.x + 0.048, u) * mainOuterEdge * 0.72;
  float df = (u - 0.968) / 0.0075;
  float fRing = exp(-df * df) * 0.58;

  float s1 = seed * 62.8318;
  float r1 = 0.5 + 0.5 * sin(u * 34.0 + s1);
  float r2 = 0.5 + 0.5 * sin(u * 89.0 - s1 * 1.73 + r1 * 1.4);
  float r3 = 0.5 + 0.5 * sin(u * 211.0 + s1 * 3.11);
  float r4 = 0.5 + 0.5 * sin(u * 467.0 - s1 * 2.07);
  float ringlets = 0.66 + 0.22 * r1 + 0.16 * r2 + 0.11 * r3 + 0.06 * r4;

  float d1 = (u - gaps.x) / 0.028;
  float cassiniGap = 1.0 - 0.95 * exp(-d1 * d1);
  float dh = (u - (gaps.x - 0.009)) / 0.0032;
  float huygensThread = exp(-dh * dh) * 0.42;

  float d2 = (u - gaps.y) / 0.0105;
  float enckeGap = 1.0 - 0.94 * exp(-d2 * d2);
  float dk = (u - 0.885) / 0.0042;
  float keelerGap = 1.0 - 0.82 * exp(-dk * dk);

  float density = (crepe + bRing + aRing) * ringlets * cassiniGap * enckeGap * keelerGap;
  density = max(density, huygensThread) + fRing;
  density *= innerEdge;
  return clamp(density * (0.48 + opticalDepth * 0.92), 0.0, 1.35);
}
`;

// All of the ring is worked out in the eye's own place in it: x outward from the
// planet, y along the ring's pole, z the way round, and the eye at (0, y, 0). The
// lattices of rocks and streaks are held as whole numbers beside a fraction, so a
// metre stays a metre thirty thousand kilometres from the middle.
export const RING_LAYOUT = [
  ['uSpan', 'vec4f'],        // inner radius, outer radius, planet's radius, 1 / width
  ['uEye', 'vec4f'],         // distance from the axis, height, cosine and sine of the way round
  ['uSlab', 'vec4f'],        // where across the ring the eye is (0..1), opacity, time, seed (whole)
  ['uSunA', 'vec4f'], ['uFluxA', 'vec4f'], ['uSunB', 'vec4f'], ['uFluxB', 'vec4f'], // direction, angular radius; light
  ['uShine', 'vec4f'],       // the planet's colour, strength of its air
  ['uMoved', 'vec4f'],       // the eye's way since the last frame
  ['uRim', 'vec4f'],         // colour of light that came through that air; 1 with the near haze, 0 without
  ['uStreak', `array<vec4f, ${STREAKS.length}>`], ['uStreakAt', `array<vec4i, ${STREAKS.length}>`],
  ['uCell', `array<vec4f, ${SIZES.length}>`], ['uCellAt', `array<vec4i, ${SIZES.length}>`],
];
export const ringUniforms = (name) => `struct ${name} {\n${RING_LAYOUT.map(([n, t]) => `  ${n}: ${t},`).join('\n')}\n}`;
export const RING_MAP = { binding: 1, uniform: 'ringMap', sampleType: 'unfilterable-float' };
export const MIST_REACH = 80000;   // nearer than this the ring is drawn from the box round the eye

const f = (v) => Number.isInteger(v) ? v + '.0' : String(v);
const table = (type, list) => `array<${type}, ${list.length}>(${list.join(', ')})`;

// The table of ring-profile.js, the streaks of ring-rocks.js.
export const ringPlaceWGSL = /* wgsl */`
const streakShare = ${table('f32', STREAKS.map(s => f(s.share)))};
fn ringStir(p: vec4u) -> vec4u {
  var v = p * 1664525u + 1013904223u;
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  v = v ^ (v >> vec4u(16u));
  v.x += v.y * v.w; v.y += v.z * v.x; v.z += v.x * v.y; v.w += v.y * v.z;
  return v;
}
fn ringPart(w: u32) -> f32 { return f32(w >> 8u) / 16777216.0; }

// Outward from the eye's distance, and the turn from its place, without losing the metres.
fn ringAway(p: vec3f) -> vec2f {
  let r0 = U.uEye.x;
  let r = length(vec2f(r0 + p.x, p.z));
  return vec2f((2.0 * r0 * p.x + p.x * p.x + p.z * p.z) / (r + r0), atan2(p.z, r0 + p.x));
}
fn ringRow(level: i32, x: i32) -> vec4f {
  let side = i32(${PROFILE_SIZE}) >> u32(level);
  return textureLoad(ringMap, vec2i(clamp(x, 0, side - 1), level), 0);
}
// Colour and optical depth across the ring, averaged over a stretch of it.
fn ringLane(u: f32, blur: f32) -> vec4f {
  if (u <= 0.0 || u >= 1.0) { return vec4f(0.0); }
  let level = clamp(log2(max(1.0, blur * ${f(PROFILE_SIZE)})), 0.0, 10.0);
  let low = i32(level);
  let x = u * f32(${PROFILE_SIZE} >> u32(low)) - 0.5;
  let i = i32(floor(x));
  let near = mix(ringRow(low, i), ringRow(low, i + 1), clamp(x - f32(i), 0.0, 1.0));
  if (level < 0.01) { return near; }
  let y = u * f32(${PROFILE_SIZE} >> u32(low + 1)) - 0.5;
  let j = i32(floor(y));
  return mix(near, mix(ringRow(low + 1, j), ringRow(low + 1, j + 1), clamp(y - f32(j), 0.0, 1.0)), level - f32(low));
}
fn ringCorner(k: i32, at: vec2i) -> vec2f {
  let s = U.uStreakAt[k];
  var p = at;
  if (p.y >= s.z) { p -= vec2i(s.w, s.z); } else if (p.y < 0) { p += vec2i(s.w, s.z); }
  let h = ringStir(vec4u(u32(p.x), u32(p.y), u32(977 + k), u32(U.uSlab.w)));
  return vec2f(ringPart(h.x), ringPart(h.y)) * 2.0 - 1.0;
}
// How crowded a streak is, -1 to 1, and which way it thickens: outward, along.
fn ringStreak(k: i32, away: vec2f, bend: vec2f) -> vec3f {
  let s = U.uStreak[k];
  let whole = U.uStreakAt[k];
  let p = vec2f(s.x + away.x * s.z + away.y * s.w, s.y + away.y * f32(whole.z) * 0.15915494309) + bend;
  let i = floor(p);
  let q = p - i;
  let u = q * q * (3.0 - 2.0 * q);
  let du = 6.0 * q * (1.0 - q);
  let c = whole.xy + vec2i(i);
  let ga = ringCorner(k, c);
  let gb = ringCorner(k, c + vec2i(1, 0));
  let gc = ringCorner(k, c + vec2i(0, 1));
  let gd = ringCorner(k, c + vec2i(1, 1));
  let a = dot(ga, q);
  let b = dot(gb, q - vec2f(1.0, 0.0));
  let d = dot(gc, q - vec2f(0.0, 1.0));
  let e = dot(gd, q - vec2f(1.0, 1.0));
  let all = a - b - d + e;
  return 1.7 * vec3f(a + u.x * (b - a) + u.y * (d - a) + u.x * u.y * all,
    ga + u.x * (gb - ga) + u.y * (gc - ga) + u.x * u.y * (ga - gb - gc + gd) + du * (u.yx * all + vec2f(b, d) - a));
}
`;

// One size of rock, exactly as RingRocks.at gives it.
export const ringRockWGSL = /* wgsl */`
const rockCell = ${table('vec4f', SIZES.map(s => `vec4f(${f(s.cell)}, ${f(s.small)}, ${f(Math.log(s.large / s.small))}, ${f(s.deep)})`))};
struct Rock {
  place: vec3f,
  radius: f32,
  lane: vec4f,
  chance: vec4u,
}
fn ringRock(level: i32, cell: vec2u) -> Rock {
  var rock: Rock;
  let s = rockCell[level];
  let at = U.uCell[level];
  let whole = U.uCellAt[level];
  let h = ringStir(vec4u(cell, u32(level), u32(U.uSlab.w)));
  var dj = i32(cell.y) - whole.y;
  if (dj * 2 > whole.z) { dj -= whole.z; } else if (dj * 2 < -whole.z) { dj += whole.z; }
  let away = vec2f((f32(i32(cell.x) - whole.x) - at.x + 0.08 + 0.84 * ringPart(h.x)) * s.x,
    (f32(dj) - at.y + 0.08 + 0.84 * ringPart(h.y)) * at.w);
  rock.lane = ringLane(U.uSlab.x + away.x * U.uSpan.w, 0.0);
  if (rock.lane.w < 0.002) { return rock; }
  var sum = 0.0;
  for (var k = 0; k < ${ROCK_STREAKS}; k++) { sum += streakShare[k] * ringStreak(k, away, vec2f(0.0)).x; }
  let crowd = (1.0 - exp(-rock.lane.w * 1.1)) * exp(1.1 * sum - 0.40);
  let grown = smoothstep(0.0, 0.12, crowd - ringPart(h.w) * 1.15);
  if (grown <= 0.0) { return rock; }
  rock.chance = ringStir(h);
  rock.radius = s.y * exp(s.z * pow(ringPart(h.z), ${f(SKEW)})) * grown;
  let half = sin(0.5 * away.y);
  let r = U.uEye.x + away.x;
  rock.place = vec3f(away.x - 2.0 * r * half * half,
    (ringPart(rock.chance.x) + ringPart(rock.chance.y) - 1.0) * s.w - U.uEye.y, r * sin(away.y));
  return rock;
}
`;

// What the ring does with light: what it lets through, what it sends on.
export const ringLightWGSL = /* wgsl */`
const slabDepth = ${f(DEPTH)};
// The planet's shadow, with a hem as wide as the sun is, and the red of its air in it.
fn ringShade(p: vec3f, sun: vec4f) -> vec4f {
  let q = vec3f(U.uEye.x + p.x, U.uEye.y + p.y, p.z);
  let behind = -dot(q, sun.xyz);
  if (behind <= 0.0) { return vec4f(1.0); }
  let radius = length(q + behind * sun.xyz) / U.uSpan.z;
  let soft = max(behind * sun.w / U.uSpan.z, 0.0012);
  let direct = smoothstep(1.0 - soft, 1.0 + soft + 0.004 * U.uShine.w, radius);
  let glow = U.uShine.w * exp(-abs(radius - 1.0) * 90.0) * (1.0 - direct);
  return vec4f(vec3f(direct) + U.uRim.rgb * glow * 0.10, direct);
}
// A cloud of rough balls, seen so far round from the sun (pi: from behind them).
fn ringPhase(cosine: f32) -> f32 {
  let c = clamp(cosine, -1.0, 1.0);
  let a = acos(c);
  return (sin(a) + (3.14159265 - a) * c) * 0.3183099 + 0.22 * exp(-a * 7.0);
}
// Ice dust throws light on, past itself.
fn ringForward(cosine: f32) -> f32 {
  return 0.20 / pow(max(0.02, 1.64 + 1.52 * cosine), 1.5) + 0.05;
}
// How a line of sight lies to both suns: the same all the way along it.
struct Aspect { a: vec2f, b: vec2f }
fn ringAspect(toEye: vec3f) -> Aspect {
  let a = dot(U.uSunA.xyz, toEye);
  var out: Aspect;
  out.a = vec2f(1.02 * ringPhase(a) + 0.03, ringForward(a));
  if (U.uFluxB.w > 0.001) { let b = dot(U.uSunB.xyz, toEye); out.b = vec2f(1.02 * ringPhase(b) + 0.03, ringForward(b)); }
  return out;
}
// Rough ice sends light back, the dust among it sends it on; thin sheets are mostly dust.
fn ringFace(aspect: vec2f, lane: vec4f, body: f32, dust: f32) -> vec3f {
  let fine = 0.055 + 0.57 * exp(-3.6 * lane.w);
  return lane.rgb * (aspect.x * body * (1.0 - 0.6 * fine))
    + mix(lane.rgb, vec3f(0.86, 0.82, 0.76), 0.55) * (aspect.y * dust * fine);
}
// The light that the planet's day side and the stars give everything.
fn ringAmbient(p: vec3f) -> vec3f {
  let q = vec3f(U.uEye.x + p.x, U.uEye.y + p.y, p.z);
  let far = length(q);
  let phase = 0.5 + 0.5 * dot(q, U.uSunA.xyz) / far;
  return U.uShine.rgb * (0.012 + 0.16 * phase * phase) * (U.uSpan.z * U.uSpan.z / (far * far)) * U.uFluxA.rgb
    + vec3f(0.0045, 0.0052, 0.0066);
}
// Of the ring's matter, how much is still a mist at this distance: nearer, the eye
// sees between the rocks, and beyond some tens of kilometres it does not.
fn ringMist(t: f32) -> f32 {
  let x = clamp(log(max(t, 1.0) / 2300.0) / 4.3, 0.0, 1.0);
  return 0.004 + 0.996 * x * x * (3.0 - 2.0 * x) * x * sqrt(x);
}
// The share of the sheet that lies above a height.
fn ringAbove(y: f32) -> f32 {
  let x = y / slabDepth;
  return 0.5 - 0.5 * sign(x) * (1.0 - exp(-1.24 * abs(x) - 0.62 * x * x));
}
fn ringSolid(y: f32) -> f32 { let x = y / slabDepth; return exp(-x * x) * 0.56418958 / slabDepth; }

// The sunlight left at a height in the sheet, of which only the mist shades.
fn ringReach(y: f32, tau: f32, mist: f32, sun: vec4f) -> f32 {
  let over = select(1.0 - ringAbove(y), ringAbove(y), sun.y > 0.0);
  return exp(-tau * (0.10 + 0.90 * mist) * over / max(abs(sun.y), 0.30));
}
// Haze between the eye and a place this side of the first rocks: colour and what is left of the view.
fn ringVeilTo(p: vec3f, lane: vec4f) -> vec4f {
  let t = length(p);
  let way = p / max(t, 0.001);
  let y0 = U.uEye.y;
  let y1 = y0 + p.y;
  let mean = select((ringAbove(y0) - ringAbove(y1)) / (y1 - y0), ringSolid(0.5 * (y0 + y1)), abs(y1 - y0) < 12.0);
  // (what lies before a rock may dull it, never hide it: it is the rocks that the sheet is made of)
  let thick = 0.95 * (1.0 - exp(-lane.w * abs(mean) * t * ringMist(t * 0.6)));
  let mist = ringMist(t);
  let y = mix(y0, y1, 0.6);
  let left = exp(-thick);
  let aspect = ringAspect(-way);
  var seen = lane.rgb * ringAmbient(p);
  let a = ringReach(y, lane.w, mist, U.uSunA);
  seen += U.uFluxA.rgb * ringShade(p, U.uSunA).rgb * ringFace(aspect.a, lane, a, a);
  if (U.uFluxB.w > 0.001) {
    let b = ringReach(y, lane.w, mist, U.uSunB);
    seen += U.uFluxB.rgb * ringShade(p, U.uSunB).rgb * ringFace(aspect.b, lane, b, b);
  }
  return vec4f(seen * (1.0 - left), left);
}
`;

// The sheet itself along one line of sight, whether the eye is a hundred thousand
// kilometres off or among the rocks: the same matter, and so no place where one
// picture of the ring gives way to another.
export const ringSheetWGSL = /* wgsl */`
struct Sheet {
  light: vec3f,
  cover: f32,
  range: f32,
}
struct Slice {
  light: vec3f,
  thick: f32,
}
// How far the picture blurs outward and along, for a pixel seen from t metres off.
fn ringBlur(way: vec3f, t: f32, slope: f32, pixel: f32) -> vec2f {
  let level = way.xz / max(length(way.xz), 0.0001);
  let wide = t * pixel;
  let long = wide / max(slope, 0.0004);
  return vec2f(abs(level.x) * long + abs(level.y) * wide, abs(level.y) * long + abs(level.x) * wide);
}
// How much matter lies here, and how far this side of it is turned to the sun.
fn ringCrowd(away: vec2f, blur: vec2f, last: i32) -> vec2f {
  var sum = 0.0;
  var lean = vec2f(0.0);
  var bend = vec2f(0.0);
  for (var k = 0; k < last; k++) {
    let s = U.uStreak[k];
    let long = f32(U.uStreakAt[k].z) * 0.15915494309 / U.uEye.x;
    let finest = max(blur.x * s.z, blur.y * long);
    if (finest > 1.3) { break; }
    let part = streakShare[k] * (1.0 - smoothstep(0.3, 1.3, finest));
    let n = ringStreak(k, away, bend);
    // (the rocks keep to the first ones, which must stay as RingRocks.streak has them)
    if (k >= ${ROCK_STREAKS - 1}) { bend = 0.24 * n.yz; }
    sum += part * n.x;
    lean += select(1.0, 0.5, k > 2) * part * vec2f(n.y, n.z * long / s.z);
  }
  let low = U.uSunA.xz * (1.0 - 0.6 * abs(U.uSunA.y));
  return vec2f(exp(1.45 * sum - 0.10), clamp(1.0 - 0.17 * dot(lean, low), 0.4, 1.8));
}
// The light of a whole crossing, the sun's way in and the way out to the eye both taken along it.
fn ringThrough(sun: vec4f, side: f32, thick: f32, tau: f32) -> f32 {
  // (seen from its dark side a thick lane holds back what a thin one lets by)
  let k = tau / max(abs(sun.y), select(0.17, 0.30, sun.y * side > 0.0));
  if (sun.y * side > 0.0) { return thick / (thick + k) * (1.0 - exp(-(thick + k))); }
  let x = thick - k;
  if (abs(x) < 0.001) { return thick * exp(-k); }
  return thick * (exp(-k) - exp(-thick)) / x;
}
fn ringCrossing(way: vec3f, t: f32, pixel: f32, aspect: Aspect) -> Sheet {
  var out: Sheet;
  out.range = t;
  let p = way * t;
  let away = ringAway(p);
  let u = U.uSlab.x + away.x * U.uSpan.w;
  if (u <= 0.0 || u >= 1.0) { return out; }
  let slope = max(abs(way.y), 0.0004);
  let blur = ringBlur(way, t, slope, pixel);
  let lane = ringLane(u, blur.x * U.uSpan.w);
  if (lane.w < 0.0004) { return out; }
  let crowd = ringCrowd(away, blur, ${STREAKS.length});
  let tau = lane.w * crowd.x;
  let mist = ringMist(t);
  let thick = min(tau * mist / max(slope, 0.012), 40.0);
  out.cover = 1.0 - exp(-thick);
  let side = sign(U.uEye.y);
  let sunk = tau * (0.10 + 0.90 * mist);
  let seen = vec4f(lane.rgb, tau);
  let shade = ringShade(p, U.uSunA);
  // The planet's light, and what the sheet's own bright side passes on inside it.
  out.light = lane.rgb * (ringAmbient(p) + 0.022 * (1.0 - exp(-2.0 * tau)) * shade.w * U.uFluxA.rgb) * out.cover
    + U.uFluxA.rgb * shade.rgb * crowd.y * ringFace(aspect.a, seen, ringThrough(U.uSunA, side, thick, sunk), ringThrough(U.uSunA, side, thick, 0.7 * sunk));
  if (U.uFluxB.w > 0.001) {
    out.light += U.uFluxB.rgb * ringShade(p, U.uSunB).rgb
      * ringFace(aspect.b, seen, ringThrough(U.uSunB, side, thick, sunk), ringThrough(U.uSunB, side, thick, 0.7 * sunk));
  }
  return out;
}
fn ringSlice(way: vec3f, t0: f32, t1: f32, slope: f32, aspect: Aspect) -> Slice {
  var out: Slice;
  let t = 0.5 * (t0 + t1);
  let y0 = U.uEye.y + way.y * t0;
  let y1 = U.uEye.y + way.y * t1;
  var share = ringSolid(0.5 * (y0 + y1)) * (t1 - t0);
  if (abs(y1 - y0) > 12.0) { share = abs(ringAbove(y0) - ringAbove(y1)) / slope; }
  let mist = ringMist(t);
  if (share * mist < 0.0002) { return out; }
  let p = way * t;
  let away = ringAway(p);
  let u = U.uSlab.x + away.x * U.uSpan.w;
  if (u <= 0.0 || u >= 1.0) { return out; }
  let lane = ringRow(0, i32(u * ${f(PROFILE_SIZE)}));
  let span = vec2f(0.30 * (t1 - t0)) * abs(way.xz);
  let tau = lane.w * ringCrowd(away, span, 3).x;
  out.thick = min(tau * share * mist, 40.0);
  let y = 0.5 * (y0 + y1);
  let seen = vec4f(lane.rgb, tau);
  let a = ringReach(y, tau, mist, U.uSunA);
  out.light = lane.rgb * ringAmbient(p) + U.uFluxA.rgb * ringShade(p, U.uSunA).rgb * ringFace(aspect.a, seen, a, a);
  if (U.uFluxB.w > 0.001) {
    let b = ringReach(y, tau, mist, U.uSunB);
    out.light += U.uFluxB.rgb * ringShade(p, U.uSunB).rgb * ringFace(aspect.b, seen, b, b);
  }
  return out;
}
fn ringSheet(way: vec3f, pixel: f32) -> Sheet {
  let y = U.uEye.y;
  let slope = select(way.y, 0.000001, abs(way.y) < 0.000001);
  let cross = -y / slope;
  let deep = 2.4 * slabDepth;
  let aspect = ringAspect(-way);
  var out: Sheet;
  let fromOutside = smoothstep(6.0 * slabDepth, 11.0 * slabDepth, abs(y));
  if (fromOutside > 0.0 && cross > 0.0) { out = ringCrossing(way, cross, pixel, aspect); }
  if (fromOutside >= 1.0) { return out; }
  // Among the rocks: a few slices of the way through, each longer than the last.
  let a = (-deep - y) / slope;
  let b = (deep - y) / slope;
  let start = max(min(a, b), 0.0);
  let stop = min(max(a, b), 300000.0);
  var near: Sheet;
  near.range = max(cross, 0.0);
  if (stop > max(start, 300.0)) {
    let first = max(start, 700.0);
    let ratio = pow(max(stop, first * 1.05) / first, 0.2);
    var left = 1.0;
    var reach = 0.0;
    var t0 = start;
    var t1 = first * ratio;
    for (var i = 0; i < 5; i++) {
      let slice = ringSlice(way, t0, min(t1, stop), abs(slope), aspect);
      let gone = left * (1.0 - exp(-slice.thick));
      near.light += slice.light * gone;
      reach += gone * 0.5 * (t0 + t1);
      left -= gone;
      if (left < 0.01) { break; }
      t0 = t1;
      t1 *= ratio;
    }
    near.cover = 1.0 - left;
    if (near.cover > 0.00001) { near.range = reach / near.cover; }
  }
  out.light = mix(near.light, out.light, fromOutside);
  out.cover = mix(near.cover, out.cover, fromOutside);
  out.range = mix(near.range, max(cross, 0.0), fromOutside);
  return out;
}
`;
