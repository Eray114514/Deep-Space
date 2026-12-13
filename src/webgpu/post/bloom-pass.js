import { HalfFloatType, RenderTarget, Vector2, Vector3 } from 'three';
import { WgslPass } from './wgsl-pass.js';
import { blurWGSL, compositeWGSL, copyWGSL, highPassWGSL } from './bloom-wgsl.js';

const kernelRadii = [6, 10, 14, 18, 22];
const sourceBinding = { 1: { uniform: 'source', sampler: true } };

function bloomTarget(name) {
  const target = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  target.texture.name = 'bloom.' + name;
  return target;
}

export class BloomPassWebGPU {
  constructor(renderer, { bloomEnabled = true, bloomStrength = 0.5, bloomRadius = 0.4, bloomThreshold = 1.05, bloomHandoff = 0 } = {}) {
    this.enabled = bloomEnabled;
    this.strength = bloomStrength;
    this.radius = bloomRadius;
    this.threshold = bloomThreshold;
    this.handoff = bloomHandoff;
    this.device = renderer.backend.device;
    this.bright = bloomTarget('bright');
    this.highPass = new WgslPass(renderer, {
      label: 'bloom.highPass',
      code: highPassWGSL,
      layout: [['threshold', 'f32'], ['handoff', 'f32']],
      uniforms: { threshold: { value: this.threshold }, handoff: { value: this.handoff }, source: { value: null } },
      textures: sourceBinding,
    });

    let input = this.bright;
    this.mips = kernelRadii.map((radius, i) => {
      const code = blurWGSL(radius);
      const h = bloomTarget('h' + i);
      const v = bloomTarget('v' + i);
      // Separate uniform buffers keep X and Y independent when all draws
      // share one command encoder. The step uses the destination mip size.
      const blur = (target, source, x, y) => new WgslPass(renderer, {
        label: target.texture.name,
        code,
        layout: [['stepUV', 'vec2f']],
        uniforms: { stepUV: { value: new Vector2(x, y) }, source: { value: source.texture } },
        textures: sourceBinding,
      });
      const horizontal = blur(h, input, 1, 0);
      const vertical = blur(v, h, 0, 1);
      input = v;
      return { h, v, horizontal, vertical };
    });

    this.bloomTintColors = this.mips.map(() => new Vector3(1, 1, 1));
    const textures = { 1: { texture: this.mips[0].v.texture, sampler: true } };
    for (let i = 1; i < this.mips.length; i++) textures[i + 2] = { texture: this.mips[i].v.texture };
    this.composite = new WgslPass(renderer, {
      label: 'bloom.composite',
      code: compositeWGSL,
      layout: [['strength', 'f32'], ['radius', 'f32'], ['tints', 'array<vec3f, 5>']],
      uniforms: { strength: { value: this.strength }, radius: { value: this.radius }, tints: { value: this.bloomTintColors } },
      textures,
    });
    const add = { operation: 'add', srcFactor: 'one', dstFactor: 'one' };
    this.blend = new WgslPass(renderer, {
      label: 'bloom.add',
      code: copyWGSL,
      textures: { 1: { texture: this.mips[0].h.texture, sampler: true } },
      loadOp: 'load',
      targets: [{ blend: { color: add, alpha: add } }],
    });
  }

  setSize(width, height) {
    let w = Math.max(1, Math.round(width / 2));
    let h = Math.max(1, Math.round(height / 2));
    this.bright.setSize(w, h);
    for (const mip of this.mips) {
      mip.h.setSize(w, h);
      mip.v.setSize(w, h);
      mip.horizontal.uniforms.stepUV.value.set(1 / w, 0);
      mip.vertical.uniforms.stepUV.value.set(0, 1 / h);
      w = Math.round(w / 2);
      h = Math.round(h / 2);
    }
  }

  render(readBuffer, sharedEncoder = null, overlay = null) {
    if (!this.enabled) return;
    const encoder = sharedEncoder ?? this.device.createCommandEncoder({ label: 'bloom' });
    const options = { encoder };
    this.highPass.uniforms.source.value = readBuffer.texture;
    this.highPass.uniforms.threshold.value = this.threshold;
    this.highPass.uniforms.handoff.value = this.handoff;
    this.highPass.render(this.bright, options);
    for (const mip of this.mips) {
      mip.horizontal.render(mip.h, options);
      mip.vertical.render(mip.v, options);
    }
    this.composite.uniforms.strength.value = this.strength;
    this.composite.uniforms.radius.value = this.radius;
    this.composite.uniforms.tints.value = this.bloomTintColors;
    this.composite.render(this.mips[0].h, options);
    this.blend.render(readBuffer, { encoder, overlay });
    if (!sharedEncoder) this.device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.bright.dispose();
    this.highPass.dispose();
    for (const { h, v, horizontal, vertical } of this.mips) {
      h.dispose();
      v.dispose();
      horizontal.dispose();
      vertical.dispose();
    }
    this.composite.dispose();
    this.blend.dispose();
  }
}
