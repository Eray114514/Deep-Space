// Waves that come in to a shore. Over a bed that rises they slow to the root of its
// depth, crowd together, stand up and break: a white front, and behind it the web it
// leaves. What is left of each runs up the sand as a sheet with a white lip, and drains
// back. At the foot of a cliff there is no room for that: they are thrown back white.
//
// When a wave comes to a place goes by how deep it is there, not by how far it is to
// the sand. The depth is as even as the bed; a distance would have to be guessed from
// its slope, and every dent in that would tear the wave.
//
// Asks of the material: uDetailTex (r, g: noise; b: the net of dying foam), U.uTime,
// U.uOceanHeight, U.uOceanDetailOffsets, the way the swell runs in U.uOceanModes[0],
// and groundShore() for strandAt().
export const SURF_WGSL = /* wgsl */`
struct Strand { off: f32, fall: f32, toward: vec3f, faced: f32, beach: f32, cliff: f32 }
fn strandAt(here: vec3f, e: vec3f, n: vec3f, depth: f32, span: f32, px: vec3f, py: vec3f) -> Strand {
  var s: Strand; let rise = vec2f(groundShore(normalize(here + e * span), px, py).x, groundShore(normalize(here + n * span), px, py).x) + depth;
  let whole = max(length(rise), 1e-4); s.fall = whole / span; s.toward = (e * rise.x + n * rise.y) / whole; s.off = max(depth, 0.0) / max(s.fall, 0.003);
  s.faced = mix(0.45, 1.0, smoothstep(-0.6, 0.7, dot(s.toward, U.uOceanModes[0].xyz)));
  s.beach = smoothstep(0.003, 0.012, s.fall) * (1.0 - smoothstep(0.12, 0.32, s.fall)); s.cliff = smoothstep(0.10, 0.30, s.fall); return s;
}
// Two noises that go with the planet, so many times to two kilometres
fn surfNoise(rel: vec3f, times: f32, shift: vec2f, lod: f32) -> vec2f {
  let p = vec2f(dot(rel, vec3f(0.7072167951766756, 0.2030622481200356, -0.6772075959471138)), dot(rel, vec3f(-0.31894801570981374, 0.9108515432966781, 0.2619573044387812))) * 0.00052;
  return clamp((textureSampleLevel(uDetailTex, uDetailTexSampler, (p + U.uOceanDetailOffsets[4].xy) * times + shift, lod).rg - 0.5) * 2.4 + 0.5, vec2f(0.0), vec2f(1.0));
}
const SURF_BEAT = 7.5;
// (what a flat lets through is small: the rest has broken further out)
fn surfHigh(s: Strand) -> f32 { return clamp(0.5 * U.uOceanHeight, 0.25, 3.0) * s.faced * mix(0.40, 1.0, smoothstep(0.008, 0.045, s.fall)); }
// Which wave it is, and in the fraction how long ago it came through: wide are two noises of the coast
fn surfPhase(depth: f32, wide: vec2f) -> f32 {
  return U.uTime / SURF_BEAT + 2.4 * wide.x + 10.0 * sqrt(max(depth, 0.0) * 0.102 + 0.0004);
}
// No wave is as high all along: how much of it there is here
fn surfPart(wave: f32, rel: vec3f) -> f32 { return smoothstep(0.16, 0.62, surfNoise(rel, 17.0, vec2f(0.618, 0.382) * wave, 1.0).x); }
// How far the last of it is up the sand, in metres of height: it rushes up and drains slowly
fn surfRun(high: f32, wide: vec2f, near: f32) -> vec2f {
  let f = fract(surfPhase(0.0, wide)); let up = smoothstep(0.0, 0.26, f) * (1.0 - smoothstep(0.30, 1.0, f));
  return vec2f(high * (0.04 + (0.10 + 0.26 * near) * up), select(0.0, 1.0, f < 0.30) + 0.35 * (1.0 - smoothstep(0.30, 0.75, f)) * step(0.30, f));
}
fn surfWide(rel: vec3f) -> vec2f { return surfNoise(rel, 1.0, vec2f(0.13, 0.71), 5.0); }
fn surfLift(s: Strand, depth: f32, rel: vec3f, wide: vec2f) -> f32 {
  let high = surfHigh(s); let phase = surfPhase(depth, wide); let f = fract(phase); let wave = floor(phase);
  // (its face stands up over the last of the way, and its back runs out behind it)
  let front = smoothstep(0.90, 1.0, f); let part = mix(surfPart(wave, rel), surfPart(wave + 1.0, rel), front);
  let stands = min(0.62 * depth, high) * (1.0 - smoothstep(1.8 * high, 3.6 * high, depth)) * (0.35 + 0.65 * part) * (max(exp(-5.0 * f), front * front) - 0.16);
  let run = surfRun(high, wide, surfNoise(rel, 61.0, vec2f(0.0), 1.0).x);
  return s.beach * (stands + run.x * (1.0 - smoothstep(0.05, 0.5 * high + 0.1, depth))) + s.cliff * 0.42 * high * sin(6.2832 * surfPhase(0.0, wide)) * exp(-s.off * 0.11);
}
var<private> gSurfCover: f32 = 0.0;  // how much of a place is white, before the net of it is drawn
// How white it is: depth of the bed under still water, water how much stands over it now, px metres to a pixel, lace the net
fn surfFoam(s: Strand, depth: f32, water: f32, rel: vec3f, wide: vec2f, px: f32, lace: vec2f) -> f32 {
  let high = surfHigh(s); let fine = surfNoise(rel, 151.0, vec2f(0.3, 0.9), clamp(log2(px * 40.0), 2.0, 7.0)); let phase = surfPhase(depth, wide + vec2f(0.05 * (fine.x - 0.5), 0.0)); let f = fract(phase); let wave = floor(phase);
  let long_ = max(0.627 * sqrt(max(depth, 0.02)) / max(s.fall, 0.006), 0.8); let blur = smoothstep(0.12, 0.6, px / long_);
  let part = surfPart(wave, rel); let breaks = (1.0 - smoothstep(1.2 * high, 2.3 * high, depth)) * smoothstep(0.02, 0.10, depth);
  // the roller, as thick as it is high; what it has left; the lip of the sheet on the sand, and the web on that
  let thick = clamp((0.5 + 2.6 * high) * (0.5 + fine.y) / long_, 0.03, 0.5); let roll = 1.0 - smoothstep(0.55 * thick, thick, f); let trail = (0.30 + 0.38 * fine.y) * exp(-2.6 * f);
  // (its front tumbles over itself: a yard of it is torn, not cut)
  let front = smoothstep(0.0, clamp((0.25 + 0.8 * fine.x) / long_, 0.004, 0.25), f);
  let run = surfRun(high, wide, 0.5); let out_ = water / max(s.fall, 0.012);
  let lip = (1.0 - smoothstep(0.10, 0.22 + 0.5 * fine.x + px, out_)) * (0.25 + 0.75 * run.y); let sheet = (1.0 - smoothstep(0.03, 0.09 + 0.25 * high, water)) * (0.18 + 0.30 * run.y);
  var cover = s.beach * max(breaks * mix(max(roll * (0.35 + 0.65 * part), trail * part) * front, 0.34 * part, blur), max(lip * 0.95, sheet));
  // Thrown back from rock it is white where the waves come at it, and drifts off in tongues
  if (s.cliff > 0.0) {
    let tongue = surfNoise(rel, 13.0, vec2f(0.51, 0.23), clamp(log2(px * 3.4), 0.0, 5.0)); let bite = surfNoise(rel, 47.0, vec2f(0.77, 0.08), clamp(log2(px * 12.0), 0.0, 6.0));
    let swell_ = 0.5 + 0.5 * sin(6.2832 * (U.uTime / SURF_BEAT + 2.0 * wide.y + 1.3 * tongue.x) - 0.4 * s.off / max(high, 0.3));
    let force = mix(0.24, 1.0, smoothstep(0.12, 0.90, s.faced)) * smoothstep(0.24, 0.66, 0.55 * wide.x + 0.45 * tongue.y + 0.16 * swell_);
    let reach = (1.2 + 7.0 * high) * (0.12 + 2.2 * tongue.x * tongue.x + 0.9 * (bite.x - 0.5)) + 0.6; let far_ = s.off + 0.35 * px;
    let white_ = force * (0.96 * exp(-far_ / max(reach, 0.4)) + 0.30 * smoothstep(0.40, 0.75, bite.y) * exp(-far_ / (3.5 * max(reach, 0.4)))) + 0.70 * smoothstep(0.30, 0.62, tongue.y) * exp(-far_ / (0.5 + 0.35 * high));
    cover = max(cover, s.cliff * min(1.0, 2.0 * reach / max(px, 0.01)) * white_);
  }
  cover = clamp(cover, 0.0, 0.98); gSurfCover = cover;
  let net = mix(0.68 * lace.x + 0.32 * lace.y, lace.y, smoothstep(0.10, 0.5, px)); let edge = 0.07 + 0.5 * px;
  // (thick foam is lumpy: it stands in its own shade)
  let lumps = 0.66 + 0.34 * smoothstep(0.1, 0.9, 0.6 * lace.x + 0.4 * fine.y);
  return mix(smoothstep(1.0 - cover - edge, 1.0 - cover + edge, net) * (0.62 + 0.38 * cover) * lumps, cover * 0.80, smoothstep(0.22, 0.9, px)) * smoothstep(0.0, 0.08, cover);
}
`;
