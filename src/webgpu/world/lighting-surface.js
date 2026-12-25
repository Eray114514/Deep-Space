// Only expand the material export hooks for a presented lighting MRT variant.
// Other variants retain the authored WGSL, where the hooks are ordinary comments.
export const lightingFormats = ['rg32uint', 'r32uint'];
export const lightingOutput = '@location(5) surface: vec2u, @location(6) environment: u32,';

export const surfaceCodec = /* wgsl */`
fn octEncode(n: vec3f) -> vec2f {
  let v = n / max(dot(abs(n),vec3f(1)),1e-8);
  return select(v.xy,(1.0-abs(v.yx))*select(vec2f(-1),vec2f(1),v.xy>=vec2f(0)),v.z<0.0)*0.5+0.5;
}
fn octDecode(encoded: vec2f) -> vec3f {
  let p = encoded*2.0-1.0;
  let v = vec3f(p,1.0-abs(p.x)-abs(p.y));
  return normalize(vec3f(v.xy+select(vec2f(1),vec2f(-1),v.xy>=vec2f(0))*max(-v.z,0.0),v.z));
}
fn packRadiance(c: vec3f) -> u32 {
  let m = clamp(ceil(max(max(c.r,c.g),c.b)*16.0),1.0,255.0);
  return pack4x8unorm(vec4f(c*16.0/m,m/255.0));
}
fn unpackRadiance(bits: u32) -> vec3f {
  let v=unpack4x8unorm(bits);
  return v.rgb*(v.a*255.0/16.0);
}`;

// What reads the record must know some surfaces for what they are (sky-share.js).
// Water goes on it as the least metallic of metals. A thing that was made and
// painted is a little more of one than that: worn paint is as rough as a leaf, and
// no light comes through it. A room has 254 of its 255 parts of cover: it is lit by
// its own lamps, and no cloud is ever before those.
export const ROOFED = 254;
export function lightingShader(source, water = false) {
  return surfaceCodec + /* wgsl */`
var<private> lightingMaterial: vec2u;
var<private> lightingEnvironment: u32;
fn exportMaterial(n: vec3f, roughness: f32, metalness: f32, albedo: vec3f) {
  lightingMaterial.x = pack4x8unorm(vec4f(octEncode(n),roughness,${water ? '1.0 / 255.0' : 'metalness'}));
  lightingMaterial.y = pack4x8unorm(vec4f(sqrt(clamp(albedo,vec3f(0),vec3f(1))),1));
}
fn exportMade(roofed: bool) {
  lightingMaterial.x = (lightingMaterial.x & 0x00ffffffu) | (max(lightingMaterial.x >> 24u,3u) << 24u);
  if (roofed) { lightingMaterial.y = (lightingMaterial.y & 0x00ffffffu) | (${ROOFED}u << 24u); }
}
fn coveredMaterial(alpha: f32) -> vec2u {
  let coverage = min(lightingMaterial.y >> 24u,u32(clamp(alpha,0.0,1.0)*255.0));
  return vec2u(lightingMaterial.x,(lightingMaterial.y & 0x00ffffffu) | (coverage << 24u));
}
fn localFillShare(position: vec3f) -> f32 {
  return ${water ? '0.0' : 'CameraPairData.jitter.z * (1.0-smoothstep(48.0,125.0,length(position)))'};
}
` + source.replace(/\/\/ @lighting (.*)/g, '$1');
}
