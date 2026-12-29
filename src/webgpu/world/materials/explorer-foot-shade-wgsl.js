// The dark round the soles of the explorer (src/surface/explorer/foot-shade.js).
const code = /* wgsl */`
struct ShadeUniforms { uDark: f32 }
@group(2) @binding(0) var<uniform> U: ShadeUniforms;
struct SOut { @builtin(position) position: vec4f, @location(0) v: vec3f }
@vertex fn vs(@location(0) position: vec3f, @location(1) aPlan: vec3f) -> SOut {
  var out: SOut;
  let world = (object.modelMatrix * vec4f(position, 1.0)).xyz;
  // a little nearer the eye along its own ray, clear of the grain of the ground
  out.position = frame.projectionMatrix * frame.viewMatrix * vec4f(mix(world, frame.cameraPosition, 0.004), 1.0);
  out.v = aPlan;
  return out;
}
fn soft(d: vec2f, blur: f32) -> f32 { let r = length(max(d, vec2f(0.0))) / blur; return exp(-r * r); }
@fragment fn fs(in: SOut) -> @location(0) vec4f {
  let p = abs(in.v.xy);
  let sole = 0.62 * soft(p - vec2f(0.030, 0.118), 0.040);
  let wide = 0.36 * soft(p - vec2f(0.020, 0.080), 0.150);
  // (and nothing of it where the sheet ends)
  let rim = smoothstep(0.0, 0.14, min(0.44 - p.x, 0.52 - p.y));
  return vec4f(0.0, 0.0, 0.0, saturate((1.0 - (1.0 - sole) * (1.0 - wide)) * in.v.z * U.uDark * rim));
}
`;

export function portExplorerFootShade(material) {
  material.userData.wgslWorld = {
    code, layout: [['uDark', 'f32']], uniforms: material.uniforms, attributes: [['position'], ['aPlan']], textures: [],
    phase: 'transparent', state: { depthTest: true, depthWrite: false, cullMode: 'none', blend: 'premultiplied', decal: true }, castShadow: false,
  };
}
