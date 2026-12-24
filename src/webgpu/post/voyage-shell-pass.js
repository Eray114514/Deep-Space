// WebGPU side of the voyage's skin (src/voyage-shell.js): one full-screen pass
// between the drawn ship and the lens glow, or ahead of the cabin from the seat.
import * as THREE from 'three/webgpu';
import { SHELL_LAYOUT, shellSource } from '../../voyage-shell.js';
import { WgslPass } from './wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from './common/depth-wgsl.js';

export const shellCode = /* wgsl */`
${wgslStructFromLayout('ShellUniforms', SHELL_LAYOUT)}
@group(0) @binding(0) var<uniform> U: ShellUniforms;
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;
@group(0) @binding(3) var uHull: texture_3d<f32>;
@group(0) @binding(4) var sHull: sampler;
@group(0) @binding(5) var uFog: texture_3d<f32>;
@group(0) @binding(6) var sFog: sampler;
@group(0) @binding(7) var uWater: texture_2d<f32>;
@group(0) @binding(8) var sWater: sampler;
${fullscreenVsWGSL}
fn sceneAt(at: vec2f) -> vec3f {
  return textureSampleLevel(tDiffuse, sDiffuse, clamp(vec2f(at.x, -at.y)*.5 + .5, vec2f(.001), vec2f(.999)), 0.0).rgb;
}
fn hullAt(q: vec3f) -> f32 { return textureSampleLevel(uHull, sHull, q, 0.0).r; }
fn fogAt(q: vec3f) -> vec4f { return textureSampleLevel(uFog, sFog, q, 0.0); }
fn waterAt(q: vec2f, lod: f32) -> vec4f { return textureSampleLevel(uWater, sWater, q, lod); }
${shellSource}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return shellLight(vec2f(in.vUv.x, 1.0 - in.vUv.y)*2.0 - 1.0);
}
`;

const textures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: true },
  3: { uniform: 'uHull', kind: '3d', sampler: true },
  5: { uniform: 'uFog', kind: '3d', sampler: true },
  7: { uniform: 'uWater', kind: '2d', sampler: true },
};

export class VoyageShellPassWebGPU {
  constructor(renderer) { this.renderer = renderer; this.shell = null; this.pass = null; this.target = null; }

  get before() { return !!this.shell?.before; }
  get after() { return !!this.shell?.after; }

  #ensure() {
    this.pass ||= new WgslPass(this.renderer, { label: 'VoyageShellPassWebGPU', code: shellCode, uniforms: this.shell.uniforms, layout: SHELL_LAYOUT, textures });
    return this.pass;
  }

  /** Builds the pipeline ahead of the first voyage. */
  prewarm() {
    this.preparing ??= this.#ensure().prewarmAsync('rgba16float').catch((error) => {
      console.warn('Voyage shell prewarm failed, using on-demand pipeline', error);
    });
    return this.preparing;
  }

  #own({ width, height }) {
    if (!this.target) {
      this.target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
      this.target.texture.name = 'webgpu.post.voyage';
    }
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height);
    return this.target;
  }

  /** Returns the target that now holds the picture. */
  render(read, write = this.#own(read)) {
    this.#ensure();
    this.shell.uniforms.tDiffuse.value = read.texture;
    this.pass.render(write);
    return write;
  }

  dispose() { this.pass?.dispose(); this.target?.dispose(); }
}
