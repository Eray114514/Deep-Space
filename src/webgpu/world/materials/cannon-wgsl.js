// The ship's gun (src/cannon-fx.js): slugs, the fire at the muzzles, sparks, the flash where one
// strikes, the spot that goes on glowing, and the dust of the ground. One quad for each, laid
// over the way the thing goes while the shutter is open.
const layout = [['uNow', 'vec4f'], ['uSoil', 'vec4f']];
const code = /* wgsl */`
struct CannonUniforms { uNow: vec4f, uSoil: vec4f }
@group(2) @binding(0) var<uniform> U: CannonUniforms;
struct VOut {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,                            // pixels from the middle of the trace, along it and across
  @location(1) @interpolate(flat) shape: vec4f,      // half its length, radius, halo, all in pixels; share of its life gone
  @location(2) @interpolate(flat) look: vec4f,       // kind, lot, light, how much of it is there
}
@vertex fn vs(@location(0) corner: vec3f, @location(1) start: vec4f, @location(2) go: vec4f, @location(3) side: vec4f, @location(4) look: vec4f) -> VOut {
  var out: VOut;
  out.position = vec4f(0.0, 0.0, -2.0, 1.0);
  let t = U.uNow.x - start.w; let life = look.y; let kind = look.x;
  if (life <= 0.0 || t < 0.0 || t > life) { return out; }
  let old = t / life;
  var head = start.xyz + go.xyz * t;
  var tail = head;
  var size = go.w;
  var light = look.w;
  var glow = 0.0;
  let speed = length(go.xyz);
  if (kind < 0.5) {
    // out of its barrel and onto the line that the pilot looks along
    head += side.xyz * (1.0 - min(1.0, t / max(side.w, 0.001)));
    tail = head - go.xyz * min(t, 0.014);
    glow = 7.0 * size;
  } else if (kind < 1.5) {
    size *= 0.55 + 0.75 * sqrt(old);
    tail = head; head += side.xyz * size * (0.9 + 1.5 * old);
    light *= (1.0 - old) * (1.0 - old); glow = 2.1 * size;
  } else if (kind < 2.5) {
    let slow = 1.0 - 0.35 * old;
    head = start.xyz + go.xyz * t * slow; tail = head - go.xyz * 0.016;
    light *= (1.0 - old) * (1.0 - 0.5 * old);
  } else if (kind < 3.5) {
    size *= 0.5 + 0.9 * sqrt(old); light *= pow(1.0 - old, 2.5); glow = 2.6 * size;
  } else if (kind < 4.5) {
    light *= pow(1.0 - old, 1.7);
  } else {
    size *= 1.0 + side.w * (1.0 - exp(-2.2 * t)); head = start.xyz + go.xyz * (1.0 - exp(-1.7 * t)) / 1.7; tail = head;
    light *= pow(1.0 - old, 1.4) * smoothstep(0.0, 0.05, old);
  }
  let mv = object.modelViewMatrix;
  var a = (mv * vec4f(tail, 1.0)).xyz; var b = (mv * vec4f(head, 1.0)).xyz;
  if (a.z > -0.6 && b.z > -0.6) { return out; }
  // (what passes the eye is cut off there)
  if (a.z > -0.6) { a = mix(b, a, (b.z + 0.6) / (b.z - a.z)); } else if (b.z > -0.6) { b = mix(a, b, (a.z + 0.6) / (a.z - b.z)); }
  let screen = 0.5 * frame.viewport.zw; let whole = frame.viewport.w / 1080.0;
  let focal = vec2f(frame.projectionMatrix[0][0], frame.projectionMatrix[1][1]) * screen;
  let pa = a.xy / -a.z * focal; let pb = b.xy / -b.z * focal;
  let depth = -max(a.z, b.z);
  let along = pb - pa; let run = length(along);
  let dir = select(vec2f(1.0, 0.0), along / max(run, 0.0001), run > 0.01);
  let real = size * focal.y / depth;
  // No finer than the picture can hold; it pays for that in light, though not all of it.
  let least = select(select(0.8, 1.9, kind < 0.5), 0.0, kind > 4.5) * whole;
  let radius = max(real, least);
  light *= pow(real / radius, select(0.6, 0.12, kind < 0.5));
  // A whole string of them is one point from behind: they go out one by one, or they would hang there as a lamp.
  let off = select(1.0, 1.0 / (1.0 + depth * depth / 360000.0), kind < 0.5);
  light *= off;
  if (light < 0.01) { return out; }
  let halo = select(0.0, max(glow * focal.y / depth, 15.0 * whole * (0.3 + 0.7 * off)), glow > 0.0);
  let reach = radius + halo + 1.5;
  let edge = vec2f(corner.x * (0.5 * run + reach), corner.y * reach);
  let pixel = 0.5 * (pa + pb) + dir * edge.x + vec2f(-dir.y, dir.x) * edge.y;
  let clip = frame.projectionMatrix * vec4f(0.0, 0.0, -depth, 1.0);
  out.position = vec4f(pixel / screen * clip.w, clip.z, clip.w);
  out.at = edge; out.shape = vec4f(0.5 * run, radius, halo, old);
  // (from the seat a muzzle is beside one's head: its halo would flood the whole picture six times a second)
  out.look = vec4f(kind, look.z, light, select(smoothstep(0.6, 3.0, depth), smoothstep(6.0, 16.0, depth), kind > 0.5 && kind < 1.5));
  return out;
}
fn cHash(p: vec2f) -> f32 { var q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn cNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(cHash(i), cHash(i + vec2f(1.0, 0.0)), w.x), mix(cHash(i + vec2f(0.0, 1.0)), cHash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
// The colour of something that hot, 0 for a dull red and 1 for white.
fn heat(h: f32) -> vec3f { return vec3f(1.0, 0.16 + 0.72 * h * (0.55 + 0.45 * h), 0.02 + 0.70 * h * h * h); }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let kind = in.look.x; let lot = in.look.y; let old = in.shape.w;
  let over = max(0.0, abs(in.at.x) - in.shape.x);
  let d = length(vec2f(over, in.at.y)); let r = d / in.shape.y;
  let s = clamp(in.at.x / max(in.shape.x, 0.5), -1.0, 1.0);        // -1 where it was, 1 where it is
  let gain = U.uNow.y * in.look.z;
  if (kind < 0.5) {
    let now = mix(1.0, 0.10 + 0.90 * pow(0.5 + 0.5 * s, 1.6), smoothstep(1.0, 4.0, in.shape.x / in.shape.y));
    let core = exp(-r * r * 1.9 / (0.25 + 0.75 * now)) * now;
    let fall = d / max(in.shape.z, 1.0);
    let halo = exp(-4.6 * fall) * (1.0 - smoothstep(0.6, 1.0, fall)) * now;
    return vec4f((heat(0.94) * core * 46.0 + heat(0.42) * halo * 2.6) * gain * in.look.w, 0.0);
  }
  if (kind < 1.5) {
    // fire that leaves a slit: a hard root, and tongues that are torn off it
    let p = vec2f(in.at.x + in.shape.x, in.at.y) / in.shape.y;
    let torn = cNoise(p * vec2f(1.5, 3.1) + vec2f(-7.0 * old, lot * 91.0)) * 0.62 + cNoise(p * vec2f(3.9, 7.3) + vec2f(-12.0 * old, lot * 37.0)) * 0.38;
    let body = exp(-r * r * 2.1) * smoothstep(0.16, 0.74, torn + 0.42 * exp(-r * r * 3.0));
    let fall = d / (in.shape.y + in.shape.z);
    let halo = exp(-5.0 * fall) * (1.0 - smoothstep(0.55, 1.0, fall));
    return vec4f((heat(0.35 + 0.6 * body) * body * 24.0 + heat(0.34) * halo * 1.5) * gain * in.look.w, 0.0);
  }
  if (kind < 2.5) {
    let now = 0.5 + 0.5 * s;
    let line = exp(-r * r * 1.7) * (0.12 + 0.88 * now * now);
    return vec4f(heat(clamp(0.95 - 1.15 * old, 0.0, 1.0)) * line * 22.0 * gain * in.look.w, 0.0);
  }
  if (kind < 3.5) {
    let a = atan2(in.at.y, in.at.x);
    // (uneven all round: a burst, no star)
    let ragged = 0.72 + 0.55 * cNoise(vec2f(a * 2.3 + lot * 40.0, lot * 77.0)) * cNoise(vec2f(a * 5.9 + 9.0, lot * 31.0)) * 2.0;
    let q = r / ragged; let core = exp(-q * q * 2.4);
    let fall = d / (in.shape.y + in.shape.z); let halo = exp(-5.2 * fall) * (1.0 - smoothstep(0.55, 1.0, fall));
    return vec4f((heat(0.45 + 0.5 * core) * core * 40.0 + heat(0.36) * halo * 2.6) * gain * in.look.w, 0.0);
  }
  let p = in.at / in.shape.y; let warp = vec2f(cNoise(p * 2.1 + lot * 50.0), cNoise(p * 2.1 + lot * 50.0 + 19.0)) - 0.5;
  let q = p + warp * 0.9; let round_ = saturate(1.0 - dot(p, p));
  let grain = cNoise(q * 3.1 + lot * 90.0) * 0.55 + cNoise(q * 7.7 + lot * 13.0) * 0.45;
  if (kind < 4.5) {
    let hot = round_ * round_ * smoothstep(0.20 + 0.45 * old, 0.85, grain + 0.30 * round_);
    return vec4f(heat(clamp(0.72 - 0.85 * old + 0.2 * grain, 0.0, 1.0)) * hot * 7.0 * gain * in.look.w, 0.0);
  }
  let cover = (1.0 - exp(-2.2 * in.look.z * round_ * round_ * smoothstep(0.18, 0.80, grain + 0.18 * round_))) * in.look.w;
  return vec4f(U.uSoil.rgb * (0.72 + 0.5 * grain) * cover, cover);
}
`;

export function portShipCannon(material) {
  material.userData.wgslWorld = {
    code, layout, uniforms: material.uniforms, castShadow: false, phase: 'transparent',
    attributes: [['position', 'vec3f'], ['aFrom', 'vec4f'], ['aGo', 'vec4f'], ['aSide', 'vec4f'], ['aLook', 'vec4f']],
    state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied' },
  };
  return material;
}
