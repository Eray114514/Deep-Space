// WebGPU frame pipeline (migration milestone C1, docs/engine-webgpu.md).
//
// Stands in for GameLegacyPipeline when the renderer is a WebGPURenderer and
// exposes the part of its surface main.js uses. The frame is drawn here
// directly: world layer, then the camera-attached foreground layers over a
// cleared depth (what ForegroundPass did). Post passes that are not migrated
// yet are inert stand-ins (see inertPass) until the WGSL ports from
// src/webgpu/post/ are wired in.
import * as THREE from 'three';
import { FsrUpscaler, jitterOffset, jitterPhaseCount } from './post/fsr/fsr-upscaler.js';
import { RenderFrameState } from '../render-frame-state.js';
import { resolveWorldMaterial, webgpuPort } from './registry.js';
import { drawTemporalDebug, TemporalSurface } from './world/temporal-surface.js';
import { noteSurfaceLight } from './post/common/surface-light.js';
import { LOOK } from './post/common/look.js';
import { sunUp } from './post/glare/exposure-meter.js';
import { TemporalInputs } from './world/temporal-inputs.js';
import { IndirectLight } from './post/indirect-light.js';
import { WebGPUFramePacer } from './frame-pacer.js';
import { renderWithStableCulling, WorldForegroundPass } from './world/foreground.js';
import { makeSubmergedBackground } from './world/submerged-background.js';
import { prewarmLandSky } from './world/land-sky.js';
import { prewarmSeaWaves } from './world/sea-waves.js';
import { waterBehind } from './world/water-behind.js';

/* ------------------------------------------------------------ inert passes */

// Every property path and call main.js makes on a not-yet-migrated pass, so
// wiring the real pass later has an exact interface list (NMS.webgpuInert()).
export const inertPassLog = new Map();

const note = (path) => inertPassLog.set(path, (inertPassLog.get(path) || 0) + 1);

/**
 * A pass that accepts anything and does nothing. Property reads return nested
 * stand-ins, calls return undefined, assignments are remembered, `enabled`
 * defaults to false and numeric coercion yields 0.
 */
export function inertPass(name) {
  const make = (path) => {
    const values = new Map();
    const target = function inert() {};
    return new Proxy(target, {
      get(_, prop) {
        if (prop === Symbol.toPrimitive) return (hint) => (hint === 'string' ? '' : 0);
        if (prop === 'then' || typeof prop === 'symbol') return undefined;
        if (prop === 'isInertPass') return true;
        if (values.has(prop)) return values.get(prop);
        if (prop === 'enabled') return false;
        const child = make(`${path}.${String(prop)}`);
        values.set(prop, child);
        return child;
      },
      set(_, prop, value) {
        note(`${path}.${String(prop)} =`);
        values.set(prop, value);
        return true;
      },
      apply() {
        note(`${path}()`);
        return undefined;
      },
    });
  };
  return make(name);
}

/* ------------------------------------------- unmigrated material guard */

// GLSL ShaderMaterial / RawShaderMaterial (and onBeforeCompile patches) cannot run on WebGPU; one invalid
// pipeline also invalidates the whole command buffer it was encoded into.
// Until each is migrated (C2-C7), objects using them are hidden for the
// duration of every render call and inventoried here (NMS.webgpuInert()).
export const unmigratedMaterials = new Map();

const isWorld = (material) => Boolean(resolveWorldMaterial(material));
const auxiliaryWorlds = new WeakMap();
const framePipelines = new WeakMap();
// A built-in material with an onBeforeCompile patch would be converted to a
// node material without its GLSL patch and draw as something else (raw albedo,
// no custom lighting). Until ported it is hidden like a ShaderMaterial.
const isPatched = (material) => material.onBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
const isUnmigrated = (material) => material && !isWorld(material) && !material.isNodeMaterial
  && (material.isShaderMaterial || material.isRawShaderMaterial || isPatched(material));

function skipThreeMaterial(material, object) {
  if (isWorld(material)) return true;
  if (!isUnmigrated(material)) return false;
  const kind = material.isShaderMaterial || material.isRawShaderMaterial ? material.type : `${material.type}+onBeforeCompile`;
  const key = `${kind}:${material.name || object.name || object.type}`;
  const entry = unmigratedMaterials.get(key) || { objects: new Set(), renders: 0 };
  entry.objects.add(object.name || object.type);
  entry.renders++;
  unmigratedMaterials.set(key, entry);
  return true;
}

// A world or foreground traversal can skip hundreds of native objects.
// Retain capacity across frames, but never keep a previous scene alive.
// Nested views need independent scopes until their render returns.
class HiddenMaterials {
  constructor() {
    this.items = [];
    this.count = 0;
    this.check = this.check.bind(this);
  }

  check(object) {
    const original = object.material;
    if (Array.isArray(original)) {
      // Only mixed rigs require a slot mask. Avoid closing over the
      // object on every visit, including the single-material fast path.
      let masked = null;
      for (let i = 0; i < original.length; i++) {
        if (!skipThreeMaterial(original[i], object)) continue;
        masked ??= original.slice();
        masked[i] = undefined;
      }
      if (!masked) return;
      object.material = masked;
      this.items[this.count++] = { object, original };
    } else if (skipThreeMaterial(original, object)) {
      this.items[this.count++] = object;
    }
  }

  hide(scene, candidates = null, targetScene = null) {
    if (candidates) {
      for (const object of candidates) if (object.visible) this.check(object);
    } else {
      scene?.traverseVisible?.(this.check);
      targetScene?.traverseVisible?.(this.check);
    }
    for (let i = 0; i < this.count; i++) {
      const entry = this.items[i];
      if (entry.isObject3D) entry.visible = false;
    }
  }

  restore() {
    for (let i = 0; i < this.count; i++) {
      const entry = this.items[i];
      if (entry.isObject3D) entry.visible = true;
      else entry.object.material = entry.original;
      this.items[i] = null;
    }
    this.count = 0;
  }
}

// r185's shadow pass copies each caster's alphaTest onto one shared override
// material. Material.alphaTest bumps `version` whenever it crosses zero, so a
// mix of cut-out and solid casters invalidated every caster's render object
// each frame and three recomputed its full material cache key per draw
// (~165 casters, about 2 ms of CPU per frame on the landed meadow view). A
// render object's pipeline is chosen when it is created, for its own caster,
// and the alphaTest value itself is read as a uniform, so the per-frame
// version bumps carry no information. Keep the value, drop the bump.
function pinShadowPassAlphaTest(material) {
  if (!material?.isShadowPassMaterial || Object.hasOwn(material, 'alphaTest')) return;
  Object.defineProperty(material, 'alphaTest', {
    configurable: true,
    get() { return this._alphaTest; },
    set(value) { this._alphaTest = value; },
  });
}

export function installUnmigratedMaterialGuard(renderer) {
  if (renderer.__unmigratedGuard) return;
  // r188 includes polygon offsets in the cache key and inverts them for reversed depth.
  const render = renderer.render.bind(renderer);
  const compileAsync = renderer.compileAsync.bind(renderer);
  const masks = [];
  const renderThree = (scene, camera) => {
    pinShadowPassAlphaTest(scene.overrideMaterial);
    const hidden = masks.pop() ?? new HiddenMaterials();
    // The native opaque draw immediately precedes this one. Reuse its
    // visible hierarchy, including objects outside the main camera mask
    // (three may render shadow layers). Compiles and other views traverse.
    const lists = framePipelines.get(renderer)?.world?.colorLists;
    const matched = lists?.scene === scene && lists.camera === camera
      && lists.mask === camera.layers.mask && lists.next === 'transparent';
    try {
      hidden.hide(scene, matched ? lists.materialObjects : null);
      return render(scene, camera);
    } finally {
      hidden.restore();
      masks.push(hidden);
    }
  };
  renderer.render = (scene, camera) => {
    const owner = auxiliaryWorlds.get(renderer);
    const target = renderer.getRenderTarget();
    if (owner?.scene === scene && camera !== owner.camera && target?.depthBuffer && !renderer.autoClear) {
      // Auxiliary world views issued inside the admitted frame (scope terrain,
      // then sky) use the caller's target, masks, clear and shadow policy.
      if (scene.matrixWorldAutoUpdate) scene.updateMatrixWorld();
      camera.updateWorldMatrix(true, false);
      renderer._updateCamera(camera);
      const world = owner.world ||= webgpuPort('world-renderer')(renderer);
      world.time = performance.now() / 1000;
      if (!world.frameGroup) world.beginFrame(scene, camera);
      else world.updateLights(scene, camera);
      // The programs of the main view write its motion and masks too. An own set of
      // those images lets this view be drawn with the same ones: others would all have
      // to be compiled first, and the picture stood still for a quarter of a minute.
      const main = owner.viewInputs, like = main && world.gpuTexture(owner.sceneTarget.texture).format === world.gpuTexture(target.texture).format;
      const aside = like ? owner.asideInputs ??= new TemporalInputs(renderer.backend.device) : null;
      if (aside) {
        aside.aside = true;
        aside.begin(target.width, target.height, false, new THREE.Vector2(), main.lighting, true);
      }
      const options = aside ? { temporal: aside } : undefined;
      world.draw(scene, camera, target, 'background', options);
      world.draw(scene, camera, target, 'opaque', options);
      renderThree(scene, camera);
      world.draw(scene, camera, target, 'transparent', options);
      return;
    }
    return renderThree(scene, camera);
  };
  // r185 queues references to RenderContext, then yields between pipeline
  // creations. Its cache is keyed by attachment layout: an intervening 2x2
  // warm draw can replace a queued context's textures and dispose them.
  // Lease a separate cache per in-flight job (RenderObject identity includes
  // its context). Keep matching attachments alive until its last pipeline.
  const idleContexts = [];
  renderer.compileAsync = (scene, camera, targetScene = null) => {
    const saved = renderer.getRenderTarget(), contexts = renderer._renderContexts;
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const depth = renderer.depth, stencil = renderer.stencil;
    const target = saved || (renderer.needsFrameBufferTarget
      ? renderer._getFrameBufferTarget() : renderer.getOutputRenderTarget());
    const scratch = target?.clone();
    const compileContexts = idleContexts.pop() || new contexts.constructor(renderer);
    const hidden = masks.pop() ?? new HiddenMaterials();
    let native;
    try {
      const frame = framePipelines.get(renderer);
      native = frame?.prewarm(scene, camera);
      hidden.hide(scene, null, targetScene);
      renderer._renderContexts = compileContexts;
      if (scratch) {
        scratch.setSize(1, 1, target.depth);
        renderer.setRenderTarget(scratch);
        // compileAsync reads the renderer flags where render reads the target.
        renderer.depth = scratch.depthBuffer;
        renderer.stencil = scratch.stencilBuffer;
      }
      const three = compileAsync(scene, camera, targetScene).finally(() => {
        scratch?.dispose();
        idleContexts.push(compileContexts);
      });
      return Promise.all([three, native]).then(([result]) => result);
    } catch (error) {
      native?.catch(() => {});
      scratch?.dispose();
      idleContexts.push(compileContexts);
      throw error;
    } finally {
      renderer._renderContexts = contexts;
      renderer.depth = depth;
      renderer.stencil = stencil;
      renderer.setRenderTarget(saved, face, mip);
      hidden.restore();
      masks.push(hidden);
    }
  };
  renderer.__unmigratedGuard = true;
}

export function unmigratedReport() {
  return Object.fromEntries([...unmigratedMaterials].map(([key, entry]) =>
    [key, { objects: [...entry.objects].slice(0, 6), renders: entry.renders }]));
}

/* -------------------------------------------------------- frame pipeline */

const HDR_TARGET = { type: THREE.HalfFloatType, depthBuffer: true };
// Explicit float depth textures: the WGSL world renderer draws into the same
// colour and (reversed) depth attachments as three.
const hdrTarget = (name) => {
  const target = new THREE.RenderTarget(1, 1, { ...HDR_TARGET, depthTexture: new THREE.DepthTexture(1, 1, THREE.FloatType) });
  target.texture.name = name;
  return target;
};

export class WebGPUFramePipeline {
  constructor(renderer, scene, camera, options = {}) {
    const { foregroundLayer = 1, interiorLayer = null } = options;
    if (!framePipelines.has(renderer)) framePipelines.set(renderer, this);
    this.isWebGPUFramePipeline = true;
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.foregroundPass = new WorldForegroundPass(
      interiorLayer === null ? foregroundLayer : [foregroundLayer, interiorLayer],
      { msaaSamples: options.foregroundMsaa },
    );
    this.parkedInteriorPass = interiorLayer === null ? null : new WorldForegroundPass(interiorLayer, { clearDepth: false });
    this.frameState = new RenderFrameState();
    this.fsrEnabled = false;
    this.indirectLight = new IndirectLight(renderer, options.indirectLight || {});
    this.fsrSharpness = 0.55;
    this.displayWidth = 1;
    this.programPreparation = new AbortController();
    this.frameSubmissionActive = false;
    const queue = renderer.backend?.device?.queue;
    this.framePacer = queue?.onSubmittedWorkDone ? new WebGPUFramePacer(queue) : null;
    this.profiler = null;

    // Offscreen HDR pair: compile targets for prewarm and private draws.
    const readBuffer = hdrTarget('webgpu.frame.read');
    const writeBuffer = hdrTarget('webgpu.frame.write');
    // The presented frame: linear HDR, tone mapped to the canvas by outputQuad.
    this.sceneTarget = hdrTarget('webgpu.frame.scene');
    this.world = null;
    this.outputQuad = null;
    this.composer = {
      readBuffer,
      writeBuffer,
      renderToScreen: true,
      passes: [],
      setSize: (w, h) => { readBuffer.setSize(w, h); writeBuffer.setSize(w, h); this.sceneTarget.setSize(w, h); },
      setPixelRatio: () => {},
    };

    // Not migrated yet: inert until the WGSL ports land.
    // The WGSL pass ports (src/webgpu/post/, via src/webgpu/world/post-chain.js)
    // under the names main.js uses; the rest stay inert until ported.
    this.post = webgpuPort('post-chain')?.(renderer, camera, options) || null;
    const post = this.post;
    const real = post ? {
      atmospherePass: post.atmosphere, cloudPass: post.cloud, gtaoPass: post.gtao, blackHolePass: post.blackHole,
      portalComposite: post.portal, warp: post.warp, grade: post.grade, bloom: post.bloom,
    } : {};
    for (const name of ['atmospherePass', 'cloudPass', 'gtaoPass', 'blackHolePass', 'portalComposite',
      'warp', 'grade', 'bloom', 'renderPass']) {
      this[name] = name in real ? real[name] : inertPass(name);
    }
    this.smaa = post?.smaa ?? null; // prewarm and portal views toggle it
    this.activePlanet = null;
    this._viewportWidth = 0;
    this._viewportHeight = 0;
  }

  async enableFsr(debug) {
    this.upscaler = await FsrUpscaler.create(this.renderer.backend.device);
    this.fsrDebug = debug;
    if (this.post.cloud) this.post.cloud.captureMotion = true;
    this.fsrEnabled = true;
    this.post.setTemporalAA(true);
  }

  resolveFsr(read) {
    const { upscaler, renderer, temporalSurface, frameState, camera } = this;
    const { current, previous } = frameState;
    const [motionVectors, reactiveMask, transparencyMask, depth] = temporalSurface.images;
    const output = this.post.reconstructed;
    renderer.initRenderTarget(output);
    upscaler.setSize(read.width, read.height, output.width, output.height, this.world.gpuTexture(output.texture));
    upscaler.dispatch({ color: this.world.gpuTexture(read.texture), motionVectors, reactiveMask,
      transparencyMask, depth, cameraNear: camera.near, cameraFar: camera.far,
      cameraFovVertical: camera.fov * Math.PI / 180, jitter: current.jitterPixels.toArray(),
      frameTimeDelta: frameState.valid ? 1000 * (current.deformationTime - previous.deformationTime) : 16.67,
      reset: !frameState.valid, sharpness: this.fsrSharpness,
      lens: this.post.window?.orbit > 0 ? this.post.window.reach : 0 });
    const device = renderer.backend.device;
    if (['history', 'motion', 'reactive', 'composition'].includes(this.fsrDebug)) {
      renderer.setRenderTarget(null);
      const canvas = renderer.getContext().getCurrentTexture();
      const age = this.fsrDebug === 'history' ? temporalSurface.historyAge(frameState.valid) : null;
      drawTemporalDebug(device, canvas, temporalSurface.images, age, this.fsrDebug);
      return null;
    }
    return output;
  }

  /* ---- sizing */
  setSize(width, height, dpr = 1, displayDpr = dpr) {
    this._viewportWidth = width;
    this._viewportHeight = height;
    const displayWidth = Math.max(1, Math.floor(width * displayDpr));
    const displayHeight = Math.max(1, Math.floor(height * displayDpr));
    let w = Math.max(1, Math.round(width * dpr)), h = Math.max(1, Math.round(height * dpr));
    this.displayWidth = displayWidth;
    if (this.upscaler) {
      // Three floors its drawing-buffer dimensions at fractional device DPR.
      w = Math.min(w, displayWidth);
      h = Math.min(h, displayHeight);
      this.fsrEnabled = w >= 8 && h >= 8 && w * h * 4 <= this.renderer.backend.device.limits.maxStorageBufferBindingSize;
      this.post.setTemporalAA(this.fsrEnabled);
    }
    this.composer.setSize(w, h);
    if (this.upscaler) this.post.setSize(w, h, displayWidth, displayHeight);
    else this.post?.setSize(width * dpr, height * dpr, width * displayDpr, height * displayDpr);
    this.invalidateTemporalHistory('resize');
  }

  /**
   * Eye adaptation to the visible star (default star look): the exposure
   * multiplier for this frame. atmosphere: 0 in space .. 1 in a sunlit sky.
   */
  starAdaptation(dt, options) {
    const film = LOOK.film && this.post?.film && !this.post.window?.active ? this.post.filmShare : 0;
    return this.post?.glare?.adapt(dt, { ...options, film, sun: sunUp(this.indirectLight?.lightingFrame) }) ?? 1;
  }

  /** What is shown of the suns (star.js), for the rays of them in the picture. */
  setSuns(suns) { if (this.post?.glare) this.post.glare.suns = suns; }

  /** From aboard the world outside has an exposure of its own; null anywhere else. Returns what to expose the picture at. */
  windowExposure(dt, options) {
    const { window: pane, glare } = this.post ?? {};
    if (!pane) return;
    if (options) options.sun = sunUp(this.indirectLight?.lightingFrame);
    if (!options === !pane.active) return options ? pane.follow(dt, options) : undefined;
    if (options) {
      pane.stops = glare.sceneStops;
      glare.sceneStops = 0;
      return pane.follow(dt, options);
    }
    glare.sceneStops = pane.stops;
    pane.rest();
  }

  /** From outside, above the air: the print of the sunlit world below, for it alone; null anywhere else. */
  worldPrint(options) {
    const pane = this.post?.window;
    if (pane && !pane.active) pane.overlook(options ?? { exposure: 1, orbit: 0, reach: 1 });
  }

  /* ---- world binding */
  setActiveAtmosphere(planet, nav) {
    this.activePlanet = planet || null;
    this.atmospherePass.setActivePlanet?.(planet, nav);
    this.cloudPass?.setActivePlanet?.(this.atmospherePass.activePlanet ?? planet);
  }

  /* ---- temporal state */
  invalidateTemporalHistory(reason = 'explicit') {
    this.frameState.invalidate(reason);
    this.frameState.sequence = 0;
    this.post?.resetHistory();
  }

  setTemporalAAEnabled() { return this.temporalState(); }

  temporalState() {
    return {
      enabled: this.fsrEnabled,
      debugMode: this.fsrDebug || 'off',
      jitterEnabled: this.fsrEnabled,
      jitterPixels: this.frameState.previous.jitterPixels.toArray(),
      historyValid: this.fsrEnabled && this.frameState.valid,
      sequence: this.frameState.sequence,
      epoch: this.frameState.epoch,
      reason: this.frameState.reason,
      exposure: this.renderer.toneMappingExposure ?? 1,
    };
  }

  /* ---- preparation and submission */

  // WebGPU compiles pipelines through compileAsync (program-preparation.js),
  // so a preparation runs immediately rather than waiting for a frame turn.
  // Its draw capability renders a private frame into the offscreen pair.
  prepare(work, { signal, isCurrent } = {}) {
    if (signal?.aborted) return Promise.reject(Object.assign(new Error('Preparation cancelled'), { code: 'aborted' }));
    if (isCurrent && !isCurrent()) return Promise.resolve(undefined);
    try {
      let drawn = false;
      const draw = (options) => {
        if (drawn) throw Error('Frame has already been drawn');
        drawn = true;
        return this.#renderScene(options, true);
      };
      return Promise.resolve(work(draw));
    } catch (error) {
      return Promise.reject(error);
    }
  }

  prewarm(scene, camera, { programsOnly = false, orbital = false } = {}) {
    this.world ||= webgpuPort('world-renderer')?.(this.renderer);
    return this.world?.prewarm(scene, camera, this.sceneTarget, {
      programsOnly,
      // (a game that opens at a station sees the ground only from orbit until it has opened)
      orbital: orbital || Boolean(this.highOpening?.()),
      foreground: this.foregroundPass, parked: this.parkedInteriorPass,
      temporal: this.fsrEnabled,
      lighting: Boolean(this.indirectLight?.enabled && (!orbital || this.indirectLight.debug)),
    });
  }

  // Everything drawn in full light has another program for it. Compiling the one of the
  // ground in the frame that first needs it takes seconds, so the light waits for them all.
  #fullLightReady(camera) {
    if (!this.world || !this.lightWaits) return true;
    const wait = this.fullLight ??= { done: false, since: performance.now() };
    if (!wait.started) {
      wait.started = true;
      const finish = () => { wait.done = true; };
      this.prewarm(this.scene, camera, { programsOnly: true }).then(finish, finish);
    }
    if (!wait.done && performance.now() - wait.since < 20000) return false;
    this.fullLight = null;
    return true;
  }

  /** The skin of bent space round the ship (src/voyage-shell.js). */
  setVoyageShell(shell) {
    if (this.post) this.post.voyage.shell = shell;
  }

  /** The burning air of an entry (src/entry-plasma.js). */
  setEntryPlasma(plasma) {
    if (this.post) this.post.entry.plasma = plasma;
  }

  /** Eyes that open (src/waking.js). */
  setWaking(waking) {
    if (this.post) this.post.eyes.waking = waking;
  }

  async prewarmPostPasses() {
    this.world ||= webgpuPort('world-renderer')?.(this.renderer);
    this.world?.vegetation?.prewarm();
    this.post?.gtao?.prewarm();
    await Promise.all([this.post?.cloud?.prewarm(), this.post?.atmosphere?.prewarm(), this.indirectLight?.prewarm?.(),
      LOOK.mist && this.post?.mist?.prewarm(),
      this.post?.voyage.shell && this.post.voyage.prewarm(), this.post?.holo.prewarm(),
      this.post?.entry.plasma && this.post.entry.prewarm(), this.post?.eyes.waking && this.post.eyes.prewarm(),
      (LOOK.landsky || LOOK.mist) && prewarmLandSky(this.renderer.backend.device),
      LOOK.sea && prewarmSeaWaves(this.renderer.backend.device)]);
  }

  submitFrame(work) {
    if (typeof work !== 'function') throw new TypeError('Frame submission requires synchronous work');
    if (this.frameSubmissionActive) throw Error('Frame submission is already active');
    this.frameSubmissionActive = true;
    const renderer = this.renderer;
    const target = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    let drawn = false, worldBlocked = false;
    const previousOwner = auxiliaryWorlds.get(renderer);
    auxiliaryWorlds.set(renderer, this);
    try {
      const result = work((options) => {
        if (drawn) throw Error('Frame has already been drawn');
        drawn = true;
        auxiliaryWorlds.delete(renderer);
        const rendered = this.#renderScene(options, false);
        if (rendered === false) worldBlocked = true;
        return rendered;
      });
      if (result && typeof result.then === 'function') throw new TypeError('Frame submission work must be synchronous');
      return !worldBlocked;
    } finally {
      if (previousOwner) auxiliaryWorlds.set(renderer, previousOwner);
      else auxiliaryWorlds.delete(renderer);
      renderer.setRenderTarget(target, face, mip);
      this.frameSubmissionActive = false;
    }
  }

  render(options) {
    return this.submitFrame((draw) => draw(options));
  }

  #updateLandingSurface(ship) {
    const planet = ship?.parkedPlanet, pad = ship?.parkedLocal;
    const desc = planet?.terrainMaterial?.userData.wgslWorld;
    if (this.landingSurface) this.landingSurface.landingPad.w = 0;
    this.landingSurface = desc?.landingPad ? desc : null;
    if (!this.landingSurface || !pad || ship.hoverMode || ship.afloat || ship.orbitalStandby) return;
    const sample = this.landingSample ??= { direction: new THREE.Vector3(), cellSize: 0 };
    if (sample.pad !== pad || sample.planet !== planet || !pad.equals(sample.position)) {
      sample.pad = pad;
      sample.planet = planet;
      sample.position = pad.clone();
      sample.direction.copy(pad).normalize();
      sample.ground = planet.surfaceRadius(sample.direction);
    }
    const displayed = planet.lod.renderedRadiusAt(sample.direction, sample);
    if (displayed == null) return;
    const length = ship.def.dims.tailZ - ship.def.dims.noseZ;
    const weight = THREE.MathUtils.smoothstep(sample.cellSize, length * 0.5, length);
    if (!weight) return;
    desc.landingPad.set(pad.x, pad.y, pad.z, (sample.ground - displayed) * weight);
    // At least the three vertices of the triangle under the hull must get
    // the full correction, even when the ship stands on a cube-face edge.
    desc.landingRadius.value = Math.max(length, 3 * sample.cellSize);
  }

  #renderScene({ origin = this.camera.position, context = this.scene, timeEpoch = null, underwater = false,
    parkedShip = null, cameraMode = null, enclosure = null } = {}, privateFrame) {
    const renderer = this.renderer, camera = this.camera;
    const saved = renderer.getRenderTarget();
    const face = renderer.getActiveCubeFace(), mip = renderer.getActiveMipmapLevel();
    const autoClear = renderer.autoClear;
    const mask = camera.layers.mask;
    const scene = this.scene, autoUpdate = scene.matrixWorldAutoUpdate;
    this.#updateLandingSurface(parkedShip);
    if (underwater && scene.fog?.isFogExp2 && scene.fog.density > 0) {
      if (!this.submergedBackground) {
        this.submergedBackground = makeSubmergedBackground();
        scene.add(this.submergedBackground);
      }
      this.submergedBackground.visible = true;
    }
    const present = this.composer.renderToScreen && !privateFrame;
    const temporal = present && this.fsrEnabled;
    const lighting = present && !!this.post && this.indirectLight.beginView(camera, enclosure,
      underwater || this.post.warp.enabled || this.post.portal.enabled, () => this.#fullLightReady(camera));
    const state = this.frameState;
    renderer._updateCamera(camera);
    if (present) {
      const cut = [cameraMode, underwater, this.portalComposite.enabled, this.warp.enabled].join('/');
      // The portal handoff exchanges the destination cloud history. Only the
      // main view's projection correspondence is discontinuous at that cut.
      if (this.lastView !== cut && state.valid) state.invalidate('view-transition');
      this.lastView = cut;
      state.begin(camera, origin, {
        context, timeEpoch, body: this.activePlanet, exposure: renderer.toneMappingExposure ?? 1,
      });
      if (!state.valid) this.post?.glare?.resetMeter();
      state.current.deformationTime = performance.now() / 1000;
      if (temporal) {
        if (!state.valid) state.sequence = 0;
        const { width, height } = this.sceneTarget;
        const j = jitterOffset(state.sequence, jitterPhaseCount(width, this.displayWidth));
        state.current.jitterPixels.fromArray(j);
        state.current.jitterNdc.set(-2 * j[0] / width, 2 * j[1] / height);
      }
    }
    const inputs = temporal || lighting ? this.temporalInputs ??= new TemporalInputs(renderer.backend.device) : null;
    const drawOptions = inputs ? { temporal: inputs } : undefined;
    if (present) this.viewInputs = inputs;
    try {
      if (inputs) {
        inputs.begin(this.sceneTarget.width, this.sceneTarget.height, state.valid, state.current.jitterPixels, lighting, true);
        inputs.diffuseShare = lighting && this.indirectLight.diffuse ? this.indirectLight.fillShare : 0;
        if (state.valid) {
          inputs.frame.eye = camera;
          inputs.frame.still = state.groundBefore(this.stillMatrix ??= new THREE.Matrix4())
            .premultiply(state.previous.view).multiply(camera.matrixWorld);
        }
      }
      const target = privateFrame || (!this.post && !present) ? this.composer.readBuffer : this.sceneTarget;
      renderer.setRenderTarget(target);
      renderer.clear();
      // WGSL world surfaces first (backdrop, then opaque terrain/water), so
      // three's objects depth-test against them in the same attachments.
      this.world ||= webgpuPort('world-renderer')?.(renderer) || null;
      if (this.world) {
        // One world-matrix update serves the whole frame. Otherwise three
        // repeats it for the main render, its sun shadow render and every
        // foreground layer (together 2.8 ms/frame on the landed meadow view
        // before this). Nothing
        // between these draws moves scene objects; per-draw hooks only set
        // uniforms.
        if (autoUpdate) scene.updateMatrixWorld();
        scene.matrixWorldAutoUpdate = false;
        // The game camera is a scene child. Updating it a second time also
        // walks the attached cockpit, weapon and skydive hierarchies.
        if (!autoUpdate || camera.parent !== scene) camera.updateMatrixWorld();
        this.world.time = present ? state.current.deformationTime : performance.now() / 1000;
        if (this.world.lights) this.world.lights.shadowTurn = temporal ? 5.588238 * (state.sequence % 64) : 0;
        // Lights and the sun shadow map for this camera, before any surface.
        this.world.beginFrame(this.scene, camera);
        if (temporal) state.applyCameraJitter(camera);
        this.world.draw(this.scene, camera, target, 'background', drawOptions);
        this.world.draw(this.scene, camera, target, 'opaque', drawOptions);
      }
      renderer.autoClear = false;
      renderWithStableCulling(renderer, scene, camera, inputs ? state.current.projection : null,
        inputs, inputs && this.world.gpuTexture(target.texture));
      // Blended world surfaces (coronae, atmosphere shells) over three's scene.
      const behind = this.world && waterBehind(this.world.device);
      behind?.take(this.world.gpuTexture(target.depthTexture || renderer._textures.get(target).depthTexture));
      this.world?.draw(this.scene, camera, target, 'transparent', drawOptions);
      behind?.done();
      this.parkedInteriorPass?.draw(renderer, this.scene, camera, this.world, target, target, false, inputs ? state : null, inputs);
      if (lighting) this.indirectLight.apply(this.world, target, camera, inputs, state);
      const drawForeground = (into, reuseColor) => {
        if (temporal) {
          this.temporalSurface ??= new TemporalSurface(renderer.backend.device);
          this.temporalSurface.compose(inputs, state, camera, this.world.gpuTexture(target.depthTexture),
            this.world.gpuTexture(target.texture), this.world.gpuTexture(into.texture), false,
            this.post.cloud?.enabled && this.post.cloud.activePlanet && this.post.cloud.motionProjection ? {
              motionProjection: this.post.cloud.motionProjection,
              flight: this.post.cloud.marchUniforms.uFlightGrid.value,
              deck: this.world.gpuTexture(this.post.cloud.target.textures[1]),
              resolved: this.world.gpuTexture(this.post.cloud.compositeUniforms.tCloud.value),
            } : null, this.post.warp.enabled || this.post.portal.enabled || this.post.blackHole.enabled);
        }
        return this.foregroundPass.draw(renderer, scene, camera, this.world, into, target, reuseColor,
          inputs ? state : null, inputs, temporal ? this.temporalSurface : null, lighting ? this.indirectLight : null);
      };
      if (this.post && !privateFrame) {
        this.post.warp.jitterUv = temporal
          ? (this.warpJitter ??= new THREE.Vector2()).set(state.current.jitterPixels.x / target.width,
            state.current.jitterPixels.y / target.height) : null;
        const resolve = lighting && this.indirectLight.debug ? () => this.indirectLight.presentDebug()
          : temporal ? read => this.resolveFsr(read) : null;
        if (present) {
          // full dark, out on a planet: neither dusk nor a cabin's lamps
          // (down the ramp a cabin's picture goes over to that of the world)
          const { lightingFrame: sky } = this.indirectLight;
          const pane = this.post.window, open = !this.indirectLight.indoor ? 1 : pane?.active ? pane.door : 0;
          // (colours begin to go some minutes after the last sun is down)
          const fading = 0.9 * THREE.MathUtils.smoothstep(-(sky?.openSky?.sunMu ?? 1), 0.03, 0.15);
          const late = !sky ? 0 : Math.max(THREE.MathUtils.clamp(sky.night * 2.2 - 1.2, 0, 1), fading);
          const dark = !sky ? 0 : late * THREE.MathUtils.clamp((sky.proximity - 0.95) * 40, 0, 1);
          this.grade.uniforms.uNight.value = dark * open;
          // (by moonlight the picture keeps the print that its exposure was made for)
          const outdoors = sky && !underwater ? THREE.MathUtils.smoothstep(sky.proximity, 0.9, 0.98) * (1 - late) : 0;
          this.post.filmShare = outdoors * open;
          if (pane) Object.assign(pane, { night: dark, share: outdoors }); // (from the seat, beyond the glass alone)
        }
        this.post.atmosphere.sunMaps = this.world?.shadow ?? null;
        if (this.post.cloud) this.post.cloud.sunMaps = this.post.atmosphere.sunMaps;
        noteSurfaceLight(renderer, LOOK.skyshare && lighting && this.world ? {
          surface: inputs.lightingImages[0], depth: inputs.baseImages[3], lights: this.world.lightsBuffer } : null);
        if (present) this.post.mist.follow({ world: this.world, planet: this.post.atmosphere.activePlanet, underwater,
          valid: state.valid, time: state.current.deformationTime });
        const hdr = this.post.run(this.scene, target, drawForeground, present, resolve, temporal ? state.current : null, this.foregroundPass);
        // PortalView samples this stable texture after the far world restores
        // the scene. The main view performs the display transform after compositing.
        if (!present) renderer.copyTextureToTexture(hdr.texture, this.composer.readBuffer.texture);
      } else {
        drawForeground(target);
        if (present) {
          this.outputQuad ||= webgpuPort('output-quad')?.(this.sceneTarget.texture) || null;
          renderer.setRenderTarget(null);
          this.outputQuad?.render(renderer);
        }
      }
      if (present) {
        if (temporal) state.restoreCameraProjection(camera);
        state.commit();
      }
    } catch (error) {
      if (present) {
        if (temporal) state.restoreCameraProjection(camera);
        state.abort();
      }
      throw error;
    } finally {
      camera.layers.mask = mask;
      if (this.submergedBackground) this.submergedBackground.visible = false;
      scene.matrixWorldAutoUpdate = autoUpdate;
      renderer.autoClear = autoClear;
      renderer.setRenderTarget(saved, face, mip);
    }
    return true;
  }

  /* ---- lifecycle */
  async compileAsync() { return this.renderer.compileAsync(this.scene, this.camera); }

  dispose() {
    if (this.submergedBackground) {
      this.submergedBackground.removeFromParent();
      this.submergedBackground.geometry.dispose();
      this.submergedBackground.material.dispose();
    }
    if (framePipelines.get(this.renderer) === this) framePipelines.delete(this.renderer);
    this.programPreparation.abort();
    this.upscaler?.dispose();
    this.world?.dispose();
    this.temporalSurface?.dispose();
    this.temporalInputs?.dispose();
    this.asideInputs?.dispose();
    this.indirectLight.dispose();
    this.foregroundPass.dispose();
    this.parkedInteriorPass?.dispose();
    this.post?.dispose();
    this.sceneTarget.dispose();
    this.composer.readBuffer.dispose();
    this.composer.writeBuffer.dispose();
  }
}
