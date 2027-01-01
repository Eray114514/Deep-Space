// What eyes see that have just been asleep (src/waking.js): the picture far out of focus and
// seen twice, too bright, between two lids so near that they have no edge. It comes after the
// glow of lamps, before the print, so that a lamp out of focus is a disc of its own light.
import * as THREE from 'three/webgpu';
import { WgslPass } from './wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from './common/depth-wgsl.js';

const LAYOUT = [['lids', 'vec4f'], ['lens', 'vec4f']];      // open, seconds, twice, light; blur (of the height), width / height, one pixel (of the height)
const head = (names) => `${wgslStructFromLayout('Eyes', LAYOUT)}
@group(0) @binding(0) var<uniform> U: Eyes;
${names.map((name, i) => `@group(0) @binding(${i * 2 + 1}) var ${name}: texture_2d<f32>;\n@group(0) @binding(${i * 2 + 2}) var ${name}S: sampler;`).join('\n')}
${fullscreenVsWGSL}
fn spiral(i: i32, n: f32, turn: f32) -> vec2f { let a = f32(i) * 2.399963 + turn; return sqrt((f32(i) + .5) / n) * vec2f(cos(a), sin(a)); }
`;
// A disc as wide as the lens is off, small and from few places; then those are smoothed out
const discCode = /* wgsl */`${head(['picture'])}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let wide = U.lens.x * vec2f(1.0 / U.lens.y, 1.0); let turn = 6.28318 * fract(52.9829189 * fract(dot(floor(in.pos.xy), vec2f(.06711056, .00583715)))); var sum = vec3f(0);
  for (var i = 0; i < 40; i++) { sum += min(textureSampleLevel(picture, pictureS, clamp(in.vUv + spiral(i, 40.0, turn) * wide, vec2f(.002), vec2f(.998)), 0.0).rgb, vec3f(40.0)); }
  return vec4f(sum / 40.0, 1.0);
}`;
const smoothCode = /* wgsl */`${head(['picture'])}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let d = max(U.lens.x * .22, U.lens.z * 4.0) * vec2f(1.0 / U.lens.y, 1.0); var sum = vec3f(0);
  for (var i = 0; i < 12; i++) { sum += textureSampleLevel(picture, pictureS, clamp(in.vUv + spiral(i, 12.0, .7) * d, vec2f(.002), vec2f(.998)), 0.0).rgb; }
  return vec4f(sum / 12.0, 1.0);
}`;
const eyeCode = /* wgsl */`${head(['picture', 'soft'])}
fn hash(n: f32) -> f32 { return fract(sin(n * 127.1) * 43758.5453); }
fn wave(x: f32) -> f32 { let i = floor(x); let f = fract(x); return mix(hash(i), hash(i + 1.0), f * f * (3.0 - 2.0 * f)); }
fn seen(at: vec2f, far: f32) -> vec3f {
  let uv = clamp(at, vec2f(.001), vec2f(.999)); var near = vec3f(0);
  if (far < 1.0) { let wide = U.lens.x * vec2f(1.0 / U.lens.y, 1.0); for (var i = 0; i < 10; i++) { near += textureSampleLevel(picture, pictureS, clamp(uv + spiral(i, 10.0, 0.0) * wide, vec2f(.001), vec2f(.999)), 0.0).rgb; } near *= .1; }
  return mix(near, textureSampleLevel(soft, softS, uv, 0.0).rgb, far);
}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  let open = U.lids.x; let p = vec2f(in.vUv.x * 2.0 - 1.0, 1.0 - in.vUv.y * 2.0); let far = smoothstep(.0012, .0055, U.lens.x);
  // (each eye goes its own way until the two agree)
  let apart = U.lids.z * vec2f(.021, .0052); var c = mix(seen(in.vUv + apart, far), seen(in.vUv - apart, far), .46);
  c *= U.lids.w;
  // the lids: where they meet, and how far each has gone from there
  let x2 = p.x * p.x; let meet = -.24 + .15 * x2; let above = meet + open * (1.50 - .46 * x2) - p.y; let below = p.y - (meet - open * (1.02 - .34 * x2));
  let depth = .07 + .27 * min(open, 1.0);
  let strand = (p.x + above * p.x * .30) * 27.0; let lash = .62 * pow(wave(strand), 1.6) + .38 * wave(strand * 2.3 + 7.0);
  let shade = (1.0 - smoothstep(.0, .21, above)) * lash * .55 * smoothstep(0.0, .12, open);
  let clear = smoothstep(-.35 * depth, depth, above) * smoothstep(-.35 * depth, .8 * depth, below) * (1.0 - shade * (1.0 - smoothstep(1.0, 1.3, open)));
  // light comes red through skin
  var about = vec3f(0); for (var i = 0; i < 6; i++) { about += textureSampleLevel(soft, softS, vec2f(.5) + .36 * spiral(i, 6.0, .4), 0.0).rgb; }
  let skin = dot(about / 6.0, vec3f(.25, .65, .10)) * U.lids.w * vec3f(.085, .019, .010);
  return vec4f(mix(skin, c, clear), 1.0);
}`;

export const EYES_WGSL = { disc: discCode, smooth: smoothCode, lids: eyeCode };
const WIDEST = .052;      // of the height, when nothing is in focus

export class EyesPass {
  constructor(renderer) { this.renderer = renderer; this.waking = null; this.uniforms = { lids: { value: new THREE.Vector4() }, lens: { value: new THREE.Vector4() }, picture: { value: null }, soft: { value: null } }; }
  get on() { return !!this.waking?.on; }

  #passes() {
    const { renderer, uniforms } = this, one = (label, code, names) => new WgslPass(renderer, { label: 'eyes: ' + label, code, layout: LAYOUT, uniforms,
      textures: Object.fromEntries(names.map((uniform, i) => [i * 2 + 1, { uniform, kind: '2d', sampler: true }])) });
    return this.passes ??= { disc: one('disc', discCode, ['picture']), smooth: one('smooth', smoothCode, ['picture']), eye: one('lids', eyeCode, ['picture', 'soft']) };
  }
  prewarm() { return this.warm ??= Promise.all(Object.values(this.#passes()).map((pass) => pass.prewarmAsync('rgba16float'))).catch((error) => console.warn('The eyes were not built ahead', error)); }

  #target(name, width, height) {
    const own = this[name] ??= Object.assign(new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false }), { name }); own.texture.name = 'webgpu.post.eyes.' + name;
    if (own.width !== width || own.height !== height) own.setSize(width, height); return own;
  }

  /** Returns the target that now holds the picture. */
  render(read) {
    const { waking: w, uniforms: u } = this, { width, height } = read, pass = this.#passes(), W = Math.max(1, Math.round(width / 4)), H = Math.max(1, Math.round(height / 4)), first = this.#target('first', W, H), soft = this.#target('soft', W, H), out = this.#target('out', width, height);
    u.lids.value.set(w.lids, w.t, w.twice, w.light); u.lens.value.set(WIDEST * w.blur ** 1.5, width / height, 1 / height, 0);
    u.picture.value = read.texture; pass.disc.render(first); u.picture.value = first.texture; pass.smooth.render(soft); u.picture.value = read.texture; u.soft.value = soft.texture; pass.eye.render(out); return out;
  }
  /** Gives its pictures back; the programs stay for the next time. */
  rest() { for (const name of ['first', 'soft', 'out']) { this[name]?.dispose(); this[name] = null; } }
  dispose() { this.rest(); for (const pass of Object.values(this.passes ?? {})) pass.dispose(); }
}
