import { wetBackdrop } from '../../weather/precipitation.js';
// ForegroundPass's layer/depth ordering, using the HDR attachments shared by
// three and the native world renderer. A separate projection starts new depth.
import * as THREE from 'three';

// StandardDrawingPipeline.begin computes its frustum before the root project call.
// Feed it the stable projection for traversal and the subpixel projection for
// uniform upload. Shadow cameras and nested renders keep their own projection.
const cullingStates = new WeakMap();
const nodeBlend = item => !item.material.userData.wgslWorld;
const nodeWithoutDepth = item => !item.material.depthWrite && nodeBlend(item);
export function renderWithStableCulling(renderer, scene, camera, stable, inputs, color, sharedDepth = false) {
  inputs?.flushClear();
  if (!stable) return renderer.render(scene, camera);
  const pipeline = renderer.drawingPipeline;
  let state = cullingStates.get(pipeline);
  if (!state) {
    state = { projection:new THREE.Matrix4(), inverse:new THREE.Matrix4() };
    cullingStates.set(pipeline,state);
    state.project = pipeline.project;
    state.restoreProjection = function(object, view, order, list, clipping) {
      if (state.scene === object && state.view === view) {
        view.projectionMatrix.copy(state.projection);
        view.projectionMatrixInverse.copy(state.inverse);
        this.project = state.project;
      }
      const result = state.project.call(this, object, view, order, list, clipping);
      if (state.inputs && object === state.scene && view === state.view
          && (list.transparent.some(nodeBlend) || list.opaque.some(state.sharedDepth ? nodeBlend : nodeWithoutDepth))) {
        state.inputs.captureNodeColor(state.color);
        state.captured = true;
      }
      return result;
    };
  }
  state.projection.copy(camera.projectionMatrix);
  state.inverse.copy(camera.projectionMatrixInverse);
  pipeline.project = state.restoreProjection;
  state.scene = scene;
  state.view = camera;
  state.inputs = inputs;
  state.color = color;
  state.captured = false;
  state.sharedDepth = sharedDepth;
  camera.projectionMatrix.copy(stable);
  camera.projectionMatrixInverse.copy(stable).invert();
  try {
    const result = renderer.render(scene,camera);
    if (state.captured) inputs.markNodeColor(color);
    return result;
  } finally {
    pipeline.project = state.project;
    state.scene = null;
    state.inputs = state.color = null;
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

  draw(renderer, scene, camera, world, target, sceneTarget, reuseColor = false, temporal = null, inputs = null, surface = null, lighting = null) {
    this.ownDepth = null;      // where what was drawn here stands, when that is not in the scene's depth
    if (!this.enabled) return target;
    // Sample only the weather behind the canopy. Never refract instruments
    // or feed the glass back into itself on the next frame.
    wetBackdrop.value = null;
    if (wetBackdrop.enabled && this.clearDepth) {
      this.rainView ??= new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false,
        // a drop holds the whole view in a few pixels: it reads the smaller sizes (made by the copy below)
        generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
      this.rainView.setSize(target.width, target.height);
      renderer.initRenderTarget(this.rainView);
      renderer.copyTextureToTexture(target.texture, this.rainView.texture);
      wetBackdrop.value = this.rainView.texture;
    }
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
        // The post chain's colour pair already owns independent, unused
        // depth. The scene's depth must survive, even when no post pass ran.
        if (target === sceneTarget || !target.depthTexture || target.depthTexture === sceneTarget.depthTexture
            || target.samples > 1 || !reuseColor) {
          this.singleTarget ??= new THREE.RenderTarget(1, 1, { type: THREE.HalfFloatType,
            depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
          into = this.singleTarget;
          into.setSize(target.width, target.height);
          renderer.initRenderTarget(into);
          renderer.copyTextureToTexture(target.texture, into.texture);
        }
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
      if (this.clearDepth && into.depthTexture && into !== sceneTarget && !(into.samples > 1)) this.ownDepth = into.depthTexture;
      renderer.setRenderTarget(into);
      if (this.clearDepth && !depthCleared) renderer.clearDepth();
      let firstLayer = true;
      for (const layer of this.layers) {
        const view = this.layerCameras.get(layer) || camera;
        const sharedDepth = view === camera && !(firstLayer && this.clearDepth);
        firstLayer = false;
        if (view !== camera) renderer.clearDepth();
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
          const visible = world.beginLayer(scene, view);
          if (temporal && view === camera) temporal.applyCameraJitter(camera);
          if (visible === false) continue;
          if (inputs && (surface || lighting)) inputs.clear(true);
          if (jitterLayer) {
            view.projectionMatrix.elements[8] += temporal.current.jitterNdc.x;
            view.projectionMatrix.elements[9] += temporal.current.jitterNdc.y;
            view.projectionMatrixInverse.copy(view.projectionMatrix).invert();
          }
          const options = inputs ? { clipDepth: true, temporal: inputs } : foregroundDraw;
          world.draw(scene, view, into, 'background', options);
          const opaque = world.draw(scene, view, into, 'opaque', options);
          renderWithStableCulling(renderer, scene, view, temporal ? (jitterLayer ? this.stableProjection : temporal.current.projection) : null,
            inputs, inputs && world.gpuTexture(into.texture), sharedDepth && !!surface);
          const blended = world.draw(scene, view, into, 'transparent', options);
          if (lighting && (opaque || blended)) lighting.apply(world, into, view, inputs, temporal, layer);
          if (inputs && surface) surface.compose(inputs, temporal, view,
            world.gpuTexture(into.depthTexture), world.gpuTexture(into.texture), world.gpuTexture(into.texture),
            true, null, false, sharedDepth);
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
    if (wetBackdrop.value === this.rainView?.texture) wetBackdrop.value = null;
    this.rainView?.dispose();
    this.rainView = null;
    this.singleTarget?.dispose();
    this.singleTarget = null;
    this.msaaTarget?.dispose();
    this.msaaTarget = null;
  }

  dispose() {
    this.releaseTargets();
  }
}
