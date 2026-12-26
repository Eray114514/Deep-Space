// The burning air of an entry (src/entry-plasma.js): one full-screen pass over the
// drawn ship, with her own depth beside it, before the frame is reconstructed.
// From the seat it runs ahead of the cabin instead.
import { PLASMA_LAYOUT, plasmaSource } from '../../entry-plasma.js';
import { hullDistanceSource } from '../../voyage-shell.js';
import { WgslPass } from './wgsl-pass.js';
import { fullscreenVsWGSL, wgslStructFromLayout } from './common/depth-wgsl.js';

export const plasmaCode = /* wgsl */`
${wgslStructFromLayout('PlasmaUniforms', PLASMA_LAYOUT)}
@group(0) @binding(0) var<uniform> U: PlasmaUniforms;
@group(0) @binding(1) var tDiffuse: texture_2d<f32>;
@group(0) @binding(2) var sDiffuse: sampler;
@group(0) @binding(3) var uHull: texture_3d<f32>;
@group(0) @binding(4) var sHull: sampler;
@group(0) @binding(5) var uFog: texture_3d<f32>;
@group(0) @binding(6) var sFog: sampler;
@group(0) @binding(7) var uAir: texture_3d<f32>;
@group(0) @binding(8) var uStruck: texture_3d<f32>;
@group(0) @binding(9) var tDepth: texture_depth_2d;
${fullscreenVsWGSL}
fn sceneAt(at: vec2f) -> vec3f {
  return textureSampleLevel(tDiffuse, sDiffuse, clamp(vec2f(at.x, -at.y)*.5 + .5, vec2f(.001), vec2f(.999)), 0.0).rgb;
}
fn hullAt(q: vec3f) -> f32 { return textureSampleLevel(uHull, sHull, q, 0.0).r; }
fn fogAt(q: vec3f) -> vec4f { return textureSampleLevel(uFog, sFog, q, 0.0); }
fn flowAt(q: vec3f) -> vec4f { return textureSampleLevel(uAir, sHull, q, 0.0); }
fn heatAt(q: vec3f) -> vec4f { return textureSampleLevel(uStruck, sHull, q, 0.0); }
fn depthAt(pixel: vec2f) -> f32 {
  let z = textureLoad(tDepth, vec2i(pixel), 0);
  return select(1e6, U.uDepth.y/max(z + U.uDepth.x, 1e-12), z > 0.0);
}
${plasmaSource(hullDistanceSource)}
@fragment fn fs(in: VsOut) -> @location(0) vec4f {
  return plasmaLight(vec2f(in.vUv.x, 1.0 - in.vUv.y)*2.0 - 1.0, in.pos.xy);
}
`;

const textures = {
  1: { uniform: 'tDiffuse', kind: '2d', sampler: true },
  3: { uniform: 'uHull', kind: '3d', sampler: true },
  5: { uniform: 'uFog', kind: '3d', sampler: true },
  7: { uniform: 'uAir', kind: '3d' },
  8: { uniform: 'uStruck', kind: '3d' },
  9: { uniform: 'tDepth', kind: 'depth' },
};

export class EntryPlasmaPassWebGPU {
  constructor(renderer) { this.renderer = renderer; this.plasma = null; this.pass = null; }

  get before() { return !!this.plasma?.before; }
  get after() { return !!this.plasma?.after; }

  #ensure() {
    return this.pass ||= new WgslPass(this.renderer, { label: 'EntryPlasmaPassWebGPU', code: plasmaCode, uniforms: this.plasma.uniforms, layout: PLASMA_LAYOUT, textures });
  }

  /** Builds the pipeline ahead of the first entry. */
  prewarm() {
    this.preparing ??= this.#ensure().prewarmAsync('rgba16float').catch((error) => {
      console.warn('Entry plasma prewarm failed, using on-demand pipeline', error);
    });
    return this.preparing;
  }

  render(read, write, depth) {
    const pass = this.#ensure();
    this.plasma.uniforms.tDiffuse.value = read.texture;
    this.plasma.uniforms.tDepth.value = depth;
    pass.render(write);
    return write;
  }

  dispose() { this.pass?.dispose(); }
}
