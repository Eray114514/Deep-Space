// Drops, torn sheets and mist (src/water-spray.js). Each flies by itself: thrown once,
// held back by the air, and gone where it meets the water again.
export const waterSprayWGSL = /* wgsl */`
struct SprayUniforms { uSun: vec4f, uKey: vec4f, uSky: vec4f, uFall: vec4f }
@group(2) @binding(0) var<uniform> U: SprayUniforms;
struct SOut { @builtin(position) position: vec4f, @location(0) uv: vec2f, @location(1) @interpolate(flat) look: vec4f, @location(2) @interpolate(flat) shape: vec3f, @location(3) near: f32 }
@vertex fn vs(@location(0) position: vec3f, @location(1) aFrom: vec4f, @location(2) aGo: vec4f, @location(3) aLook: vec4f) -> SOut {
  var out: SOut; let age = U.uFall.w - aFrom.w; let kind = floor(aLook.z); let dice = fract(aLook.z);
  if (age < 0.0 || age >= aLook.x || aLook.x <= 0.0) { out.position = vec4f(0.0, 0.0, -2.0, 1.0); return out; }
  let k = aGo.w; let end = U.uFall.xyz / k * select(1.0, 0.03, kind > 1.5); let left = exp(-k * age); let u = age / aLook.x;
  let at = aFrom.xyz + end * age + (aGo.xyz - end) * ((1.0 - left) / k); let go = end + (aGo.xyz - end) * left;
  let mv = frame.viewMatrix * object.modelMatrix; let eye = (mv * vec4f(at, 1.0)).xyz; let v = (mv * vec4f(go, 0.0)).xyz;
  // The shutter is open for a hundredth of a second: a drop is as long as it flies in that
  let ray = normalize(eye); let across_ = v - ray * dot(v, ray); let quick = length(across_); let along = select(vec3f(0.0, 1.0, 0.0), across_ / max(quick, 1e-4), quick > 1e-3);
  let side = normalize(cross(along, ray)); var size = 0.5 * aLook.y; var long = size; var dense = aLook.w;
  let pixel = -eye.z * 2.0 / (frame.projectionMatrix[1][1] * frame.viewport.w);
  if (kind < 0.5) {
    long = size + 0.5 * quick * 0.010; let thin = max(size, 0.55 * pixel); dense *= size / thin; size = thin; long = max(long, thin);
  } else if (kind < 1.5) {
    // A sheet spreads as it flies, wears into threads and is gone before it is down
    size *= 1.0 + 2.4 * u; long = size * (1.0 + min(1.4, 0.22 * quick)); dense *= smoothstep(0.0, 0.06, u) * (1.0 - smoothstep(0.35, 0.95, u));
  } else {
    size *= 1.0 + 2.6 * sqrt(u); long = size; dense *= smoothstep(0.0, 0.08, u) * pow(1.0 - u, 1.6);
  }
  let world = eye + along * (position.y * long) + side * (position.x * size);
  out.position = frame.projectionMatrix * vec4f(world, 1.0); out.uv = position.xy; out.look = vec4f(kind, dice, dense, u); out.shape = vec3f(long / size, size / pixel, size); out.near = -eye.z;
  return out;
}
fn sprayHash(p: vec2f) -> f32 { var q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn sprayNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = p - i; let w = f * f * (3.0 - 2.0 * f);
  return mix(mix(sprayHash(i), sprayHash(i + vec2f(1.0, 0.0)), w.x), mix(sprayHash(i + vec2f(0.0, 1.0)), sprayHash(i + vec2f(1.0, 1.0)), w.x), w.y);
}
// Drops strewn over a plane in metres, one to a cell at the most: how much of the place one covers
fn strewn(at: vec2f, cell: f32, share: f32, long: f32) -> f32 {
  let g = at / vec2f(cell, cell * long); let i = floor(g); let h = sprayHash(i + 3.7); if (sprayHash(i + 57.1) > share) { return 0.0; }
  let wide = 0.13 + 0.27 * h * h; let d = (fract(g) - mix(vec2f(wide), vec2f(1.0 - wide), vec2f(sprayHash(i + 11.3), sprayHash(i + 91.9)))) / wide;
  return 1.0 - smoothstep(0.55, 1.0, length(d));
}
@fragment fn fs(in: SOut) -> @location(0) vec4f {
  let kind = in.look.x; let r = length(in.uv); if (r > 1.0) { discard; }
  var a = 0.0; var bump = vec2f(0.0); var clear_ = 1.0; let turn = in.look.y * 50.0;
  if (kind < 0.5) {
    // (seen large it is a bead of clear water, dark at its rim, with a gleam on it)
    let large = smoothstep(1.5, 5.0, in.shape.y); a = (1.0 - smoothstep(mix(0.55, 0.86, large), 1.0, r)) * mix(0.85, 0.16 + 0.55 * pow(r, 3.0) * saturate(0.6 - in.uv.y * 0.5), large); bump = in.uv; clear_ = 1.0 - 0.70 * large;
  }
  else if (kind < 1.5) {
    // Threads that tear into drops, no larger than drops are however large the whole of it is. What is
    // too fine to be seen one by one is a whiteness.
    let m = vec2f(in.uv.x, in.uv.y * in.shape.x); let q = m * 1.5 + turn; let bent = q + 0.8 * vec2f(sprayNoise(q * 1.9 + 7.0), sprayNoise(q * 1.9 + 19.0));
    let thick = smoothstep(0.26, 0.78, sprayNoise(bent)) * (1.0 - smoothstep(0.30, 1.0, r)); let step_ = in.shape.z / in.shape.y; let place = m * in.shape.z + turn; let long = 1.0 + 0.5 * in.shape.x;
    let fine = max(0.0075, 2.6 * step_); let large = max(0.019, 4.2 * step_);
    let drops = max(strewn(place, fine, thick * 0.85, long), strewn(place + 0.37, large, thick * 0.55, long));
    let thread = 1.0 - abs(2.0 * sprayNoise(bent * 2.1 + 41.0) - 1.0); let torn = smoothstep(0.90, 0.985, thread) * smoothstep(0.15, 0.5, thick) * (1.0 - smoothstep(0.08, 0.45, in.look.w));
    a = max(max(drops, 0.65 * torn), thick * thick * 0.20); bump = vec2f(sprayNoise(place * 60.0 + 3.0), sprayNoise(place * 60.0 + 31.0)) * 2.0 - 1.0;
  } else { let q = in.uv * 1.6 + turn; a = exp(-3.2 * r * r) * (1.0 - r) * (0.15 + 2.2 * sprayNoise(q * 1.7) * sprayNoise(q * 4.3 + 5.0) * sprayNoise(q * 11.0 + 9.0)); }
  a *= in.look.z * select(smoothstep(0.12, 0.45, in.near), smoothstep(0.35, 1.4, in.near), kind < 1.5); if (a < 0.004) { discard; }
  let right = vec3f(frame.viewMatrix[0].x, frame.viewMatrix[1].x, frame.viewMatrix[2].x); let up = vec3f(frame.viewMatrix[0].y, frame.viewMatrix[1].y, frame.viewMatrix[2].y); let back = vec3f(frame.viewMatrix[0].z, frame.viewMatrix[1].z, frame.viewMatrix[2].z);
  // Water throws light on, not back: it is brightest before the sun, and clear with a gleam on it from the other side
  let through = saturate(-dot(back, U.uSun.xyz)); let n = normalize(right * bump.x + up * bump.y + back * 0.7); let gleam = pow(saturate(dot(n, normalize(U.uSun.xyz + back))), select(24.0, 60.0, kind < 0.5));
  let milk = select(select(0.62, 0.80, kind > 0.5), 0.9, kind > 1.5) * clear_;
  let lit = U.uSky.rgb * vec3f(0.95, 1.0, 0.98) * milk + U.uKey.rgb * vec3f(0.95, 1.0, 0.98) * (0.26 * milk + 0.40 * milk * saturate(0.5 + 0.5 * dot(n, U.uSun.xyz)) + 1.6 * clear_ * pow(through, 5.0) + select(select(0.0, 0.45, kind < 1.5), 1.6 * clear_, kind < 0.5) * gleam);
  return vec4f(lit / 3.14159265 * a, a * select(0.72, 1.0, kind > 0.5));
}
`;
export function portWaterSpray(material) {
  material.userData.wgslWorld = {
    code: waterSprayWGSL, layout: ['uSun', 'uKey', 'uSky', 'uFall'].map((name) => [name, 'vec4f']), uniforms: material.uniforms,
    attributes: [['position'], ['aFrom'], ['aGo'], ['aLook']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}
