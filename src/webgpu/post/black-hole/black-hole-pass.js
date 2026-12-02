import * as THREE from 'three';
import { BlackHolePassShader } from '../../../black-hole-pass.js';
import { WgslPass } from '../wgsl-pass.js';
import { blackHolePassWGSL, blackHoleUniformLayout, blackHoleTextures } from './black-hole-wgsl.js';

const _bhWorld = new THREE.Vector3();
const _camWorld = new THREE.Vector3();
const _worldToViewMat3 = new THREE.Matrix3();
const _viewMat4 = new THREE.Matrix4();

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

export class BlackHolePassWebGPU {
  constructor(renderer, camera, atmospherePass = null, { useLogDepth = false, format = null } = {}) {
    this.renderer = renderer;
    this.camera = camera;
    this.atmospherePass = atmospherePass;
    this.useLogDepth = Boolean(useLogDepth);
    this.uniforms = cloneUniforms(BlackHolePassShader.uniforms);
    this.material = { uniforms: this.uniforms };
    this.enabled = false;
    this.activeBlackHole = null;

    this.pass = new WgslPass(renderer, {
      label: 'BlackHolePassWebGPU',
      code: blackHolePassWGSL,
      uniforms: this.uniforms,
      layout: blackHoleUniformLayout,
      textures: blackHoleTextures,
      format,
      constants: { USE_LOG_DEPTH: this.useLogDepth ? 1 : 0 },
    });
  }

  async checkCompilation() {
    return this.pass.checkCompilation();
  }

  syncFromScene(scene) {
    const set = scene?.userData?.blackHoles;
    if (!set || set.size === 0) {
      this.activeBlackHole = null;
      this.enabled = false;
      return false;
    }
    let chosen = null;
    let bestDistSq = Infinity;
    this.camera.updateWorldMatrix(false, false, true);
    _camWorld.setFromMatrixPosition(this.camera.matrixWorld);
    for (const bh of set) {
      if (!bh.isVisibleInScene(scene)) continue;
      bh.group.updateMatrixWorld(true);
      _bhWorld.setFromMatrixPosition(bh.group.matrixWorld);
      const dSq = _bhWorld.distanceToSquared(_camWorld);
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        chosen = bh;
      }
    }
    this.activeBlackHole = chosen;
    this.enabled = Boolean(chosen);
    return this.enabled;
  }

  render(arg0, arg1 = null, arg2 = null) {
    let readBuffer;
    let writeBuffer;
    if (arg0 === this.renderer) {
      writeBuffer = arg1;
      readBuffer = arg2;
    } else {
      readBuffer = arg0;
      writeBuffer = arg1;
    }
    const bh = this.activeBlackHole;
    if (!bh) {
      this.enabled = false;
      return;
    }
    const u = this.uniforms;
    const scale = Math.max(0.001, bh.group.scale.x);
    bh.group.updateMatrixWorld(true);
    _bhWorld.setFromMatrixPosition(bh.group.matrixWorld);

    this.camera.updateWorldMatrix(false, false, true);
    _viewMat4.copy(this.camera.matrixWorldInverse);
    _worldToViewMat3.setFromMatrix4(_viewMat4);

    const depthTex = (this.atmospherePass?.sceneDepthTexture
      && this.atmospherePass.sceneDepthTexture !== writeBuffer?.depthTexture)
      ? this.atmospherePass.sceneDepthTexture
      : (readBuffer?.depthTexture || null);

    u.tBase.value = readBuffer.texture;
    u.tSceneDepth.value = depthTex;
    u.uHasDepth.value = depthTex ? 1 : 0;
    u.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
    u.uProjection.value.copy(this.camera.projectionMatrix);
    u.uCameraWorld.value.copy(this.camera.matrixWorld);
    u.uWorldToViewRot.value.copy(_worldToViewMat3);
    u.uCameraFar.value = this.camera.far;
    u.uTime.value = bh.timeSeconds || performance.now() * 0.001;
    u.uBhCenter.value.copy(_bhWorld);
    u.uRs.value = bh.rs * scale;
    u.uOuter.value = bh.accretionRadius * scale;
    u.uSpin.value = bh.spin;
    u.uTempK.value = bh.discTemperatureK;
    u.uIntensity.value = 1.0;
    u.uFovRad.value = THREE.MathUtils.degToRad(this.camera.fov);
    u.uViewportHeight.value = readBuffer.height || 1080;
    u.uDiscRight.value.copy(bh.basis.right);
    u.uDiscNormal.value.copy(bh.basis.normal);
    u.uDiscForward.value.copy(bh.basis.forward);

    this.pass.render(writeBuffer);
  }

  dispose() {
    this.activeBlackHole = null;
    this.pass.dispose();
  }
}
