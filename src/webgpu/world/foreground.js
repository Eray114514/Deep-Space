// ForegroundPass's layer/depth ordering, using the HDR attachments shared by
// three and the native world renderer. A separate projection starts new depth.
import * as THREE from 'three';

// Three computes its frustum immediately before the root _projectObject call.
// Feed it the stable projection for traversal and the subpixel projection for
// uniform upload. Shadow cameras and nested renders keep their own projection.
const cullingStates = new WeakMap();
export function renderWithStableCulling(renderer, scene, camera, stable) {
  if (!stable) return renderer.render(scene, camera);
  let state = cullingStates.get(renderer);
  if (!state) {
    state = { projection:new THREE.Matrix4(), inverse:new THREE.Matrix4() };
    cullingStates.set(renderer,state);
    state.project = renderer._projectObject;
    state.restoreProjection = function(object, view, ...args) {
      if (state.scene === object && state.view === view) {
        view.projectionMatrix.copy(state.projection);
        view.projectionMatrixInverse.copy(state.inverse);
        this._projectObject = state.project;
      }
      return state.project.call(this,object,view,...args);
    };
  }
  state.projection.copy(camera.projectionMatrix);
  state.inverse.copy(camera.projectionMatrixInverse);
  renderer._projectObject = state.restoreProjection;
  state.scene = scene;
  state.view = camera;
  camera.projectionMatrix.copy(stable);
  camera.projectionMatrixInverse.copy(stable).invert();
  try { return renderer.render(scene,camera); }
  finally {
    renderer._projectObject = state.project;
    state.scene = null;
    camera.projectionMatrix.copy(state.projection);
    camera.projectionMatrixInverse.copy(state.inverse);
  }
}

const foregroundDraw = { clipDepth: true };

export class WorldForegroundPass {
  constructor(layers, { clearDepth = true, msaaSamples = 0 } = {}) {
    this.enabled = false;
    this.clearDepth = clearDepth;
    this.msaaSamples = msaaSamples;
    this.layerCameras = new Map();
    this.setLayers(layers);
  }

  setLayers(layers) {
    this.layers = Array.isArray(layers) ? [...layers] : [layers];
    this.layer = this.layers[0];
  }

  setLayerCamera(layer, camera) {
    if (camera) this.layerCameras.set(layer, camera);
    else this.layerCameras.delete(layer);
  }

  draw(renderer, scene, camera, world, target, sceneTarget, reuseColor = false, temporal = null, inputs = null, surface = null) {
    if (!this.enabled) return target;
    const saved = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const autoClear = renderer.autoClear;
    const hidden = [];
    function hideWorldOnly(children) {
      for (const child of children) {
        if (!child.visible) continue;
        if (child.userData.worldLayerOnly) {
          child.visible = false;
          hidden.push(child);
        } else if (child.userData.hasWorldLayerChildren) hideWorldOnly(child.children);
      }
    }
    try {
      hideWorldOnly(scene.children);
      renderer.autoClear = false;
      let into = target;
      let depthCleared = false;
      if (this.clearDepth && inputs) {
        this.singleTarget ??= new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType,
          depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
        into = this.singleTarget;
        into.setSize(target.width, target.height);
        renderer.initRenderTarget(into);
        renderer.copyTextureToTexture(target.texture, into.texture);
      } else if (this.clearDepth && this.msaaSamples > 1 && this.layers.length) {
        if (this.msaaTarget && this.msaaTarget.samples !== this.msaaSamples) this.releaseTargets();
        if (!this.msaaTarget) {
          this.msaaTarget = new THREE.RenderTarget(target.width, target.height, {
            samples: this.msaaSamples, type: THREE.HalfFloatType,
            depthTexture: new THREE.DepthTexture(target.width, target.height, THREE.FloatType),
          });
        }
        into = this.msaaTarget;
        into.setSize(target.width, target.height);
        renderer.setRenderTarget(into);
        if (world.primeMultisampleColor(target, into) === false) return target;
        depthCleared = true;
      } else if (!this.clearDepth && target !== sceneTarget) {
        // Post ping-pongs colour only. Draw against the actual opaque depth.
        into = sceneTarget;
        renderer.copyTextureToTexture(target.texture, into.texture);
      }
      renderer.setRenderTarget(into);
      if (this.clearDepth && !depthCleared) renderer.clearDepth();
      for (const layer of this.layers) {
        const view = this.layerCameras.get(layer) || camera;
        if (this.clearDepth && inputs) {
          renderer.clearDepth();
          inputs.clear();
        } else if (view !== camera) renderer.clearDepth();
        const mask = view.layers.mask;
        const jitterLayer = temporal && view !== camera;
        renderer._updateCamera(view);
        if (jitterLayer) {
          this.stableProjection ??= new THREE.Matrix4();
          this.stableProjection.copy(view.projectionMatrix);
        }
        try {
          view.layers.set(layer);
          if (temporal && view === camera) temporal.restoreCameraProjection(camera);
          world.beginLayer(scene, view);
          if (temporal && view === camera) temporal.applyCameraJitter(camera);
          if (jitterLayer) {
            view.projectionMatrix.elements[8] += temporal.current.jitterNdc.x;
            view.projectionMatrix.elements[9] += temporal.current.jitterNdc.y;
            view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
          }
          const options = inputs ? { clipDepth: true, temporal: inputs } : foregroundDraw;
          world.draw(scene, view, into, 'background', options);
          world.draw(scene, view, into, 'opaque', options);
          renderWithStableCulling(renderer, scene, view, temporal ? (jitterLayer ? this.stableProjection : temporal.current.projection) : null);
          world.draw(scene, view, into, 'transparent', options);
          if (inputs && this.clearDepth) surface.compose(inputs, temporal, view,
            world.gpuTexture(into.depthTexture), world.gpuTexture(into.texture), world.gpuTexture(into.texture), true);
        } finally {
          if (jitterLayer) {
            view.projectionMatrix.copy(this.stableProjection);
            view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
          }
          view.layers.mask = mask;
        }
      }
      // Post-processing can consume the resolved texture directly. Private
      // captures and in-place callers still receive colour in their target.
      if (reuseColor) return into;
      if (into !== target) renderer.copyTextureToTexture(into.texture, target.texture);
      return target;
    } finally {
      for (const root of hidden) root.visible = true;
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(saved, face, mip);
    }
  }

  releaseTargets() {
    this.singleTarget?.dispose();
    this.singleTarget = null;
    this.msaaTarget?.dispose();
    this.msaaTarget = null;
  }

  dispose() {
    this.releaseTargets();
  }
}
