// Both backends run the same particle trajectory twice: first as a falling
// drop, then as the impact of that drop. All distances are tangent metres.
import { toGLSL } from '../halcyon/ship/exhaust-shader.js';
import { DROP_FALL_SPEED } from './wind.js';

export const rainLayout = [
  ['uTime', 'f32'], ['uRain', 'f32'], ['uOffset', 'vec3f'],
  ['uSunDir', 'vec3f'], ['uSunCol', 'vec3f'], ['uAmb', 'vec3f'],
  ['uGround', 'array<vec4f, 13>'], ['uGroundSpan', 'f32'], ['uGroundValid', 'f32'],
  ['uPix', 'f32'], ['uVel', 'vec3f'], ['uDrift', 'vec3f'], ['uEyeVel', 'vec3f'],
  ['uToHull', 'mat4x4f'], ['uHull', 'f32'], ['uResidue', 'f32'], ['uLeaf', 'f32'], ['uHasRocks', 'f32'],
];

const motion = /* wgsl */`
fn cell(i: i32) -> f32 { return U.uGround[i / 4][i - (i / 4) * 4]; }
fn floorAt(x: vec2f) -> f32 {
  if (U.uGroundValid < 0.5 || max(abs(x.x),abs(x.y)) >= U.uGroundSpan) { return -100.0; }
  let g: vec2f = clamp(x * (3.0 / U.uGroundSpan) + vec2f(3.0), vec2f(0.0), vec2f(5.999));
  let f: vec2f = fract(g);
  let i: i32 = i32(g.x) + 7 * i32(g.y);
  let base: f32 = mix(mix(cell(i),cell(i+1),f.x),mix(cell(i+7),cell(i+8),f.x),f.y);
  if (U.uHasRocks < 0.5) { return base; }
  let uv: vec2f = g * (64.0 / 6.0);
  let col: i32 = i32(uv.x);
  return max(base,textureLoad(uRocks,vec2i(col/4,i32(uv.y)),0)[col - (col/4)*4]);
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
    // Thin spray blows off the hull before the heavier runoff at its lip.
    var flight: f32 = 0.018 * corner.y;
    if (lip) { flight = 0.15 * age; }
    return vec4f(o + r * plume + U.uVel * (age * flight),(1.0 - age) * 0.76);
  }
  if (U.uRain < 0.005) { return vec4f(0.0); }
  let size: f32 = seed.w * seed.w;
  var span: f32 = 12.0;
  if (fract(seed.z * 47.1) > 0.56) { span = 36.0; }
  let box: vec3f = vec3f(span,18.0,span);
  let speed: f32 = ${DROP_FALL_SPEED} + 4.6 * (seed.w - 0.5);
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
    // As high as it is wide: a few beads thrown up, that fall back within the life.
    let radius: f32 = 0.022 + 0.045 * size;
    let spray: vec3f = vec3f(vel.x,0.0,vel.z) * (0.012 * life * corner.y);
    let wp: vec3f = origin + spray + side * (corner.x * radius * 2.0)
      + vec3f(0.0,0.004 + radius * corner.y,0.0);
    // (whole part: how far on it is, in 32nds, from 1; the rest: how much it shows)
    return vec4f(wp,1.0 + floor(life * 32.0) + min(0.99,farFade * (0.72 + onHull * 0.24)));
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
// One bead of a splash, from the middle of it up and out and down again. Never
// less than a pixel wide, and the fainter for it.
fn bead(q: vec2f, seed: f32, life: f32, px: f32) -> f32 {
  let way: f32 = (fract(seed * 17.31) * 2.0 - 1.0) * (0.12 + 0.80 * life);
  let up: f32 = (0.35 + 0.60 * fract(seed * 43.73)) * 4.0 * life * (1.0 - life);
  let r0: f32 = 0.030 + 0.035 * fract(seed * 91.17);
  let r: f32 = max(r0,0.75 * px);
  return (r0 / r) * (1.0 - smoothstep(0.25,1.0,length(q - vec2f(way,up)) / r));
}
fn beads(uv: vec4f, life: f32, px: f32) -> f32 {
  let q: vec2f = vec2f(uv.x * 2.0,uv.y);
  let s: f32 = uv.z * 3.71 + uv.w;
  // the low rim the drop leaves where it went in
  let rim: f32 = length(vec2f(q.x,3.4 * q.y)) - (0.10 + 0.34 * life);
  let wide: f32 = max(0.045,px);
  let crown: f32 = 0.30 * (1.0 - life) * (0.045 / wide) * (1.0 - smoothstep(0.0,wide,abs(rim)));
  return crown + bead(q,s + 0.137,life,px) + bead(q,s + 0.291,life,px)
    + bead(q,s + 0.533,life,px) + bead(q,s + 0.719,life,px) + bead(q,s + 0.871,life,px);
}
fn rainProfile(uv: vec4f, splash: bool) -> f32 {
  let x: f32 = uv.x * 2.0;
  let y: f32 = uv.y;
  if (splash) {
    // Break the crown into independently sized jets and detached beads.
    // Use drop seeds so the highlights travel with the impact.
    let rim: f32 = abs(x + y * (uv.z - 0.5) * 0.5);
    let tip: f32 = 0.34 + 0.45 * mix(uv.z,uv.w,step(0.0,x));
    let edge: f32 = 0.1 + (0.53 + 0.32 * uv.w) * y;
    let jet: f32 = (1.0 - smoothstep(0.0,0.18,abs(rim - edge)))
      * (1.0 - smoothstep(0.06,tip * 0.82,y));
    let bead: f32 = length(vec2f(rim - edge,0.76 * (y - tip)));
    let base: f32 = 1.0 - smoothstep(0.0,0.61,length(vec2f(x,3.8*y)));
    return jet * 0.60 + base * 0.45 + 1.0 - smoothstep(0.008,0.115 + 0.044 * uv.z,bead);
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
@group(2) @binding(2) var uRocks: texture_2d<f32>;
struct RainVertex {
  @builtin(position) position: vec4f,
  @location(0) color: vec4f,
  @location(1) uv: vec4f,
}
${motion}
${profile}
@vertex fn vs(@location(0) position: vec3f, @location(1) seed: vec4f) -> RainVertex {
  var out: RainVertex;
  let pt = rainPoint(seed,position.xy,${splash});
  out.position = select(frame.projectionMatrix * object.modelViewMatrix * vec4f(pt.xyz,1.0),
    vec4f(2.0,2.0,2.0,1.0),pt.w <= 0.0);
  out.uv = vec4f(position.xy,seed.xy);
  out.color = vec4f(rainColor(pt.xyz,${splash}),pt.w);
  return out;
}
@fragment fn fs(i: RainVertex) -> @location(0) vec4f {
${splash ? `  let px = fwidth(i.uv.x) * 2.0;
  if (i.color.a >= 1.0) { return vec4f(i.color.rgb,fract(i.color.a) * beads(i.uv,(floor(i.color.a) - 0.5) / 32.0,px)); }
` : ''}  return vec4f(i.color.rgb,i.color.a * rainProfile(i.uv,${splash}));
}`;
}

export function rainGLSL(splash) {
  const varying = 'varying vec4 vRain; varying vec4 vRainUV;';
  return {
    vertexShader: `
#include <common>
#include <logdepthbuf_pars_vertex>
uniform vec4 uGround[13];
uniform vec3 uOffset, uSunDir, uSunCol, uAmb, uVel, uDrift, uEyeVel;
uniform float uTime, uRain, uGroundSpan, uGroundValid, uPix, uHull, uResidue, uLeaf;
uniform float uHasRocks;
uniform highp sampler2D uRoof, uRocks;
uniform mat4 uToHull;
attribute vec4 aSeed;
${varying}
${toGLSL(motion).replaceAll('textureLoad(', 'texelFetch(').replaceAll('vec2i(', 'ivec2(')}
void main(){
  vec4 pt = rainPoint(aSeed,position.xy,${splash});
  vRainUV = vec4(position.xy,aSeed.xy);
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
${splash ? `  float px = fwidth(vRainUV.x) * 2.0;
  if (vRain.a >= 1.0) { gl_FragColor = vec4(vRain.rgb,fract(vRain.a) * beads(vRainUV,(floor(vRain.a) - 0.5) / 32.0,px)); return; }
` : ''}  gl_FragColor = vec4(vRain.rgb,vRain.a * rainProfile(vRainUV,${splash}));
}`,
  };
}
