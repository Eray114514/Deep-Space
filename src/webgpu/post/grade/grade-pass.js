import { WgslPass } from '../wgsl-pass.js';
import { gradeWGSL, gradeUniformLayout, gradeTextures, HOUSE_CONTRAST } from './grade-wgsl.js';

export function createGradeUniforms({ realistic = false } = {}) {
  return {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberration: { value: realistic ? 0.0005 : 0.0016 },
    uVignette: { value: realistic ? 0.22 : 0.62 },
    uGrain: { value: realistic ? 0.008 : 0.025 },
    uContrast: { value: realistic ? HOUSE_CONTRAST : 0.0 },
    uVibrance: { value: realistic ? 0.10 : 0.0 },
    uDaylight: { value: 0 },
    uOrbit: { value: 0 },          // above the air, over a sunlit world
    uNight: { value: 0 },
    uPhotoTemperature: { value: 0 },
    uPhotoTint: { value: 0 },
    uPhotoSaturation: { value: 0 },
    uPhotoMono: { value: 0 },
    uPhotoFade: { value: 0 },
    uPrinted: { value: 0 },
  };
}

export class GradePassWebGPU {
  constructor(renderer, { realistic = false, format = null } = {}) {
    this.enabled = true;
    this.uniforms = createGradeUniforms({ realistic });
    this.pass = new WgslPass(renderer, {
      label: 'GradePassWebGPU',
      code: gradeWGSL,
      uniforms: this.uniforms,
      layout: gradeUniformLayout,
      textures: gradeTextures,
      format,
    });
  }

  async checkCompilation() {
    return this.pass.checkCompilation();
  }

  render(inputTextureOrTarget, outputTarget = null) {
    if (!this.enabled) return;
    if (inputTextureOrTarget && inputTextureOrTarget.isRenderTarget) {
      this.uniforms.tDiffuse.value = inputTextureOrTarget.texture;
    } else if (inputTextureOrTarget !== undefined) {
      this.uniforms.tDiffuse.value = inputTextureOrTarget;
    }
    this.pass.render(outputTarget);
  }

  dispose() {
    this.pass.dispose();
  }
}

export function gradePassWebGPU(renderer, opts = {}) {
  return new GradePassWebGPU(renderer, opts);
}
