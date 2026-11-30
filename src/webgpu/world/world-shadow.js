// Sun shadow map for WGSL world materials (migration milestone C2).
//
// Reproduces WebGLShadowMap for the one shadow-casting directional light:
// the shadow camera is placed like LightShadow.updateMatrices, casters are
// the visible castShadow meshes on the main camera's layers, a FrontSide
// material puts its back faces into the map (three's shadowSide rule), and
// the map is depth compared LEQUAL with 2x2 hardware filtering.
//
// Conventions: directionalShadowMatrix stays the WebGL one (bias 0.5 on x, y
// and z of a GL projection), so translated GLSL shadow code runs unchanged.
// The depth pass rasterises with that projection remapped to WebGPU's z in
// [0, 1] (z' = (z + w) / 2), which stores exactly the GL window depth; rows
// are top-down on WebGPU, which shadowCompare() undoes when sampling.
import * as THREE from 'three/webgpu';

const GL_BIAS = new THREE.Matrix4().set(
  0.5, 0.0, 0.0, 0.5,
  0.0, 0.5, 0.0, 0.5,
  0.0, 0.0, 0.5, 0.5,
  0.0, 0.0, 0.0, 1.0,
);
// Clip-space z from [-w, w] (GL) to [0, w] (WebGPU), x/y/w unchanged.
const GL_TO_GPU_Z = new THREE.Matrix4().set(
  1, 0, 0, 0,
  0, 1, 0, 0,
  0, 0, 0.5, 0.5,
  0, 0, 0, 1,
);
const SHADOW_SIDE = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide, [THREE.DoubleSide]: THREE.DoubleSide };
const CULL = { [THREE.FrontSide]: 'back', [THREE.BackSide]: 'front', [THREE.DoubleSide]: 'none' };

const _projView = new THREE.Matrix4();
const _frustum = new THREE.Frustum();
const _sphere = new THREE.Sphere();
const _target = new THREE.Vector3();

export const SHADOW_FORMAT = 'depth32float';

/** Cull mode of a caster in the shadow pass, from its (three) material sides. */
export function shadowCullMode(material) {
  const side = material.shadowSide ?? SHADOW_SIDE[material.side ?? THREE.FrontSide];
  return CULL[side] ?? 'back';
}

export class WorldShadow {
  constructor(device) {
    this.device = device;
    // Private copy of the light's shadow camera in the GL convention, so
    // whatever three's own WebGPU shadow nodes do to light.shadow.camera
    // (coordinate system, reversed depth) never leaks in here.
    this.camera = new THREE.OrthographicCamera();
    this.projection = new THREE.Matrix4();   // WebGPU z range, for rasterising
    this.glMatrix = new THREE.Matrix4();     // directionalShadowMatrix
    this.texture = null;
    this.view = null;
    this.size = [0, 0];
    this.casters = [];
    this.stats = { casters: 0, culled: 0 };
    this.dummy = device.createTexture({
      label: 'wgsl-world.shadow-dummy', size: [1, 1], format: SHADOW_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.dummyView = this.dummy.createView();
    this.sampler = device.createSampler({
      label: 'wgsl-world.shadow-compare', compare: 'less-equal',
      magFilter: 'linear', minFilter: 'linear',
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
    });
  }

  /** Bound view of the map (the dummy until a sun shadow has been drawn). */
  get bindingView() {
    return this.view || this.dummyView;
  }

  #ensure(width, height) {
    if (this.texture && this.size[0] === width && this.size[1] === height) return;
    this.texture?.destroy();
    this.texture = this.device.createTexture({
      label: 'wgsl-world.sun-shadow', size: [width, height], format: SHADOW_FORMAT,
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT,
    });
    this.view = this.texture.createView();
    this.size = [width, height];
  }

  /** Place the shadow camera for `light` (LightShadow.updateMatrices, GL convention). */
  place(light) {
    const source = light.shadow.camera;
    const camera = this.camera;
    camera.left = source.left; camera.right = source.right;
    camera.top = source.top; camera.bottom = source.bottom;
    camera.near = source.near; camera.far = source.far;
    camera.zoom = source.zoom;
    camera.view = source.view ? { ...source.view } : null;
    camera.coordinateSystem = THREE.WebGLCoordinateSystem;
    camera.updateProjectionMatrix();
    camera.position.setFromMatrixPosition(light.matrixWorld);
    _target.setFromMatrixPosition(light.target.matrixWorld);
    camera.lookAt(_target);
    camera.updateMatrixWorld();
    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.glMatrix.multiplyMatrices(GL_BIAS, _projView);
    this.projection.multiplyMatrices(GL_TO_GPU_Z, camera.projectionMatrix);
    _frustum.setFromProjectionMatrix(_projView, THREE.WebGLCoordinateSystem);
  }

  /**
   * Casters for this frame: visible, castShadow, on a main-camera layer (as
   * WebGLShadowMap tests them), WGSL world material, inside the shadow frustum.
   */
  gather(scene, mainCamera) {
    const casters = this.casters;
    casters.length = 0;
    this.stats.culled = 0;
    scene.traverseVisible((object) => {
      if (!object.isMesh || !object.castShadow || !object.layers.test(mainCamera.layers)) return;
      const material = object.material;
      const desc = material?.userData?.wgslWorld;
      if (!desc || material.visible === false || desc.castShadow === false) return;
      if (object.frustumCulled && object.geometry) {
        if (!object.geometry.boundingSphere) object.geometry.computeBoundingSphere();
        _sphere.copy(object.geometry.boundingSphere).applyMatrix4(object.matrixWorld);
        if (!_frustum.intersectsSphere(_sphere)) { this.stats.culled++; return; }
      }
      casters.push(object);
    });
    this.stats.casters = casters.length;
    return casters;
  }

  /** Size the map for the light and return the render pass target view. */
  attachment(light) {
    this.#ensure(light.shadow.mapSize.x, light.shadow.mapSize.y);
    return this.view;
  }
}
