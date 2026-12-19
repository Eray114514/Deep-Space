// Millimetre-scale water on the actual curved glazing. Keep the coordinate
// system in hull space even as the pilot looks around or leaves the seat.
export const paneWater = /* wgsl */`
fn paneHash(p: vec2f) -> f32 {
  let a: vec3f = fract(p.xyx * vec3f(0.1031,0.11369,0.13787));
  let b: vec3f = a + vec3f(dot(a,a.yzx + vec3f(19.19)));
  return fract((b.x + b.y) * b.z);
}
fn lensField(p: vec2f, count: f32, time: f32, wet: f32, slide: f32, px: f32) -> vec4f {
  let q: vec2f = p * count;
  let id: vec2f = floor(q);
  let seed: f32 = paneHash(id);
  let size: f32 = paneHash(id + vec2f(5.41,7.3));
  let age: f32 = fract(time * (0.36 + size * 0.49) + seed * 12.57);
  let amount: f32 = smoothstep(seed - 0.06,seed + 0.06,wet * 1.14)
    * smoothstep(0.0,0.08,age) * (1.0 - smoothstep(0.72,1.0,age));
  let rad: f32 = (0.049 + 0.131 * size * size) * (0.74 + age * 0.4) * sqrt(amount);
  let center: vec2f = vec2f(0.24 + 0.52 * fract(seed * 17.0),
    mix(0.22 + 0.56 * fract(seed * 27.1),0.18 + 0.66 * age * age,slide));
  let v: vec2f = fract(q) - center;
  let delta: vec2f = vec2f(v.x + slide * sin(v.y * 17.0 + seed * 8.0) * 0.016,v.y * (1.0 - 0.29 * slide));
  let aa: f32 = max(0.009,px * count * 0.44);
  let lens: f32 = amount * (1.0 - smoothstep(rad - aa,rad + aa,length(delta))) * min(1.0,rad / aa);
  let trail: f32 = slide * amount * (1.0 - smoothstep(0.003,0.028 + aa,abs(delta.x)))
    * smoothstep(-0.49,0.0,v.y) * smoothstep(0.0,0.19,fract(q.y)) * (1.0 - smoothstep(-0.02,0.0,v.y));
  return vec4f(delta / max(0.001,rad) * lens,lens,trail);
}
fn paneFilm(pos: vec3f, n: vec3f, px: f32, wet: vec4f, direction: vec3f) -> vec4f {
  let normal: vec3f = abs(n);
  // A fixed chart per pane keeps a curved normal from shearing a bead
  // into a long stripe. The front pane rises aft, the sides are upright.
  var p: vec2f = vec2f(pos.x,-0.69 * pos.y - 0.724 * pos.z);
  var side: f32 = 0.0;
  if (normal.x > 0.66) {
    side = 1.0;
    p = vec2f(pos.z,-pos.y);
  }
  let impact: f32 = wet.x * (0.56 + 0.44 * abs(dot(n,direction)));
  let runoff: f32 = smoothstep(0.14,0.8,impact);
  let flow: vec2f = normalize(vec2f(mix(direction.x,direction.z,side),-direction.y + 0.32 - 1.5 * direction.z) + vec2f(0.001));
  let uv: vec2f = vec2f(dot(p,vec2f(flow.y,-flow.x)),dot(p,flow));
  // Inside a streak, smaller beads merge into the moving front.
  let fixedDrops: vec4f = lensField(p,14.0,wet.z * 0.66,impact,0.0,px);
  let fine: vec4f = lensField(p + vec2f(5.7),39.0,wet.z,impact,0.0,px);
  let runs: vec4f = lensField(uv * vec2f(1.0,0.49),11.5,wet.z,runoff,1.0,px);
  return (fixedDrops + fine * 0.73) * (1.0 - min(1.0,runs.w + runs.z)) + runs;
}
`;
