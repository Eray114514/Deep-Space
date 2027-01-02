// Stellar glare and eye adaptation for the WebGPU post chain (default star
// look, src/star-look.js).
//
// Glare: the star's photosphere emits far above the scene; pixels above a
// high threshold are spread by a sum of Gaussians (one per pyramid level)
// approximating a lens/eye PSF, and added back to the HDR frame. The halo is
// therefore a consequence of the visible disc: a planet limb, the hull or the
// canopy frame occluding the disc removes its glare in the same frame. Inside
// a lit atmosphere the long tail is mostly handed to the atmosphere's own Mie
// forward scattering, so the two do not stack.
//
// Eye adaptation: the mean stellar radiance of the frame (one pyramid level
// read back asynchronously) says how much of the view the star fills. While
// the star is a small blinding disc the scene keeps its exposure; as it grows
// the exposure comes down smoothly (log domain, asymmetric rates) until the
// photosphere shows its surface.
import { HalfFloatType, Quaternion, RenderTarget, Vector2, Vector3 } from 'three';
import { approachExposure, measureRadiance, printBias } from './exposure-meter.js';
import { WgslPass } from '../wgsl-pass.js';
import { LOOK } from '../common/look.js';
import { glareCompositeWGSL, glareDownsampleWGSL, glarePrefilterWGSL, glareUpsampleWGSL } from './glare-wgsl.js';

// Pyramid level k holds 1/2^(k+1) resolution and adds a Gaussian of width
// about 2^k pixels. Weights falling by 2^-0.8 per octave give a theta^-2.8
// power-law PSF over two decades of angle: no step between a "core" and a
// "skirt" that would read as a ring around a large disc. The first four
// levels melt the limb into the glow, the coarse ones carry the long tail.
const PSF_RATIO = 0.58;
const PSF_PEAK = 0.11;
const CORE_WEIGHTS = [0, 1, 2, 3].map((k) => PSF_PEAK * PSF_RATIO ** k);
const TAIL_WEIGHTS = [4, 5, 6, 7].map((k) => PSF_PEAK * PSF_RATIO ** k);
// Of ordinary light a lens scatters some hundredths: this share of it takes the
// way of a star's. In space, next to black, a tenth of that shows as much.
const VEIL = 0.09, VEIL_IN_SPACE = 0.4;
// Per level, green and blue fall behind red by this much (times 1 and 2.2).
const SKIRT_WARMTH = 0.012;
const ONE = [1, 1, 1, 0];
const LEVELS = CORE_WEIGHTS.length + TAIL_WEIGHTS.length;
const METER_LEVEL = 4; // 1/32 resolution, read back for the eye adaptation
const READBACK_SLOTS = 3;

const SUN_LEVEL = 3; // 1/16: a sun in its planets' sky fits in a texel or two of it
// The glow of a sun (glare-wgsl.js): how wide its ball of white is (tangent), how bright, and of that the line across it
// and the breath of it over the picture. In air both of these are lost: the sky about the sun is brighter.
const GLOW = { size: 0.017, bright: 0.22, line: 0.0011, far: 0.0012 };
const GLOW_AREA = 1e-4;   // (so that the brightness above is a handy number)

// Scene-referred radiance above which a pixel counts as stellar (handed over
// from half of it). Lit scenes, lamps and engine glow stay below; the
// photosphere sits at tens.
export const GLARE_THRESHOLD = 6;
const CEILING = 24000;

// Exposure response m = (A / (A + E))^Q to the mean stellar radiance E of
// the frame. Measured on the home star: about 0.9 at 20 stellar radii, 0.6
// at 8, 0.1 at 3 and the floor at 1.7, where the near-field surface then
// looks as it did at exposure one before the star became a light source.
const ADAPT_KEY = 8.0;
const ADAPT_POWER = 2.7;
const ADAPT_MIN = 0.008;
// Rates (1/s) in log exposure: the eye closes down faster than it opens.
const RATE_DARKEN = 2.6;
const RATE_BRIGHTEN = 1.3;

function target(name) {
  const t = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  t.texture.name = 'glare.' + name;
  return t;
}

const _aim = new Vector3(), _turn = new Quaternion();
const sourceBinding = { 1: { uniform: 'source', sampler: true } };

export class GlarePassWebGPU {
  constructor(renderer) {
    this.enabled = true;
    this.renderer = renderer;
    this.device = renderer.backend.device;
    this.strength = 1;
    this.glow = { ...GLOW };
    this.suns = [];            // what the universe shows of them: where (group.position), and how large it is drawn (seen)
    this.tailScale = 1;
    this.down = Array.from({ length: LEVELS }, (_, i) => target('down' + i));
    this.up = Array.from({ length: LEVELS - 1 }, (_, i) => target('up' + i));

    this.prefilter = new WgslPass(renderer, {
      label: 'glare.prefilter',
      code: glarePrefilterWGSL,
      layout: [['threshold', 'f32'], ['ceiling', 'f32'], ['veil', 'f32']],
      uniforms: { threshold: { value: GLARE_THRESHOLD }, ceiling: { value: CEILING }, veil: { value: 0 }, source: { value: null } },
      textures: { 1: { uniform: 'source' } }, // textureLoad only: no sampler binding
    });
    this.downsample = this.down.slice(1).map((t, i) => new WgslPass(renderer, {
      label: 'glare.down' + (i + 1),
      code: glareDownsampleWGSL,
      layout: [['texel', 'vec2f']],
      uniforms: { texel: { value: new Vector2() }, source: { value: this.down[i].texture } },
      textures: sourceBinding,
    }));
    // up[i] = w_i * down[i] + tent(up[i + 1]); the coarsest pass reads down[last].
    this.upsample = this.up.map((t, i) => {
      const lower = i === LEVELS - 2 ? this.down[LEVELS - 1] : this.up[i + 1];
      return new WgslPass(renderer, {
        label: 'glare.up' + i,
        code: glareUpsampleWGSL,
        layout: [['weight', 'vec4f'], ['lowerScale', 'vec4f'], ['texel', 'vec2f']],
        uniforms: { texel: { value: new Vector2() }, weight: { value: [0, 0, 0, 0] }, lowerScale: { value: [1, 1, 1, 0] },
          source: { value: lower.texture } },
        textures: { ...sourceBinding, 3: { texture: this.down[i].texture } },
      });
    });
    this.composite = new WgslPass(renderer, {
      label: 'glare.composite',
      code: glareCompositeWGSL,
      layout: [['suns', 'array<vec4f, 2>'], ['glow', 'vec4f'], ['texel', 'vec2f'], ['view', 'vec2f'], ['strength', 'f32'], ['lost', 'f32']],
      uniforms: { suns: { value: new Float32Array(8) }, texel: { value: new Vector2() }, view: { value: new Vector2(1, 1) }, strength: { value: 1 }, lost: { value: 0 }, glow: { value: [GLOW.size, 0, 0, 0] }, picture: { value: null },
        source: { value: this.up[0].texture } },
      textures: { ...sourceBinding, 3: { texture: this.down[SUN_LEVEL].texture } },
      loadOp: 'load',
      targets: [{ blend: { color: { operation: 'add', srcFactor: 'one', dstFactor: 'src-alpha' }, alpha: { operation: 'add', srcFactor: 'zero', dstFactor: 'one' } } }],
    });

    // Eye adaptation state.
    this.readbacks = Array.from({ length: READBACK_SLOTS }, () => ({ buffer: null, size: 0, state: 'idle' }));
    this.meteredStellar = 0;
    this.meteredScene = 0;
    this.meteredBright = 0;
    this.sceneStops = 0;
    this.sequence = 0;
    this.lastSample = 0;
    this.meterFrames = 0;
    this.logExposure = 0;
    this.adaptationKey = ADAPT_KEY;
    this.air = 0;
  }

  setSize(width, height) {
    let w = Math.max(1, Math.round(width / 2));
    let h = Math.max(1, Math.round(height / 2));
    for (const t of this.down) {
      t.setSize(w, h);
      w = Math.max(1, Math.round(w / 2));
      h = Math.max(1, Math.round(h / 2));
    }
    for (let i = 0; i < this.up.length; i++) this.up[i].setSize(this.down[i].width, this.down[i].height);
    for (let i = 0; i < this.downsample.length; i++) {
      const src = this.down[i];
      this.downsample[i].uniforms.texel.value.set(1 / src.width, 1 / src.height);
    }
    for (let i = 0; i < this.upsample.length; i++) {
      const lower = i === LEVELS - 2 ? this.down[LEVELS - 1] : this.up[i + 1];
      this.upsample[i].uniforms.texel.value.set(1 / lower.width, 1 / lower.height);
    }
    this.composite.uniforms.texel.value.set(1 / this.up[0].width, 1 / this.up[0].height);
  }

  weights() {
    const tail = this.tailScale;
    return [...CORE_WEIGHTS, ...TAIL_WEIGHTS.map((w) => w * tail)].map((w, level) => {
      const warm = SKIRT_WARMTH * level;
      return [w, w * (1 - warm), w * (1 - 2.2 * warm), 0];
    });
  }

  /** Where the suns stand in the picture, for the glow of them. */
  aim(camera, suns = this.suns) {
    const { suns: out, view } = this.composite.uniforms, up = Math.tan(camera.fov * Math.PI / 360) * 2;
    view.value.set(up * camera.aspect, up); out.value.fill(0); let k = 0;
    // (it takes of their light what a texel of that level holds, and as much as that covers of the view)
    const texel = this.down[SUN_LEVEL], covers = view.value.x * view.value.y / (texel.width * texel.height), { glow } = this, open = 1 - this.air;
    const width = this.composite.uniforms.glow.value = [glow.size, glow.bright * covers / GLOW_AREA * (1 - .55 * this.air), glow.line * open, glow.far * open];
    for (const { group, seen = 0 } of suns) {
      const at = group.position, wide = seen / at.distanceTo(camera.position), way = _aim.copy(at).sub(camera.position).applyQuaternion(_turn.copy(camera.quaternion).invert()); if (k > 1 || way.z >= 0) continue;
      const x = .5 + way.x / -way.z / view.value.x, y = .5 - way.y / -way.z / view.value.y, out_ = Math.max(Math.abs(x - .5), Math.abs(y - .5));
      // (half out of the picture it is half gone, and with it what is read of it at the edge)
      const some = (1 - Math.min(1, Math.max(0, (out_ - .485) / .03))) * (1 - Math.min(1, Math.max(0, (wide - .02) / .05))); if (some > 0) out.value.set([x, y, some, 0], 4 * k++);
    }
    // (two of them close together have less room each, or one sees a figure of eight and not two suns)
    const apart = k > 1 ? Math.hypot((out.value[4] - out.value[0]) * view.value.x, (out.value[5] - out.value[1]) * view.value.y) : 9;
    width[0] = Math.max(.55 * glow.size, Math.min(glow.size, .22 * apart));
  }

  /** Builds the glare from the clean HDR frame (before the scene bloom adds to it). */
  prepare(readBuffer, { meter = true, bloom = null } = {}) {
    if (!this.enabled) return;
    const encoder = this.device.createCommandEncoder({ label: 'glare' });
    const options = { encoder };
    // With it on, the bloom of what is over a threshold has nothing left to do.
    const veil = LOOK.veil && bloom?.enabled ? VEIL * (VEIL_IN_SPACE + (1 - VEIL_IN_SPACE) * this.air) : 0;
    this.prefilter.uniforms.veil.value = veil;
    this.prefilter.uniforms.source.value = readBuffer.texture;
    this.prefilter.render(this.down[0], options);
    for (let i = 0; i < this.downsample.length; i++) this.downsample[i].render(this.down[i + 1], options);
    const w = this.weights();
    this.composite.uniforms.lost.value = veil * this.strength * w.reduce((sum, level) => sum + level[1], 0);
    for (let i = this.upsample.length - 1; i >= 0; i--) {
      const pass = this.upsample[i];
      pass.uniforms.weight.value = w[i];
      pass.uniforms.lowerScale.value = i === LEVELS - 2 ? w[LEVELS - 1] : ONE;
      pass.render(this.up[i], options);
    }
    // The meter reads the glare pyramid, not the HDR target. Queue its
    // readback only after the combined command buffer has been submitted.
    if (bloom?.enabled && !veil) {
      this.composite.uniforms.strength.value = this.strength;
      bloom.render(readBuffer, encoder, this.composite);
    } else if (bloom) {
      this.apply(readBuffer, encoder);
    }
    const slot = meter ? this.#encodeMeter(encoder) : null;
    this.device.queue.submit([encoder.finish()]);
    if (slot) this.#readMeter(slot);
  }

  /** Adds the prepared glare to the HDR frame. */
  apply(readBuffer, encoder = null) {
    if (!this.enabled) return;
    this.composite.uniforms.strength.value = this.strength;
    this.composite.render(readBuffer, { encoder });
  }

  #encodeMeter(encoder) {
    const slot = this.readbacks.find((s) => s.state === 'idle');
    if (!slot) return null;
    const t = this.down[METER_LEVEL];
    const texture = this.renderer.backend.get(t.texture)?.texture;
    if (!texture) return null;
    const bytesPerRow = Math.ceil(texture.width * 8 / 256) * 256;
    const size = bytesPerRow * texture.height;
    if (!slot.buffer || slot.size < size) {
      slot.buffer?.destroy();
      slot.buffer = this.device.createBuffer({ label: 'glare.meter', size,
        usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      slot.size = size;
    }
    encoder.copyTextureToBuffer({ texture }, { buffer: slot.buffer, bytesPerRow }, [texture.width, texture.height]);
    slot.state = 'pending';
    slot.sequence = ++this.sequence;
    slot.width = texture.width;
    slot.height = texture.height;
    slot.bytesPerRow = bytesPerRow;
    return slot;
  }

  #readMeter(slot) {
    const buffer = slot.buffer;
    buffer.mapAsync(GPUMapMode.READ, 0, slot.bytesPerRow * slot.height).then(() => {
      if (slot.buffer !== buffer) return;
      try {
        if (slot.sequence <= this.lastSample) return;
        const data = new Uint16Array(buffer.getMappedRange(0, slot.bytesPerRow * slot.height));
        const { stellar, scene, bright } = measureRadiance(data, slot.width, slot.height, slot.bytesPerRow / 2);
        this.meteredStellar = stellar;
        this.meteredScene = scene;
        this.meteredBright = bright;
        this.lastSample = slot.sequence;
        this.meterFrames++;
      } finally {
        buffer.unmap();
        slot.state = 'idle';
      }
    }).catch(() => {
      // Destroyed while mapping (resize or dispose): drop the sample.
      if (slot.buffer === buffer) slot.state = 'idle';
    });
  }

  /**
   * Advances the eye adaptation and returns the exposure multiplier.
   * atmosphere: 0 in space .. 1 inside a sunlit atmosphere (the lit sky
   * raises the adaptation key and takes over the long glare tail).
   */
  adapt(dt, { atmosphere = 0, reference = 1, daylight = 0, film = 0, sun, deep = 0 } = {}) {
    const air = Math.min(1, Math.max(0, atmosphere));
    this.air = air;
    this.tailScale = 1 - 0.8 * air;
    this.adaptationKey = ADAPT_KEY * (1 + 3 * air);
    if (!this.enabled) {
      this.logExposure = 0;
      this.sceneStops = 0;
      return 1;
    }
    const e = Math.max(0, this.meteredStellar);
    const targetFactor = Math.max(ADAPT_MIN, (this.adaptationKey / (this.adaptationKey + e)) ** ADAPT_POWER);
    const targetLog = Math.log(targetFactor);
    const rate = targetLog < this.logExposure ? RATE_DARKEN : RATE_BRIGHTEN;
    // A long frame (hitch, tab switch) advances at most 0.1 s of adaptation.
    const k = 1 - Math.exp(-Math.min(0.1, Math.max(0, dt)) * rate);
    this.logExposure += (targetLog - this.logExposure) * k;
    // (after a cut hold the iris until the first reading is in)
    if (this.meteredScene > 0 || !(daylight > 0)) {
      this.sceneStops = approachExposure(this.sceneStops, printBias(this.meteredScene, reference, daylight, film, sun, this.meteredBright, deep), dt);
    }
    return Math.exp(this.logExposure) * 2 ** this.sceneStops;
  }

  resetMeter() {
    // Drop late readbacks after camera cuts. Keep the current iris position
    // across resolution changes and normal handoffs to avoid a visible pop.
    this.lastSample = this.sequence;
    this.meteredScene = 0;
    this.meteredStellar = 0;
  }

  debugState() {
    return {
      enabled: this.enabled,
      meteredStellar: +this.meteredStellar.toFixed(4),
      meteredScene: +this.meteredScene.toFixed(5),
      meteredBright: +this.meteredBright.toFixed(4),
      sceneStops: +this.sceneStops.toFixed(4),
      exposureFactor: +Math.exp(this.logExposure).toFixed(4),
      tailScale: +this.tailScale.toFixed(3),
      meterFrames: this.meterFrames,
    };
  }

  dispose() {
    for (const t of [...this.down, ...this.up]) t.dispose();
    for (const p of [this.prefilter, ...this.downsample, ...this.upsample, this.composite]) p.dispose();
    for (const slot of this.readbacks) {
      slot.buffer?.destroy();
      slot.buffer = null;
      slot.state = 'idle';
    }
  }
}
