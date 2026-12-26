// The last step from scene light to a picture: film-wgsl.js says how. Out of
// doors it takes the place of AgX and of the print curves the grade laid over
// it, and what is left to the grade is the lens: vignette, a trace of colour
// fringe, grain, and the photographer's own settings. In a cabin, a hangar or a
// hall there is no such range of light, and AgX stands (share 0).
import { HalfFloatType, LinearFilter, RenderTarget, Vector2 } from 'three';
import { WgslPass } from '../wgsl-pass.js';
import { blurLayout, blurWGSL, filmLayout, filmWGSL, lightLayout, lightWGSL } from './film-wgsl.js';

const STEP = 8;            // pixels to a texel of the base
const REACH = 12, EVEN = 6; // texels: how far a place reaches, and how far its line is evened out

export const FILM = {
  contrast: 1.78, toe: 0.55, middle: 0.2, chroma: 0.95, shade: 0.15, warmth: 0, leaf: 1,
  high: 0.6, highShare: 0.33, highMost: 1.4,
  low: -1.6, lowShare: 0.14, lowMost: 1.5,
  duskLow: -0.8, duskShare: 0.5, // of a land in dusk, under a sky that is still bright
  // By a low sun the brightest thing in view is what has its gold, and the curve would
  // bleach that to cream: the clouds, the far slopes. Whoever takes the picture then
  // sets it by them.
  goldHigh: 0.2, goldShare: 0.6, goldMost: 2.4,
  detail: 1, edge: 0.35,
};

const target = (name) => {
  const t = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: LinearFilter, magFilter: LinearFilter });
  t.texture.name = 'film.' + name; return t;
};
const values = (layout, more) => ({ ...Object.fromEntries(layout.map(([name, type]) => [name, { value: type === 'vec2f' ? new Vector2() : 0 }])), ...more });

export class FilmPassWebGPU {
  constructor(renderer) {
    this.device = renderer.backend.device;
    this.settings = { ...FILM };
    this.a = target('a'); this.b = target('b');
    const from = { 1: { uniform: 'source', sampler: true } };
    const pass = (label, code, layout, more = {}, textures = from) =>
      new WgslPass(renderer, { label: 'film.' + label, code, layout, uniforms: values(layout, { source: { value: null }, ...more }), textures });
    this.light = pass('light', lightWGSL, lightLayout);
    this.across = pass('across', blurWGSL(REACH), blurLayout);
    this.fit = pass('fit', blurWGSL(REACH, true), blurLayout);
    this.evenX = pass('even-x', blurWGSL(EVEN), blurLayout);
    this.evenY = pass('even-y', blurWGSL(EVEN), blurLayout);
    this.film = pass('print', filmWGSL, filmLayout, { base: { value: this.a.texture } }, { ...from, 3: { uniform: 'base' } });
  }

  setSize(width, height) {
    const w = Math.max(1, Math.ceil(width / STEP)), h = Math.max(1, Math.ceil(height / STEP));
    this.a.setSize(w, h); this.b.setSize(w, h);
    for (const p of [this.across, this.evenX]) p.uniforms.along.value.set(1 / w, 0);
    for (const p of [this.fit, this.evenY]) p.uniforms.along.value.set(0, 1 / h);
  }

  /** Leaves in base what the light of each place has about it. */
  split(read, exposure, encoder) {
    const o = { encoder }, run = (pass, source, to) => { pass.uniforms.source.value = source.texture; pass.render(to, o); };
    this.light.uniforms.texel.value.set(1 / read.width, 1 / read.height);
    this.light.uniforms.exposure.value = exposure;
    this.fit.uniforms.edge.value = this.settings.edge;
    run(this.light, read, this.a); run(this.across, this.a, this.b); run(this.fit, this.b, this.a);
    run(this.evenX, this.a, this.b); run(this.evenY, this.b, this.a);
  }

  get base() { return this.a.texture; }

  /** The settings for an hour. dusk: 0..1, how far the land lies in one; gold: how low the sun is (daylight-fill.js). */
  tones(dusk = 0, gold = 0) {
    const s = this.settings, mix = (a, b, k) => a + (b - a) * k;
    return { ...s, low: mix(s.low, s.duskLow, dusk), lowShare: mix(s.lowShare, s.duskShare, dusk),
      high: mix(s.high, s.goldHigh, gold), highShare: mix(s.highShare, s.goldShare, gold), highMost: mix(s.highMost, s.goldMost, gold) };
  }

  /** frame: { exposure, share, night, glow, dusk, gold, ...any of FILM to go by instead } */
  render(read, into, frame) {
    const look = { ...this.tones(frame.dusk, frame.gold), ...frame }, encoder = this.device.createCommandEncoder({ label: 'film' });
    if (look.share > 0) this.split(read, look.exposure, encoder);
    for (const [name] of filmLayout) if (look[name] !== undefined) this.film.uniforms[name].value = look[name];
    this.film.uniforms.source.value = read.texture;
    this.film.render(into, { encoder });
    this.device.queue.submit([encoder.finish()]);
  }

  dispose() {
    this.a.dispose(); this.b.dispose();
    for (const p of [this.light, this.across, this.fit, this.evenX, this.evenY, this.film]) p.dispose();
  }
}
