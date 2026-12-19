// Both backends run the same particle trajectory twice: first as a falling
// drop, then as the impact of that drop. All distances are tangent metres.
import { toGLSL } from '../halcyon/ship/exhaust-shader.js';

export const rainLayout = [
  ['uTime', 'f32'], ['uRain', 'f32'], ['uOffset', 'vec3f'],
  ['uSunDir', 'vec3f'], ['uSunCol', 'vec3f'], ['uAmb', 'vec3f'],
  ['uGround', 'array<vec4f, 13>'], ['uGroundSpan', 'f32'], ['uGroundValid', 'f32'],
  ['uPix', 'f32'], ['uVel', 'vec3f'], ['uDrift', 'vec3f'], ['uEyeVel', 'vec3f'],
  ['uToHull', 'mat4x4f'], ['uHull', 'f32'], ['uResidue', 'f32'], ['uLeaf', 'f32'],
];

const motion = /* wgsl */`
fn cell(i: i32) -> f32 { return U.uGround[i / 4][i - (i / 4) * 4]; }
fn floorAt(x: vec2f) -> f32 {
  if (U.uGroundValid < 0.5 || max(abs(x.x),abs(x.y)) >= U.uGroundSpan) { return -100.0; }
  let g: vec2f = clamp(x * (3.0 / U.uGroundSpan) + vec2f(3.0), vec2f(0.0), vec2f(5.999));
  let f: vec2f = fract(g);
  let i: i32 = i32(g.x) + 7 * i32(g.y);
  return mix(mix(cell(i),cell(i+1),f.x),mix(cell(i+7),cell(i+8),f.x),f.y);
}
fn roof(p: vec3f) -> f32 {
  if (max(abs(p.x),abs(p.z)) >= 24.0) { return -128.0; }
  let x: i32 = i32(p.x * 4.0 + 96.0);
  return textureLoad(uRoof,vec2i(x / 4,i32(p.z * 4.0 + 96.0)),0)[x - (x / 4) * 4];
}
fn rainPoint(seed: vec4f, corner: vec2f, splash: bool) -> vec4f {
  // The chase camera sits outside the near rain cell. Sample the same hull
  // map in body space for spray and edge drips beyond that cell.
  if (splash && U.uHull > 0.5 && seed.z < 0.27) {
    let a: vec3f = vec3f((seed.x - 0.5) * 45.0,0.0,(seed.y - 0.5) * 36.0);
    let h: f32 = roof(a);
    if (h < -100.0 || U.uHull > 1.5) { return vec4f(0.0); }
    let lip: bool = roof(a + vec3f(sign(a.x) * 0.29,0.0,0.16)) < h - 1.3;
    if (seed.w > U.uRain && (!lip || seed.w > U.uResidue * 0.63)) { return vec4f(0.0); }
    let age: f32 = fract(seed.z * 326.7 + U.uTime * (1.7 + seed.w));
    let s: f32 = age * 3.14159;
    var pt: vec3f = vec3f(a.x,h + 0.015,a.z);
    if (lip) {
      pt += vec3f(sign(a.x) * 0.32,-1.23 * age * age,0.19);
    } else {
      if (age > 0.35) { return vec4f(0.0); }
      pt += vec3f(0.0,0.08,0.04) * sin(s / 0.35);
    }
    let o: vec3f = (vec4f(pt - U.uToHull[3].xyz,0.0) * U.uToHull).xyz;
    let axis: vec3f = normalize(vec3f(o.z,0.0,-o.x) + vec3f(0.0001));
    let r: f32 = min(0.32,0.1 + length(o) * 0.004);
    let plume: vec3f = axis * corner.x + vec3f(0.0,corner.y * 0.75,0.0);
    return vec4f(o + r * plume,(1.0 - age) * 0.76);
  }
  if (U.uRain < 0.005) { return vec4f(0.0); }
  let size: f32 = seed.w * seed.w;
  var span: f32 = 12.0;
  if (fract(seed.z * 47.1) > 0.56) { span = 36.0; }
  let box: vec3f = vec3f(span,18.0,span);
  let speed: f32 = 5.3 + 4.6 * seed.w;
  let vel: vec3f = vec3f(U.uVel.x,-speed,U.uVel.z);
  let t: f32 = U.uTime + seed.y * 11.0;
  let raw: vec3f = vec3f(seed.x,seed.z,fract(seed.y * 13.41)) * box
    + U.uDrift - vec3f(0.0,speed * t,0.0) - U.uOffset;
  let p: vec3f = (fract(raw / box + vec3f(0.5)) - vec3f(0.5)) * box;
  let d: f32 = length(p);
  let strength: f32 = fract(seed.x * 31.7 + seed.z * 57.39 + seed.w * 7.3);
  let gust: f32 = 0.87 + 0.13 * sin(dot(p.xz + U.uOffset.xz - U.uDrift.xz,vec2f(0.51,0.86)));
  if (strength > U.uRain * gust * (1.0 - U.uLeaf * 0.73)) { return vec4f(0.0); }
  var hit: f32 = (floorAt(p.xz) - p.y) / speed;
  if (hit > -0.15 && hit < 0.4) {
    hit = (floorAt(p.xz - vel.xz * hit) - p.y) / speed;
  }
  var onHull: f32 = 0.0;
  if (U.uHull > 0.5) {
    let q: vec3f = (U.uToHull * vec4f(p,1.0)).xyz;
    let v: vec3f = (U.uToHull * vec4f(vel,0.0)).xyz;
    let h: f32 = roof(q);
    let elapsed: f32 = (h - q.y) / max(2.0,-v.y);
    if (h > q.y && elapsed > hit) {
      hit = elapsed;
      onHull = 1.0;
    }
    if (h < q.y && q.y < 3.5 && roof(q - v * ((3.5 - q.y) / max(2.0,-v.y))) > 3.5) {
      return vec4f(0.0);
    }
  }
  let jitter: f32 = fract(seed.y * 77.74);
  let farFade: f32 = 1.0 - smoothstep(span * 0.34,span * 0.50,d);
  if (splash) {
    if (onHull > 0.5 && U.uHull > 1.5) { return vec4f(0.0); }
    let life: f32 = hit / (0.065 + 0.122 * size);
    if (life < 0.0 || life >= 1.0) { return vec4f(0.0); }
    let origin: vec3f = p - vel * hit;
    let side: vec3f = normalize(vec3f(origin.z,0.0,-origin.x) + vec3f(0.0001));
    let radius: f32 = (0.031 + 0.070 * size) * (0.44 + 1.20 * life);
    let height: f32 = (0.016 + 0.066 * size) * (0.38 + sin(life * 3.14159));
    let wp: vec3f = origin + side * (corner.x * radius * 2.0)
      + vec3f(0.0,0.008 + height * corner.y,0.0);
    return vec4f(wp,farFade * (1.0 - life) * (0.72 + onHull * 0.24));
  }
  if (hit >= 0.0) { return vec4f(0.0); }
  let rel: vec3f = vel - U.uEyeVel;
  let axis: vec3f = normalize(rel + vec3f(0.0001));
  let side: vec3f = normalize(cross(axis,p + vec3f(0.0001)));
  let shutter: f32 = min(0.005 + 0.009 * jitter,0.17 / max(length(rel),1.0));
  let len: f32 = min(0.023 * d + 0.018,shutter * length(rel) + 0.004);
  let w0: f32 = 0.0024 + 0.0038 * size;
  let width: f32 = max(w0, d * U.uPix * 1.83);
  let wp: vec3f = p - axis * (len * (1.0 - corner.y)) + side * (width * corner.x);
  let opacity: f32 = smoothstep(0.31,1.35,d) * farFade * (w0 / width)
    * (0.39 + 0.58 * jitter) * (1.0 - smoothstep(65.0,340.0,length(rel)) * 0.76);
  return vec4f(wp,opacity);
}
fn rainColor(p: vec3f, splash: bool) -> vec3f {
  let c: f32 = dot(p / max(length(p),0.001), U.uSunDir);
  let beam: f32 = 0.011 + 0.093 * pow(max(0.0,c),8.0);
  var col: vec3f = U.uAmb * 2.22 + U.uSunCol * (beam + 0.072);
  if (splash) { col *= 1.9; }
  return col;
}
`;

const profile = /* wgsl */`
fn rainProfile(uv: vec2f, splash: bool) -> f32 {
  let x: f32 = uv.x * 2.0;
  let y: f32 = uv.y;
  if (splash) {
    let arc: f32 = min(length(vec2f(x + 0.45, y - 0.44)),length(vec2f(x - 0.31, y - 0.23)));
    let fleck: f32 = 0.58 + 0.42 * cos(x * 13.0 + y * 8.0);
    return (1.0 - smoothstep(0.005,0.25,arc)) * fleck * (1.0 - smoothstep(0.48,1.0,y))
      + 0.44 * (1.0 - smoothstep(0.0,0.46,length(vec2f(x,2.1*y))));
  }
  let core: f32 = 1.0 - smoothstep(0.0,1.0,abs(x));
  return core * smoothstep(0.0,0.64,y) * (1.0 - smoothstep(0.8,1.0,y));
}
`;

export function rainWGSL(splash) {
  return `struct RainUniforms {
${rainLayout.map(([k,t]) => '  ' + k + ': ' + t + ',').join('\n')}
}
@group(2) @binding(0) var<uniform> U: RainUniforms;
@group(2) @binding(1) var uRoof: texture_2d<f32>;
struct RainVertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  @location(1) uv: vec2f,
}
${motion}
${profile}
@vertex fn vs(@location(0) position: vec3f, @location(1) seed: vec4f) -> RainVertex {
  var out: RainVertex;
  let pt = rainPoint(seed,position.xy,${splash});
  out.position = select(frame.projectionMatrix * object.modelViewMatrix * vec4f(pt.xyz,1.0),
    vec4f(2.0,2.0,2.0,1.0),pt.w <= 0.0);
  out.uv = position.xy;
  out.color = vec4f(rainColor(pt.xyz,${splash}),pt.w);
  return out;
}
@fragment fn fs(i: RainVertex) -> @location(0) vec4f {
  return vec4f(i.color.rgb,i.color.a * rainProfile(i.uv,${splash}));
}`;
}

export function rainGLSL(splash) {
  const varying = 'varying vec4 vRain; varying vec2 vRainUV;';
  return {
    vertexShader: `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec4 uGround[13];
uniform vec3 uOffset, uSunDir, uSunCol, uAmb, uVel, uDrift, uEyeVel;
uniform float uTime, uRain, uGroundSpan, uGroundValid, uPix, uHull, uResidue, uLeaf;
uniform highp sampler2D uRoof;
uniform mat4 uToHull;
attribute vec4 aSeed;
${varying}
${toGLSL(motion).replace('textureLoad(', 'texelFetch(').replace('vec2i(', 'ivec2(')}
void main(){
  vec4 pt = rainPoint(aSeed,position.xy,${splash});
  vRainUV = position.xy;
  vRain = vec4(rainColor(pt.xyz,${splash}),pt.w);
  gl_Position = pt.w <= 0.0 ? vec4(2.0,2.0,2.0,1.0) : projectionMatrix * modelViewMatrix * vec4(pt.xyz,1.0);
  #include <logdepthbuf_vertex>
}`,
    fragmentShader: `
#include <logdepthbuf_pars_fragment>
${varying}
${toGLSL(profile)}
void main(){
  #include <logdepthbuf_fragment>
  gl_FragColor = vec4(vRain.rgb,vRain.a * rainProfile(vRainUV,${splash}));
}`,
  };
}
