import * as THREE from 'three';
import { Pass, FullScreenQuad } from '../vendor/jsm/postprocessing/Pass.js';

function createHdrCopyMaterial() {
  return new THREE.ShaderMaterial({
    name: 'ForegroundMsaaCopy',
    uniforms: {
      tDiffuse: { value: null },
    },
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = vec4(position.xy, 0.0, 1.0);
      }
    `,
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse;
      varying vec2 vUv;
      void main() {
        gl_FragColor = texture2D(tDiffuse, vUv);
      }
    `,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
}

// Re-renders camera-local hero geometry after participating media. The main
// volume buffer is intentionally half-resolution and has no scene depth; this
// pass restores the cockpit/ship silhouette at full resolution instead of
// letting distant clouds composite across it like a screen overlay.
//
// When msaaSamples > 1 on WebGL 2 (and clearDepth is true), foreground layers
// rasterize into a native hardware multisampled HalfFloat render target before
// hardware-resolving back into the HDR composer buffer — giving crisp subpixel
// anti-aliasing on every diagonal cockpit strut, wing edge, and panel bevel.
export class ForegroundPass extends Pass {
  constructor(scene, camera, layers, { clearDepth = true, msaaSamples = 0 } = {}) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.layers = Array.isArray(layers) ? [...layers] : [layers];
    this.layer = this.layers[0];
    this.clearDepth = clearDepth;
    this.msaaSamples = msaaSamples | 0;
    this.msaaTarget = null;
    this.copyQuad = this.msaaSamples > 1 ? new FullScreenQuad(createHdrCopyMaterial()) : null;
    this.needsSwap = false;
    this.enabled = false;
  }

  setLayers(layers) {
    this.layers = Array.isArray(layers) ? [...layers] : [layers];
    this.layer = this.layers[0];
  }

  // A layer may be drawn through its own camera (same pose, different
  // projection: e.g. a first-person viewmodel with a tighter near plane).
  // Depth is cleared before such a layer because its depth range differs.
  setLayerCamera(layer, camera) {
    if (!this.layerCameras) this.layerCameras = new Map();
    if (camera) this.layerCameras.set(layer, camera); else this.layerCameras.delete(layer);
  }

  #ensureMsaaTarget(width, height, samples) {
    if (this.msaaTarget && this.msaaTarget.samples !== samples) {
      this.msaaTarget.dispose();
      this.msaaTarget = null;
    }
    if (!this.msaaTarget) {
      this.msaaTarget = new THREE.WebGLRenderTarget(width, height, {
        samples,
        type: THREE.HalfFloatType,
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
        depthBuffer: true,
        stencilBuffer: false,
        resolveDepthBuffer: false,
        resolveStencilBuffer: false,
      });
      this.msaaTarget.texture.name = 'foreground.msaa';
    } else if (this.msaaTarget.width !== width || this.msaaTarget.height !== height) {
      this.msaaTarget.setSize(width, height);
    }
    if (!this.copyQuad) {
      this.copyQuad = new FullScreenQuad(createHdrCopyMaterial());
    }
    return this.msaaTarget;
  }

  releaseTargets() {
    if (this.msaaTarget) {
      this.msaaTarget.dispose();
      this.msaaTarget = null;
    }
  }

  dispose() {
    this.releaseTargets();
    if (this.copyQuad) {
      this.copyQuad.material?.dispose();
      this.copyQuad = null;
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    this.renderLayer(renderer, this.renderToScreen ? null : readBuffer);
  }

  renderDirect(renderer) {
    this.renderLayer(renderer, null);
  }

  renderLayer(renderer, target) {
    const oldAutoClear = renderer.autoClear;
    const oldMask = this.camera.layers.mask;
    const oldTarget = renderer.getRenderTarget();
    const oldFace = renderer.getActiveCubeFace(), oldMip = renderer.getActiveMipmapLevel();
    // Skip massive Layer-0-only world subtrees (planet terrain/water/flora,
    // outpost camps, robots) during foreground layer passes so Three.js does
    // not traverse thousands of world meshes on every foreground layer.
    const hiddenWorldRoots = [];
    const hideWorldOnly = (list) => {
      if (!list) return;
      for (let i = 0; i < list.length; i++) {
        const child = list[i];
        if (!child.visible) continue;
        if (child.userData?.worldLayerOnly) {
          child.visible = false;
          hiddenWorldRoots.push(child);
        } else if (child.userData?.hasWorldLayerChildren) {
          hideWorldOnly(child.children);
        }
      }
    };
    hideWorldOnly(this.scene?.children);
    try {
      renderer.autoClear = false;
      const maxSamples = renderer.capabilities?.isWebGL2 ? (renderer.capabilities.maxSamples || 0) : 0;
      const activeSamples = (this.clearDepth && target?.texture && !target.isWebGLCubeRenderTarget
        && this.msaaSamples > 1 && this.layers.length > 0 && maxSamples >= 2)
        ? Math.min(this.msaaSamples, maxSamples)
        : 0;

      if (activeSamples >= 2) {
        const msaa = this.#ensureMsaaTarget(target.width, target.height, activeSamples);
        // Prime all MSAA subsamples with the HDR background scene so foreground
        // edges hardware-resolve seamlessly against sky, clouds, and planets.
        renderer.setRenderTarget(msaa);
        this.copyQuad.material.uniforms.tDiffuse.value = target.texture;
        this.copyQuad.render(renderer);
        renderer.clearDepth();
        for (const layer of this.layers) {
          const camera = this.layerCameras?.get(layer) || this.camera;
          if (camera !== this.camera) {
            renderer.clearDepth();
            const ownMask = camera.layers.mask;
            camera.layers.set(layer);
            renderer.render(this.scene, camera);
            camera.layers.mask = ownMask;
            continue;
          }
          this.camera.layers.set(layer);
          renderer.render(this.scene, this.camera);
        }
        // Three.js hardware-resolved msaa into msaa.texture at the end of the
        // last renderer.render(); copy the resolved HDR color back into target
        // while leaving target.depthTexture completely untouched.
        renderer.setRenderTarget(target);
        this.copyQuad.material.uniforms.tDiffuse.value = msaa.texture;
        this.copyQuad.render(renderer);
        return;
      }

      renderer.setRenderTarget(target);
      if (this.clearDepth) renderer.clearDepth();
      // One render call per semantic layer is intentional. Three gathers
      // lights against the camera mask, not per receiving object; rendering
      // exterior and cabin together would therefore let exterior fill lights
      // illuminate the enclosed room even when their Layers do not overlap.
      for (const layer of this.layers) {
        const camera = this.layerCameras?.get(layer) || this.camera;
        if (camera !== this.camera) {
          renderer.clearDepth();
          const ownMask = camera.layers.mask;
          camera.layers.set(layer);
          renderer.render(this.scene, camera);
          camera.layers.mask = ownMask;
          continue;
        }
        this.camera.layers.set(layer);
        renderer.render(this.scene, this.camera);
      }
    } finally {
      for (let i = 0; i < hiddenWorldRoots.length; i++) hiddenWorldRoots[i].visible = true;
      this.camera.layers.mask = oldMask;
      renderer.autoClear = oldAutoClear;
      renderer.setRenderTarget(oldTarget, oldFace, oldMip);
    }
  }
}
