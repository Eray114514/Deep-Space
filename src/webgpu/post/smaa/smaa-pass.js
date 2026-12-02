// WebGPU port of three's SMAAPass (edges -> blend weights -> neighbourhood
// blending) on the WGSL pass host. Same targets as WebGL: half-float edges
// and weights, each cleared to 0 before its draw (SMAAPass.clear = true, the
// game's clear colour is transparent black), and the same lookup textures,
// decoded from the PNGs SMAAPass embeds (copied to smaa-luts.js).
import * as THREE from 'three';
import { WgslPass } from '../wgsl-pass.js';
import { SMAA_AREA_TEXTURE, SMAA_SEARCH_TEXTURE } from './smaa-luts.js';
import {
  smaaUniformLayout,
  smaaEdgesWGSL, smaaEdgesTextures,
  smaaWeightsWGSL, smaaWeightsTextures,
  smaaBlendWGSL, smaaBlendTextures,
} from './smaa-wgsl.js';

const lutCache = new WeakMap();

// SMAAPass uploads both PNGs as RGBA8 with flipY = false, no premultiply and
// no colour-space conversion (NoColorSpace). The decode here is the same:
// PNG row 0 lands at v = 0, the RGB area image gets A = 1 and the grey search
// image R = G = B.
async function uploadLut(device, dataUrl, label) {
  const blob = await (await fetch(dataUrl)).blob();
  const bitmap = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const texture = device.createTexture({
    label,
    size: [bitmap.width, bitmap.height, 1],
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  });
  device.queue.copyExternalImageToTexture(
    { source: bitmap, flipY: false },
    { texture, premultipliedAlpha: false },
    [bitmap.width, bitmap.height],
  );
  bitmap.close();
  return texture;
}

function loadLuts(device) {
  let luts = lutCache.get(device);
  if (!luts) {
    luts = Promise.all([
      uploadLut(device, SMAA_AREA_TEXTURE, 'SMAAPass.area'),
      uploadLut(device, SMAA_SEARCH_TEXTURE, 'SMAAPass.search'),
    ]).then(([area, search]) => ({ area, search }));
    lutCache.set(device, luts);
  }
  return luts;
}

const smaaTarget = (name) => {
  const target = new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  target.texture.name = name;
  return target;
};

export class SMAAPassWebGPU {
  /**
   * The defines are the strings SMAAPass's materials take. The defaults are
   * the game's tuning (src/legacy-render-pipeline.js), not three's.
   */
  constructor(renderer, { SMAA_THRESHOLD = '0.04', SMAA_MAX_SEARCH_STEPS = '32', format = null } = {}) {
    this.enabled = true;
    this.ready = false;
    this.renderer = renderer;
    this._edgesRT = smaaTarget('SMAAPass.edges');
    this._weightsRT = smaaTarget('SMAAPass.weights');
    // SMAAPass.setSize() is given the composer's unrounded size; the WebGL
    // uniforms keep that value even when the targets are whole pixels.
    const resolution = new THREE.Vector2(1, 1);
    this.resolution = resolution;
    this._uniformsEdges = { resolution: { value: resolution }, tDiffuse: { value: null } };
    this._uniformsWeights = {
      resolution: { value: resolution },
      tDiffuse: { value: this._edgesRT.texture },
      tArea: { value: null },
      tSearch: { value: null },
    };
    this._uniformsBlend = { resolution: { value: resolution }, tDiffuse: { value: this._weightsRT.texture }, tColor: { value: null } };
    this._passEdges = new WgslPass(renderer, {
      label: 'SMAAPassWebGPU.edges',
      code: smaaEdgesWGSL({ SMAA_THRESHOLD }),
      uniforms: this._uniformsEdges,
      layout: smaaUniformLayout,
      textures: smaaEdgesTextures,
    });
    this._passWeights = new WgslPass(renderer, {
      label: 'SMAAPassWebGPU.weights',
      code: smaaWeightsWGSL({ SMAA_MAX_SEARCH_STEPS }),
      uniforms: this._uniformsWeights,
      layout: smaaUniformLayout,
      textures: smaaWeightsTextures,
    });
    this._passBlend = new WgslPass(renderer, {
      label: 'SMAAPassWebGPU.blend',
      code: smaaBlendWGSL(),
      uniforms: this._uniformsBlend,
      layout: smaaUniformLayout,
      textures: smaaBlendTextures,
      format,
    });
    // Until both lookup textures are on the GPU the pass reports not ready
    // and the chain skips it (WebGL samples unloaded images as black instead).
    this.loaded = loadLuts(renderer.backend.device).then(({ area, search }) => {
      this._uniformsWeights.tArea.value = area;
      this._uniformsWeights.tSearch.value = search;
      this.ready = true;
    });
  }

  async checkCompilation() {
    await Promise.all([this._passEdges, this._passWeights, this._passBlend].map((pass) => pass.checkCompilation()));
  }

  setSize(width, height) {
    this.resolution.set(1 / width, 1 / height);
  }

  /** input: render target holding the tone-mapped (display-encoded) frame. output: target, or null for the canvas. */
  render(input, output = null) {
    if (!this.enabled || !this.ready) return false;
    const { width, height } = input;
    for (const target of [this._edgesRT, this._weightsRT]) {
      if (target.width !== width || target.height !== height) target.setSize(width, height);
    }
    const device = this.renderer.backend.device;
    const encoder = device.createCommandEncoder({ label: 'SMAA' });
    const options = { encoder };
    this._uniformsEdges.tDiffuse.value = input.texture;
    this._passEdges.render(this._edgesRT, options);
    this._passWeights.render(this._weightsRT, options);
    this._uniformsBlend.tColor.value = input.texture;
    this._passBlend.render(output, options);
    device.queue.submit([encoder.finish()]);
    return true;
  }

  dispose() {
    this._edgesRT.dispose();
    this._weightsRT.dispose();
    this._passEdges.dispose();
    this._passWeights.dispose();
    this._passBlend.dispose();
  }
}
