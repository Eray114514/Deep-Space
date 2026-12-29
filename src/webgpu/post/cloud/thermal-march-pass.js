// Keeping the long density loop live across per-star lighting forces the
// driver to spill a substantial amount of state. Integrate first, then
// light the six nodes that represent the intercepted water. Both draws
// use identical ray directions, depth bounds and per-frame uniforms.
import { thermalBudget } from './thermal-budget.js';
import { WgslPass } from '../wgsl-pass.js';
import { reliefTextures } from './cloud-relief-wgsl.js';
import { makeCloudMarchWGSL, thermalMarchLayout, thermalMarchTextures } from './lite-cloud-wgsl.js';
import { CloudSparse } from './cloud-sparse.js';

function bindings(indices) {
  return Object.fromEntries(indices.map(i => [i, thermalMarchTextures[i]]));
}

// Draws into the last layer of the texture whose others it reads.
class RemoteCloudPass extends WgslPass {
  _resolveTarget(texture) {
    if (this.drawn !== texture) {
      this.drawn = texture;
      this.view = texture.createView({ dimension: '2d', baseArrayLayer: texture.depthOrArrayLayers - 1, arrayLayerCount: 1 });
    }
    return { views: [this.view], formats: [texture.format], mipTextures: [] };
  }
}

export class ThermalMarchPass extends WgslPass {
  constructor(renderer, options, steps, volume) {
    const layers = thermalBudget(steps).packed ? 4 : 6;
    const shared = { ...options, layout: thermalMarchLayout };
    const source = stage => makeCloudMarchWGSL({ steps, stage });
    const data = { value: null };
    super(renderer, {
      ...shared,
      code: source('shade'),
      textures: {
        ...bindings([1, 2, 4, 6, 9, 10, 12, 15, 17, 18, 19, 20, 21, 22, 25]),
        24: { uniform: 'tRayNodes', kind: '2d' },
        31: { uniform: 'tHillShade', kind: 'buffer' },
        32: { uniform: 'tAirFrustumBuf', kind: 'buffer' },
      },
    });
    this.uniforms.tRayNodes = data;
    this.volume = volume;
    this.layers = layers;
    this.trace = new WgslPass(renderer, {
      ...shared,
      label: 'Cloud trace',
      code: source('trace'),
      textures: {
        ...bindings([1, 6, 12, 14, 15, 17, 19, 20, 22, 23]),
        24: {
          uniform: 'tRayNodes', kind: '2d',
          viewDescriptor: { dimension: '2d-array', baseArrayLayer: 1, arrayLayerCount: layers },
        },
      },
    });
    this.remote = new RemoteCloudPass(renderer, {
      ...shared,
      label: 'Remote clouds',
      code: source('far'),
      textures: {
        ...bindings([1, 2, 4, 6, 12, 17, 22]),
        24: { uniform: 'tRayNodes', kind: '2d', viewDescriptor: { dimension: '2d-array', arrayLayerCount: layers + 1 } },
        ...reliefTextures,
      },
    });
    // The slow reference shades each sample before continuing along the
    // ray. Only compile this larger shader for an explicit study.
    this.createReference = () => new WgslPass(renderer, {
      ...shared, code: source('combined'), textures: thermalMarchTextures,
    });
    this.sparse = new CloudSparse(renderer, this.uniforms, {
      steps, layers, useLogDepth: Boolean(options.useLogDepth),
    });
  }

  async checkCompilation() {
    await Promise.all([
      super.checkCompilation(), this.trace.checkCompilation(), this.remote.checkCompilation(),
      this.sparse.checkCompilation(),
    ]);
  }

  // The game uses the compute path even on a frame without history.
  // Reference, inspection and oversized targets use the raster passes
  // on demand. Compiling both sets at startup duplicates the entire march.
  prewarmAsync() {
    return this.sparse.prewarm();
  }

  // The rays of the last frame, before the next ones take their place. There are
  // none yet in targets of a new size.
  lastRays(width, height) {
    const { tRayNodes } = this.uniforms;
    if (tRayNodes.value?.width === width && tRayNodes.value?.height === height) return tRayNodes.value;
    this.releaseTargets();
    // The colour attachment writes the interval to slice zero. The
    // storage view only spans the disjoint scattering slices.
    // Reading all of them as one leaves a binding free for sunlight. The last
    // one holds the light of the remote clouds.
    tRayNodes.value = this.device.createTexture({
      label: 'Cloud intervals and scattering', size: [width, height, this.layers + 2], format: 'rgba32float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    return null;
  }

  render(output, options) {
    if (this.uniforms.uReference.value > 0) {
      this.sparse.invalidate();
      this.reference ??= this.createReference();
      this.reference.render(output, options);
      return null;
    }
    this.volume.recall(options.encoder, this.lastRays(output.width, output.height));
    if (options.sparse) {
      return this.sparse.render(options.encoder, {
        width: output.width,
        height: output.height,
        rayNodes: this.uniforms.tRayNodes.value,
        syncPass: this,
        ...options.sparse,
      });
    }
    this.sparse.invalidate();
    this.trace.render(this.uniforms.tRayNodes.value, options);
    this.remote.render(this.uniforms.tRayNodes.value, options);
    super.render(output, options);
    return null;
  }

  releaseTargets() {
    const { tRayNodes } = this.uniforms;
    tRayNodes.value?.destroy();
    tRayNodes.value = null;
    this.sparse?.releaseTargets();
  }

  dispose() {
    this.releaseTargets();
    this.sparse?.dispose();
    this.reference?.dispose();
    this.trace.dispose();
    this.remote.dispose();
    super.dispose();
  }
}
