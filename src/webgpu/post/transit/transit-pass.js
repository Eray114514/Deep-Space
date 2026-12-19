import * as THREE from 'three';
import { TransitShader } from '../../../transit-shader.js';
import { WgslPass } from '../wgsl-pass.js';
import { transitWGSL, transitUniformLayout, transitTextures } from './transit-wgsl.js';

function cloneUniforms(src) {
  const dst = {};
  for (const [k, entry] of Object.entries(src)) {
    const v = entry.value;
    dst[k] = {
      value: (v && typeof v.clone === 'function')
        ? v.clone()
        : (Array.isArray(v) ? v.slice() : v),
    };
  }
  return dst;
}

export class TransitPassWebGPU {
  constructor(renderer, { format = null } = {}) {
    this.renderer = renderer;
    this.enabled = false;
    this.uniforms = cloneUniforms(TransitShader.uniforms);
    this.pass = new WgslPass(renderer, {
      label: 'TransitPassWebGPU',
      code: transitWGSL,
      uniforms: this.uniforms,
      layout: transitUniformLayout,
      textures: transitTextures,
      format,
    });
  }

  prepareDrive() {
    // Match the half-float post chain. No temporary draw or render target.
    this.preparing ??= this.pass.prewarmAsync('rgba16float').catch(error => {
      console.warn('Transit prewarm failed, using on-demand pipeline', error);
    });
  }

  async checkCompilation() {
    return this.pass.checkCompilation();
  }

  render(arg0, arg1 = null, arg2 = null) {
    if (!this.enabled) return;
    let readBuffer;
    let writeBuffer;
    if (arg0 === this.renderer) {
      writeBuffer = arg1;
      readBuffer = arg2;
    } else {
      readBuffer = arg0;
      writeBuffer = arg1;
    }
    // A RenderTarget, or the post chain's { texture, depthTexture } view of one.
    if (readBuffer && (readBuffer.isRenderTarget || (readBuffer.texture && !readBuffer.isTexture))) {
      this.uniforms.tDiffuse.value = readBuffer.texture;
    } else if (readBuffer !== undefined && readBuffer !== null) {
      this.uniforms.tDiffuse.value = readBuffer;
    }
    const center = this.uniforms.uCenter.value;
    const x = center.x, y = center.y;
    if (this.jitterUv) {
      center.x += this.jitterUv.x;
      center.y -= this.jitterUv.y;
    }
    try { this.pass.render(writeBuffer); }
    finally { center.set(x, y); }
  }

  dispose() {
    this.pass.dispose();
  }
}
