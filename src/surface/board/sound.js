// A board as it is heard by who rides it: the wind, the base over the snow, an edge in it,
// stone under it, the engines in its tail; and the hoist's winch over one's head.
import { MathUtils } from 'three';

const { clamp, smoothstep } = MathUtils;
const VOICES = { wind: ['bandpass', 420, .5], glide: ['lowpass', 700, .3], edge: ['bandpass', 1900, .6], stone: ['bandpass', 950, 1.6], jet: ['lowpass', 380, .8] };

export class BoardSound {
  constructor(audio) { this.audio = audio; this.voices = null; this.thud = 0; this.wound = 0; }

  #begin() {
    const { sfx } = this.audio, ctx = sfx?.ctx; if (this.voices || !ctx || !sfx.bus) return !!this.voices;
    sfx.prewarm(['rover_hook', 'rover_winch', 'rover_thump']);
    const noise = ctx.createBuffer(1, ctx.sampleRate * 3, ctx.sampleRate), d = noise.getChannelData(0); let s = 9;
    for (let i = 0; i < d.length; i++) { s = Math.imul(s, 1664525) + 1013904223 | 0; d[i] = s / 2147483648; }
    this.voices = {};
    for (const [name, [type, hz, q]] of Object.entries(VOICES)) {
      const src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); src.buffer = noise; src.loop = true; f.type = type; f.frequency.value = hz; f.Q.value = q; g.gain.value = 0;
      src.connect(f).connect(g).connect(sfx.bus); src.start(0, hz % 2); this.voices[name] = { src, f: f.frequency, g: g.gain, to: 0 };
    }
    this.ctx = ctx; return true;
  }

  /** Nobody hears any of it for now. */
  end() { if (!this.voices) return; for (const v of Object.values(this.voices)) { try { v.src.stop(); } catch { /* it has never begun */ } } this.voices = null; }

  /** Boots go in and out of the seats. */
  clasp(shut) { this.audio.sfx?.play('rover_hook', { gain: shut ? .20 : .13, pitch: shut ? 1.75 : 2.1, lowpass: 6000 }); }
  hook() { this.audio.sfx?.play('rover_hook', { gain: .34, pitch: 1.25 }); }
  land(hard) { this.thud = Math.max(this.thud, clamp(hard / 8, .15, 1)); if (hard > 3) this.audio.sfx?.play('rover_thump', { gain: clamp(hard / 26, .06, .3), pitch: 1.35, lowpass: 900 }); }

  /** ride, or null when nobody is on it; stone: 0..1 of what is under it; air: how thick that is, 1 at home; winds: the winch turns. */
  update(dt, { ride = null, stone = 0, air = 1, winds = 0, near = 1, paused = false }) {
    this.wound += ((paused ? 0 : winds) - this.wound) * Math.min(1, dt * 6);
    this.audio.sfx?.loop('rover_winch', this.winch = .15 * this.wound * near, .12);
    if (!ride) { if (this.voices && (this.quiet = (this.quiet || 0) + dt) > 2) this.end(); else if (this.voices) this.#set({}); return; }
    this.quiet = 0; if (!this.#begin()) return;
    this.thud *= Math.exp(-dt * 7);
    const v = ride.speed, on = ride.grounded ? 1 : 0, much = .25 + .75 * Math.min(1, air), snow = on * (1 - stone), skid = Math.abs(Math.sin(ride.slip));
    this.#set(paused ? {} : {
      wind: [.17 * smoothstep(v, 3, 32) ** 1.4 * Math.min(1, air), 260 + 22 * v],
      glide: [much * (snow * .11 * smoothstep(v, .5, 14) + .34 * this.thud), 420 + 26 * v - 200 * this.thud],
      edge: [much * snow * (.11 * Math.abs(ride.edge) * smoothstep(v, 2, 14) + .26 * skid * smoothstep(v, 1, 12)), 1300 + 40 * v],
      stone: [much * on * stone * .34 * smoothstep(v, .3, 6), 700 + 60 * v],
      jet: [much * .24 * ride.burn, 260 + 340 * ride.burn],
    });
  }

  #set(what) {
    const t = this.ctx.currentTime;
    for (const [name, v] of Object.entries(this.voices)) { const [gain, hz] = what[name] || [0, 0]; v.g.setTargetAtTime(gain, t, .05); if (hz) v.f.setTargetAtTime(Math.max(60, hz), t, .08); }
  }
}
