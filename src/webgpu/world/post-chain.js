// WebGPU post chain (C1 wiring of the WGSL pass ports, docs/engine-webgpu.md).
// Same order as GameLegacyPipeline: GTAO -> atmosphere -> clouds -> black
// hole -> portal -> transit act on the world; the camera-attached
// foreground layers are drawn after them, then HDR bloom, tone mapping, SMAA
// and grade.
// Every world pass reads the one scene depth (reversed) next to the colour it
// is given; colour ping-pongs between two HDR targets.
import * as THREE from 'three/webgpu';
import { luminance, mix, renderOutput, saturation, smoothstep, texture, uniform } from 'three/tsl';
import { airSampleShare } from '../../atmosphere-quadrature.js';
import { AtmospherePassWebGPU } from '../post/atmosphere/atmosphere-pass.js';
import { GroundMistPassWebGPU } from '../post/atmosphere/ground-mist-pass.js';
import { LiteCloudPassWebGPU } from '../post/cloud/lite-cloud-pass.js';
import { GTAOPassWebGPU } from '../post/gtao/gtao-pass.js';
import { BlackHolePassWebGPU } from '../post/black-hole/black-hole-pass.js';
import { PortalCompositePassWebGPU } from '../post/portal/portal-composite-pass.js';
import { TransitPassWebGPU } from '../post/transit/transit-pass.js';
import { VoyageShellPassWebGPU } from '../post/voyage-shell-pass.js';
import { EntryPlasmaPassWebGPU } from '../post/entry-plasma-pass.js';
import { BloomPassWebGPU } from '../post/bloom-pass.js';
import { EyesPass } from '../post/eyes-pass.js';
import { GradePassWebGPU } from '../post/grade/grade-pass.js';
import { FilmPassWebGPU } from '../post/film/film-pass.js';
import { SMAAPassWebGPU } from '../post/smaa/smaa-pass.js';
import { GlarePassWebGPU, GLARE_THRESHOLD } from '../post/glare/glare-pass.js';
import { WindowExposure } from '../post/glare/window-exposure.js';
import { STAR_GLARE_ENABLED } from '../../star-look.js';
import { duskOnLand, lowSunOnLand, outdoorChroma } from './daylight-fill.js';
import { LOOK } from '../post/common/look.js';
import { HoloPass } from '../../atlas/holo-pass.js';

const hdr = (name, depth) => {
  const target = new THREE.RenderTarget(1, 1, {
    type: THREE.HalfFloatType,
    depthBuffer: depth,
    depthTexture: depth ? new THREE.DepthTexture(1, 1, THREE.FloatType) : null,
  });
  target.texture.name = name;
  return target;
};

export class WebGPUPostChain {
  constructor(renderer, camera, options = {}) {
    const { liteClouds = true, liteCloudOptions = {}, gtaoEnabled = true, realisticGrade = false } = options;
    this.renderer = renderer;
    this.atmosphere = new AtmospherePassWebGPU(renderer, camera, { airSamples: airSampleShare(liteCloudOptions.steps) });
    this.cloud = liteClouds ? new LiteCloudPassWebGPU(renderer, camera, this.atmosphere, liteCloudOptions) : null;
    this.mist = new GroundMistPassWebGPU(renderer, camera);   // it takes nothing up before there is mist
    this.gtao = gtaoEnabled ? new GTAOPassWebGPU(renderer, camera) : null;
    this.blackHole = new BlackHolePassWebGPU(renderer, camera, this.atmosphere);
    this.portal = new PortalCompositePassWebGPU(renderer, camera);
    this.warp = new TransitPassWebGPU(renderer);
    this.voyage = new VoyageShellPassWebGPU(renderer);
    this.holo = new HoloPass(renderer.backend.device);
    this.hologram = null;   // a HoloScene while the wrist's map is up
    this.entry = new EntryPlasmaPassWebGPU(renderer);
    this.eyes = new EyesPass(renderer);
    this.grade = new GradePassWebGPU(renderer, { realistic: realisticGrade });
    this.film = realisticGrade && LOOK.film ? new FilmPassWebGPU(renderer) : null;
    this.filmShare = 0;   // frame.js: how far the view is out of doors
    // The star glare (default star look, src/star-look.js) takes the pixels
    // above its threshold; the scene bloom keeps the rest. Each pixel is
    // spread by one PSF, so a large white disc does not also grow the scene
    // bloom's wide veil.
    this.glare = options.starGlare && STAR_GLARE_ENABLED ? new GlarePassWebGPU(renderer) : null;
    this.window = this.glare ? new WindowExposure(renderer, camera, this.film) : null;
    this.bloom = new BloomPassWebGPU(renderer, this.glare ? { ...options, bloomHandoff: GLARE_THRESHOLD } : options);
    // The WebGPU Off (SMAA) option resolves the tone-mapped frame before grade.
    this.smaa = new SMAAPassWebGPU(renderer);
    this.smaaOutput = this.smaa ? hdr('webgpu.post.smaa', false) : null;
    // The ping-pong pair carries its own depth for the foreground layers.
    this.a = hdr('webgpu.post.a', true);
    this.b = hdr('webgpu.post.b', true);
    this.reconstructed = hdr('webgpu.post.fsr', false);
    // FSR writes its final colour directly into this HDR attachment.
    this.reconstructed.texture.isStorageTexture = true;
    this.display = hdr('webgpu.post.display', false);
    // Into a render target three resolves renderOutput's defaults to "no tone
    // mapping, linear": the renderer's transform is passed explicitly (what
    // OutputPass applies before the grade on WebGL).
    const toneMapped = new THREE.MeshBasicNodeMaterial();
    this.toneSource = texture(this.a.texture);
    this.toneOutput = renderOutput(this.toneSource, renderer.toneMapping, renderer.outputColorSpace);
    // The curve bleaches what is bright. The dark parts keep the chroma they have.
    this.chroma = uniform(1);
    const bright = smoothstep(0.08, 0.36, luminance(this.toneOutput.rgb));
    toneMapped.colorNode = saturation(this.toneOutput.rgb, mix(1, this.chroma, bright));
    this.toneMaterial = toneMapped;
    toneMapped.toneMapped = false;
    toneMapped.depthTest = false;
    toneMapped.depthWrite = false;
    this.toneQuad = new THREE.QuadMesh(toneMapped);
    // Without the grade, three's own canvas output applies the one transform.
    const plain = new THREE.MeshBasicNodeMaterial();
    this.plainSource = texture(this.a.texture);
    plain.colorNode = this.plainSource;
    plain.depthTest = false;
    plain.depthWrite = false;
    this.plainQuad = new THREE.QuadMesh(plain);
    this.width = 1;
    this.height = 1;
  }

  // Performance starts without this pass. Attach it only after an explicit
  // request, then reuse it across subsequent toggles and normal resizes.
  ensureGtao(camera) {
    if (!this.gtao) {
      this.gtao = new GTAOPassWebGPU(this.renderer, camera);
      this.gtao.enabled = false;
      this.gtao.setSize(this.width, this.height);
      this.gtao.prewarm();
    }
    return this.gtao;
  }

  setSize(width, height, displayWidth = width, displayHeight = height) {
    // EffectComposer gives bloom the unrounded CSS size times pixel ratio.
    // Rounding before halving can change the first mip at fractional DPR.
    this.bloom.setSize(displayWidth, displayHeight);
    this.glare?.setSize(Math.round(displayWidth), Math.round(displayHeight));
    this.smaa?.setSize(width, height);
    width = Math.max(1, Math.round(width));
    height = Math.max(1, Math.round(height));
    this.width = width;
    this.height = height;
    this.a.setSize(width, height);
    this.b.setSize(width, height);
    this.display.setSize(Math.round(displayWidth), Math.round(displayHeight));
    this.reconstructed.setSize(Math.round(displayWidth), Math.round(displayHeight));
    this.film?.setSize(Math.round(displayWidth), Math.round(displayHeight));
    this.smaaOutput?.setSize(width, height);
    this.gtao?.setSize(width, height);
  }

  /**
   * sceneTarget: world colour + scene depth. drawForeground(target) renders the
   * camera-attached layers and may hand back the resolved HDR target.
   * Present to the canvas unless a target is given (private prewarm frames).
   */
  run(scene, sceneTarget, drawForeground, present = true, resolve = null, cloudView = null, foreground = null) {
    const sceneDepth = sceneTarget.depthTexture;
    let read = sceneTarget;
    let write = this.a;
    const view = (target) => ({ texture: target.texture, depthTexture: sceneDepth, width: target.width, height: target.height });
    // Air and cloud passes own distinct uniform buffers. Keep their ping-
    // pong dependency on the GPU and flush before any downstream pass.
    const device = this.renderer.backend.device;
    const sky = !this.closedBay && this.atmosphere.enabled && this.cloud?.enabled && this.cloud.activePlanet
      ? device.createCommandEncoder({ label: 'atmosphere and clouds' }) : null;
    if (scene?.userData?.blackHoles?.size || this.blackHole.activeBlackHole) this.blackHole.syncFromScene(scene);
    const surface = sky ? this.cloud.prepareSurfaceShadow(sky, cloudView, sceneTarget.height) : null;
    let ao = null;
    for (const pass of [this.gtao, this.atmosphere, this.cloud, this.blackHole, this.portal, this.warp]) {
      if (!pass?.enabled || (this.closedBay && (pass === this.cloud || pass === this.atmosphere))) continue;
      if (pass === this.gtao && sky && sceneDepth) {
        ao = pass.render(view(read), null, null, sky);
        continue;
      }
      const inSky = pass === this.atmosphere || pass === this.cloud;
      pass.render(view(read), write, pass === this.cloud ? cloudView : null,
        inSky ? sky : null, inSky ? surface : null, pass === this.atmosphere ? ao : null);
      if (sky && pass === this.cloud) device.queue.submit([sky.finish()]);
      read = write;
      write = read === this.a ? this.b : this.a;
      // The mist lies before the clouds, for an eye that is under them.
      if (present && pass === (this.cloud?.enabled ? this.cloud : this.atmosphere)) {
        scene?.userData?.lifeOptics?.render(this.renderer, read, sceneDepth, this.atmosphere.camera);
        this.mist.render(read, sceneDepth);
      }
    }
    // A pass chain that drew nothing leaves the world in sceneTarget: its
    // depth is the scene's, which the foreground clears anyway.
    const dusk = duskOnLand(this.atmosphere.lightingFrame), gold = lowSunOnLand(this.atmosphere.lightingFrame);
    if (this.window) { this.window.dusk = dusk; this.window.gold = gold; }
    if (present && this.window?.render(read, write, sceneDepth)) {
      read = write;
      write = read === this.a ? this.b : this.a;
    }
    if (present && this.voyage.before) {
      this.voyage.render(read, write);
      read = write;
      write = read === this.a ? this.b : this.a;
    }
    if (present && this.entry.before) {
      this.entry.render(read, write, sceneDepth);
      read = write;
      write = read === this.a ? this.b : this.a;
    }
    read = drawForeground(read, true) ?? read;
    // The air that burns round her is laid over ship and sky by her own depth.
    if (present && this.entry.after && read !== sceneTarget && read.depthTexture && !(read.samples > 1)) {
      write = read === this.a ? this.b : this.a;
      read = this.entry.render(read, write, read.depthTexture);
    }
    // WebGL's TAA resolve goes here when enabled. UnrealBloomPass adds
    // directly into the current HDR readBuffer and never swaps the pair.
    if (resolve) {
      read = resolve(read);
      if (!read) return null; // Diagnostic output was presented directly.
    }
    // What the wrist draws in the air: in the finished picture, before the lens takes its light.
    if (present && this.hologram) {
      const { backend } = this.renderer;
      // (in the seat the arm is drawn with the flight deck, over the world and in a depth of its own)
      const near = foreground?.ownDepth;
      this.holo.render(backend.get(read.texture).texture, backend.get(sceneDepth).texture, this.hologram, near ? backend.get(near).texture : undefined);
    }
    // The voyage's skin bends the finished picture, ship and all.
    if (present && this.voyage.after) read = this.voyage.render(read);
    // (what is dimmed behind the hologram is not a darker world: the eye stays as it was)
    this.glare?.aim(this.atmosphere.camera);
    if (this.glare?.enabled) this.glare.prepare(read, { meter: present && !(this.hologram?.veil.amount > 0), bloom: this.bloom });
    else this.bloom.render(read);
    if (!present) return read;
    if (this.eyes.on) read = this.eyes.render(read);
    else if (this.eyes.out) this.eyes.rest();
    this.toneSource.value = read.texture;
    this.chroma.value = outdoorChroma(this.atmosphere.lightingFrame);
    const renderer = this.renderer;
    if (this.toneOutput.getToneMapping() !== renderer.toneMapping || this.toneOutput.outputColorSpace !== renderer.outputColorSpace) {
      this.toneOutput.setToneMapping(renderer.toneMapping);
      this.toneOutput.outputColorSpace = renderer.outputColorSpace;
      this.toneMaterial.needsUpdate = true;
    }
    const smaa = !resolve && this.smaa?.enabled && this.smaa.ready ? this.smaa : null;
    const film = LOOK.film && renderer.toneMapping === THREE.AgXToneMapping ? this.film : null;
    this.grade.uniforms.uPrinted.value = film ? this.filmShare : 0;
    if (this.grade.enabled || smaa) {
      if (film) {
        film.render(read, this.display, { exposure: renderer.toneMappingExposure, share: this.filmShare,
          night: this.grade.uniforms.uNight.value, glow: this.chroma.value - 1, dusk, gold });
      } else {
        renderer.setRenderTarget(this.display);
        this.toneQuad.render(renderer);
      }
      renderer.setRenderTarget(null);
      // As on WebGL, the last enabled pass draws to the canvas.
      if (!this.grade.enabled) smaa.render(this.display, null);
      else this.grade.render(smaa?.render(this.display, this.smaaOutput) ? this.smaaOutput : this.display, null);
    } else {
      this.plainSource.value = read.texture;
      renderer.setRenderTarget(null);
      this.plainQuad.render(renderer);
    }
    return null;
  }

  /** TAA replaces SMAA (GameLegacyPipeline.setTemporalAAEnabled). */
  setTemporalAA(enabled) {
    if (this.smaa) this.smaa.enabled = !enabled;
  }

  resetHistory() {
    this.cloud?.resetHistory();
    this.glare?.resetMeter();
  }

  dispose() {
    for (const pass of [this.atmosphere, this.mist, this.cloud, this.gtao, this.blackHole, this.portal, this.warp, this.voyage, this.entry, this.eyes, this.bloom, this.glare, this.window, this.smaa, this.grade, this.film]) pass?.dispose?.();
    this.a.dispose();
    this.b.dispose();
    this.reconstructed.dispose();
    this.display.dispose();
    this.smaaOutput?.dispose();
  }
}
