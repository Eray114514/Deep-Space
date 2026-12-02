import * as THREE from 'three';
import { PortalCompositeShader } from '../../../portal/portal-composite-pass.js';
import { WgslPass } from '../wgsl-pass.js';
import {
  portalCompositeWGSL,
  portalCompositeUniformLayout,
  portalCompositeTextures,
} from './portal-composite-wgsl.js';

const _center = new THREE.Vector3();
const _edge = new THREE.Vector3();
const _right = new THREE.Vector3();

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

export class PortalCompositePassWebGPU {
  constructor(renderer, camera, { useLogDepth = false, format = null } = {}) {
    this.renderer = renderer;
    this.camera = camera;
    this.useLogDepth = Boolean(useLogDepth);
    this.uniforms = cloneUniforms(PortalCompositeShader.uniforms);
    this.material = { uniforms: this.uniforms };
    this.enabled = false;

    this.pass = new WgslPass(renderer, {
      label: 'PortalCompositePassWebGPU',
      code: portalCompositeWGSL,
      uniforms: this.uniforms,
      layout: portalCompositeUniformLayout,
      textures: portalCompositeTextures,
      format,
      constants: { USE_LOG_DEPTH: this.useLogDepth ? 1 : 0 },
    });
  }

  async checkCompilation() {
    return this.pass.checkCompilation();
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
    const u = this.uniforms;
    u.tBase.value = readBuffer.texture;
    u.tSceneDepth.value = readBuffer.depthTexture || null;
    if (this.camera) {
      u.uCameraFar.value = this.camera.far;
      u.uAspect.value = this.camera.aspect;
      this.camera.updateWorldMatrix(false, false, true);
      u.uInvProjection.value.copy(this.camera.projectionMatrixInverse);
      u.uCameraWorld.value.copy(this.camera.matrixWorld);
      _center.copy(u.uCenter.value).project(this.camera);
      u.uCenterUv.value.set(_center.x * 0.5 + 0.5, _center.y * 0.5 + 0.5);
      const distance = Math.max(u.uCenter.value.distanceTo(this.camera.position), 1e-3);
      const radius = Math.min(u.uRadius.value * u.uOpen.value.y, distance * 0.999);
      _right.setFromMatrixColumn(this.camera.matrixWorld, 0);
      _edge.copy(u.uCenter.value).addScaledVector(_right, radius).project(this.camera);
      const angular = Math.asin(Math.min(1, radius / distance));
      const tanHalf = Math.tan(this.camera.fov * Math.PI / 360);
      u.uScreenRadius.value = 0.5 * Math.tan(angular) / tanHalf / Math.max(u.uOpen.value.y, 1e-3);
    }
    this.pass.render(writeBuffer);
  }

  dispose() {
    this.pass.dispose();
  }
}
