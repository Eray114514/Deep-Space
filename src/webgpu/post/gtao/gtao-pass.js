import * as THREE from 'three';
import { WgslPass } from '../wgsl-pass.js';
import { bindSurfaceLight } from '../common/surface-light.js';
import {
  gtaoAoWGSL,
  gtaoAoUniformLayout,
  gtaoAoTextures,
  gtaoBlurWGSL,
  gtaoBlurUniformLayout,
  gtaoBlurTextures,
  gtaoCompositeWGSL,
  gtaoCompositeUniformLayout,
  gtaoCompositeTextures,
} from './gtao-wgsl.js';

const _keyWorld = new THREE.Vector3(0, 1, 0);
const _keyView = new THREE.Vector3(0, 1, 0);
const _normalMat = new THREE.Matrix3();

export class GTAOPassWebGPU {
  constructor(renderer, camera, {
    scale = 0.5,
    strength = 0.62,
    contactStrength = 0.42,
    useLogDepth = false,
    format = null,
  } = {}) {
    this.renderer = renderer;
    this.camera = camera;
    this.scale = scale;
    this.strength = strength;
    this.contactStrength = contactStrength;
    this.useLogDepth = Boolean(useLogDepth);
    this.enabled = true;

    this.aoTarget = new THREE.RenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.aoTarget.texture.name = 'gtao.raw';

    this.blurTargetH = new THREE.RenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.blurTargetH.texture.name = 'gtao.blur-h';

    this.blurTargetV = new THREE.RenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      depthBuffer: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
    });
    this.blurTargetV.texture.name = 'gtao.blur-v';

    const far = camera?.far ?? 1e7;
    this.aoUniforms = {
      tDepth: { value: null },
      uInvProjection: { value: new THREE.Matrix4() },
      uProjection: { value: new THREE.Matrix4() },
      uTexelSize: { value: new THREE.Vector2(1, 1) },
      uResolution: { value: new THREE.Vector2(1, 1) },
      uCameraFar: { value: far },
      uProjScale: { value: 500 },
      uKeyDirView: { value: new THREE.Vector3(0, 1, 0) },
      uContactStrength: { value: contactStrength },
    };
    this.blurUniforms = {
      tInput: { value: null },
      uStep: { value: new THREE.Vector2(1, 0) },
    };
    this.compositeUniforms = {
      tBase: { value: null },
      tSceneDepth: { value: null },
      tAo: { value: this.blurTargetV.texture },
      tSurface: { value: null },
      tSurfaceDepth: { value: null },
      lights: { value: null },
      uInvProjection: { value: new THREE.Matrix4() },
      uCameraFar: { value: far },
      uAoStrength: { value: strength },
      uShadowTint: { value: new THREE.Color(0.32, 0.48, 0.82) },
    };

    // Material-like aliases matching GTAOPass.
    this.aoMaterial = { uniforms: this.aoUniforms };
    this.blurMaterial = { uniforms: this.blurUniforms };
    this.compositeMaterial = { uniforms: this.compositeUniforms };

    const depthConsts = { USE_LOG_DEPTH: this.useLogDepth ? 1 : 0 };
    this.aoPass = new WgslPass(renderer, {
      label: 'GTAOHorizonWebGPU',
      code: gtaoAoWGSL,
      uniforms: this.aoUniforms,
      layout: gtaoAoUniformLayout,
      textures: gtaoAoTextures,
      constants: depthConsts,
    });
    this.blurPass = new WgslPass(renderer, {
      label: 'GTAOBilateralBlurWebGPU',
      code: gtaoBlurWGSL,
      uniforms: this.blurUniforms,
      layout: gtaoBlurUniformLayout,
      textures: gtaoBlurTextures,
    });
    this.compositePass = new WgslPass(renderer, {
      label: 'GTAOCompositeWebGPU',
      code: gtaoCompositeWGSL,
      uniforms: this.compositeUniforms,
      layout: gtaoCompositeUniformLayout,
      textures: gtaoCompositeTextures,
      format,
      constants: depthConsts,
    });

    this._width = 1;
    this._height = 1;
  }

  prewarm() {
    // The two blur directions share a pipeline. No depth or full-size
    // render targets are needed until the first low-altitude frame.
    for (const pass of [this.aoPass, this.blurPass, this.compositePass]) {
      pass.prewarm('rgba16float');
    }
  }

  async checkCompilation() {
    await Promise.all([
      this.aoPass.checkCompilation(),
      this.blurPass.checkCompilation(),
      this.compositePass.checkCompilation(),
    ]);
  }

  setLightingFrame(lightingFrame) {
    if (!lightingFrame) return;
    _keyWorld.copy(lightingFrame.keyDirectionWorld).normalize();
    const keyStrength = THREE.MathUtils.clamp(lightingFrame.keyIntensity / 1.4, 0, 1);
    this.aoUniforms.uContactStrength.value = this.contactStrength * (0.28 + 0.72 * keyStrength);
    this.compositeUniforms.uShadowTint.value.copy(lightingFrame.shadowTint);
  }

  setSize(width, height) {
    const w = Math.max(1, Math.round(width * this.scale));
    const h = Math.max(1, Math.round(height * this.scale));
    if (w === this._width && h === this._height) return;
    this._width = w;
    this._height = h;
    this.aoTarget.setSize(w, h);
    this.blurTargetH.setSize(w, h);
    this.blurTargetV.setSize(w, h);
    this.aoUniforms.uTexelSize.value.set(1 / w, 1 / h);
    this.aoUniforms.uResolution.value.set(w, h);
  }

  releaseTargets() {
    this.aoTarget.dispose();
    this.blurTargetH.dispose();
    this.blurTargetV.dispose();
  }

  render(arg0, arg1 = null, arg2 = null, skyEncoder = null) {
    let readBuffer;
    let writeBuffer;
    if (arg0 === this.renderer) {
      writeBuffer = arg1;
      readBuffer = arg2;
    } else {
      readBuffer = arg0;
      writeBuffer = arg1;
    }
    const depthTex = readBuffer?.depthTexture || null;
    if (!depthTex) {
      this.compositeUniforms.tBase.value = readBuffer?.texture || null;
      this.compositeUniforms.tSceneDepth.value = null;
      this.compositeUniforms.uAoStrength.value = 0;
      this.compositePass.render(writeBuffer);
      return;
    }

    const targetW = Math.max(1, Math.round(readBuffer.width * this.scale));
    const targetH = Math.max(1, Math.round(readBuffer.height * this.scale));
    if (targetW !== this._width || targetH !== this._height) {
      this.setSize(readBuffer.width, readBuffer.height);
    }

    if (this.camera) {
      this.camera.updateWorldMatrix(false, false, true);
      this.aoUniforms.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
      this.aoUniforms.uProjection.value.copy(this.camera.projectionMatrix);
      this.aoUniforms.uCameraFar.value = this.camera.far;
      this.aoUniforms.uProjScale.value = this._height * 0.5 * Math.abs(this.camera.projectionMatrix.elements[5] || 1);
      this.compositeUniforms.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
      this.compositeUniforms.uCameraFar.value = this.camera.far;
      _normalMat.getNormalMatrix(this.camera.matrixWorldInverse);
      _keyView.copy(_keyWorld).applyMatrix3(_normalMat).normalize();
      this.aoUniforms.uKeyDirView.value.copy(_keyView);
    }

    this.aoUniforms.tDepth.value = depthTex;
    // The two directions reuse a uniform buffer. Submit the first before
    // overwriting the step vector, and pair each blur with its neighbour.
    const device = this.renderer.backend.device;
    const horizontal = device.createCommandEncoder({ label: 'GTAO horizontal' });
    this.aoPass.render(this.aoTarget, { encoder: horizontal });

    this.blurUniforms.tInput.value = this.aoTarget.texture;
    this.blurUniforms.uStep.value.set(1 / this._width, 0);
    this.blurPass.render(this.blurTargetH, { encoder: horizontal });
    device.queue.submit([horizontal.finish()]);

    this.blurUniforms.tInput.value = this.blurTargetH.texture;
    this.blurUniforms.uStep.value.set(0, 1 / this._height);
    const vertical = skyEncoder ?? device.createCommandEncoder({ label: 'GTAO vertical' });
    this.blurPass.render(this.blurTargetV, { encoder: vertical });

    this.compositeUniforms.tBase.value = readBuffer.texture;
    this.compositeUniforms.tSceneDepth.value = depthTex;
    this.compositeUniforms.tAo.value = this.blurTargetV.texture;
    this.compositeUniforms.uAoStrength.value = this.strength;
    // The atmosphere pass can consume the filtered result directly
    // before cloud shadows and transport. Standalone callers still composite.
    if (skyEncoder) return this.compositeUniforms;
    bindSurfaceLight(this.renderer, this.compositeUniforms);
    this.compositePass.render(writeBuffer, { encoder: vertical });
    device.queue.submit([vertical.finish()]);
  }

  dispose() {
    this.releaseTargets();
    this.aoPass.dispose();
    this.blurPass.dispose();
    this.compositePass.dispose();
  }
}
