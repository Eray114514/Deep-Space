// Keeping the long density loop live across per-star lighting forces the
// driver to spill a substantial amount of state. Integrate first, then
// light the six nodes that represent the intercepted water. Both draws
// use identical ray directions, depth bounds and per-frame uniforms.
import { WgslPass } from '../wgsl-pass.js';
import { makeCloudMarchWGSL, thermalMarchLayout, thermalMarchTextures } from './lite-cloud-wgsl.js';

function bindings(indices) {
  return Object.fromEntries(indices.map(i => [i, thermalMarchTextures[i]]));
}

export class ThermalMarchPass extends WgslPass {
  constructor(renderer, options, steps, volume) {
    const shared = { ...options, layout: thermalMarchLayout };
    const source = stage => makeCloudMarchWGSL({ steps, thermal: true, stage });
    const data = { value: null };
    super(renderer, {
      ...shared,
      code: source('shade'),
      textures: {
        ...bindings([1, 2, 4, 6, 9, 10, 12, 15, 17, 18, 19, 20, 21, 22, 25]),
        24: { uniform: 'tRayNodes', kind: '2d' },
      },
    });
    this.uniforms.tRayNodes = data;
    this.volume = volume;
    this.trace = new WgslPass(renderer, {
      ...shared,
      label: 'Cloud trace',
      code: source('trace'),
      textures: {
        ...bindings([1, 6, 12, 14, 15, 17, 19, 20, 22, 23]),
        24: {
          uniform: 'tRayNodes', kind: '2d',
          viewDescriptor: { dimension: '2d-array', baseArrayLayer: 1, arrayLayerCount: 6 },
        },
      },
    });
    // The slow reference shades each sample before continuing along the
    // ray. Only compile this larger shader for an explicit study.
    this.createReference = () => new WgslPass(renderer, {
      ...shared, code: source('combined'), textures: thermalMarchTextures,
    });
  }

  async checkCompilation() {
    await Promise.all([super.checkCompilation(), this.trace.checkCompilation()]);
  }

  // The rays of the last frame, before the next ones take their place. There are
  // none yet in targets of a new size.
  lastRays(width, height) {
    const { tRayNodes } = this.uniforms;
    if (tRayNodes.value?.width === width && tRayNodes.value?.height === height) return tRayNodes.value;
    this.releaseTargets();
    // The colour attachment writes the interval to slice zero. The
    // storage view only spans the six disjoint scattering slices.
    // Reading all seven as one leaves a binding free for sunlight.
    tRayNodes.value = this.device.createTexture({
      label: 'Cloud intervals and scattering', size: [width, height, 7], format: 'rgba32float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    return null;
  }

  render(output, options) {
    if (this.uniforms.uReference.value > 0) {
      this.reference ??= this.createReference();
      this.reference.render(output, options);
      return;
    }
    this.volume.recall(options.encoder, this.lastRays(output.width, output.height));
    this.trace.render(this.uniforms.tRayNodes.value, options);
    super.render(output, options);
  }

  releaseTargets() {
    const { tRayNodes } = this.uniforms;
    tRayNodes.value?.destroy();
    tRayNodes.value = null;
  }

  dispose() {
    this.releaseTargets();
    this.reference?.dispose();
    this.trace.dispose();
    super.dispose();
  }
}
